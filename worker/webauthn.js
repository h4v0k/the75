// Just enough WebAuthn to register and check passkeys, on crypto.subtle with no libraries.
// Attestation is 'none': we trust the browser's say-so about the authenticator and only keep its public key.

export const b64urlEncode = buf => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export function b64urlDecode(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('bad base64url');
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
const equal = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/* ---------------- CBOR (RFC 8949), the subset authenticators send ---------------- */
/** Decodes one item at `pos`; returns [value, next position]. Maps come back as Map (COSE keys are integers). */
export function cborDecode(bytes, pos = 0, depth = 0) {
  if (depth > 16) throw new Error('CBOR too deep');
  const need = n => { if (pos + n > bytes.length) throw new Error('CBOR truncated'); };
  need(1);
  const head = bytes[pos++], major = head >> 5, info = head & 31;
  let len;
  if (info < 24) len = info;
  else if (info <= 27) {
    const n = 1 << (info - 24); need(n);
    len = 0; for (let i = 0; i < n; i++) len = len * 256 + bytes[pos++];
    if (!Number.isSafeInteger(len)) throw new Error('CBOR number too big');
  } else throw new Error('CBOR indefinite lengths are not supported');
  switch (major) {
    case 0: return [len, pos];
    case 1: return [-1 - len, pos];
    case 2: need(len); return [bytes.slice(pos, pos + len), pos + len];
    case 3: need(len); return [new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(pos, pos + len)), pos + len];
    case 4: {
      const out = [];
      for (let i = 0; i < len; i++) { let v; [v, pos] = cborDecode(bytes, pos, depth + 1); out.push(v); }
      return [out, pos];
    }
    case 5: {
      const out = new Map();
      for (let i = 0; i < len; i++) {
        let k, v; [k, pos] = cborDecode(bytes, pos, depth + 1); [v, pos] = cborDecode(bytes, pos, depth + 1);
        out.set(k, v);
      }
      return [out, pos];
    }
    case 7: if (info === 20) return [false, pos]; if (info === 21) return [true, pos]; if (info === 22) return [null, pos];
  }
  throw new Error('CBOR type not supported');
}

/* ---------------- authenticator data ---------------- */
export const UP = 0x01, UV = 0x04, AT = 0x40;
export function parseAuthData(bytes) {
  if (bytes.length < 37) throw new Error('authenticatorData too short');
  const out = {
    rpIdHash: bytes.slice(0, 32), flags: bytes[32],
    signCount: new DataView(bytes.buffer, bytes.byteOffset + 33, 4).getUint32(0),
  };
  if (out.flags & AT) {
    if (bytes.length < 55) throw new Error('attested credential data too short');
    out.aaguid = bytes.slice(37, 53);
    const idLen = (bytes[53] << 8) | bytes[54];
    if (idLen > 1023 || 55 + idLen > bytes.length) throw new Error('bad credential id');
    out.credId = bytes.slice(55, 55 + idLen);
    [out.cose] = cborDecode(bytes, 55 + idLen);
    if (!(out.cose instanceof Map)) throw new Error('bad COSE key');
  }
  return out;
}

/** COSE public key → JWK. Only ES256 (EC2 P-256) and RS256. */
export function coseToJwk(cose) {
  const kty = cose.get(1), alg = cose.get(3);
  const bytes = k => { const v = cose.get(k); if (!(v instanceof Uint8Array)) throw new Error('bad COSE key'); return v; };
  if (alg === -7 && kty === 2 && cose.get(-1) === 1) {
    const x = bytes(-2), y = bytes(-3);
    if (x.length !== 32 || y.length !== 32) throw new Error('bad P-256 key');
    return { alg, jwk: { kty: 'EC', crv: 'P-256', x: b64urlEncode(x), y: b64urlEncode(y) } };
  }
  if (alg === -257 && kty === 3) {
    const n = bytes(-1), e = bytes(-2);
    if (n.length < 256) throw new Error('RSA key too short');
    return { alg, jwk: { kty: 'RSA', n: b64urlEncode(n), e: b64urlEncode(e) } };
  }
  throw new Error('unsupported key type');
}

/** ECDSA signatures arrive DER-encoded; WebCrypto wants raw r||s, each exactly 32 bytes. */
export function derToRaw(der) {
  let p = 0;
  const len = () => { let n = der[p++]; if (n & 0x80) { const k = n & 0x7f; if (k > 2) throw new Error('bad DER'); n = 0; for (let i = 0; i < k; i++) n = n * 256 + der[p++]; } return n; };
  if (der[p++] !== 0x30) throw new Error('bad DER');
  if (len() !== der.length - p) throw new Error('bad DER');
  const int = () => {
    if (der[p++] !== 0x02) throw new Error('bad DER');
    const n = len(); if (p + n > der.length) throw new Error('bad DER');
    let v = der.subarray(p, p + n); p += n;
    while (v.length > 32 && v[0] === 0) v = v.subarray(1);
    if (v.length > 32) throw new Error('bad DER');
    const out = new Uint8Array(32); out.set(v, 32 - v.length); return out;
  };
  const r = int(), s = int();
  if (p !== der.length) throw new Error('bad DER');
  const raw = new Uint8Array(64); raw.set(r); raw.set(s, 32); return raw;
}

/** Checks `sig` over authenticatorData || SHA-256(clientDataJSON) with a stored JWK. Never throws: bad input is just false. */
export async function verifyAssertion(jwk, alg, authData, clientDataJSON, sig) {
  try {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataJSON));
    const data = new Uint8Array(authData.length + 32); data.set(authData); data.set(hash, authData.length);
    if (alg === -7) {
      const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(sig), data);
    }
    if (alg === -257) {
      const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
      return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, data);
    }
  } catch { /* fall through */ }
  return false;
}

/** Parses clientDataJSON and checks the parts every ceremony shares. Returns null on any mismatch. */
export function checkClientData(bytes, type, origin) {
  try {
    const c = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    // crossOrigin is set when a passkey prompt runs inside someone else's iframe.
    if (c.type !== type || c.origin !== origin || c.crossOrigin === true || typeof c.challenge !== 'string') return null;
    return c;
  } catch { return null; }
}

export async function rpIdHashOk(authData, rpId) {
  return equal(authData.rpIdHash, new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId))));
}

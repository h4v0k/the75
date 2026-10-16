// Browser side of passkeys: turns the Worker's JSON options into what navigator.credentials wants, and the
// results back into JSON. Done by hand because PublicKeyCredential.parseCreationOptionsFromJSON isn't in Safari 15/16.

export type CreationOptionsJSON = {
  challenge: string; rp: { id: string; name: string }; user: { id: string; name: string; displayName: string };
  pubKeyCredParams: { type: 'public-key'; alg: number }[]; authenticatorSelection?: AuthenticatorSelectionCriteria;
  attestation?: AttestationConveyancePreference; timeout?: number; excludeCredentials?: DescriptorJSON[];
};
export type RequestOptionsJSON = { challenge: string; rpId: string; allowCredentials?: DescriptorJSON[]; userVerification?: UserVerificationRequirement; timeout?: number };
type DescriptorJSON = { type: 'public-key'; id: string; transports?: string[] };
export type RegistrationJSON = { id: string; rawId: string; type: string; transports: string[]; response: { clientDataJSON: string; attestationObject: string } };
export type AssertionJSON = { id: string; rawId: string; type: string; response: { clientDataJSON: string; authenticatorData: string; signature: string; userHandle: string | null } };

export function toB64url(buf: ArrayBuffer): string {
  let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromB64url(s: string): ArrayBuffer {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  // A fresh ArrayBuffer (not Uint8Array.buffer), so the type is exact whatever lib.dom version checks it.
  const buf = new ArrayBuffer(bin.length), out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return buf;
}

export const passkeysSupported = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials;

/** True when the browser can offer passkeys straight from the username field's autofill. */
export async function autofillSupported(): Promise<boolean> {
  if (!passkeysSupported()) return false;
  // Not in every lib.dom version yet, hence the narrow cast.
  const pkc = window.PublicKeyCredential as unknown as { isConditionalMediationAvailable?: () => Promise<boolean> };
  try { return !!(await pkc.isConditionalMediationAvailable?.()); } catch { return false; }
}

const descriptors = (list: DescriptorJSON[] = []): PublicKeyCredentialDescriptor[] =>
  list.map(d => ({ type: 'public-key', id: fromB64url(d.id), ...(d.transports ? { transports: d.transports as AuthenticatorTransport[] } : {}) }));

// A dismissed prompt can also resolve with null; treat it like the usual NotAllowedError.
const cancelled = () => new DOMException('The request was cancelled.', 'NotAllowedError');

export async function createPasskey(o: CreationOptionsJSON): Promise<RegistrationJSON> {
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: fromB64url(o.challenge), rp: o.rp,
    user: { id: fromB64url(o.user.id), name: o.user.name, displayName: o.user.displayName },
    pubKeyCredParams: o.pubKeyCredParams, authenticatorSelection: o.authenticatorSelection,
    attestation: o.attestation, timeout: o.timeout, excludeCredentials: descriptors(o.excludeCredentials),
  } }) as PublicKeyCredential | null;
  if (!cred) throw cancelled();
  const res = cred.response as AuthenticatorAttestationResponse;
  // getTransports() is missing from some older browsers; it only helps the next prompt pick the right device.
  const transports = typeof res.getTransports === 'function' ? res.getTransports() : [];
  return { id: cred.id, rawId: toB64url(cred.rawId), type: cred.type, transports,
    response: { clientDataJSON: toB64url(res.clientDataJSON), attestationObject: toB64url(res.attestationObject) } };
}

export async function getPasskey(o: RequestOptionsJSON, extra: { mediation?: CredentialMediationRequirement; signal?: AbortSignal } = {}): Promise<AssertionJSON> {
  const cred = await navigator.credentials.get({ ...extra, publicKey: {
    challenge: fromB64url(o.challenge), rpId: o.rpId, allowCredentials: descriptors(o.allowCredentials),
    userVerification: o.userVerification, timeout: o.timeout,
  } }) as PublicKeyCredential | null;
  if (!cred) throw cancelled();
  const res = cred.response as AuthenticatorAssertionResponse;
  return { id: cred.id, rawId: toB64url(cred.rawId), type: cred.type, response: {
    clientDataJSON: toB64url(res.clientDataJSON), authenticatorData: toB64url(res.authenticatorData),
    signature: toB64url(res.signature), userHandle: res.userHandle ? toB64url(res.userHandle) : null,
  } };
}

/** The user closed or timed out the browser's prompt (or we aborted it): not worth an error message. */
export const isCancel = (e: unknown) => e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError');

/** A starting name for a new passkey, from the device it's being made on. */
export function guessDeviceName(ua = navigator.userAgent): string {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android phone';
  if (/Macintosh/.test(ua)) return navigator.maxTouchPoints > 1 ? 'iPad' : 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  if (/CrOS/.test(ua)) return 'Chromebook';
  return 'This device';
}

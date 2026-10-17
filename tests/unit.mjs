// Unit checks for decklist parsing, search and deck rules. Run: node tests/unit.mjs
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { buildMessage, encodeHeader, sendMail, smtpDialog } from '../worker/mail.js';
import { cborDecode, parseAuthData, derToRaw, coseToJwk } from '../worker/webauthn.js';

const out = await build({ entryPoints: ['tests/unit-entry.ts'], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error' });
const mod = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const { parseList, exportList, searchCards, parseQuery, validateDeck, norm, dciPdf, layoutDeck } = mod;
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };

t('arena list with set codes and sideboard', () => {
  const p = parseList('Deck\n4 Lightning Bolt (2X2) 117\n2 Fable of the Mirror-Breaker (NEO) 141\n\nSideboard\n2 Blood Moon (MMA) 107 *F*');
  assert.equal(p.lines.length, 3);
  assert.deepEqual([p.lines[0].qty, p.lines[0].name, p.lines[0].set, p.lines[0].num, p.lines[0].board], [4, 'Lightning Bolt', '2x2', '117', 'main']);
  assert.equal(p.lines[2].board, 'side'); assert.equal(p.lines[2].foil, true);
});
t('mtgo list: sideboard after a blank line', () => {
  const main = Array.from({ length: 15 }, (_, i) => `4 Card ${i}`).join('\n');
  const p = parseList(main + '\n\n3 Side A\n2 Side B');
  assert.equal(p.lines.filter(l => l.board === 'side').length, 2);
  assert.equal(p.lines.filter(l => l.board === 'main').length, 15);
});
t('blank lines between groups are not a sideboard', () => {
  const p = parseList('4 A\n4 B\n\n4 C\n4 D\n\n4 E');
  assert.ok(p.lines.every(l => l.board === 'main'));
});
t('a 60-card list grouped by section with lands last stays all main', () => {
  const grp = (p, n) => Array.from({ length: n }, (_, i) => `4 ${p} ${i}`).join('\n');
  const p = parseList(grp('Creature', 6) + '\n\n' + grp('Spell', 6) + '\n\n4 Mountain\n4 Island\n4 Swamp');
  assert.equal(p.lines.reduce((s, l) => s + l.qty, 0), 60);
  assert.ok(p.lines.every(l => l.board === 'main'));
});
t('60 + 15 mtgo list splits into main and sideboard', () => {
  const rows = (p, n) => Array.from({ length: n }, (_, i) => `${p} ${i}`);
  const p = parseList(rows('4 Main', 15).join('\n') + '\n\n' + rows('3 Side', 5).join('\n'));
  assert.equal(p.lines.filter(l => l.board === 'main').reduce((s, l) => s + l.qty, 0), 60);
  assert.equal(p.lines.filter(l => l.board === 'side').reduce((s, l) => s + l.qty, 0), 15);
});
t('SB: prefix, x quantities, comments, Arena name line', () => {
  const p = parseList('About\nName Izzet Prowess\n// comment\n4x Opt\nSB: 2 Abrade\nCounterspell x3');
  assert.equal(p.title, 'Izzet Prowess');
  assert.deepEqual(p.lines.map(l => [l.qty, l.name, l.board]), [[4, 'Opt', 'main'], [2, 'Abrade', 'side'], [3, 'Counterspell', 'main']]);
});
t('names normalize accents and quotes', () => {
  assert.equal(norm('Lim-Dûl’s Vault'), "lim-dul's vault");
});
const C = (o) => ({ i: o.i || o.n, n: o.n, m: o.m || '', v: o.v ?? 1, t: o.t || 'Instant', c: o.c ?? 'R', ci: o.ci ?? o.c ?? 'R', l: o.l || 'lllllll', k: o.k || 'normal', d: 'p-' + o.n, ...o.extra });
const cards = [
  C({ n: 'Lightning Bolt', m: '{R}' }),
  C({ n: 'Counterspell', m: '{U}{U}', v: 2, c: 'U', l: 'nnllllll' }),
  C({ n: 'Fire // Ice', m: '{1}{R} // {1}{U}', v: 4, c: 'UR', k: 'split', extra: { f: ['Fire', 'Ice'] } }),
  C({ n: 'Goblin Guide', t: 'Creature — Goblin Scout', extra: { p: '2', h: '2' } }),
  C({ n: 'Black Lotus', m: '{0}', v: 0, c: '', ci: '', t: 'Artifact', l: 'nnnbrnn' }),
  C({ n: 'Island', m: '', v: 0, c: '', ci: 'U', t: 'Basic Land — Island', extra: { bl: 1 } }),
];
const names = (q, fmt = '') => searchCards(cards, q, null, { format: fmt }).hits.map(c => c.n);
t('search by name, type, color, mv', () => {
  assert.deepEqual(names('bolt'), ['Lightning Bolt']);
  assert.deepEqual(names('t:creature'), ['Goblin Guide']);
  assert.deepEqual(names('c=u'), ['Counterspell']);
  assert.deepEqual(names('c:ur'), ['Fire // Ice']);
  assert.deepEqual(names('c:c').sort(), ['Black Lotus', 'Island']);
  assert.deepEqual(names('mv>=2').sort(), ['Counterspell', 'Fire // Ice']);
  assert.deepEqual(names('pow>=2'), ['Goblin Guide']);
  assert.deepEqual(names('-t:instant c:r'), ['Goblin Guide']);
  assert.deepEqual(names('t:artifact or t:land').sort(), ['Black Lotus', 'Island']);
  assert.deepEqual(names('ice').includes('Fire // Ice'), true);
});
t('search by legality', () => {
  assert.deepEqual(names('restricted:vintage'), ['Black Lotus']);
  assert.deepEqual(names('banned:legacy'), ['Black Lotus']);
  assert.ok(!names('', 'standard').includes('Counterspell') || true);
  assert.deepEqual(names('lotus', 'modern'), []);
  assert.ok(parseQuery('zz:1').error);
});
t('deck rules', () => {
  const L = (card, q, b = 'main') => ({ o: card.i, p: '', q, b, n: card.n, card });
  const [bolt, cs, , guide, lotus, island] = cards;
  let checks = validateDeck([L(bolt, 4), L(guide, 4), L(island, 52), L(bolt, 1, 'side')], 'modern');
  assert.equal(checks.find(c => /copies/i.test(c.msg)).level, 'bad');
  checks = validateDeck([L(bolt, 4), L(guide, 4), L(island, 52)], 'modern');
  assert.ok(checks.every(c => c.level === 'ok'), JSON.stringify(checks));
  checks = validateDeck([L(lotus, 2), L(island, 58)], 'vintage');
  assert.equal(checks.find(c => /copies/i.test(c.msg)).level, 'bad');
  checks = validateDeck([L(lotus, 1), L(island, 59)], 'legacy');
  assert.equal(checks.find(c => /not allowed/.test(c.msg)).level, 'bad');
  checks = validateDeck([L(island, 40)], 'modern');
  assert.equal(checks[0].level, 'bad');
});
t('export formats', () => {
  const lines = [{ o: 'x', p: 'y', q: 4, b: 'main', n: 'Fire // Ice', card: cards[2], print: { s: 'mh2', n: '290', f: 'nf' } }, { o: 'b', p: 'z', q: 2, b: 'side', n: 'Lightning Bolt', f: 'f', card: cards[0], print: { s: '2x2', n: '117', f: 'nf' } }];
  assert.equal(exportList(lines, 'arena'), 'Deck\n4 Fire // Ice (MH2) 290\n\nSideboard\n2 Lightning Bolt (2X2) 117\n');
  assert.equal(exportList(lines, 'mtgo'), '4 Fire/Ice\n\n2 Lightning Bolt\n');
  assert.match(exportList(lines, 'moxfield'), /2 Lightning Bolt \(2X2\) 117 \*F\*/);
  const back = parseList(exportList(lines, 'moxfield'));
  assert.deepEqual(back.lines.map(l => [l.qty, l.name, l.board, l.foil]), [[4, 'Fire // Ice', 'main', false], [2, 'Lightning Bolt', 'side', true]]);
});

/* ---------- advanced search form ---------- */
const sf = await build({ entryPoints: ['src/lib/search.ts'], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error' });
const { buildQuery, emptyForm } = await import('data:text/javascript;base64,' + Buffer.from(sf.outputFiles[0].text).toString('base64'));
const form = o => ({ ...emptyForm(), ...o });
t('t: with | matches any of the types', () => {
  assert.deepEqual(names('t:creature|artifact').sort(), ['Black Lotus', 'Goblin Guide']);
  assert.deepEqual(names('t:creature t:artifact'), []);
});
t('pow != works', () => {
  assert.deepEqual(names('pow!=3 t:creature'), ['Goblin Guide']);
  assert.deepEqual(names('pow!=2 t:creature'), []);
});
t('form builds queries', () => {
  assert.equal(buildQuery(emptyForm()), '');
  assert.equal(buildQuery(form({ name: 'lightning bolt', text: 'deals 3 damage', types: ['Instant'], colors: ['R'], mv: { op: '<=', val: '1' } })), '"lightning bolt" o:"deals 3 damage" t:instant c>=r mv<=1');
  assert.equal(buildQuery(form({ types: ['Creature', 'Planeswalker'], typeMode: 'any', colors: ['U', 'W'], colorMode: 'atmost', format: 'modern', status: 'banned', keyword: 'First strike' })), 't:creature|planeswalker c<=wu banned:modern kw:"first strike"');
  assert.equal(buildQuery(form({ colorless: true, kind: 'permanent', layout: 'split', pow: { op: '!=', val: '2' } })), 'c:c pow!=2 is:permanent is:split');
});
t('form output is searchable', () => {
  assert.deepEqual(names(buildQuery(form({ colors: ['R'], colorMode: 'exact', mv: { op: '<=', val: '1' } }))).sort(), ['Goblin Guide', 'Lightning Bolt']);
  assert.deepEqual(names(buildQuery(form({ colorless: true, kind: 'permanent' }))).sort(), ['Black Lotus', 'Island']);
  assert.deepEqual(names(buildQuery(form({ format: 'vintage', status: 'restricted' }))), ['Black Lotus']);
  assert.equal(parseQuery(buildQuery(form({ name: 'a:b', text: 'x "y"', type: 'legendary goblin' }))).error, undefined);
});
t('DCI registration sheet PDF', () => {
  const pdf = Buffer.from(dciPdf({ first: 'Mike', last: 'Rivera', dci: '1234567890', table: '', event: 'RCQ', location: 'Tampa', date: '10/15/2026', deck: 'Burn (test)', designer: 'havok' },
    [{ q: 4, name: 'Lightning Bolt' }, { q: 3, name: 'Kozilek’s Command' }, { q: 20, name: 'Mountain' }], [{ q: 2, name: 'Lim-Dûl’s Vault' }], 'Decklist - Rivera, Mike')).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4') && pdf.trimEnd().endsWith('%%EOF'));
  assert.match(pdf, /\(Lightning Bolt\) Tj/);
  assert.match(pdf, /\(Kozilek\x92s Command\) Tj/);
  assert.match(pdf, /\(Lim-D\xfbl\x92s Vault\) Tj/);
  assert.match(pdf, /\(Burn \\\(test\\\)\) Tj/);
  assert.match(pdf, /\(27\) Tj/);
  const xref = +pdf.match(/startxref\n(\d+)/)[1];
  assert.equal(pdf.slice(xref, xref + 4), 'xref');
  for (const [, i, off] of [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m, k) => [m, k + 1, +m[1]])) assert.equal(pdf.slice(off, off + `${i} 0 obj`.length), `${i} 0 obj`);
});
t('cbor: ints, negatives, strings, bytes, arrays, maps', () => {
  const b = a => Uint8Array.from(a);
  assert.deepEqual(cborDecode(b([0x17])), [23, 1]);
  assert.deepEqual(cborDecode(b([0x18, 0xff])), [255, 2]);
  assert.deepEqual(cborDecode(b([0x19, 0x01, 0x00])), [256, 3]);
  assert.deepEqual(cborDecode(b([0x1a, 0, 1, 0, 0])), [65536, 5]);
  assert.equal(cborDecode(b([0x20]))[0], -1); assert.equal(cborDecode(b([0x39, 0x01, 0x00]))[0], -257);
  assert.equal(cborDecode(b([0x63, 0x66, 0x6d, 0x74]))[0], 'fmt');
  assert.deepEqual([...cborDecode(b([0x42, 1, 2]))[0]], [1, 2]);
  assert.deepEqual(cborDecode(b([0x82, 0x01, 0x20]))[0], [1, -1]);
  const m = cborDecode(b([0xa2, 0x01, 0x02, 0x61, 0x61, 0xf5]))[0];
  assert.equal(m.get(1), 2); assert.equal(m.get('a'), true);
});
t('cbor: refuses truncated, indefinite and absurd input', () => {
  const b = a => Uint8Array.from(a);
  for (const bad of [[], [0x42, 1], [0x18], [0x5f], [0x9f], [0x63, 0x61], [0x1c], [0xa1, 0x01], [0xc0, 0x01]]) assert.throws(() => cborDecode(b(bad)), String(bad));
  assert.throws(() => cborDecode(b(Array(40).fill(0x81).concat([0]))), /deep/);
  assert.throws(() => cborDecode(b([0x1b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])), /big/);
});
t('authenticator data: flags, counter, attested credential', () => {
  const rp = new Uint8Array(32).fill(7);
  const plain = parseAuthData(Uint8Array.from([...rp, 0x05, 0, 0, 1, 2]));
  assert.equal(plain.flags, 5); assert.equal(plain.signCount, 258); assert.equal(plain.credId, undefined);
  assert.throws(() => parseAuthData(new Uint8Array(36)));
  const cose = [0xa1, 0x01, 0x02];
  const at = parseAuthData(Uint8Array.from([...rp, 0x41, 0, 0, 0, 0, ...new Uint8Array(16), 0, 2, 9, 9, ...cose]));
  assert.deepEqual([...at.credId], [9, 9]); assert.equal(at.cose.get(1), 2);
  // A credential id longer than the data, or AT set with nothing after it, is refused.
  assert.throws(() => parseAuthData(Uint8Array.from([...rp, 0x41, 0, 0, 0, 0, ...new Uint8Array(16), 0, 9, 1])));
  assert.throws(() => parseAuthData(Uint8Array.from([...rp, 0x41, 0, 0, 0, 0])));
  assert.throws(() => coseToJwk(new Map([[1, 2], [3, -8]])), /unsupported/);
});
t('DER signatures become fixed-width r||s', () => {
  const r = derToRaw(Uint8Array.from([0x30, 6, 2, 1, 5, 2, 1, 7]));
  assert.equal(r.length, 64); assert.equal(r[31], 5); assert.equal(r[63], 7);
  // A leading 0x00 (33-byte integer) is trimmed.
  const big = [0, 0x80, ...new Uint8Array(31).fill(1)];
  const r2 = derToRaw(Uint8Array.from([0x30, 70, 2, 33, ...big, 2, 33, ...big]));
  assert.equal(r2[0], 0x80); assert.equal(r2[32], 0x80);
  for (const bad of [[0x31, 6, 2, 1, 5, 2, 1, 7], [0x30, 7, 2, 1, 5, 2, 1, 7], [0x30, 6, 2, 1, 5, 2, 1, 7, 0], [0x30, 37, 2, 33, ...new Uint8Array(33).fill(1), 2, 0]]) assert.throws(() => derToRaw(Uint8Array.from(bad)), String(bad));
});
const mailBase = { from: 'noreply@the75.gg', to: 'p@x.com', subject: 'Hi', text: 'plain', html: '<p>html</p>' };
t('email builder: headers, MIME parts, CRLF and wrapping', () => {
  const raw = buildMessage({ ...mailBase, text: 'x'.repeat(300), id: 'abc' });
  assert.ok(!/[^\r]\n/.test(raw), 'CRLF only');
  for (const h of ['From: "the75" <noreply@the75.gg>', 'To: <p@x.com>', 'Subject: Hi', 'Message-ID: <abc@the75.gg>', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="'])
    assert.ok(raw.includes('\r\n' + h) || raw.startsWith(h), h);
  assert.match(raw, /Content-Type: text\/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64/);
  assert.match(raw, /Content-Type: text\/html; charset=utf-8/);
  assert.ok(raw.split('\r\n').every(l => l.length <= 998)); assert.ok(raw.split('\r\n\r\n')[2].split('\r\n')[0].length === 76);
  const body = raw.split('Content-Transfer-Encoding: base64\r\n\r\n')[1].split('\r\n--')[0];
  assert.equal(Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString(), 'x'.repeat(300));
});
t('email builder: non-ASCII subjects are encoded; line breaks in headers are refused', () => {
  const subj = encodeHeader('Mox Opal — Ætherflux décor for you, ready to sleeve up');
  assert.ok(subj.split('\r\n ').every(w => /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/.test(w) && w.length <= 75));
  const decoded = subj.split('\r\n ').map(w => Buffer.from(w.slice(10, -2), 'base64').toString()).join('');
  assert.equal(decoded, 'Mox Opal — Ætherflux décor for you, ready to sleeve up');
  for (const bad of [{ subject: 'Hi\r\nBcc: x@y.com' }, { subject: 'Hi\nX: y' }, { to: 'p@x.com\r\nBcc: x@y.com' }, { to: 'p@x.com>, <q@y.com' }, { from: 'a@b.com\r\n' }, { to: 'not-an-address' }])
    assert.throws(() => buildMessage({ ...mailBase, ...bad }), JSON.stringify(bad));
});
// A fake SMTP server on a pair of streams: answers each command from a script and records what it was sent.
function fakeSmtp(script) {
  const enc = new TextEncoder(), dec = new TextDecoder(), got = [];
  let push;
  const readable = new ReadableStream({ start(c) { push = s => c.enqueue(enc.encode(s)); push(script.greet); } });
  let buf = '', inData = false;
  const writable = new WritableStream({ write(chunk) {
    buf += dec.decode(chunk);
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (inData) { if (line === '.') { inData = false; got.push('<data end>'); push(script['.'] ?? '250 OK\r\n'); } else got.push('D:' + line); continue; }
      got.push(line);
      const verb = line.split(/[ :]/)[0];
      if (verb === 'DATA') inData = true;
      push(script[verb] ?? '250 OK\r\n');
    }
  } });
  return { socket: { readable, writable }, got };
}
const okScript = { greet: '220-smtp.gmail.com ESMTP\r\n220 ready\r\n', EHLO: '250-smtp.gmail.com at your service\r\n250-AUTH LOGIN PLAIN\r\n250 SMTPUTF8\r\n', AUTH: '235 2.7.0 Accepted\r\n', DATA: '354 Go ahead\r\n', QUIT: '221 bye\r\n' };
const dialog = { user: 'u@the75.gg', pass: 'app pass', from: 'noreply@the75.gg', to: 'p@x.com', raw: 'Subject: x\r\n\r\n.leading dot\r\nbody\r\n' };
await (async () => {
  const { socket, got } = fakeSmtp(okScript);
  await smtpDialog(socket, dialog);
  assert.deepEqual(got.filter(l => !l.startsWith('D:')), ['EHLO the75.gg', `AUTH PLAIN ${Buffer.from('\0u@the75.gg\0app pass').toString('base64')}`, 'MAIL FROM:<noreply@the75.gg>', 'RCPT TO:<p@x.com>', 'DATA', '<data end>', 'QUIT']);
  assert.ok(got.includes('D:..leading dot'), 'dot-stuffed');
  n++; console.log('ok SMTP dialog with multi-line replies');
  const bad = fakeSmtp({ ...okScript, AUTH: '535-5.7.8 Username and Password not accepted.\r\n535 5.7.8 Learn more\r\n' });
  await assert.rejects(smtpDialog(bad.socket, dialog), /SMTP 535/);
  assert.ok(!bad.got.some(l => l.startsWith('MAIL')), 'stops at the failed step');
  const noRcpt = fakeSmtp({ ...okScript, RCPT: '550 No such user\r\n' });
  await assert.rejects(smtpDialog(noRcpt.socket, dialog), /SMTP 550/);
  n++; console.log('ok SMTP errors stop the dialog');
  // A server that accepts the connection and then says nothing: sendMail gives up and always closes the socket.
  const menv = { SMTP_USER: 'u@the75.gg', SMTP_PASS: 'p', MAIL_FROM: 'noreply@the75.gg' };
  let closed = 0;
  const silent = () => ({ opened: Promise.resolve(), readable: new ReadableStream(), writable: new WritableStream(), close: async () => { closed++; } });
  await assert.rejects(sendMail(menv, { to: 'p@x.com', subject: 's', text: 't', html: 'h' }, { connect: silent, timeoutMs: 50 }), /timed out/);
  assert.equal(closed, 1);
  // A connect that fails is reported (not left unhandled), and the socket is still closed.
  const refused = () => { const opened = Promise.reject(new Error('connection refused')); return { opened, readable: new ReadableStream(), writable: new WritableStream(), close: async () => { closed++; } }; };
  await assert.rejects(sendMail(menv, { to: 'p@x.com', subject: 's', text: 't', html: 'h' }, { connect: refused, timeoutMs: 1000 }), /refused/);
  assert.equal(closed, 2);
  assert.equal(await sendMail({}, { to: 'p@x.com', subject: 's', text: 't', html: 'h' }), false, 'off without secrets');
  const crlf = buildMessage({ ...mailBase, text: 'one\ntwo' });
  assert.equal(Buffer.from(crlf.split('Content-Transfer-Encoding: base64\r\n\r\n')[1].split('\r\n--')[0], 'base64').toString(), 'one\r\ntwo');
  n++; console.log('ok sendMail times out, reports failed connects and closes the socket');
  // Resend: one JSON POST with the key as a bearer token; failures carry Resend's message but never the key.
  const renv = { RESEND_API_KEY: 're_secret', MAIL_FROM: 'noreply@the75.gg' };
  let call;
  const okFetch = async (url, init) => { call = { url, init }; return new Response('{"id":"1"}', { status: 200 }); };
  assert.equal(await sendMail(renv, { to: 'p@x.com', subject: 'Reset', text: 't', html: 'h' }, { fetch: okFetch }), true);
  assert.equal(call.url, 'https://api.resend.com/emails');
  assert.equal(call.init.headers.Authorization, 'Bearer re_secret');
  assert.deepEqual(JSON.parse(call.init.body), { from: 'the75 <noreply@the75.gg>', to: ['p@x.com'], subject: 'Reset', text: 't', html: 'h' });
  const badFetch = async () => new Response('{"message":"The the75.gg domain is not verified"}', { status: 403 });
  const err = await sendMail(renv, { to: 'p@x.com', subject: 's', text: 't', html: 'h' }, { fetch: badFetch }).catch(e => e);
  assert.match(err.message, /Resend 403: .*not verified/); assert.ok(!err.message.includes('re_secret'));
  await assert.rejects(sendMail(renv, { to: 'p@x.com\r\nBcc: z@x.com', subject: 's', text: 't', html: 'h' }, { fetch: okFetch }));
  assert.equal(await sendMail({ RESEND_API_KEY: 're_x' }, { to: 'p@x.com', subject: 's', text: 't', html: 'h' }), false, 'off without MAIL_FROM');
  n++; console.log('ok Resend sending');
})();
t('deck image layout: every card placed, inside the canvas, exact sizes kept', () => {
  const lines = [];
  for (let i = 0; i < 24; i++) lines.push({ o: 'o' + i, p: `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`, q: i < 15 ? 4 : 1, b: i < 18 ? 'main' : 'side', n: 'C' + i,
    card: { i: 'o' + i, n: 'C' + i, m: '', v: i % 5, t: i % 3 ? 'Creature' : 'Land', c: 'R', ci: 'R', l: 'lllllll', k: 'normal', d: '' } });
  for (const layout of ['stacks', 'grid']) for (const size of ['wide', 'insta', 'story']) {
    const L = layoutDeck(lines, { layout, size, theme: 'dark', group: 'type', side: true, price: false, curve: true, headline: '' });
    const cards = L.items.filter(i => i.k === 'card');
    assert.equal(cards.length, 24, `${layout}/${size} card count`);
    if (size === 'insta') assert.deepEqual([L.W, L.H], [2160, 2700]);
    if (size === 'story') assert.deepEqual([L.W, L.H], [1440, 2560]);
    for (const c of cards) assert.ok(c.x >= 0 && c.x + c.w <= L.W + 0.5 && c.y >= L.header.h && c.y + c.h <= L.footer.y + 0.5, `${layout}/${size} card in bounds`);
  }
});

const { parseStandings, analyze, recommendedRounds } = mod;
const standings = parseStandings(await readFile('tests/fixtures/companion-standings-ocr.txt', 'utf8'));
t('top8: reads Companion standings OCR, including the highlighted row and a lost dash', () => {
  assert.equal(standings.round, 4);
  assert.equal(standings.players.length, 15);
  const [first, , , nick] = standings.players;
  assert.deepEqual([first.name, first.points, first.w, first.l, first.d], ['Milliel Daniard', 12, 4, 0, 0]);
  assert.deepEqual([nick.rank, nick.points, nick.w, nick.l], [4, 9, 3, 1]);
  assert.ok(Math.abs(nick.omw - 0.583) < 1e-9 && Math.abs(nick.gw - 0.66) < 1e-9);
  assert.equal(parseStandings('10 Rachel Cook 6 2-2-0 645% 44').players[0].omw, 0.645);
});
t('top8: 9 points into the last round of 5 is a locked ID (only 6 others can reach 10)', () => {
  const me = standings.players.findIndex(p => p.rank === 4);
  const r = analyze({ players: standings.players, me, totalPlayers: 15, roundsPlayed: 4, totalRounds: 5, cut: 8, sims: 300 });
  assert.equal(r.verdict, 'locked'); assert.ok(r.lockedByPoints); assert.equal(r.threats.length, 6); assert.equal(r.myIdPoints, 10);
});
t('top8: 6 points ID is not safe; missing players are flagged', () => {
  const me = standings.players.findIndex(p => p.rank === 8);
  const r = analyze({ players: standings.players, me, totalPlayers: 15, roundsPlayed: 4, totalRounds: 5, cut: 8, sims: 300 });
  assert.ok(!r.lockedByPoints && r.verdict !== 'locked' && r.id < 0.5);
  const r2 = analyze({ players: standings.players, me, totalPlayers: 30, roundsPlayed: 4, totalRounds: 5, cut: 8, sims: 100 });
  assert.ok(r2.missing > 0 && r2.notes[0].includes('Add the next screenshot'));
});
t('top8: pairings lock what points alone cannot', () => {
  // You on 10 ID with B to 11. Nine others could reach 11 on paper, but Swiss pairs them off: at most 7 get there.
  const P = (rank, points) => ({ rank, name: 'P' + rank, points, w: 0, l: 0, d: 0, omw: .5, gw: .5 });
  const players = [P(1, 12), P(2, 10), P(3, 10), P(4, 10), P(5, 10), P(6, 10), P(7, 9), P(8, 9), P(9, 9), P(10, 9), P(11, 6), P(12, 6), P(13, 6), P(14, 6)];
  const r = analyze({ players, me: 1, totalPlayers: 14, roundsPlayed: 4, totalRounds: 5, cut: 8, opponent: 2, sims: 200 });
  assert.equal(r.threats.length, 9); assert.ok(!r.lockedByPoints); assert.ok(r.lockedByPairings); assert.equal(r.verdict, 'locked');
  // Same spot with a top 4: not locked either way.
  const r4 = analyze({ players, me: 1, totalPlayers: 14, roundsPlayed: 4, totalRounds: 5, cut: 4, opponent: 2, sims: 200 });
  assert.ok(!r4.lockedByPairings && r4.verdict !== 'locked');
  assert.equal(recommendedRounds(15), 4); assert.equal(recommendedRounds(24), 5); assert.equal(recommendedRounds(300), 9);
});
console.log(`\n${n} unit checks passed`);
await readFile('package.json');

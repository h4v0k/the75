// Outgoing email. Resend's HTTPS API when RESEND_API_KEY is set (the live setup); Google Workspace SMTP
// (smtp.gmail.com:465, implicit TLS, AUTH PLAIN with an app password) when SMTP_USER and SMTP_PASS are set instead.
// Off unless MAIL_FROM and one of those is set; every caller treats "off" as "do nothing".

const viaResend = env => !!env.RESEND_API_KEY;
export const mailOn = env => !!(env.MAIL_FROM && (viaResend(env) || (env.SMTP_USER && env.SMTP_PASS)));

const CRLF = '\r\n';
const enc = new TextEncoder();
const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const b64utf8 = text => b64(enc.encode(text));
const wrap76 = s => s.match(/.{1,76}/g)?.join(CRLF) || '';
/** What counts as an email address everywhere (signup, forgot, sending): no spaces, quotes, commas or brackets. */
export const ADDRESS = /^[^\s<>()[\]\\,;:"@]+@[^\s<>()[\]\\,;:"@]+\.[^\s<>()[\]\\,;:"@]+$/;

/** Header values may never contain a line break: that's how a header (or a whole message) gets injected. */
function safe(value, name) {
  const v = String(value ?? '');
  if (/[\r\n\0]/.test(v)) throw new Error(`Line break in ${name} header`);
  return v;
}
export const validEmail = v => typeof v === 'string' && v.length <= 254 && ADDRESS.test(v);
function address(value, name) {
  const v = safe(value, name).trim();
  if (!ADDRESS.test(v) || v.length > 254) throw new Error(`Bad ${name} address`);
  return v;
}
/** RFC 2047 encoded words for non-ASCII text, split so each word stays under 75 characters. */
export function encodeHeader(text) {
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const chars = [...text], words = [];
  for (let i = 0; i < chars.length; i += 11) words.push(`=?UTF-8?B?${b64utf8(chars.slice(i, i + 11).join(''))}?=`);
  return words.join(CRLF + ' ');
}

/** A complete RFC 5322 message: multipart/alternative with base64 text and HTML parts, CRLF throughout. */
export function buildMessage({ from, to, subject, text, html, date = new Date(), id = crypto.randomUUID() }) {
  const boundary = `t75-${crypto.randomUUID()}`;
  const part = (type, body) => [`--${boundary}`, `Content-Type: ${type}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', wrap76(b64utf8(body))].join(CRLF);
  return [
    `From: "the75" <${address(from, 'From')}>`,
    `To: <${address(to, 'To')}>`,
    `Subject: ${encodeHeader(safe(subject, 'Subject'))}`,
    `Date: ${date.toUTCString()}`,
    `Message-ID: <${safe(id, 'Message-ID')}@the75.gg>`,
    'MIME-Version: 1.0',
    // Tells mail servers and vacation responders this was sent by a machine: no auto-replies.
    'Auto-Submitted: auto-generated',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    // Plain text lines end in CRLF too, as mail clients expect once the base64 is decoded.
    part('text/plain', String(text).replace(/\r?\n/g, CRLF)),
    part('text/html', html),
    `--${boundary}--`,
    '',
  ].join(CRLF);
}

/** A line starting with "." would end DATA early, so it's doubled. Base64 bodies never start with one, but headers could. */
export const dotStuff = raw => raw.replace(/(^|\r\n)\./g, '$1..');

/** Reads complete SMTP replies, including multi-line ones ("250-..." lines until "250 ..."). */
function replies(readable) {
  const reader = readable.getReader(), dec = new TextDecoder();
  let buf = '';
  const next = async () => {
    const lines = [];
    for (;;) {
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
        lines.push(line);
        if (/^\d{3}( |$)/.test(line)) return { code: +line.slice(0, 3), text: lines.join(' ') };
        if (!/^\d{3}-/.test(line)) throw new Error('Bad SMTP reply');
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('SMTP connection closed');
      buf += dec.decode(value, { stream: true });
      if (buf.length > 64 * 1024) throw new Error('SMTP reply too long');
    }
  };
  return { next, release: () => { try { reader.releaseLock(); } catch { /* already released */ } } };
}

/** The SMTP conversation over any {readable, writable} pair: the real socket, or a fake one in tests. */
export async function smtpDialog(socket, { user, pass, from, to, raw, helo = 'the75.gg' }) {
  const r = replies(socket.readable), w = socket.writable.getWriter();
  const expect = async (...codes) => {
    const reply = await r.next();
    // The server's own words only: never echo what we sent (the AUTH line holds the password).
    if (!codes.includes(reply.code)) throw new Error(`SMTP ${reply.code}: ${reply.text.slice(0, 200)}`);
    return reply;
  };
  const say = async (line, ...codes) => { await w.write(enc.encode(line + CRLF)); return expect(...codes); };
  try {
    await expect(220);
    await say(`EHLO ${helo}`, 250);
    await say(`AUTH PLAIN ${b64utf8(`\0${user}\0${pass}`)}`, 235);
    await say(`MAIL FROM:<${address(from, 'From')}>`, 250);
    await say(`RCPT TO:<${address(to, 'To')}>`, 250, 251);
    await say('DATA', 354);
    await w.write(enc.encode(dotStuff(raw.endsWith(CRLF) ? raw : raw + CRLF) + '.' + CRLF));
    await expect(250);
    await say('QUIT', 221).catch(() => {}); // the message is already accepted
  } finally {
    r.release();
    try { w.releaseLock(); } catch { /* already released */ }
  }
}

/** Sends one email. Returns false (and does nothing) when mail isn't set up. env.MAILER replaces SMTP in tests;
 *  `opts` lets tests swap the socket and the timeout. */
export async function sendMail(env, { to, subject, text, html }, opts = {}) {
  if (!mailOn(env)) return false;
  const raw = buildMessage({ from: env.MAIL_FROM, to, subject, text, html });
  if (env.MAILER?.send) { await env.MAILER.send({ to, subject, text, html, raw }); return true; }
  if (viaResend(env)) return sendResend(env, { to, subject, text, html }, opts);
  // Imported here, not at the top, so Node can load the Worker for tests without Cloudflare's runtime.
  const connect = opts.connect || (await import('cloudflare:sockets')).connect;
  const socket = connect({ hostname: 'smtp.gmail.com', port: 465 }, { secureTransport: 'on' });
  let timer;
  // A failed connect rejects `opened`; awaiting it here (and catching the loser of the race) leaves nothing unhandled.
  const work = (async () => {
    await socket.opened;
    await smtpDialog(socket, { user: env.SMTP_USER, pass: env.SMTP_PASS, from: env.MAIL_FROM, to, raw });
  })();
  work.catch(() => {});
  try {
    await Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(new Error('SMTP timed out')), opts.timeoutMs ?? 10000); })]);
  } finally {
    clearTimeout(timer);
    try { await socket.close(); } catch { /* already closed */ }
  }
  return true;
}

/** Resend's API (https://resend.com/docs/api-reference/emails/send-email). The same header checks as SMTP apply. */
async function sendResend(env, { to, subject, text, html }, opts = {}) {
  buildMessage({ from: env.MAIL_FROM, to, subject, text, html }); // throws on bad addresses or line breaks in headers
  const res = await (opts.fetch || fetch)('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: `the75 <${env.MAIL_FROM}>`, to: [to], subject, text, html }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 10000),
  });
  // Never echo the key; Resend's error body says what was wrong (unverified domain, bad address, limit).
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return true;
}

/* ---------------- the emails themselves ---------------- */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SLOGAN = '60 main · 15 side · 0 excuses';

/** Short, plain email: a few lines, one optional teal button, the "ignore this" note and the slogan. Inline styles only. */
function layout({ subject, lines, button, url, ignore = 'If you didn’t ask for this, you can ignore this email.' }) {
  const text = ['[the75]', '', ...lines.flatMap(l => [l, '']), ...(url ? [`${button}: ${url}`, ''] : []), ignore, '', '--', `the75 · ${SLOGAN}`].join('\n');
  const p = 'margin:0 0 16px;font:16px/1.5 -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Arial,sans-serif;color:#1d2125';
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f4f6f7">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px">
<p style="${p};font-weight:800;font-size:20px;color:#09705c">[the75]</p>
${lines.map(l => `<p style="${p}">${esc(l)}</p>`).join('\n')}
${url ? `<p style="margin:24px 0"><a href="${esc(url)}" style="display:inline-block;background:#09705c;color:#ffffff;text-decoration:none;font:700 16px/1 -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Arial,sans-serif;padding:14px 22px;border-radius:8px">${esc(button)}</a></p>
<p style="${p};font-size:13px;color:#5b636b">Or paste this link into your browser:<br><span style="word-break:break-all">${esc(url)}</span></p>` : ''}
<p style="${p};font-size:13px;color:#5b636b">${esc(ignore)}</p>
<p style="margin:24px 0 0;font:600 12px/1.4 -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Arial,sans-serif;color:#5b636b;letter-spacing:.04em">the75 · ${SLOGAN}</p>
</div></body></html>`;
  return { subject, text, html };
}

export const resetEmail = url => layout({
  subject: 'Reset your the75 password',
  lines: ['Someone asked to reset the password for your the75 account. The link works once, for the next hour.'],
  button: 'Choose a new password', url,
});
export const passwordChangedEmail = (site, removedPasskeys = 0) => layout({
  subject: 'Your the75 password was changed',
  lines: [
    `The password for your the75 account was just reset. Every device was signed out${removedPasskeys ? `, and the account’s ${removedPasskeys === 1 ? 'passkey was' : `${removedPasskeys} passkeys were`} removed` : ''}.`,
    `If that wasn’t you, reset it again at ${site}/forgot and tell us using “Report an issue” on the site.`,
  ],
  ignore: 'If you made this change, you can ignore this email.',
});
export const confirmEmail = url => layout({
  subject: 'Confirm your email for the75',
  lines: ['Confirm this is your email so you can always get back into your the75 account. The link works for 24 hours.'],
  button: 'Confirm my email', url,
});

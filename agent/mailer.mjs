// Sends the order code email (agent/email-code.mjs).
// With RESEND_API_KEY set: sends through Resend from SIENA_MAIL_FROM (a sender on a domain verified in Resend).
// Without it: the code goes to an in-memory outbox that only the admin can read at GET /admin/outbox?key=..., so the
// demo works before a mail provider is connected. Outbox entries expire with the code and never touch the disk.
const BRAND = 'Bad Birdie';
const OUTBOX_MAX = 50;
const outbox = [];

export function codeEmail({ code, ttlMinutes }) {
  const subject = `Your ${BRAND} code: ${code}`;
  const text = `Use ${code} to see your orders in the ${BRAND} chat. It expires in ${ttlMinutes} minutes.\n\nIf you didn't ask for this, you can ignore this email.`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#111;max-width:420px">
<p>Use this code to see your orders in the ${BRAND} chat:</p>
<p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:18px 0">${code}</p>
<p>It expires in ${ttlMinutes} minutes.</p>
<p style="color:#666;font-size:13px">If you didn't ask for this, you can ignore this email.</p></div>`;
  return { subject, text, html };
}

// Demo inbox (Ricky, Nov 30): codes sent to a demo customer's address (the synthetic heroes are all @ferrisworks.dev)
// also come back to the chat, which shows them as a simulated email notification, so the demo needs no real inbox.
// SIENA_DEMO_INBOX lists the domains (comma-separated); "off" turns it off. Real shoppers' addresses never match.
export function isDemoInbox(email, env = process.env) {
  const v = (env.SIENA_DEMO_INBOX ?? 'ferrisworks.dev').trim().toLowerCase();
  if (!v || v === 'off') return false;
  const domain = String(email ?? '').toLowerCase().split('@')[1];
  return !!domain && v.split(',').map((d) => d.trim()).filter(Boolean).includes(domain);
}

export const mailMode = (env = process.env) => (env.RESEND_API_KEY && env.SIENA_MAIL_FROM ? 'resend' : 'outbox');

export function readOutbox(now = Date.now()) {
  while (outbox.length && outbox[0].expiresAt < now) outbox.shift();
  return outbox.slice().reverse();
}

export async function sendCodeEmail({ to, code, ttlMinutes }, { env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const msg = codeEmail({ code, ttlMinutes });
  if (mailMode(env) === 'outbox') {
    outbox.push({ to, code, at: new Date(now).toISOString(), expiresAt: now + ttlMinutes * 60_000 });
    if (outbox.length > OUTBOX_MAX) outbox.shift();
    return { mode: 'outbox' };
  }
  const r = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.SIENA_MAIL_FROM, to: [to], subject: msg.subject, text: msg.text, html: msg.html }),
  });
  if (!r.ok) throw new Error(`resend ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return { mode: 'resend' };
}

export function outboxHtml(rows) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const body = rows.length
    ? rows.map((r) => `<tr><td>${esc(r.to)}</td><td style="font:600 20px ui-monospace,monospace;letter-spacing:3px">${esc(r.code)}</td><td>${esc(r.at.slice(11, 19))} UTC</td></tr>`).join('')
    : '<tr><td colspan="3">No codes in the last 10 minutes.</td></tr>';
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Code outbox</title><meta http-equiv="refresh" content="5">
<style>body{font:15px -apple-system,Segoe UI,sans-serif;margin:24px;color:#111;background:#fff}td,th{padding:8px 12px;border-bottom:1px solid #eee;text-align:left}p{color:#666}</style>
<h1>Code outbox</h1><p>Order codes the chat would have emailed. No mail provider is connected (set RESEND_API_KEY and SIENA_MAIL_FROM). Refreshes every 5 seconds; codes drop off when they expire.</p>
<table><tr><th>To</th><th>Code</th><th>Sent</th></tr>${body}</table>`;
}

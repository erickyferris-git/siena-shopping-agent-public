// Order access by emailed code (Ricky, Nov 30): a shopper without the order number types the email on their orders,
// gets a 6-digit code at that address, and types it back. A match proves they read that inbox, which is the same proof
// Shopify's own customer accounts use, so the session goes to full like order number plus email does.
//
// Anyone can type anyone's email, so:
//   - The reply is the same whether or not the email has orders, and no email is sent when it has none.
//   - The send runs without being awaited, so the reply takes the same time either way.
//   - The model never sees the code. check_email_code only accepts a code that appears in the shopper's latest message.
//   - Limits: one live code per chat (a new send replaces it), 10 minutes, 5 tries per code, 3 sends per chat,
//     5 sends per email per hour across all chats (in memory, per server process).
//   - Only hashes of the code are kept. The email is kept on the session only, never in the logs (emailHash).
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { emailHash } from './pending.mjs';

export const CODE_TTL_MS = 10 * 60_000;
export const MAX_CODE_TRIES = 5;
export const MAX_SENDS_PER_SESSION = 3;
export const MAX_SENDS_PER_EMAIL_HOUR = 5;

const hashCode = (sessionId, code) => createHash('sha256').update(`code:${sessionId}:${code}`).digest();
export const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

// The 6-digit codes in a message ("it's 042 917" counts as 042917). Order numbers are 4 digits, so they never match.
export function codesInText(text) {
  const t = String(text ?? '');
  const out = new Set((t.match(/\b\d{6}\b/g) ?? []));
  for (const m of t.match(/\b\d{3}[\s-]\d{3}\b/g) ?? []) out.add(m.replace(/\D/g, ''));
  return [...out];
}
export const redactCodes = (s) => String(s ?? '').replace(/\b\d{3}[\s-]?\d{3}\b/g, '[code]');

// Sends per email hash in the last hour, shared by every chat on this server.
export function createSendLimiter({ max = MAX_SENDS_PER_EMAIL_HOUR, windowMs = 3600_000 } = {}) {
  const sends = new Map();
  return {
    allow(hash, now = Date.now()) {
      const recent = (sends.get(hash) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= max) { sends.set(hash, recent); return false; }
      recent.push(now);
      sends.set(hash, recent);
      return true;
    },
  };
}
const defaultLimiter = createSendLimiter();

// Starts a code for the email. Returns { ok, reason } for the tool result; never says whether the email has orders.
// lookupEmail(email) -> { customerId } | null. sendMail({ to, code, ttlMinutes }) -> Promise.
// demoInbox(email) -> true for demo customers: the code is also put on session.demoMail for the chat's simulated email.
export async function startCode(session, email, { lookupEmail, sendMail, limiter = defaultLimiter, now = Date.now(), log = () => {}, demoInbox = () => false }) {
  session.codeSends = (session.codeSends ?? 0) + 1;
  if (session.codeSends > MAX_SENDS_PER_SESSION) return { ok: false, reason: 'session_limit' };
  const hash = emailHash(email);
  if (!limiter.allow(hash, now)) return { ok: false, reason: 'email_limit' };
  let hit = null;
  try { hit = await lookupEmail(email); } catch (e) { log({ type: 'email_code_lookup_error', error: e.message }); return { ok: false, reason: 'lookup_error' }; }
  const code = newCode();
  // A miss still gets a live code record, so a guess at it fails the same way as a wrong code for a real customer.
  session.emailCode = { email, emailHash: hash, customerId: hit?.customerId ?? null, codeHash: hashCode(session.id, code), expiresAt: now + CODE_TTL_MS, tries: 0 };
  log({ type: 'email_code_sent', emailHash: hash, known: !!hit });
  if (hit) {
    if (demoInbox(email)) session.demoMail = { to: email, code };
    Promise.resolve().then(() => sendMail({ to: email, code, ttlMinutes: CODE_TTL_MS / 60_000 }))
      .catch((e) => log({ type: 'email_code_send_error', emailHash: hash, error: e.message }));
  }
  return { ok: true };
}

// Checks a code from the shopper's latest message. Returns { ok, reason, email, customerId }.
export function checkCode(session, code, { now = Date.now() } = {}) {
  const c = session.emailCode;
  if (!c) return { ok: false, reason: 'no_code' };
  if (now > c.expiresAt) return { ok: false, reason: 'expired' };
  if (c.tries >= MAX_CODE_TRIES) return { ok: false, reason: 'too_many' };
  c.tries++;
  const given = String(code ?? '').replace(/\D/g, '');
  const match = given.length === 6 && timingSafeEqual(hashCode(session.id, given), c.codeHash);
  if (!match || !c.customerId) return { ok: false, reason: 'wrong', triesLeft: MAX_CODE_TRIES - c.tries };
  session.emailCode = null; // one use
  return { ok: true, email: c.email, customerId: c.customerId };
}

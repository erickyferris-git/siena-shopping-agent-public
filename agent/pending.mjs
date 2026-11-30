// Remember by email, save-only (plan step 11d). Anyone can type anyone's email, so a typed email is never proof:
// what the shopper tells us after giving it is saved under pending:<hash>, a key nothing ever reads from. The chat
// never says whether the email belongs to a customer, because it never looks.
//
// Pending rows move to the real record (customer:<ref> or email:<address>) only when the email is proven by the same
// browser or chat that typed it:
//   - sign-in, chat verification (order number plus email) or the Klaviyo cookie (Ricky, Nov 23) resolving to that
//     email, in the same session or on the same remembered device; or
//   - an order carrying that chat's siena_conv whose email is that email.
// "Same browser or chat" matters: otherwise a stranger could type someone's email, and that person's next sign-in
// anywhere would pull the stranger's sizes into their record.
//
// A yes to brand emails follows the same rule (consents.jsonl, keyed by the pending hash): it goes to Klaviyo only once
// the email is proven, because Klaviyo's subscribe call clears earlier unsubscribes for the address (agent/klaviyo.mjs).
//
// Each move is logged once (promotions.jsonl) as chat_email_stitch. Only the hash of a typed email is kept; emails are
// redacted from logged shopper text (redactEmails).
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { RUNTIME, convRef } from './runtime.mjs';
import { DEVICE_INTEREST_TYPES } from './device.mjs';

export const MAX_REMEMBER_ATTEMPTS = 3;
const EMAIL_SRC = '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}';
export const redactEmails = (s) => String(s ?? '').replace(new RegExp(EMAIL_SRC, 'g'), '[email]');
export const emailHash = (email) => createHash('sha256').update(`email:${String(email).trim().toLowerCase()}`).digest('hex').slice(0, 32);
export const pendingKey = (email) => (email ? `pending:${emailHash(email)}` : null);

// The email as the shopper typed it in their latest message, or null. The model can't invent one.
export function emailInText(email, text) {
  const want = String(email ?? '').trim().toLowerCase();
  if (!want) return null;
  const found = String(text ?? '').match(new RegExp(EMAIL_SRC, 'g')) ?? [];
  return found.find((e) => e.toLowerCase() === want) ?? null;
}

// A yes to brand emails, in the shopper's own latest message. Remembering a size is not a newsletter sign-up.
const MARKETING_RX = /\b(send me (the |your )?emails?|sign me up|subscribe|yes,? (please )?(send|to) (me )?(the )?emails?|emails? (are|is|would be) (fine|ok|okay|good|great)|also send me emails)\b/i;
export const saysMarketingYes = (text) => MARKETING_RX.test(String(text ?? '')) && !/\b(no|nope|don'?t|do not|never)\b/i.test(String(text ?? ''));

// Interest types a pending key may hold: the same short list as a shared device, since the email is unproven.
export const PENDING_INTEREST_TYPES = DEVICE_INTEREST_TYPES;

export function createPromotionFileStore(file = join(RUNTIME, 'promotions.jsonl')) {
  let ids = null;
  const load = () => {
    if (ids) return ids;
    ids = new Set(existsSync(file) ? readFileSync(file, 'utf8').split('\n').flatMap((l) => { try { return [JSON.parse(l).id]; } catch { return []; } }) : []);
    return ids;
  };
  return {
    has: (id) => load().has(id),
    save(row) { load().add(row.id); mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, JSON.stringify(row) + '\n'); },
  };
}
export function createPromotionMemoryStore() {
  const rows = [];
  return { rows, has: (id) => rows.some((r) => r.id === id), save: (r) => rows.push(r) };
}

const rowId = (r, toKey) => [r.key, toKey, r.at, r.category ?? r.type, r.dept ?? '', r.value ?? ''].join('|');

// Move pending rows for this email that pass `match` into toKey. A fit fact is skipped when toKey already has a newer
// one for the same kind of item, so an old chat answer never overrides what the customer said since.
// Returns { sizes, preferences }.
export function promote({ email, toKey, match, fitStore, interestStore, promotionStore, via, now = new Date().toISOString() }) {
  const pk = pendingKey(email);
  const out = { sizes: 0, preferences: 0 };
  if (!pk || !toKey || toKey.startsWith('pending:')) return out;
  const existing = new Map((fitStore.load(toKey) ?? []).map((f) => [`${f.category}|${f.dept ?? ''}`, f]));
  for (const r of (fitStore.all?.(pk) ?? []).filter(match)) {
    const id = rowId(r, toKey);
    if (promotionStore.has(id)) continue;
    const newer = existing.get(`${r.category}|${r.dept ?? ''}`);
    if (!(newer && String(newer.at) >= String(r.at))) { fitStore.save({ ...r, key: toKey, promotedFrom: 'pending', promotedAt: now, promotedVia: via }); out.sizes++; }
    promotionStore.save({ id, at: now, from: pk, to: toKey, via });
  }
  for (const r of (interestStore.all?.(pk) ?? []).filter(match)) {
    const id = rowId(r, toKey);
    if (promotionStore.has(id)) continue;
    interestStore.save({ ...r, key: toKey, promotedFrom: 'pending', promotedAt: now, promotedVia: via });
    promotionStore.save({ id, at: now, from: pk, to: toKey, via });
    out.preferences++;
  }
  return out;
}

// Consents waiting for proof: { key: pending:<hash>, at, sessionId, device, quote }. Same file and memory shapes as above.
export function createConsentFileStore(file = join(RUNTIME, 'consents.jsonl')) {
  return {
    all(key) {
      if (!key || !existsSync(file)) return [];
      return readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { const r = JSON.parse(l); return r.key === key ? [r] : []; } catch { return []; } });
    },
    save(row) { mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, JSON.stringify(row) + '\n'); },
  };
}
export function createConsentMemoryStore(initial = []) {
  const rows = [...initial];
  return { rows, all: (key) => rows.filter((r) => r.key === key), save: (r) => rows.push(r) };
}

// Send a waiting yes to Klaviyo once this email is proven by the same browser or chat. Marked done only after Klaviyo
// accepts it, so a missing key or an error is retried at the next proof (or the next order check).
export async function sendProvenConsents({ email, match, consentStore, promotionStore, subscribe, via, log = () => {} }) {
  const pk = pendingKey(email);
  if (!pk || !consentStore || !subscribe) return { sent: false };
  const rows = consentStore.all(pk).filter(match);
  if (!rows.length) return { sent: false };
  const id = `consent|${pk}`;
  if (promotionStore.has(id)) return { sent: false, already: true };
  let r;
  try { r = await subscribe(email); } catch (e) { r = { ok: false, detail: e.message }; }
  if (r.ok) promotionStore.save({ id, at: new Date().toISOString(), from: pk, to: 'klaviyo', via });
  log({ type: r.ok ? 'klaviyo_subscribed' : 'klaviyo_subscribe_failed', via, status: r.status ?? null, skipped: r.skipped ?? null, detail: r.detail ?? null });
  return { sent: !!r.ok, result: r };
}

// Same browser or chat that typed the email.
export const sameBrowserOrChat = ({ sessionId, deviceKey }) => (r) => (!!sessionId && r.sessionId === sessionId) || (!!deviceKey && r.device === deviceKey);

// Orders from chats (shop.chatOrders): promote when the order's email matches a pending email typed in that chat.
// refByGid maps a Shopify customer id to our customer ref; without one the target is the email key.
export async function promoteFromOrders({ orders, refByGid = {}, fitStore, interestStore, promotionStore, consentStore = null, subscribe = null, log = () => {} }) {
  let moved = 0;
  for (const o of orders ?? []) {
    if (!o.email || !o.conv) continue;
    const ref = o.customerId ? refByGid[String(o.customerId).split('/').pop()] : null;
    const toKey = ref ? `customer:${ref}` : `email:${o.email.toLowerCase()}`;
    const match = (row) => !!row.sessionId && convRef(row.sessionId) === o.conv;
    const r = promote({ email: o.email, toKey, match, fitStore, interestStore, promotionStore, via: 'order' });
    if (r.sizes || r.preferences) { moved++; log({ type: 'chat_email_stitch', via: 'order', order: o.name, toKind: toKey.split(':')[0], ...r }); }
    await sendProvenConsents({ email: o.email, match, consentStore, promotionStore, subscribe, via: 'order', log });
  }
  return moved;
}

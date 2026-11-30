// node --test agent/
// Remember by email, save-only (plan step 11d), offline: the email check, redaction, the tool, and the promotion rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emailInText, redactEmails, pendingKey, saysMarketingYes, promote, promoteFromOrders, sameBrowserOrChat, createPromotionMemoryStore, createConsentMemoryStore, sendProvenConsents } from './pending.mjs';
import { subscribeBody, subscribeEmail, KLAVIYO_URL, KLAVIYO_REVISION } from './klaviyo.mjs';
import { createMemoryStore } from './fit-facts.mjs';
import { createInterestMemoryStore } from './interests.mjs';
import { deviceKey } from './device.mjs';
import { runTool } from './tools.mjs';
import { convRef } from './runtime.mjs';

const EMAIL = 'maya@ferrisworks.dev';
const PK = pendingKey(EMAIL);
const DEV = deviceKey('e1a1e1a1e1a1e1a1e1a1e1a1e1a1e1a1');

test('the email must be in the shopper\'s own message, any case', () => {
  assert.equal(emailInText('Maya@FerrisWorks.dev', "Sure, it's maya@ferrisworks.dev"), 'maya@ferrisworks.dev');
  assert.equal(emailInText(EMAIL, 'Sure, use my usual one'), null);
  assert.equal(emailInText(EMAIL, 'it is someone@else.com'), null);
  assert.equal(pendingKey('MAYA@ferrisworks.dev '), PK, 'hash ignores case and spaces');
  assert.ok(!PK.includes('maya'));
});

test('emails are redacted from logged text', () => {
  assert.equal(redactEmails('Sure, maya@ferrisworks.dev and a.b+c@x.co.uk'), 'Sure, [email] and [email]');
});

test('marketing yes needs the shopper to say it', () => {
  assert.ok(saysMarketingYes('Yes, send me emails'));
  assert.ok(saysMarketingYes('sign me up'));
  assert.ok(!saysMarketingYes('Yes, remember it'));
  assert.ok(!saysMarketingYes("No thanks, don't send me emails"));
});

const anonSession = (over = {}) => ({
  id: 'ses_typed', identity: { tier: 'anonymous', customerRef: null, source: 'none' }, now: Date.parse('2026-11-27T19:00:00Z'),
  turn: 2, log: [], signals: {}, lastUserText: `Sure, it's ${EMAIL}`, rememberAttempts: 0, pending: null,
  device: { key: DEV, remembered: false }, fitStore: createMemoryStore(), interestStore: createInterestMemoryStore(),
  fitFacts: [{ category: 'tops', dept: 'men', brand: 'FootJoy', theirSize: 'L', size: 'L', at: '2026-11-27T19:00:00Z', sessionId: 'ses_typed', device: DEV }],
  interests: [{ type: 'color', value: 'navy', sessionId: 'ses_typed' }, { type: 'carted', value: 'core-polo-lush-out', sessionId: 'ses_typed' }],
  ...over,
});

test('scope email saves this chat\'s size under the pending key, never under the customer', async () => {
  const s = anonSession();
  // Something already on file for the real customer must not reach the reply or change.
  s.fitStore.save({ key: 'customer:maya', category: 'womens_bottoms', size: 'M', at: '2026-06-01T00:00:00Z' });
  const r = await runTool('remember_shopper', { scope: 'email', consent_quote: EMAIL, email: EMAIL }, s);
  assert.equal(r.remembered, true);
  assert.ok(!JSON.stringify(r).match(/\bM\b|skort|maya(?!@)/i), 'result says nothing about the record');
  assert.deepEqual(s.fitStore.rows.filter((x) => x.key === PK).map((x) => x.size), ['L']);
  assert.deepEqual(s.interestStore.rows.map((x) => [x.key, x.type]), [[PK, 'color']], 'no carted items under an unproven email');
  assert.equal(s.fitStore.rows.filter((x) => x.key === 'customer:maya').length, 1);
  assert.equal(s.pending.key, PK);
});

test('same reply for a known and an unknown email', async () => {
  const a = await runTool('remember_shopper', { scope: 'email', consent_quote: EMAIL, email: EMAIL }, anonSession());
  const other = 'nobody@example.com';
  const b = await runTool('remember_shopper', { scope: 'email', consent_quote: other, email: other }, anonSession({ lastUserText: other }));
  assert.deepEqual(a, b);
});

test('scope email refuses an email not in the message, and stops after 3 tries', async () => {
  const s = anonSession({ lastUserText: 'use my usual email' });
  assert.equal((await runTool('remember_shopper', { scope: 'email', consent_quote: 'x', email: EMAIL }, s)).remembered, false);
  assert.equal(s.fitStore.rows.length, 0);
  for (let i = 0; i < 3; i++) await runTool('remember_shopper', { scope: 'email', consent_quote: 'x', email: EMAIL }, s);
  s.lastUserText = EMAIL;
  assert.match((await runTool('remember_shopper', { scope: 'email', consent_quote: EMAIL, email: EMAIL }, s)).message, /Too many/);
});

test('scope marketing needs a saved email and a yes in the message', async () => {
  const s = anonSession({ consentStore: createConsentMemoryStore() });
  assert.equal((await runTool('remember_shopper', { scope: 'marketing', consent_quote: 'Yes, send me emails', email: null }, s)).recorded, false);
  await runTool('remember_shopper', { scope: 'email', consent_quote: EMAIL, email: EMAIL }, s);
  s.lastUserText = 'No thanks';
  assert.equal((await runTool('remember_shopper', { scope: 'marketing', consent_quote: 'No thanks', email: null }, s)).recorded, false);
  s.lastUserText = 'Yes, send me emails';
  const r = await runTool('remember_shopper', { scope: 'marketing', consent_quote: 'Yes, send me emails', email: null }, s);
  assert.equal(r.recorded, true);
  assert.match(r.note, /do not say they are signed up/);
  assert.deepEqual(s.consentStore.rows.map((c) => [c.key, c.sessionId]), [[PK, 'ses_typed']], 'held under the pending hash, not sent');
});

const stores = () => ({ fitStore: createMemoryStore(), interestStore: createInterestMemoryStore(), promotionStore: createPromotionMemoryStore() });
const pendingRow = (over = {}) => ({ key: PK, category: 'tops', dept: 'men', size: 'L', at: '2026-11-27T19:00:00Z', sessionId: 'ses_typed', device: DEV, ...over });

test('promotion: only rows typed in the same chat or on the same browser move', () => {
  const st = stores();
  st.fitStore.save(pendingRow());
  st.fitStore.save(pendingRow({ sessionId: 'ses_stranger', device: deviceKey('f'.repeat(32)), size: 'XS', category: 'outerwear' }));
  const moved = promote({ email: EMAIL, toKey: 'customer:maya', match: sameBrowserOrChat({ sessionId: 'ses_later', deviceKey: DEV }), ...st, via: 'signed_in' });
  assert.deepEqual(moved, { sizes: 1, preferences: 0 });
  assert.deepEqual(st.fitStore.load('customer:maya').map((f) => f.size), ['L']);
});

test('promotion: a sign-in somewhere else moves nothing', () => {
  const st = stores();
  st.fitStore.save(pendingRow());
  const moved = promote({ email: EMAIL, toKey: 'customer:maya', match: sameBrowserOrChat({ sessionId: 'ses_other', deviceKey: deviceKey('0'.repeat(32)) }), ...st, via: 'signed_in' });
  assert.deepEqual(moved, { sizes: 0, preferences: 0 });
  assert.equal(st.fitStore.load('customer:maya').length, 0);
});

test('promotion runs once, and never overrides a newer fact the customer gave', () => {
  const st = stores();
  st.fitStore.save(pendingRow({ at: '2026-11-01T00:00:00Z' }));
  st.fitStore.save({ key: 'customer:maya', category: 'tops', dept: 'men', size: 'XL', at: '2026-11-20T00:00:00Z' });
  const match = sameBrowserOrChat({ sessionId: 'ses_typed' });
  promote({ email: EMAIL, toKey: 'customer:maya', match, ...st, via: 'verified' });
  promote({ email: EMAIL, toKey: 'customer:maya', match, ...st, via: 'verified' });
  assert.deepEqual(st.fitStore.load('customer:maya').map((f) => f.size), ['XL']);
  assert.equal(st.promotionStore.rows.length, 1);
});

test('an order from that chat with that email proves it', async () => {
  const st = stores();
  st.fitStore.save(pendingRow());
  const orders = [
    { name: '#2001', conv: convRef('ses_other'), email: EMAIL, customerId: 'gid://shopify/Customer/1' },
    { name: '#2002', conv: convRef('ses_typed'), email: 'someone@else.com', customerId: null },
    { name: '#2003', conv: convRef('ses_typed'), email: EMAIL, customerId: 'gid://shopify/Customer/77' },
  ];
  const n = await promoteFromOrders({ orders, refByGid: { 77: 'maya' }, ...st });
  assert.equal(n, 1);
  assert.deepEqual(st.fitStore.load('customer:maya').map((f) => f.size), ['L']);
});

// ---------- Klaviyo ----------
test('Klaviyo request: subscribe body, list, headers, no consented_at or historical import', async () => {
  const b = subscribeBody(EMAIL, 'Y6nRLr');
  assert.equal(b.data.type, 'profile-subscription-bulk-create-job');
  assert.deepEqual(b.data.relationships.list.data, { type: 'list', id: 'Y6nRLr' });
  const prof = b.data.attributes.profiles.data[0].attributes;
  assert.deepEqual(prof.subscriptions, { email: { marketing: { consent: 'SUBSCRIBED' } } });
  assert.ok(!JSON.stringify(b).includes('consented_at') && !JSON.stringify(b).includes('historical_import'));
  let seen;
  const r = await subscribeEmail(EMAIL, { key: 'pk_test', listId: 'Y6nRLr', fetchImpl: async (url, o) => { seen = { url, o }; return { status: 202 }; } });
  assert.deepEqual(r, { ok: true, status: 202 });
  assert.equal(seen.url, KLAVIYO_URL);
  assert.equal(seen.o.headers.Authorization, 'Klaviyo-API-Key pk_test');
  assert.equal(seen.o.headers.revision, KLAVIYO_REVISION);
  assert.deepEqual(await subscribeEmail(EMAIL, { key: '', listId: 'x' }), { ok: false, skipped: 'not_configured' });
});

test('a waiting yes goes to Klaviyo only once proven from the same chat or browser, and only once', async () => {
  const consentStore = createConsentMemoryStore([{ key: PK, at: '2026-11-27T19:00:00Z', sessionId: 'ses_typed', device: DEV }]);
  const promotionStore = createPromotionMemoryStore();
  const sent = [];
  const subscribe = async (e) => { sent.push(e); return { ok: true, status: 202 }; };
  const elsewhere = await sendProvenConsents({ email: EMAIL, match: sameBrowserOrChat({ sessionId: 'ses_other', deviceKey: deviceKey('0'.repeat(32)) }), consentStore, promotionStore, subscribe });
  assert.equal(elsewhere.sent, false);
  assert.equal(sent.length, 0, 'a sign-in elsewhere sends nothing');
  const same = sameBrowserOrChat({ sessionId: 'ses_later', deviceKey: DEV });
  assert.equal((await sendProvenConsents({ email: EMAIL, match: same, consentStore, promotionStore, subscribe })).sent, true);
  assert.equal((await sendProvenConsents({ email: EMAIL, match: same, consentStore, promotionStore, subscribe })).already, true);
  assert.deepEqual(sent, [EMAIL]);
});

test('not configured or a Klaviyo error is retried at the next proof', async () => {
  const consentStore = createConsentMemoryStore([{ key: PK, at: '1', sessionId: 'ses_typed', device: null }]);
  const promotionStore = createPromotionMemoryStore();
  const match = sameBrowserOrChat({ sessionId: 'ses_typed' });
  await sendProvenConsents({ email: EMAIL, match, consentStore, promotionStore, subscribe: async () => ({ ok: false, skipped: 'not_configured' }) });
  await sendProvenConsents({ email: EMAIL, match, consentStore, promotionStore, subscribe: async () => ({ ok: false, status: 400, detail: 'bad' }) });
  assert.equal((await sendProvenConsents({ email: EMAIL, match, consentStore, promotionStore, subscribe: async () => ({ ok: true, status: 202 }) })).sent, true);
});

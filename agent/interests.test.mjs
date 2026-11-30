// Interests: what the tag may save, what matches the live catalog, the holdout, and the discount audit. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractInterests, matchHighlights, createInterestMemoryStore, inHoldout, auditOffers, interestNote, words } from './interests.mjs';
import { buildContext } from './context.mjs';

const v = (size, price, { compareAtPrice = null, inStock = 10, restockDate = null } = {}) => ({ id: `v-${size}`, size, price, compareAtPrice, inStock, available: inStock > 0, restockDate });
const prod = (handle, title, over = {}) => ({ handle, title, type: 'Polo', dept: 'women', tags: [], price: 90, compareAtPrice: null, onSale: false, finalSale: false, variants: [v('S', 90), v('M', 90)], ...over });

const skort = prod('tour-skort-graystone', 'Tour Skort - Graystone', { type: 'Skort', variants: [v('S', 98), v('M', 98, { inStock: 0, restockDate: '2026-12-12' })] });
const salePolo = prod('sl-core-polo-dark-navy', 'SL Core Sleeveless Polo - Dark Navy', { price: 63, compareAtPrice: 90, onSale: true, finalSale: true, variants: [v('S', 63, { compareAtPrice: 90 }), v('M', 63, { compareAtPrice: 90, inStock: 2 })] });
const pinkPolo = prod('sl-core-polo-pink', 'SL Core Sleeveless Polo - Pink', { price: 60, compareAtPrice: 85, onSale: true, variants: [v('M', 60, { compareAtPrice: 85 })] });
const catalog = new Map([skort, salePolo, pinkPolo].map((p) => [p.handle, p]));

test('words folds plurals and drops punctuation', () => {
  assert.deepEqual(words('Sleeveless polos!'), ['sleeveless', 'polo']);
  assert.deepEqual(words('dress'), ['dress']);
});

test('tag lines are kept only when the data backs them, and the tag is stripped', () => {
  const reply = 'M is out until Dec 12.\n<shopper_wants>waitlist | tour-skort-graystone | M\nstyle | sleeveless polos\ncolor | navy\nbudget | 80\ndeals | yes</shopper_wants>\n<products>tour-skort-graystone</products>';
  const r = extractInterests(reply, { userText: 'Do you have sleeveless polos in navy under $80? Any discount codes?', catalog, seen: new Set(['tour-skort-graystone']) });
  assert.equal(r.text, 'M is out until Dec 12.\n<products>tour-skort-graystone</products>');
  assert.deepEqual(r.interests.map((i) => [i.type, i.value, i.size]), [['waitlist', 'tour-skort-graystone', 'M'], ['style', 'sleeveless polo', null], ['color', 'navy', null], ['budget', '80', null], ['deals', 'yes', null]]);
  assert.equal(r.interests[0].restockDate, '2026-12-12');
});

test('drops what the shopper did not say or the catalog does not support', () => {
  const reply = '<shopper_wants>style | hoodies\nproduct | made-up-handle\nproduct | sl-core-polo-dark-navy | M\nwaitlist | sl-core-polo-dark-navy | M\nbudget | 150\ndeals | yes\nmood | happy</shopper_wants>';
  const r = extractInterests(reply, { userText: 'I like polos', catalog, seen: new Set() });
  assert.equal(r.interests.length, 0);
  assert.deepEqual(r.dropped.map((d) => d.why), ['not_in_message', 'not_in_catalog', 'not_seen', 'not_seen', 'not_in_message', 'not_in_message', 'unknown_type']);
  const seen = extractInterests('<shopper_wants>waitlist | sl-core-polo-dark-navy | M</shopper_wants>', { userText: 'M please', catalog, seen: new Set(['sl-core-polo-dark-navy']) });
  assert.equal(seen.dropped[0].why, 'in_stock');
});

test('no tag: text unchanged', () => {
  assert.deepEqual(extractInterests('Hi', { userText: 'hi' }), { text: 'Hi', interests: [], dropped: [] });
});

const at = '2026-11-10T15:00:00Z';
test('highlights: size back in stock, price drop since carted, sale items in a liked style', () => {
  const back = prod('tour-skort-graystone', 'Tour Skort - Graystone', { type: 'Skort', variants: [v('M', 98, { inStock: 2 })] });
  const interests = [
    { at, type: 'waitlist', value: 'tour-skort-graystone', size: 'M' },
    { at, type: 'carted', value: 'sl-core-polo-dark-navy', size: 'M', priceThen: 90, onSaleThen: false },
    { at, type: 'style', value: 'sleeveless polo' },
  ];
  const h = matchHighlights(interests, [back, salePolo, pinkPolo]);
  assert.deepEqual(h.map((x) => [x.kind, x.handle]), [['back_in_stock', 'tour-skort-graystone'], ['price_drop', 'sl-core-polo-dark-navy'], ['style_on_sale', 'sl-core-polo-pink']]);
  assert.match(h[1].note, /now \$63, was \$90\. Final sale\. M in stock \(2 left\)/);
});

test('highlights skip items they avoid, over budget, still sold out, or no cheaper than before', () => {
  const interests = [
    { at, type: 'waitlist', value: 'tour-skort-graystone', size: 'M' },
    { at, type: 'product', value: 'sl-core-polo-dark-navy', size: 'M', priceThen: 63, onSaleThen: true },
    { at, type: 'style', value: 'sleeveless polo' },
    { at, type: 'avoid', value: 'pink' },
    { at, type: 'budget', value: '50' },
  ];
  assert.deepEqual(matchHighlights(interests, [skort, salePolo, pinkPolo]), []);
});

test('store keeps the newest per slot and drops stale rows', () => {
  const s = createInterestMemoryStore([
    { key: 'customer:maya', at: new Date().toISOString(), type: 'budget', value: '80' },
    { key: 'customer:maya', at: new Date().toISOString(), type: 'budget', value: '120' },
    { key: 'customer:maya', at: '2025-01-01T00:00:00Z', type: 'style', value: 'hoodie' },
    { key: 'customer:elena', at: new Date().toISOString(), type: 'color', value: 'navy' },
  ]);
  assert.deepEqual(s.load('customer:maya').map((i) => i.value), ['120']);
  assert.deepEqual(s.load(null), []);
});

test('holdout is sticky per key and off without a key or at 0%', () => {
  assert.equal(inHoldout('customer:maya', 50), inHoldout('customer:maya', 50));
  assert.equal(inHoldout(null, 100), false);
  assert.equal(inHoldout('customer:maya', 0), false);
  assert.equal(inHoldout('customer:maya', 100), true);
  const n = Array.from({ length: 1000 }, (_, i) => inHoldout(`customer:c${i}`, 10)).filter(Boolean).length;
  assert.ok(n > 60 && n < 140, `about 10% expected, got ${n}`);
});

test('context: interests and highlights for product and full tier, none for anonymous, withheld for holdout', async () => {
  const interests = [{ at, type: 'carted', value: 'sl-core-polo-dark-navy', title: 'SL Core Sleeveless Polo - Dark Navy', size: 'M', priceThen: 90, onSaleThen: false }];
  const products = [salePolo];
  const now = Date.parse('2026-11-18T19:00:00Z');
  const p = await buildContext({ tier: 'product', source: 'siena', customerRef: null, igsid: '1' }, { now, interests, products });
  assert.match(p.text, /\[I1\] Added SL Core Sleeveless Polo - Dark Navy in M to their cart/);
  assert.match(p.text, /\[H1\] SL Core Sleeveless Polo - Dark Navy .*on sale since they added it to their cart/);
  assert.equal(p.holdout, false);
  const held = await buildContext({ tier: 'product', source: 'siena', customerRef: null, igsid: '1' }, { now, interests, products, holdout: true });
  assert.doesNotMatch(held.text, /\[H1\]/);
  assert.equal(held.highlights.length, 1);
  assert.equal(held.holdout, true);
  const anon = await buildContext({ tier: 'anonymous', source: 'none', customerRef: null }, { now, interests, products });
  assert.doesNotMatch(anon.text, /Dark Navy/);
  assert.equal(anon.highlights.length, 0);
});

test('full tier with past orders: WELCOME10 marked as not applying', async () => {
  const order = { name: '#1001', placedAt: '2026-10-01T15:00:00Z', fulfillmentStatus: 'FULFILLED', total: 90, lines: [], shipments: [] };
  const ctx = await buildContext({ tier: 'full', source: 'shopify', customerRef: 'maya', via: 'signed_in' }, { now: Date.parse('2026-11-18T19:00:00Z'), loadOrders: async () => [order] });
  assert.match(ctx.text, /WELCOME10 \(first order only\) does not apply/);
});

test('interest notes never carry the key', () => {
  assert.doesNotMatch(interestNote({ key: 'email:pop@example.com', type: 'deals', value: 'yes', at }), /pop@|email:/);
});

const codes = ['WELCOME10', 'TEAM15'];
test('audit: a code nobody asked for is flagged; asked, team or known price-sensitive is fine', () => {
  const reply = 'M fits best. Use WELCOME10 for 10% off.';
  assert.deepEqual(auditOffers({ reply, userText: 'what size in this?', codes }).flags.map((f) => f.flag), ['code_unprompted']);
  assert.equal(auditOffers({ reply, userText: 'any discount codes?', codes }).flags.length, 0);
  assert.equal(auditOffers({ reply, userText: 'what size?', codes, dealsKnown: true }).flags.length, 0);
  assert.equal(auditOffers({ reply: 'TEAM15 gives 15% off.', userText: 'ordering 8 for my team', codes }).flags.length, 0);
});

test('audit: made-up codes, sale cards without "final sale", codes next to sale items', () => {
  const unknown = auditOffers({ reply: 'Try SAVE20 at checkout.', userText: 'any deals?', codes });
  assert.deepEqual(unknown.flags, [{ flag: 'unknown_code', code: 'SAVE20' }]);
  const sale = auditOffers({ reply: 'The Dark Navy is $63.', userText: 'sleeveless polos?', codes, cardHandles: ['sl-core-polo-dark-navy'], catalog });
  assert.deepEqual(sale.flags.map((f) => f.flag), ['final_sale_unsaid']);
  const both = auditOffers({ reply: 'It is $63, final sale. WELCOME10 takes 10% off.', userText: 'any codes?', codes, cardHandles: ['sl-core-polo-dark-navy'], catalog });
  assert.deepEqual(both.flags.map((f) => f.flag), ['code_with_sale_item']);
  const ok = auditOffers({ reply: 'It is $63, final sale, and WELCOME10 is not valid on sale items.', userText: 'any codes?', codes, cardHandles: ['sl-core-polo-dark-navy'], catalog });
  assert.equal(ok.flags.length, 0);
  assert.deepEqual(ok.mentioned, ['WELCOME10']);
});

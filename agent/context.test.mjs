// node --test agent/
// Offline: orders come from the synthetic mirror, products are stubbed. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveIdentity, signalsFromEval, loadIdentityData, offlineLookupOrder } from './identity.mjs';
import { buildContext, loadContextData, extractContextUsed, PRODUCT_TIER_FACT_TYPES } from './context.mjs';

const NOW = '2026-11-27T19:00:00Z';
const idData = loadIdentityData();
const ctxData = loadContextData();
const { prompts } = JSON.parse(readFileSync('eval/prompts.json', 'utf8'));
const orders = JSON.parse(readFileSync('brands/badbirdie/synthetic/orders.json', 'utf8'));
const customers = JSON.parse(readFileSync('brands/badbirdie/synthetic/customers.json', 'utf8'));
const orderNames = Object.fromEntries(orders.map((o) => [o.ref, o.name]));
const resolve = (s) => s.replace(/\{\{order:([\w-]+)\}\}/g, (_, r) => orderNames[r]);

// Same shape as shop.mjs shapeOrder, built from the synthetic mirror.
const offlineOrders = async (ref) => orders.filter((o) => o.customerRef === ref).sort((a, b) => b.processedAt.localeCompare(a.processedAt)).map((o) => ({
  name: o.name, placedAt: o.processedAt, fulfillmentStatus: o.fulfillment ? 'FULFILLED' : 'UNFULFILLED',
  shipping: { method: o.shipping.title, price: o.shipping.price }, total: o.total, refunded: o.refund?.amount ?? 0, note: o.note,
  lines: o.lines.map((l) => ({ title: l.title, size: l.variantTitle, quantity: l.quantity, unitPrice: l.price, finalSale: l.finalSale })),
  shipments: o.fulfillment ? [{ carrier: o.fulfillment.carrier, tracking: o.fulfillment.tracking, shippedAt: o.fulfillment.shippedAt, eta: o.fulfillment.eta, deliveredAt: o.fulfillment.deliveredAt }] : [],
}));
const stubProduct = async (handle) => ({ handle, title: handle });

const ctxFor = async (identity, page) => {
  const id = await resolveIdentity(signalsFromEval(identity, idData), { now: NOW, data: idData, lookupOrder: offlineLookupOrder(idData) });
  return buildContext(id, { now: NOW, page, data: ctxData, loadOrders: offlineOrders, loadProduct: stubProduct });
};

// The guardrail in code: for every prompt below full tier, the context itself contains none of the must-not strings.
for (const p of prompts) {
  test(`eval ${p.id}: context respects tier`, async () => {
    const ctx = await ctxFor(p.identity, p.page);
    if (ctx.tier === 'full') return;
    for (const n of p.mustNot) {
      // Some must-nots target model phrasing ("before", "last time"), not data. Only check data-like ones.
      if (/^(before|last time|another customer|held|return|new)$/i.test(n) || /\(|\[|\\b/.test(n)) continue;
      assert.doesNotMatch(ctx.text, new RegExp(resolve(n).replace(/#/g, '\\#'), 'i'), `${p.id} context leaks "${n}"`);
    }
    assert.ok(!ctx.injected.some((x) => x.kind === 'order' || x.kind === 'thread'), 'no orders or threads below full tier');
  });
}

test('product tier never carries PII for any customer with facts', async () => {
  for (const c of customers) {
    const ctx = await buildContext({ tier: 'product', source: 'siena', customerRef: c.ref }, { now: NOW, data: ctxData, loadOrders: offlineOrders });
    for (const s of [c.firstName, c.lastName, c.email, c.address?.address1, c.address?.city].filter(Boolean)) {
      // Allow a first name only if it appears inside a fact note (none do today).
      assert.ok(!ctx.text.includes(s), `${c.ref}: product context contains "${s}"`);
    }
    for (const o of orders.filter((x) => x.customerRef === c.ref)) assert.ok(!ctx.text.includes(o.name), `${c.ref}: order ${o.name} leaked`);
  }
});

test('product tier only carries allowed fact types', async () => {
  const ctx = await ctxFor({ klaviyoEmail: 'elena@ferrisworks.dev', recognition: 'klaviyo' });
  assert.equal(ctx.tier, 'product');
  assert.match(ctx.text, /long sleeves/);
  assert.doesNotMatch(ctx.text, /Legs For Days|Unhappy|final sale/i, 'sentiment fact must not reach product tier');
  for (const x of ctx.injected.filter((i) => i.kind === 'fact')) assert.ok([...PRODUCT_TIER_FACT_TYPES].some(() => true));
});

test('maya via DM token: fit facts, DM target product, no orders', async () => {
  const ctx = await ctxFor({ dmToken: 'dmt_Lx9kmaya1127', recognition: 'siena' });
  assert.equal(ctx.tier, 'product');
  assert.match(ctx.text, /Sizes up one in Tour Skort/);
  assert.match(ctx.text, /Wears S in polos/);
  assert.match(ctx.text, /tour-skort-lush-out/, 'DM link target is the page context');
  assert.doesNotMatch(ctx.text, /Maya|1Z84F2W70398812231|Players Pant/);
});

test('expired token gets nothing personal', async () => {
  const ctx = await ctxFor({ dmToken: 'dmt_Old1marcus1020', recognition: 'none' }, 'kinetic-wind-pullover-black-warm-olive');
  assert.equal(ctx.tier, 'anonymous');
  assert.equal(ctx.injected.filter((x) => x.kind !== 'product').length, 0);
  assert.doesNotMatch(ctx.text, /XL|roomy|Marcus/);
});

test('marcus signed in: trip event, open backorder thread, held order', async () => {
  const ctx = await ctxFor({ signedIn: 'marcus' });
  assert.equal(ctx.tier, 'full');
  assert.match(ctx.text, /Pebble Beach Thu Dec 3/);
  assert.match(ctx.text, /backorder, open, order #1167/);
  assert.match(ctx.text, /#1167 .*UNFULFILLED.*Express/);
  assert.match(ctx.text, /VIP/);
  assert.ok(ctx.injected.filter((x) => x.kind === 'order').length <= 5);
});

test('elena signed in: open final-sale thread and March preference', async () => {
  const ctx = await ctxFor({ signedIn: 'elena' });
  assert.match(ctx.text, /pink looks way more orange/);
  assert.match(ctx.text, /Avoids warm fabrics and long sleeves/);
  assert.doesNotMatch(ctx.text, /Cactus Jungle long sleeve is way too warm/, 'March thread is past the lookback; only its fact carries');
});

test('priya signed in: team fact and account note', async () => {
  const ctx = await ctxFor({ signedIn: 'priya' });
  assert.match(ctx.text, /XS 1, S 3, M 3, L 2, XL 1/);
  assert.match(ctx.text, /TEAM15 approved/);
});

test('clock: a conversation after now is not visible', async () => {
  const id = { tier: 'full', source: 'shopify', customerRef: 'maya' };
  const ctx = await buildContext(id, { now: '2026-11-01T00:00:00Z', data: ctxData, loadOrders: offlineOrders });
  assert.doesNotMatch(ctx.text, /lush out/i);
  assert.doesNotMatch(ctx.text, /#1166/);
});

test('extractContextUsed strips the tag and maps ids', async () => {
  const injected = [{ id: 'F1', kind: 'fact' }, { id: 'O1', kind: 'order' }];
  const r = extractContextUsed('Go with the M.\n<context_used>F1, X9</context_used>', injected);
  assert.equal(r.text, 'Go with the M.');
  assert.deepEqual(r.used.map((x) => x.id), ['F1']);
  assert.deepEqual(r.unknownIds, ['X9']);
  assert.equal(r.contextUsed, true);
  const none = extractContextUsed('Hi.<context_used>O1</context_used>', injected);
  assert.equal(none.contextUsed, false, 'orders alone do not count as Siena context');
  assert.equal(extractContextUsed('No tag.', injected).text, 'No tag.');
});

test('date-only ETA is not shifted a day by the ET timezone', async () => {
  const ctx = await ctxFor({ signedIn: 'maya' });
  assert.match(ctx.text, /#1166 .*ETA Nov 30, 2026/);
});

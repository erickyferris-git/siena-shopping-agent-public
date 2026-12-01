// node --test agent/
// The record's store-sized background (agent/record-scale.mjs): realistic size, deterministic, heroes untouched,
// and the record's pages stay usable at that size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRecordData, buildRecord } from './record.mjs';
import { recordHtml } from './record-page.mjs';

const base = loadRecordData({ scale: false });
const raw = loadRecordData();
const r = buildRecord(raw);

test('the record looks like a store-sized brand: thousands of customers and orders, about $1M+ a year', () => {
  assert.ok(raw.customers.length > 3000 && raw.orders.length > 5000, `${raw.customers.length} customers, ${raw.orders.length} orders`);
  assert.ok(r.overview.kpis.revenue > 1e6 && r.overview.kpis.revenue < 3e6, `revenue ${Math.round(r.overview.kpis.revenue)}`);
  assert.ok(r.totals.conversations > 1000 && r.totals.reviews > 500);
  const rate = r.overview.kpis.returnRate;
  assert.ok(rate > 0.02 && rate < 0.12, `return rate ${rate}`);
});

test('the same data on every load, and the committed fixtures are untouched', () => {
  const again = loadRecordData();
  assert.equal(JSON.stringify(again.orders.slice(-5)), JSON.stringify(raw.orders.slice(-5)));
  for (const k of ['customers', 'orders', 'conversations', 'dmTokens', 'igLinks', 'reviews']) {
    assert.deepEqual(raw[k].slice(0, base[k].length), base[k], `${k}: fixtures first and unchanged`);
    assert.ok(raw[k].slice(base[k].length).every((x) => !base[k].includes(x)));
  }
  const refs = new Set(base.customers.map((c) => c.ref));
  assert.ok(raw.customers.slice(base.customers.length).every((c) => !refs.has(c.ref) && c.ref.startsWith('s')), 'no ref collides with a fixture');
  assert.ok(raw.orders.every((o) => o.processedAt <= '2026-11-27T19:00:00Z'), 'nothing after the demo clock');
});

test('the heroes keep their stories: Maya leads, her orders and DMs are hers alone', () => {
  assert.equal(r.customers[0].ref, 'maya');
  const maya = r.customers[0], fixture = base.orders.filter((o) => o.customerRef === 'maya');
  assert.equal(maya.orders, fixture.filter((o) => o.processedAt >= '2025-12-01').length);
});

test('the findings still read true at this size', () => {
  const titles = r.overview.insights.map((i) => i.title).join(' | ');
  assert.match(titles, /Four-season states buy/);
  assert.match(titles, /XL and XXL are/);
  assert.match(titles, /DM links ended in an order/);
  assert.match(titles, /Fit causes/);
  const polo = r.overview.geo.polo;
  assert.ok(polo.XL > polo.L, 'XL outsells L');
  const body = r.overview.insights.find((i) => /^Fit causes/.test(i.title)).body;
  const named = body.split(' came back')[0].split(', ');
  assert.equal(new Set(named).size, named.length, 'no product named twice');
});

test('the customers page shows 50 at a time with working pages', () => {
  const p1 = recordHtml(r, { query: new URLSearchParams({ view: 'customers' }) });
  assert.equal((p1.match(/<a class="row"/g) ?? []).length, 50);
  assert.match(p1, /Page 1 of \d+/);
  assert.match(p1, /href="\?view=customers&page=2">Next/);
  const p2 = recordHtml(r, { query: new URLSearchParams({ view: 'customers', page: '2' }) });
  assert.match(p2, /Page 2 of/);
  assert.match(p2, /href="\?view=customers">Previous/);
  assert.match(p1, /Agent of Record/);
});

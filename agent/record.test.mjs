// node --test agent/
// The shared record (agent/record.mjs, agent/record-page.mjs, GET /record/demo) on the synthetic fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRecordData, buildRecord, WINDOW } from './record.mjs';
import { recordHtml } from './record-page.mjs';
import { createApp } from './server.mjs';

const data = loadRecordData();
const r = buildRecord(data);

const inW = (iso) => iso >= WINDOW.from && iso < WINDOW.to;
const orders = data.orders.filter((o) => inW(o.processedAt));

test('joins every order, ticket and customer in the 12-month window', () => {
  assert.equal(r.totals.orders, orders.length);
  assert.equal(r.totals.customers, data.customers.length);
  assert.equal(r.totals.conversations, data.conversations.filter((c) => inW(c.createdAt)).length);
  assert.equal(r.totals.returns, orders.filter((o) => o.refund).length);
  const units = orders.flatMap((o) => o.lines).reduce((s, l) => s + (l.quantity ?? 1), 0);
  assert.equal(r.products.reduce((s, p) => s + p.sold.units, 0), units, 'every unit sold lands on a product');
});

test('a product shows promotion, sales and failures together', () => {
  const lush = r.products.find((p) => p.handle === 'tour-skort-lush-out');
  assert.equal(lush.promo.post, 'The Gift Guide', "Maya's DM from the Gift Guide post asked about it");
  assert.match(lush.fitNote, /runs small/i);
  assert.ok(lush.questions.some((q) => q.channel === 'Instagram DM'));
  const returned = r.products.filter((p) => p.returns.units);
  assert.ok(returned.length > 0 && returned.every((p) => p.returns.reasons.length));
});

test('Maya leads the customers, joined across Shopify, Instagram and DMs', () => {
  const maya = r.customers[0];
  assert.equal(maya.ref, 'maya');
  assert.equal(maya.igHandle, 'maya.swings');
  for (const ch of ['Shopify', 'Instagram', 'Instagram DM']) assert.ok(maya.channels.includes(ch), ch);
  assert.ok(maya.timeline.some((e) => e.kind === 'link' && /ordered/.test(e.text)), 'the DM link that led to an order');
});

test('overview: monthly series add up, and every finding has an owner, an action and a link', () => {
  const o = r.overview;
  assert.equal(o.months.length, 12);
  const monthly = o.months.reduce((s, m) => s + o.series.sales.dm[m] + o.series.sales.other[m], 0);
  assert.equal(Math.round(monthly), Math.round(o.kpis.revenue));
  assert.equal(o.months.reduce((s, m) => s + o.series.returns.fit[m] + o.series.returns.other[m], 0), o.kpis.returns);
  assert.ok(o.insights.length >= 4);
  for (const i of o.insights) { assert.ok(i.team && i.title && i.action && i.link, i.title); }
  assert.ok(o.insights.some((i) => /^Fit causes \d+ of \d+ returns/.test(i.title)));
  assert.deepEqual(o.insights.map((i) => i.value ?? -1), o.insights.map((i) => i.value ?? -1).sort((a, b) => b - a), "ranked by value");
  assert.ok(o.chat.weeks.length >= 4 && o.chat.total > 0);
});

test('reviews: one per real buyer, all answered, and they show on the product and the customer', () => {
  const st = r.overview.reviews.stats;
  assert.equal(st.count, data.reviews.filter((x) => inW(x.createdAt)).length);
  assert.equal(st.answered, st.count);
  for (const rv of data.reviews) {
    const o = data.orders.find((x) => x.name === rv.orderName);
    assert.ok(o && o.customerRef === rv.customerRef && o.lines.some((l) => l.handle === rv.handle), `${rv.id} is by a buyer of the product`);
    if (rv.rating <= 2) assert.equal(rv.reply.by, 'ai_then_human', `${rv.id}: low ratings go to a person`);
  }
  const skort = r.products.find((p) => p.handle === 'tour-skort-frosty-petal');
  assert.ok(skort.reviews.some((x) => x.customerRef === 'maya' && x.fit === 'small'), "Maya's review says the skort runs small");
  assert.ok(r.customers[0].timeline.some((e) => e.kind === 'review'));
});

test('where it sells: regions add up to sales, and the size curve counts every polo size', () => {
  const g = r.overview.geo;
  assert.equal(Math.round(g.regions.reduce((a, x) => a + x.sales, 0)), Math.round(r.overview.kpis.revenue));
  assert.equal(g.regions.reduce((a, x) => a + x.orders, 0), r.overview.kpis.orders);
  assert.ok(g.poloUnits > 0 && g.poloBigShare > 0 && g.poloBigShare < 1);
  const json = JSON.stringify(g);
  for (const o of data.orders) assert.ok(!json.includes(`"${o.shippingAddress.zip}"`) && !json.includes(o.shippingAddress.address1), 'no ZIP or street leaves the record');
});

test('agents: support and social add up, and every page shares one sidebar with all three agents', () => {
  const { support: s, social: so } = r.agents;
  assert.equal(s.contacts, r.totals.conversations);
  assert.equal(s.topics.reduce((a, t) => a + t.n, 0), s.contacts, 'every contact has a topic');
  assert.equal(s.handoffs.length, s.toPerson);
  assert.equal(Math.round(so.dmRevenue * 100), Math.round(r.overview.kpis.dmRevenue * 100), 'DM link sales match the overview');
  assert.equal(so.links.length, data.dmTokens.filter((t) => t.target?.type === 'product' && inW(t.issuedAt)).length, 'links sent in the range');
  assert.equal(so.linked + so.unresolved, so.igAccounts);
  for (const f of [...s.findings, ...so.findings]) assert.ok(f.team && f.title && f.action && (f.page || f.link || f.anchor), f.title);
  for (const v of ['overview', 'support', 'social']) {
    const html = recordHtml(r, { query: new URLSearchParams({ view: v }) });
    for (const name of ['Shopping Agent', 'Support Agent', 'Social Agent']) assert.ok(html.includes(`<span>${name}</span>`), `${v}: ${name}`);
    assert.match(html, new RegExp(`href="/record/demo\\?view=${v}" class="on"`));
  }
});

test('the page never shows an email or street address', () => {
  const pages = [recordHtml(r), recordHtml(r, { query: new URLSearchParams('view=customers&c=maya') }), recordHtml(r, { query: new URLSearchParams('view=products&p=tour-skort-lush-out') }), recordHtml(r, { query: new URLSearchParams('view=support') }), recordHtml(r, { query: new URLSearchParams('view=social') })];
  for (const html of pages) {
    assert.ok(!/@[a-z0-9-]+\.(dev|com)\b/i.test(html), 'no email');
    assert.ok(!html.includes('Mission Blvd'), 'no street address');
  }
  assert.match(pages[1], /Maya Okafor/);
  assert.match(pages[2], /Where it fails/);
  assert.match(pages[0], /What to act on/);
  assert.equal((pages[0].match(/class="hit"/g) ?? []).length, 12 * 5 + r.overview.chat.weeks.length + 6, 'one hover target per period per chart');
  assert.match(pages[0], /id="reviews"/);
  assert.match(pages[0], /id="where"/);
});

test('GET /record/demo serves the page without a key', async () => {
  const { server } = createApp({ secret: 's', makeSession: async () => ({}), clock: () => new Date(), record: async (q) => recordHtml(r, { query: q }) });
  await new Promise((ok) => server.listen(0, ok));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/record/demo?view=customers`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /<h1>Customers<\/h1>/);
  } finally { server.close(); }
});

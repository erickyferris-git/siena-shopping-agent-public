// Funnel, interests and offers, trends: built from synthetic log rows. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildFunnel, buildInterestReport, buildTrends, handoffGroup } from './report.mjs';
import { buildMetrics, metricsHtml, topicOf } from './metrics.mjs';
import { convRef } from './runtime.mjs';

const at = (d, h = 15) => `2026-11-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`;
const starts = [
  { at: at(20), event: 'session_start', sessionId: 's1', tier: 'product', source: 'siena', conv: convRef('s1') },
  { at: at(20), event: 'session_start', sessionId: 's2', tier: 'anonymous', source: 'none' }, // older row, no conv: computed
  { at: at(21), event: 'session_start', sessionId: 's3', tier: 'full', source: 'shopify', conv: convRef('s3') },
  { at: at(21), event: 'session_start', sessionId: 's4', tier: 'anonymous', source: 'none', conv: convRef('s4') },
];
const turns = [
  { at: at(20), sessionId: 's1', userText: 'What size in this skort?', products: ['tour-skort-lush-out:M'], interests: [{ type: 'style', value: 'skort' }], interestsDropped: [{ why: 'not_seen' }], dealAsk: false },
  { at: at(20), sessionId: 's2', userText: 'Any discount codes?', products: [], dealAsk: true, offersMentioned: ['WELCOME10'] },
  { at: at(21), sessionId: 's3', userText: 'Where is my order?', products: ['players-pant'], highlightsUsed: ['players-pant'] },
];
const widget = [
  ...starts,
  { at: at(20), event: 'add_to_cart', sessionId: 's1', handle: 'tour-skort-lush-out' },
  { at: at(21), event: 'add_to_cart', sessionId: 's3', handle: 'players-pant' },
];
const events = [
  { at: at(21), type: 'highlights', sessionId: 's3', holdout: false, items: [{ kind: 'price_drop', handle: 'players-pant' }] },
  { at: at(21), type: 'highlights', sessionId: 's4', holdout: true, items: [{ kind: 'back_in_stock', handle: 'tour-skort-graystone' }] },
  { at: at(21), type: 'offer_flag', flag: 'code_unprompted', code: 'WELCOME10', tier: 'anonymous' },
  { at: at(21), type: 'handoff', reason: 'Wants a price match' },
  { at: at(21), type: 'size_mapped', matched: false, brand: 'Galvin Green' },
];
const interests = [{ at: at(20), type: 'waitlist', value: 'tour-skort-graystone', size: 'M' }, { at: at(20), type: 'style', value: 'skort' }];
const orders = [{ name: '#1201', placedAt: at(21, 16), conv: convRef('s3'), total: 120, refunded: 20, handles: ['players-pant'] }];

test('funnel counts each step and joins orders by conversation ref', () => {
  const f = buildFunnel({ starts, turns, widget, orders });
  assert.deepEqual(f.steps.map((s) => s.sessions), [4, 3, 2, 2, 1]);
  assert.deepEqual(f.steps.map((s) => s.pctOfChats), [100, 75, 50, 50, 25]);
  assert.equal(f.steps[4].pctOfPrevious, 50);
  assert.deepEqual([f.assistedOrders, f.assistedRevenue, f.averageOrder], [1, 100, 100]);
  assert.deepEqual(f.byTier.full.map((s) => s.sessions), [1, 1, 1, 1, 1]);
});

test('funnel without Shopify orders leaves the order step empty', () => {
  const f = buildFunnel({ starts, turns, widget, orders: null });
  assert.equal(f.steps[4].sessions, null);
  assert.equal(f.ordersAvailable, false);
});

test('interest report: capture, highlight arms, offers', () => {
  const r = buildInterestReport({ turns, events, widget, interests });
  assert.deepEqual([r.captured, r.saved, r.dropped], [1, 2, 1]);
  assert.deepEqual(r.highlights.shown, { sessions: 1, cartedAHighlight: 1, ratePct: 100 });
  assert.deepEqual(r.highlights.holdout, { sessions: 1, cartedAHighlight: 0, ratePct: 0 });
  assert.equal(r.highlights.liftPts, 100);
  assert.deepEqual([r.offers.dealAsks, r.offers.turnsNamingACode, r.offers.flags.code_unprompted], [1, 1, 1]);
});

test('trends: rows by day, rising topics, unmet demand', () => {
  const t = buildTrends({ starts, turns, events, widget, interests, orders, topicOf, until: at(22) });
  assert.deepEqual(t.byDay.map((d) => [d.day, d.chats, d.turns, d.addToCart, d.orders]), [['2026-11-20', 2, 2, 1, 0], ['2026-11-21', 2, 1, 1, 1]]);
  assert.equal(t.byDay[0].topic_sizing, 1);
  assert.ok(t.rising.find((x) => x.topic === 'sizing').last7Pct > 0);
  assert.deepEqual(t.demand.waitlist, { 'tour-skort-graystone M': 1 });
  assert.deepEqual(t.demand.noMatchBrands, { 'Galvin Green': 1 });
  assert.equal(t.demand.handoffReasons[0].reason, 'Wants a price match');
});

test('buildMetrics includes the new sections and the page renders them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'siena-report-'));
  const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
  writeFileSync(join(dir, 'turns.jsonl'), jsonl(turns));
  writeFileSync(join(dir, 'widget.jsonl'), jsonl(widget));
  writeFileSync(join(dir, 'events.jsonl'), jsonl(events));
  writeFileSync(join(dir, 'interests.jsonl'), jsonl(interests));
  const r = buildMetrics({ dir, orders });
  assert.equal(r.funnel.steps[4].sessions, 1);
  assert.equal(r.counts.interests, 2);
  const html = metricsHtml(r);
  for (const s of ['From chat to order', 'Trends by day', 'Alerts: shown or held back', 'Demand we\'re not meeting', 'Tour skort graystone, M', 'Demo data']) assert.ok(html.includes(s), s);
});

test('handoff reasons group by keywords, damage before delivery', () => {
  assert.equal(handoffGroup('Hoodie arrived with a torn seam'), 'Damaged or wrong item');
  assert.equal(handoffGroup('Package shows delivered but not received'), 'Delivery problem');
  assert.equal(handoffGroup('Wants a return on a final sale polo'), 'Policy exception');
  assert.equal(handoffGroup('Upgrade swap costs more and needs payment'), 'Payment or price');
  assert.equal(handoffGroup('Asked to speak to a person'), 'Asked for a person');
  assert.equal(handoffGroup('Team order with custom logo'), 'Wholesale or team order');
  assert.equal(handoffGroup('Something else'), 'Other');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildMetrics, metricsHtml, turnCost, topicOf } from './metrics.mjs';

const dir = mkdtempSync(join(tmpdir(), 'siena-metrics-'));
const w = (f, rows) => writeFileSync(join(dir, f), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
const at = (d) => `2026-11-2${d}T15:00:00.000Z`;
const clock = '2026-11-18T19:00:00.000Z'; // demo clock, never used to filter

w('widget.jsonl', [
  { at: at(1), event: 'session_start', sessionId: 's1', tier: 'product', via: 'dm_token', source: 'siena' },
  { at: at(1), event: 'session_start', sessionId: 's2', tier: 'full', via: 'signed_in', source: 'shopify' },
  { at: at(1), event: 'session_start', sessionId: 's3', tier: 'anonymous', via: 'none', source: 'none' },
  { at: at(1), event: 'session_start', sessionId: 's4', tier: 'product', via: 'klaviyo', source: 'klaviyo' },
  { at: at(0), event: 'session_start', sessionId: 'old', tier: 'product', via: 'dm_token', source: 'siena' },
  { at: at(1), event: 'cards_dropped', asked: ['a', 'b'], shown: ['a'] },
  { at: at(1), event: 'add_to_cart', sessionId: 's1', handle: 'core-polo-x', size: 'XL', suggested: true, kept: true },
  { at: at(1), event: 'add_to_cart', sessionId: 's3', handle: 'other', size: 'M', suggested: true, kept: false },
]);
const turn = (o) => ({ at: at(1), clock, model: 'claude-sonnet-5-5', servedBy: 'claude-sonnet-5-5', identity: { tier: 'product', source: 'siena', via: 'dm_token' }, injected: [], used: [], contextUsed: false, toolCalls: [], products: [], usage: { input: 10, output: 100, cacheRead: 1000, cacheWrite: 0 }, ms: 1000, ...o });
w('turns.jsonl', [
  turn({ sessionId: 's1', injected: ['P1', 'F1'], used: ['F1'], contextUsed: true, userText: 'What size in this polo? I wear an L in Peter Millar', products: ['core-polo-x:XL'], ms: 2000 }),
  turn({ sessionId: 's1', injected: ['F1', 'F2'], fitFactsLoaded: ['F2'], used: ['F2'], contextUsed: true, userText: 'and this one?', ms: 3000 }),
  turn({ sessionId: 's3', identity: { tier: 'full', source: 'shopify', via: 'verified' }, userText: 'Where is my order #1165?', ms: 9000 }),
  turn({ at: at(0), sessionId: 'old', userText: 'outside the range', ms: 99999 }),
]);
w('events.jsonl', [
  { at: at(1), clock, type: 'size_mapped', sessionId: 's1', brand: 'Peter Millar', brandKey: 'petermillar', handle: 'core-polo-x', matched: true, size: 'XL', confidence: 'medium', saved: 'profile', keyType: 'customer' },
  { at: at(1), clock, type: 'size_mapped', sessionId: 's3', brand: 'Galvin Green', brandKey: null, matched: false, saved: false },
  { at: at(1), clock, type: 'verification_succeeded', sessionId: 's3' },
  { at: at(1), clock, type: 'stitch', sessionId: 's3' },
  { at: at(1), clock, type: 'handoff', reason: 'exception', tier: 'full' },
]);
w('competitors.jsonl', [{ at: at(1), brand: 'Peter Millar', item: 'polo', size: 'L' }, { at: at(1), brand: 'FootJoy', item: 'pant', size: '34' }, { at: at(1), brand: 'Peter Millar', item: 'qz', size: 'L' }]);

const r = buildMetrics({ dir, since: '2026-11-21T00:00:00.000Z' });

test('filters by real time at, not the demo clock', () => {
  assert.equal(r.counts.turns, 3);
  assert.equal(r.recognition.sessions, 4);
});

test('recognition by source, with Siena only called out', () => {
  assert.equal(r.recognition.recognizedAtStartPct, 75);
  assert.equal(r.recognition.sienaOnlyPct, 25);
  assert.deepEqual(r.recognition.bySourcePct, { shopify: 25, klaviyo: 25, siena: 25, none: 25 });
  assert.equal(r.recognition.upgradedInChat, 1);
});

test('context used, overall and when history was available', () => {
  assert.equal(r.context.contextUsedPct, 66.7);
  assert.equal(r.context.turnsWithHistory, 2);
  assert.equal(r.context.contextUsedWhenHistoryPct, 100);
  assert.match(r.context.note, /over-tags/);
});

test('sizing: maps, fallbacks, saved fit reused, and the mapped size kept in the cart', () => {
  assert.equal(r.sizing.mapSizeCalls, 2);
  assert.equal(r.sizing.noMatchFallback, 1);
  assert.equal(r.sizing.savedFitUsed, 1);
  assert.equal(r.sizing.addToCartAfterMap, 1);
  assert.equal(r.sizing.keptMappedSize, 1);
});

test('cards, cart, identity, latency, cost, questions, competitors', () => {
  assert.equal(r.cards.cardsDropped, 1);
  assert.equal(r.cards.sizePreselected, 1);
  assert.equal(r.cards.keptSuggestedPct, 50);
  assert.deepEqual([r.identity.stitches, r.identity.verificationSucceeded, r.identity.handoffs], [1, 1, 1]);
  assert.equal(r.perf.p50ms, 3000);
  assert.equal(r.perf.costPerTurn, Math.round(turnCost('claude-sonnet-5-5', { input: 10, output: 100, cacheRead: 1000, cacheWrite: 0 }) * 10000) / 10000);
  assert.equal(r.questions.logged, 3);
  assert.equal(r.questions.recent[0].text, 'Where is my order #1165?');
  assert.deepEqual(r.competitorBrands.byBrand, { 'Peter Millar': 2, FootJoy: 1 });
});

test('topics are rough groupings', () => {
  assert.equal(topicOf('What size in this polo?'), 'sizing');
  assert.equal(topicOf('Where is my order?'), 'order');
  assert.equal(topicOf('hello'), 'other');
});

test('missing files are empty, not errors', () => {
  const empty = buildMetrics({ dir: mkdtempSync(join(tmpdir(), 'siena-empty-')) });
  assert.equal(empty.counts.turns, 0);
  assert.equal(empty.recognition.sienaOnlyPct, null);
});

test('html escapes shopper text', () => {
  const dir2 = mkdtempSync(join(tmpdir(), 'siena-xss-'));
  writeFileSync(join(dir2, 'turns.jsonl'), JSON.stringify(turn({ userText: '<script>alert(1)</script>' })) + '\n');
  const page = metricsHtml(buildMetrics({ dir: dir2 }));
  assert.ok(!page.includes('<script>alert'));
  assert.ok(page.includes('&lt;script&gt;'));
});

test('Black Friday calls: act when a line is crossed, no data when empty', () => {
  const calls = Object.fromEntries(r.blackFriday.calls.map((c) => [c.metric, c]));
  assert.equal(calls['Reply time p90'].now, '9 s');
  assert.equal(calls['Reply time p90'].status, 'act');
  assert.equal(calls['Siena-only recognition'].status, 'hold', '25% is over the 15% target');
  assert.equal(calls['Handoffs per 100 sessions'].status, 'act', '1 handoff in 4 sessions');
  assert.equal(calls['Kept the suggested size'].status, 'act', '1 of 2 kept');
  assert.equal(calls['Cost per turn'].status, 'hold');
  const empty = buildMetrics({ dir, since: '2030-01-01T00:00:00.000Z' });
  assert.ok(empty.blackFriday.calls.every((c) => c.status === 'no data'));
  assert.match(metricsHtml(r), /Needs attention/);
});

test('topic: Black Friday questions group on their own', () => {
  assert.equal(topicOf('is the lush out part of black friday? does it run small'), 'black-friday');
  assert.equal(topicOf('Does BF25 work on sale items?'), 'black-friday');
});

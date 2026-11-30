import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAttention } from './attention.mjs';

// A minimal report shaped like buildMetrics output. Each test overrides what it needs.
const base = (over = {}) => ({
  recognition: { sessions: 400, sienaOnlyPct: 20 },
  perf: { p90ms: 6000, costPerTurn: 0.01 },
  context: { turns: 900 },
  cards: { keptSuggestedPct: 90 },
  sizing: { mapSizeCalls: 100, noMatchFallback: 10, byBrand: {}, addToCartAfterMap: 40, keptMappedSize: 36 },
  identity: { handoffs: 8 },
  questions: { logged: 500, byTopic: { sizing: 200 } },
  interestsOffers: { offers: { flags: {} }, highlights: { shown: { sessions: 200, ratePct: 9 }, holdout: { sessions: 60, ratePct: 5 }, liftPts: 4 } },
  funnel: { historyEffect: { used: { chats: 200, orderPct: 13 }, notUsed: { chats: 80, orderPct: 10 } } },
  trends: { rising: [], demand: { waitlist: {}, handoffGroups: { 'Delivery problem': 2 } } },
  ...over,
});

test('healthy report: nothing to act on, everything listed as on track', () => {
  const a = buildAttention(base());
  assert.equal(a.items.length, 0);
  assert.ok(a.onTrack.some((t) => /Known only through Siena: 20%/.test(t)));
  assert.ok(a.onTrack.some((t) => /30% more orders when history is used/.test(t)));
});

test('crossed lines on enough data are act, ranked before watch', () => {
  const a = buildAttention(base({
    recognition: { sessions: 400, sienaOnlyPct: 9 },
    perf: { p90ms: 10200, costPerTurn: 0.01 },
    trends: { rising: [{ topic: 'returns', last7Pct: 12, prior7Pct: 4, changePts: 8 }], demand: { waitlist: { 'tour-skort-graystone M': 10 } } },
  }));
  assert.deepEqual(a.items.map((i) => [i.id, i.level]), [['recognition', 'act'], ['latency', 'act'], ['demand', 'act'], ['rising', 'watch']]);
  assert.match(a.items.find((i) => i.id === 'demand').finding, /10 shoppers are waiting for Tour Skort Graystone, M/);
  assert.ok(a.items.every((i) => i.owner && i.action && i.basis && i.line));
});

test('far too little data is listed as not enough data, not judged', () => {
  const a = buildAttention(base({ sizing: { mapSizeCalls: 100, noMatchFallback: 10, byBrand: {}, addToCartAfterMap: 1, keptMappedSize: 0 },
    interestsOffers: { offers: { flags: {} }, highlights: { shown: { sessions: 20, ratePct: 0 }, holdout: { sessions: 2, ratePct: 0 }, liftPts: 0 } } }));
  assert.ok(!a.items.some((i) => i.id === 'mapped-kept' || i.id === 'highlights'));
  assert.ok(a.tooThin.some((t) => /Compared sizes kept \(1 so far, 30 needed\)/.test(t)));
});

test('a topic that came from nothing in a short range is not a trend', () => {
  const a = buildAttention(base({ trends: { rising: [{ topic: 'sizing', last7Pct: 36, prior7Pct: 0, changePts: 36 }], demand: { waitlist: {} } } }));
  assert.ok(!a.items.some((i) => i.id === 'rising'));
});

test('offer questions over 20% are act and replace the rising discounts item', () => {
  const a = buildAttention(base({ questions: { logged: 125, byTopic: { 'black-friday': 30, discounts: 14 } },
    trends: { rising: [{ topic: 'discounts', last7Pct: 15, prior7Pct: 5, changePts: 10 }], demand: { waitlist: {} } } }));
  assert.equal(a.items.find((i) => i.id === 'offer-questions').level, 'act');
  assert.ok(!a.items.some((i) => i.id === 'rising'));
});

test('final sale left unsaid is always act', () => {
  const a = buildAttention(base({ interestsOffers: { ...base().interestsOffers, offers: { flags: { final_sale_unsaid: 1 } } } }));
  assert.equal(a.items[0].id, 'final-sale');
});


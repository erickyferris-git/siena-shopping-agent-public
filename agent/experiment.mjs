// What Siena changes (plan step 11e). Plain code, no LLM. Called from buildMetrics (agent/metrics.mjs).
//
// buildExperiment: shoppers who could see Siena vs the holdout who never did (agent/settings.mjs), on every order in
//   the store, not only orders from a chat. Visitors: widget 'visit' rows with a group, one per device (vh), or daily
//   rollups ('visits' with a group and count) in demo data. Orders: shop.groupOrders(), whose cart carried
//   siena_group. Order rate = orders / visitors. Cart rate = devices with something in the cart ('carted', one per
//   device; 'carts' rollups in demo) / visitors, for both groups, since the holdout never sees a chat card.
//   Refund rate is a stand-in for returns until return reasons come in.
//   daysToKnow: at the gap seen so far, about how many more days of traffic until it's clear (95%, 80% power).
// buildOpeners: the opener bubble (agent/openers.mjs) by kind, and devices that got it vs its own holdout.
// buildAsking: questions with quick replies and whether the shopper answered, remember offers and yeses by scope,
//   returning devices with a saved size, typed emails proven later (chat_email_stitch) and Klaviyo sends.
//   Device and chat-email recognition are their own lines, never part of the Siena-only number.
const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);
const money = (n) => Math.round(n * 100) / 100;
const countBy = (rows, f) => rows.reduce((m, r) => { const k = f(r) ?? 'unknown'; m[k] = (m[k] ?? 0) + 1; return m; }, {});

// Two-sided p-value for a difference in two rates (normal approximation). Fine at the counts where it matters.
function erf(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
}
export function pValue(x1, n1, x2, n2) {
  if (!n1 || !n2) return null;
  const p = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  if (!se) return null;
  const z = Math.abs(x1 / n1 - x2 / n2) / se;
  return Math.round((1 - erf(z / Math.SQRT2)) * 1000) / 1000;
}

// Enough orders on both sides to read anything into the gap. Below it the page says "too early".
export const MIN_ORDERS = 20;
export function verdict({ ordersA, visitorsA, ordersB, visitorsB }) {
  if (Math.min(ordersA, ordersB) < MIN_ORDERS) return 'too_early';
  const p = pValue(ordersA, visitorsA, ordersB, visitorsB);
  if (p == null || p >= 0.05) return 'not_clear';
  return ordersA / visitorsA > ordersB / visitorsB ? 'siena_ahead' : 'siena_behind';
}

const relLift = (a, b) => (a == null || !b ? null : Math.round(((a - b) / b) * 1000) / 10);

// Holdout visitors needed to tell rates pA (Siena) and pB (holdout) apart, with `ratio` Siena visitors per holdout
// visitor (95% two-sided, 80% power). Null when there's no gap in Siena's favour to confirm.
export function holdoutNeeded(pA, pB, ratio) {
  if (!(pA > pB) || !(ratio > 0)) return null;
  return Math.ceil(((1.96 + 0.84) ** 2 * ((pA * (1 - pA)) / ratio + pB * (1 - pB))) / (pA - pB) ** 2);
}
export function daysToKnow({ pA, pB, visitorsA, visitorsB, days }) {
  if (!visitorsA || !visitorsB || !(days > 0)) return null;
  const need = holdoutNeeded(pA, pB, visitorsA / visitorsB);
  if (need == null) return null;
  return Math.max(0, Math.ceil((need - visitorsB) / (visitorsB / days)));
}

export function buildExperiment({ widget = [], orders = null }) {
  const visitors = { siena: new Set(), holdout: new Set() };
  const carted = { siena: new Set(), holdout: new Set() };
  const rollup = { siena: 0, holdout: 0 }, cartRollup = { siena: 0, holdout: 0 };
  const dates = new Set();
  for (const w of widget) {
    if (!(w.group in visitors)) continue;
    if (w.event === 'visit' && w.vh) { visitors[w.group].add(w.vh); dates.add(String(w.at).slice(0, 10)); }
    if (w.event === 'visits') { rollup[w.group] += w.count ?? 0; dates.add(String(w.at).slice(0, 10)); }
    if (w.event === 'carted' && w.vh) carted[w.group].add(w.vh);
    if (w.event === 'carts') cartRollup[w.group] += w.count ?? 0;
  }
  const arm = (g) => {
    const v = visitors[g].size + rollup[g];
    const c = [...carted[g]].filter((d) => visitors[g].has(d)).length + cartRollup[g];
    const os = (orders ?? []).filter((o) => o.group === g);
    const revenue = os.reduce((t, o) => t + (o.total ?? 0) - (o.refunded ?? 0), 0);
    return {
      visitors: v,
      carted: c,
      cartRatePct: v ? Math.round((10000 * c) / v) / 100 : null,
      orders: orders ? os.length : null,
      orderRatePct: orders ? (v ? Math.round((10000 * os.length) / v) / 100 : null) : null,
      revenue: orders ? money(revenue) : null,
      revenuePerVisitor: orders && v ? money(revenue / v) : null,
      aov: os.length ? money(os.reduce((t, o) => t + (o.total ?? 0), 0) / os.length) : null,
      refundedPct: os.length ? pct(os.filter((o) => (o.refunded ?? 0) > 0).length, os.length) : null,
      withChat: orders ? os.filter((o) => o.conv).length : null,
    };
  };
  const siena = arm('siena'), holdout = arm('holdout');
  const ready = !!orders && siena.visitors > 0 && holdout.visitors > 0;
  const both = siena.visitors > 0 && holdout.visitors > 0;
  const days = dates.size;
  const know = (a, b) => daysToKnow({ pA: a / siena.visitors, pB: b / holdout.visitors, visitorsA: siena.visitors, visitorsB: holdout.visitors, days });
  return {
    siena, holdout, days,
    ordersAvailable: !!orders,
    cartRateLift: both ? relLift(siena.cartRatePct, holdout.cartRatePct) : null,
    cartPValue: both ? pValue(siena.carted, siena.visitors, holdout.carted, holdout.visitors) : null,
    cartVerdict: both ? verdict({ ordersA: siena.carted, visitorsA: siena.visitors, ordersB: holdout.carted, visitorsB: holdout.visitors }) : 'no_data',
    cartDaysToKnow: both ? know(siena.carted, holdout.carted) : null,
    orderDaysToKnow: ready ? know(siena.orders, holdout.orders) : null,
    orderRateLift: ready ? relLift(siena.orderRatePct, holdout.orderRatePct) : null,
    revenuePerVisitorLift: ready ? relLift(siena.revenuePerVisitor, holdout.revenuePerVisitor) : null,
    refundGapPts: siena.refundedPct != null && holdout.refundedPct != null ? Math.round((siena.refundedPct - holdout.refundedPct) * 10) / 10 : null,
    pValue: ready ? pValue(siena.orders, siena.visitors, holdout.orders, holdout.visitors) : null,
    verdict: ready ? verdict({ ordersA: siena.orders, visitorsA: siena.visitors, ordersB: holdout.orders, visitorsB: holdout.visitors }) : 'no_data',
    // Extra revenue if the holdout had bought like the Siena group: what Siena added, at the holdout's size.
    addedRevenue: ready && siena.revenuePerVisitor != null && holdout.revenuePerVisitor != null ? money((siena.revenuePerVisitor - holdout.revenuePerVisitor) * siena.visitors) : null,
    note: 'Every order counts, with or without a chat, so this is what Siena changes for the whole store. Groups are sticky per device. DM link visitors and browsers without a device id are left out. Refunds stand in for returns until return reasons come in, and they lag orders by weeks.',
  };
}

export function buildOpeners({ widget = [], orders = null }) {
  const ev = (name) => widget.filter((w) => w.event === name);
  const offered = ev('opener_offered'), held = ev('opener_held_out');
  const shown = ev('opener_shown'), clicked = ev('opener_clicked'), dismissed = ev('opener_dismissed');
  const kinds = [...new Set([...offered, ...held].map((w) => w.kind).filter(Boolean))];
  const byKind = Object.fromEntries(kinds.map((k) => {
    const n = (rows) => rows.filter((w) => w.kind === k).length;
    return [k, { offered: n(offered), heldOut: n(held), shown: n(shown), clicked: n(clicked), dismissed: n(dismissed), clickPct: pct(n(clicked), n(shown)) }];
  }));
  // Devices that got an opener vs devices held out from it, and what they did after.
  const firstAt = (rows) => { const m = new Map(); for (const w of rows) if (w.device && !(m.get(w.device) <= w.at)) m.set(w.device, w.at); return m; };
  const got = firstAt(offered), heldOut = firstAt(held);
  for (const d of got.keys()) heldOut.delete(d);
  const sessionVh = new Map(ev('session_start').filter((s) => s.vh).map((s) => [s.sessionId, s]));
  const chatAt = new Map();
  for (const s of sessionVh.values()) if (!(chatAt.get(s.vh) <= s.at)) chatAt.set(s.vh, s.at);
  const carted = new Set(ev('add_to_cart').map((w) => sessionVh.get(w.sessionId)?.vh).filter(Boolean));
  const ordered = new Set((orders ?? []).map((o) => o.vh).filter(Boolean));
  const armOf = (m) => {
    const ds = [...m.keys()];
    const chatted = ds.filter((d) => chatAt.has(d) && chatAt.get(d) >= m.get(d));
    return { devices: ds.length, openedChatPct: pct(chatted.length, ds.length), cartPct: pct(ds.filter((d) => carted.has(d)).length, ds.length), orderPct: orders ? pct(ds.filter((d) => ordered.has(d)).length, ds.length) : null };
  };
  const a = armOf(got), b = armOf(heldOut);
  return {
    offered: offered.length, heldOut: held.length, shown: shown.length, clicked: clicked.length, dismissed: dismissed.length,
    clickPct: pct(clicked.length, shown.length), dismissPct: pct(dismissed.length, shown.length),
    byKind,
    got: a, held: b,
    openedChatLiftPts: a.openedChatPct != null && b.openedChatPct != null && b.devices ? Math.round((a.openedChatPct - b.openedChatPct) * 10) / 10 : null,
    cartLiftPts: a.cartPct != null && b.cartPct != null && b.devices ? Math.round((a.cartPct - b.cartPct) * 10) / 10 : null,
  };
}

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/[.!?]+$/, '');

export function buildAsking({ turns = [], events = [], starts = [] }) {
  const bySession = new Map();
  for (const t of turns) (bySession.get(t.sessionId) ?? bySession.set(t.sessionId, []).get(t.sessionId)).push(t);
  for (const list of bySession.values()) list.sort((x, y) => x.turn - y.turn);
  let asked = 0, answered = 0, tapped = 0;
  for (const list of bySession.values()) {
    list.forEach((t, i) => {
      if (!t.choices?.length) return;
      asked++;
      const next = list[i + 1];
      if (!next) return;
      answered++;
      if (t.choices.some((c) => norm(c) === norm(next.userText))) tapped++;
    });
  }
  const ev = (type) => events.filter((e) => e.type === type);
  const remembered = ev('remembered');
  const offeredSessions = new Set(turns.filter((t) => t.rememberOffered).map((t) => t.sessionId));
  const deviceYes = new Set(remembered.filter((e) => e.scope === 'device').map((e) => e.sessionId));
  const savedSizeTurns = turns.filter((t) => t.device === 'remembered' && t.fitFactsLoaded?.length);
  const stitches = ev('chat_email_stitch');
  return {
    questions: { asked, answered, answeredPct: pct(answered, asked), tappedChip: tapped, tappedPct: pct(tapped, answered) },
    remember: {
      offeredSessions: offeredSessions.size,
      byScope: countBy(remembered, (e) => e.scope),
      deviceAcceptPct: pct([...deviceYes].filter((s) => offeredSessions.has(s)).length, offeredSessions.size),
      marketingYes: ev('marketing_consent').length,
    },
    returning: {
      rememberedDeviceSessions: starts.filter((s) => s.device === 'remembered').length,
      sessionsUsingSavedSize: new Set(savedSizeTurns.map((t) => t.sessionId)).size,
    },
    email: {
      stitches: stitches.length,
      byVia: countBy(stitches, (e) => e.via),
      sizesMoved: stitches.reduce((n, e) => n + (e.sizes ?? 0), 0),
      klaviyoSent: ev('klaviyo_subscribed').length,
      klaviyoFailed: ev('klaviyo_subscribe_failed').filter((e) => e.skipped !== 'not_configured').length,
      klaviyoNotConfigured: ev('klaviyo_subscribe_failed').filter((e) => e.skipped === 'not_configured').length,
    },
    // Recognition Siena earned in the chat itself. Kept apart from Siena-only recognition (DM token, linked IG,
    // verified in a DM), which is the shared record bet's main metric.
    recognition: {
      device: starts.filter((s) => s.tier === 'anonymous' && s.device === 'remembered').length,
      chatEmail: stitches.length,
      sessions: starts.length,
    },
  };
}

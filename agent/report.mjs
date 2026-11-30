// Conversation reporting on top of the runtime logs: the funnel from chat to order, interests and offers (with the
// highlight holdout), and trends by day. Plain code, no LLM. Called from buildMetrics (agent/metrics.mjs).
//
// Inputs are already filtered to the date range: starts (widget session_start), turns, events, widget, interests
// (interests.jsonl rows) and orders (shop.chatOrders(): orders whose cart carried siena_conv).
// Sessions are counted by real time `at`, never the demo clock.
import { convRef } from './runtime.mjs';

const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);
const countBy = (rows, f) => rows.reduce((m, r) => { const k = f(r) ?? 'unknown'; m[k] = (m[k] ?? 0) + 1; return m; }, {});
const top = (o, n = 15) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n));
const money = (n) => Math.round(n * 100) / 100;
const day = (iso) => String(iso).slice(0, 10);

// ---------- funnel ----------
// Chats started -> shopper wrote -> saw product cards -> added to cart from a card -> placed an order from that cart.
// The order step needs the siena_conv cart attribute (widget, Nov 23 on). Orders are "assisted": the cart had at least
// one item added from a chat card, so the whole order total counts, not just that item.
// Shopping chats: at least one message about sizing, products, stock or deals, or product cards shown. Chats that were
// only about an order or a return are support, and comparing groups on all chats would punish signed-in shoppers, who
// ask "where's my order" far more often.
const SHOPPING_TOPICS = new Set(['sizing', 'product', 'stock', 'discounts']);
export function buildFunnel({ starts, turns, widget, orders = null, topicOf = null }) {
  const sessions = new Map(starts.map((s) => [s.sessionId, { tier: s.tier, source: s.source, conv: s.conv ?? convRef(s.sessionId) }]));
  const wrote = new Set(turns.map((t) => t.sessionId));
  const sawCards = new Set(turns.filter((t) => t.products?.length).map((t) => t.sessionId));
  const carted = new Set(widget.filter((w) => w.event === 'add_to_cart').map((w) => w.sessionId));
  const byConv = new Map();
  for (const o of orders ?? []) (byConv.get(o.conv) ?? byConv.set(o.conv, []).get(o.conv)).push(o);
  const ordered = new Set([...sessions].filter(([, s]) => byConv.has(s.conv)).map(([id]) => id));

  const steps = (ids) => {
    const all = [...ids];
    const n = [all.length, all.filter((i) => wrote.has(i)).length, all.filter((i) => sawCards.has(i)).length, all.filter((i) => carted.has(i)).length, orders ? all.filter((i) => ordered.has(i)).length : null];
    const names = ['chats', 'wrote', 'saw_products', 'added_to_cart', 'ordered'];
    return names.map((name, k) => ({ step: name, sessions: n[k], pctOfChats: n[k] == null ? null : pct(n[k], n[0]), pctOfPrevious: n[k] == null || k === 0 ? null : pct(n[k], n[k - 1]) }));
  };
  // Visitors: one widget visit per browser tab session (event 'visit'), or daily rollups ('visits', count) in demo data.
  // The denominator for the share of visitors who opened the chat. Null until the widget logs visits.
  // Held-out visitors never see the chat (agent/settings.mjs), so they're left out of the share who open it.
  const visits = widget.filter((w) => (w.event === 'visit' || w.event === 'visits') && w.group !== 'holdout').reduce((t, w) => t + (w.count ?? 1), 0);
  const assisted = [...ordered].flatMap((id) => byConv.get(sessions.get(id).conv));
  const revenue = assisted.reduce((t, o) => t + (o.total ?? 0) - (o.refunded ?? 0), 0);
  // Conversion by group on shopping chats only, with lift over anonymous shoppers. historyUsed splits recognized
  // shopping chats by whether any reply used the shopper's history (self-reported by the model, so an upper bound).
  const shopping = new Set(turns.filter((t) => t.products?.length || (topicOf && SHOPPING_TOPICS.has(topicOf(t.userText)))).map((t) => t.sessionId));
  const usedHistory = new Set(turns.filter((t) => t.contextUsed).map((t) => t.sessionId));
  const rate = (ids) => {
    const all = [...ids].filter((i) => shopping.has(i));
    return { chats: all.length, cartPct: pct(all.filter((i) => carted.has(i)).length, all.length), orderPct: orders ? pct(all.filter((i) => ordered.has(i)).length, all.length) : null };
  };
  const tierIds = (tier) => [...sessions].filter(([, s]) => s.tier === tier).map(([id]) => id);
  const anon = rate(tierIds('anonymous'));
  const lift = (r) => {
    const key = orders ? 'orderPct' : 'cartPct';
    return r[key] != null && anon[key] ? Math.round((r[key] / anon[key]) * 10) / 10 : null;
  };
  const withLift = (r) => ({ ...r, lift: lift(r) });
  const recognized = [...sessions].filter(([, s]) => s.tier !== 'anonymous').map(([id]) => id);
  const shoppingByTier = {
    anonymous: withLift(anon),
    product: withLift(rate(tierIds('product'))),
    full: withLift(rate(tierIds('full'))),
  };
  const historyEffect = {
    used: withLift(rate(recognized.filter((i) => usedHistory.has(i)))),
    notUsed: withLift(rate(recognized.filter((i) => !usedHistory.has(i)))),
  };
  const group = (f) => Object.fromEntries(Object.entries([...sessions].reduce((m, [id, s]) => ((m[f(s) ?? 'unknown'] ??= []).push(id), m), {}))
    .map(([k, ids]) => [k, steps(ids).map(({ step, sessions: n, pctOfChats }) => ({ step, sessions: n, pctOfChats }))]));
  return {
    steps: steps(sessions.keys()),
    visitors: visits || null,
    openedPct: visits ? pct(sessions.size, visits) : null,
    byTier: group((s) => s.tier),
    shoppingChats: shopping.size,
    shoppingByTier,
    historyEffect,
    liftBasis: orders ? 'order' : 'cart',
    bySource: group((s) => s.source),
    assistedOrders: assisted.length,
    assistedRevenue: money(revenue),
    averageOrder: assisted.length ? money(revenue / assisted.length) : null,
    ordersAvailable: orders != null,
    note: orders == null
      ? 'Order step needs Shopify (shop.chatOrders); not loaded for this read-out.'
      : 'Ordered = an order whose cart carried this chat\'s siena_conv tag (set on the first add to cart from a chat card). Carts tagged before Nov 23 are not counted. Revenue is the full order total net of refunds.',
  };
}

// ---------- interests and offers ----------
export function buildInterestReport({ turns, events, widget, interests }) {
  const captured = turns.flatMap((t) => t.interests ?? []);
  const droppedWhy = countBy(turns.flatMap((t) => t.interestsDropped ?? []), (d) => d.why);
  const value = (type) => top(countBy(interests.filter((i) => i.type === type), (i) => i.value), 10);

  // Highlights vs holdout: did the shopper add a highlighted item from a chat card in that session?
  const hl = events.filter((e) => e.type === 'highlights');
  const cartsBy = widget.filter((w) => w.event === 'add_to_cart').reduce((m, w) => ((m[w.sessionId] ??= new Set()).add(w.handle), m), {});
  const arm = (holdout) => {
    const s = hl.filter((e) => !!e.holdout === holdout);
    const converted = s.filter((e) => e.items.some((i) => cartsBy[e.sessionId]?.has(i.handle)));
    return { sessions: s.length, cartedAHighlight: converted.length, ratePct: pct(converted.length, s.length) };
  };
  const shown = arm(false);
  const held = arm(true);

  const flagged = events.filter((e) => e.type === 'offer_flag');
  return {
    captured: captured.length,
    capturedByType: countBy(captured, (i) => i.type),
    saved: interests.length,
    savedByType: countBy(interests, (i) => i.type),
    dropped: Object.values(droppedWhy).reduce((a, b) => a + b, 0),
    droppedWhy,
    topStyles: value('style'),
    topColors: value('color'),
    topAvoid: value('avoid'),
    highlights: {
      shown, holdout: held,
      liftPts: shown.ratePct != null && held.ratePct != null ? Math.round((shown.ratePct - held.ratePct) * 10) / 10 : null,
      byKind: countBy(hl.flatMap((e) => e.items), (i) => i.kind),
      usedInReply: turns.filter((t) => t.highlightsUsed?.length).length,
    },
    offers: {
      dealAsks: turns.filter((t) => t.dealAsk).length,
      dealAskPct: pct(turns.filter((t) => t.dealAsk).length, turns.length),
      turnsNamingACode: turns.filter((t) => t.offersMentioned?.length).length,
      byCode: countBy(turns.flatMap((t) => t.offersMentioned ?? []), (c) => c),
      flags: countBy(flagged, (e) => e.flag),
      recentFlags: flagged.slice(-15).reverse().map((e) => ({ at: e.at, flag: e.flag, tier: e.tier, detail: e.code ?? (e.codes ?? e.handles ?? []).join(' ') })),
    },
    note: 'Holdout shoppers get highlights computed but not shown (SIENA_HOLDOUT_PCT, default 10%, sticky per shopper). Compare cartedAHighlight rates; with few sessions the gap is noise.',
  };
}

// Handoff reasons are free text written by the model. Group them by keywords so the counts don't fragment.
const HANDOFF_GROUPS = [
  ['Damaged or wrong item', /damag|defect|broken|wrong item|wrong size sent|torn|stain|faulty|came apart|ripped/i],
  ['Delivery problem', /deliver|arriv|lost|tracking|package|stolen|missing|late/i],
  ['Policy exception', /exception|final sale|outside (the )?(return|window)|past (the )?window|refund.*sale|holiday return/i],
  ['Payment or price', /pay|charge|price|upgrade|costs more|difference|refund|discount|code/i],
  ['Asked for a person', /person|human|agent|someone|manager|speak|call/i],
  ['Wholesale or team order', /wholesale|club|team|bulk|corporate|logo|b2b|league/i],
];
export const handoffGroup = (reason) => HANDOFF_GROUPS.find(([, rx]) => rx.test(reason ?? ''))?.[0] ?? 'Other';

// ---------- trends ----------
// One row per day, plus what's rising: topic share in the last 7 days against the 7 before, and unmet demand.
export function buildTrends({ starts, turns, events, widget, interests, orders = null, topicOf, until = null }) {
  const days = new Set([...starts.map((s) => day(s.at)), ...turns.map((t) => day(t.at))]);
  const byConv = new Set((orders ?? []).map((o) => o.conv));
  const rows = [...days].sort().map((d) => {
    const on = (r) => day(r.at) === d;
    const t = turns.filter(on);
    const st = starts.filter(on);
    return {
      day: d,
      visitors: widget.filter((w) => on(w) && (w.event === 'visit' || w.event === 'visits')).reduce((t, w) => t + (w.count ?? 1), 0) || null,
      chats: st.length,
      recognizedPct: pct(st.filter((s) => s.tier !== 'anonymous').length, st.length),
      sienaOnlyPct: pct(st.filter((s) => s.source === 'siena').length, st.length),
      turns: t.length,
      addToCart: widget.filter((w) => on(w) && w.event === 'add_to_cart').length,
      orders: orders ? st.filter((s) => byConv.has(s.conv ?? convRef(s.sessionId))).length : null,
      handoffs: events.filter((e) => on(e) && e.type === 'handoff').length,
      dealAsks: t.filter((x) => x.dealAsk).length,
      ...Object.fromEntries(Object.entries(countBy(t.filter((x) => x.userText), (x) => topicOf(x.userText))).map(([k, v]) => [`topic_${k}`, v])),
    };
  });

  // Rising topics: share of shopper messages in the last 7 days vs the 7 days before (by `at`).
  const end = until ? new Date(until).getTime() : Math.max(0, ...turns.map((t) => new Date(t.at).getTime()));
  const win = (a, b) => turns.filter((t) => t.userText && new Date(t.at).getTime() > end - a * 864e5 && new Date(t.at).getTime() <= end - b * 864e5);
  const share = (rs) => { const c = countBy(rs, (t) => topicOf(t.userText)); return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, pct(v, rs.length)])); };
  const last = share(win(7, 0));
  const prev = share(win(14, 7));
  const rising = Object.keys({ ...last, ...prev }).map((k) => ({ topic: k, last7Pct: last[k] ?? 0, prior7Pct: prev[k] ?? 0, changePts: Math.round(((last[k] ?? 0) - (prev[k] ?? 0)) * 10) / 10 }))
    .sort((a, b) => b.changePts - a.changePts);

  // Unmet demand: sizes wanted while sold out, brands we can't size against, why chats went to a person.
  const waitRows = interests.filter((i) => i.type === 'waitlist');
  const waitlist = top(countBy(waitRows, (i) => `${i.value} ${i.size}`), 15);
  // Latest known restock date per handle and size, from the interest rows (captured from live stock at the time).
  const restock = Object.fromEntries(waitRows.filter((i) => i.restockDate).map((i) => [`${i.value} ${i.size}`, i.restockDate]));
  const titles = Object.fromEntries(waitRows.filter((i) => i.title).map((i) => [i.value, i.title]));
  const handoffs = events.filter((e) => e.type === 'handoff');
  const noMatchBrands = top(countBy(events.filter((e) => e.type === 'size_mapped' && !e.matched), (e) => e.brand), 10);
  const askedProducts = top(countBy(turns.flatMap((t) => (t.products ?? []).map((p) => p.split(':')[0])), (h) => h), 15);
  const cartedProducts = top(countBy(widget.filter((w) => w.event === 'add_to_cart'), (w) => w.handle), 15);
  return {
    byDay: rows,
    rising,
    demand: {
      waitlist, restock, titles, noMatchBrands, productsShown: askedProducts, productsCarted: cartedProducts,
      handoffs: handoffs.length,
      handoffGroups: top(countBy(handoffs, (e) => handoffGroup(e.reason)), 10),
      handoffReasons: handoffs.slice(-15).reverse().map((e) => ({ at: e.at, reason: e.reason, group: handoffGroup(e.reason) })),
    },
    note: 'Topics are rough keyword buckets (topicOf), one per message. Read the question log for the real wording.',
  };
}

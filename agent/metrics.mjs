// Metrics read-out from the runtime logs. Plain code, no LLM.
//
// buildMetrics({ dir, since, until }) -> report (JSON). metricsHtml(report, opts) -> the page (agent/metrics-page.mjs).
// CLI demo: node agent/metrics.mjs --demo --html /tmp/report.html
// CLI: node agent/metrics.mjs [--dir brands/badbirdie/runtime] [--since 2026-11-21] [--until ...] [--bf] [--json]
// Served on Render at GET /admin/metrics (agent/server.mjs), reading the persistent disk.
//
// Time filter uses real time `at`, never the demo `clock` (fixed at Black Friday, Nov 27, for the demo stories).
// Only real widget traffic reaches Render; eval and local runs write to the local runtime directory.
//
// Files: turns.jsonl (one per agent turn), events.jsonl (tool events), widget.jsonl (server and widget events),
// competitors.jsonl (other-brand products shoppers mention), fit-facts.jsonl (sizes Siena saved),
// interests.jsonl (what shoppers said they want, agent/interests.mjs).
// orders (optional): shop.chatOrders() rows, for the order step of the funnel. The server passes them; the CLI only
// with --orders (needs Shopify credentials).
// groupOrders (optional): shop.groupOrders() rows, every order tagged siena_group, for Siena vs holdout (agent/experiment.mjs).
// Funnel, interests and offers, and trends are built in agent/report.mjs.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildAttention } from './attention.mjs';
import { buildFunnel, buildInterestReport, buildTrends } from './report.mjs';
import { buildExperiment, buildOpeners, buildAsking } from './experiment.mjs';
import { buildLinks, ownersByDevice } from './history.mjs';
import { readThemes } from './themes.mjs';

// $ per million tokens: [input, output, cache read]. Cache writes bill at 1.25x input.
// Haiku 5.5's cache-read rate is assumed at 5% of input like the others.
export const PRICES = { 'claude-opus-5-5': [4, 20, 0.2], 'claude-sonnet-5-5': [2, 10, 0.1], 'claude-haiku-5-5': [0.1, 0.5, 0.005] };
export function turnCost(model, u) {
  const p = PRICES[model];
  if (!p || !u) return null;
  return (u.input * p[0] + (u.cacheWrite ?? 0) * p[0] * 1.25 + (u.cacheRead ?? 0) * p[2] + u.output * p[1]) / 1e6;
}

export function readJsonl(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);
const countBy = (rows, f) => rows.reduce((m, r) => { const k = f(r) ?? 'unknown'; m[k] = (m[k] ?? 0) + 1; return m; }, {});
const sortDesc = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));
const quantile = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null; };

// Rough topic for the product question log. Only for grouping; the text itself is the record.
const TOPICS = [
  ['black-friday', /\b(black friday|bf25|cyber monday|bfcm)\b/i],
  ['sizing', /\b(size|sizing|fit|fits|wear an?|small|medium|large|xl|waist|inseam|snug|loose|runs)\b/i],
  ['order', /\b(order|shipped|ship|tracking|deliver|arrive|cancel|change|swap|split|refund)\b|#\d{4}/i],
  ['stock', /\b(in stock|restock|back in|sold out|available)\b/i],
  ['returns', /\b(return|exchange)\b/i],
  ['discounts', /\b(code|discount|coupon|welcome10|team15|sale)\b/i],
  ['product', /\b(match|matching|recommend|new|color|colour|polo|skort|pant|hoodie|jacket|glove|hat)\b/i],
];
// Synthetic demo logs and orders (generator/runtime-demo.mjs). Read only with ?data=demo or --demo.
export const DEMO_DIR = join(process.cwd(), 'brands', 'badbirdie', 'demo-runtime');
export const DEMO_END = '2026-11-28T00:00:00.000Z'; // Black Friday is the last day (logs stop at 2 pm ET)
export const demoOrders = () => { const f = join(DEMO_DIR, 'chat-orders.json'); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : []; };
export const demoGroupOrders = () => { const f = join(DEMO_DIR, 'group-orders.json'); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : []; };

export const topicOf = (text) => TOPICS.find(([, rx]) => rx.test(text ?? ''))?.[0] ?? 'other';

// Black Friday to Cyber Monday in ET: Fri Nov 27 00:00 to Tue Dec 1 00:00. GET /admin/metrics?window=bf uses it.
export const BF_WINDOW = { since: '2026-11-27T05:00:00.000Z', until: '2026-12-01T05:00:00.000Z' };

// The calls Black Friday traffic decides. Each line comes from the Product OS metric (data/metrics.json in
// siena-product-os) unless marked proposed. act = the line is crossed and the call should be made now.
export function blackFridayCalls(r) {
  const row = (metric, now, line, crossed, call) => ({ metric, now: now ?? 'No data yet', line, status: now == null ? 'no data' : crossed ? 'act' : 'hold', call });
  const sess = r.recognition.sessions;
  const asked = r.questions.logged;
  const bfAsk = (r.questions.byTopic['black-friday'] ?? 0) + (r.questions.byTopic.discounts ?? 0);
  const bfPct = pct(bfAsk, asked);
  const handoffsPer100 = sess ? Math.round((1000 * r.identity.handoffs) / sess) / 10 : null;
  const p90 = r.perf.p90ms == null ? null : Math.round(r.perf.p90ms / 100) / 10;
  return [
    row('Reply time p90', p90 == null ? null : `${p90} s`, 'Under 8 s', p90 > 8,
      'Over 8 s: cache product reads for the weekend and keep stock reads live (slow turns make two live Shopify reads). Still over on Saturday: run the eval on Haiku 5.5 and switch if the judge holds 4.3.'),
    row('Siena-only recognition', r.recognition.sienaOnlyPct == null ? null : `${r.recognition.sienaOnlyPct}%`, '15% target, 5% floor', r.recognition.sienaOnlyPct < 15,
      'Under 15%: Channels sends Black Friday DM links after a product question, not on first contact. This is the number that proves shoppers come through Siena, and BF DM volume is the best test we will get this year.'),
    row('Black Friday and code questions', bfPct == null ? null : `${bfPct}% of ${asked}`, 'Over 20% (proposed)', bfPct > 20,
      'Over 20%: put the BF25 terms (25% off full price, not on sale items, ends Mon Nov 30) in the greeting and suggested questions, so shoppers stop asking and start choosing.'),
    row('Handoffs per 100 sessions', handoffsPer100, 'Over 10 (proposed)', handoffsPer100 > 10,
      'Over 10: add a person to the team desk for Saturday and Cyber Monday. Read the reasons below first; if one reason leads, fix it in the prompt or a rule instead.'),
    row('Kept the suggested size', r.cards.keptSuggestedPct == null ? null : `${r.cards.keptSuggestedPct}%`, 'Under 70% (proposed)', r.cards.keptSuggestedPct < 70,
      'Under 70%: Black Friday orders can come back until Jan 31, so fit returns land in January. Review the map_size reasons before Cyber Monday. Fit returns (25% lower target) is the renewal ROI line.'),
    row('Cost per turn', r.perf.costPerTurn == null ? null : `$${r.perf.costPerTurn}`, 'Under $0.02', r.perf.costPerTurn > 0.02,
      `Over $0.02: run the eval on the next cheaper model and switch if the judge holds. Spend so far in this range: $${r.perf.costTotal}.`),
  ];
}

export function buildMetrics({ dir, since = null, until = null, questionLimit = 100, orders: chatOrderRows = null, groupOrders = null } = {}) {
  const inRange = (r) => (!since || r.at >= since) && (!until || r.at < until);
  const load = (f) => readJsonl(join(dir, f)).filter(inRange);
  const turns = load('turns.jsonl');
  const events = load('events.jsonl');
  const widget = load('widget.jsonl');
  const competitors = load('competitors.jsonl');
  const fitFacts = load('fit-facts.jsonl');
  const interests = load('interests.jsonl');
  const placedIn = (o) => (!since || o.placedAt >= since) && (!until || o.placedAt < until);
  const inOrders = chatOrderRows ? chatOrderRows.filter(placedIn) : null;
  const inGroupOrders = groupOrders ? groupOrders.filter(placedIn) : null;

  // ---- Recognition: at session start (widget), and by the end of the session (last turn, after any verification).
  const starts = widget.filter((w) => w.event === 'session_start');
  const recognized = starts.filter((s) => s.tier !== 'anonymous');
  const lastTurn = new Map();
  for (const t of turns) if (t.sessionId) lastTurn.set(t.sessionId, t);
  const ends = [...lastTurn.values()];
  const recognition = {
    sessions: starts.length,
    recognizedAtStart: recognized.length,
    recognizedAtStartPct: pct(recognized.length, starts.length),
    bySource: countBy(starts, (s) => s.source),
    bySourcePct: Object.fromEntries(['shopify', 'klaviyo', 'siena', 'none'].map((k) => [k, pct(starts.filter((s) => s.source === k).length, starts.length)])),
    sienaOnlyPct: pct(starts.filter((s) => s.source === 'siena').length, starts.length),
    byVia: countBy(starts, (s) => s.via),
    sessionsWithTurns: ends.length,
    byEndSource: countBy(ends, (t) => t.identity?.source),
    upgradedInChat: ends.filter((t) => ['verified', 'email_code'].includes(t.identity?.via)).length,
    note: "Siena only means Siena's own layer recognized them (DM token, linked IG account, or verified inside a DM). Shopify and Klaviyo already know these shoppers; Siena only is the part a merchant can't get without Siena.",
  };

  // ---- Context used. injected ids: F = fact, T = thread, I = interest, H = highlight, O = order, P = product page.
  // contextUsed counts F, T, I and H.
  const withHistory = turns.filter((t) => (t.injected ?? []).some((i) => /^[FTIH]\d/.test(i)));
  const context = {
    turns: turns.length,
    contextUsed: turns.filter((t) => t.contextUsed).length,
    contextUsedPct: pct(turns.filter((t) => t.contextUsed).length, turns.length),
    turnsWithHistory: withHistory.length,
    contextUsedWhenHistoryPct: pct(withHistory.filter((t) => t.contextUsed).length, withHistory.length),
    note: 'Self-reported by the model (<context_used>), and it over-tags: in the eval it agreed with the expected answer on 23 of 30 prompts, and every miss was a false positive. Treat as an upper bound.',
  };

  // ---- Identity events
  const ev = (type) => events.filter((e) => e.type === type);
  const identity = {
    stitches: ev('stitch').length,
    verificationSucceeded: ev('verification_succeeded').length,
    verificationFailed: ev('verification_failed').length,
    handoffs: ev('handoff').length,
    handoffReasons: ev('handoff').slice(-20).map((e) => ({ at: e.at, tier: e.tier, reason: e.reason })),
    toolBlocked: ev('tool_blocked').length,
  };

  // ---- Order changes
  const orders = {
    proposed: ev('order_change_proposed').length,
    applied: ev('order_change_applied').filter((e) => !e.dryRun).length,
    appliedDryRun: ev('order_change_applied').filter((e) => e.dryRun).length,
    failed: ev('order_change_failed').length,
    backorderExceptions: ev('backorder_swap_exception').filter((e) => e.stage === 'applied').length,
    confirmedBy: countBy(ev('order_change_applied'), (e) => e.confirmedBy),
  };

  // ---- Sizing from other brands
  const maps = ev('size_mapped');
  const carts = widget.filter((w) => w.event === 'add_to_cart');
  const mappedKey = new Set(maps.filter((m) => m.matched && m.handle).map((m) => `${m.sessionId}|${m.handle}`));
  const cartAfterMap = carts.filter((c) => mappedKey.has(`${c.sessionId}|${c.handle}`));
  const factTurns = turns.filter((t) => t.fitFactsLoaded?.length);
  const sizing = {
    mapSizeCalls: maps.length,
    matched: maps.filter((m) => m.matched).length,
    noMatchFallback: maps.filter((m) => !m.matched).length,
    byBrand: sortDesc(countBy(maps, (m) => m.brandKey ?? `other: ${m.brand}`)),
    confidence: countBy(maps.filter((m) => m.matched), (m) => m.confidence),
    saved: countBy(maps, (m) => (m.saved === false ? 'not saved' : m.saved)),
    savedByKey: countBy(maps.filter((m) => m.saved === 'profile'), (m) => m.keyType),
    fitFactsWritten: fitFacts.length,
    turnsWithSavedFit: factTurns.length,
    savedFitUsed: factTurns.filter((t) => t.used?.some((u) => t.fitFactsLoaded.includes(u))).length,
    addToCartAfterMap: cartAfterMap.length,
    keptMappedSize: cartAfterMap.filter((c) => c.kept).length,
    note: 'Size table is illustrative, not real brand charts. "Kept" means the shopper added the size Siena preselected on the card.',
  };

  // ---- Cards and cart
  const dropped = widget.filter((w) => w.event === 'cards_dropped');
  const cards = {
    turnsWithCards: turns.filter((t) => t.products?.length).length,
    cardsAsked: turns.reduce((n, t) => n + (t.products?.length ?? 0), 0),
    cardsDropped: dropped.reduce((n, w) => n + ((w.asked?.length ?? 0) - (w.shown?.length ?? 0)), 0),
    droppedExamples: dropped.slice(-10).map((w) => ({ at: w.at, asked: w.asked, shown: w.shown })),
    sizePreselected: turns.reduce((n, t) => n + (t.products ?? []).filter((p) => p.includes(':')).length, 0),
    addToCart: carts.length,
    addToCartWithSuggestedSize: carts.filter((c) => c.suggested).length,
    keptSuggestedSize: carts.filter((c) => c.kept).length,
    keptSuggestedPct: pct(carts.filter((c) => c.kept).length, carts.filter((c) => c.suggested).length),
  };

  // ---- Latency and cost
  const ms = turns.map((t) => t.ms).filter(Number.isFinite);
  const costs = turns.map((t) => turnCost(t.model, t.usage)).filter((x) => x != null);
  const perf = {
    p50ms: quantile(ms, 0.5),
    p90ms: quantile(ms, 0.9),
    byModel: countBy(turns, (t) => t.servedBy ?? t.model),
    costTotal: Math.round(costs.reduce((a, b) => a + b, 0) * 1000) / 1000,
    costPerTurn: costs.length ? Math.round((costs.reduce((a, b) => a + b, 0) / costs.length) * 10000) / 10000 : null,
    thinkingDroppedTurns: turns.filter((t) => t.thinkingDropped?.length).length,
    errors: countBy(widget.filter((w) => /error/.test(w.event)), (w) => w.event),
  };

  // ---- What shoppers ask, and what they already own
  const asked = turns.filter((t) => t.userText);
  const owners = ownersByDevice(readJsonl(join(dir, 'links.jsonl')));
  const questions = {
    logged: asked.length,
    byTopic: sortDesc(countBy(asked, (t) => topicOf(t.userText))),
    // Reporting only (Ricky, Nov 24): anonymous questions show here with their answers. who: known (recognized in that
    // chat), linked (anonymous then, proven since: agent/history.mjs) or anonymous (still in the anonymous bucket).
    recent: asked.slice(-questionLimit).reverse().map((t) => ({ at: t.at, tier: t.identity?.tier, topic: topicOf(t.userText), text: t.userText.slice(0, 300), answer: t.replyText ? t.replyText.slice(0, 400) : null, who: t.identity?.tier !== 'anonymous' ? 'known' : t.vh && owners.has(t.vh) ? 'linked' : 'anonymous', tools: t.toolCalls })),
  };
  const competitorBrands = {
    mentions: competitors.length,
    byBrand: sortDesc(countBy(competitors, (c) => c.brand)),
    recent: competitors.slice(-20).reverse().map((c) => ({ at: c.at, brand: c.brand, item: c.item, size: c.size, fit: c.fit, tier: c.tier })),
  };

  const funnel = buildFunnel({ starts, turns, widget, orders: inOrders, topicOf });
  const interestsOffers = buildInterestReport({ turns, events, widget, interests });
  const trends = buildTrends({ starts, turns, events, widget, interests, orders: inOrders, topicOf, until });
  const experiment = buildExperiment({ widget, orders: inGroupOrders });
  const openers = buildOpeners({ widget, orders: inGroupOrders });
  const asking = buildAsking({ turns, events, starts });
  // Links are read whole, not by date: a device proven last month still owns this week's anonymous questions.
  const links = buildLinks({ turns, links: readJsonl(join(dir, 'links.jsonl')) });

  return withCalls({
    generatedAt: new Date().toISOString(),
    range: { since, until, field: 'at (real time)' },
    counts: { turns: turns.length, events: events.length, widget: widget.length, competitors: competitors.length, fitFacts: fitFacts.length, interests: interests.length, chatOrders: inOrders?.length ?? null, groupOrders: inGroupOrders?.length ?? null },
    // Themes are their own weekly read (agent/themes.mjs) with their own date range, not this page's.
    themes: readThemes(dir),
    experiment, openers, asking, links, funnel, recognition, context, identity, orders, sizing, cards, interestsOffers, trends, perf, questions, competitorBrands,
  });
}

export function withCalls(report) {
  return { ...report, blackFriday: { window: BF_WINDOW, calls: blackFridayCalls(report) }, attention: buildAttention(report) };
}

// The page lives in agent/metrics-page.mjs.
import { metricsHtml } from './metrics-page.mjs';
export { metricsHtml };

// ---------- CLI ----------
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opt = (n) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : null);
  const { RUNTIME } = await import('./runtime.mjs');
  const bfw = args.includes('--bf') ? BF_WINDOW : null;
  const since = bfw?.since ?? (opt('since') && new Date(opt('since')).toISOString());
  // --demo reads the synthetic logs (generator/runtime-demo.mjs). --html <file> writes the page instead of printing.
  const demo = args.includes('--demo');
  const orders = demo ? demoOrders() : args.includes('--orders') ? await (await import('./shop.mjs')).chatOrders({ since }) : null;
  const groupOrders = demo ? demoGroupOrders() : args.includes('--orders') ? await (await import('./shop.mjs')).groupOrders({ since }) : null;
  const r = buildMetrics({ groupOrders, dir: demo ? DEMO_DIR : opt('dir') ?? RUNTIME, since, until: bfw?.until ?? (opt('until') && new Date(opt('until')).toISOString()), questionLimit: opt('html') ? 100 : 15, orders });
  if (opt('html')) { (await import('node:fs')).writeFileSync(opt('html'), metricsHtml(r, { demo })); console.log(`Wrote ${opt('html')}`); process.exit(0); }
  if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); process.exit(0); }
  const { questions, competitorBrands, trends, funnel, blackFriday, experiment, ...rest } = r;
  console.log('\n## Siena vs holdout', JSON.stringify(experiment));
  console.log('\n## Black Friday calls');
  for (const c of blackFriday.calls) console.log(`  [${c.status}] ${c.metric}: ${c.now} (line ${c.line})`);
  console.log('\n## funnel');
  for (const s of funnel.steps) console.log(`  ${s.step.padEnd(14)} ${String(s.sessions ?? '-').padStart(5)}  ${s.pctOfChats ?? '-'}% of chats`);
  if (funnel.ordersAvailable) console.log(`  assisted revenue $${funnel.assistedRevenue} from ${funnel.assistedOrders} orders`);
  console.log('\n## rising topics', JSON.stringify(trends.rising.slice(0, 5)));
  for (const [k, v] of Object.entries(rest)) {
    if (typeof v !== 'object') continue;
    console.log(`\n## ${k}`);
    for (const [kk, vv] of Object.entries(v)) if (kk !== 'note') console.log(`  ${kk}: ${typeof vv === 'object' ? JSON.stringify(vv) : vv}`);
  }
  console.log('\n## questions', JSON.stringify(questions.byTopic));
  for (const q of questions.recent) console.log(`  [${q.topic}] ${q.text.slice(0, 100)}`);
  console.log('\n## competitor brands', JSON.stringify(competitorBrands.byBrand));
}

// Ask Siena: questions about anything in Siena Record, answered from the record's own data (POST /record/ask).
// askContext() turns the joined record for one date range (agent/record.mjs) plus the Shopping Agent report
// (agent/metrics.mjs) into compact JSON: products, customers, orders, returns, reviews, tickets, DMs, DM links and chat
// metrics. Names and cities are in it, as on the pages; emails, phone numbers and street addresses never are.
// askSiena() sends that JSON as a cached system block with the question and the last few turns, and gets back a short
// answer plus the products, customers and pages it relied on, which the server checks against the record before it
// builds links. Model: SIENA_ASK_MODEL (default claude-opus-5-5), effort SIENA_ASK_EFFORT (default low: it's a chat).
import { RANGES, DEFAULT_RANGE } from './record.mjs';
import { pageHref, PAGES } from './record-shell.mjs';

export const ASK_MODEL = process.env.SIENA_ASK_MODEL || 'claude-opus-5-5';
const ASK_EFFORT = ['low', 'medium', 'high'].includes(process.env.SIENA_ASK_EFFORT) ? process.env.SIENA_ASK_EFFORT : 'low';
export const LIMITS = { question: 500, turns: 6, turnChars: 2000 };

const r2 = (n) => (n == null ? null : Math.round(n * 100) / 100);
const short = (s, n = 160) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
// Belt and braces: the record never carries emails or street lines, but strip anything shaped like one.
const scrub = (s) => String(s ?? '').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]').replace(/\+?\d[\d\s().-]{8,}\d/g, '[phone]');

// The record can hold thousands of customers. The model gets the hero customers and the top spenders in full, and
// everyone in a summary, so the context stays around the same size at any scale.
const KEY_CUSTOMERS = 60;
function keyCustomers(list) {
  const heroes = list.filter((c) => c.hero), rest = list.filter((c) => !c.hero).sort((a, b) => b.spend - a.spend);
  return [...heroes, ...rest.slice(0, KEY_CUSTOMERS)];
}
function summarizeCustomers(list) {
  const buyers = list.filter((c) => c.orders > 0), count = (f) => list.filter(f).length;
  const cities = Object.entries(list.reduce((m, c) => (c.city ? { ...m, [c.city]: (m[c.city] ?? 0) + 1 } : m), {})).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const byChannels = list.reduce((m, c) => ({ ...m, [c.channels.length >= 4 ? '4+' : c.channels.length]: (m[c.channels.length >= 4 ? '4+' : c.channels.length] ?? 0) + 1 }), {});
  return {
    note: `Full profiles below cover the hero customers and the top ${KEY_CUSTOMERS} by spend; these totals cover everyone.`,
    customers: list.length, buyers: buyers.length, repeatBuyers: count((c) => c.orders >= 2), returnedSomething: count((c) => c.returned > 0), contactedSupport: count((c) => c.contacts > 0),
    instagramLinked: count((c) => !!c.igHandle), klaviyoSubscribed: count((c) => c.klaviyo), knownInChannels: byChannels,
    averageSpendPerBuyer: buyers.length ? r2(buyers.reduce((a, c) => a + c.spend, 0) / buyers.length) : 0, topCities: cities,
  };
}
function linksByProduct(links) {
  const m = new Map();
  for (const l of links) { const x = m.get(l.handle) ?? { product: l.product, handle: l.handle, sent: 0, opened: 0, ordered: 0, revenue: 0 }; x.sent++; x.opened += l.opened ? 1 : 0; if (l.order) { x.ordered++; x.revenue += l.order.total ?? 0; } m.set(l.handle, x); }
  return [...m.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 15).map((x) => ({ ...x, revenue: r2(x.revenue) }));
}

export function askContext(r, { range = DEFAULT_RANGE, shopping = null } = {}) {
  const o = r.overview, s = r.agents.support, so = r.agents.social;
  const ctx = {
    store: 'Bad Birdie, a golf apparel brand on Shopify. Sample workspace: synthetic customers, orders, tickets, DMs and chats on a dev store.',
    range: { key: range, label: RANGES[range]?.label, from: RANGES[range]?.from, toExclusive: RANGES[range]?.to, now: 'Black Friday, Nov 27, 2026, 2 pm ET' },
    totals: r.totals,
    kpis: Object.fromEntries(Object.entries(o.kpis).map(([k, v]) => [k, typeof v === 'number' ? r2(v) : v])),
    findings: o.insights.map((i) => ({ team: i.team, title: i.title, body: i.body, action: i.action, value: i.value ?? null })),
    monthly: { months: o.months, salesViaDmLinks: o.series.sales.dm, salesOther: o.series.sales.other, orders: o.series.orders, returnsFit: o.series.returns.fit, returnsOther: o.series.returns.other, contactsByChannel: o.series.contacts },
    chatTopicsByWeek: o.chat.byWeek,
    spendByChannelsKnown: o.byReach,
    reviews: o.reviews.stats,
    geo: { regions: o.geo.regions.map((g) => ({ name: g.name, states: g.states, orders: g.orders, sales: r2(g.sales), share: r2(g.share) })), warmShare: r2(o.geo.warmShare), seasonality: o.geo.seasonality, poloSizes: o.geo.polo },
    products: r.products.map((p) => ({
      handle: p.handle, title: p.title, type: p.type, unitsSold: p.sold.units, revenue: r2(p.sold.revenue), orders: p.sold.orders, viaDmLink: p.sold.viaDm,
      returned: p.returns.units, returnRate: r2(p.returns.rate), returnReasons: p.returns.reasons.slice(0, 5).map((x) => short(x.text, 100)),
      rating: r2(p.rating), reviews: p.reviews.length, reviewsSayRunsSmall: p.reviewFit.small, reviewsSayRunsLarge: p.reviewFit.large,
      lowReviews: p.reviews.filter((x) => x.rating <= 3).slice(0, 2).map((x) => short(`${x.rating}★ size ${x.size}: ${x.text}`, 140)),
      questions: p.questions.length, sampleQuestions: p.questions.slice(0, 3).map((q) => short(q.text, 100)), tickets: p.support.length,
      promoted: { post: p.promo.post, dmLinks: p.promo.dmLinks, dmOrders: p.promo.dmOrders, chatAlerts: p.promo.alerts, onSale: p.onSale },
      soldOutSizes: p.soldOut.map((x) => x.size), wantedWhileSoldOut: p.wanted.waitlist, wantedBySize: p.wanted.bySize, addedFromChat: p.wanted.carted,
      fitNote: p.fitNote, whatToDo: p.signal?.text ?? null,
    })),
    customerSummary: summarizeCustomers(r.customers),
    customers: keyCustomers(r.customers).map((c) => ({
      ref: c.ref, name: c.name, city: c.city, channels: c.channels, orders: c.orders, spend: r2(c.spend), returned: c.returned, contacts: c.contacts,
      sizes: c.sizes, instagram: c.igHandle ? `@${c.igHandle}` : null, klaviyoSubscribed: c.klaviyo, lastSeen: c.lastAt?.slice(0, 10) ?? null,
      saidToUs: c.facts.slice(0, 4).map((f) => short(`${f.type}: ${f.note}`, 100)),
      recent: c.timeline.slice(0, 4).map((e) => short(`${e.at?.slice(0, 10)} ${e.kind}: ${scrub(e.text)}${e.amount != null ? ` ($${Math.round(e.amount)})` : ''}`, 180)),
    })),
    support: {
      contacts: s.contacts, resolvedByAi: r2(s.aiRate), wentToPerson: s.toPerson, open: s.open, medianFirstReplyMin: s.replyMin, topics: s.topics, channels: s.channels.map((c) => ({ ...c, aiRate: r2(c.aiRate) })),
      handoffs: s.handoffs.slice(0, 40).map((c) => ({ at: c.at.slice(0, 10), channel: c.channel, topic: c.topic, who: c.who, asked: short(scrub(c.ask), 160), firstReply: short(c.answer, 160) })),
      latest: s.latest.map((c) => ({ at: c.at.slice(0, 10), channel: c.channel, topic: c.topic, who: c.who, by: c.by, asked: short(scrub(c.ask), 140) })),
      findings: s.findings.map((f) => ({ title: f.title, body: f.body })),
    },
    social: {
      instagramDms: so.dms, dmResolvedByAi: r2(so.dmAiRate), dmLinksByProduct: linksByProduct(so.links), latestDmLinks: so.links.slice(0, 40).map((l) => ({ sent: l.at.slice(0, 10), product: l.product, handle: l.handle, to: l.who, opened: l.opened, order: l.order })),
      dmLinkRevenue: r2(so.dmRevenue), instagramAccounts: so.igAccounts, tiedToCustomer: so.linked, notTiedYet: so.unresolved, howTied: so.byMethod,
      campaigns: so.campaigns.map((c) => ({ post: c.post?.title, keyword: c.keyword, code: c.code, offer: c.offer, at: c.at.slice(0, 10) })), dmTopics: so.dmTopics,
      findings: so.findings.map((f) => ({ title: f.title, body: f.body })),
    },
  };
  if (shopping) ctx.shoppingAgent = shoppingContext(shopping);
  return ctx;
}

// The Shopping Agent's numbers for the same range: chats on the store, the funnel, recognition, speed, cost, demand.
function shoppingContext(m) {
  const f = m.funnel, step = (k) => f.steps.find((x) => x.step === k);
  return {
    note: 'Store chat logs cover Oct 31 to Nov 27, 2026 (four weeks ending Black Friday).',
    chats: step('chats')?.sessions ?? 0, sentAMessage: step('wrote')?.sessions ?? 0, addedToCart: step('added_to_cart')?.sessions ?? 0,
    ordersFromChat: f.ordersAvailable ? f.assistedOrders : null, revenueFromChat: f.ordersAvailable ? r2(f.assistedRevenue) : null, averageOrder: r2(f.averageOrder),
    shopperMessages: m.counts.turns, knownOnlyThroughSienaPct: m.recognition.sienaOnlyPct, recognizedAtStartPct: m.recognition.recognizedAtStartPct,
    replySecondsP50: m.perf.p50ms != null ? r2(m.perf.p50ms / 1000) : null, replySecondsP90: m.perf.p90ms != null ? r2(m.perf.p90ms / 1000) : null, modelFeePerReply: m.perf.costPerTurn,
    knowingTheShopper: m.funnel.shoppingByTier ?? null,
    holdout: m.experiment ? { siena: m.experiment.siena, holdout: m.experiment.holdout, verdict: m.experiment.verdict, cartVerdict: m.experiment.cartVerdict } : null,
    topicsLast7VsPrior7: (m.trends?.rising ?? []).slice(0, 8),
    soldOutSizesWanted: m.trends?.demand?.waitlist ?? {}, brandsWeCantCompare: m.trends?.demand?.noMatchBrands ?? {}, handoffReasons: m.trends?.demand?.handoffGroups ?? {},
    discountRuleFlags: m.interestsOffers?.offers?.flags ?? {},
    whatToActOn: (m.attention?.items ?? []).map((i) => ({ level: i.level, owner: i.owner, finding: i.finding, action: i.action })),
    latestQuestions: (m.questions?.recent ?? []).slice(0, 12).map((q) => ({ at: q.at?.slice(0, 16), topic: q.topic, asked: short(scrub(q.text), 140) })),
  };
}

const SYSTEM = `You are Siena, the assistant inside Siena's Agent of Record: the one record of a Shopify brand. It joins every product and customer across Shopify orders, returns, reviews, support tickets, Instagram DMs, DM links and the Shopping Agent's store chats. The record for the selected date range is in the JSON that follows.

Answer the user's question from that JSON only.
- Lead with the answer in one or two sentences with the numbers that matter. Add up to four short lines of detail only when they help. Plain text: no markdown headings, tables, bold or bullet symbols. Separate paragraphs with a blank line.
- Compute from the data when the question needs it (sums, shares, rankings) and keep the arithmetic right. Say "in this range" when a number depends on the dates.
- If the record doesn't hold the answer, say so in one line and say what it does hold that comes closest. Never invent products, customers, numbers or causes.
- When the question asks what to do, recommend one concrete next step and who owns it, from the record's findings when one fits.
- This is sample data on a dev store. Don't mention JSON, fields or how the data is stored.
- In refs, list up to five products (by handle), customers (by ref) or pages (overview, products, customers, shopping, support, social) that the answer relies on, most important first. Only use handles and refs that appear in the record.`;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['answer', 'refs'],
  properties: {
    answer: { type: 'string' },
    refs: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['kind', 'id'], properties: { kind: { type: 'string', enum: ['product', 'customer', 'page'] }, id: { type: 'string' } } } },
  },
};

// Validate and trim what the browser sent. Returns { error } or { question, history }.
export function cleanAsk(body) {
  const question = typeof body?.question === 'string' ? body.question.trim() : '';
  if (!question) return { error: 'Ask a question first.' };
  if (question.length > LIMITS.question) return { error: `Keep questions under ${LIMITS.question} characters.` };
  const turns = Array.isArray(body.history) ? body.history.slice(-LIMITS.turns) : [];
  const history = turns.filter((t) => t && ['user', 'assistant'].includes(t.role) && typeof t.content === 'string' && t.content.trim()).map((t) => ({ role: t.role, content: t.content.slice(0, LIMITS.turnChars) }));
  // The API wants turns to start with the user; drop a leading assistant turn left by trimming.
  while (history.length && history[0].role !== 'user') history.shift();
  return { question, history };
}

// Turn the model's refs into links the page can follow: only handles, refs and pages the record has.
export function refLinks(refs, r, range) {
  const seen = new Set(), out = [];
  for (const x of refs ?? []) {
    const key = `${x?.kind}:${x?.id}`;
    if (seen.has(key) || out.length >= 5) continue;
    seen.add(key);
    if (x.kind === 'product') { const p = r.products.find((y) => y.handle === x.id); if (p) out.push({ label: p.title, href: `${pageHref('products', { range, p: p.handle })}#detail` }); }
    if (x.kind === 'customer') { const c = r.customers.find((y) => y.ref === x.id); if (c) out.push({ label: c.name, href: `${pageHref('customers', { range, c: c.ref })}#detail` }); }
    if (x.kind === 'page' && PAGES[x.id]) out.push({ label: PAGES[x.id].name, href: pageHref(x.id, { range }) });
  }
  return out;
}

export async function askSiena({ question, history = [], context, page = 'overview', model = ASK_MODEL, client = null }) {
  const Anthropic = (await import('@anthropic-ai/sdk')).default;
  const c = client ?? new Anthropic(process.env.ANTHROPIC_WORKSPACE_ID ? { defaultHeaders: { 'anthropic-workspace-id': process.env.ANTHROPIC_WORKSPACE_ID } } : {});
  const fallback = /^claude-(opus|sonnet|fable)-/.test(model);
  const res = await c.beta.messages.create({
    model,
    max_tokens: 16000,
    output_config: { effort: ASK_EFFORT, format: { type: 'json_schema', schema: SCHEMA } },
    ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    // The record is the same for every question on a range, so it sits in a cached block after the instructions.
    system: [{ type: 'text', text: SYSTEM }, { type: 'text', text: JSON.stringify(context), cache_control: { type: 'ephemeral' } }],
    messages: [...history, { role: 'user', content: `[Asked from the ${PAGES[page]?.name ?? 'Overview'} page]\n${question}` }],
  });
  if (res.stop_reason === 'refusal') return { answer: "Siena can't help with that one. Ask about the store's products, customers, orders, tickets, DMs or chats.", refs: [], usage: res.usage };
  if (res.stop_reason === 'max_tokens') throw new Error('ask: answer cut off at max_tokens');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const out = JSON.parse(text);
  return { answer: String(out.answer ?? '').trim(), refs: Array.isArray(out.refs) ? out.refs : [], model: res.model, usage: res.usage };
}

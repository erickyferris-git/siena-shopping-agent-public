// The shared record (Product OS bet "Record"): one view of each product and each customer, joined across what the
// brand promotes (the Gift Guide post, DM links, sales), what sells (orders) and where it fails (returns, support
// tickets, DMs, chat questions, sizes wanted while sold out). Rendered by agent/record-page.mjs at GET /record/demo.
//
// Demo data only: the synthetic Bad Birdie fixtures (brands/badbirdie/synthetic: customers, orders, tickets and DMs,
// Instagram links, DM links, Klaviyo) plus the seeded chat logs (brands/badbirdie/demo-runtime). There are no reviews
// come from generator/reviews.mjs (one per real buyer, after delivery), each answered by Siena Support. Emails and addresses never leave this module.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOverview } from './record-overview.mjs';
import { buildAgents } from './record-agents.mjs';
import { scaleRecord } from './record-scale.mjs';

const BRAND = join(dirname(fileURLToPath(import.meta.url)), '..', 'brands', 'badbirdie');
const json = (f, fallback = []) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : fallback);
const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []);

// scale: add the store-sized background year (agent/record-scale.mjs) around the committed fixtures. On by default;
// SIENA_RECORD_SCALE=0 or { scale: false } shows the fixtures alone.
export function loadRecordData({ synthetic = join(BRAND, 'synthetic'), runtime = join(BRAND, 'demo-runtime'), scale = process.env.SIENA_RECORD_SCALE !== '0' } = {}) {
  const base = {
    customers: json(join(synthetic, 'customers.json')),
    orders: json(join(synthetic, 'orders.json')),
    conversations: json(join(synthetic, 'conversations.json')),
    dmTokens: json(join(synthetic, 'dm-tokens.json')),
    igLinks: json(join(synthetic, 'identity-links.json')),
    klaviyo: json(join(synthetic, 'klaviyo-profiles.json')),
    config: json(join(synthetic, 'store-config.json'), {}),
    reviews: json(join(synthetic, 'reviews.json')),
    turns: lines(join(runtime, 'turns.jsonl')),
    interests: lines(join(runtime, 'interests.jsonl')),
  };
  if (!scale) return base;
  const x = scaleRecord(base);
  return {
    ...base,
    customers: [...base.customers, ...x.customers], orders: [...base.orders, ...x.orders], conversations: [...base.conversations, ...x.conversations],
    dmTokens: [...base.dmTokens, ...x.dmTokens], igLinks: [...base.igLinks, ...x.igLinks], klaviyo: [...base.klaviyo, ...x.klaviyo], reviews: [...base.reviews, ...x.reviews],
  };
}

const titleFromHandle = (h) => h.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const CHANNEL = { ig_dm: 'Instagram DM', chat: 'Chat', email: 'Email' };
// Chat logs tie a question to the card shown, which isn't always what was asked about. A question that names another
// kind of item or another colorway ("the black hoodie" on a skort) stays off this product.
const ITEM_RX = /\b(skorts?|polos?|hoodies?|pants?|joggers?|quarterzips?|hats?|gloves?|shorts|sleeveless|long sleeve|jackets?|vests?|crewnecks?|dresses?|headcovers?|socks)\b/gi;
const COLOR_RX = /\b(black|navy|white|graystone|graphite|frosty petal|lush out|blooming back nine|teal|blue|pink|green|red)\b/gi;
function aboutProduct(text, p) {
  const name = `${p.title ?? ''} ${p.type ?? ''} ${p.handle.replace(/-/g, ' ')}`.toLowerCase();
  const items = (text.match(ITEM_RX) ?? []).map((w) => w.toLowerCase().replace(/s$/, ''));
  const colors = (text.match(COLOR_RX) ?? []).map((w) => w.toLowerCase());
  return items.every((w) => name.includes(w)) && colors.every((w) => name.includes(w));
}
const FIT_RX = /\b(small|big|large|tight|snug|loose|short|long|size|fit|waist|inseam)\b/i;

// The reporting window: twelve full months, Dec 2025 to Nov 2026 (the sample's Black Friday is Nov 27, 2026).
// Date ranges every page offers (?range=). The sample's "now" is Black Friday, Nov 27, 2026 at 2 pm ET.
const UPDATED = '2026-11-27T19:00:00Z';
export const RANGES = {
  bf: { key: 'bf', name: 'Black Friday', from: '2026-11-27', to: '2026-12-01', label: 'Nov 27 – 30, 2026', phrase: 'over Black Friday weekend', updated: UPDATED },
  '30d': { key: '30d', name: '30 days', from: '2026-10-29', to: '2026-11-28', label: 'Oct 29 – Nov 27, 2026', phrase: 'in the last 30 days', updated: UPDATED },
  '90d': { key: '90d', name: '90 days', from: '2026-08-30', to: '2026-11-28', label: 'Aug 30 – Nov 27, 2026', phrase: 'in the last 90 days', updated: UPDATED },
  '12m': { key: '12m', name: '12 months', from: '2025-12-01', to: '2026-12-01', label: 'Dec 2025 – Nov 2026', phrase: 'over 12 months', updated: UPDATED },
};
export const DEFAULT_RANGE = '12m';
export const rangeKey = (v) => (Object.hasOwn(RANGES, v ?? '') ? v : DEFAULT_RANGE);
export const WINDOW = RANGES[DEFAULT_RANGE];
const inWindow = (iso, w) => !!iso && iso >= w.from && iso < w.to;

export function buildRecord(raw, w = WINDOW) {
  const d = { ...raw, orders: raw.orders.filter((o) => inWindow(o.processedAt, w)), conversations: raw.conversations.filter((c) => inWindow(c.createdAt, w)), reviews: (raw.reviews ?? []).filter((r) => inWindow(r.createdAt, w)), dmTokens: raw.dmTokens.filter((t) => inWindow(t.issuedAt, w)) };
  const P = new Map();
  const prod = (handle, title, type) => {
    if (!P.has(handle)) P.set(handle, {
      handle, title: title ?? null, type: type ?? null, fitNote: null, onSale: false, soldOut: [],
      promo: { dmLinks: 0, dmOrders: 0, post: null, alerts: 0 },
      sold: { orders: 0, units: 0, revenue: 0, viaDm: 0 },
      returns: { units: 0, reasons: [] },
      support: [], // { channel, topic, at, text, customerRef }
      questions: [], // { channel, text, category, at }
      wanted: { waitlist: 0, carted: 0, bySize: {} },
      reviews: [], // { rating, fit, headline, text, size, at, customerRef, reply }
    });
    const p = P.get(handle);
    if (title && !p.title) p.title = title;
    if (type && !p.type) p.type = type;
    return p;
  };

  const orderByName = new Map(d.orders.map((o) => [o.name, o]));
  const orderByRef = new Map(d.orders.map((o) => [o.ref, o]));
  const dmOrderRefs = new Set(d.dmTokens.filter((t) => t.orderRef).map((t) => t.orderRef));

  for (const o of d.orders) {
    const seen = new Set();
    for (const l of o.lines ?? []) {
      const p = prod(l.handle, l.title, l.productType);
      p.sold.units += l.quantity ?? 1;
      p.sold.revenue += (l.quantity ?? 1) * (l.price ?? 0);
      if (!seen.has(l.handle)) { p.sold.orders++; if (dmOrderRefs.has(o.ref)) p.sold.viaDm++; seen.add(l.handle); }
    }
    if (o.refund) {
      for (const rl of o.refund.lines ?? []) {
        const l = (o.lines ?? []).find((x) => x.sku === rl.sku);
        if (!l) continue;
        const p = prod(l.handle, l.title, l.productType);
        p.returns.units += rl.quantity ?? 1;
        if (o.refund.reason) p.returns.reasons.push({ text: o.refund.reason, at: o.refund.at, fit: FIT_RX.test(o.refund.reason) });
      }
    }
  }

  // Tickets and DMs: product questions name the product; return and fit tickets point at an order.
  const campaignConvs = [];
  for (const c of d.conversations) {
    const first = (c.messages ?? []).find((m) => m.role === 'customer')?.text ?? '';
    for (const q of c.productQuestions ?? []) {
      prod(q.handle).questions.push({ channel: CHANNEL[c.channel] ?? c.channel, text: q.question, category: q.category, at: c.createdAt });
    }
    if (c.campaign) campaignConvs.push(c);
    if (c.orderName && ['return', 'exchange_fit', 'backorder', 'order_change'].includes(c.topic)) {
      const o = orderByName.get(c.orderName);
      const refunded = new Set((o?.refund?.lines ?? []).map((x) => x.sku));
      const ls = (o?.lines ?? []).filter((l) => !refunded.size || refunded.has(l.sku));
      for (const l of ls) prod(l.handle, l.title, l.productType).support.push({ channel: CHANNEL[c.channel] ?? c.channel, topic: c.topic, at: c.createdAt, text: first, customerRef: c.customerRef });
    }
  }

  // Promotion: DM links to a product, the Gift Guide post (products in the DMs it started), sale items, chat alerts.
  for (const t of d.dmTokens) {
    if (t.target?.type !== 'product' || !t.target.handle) continue;
    const p = prod(t.target.handle);
    p.promo.dmLinks++;
    if (t.orderRef && orderByRef.has(t.orderRef)) p.promo.dmOrders++;
  }
  for (const c of campaignConvs) {
    for (const h of new Set((c.productQuestions ?? []).map((q) => q.handle))) prod(h).promo.post = c.campaign.post?.title ?? 'Campaign post';
  }
  for (const h of d.config.finalSaleHandles ?? []) if (P.has(h)) P.get(h).onSale = true;
  for (const s of d.config.stockOverrides ?? []) if (P.has(s.handle) && s.quantity === 0) P.get(s.handle).soldOut.push({ size: s.options.join('/'), restock: s.restockDate ?? null });
  for (const p of P.values()) p.fitNote = (d.config.fitNotes ?? []).find((n) => new RegExp(n.match).test(p.handle))?.note ?? null;

  // Chat: a question asked while that one product was the subject (the only card shown or looked up).
  for (const t of d.turns) {
    if (t.products?.length === 1 && t.userText && P.has(t.products[0]) && aboutProduct(t.userText, P.get(t.products[0]))) P.get(t.products[0]).questions.push({ channel: 'Chat', text: t.userText, category: null, at: t.at });
    for (const h of t.highlightsShown ?? []) { const k = typeof h === 'string' ? h : h?.handle; if (k && P.has(k)) P.get(k).promo.alerts++; }
  }
  for (const rv of d.reviews) prod(rv.handle, rv.title, rv.productType).reviews.push({ rating: rv.rating, fit: rv.fit, headline: rv.headline, text: rv.text, size: rv.size, at: rv.createdAt, customerRef: rv.customerRef, reply: rv.reply });
  for (const i of d.interests) {
    if (!P.has(i.value)) continue;
    if (i.type === 'waitlist') { const w = P.get(i.value).wanted; w.waitlist++; if (i.size) w.bySize[i.size] = (w.bySize[i.size] ?? 0) + 1; }
    if (i.type === 'carted') P.get(i.value).wanted.carted++;
  }

  const products = [...P.values()].filter((p) => p.sold.units || p.questions.length || p.support.length || p.reviews.length).map((p) => {
    p.title ??= titleFromHandle(p.handle);
    p.returns.rate = p.sold.units ? p.returns.units / p.sold.units : 0;
    p.returns.fitShare = p.returns.reasons.length ? p.returns.reasons.filter((r) => r.fit).length / p.returns.reasons.length : 0;
    p.promoted = !!(p.promo.post || p.promo.dmLinks || p.onSale || p.promo.alerts);
    p.rating = p.reviews.length ? p.reviews.reduce((a, r) => a + r.rating, 0) / p.reviews.length : null;
    const fitVotes = p.reviews.filter((r) => r.fit);
    p.reviewFit = { votes: fitVotes.length, small: fitVotes.filter((r) => r.fit === 'small').length, large: fitVotes.filter((r) => r.fit === 'large').length };
    p.reviews.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    p.signal = signal(p);
    p.questions.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return p;
  }).sort((a, b) => b.sold.revenue - a.sold.revenue);

  // Customers: one profile across Shopify, tickets, DMs, Instagram and Klaviyo.
  const ig = new Map(d.igLinks.filter((l) => l.customerRef && l.status === 'linked').map((l) => [l.customerRef, l]));
  const kl = new Map(d.klaviyo.filter((k) => k.customerRef).map((k) => [k.customerRef, k]));
  const igsidRef = new Map(d.igLinks.filter((l) => l.customerRef).map((l) => [l.igsid, l.customerRef]));
  // Each customer's orders, tickets and DMs, DM links and reviews, grouped once (thousands of customers).
  const group = (list, keyOf) => { const m = new Map(); for (const x of list) { const k = keyOf(x); if (k == null) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
  const byCust = {
    orders: group(d.orders, (o) => o.customerRef),
    convs: group(d.conversations, (x) => x.customerRef ?? (x.igsid ? igsidRef.get(x.igsid) : null)),
    tokens: group(d.dmTokens, (t) => igsidRef.get(t.igsid)),
    reviews: group(d.reviews, (r) => r.customerRef),
  };
  const customers = d.customers.map((c) => {
    const orders = (byCust.orders.get(c.ref) ?? []).sort((a, b) => String(b.processedAt).localeCompare(String(a.processedAt)));
    const convs = (byCust.convs.get(c.ref) ?? []).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const tokens = byCust.tokens.get(c.ref) ?? [];
    const reviews = byCust.reviews.get(c.ref) ?? [];
    const spend = orders.reduce((s, o) => s + (o.total ?? 0), 0);
    const returned = orders.filter((o) => o.refund).length;
    const channels = new Set(['Shopify', ...convs.map((x) => CHANNEL[x.channel] ?? x.channel)]);
    if (ig.has(c.ref)) channels.add('Instagram');
    if (kl.get(c.ref)?.subscribed) channels.add('Klaviyo');
    const timeline = [
      ...orders.map((o) => ({ at: o.processedAt, kind: 'order', text: `${o.name}: ${(o.lines ?? []).map((l) => `${l.title} (${l.variantTitle})`).join(', ')}${o.discount?.code ? ` with ${o.discount.code}` : ''}`, amount: o.total })),
      ...orders.filter((o) => o.refund).map((o) => ({ at: o.refund.at, kind: 'return', text: `${o.name} returned: ${o.refund.reason ?? 'no reason given'}` })),
      ...convs.map((x) => ({ at: x.createdAt, kind: x.channel === 'ig_dm' ? 'dm' : 'ticket', text: `${CHANNEL[x.channel] ?? x.channel}, ${x.topic.replace(/_/g, ' ')}: "${(x.messages ?? []).find((m) => m.role === 'customer')?.text ?? ''}"`, by: x.handledBy })),
      ...reviews.map((r) => ({ at: r.createdAt, kind: 'review', text: `${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)} ${r.title} (${r.size}): "${r.text}"`, by: r.reply?.by })),
      ...tokens.map((t) => ({ at: t.issuedAt, kind: 'link', text: `DM link ${t.shortUrl} to ${t.target?.handle ? titleFromHandle(t.target.handle) : 'the store'}${t.orderRef ? `, ordered (${orderByRef.get(t.orderRef)?.name ?? t.orderRef})` : t.redeemedAt ? ', opened' : ''}` })),
    ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return {
      ref: c.ref, name: `${c.firstName} ${c.lastName}`, city: c.address?.city ?? null, hero: !!c.hero, dept: c.dept,
      sizes: c.sizes ?? {}, igHandle: ig.get(c.ref)?.igHandle ?? null, klaviyo: kl.get(c.ref)?.subscribed ?? false,
      orders: orders.length, spend, returned, contacts: convs.length, channels: [...channels],
      facts: convs.flatMap((x) => (x.facts ?? []).map((f) => ({ ...f, at: x.createdAt, channel: CHANNEL[x.channel] ?? x.channel }))),
      lastAt: timeline[0]?.at ?? null, timeline,
    };
  }).sort((a, b) => (b.ref === 'maya') - (a.ref === 'maya') || (b.hero - a.hero) || (b.channels.length - a.channels.length) || b.spend - a.spend);

  const totals = {
    products: products.length,
    customers: customers.length,
    orders: d.orders.length,
    revenue: Math.round(d.orders.reduce((s, o) => s + (o.total ?? 0), 0)),
    returns: d.orders.filter((o) => o.refund).length,
    conversations: d.conversations.length,
    questions: products.reduce((s, p) => s + p.questions.length, 0),
    multiChannel: customers.filter((c) => c.channels.length >= 3).length,
    igLinked: customers.filter((c) => c.igHandle).length,
    reviews: d.reviews.length,
  };
  const overview = buildOverview(d, w, products, customers, dmOrderRefs, { FIT_RX, CHANNEL, inWindow });
  const agents = buildAgents(d, { CHANNEL, overview, products });
  return { window: w, totals, overview, products, customers, agents, campaign: campaignConvs[0]?.campaign ?? null };
}

// One line on what to do about this product, from its numbers. Ordered by how much it costs the brand.
function signal(p) {
  if (!p.fitNote && p.reviewFit.small >= 2 && p.reviewFit.small / p.reviewFit.votes >= 0.5) return { level: 'bad', text: `${p.reviewFit.small} of ${p.reviewFit.votes} reviews say it runs small, and there is no fit note. Add one.` };
  if (p.returns.units >= 1 && p.returns.fitShare >= 0.5) return { level: 'bad', text: p.fitNote ? `Returned for fit. Fit note: "${p.fitNote}" Put it on the product page.` : 'Returned for fit, and there is no fit note. Add one.' };
  if (p.soldOut.length && p.wanted.waitlist) return { level: 'warn', text: `${p.wanted.waitlist} shoppers wanted a sold-out size (${p.soldOut.map((s) => s.size).join(', ')}). Worth reordering.` };
  if (p.returns.units >= 1) return { level: 'warn', text: `Returned: "${p.returns.reasons[0]?.text ?? 'no reason given'}"` };
  if (p.promo.dmLinks && p.promo.dmOrders) return { level: 'good', text: `${p.promo.dmOrders} of ${p.promo.dmLinks} DM links ordered. Promote it again.` };
  if (!p.promoted && p.sold.units >= 8) return { level: 'good', text: 'Sells with no promotion. A candidate for the next post.' };
  if (p.questions.length >= 3) return { level: 'warn', text: `${p.questions.length} questions. Answer the common one on the page.` };
  return null;
}

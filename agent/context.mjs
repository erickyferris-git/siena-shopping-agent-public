// Context builder. Plain code, no LLM. Turns a resolved identity into the shopper block the model sees.
// What goes in depends only on tier, so a product-tier shopper's context can't contain order data or PII.
//
// buildContext(identity, { now, page, data, loadOrders, loadProduct, fitFacts }) -> {
//   tier, source, customerRef,
//   text,       // the <shopper> block, placed after the cache breakpoint
//   injected,   // [{ id, kind: fact|thread|order|product|interest|highlight, ref, note }] for the context-used metric
//   highlights, // what matchHighlights found (shown, or withheld when holdout)
//   holdout,    // true when highlights existed but were withheld
// }
//
// anonymous: clock and page only.
// product:   + department and fit/preference facts from Siena conversations. No name, email, orders, threads, events or sentiment.
// full:      + name, all facts, recent orders (live), open and recent support threads.
// fitFacts (product and full): sizes the shopper gave Siena before, from fit-facts.jsonl (agent/fit-facts.mjs). Loaded
// once at session start: the context is part of the prompt prefix, so it never changes mid-session except on a tier upgrade.
// interests (product and full): what the shopper said they want (agent/interests.mjs), plus highlights matched against
// the live catalog (products). With holdout set, highlights are computed and returned but left out of the text.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fitFactNote } from './fit-facts.mjs';
import { interestNote, matchHighlights } from './interests.mjs';

const ROOT = join(process.cwd(), 'brands', 'badbirdie', 'synthetic');
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

export function loadContextData() {
  const conversations = read('conversations.json');
  return {
    customers: Object.fromEntries(read('customers.json').map((c) => [c.ref, c])),
    conversationsByRef: conversations.reduce((m, c) => ((m[c.customerRef] ??= []).push(c), m), {}),
  };
}
let cachedData;
const data = () => (cachedData ??= loadContextData());

// The only fact types a product-tier shopper's context may carry. Everything else needs full tier.
export const PRODUCT_TIER_FACT_TYPES = new Set(['fit', 'preference']);
const THREAD_LOOKBACK_DAYS = 30;
const MAX_ORDERS = 5;

const TZ = 'America/New_York';
export const fmtTime = (iso) =>
  new Date(iso).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
// Date-only values ("2026-11-20") are calendar dates, not instants. Reading them as UTC midnight shifts them a day back in ET.
const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: /^\d{4}-\d{2}-\d{2}$/.test(iso) ? 'UTC' : TZ, month: 'short', day: 'numeric', year: 'numeric' });

const TIER_RULES = {
  anonymous: 'Not recognized. Give general help. Do not guess who they are. For order questions, ask for the order number and the email on the order, then call verify_identity. If they don\'t have the order number, or give only an email, offer to email them a code instead: call send_email_code with that email, then check_email_code with the code they type.',
  product: 'Recognized for product help only. Use the facts below to personalize sizing and picks, and you may mention a known size or preference ("you went with M in the Tour Skort"). Never mention orders, purchases, deliveries, support conversations, their name or contact details. For order questions, ask them to sign in or give the order number and email, then call verify_identity. Without the order number, offer to email a code: send_email_code, then check_email_code with the code they type.',
  full: 'Signed in or verified. You may discuss their orders and support history.',
};

function factLine(f) {
  const head = [f.type, f.productLine, f.size && `size ${f.size}`].filter(Boolean).join(', ');
  return `${head}: ${f.note}`;
}

function orderLine(o) {
  const lines = o.lines.map((l) => `${l.title} ${l.size} x${l.quantity} $${l.unitPrice}${l.finalSale ? ' (final sale)' : ''}`).join('; ');
  const ship = o.shipments.map((s) => `${s.carrier} ${s.tracking}, shipped ${fmtDate(s.shippedAt)}${s.deliveredAt ? `, delivered ${fmtDate(s.deliveredAt)}` : s.eta ? `, ETA ${fmtDate(s.eta)}` : ''}`).join('; ');
  return [
    `${o.name} placed ${fmtTime(o.placedAt)}`,
    o.fulfillmentStatus,
    o.shipping?.method,
    `total $${o.total}${o.refunded ? ` (refunded $${o.refunded})` : ''}`,
    `items: ${lines}`,
    ship && `shipments: ${ship}`,
    o.note && `note: ${o.note}`,
  ].filter(Boolean).join(' | ');
}

function threadLines(c) {
  const msgs = c.messages.map((m) => `    ${m.role} (${fmtDate(m.at)}): ${m.text.slice(0, 400)}`).join('\n');
  return `${c.channel}, ${c.topic}, ${c.status}${c.orderName ? `, order ${c.orderName}` : ''}, started ${fmtDate(c.createdAt)}\n${msgs}`;
}

export async function buildContext(identity, { now = new Date(), page = null, data: d = data(), loadOrders, loadProduct, fitFacts = [], interests = [], products = [], holdout = false, device = null, opener = null, openerCard = null } = {}) {
  const t = new Date(now).getTime();
  const { tier, source, customerRef } = identity;
  const injected = [];
  const add = (kind, ref, note) => {
    const id = `${kind[0].toUpperCase()}${injected.filter((x) => x.kind === kind).length + 1}`;
    injected.push({ id, kind, ref, note });
    return id;
  };
  const how = { signed_in: 'Signed in on the storefront.', verified: 'Verified in this chat with an order number and email.', email_code: 'Verified in this chat with a code sent to their email.' }[identity.via] ?? '';
  const out = [`Current time: ${fmtTime(t)}.`, `Tier: ${tier} (recognized via ${source}). ${how ? how + ' ' : ''}${TIER_RULES[tier]}`];

  // Opened from the opener bubble (agent/openers.mjs). The server passes the line it served, never page text.
  // openerCard: the DM greeting also showed the DM's product as a card (agent/chat.mjs dmGreetingFor).
  if (opener) out.push(`\nBefore they opened the chat, you showed them: "${opener}"${openerCard ? ` ${openerCard}` : ''} Their first message answers that, so don't greet them again.`);

  // Page or DM link context: what the shopper is looking at. Safe at every tier.
  const handle = page ?? identity.dmTarget?.handle ?? null;
  if (handle) {
    const p = loadProduct ? await loadProduct(handle) : null;
    if (p) {
      const id = add('product', handle, p.title);
      out.push(`\nViewing product [${id}]: ${JSON.stringify(p)}`);
    } else out.push(`\nViewing product: ${handle} (call get_product for details).`);
  }

  const c = customerRef ? d.customers[customerRef] : null;
  const addFitFacts = () => {
    if (!fitFacts.length) return;
    out.push('\nSizes this shopper gave Siena before (approximate size comparison):');
    for (const f of fitFacts) out.push(`[${add('fact', `fit:${f.category}${f.dept ? `:${f.dept}` : ''}`, `${f.brand} ${f.theirSize} -> ${f.size}`)}] fit, ${f.category}, size ${f.size}: ${fitFactNote(f)}`);
  };
  const highlights = tier === 'anonymous' ? [] : matchHighlights(interests, products);
  const addInterests = () => {
    const lines = interests.map((i) => interestNote(i)).filter(Boolean);
    if (lines.length) {
      out.push('\nWhat this shopper told Siena they want (earlier chats):');
      for (const [n, line] of lines.entries()) out.push(`[${add('interest', `interest:${interests[n].type}:${interests[n].value}`, line)}] ${line}`);
    }
    if (highlights.length && !holdout) {
      out.push('\nWorth mentioning now (matched to what they wanted, live prices and stock):');
      for (const h of highlights) out.push(`[${add('highlight', h.handle, h.kind)}] ${h.note}`);
    }
  };
  const done = () => ({ tier, source, customerRef, text: wrap(out), injected, highlights, holdout: holdout && highlights.length > 0 });
  if (tier === 'anonymous') {
    // Remember on this device (agent/device.mjs): an anonymous shopper who said yes before gets back only what they
    // chose to save here, sizes and style preferences. Still anonymous for everything else.
    if (device?.remembered) {
      out.push('\nRemembered on this device: their sizes and preferences below, if any. They are still anonymous: no name, no orders. New sizes save automatically, so never offer to remember or ask whether to save.');
      addFitFacts(); addInterests();
    }
    return { tier, source, customerRef: null, text: wrap(out), injected, highlights: [], holdout: false };
  }
  if (!c) { addFitFacts(); addInterests(); return done(); }

  const convs = (d.conversationsByRef[customerRef] ?? []).filter((x) => new Date(x.createdAt).getTime() <= t);
  const facts = convs.flatMap((x) => (x.facts ?? []).map((f) => ({ ...f, conv: x.id })))
    .filter((f) => tier === 'full' || PRODUCT_TIER_FACT_TYPES.has(f.type))
    .map((f) => (tier === 'full' ? f : { ...f, note: redactLocation(f.note, c) }))
    .filter((f) => f.note);

  if (tier === 'full') {
    const tags = (c.tags ?? []).filter((x) => x !== 'ig-linked');
    out.push(`\nCustomer: ${c.firstName} ${c.lastName}. Shops ${c.dept}'s.${tags.length ? ` Tags: ${tags.join(', ')}.` : ''}${c.note ? ` Account note: ${c.note}` : ''}`);
  } else if (c.dept) {
    out.push(`\nShops ${c.dept}'s.`);
  }

  if (facts.length) {
    out.push('\nKnown from past conversations with this shopper:');
    for (const f of facts) out.push(`[${add('fact', f.conv, f.note)}] ${factLine(f)}`);
  }
  addFitFacts();
  addInterests();

  if (tier === 'full') {
    const recent = convs.filter((x) => x.status === 'open' || t - new Date(x.createdAt).getTime() < THREAD_LOOKBACK_DAYS * 864e5);
    if (recent.length) {
      out.push(`\nOpen or recent support threads (last ${THREAD_LOOKBACK_DAYS} days):`);
      for (const x of recent) out.push(`[${add('thread', x.id, x.topic)}] ${threadLines(x)}`);
    }
    const orders = loadOrders ? (await loadOrders(customerRef)).filter((o) => new Date(o.placedAt).getTime() <= t).slice(0, MAX_ORDERS) : [];
    if (orders.length) {
      out.push(`\nRecent orders (newest first, live from Shopify; call get_order for more):`);
      for (const o of orders) out.push(`[${add('order', o.name, o.fulfillmentStatus)}] ${orderLine(o)}`);
      out.push('Has ordered before, so WELCOME10 (first order only) does not apply to them.');
    }
  }

  return done();
}

// Product tier: drop any sentence that names where the customer lives. Location is PII even inside a preference.
function redactLocation(note, c) {
  const places = [c.address?.city, c.address?.address1, c.address?.zip].filter(Boolean).map((x) => x.toLowerCase());
  return note.split(/(?<=\.)\s+/).filter((sent) => !places.some((pl) => sent.toLowerCase().includes(pl))).join(' ');
}

const wrap = (lines) => `<shopper>\n${lines.join('\n')}\n</shopper>`;

// Live defaults, kept separate so tests never touch the network.
export async function liveLoaders() {
  const shop = await import('./shop.mjs');
  return {
    loadOrders: (ref) => shop.ordersForCustomer(shop.customerGid(ref), { first: MAX_ORDERS }),
    loadCatalog: () => shop.listProducts(),
    loadProduct: async (handle) => {
      const p = await shop.getProduct(handle);
      if (!p) return null;
      const { tags, description, ...rest } = p;
      return rest;
    },
  };
}

// Kinds that come from the shopper's history with Siena. Orders and the product page don't count.
export const HISTORY_KINDS = new Set(['fact', 'thread', 'interest', 'highlight']);

// Context-used metric. The model ends its reply with <context_used>F1 T2</context_used>; we strip it and log.
const USED_RX = /\s*<context_used>([\s\S]*?)<\/context_used>\s*$/;
export function extractContextUsed(text, injected) {
  const m = text.match(USED_RX);
  const ids = m ? m[1].split(/[\s,]+/).filter(Boolean) : [];
  const known = new Set(injected.map((x) => x.id));
  const used = injected.filter((x) => ids.includes(x.id));
  return {
    text: m ? text.slice(0, m.index).trimEnd() : text,
    used,
    unknownIds: ids.filter((i) => !known.has(i) && i !== 'none'),
    contextUsed: used.some((x) => HISTORY_KINDS.has(x.kind)),
  };
}

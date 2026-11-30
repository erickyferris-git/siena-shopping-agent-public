// Shopper interests Siena learns in chat, and what's worth telling them because of it (a wanted item went on sale,
// a sold-out size came back, a sale item matches a style they like). Plain code, no LLM.
// Kept in Siena's own layer like fit facts (agent/fit-facts.mjs), never written to Shopify or Klaviyo.
//
// Capture, two ways:
//   1. The model writes a hidden tag, one per line: <shopper_wants>style | sleeveless polos</shopper_wants>
//      Code keeps a line only when the data backs it (extractInterests):
//        product  | <handle> | <size?>   handle in the live catalog and already seen this session (page or tool result)
//        waitlist | <handle> | <size>    same, and that size is sold out right now
//        style, color, avoid | <words>   every word is in the shopper's latest message
//        budget   | <dollars>           the number is in the shopper's latest message
//        deals    | yes                 the shopper's latest message asks about price, codes or sales
//   2. Add to cart from a chat card (server.mjs /event): a `carted` interest, no model involved.
// Key: the same as fit facts (customer, then IG account, then email). Anonymous shoppers keep nothing.
//
// Use: matchHighlights() runs at session start against the live catalog. Highlights go in the <shopper> block as
// [H1], [H2] so the context-used tag and the metrics can count them. A sticky holdout of shoppers (by key) gets the
// highlights computed and logged but not shown, so add-to-cart can be compared with and without them.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { RUNTIME } from './runtime.mjs';
import { keyList } from './fit-facts.mjs';

export const TTL_DAYS = 90;
export const MAX_HIGHLIGHTS = 4;
const MAX_STYLE_PICKS = 2;
export const HOLDOUT_PCT = Number(process.env.SIENA_HOLDOUT_PCT ?? 10);

// Asking about price, codes or sales. Used to accept a `deals` interest and to judge whether a code was asked for.
export const DEAL_RX = /\b(discounts?|codes?|coupons?|promos?|promo code|sales?|deals?|cheaper|price drops?|offers?|money off|% off|percent off|welcome10|team15)\b/i;
const TEAM_RX = /\bteams?\b|\bleague\b|\bclub\b/i;

const clip = (s, n) => String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
// Lowercase words, light plural folding ("polos" -> "polo"), so the shopper's words match catalog titles.
export const words = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ')
  .filter((w) => w.length > 1).map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
const sizeEq = (a, b) => String(a ?? '').replace(/["\s]/g, '').toLowerCase() === String(b ?? '').replace(/["\s]/g, '').toLowerCase();

// ---------- capture ----------
const WANTS_RX = /\s*<shopper_wants>([\s\S]*?)<\/shopper_wants>\s*/;

// catalog: Map handle -> product (shop.mjs shape). seen: Set of handles this session has shown or looked up.
export function extractInterests(text, { userText = '', catalog = new Map(), seen = new Set() } = {}) {
  const m = text.match(WANTS_RX);
  if (!m) return { text, interests: [], dropped: [] };
  const said = new Set(words(userText));
  const interests = [];
  const dropped = [];
  for (const line of m[1].split('\n').map((l) => l.trim()).filter(Boolean)) {
    const [rawType, rawValue, rawSize] = line.split('|').map((x) => clip(x, 60));
    const type = rawType.toLowerCase();
    const keep = (i) => interests.push({ type, ...i });
    const drop = (why) => dropped.push({ line: line.slice(0, 120), why });

    if (type === 'product' || type === 'waitlist') {
      const handle = rawValue.toLowerCase();
      const p = catalog.get(handle);
      if (!p) { drop('not_in_catalog'); continue; }
      if (!seen.has(handle)) { drop('not_seen'); continue; }
      const v = rawSize ? p.variants.find((x) => sizeEq(x.size, rawSize)) : null;
      if (rawSize && !v) { drop('no_such_size'); continue; }
      if (type === 'waitlist') {
        if (!v) { drop('no_size'); continue; }
        if (v.available) { drop('in_stock'); continue; }
        keep({ value: handle, size: v.size, title: p.title, restockDate: v.restockDate ?? null, priceThen: v.price, onSaleThen: p.onSale });
      } else {
        keep({ value: handle, size: v?.size ?? null, title: p.title, priceThen: v?.price ?? p.price, onSaleThen: p.onSale });
      }
    } else if (type === 'style' || type === 'color' || type === 'avoid') {
      const w = words(rawValue);
      if (!w.length || !w.every((x) => said.has(x))) { drop('not_in_message'); continue; }
      keep({ value: w.join(' '), size: null });
    } else if (type === 'budget') {
      const n = Number(String(rawValue).replace(/[^0-9.]/g, ''));
      if (!(n > 0) || !new RegExp(`\\b${Math.round(n)}\\b`).test(userText)) { drop('not_in_message'); continue; }
      keep({ value: String(Math.round(n)), size: null });
    } else if (type === 'deals') {
      if (!DEAL_RX.test(userText)) { drop('not_in_message'); continue; }
      keep({ value: 'yes', size: null });
    } else {
      drop('unknown_type');
    }
  }
  const before = text.slice(0, m.index);
  const after = text.slice(m.index + m[0].length);
  return { text: (after ? `${before}\n${after}` : before).trim(), interests: dedupe(interests).slice(0, 6), dropped };
}

// ---------- storage ----------
// One interest per (type, value); budget and deals keep only the newest. Interests older than TTL_DAYS drop out.
// Conflicts (a style they liked, then an avoid that matches it) are left for the model; matching skips avoided items.
const slot = (i) => (i.type === 'budget' || i.type === 'deals' ? i.type : `${i.type}|${i.value}`);
function dedupe(rows) {
  const by = new Map();
  for (const r of rows) by.set(slot(r), r);
  return [...by.values()];
}
const fresh = (r, now) => !r.at || now - new Date(r.at).getTime() < TTL_DAYS * 864e5;
const latest = (rows, now = Date.now()) => dedupe(rows.filter((r) => fresh(r, now)));

export function createInterestFileStore(file = join(RUNTIME, 'interests.jsonl')) {
  return {
    load(key) {
      const ks = keyList(key);
      if (!ks.length || !existsSync(file)) return [];
      const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      return latest(rows.filter((r) => ks.includes(r.key)));
    },
    all(key) {
      if (!key || !existsSync(file)) return [];
      return readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { const r = JSON.parse(l); return r.key === key ? [r] : []; } catch { return []; } });
    },
    save(row) {
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, JSON.stringify(row) + '\n');
    },
  };
}

export function createInterestMemoryStore(initial = []) {
  const rows = [...initial];
  return { rows, load: (key) => { const ks = keyList(key); return ks.length ? latest(rows.filter((r) => ks.includes(r.key))) : []; }, all: (key) => rows.filter((r) => r.key === key), save: (r) => rows.push(r) };
}

// Sticky per shopper, so the same person is always in or out of the holdout.
export function inHoldout(key, pct = HOLDOUT_PCT) {
  if (!key || !(pct > 0)) return false;
  return parseInt(createHash('sha256').update(key).digest('hex').slice(0, 8), 16) % 100 < pct;
}

// ---------- matching ----------
const money = (n) => (n == null ? '' : `$${Number.isInteger(n) ? n : n.toFixed(2)}`);
const fmtDay = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: /^\d{4}-\d{2}-\d{2}$/.test(iso) ? 'UTC' : 'America/New_York', month: 'short', day: 'numeric' });
const priceLine = (p, v) => {
  const price = v?.price ?? p.price;
  const was = v?.compareAtPrice && v.compareAtPrice > price ? v.compareAtPrice : p.compareAtPrice;
  return `now ${money(price)}${was && was > price ? `, was ${money(was)}` : ''}${p.onSale || p.finalSale ? '. Final sale' : ''}`;
};
const stockLine = (v) => (!v ? '' : v.available ? ` ${v.size} in stock${v.inStock <= 3 ? ` (${v.inStock} left)` : ''}.` : ` ${v.size} sold out${v.restockDate ? `, restock ${fmtDay(v.restockDate)}` : ''}.`);
const hay = (p) => new Set(words(`${p.title} ${p.type ?? ''} ${(p.tags ?? []).join(' ')}`));
const matchesWords = (p, value) => { const h = hay(p); return words(value).every((w) => h.has(w)); };

// interests: loaded rows. products: live catalog array. Returns [{ kind, handle, note, from }] in priority order.
export function matchHighlights(interests, products) {
  const byHandle = new Map(products.map((p) => [p.handle, p]));
  const avoid = interests.filter((i) => i.type === 'avoid');
  const budget = Number(interests.find((i) => i.type === 'budget')?.value) || null;
  const clashes = (p) => avoid.some((a) => matchesWords(p, a.value));
  const out = [];
  const used = new Set();
  const push = (h) => { if (!used.has(h.handle)) { used.add(h.handle); out.push(h); } };

  // A size they wanted is back.
  for (const i of interests.filter((x) => x.type === 'waitlist')) {
    const p = byHandle.get(i.value);
    const v = p?.variants.find((x) => sizeEq(x.size, i.size));
    if (v?.available) push({ kind: 'back_in_stock', handle: p.handle, from: slot(i), note: `${p.title} (${p.handle}): ${v.size} is back in stock${v.inStock <= 3 ? ` (${v.inStock} left)` : ''}. They asked about ${v.size} on ${fmtDay(i.at)} when it was sold out. ${priceLine(p, v)}.` });
  }
  // Something they wanted or carted now costs less.
  for (const i of interests.filter((x) => x.type === 'product' || x.type === 'carted')) {
    const p = byHandle.get(i.value);
    if (!p || clashes(p)) continue;
    const v = i.size ? p.variants.find((x) => sizeEq(x.size, i.size)) : null;
    const now = v?.price ?? p.price;
    const dropped = (i.priceThen != null && now < i.priceThen) || (p.onSale && i.onSaleThen === false);
    if (!dropped) continue;
    const how = i.type === 'carted' ? 'added it to their cart' : 'asked about it';
    const line = priceLine(p, v);
    const then = i.priceThen != null && !line.includes(`was ${money(i.priceThen)}`) ? ` at ${money(i.priceThen)}` : '';
    push({ kind: 'price_drop', handle: p.handle, from: slot(i), note: `${p.title} (${p.handle}): on sale since they ${how} on ${fmtDay(i.at)}${then}, ${line}.${stockLine(v)}` });
  }
  // Sale items that match a style or color they like, in budget, nothing they said they avoid.
  let picks = 0;
  for (const i of interests.filter((x) => x.type === 'style' || x.type === 'color')) {
    for (const p of products) {
      if (picks >= MAX_STYLE_PICKS) break;
      if (!p.onSale || used.has(p.handle) || clashes(p) || !matchesWords(p, i.value)) continue;
      if (!p.variants.some((v) => v.available)) continue;
      if (budget && p.price > budget) continue;
      push({ kind: 'style_on_sale', handle: p.handle, from: slot(i), note: `${p.title} (${p.handle}): on sale and matches "${i.value}", which they said they like, ${priceLine(p)}.` });
      picks++;
    }
  }
  return out.slice(0, MAX_HIGHLIGHTS);
}

// The lines the <shopper> block carries about interests (not highlights).
export function interestNote(i) {
  const day = i.at ? ` (${fmtDay(i.at)})` : '';
  switch (i.type) {
    case 'product': return `Wanted ${i.title ?? i.value}${i.size ? ` in ${i.size}` : ''}${day}.`;
    case 'carted': return `Added ${i.title ?? i.value}${i.size ? ` in ${i.size}` : ''} to their cart from a chat card${day}.`;
    case 'waitlist': return `Wanted ${i.title ?? i.value} in ${i.size} when it was sold out${day}.`;
    case 'style': return `Likes: ${i.value}${day}.`;
    case 'color': return `Likes the color ${i.value}${day}.`;
    case 'avoid': return `Doesn't want: ${i.value}${day}.`;
    case 'budget': return `Budget around $${i.value}${day}.`;
    case 'deals': return `Price-sensitive: asked about discounts or sales before${day}. Current offers are fine to mention when relevant.`;
    default: return null;
  }
}

// ---------- discount audit ----------
// Runs on every reply, after the fact. The prompt carries the rules; this checks them and logs what broke, so the eval
// and the metrics page show it. It can't unsay a streamed reply.
//   code_unprompted     named a code when the shopper didn't ask about price/codes/sales and isn't known price-sensitive
//   unknown_code        named something that looks like a code but isn't one of the store's
//   final_sale_unsaid   showed a sale or final-sale card without saying "final sale"
//   code_with_sale_item named a code next to a sale item without saying codes don't apply to sale items
const CODE_LIKE = /\b[A-Z]{3,}[0-9]{1,3}\b/g;
const SALE_EXCLUSION = /(not valid on|doesn'?t apply to|don'?t apply to|does not apply to|do not apply to|can'?t be used on|cannot be used on|excludes?|except|won'?t work on|not on) (sale|discounted)/i;
export function auditOffers({ reply, userText = '', codes = [], dealsKnown = false, cardHandles = [], catalog = new Map() }) {
  const known = new Set(codes.map((c) => c.toUpperCase()));
  const named = [...new Set(reply.match(CODE_LIKE) ?? [])];
  const mentioned = named.filter((c) => known.has(c));
  const flags = [];
  for (const c of named.filter((x) => !known.has(x))) flags.push({ flag: 'unknown_code', code: c });
  const asked = DEAL_RX.test(userText) || dealsKnown;
  for (const c of mentioned) if (!asked && !(c === 'TEAM15' && TEAM_RX.test(userText))) flags.push({ flag: 'code_unprompted', code: c });
  const saleCards = cardHandles.map((h) => catalog.get(h)).filter((p) => p && (p.onSale || p.finalSale));
  if (saleCards.length && !/final sale/i.test(reply)) flags.push({ flag: 'final_sale_unsaid', handles: saleCards.map((p) => p.handle) });
  if (mentioned.length && saleCards.some((p) => p.onSale) && !SALE_EXCLUSION.test(reply)) flags.push({ flag: 'code_with_sale_item', codes: mentioned });
  return { mentioned, asked, flags };
}

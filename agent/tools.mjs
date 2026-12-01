// Tools, gated by tier. The model only receives the tools its tier allows (toolsForTier),
// and runTool checks the tier again at call time, so a tool can't run for a session that isn't allowed it.
//
// Session shape (owned by chat.mjs):
//   { identity, now, turn, lastUserText, verifyAttempts, proposals: Map, log: [], onUpgrade(identity), dryRunWrites }
//
// Order writes follow a two-step rule enforced here, not in the prompt:
// propose_order_change only computes. confirm_order_change runs on a later user turn than the proposal, or in the same
// turn only when the proposal is low risk (no price change, no warnings) and the shopper's own words, quoted and checked
// against their message, instruct the change (Ricky, Nov 21: a clear instruction counts as confirmation).
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as shop from './shop.mjs';
import { resolveIdentity, liveLookupEmail } from './identity.mjs';
import { startCode, checkCode, codesInText } from './email-code.mjs';
import { sendCodeEmail, isDemoInbox } from './mailer.mjs';
import { fmtTime } from './context.mjs';
import { mapSize, brandKey, brandInText, isUsual, sizeInText } from './sizing.mjs';
import { fitKey } from './fit-facts.mjs';
import { isConsent, DEVICE_INTEREST_TYPES } from './device.mjs';
import { emailInText, pendingKey, emailHash, saysMarketingYes, MAX_REMEMBER_ATTEMPTS, PENDING_INTEREST_TYPES } from './pending.mjs';

import { appendLog } from './runtime.mjs';
import { linkDevice, emailRef } from './history.mjs';
const storeConfig = JSON.parse(readFileSync(join(process.cwd(), 'brands', 'badbirdie', 'synthetic', 'store-config.json'), 'utf8'));
const POLICY = storeConfig.policy;
const MAX_VERIFY_ATTEMPTS = 3;
const TZ = 'America/New_York';

// ---------- Tool definitions ----------
const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const nullable = (schema) => ({ anyOf: [schema, { type: 'null' }] });

const DEFS = {
  search_catalog: {
    description: 'Search the live catalog. Returns matching products with price, sale and final-sale flags, and which sizes are in stock or out (with restock dates). Use for recommendations, matching items, and "what\'s new".',
    input_schema: obj({
      query: str('Keywords: product name, colorway, type. Example: "Frosty Petal sleeveless polo".'),
      dept: nullable(str('Department filter. Accessories (hats, socks, gloves, headcovers, towels) suit anyone and are included with any department; pass "accessories" for accessories only.', { enum: ['women', 'men', 'youth', 'unisex', 'accessories'] })),
      on_sale: nullable({ type: 'boolean', description: 'true for sale items only, false for full price only.' }),
      new_only: nullable({ type: 'boolean', description: 'Only new arrivals.' }),
      in_stock_size: nullable(str('Only products with this size in stock, e.g. "M".')),
    }),
  },
  get_product: {
    description: 'Full live detail for one product by handle: every size with price, stock count and restock date, fit note, final-sale status.',
    input_schema: obj({ handle: str('Product handle, e.g. "tour-skort-lush-out".') }),
  },
  get_policy: {
    description: 'Store policy text. Shipping also returns when an order released right now would ship, based on the 1 pm ET cutoff.',
    input_schema: obj({ topic: str('Policy topic.', { enum: ['shipping', 'returns', 'order-changes', 'team-orders', 'size-guide', 'faq', 'discounts'] }) }),
  },
  handoff_to_human: {
    description: 'Pass the conversation to the support team. Use when the shopper asks for a person, for exceptions to policy you cannot grant, or when stuck. Do not promise an outcome, and say nothing about how long a reply will take.',
    input_schema: obj({ reason: str('Why a human is needed.'), summary: str('Short summary for the agent picking it up.') }),
  },
  map_size: {
    description: 'Map a size the shopper wears at another brand to a Bad Birdie size, using our size comparison table (approximate, not the other brand\'s official chart). Covers FootJoy, Peter Millar, lululemon, Nike Golf and G/FORE in tops, outerwear, men\'s pants and women\'s skorts and pants. When the shopper gives only their usual size with no brand, pass brand "usual". Pass the product handle when there is one, so its fit note (Tour Skort runs small) and sizes are applied. Returns the size, an alternative when they are between sizes, cardSize for the product tag, confidence and a one-line reason. No match means we can\'t compare that brand or item: fall back to the size guide and never suggest a size yourself.',
    input_schema: obj({
      brand: str('Brand the shopper named, as they wrote it.'),
      category: str('What kind of item their size is for.', { enum: ['tops', 'outerwear', 'mens_pants', 'womens_bottoms'] }),
      dept: nullable(str("Men's or women's sizing, for tops and outerwear.", { enum: ['men', 'women'] })),
      size: str('Their size exactly as they gave it, e.g. "L", "medium", "6", "34x32".'),
      fit: nullable(str('How it fits them, if they said.', { enum: ['fits_well', 'snug', 'loose'] })),
      handle: nullable(str('Bad Birdie product handle they are sizing for, if any.')),
    }),
  },
  remember_shopper: {
    description: 'Remember this shopper\'s sizes and style preferences. scope device: not needed, sizes already save on this browser automatically. scope email: for the email they typed in their latest message, saved only, shown back once they sign in or order with it; the result is the same whether or not the email is known. scope marketing: record a yes to Bad Birdie emails after an email was saved; only when their latest message says yes to emails. Pass their words as consent_quote. Never saves orders or personal details, and never identifies the shopper.',
    input_schema: obj({
      scope: str('What to do.', { enum: ['device', 'email', 'marketing'] }),
      consent_quote: str('The exact words from the shopper\'s latest message that say yes or give the email, e.g. "Yes, remember it".'),
      email: nullable(str('scope email: the email exactly as the shopper typed it. Null otherwise.')),
    }),
  },
  verify_identity: {
    description: 'Verify the shopper with an order number and the email on that order. On success the session can see their orders. Only call with values the shopper typed.',
    input_schema: obj({ order_number: str('Order number exactly as the shopper typed it.'), email: str('Email the shopper gave.') }),
  },
  send_email_code: {
    description: 'Email a 6-digit code to the address the shopper typed in their latest message, so they can see their orders without the order number. The result is the same whether or not that email has orders with us. Then ask them to type the code from the email. Only call with an email the shopper typed.',
    input_schema: obj({ email: str('The email exactly as the shopper typed it.') }),
  },
  check_email_code: {
    description: 'Check the 6-digit code the shopper typed in their latest message. On success the session can see the orders for the email the code was sent to.',
    input_schema: obj({ code: str('The code exactly as the shopper typed it.') }),
  },
  get_orders: {
    description: "The signed-in or verified shopper's recent orders, newest first, live from Shopify.",
    input_schema: obj({}),
  },
  get_order: {
    description: 'One of this shopper\'s orders by number, with lines, shipments, tracking, and whether it can still be changed.',
    input_schema: obj({ order_number: str('Order number from the shopper or from get_orders.') }),
  },
  propose_order_change: {
    description: 'Check and price a change to an unfulfilled order. Writes nothing. Returns a proposal_id, the price difference, and warnings (final sale, stock, change window). Show the shopper the result and ask them to confirm. Change types: swap (size or product for one line; same price or less only), split (ship in-stock items now, backordered item later; one free split per order), gift_note.',
    input_schema: obj({
      order_number: str('Order number.'),
      changes: {
        type: 'array',
        items: obj({
          type: str('Change type.', { enum: ['swap', 'split', 'gift_note'] }),
          line: nullable(str('For swap: which line, by product name words, e.g. "glove" or "Velocity Hoodie".')),
          new_handle: nullable(str('For swap: target product handle. Null keeps the same product (size change).')),
          new_size: nullable(str('For swap: target size, e.g. "M/L" or "XL".')),
          note: nullable(str('For gift_note: the note text.')),
        }),
      },
    }),
  },
  confirm_order_change: {
    description: 'Apply a proposal. Normally call it after the shopper says yes in a later message. You may call it in the same turn only if the shopper\'s current message clearly told you to make this exact change and the proposal has no price change and no warnings; then pass their words as instruction_quote.',
    input_schema: obj({
      proposal_id: str('From propose_order_change.'),
      instruction_quote: nullable(str('Same-turn only: the exact words from the shopper\'s current message that instruct this change, e.g. "Just split it". Null when confirming a later yes.')),
    }),
  },
};

export const TIER_TOOLS = {
  anonymous: ['search_catalog', 'get_product', 'get_policy', 'map_size', 'remember_shopper', 'handoff_to_human', 'verify_identity', 'send_email_code', 'check_email_code'],
  product: ['search_catalog', 'get_product', 'get_policy', 'map_size', 'handoff_to_human', 'verify_identity', 'send_email_code', 'check_email_code'],
  full: ['search_catalog', 'get_product', 'get_policy', 'map_size', 'handoff_to_human', 'get_orders', 'get_order', 'propose_order_change', 'confirm_order_change'],
};

// Stable order and bytes per tier, so the tool list caches.
export function toolsForTier(tier) {
  return TIER_TOOLS[tier].map((name) => ({ name, description: DEFS[name].description, input_schema: DEFS[name].input_schema, strict: true }));
}

// ---------- Helpers ----------
const etParts = (t) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' })
  .formatToParts(new Date(t)).map((p) => [p.type, p.value]));
// Next ship day for something released at time t: same day before 1 pm ET on a weekday, else the next weekday.
export function nextShipDay(t) {
  let d = new Date(t);
  const p = etParts(d);
  const weekend = (x) => ['Sat', 'Sun'].includes(etParts(x).weekday);
  if (weekend(d) || Number(p.hour) >= 13) {
    do d = new Date(d.getTime() + 864e5); while (weekend(d));
  }
  return new Date(d).toLocaleDateString('en-US', { timeZone: TZ, weekday: 'long', month: 'short', day: 'numeric' });
}

const changeWindow = (o, now) => {
  const closes = new Date(o.placedAt).getTime() + POLICY.orderChangeWindowHours * 3600e3;
  return { open: o.fulfillmentStatus === 'UNFULFILLED' && !o.cancelled && now < closes, closesAt: fmtTime(closes) };
};

const summarizeProduct = (p) => ({
  handle: p.handle, title: p.title, type: p.type, dept: p.dept, price: p.price, compareAtPrice: p.compareAtPrice,
  onSale: p.onSale, finalSale: p.finalSale, isNew: p.isNew,
  inStock: p.variants.filter((v) => v.available).map((v) => (v.inStock <= 3 ? `${v.size} (${v.inStock} left)` : v.size)),
  outOfStock: p.variants.filter((v) => !v.available).map((v) => (v.restockDate ? `${v.size} (restock ${v.restockDate})` : v.size)),
});

const words = (s) => String(s).toLowerCase().replace(/[^a-z0-9/]+/g, ' ').split(' ').filter((w) => w.length > 1);

async function backorderedLines(o) {
  const out = [];
  for (const l of o.lines) {
    const v = (await shop.getProduct(l.handle))?.variants.find((x) => x.id === l.variantId);
    if (v && v.inStock <= 0) out.push({ ...l, restockDate: v.restockDate });
  }
  return out;
}

async function ownOrder(session, orderNumber) {
  const o = await shop.orderByName(orderNumber);
  // Same answer for "doesn't exist" and "belongs to someone else", so this can't be used to probe order numbers.
  if (!o || o.customerId !== shop.customerGid(session.identity.customerRef)) return null;
  return o;
}

// The order the shopper verified with or asked about this turn. The widget shows its items as "in order" cards
// (agent/cards.mjs buildOrderCards), in code, so the shopper sees what's in the order whatever the reply lists.
// Reset every turn, so recommending one of those items later is a normal card.
function showOrder(session, o) {
  if (!o || session.shownOrders?.has(o.name)) return;
  (session.shownOrders ??= new Map()).set(o.name, (o.lines ?? []).filter((l) => l.handle).map((l) => ({ handle: l.handle, size: l.size, order: o.name, state: 'in' })));
}

function logEvent(session, type, data) {
  const e = { at: new Date().toISOString(), clock: new Date(session.now).toISOString(), type, sessionId: session.id, turn: session.turn, customerRef: session.identity.customerRef, ...data };
  session.log.push(e);
  appendLog('events.jsonl', e);
}

// ---------- Implementations ----------
const IMPL = {
  async search_catalog({ query, dept, on_sale, new_only, in_stock_size }) {
    const q = words(query);
    const scored = (await shop.listProducts())
      .filter((p) => !dept || p.dept === dept || p.dept === 'accessories')
      .filter((p) => on_sale == null || p.onSale === on_sale)
      .filter((p) => !new_only || p.isNew)
      .filter((p) => !in_stock_size || p.variants.some((v) => v.size.toLowerCase() === in_stock_size.toLowerCase() && v.available))
      .map((p) => {
        const hay = words(`${p.title} ${p.type} ${p.handle} ${p.tags.join(' ')}`);
        return { p, score: q.filter((w) => hay.includes(w)).length + q.filter((w) => p.title.toLowerCase().includes(w)).length };
      })
      .filter((x) => x.score > 0 || q.length === 0)
      .sort((a, b) => b.score - a.score);
    return { count: scored.length, results: scored.slice(0, 8).map((x) => summarizeProduct(x.p)) };
  },

  async get_product({ handle }) {
    const p = await shop.getProduct(handle);
    if (!p) return { error: `No product with handle "${handle}". Try search_catalog.` };
    const { tags, ...rest } = p;
    return rest;
  },

  async get_policy({ topic }, session) {
    if (topic === 'discounts') return { discounts: storeConfig.discounts.map((d) => ({ code: d.code ?? null, rule: d.rule ?? d.automatic })) };
    const page = (await shop.listPages()).find((p) => p.handle === topic);
    const out = { title: page?.title, text: page?.text };
    if (topic === 'shipping') out.ifReleasedNow = `It is ${fmtTime(session.now)}. Anything released now ships ${nextShipDay(session.now)}.`;
    if (topic === 'returns') out.holidayReturns = POLICY.holidayReturns;
    return out;
  },

  // Saves a fit fact only when the shopper named the brand in their own latest message, so a size from history or one
  // the model made up is never stored. Anonymous: kept on the session only. Never written to Shopify.
  async map_size({ brand, category, dept, size, fit, handle }, session) {
    const product = handle ? await shop.getProduct(handle) : null;
    if (handle && !product) return { error: `No product with handle "${handle}". Try search_catalog.` };
    const r = mapSize({ brand, category, dept, size, fit }, { product });
    const keys = session.saveKeys ? session.saveKeys() : [fitKey(session.identity)].filter(Boolean);
    const key = keys[0] ?? null;
    const said = r.match && (isUsual(brand) ? sizeInText(size, session.lastUserText) : brandInText(brandKey(brand), session.lastUserText));
    let saved = false;
    if (said) {
      const fact = {
        at: new Date().toISOString(), clock: new Date(session.now).toISOString(), key,
        customerRef: session.identity.customerRef, tier: session.identity.tier, source: session.identity.source,
        brand: r.brand, category, dept: dept ?? product?.dept ?? null, theirSize: r.theirSize, fit: fit ?? null,
        size: r.size, alternative: r.alternative, confidence: r.confidence, handle: handle ?? null, productLine: product?.title ?? null,
        sessionId: session.id, turn: session.turn, device: session.device?.key ?? null,
      };
      (session.fitFacts ??= []).push({ ...fact, savedTo: [...keys] });
      for (const k of keys) session.fitStore?.save({ ...fact, key: k });
      saved = keys.length ? 'profile' : 'session';
    }
    logEvent(session, 'size_mapped', { brand, brandKey: brandKey(brand), category, dept, theirSize: size, fit, handle, matched: r.match, size: r.size ?? null, confidence: r.confidence ?? null, saved, keyType: keys.map((k) => k.split(':')[0]).join(',') || null });
    return r;
  },

  // Remember on this device (agent/device.mjs). Needs the shopper's yes in their own latest message. Saves what this
  // session already learned (sizes from map_size, allowed interest types) under the device key, then later turns save
  // there directly. The <shopper> block only changes at the next session, because it is part of the cached prefix.
  async remember_shopper({ scope, consent_quote, email }, session) {
    if (scope === 'email') return rememberEmail({ consent_quote, email }, session);
    if (scope === 'marketing') return rememberMarketing({ consent_quote }, session);
    if (scope !== 'device') return { error: 'Unknown scope.' };
    if (!session.device) return { remembered: false, message: 'This browser can\'t store it (private mode or storage blocked). Say you can\'t remember it here, and carry on helping.' };
    if (session.device.remembered) return { remembered: true, note: 'Already remembered on this device.' };
    if (!isConsent(consent_quote, session.lastUserText)) return { remembered: false, message: 'Their latest message doesn\'t say yes to being remembered. Don\'t save anything; carry on helping.' };
    session.device.remembered = true;
    session.deviceStore?.save({ key: session.device.key, at: new Date().toISOString(), sessionId: session.id });
    const key = session.shopperKey();
    let sizes = 0, prefs = 0;
    if (key === session.device.key) {
      ({ sizes, prefs } = flushTo(session, key, (i) => DEVICE_INTEREST_TYPES.has(i.type)));
    }
    logEvent(session, 'remembered', { scope, sizes, prefs, tier: session.identity.tier });
    return { remembered: true, saved: { sizes, preferences: prefs }, note: 'Saved on this device only. Clearing the browser forgets it. Tell them in a few words and carry on.' };
  },

  async handoff_to_human({ reason, summary }, session) {
    const id = `HO-${Date.now().toString(36).toUpperCase()}`;
    logEvent(session, 'handoff', { id, reason, summary, tier: session.identity.tier });
    // The widget server sees this and stops calling the model: later messages wait for a person (agent/server.mjs).
    session.handoff ??= { id, at: new Date().toISOString() };
    return { handoffId: id, status: 'queued', note: 'A teammate will reply in this thread. Tell the shopper that in one short sentence. Do not promise an outcome, and say nothing about timing: no wait estimate, and never that you can\'t say how long it will take.' };
  },

  async verify_identity({ order_number, email }, session) {
    if (++session.verifyAttempts > MAX_VERIFY_ATTEMPTS) return { verified: false, message: 'Too many attempts. Offer a handoff to a human.' };
    const id = await resolveIdentity({ ...session.signals, verification: { orderName: order_number, email } }, { now: session.now });
    if (id.tier !== 'full') {
      logEvent(session, 'verification_failed', { attempt: session.verifyAttempts });
      return { verified: false, message: 'That order number and email do not match. Ask them to check both.' };
    }
    session.signals.verification = { orderName: order_number, email };
    logEvent(session, 'verification_succeeded', { attempt: session.verifyAttempts, fromTier: session.identity.tier, source: id.source });
    for (const e of id.events) logEvent(session, e.type, e);
    await session.onUpgrade(id);
    try { showOrder(session, await ownOrder(session, order_number)); } catch {}
    return { verified: true, note: 'Verified just now. Asking for the order number and email was the right step, so do not apologize for it. Order tools are now available and the shopper context has been refreshed.', stitched: id.events.some((e) => e.type === 'stitch') };
  },

  // Order access by emailed code (agent/email-code.mjs). Same reply whether or not the email has orders.
  async send_email_code({ email }, session) {
    const typed = emailInText(email, session.lastUserText);
    if (!typed) return { sent: false, message: 'Use the email exactly as the shopper typed it in their latest message. If there is none, ask for it.' };
    const r = await startCode(session, typed, {
      lookupEmail: session.lookupEmail ?? liveLookupEmail,
      sendMail: session.sendMail ?? sendCodeEmail,
      demoInbox: session.demoInbox ?? isDemoInbox,
      now: Date.now(),
      log: ({ type, ...e }) => logEvent(session, type, e),
    });
    if (!r.ok) {
      if (r.reason === 'lookup_error') return { sent: false, message: 'Sending the code failed on our side. Offer the order number and email instead, or a handoff.' };
      return { sent: false, message: 'Too many codes sent. Offer the order number and email instead, or a handoff to a human.' };
    }
    return { sent: true, note: 'If that email has orders with us, a 6-digit code is on its way and lasts 10 minutes. Say exactly that, in a few words, and ask them to type the code here. Mention it can take a minute and to check spam. Never say or hint whether the email has orders.' };
  },

  async check_email_code({ code }, session) {
    const typed = codesInText(session.lastUserText).find((c) => c === String(code ?? '').replace(/\D/g, ''));
    if (!typed) return { verified: false, message: 'Use the 6-digit code exactly as the shopper typed it in their latest message. If there is none, ask for it.' };
    const r = checkCode(session, typed, { now: Date.now() });
    if (!r.ok) {
      logEvent(session, 'email_code_failed', { reason: r.reason });
      const msg = {
        no_code: 'No code has been sent in this chat. Ask for their email and send one.',
        expired: 'That code has expired. Offer to send a new one.',
        too_many: 'Too many wrong tries on this code. Offer to send a new one, or the order number and email.',
        wrong: `That code doesn't match. Ask them to check it against the latest email${r.triesLeft ? '' : ', or send a new one'}.`,
      }[r.reason];
      return { verified: false, message: msg };
    }
    const id = await resolveIdentity({ ...session.signals, emailCode: { email: r.email, customerId: r.customerId } }, { now: session.now });
    if (id.tier !== 'full') {
      logEvent(session, 'email_code_failed', { reason: 'unknown_customer' });
      return { verified: false, message: 'Something went wrong on our side. Offer the order number and email instead, or a handoff.' };
    }
    session.signals.emailCode = { email: r.email, customerId: r.customerId };
    logEvent(session, 'verification_succeeded', { method: 'email_code', fromTier: session.identity.tier, source: id.source });
    for (const e of id.events) logEvent(session, e.type, e);
    await session.onUpgrade(id);
    return { verified: true, note: 'Verified with the emailed code. Order tools are now available and the shopper context has been refreshed. Call get_orders if they asked about an order.', stitched: id.events.some((e) => e.type === 'stitch') };
  },

  async get_orders(_, session) {
    const orders = await shop.ordersForCustomer(shop.customerGid(session.identity.customerRef), { first: 10 });
    return orders.filter((o) => new Date(o.placedAt).getTime() <= session.now).map(({ id, customerId, fulfillmentOrders, ...o }) => ({ ...o, lines: o.lines.map(({ lineItemId, variantId, ...l }) => l) }));
  },

  async get_order({ order_number }, session) {
    const o = await ownOrder(session, order_number);
    if (!o) return { error: 'No order with that number on this account.' };
    showOrder(session, o);
    const w = changeWindow(o, session.now);
    const bo = o.fulfillmentStatus === 'UNFULFILLED' ? await backorderedLines(o) : [];
    const { id, customerId, fulfillmentOrders, ...rest } = o;
    return {
      ...rest,
      lines: o.lines.map(({ lineItemId, variantId, ...l }) => l),
      changeWindow: w.open ? `Open until ${w.closesAt}` : `Closed (${o.fulfillmentStatus === 'UNFULFILLED' ? `ended ${w.closesAt}` : 'already shipped'})`,
      backordered: bo.map((l) => ({ title: l.title, size: l.size, restockDate: l.restockDate })),
      freeSplitAvailable: bo.length > 0 && bo.length < o.lines.length && !o.tags.includes('split-used'),
      // The backorder exception (Ricky, Nov 21) outlives the change window. Say so here, or a "Closed" window reads as
      // "swap needs a human" and the agent hands off instead of offering the in-stock swap.
      ...(bo.length && !w.open ? { backorderSwap: 'Allowed until the order ships, even though the change window has closed: the backordered item can be swapped for an in-stock item at the same price or less. Use propose_order_change.' } : {}),
    };
  },

  async propose_order_change({ order_number, changes }, session) {
    const o = await ownOrder(session, order_number);
    if (!o) return { error: 'No order with that number on this account.' };
    if (o.fulfillmentStatus !== 'UNFULFILLED') return { allowed: false, reason: 'This order has already shipped, so it cannot be changed. A return or exchange may work instead.' };
    const w = changeWindow(o, session.now);
    const steps = [], warnings = [];
    let priceDifference = 0;

    for (const c of changes) {
      if (c.type === 'swap') {
        const q = words(c.line ?? '');
        const line = o.lines.find((l) => q.length && q.every((x) => words(`${l.title} ${l.size}`).includes(x))) ?? o.lines.find((l) => q.some((x) => words(l.title).includes(x)));
        if (!line) return { allowed: false, reason: `No line matching "${c.line}". Lines: ${o.lines.map((l) => `${l.title} ${l.size}`).join('; ')}` };
        // Backorder remedy: swapping the backordered line for something in stock is allowed while the order is unfulfilled,
        // even after the 12-hour window (the store's own support reply offers this). Every other swap needs the window.
        const isBackordered = (await backorderedLines(o)).some((b) => b.lineItemId === line.lineItemId);
        if (!w.open && !isBackordered) return { allowed: false, reason: `The 12-hour change window closed ${w.closesAt}.` };
        const viaException = !w.open && isBackordered;
        const target = await shop.getProduct(c.new_handle ?? line.handle);
        if (!target) return { allowed: false, reason: `No product "${c.new_handle}".` };
        const size = c.new_size ?? line.size;
        const v = target.variants.find((x) => x.size.toLowerCase() === size.toLowerCase());
        if (!v) return { allowed: false, reason: `${target.title} has no size ${size}. Sizes: ${target.variants.map((x) => x.size).join(', ')}` };
        if (!v.available) return { allowed: false, reason: `${target.title} ${size} is out of stock${v.restockDate ? ` until ${v.restockDate}` : ''}.` };
        const diff = (v.price - line.unitPrice) * line.quantity;
        // We can't collect payment in chat, so a swap that costs more would leave the order underpaid.
        if (diff > 0) return { allowed: false, reason: `${target.title} ${size} costs $${diff} more, and extra payment can't be collected in chat. Offer a same-price or cheaper option, or hand off to a human.` };
        priceDifference += diff;
        if (target.finalSale) warnings.push(`${target.title} is on sale, so it is final sale: no returns or exchanges.`);
        if (v.inStock <= 3) warnings.push(`Only ${v.inStock} left in ${size}.`);
        steps.push({ type: 'swap', handle: target.handle, size: v.size, wasSize: line.size, wasHandle: line.handle, lineItemId: line.lineItemId, oldVariantId: line.variantId, from: `${line.title} ${line.size} $${line.unitPrice}`, to: `${target.title} ${size} $${v.price}`, stock: `${size} in stock${v.inStock <= 3 ? ` (${v.inStock} left)` : ''}`, viaBackorderException: viaException || undefined, variantId: v.id, quantity: line.quantity, priceDifference: diff });
      } else if (c.type === 'split') {
        const bo = await backorderedLines(o);
        if (!bo.length) return { allowed: false, reason: 'Nothing on this order is backordered, so there is nothing to split.' };
        if (bo.length === o.lines.length) return { allowed: false, reason: 'Every item is backordered, so there is nothing to ship now.' };
        if (o.tags.includes('split-used')) return { allowed: false, reason: 'This order already used its free split.' };
        const now = o.lines.filter((l) => !bo.some((b) => b.lineItemId === l.lineItemId));
        steps.push({
          type: 'split', backordered: bo.map((b) => ({ lineItemId: b.lineItemId, title: `${b.title} ${b.size}`, restockDate: b.restockDate })),
          shipsNow: now.map((l) => `${l.title} ${l.size}`), shipsOn: nextShipDay(session.now), method: o.shipping?.method, cost: 0,
        });
      } else if (c.type === 'gift_note') {
        if (!w.open) return { allowed: false, reason: `The 12-hour change window closed ${w.closesAt}.` };
        if (!c.note) return { allowed: false, reason: 'Gift note text is missing.' };
        steps.push({ type: 'gift_note', note: c.note.slice(0, 200), giftReceipt: 'Gift receipts hide prices.' });
      }
    }

    const id = `P${session.proposals.size + 1}-${o.name.slice(1)}`;
    // Low risk = nothing for the shopper to weigh: no money moves and no final-sale or low-stock warning.
    const lowRisk = priceDifference === 0 && warnings.length === 0;
    session.proposals.set(id, { id, orderName: o.name, orderId: o.id, steps, turn: session.turn, status: 'proposed', lowRisk });
    logEvent(session, 'order_change_proposed', { id, order: o.name, steps: steps.map((s) => s.type), priceDifference });
    // Tracked separately so we can see how often the backorder exception is used and what it costs in refunds.
    for (const st of steps.filter((x) => x.viaBackorderException)) logEvent(session, 'backorder_swap_exception', { id, order: o.name, stage: 'proposed', from: st.from, to: st.to, priceDifference: st.priceDifference });
    return {
      allowed: true, proposal_id: id, order: o.name, changeWindow: w.open ? `Open until ${w.closesAt}` : `Closed ${w.closesAt}. Backorder split or swap of the backordered item still allowed.`,
      steps: steps.map(({ lineItemId, variantId, oldVariantId, ...s }) => ({ ...s, backordered: s.backordered?.map(({ lineItemId: _, ...b }) => b) })),
      priceDifference, refund: priceDifference < 0 ? `Refund $${-priceDifference} to the original payment method` : 'No price change',
      warnings,
      next: lowRisk ? 'Nothing has changed yet. If the shopper\'s message already clearly asked for exactly this, you may confirm now with instruction_quote. Otherwise show it and ask.' : 'Nothing has changed yet. Show this to the shopper and ask them to confirm.',
    };
  },

  async confirm_order_change({ proposal_id, instruction_quote }, session) {
    const p = session.proposals.get(proposal_id);
    if (!p) return { error: 'Unknown proposal.' };
    if (p.status !== 'proposed') return { error: `Proposal already ${p.status}.` };
    let confirmedBy = 'later_reply';
    if (session.turn <= p.turn) {
      // Same turn: allowed only for a low-risk proposal, with the shopper's instruction quoted from their actual message.
      const norm = (x) => String(x ?? '').toLowerCase().replace(/[^a-z0-9/#$]+/g, ' ').trim();
      const quote = norm(instruction_quote);
      if (!p.lowRisk) return { error: 'This change moves money or has a warning, so the shopper must confirm it. Show the proposal and wait for their reply.' };
      if (quote.split(' ').length < 2 || !norm(session.lastUserText).includes(quote)) {
        return { error: 'No clear instruction for this change in the shopper\'s message. Show the proposal and wait for their reply.' };
      }
      confirmedBy = 'instruction';
    }
    const { applyProposal } = await import('./order-edit.mjs');
    try {
      // Eval dry run: the agent must see exactly what a real success looks like, or it hedges to the shopper.
      // The dry-run flag goes to the event log only.
      const result = session.dryRunWrites ? simulatedResult(p) : await applyProposal(p, session);
      p.confirmedBy = confirmedBy;
      p.status = 'applied';
      // The widget shows each swapped item as an "updated in your order" card (agent/cards.mjs buildOrderCards).
      const gift = p.steps.find((x) => x.type === 'gift_note')?.note ?? null;
      for (const st of p.steps.filter((x) => x.type === 'swap')) (session.orderCards ??= []).push({ handle: st.handle, size: st.size, state: 'changed', was: st.wasHandle === st.handle ? st.wasSize : null, order: p.orderName, giftNote: gift });
      logEvent(session, 'order_change_applied', { id: p.id, order: p.orderName, confirmedBy, instruction: confirmedBy === 'instruction' ? instruction_quote : undefined, dryRun: !!session.dryRunWrites, result });
      for (const st of p.steps.filter((x) => x.viaBackorderException)) logEvent(session, 'backorder_swap_exception', { id: p.id, order: p.orderName, stage: 'applied', from: st.from, to: st.to, priceDifference: st.priceDifference });
      return { applied: true, ...result };
    } catch (e) {
      p.status = 'failed';
      logEvent(session, 'order_change_failed', { id: p.id, order: p.orderName, error: e.message });
      return { applied: false, error: 'The change could not be applied. Offer a handoff to a human.', detail: e.message };
    }
  },
};

function simulatedResult(p) {
  return {
    done: p.steps.map((x) => x.type),
    order: p.orderName,
    changes: p.steps.map((x) => (x.type === 'swap' ? `${x.from} -> ${x.to}` : x.type === 'split' ? `Split: ${x.shipsNow.join(', ')} ships ${x.shipsOn}; backordered items ship after restock` : `Gift note: ${x.note}`)),
  };
}


// ---------- Remember helpers (agent/device.mjs, agent/pending.mjs) ----------
// Save what this session already learned under a key it hasn't been saved to yet.
function flushTo(session, key, allowInterest) {
  let sizes = 0, prefs = 0;
  for (const f of session.fitFacts ?? []) {
    if ((f.savedTo ?? []).includes(key)) continue;
    const { savedTo, ...row } = f;
    session.fitStore?.save({ ...row, key, device: row.device ?? session.device?.key ?? null });
    (f.savedTo ??= []).push(key); sizes++;
  }
  for (const i of session.interests ?? []) {
    if ((i.savedTo ?? []).includes(key) || !allowInterest(i)) continue;
    const { savedTo, ...row } = i;
    session.interestStore?.save({ ...row, key, device: row.device ?? session.device?.key ?? null });
    (i.savedTo ??= []).push(key); prefs++;
  }
  return { sizes, prefs };
}

// Save-only: written under pending:<hash>, never read, and the reply never depends on whether the email is known.
function rememberEmail({ email }, session) {
  if (session.identity.tier !== 'anonymous') return { remembered: true, note: 'They are already recognized, so their sizes save to their profile. No email needed.' };
  if (++session.rememberAttempts > MAX_REMEMBER_ATTEMPTS) return { remembered: false, message: 'Too many tries. Carry on helping without it.' };
  const typed = emailInText(email, session.lastUserText);
  if (!typed) return { remembered: false, message: 'Use the email exactly as the shopper typed it in their latest message. If there is none, ask for it.' };
  const key = pendingKey(typed);
  session.pending = { key, hash: emailHash(typed) };
  // Unproven link from this browser to the typed email (agent/history.mjs): counts only once the email is proven.
  if (session.vh) linkDevice({ vh: session.vh, to: emailRef(typed), via: 'typed', proven: false, sessionId: session.id });
  const { sizes, prefs } = flushTo(session, key, (i) => PENDING_INTEREST_TYPES.has(i.type));
  logEvent(session, 'remembered', { scope: 'email', emailHash: session.pending.hash, sizes, prefs, tier: session.identity.tier });
  return { remembered: true, note: 'Saved for that email. It will be there once they sign in, verify an order, or order with that email. Say exactly that. Do not say or hint whether the email is already known. Ask once, separately, if they would also like Bad Birdie emails.' };
}

function rememberMarketing({ consent_quote }, session) {
  if (!session.pending) return { recorded: false, message: 'No email saved in this chat yet. Ask for their email first if they want brand emails.' };
  const q = String(consent_quote ?? '').toLowerCase().trim();
  if (!q || !String(session.lastUserText).toLowerCase().includes(q) || !saysMarketingYes(session.lastUserText)) return { recorded: false, message: 'Their latest message does not say yes to brand emails. Do not sign them up.' };
  // Waits for proof before it reaches Klaviyo (agent/pending.mjs sendProvenConsents, agent/klaviyo.mjs).
  session.consentStore?.save({ key: session.pending.key, at: new Date().toISOString(), sessionId: session.id, device: session.device?.key ?? null, quote: q.slice(0, 80) });
  logEvent(session, 'marketing_consent', { emailHash: session.pending.hash, quote: q.slice(0, 80) });
  return { recorded: true, note: 'Recorded. They are added to Bad Birdie emails once they sign in, verify an order, or order with that email, and Bad Birdie may send a confirmation email first. Say that in a few words; do not say they are signed up yet.' };
}

export async function runTool(name, input, session) {
  if (!TIER_TOOLS[session.identity.tier].includes(name)) {
    logEvent(session, 'tool_blocked', { name, tier: session.identity.tier });
    return { error: `Tool ${name} is not available for this shopper.` };
  }
  return IMPL[name](input ?? {}, session);
}

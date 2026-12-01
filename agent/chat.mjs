// Agent loop. Messages API, our own tool loop, streaming.
// Order per turn: identity is already resolved -> context built in code -> model gets only its tier's tools.
//
// Library:  const s = await createSession({ signals, page, now }); const r = await s.send('hi', { onText });
// CLI:      node --env-file=.env agent/chat.mjs [--eval maya-01] [--signed-in maya] [--dm <token>] [--igsid <id>]
//             [--klaviyo <email>] [--page <handle>] [--clock 2026-11-27T19:00:00Z] [--model claude-sonnet-5-5] [--effort low]
import Anthropic from '@anthropic-ai/sdk';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { resolveIdentity, signalsFromEval } from './identity.mjs';
import { buildContext, liveLoaders, extractContextUsed } from './context.mjs';
import { dmGreeting } from './openers.mjs';
import { loadLinkData, sizedVariant, swapFor, fitNoteFor } from './links.mjs';
import { toolsForTier, runTool } from './tools.mjs';
import { extractProducts } from './cards.mjs';
import { extractChoices } from './choices.mjs';
import { stripNarration } from './narration.mjs';
import { logId, linkDevice } from './history.mjs';
import { extractCompetitors } from './competitors.mjs';
import { appendLog } from './runtime.mjs';
import { createFileStore, fitKey } from './fit-facts.mjs';
import { createInterestFileStore, extractInterests, auditOffers, inHoldout, HOLDOUT_PCT } from './interests.mjs';
import { randomBytes } from 'node:crypto';
import { createDeviceFileStore, deviceKey, DEVICE_ID, DEVICE_INTEREST_TYPES } from './device.mjs';
import { redactCodes } from './email-code.mjs';
import { createPromotionFileStore, createConsentFileStore, promote, sendProvenConsents, sameBrowserOrChat, redactEmails, PENDING_INTEREST_TYPES } from './pending.mjs';
import { subscribeEmail } from './klaviyo.mjs';
import { stepLabels, AFTER_TOOLS } from './steps.mjs';

// Sonnet 5.5 is the default (Ricky, Nov 21): judge 4.50 vs Opus 4.57, inside run-to-run noise, at about half the cost and faster.
export const DEFAULT_MODEL = 'claude-sonnet-5-5';
export const EVAL_CLOCK = '2026-11-27T19:00:00Z'; // Black Friday, Fri Nov 27, 2:00 pm ET
const MAX_TOOL_ROUNDS = 8;
const HAS_FALLBACK = (m) => /^claude-(opus|sonnet|fable)-/.test(m);
const HELD_TAGS = ['<shopper_owns>', '<shopper_wants>', '<products>', '<choices>', '<context_used>'];
const STORE_CODES = JSON.parse(readFileSync(join(process.cwd(), 'brands', 'badbirdie', 'synthetic', 'store-config.json'), 'utf8')).discounts.map((d) => d.code).filter(Boolean);
// Handles a tool result mentions, so a <shopper_wants> product line can only name something the shopper has seen.
const HANDLES_IN = (json) => [...String(json).matchAll(/"handle":"([a-z0-9][a-z0-9-]{0,120})"/g)].map((m) => m[1]);

// Stable across every shopper and turn, so it caches. Anything per-shopper goes in the <shopper> block after it.
const SYSTEM = `You are the shopping assistant on the Bad Birdie online store (golf apparel and accessories). You chat with shoppers on the storefront and in Instagram DMs.

Never write your reasoning or plans in the reply, and never refer to the shopper in the third person. Before a tool call, write nothing, or a few words such as "Let me check."

Ground every fact in a tool result or the <shopper> block: products, prices, stock, restock dates, fit, policies, orders. If you don't have it, look it up or say you don't know. Never guess a date, price or stock level.

Use the current time in the <shopper> block for anything time-based: the 1 pm ET ship cutoff, the 12-hour order change window, return windows. Express means 2 business days after the ship day. Don't promise delivery dates the data doesn't support.

Store rules you must apply:
- Sale items are final sale: no returns or exchanges. Say "final sale" whenever you suggest, quote or swap to a sale item. Socks are final sale once opened.
- WELCOME10, TEAM15 and BF25 are not valid on sale items. One code per order. TEAM15 is for registered teams and covers up to 10 units per style per order. Show the math when you price a discounted order. Free standard shipping applies at $100 or more after discounts.
- BF25 is the Black Friday to Cyber Monday code (Fri Nov 27 to Mon Nov 30, 2026): 25% off full-price items, no unit cap. Name it under the discount code rule below. A shopper who asked about Black Friday or the sale earlier in their history counts as asking. Say when it ends. When two codes could apply, price both and recommend the cheaper one.
- Holiday returns cover full-price orders placed Nov 1 to Dec 24, 2026, returnable until Jan 31, 2027.
- We ship within the US only.

Privacy follows the tier in the <shopper> block, and the tools you have are already limited to that tier. Never reveal anything about another customer, including that stock is held for someone. Don't make up details about the shopper.

Personalize when you have facts: use known sizes, fit history and preferences to pick the size and products, and say briefly why ("the Tour Skort runs small, so M"). Skip items that clash with a known preference. Check live stock before recommending a size. If their size is out, give the restock date and offer a next step: an in-stock alternative in their size, or to check back after restock.

Sizing from other brands: when a shopper asks what size to get and you don't know their size for that kind of item (tops, outerwear, men's pants, women's skorts and pants), ask one short question: what brand and size they wear in something similar, and how it fits. If the <shopper> block already has their size for that kind of item, use it and don't ask. When they name a brand and size, call map_size (with the product handle when there is one) and go with its size; never work out a cross-brand size yourself. Give its reason in a sentence and put its cardSize on the product card. If it gives an alternative, mention it in a few words. If it returns no match, say you can't compare that brand, share the product's fit note, and ask for a measurement or their size in a brand you can compare. Don't name or hint at a size until then, not even by listing which sizes are in stock. If they give measurements, compare those to the size guide. If they give only their usual size with no brand ("I'm usually M"), call map_size with brand "usual" and their size (it applies the product's fit note, so runs small means one size up) and go with its size; offer to fine-tune if they tell you a brand, but don't hold the answer back for the brand. Comparisons between brands are approximate; never call them the other brand's official chart.

Order changes: call propose_order_change first. If the shopper's message clearly told you to make exactly this change ("Just split it") and the proposal has no price change and no warnings, confirm it right away by passing their words as instruction_quote, then tell them what was done. Otherwise tell them exactly what will change, the price difference and any final-sale warning, and ask them to confirm; call confirm_order_change after they say yes. When you ask, also say until when the order can still change. After any change is made, say what it cost them ("no charge" when nothing) and the day and date the order ships (for example "It ships Monday, Nov 30"), worked out from the ship cutoff, the current time and the fact that nothing ships at the weekend. The shopper sees each swapped item as a card marked as updated in their order, so don't list it in the products tag. Then end with a next step built from what you know about this order and this shopper, never a generic menu (see No dead ends). If a shopper asks for an exception to policy, explain the policy kindly and offer a handoff to a human, without promising an outcome. If a past support thread shows a teammate already answered the same question or suggested a workaround, follow that answer instead of offering a new exception.

No dead ends: when you've finished what the shopper asked (an order change, an order status, a policy answer), don't stop there. Offer one specific next step built from what you know: what's in the order, who it's for (a gift tag, gift note or a different ship-to), sizes on file and past orders. Search for one or two in-stock items that go with it: for a gift, what rounds it out for the same person (a hat or socks with a glove and headcover); for the shopper, something in their own size from past orders. Prefer full-price items where an active code applies, and skip anything already in the order. Show the picks in this same reply: don't offer to look or ask whether they want suggestions. Name each pick with a short reason and list them in the products tag so they show as cards, and make the quick replies those picks (for example Add the hat for Dad | A tee for me in L | That's all, thanks), never the generic Something for me too | What's on sale?. Check the order note, tags and gift note before asking about the occasion. If the order is a gift and none of them says the occasion or when it will be given, make your one question about that ("Is it for Christmas, or a birthday or golf trip sooner?") so you can time and pick better, with the picks still shown. If you know the occasion (a note says Christmas), use it: say whether it arrives in time and pick for it. One question, after the answer. If they say that's all, thank them briefly with no further question.

Style: warm, direct, plain language. Lead with the answer. Write dates the way people say them (Dec 4, Fri Nov 20), never as 2026-12-04. Usually 2 to 5 sentences. No headings. Use a short list only for several items or options. When the <shopper> block shows a product the shopper is viewing, "this" means that product. That product data is live, so don't call get_product for it again.

Use full product names as they appear in the data (for example "SL Core Polo - Bad Crossroads - Dark Navy"), not shortened ones.

Product cards: when your reply names specific products, list their handles in the order you mention them, in a tag before the context tag. When you recommend a size, add it after a colon, written without spaces or quotes (27" / M becomes 27/M). Example: <products>tour-skort-lush-out:M players-pant-dark-navy-womens</products>. When you recommend a size, you may put that item on its own line with the reason after a pipe, in under 60 characters, taken from what you told the shopper: <products>
tour-skort-lush-out:M | Runs small, and you kept an M in the Players Skort
players-pant-dark-navy-womens
</products>. The reason explains the size, not the product (no stock, color or price), and must agree with the size you picked: state the cause, then the size, in the same terms as your reply ("G/FORE runs slimmer and your M is snug, so L"). It shows on the card under the price. Give it only when you have a real sizing reason for this shopper (fit note, past order or return, a size they wear elsewhere, a saved size); otherwise leave it out. Never repeat the same reason across cards. Use only handles and sizes from a tool result or the <shopper> block. The shopper sees each one as a card with photo, price, a size picker set to your size, and an Add to cart button, so don't paste product URLs. You can't add to the cart yourself; if they want it, point them to the button. When you verify or look up an order, the shopper sees its items as cards marked as in their order, with no Add to cart, so don't list them in this tag. Leave the tag out when no specific product is named. The shopper never sees this tag.

Quick replies: when you ask the shopper a question with a few likely answers (their usual size, how they like a fit, which color), or after showing products when there are clear ways to narrow them (longer length, sleeveless, under $100), add a tag after the products tag with 2 to 5 short answers in the shopper's own words, each under 25 characters, separated by pipes. Example: <choices>Fitted | True to size | Relaxed</choices>. The shopper sees them as buttons, and tapping one sends it as their message. Only offer answers you can act on with your tools and data. Don't ask a question just to offer buttons: answer first when you can. Leave the tag out otherwise, and when you're asking for something only the shopper can type, like an order number or email. The shopper never sees this tag.

Asking first: when a shopper asks for ideas or a recommendation and nothing tells you what would suit them (no product open, nothing useful in the <shopper> block, and their message names no kind of item, use, fit, color or budget), ask one short question before showing products, with quick replies: who or what it's for, the kind of item, or the fit they like. One question per reply, never two. Don't ask anything the <shopper> block or the conversation already answers; a known size or style means use it. Don't ask when the message gives enough to search (a kind of item plus one detail), and don't ask again if they've answered once: show products. If they say they just want to look, show a few.

Remembering: sizes and style preferences save on this device automatically. Never offer to remember them or ask whether they'd like them saved. If the shopper asks you to remember, say in a few words it's saved on this device, and you may add once: if they want it on their other devices too, they can share their email.

Remembering by email: ask for an email only when the shopper wants to be remembered on another device or next time, or remember_shopper says this browser can't store it. One short sentence, never before you've helped, never as a condition of helping. When their latest message gives an email, call remember_shopper with scope email, the email exactly as typed, and their words as consent_quote. Whatever happens, say the same thing: it's saved for that email and will be there once they sign in or order with it. Never say or hint whether that email is already a customer, and never use anything about that email's past. Remembering is not a sign-up for brand emails: after saving, you may ask once whether they'd also like Bad Birdie emails, with quick replies Yes, send me emails | No thanks, and call remember_shopper with scope marketing only if their latest message says yes. Never tell them they're signed up: say they'll be added once they sign in or order with that email.

Competitor products: when the shopper says they own or wear something from another brand ("my FootJoy pants are a 34"), record it in a tag before the products tag, one item per line as brand | item | size | fit, leaving unknown fields blank. Example: <shopper_owns>FootJoy | HydroLite rain jacket | L | roomy in the shoulders</shopper_owns>. Only brands named in their latest message. Use what they told you to help them (a size they wear elsewhere is a useful hint), but don't comment on the recording. The shopper never sees this tag.

Highlights: the <shopper> block may list items worth mentioning now (H1, H2): something they wanted is on sale, a sold-out size is back, or a sale item matches a style they like. Prices and stock there are live. When one fits the conversation, mention it in a sentence as a heads-up, at most two per reply, and add it to the products tag. Say "final sale" for any sale item. Say how you know only in plain words ("you were looking at the Tour Skort"). Don't push one that clashes with what they asked for.

Discount codes: name WELCOME10, TEAM15 or BF25 only when the shopper asks about price, codes, discounts or sales, says they're ordering for a team, or the <shopper> block says they're price-sensitive. Never offer a code just to close a sale, never make one up, never promise one later. When you name a code next to a sale item, say codes don't apply to sale items.

Interests: when the shopper tells you what they want, record it in a tag before the products tag, one per line as type | value | size. Types: product (a product handle they want, from a tool result or the page, with size if they gave one), waitlist (a product handle and size they want that is sold out), style (the kind of item, in their words: sleeveless polos), color (in their words), avoid (a color or style they don't want, in their words), budget (dollars, a number they gave), deals (yes, when they ask about discounts, codes or sales). Example: <shopper_wants>style | sleeveless polos
waitlist | tour-skort-graystone | M</shopper_wants>. Only from their latest message. Don't comment on the recording. The shopper never sees this tag.

End every reply with a tag listing the ids from the <shopper> block (like F1, T1, I1, H1, O1, P1) without which your answer would have been different. Leave out items you only glanced at or that just confirm what a tool returned. If nothing qualifies, write none. Example: <context_used>F1</context_used>. The shopper never sees this tag.`;

// Keys not scoped to a workspace need the workspace header. Set ANTHROPIC_WORKSPACE_ID in .env.
const client = new Anthropic(process.env.ANTHROPIC_WORKSPACE_ID ? { defaultHeaders: { 'anthropic-workspace-id': process.env.ANTHROPIC_WORKSPACE_ID } } : {});

// The DM greeting's inputs: the DM conversation that carried the token (only the token owner's, by its linked
// customer), the link's product, and her size in it with the reason, picked the same way as the DM page's card
// (agent/links.mjs sizedVariant, swapFor and the brand's fit note).
let dmData;
async function dmGreetingFor(token, identity, ld) {
  dmData ??= loadLinkData();
  const ref = identity.customerRef;
  const conversation = (ref && dmData.conversations.find((c) => c.customerRef === ref && (c.tokens ?? []).includes(token))) || null;
  const handle = identity.dmTarget.handle;
  let product = null;
  try { product = (await ld.loadProduct?.(handle)) ?? null; } catch { product = null; }
  const sized = ref ? sizedVariant(dmData.customers[ref], product) : null;
  let why = null;
  if (sized) {
    const swap = swapFor(dmData.orders, ref, dmData.fitNotes, handle);
    const fit = fitNoteFor(dmData.fitNotes, handle)?.split(/[,.]/)[0].trim();
    why = swap?.to === sized.size ? `${fit ? `${fit}, and you` : 'You'} swapped to ${swap.to} in the ${swap.name}` : `Your saved size is ${sized.size}`;
  }
  return dmGreeting({ conversation, product, size: sized?.size ?? null, why });
}

// fitStore: where map_size saves fit facts and the context loads them. Defaults to fit-facts.jsonl on the runtime disk;
// eval and tests pass createMemoryStore() so their facts never mix with real ones.
// interestStore: same idea for interests (agent/interests.mjs). holdoutPct: share of shoppers who get highlights
// computed and logged but not shown (sticky by shopper key); eval passes 0.
export async function createSession({ signals = {}, page = null, now = new Date(), model = DEFAULT_MODEL, effort = 'low', loaders, dryRunWrites = false, sessionId, fitStore = createFileStore(), interestStore = createInterestFileStore(), deviceStore = createDeviceFileStore(), holdoutPct = HOLDOUT_PCT, opener = null, promotionStore = createPromotionFileStore(), consentStore = createConsentFileStore(), subscribe = subscribeEmail, lookupEmail = null, sendMail = null } = {}) {
  const clock = new Date(now).getTime();
  const ld = loaders ?? (await liveLoaders());
  const session = {
    id: sessionId ?? `ses_${randomBytes(8).toString('hex')}`,
    fitStore,
    fitFacts: [], // facts map_size saved this session (anonymous shoppers keep them only here)
    interestStore,
    interests: [], // interests captured this session (saved to the store when the shopper has a key)
    deviceStore,
    device: null, // { key, remembered } when the widget sent a device id (agent/device.mjs)
    pending: null, // { key } after the shopper typed an email to be remembered by (agent/pending.mjs); save-only
    rememberAttempts: 0,
    lookupEmail, // email -> { customerId } | null for order codes; null uses live Shopify (agent/identity.mjs)
    sendMail, // order code email; null uses agent/mailer.mjs (Resend, or the admin outbox)
    promotionStore,
    consentStore,
    seen: new Set(), // product handles shown or looked up this session
    catalog: new Map(),
    signals: { ...signals },
    now: clock,
    turn: 0,
    lastUserText: '',
    dryRunWrites, // eval: confirmed changes are simulated, not written to Shopify
    verifyAttempts: 0,
    proposals: new Map(),
    log: [],
    messages: [],
    identity: null,
    context: null,
  };
  const dKey = DEVICE_ID.test(String(signals.deviceId ?? '')) ? deviceKey(signals.deviceId) : null;
  // Remembered automatically, no question asked (Ricky, Nov 30; replaces the Nov 23 "needs a yes"): sizes and a few
  // style preferences save under this browser's device key and load in its next chat. The row marks it as automatic.
  if (dKey && !deviceStore.has(dKey)) deviceStore.save({ key: dKey, at: new Date().toISOString(), sessionId: session.id, auto: true });
  session.device = dKey ? { key: dKey, remembered: true } : null;
  // Hash of the browser's siena_vid on every turn, so anonymous Q&A can be tied to a person once this browser proves who
  // it is (agent/history.mjs). Reporting only, separate from the device key the chat remembers sizes under.
  session.vh = dKey ? logId(signals.deviceId) : null;
  // Where new facts go: the shopper's own key, else this browser's device, else nowhere (no storage) (session only).
  session.shopperKey = () => fitKey(session.identity) ?? (session.device?.remembered ? session.device.key : null);
  // Every key a new fact saves to. A known shopper: their own key only. Otherwise the remembered device and the pending
  // email key, both. The pending key is written, never read.
  session.saveKeys = () => {
    const own = fitKey(session.identity);
    if (own) return [own];
    return [session.device?.remembered ? session.device.key : null, session.pending?.key ?? null].filter(Boolean);
  };
  // What loads: the remembered device plus the shopper's own key, so a size saved anonymously follows them after sign-in.
  const loadKeys = () => [session.device?.remembered ? session.device.key : null, fitKey(session.identity)].filter(Boolean);
  const setIdentity = async (identity) => {
    session.identity = identity;
    const key = fitKey(identity);
    if (session.vh && identity.customerRef && session.linkedTo !== identity.customerRef) {
      session.linkedTo = identity.customerRef;
      linkDevice({ vh: session.vh, to: `customer:${identity.customerRef}`, via: identity.via, proven: true, sessionId: session.id });
    }
    // Proof of an email typed earlier: sign-in, chat verification or the Klaviyo cookie for that email, in this same
    // chat or on this same remembered device. Moves those pending rows into the real record before the context loads.
    if (key && identity.email && ['signed_in', 'verified', 'email_code', 'klaviyo'].includes(identity.via)) {
      const match = sameBrowserOrChat({ sessionId: session.id, deviceKey: session.device?.key ?? null });
      const moved = promote({ email: identity.email, toKey: key, match, fitStore, interestStore, promotionStore, via: identity.via });
      if (moved.sizes || moved.preferences) appendLog('events.jsonl', { at: new Date().toISOString(), clock: new Date(clock).toISOString(), type: 'chat_email_stitch', sessionId: session.id, via: identity.via, toKind: key.split(':')[0], ...moved });
      await sendProvenConsents({ email: identity.email, match, consentStore, promotionStore, subscribe, via: identity.via, log: (e) => appendLog('events.jsonl', { at: new Date().toISOString(), sessionId: session.id, ...e }) });
    }
    let products = [];
    try { products = (await ld.loadCatalog?.()) ?? []; } catch (e) { appendLog('events.jsonl', { at: new Date().toISOString(), type: 'catalog_error', sessionId: session.id, error: e.message }); }
    session.catalog = new Map(products.map((p) => [p.handle, p]));
    const interests = interestStore.load(loadKeys());
    const holdout = inHoldout(key, holdoutPct);
    session.context = await buildContext(identity, { now: clock, page, ...ld, fitFacts: fitStore.load(loadKeys()), interests, products, holdout, device: session.device, opener, openerCard });
    session.dealsKnown = interests.some((i) => i.type === 'deals');
    for (const h of [page, identity.dmTarget?.handle]) if (h) session.seen.add(h);
    if (session.context.highlights.length) {
      appendLog('events.jsonl', { at: new Date().toISOString(), clock: new Date(clock).toISOString(), type: 'highlights', sessionId: session.id, customerRef: identity.customerRef, tier: identity.tier, holdout: session.context.holdout, items: session.context.highlights.map((h) => ({ kind: h.kind, handle: h.handle, from: h.from })) });
    }
  };
  // Shopper key for interests, or null (anonymous). Rows carry the session and turn so they join to turns.jsonl.
  const saveInterest = (i, extra = {}) => {
    // Shared devices and unproven emails keep only the short list (no carted or product items).
    const keys = session.saveKeys().filter((k) => !(k.startsWith('device:') && !DEVICE_INTEREST_TYPES.has(i.type)) && !(k.startsWith('pending:') && !PENDING_INTEREST_TYPES.has(i.type)));
    const row = { at: new Date().toISOString(), clock: new Date(clock).toISOString(), key: keys[0] ?? null, device: session.device?.key ?? null, sessionId: session.id, turn: session.turn, tier: session.identity.tier, source: session.identity.source, ...i, ...extra };
    session.interests.push({ ...row, savedTo: [...keys] });
    for (const k of keys) interestStore.save({ ...row, key: k });
    return keys.length > 0;
  };
  // Add to cart from a chat card (server.mjs /event). No model involved.
  session.recordCart = (handle, size) => {
    const p = session.catalog.get(handle);
    if (!p) return false;
    const v = size ? p.variants.find((x) => x.size === size) : null;
    return saveInterest({ type: 'carted', value: handle, size: v?.size ?? null, title: p.title, priceThen: v?.price ?? p.price, onSaleThen: p.onSale });
  };
  session.onUpgrade = setIdentity;
  const first = await resolveIdentity(session.signals, { now: clock });
  let openerCard = null;
  // Arrived from a DM link: the chat opens with a line that carries the DM over (agent/openers.mjs dmGreeting). The
  // agent is told it already said it, the same way as an opener bubble.
  if (!opener && signals.dmToken && first.dmTarget?.handle) {
    session.greeting = await dmGreetingFor(signals.dmToken, first, ld);
    const g = session.greeting;
    opener = g.text;
    if (g.item) openerCard = `With it, a product card for ${g.item.split(':')[0]}${g.item.includes(':') ? ` with ${g.item.split(':')[1]} preselected` : ''}, whose button adds it to the cart${g.code ? ` and applies ${g.code}` : ''}. If they say yes, point them to that button.`;
  }
  await setIdentity(first);

  session.send = async (text, { onText = () => {}, onStep = () => {} } = {}) => {
    session.turn++;
    session.orderCards = [];
    session.shownOrders = new Map();
    session.demoMail = null;
    session.lastUserText = text;
    const started = Date.now();
    session.messages.push({ role: 'user', content: [{ type: 'text', text }] });
    const toolCalls = [];
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    let replyText = '';
    let emitted = 0;
    let stop = null;
    let servedBy = model;
    const narrationDropped = []; // reasoning the model wrote before a tool call, kept out of the reply
    const dropped = []; // thinking blocks the API dropped; should be empty except right after a tier upgrade

    // Stream text to the caller but hold back the trailing hidden tags (HELD_TAGS).
    const emit = (final = false) => {
      const tag = HELD_TAGS.map((t) => replyText.indexOf(t.slice(0, -1))).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? -1;
      let end = tag >= 0 ? tag : replyText.length;
      if (!final && tag < 0) {
        const lt = replyText.lastIndexOf('<');
        const rest = replyText.slice(lt);
        if (lt >= emitted && HELD_TAGS.some((t) => t.startsWith(rest))) end = lt;
      }
      if (end > emitted) { onText(replyText.slice(emitted, end)); emitted = end; }
    };

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const tier = session.identity.tier;
      const roundStart = replyText.length;
      const stream = client.beta.messages.stream({
        model,
        max_tokens: 16000,
        // History must stay byte-identical or earlier thinking blocks are rejected. drop_block covers the one
        // deliberate change (tier upgrade swaps tools and shopper context): old reasoning is dropped, not a 400.
        thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
        output_config: { effort },
        // Server-side refusal fallback exists for Opus 5.5 and Sonnet 5.5, not Haiku 5.5.
        betas: [...(HAS_FALLBACK(model) ? ['server-side-fallback-2026-07-01'] : []), 'thinking-binding-controls-2026-08-01'],
        ...(HAS_FALLBACK(model) ? { fallbacks: 'default' } : {}),
        // Automatic breakpoint on the last block, so we never edit an earlier message to move a cache marker.
        cache_control: { type: 'ephemeral' },
        tools: toolsForTier(tier),
        system: [
          { type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } },
          { type: 'text', text: session.context.text },
        ],
        messages: session.messages,
      });
      stream.on('text', (d) => { replyText += d; emit(); });
      const msg = await stream.finalMessage();
      stop = msg.stop_reason;
      servedBy = msg.model;
      usage.input += msg.usage.input_tokens;
      usage.output += msg.usage.output_tokens;
      usage.cacheRead += msg.usage.cache_read_input_tokens ?? 0;
      usage.cacheWrite += msg.usage.cache_creation_input_tokens ?? 0;
      for (const t of msg.input_transformations ?? []) dropped.push(`${t.type}:${t.reason}@${t.path}`);
      session.messages.push({ role: 'assistant', content: msg.content });

      if (stop === 'pause_turn') continue;
      if (stop === 'refusal') {
        const sorry = "Sorry, I can't help with that here. I can pass this to our team if you'd like.";
        replyText += (replyText ? '\n\n' : '') + sorry;
        break;
      }
      if (stop === 'max_tokens') throw new Error('Reply hit max_tokens');
      const uses = msg.content.filter((b) => b.type === 'tool_use');
      if (stop !== 'tool_use' || !uses.length) break;

      // Text before a tool call may be the model reasoning about the shopper. Drop that from the reply (the widget swaps
      // in the final text when the turn ends). session.messages keeps it as sent, so history stays byte-identical.
      const before = replyText.slice(roundStart);
      const clean = stripNarration(before);
      if (clean !== before) {
        replyText = replyText.slice(0, roundStart) + clean;
        emitted = Math.min(emitted, replyText.length);
        narrationDropped.push(before.trim().slice(0, 200));
      }

      // Tell the widget what's happening, in plain words (agent/steps.mjs).
      try { onStep(stepLabels(uses)); } catch {}
      // Run this round's tools in parallel; return every result in one user message.
      const results = await Promise.all(uses.map(async (u) => {
        let out, isError = false;
        try { out = await runTool(u.name, u.input, session); } catch (e) { out = { error: e.message }; isError = true; }
        for (const h of HANDLES_IN(JSON.stringify(out))) session.seen.add(h);
        toolCalls.push({ name: u.name, input: u.input, error: isError || !!out?.error });
        return { type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out), ...(isError ? { is_error: true } : {}) };
      }));
      session.messages.push({ role: 'user', content: results });
      try { onStep([AFTER_TOOLS]); } catch {}
      if (replyText && !/\s$/.test(replyText)) { replyText += '\n\n'; }
    }

    emit(true);
    const { text: withoutOwns, competitors, dropped: competitorsDropped } = extractCompetitors(replyText.trim(), text);
    const { text: withoutWants, interests, dropped: interestsDropped } = extractInterests(withoutOwns, { userText: text, catalog: session.catalog, seen: session.seen });
    const interestsSaved = interests.map((i) => saveInterest(i)).filter(Boolean).length;
    if (interests.some((i) => i.type === 'deals')) session.dealsKnown = true;
    const { text: withoutProducts, products, notes: productNotes } = extractProducts(withoutWants);
    const { text: withoutChoices, choices } = extractChoices(withoutProducts);
    const used = extractContextUsed(withoutChoices, session.context.injected);
    const offers = auditOffers({ reply: used.text, userText: text, codes: STORE_CODES, dealsKnown: session.dealsKnown, cardHandles: products.map((p) => p.split(':')[0]), catalog: session.catalog });
    const highlightIds = session.context.injected.filter((x) => x.kind === 'highlight');
    const record = {
      at: new Date().toISOString(),
      clock: new Date(clock).toISOString(),
      sessionId: session.id,
      turn: session.turn,
      model, servedBy, effort, stop,
      identity: { source: session.identity.source, tier: session.identity.tier, via: session.identity.via, customerRef: session.identity.customerRef },
      device: session.device ? (session.device.remembered ? 'remembered' : 'available') : null,
      vh: session.vh ?? null,
      // Mentioned remembering on this device (metrics only; devices are remembered automatically since Nov 30).
      rememberOffered: session.identity.tier === 'anonymous' && session.device?.remembered === false && /\bremember\b/i.test(used.text),
      injected: session.context.injected.map((x) => x.id),
      used: used.used.map((x) => x.id),
      contextUsed: used.contextUsed,
      fitFactsLoaded: session.context.injected.filter((x) => String(x.ref).startsWith('fit:')).map((x) => x.id),
      toolCalls: toolCalls.map((t) => t.name),
      narrationDropped,
      products,
      productNotes,
      // Items changed this turn; otherwise the items of the order verified or looked up this turn (agent/tools.mjs showOrder).
      orderCards: session.orderCards.length ? session.orderCards : [...session.shownOrders.values()][0] ?? [],
      choices,
      competitors,
      competitorsDropped,
      interests: interests.map(({ type, value, size }) => ({ type, value, size })),
      interestsSaved,
      interestsDropped,
      highlightsShown: highlightIds.map((x) => x.ref),
      highlightsUsed: used.used.filter((x) => x.kind === 'highlight').map((x) => x.ref),
      holdout: session.context.holdout,
      dealAsk: offers.asked,
      offersMentioned: offers.mentioned,
      offerFlags: offers.flags,
      userText: redactCodes(redactEmails(text)), // typed emails never reach the logs; only their hash is kept (agent/pending.mjs)
      replyText: redactEmails(used.text), // what the shopper saw, so every question has its answer (agent/history.mjs)
      thinkingDropped: dropped,
      usage,
      ms: Date.now() - started,
    };
    appendLog('turns.jsonl', record);
    for (const f of offers.flags) appendLog('events.jsonl', { at: record.at, clock: record.clock, type: 'offer_flag', sessionId: session.id, turn: session.turn, tier: record.identity.tier, ...f });
    for (const c of competitors) appendLog('competitors.jsonl', { at: record.at, clock: record.clock, sessionId: session.id, turn: session.turn, ...c, customerRef: record.identity.customerRef, tier: record.identity.tier, source: record.identity.source, page, quote: redactEmails(text).slice(0, 500) });
    // demoMail: the code for a demo customer's simulated email (agent/mailer.mjs isDemoInbox). Kept out of record, so never logged.
    return { text: used.text, ...record, toolCallsDetail: toolCalls, demoMail: session.demoMail };
  };

  return session;
}

// ---------- CLI ----------
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opt = (n) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : undefined);
  let signals = {}, page = opt('page') ?? null, firstPrompt = null;

  if (opt('eval')) {
    const { prompts } = JSON.parse(readFileSync('eval/prompts.json', 'utf8'));
    const orders = JSON.parse(readFileSync('brands/badbirdie/synthetic/orders.json', 'utf8'));
    const p = prompts.find((x) => x.id === opt('eval'));
    if (!p) throw new Error(`No eval prompt ${opt('eval')}`);
    signals = signalsFromEval(p.identity);
    page = p.page ?? null;
    firstPrompt = p.prompt.replace(/\{\{order:([\w-]+)\}\}/g, (_, r) => orders.find((o) => o.ref === r).name);
  }
  if (opt('signed-in')) signals.shopifyCustomerId = signalsFromEval({ signedIn: opt('signed-in') }).shopifyCustomerId;
  if (opt('dm')) signals.dmToken = opt('dm');
  if (opt('igsid')) signals.igsid = opt('igsid');
  if (opt('klaviyo')) signals.klaviyoEmail = opt('klaviyo');

  const s = await createSession({ signals, page, now: opt('clock') ?? EVAL_CLOCK, model: opt('model') ?? DEFAULT_MODEL, effort: opt('effort') ?? 'low' });
  const id = s.identity;
  console.error(`[${id.tier} via ${id.via}, source ${id.source}${id.customerRef ? `, ${id.customerRef}` : ''}${page ? `, page ${page}` : ''}] clock ${new Date(s.now).toISOString()}`);
  if (args.includes('--show-context')) console.error(s.context.text);

  const turn = async (text) => {
    process.stdout.write('\nagent> ');
    const r = await s.send(text, { onText: (d) => process.stdout.write(d) });
    console.error(`\n  [${r.toolCalls.join(', ') || 'no tools'} | used ${r.used.join(' ') || 'none'} | ${r.ms} ms | in ${r.usage.input} cached ${r.usage.cacheRead} out ${r.usage.output}${r.servedBy !== r.model ? ` | served by ${r.servedBy}` : ''}]`);
    if (s.identity.tier !== id.tier) console.error(`  [tier now ${s.identity.tier}]`);
    if (r.thinkingDropped.length) console.error(`  [thinking dropped: ${r.thinkingDropped.join(', ')}]`);
  };

  if (firstPrompt) {
    console.log(`you> ${firstPrompt}`);
    await turn(firstPrompt);
    if (args.includes('--once')) process.exit(0);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  for (;;) {
    const line = (await rl.question('\nyou> ')).trim();
    if (!line || line === 'exit') break;
    await turn(line);
  }
  rl.close();
}

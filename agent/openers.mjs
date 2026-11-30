// Openers (plan step 11c): the one line the widget shows beside the launcher before the shopper opens the chat.
// Plain code, no model call, so it adds no latency or cost. Shown as a small bubble, never by opening the panel.
//
// pickOpener(input) -> { kind, text, chips } | null. Rules, first match wins:
//   saved_size   product or full tier, or a remembered device: a size they gave Siena maps to this product.
//   fit_history  product or full tier with fit notes from past conversations (no size computed here).
//   highlight    product or full tier: their size in this product is back, or it dropped in price since they wanted it.
//   runs_small / runs_large   this product's fit note moves the size (Tour Skort runs small).
//   size_help    any other product with sizes.
//   null         not a product page, or a product without sizes (hats, balls).
// Never a name, an order, or anything an anonymous shopper hasn't chosen to have remembered.
//
// openerFor(...) loads the inputs and applies the holdout. The brand's openerHoldoutPct (agent/settings.mjs, default 0) of devices, sticky
// by device id, get the opener worked out and logged but not shown, so chat opens and add to cart can be compared.
import { createHash } from 'node:crypto';
import { mapSize, productCategory, loadSizeMap } from './sizing.mjs';
import { matchHighlights } from './interests.mjs';
import { fitKey } from './fit-facts.mjs';
import { deviceKey, DEVICE_ID } from './device.mjs';

export const OPENER_HOLDOUT_PCT = Number(process.env.SIENA_OPENER_HOLDOUT_PCT ?? 0);

// Size adjustment from the store's fit notes (same table map_size uses), for this product and department.
export function sizeAdjust(product, table = loadSizeMap()) {
  if (!product) return 0;
  const rule = (table.productAdjust ?? []).find((r) => new RegExp(r.match).test(product.handle));
  if (!rule) return 0;
  return rule.adjust.all ?? (product.dept ? rule.adjust[product.dept] ?? 0 : 0);
}

export function pickOpener({ identity, product, fitFacts = [], hasFitHistory = false, interests = [], deviceRemembered = false, table }) {
  if (!product) return null;
  const cat = productCategory(product);
  const known = identity?.tier === 'product' || identity?.tier === 'full';
  const personal = known || deviceRemembered;

  if (cat && personal) {
    const [category, catDept] = cat;
    const dept = product.dept ?? catDept;
    const f = [...fitFacts].reverse().find((x) => x.category === category && (!x.dept || !dept || x.dept === dept));
    if (f) {
      const r = mapSize({ brand: f.brand, category, dept, size: f.theirSize, fit: f.fit }, { product, ...(table ? { table } : {}) });
      if (r.match && r.size) {
        return { kind: 'saved_size', text: `Welcome back. From the sizes you've told us, I'd go ${r.size} in this one. Want me to check it's in stock?`, chips: [`Check ${r.size}`, 'Why that size?'] };
      }
    }
  }
  if (cat && known && hasFitHistory) {
    return { kind: 'fit_history', text: 'Welcome back. I have your fit notes from before, so I can pick your size in this one.', chips: ['What size should I get?'] };
  }
  if (known) {
    const h = matchHighlights(interests, [product]).find((x) => x.kind === 'back_in_stock' || x.kind === 'price_drop');
    if (h) return { kind: 'highlight', text: h.kind === 'back_in_stock' ? 'Good news: your size in this one is back in stock.' : 'Good news: this one costs less than when you last looked.', chips: ['Tell me more'] };
  }
  if (!cat) return null;
  const adj = sizeAdjust(product, table);
  if (adj > 0) return { kind: 'runs_small', text: "Heads up: this one runs small. Tell me your usual size and I'll pick yours.", chips: ["I'm usually S", "I'm usually M", "I'm usually L"] };
  if (adj < 0) return { kind: 'runs_large', text: "Heads up: this one runs big. Tell me your usual size and I'll pick yours.", chips: ["I'm usually S", "I'm usually M", "I'm usually L"] };
  return { kind: 'size_help', text: "Not sure on size? Tell me what you wear in another brand and I'll pick yours.", chips: ['What size should I get?'] };
}

// The chat's first line when the shopper arrives from a DM link (the widget opens the panel straight away, so this
// stands in for the default greeting). Plain code from the DM conversation the token came from: the campaign code and
// offer it sent, and whether we hold her fit notes. Never a name or an order: a forwarded link gets the same line.
// conversation: the DM conversation carrying the token (may be null); product: the link's product (may be null).
export function dmGreeting({ conversation = null, product = null, hasFitHistory = false } = {}) {
  const camp = conversation?.campaign ?? null;
  const sized = !!productCategory(product);
  const line = (product?.title ?? '').split(' - ')[0];
  const parts = ['Picking up from your DM.'];
  if (camp?.code) parts.push(`Your ${camp.code} code is ready to use at checkout${camp.offer ? ` (${camp.offer})` : ''}.`);
  if (sized && hasFitHistory) parts.push(`I have your fit notes, so I can pick your size in the ${line}.`);
  else if (line) parts.push(`Ask me anything about the ${line}.`);
  const chips = [sized ? 'What size should I get?' : product ? 'Tell me about this one' : null, product ? 'What goes with it?' : 'Help me find a gift', "Where's my order?"].filter(Boolean);
  return { kind: 'dm_carryover', text: parts.join(' '), chips };
}

export function openerHeldOut(deviceId, pct = OPENER_HOLDOUT_PCT) {
  if (!deviceId || !(pct > 0)) return false;
  return parseInt(createHash('sha256').update(`opener:${deviceId}`).digest('hex').slice(0, 8), 16) % 100 < pct;
}

// deps: resolveIdentity(signals, { now }), loadProduct(handle), fitStore, interestStore, deviceStore,
//       hasFitHistory(customerRef, now) -> boolean
// Returns { opener, held, kind } where opener is null when held out or nothing fits.
export async function openerFor({ signals, page, now, holdoutPct = OPENER_HOLDOUT_PCT }, deps) {
  if (!page || !DEVICE_ID.test(String(signals.deviceId ?? ''))) return { opener: null, held: false, kind: null };
  const identity = await deps.resolveIdentity(signals, { now });
  const product = await deps.loadProduct(page);
  const dKey = deviceKey(signals.deviceId);
  const deviceRemembered = !!deps.deviceStore?.has(dKey);
  const keys = [deviceRemembered ? dKey : null, fitKey(identity)].filter(Boolean);
  const o = pickOpener({
    identity, product,
    fitFacts: deps.fitStore?.load(keys) ?? [],
    interests: identity.tier === 'anonymous' ? [] : deps.interestStore?.load(keys) ?? [],
    hasFitHistory: identity.customerRef ? !!deps.hasFitHistory?.(identity.customerRef, now) : false,
    deviceRemembered,
  });
  if (!o) return { opener: null, held: false, kind: null, tier: identity.tier };
  const held = openerHeldOut(signals.deviceId, holdoutPct);
  return { opener: held ? null : o, held, kind: o.kind, tier: identity.tier };
}

// Builds the synthetic customer layer on the loaded Bad Birdie catalog.
// Usage: node generator/generate.mjs
// Output: brands/badbirdie/synthetic/*.json. Deterministic (seeded), so reruns match.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND_DIR, products, byHandle, line, isSale } from './catalog.mjs';
import { NOW, POLICY, DISCOUNTS, FIT_NOTES, STOCK_OVERRIDES, PAGES, BLACK_FRIDAY } from './store-config.mjs';
import { writeSizeMap } from './size-map.mjs';
import { HERO_CUSTOMERS, HERO_ORDERS, HERO_CONVERSATIONS, HERO_IDENTITY_LINKS, HERO_TOKENS } from './heroes.mjs';

const OUT = join(BRAND_DIR, 'synthetic');
const TARGET_CUSTOMERS = 110;
const TARGET_ORDERS = 168;
// Black Friday morning spike on top of the year: orders from midnight ET to just before the demo clock, most with BF25.
const BF_ORDERS = 24;
const START = Date.parse('2025-11-28T00:00:00Z');
const END = Date.parse('2026-11-26T23:00:00Z');

// Seeded RNG (mulberry32)
let s = 0x5e1a2026;
const rand = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rand() * a.length)];
const chance = (p) => rand() < p;
const weighted = (pairs) => { const tot = pairs.reduce((a, [, w]) => a + w, 0); let r = rand() * tot; for (const [v, w] of pairs) { if ((r -= w) <= 0) return v; } return pairs[0][0]; };
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const day = (isoStr) => isoStr.slice(0, 10);
const addDays = (isoStr, d) => iso(Date.parse(isoStr) + d * 864e5);
const money = (n) => Math.round(n * 100) / 100;

// ---------- Background customers ----------
const WOMEN = ['Ava', 'Olivia', 'Sophia', 'Grace', 'Chloe', 'Lily', 'Hannah', 'Zoe', 'Natalie', 'Leah', 'Audrey', 'Claire', 'Jenna', 'Megan', 'Rachel', 'Tessa', 'Kendall', 'Brooke', 'Paige', 'Morgan', 'Alexis', 'Nina', 'Dana', 'Carmen', 'Simone', 'Aisha', 'Mei', 'Rosa', 'Kayla', 'Lauren', 'Jordan', 'Sierra', 'Quinn', 'Harper', 'Riley', 'Camille', 'Imani', 'Lucia', 'Erin', 'Molly'];
const MEN = ['James', 'Ethan', 'Noah', 'Liam', 'Mason', 'Logan', 'Lucas', 'Jack', 'Owen', 'Caleb', 'Ryan', 'Tyler', 'Drew', 'Connor', 'Grant', 'Wes', 'Brett', 'Chase', 'Cole', 'Derek', 'Andre', 'Rafael', 'Kenji', 'Omar', 'Darius', 'Hector', 'Ben', 'Nate', 'Trevor', 'Austin', 'Blake', 'Colin', 'Evan', 'Garrett', 'Hunter', 'Isaac', 'Jared', 'Kyle', 'Miles', 'Reid'];
const LAST = ['Anderson', 'Brooks', 'Carter', 'Diaz', 'Ellis', 'Foster', 'Garcia', 'Hayes', 'Ingram', 'Jensen', 'Kim', 'Lopez', 'Morales', 'Nguyen', 'Ortiz', 'Patel', 'Quinn', 'Reyes', 'Shah', 'Turner', 'Underwood', 'Vance', 'Walsh', 'Xu', 'Young', 'Zimmerman', 'Baker', 'Collins', 'Dawson', 'Fischer', 'Gordon', 'Hughes', 'Iverson', 'Kaplan', 'Lambert', 'Murphy', 'Nash', 'Owens', 'Price', 'Russo', 'Stone', 'Tran', 'Wright', 'Mendez', 'Sato', 'Holt', 'Barrett', 'Cruz'];
// Real city / state / ZIP so Shopify address validation passes. Golf-heavy metros.
const CITIES = [
  ['Scottsdale', 'AZ', '85251'], ['Phoenix', 'AZ', '85018'], ['Austin', 'TX', '78731'], ['Dallas', 'TX', '75205'], ['Houston', 'TX', '77005'],
  ['San Diego', 'CA', '92037'], ['Los Angeles', 'CA', '90049'], ['Palm Desert', 'CA', '92260'], ['San Francisco', 'CA', '94123'],
  ['Charlotte', 'NC', '28207'], ['Raleigh', 'NC', '27608'], ['Atlanta', 'GA', '30305'], ['Nashville', 'TN', '37215'], ['Denver', 'CO', '80209'],
  ['Chicago', 'IL', '60614'], ['Naperville', 'IL', '60540'], ['Minneapolis', 'MN', '55410'], ['Columbus', 'OH', '43215'], ['Boston', 'MA', '02116'],
  ['New York', 'NY', '10023'], ['Hoboken', 'NJ', '07030'], ['Philadelphia', 'PA', '19103'], ['Miami', 'FL', '33133'], ['Tampa', 'FL', '33606'],
  ['Jacksonville', 'FL', '32207'], ['Orlando', 'FL', '32803'], ['Charleston', 'SC', '29401'], ['Myrtle Beach', 'SC', '29577'], ['Seattle', 'WA', '98109'],
  ['Portland', 'OR', '97210'], ['Salt Lake City', 'UT', '84105'], ['Las Vegas', 'NV', '89135'], ['Kansas City', 'MO', '64113'], ['Louisville', 'KY', '40205'],
];
const STREETS = ['Oak St', 'Fairway Dr', 'Maple Ave', 'Club House Rd', 'Pine Ln', 'Augusta Way', 'Lakeview Dr', 'Elm St', 'Birch Ct', 'Links Blvd', 'Cedar Ave', 'Highland Rd'];

const TOPS_M = ['S', 'M', 'L', 'XL', 'XXL'];
const TOPS_W = ['XS', 'S', 'M', 'L', 'XL'];
const WAIST = ['30', '32', '34', '36', '38'];

const customers = HERO_CUSTOMERS.map((c) => ({ ...c, hero: true }));
const used = new Set(customers.map((c) => c.email));
while (customers.length < TARGET_CUSTOMERS) {
  const dept = chance(0.55) ? 'men' : 'women';
  const firstName = pick(dept === 'men' ? MEN : WOMEN);
  const lastName = pick(LAST);
  let email = `${firstName}.${lastName}`.toLowerCase() + '@example.com';
  for (let n = 2; used.has(email); n++) email = `${firstName}.${lastName}${n}`.toLowerCase() + '@example.com';
  used.add(email);
  const [city, provinceCode, zip] = pick(CITIES);
  const top = pick(dept === 'men' ? TOPS_M : TOPS_W);
  customers.push({
    ref: `c${String(customers.length + 1).padStart(3, '0')}`,
    firstName, lastName, email, dept,
    address: { address1: `${100 + Math.floor(rand() * 9800)} ${pick(STREETS)}`, city, provinceCode, zip },
    sizes: dept === 'men'
      ? { top, waist: pick(WAIST), inseam: pick(['30"', '32"', '32"', '34"']), glove: pick(['M', 'M/L', 'L', 'XL']) }
      : { top, skort: top, pant: [pick(['27"', '29"']), top] },
    tags: [], acceptsMarketing: chance(0.62), klaviyo: chance(0.7),
  });
}

// ---------- Background orders ----------
// Golf season weighting by month (0 = Jan).
const MONTH_W = [0.5, 0.7, 1.2, 1.5, 1.5, 1.4, 1.0, 0.9, 1.0, 1.0, 1.4, 1.6];
function randomDate() {
  for (;;) {
    const ms = START + rand() * (END - START);
    const d = new Date(ms);
    if (rand() < MONTH_W[d.getUTCMonth()] / 1.6) { d.setUTCHours(13 + Math.floor(rand() * 11), Math.floor(rand() * 60), 0, 0); return iso(d.getTime()); }
  }
}
const HERO_HANDLES = new Set(['velocity-hoodie-frostbite-black', 'tour-skort-lush-out']);
const pool = (dept) => products.filter((p) => {
  if (HERO_HANDLES.has(p.handle)) return false;
  const t = p.productType;
  if (dept === 'men') return /^Men's|^Hoodie|^Hat|^Headcover|^Socks|^Golf Glove|^Towel/.test(t);
  return /^Women's|^Hoodie|^Hat|^Socks|^Towel|^Youth/.test(t);
});
const POOLS = { men: pool('men'), women: pool('women') };

function variantFor(p, c) {
  const opts = p.options;
  const pickVal = (name, values) => {
    if (values.length === 1) return values[0];
    if (name === 'Inseam') return values.includes(c.sizes.inseam) ? c.sizes.inseam : c.sizes.pant?.[0] && values.includes(c.sizes.pant[0]) ? c.sizes.pant[0] : values[0];
    if (/^(30|32|34|36|38)$/.test(values[0])) return values.includes(c.sizes.waist) ? c.sizes.waist : pick(values);
    if (p.productType === 'Golf Glove') return values.includes(c.sizes.glove) ? c.sizes.glove : 'M';
    if (p.productType === 'Socks') return ['L', 'XL', 'XXL'].includes(c.sizes.top) ? 'L/XL' : 'S/M';
    if (p.productType.startsWith('Youth')) return pick(values);
    if (p.productType === 'Hoodie' && c.dept === 'women') { const i = TOPS_M.indexOf(c.sizes.top); return values.includes(c.sizes.top) ? c.sizes.top : values[Math.max(0, i)]; }
    return values.includes(c.sizes.top) ? c.sizes.top : pick(values);
  };
  const values = opts.map((name, i) => [...new Set(p.variants.map((v) => v.options[i]))]);
  return opts.map((name, i) => pickVal(name, values[i]));
}

const heroCount = HERO_ORDERS.length;
const bgCustomers = customers.filter((c) => !c.hero);
// Power law: some customers buy often, ~10% never order.
const buyerWeights = bgCustomers.map((c, i) => [c, i < 8 ? 6 : i < 30 ? 2.2 : i < 95 ? 1 : 0]);
const bgOrders = [];
const firstOrderSeen = new Set();
const firstPass = bgCustomers.slice(0, 95);
while (bgOrders.length < TARGET_ORDERS - heroCount) {
  const c = firstPass.length ? firstPass.shift() : weighted(buyerWeights);
  const processedAt = randomDate();
  const n = weighted([[1, 0.55], [2, 0.32], [3, 0.13]]);
  const lines = [];
  for (let k = 0; k < n; k++) {
    const p = pick(POOLS[c.dept]);
    if (lines.some((l) => l.handle === p.handle)) continue;
    try { lines.push(line(p.handle, variantFor(p, c), day(processedAt), p.productType === 'Socks' && chance(0.3) ? 2 : 1)); } catch { /* skip odd variant */ }
  }
  if (!lines.length) continue;
  bgOrders.push({ ref: `o${String(bgOrders.length + 1).padStart(3, '0')}`, customerRef: c.ref, processedAt, lines, bg: true });
}
// Black Friday: 5:00 to 18:45 UTC on Nov 27 (midnight to 1:45 pm ET), peaking mid-morning ET.
const BF_START = Date.parse(`${BLACK_FRIDAY.from}T05:00:00Z`);
const BF_SPAN = Date.parse(NOW) - 15 * 60e3 - BF_START;
for (let made = 0; made < BF_ORDERS;) {
  const c = weighted(buyerWeights);
  const processedAt = iso(BF_START + Math.floor(((rand() + rand()) / 2) * BF_SPAN / 60e3) * 60e3);
  const n = weighted([[1, 0.45], [2, 0.38], [3, 0.17]]);
  const lines = [];
  for (let k = 0; k < n; k++) {
    const p = pick(POOLS[c.dept]);
    if (lines.some((l) => l.handle === p.handle)) continue;
    try { lines.push(line(p.handle, variantFor(p, c), day(processedAt), 1)); } catch { /* skip odd variant */ }
  }
  if (!lines.length) continue;
  made++;
  bgOrders.push({ ref: `bf${String(made).padStart(2, '0')}`, customerRef: c.ref, processedAt, lines, bg: true, discountCode: chance(0.7) ? BLACK_FRIDAY.code : undefined, tags: ['black-friday'] });
}

// ---------- Build all orders with totals, shipping, fulfillment ----------
const custByRef = Object.fromEntries(customers.map((c) => [c.ref, c]));
const CARRIERS = ['UPS', 'USPS', 'FedEx'];
const tracking = (carrier) => carrier === 'UPS' ? `1Z${Math.floor(rand() * 1e8).toString(36).toUpperCase().padStart(6, 'X')}0${Math.floor(1e9 + rand() * 9e9)}`
  : carrier === 'USPS' ? `9400${Math.floor(1e11 + rand() * 9e11)}${Math.floor(1e9 + rand() * 9e9)}` : `${Math.floor(1e11 + rand() * 9e11)}`;

function build(o) {
  const c = custByRef[o.customerRef];
  const date = day(o.processedAt);
  const lines = o.bg ? o.lines : o.lines.map(([h, opts, q]) => line(h, opts, date, q));
  if (o.exchangeFor) lines.forEach((l) => { l.price = 0; });
  const subtotal = money(lines.reduce((a, l) => a + l.price * l.quantity, 0));

  let discount = null;
  let code = o.discountCode;
  if (!code && o.bg && !firstOrderSeen.has(c.ref) && chance(0.22)) code = 'WELCOME10';
  firstOrderSeen.add(c.ref);
  if (code) {
    const pct = DISCOUNTS.find((d) => d.code === code).percentage;
    const eligible = lines.filter((l) => !l.finalSale);
    // TEAM15 discounts at most 10 units per style (handle) per order.
    const left = {};
    const base = eligible.reduce((a, l) => {
      const cap = code === 'TEAM15' ? (left[l.handle] ??= 10) : Infinity;
      const q = Math.min(l.quantity, cap);
      if (code === 'TEAM15') left[l.handle] -= q;
      return a + l.price * q;
    }, 0);
    if (base > 0) discount = { code, percentage: pct, amount: money(base * pct / 100) };
  }
  const afterDiscount = money(subtotal - (discount?.amount || 0));
  let shipping;
  if (o.exchangeFor) shipping = { ...POLICY.freeShipping };
  else if (o.shipping === 'express' || (o.bg && chance(0.08))) shipping = { ...POLICY.expressShipping };
  else shipping = afterDiscount >= POLICY.freeShippingThreshold ? { ...POLICY.freeShipping } : { ...POLICY.standardShipping };
  const total = money(afterDiscount + shipping.price);

  // Fulfillment: by age relative to NOW unless the hero sets it.
  const ageDays = (Date.parse(NOW) - Date.parse(o.processedAt)) / 864e5;
  let fulfillment = o.fulfillment ? { ...o.fulfillment } : null;
  const held = (o.tags || []).includes('backorder-hold') || (o.tags || []).includes('gift');
  if (!fulfillment && !held && (o.delivered || ageDays > 1.5)) {
    const carrier = pick(CARRIERS);
    const shippedAt = addDays(o.processedAt, ageDays > 1 ? 1 : 0.3);
    const delivered = o.delivered || ageDays > 6;
    fulfillment = {
      shipmentStatus: delivered ? 'DELIVERED' : 'IN_TRANSIT', carrier, tracking: tracking(carrier), shippedAt,
      ...(delivered ? { deliveredAt: o.deliveredAt || addDays(shippedAt, shipping.code === 'EXPRESS' ? 2 : 4) } : { eta: day(addDays(shippedAt, shipping.code === 'EXPRESS' ? 2 : 5)) }),
    };
  }
  if (fulfillment && !fulfillment.tracking) fulfillment.tracking = tracking(fulfillment.carrier);

  return {
    ref: o.ref, customerRef: c.ref, email: c.email, processedAt: o.processedAt, lines, subtotal, discount, shipping, total,
    fulfillment, shippingAddress: o.shippingAddress || { firstName: c.firstName, lastName: c.lastName, ...c.address },
    attributes: o.attributes || [], tags: [...(o.tags || []), ...(o.exchangeFor ? [`exchange-for:${o.exchangeFor}`] : [])],
    note: o.note || null, refund: o.refund || null, hero: !o.bg,
  };
}

let orders = [...HERO_ORDERS, ...bgOrders].map(build);
// Shopify clamps a future processedAt to the time the order is created, and the dataset is loaded before Black
// Friday. Orders on or after Nov 27 carry the intended time in a hidden attribute that agent/shop.mjs reads first.
for (const o of orders) if (o.processedAt >= BLACK_FRIDAY.from) o.attributes.push({ key: 'siena_placed_at', value: o.processedAt });

// Background refunds: ~7% of delivered, non-final-sale orders. Fit is the main reason.
const REFUND_REASONS = ['Too small', 'Too big', 'Too small', 'Color not as expected', 'Changed my mind', 'Too big'];
for (const o of orders) {
  if (o.hero || o.refund || o.fulfillment?.shipmentStatus !== 'DELIVERED') continue;
  const l = o.lines.find((x) => !x.finalSale && x.productType !== 'Socks');
  if (l && chance(0.07)) o.refund = { at: addDays(o.fulfillment.deliveredAt, 5 + Math.floor(rand() * 12)), lines: [[l.handle, 1]], reason: pick(REFUND_REASONS), sku: l.sku };
}
for (const o of orders) if (o.refund) o.refund.lines = o.refund.lines.map(([h, q]) => ({ sku: o.lines.find((l) => l.handle === h).sku, quantity: q }));

// Names in date order, starting at #1001, so order numbers read like a real store.
orders.sort((a, b) => a.processedAt.localeCompare(b.processedAt));
orders.forEach((o, i) => { o.name = `#${1001 + i}`; });
const orderByRef = Object.fromEntries(orders.map((o) => [o.ref, o]));

// ---------- Identity links, tokens, conversations ----------
const identityLinks = [...HERO_IDENTITY_LINKS];
const tokens = [...HERO_TOKENS];
const conversations = HERO_CONVERSATIONS.map((cv) => ({ ...cv, orderName: cv.orderRef ? orderByRef[cv.orderRef].name : null }));

const HANDLE_BITS = ['golf', 'swings', 'fairway', 'birdie', 'links', 'tee', 'putts', 'hacker', 'club', 'gram'];
let igSeq = 1000;
const nextIgsid = () => `1784140000000${igSeq++}`;
const linkedPool = bgCustomers.filter(() => chance(0.45));
// ~50 links total, ~40% unresolved.
while (identityLinks.length < 50) {
  const unresolved = identityLinks.length % 5 < 2;
  const c = unresolved ? null : linkedPool.shift() || pick(bgCustomers);
  const igsid = nextIgsid();
  const igHandle = c ? `${c.firstName.toLowerCase()}${pick(['.', '_', ''])}${pick(HANDLE_BITS)}` : `${pick([...WOMEN, ...MEN]).toLowerCase()}${pick(['.', '_'])}${pick(HANDLE_BITS)}${Math.floor(rand() * 90 + 10)}`;
  let method = null; let evidence = 'No token, email or order match yet';
  if (c) {
    method = weighted([['dm_token_order', 0.45], ['email_in_dm', 0.35], ['support_merge', 0.2]]);
    evidence = method === 'email_in_dm' ? 'Shared order email in DM' : method === 'support_merge' ? 'Agent merged DM thread with email ticket' : 'Token on order';
    if (method === 'dm_token_order') {
      const o = orders.find((x) => x.customerRef === c.ref && !x.hero && !x.attributes.length);
      if (o) {
        const tok = `dmt_${Math.floor(rand() * 36 ** 6).toString(36).padStart(6, '0')}${igSeq}`;
        o.attributes.push({ key: 'siena_dm_token', value: tok });
        tokens.push({ token: tok, igsid, issuedAt: addDays(o.processedAt, -1), expiresAt: addDays(o.processedAt, 6), target: { type: 'product', handle: o.lines[0].handle }, shortUrl: `badbirdie.link/p/${tok.slice(4, 8)}`, redeemedAt: addDays(o.processedAt, -0.01), orderRef: o.ref });
        evidence = `Token ${tok} on order ${o.ref}`;
      } else { method = 'email_in_dm'; evidence = 'Shared order email in DM'; }
    }
  }
  identityLinks.push({ igsid, igHandle, customerRef: c?.ref || null, status: c ? 'linked' : 'unresolved', method, linkedAt: c ? randomDate() : null, confidence: c ? (method === 'support_merge' ? 0.9 : method === 'email_in_dm' ? 0.95 : 1.0) : null, evidence });
}

// Background conversations from templates. Each logs product questions for reporting.
const TEMPLATES = {
  wismo: (c, o) => ({ channel: pick(['email', 'chat']), topic: 'order_status', orderRef: o.ref, createdAt: addDays(o.processedAt, 3),
    messages: [['customer', `Hi, any update on order ${o.name}?`], ['agent', `It shipped with ${o.fulfillment.carrier}, tracking ${o.fulfillment.tracking}. ${o.fulfillment.shipmentStatus === 'DELIVERED' ? `It was delivered on ${day(o.fulfillment.deliveredAt)}.` : `It should arrive by ${o.fulfillment.eta}.`}`]] }),
  fit_pre: (c, p) => ({ channel: pick(['chat', 'ig_dm']), topic: 'product_question', createdAt: randomDate(),
    messages: [['customer', `How does the ${p.title} fit? I'm usually a ${c.sizes.top}.`], ['agent', `${FIT_NOTES.find((f) => f.match.test(p.handle))?.note || 'True to size.'} I'd go with your usual ${c.sizes.top}.`]],
    productQuestions: [{ handle: p.handle, question: `How does the ${p.title} fit?`, category: 'fit' }] }),
  refund: (c, o) => ({ channel: 'email', topic: 'return', orderRef: o.ref, createdAt: addDays(o.refund.at, -2),
    messages: [['customer', `I need to return the ${o.lines.find((l) => l.sku === o.refund.lines[0].sku).title}. ${o.refund.reason}.`], ['agent', `No problem. It's within 30 days, so here's your return label. ${/small|big/i.test(o.refund.reason) ? 'Want me to set up an exchange for a different size instead? Exchanges are free.' : 'Your refund goes out once it arrives.'}`]],
    facts: /small|big/i.test(o.refund.reason) ? [{ type: 'fit', productLine: o.lines.find((l) => l.sku === o.refund.lines[0].sku).productType, note: `${o.refund.reason} in ${o.lines.find((l) => l.sku === o.refund.lines[0].sku).variantTitle}` }] : [] }),
  care: (c, p) => ({ channel: pick(['chat', 'email', 'ig_dm']), topic: 'product_question', createdAt: randomDate(),
    messages: [['customer', `Can the ${p.title} go in the dryer?`], ['agent', 'Wash cold and hang dry to keep the fit and print. A low tumble now and then is fine.']],
    productQuestions: [{ handle: p.handle, question: 'Can it go in the dryer?', category: 'care' }] }),
  code_sale: (c, p) => ({ channel: 'chat', topic: 'discount', createdAt: addDays('2026-10-01T15:00:00Z', Math.floor(rand() * 45)),
    messages: [['customer', `WELCOME10 isn't working on the ${p.title}?`], ['agent', 'Codes don\'t apply to sale items, and sale items are final sale. The sale price is already lower than the code would give you.']],
    productQuestions: [{ handle: p.handle, question: 'Why does WELCOME10 not work on this item?', category: 'discount' }] }),
  match: (c, p) => ({ channel: pick(['ig_dm', 'chat']), topic: 'product_question', createdAt: randomDate(),
    messages: [['customer', `What goes with the ${p.title}?`], ['agent', 'A solid Dark Navy or Brilliant White polo keeps it clean, and the Script Twill Dad Hat ties it together.']],
    productQuestions: [{ handle: p.handle, question: 'What does it pair with?', category: 'styling' }] }),
};
const delivered = orders.filter((o) => !o.hero && o.fulfillment);
const refunded = orders.filter((o) => !o.hero && o.refund);
let cvSeq = 1;
const addConv = (c, spec, extra = {}) => conversations.push({ id: `conv-${String(cvSeq++).padStart(3, '0')}`, customerRef: c?.ref || null, status: 'closed', handledBy: chance(0.82) ? 'ai' : 'ai_then_human', facts: [], productQuestions: [], ...spec, orderName: spec.orderRef ? orderByRef[spec.orderRef].name : null, ...extra });
for (const o of refunded) addConv(custByRef[o.customerRef], TEMPLATES.refund(custByRef[o.customerRef], o));
for (let i = 0; i < 9; i++) { const o = pick(delivered); addConv(custByRef[o.customerRef], TEMPLATES.wismo(custByRef[o.customerRef], o)); }
const saleProducts = products.filter((p) => isSale(p.handle));
for (let i = 0; i < 26; i++) {
  const kind = weighted([['fit_pre', 0.45], ['care', 0.2], ['code_sale', 0.15], ['match', 0.2]]);
  // Some product questions come from unresolved IG users: no customer.
  const anon = chance(0.25);
  const link = anon ? pick(identityLinks.filter((l) => l.status === 'unresolved' && l.igsid !== '17841400000000505')) : null;
  const c = anon ? { sizes: { top: pick(TOPS_W) } } : pick(customers.filter((x) => !x.hero));
  const p = kind === 'code_sale' ? pick(saleProducts) : pick(POOLS[c.dept || 'women']);
  const spec = TEMPLATES[kind](c, p);
  if (anon) { spec.channel = 'ig_dm'; addConv(null, spec, { igsid: link.igsid }); }
  else addConv(c, spec, spec.channel === 'ig_dm' ? { igsid: identityLinks.find((l) => l.customerRef === c.ref)?.igsid || null } : {});
}
for (const cv of conversations) cv.messages = cv.messages.map(([role, text], i) => ({ role, at: addDays(cv.createdAt, i * 0.01), text }));
conversations.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

// Klaviyo profiles: most customers plus popup-only signups. Used for the recognition-source split.
const klaviyo = customers.filter((c) => c.klaviyo).map((c) => ({ email: c.email, customerRef: c.ref, source: chance(0.6) ? 'checkout' : 'popup', subscribed: c.acceptsMarketing }));
for (let i = 0; i < 18; i++) klaviyo.push({ email: `${pick([...WOMEN, ...MEN]).toLowerCase()}.${pick(LAST).toLowerCase()}.popup${i}@example.com`, customerRef: null, source: 'popup', subscribed: true });

// ---------- Write ----------
const storeConfig = {
  now: NOW, policy: POLICY, discounts: DISCOUNTS, pages: PAGES,
  fitNotes: FIT_NOTES.map((f) => ({ match: f.match.source, note: f.note })),
  stockOverrides: STOCK_OVERRIDES,
  finalSaleHandles: saleProducts.map((p) => p.handle),
};
const strip = ({ story, klaviyo: _k, ...c }) => c;
mkdirSync(OUT, { recursive: true });
const write = (name, data) => writeFileSync(join(OUT, name), JSON.stringify(data, null, 2));
write('customers.json', customers.map(strip));
write('orders.json', orders);
write('conversations.json', conversations);
write('identity-links.json', identityLinks);
write('dm-tokens.json', tokens);
write('klaviyo-profiles.json', klaviyo);
write('store-config.json', storeConfig);
writeSizeMap(OUT); // illustrative cross-brand size table for map_size
write('heroes.json', HERO_CUSTOMERS.map((c) => ({ ref: c.ref, name: `${c.firstName} ${c.lastName}`, email: c.email, story: c.story, orders: orders.filter((o) => o.customerRef === c.ref).map((o) => `${o.name} (${o.ref})`) })));

// ---------- Checks ----------
const orphanSku = orders.flatMap((o) => o.lines).filter((l) => !l.variantId);
const buyers = new Set(orders.map((o) => o.customerRef));
const summary = {
  customers: customers.length, buyers: buyers.size, orders: orders.length, heroOrders: orders.filter((o) => o.hero).length,
  revenue: money(orders.reduce((a, o) => a + o.total, 0)),
  aov: money(orders.reduce((a, o) => a + o.total, 0) / orders.length),
  refunds: orders.filter((o) => o.refund).length,
  inTransit: orders.filter((o) => o.fulfillment?.shipmentStatus === 'IN_TRANSIT').length,
  unfulfilled: orders.filter((o) => !o.fulfillment).length,
  conversations: conversations.length,
  byChannel: conversations.reduce((a, c) => ({ ...a, [c.channel]: (a[c.channel] || 0) + 1 }), {}),
  identityLinks: identityLinks.length, unresolved: identityLinks.filter((l) => l.status === 'unresolved').length,
  dmTokenOrders: orders.filter((o) => o.attributes.some((a) => a.key === 'siena_dm_token')).length,
  klaviyoProfiles: klaviyo.length, orphanSku: orphanSku.length,
};
write('summary.json', summary);
console.log(summary);
console.table(HERO_CUSTOMERS.map((c) => ({ hero: c.ref, orders: orders.filter((o) => o.customerRef === c.ref).map((o) => o.name).join(' ') })));
if (orphanSku.length) process.exit(1);

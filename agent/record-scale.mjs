// A realistic-size background for Siena Record only (the agent of record). The committed fixtures
// (brands/badbirdie/synthetic) hold about 110 customers and 190 orders: enough for the Shopping Agent, the evals and
// the hero stories, too small to look like a brand. scaleRecord() adds a store-sized year around them, in memory and
// deterministic (seeded), so the record reads like a ~$1.3M brand while the heroes and every agent fixture stay as
// they are. Nothing here is written to disk, and nothing outside agent/record.mjs reads it.
//
// Scale is set to match the Shopping Agent report's demo traffic (about 44K visitors and $100K of orders in the four
// weeks to Black Friday), so the record and the report tell the same size of story.
//
// What it keeps true to the hero data and the findings it supports:
// - products, titles, prices and sizes come from the committed orders (no scraped catalog on the server)
// - four-season states buy in spring, warm states in the fall; November ramps into Black Friday
// - polos sell deep in XL and XXL; returns are mostly fit, heaviest on styles that run small
// - DM links carry tokens to the orders they started; Instagram accounts tie to customers by DM link, email or ticket
// Every ref starts with "s" (customers s0001, orders so00001, conversations sc-00001) so nothing collides.

const NOW = '2026-11-27T19:00:00Z';
const START = Date.parse('2025-12-01T05:00:00Z');
const END = Date.parse(NOW);
const BF_FROM = Date.parse('2026-11-27T05:00:00Z');

export function scaleRecord(base, { customers: N = 4300, seed = 0x51e7a } = {}) {
  let s = seed;
  const rand = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const chance = (p) => rand() < p;
  const weighted = (pairs) => { const tot = pairs.reduce((a, [, w]) => a + w, 0); let r = rand() * tot; for (const [v, w] of pairs) { if ((r -= w) <= 0) return v; } return pairs[0][0]; };
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const addDays = (t, d) => iso(Date.parse(t) + d * 864e5);
  const money = (n) => Math.round(n * 100) / 100;

  // ---------- Catalog from the committed orders ----------
  const P = new Map();
  for (const o of base.orders) for (const l of o.lines ?? []) {
    if (!l.handle || !l.price) continue;
    const p = P.get(l.handle) ?? { handle: l.handle, title: l.title, productType: l.productType ?? '', price: 0, finalSale: false, sizes: new Map() };
    p.price = Math.max(p.price, l.price); p.finalSale ||= !!l.finalSale;
    p.sizes.set(l.variantTitle, l.sku);
    P.set(l.handle, p);
  }
  const catalog = [...P.values()].map((p) => {
    const t = p.productType.toLowerCase();
    return { ...p, dept: /women/.test(t) ? 'women' : /men/.test(t) ? 'men' : 'any', kind: /polo/.test(t) ? 'polo' : /skort/.test(t) ? 'skort' : /quarter/.test(t) ? 'quarterzip' : /hoodie/.test(t) ? 'hoodie' : /pant|jogger/.test(t) ? 'pant' : /short/.test(t) ? 'short' : /hat|cap/.test(t) ? 'hat' : /sock/.test(t) ? 'sock' : 'other' };
  });
  // A few best sellers, a long tail (stable order by handle so the seed decides, not the file order).
  catalog.sort((a, b) => a.handle.localeCompare(b.handle));
  catalog.forEach((p) => { p.pop = 0.3 + rand() ** 2.2 * 3; if (p.kind === 'polo') p.pop *= 1.5; if (p.kind === 'hat') p.pop *= 1.3; });
  // Styles that run small: the committed fit notes, plus skorts and quarterzips.
  const notes = (base.config.fitNotes ?? []).map((n) => new RegExp(n.match));
  const runsSmall = (p) => notes.some((re) => re.test(p.handle)) || p.kind === 'skort' || p.kind === 'quarterzip';
  const pool = { men: catalog.filter((p) => p.dept !== 'women'), women: catalog.filter((p) => p.dept !== 'men') };
  const pickProduct = (dept) => weighted(pool[dept].map((p) => [p, p.pop]));

  // ---------- Customers ----------
  const WOMEN = ['Ava', 'Olivia', 'Sophia', 'Grace', 'Chloe', 'Lily', 'Hannah', 'Zoe', 'Natalie', 'Leah', 'Audrey', 'Claire', 'Jenna', 'Megan', 'Rachel', 'Tessa', 'Kendall', 'Brooke', 'Paige', 'Morgan', 'Alexis', 'Nina', 'Dana', 'Carmen', 'Simone', 'Aisha', 'Mei', 'Rosa', 'Kayla', 'Lauren', 'Jordan', 'Sierra', 'Quinn', 'Harper', 'Riley', 'Camille', 'Imani', 'Lucia', 'Erin', 'Molly', 'Elena', 'Priya', 'Jade', 'Maren', 'Talia', 'Bianca', 'Noor', 'Hailey', 'Kristen', 'Abby'];
  const MEN = ['James', 'Ethan', 'Noah', 'Liam', 'Mason', 'Logan', 'Lucas', 'Jack', 'Owen', 'Caleb', 'Ryan', 'Tyler', 'Drew', 'Connor', 'Grant', 'Wes', 'Brett', 'Chase', 'Cole', 'Derek', 'Andre', 'Rafael', 'Kenji', 'Omar', 'Darius', 'Hector', 'Ben', 'Nate', 'Trevor', 'Austin', 'Blake', 'Colin', 'Evan', 'Garrett', 'Hunter', 'Isaac', 'Jared', 'Kyle', 'Miles', 'Reid', 'Marcus', 'Sam', 'Theo', 'Victor', 'Dylan', 'Felix', 'Jonah', 'Luis', 'Sean', 'Tom'];
  const LAST = ['Anderson', 'Brooks', 'Carter', 'Diaz', 'Ellis', 'Foster', 'Garcia', 'Hayes', 'Ingram', 'Jensen', 'Kim', 'Lopez', 'Morales', 'Nguyen', 'Ortiz', 'Patel', 'Quinn', 'Reyes', 'Shah', 'Turner', 'Underwood', 'Vance', 'Walsh', 'Xu', 'Young', 'Zimmerman', 'Baker', 'Collins', 'Dawson', 'Fischer', 'Gordon', 'Hughes', 'Iverson', 'Kaplan', 'Lambert', 'Murphy', 'Nash', 'Owens', 'Price', 'Russo', 'Stone', 'Tran', 'Wright', 'Mendez', 'Sato', 'Holt', 'Barrett', 'Cruz', 'Bennett', 'Chen', 'Doyle', 'Flores', 'Grant', 'Harper', 'Keller', 'Lin', 'Moore', 'Novak', 'Park', 'Ramos', 'Silva', 'Torres', 'Webb'];
  // City, state, zip, weight. Warm states (golf all year) are about 45% of buyers.
  const CITIES = [
    ['Scottsdale', 'AZ', '85251', 5], ['Phoenix', 'AZ', '85018', 4], ['Tucson', 'AZ', '85718', 1.5], ['Austin', 'TX', '78731', 3], ['Dallas', 'TX', '75205', 4], ['Houston', 'TX', '77005', 3], ['San Antonio', 'TX', '78209', 1.5],
    ['San Diego', 'CA', '92037', 4], ['Los Angeles', 'CA', '90049', 4], ['Palm Desert', 'CA', '92260', 2], ['San Francisco', 'CA', '94123', 2], ['Newport Beach', 'CA', '92660', 2],
    ['Miami', 'FL', '33133', 2.5], ['Tampa', 'FL', '33606', 2.5], ['Jacksonville', 'FL', '32207', 1.5], ['Orlando', 'FL', '32803', 2], ['Naples', 'FL', '34102', 1.5], ['Atlanta', 'GA', '30305', 3.5], ['Savannah', 'GA', '31401', 1],
    ['Charleston', 'SC', '29401', 2.5], ['Myrtle Beach', 'SC', '29577', 1.5], ['Las Vegas', 'NV', '89135', 2],
    ['Charlotte', 'NC', '28207', 3], ['Raleigh', 'NC', '27608', 2], ['Nashville', 'TN', '37215', 2.5], ['Denver', 'CO', '80209', 3], ['Chicago', 'IL', '60614', 4.5], ['Naperville', 'IL', '60540', 1.5],
    ['Minneapolis', 'MN', '55410', 2], ['Columbus', 'OH', '43215', 2], ['Cleveland', 'OH', '44113', 1], ['Detroit', 'MI', '48226', 1.5], ['Boston', 'MA', '02116', 3], ['New York', 'NY', '10023', 4.5], ['Hoboken', 'NJ', '07030', 1.5],
    ['Philadelphia', 'PA', '19103', 2.5], ['Pittsburgh', 'PA', '15222', 1], ['Seattle', 'WA', '98109', 2.5], ['Portland', 'OR', '97210', 1.5], ['Salt Lake City', 'UT', '84105', 1.5], ['Kansas City', 'MO', '64113', 1.5],
    ['Louisville', 'KY', '40205', 1], ['Indianapolis', 'IN', '46220', 1], ['Washington', 'DC', '20007', 2], ['Baltimore', 'MD', '21202', 1], ['Richmond', 'VA', '23220', 1],
  ];
  const WARM = new Set(['AZ', 'CA', 'FL', 'GA', 'NV', 'SC', 'TX']);
  const STREETS = ['Oak St', 'Fairway Dr', 'Maple Ave', 'Club House Rd', 'Pine Ln', 'Augusta Way', 'Lakeview Dr', 'Elm St', 'Birch Ct', 'Links Blvd', 'Cedar Ave', 'Highland Rd'];
  const TOP_M = [['S', 0.07], ['M', 0.27], ['L', 0.16], ['XL', 0.29], ['XXL', 0.21]];
  const TOP_W = [['XS', 0.14], ['S', 0.32], ['M', 0.3], ['L', 0.16], ['XL', 0.08]];
  const used = new Set(base.customers.map((c) => `${c.firstName} ${c.lastName}`));
  const customers = [];
  for (let i = 1; i <= N; i++) {
    const dept = chance(0.58) ? 'men' : 'women';
    let first, last, tries = 0;
    do { first = pick(dept === 'men' ? MEN : WOMEN); last = pick(LAST); tries++; } while (used.has(`${first} ${last}`) && tries < 4);
    used.add(`${first} ${last}`);
    const [city, st, zip] = weighted(CITIES.map((c) => [c, c[3]]));
    const top = weighted(dept === 'men' ? TOP_M : TOP_W);
    customers.push({
      ref: `s${String(i).padStart(4, '0')}`, firstName: first, lastName: last, email: `${first}.${last}.${i}@example.com`.toLowerCase(), dept,
      address: { address1: `${100 + Math.floor(rand() * 9800)} ${pick(STREETS)}`, city, provinceCode: st, zip },
      sizes: dept === 'men' ? { top, pant: [pick(['30', '32', '34', '36', '38']), pick(['30', '32'])] } : { top, skort: top },
      tags: [], acceptsMarketing: chance(0.72), warm: WARM.has(st),
    });
  }

  // ---------- Orders ----------
  // Monthly weights (Dec..Nov) by climate. Four-season states buy in spring, warm states in the fall.
  const W_SEASONAL = [0.7, 0.35, 0.6, 1.5, 1.9, 1.7, 1.3, 0.9, 0.8, 0.7, 0.6, 1.3];
  const W_WARM = [0.8, 0.6, 0.9, 1.1, 1.0, 0.8, 0.6, 0.6, 0.9, 1.5, 1.7, 1.8];
  const monthOf = (ms) => (new Date(ms).getUTCMonth() + 1) % 12; // Dec = 0
  const randomDate = (warm) => {
    const w = warm ? W_WARM : W_SEASONAL;
    for (;;) {
      let ms = START + rand() * (END - START);
      // November ramps into Black Friday week.
      if (ms > Date.parse('2026-11-20T05:00:00Z') && chance(0.5)) ms = Date.parse('2026-11-20T05:00:00Z') + rand() * (BF_FROM - Date.parse('2026-11-20T05:00:00Z'));
      if (rand() < w[monthOf(ms)] / 1.9) { const d = new Date(ms); d.setUTCHours(13 + Math.floor(rand() * 11), Math.floor(rand() * 60), 0, 0); return Math.min(d.getTime(), END - 6e4); }
    }
  };
  // The shopper's own size. The committed orders only show a few sizes per product, so a sized product takes the
  // shopper's size even when it wasn't in them (sku built from a seen one); pants keep the waist / size form.
  const sizeFor = (p, c) => {
    const sizes = [...p.sizes.keys()];
    if (sizes.length <= 1 && !/^(XS|S|M|L|XL|XXL)$/.test(sizes[0] ?? '')) return sizes[0] ?? 'OS';
    const want = p.kind === 'skort' ? c.sizes.skort ?? c.sizes.top : c.sizes.top;
    const pant = sizes.find((z) => String(z).includes('/'));
    if (pant) return sizes.find((z) => String(z).endsWith(`/ ${want}`)) ?? `${String(pant).split('/')[0].trim()} / ${want}`;
    return want;
  };
  const skuFor = (p, size) => p.sizes.get(size) ?? `${String([...p.sizes.values()][0] ?? p.handle.slice(0, 10).toUpperCase()).replace(/-[^-]+$/, '')}-${String(size).replace(/[^A-Z0-9]/gi, '')}`;
  const orders = [];
  let seq = 0;
  const buyOnce = (c, ms, { bf = false, first = false } = {}) => {
    const n = weighted([[1, 0.62], [2, 0.28], [3, 0.1]]);
    const lines = [], seen = new Set();
    for (let k = 0; k < n; k++) {
      const p = pickProduct(c.dept);
      if (seen.has(p.handle)) continue;
      seen.add(p.handle);
      const size = sizeFor(p, c);
      lines.push({ handle: p.handle, title: p.title, variantTitle: size, sku: skuFor(p, size), productType: p.productType, quantity: chance(0.06) ? 2 : 1, price: p.price, finalSale: p.finalSale });
    }
    const subtotal = money(lines.reduce((a, l) => a + l.price * l.quantity, 0));
    const fullPrice = money(lines.filter((l) => !l.finalSale).reduce((a, l) => a + l.price * l.quantity, 0));
    const code = bf && fullPrice && chance(0.8) ? ['BF25', 25] : first && chance(0.22) ? ['WELCOME10', 10] : null;
    const discount = code ? { code: code[0], percentage: code[1], amount: money((fullPrice * code[1]) / 100) } : null;
    const shipping = subtotal >= 100 ? { title: 'Free Standard (3-6 business days)', code: 'FREE', price: 0 } : { title: 'Standard (3-6 business days)', code: 'STANDARD', price: 8 };
    const at = iso(ms), daysOld = (END - ms) / 864e5;
    const fulfillment = daysOld < 0.5 ? null : { shipmentStatus: daysOld < 4 ? 'IN_TRANSIT' : 'DELIVERED', carrier: pick(['UPS', 'USPS', 'FedEx']), tracking: String(Math.floor(1e11 + rand() * 9e11)), shippedAt: addDays(at, 1), deliveredAt: daysOld < 4 ? null : addDays(at, 3 + Math.floor(rand() * 3)) };
    const o = { ref: `so${String(++seq).padStart(5, '0')}`, customerRef: c.ref, email: c.email, processedAt: at, lines, subtotal, discount, shipping, total: money(subtotal - (discount?.amount ?? 0) + shipping.price), fulfillment, shippingAddress: { firstName: c.firstName, lastName: c.lastName, address1: c.address.address1, city: c.address.city, provinceCode: c.address.provinceCode, zip: c.address.zip }, attributes: [], tags: [], note: null, refund: null, hero: false };
    orders.push(o);
    return o;
  };
  for (const c of customers) {
    // About 1 in 3 buyers come back; a few buy many times. About 8% never bought (Klaviyo signups, DMs).
    if (chance(0.08)) continue;
    const times = 1 + (chance(0.36) ? 1 + Math.floor(-Math.log(1 - rand()) * 1.3) : 0);
    const dates = Array.from({ length: Math.min(times, 9) }, () => randomDate(c.warm)).sort((a, b) => a - b);
    dates.forEach((ms, i) => buyOnce(c, ms, { first: i === 0 }));
  }
  // Black Friday until 2 pm ET: a spike of new and returning buyers.
  const buyers = customers.filter(() => chance(0.055));
  for (const c of buyers) buyOnce(c, BF_FROM + 6 * 3600e3 + rand() * (END - BF_FROM - 6.2 * 3600e3), { bf: true });
  orders.sort((a, b) => a.processedAt.localeCompare(b.processedAt));
  orders.forEach((o, i) => { o.name = `#${10001 + i}`; });

  // Returns: about 6.5% of delivered orders, mostly fit, more on styles that run small.
  for (const o of orders) {
    if (o.fulfillment?.shipmentStatus !== 'DELIVERED') continue;
    const l = o.lines.find((x) => !x.finalSale && !/sock/i.test(x.productType));
    if (!l) continue;
    const small = runsSmall(P.get(l.handle) ? catalog.find((p) => p.handle === l.handle) : { handle: l.handle, kind: 'other' });
    if (!chance(small ? 0.11 : 0.045)) continue;
    const reason = weighted(small ? [['Too small', 0.62], ['Too big', 0.12], ['Color not as expected', 0.1], ['Changed my mind', 0.1], ['Quality not what I expected', 0.06]] : [['Too small', 0.25], ['Too big', 0.25], ['Color not as expected', 0.18], ['Changed my mind', 0.22], ['Quality not what I expected', 0.1]]);
    o.refund = { at: addDays(o.fulfillment.deliveredAt, 4 + Math.floor(rand() * 14)), lines: [{ sku: l.sku, quantity: 1 }], reason };
  }

  // ---------- Instagram: accounts, DM links, identity ----------
  let ig = 50000;
  const igsid = () => `17841400000${ig++}`;
  const BITS = ['golf', 'swings', 'fairway', 'birdie', 'links', 'tee', 'putts', 'hacker', 'club', 'gram', 'loops', 'scramble'];
  const handleFor = (first) => `${first.toLowerCase()}${pick(['.', '_', ''])}${pick(BITS)}${chance(0.4) ? Math.floor(rand() * 90 + 10) : ''}`;
  const identityLinks = [], dmTokens = [];
  const orderByCust = new Map();
  for (const o of orders) { if (!orderByCust.has(o.customerRef)) orderByCust.set(o.customerRef, []); orderByCust.get(o.customerRef).push(o); }
  const igCustomers = customers.filter(() => chance(0.17));
  for (const c of igCustomers) {
    const id = igsid(), mine = orderByCust.get(c.ref) ?? [];
    const method = weighted([['dm_token_order', 0.42], ['email_in_dm', 0.36], ['support_merge', 0.22]]);
    let evidence = method === 'email_in_dm' ? 'Shared order email in DM' : 'Agent merged DM thread with email ticket';
    if (method === 'dm_token_order' && mine.length) {
      const o = pick(mine), tok = `dmt_${Math.floor(rand() * 36 ** 6).toString(36).padStart(6, '0')}${ig}`;
      o.attributes.push({ key: 'siena_dm_token', value: tok });
      dmTokens.push({ token: tok, igsid: id, issuedAt: addDays(o.processedAt, -0.6 - rand()), expiresAt: addDays(o.processedAt, 6), target: { type: 'product', handle: o.lines[0].handle }, shortUrl: `badbirdie.link/p/${tok.slice(4, 8)}`, redeemedAt: addDays(o.processedAt, -0.02), orderRef: o.ref });
      evidence = `Token ${tok} on order ${o.name}`;
    }
    identityLinks.push({ igsid: id, igHandle: handleFor(c.firstName), customerRef: c.ref, status: 'linked', method: method === 'dm_token_order' && !mine.length ? 'email_in_dm' : method, linkedAt: iso(randomDate(c.warm)), confidence: method === 'support_merge' ? 0.9 : method === 'email_in_dm' ? 0.95 : 1, evidence });
  }
  // Followers who DM'd but haven't bought or shared an email, some of them sent links that didn't convert.
  const strangers = Math.round(igCustomers.length * 0.62);
  for (let i = 0; i < strangers; i++) {
    const id = igsid();
    identityLinks.push({ igsid: id, igHandle: handleFor(pick([...WOMEN, ...MEN])), customerRef: null, status: 'unresolved', method: null, linkedAt: null, confidence: null, evidence: 'No token, email or order match yet' });
    if (chance(0.85)) {
      const p = pickProduct(chance(0.5) ? 'men' : 'women'), at = iso(randomDate(chance(0.45))), tok = `dmt_${Math.floor(rand() * 36 ** 6).toString(36).padStart(6, '0')}${ig}`;
      dmTokens.push({ token: tok, igsid: id, issuedAt: at, expiresAt: addDays(at, 7), target: { type: 'product', handle: p.handle }, shortUrl: `badbirdie.link/p/${tok.slice(4, 8)}`, redeemedAt: chance(0.55) ? addDays(at, 0.3 + rand()) : null, orderRef: null });
    }
  }

  // ---------- Support: tickets, chats and DMs ----------
  const custByRef = new Map(customers.map((c) => [c.ref, c]));
  const igOf = new Map(identityLinks.filter((l) => l.customerRef).map((l) => [l.customerRef, l.igsid]));
  const strangerIds = identityLinks.filter((l) => !l.customerRef).map((l) => l.igsid);
  const conversations = [];
  let cv = 0;
  const conv = (c, spec) => {
    const created = spec.createdAt;
    const lag = (spec.channel === 'email' ? 8 + rand() * 40 : 1 + rand() * 6) / 1440; // minutes to days
    const handledBy = spec.handledBy ?? (chance(0.86) ? 'ai' : 'ai_then_human');
    conversations.push({
      id: `sc-${String(++cv).padStart(5, '0')}`, customerRef: c?.ref ?? null, status: Date.parse(created) > END - 2 * 864e5 && chance(0.4) ? 'open' : 'closed', handledBy,
      facts: spec.facts ?? [], productQuestions: spec.productQuestions ?? [], channel: spec.channel, topic: spec.topic, createdAt: created,
      messages: [{ role: 'customer', at: created, text: spec.ask }, { role: 'agent', at: addDays(created, lag), text: spec.answer }],
      orderName: spec.order?.name ?? null, ...(spec.channel === 'ig_dm' ? { igsid: spec.igsid ?? (c ? igOf.get(c.ref) ?? null : null) } : {}),
    });
  };
  const channel = (pairs) => weighted(pairs);
  for (const o of orders) {
    const c = custByRef.get(o.customerRef);
    if (o.refund) {
      const l = o.lines.find((x) => x.sku === o.refund.lines[0].sku) ?? o.lines[0], fit = /small|big/i.test(o.refund.reason);
      conv(c, { channel: channel([['email', 0.6], ['chat', 0.25], ['ig_dm', 0.15]]), topic: fit && chance(0.3) ? 'exchange_fit' : 'return', order: o, createdAt: addDays(o.refund.at, -2),
        ask: `I need to return the ${l.title}. ${o.refund.reason}.`, answer: `No problem, it's within 30 days, so here's your return label.${fit ? ' Want to swap for a different size instead? Exchanges are free.' : ' Your refund goes out once it arrives.'}`,
        facts: fit ? [{ type: 'fit', productLine: l.productType, note: `${o.refund.reason} in ${l.variantTitle}` }] : [] });
      continue;
    }
    if (o.fulfillment && chance(0.11)) conv(c, { channel: channel([['email', 0.5], ['chat', 0.4], ['ig_dm', 0.1]]), topic: 'order_status', order: o, createdAt: addDays(o.processedAt, 2 + rand() * 3),
      ask: `Hi, any update on order ${o.name}?`, answer: `It shipped with ${o.fulfillment.carrier}, tracking ${o.fulfillment.tracking}.${o.fulfillment.deliveredAt ? ` It was delivered on ${o.fulfillment.deliveredAt.slice(0, 10)}.` : ' It should arrive in the next few days.'}` });
    if (o.fulfillment?.deliveredAt && chance(0.012)) conv(c, { channel: 'email', topic: 'delivery_issue', order: o, createdAt: addDays(o.fulfillment.deliveredAt, 1), handledBy: chance(0.5) ? 'ai_then_human' : 'ai',
      ask: `Tracking says ${o.name} was delivered but it's not here.`, answer: 'Sorry about that. I opened a claim with the carrier and a teammate will follow up within a day.' });
    if (chance(0.025)) conv(c, { channel: channel([['email', 0.5], ['chat', 0.5]]), topic: 'order_change', order: o, createdAt: addDays(o.processedAt, 0.05),
      ask: `Can I change the size on ${o.name}?`, answer: "Done, I swapped it before it shipped. You'll get an updated confirmation." });
  }
  // Questions before buying, about codes and sales, team orders.
  const preSale = Math.round(orders.length * 0.13);
  for (let i = 0; i < preSale; i++) {
    const anon = chance(0.3), c = anon ? null : pick(customers), dept = c?.dept ?? (chance(0.5) ? 'men' : 'women');
    const p = pickProduct(dept), ms = randomDate(c?.warm ?? chance(0.45)), at = iso(ms);
    const kind = weighted([['fit', 0.5], ['care', 0.15], ['style', 0.2], ['stock', 0.15]]);
    const ch = anon ? 'ig_dm' : channel([['chat', 0.45], ['ig_dm', 0.35], ['email', 0.2]]);
    const top = c?.sizes.top ?? 'M';
    const q = { fit: [`How does the ${p.title} fit? I'm usually a ${top}.`, runsSmall(p) ? `It runs small. Size up one from your usual ${top}.` : `True to size. I'd go with your usual ${top}.`, 'How does it fit?'],
      care: [`Can the ${p.title} go in the dryer?`, 'Wash cold and hang dry to keep the fit and print.', 'Can it go in the dryer?'],
      style: [`What goes with the ${p.title}?`, 'A solid Dark Navy or Brilliant White piece keeps it clean, and a Script Twill Dad Hat ties it together.', 'What does it pair with?'],
      stock: [`Will the ${p.title} come back in ${top}?`, "It's on the restock list. I can tell you as soon as it's back.", 'Will my size come back?'] }[kind];
    conv(c, { channel: ch, topic: 'product_question', createdAt: at, ask: q[0], answer: q[1], productQuestions: [{ handle: p.handle, question: q[2], category: kind === 'fit' ? 'fit' : kind === 'care' ? 'care' : kind === 'style' ? 'styling' : 'stock' }], igsid: anon ? pick(strangerIds) : undefined });
  }
  for (let i = 0; i < Math.round(orders.length * 0.035); i++) {
    const c = pick(customers), at = iso(Date.parse('2026-10-01T15:00:00Z') + rand() * (END - Date.parse('2026-10-01T15:00:00Z')));
    conv(c, { channel: channel([['chat', 0.6], ['ig_dm', 0.25], ['email', 0.15]]), topic: 'discount', createdAt: at, ask: chance(0.5) ? 'Does BF25 work on sale items?' : 'Is there a code for my first order?', answer: chance(0.5) ? "BF25 takes 25% off full-price items through Cyber Monday. Sale items are final sale and don't take codes." : 'WELCOME10 takes 10% off your first order.' });
  }
  for (let i = 0; i < Math.round(orders.length * 0.004); i++) {
    const c = pick(customers), at = iso(randomDate(c.warm));
    conv(c, { channel: 'email', topic: 'team_order', createdAt: at, handledBy: 'ai_then_human', ask: `Can we get ${10 + Math.floor(rand() * 20)} polos with our club logo for a member-guest?`, answer: "Team orders over 10 units go to our team desk. I've passed it on with your sizes and date." });
  }
  conversations.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  // ---------- Reviews ----------
  const LOVE = ['Fits great and holds up wash after wash.', 'Wore it for 36 holes and stayed comfortable.', 'Got compliments on the course all day.', 'The fabric is soft and breathes well.', 'Exactly like the photos.'];
  const SMALL = ['Runs small. I sized up and it fits right.', 'Snug through the shoulders, size up.', 'Tighter than my other polos. Would size up.'];
  const MEH = ['Nice print, but the fabric is thinner than I expected.', 'Good, not great. Color is a bit off from the photos.', 'Stitching came loose at the hem after a month.'];
  const reviews = [];
  let rv = 0;
  for (const o of orders) {
    if (!o.fulfillment?.deliveredAt || !chance(0.21)) continue;
    const l = pick(o.lines), p = catalog.find((x) => x.handle === l.handle), c = custByRef.get(o.customerRef);
    const small = p && runsSmall(p) && chance(0.45);
    const rating = o.refund ? weighted([[1, 0.2], [2, 0.35], [3, 0.3], [4, 0.15]]) : small ? weighted([[3, 0.35], [4, 0.45], [5, 0.2]]) : weighted([[5, 0.6], [4, 0.26], [3, 0.08], [2, 0.04], [1, 0.02]]);
    const at = addDays(o.fulfillment.deliveredAt, 3 + Math.floor(rand() * 20));
    if (Date.parse(at) > END) continue;
    const text = small ? pick(SMALL) : rating >= 4 ? pick(LOVE) : pick(MEH);
    const fit = small ? 'small' : /small/i.test(o.refund?.reason ?? '') ? 'small' : /big/i.test(o.refund?.reason ?? '') ? 'large' : chance(0.6) ? 'true' : null;
    const human = rating <= 2;
    reviews.push({ id: `srv-${String(++rv).padStart(5, '0')}`, handle: l.handle, title: l.title, productType: l.productType, customerRef: c.ref, orderName: o.name, size: l.variantTitle, rating, fit, themes: [], headline: rating >= 5 ? pick(['Love it', 'New favorite', 'Worth it']) : rating === 4 ? pick(['Really good', 'Happy with it']) : rating === 3 ? pick(['Mixed feelings', 'Close']) : pick(['Disappointed', 'Not for me']), text, createdAt: at, verified: true,
      reply: { by: human ? 'ai_then_human' : 'ai', text: human ? `Sorry about this, ${c.firstName}. A teammate has emailed you to make it right with an exchange or refund.` : small ? `Thanks, ${c.firstName}. Good call on sizing up; we've added that to the fit note.` : `Thanks, ${c.firstName}! Glad it's working on the course.`, at: addDays(at, (8 + rand() * 30) / 1440) } });
  }

  // ---------- Klaviyo ----------
  const klaviyo = customers.filter(() => chance(0.7)).map((c) => ({ email: c.email, customerRef: c.ref, source: chance(0.6) ? 'checkout' : 'popup', subscribed: c.acceptsMarketing }));
  for (let i = 0; i < Math.round(N * 0.14); i++) klaviyo.push({ email: `popup${i}@example.com`, customerRef: null, source: 'popup', subscribed: true });

  return { customers: customers.map(({ warm, ...c }) => c), orders, conversations, dmTokens, igLinks: identityLinks, klaviyo, reviews };
}

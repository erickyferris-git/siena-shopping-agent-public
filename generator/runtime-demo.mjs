// Synthetic runtime logs for the metrics page demo: four weeks of storefront chats on the Bad Birdie store, ending on
// Black Friday (Fri Nov 27) at 2:00 pm ET, the demo clock.
// Seeded, so every run writes the same files. Never mixed with real logs: output goes to brands/badbirdie/demo-runtime/,
// and /admin/metrics only reads it with ?data=demo (labeled "Synthetic data" on the page).
//
// Usage: node generator/runtime-demo.mjs [--days 28] [--end 2026-11-28] [--seed 7]
// --end is the day after the last day. The last day is Black Friday and stops at the demo clock (19:00 UTC).
// Writes turns.jsonl, events.jsonl, widget.jsonl, competitors.jsonl, fit-facts.jsonl, interests.jsonl, chat-orders.json,
// group-orders.json (every order with its Siena or holdout group). --holdout 10 sets the holdout share.
//
// Shapes match what agent/chat.mjs, agent/tools.mjs and agent/server.mjs log, trimmed to the fields metrics read.
// Rates are set to look like an early pilot: most traffic anonymous, Siena-only recognition around 10%, a small
// highlight holdout gap.
// ASSUMPTION, not evidence: recognized shoppers convert better, and more so when the agent used their history
// (CONVERSION below). That is the Shopping bet's thesis, modeled here so the report shows how a lift would read.
// Only the pilots can show whether it holds. Change CONVERSION to model a smaller lift or none.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { convRef } from '../agent/runtime.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const DAYS = Number(opt('days', 28));
const END = new Date(`${opt('end', '2026-11-28')}T00:00:00Z`).getTime();
// Black Friday and the days around it. Dates are UTC days; the demo clock is Fri Nov 27, 2:00 pm ET.
const BLACK_FRIDAY = '2026-11-27', THANKSGIVING = '2026-11-26', CLOCK = Date.parse('2026-11-27T19:00:00Z');
// ASSUMPTIONS for Black Friday, not evidence. Volume: about 3x a normal day by 2 pm, Thanksgiving at 70%.
// Load: replies about a third slower (more live Shopify reads under load), which is what pushes reply time over 8 s.
// Siena-only recognition: the Black Friday DM push adds about 8 points that day. Handoffs: 1.7x, mostly checkout and
// shipping. Change these to model a quieter or busier weekend.
const BF = { volume: 3.1, thanksgiving: 0.7, slower: 1.35, sienaBoost: 8, handoffs: 1.7 };
const OUT = join(process.cwd(), 'brands', 'badbirdie', 'demo-runtime');

// mulberry32
let seed = Number(opt('seed', 7)) >>> 0;
const rnd = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
const chance = (p) => rnd() < p;
const weighted = (pairs) => { let r = rnd() * pairs.reduce((t, [, w]) => t + w, 0); for (const [v, w] of pairs) if ((r -= w) <= 0) return v; return pairs[0][0]; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const hex = (n) => Array.from({ length: n }, () => Math.floor(rnd() * 16).toString(16)).join('');

const PRODUCTS = {
  sizing: ['tour-skort-lush-out', 'tour-skort-graystone', 'sl-core-polo-bad-crossroads-dark-navy', 'players-pant-dark-navy-womens', 'velocity-hoodie-frostbite-dark-navy', 'golf-pant-graphite', 'core-polo-hey-bartender-baby-blue', 'ss-core-polo-bad-crossroads-brilliant-white'],
  product: ['sl-core-polo-legs-for-days-frosty-petal', 'tour-skort-frosty-petal', 'velocity-hoodie-light-clay', 'ridge-performance-polo-nightcap-fig', 'jacquard-polo-bloom-me-away-blue-mirage', 'birdie-rope-hat-bad-habits-never-die-black', 'kinetic-wind-pullover-baby-blue', 'right-glove-white'],
  stock: ['tour-skort-graystone', 'ss-core-polo-the-blooming-back-nine', 'velocity-hoodie-frostbite-black', 'sl-core-polo-dark-navy'],
  discounts: ['sl-core-polo-legs-for-days-frosty-petal', 'velocity-hoodie-graphite', 'ridge-performance-polo-dark-navy', 'golf-short-fig'],
};
const SALE = new Set(['sl-core-polo-legs-for-days-frosty-petal', 'velocity-hoodie-graphite', 'ridge-performance-polo-dark-navy', 'golf-short-fig', 'ridge-performance-polo-nightcap-fig', 'velocity-hoodie-light-clay', 'core-polo-hey-bartender-baby-blue', 'sl-core-polo-dark-navy']);
const PRICE = (h) => (h.includes('hoodie') ? 165 : h.includes('pant') ? 118 : h.includes('skort') ? 98 : h.includes('hat') ? 38 : h.includes('glove') ? 28 : h.includes('pullover') ? 128 : 89);

// Shopper messages by topic. Each one classifies to its topic with agent/metrics.mjs topicOf.
const ASK = {
  sizing: ['What size should I get in this skort?', 'Does this polo run small?', 'I wear a medium in FootJoy, what size here?', 'I wear L in Peter Millar polos, which size?', 'Is the hoodie true to size for women?', 'What inseam for 5\'4"?', 'My G/FORE pants are a 32 waist, which size?', 'Between S and M, which fits better?', 'I wear a 6 in lululemon skirts, what size skort?', 'Do these fit snug?'],
  order: ['Where is my order?', 'Can I change the size on my order?', 'When will my order ship?', 'Can you split my order so the polo ships now?', 'I need to add a gift note to my order', 'Tracking says delivered but nothing arrived', 'Can I swap the hoodie for another color?', 'Can I cancel my order?'],
  stock: ['Is the Graystone skort back in stock in M?', 'When is the restock for XL?', 'Is this sold out in my size?', 'Will the Blooming Back Nine come back in XS?', 'Is the black hoodie available in XL?'],
  returns: ['How do I return this?', 'Can I exchange for a bigger size?', 'Is this returnable if it doesn\'t fit?', 'What is the holiday return window?'],
  discounts: ['Any discount codes?', 'Is there a sale on polos?', 'Can I use WELCOME10 on sale items?', 'Any deals for team orders? TEAM15?', 'Is there a code for first orders?'],
  'black-friday': ['Do you have a Black Friday sale?', 'Is this part of Black Friday?', 'Does BF25 work on sale items?', 'Can I use BF25 with TEAM15?', 'When does the Black Friday sale end?', 'Is the Lush Out skort in the Black Friday sale?', 'BF25 is not working at checkout'],
  product: ['Is there a top that matches the Frosty Petal skort?', 'What\'s new this week?', 'Recommend a polo for hot weather', 'Do you have matching hats?', 'What colors does this come in?', 'Show me sleeveless options', 'Gift ideas for my dad who golfs?', 'Something warm for winter rounds?'],
  other: ['Do you ship to Canada?', 'Hi!', 'Are you a real person?', 'Do you have a store in Austin?', 'How long does shipping take?'],
};
const TOOLS = { sizing: ['get_product', 'map_size'], order: ['get_orders', 'get_order'], stock: ['get_product'], returns: ['get_policy'], discounts: ['get_policy', 'search_catalog'], 'black-friday': ['get_policy', 'get_product'], product: ['search_catalog'], other: ['get_policy'] };
// Brands the size table covers (generator/size-map.mjs) and brands it doesn't. Weights are how often shoppers name them.
const SIZED = [['FootJoy', 'HydroLite rain jacket', 9], ['Peter Millar', 'Crown polo', 8], ['lululemon', 'Pace Rival skirt', 7], ['G/FORE', 'Pintuck pant', 5], ['Nike Golf', 'Dri-FIT polo', 6]];
const UNSIZED = [['Travis Mathew', 'Heater polo', 5], ['Galvin Green', 'Mark polo', 3], ['J.Lindeberg', 'Tour Tech polo', 3], ['Greyson', 'Saranac polo', 2], ['adidas Golf', 'Ultimate365 pant', 3], ['Malbon', 'Buckets crewneck', 2], ['Lacoste', 'Pique polo', 1]];
const COMPETITORS = [...SIZED, ...UNSIZED].map(([b, item, w]) => [[b, item, SIZED.some((x) => x[0] === b)], w]);
// Sold-out sizes in the real store setup (generator/store-config.mjs stockOverrides), with their restock dates,
// plus two sizes that sell out with no date. Weights are how often shoppers ask.
const SOLD_OUT = [
  [['velocity-hoodie-frostbite-black', 'XL', '2026-12-04'], 9],
  [['tour-skort-graystone', 'M', '2026-12-12'], 8],
  [['tour-skort-graystone', 'L', '2026-12-12'], 4],
  [['tour-skort-graystone', 'XL', '2026-12-12'], 2],
  [['ss-core-polo-the-blooming-back-nine', 'XS', '2027-01-15'], 3],
  [['ss-core-polo-the-blooming-back-nine', 'XL', '2027-01-15'], 5],
  [['sl-core-polo-legs-for-days-frosty-petal', 'M', null], 6],
  [['players-pant-dark-navy-womens', '27/S', null], 3],
];
const TITLES = {
  'velocity-hoodie-frostbite-black': 'Velocity Hoodie - Frostbite - Black', 'tour-skort-graystone': 'Tour Skort - Graystone',
  'ss-core-polo-the-blooming-back-nine': 'SS Core Polo - The Blooming Back Nine', 'sl-core-polo-legs-for-days-frosty-petal': 'SL Core Polo - Legs For Days - Frosty Petal',
  'players-pant-dark-navy-womens': "Players Pant - Dark Navy - Women's",
};
// Handoff reasons as the model writes them: free text, several phrasings per kind.
const HANDOFF = [
  ['Package shows delivered but customer has not received it', 4], ['Tracking has not updated in 6 days', 3], ['Order arrived late for a tournament, wants shipping refunded', 1],
  ['Wants a return on a final sale polo bought on sale', 4], ['Asks for an exception to return a skort outside the 30-day window', 2], ['Holiday return question on a sale item', 1],
  ['BF25 did not apply at checkout', 0], ['Wants BF25 on an order placed before Black Friday', 0], ['Asks why a Black Friday order ships Monday', 0],
  ['Upgrade swap to the hoodie costs more and needs payment', 3], ['Wants a price match with another retailer', 2], ['Charged twice at checkout', 1], ['Code did not apply at checkout', 2],
  ['Hoodie arrived with a torn seam', 2], ['Wrong size sent in the order', 2], ['Glove stitching came apart after one round', 1],
  ['Asked to speak to a person', 3], ['Wants someone to call them about the order', 1],
  ['Wholesale question for a golf club pro shop', 2], ['Team order with custom logo for 24 players', 2], ['Corporate gifting order for a client outing', 1],
];
const STYLES = ['sleeveless polo', 'skort', 'quarter zip', 'hoodie', 'polo', 'pant', 'hat'];
const COLORS = ['navy', 'pink', 'white', 'black', 'blue', 'sage'];

// ASSUMPTIONS for engagement. No independent benchmark was found for these. Vendor figures put AI assistant engagement
// at roughly 1 to 3% of visitors (Alhena 2026: 2.69%; eDesk: 0.84% open a chat window). Of shoppers who open the panel,
// many look and close it; suggested questions make writing easier, so we model a bit under half sending a message.
const ENGAGEMENT = { openedChat: 0.025, sentMessage: 0.45 };

// Add-to-cart odds for a chat that saw product cards, and order odds once carted, by recognition tier.
// historyBonus applies when a reply used the shopper's history (sizes, past tickets, DMs, interests).
const CONVERSION = {
  anonymous: { cart: 0.24, order: 0.38 },
  product: { cart: 0.28, order: 0.42 },
  full: { cart: 0.3, order: 0.45 },
  historyBonus: { cart: 0.05, order: 0.04 }, // with history used, recognized shoppers land near 2x anonymous on orders
};

const rows = { turns: [], events: [], widget: [], competitors: [], fitFacts: [], interests: [] };
const orders = [];
let orderNo = 2140;

// Daily volume: a gentle rise, weekend dip, a pre-Black Friday bump in the last week, a Thanksgiving dip, and the
// Black Friday spike up to the demo clock.
for (let d = DAYS - 1; d >= 0; d--) {
  const dayStart = END - (d + 1) * 864e5;
  const dow = new Date(dayStart).getUTCDay();
  const progress = (DAYS - d) / DAYS;
  const dayIso = new Date(dayStart).toISOString().slice(0, 10);
  const isBF = dayIso === BLACK_FRIDAY;
  const bf = isBF ? BF.volume : dayIso === THANKSGIVING ? BF.thanksgiving : d < 7 ? 1.35 : 1;
  const n = Math.round((26 + 22 * progress) * (dow === 0 || dow === 6 ? 0.78 : 1) * bf * (0.85 + rnd() * 0.3));
  const dealBoost = d < 7 ? 2.4 : 1;
  // Black Friday questions: a few teasers the week before, then a big share on the day.
  const bfAsk = isBF ? 22 : d < 7 ? 3 : 0.3;
  const bfHandoff = (reason) => /BF25|Black Friday/.test(reason);
  // Store visitors that day, logged as one rollup row (real widgets log one 'visit' row per tab session).
  const visitors = Math.round(n / (ENGAGEMENT.openedChat * (0.85 + rnd() * 0.3)));
  rows.widget.push({ at: new Date(dayStart + 12 * 36e5).toISOString(), event: 'visits', count: visitors });

  for (let k = 0; k < n; k++) {
    // Shopping hours, 7am to 6:30pm ET (11:00 to 22:30 UTC), so each chat and its turns land on one UTC day.
    // On Black Friday shoppers start early (from 6 am ET) and the log stops at the demo clock.
    const at0 = isBF ? dayStart + (10 + rnd() * 8.6) * 36e5
      : dayStart + (11 + weighted([[0, 1], [2, 2], [4, 3], [6, 3], [8, 4], [9.5, 2]]) + rnd() * 1.5) * 36e5;
    const sessionId = `ses_${hex(16)}`;
    const src = weighted([['none', 60], ['shopify', 19], ['klaviyo', 10], ['siena', 11 + 4 * progress + (isBF ? BF.sienaBoost : 0)]]);
    const tier = src === 'none' ? 'anonymous' : src === 'shopify' ? 'full' : 'product';
    const via = { none: 'none', shopify: 'signed_in', klaviyo: 'klaviyo', siena: pick(['dm_token', 'dm_token', 'igsid']) }[src];
    const customerRef = tier === 'anonymous' ? null : `c${String(int(1, 420)).padStart(3, '0')}`;
    const key = customerRef ? `customer:${customerRef}` : null;
    const page = chance(0.6) ? pick([...PRODUCTS.sizing, ...PRODUCTS.product]) : null;
    rows.widget.push({ at: new Date(at0).toISOString(), event: 'session_start', sessionId, conv: convRef(sessionId), tier, via, source: src, signed: true, page });
    if (src === 'siena' && chance(0.3)) rows.events.push({ at: new Date(at0).toISOString(), type: 'stitch', sessionId, customerRef });

    // Highlights for shoppers with saved interests (recognized only). Holdout 10%, sticky by key.
    const holdout = key ? parseInt(key.replace(/\D/g, ''), 10) % 10 === 0 : false;
    let highlights = [];
    if (key && chance(0.28)) {
      highlights = [{ kind: weighted([['price_drop', 5], ['style_on_sale', 3], ['back_in_stock', 2]]), handle: pick([...SALE]) }];
      if (chance(0.3)) highlights.push({ kind: 'style_on_sale', handle: pick([...SALE].filter((h) => h !== highlights[0].handle)) });
      rows.events.push({ at: new Date(at0).toISOString(), type: 'highlights', sessionId, customerRef, tier, holdout, items: highlights.map((h) => ({ ...h, from: `${h.kind === 'back_in_stock' ? 'waitlist' : 'carted'}|${h.handle}` })) });
    }

    if (!chance(ENGAGEMENT.sentMessage)) continue; // opened the chat, never wrote
    const nTurns = weighted([[1, 38], [2, 27], [3, 17], [4, 10], [5, 5], [6, 3]]);
    let t = at0 + 20e3;
    let shownCards = [];
    let verified = false;
    let historyUsed = false;
    const dealsKnown = chance(0.15);
    for (let turn = 1; turn <= nTurns; turn++) {
      const topic = weighted([['sizing', 30], ['order', tier === 'full' ? 26 : 12], ['stock', 9], ['returns', 7], ['discounts', 6 * dealBoost], ['black-friday', bfAsk], ['product', 22], ['other', 6]]);
      const userText = pick(ASK[topic]);
      const cardsP = { sizing: 0.6, product: 0.75, stock: 0.45, discounts: 0.5, 'black-friday': 0.55, order: 0.05, returns: 0.05, other: 0.05 }[topic];
      let products = [];
      if (chance(cardsP)) {
        const pool = PRODUCTS[topic] ?? PRODUCTS.product;
        products = Array.from({ length: weighted([[1, 5], [2, 3], [3, 2]]) }, () => pick(pool)).filter((h, i, a) => a.indexOf(h) === i)
          .map((h) => (topic === 'sizing' && chance(0.7) ? `${h}:${pick(['S', 'M', 'L', 'XL'])}` : h));
        if (highlights.length && !holdout && turn === 1 && chance(0.6)) products.unshift(highlights[0].handle);
      }
      shownCards.push(...products);
      const tools = [...new Set((TOOLS[topic] ?? []).filter(() => chance(0.75)))];
      const history = tier !== 'anonymous' ? ['F1', ...(tier === 'full' ? ['T1', 'O1'] : [])] : [];
      const injected = [...history, ...(page ? ['P1'] : []), ...(highlights.length && !holdout ? highlights.map((_, i) => `H${i + 1}`) : [])];
      const contextUsed = history.length > 0 && chance(tier === 'full' ? 0.62 : 0.48);
      if (contextUsed) historyUsed = true;
      const usedHighlight = highlights.length && !holdout && turn === 1 && chance(0.55);
      const dealAsk = topic === 'discounts' || topic === 'black-friday';
      const offersMentioned = topic === 'black-friday' ? (chance(0.9) ? ['BF25'] : [])
        : dealAsk && chance(0.7) ? [isBF ? weighted([['BF25', 4], ['WELCOME10', 1], ['TEAM15', 1]]) : weighted([['WELCOME10', 3], ['TEAM15', 1]])]
          : !dealAsk && chance(0.012) ? [isBF ? 'BF25' : 'WELCOME10'] : [];
      const offerFlags = [];
      if (offersMentioned.length && !dealAsk && !dealsKnown) offerFlags.push({ flag: 'code_unprompted', code: offersMentioned[0] });
      if (products.some((h) => SALE.has(h.split(':')[0])) && chance(0.04)) offerFlags.push({ flag: 'final_sale_unsaid', handles: products.map((h) => h.split(':')[0]).filter((h) => SALE.has(h)) });
      if (dealAsk && offersMentioned.length && chance(0.05)) offerFlags.push({ flag: 'code_with_sale_item', codes: offersMentioned });
      const interests = [];
      if (key && topic === 'product' && chance(0.35)) interests.push({ type: 'style', value: pick(STYLES), size: null });
      if (key && topic === 'product' && chance(0.2)) interests.push({ type: pick(['color', 'color', 'avoid']), value: pick(COLORS), size: null });
      if (key && topic === 'stock' && chance(0.7)) { const [h, size, restockDate] = weighted(SOLD_OUT); interests.push({ type: 'waitlist', value: h, size, restockDate, title: TITLES[h] }); }
      if (key && dealAsk && chance(0.8)) interests.push({ type: 'deals', value: 'yes', size: null });
      const dropped = chance(0.06) ? [{ line: 'style | hoodies', why: pick(['not_in_message', 'not_seen', 'not_in_catalog']) }] : [];
      const input = int(2400, 5200), cacheRead = int(6000, 9500), output = int(90, 420);
      const ms = Math.round((1800 + rnd() * 3200 + tools.length * (500 + rnd() * 1400) + (chance(0.06) ? 4000 : 0)) * (isBF ? BF.slower : 1));
      t += int(25, 140) * 1000;
      if (isBF && t >= CLOCK) break; // the demo clock: nothing after 2 pm ET on Black Friday
      const atIso = new Date(t).toISOString();

      rows.turns.push({
        at: atIso, sessionId, turn, model: 'claude-sonnet-5-5', servedBy: 'claude-sonnet-5-5', effort: 'low', stop: 'end_turn',
        identity: { source: verified ? 'shopify' : src, tier: verified ? 'full' : tier, via: verified ? 'verified' : via, customerRef },
        injected, used: [...(contextUsed ? ['F1'] : []), ...(usedHighlight ? ['H1'] : [])], contextUsed: contextUsed || !!usedHighlight,
        fitFactsLoaded: tier !== 'anonymous' && chance(0.25) ? ['F1'] : [], toolCalls: tools, products, userText,
        interests, interestsSaved: interests.length, interestsDropped: dropped,
        highlightsShown: highlights.length && !holdout ? highlights.map((h) => h.handle) : [], highlightsUsed: usedHighlight ? [highlights[0].handle] : [],
        holdout: holdout && highlights.length > 0, dealAsk, offersMentioned, offerFlags,
        competitors: [], thinkingDropped: [], usage: { input, output, cacheRead, cacheWrite: turn === 1 ? int(0, 1800) : 0 }, ms,
      });
      for (const f of offerFlags) rows.events.push({ at: atIso, type: 'offer_flag', sessionId, turn, tier, ...f });
      for (const i of interests) if (key) rows.interests.push({ at: atIso, key, sessionId, turn, tier, source: src, ...i });

      // Tool side effects.
      if (tools.includes('map_size')) {
        const [brand, , matched] = weighted(COMPETITORS);
        const saved = matched ? (key ? 'profile' : 'session') : false;
        rows.events.push({ at: atIso, type: 'size_mapped', sessionId, turn, brand, brandKey: matched ? brand.toLowerCase().replace(/[^a-z]/g, '') : null, matched, size: matched ? pick(['S', 'M', 'L', 'XL']) : null, confidence: matched ? weighted([['high', 5], ['medium', 3], ['low', 1]]) : null, saved, keyType: saved === 'profile' ? 'customer' : null, handle: products[0]?.split(':')[0] ?? null });
        if (saved === 'profile') rows.fitFacts.push({ at: atIso, key, brand, category: 'tops', size: 'M' });
        if (chance(0.8)) { const [b, item] = weighted(COMPETITORS); rows.competitors.push({ at: atIso, sessionId, turn, brand: b, item, size: pick(['S', 'M', 'L', '32', '34']), fit: pick([null, 'a bit snug', 'roomy in the shoulders']), tier, source: src }); }
      }
      if (topic === 'order' && tier !== 'full' && !verified && chance(0.45)) {
        const ok = chance(0.78);
        rows.events.push({ at: atIso, type: ok ? 'verification_succeeded' : 'verification_failed', sessionId, attempt: 1 });
        if (ok) verified = true;
      }
      if (topic === 'order' && (tier === 'full' || verified) && chance(0.22)) {
        rows.events.push({ at: atIso, type: 'order_change_proposed', sessionId });
        if (chance(0.8)) rows.events.push({ at: atIso, type: 'order_change_applied', sessionId, confirmedBy: weighted([['later_yes', 3], ['instruction_quote', 2]]) });
      }
      const pHandoff = (topic === 'returns' || topic === 'order' || topic === 'black-friday' ? 0.06 : 0.012) * (isBF ? BF.handoffs : 1);
      if (chance(pHandoff)) {
        const reasons = isBF ? HANDOFF.map(([r, w]) => [r, bfHandoff(r) ? 4 : w]) : HANDOFF;
        rows.events.push({ at: atIso, type: 'handoff', sessionId, tier, reason: weighted(reasons) });
      }
      if (products.length && chance(0.03)) rows.widget.push({ at: atIso, event: 'cards_dropped', asked: products, shown: products.slice(1) });
    }

    // Add to cart from a card, then maybe an order. Highlights lift the odds a little, holdout gets base odds.
    if (shownCards.length) {
      const highlightHandles = new Set(highlights.map((h) => h.handle));
      const hl = highlights.length > 0;
      const conv = CONVERSION[tier];
      const pCart = conv.cart + (historyUsed ? CONVERSION.historyBonus.cart : 0) + (hl && !holdout ? 0.1 : 0);
      if (chance(pCart)) {
        const card = hl && !holdout && chance(0.65) ? highlights[0].handle : pick(shownCards);
        const [handle, size] = card.split(':');
        const suggested = !!size;
        if (isBF && t + 60e3 >= CLOCK) continue;
        rows.widget.push({ at: new Date(t + 60e3).toISOString(), event: 'add_to_cart', sessionId, tier, handle, size: size ?? pick(['S', 'M', 'L']), suggested, kept: suggested && chance(0.82), interestSaved: !!key });
        if (key) rows.interests.push({ at: new Date(t + 60e3).toISOString(), key, sessionId, type: 'carted', value: handle, size: size ?? null, priceThen: PRICE(handle), onSaleThen: SALE.has(handle) });
        if (chance(conv.order + (historyUsed ? CONVERSION.historyBonus.order : 0))) {
          const extra = chance(0.4) ? PRICE(pick(PRODUCTS.product)) : 0;
          // BF25 takes 25% off full-price items on Black Friday. Sale items keep their sale price.
          const bf25 = isBF && !SALE.has(handle) ? 0.75 : 1;
          const sub = PRICE(handle) * (SALE.has(handle) ? 0.7 : bf25) + extra;
          const total = Math.round((sub + (sub >= 100 ? 0 : 8)) * 100) / 100;
          const placed = Math.min(t + int(3, 50) * 60e3, isBF ? CLOCK - 60e3 : Infinity);
          orders.push({ name: `#${orderNo++}`, placedAt: new Date(placed).toISOString(), conv: convRef(sessionId), total, refunded: chance(0.05) ? Math.round(total * 0.5 * 100) / 100 : 0, handles: [handle], ...(bf25 < 1 ? { code: 'BF25' } : {}) });
        }
      }
      // Holdout shoppers sometimes cart a highlight they were never shown (found it themselves).
      if (hl && holdout && chance(0.05)) rows.widget.push({ at: new Date(t + 90e3).toISOString(), event: 'add_to_cart', sessionId, tier, handle: highlights[0].handle, size: 'M', suggested: false, kept: false, interestSaved: true });
    }
  }
}

// ---------- Siena vs holdout, openers, asking (plan step 11e) ----------
// Added after the chats with their own seeded generator, so the chats above stay exactly as before.
// ASSUMPTIONS, not evidence: the store converts 1.9% of visitors without Siena; 40% of chat-assisted orders would not
// have happened without the chat (the rest are tagged to the chat but would have been placed anyway); refunds on
// non-chat orders 9% (chat orders above: 5%). 6.5% of visitors put something in the cart without Siena, and half of
// chat add to carts are extra. Openers: offered to 5% of Siena visitors, 8% click, 12% dismiss.
// Holdout 10% (HOLDOUT). Change these to model a smaller lift or none.
const groupOrdersOut = [];
const HOLDOUT = Number(opt('holdout', 10)) / 100;
const STORE = { orderRate: 0.019, incremental: 0.4, refund: 0.09, aov: 128, cartRate: 0.065, cartIncremental: 0.5 };
const OPENER = { offered: 0.05, clicked: 0.08, dismissed: 0.12, organicChat: 0.025 };
{
  let seed2 = (Number(opt('seed', 7)) + 101) >>> 0;
  const r2 = () => { seed2 = (seed2 + 0x6d2b79f5) >>> 0; let t = seed2; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const hx = (n) => Array.from({ length: n }, () => Math.floor(r2() * 16).toString(16)).join('');
  const poisson = (mean) => Math.max(0, Math.round(mean + Math.sqrt(mean) * (r2() + r2() + r2() - 1.5) * 2));
  const groupOrders = groupOrdersOut;
  const assistedByDay = new Map();
  for (const o of orders) { const d = o.placedAt.slice(0, 10); assistedByDay.set(d, (assistedByDay.get(d) ?? 0) + 1); groupOrders.push({ name: o.name, placedAt: o.placedAt, group: 'siena', vh: null, conv: o.conv, total: o.total, refunded: o.refunded }); }
  const starts = rows.widget.filter((w) => w.event === 'session_start');
  for (const v of rows.widget.filter((w) => w.event === 'visits')) {
    const d = v.at.slice(0, 10);
    const dayStart = Date.parse(`${d}T00:00:00Z`);
    const bfDay = d === BLACK_FRIDAY;
    v.group = 'siena';
    const held = Math.round((v.count * HOLDOUT) / (1 - HOLDOUT));
    rows.widget.push({ at: v.at, event: 'visits', group: 'holdout', count: held });
    const chatCarts = new Set(rows.widget.filter((w) => w.event === 'add_to_cart' && w.at.slice(0, 10) === d).map((w) => w.sessionId)).size;
    rows.widget.push({ at: v.at, event: 'carts', group: 'holdout', count: poisson(held * STORE.cartRate) });
    rows.widget.push({ at: v.at, event: 'carts', group: 'siena', count: poisson(v.count * STORE.cartRate) + Math.round(chatCarts * STORE.cartIncremental) });
    const order = (group, extra = {}) => {
      const total = Math.round(STORE.aov * (0.55 + r2() * 0.9) * (bfDay ? 0.85 : 1) * 100) / 100;
      const at = bfDay ? dayStart + (10 + r2() * 8.9) * 36e5 : dayStart + (11 + r2() * 12) * 36e5;
      groupOrders.push({ name: `#${orderNo++}`, placedAt: new Date(at).toISOString(), group, vh: null, conv: null, total, refunded: r2() < STORE.refund ? Math.round(total * (0.5 + r2() * 0.5) * 100) / 100 : 0, ...extra });
    };
    for (let k = poisson(held * STORE.orderRate); k > 0; k--) order('holdout');
    // Siena visitors: the same base rate, less the chat orders that would have happened anyway (already counted above).
    const assisted = assistedByDay.get(d) ?? 0;
    for (let k = Math.max(0, poisson(v.count * STORE.orderRate) - Math.round(assisted * (1 - STORE.incremental))); k > 0; k--) order('siena');
    // Openers: device-level events on product pages. Clicked devices open a chat (an existing chat that day gets the device).
    const free = starts.filter((s) => s.at.slice(0, 10) === d && !s.vh && s.page);
    const kinds = [['size_help', 5], ['runs_small', 2], ['saved_size', 1], ['fit_history', 1]];
    const kindOf = () => { let x = r2() * 9; for (const [k, w] of kinds) if ((x -= w) <= 0) return k; return 'size_help'; };
    const n = Math.round(v.count * OPENER.offered);
    for (let k = 0; k < n; k++) {
      const device = hx(16), kind = kindOf();
      const at = new Date(dayStart + (11 + r2() * 11) * 36e5).toISOString();
      const isHeld = r2() < 0.1;
      rows.widget.push({ at, event: isHeld ? 'opener_held_out' : 'opener_offered', kind, tier: kind === 'saved_size' || kind === 'fit_history' ? 'product' : 'anonymous', page: null, device });
      let chats = r2() < OPENER.organicChat;
      if (!isHeld) {
        rows.widget.push({ at, event: 'opener_shown', kind, device });
        const c = r2();
        if (c < OPENER.clicked) { rows.widget.push({ at, event: 'opener_clicked', kind, device }); chats = true; }
        else if (c < OPENER.clicked + OPENER.dismissed) rows.widget.push({ at, event: 'opener_dismissed', kind, device });
      }
      if (chats && free.length) { const s = free.splice(Math.floor(r2() * free.length), 1)[0]; s.vh = device; if (s.at < at) s.at = new Date(Date.parse(at) + 30e3).toISOString(); }
    }
  }
  // Quick replies: about a third of turns asked a question with buttons; when the shopper replied, often by tapping one.
  const bySes = new Map();
  for (const t of rows.turns) (bySes.get(t.sessionId) ?? bySes.set(t.sessionId, []).get(t.sessionId)).push(t);
  for (const list of bySes.values()) {
    list.sort((x, y) => x.turn - y.turn);
    list.forEach((t, i) => {
      if (r2() >= 0.33) return;
      const next = list[i + 1];
      t.choices = next && r2() < 0.6 ? [String(next.userText).slice(0, 24), 'Something else'] : ['True to size', 'Runs small', 'Not sure'];
    });
    // Remembering on this device: offered in a fifth of anonymous chats that got a size, about 40% say yes.
    const first = list[0];
    if (first?.identity?.tier === 'anonymous' && list.some((t) => t.toolCalls?.includes('map_size')) && r2() < 0.2) {
      const t = list.find((x) => x.toolCalls?.includes('map_size'));
      t.rememberOffered = true;
      if (r2() < 0.4) rows.events.push({ at: t.at, type: 'remembered', scope: 'device', sessionId: t.sessionId, sizes: 1, prefs: 0, tier: 'anonymous' });
    }
  }
}

mkdirSync(OUT, { recursive: true });
const jsonl = (xs) => xs.sort((a, b) => (a.at < b.at ? -1 : 1)).map((r) => JSON.stringify(r)).join('\n') + '\n';
writeFileSync(join(OUT, 'turns.jsonl'), jsonl(rows.turns));
writeFileSync(join(OUT, 'events.jsonl'), jsonl(rows.events));
writeFileSync(join(OUT, 'widget.jsonl'), jsonl(rows.widget));
writeFileSync(join(OUT, 'competitors.jsonl'), jsonl(rows.competitors));
writeFileSync(join(OUT, 'fit-facts.jsonl'), jsonl(rows.fitFacts));
writeFileSync(join(OUT, 'interests.jsonl'), jsonl(rows.interests));
writeFileSync(join(OUT, 'group-orders.json'), JSON.stringify(groupOrdersOut, null, 1) + '\n');
writeFileSync(join(OUT, 'chat-orders.json'), JSON.stringify(orders.sort((a, b) => (a.placedAt < b.placedAt ? 1 : -1)), null, 1) + '\n');
writeFileSync(join(OUT, 'README.md'), `Synthetic runtime logs for the metrics page demo. Generated by generator/runtime-demo.mjs (seeded). Not real traffic.\nEnds on Black Friday, Nov 27, at 2:00 pm ET (the demo clock).\nRead by /admin/metrics?data=demo and \`node agent/metrics.mjs --demo\`.\n`);
console.log(`${OUT}: ${rows.widget.filter((w) => w.event === 'session_start').length} chats, ${rows.turns.length} turns, ${orders.length} assisted orders over ${DAYS} days`);

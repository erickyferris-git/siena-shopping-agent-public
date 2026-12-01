// Synthetic product reviews and Siena's replies (review replies are a Support skill: Siena pulls each review and answers
// it in public; Product OS decision, Nov 17). Built from the committed synthetic orders, so every review is by a real
// buyer of that product, after delivery, and agrees with what happened: a fit return reads as a fit complaint, a product
// whose fit note says it runs small gets "runs small" reviews, the hero stories keep their details.
// Usage: node generator/reviews.mjs   Output: brands/badbirdie/synthetic/reviews.json. Seeded, so reruns match.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'brands', 'badbirdie', 'synthetic');
const read = (f) => JSON.parse(readFileSync(join(DIR, f), 'utf8'));
const orders = read('orders.json');
const customers = new Map(read('customers.json').map((c) => [c.ref, c]));
const { fitNotes = [], now } = read('store-config.json');
const NOW = Date.parse(now ?? '2026-11-27T19:00:00Z');

let s = 0x7e71e2026;
const rand = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rand() * a.length)];
const weighted = (pairs) => { const tot = pairs.reduce((a, [, w]) => a + w, 0); let r = rand() * tot; for (const [v, w] of pairs) if ((r -= w) <= 0) return v; return pairs[0][0]; };
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

const kind = (l) => {
  const t = `${l.productType} ${l.title}`.toLowerCase();
  return ['skort', 'polo', 'hoodie', 'quarterzip', 'pant', 'jogger', 'short', 'hat', 'glove', 'sock', 'headcover', 'jacket', 'vest', 'long sleeve'].find((k) => t.includes(k)) ?? 'item';
};
const short = (l) => l.title.split(' - ')[0];
const noteFor = (h) => fitNotes.find((n) => new RegExp(n.match).test(h))?.note ?? '';
const BOTTOMS = new Set(['skort', 'pant', 'jogger', 'short']);
const SIZED = new Set(['skort', 'polo', 'hoodie', 'quarterzip', 'pant', 'jogger', 'short', 'jacket', 'vest', 'long sleeve']);

const LOVE = {
  polo: ['Soft, doesn\'t cling on hot days, and the print gets comments every round.', 'Breathes well and still looks sharp after the 19th hole.', 'Best polo I own. Washes well and holds its shape.'],
  skort: ['Pockets that actually hold a ball. Comfortable for 18 holes.', 'The shorts underneath stay put. Cute and practical.'],
  hoodie: ['Warm without being bulky, I can still swing in it.', 'My go-to for early tee times.'],
  quarterzip: ['Perfect layer for cool mornings, light enough to keep on.', 'Looks great over a polo and packs small.'],
  pant: ['Stretchy and doesn\'t wrinkle in the cart.', 'Fit is clean and the waist has some give.'],
  hat: ['Fits well and the design is a conversation starter.', 'Good shape, doesn\'t sit too high.'],
  item: ['Great quality and fun design.', 'Exactly as pictured. Would buy again.'],
};
const TITLES = { 5: ['Love it', 'New favorite', 'Worth it', 'Buying another color'], 4: ['Really good', 'Great, one note', 'Happy with it'], 3: ['Mixed feelings', 'Good, not great', 'Close'], 2: ['Disappointed', 'Not for me'], 1: ['Didn\'t work out'] };

function reviewFor(o, l, c) {
  const k = kind(l), note = noteFor(l.handle), refund = o.refund?.lines?.some((x) => x.sku === l.sku) ? o.refund.reason : null;
  let rating, fit = null, themes = [], text;
  const name = short(l);
  if (refund && /small|big|large/i.test(refund) && !SIZED.has(k) && k !== 'hat') { rating = 3; themes = ['size']; text = `${/small/i.test(refund) ? 'Smaller' : 'Bigger'} than it looks in the photos. Sent it back.`; }
  else if (refund && /small/i.test(refund)) { rating = weighted([[2, 1], [3, 1]]); fit = 'small'; themes = ['fit']; text = k === 'hat' ? 'Sits too tight even on the loosest setting. Had to send it back.' : `Ran small through the ${BOTTOMS.has(k) ? 'waist' : 'chest and shoulders'}. I usually wear a ${l.variantTitle} and had to send it back. Would size up.`; }
  else if (refund && /big|large/i.test(refund)) { rating = 3; fit = 'large'; themes = ['fit']; text = k === 'hat' ? 'Nice fabric but it sits loose, even on the tightest setting. Returned it.' : `Nice fabric but it runs big. My usual ${l.variantTitle} was ${BOTTOMS.has(k) ? 'loose in the waist' : 'boxy'}, so I returned it.`; }
  else if (refund && /color/i.test(refund)) { rating = 2; themes = ['color']; text = `The color is much darker than the photos. Quality seems fine but I returned it.`; }
  else if (refund && /warm/i.test(refund)) { rating = 3; themes = ['warmth']; text = `Well made, just too warm for where I live. Returned it unworn.`; }
  else {
    rating = weighted([[5, 56], [4, 30], [3, 11], [2, 3]]);
    const runsSmall = /runs small|size up/i.test(note);
    if (SIZED.has(k)) fit = runsSmall ? weighted([['small', 7], ['true', 3]]) : weighted([['true', 8], ['small', 1], ['large', 1]]);
    themes = ['comfort'];
    text = pick(LOVE[k] ?? LOVE.item);
    if (fit === 'small') { themes.push('fit'); text += runsSmall ? ' Runs small, like the size note says. Size up one.' : ` Runs a bit small for a ${l.variantTitle}. Size up if you're between sizes.`; if (rating === 5) rating = 4; }
    if (fit === 'large') { themes.push('fit'); text += ' A little roomy, size down if you like it fitted.'; }
    if (rating <= 2) { themes = ['quality']; text = pick(['Fabric pilled after a few washes.', 'Stitching came loose at the hem after a month.', 'The print started cracking after a few washes.']); }
    else if (rating === 3 && fit !== 'small' && fit !== 'large') { const con = pick([['color', ' The color is duller than the photos.'], ['fabric', ' Wish the fabric was a bit thicker.']]); themes.push(con[0]); text += con[1]; }
  }
  return { rating, fit, themes, title: pick(TITLES[rating]), text, name };
}

function replyFor(rv, c, l) {
  const first = c?.firstName ?? 'there';
  const hasNote = !!noteFor(l.handle);
  if (rv.rating >= 4) return { by: 'ai', text: rv.fit === 'small' ? (hasNote ? `Thanks, ${first}! Agreed, the ${rv.name} runs small, and the size note on the page says to size up.` : `Thanks, ${first}! Good to know it runs small. We've passed that to the product team.`) : `Thanks, ${first}! Glad the ${rv.name} is earning its spot in the bag.` };
  if (rv.rating === 3 && (rv.fit === 'small' || rv.fit === 'large')) return { by: 'ai', text: `Thanks for the honest review, ${first}. The ${rv.name} ${rv.fit === 'small' ? 'runs small, so sizing up one usually fixes it' : 'runs a little big, so sizing down usually fixes it'}. Exchanges are free within 30 days.` };
  if (rv.rating === 3 && rv.themes.includes('warmth')) return { by: 'ai', text: `Thanks, ${first}. Sorry it was too warm for your weather. Our lighter polos might suit you better.` };
  if (rv.rating === 3) return { by: 'ai', text: `Thanks for the honest review, ${first}. We've passed your note on the ${rv.themes.includes('color') ? 'color' : rv.themes.includes('fabric') ? 'fabric' : 'size'} to the product team.` };
  return { by: 'ai_then_human', text: `Sorry about this, ${first}. A teammate has emailed you to make it right with an exchange or refund.` };
}

const out = [];
let n = 0;
for (const o of orders.slice().sort((a, b) => a.processedAt.localeCompare(b.processedAt))) {
  const c = customers.get(o.customerRef);
  for (const l of o.lines ?? []) {
    const refunded = o.refund?.lines?.some((x) => x.sku === l.sku);
    const hero = o.customerRef === 'maya' && o.name === '#1082' && /tour-skort-frosty-petal/.test(l.handle);
    if (!hero && !(refunded ? rand() < 0.8 : rand() < 0.3)) continue;
    const delivered = Date.parse(o.fulfillment?.deliveredAt ?? o.processedAt) + (refunded ? 6 : 5 + rand() * 14) * 864e5;
    if (delivered > NOW) continue;
    let rv = reviewFor(o, l, c);
    if (hero) rv = { rating: 4, fit: 'small', themes: ['fit', 'color'], title: 'Obsessed with the color', text: 'The Frosty Petal color is perfect, but it runs small in the waist. I swapped my S for an M and it fits great now.', name: short(l) };
    const at = iso(delivered);
    const reply = replyFor(rv, c, l);
    out.push({
      id: `rv-${String(++n).padStart(3, '0')}`, handle: l.handle, title: l.title, productType: l.productType, customerRef: o.customerRef, orderName: o.name,
      size: l.variantTitle, rating: rv.rating, fit: rv.fit, themes: rv.themes, headline: rv.title, text: rv.text, createdAt: at, verified: true,
      reply: { by: reply.by, text: reply.text, at: iso(delivered + (reply.by === 'ai' ? (3 + rand() * 25) * 60e3 : (40 + rand() * 200) * 60e3)) },
    });
  }
}
writeFileSync(join(DIR, 'reviews.json'), JSON.stringify(out, null, 2) + '\n');
const avg = out.reduce((a, r) => a + r.rating, 0) / out.length;
console.log(`reviews.json: ${out.length} reviews, average ${avg.toFixed(2)}, ${out.filter((r) => r.reply.by !== 'ai').length} handed to a person`);

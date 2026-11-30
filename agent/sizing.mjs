// Size from what the shopper wears now. Plain code, no LLM: the model calls map_size, and the mapping happens here,
// where tests can check it. The table (synthetic/size-map.json, from generator/size-map.mjs) is ILLUSTRATIVE, not real
// brand charts, and every result says so.
//
// mapSize({ brand, category, dept, size, fit }, { table, product }) -> one of
//   { match: true, brand, theirSize, size, alternative, cardSize, inStock, confidence: high|medium|low, reason, illustrative, label }
//   { match: false, reason, fallback: 'size-guide' }      brand, category or size we can't compare. Never a guessed size.
//
// Steps: their size -> a position on our ladder (half a step when it sits between two of ours), then one step up for
// "snug" and one down for "loose", then the product's own fit adjustment (Tour Skort +1), then check the product
// actually comes in that size.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let cached;
export const loadSizeMap = () => (cached ??= JSON.parse(readFileSync(join(process.cwd(), 'brands', 'badbirdie', 'synthetic', 'size-map.json'), 'utf8')));

const squash = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

// Brand key from what the model passed or the shopper typed. null if we don't have a table for it.
export function brandKey(brand, table = loadSizeMap()) {
  const b = squash(brand);
  if (!b) return null;
  for (const [key, v] of Object.entries(table.brands)) if (v.aliases.some((a) => b === a || (a.length > 2 && b.startsWith(a)))) return key;
  return null;
}

// True if the shopper's own message names this brand (any alias). Used before saving a fit fact.
export function brandInText(key, text, table = loadSizeMap()) {
  const said = squash(text);
  const words = String(text ?? '').toLowerCase().split(/[^a-z0-9]+/);
  return !!key && !!table.brands[key]?.aliases.some((a) => (a.length > 2 ? said.includes(a) : words.includes(a)));
}

// "Usual" (Nov 24): the shopper gave their everyday size with no brand ("I'm usually S"). map_size takes it as
// brand "usual" and maps it one to one before the product's fit note, so the answer can be saved and remembered like
// a brand size. Saved only when the size itself is in the shopper's own message (sizeInText).
export const isUsual = (brand) => /^(usual|usually|my ?usual|usual ?size|everyday)$/.test(squash(brand).replace(/size$/, '') || squash(brand));
export function sizeInText(size, text) {
  const want = /^\d+$/.test(String(size).trim()) ? String(size).trim() : normLetter(size);
  if (!want) return false;
  return String(text ?? '').toLowerCase().replace(/['’]/g, '').split(/[^a-z0-9]+/).some((w) => w === want.toLowerCase() || normLetter(w) === want);
}

const LETTER_WORDS = [
  [/^(xxxl|3xl|3x|xxxlarge)$/, '3XL'], [/^(xxl|2xl|2x|xxlarge)$/, 'XXL'],
  [/^(xl|xlarge|extralarge|1x)$/, 'XL'], [/^(l|lg|large)$/, 'L'], [/^(m|md|med|medium)$/, 'M'],
  [/^(s|sm|small)$/, 'S'], [/^(xs|xsmall|extrasmall)$/, 'XS'],
];
export function normLetter(s) {
  const x = squash(s);
  for (const [rx, v] of LETTER_WORDS) if (rx.test(x)) return v;
  return null;
}

// "34x32", "34/32", "34 waist 32 inseam", "34" -> { waist: 34, inseam: 32|null }. Waist first, the US convention.
export function parseWaist(s) {
  const n = String(s ?? '').match(/\d{2}/g)?.map(Number) ?? [];
  const waist = n.find((x) => x >= 26 && x <= 44);
  if (!waist) return null;
  const inseam = n.slice(n.indexOf(waist) + 1).find((x) => x >= 26 && x <= 36) ?? null;
  return { waist, inseam };
}

const CATEGORY_BY_TYPE = {
  "Men's Polo": ['tops', 'men'], "Men's Quarterzip": ['tops', 'men'], "Men's T-Shirt": ['tops', 'men'],
  "Women's Polo": ['tops', 'women'], "Women's Quarterzip": ['tops', 'women'],
  'Hoodie': ['outerwear', null], "Men's Jacket": ['outerwear', 'men'],
  "Men's Pants": ['mens_pants', 'men'], "Men's Shorts": ['mens_pants', 'men'],
  "Women's Skort": ['womens_bottoms', 'women'], "Women's Pants": ['womens_bottoms', 'women'],
};
export const productCategory = (p) => CATEGORY_BY_TYPE[p?.type] ?? null;

const BB_INSEAMS = [30, 32, 34];
const variantParts = (title) => String(title).split('/').map((x) => x.replace(/["\s]/g, ''));
const LABELS = { tops: 'tops', outerwear: 'outerwear', mens_pants: "men's pants", womens_bottoms: "women's skorts and pants" };
const DEMOTE = { high: 'medium', medium: 'low', low: 'low' };

export function mapSize({ brand, category, dept = null, size, fit = null }, { table = loadSizeMap(), product = null } = {}) {
  const no = (reason) => ({ match: false, reason, fallback: 'size-guide', illustrative: true });
  const usual = isUsual(brand);
  const key = usual ? null : brandKey(brand, table);
  const known = Object.values(table.brands).map((b) => b.name).join(', ');
  if (!key && !usual) return no(`No size comparison for ${brand || 'that brand'}. We can compare ${known}. Say so, share the product's fit note, and ask for a chest or waist measurement (to check against the size guide) or their size in one of those brands. Don't name or hint at a Bad Birdie size, including which sizes are in stock, until they give one.`);
  const brandName = usual ? 'usual' : table.brands[key].name;

  const pc = productCategory(product);
  if (product && !pc) return no(`map_size covers ${Object.values(LABELS).join(', ')}, not ${product.type ?? 'this product'}. Use the size guide.`);
  const d = dept ?? (category === 'mens_pants' ? 'men' : category === 'womens_bottoms' ? 'women' : null) ?? pc?.[1] ?? product?.dept ?? null;
  const usualLadder = usual ? (category === 'mens_pants' ? 'waist' : d) : null;
  const t = usual
    ? (table.ladders[usualLadder] ? { brand: 'usual', category, dept: d, ladder: usualLadder, note: '', rows: Object.fromEntries(table.ladders[usualLadder].map((s) => [s, [s]])) } : null)
    : table.tables.find((x) => x.brand === key && x.category === category && (x.category === 'mens_pants' || x.dept === d));
  if (!t) return no(d || !['tops', 'outerwear'].includes(category) ? `No ${brandName} comparison for ${LABELS[category] ?? category}${d ? ` (${d})` : ''}. Use the size guide.` : 'Need to know men\'s or women\'s sizing for this comparison.');

  const ladder = table.ladders[t.ladder];
  let theirSize, inseam = null;
  if (t.ladder === 'waist') {
    const w = parseWaist(size);
    if (!w) return no(`Couldn't read a waist size from "${size}". Ask for their waist in inches.`);
    theirSize = String(w.waist);
    inseam = w.inseam;
  } else {
    theirSize = /^\d+$/.test(String(size).trim()) ? String(size).trim() : normLetter(size);
  }
  const row = theirSize && t.rows[theirSize];
  if (!row) return no(`No ${brandName} ${LABELS[category]} row for size "${size}". Use the size guide.`);

  const reason = [];
  let confidence = 'high';
  let pos = ladder.indexOf(row[0]) + (row.length > 1 ? 0.5 : 0);
  reason.push(usual ? `You usually wear ${theirSize}.` : row.length > 1
    ? `${t.note} Your ${brandName} ${theirSize} sits between our ${row[0]} and ${row[1]}.`
    : `${t.note} Your ${brandName} ${theirSize} is our ${row[0]}.`);

  if (fit === 'snug') { pos += 1; reason.push('You said it fits snug, so one size up.'); }
  else if (fit === 'loose') { pos -= 1; reason.push('You said it fits loose, so one size down.'); }
  else if (!fit) confidence = 'medium';

  if (product) {
    if (pc[0] !== category) { confidence = DEMOTE[confidence]; reason.push(`You compared ${LABELS[category]}, and this is ${LABELS[pc[0]]}, so treat it as a starting point.`); }
    for (const a of table.productAdjust) {
      if (!new RegExp(a.match).test(product.handle)) continue;
      const step = a.adjust.all ?? a.adjust[d] ?? 0;
      if (step) { pos += step; reason.push(`This one's fit note: ${a.note}`); }
    }
  }

  const clampIdx = (i) => Math.max(0, Math.min(ladder.length - 1, i));
  let lo = ladder[clampIdx(Math.floor(pos))], hi = ladder[clampIdx(Math.ceil(pos))];
  if (Math.floor(pos) < 0 || Math.ceil(pos) > ladder.length - 1) { confidence = 'low'; reason.push(`That's past the end of our range, so ${pos < 0 ? ladder[0] : ladder.at(-1)} is the closest.`); }
  let pick = hi, alternative = lo === hi ? null : lo;
  if (alternative) { confidence = confidence === 'high' ? 'medium' : confidence; reason.push(`Between ${lo} and ${hi}: ${hi} for more room, ${lo} for a closer fit.`); }

  // Does this product come in that size? Variant titles are "M", or "30\" / 32" (inseam / waist), or "27\" / M".
  let cardSize = null, inStock = null, needs = null;
  if (product?.variants?.length) {
    const offered = product.variants.filter((v) => variantParts(v.size).at(-1) === pick);
    if (!offered.length) {
      const sizes = [...new Set(product.variants.map((v) => variantParts(v.size).at(-1)))];
      const nearest = sizes.map((s) => [s, Math.abs(ladder.indexOf(s) - ladder.indexOf(pick))]).filter(([s]) => ladder.includes(s)).sort((a, b) => a[1] - b[1])[0]?.[0];
      if (!nearest) return no(`This product's sizes (${sizes.join(', ')}) don't follow the ${t.ladder} ladder. Use the size guide.`);
      reason.push(`This product doesn't come in ${pick}; ${nearest} is the closest.`);
      pick = nearest; alternative = null; confidence = 'low';
    }
    const opts = product.variants.filter((v) => variantParts(v.size).at(-1) === pick);
    let v = opts.length === 1 ? opts[0] : null;
    if (!v && opts.length > 1) {
      const want = t.ladder === 'waist' && inseam ? BB_INSEAMS.reduce((b, x) => (Math.abs(x - inseam) < Math.abs(b - inseam) ? x : b)) : null;
      v = want ? opts.find((o) => variantParts(o.size)[0] === String(want)) : null;
      if (v && want !== inseam) reason.push(`We don't make a ${inseam}" inseam; ${want}" is the closest.`);
      if (!v) needs = 'inseam';
    }
    if (v) { cardSize = variantParts(v.size).join('/'); inStock = !!v.available; }
  }

  return {
    match: true, brand: brandName, theirSize, size: pick, alternative, cardSize, inStock, needs, confidence,
    reason: reason.join(' '), illustrative: true, label: table.label,
  };
}

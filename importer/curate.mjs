// Picks a balanced subset of the imported catalog and normalizes it for loading.
// Usage: node importer/curate.mjs --slug badbirdie --count 100
// Reads brands/<slug>/products.json, writes brands/<slug>/curated.json.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => (a.startsWith('--') && acc.push([a.slice(2), arr[i + 1]]), acc), []),
);
const slug = args.slug || 'badbirdie';
const dir = join(process.cwd(), 'brands', slug);
const raw = JSON.parse(await readFile(join(dir, 'products.json'), 'utf8'));

// Category quotas sum to 100. Scaled if --count differs.
const QUOTAS = {
  "Men's Polo": 25, "Women's Polo": 14, Hat: 10, Hoodie: 6,
  "Men's Quarterzip": 5, "Women's Quarterzip": 5, "Men's Shorts": 5, "Women's Skort": 6,
  "Men's Pants": 4, "Men's Jacket": 4, 'Youth Polo': 4, "Men's T-Shirt": 3,
  Socks: 3, "Women's Pants": 2, Headcover: 2, 'Golf Glove': 1, Towel: 1,
};
const NORMALIZE = { Skort: "Women's Skort", Pant: "Men's Pants" };
const SKIP_TYPES = new Set(['membership', 'Gift Card']);

const count = Number(args.count || 100);
const total = Object.values(QUOTAS).reduce((a, b) => a + b, 0);
const onSale = (p) => p.variants.some((v) => v.compare_at_price && +v.compare_at_price > +v.price);
const inStockShare = (p) => p.variants.filter((v) => v.available).length / p.variants.length;

const byType = {};
for (const p of raw) {
  const type = NORMALIZE[p.product_type] || p.product_type;
  if (SKIP_TYPES.has(type) || !p.images.length) continue;
  // Keep a few partly out of stock items for stock scenarios, skip fully dead ones.
  if (inStockShare(p) === 0) continue;
  (byType[type] ||= []).push({ ...p, product_type: type });
}

const picked = [];
for (const [type, q] of Object.entries(QUOTAS)) {
  const want = Math.round((q / total) * count);
  const pool = (byType[type] || []).sort((a, b) => b.created_at.localeCompare(a.created_at));
  // Alternate full price and sale so each category has both.
  const full = pool.filter((p) => !onSale(p));
  const sale = pool.filter(onSale);
  const out = [];
  while (out.length < want && (full.length || sale.length)) {
    if (full.length) out.push(full.shift());
    if (out.length < want && sale.length) out.push(sale.shift());
  }
  picked.push(...out);
}

const clean = picked.slice(0, count).map((p) => ({
  sourceId: p.id,
  handle: p.handle,
  title: p.title,
  descriptionHtml: p.body_html || '',
  vendor: 'Bad Birdie',
  productType: p.product_type,
  tags: p.tags,
  options: p.options.map((o) => ({ name: o.name, values: o.values })),
  images: p.images.map((i) => ({ src: i.src.split('?')[0], alt: i.alt || p.title })),
  variants: p.variants.map((v) => ({
    sku: v.sku,
    options: [v.option1, v.option2, v.option3].filter((x) => x != null),
    price: v.price,
    compareAtPrice: v.compare_at_price && +v.compare_at_price > +v.price ? v.compare_at_price : null,
    grams: v.grams,
    available: v.available,
  })),
}));

await writeFile(join(dir, 'curated.json'), JSON.stringify(clean, null, 2));
const tally = clean.reduce((m, p) => ((m[p.productType] = (m[p.productType] || 0) + 1), m), {});
console.log(`Curated ${clean.length} products, ${clean.reduce((n, p) => n + p.variants.length, 0)} variants`);
console.log(`On sale: ${clean.filter((p) => p.variants.some((v) => v.compareAtPrice)).length}`);
console.log(`With out-of-stock variants: ${clean.filter((p) => p.variants.some((v) => !v.available)).length}`);
console.log(tally);

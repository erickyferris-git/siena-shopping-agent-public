// Catalog lookup for the generator. Joins curated.json (source data) with
// shopify-map.json (Shopify IDs written by loader/load-catalog.mjs).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const SLUG = 'badbirdie';
export const BRAND_DIR = join(process.cwd(), 'brands', SLUG);

// Sale prices in the store went live on this date. Orders before it paid the
// compare-at (full) price and are not final sale.
export const SALE_START = '2026-10-01';

const curated = JSON.parse(readFileSync(join(BRAND_DIR, 'curated.json'), 'utf8'));
const map = JSON.parse(readFileSync(join(BRAND_DIR, 'shopify-map.json'), 'utf8'));
const mapByHandle = Object.fromEntries(map.products.map((p) => [p.handle, p]));

export const products = curated.map((p) => {
  const m = mapByHandle[p.handle];
  if (!m) throw new Error(`Product ${p.handle} missing from shopify-map.json. Run loader/load-catalog.mjs first.`);
  return {
    handle: p.handle,
    title: p.title,
    productType: p.productType,
    productId: m.id,
    options: p.options.map((o) => o.name),
    variants: p.variants.map((v) => {
      const mv = m.variants.find((x) => x.sku === v.sku);
      return {
        sku: v.sku,
        variantId: mv?.id,
        options: v.options,
        price: Number(v.price),
        compareAtPrice: v.compareAtPrice ? Number(v.compareAtPrice) : null,
        available: v.available,
      };
    }),
  };
});
export const byHandle = Object.fromEntries(products.map((p) => [p.handle, p]));

// Resolve one line item. opts are option values in product option order,
// e.g. line('golf-pant-30-inseam-dark-forest', ['32"', '34'], date).
export function line(handle, opts, date, quantity = 1) {
  const p = byHandle[handle];
  if (!p) throw new Error(`Unknown handle ${handle}`);
  const want = Array.isArray(opts) ? opts : [opts];
  const v = p.variants.find((x) => x.options.join('|') === want.join('|'));
  if (!v) throw new Error(`No variant ${want.join('/')} on ${handle}. Has: ${p.variants.map((x) => x.options.join('/')).join(', ')}`);
  if (!v.variantId) throw new Error(`Variant ${v.sku} has no Shopify ID`);
  const onSale = v.compareAtPrice && date >= SALE_START;
  return {
    handle,
    title: p.title,
    variantTitle: v.options.join(' / '),
    sku: v.sku,
    variantId: v.variantId,
    productType: p.productType,
    quantity,
    price: onSale ? v.price : v.compareAtPrice || v.price,
    finalSale: !!onSale,
  };
}

export const isSale = (handle) => byHandle[handle].variants.some((v) => v.compareAtPrice);

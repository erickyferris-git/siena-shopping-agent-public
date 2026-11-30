// Product cards in the chat.
// The model lists handles in a hidden <products>a b</products> tag (see SYSTEM in chat.mjs). extractProducts strips it.
// A line may carry one item plus a short reason for the size after a pipe: `tour-skort-lush-out:M | runs small, so M`.
// The reason shows on the card as plain text (the widget never renders it as markup).
// Handles are only candidates: buildCards keeps a handle only if it's in the live catalog, so a made-up handle never
// becomes a card. Card data (photo, price, stock) comes from Shopify, not from the model.

const PRODUCTS_RX = /\s*<products>([\s\S]*?)<\/products>\s*/;
// handle, optionally :size (the size the agent recommends, written without spaces or quotes: tour-skort-lush-out:M, players-pant:27/M)
const ITEM = /^[a-z0-9][a-z0-9-]{0,120}(:[A-Za-z0-9/.]{1,16})?$/;
export const sizeKey = (s) => String(s ?? '').replace(/["\s]/g, '').toLowerCase();
export const MAX_CARDS = 4;

export const MAX_NOTE = 80;
// Plain text, one line, no angle brackets, at most MAX_NOTE characters (cut at a word).
export function cleanNote(raw) {
  let n = String(raw ?? '').replace(/[<>\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (n.length > MAX_NOTE) n = `${n.slice(0, MAX_NOTE - 1).replace(/\s+\S*$/, '')}…`;
  return n || null;
}

export function extractProducts(text) {
  const m = text.match(PRODUCTS_RX);
  if (!m) return { text, products: [], notes: {} };
  const items = [];
  const notes = {};
  for (const line of m[1].split('\n')) {
    const bar = line.indexOf('|');
    if (bar < 0) { items.push(...line.split(/[\s,]+/)); continue; }
    const item = line.slice(0, bar).trim();
    if (!ITEM.test(item)) continue;
    items.push(item);
    const note = cleanNote(line.slice(bar + 1));
    const handle = item.split(':')[0];
    if (note && !notes[handle]) notes[handle] = note;
  }
  const products = [...new Set(items.filter((h) => ITEM.test(h)))];
  const before = text.slice(0, m.index);
  const after = text.slice(m.index + m[0].length);
  return { text: (after ? `${before}\n${after}` : before).trim(), products, notes };
}

// catalog: Map handle -> { handle, title, type, image, price, compareAtPrice, available, finalSale, variants: [{ id, size, available, price }] }
// Each card carries the in-stock sizes for the add-to-cart picker, and the agent's size preselected when it's in stock.
// notes: { handle: reason } from extractProducts. A reason shows only when the agent's size is preselected, so it never
// explains a size the card can't offer.
export function buildCards(items, catalog, notes = {}) {
  const seen = new Set();
  return (items ?? []).map((it) => {
    const [handle, size] = String(it).split(':');
    const p = catalog.get(handle);
    if (!p || seen.has(handle)) return null;
    seen.add(handle);
    return { p, size };
  }).filter(Boolean).slice(0, MAX_CARDS).map(({ p, size }) => {
    const inStock = (p.variants ?? []).filter((v) => v.available);
    const pick = size ? (p.variants ?? []).find((v) => sizeKey(v.size) === sizeKey(size)) : null;
    const oneSize = inStock.length === 1 && /^(OS|Default Title)$/i.test(inStock[0].size);
    return {
    handle: p.handle,
    title: p.title,
    type: p.type ?? null,
    image: p.image ?? null,
    price: p.price,
    compareAtPrice: p.compareAtPrice && p.compareAtPrice > p.price ? p.compareAtPrice : null,
    available: !!p.available,
    finalSale: !!p.finalSale,
    url: `/products/${p.handle}`,
    sizes: inStock.map((v) => ({ id: v.id, size: v.size })),
    selected: pick?.available ? pick.id : oneSize ? inStock[0].id : null,
    requestedSoldOut: pick && !pick.available ? pick.size : null,
    why: pick?.available && notes?.[p.handle] ? notes[p.handle] : null,
  };
  });
}

// An item just changed in the shopper's order (confirm_order_change). Shows what's in the order now, with no size
// picker or Add to cart: it's already bought. items: [{ handle, size, was, order, giftNote }] from the tool, never the model.
export function buildOrderCards(items, catalog) {
  return (items ?? []).map((it) => {
    const p = catalog.get(it.handle);
    if (!p) return null;
    const v = (p.variants ?? []).find((x) => sizeKey(x.size) === sizeKey(it.size));
    return {
      kind: 'order',
      state: it.state === 'in' ? 'in' : 'changed',
      handle: p.handle,
      title: p.title,
      type: p.type ?? null,
      image: p.image ?? null,
      price: v?.price ?? p.price,
      url: `/products/${p.handle}`,
      size: it.size,
      was: it.was && sizeKey(it.was) !== sizeKey(it.size) ? it.was : null,
      order: it.order,
      giftNote: it.giftNote ? cleanNote(it.giftNote) : null,
    };
  }).filter(Boolean).slice(0, MAX_CARDS);
}

// Live card catalog from the Admin API. One query for all products, cached for 5 minutes.
const TTL = 5 * 60_000;
let cache = null;
export async function liveCardCatalog() {
  if (cache && Date.now() - cache.at < TTL) return cache.map;
  const { gql } = await import('../loader/shopify.mjs');
  const map = new Map();
  let after = null;
  do {
    const r = await gql(`query($after: String) { products(first: 100, after: $after, query: "status:active") {
      pageInfo { hasNextPage endCursor }
      nodes { handle title productType totalInventory
        featuredMedia { preview { image { url } } }
        priceRangeV2 { minVariantPrice { amount } }
        compareAtPriceRange { maxVariantCompareAtPrice { amount } }
        variants(first: 30) { nodes { legacyResourceId title price availableForSale inventoryQuantity } }
        finalSale: metafield(namespace: "siena", key: "final_sale") { value } } } }`, { after });
    for (const p of r.products.nodes) {
      const img = p.featuredMedia?.preview?.image?.url ?? null;
      map.set(p.handle, {
        handle: p.handle,
        title: p.title,
        type: p.productType || null,
        image: img ? `${img}${img.includes('?') ? '&' : '?'}width=240` : null,
        price: Number(p.priceRangeV2.minVariantPrice.amount),
        compareAtPrice: p.compareAtPriceRange?.maxVariantCompareAtPrice ? Number(p.compareAtPriceRange.maxVariantCompareAtPrice.amount) : null,
        available: p.totalInventory > 0,
        finalSale: p.finalSale?.value === 'true',
        variants: p.variants.nodes.map((v) => ({ id: Number(v.legacyResourceId), size: v.title, price: Number(v.price), available: v.availableForSale && v.inventoryQuantity > 0 })),
      });
    }
    after = r.products.pageInfo.hasNextPage ? r.products.pageInfo.endCursor : null;
  } while (after);
  cache = { at: Date.now(), map };
  return map;
}

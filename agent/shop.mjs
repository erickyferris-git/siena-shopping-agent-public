// Live Shopify reads for the agent: catalog, stock, policy pages, orders.
// Everything here is Admin GraphQL via loader/shopify.mjs. No synthetic files, except the ref -> customer gid map.
// Order dates: use processedAt. createdAt is the day the loader ran (Nov 20), not when the order was placed.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gql } from '../loader/shopify.mjs';

const ROOT = join(process.cwd(), 'brands', 'badbirdie');
const gidByRef = JSON.parse(readFileSync(join(ROOT, 'load-state', 'customers.json'), 'utf8'));
export const customerGid = (ref) => gidByRef[ref] ?? null;

// Fixture correction: Shopify sets fulfillment dates to when the loader ran and has no ETA field we can backdate.
// Ship, ETA and delivery dates come from the synthetic mirror, matched by order name. Everything else stays live.
const synthFulfillment = Object.fromEntries(
  JSON.parse(readFileSync(join(ROOT, 'synthetic', 'orders.json'), 'utf8')).filter((o) => o.fulfillment).map((o) => [o.name, o.fulfillment]),
);

// Fixture correction: refunds issued by order-change tests can't be reversed in Shopify. reset-orders.mjs records them here,
// and order reads leave them out, so a reset order looks the way the eval expects. Refunds made after the last reset still show.
const TEST_REFUNDS = join(ROOT, 'load-state', 'test-refunds.json');
const ignoredRefunds = () => new Set(existsSync(TEST_REFUNDS) ? Object.values(JSON.parse(readFileSync(TEST_REFUNDS, 'utf8'))).flat() : []);

const TTL = 60_000;
const cache = new Map();
const cached = async (key, fn) => {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
};
export const clearCache = () => cache.clear();

const money = (s) => (s == null ? null : Number(s));
const PRODUCT_FIELDS = `
  handle title productType tags descriptionHtml
  fit: metafield(namespace: "siena", key: "fit_note") { value }
  finalSale: metafield(namespace: "siena", key: "final_sale") { value }
  finalSaleNote: metafield(namespace: "siena", key: "final_sale_note") { value }
  variants(first: 20) { nodes { id title price compareAtPrice inventoryQuantity availableForSale
    restock: metafield(namespace: "siena", key: "restock_date") { value } } }`;

function shapeProduct(p) {
  const variants = p.variants.nodes.map((v) => ({
    id: v.id,
    size: v.title,
    price: money(v.price),
    compareAtPrice: money(v.compareAtPrice),
    inStock: v.inventoryQuantity,
    available: v.availableForSale && v.inventoryQuantity > 0,
    restockDate: v.restock?.value ?? null,
  }));
  const onSale = variants.some((v) => v.compareAtPrice && v.compareAtPrice > v.price);
  return {
    handle: p.handle,
    title: p.title,
    type: p.productType,
    dept: p.tags.find((t) => t.startsWith('dept:'))?.slice(5) ?? null,
    isNew: p.tags.includes('new') || p.tags.includes('new-arrival'),
    tags: p.tags,
    description: p.descriptionHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400),
    price: variants[0]?.price ?? null,
    compareAtPrice: onSale ? Math.max(...variants.map((v) => v.compareAtPrice ?? 0)) : null,
    onSale,
    finalSale: p.finalSale?.value === 'true',
    finalSaleNote: p.finalSaleNote?.value ?? (p.finalSale?.value === 'true' ? 'Final sale: no returns or exchanges.' : null),
    fitNote: p.fit?.value ?? null,
    variants,
  };
}

export function listProducts() {
  return cached('products', async () => {
    const out = [];
    let after = null;
    do {
      const r = await gql(`query($after: String) { products(first: 25, after: $after, query: "status:active") {
        pageInfo { hasNextPage endCursor } nodes { ${PRODUCT_FIELDS} } } }`, { after });
      out.push(...r.products.nodes.map(shapeProduct));
      after = r.products.pageInfo.hasNextPage ? r.products.pageInfo.endCursor : null;
    } while (after);
    return out;
  });
}

export async function getProduct(handle) {
  const all = await listProducts();
  return all.find((p) => p.handle === handle) ?? null;
}

export function listPages() {
  return cached('pages', async () => {
    const r = await gql(`{ pages(first: 25) { nodes { handle title body } } }`);
    return r.pages.nodes.map((p) => ({ handle: p.handle, title: p.title, text: p.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() }));
  });
}

// ---------- Orders ----------
const ORDER_FIELDS = `
  id name email processedAt displayFulfillmentStatus displayFinancialStatus cancelledAt note tags
  customAttributes { key value }
  customer { id }
  shippingLine { title originalPriceSet { shopMoney { amount } } }
  currentSubtotalPriceSet { shopMoney { amount } }
  currentTotalPriceSet { shopMoney { amount } }
  refunds { id totalRefundedSet { shopMoney { amount } } }
  shippingAddress { city provinceCode }
  lineItems(first: 30) { nodes { id name title variantTitle quantity currentQuantity sku
    originalUnitPriceSet { shopMoney { amount } }
    variant { id product { handle finalSale: metafield(namespace: "siena", key: "final_sale") { value } } } } }
  fulfillments { status createdAt displayStatus estimatedDeliveryAt deliveredAt trackingInfo { company number }
    fulfillmentLineItems(first: 30) { nodes { lineItem { name } quantity } } }
  fulfillmentOrders(first: 10) { nodes { id status lineItems(first: 30) { nodes { id remainingQuantity lineItem { id name } } } } }`;

function shapeOrder(o) {
  const ignored = ignoredRefunds();
  const refunded = o.refunds.filter((r) => !ignored.has(r.id)).reduce((t, r) => t + Number(r.totalRefundedSet.shopMoney.amount), 0);
  const financialStatus = refunded === 0 && o.displayFinancialStatus === 'PARTIALLY_REFUNDED' ? 'PAID' : o.displayFinancialStatus;
  const attrs = Object.fromEntries(o.customAttributes.map((a) => [a.key, a.value]));
  return {
    id: o.id,
    name: o.name,
    customerId: o.customer?.id ?? null,
    email: o.email ?? null,
    placedAt: attrs.siena_placed_at ?? o.processedAt, // see generator/generate.mjs: Shopify clamps future processedAt
    fulfillmentStatus: o.displayFulfillmentStatus,
    financialStatus,
    cancelled: !!o.cancelledAt,
    note: o.note,
    tags: o.tags.filter((t) => t !== 'synthetic' && t !== 'hero' && !t.startsWith('ref:')),
    gift: attrs.gift === 'true',
    giftNote: attrs.gift_note ?? null,
    attributes: Object.fromEntries(Object.entries(attrs).filter(([k]) => !k.startsWith('siena_'))),
    sienaConv: attrs.siena_conv ?? null,
    shipping: o.shippingLine ? { method: o.shippingLine.title, price: money(o.shippingLine.originalPriceSet.shopMoney.amount) } : null,
    shipTo: o.shippingAddress ? `${o.shippingAddress.city}, ${o.shippingAddress.provinceCode}` : null,
    subtotal: money(o.currentSubtotalPriceSet.shopMoney.amount),
    total: money(o.currentTotalPriceSet.shopMoney.amount),
    refunded,
    lines: o.lineItems.nodes.filter((l) => l.currentQuantity > 0).map((l) => ({
      lineItemId: l.id,
      title: l.title,
      size: l.variantTitle,
      handle: l.variant?.product.handle ?? null,
      variantId: l.variant?.id ?? null,
      quantity: l.currentQuantity,
      unitPrice: money(l.originalUnitPriceSet.shopMoney.amount),
      finalSale: l.variant?.product.finalSale?.value === 'true',
    })),
    shipments: o.fulfillments.map((f) => ({
      status: f.displayStatus ?? f.status,
      carrier: f.trackingInfo[0]?.company ?? null,
      tracking: f.trackingInfo[0]?.number ?? null,
      shippedAt: synthFulfillment[o.name]?.shippedAt ?? f.createdAt,
      eta: f.estimatedDeliveryAt ?? synthFulfillment[o.name]?.eta ?? null,
      deliveredAt: f.deliveredAt ?? synthFulfillment[o.name]?.deliveredAt ?? null,
      items: f.fulfillmentLineItems.nodes.map((n) => `${n.lineItem.name} x${n.quantity}`),
    })),
    fulfillmentOrders: o.fulfillmentOrders.nodes.map((fo) => ({
      id: fo.id,
      status: fo.status,
      lines: fo.lineItems.nodes.filter((l) => l.remainingQuantity > 0).map((l) => ({ id: l.id, lineItemId: l.lineItem.id, name: l.lineItem.name, remaining: l.remainingQuantity })),
    })),
  };
}

export async function ordersForCustomer(gid, { first = 10 } = {}) {
  const num = String(gid).split('/').pop();
  const r = await gql(`query($q: String!, $n: Int!) { orders(first: $n, query: $q, sortKey: PROCESSED_AT, reverse: true) { nodes { ${ORDER_FIELDS} } } }`,
    { q: `customer_id:${num}`, n: first });
  return r.orders.nodes.map(shapeOrder);
}

// Orders placed from a cart a chat touched (cart attribute siena_conv), for the metrics funnel. Newest first.
// Search can't filter on cart attributes, so this reads recent orders and keeps the tagged ones.
export async function chatOrders({ since = null, first = 250 } = {}) {
  const q = since ? `processed_at:>=${since.slice(0, 10)}` : '';
  const r = await gql(`query($q: String!, $n: Int!) { orders(first: $n, query: $q, sortKey: PROCESSED_AT, reverse: true) { nodes { ${ORDER_FIELDS} } } }`, { q, n: first });
  return r.orders.nodes.map(shapeOrder).filter((o) => o.sienaConv && !o.cancelled)
    // email and customerId stay in memory for agent/pending.mjs promoteFromOrders; reports don't log them.
    .map((o) => ({ name: o.name, placedAt: o.placedAt, conv: o.sienaConv, total: o.total, refunded: o.refunded, handles: o.lines.map((l) => l.handle).filter(Boolean), email: o.email, customerId: o.customerId }));
}

// Every order whose cart carried siena_group (the widget writes it on each visit, with or without a chat), for the
// Siena vs holdout comparison (agent/experiment.mjs). Light fields only, paged, up to `max` orders. No customer data.
export async function groupOrders({ since = null, max = 5000 } = {}) {
  const q = since ? `processed_at:>=${since.slice(0, 10)}` : '';
  const out = [];
  let after = null;
  do {
    const r = await gql(`query($q: String!, $after: String) { orders(first: 250, after: $after, query: $q, sortKey: PROCESSED_AT, reverse: true) {
      nodes { name processedAt cancelledAt email customer { id } customAttributes { key value } currentTotalPriceSet { shopMoney { amount } } refunds { id totalRefundedSet { shopMoney { amount } } } }
      pageInfo { hasNextPage endCursor } } }`, { q, after });
    const ignored = ignoredRefunds();
    for (const o of r.orders.nodes) {
      const attrs = Object.fromEntries(o.customAttributes.map((x) => [x.key, x.value]));
      if (!attrs.siena_group || o.cancelledAt) continue;
      out.push({
        name: o.name, placedAt: attrs.siena_placed_at ?? o.processedAt, group: attrs.siena_group, vh: attrs.siena_vh || null, conv: attrs.siena_conv ?? null,
        email: o.email ?? null, customerId: o.customer?.id ?? null, // in memory only, for agent/history.mjs links; never logged
        total: money(o.currentTotalPriceSet.shopMoney.amount),
        refunded: o.refunds.filter((x) => !ignored.has(x.id)).reduce((t, x) => t + Number(x.totalRefundedSet.shopMoney.amount), 0),
      });
    }
    after = r.orders.pageInfo.hasNextPage ? r.orders.pageInfo.endCursor : null;
  } while (after && out.length < max);
  return out;
}

export async function orderByName(name) {
  const n = '#' + String(name).trim().replace(/^#/, '');
  const r = await gql(`query($q: String!) { orders(first: 1, query: $q) { nodes { ${ORDER_FIELDS} } } }`, { q: `name:${n}` });
  const o = r.orders.nodes.find((x) => x.name === n);
  return o ? shapeOrder(o) : null;
}

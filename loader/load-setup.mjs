// Store setup on top of the catalog: policy pages, discounts, fit/restock/final-sale
// metafields, and stock overrides for the built-in agent problems.
// Usage: node --env-file=.env loader/load-setup.mjs [--only pages,discounts,metafields,stock]
// Idempotent. Rerun after loader/load-catalog.mjs, which resets stock.
import { gql, check, readJson, opt, SYN, BRAND_DIR, locationId } from './shopify.mjs';
import { join } from 'node:path';

const cfg = readJson(join(SYN, 'store-config.json'));
const map = readJson(join(BRAND_DIR, 'shopify-map.json'));
const only = opt('only', 'pages,discounts,metafields,stock').split(',');
const byHandle = Object.fromEntries(map.products.map((p) => [p.handle, p]));
const variantOf = (handle, options) => byHandle[handle].variants.find((v) => v.options.join('|') === options.join('|'));

async function pages() {
  for (const p of cfg.pages) {
    const found = await gql('query($q: String!) { pages(first: 1, query: $q) { nodes { id } } }', { q: `handle:${p.handle}` });
    const id = found.pages.nodes[0]?.id;
    const page = { title: p.title, handle: p.handle, body: p.body, isPublished: true };
    if (id) check((await gql('mutation($id: ID!, $page: PageUpdateInput!) { pageUpdate(id: $id, page: $page) { userErrors { field message } } }', { id, page })).pageUpdate, p.handle);
    else check((await gql('mutation($page: PageCreateInput!) { pageCreate(page: $page) { userErrors { field message } } }', { page })).pageCreate, p.handle);
    console.log(`Page ${p.handle}: ${id ? 'updated' : 'created'}`);
  }
}

async function discounts() {
  const startsAt = '2025-11-01T00:00:00Z';
  const existing = await gql('{ discountNodes(first: 50) { nodes { id discount { __typename ... on DiscountCodeBasic { title } ... on DiscountAutomaticFreeShipping { title } } } } }');
  const titles = new Set(existing.discountNodes.nodes.map((n) => n.discount.title));
  const notSale = { all: true }; // Sale exclusion is a policy rule the agent enforces; Shopify basic codes can't exclude compare-at items.
  for (const d of cfg.discounts.filter((x) => x.code)) {
    if (titles.has(d.code)) { console.log(`Discount ${d.code}: exists`); continue; }
    // BF25 runs Nov 27 to Nov 30 ET for the agent, but goes live in Shopify early so demo checkouts work in rehearsal.
    // It ends at midnight ET after Cyber Monday.
    const window = d.validTo ? { startsAt: '2026-11-20T00:00:00Z', endsAt: '2026-12-01T05:00:00Z' } : { startsAt };
    const input = {
      title: d.code, code: d.code, ...window,
      context: { all: 'ALL' },
      customerGets: { value: { percentage: d.percentage / 100 }, items: notSale },
      appliesOncePerCustomer: d.code === 'WELCOME10',
      combinesWith: { productDiscounts: false, orderDiscounts: false, shippingDiscounts: true },
    };
    check((await gql('mutation($input: DiscountCodeBasicInput!) { discountCodeBasicCreate(basicCodeDiscount: $input) { userErrors { field message } } }', { input })).discountCodeBasicCreate, d.code);
    console.log(`Discount ${d.code}: created`);
  }
  const fsTitle = 'Free shipping over $100';
  if (titles.has(fsTitle)) { console.log(`Discount ${fsTitle}: exists`); return; }
  const fs = {
    title: fsTitle, startsAt, destination: { all: true },
    minimumRequirement: { subtotal: { greaterThanOrEqualToSubtotal: cfg.policy.freeShippingThreshold } },
    combinesWith: { productDiscounts: true, orderDiscounts: true, shippingDiscounts: false },
  };
  check((await gql('mutation($fs: DiscountAutomaticFreeShippingInput!) { discountAutomaticFreeShippingCreate(freeShippingAutomaticDiscount: $fs) { userErrors { field message } } }', { fs })).discountAutomaticFreeShippingCreate, fsTitle);
  console.log(`Discount ${fsTitle}: created`);
}

async function metafields() {
  const sets = [];
  const finalSale = new Set(cfg.finalSaleHandles);
  for (const p of map.products) {
    const fit = cfg.fitNotes.find((f) => new RegExp(f.match).test(p.handle));
    if (fit) sets.push({ ownerId: p.id, namespace: 'siena', key: 'fit_note', type: 'single_line_text_field', value: fit.note });
    sets.push({ ownerId: p.id, namespace: 'siena', key: 'final_sale', type: 'boolean', value: String(finalSale.has(p.handle) || /socks/.test(p.handle)) });
    if (/socks/.test(p.handle)) sets.push({ ownerId: p.id, namespace: 'siena', key: 'final_sale_note', type: 'single_line_text_field', value: 'Final sale once opened.' });
  }
  for (const o of cfg.stockOverrides.filter((x) => x.restockDate)) {
    sets.push({ ownerId: variantOf(o.handle, o.options).id, namespace: 'siena', key: 'restock_date', type: 'date', value: o.restockDate });
  }
  for (let i = 0; i < sets.length; i += 25) {
    check((await gql('mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { userErrors { field message } } }', { m: sets.slice(i, i + 25) })).metafieldsSet, 'metafieldsSet');
  }
  console.log(`Metafields: ${sets.length} set`);
}

async function stock() {
  const loc = await locationId();
  const quantities = [];
  for (const o of cfg.stockOverrides) {
    const v = variantOf(o.handle, o.options);
    const d = await gql('query($id: ID!) { productVariant(id: $id) { inventoryItem { id } } }', { id: v.id });
    quantities.push({ inventoryItemId: d.productVariant.inventoryItem.id, locationId: loc, quantity: o.quantity, changeFromQuantity: null });
  }
  const r = await gql(`mutation($input: InventorySetQuantitiesInput!, $key: String!) {
    inventorySetQuantities(input: $input) @idempotent(key: $key) { userErrors { field message code } }
  }`, { input: { name: 'available', reason: 'correction', quantities }, key: crypto.randomUUID() });
  check(r.inventorySetQuantities, 'inventorySetQuantities');
  console.log(`Stock: ${quantities.length} variants set`);
}

for (const [name, fn] of Object.entries({ pages, discounts, metafields, stock })) {
  if (!only.includes(name)) continue;
  try { await fn(); } catch (e) { console.error(`${name} FAILED: ${e.message}`); process.exitCode = 1; }
}

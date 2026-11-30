// Loads brands/<slug>/curated.json into a Shopify dev store.
// Auth: Dev Dashboard app, client credentials grant. Admin GraphQL 2026-10.
// Usage: node --env-file=.env loader/load-catalog.mjs --slug badbirdie [--dry-run] [--limit 5]
// .env needs SHOPIFY_STORE (xxx.myshopify.com), SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET.
// Upserts by handle, so reruns update in place. Writes brands/<slug>/shopify-map.json.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const slug = opt('slug', 'badbirdie');
const limit = Number(opt('limit', 0));
const dryRun = flag('dry-run');
const dir = join(process.cwd(), 'brands', slug);
const API = '2026-10';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Deterministic stock numbers so reruns give the same store.
let seed = 20261118;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const qty = () => 3 + Math.floor(rand() * 38);

// Department and group tags drive the smart collections.
function extraTags(p) {
  const t = p.productType;
  const tags = [];
  if (t.startsWith("Men's")) tags.push('dept:men');
  if (t.startsWith("Women's")) tags.push('dept:women');
  if (t.startsWith('Youth')) tags.push('dept:youth');
  if (['Hat', 'Headcover', 'Socks', 'Golf Glove', 'Towel'].includes(t)) tags.push('dept:accessories');
  if (t === 'Hoodie') tags.push(/women/i.test(p.title) ? 'dept:women' : 'dept:men');
  if (/Polo/.test(t)) tags.push('group:polos');
  if (/Hoodie|Quarterzip|Jacket|Sweatshirt/.test(t)) tags.push('group:outerwear');
  if (/Shorts|Pants|Skort/.test(t)) tags.push('group:bottoms');
  if (['Hat', 'Headcover'].includes(t)) tags.push('group:headwear');
  if (p.variants.some((v) => v.compareAtPrice)) tags.push('sale');
  if (p.tags.includes('FW26-New') || p.tags.includes('new')) tags.push('new-arrival');
  return tags;
}

const COLLECTIONS = [
  ['Men', 'mens', 'dept:men'],
  ['Women', 'womens', 'dept:women'],
  ['Youth', 'youth', 'dept:youth'],
  ['Polos', 'polos', 'group:polos'],
  ['Outerwear', 'outerwear', 'group:outerwear'],
  ['Bottoms', 'bottoms', 'group:bottoms'],
  ['Headwear', 'headwear', 'group:headwear'],
  ['Accessories', 'accessories', 'dept:accessories'],
  ['Sale', 'sale', 'sale'],
  ['New Arrivals', 'new-arrivals', 'new-arrival'],
];

async function getToken() {
  const { SHOPIFY_STORE, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET } = process.env;
  if (!SHOPIFY_STORE || !SHOPIFY_CLIENT_ID || !SHOPIFY_CLIENT_SECRET) {
    throw new Error('Set SHOPIFY_STORE, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET in .env');
  }
  const res = await fetch(`https://${SHOPIFY_STORE}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: SHOPIFY_CLIENT_ID, client_secret: SHOPIFY_CLIENT_SECRET }),
  });
  if (!res.ok) throw new Error(`Token request failed: ${res.status} ${await res.text()}`);
  const { access_token, scope } = await res.json();
  console.log(`Token ok. Scopes: ${scope}`);
  return access_token;
}

let token;
async function gql(query, variables = {}) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await fetch(`https://${process.env.SHOPIFY_STORE}/admin/api/${API}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 401) { token = await getToken(); continue; } // token expired mid-run
    if (res.status === 429 || res.status >= 500) { await sleep(2000 * attempt); continue; }
    let body;
    try { body = JSON.parse(await res.text()); } catch { await sleep(2000 * attempt); continue; } // e.g. "stream timeout"
    if (body.errors?.some((e) => e.extensions?.code === 'THROTTLED')) { await sleep(2000 * attempt); continue; }
    if (body.errors) throw new Error(JSON.stringify(body.errors));
    const avail = body.extensions?.cost?.throttleStatus?.currentlyAvailable;
    if (avail != null && avail < 200) await sleep(1500);
    return body.data;
  }
  throw new Error('GraphQL retries exhausted');
}

const PRODUCT_SET = `mutation($identifier: ProductSetIdentifiers, $input: ProductSetInput!) {
  productSet(identifier: $identifier, input: $input, synchronous: true) {
    product { id handle variants(first: 100) { nodes { id sku } } }
    userErrors { field message code }
  }
}`;

function toInput(p, locationId) {
  const optNames = p.options.map((o) => o.name);
  return {
    handle: p.handle,
    title: p.title,
    descriptionHtml: p.descriptionHtml,
    vendor: p.vendor,
    productType: p.productType,
    status: 'ACTIVE',
    tags: [...new Set([...p.tags, ...extraTags(p)])],
    productOptions: p.options.map((o, i) => ({ name: o.name, position: i + 1, values: o.values.map((name) => ({ name })) })),
    files: p.images.map((img) => ({ originalSource: img.src, alt: img.alt, contentType: 'IMAGE' })),
    variants: p.variants.map((v) => ({
      optionValues: v.options.map((name, i) => ({ optionName: optNames[i], name })),
      price: v.price,
      compareAtPrice: v.compareAtPrice,
      inventoryPolicy: 'DENY',
      inventoryItem: {
        sku: v.sku,
        tracked: true,
        ...(v.grams ? { measurement: { weight: { value: v.grams, unit: 'GRAMS' } } } : {}),
      },
      inventoryQuantities: [{ locationId, name: 'available', quantity: v.available ? qty() : 0 }],
    })),
  };
}

async function ensureCollections(publicationId) {
  const out = [];
  for (const [title, handle, tag] of COLLECTIONS) {
    const found = await gql(`query($q: String!) { collections(first: 1, query: $q) { nodes { id } } }`, { q: `handle:${handle}` });
    let id = found.collections.nodes[0]?.id;
    if (!id) {
      const r = await gql(
        `mutation($input: CollectionInput!) { collectionCreate(input: $input) { collection { id } userErrors { field message } } }`,
        { input: { title, handle, ruleSet: { appliedDisjunctively: false, rules: [{ column: 'TAG', relation: 'EQUALS', condition: tag }] } } },
      );
      if (r.collectionCreate.userErrors.length) throw new Error(JSON.stringify(r.collectionCreate.userErrors));
      id = r.collectionCreate.collection.id;
    }
    if (publicationId) await publish(id, publicationId);
    out.push({ title, handle, id });
    console.log(`Collection ${title}: ${id}`);
  }
  return out;
}

async function publish(id, publicationId) {
  const r = await gql(
    `mutation($id: ID!, $input: [PublicationInput!]!) { publishablePublish(id: $id, input: $input) { userErrors { field message } } }`,
    { id, input: [{ publicationId }] },
  );
  const errs = r.publishablePublish.userErrors;
  if (errs.length) console.warn(`  publish warning ${id}: ${JSON.stringify(errs)}`);
}

// Main
let products = JSON.parse(await readFile(join(dir, 'curated.json'), 'utf8'));
if (limit) products = products.slice(0, limit);

if (dryRun) {
  const sample = toInput(products[0], 'gid://shopify/Location/0');
  console.log(JSON.stringify({ ...sample, descriptionHtml: sample.descriptionHtml.slice(0, 80) + '...', variants: sample.variants.slice(0, 2) }, null, 2));
  console.log(`Dry run: ${products.length} products would load.`);
  process.exit(0);
}

token = await getToken();
const meta = await gql(`{
  shop { name myshopifyDomain }
  locations(first: 5) { nodes { id name isActive } }
  publications(first: 10) { nodes { id name } }
}`);
const location = meta.locations.nodes.find((l) => l.isActive);
const onlineStore = meta.publications.nodes.find((p) => p.name === 'Online Store');
console.log(`Shop: ${meta.shop.name} (${meta.shop.myshopifyDomain}). Location: ${location.name}. Online Store: ${onlineStore?.id || 'not found'}`);

const map = { store: meta.shop.myshopifyDomain, loadedAt: new Date().toISOString(), products: [] };
const failures = [];
for (const [i, p] of products.entries()) {
  try {
    const r = await gql(PRODUCT_SET, { identifier: { handle: p.handle }, input: toInput(p, location.id) });
    const { product, userErrors } = r.productSet;
    if (userErrors.length) throw new Error(JSON.stringify(userErrors));
    if (onlineStore) await publish(product.id, onlineStore.id);
    map.products.push({
      handle: p.handle, title: p.title, productType: p.productType, id: product.id,
      variants: product.variants.nodes.map((v) => {
        const src = p.variants.find((s) => s.sku === v.sku);
        return { id: v.id, sku: v.sku, options: src?.options, price: src?.price, compareAtPrice: src?.compareAtPrice, available: src?.available };
      }),
    });
    console.log(`[${i + 1}/${products.length}] ${p.title}`);
  } catch (e) {
    failures.push({ handle: p.handle, error: e.message });
    console.error(`[${i + 1}/${products.length}] FAILED ${p.handle}: ${e.message}`);
  }
  await sleep(400);
}

map.collections = await ensureCollections(onlineStore?.id);
await writeFile(join(dir, 'shopify-map.json'), JSON.stringify(map, null, 2));
if (failures.length) await writeFile(join(dir, 'load-failures.json'), JSON.stringify(failures, null, 2));
console.log(`Done. Loaded ${map.products.length}, failed ${failures.length}. Map at brands/${slug}/shopify-map.json`);

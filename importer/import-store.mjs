// Read-only importer for a public Shopify storefront catalog.
// Usage: node importer/import-store.mjs --store www.badbirdie.com --slug badbirdie
// Pulls /products.json and /collections.json, about 1 request per second.
// Never creates carts or checkouts. Output goes to brands/<slug>/ (git-ignored).
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1]]);
    return acc;
  }, []),
);
const store = args.store || 'www.badbirdie.com';
const slug = args.slug || store.replace(/^www\./, '').split('.')[0];
const outDir = join(process.cwd(), 'brands', slug);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (catalog-research; read-only)';

async function getJson(path) {
  const url = `https://${store}${path}`;
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (res.ok) return res.json();
    if (res.status === 429 || res.status >= 500) {
      await sleep(2000 * attempt);
      continue;
    }
    throw new Error(`${res.status} on ${url}`);
  }
  throw new Error(`gave up on ${url}`);
}

async function paginate(path, key) {
  const all = [];
  for (let page = 1; page < 50; page++) {
    const data = await getJson(`${path}?limit=250&page=${page}`);
    const items = data[key] || [];
    console.log(`${path} page ${page}: ${items.length}`);
    all.push(...items);
    await sleep(1100);
    if (items.length < 250) break;
  }
  return all;
}

await mkdir(outDir, { recursive: true });
const products = await paginate('/products.json', 'products');
const collections = await paginate('/collections.json', 'collections');
await writeFile(join(outDir, 'products.json'), JSON.stringify(products, null, 2));
await writeFile(join(outDir, 'collections.json'), JSON.stringify(collections, null, 2));
await writeFile(
  join(outDir, 'meta.json'),
  JSON.stringify({ store, fetchedAt: new Date().toISOString(), products: products.length, collections: collections.length }, null, 2),
);
console.log(`Saved ${products.length} products, ${collections.length} collections to ${outDir}`);

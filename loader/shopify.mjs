// Shared Admin GraphQL client. Client credentials grant, token refreshed per run and on 401.
// Run loaders with: node --env-file=.env loader/<script>.mjs
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';

export const API = '2026-10';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const args = process.argv.slice(2);
export const flag = (n) => args.includes(`--${n}`);
export const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
export const BRAND_DIR = join(process.cwd(), 'brands', opt('slug', 'badbirdie'));
export const SYN = join(BRAND_DIR, 'synthetic');
export const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

let token;
export async function getToken() {
  const { SHOPIFY_STORE, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET } = process.env;
  if (!SHOPIFY_STORE || !SHOPIFY_CLIENT_ID || !SHOPIFY_CLIENT_SECRET) throw new Error('Set SHOPIFY_STORE, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET in .env');
  const res = await fetch(`https://${SHOPIFY_STORE}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: SHOPIFY_CLIENT_ID, client_secret: SHOPIFY_CLIENT_SECRET }),
  });
  if (!res.ok) throw new Error(`Token request failed: ${res.status} ${await res.text()}`);
  token = (await res.json()).access_token;
  return token;
}

export async function gql(query, variables = {}) {
  if (!token) await getToken();
  for (let attempt = 1; attempt <= 6; attempt++) {
    const res = await fetch(`https://${process.env.SHOPIFY_STORE}/admin/api/${API}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 401) { await getToken(); continue; }
    if (res.status === 429 || res.status >= 500) { await sleep(2000 * attempt); continue; }
    let body;
    try { body = JSON.parse(await res.text()); } catch { await sleep(2000 * attempt); continue; }
    if (body.errors?.some((e) => e.extensions?.code === 'THROTTLED')) { await sleep(2000 * attempt); continue; }
    if (body.errors) throw new Error(JSON.stringify(body.errors));
    const avail = body.extensions?.cost?.throttleStatus?.currentlyAvailable;
    if (avail != null && avail < 200) await sleep(1500);
    return body.data;
  }
  throw new Error('GraphQL retries exhausted');
}

// Throws on userErrors so callers can log and continue.
export function check(payload, label) {
  const errs = payload?.userErrors || [];
  if (errs.length) throw new Error(`${label}: ${JSON.stringify(errs)}`);
  return payload;
}

// Resume state: a JSON map saved after every write.
export function state(name) {
  const p = join(BRAND_DIR, 'load-state', `${name}.json`);
  mkdirSync(dirname(p), { recursive: true });
  const data = existsSync(p) ? readJson(p) : {};
  return { data, save: () => writeFileSync(p, JSON.stringify(data, null, 2)) };
}

export async function locationId() {
  const d = await gql('{ locations(first: 5) { nodes { id isActive } } }');
  return d.locations.nodes.find((l) => l.isActive).id;
}

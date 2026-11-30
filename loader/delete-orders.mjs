// Deletes the synthetic orders (tag:synthetic) so a regenerated dataset can load with the same order names.
// Usage: node --env-file=.env loader/delete-orders.mjs [--dry]
// Touches only orders tagged synthetic. Clears load-state/orders.json and test-refunds.json after a real run.
// Then run loader/load-orders.mjs (~40 min at 5 per minute).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gql, check, flag, sleep, BRAND_DIR } from './shopify.mjs';

const dry = flag('dry');
const found = [];
for (let after = null; ;) {
  const d = await gql(`query($after: String) { orders(first: 100, after: $after, query: "tag:synthetic") {
    nodes { id name tags } pageInfo { hasNextPage endCursor } } }`, { after });
  found.push(...d.orders.nodes.filter((o) => o.tags.includes('synthetic')));
  if (!d.orders.pageInfo.hasNextPage) break;
  after = d.orders.pageInfo.endCursor;
}
console.log(`${found.length} synthetic orders${dry ? ' (dry run, nothing deleted)' : ''}`);
if (dry) process.exit(0);

let failed = 0;
for (const o of found) {
  try {
    check((await gql('mutation($id: ID!) { orderDelete(orderId: $id) { deletedId userErrors { field message } } }', { id: o.id })).orderDelete, o.name);
  } catch (e) { failed++; console.error(`${o.name}: ${e.message}`); }
  await sleep(250);
}
console.log(`Deleted ${found.length - failed}, failed ${failed}`);
if (!failed) {
  writeFileSync(join(BRAND_DIR, 'load-state', 'orders.json'), '{}\n');
  writeFileSync(join(BRAND_DIR, 'load-state', 'test-refunds.json'), '{}\n');
  console.log('Cleared load-state/orders.json and test-refunds.json');
}

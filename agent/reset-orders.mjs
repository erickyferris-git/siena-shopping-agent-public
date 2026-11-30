// Puts unfulfilled hero orders back to their synthetic state after demo or test order changes.
// Usage: node --env-file=.env agent/reset-orders.mjs [--dry]
// Restores lines (orderEdit), releases holds and merges split fulfillment orders, restores tags, note and attributes.
// Refunds can't be reversed. Any refund issued stays on the order and is reported here.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gql, check, flag } from '../loader/shopify.mjs';
import { orderByName } from './shop.mjs';

const dry = flag('dry');
const orders = JSON.parse(readFileSync(join(process.cwd(), 'brands', 'badbirdie', 'synthetic', 'orders.json'), 'utf8'))
  .filter((o) => o.hero && !o.fulfillment);

const TEST_REFUNDS = join(process.cwd(), 'brands', 'badbirdie', 'load-state', 'test-refunds.json');
const testRefunds = existsSync(TEST_REFUNDS) ? JSON.parse(readFileSync(TEST_REFUNDS, 'utf8')) : {};

for (const want of orders) {
  const o = await orderByName(want.name);
  const fixes = [], notes = [];
  const wantQty = Object.fromEntries(want.lines.map((l) => [l.variantId, l.quantity]));
  const haveQty = Object.fromEntries(o.lines.map((l) => [l.variantId, l.quantity]));
  const linesDiffer = JSON.stringify(Object.entries(wantQty).sort()) !== JSON.stringify(Object.entries(haveQty).sort());

  if (linesDiffer) {
    fixes.push('lines');
    if (!dry) {
      const calc = check((await gql(`mutation($id: ID!) { orderEditBegin(id: $id) { calculatedOrder { id lineItems(first: 50) { nodes { id quantity variant { id } } } } userErrors { field message } } }`,
        { id: o.id })).orderEditBegin, 'orderEditBegin').calculatedOrder;
      for (const l of calc.lineItems.nodes.filter((x) => x.quantity > 0 && wantQty[x.variant?.id] !== x.quantity)) {
        check((await gql(`mutation($id: ID!, $l: ID!, $q: Int!) { orderEditSetQuantity(id: $id, lineItemId: $l, quantity: $q, restock: true) { userErrors { field message } } }`,
          { id: calc.id, l: l.id, q: wantQty[l.variant?.id] ?? 0 })).orderEditSetQuantity, 'setQuantity');
      }
      const present = new Set(calc.lineItems.nodes.filter((x) => x.quantity > 0).map((x) => x.variant?.id));
      for (const [v, q] of Object.entries(wantQty).filter(([v]) => !present.has(v))) {
        check((await gql(`mutation($id: ID!, $v: ID!, $q: Int!) { orderEditAddVariant(id: $id, variantId: $v, quantity: $q, allowDuplicates: true) { userErrors { field message } } }`,
          { id: calc.id, v, q })).orderEditAddVariant, 'addVariant');
      }
      check((await gql(`mutation($id: ID!) { orderEditCommit(id: $id, notifyCustomer: false, staffNote: "reset-orders") { userErrors { field message } } }`, { id: calc.id })).orderEditCommit, 'commit');
    }
  }

  // Fulfillment orders: release holds, then merge back into one.
  const fos = (await gql(`query($id: ID!) { order(id: $id) { fulfillmentOrders(first: 10) { nodes { id status supportedActions { action } lineItems(first: 30) { nodes { id remainingQuantity } } } } } }`, { id: o.id }))
    .order.fulfillmentOrders.nodes;
  for (const fo of fos.filter((f) => f.status === 'ON_HOLD')) {
    fixes.push('release-hold');
    if (!dry) check((await gql(`mutation($id: ID!) { fulfillmentOrderReleaseHold(id: $id) { userErrors { field message } } }`, { id: fo.id })).fulfillmentOrderReleaseHold, 'releaseHold');
  }
  const open = fos.filter((f) => ['OPEN', 'ON_HOLD'].includes(f.status) && f.lineItems.nodes.some((l) => l.remainingQuantity > 0));
  // Fulfillment orders created by an order edit can't be merged (no MERGE action). Harmless while unfulfilled, so skip them.
  const mergeable = open.length > 1 && open.every((f) => f.supportedActions.some((a) => a.action === 'MERGE'));
  if (open.length > 1 && !mergeable) notes.push(`${open.length} fulfillment orders left as is (Shopify won't merge edit-created ones)`);
  if (mergeable) {
    fixes.push('merge');
    if (!dry) {
      const mergeIntents = open.map((f) => ({ fulfillmentOrderId: f.id, fulfillmentOrderLineItems: f.lineItems.nodes.filter((l) => l.remainingQuantity > 0).map((l) => ({ id: l.id, quantity: l.remainingQuantity })) }));
      check((await gql(`mutation($m: [FulfillmentOrderMergeInput!]!) { fulfillmentOrderMerge(fulfillmentOrderMergeInputs: $m) { userErrors { field message } } }`,
        { m: [{ mergeIntents }] })).fulfillmentOrderMerge, 'merge');
    }
  }

  // Tags, note, attributes.
  const wantTags = ['synthetic', 'hero', `ref:${want.ref}`, ...want.tags];
  const extra = o.tags.filter((t) => !wantTags.includes(t));
  const missing = want.tags.filter((t) => !o.tags.includes(t));
  // shopOrder hides siena_* attributes (dm token, placed_at), so compare without them; the update still writes them all.
  const visible = want.attributes.filter((a) => !a.key.startsWith('siena_'));
  const attrsDiffer = JSON.stringify(visible) !== JSON.stringify(Object.entries(o.attributes).map(([key, value]) => ({ key, value })));
  if (extra.length || missing.length || o.note !== want.note || attrsDiffer) {
    fixes.push('tags/note/attributes');
    if (!dry) {
      check((await gql(`mutation($input: OrderInput!) { orderUpdate(input: $input) { userErrors { field message } } }`,
        { input: { id: o.id, note: want.note, tags: wantTags, customAttributes: want.attributes } })).orderUpdate, 'orderUpdate');
    }
  }

  // Refunds can't be reversed. Record them so order reads hide them (see shop.mjs). Synthetic unfulfilled orders have none.
  const refunds = (await gql(`query($id: ID!) { order(id: $id) { refunds { id totalRefundedSet { shopMoney { amount } } } } }`, { id: o.id })).order.refunds;
  const newIds = refunds.map((r) => r.id).filter((id) => !(testRefunds[want.name] ?? []).includes(id));
  if (newIds.length) {
    fixes.push(`hide ${newIds.length} test refund(s)`);
    if (!dry) testRefunds[want.name] = [...(testRefunds[want.name] ?? []), ...newIds];
  }
  console.log(`${want.name} (${want.ref}): ${fixes.length ? (dry ? 'would fix ' : 'fixed ') + fixes.join(', ') : 'clean'}${notes.length ? `. Note: ${notes.join('; ')}.` : ''}`);
}

if (!dry) writeFileSync(TEST_REFUNDS, JSON.stringify(testRefunds, null, 2));

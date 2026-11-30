// Real order writes on the dev store. Called only from confirm_order_change after the shopper confirmed.
// Swap: orderEdit (begin, remove old line, add new variant, commit) plus a refund if the new item is cheaper.
// Split: split the backordered line into its own fulfillment order and put that on hold until restock.
// Gift note: order custom attributes gift=true and gift_note.
// Undo with: node --env-file=.env agent/reset-orders.mjs
import { gql, check } from '../loader/shopify.mjs';
import { orderByName, clearCache } from './shop.mjs';

async function swap(orderId, s) {
  const begin = check((await gql(`mutation($id: ID!) { orderEditBegin(id: $id) {
    calculatedOrder { id lineItems(first: 50) { nodes { id quantity variant { id } } } } userErrors { field message } } }`, { id: orderId })).orderEditBegin, 'orderEditBegin');
  const calc = begin.calculatedOrder;
  const num = s.lineItemId.split('/').pop();
  const line = calc.lineItems.nodes.find((l) => l.id.endsWith(`/${num}`)) ?? calc.lineItems.nodes.find((l) => l.quantity > 0 && l.variant?.id === s.oldVariantId);
  if (!line) throw new Error('line not found in calculated order');
  check((await gql(`mutation($id: ID!, $line: ID!) { orderEditSetQuantity(id: $id, lineItemId: $line, quantity: 0, restock: true) { userErrors { field message } } }`,
    { id: calc.id, line: line.id })).orderEditSetQuantity, 'orderEditSetQuantity');
  check((await gql(`mutation($id: ID!, $v: ID!, $q: Int!) { orderEditAddVariant(id: $id, variantId: $v, quantity: $q, allowDuplicates: true) { userErrors { field message } } }`,
    { id: calc.id, v: s.variantId, q: s.quantity })).orderEditAddVariant, 'orderEditAddVariant');
  check((await gql(`mutation($id: ID!, $note: String) { orderEditCommit(id: $id, notifyCustomer: false, staffNote: $note) { order { id } userErrors { field message } } }`,
    { id: calc.id, note: `Shopping Agent swap: ${s.from} -> ${s.to}` })).orderEditCommit, 'orderEditCommit');
  // The swap is committed at this point. A refund failure must not be reported as the whole change failing.
  if (s.priceDifference < 0) {
    try { await refund(orderId, -s.priceDifference, `Price difference: ${s.from} -> ${s.to}`); }
    catch (e) { return `Swap done, but the $${-s.priceDifference} refund failed (${e.message.slice(0, 120)}). Hand off to a human to issue it.`; }
  }
}

async function refund(orderId, amount, note) {
  const r = await gql(`query($id: ID!) { order(id: $id) { transactions { id kind status gateway } } }`, { id: orderId });
  const sale = r.order.transactions.find((t) => ['SALE', 'CAPTURE'].includes(t.kind) && t.status === 'SUCCESS');
  if (!sale) throw new Error('no sale transaction to refund against');
  // Key on order + amount + note, so a retried confirm can't refund twice.
  const key = `refund-${orderId.split('/').pop()}-${amount.toFixed(2)}-${note}`.slice(0, 255);
  check((await gql(`mutation($input: RefundInput!, $key: String!) { refundCreate(input: $input) @idempotent(key: $key) { refund { id } userErrors { field message } } }`, {
    key,
    input: { orderId, note, notify: false, transactions: [{ orderId, parentId: sale.id, amount: amount.toFixed(2), gateway: sale.gateway, kind: 'REFUND' }] },
  })).refundCreate, 'refundCreate');
}

async function split(orderId, orderName, s) {
  const o = await orderByName(orderName);
  for (const b of s.backordered) {
    const fo = o.fulfillmentOrders.find((f) => f.status === 'OPEN' && f.lines.some((l) => l.lineItemId === b.lineItemId));
    if (!fo) throw new Error(`no open fulfillment order for ${b.title}`);
    const foLine = fo.lines.find((l) => l.lineItemId === b.lineItemId);
    let holdId = fo.id;
    if (fo.lines.length > 1) {
      const r = check((await gql(`mutation($s: [FulfillmentOrderSplitInput!]!) { fulfillmentOrderSplit(fulfillmentOrderSplits: $s) {
        fulfillmentOrderSplits { fulfillmentOrder { id } remainingFulfillmentOrder { id } replacementFulfillmentOrder { id } } userErrors { field message } } }`,
      { s: [{ fulfillmentOrderId: fo.id, fulfillmentOrderLineItems: [{ id: foLine.id, quantity: foLine.remaining }] }] })).fulfillmentOrderSplit, 'fulfillmentOrderSplit');
      holdId = r.fulfillmentOrderSplits[0].remainingFulfillmentOrder.id;
    }
    check((await gql(`mutation($id: ID!, $h: FulfillmentOrderHoldInput!) { fulfillmentOrderHold(id: $id, fulfillmentHold: $h) { userErrors { field message } } }`,
      { id: holdId, h: { reason: 'INVENTORY_OUT_OF_STOCK', reasonNotes: `Backordered until ${b.restockDate}. Rest of order released.` } })).fulfillmentOrderHold, 'fulfillmentOrderHold');
  }
  await gql(`mutation($id: ID!) { tagsAdd(id: $id, tags: ["split-used"]) { userErrors { message } } tagsRemove(id: $id, tags: ["backorder-hold"]) { userErrors { message } } }`, { id: orderId });
}

async function giftNote(orderId, orderName, s) {
  const o = await orderByName(orderName);
  const r = await gql(`query($id: ID!) { order(id: $id) { customAttributes { key value } } }`, { id: orderId });
  const attrs = r.order.customAttributes.filter((a) => !['gift', 'gift_note'].includes(a.key));
  attrs.push({ key: 'gift', value: 'true' }, { key: 'gift_note', value: s.note });
  check((await gql(`mutation($input: OrderInput!) { orderUpdate(input: $input) { userErrors { field message } } }`,
    { input: { id: orderId, customAttributes: attrs } })).orderUpdate, 'orderUpdate');
  return o;
}

export { refund };

export async function applyProposal(p) {
  const done = [], warnings = [];
  for (const s of p.steps) {
    if (s.type === 'swap') { const w = await swap(p.orderId, s); if (w) warnings.push(w); }
    else if (s.type === 'split') await split(p.orderId, p.orderName, s);
    else if (s.type === 'gift_note') await giftNote(p.orderId, p.orderName, s);
    done.push(s.type);
  }
  clearCache();
  const o = await orderByName(p.orderName);
  return { done, order: o.name, lines: o.lines.map((l) => `${l.title} ${l.size} x${l.quantity} $${l.unitPrice}`), total: o.total, refunded: o.refunded, giftNote: o.giftNote, warnings };
}

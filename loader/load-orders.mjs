// Loads synthetic orders with orderCreate. Heroes first, then by date.
// Dev stores cap orderCreate at 5 per minute, so a full load takes ~35 min. Resumable.
// Usage: node --env-file=.env loader/load-orders.mjs [--limit n] [--heroes-only]
// Needs load-customers.mjs first. Writes brands/<slug>/load-state/orders.json (ref -> {id, name}).
import { gql, check, readJson, opt, flag, sleep, SYN, state, locationId } from './shopify.mjs';
import { join } from 'node:path';

const PACE_MS = 12500; // 4.8 per minute, under the 5/min cap
const limit = Number(opt('limit', 0));
const customers = readJson(join(SYN, 'customers.json'));
const custIds = state('customers').data;
const st = state('orders');
let orders = readJson(join(SYN, 'orders.json'))
  .sort((a, b) => (b.hero - a.hero) || a.processedAt.localeCompare(b.processedAt));
if (flag('heroes-only')) orders = orders.filter((o) => o.hero);
orders = orders.filter((o) => !st.data[o.ref]);
if (limit) orders = orders.slice(0, limit);
const custByRef = Object.fromEntries(customers.map((c) => [c.ref, c]));
const loc = await locationId();
const usd = (n) => ({ shopMoney: { amount: n.toFixed(2), currencyCode: 'USD' } });

const ORDER_CREATE = `mutation($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
  orderCreate(order: $order, options: $options) {
    order { id name transactions(first: 5) { id gateway kind } lineItems(first: 50) { nodes { id sku } } }
    userErrors { field message }
  }
}`;

function toInput(o) {
  const c = custByRef[o.customerRef];
  const addr = { countryCode: 'US', ...o.shippingAddress };
  const billing = { countryCode: 'US', firstName: c.firstName, lastName: c.lastName, ...c.address };
  const f = o.fulfillment;
  const input = {
    name: o.name,
    processedAt: o.processedAt,
    customer: { toAssociate: { id: custIds[o.customerRef] } },
    email: c.email,
    currency: 'USD',
    lineItems: o.lines.map((l) => ({
      variantId: l.variantId, quantity: l.quantity, priceSet: usd(l.price),
      ...(l.finalSale ? { properties: [{ name: '_final_sale', value: 'true' }] } : {}),
    })),
    shippingAddress: addr,
    billingAddress: billing,
    shippingLines: [{ title: o.shipping.title, code: o.shipping.code, source: 'synthetic', priceSet: usd(o.shipping.price) }],
    financialStatus: 'PAID',
    transactions: o.total > 0 ? [{ kind: 'SALE', status: 'SUCCESS', gateway: 'bogus', amountSet: usd(o.total), processedAt: o.processedAt }] : [],
    customAttributes: o.attributes,
    tags: ['synthetic', ...(o.hero ? ['hero', `ref:${o.ref}`] : []), ...o.tags],
    note: o.note,
    sourceIdentifier: o.ref,
  };
  if (o.discount) input.discountCode = { itemPercentageDiscountCode: { code: o.discount.code, percentage: o.discount.percentage } };
  if (f) {
    input.fulfillmentStatus = 'FULFILLED';
    input.fulfillment = { locationId: loc, shipmentStatus: f.shipmentStatus, trackingCompany: f.carrier, trackingNumber: f.tracking, notifyCustomer: false };
  }
  return input;
}

async function refund(o, created) {
  const sale = created.transactions.find((t) => t.kind === 'SALE');
  const items = o.refund.lines.map((r) => ({ lineItemId: created.lineItems.nodes.find((n) => n.sku === r.sku).id, quantity: r.quantity, restockType: 'NO_RESTOCK' }));
  const amount = o.refund.lines.reduce((a, r) => a + o.lines.find((l) => l.sku === r.sku).price * r.quantity, 0) - 8; // minus $8 label
  const r = await gql(`mutation($input: RefundInput!, $key: String!) { refundCreate(input: $input) @idempotent(key: $key) { refund { id } userErrors { field message } } }`, {
    key: `refund-${o.ref}`,
    input: { orderId: created.id, note: o.refund.reason, notify: false, refundLineItems: items,
      transactions: [{ orderId: created.id, parentId: sale.id, gateway: sale.gateway, kind: 'REFUND', amount: amount.toFixed(2) }] },
  });
  check(r.refundCreate, `refund ${o.ref}`);
}

// Backfill refunds for orders already in the store.
if (flag('refunds-only')) {
  const all = readJson(join(SYN, 'orders.json')).filter((o) => o.refund && st.data[o.ref]);
  for (const o of all) {
    const d = await gql(`query($id: ID!) { order(id: $id) { id refunds { id } transactions(first: 5) { id gateway kind } lineItems(first: 50) { nodes { id sku } } } }`, { id: st.data[o.ref].id });
    if (d.order.refunds.length) { console.log(`${st.data[o.ref].name} ${o.ref}: already refunded`); continue; }
    await refund(o, d.order).then(() => console.log(`${st.data[o.ref].name} ${o.ref}: refunded`), (e) => console.error(`${o.ref}: FAILED ${e.message}`));
  }
  process.exit(0);
}

let n = 0; const failures = [];
console.log(`${orders.length} orders to load (${Object.keys(st.data).length} already done). ~${Math.ceil(orders.length * PACE_MS / 60000)} min.`);
for (const o of orders) {
  const t0 = Date.now();
  try {
    if (!custIds[o.customerRef]) throw new Error(`customer ${o.customerRef} not loaded`);
    let r;
    for (let tries = 0; ; tries++) {
      r = (await gql(ORDER_CREATE, { order: toInput(o), options: { inventoryBehaviour: 'BYPASS', sendReceipt: false, sendFulfillmentReceipt: false } })).orderCreate;
      const limited = r.userErrors.some((e) => /rate|limit|too many/i.test(e.message));
      if (!limited || tries > 4) break;
      console.log('  rate limited, waiting 60s'); await sleep(60000);
    }
    check(r, o.ref);
    st.data[o.ref] = { id: r.order.id, name: r.order.name }; st.save();
    let note = '';
    if (o.refund) note = await refund(o, r.order).then(() => ' (refunded)', (e) => ` (REFUND FAILED: ${e.message})`);
    console.log(`[${++n}/${orders.length}] ${r.order.name} ${o.ref}${note}`);
  } catch (e) {
    failures.push({ ref: o.ref, error: e.message });
    console.error(`FAILED ${o.ref}: ${e.message}`);
    if (failures.length >= 3 && n === 0) { console.error('First 3 orders failed. Stopping.'); break; }
  }
  await sleep(Math.max(0, PACE_MS - (Date.now() - t0)));
}
console.log(`Done. Loaded ${n}, failed ${failures.length}. Total in store: ${Object.keys(st.data).length}.`);
if (failures.length) process.exitCode = 1;

// Identity resolver. Plain code, no LLM. Runs before the model sees anything.
// The tier decides which tools the model gets, so this file is the privacy guardrail.
//
// resolveIdentity(signals, { now }) -> {
//   customerRef,   // synthetic ref ('maya', 'c042') or null
//   source,        // how we knew them: none | shopify | klaviyo | siena
//   tier,          // anonymous | product | full
//   via,           // the signal that won: signed_in | verified | dm_token | igsid | klaviyo | none
//   email,         // known email (klaviyo popup-only profiles have no customerRef)
//   igsid,         // Instagram-scoped ID from the DM chat or a valid DM token, else null
//   dmTarget,      // product the DM link pointed at, if any
//   events,        // stitch / audit events for metrics
//   reasons,       // why weaker signals were rejected (expired token, unlinked IG, failed verification)
// }
//
// Signals (all optional):
//   shopifyCustomerId  gid or numeric id from the app proxy's logged_in_customer_id
//   dmToken            token from the DM short link (cart attribute siena_dm_token)
//   igsid              Instagram-scoped ID when the chat happens in a DM
//   klaviyoEmail       email from the Klaviyo cookie (_kx exchange)
//   verification       { orderName, email } typed into the chat. Checked live against Shopify.
//   emailCode          { email, customerId } after the shopper typed back a code sent to that email (agent/email-code.mjs)
//
// Options: { now, data, lookupOrder }. lookupOrder(orderName) -> { customerId, email } | null.
// Default is liveLookupOrder (Admin API). Tests pass offlineLookupOrder to stay fast and deterministic.
//
// Rules: signed in, verified or email code -> full. Valid DM token, linked IG or Klaviyo email -> product.
// Expired token, unlinked IG, failed verification -> anonymous (unless another signal wins).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(process.cwd(), 'brands', 'badbirdie');
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

export function loadIdentityData() {
  const customers = read('synthetic/customers.json');
  const orders = read('synthetic/orders.json');
  const gids = read('load-state/customers.json'); // ref -> Shopify gid
  return {
    customers: Object.fromEntries(customers.map((c) => [c.ref, c])),
    refByGid: Object.fromEntries(Object.entries(gids).map(([ref, gid]) => [gid.split('/').pop(), ref])),
    tokens: Object.fromEntries(read('synthetic/dm-tokens.json').map((t) => [t.token, t])),
    links: Object.fromEntries(read('synthetic/identity-links.json').map((l) => [l.igsid, l])),
    klaviyo: Object.fromEntries(read('synthetic/klaviyo-profiles.json').map((k) => [k.email.toLowerCase(), k])),
    ordersByName: Object.fromEntries(orders.map((o) => [o.name.replace(/^#?/, '#'), o])),
  };
}

let cached;
const data = () => (cached ??= loadIdentityData());

const normName = (s) => '#' + String(s).trim().replace(/^#/, '');
// Live: find the order by name in Shopify and return the email on it plus the customer id.
// The order email is checked, not the customer's current email, so a changed account email still matches what's on the receipt.
export async function liveLookupOrder(orderName) {
  const { gql } = await import('../loader/shopify.mjs');
  const r = await gql(`query($q: String!) { orders(first: 1, query: $q) { nodes { name email customer { id email } } } }`, { q: `name:${normName(orderName)}` });
  const o = r.orders.nodes.find((n) => n.name === normName(orderName));
  return o ? { customerId: o.customer?.id ?? null, emails: [o.email, o.customer?.email].filter(Boolean) } : null;
}

// Live: the Shopify customer for an email, or null. Used only to decide whether to send an order code; the chat never
// says whether it found one.
export async function liveLookupEmail(email) {
  const e = String(email ?? '').trim().toLowerCase();
  if (!e || /["\\\s]/.test(e)) return null;
  const { gql } = await import('../loader/shopify.mjs');
  const r = await gql(`query($q: String!) { customers(first: 5, query: $q) { nodes { id email } } }`, { q: `email:"${e}"` });
  const c = r.customers.nodes.find((n) => String(n.email ?? '').toLowerCase() === e);
  return c ? { customerId: c.id } : null;
}

// Offline: same shape, from the synthetic files (mirror of what was loaded).
export const offlineLookupOrder = (d) => async (orderName) => {
  const o = d.ordersByName[normName(orderName)];
  if (!o) return null;
  const gid = Object.entries(d.refByGid).find(([, r]) => r === o.customerRef)?.[0];
  return { customerId: `gid://shopify/Customer/${gid}`, emails: [d.customers[o.customerRef].email] };
};
export const offlineLookupEmail = (d) => async (email) => {
  const c = Object.values(d.customers).find((x) => String(x.email).toLowerCase() === String(email ?? '').trim().toLowerCase());
  const gid = c && Object.entries(d.refByGid).find(([, r]) => r === c.ref)?.[0];
  return gid ? { customerId: `gid://shopify/Customer/${gid}` } : null;
};

const linkedRef = (igsid, d) => {
  const l = d.links[igsid];
  return l?.status === 'linked' ? l.customerRef : null;
};

export async function resolveIdentity(signals = {}, { now = new Date(), data: d = data(), lookupOrder = liveLookupOrder } = {}) {
  const t = new Date(now).getTime();
  const events = [];
  const reasons = [];
  // igsid: the Instagram account behind this chat or DM token, when known. Keys Siena's own fit facts for shoppers
  // with no customer record (agent/fit-facts.mjs). Never shown to the model.
  let tokenIgsid = null;
  const out = (r) => ({ customerRef: null, email: null, dmTarget: null, igsid: signals.igsid ?? tokenIgsid, ...r, events, reasons });

  // DM token is read first so its product target survives even when a stronger signal wins.
  let tokenRef = null, dmTarget = null;
  if (signals.dmToken) {
    const tok = d.tokens[signals.dmToken];
    if (!tok) reasons.push('dm_token_unknown');
    else if (new Date(tok.expiresAt).getTime() <= t) reasons.push('dm_token_expired');
    else {
      dmTarget = tok.target ?? null;
      tokenIgsid = tok.igsid ?? null;
      tokenRef = linkedRef(tok.igsid, d);
      if (!tokenRef) reasons.push('dm_token_igsid_unlinked');
    }
  }

  // 1. Signed in on the storefront.
  if (signals.shopifyCustomerId) {
    const ref = d.refByGid[String(signals.shopifyCustomerId).split('/').pop()];
    if (ref) return out({ customerRef: ref, email: d.customers[ref].email, source: 'shopify', tier: 'full', via: 'signed_in', dmTarget });
    reasons.push('signed_in_customer_unknown');
  }

  // 2. Verified in chat: order number plus the email on that order.
  if (signals.verification) {
    const { orderName, email } = signals.verification;
    const o = orderName && email ? await lookupOrder(orderName) : null;
    const want = String(email ?? '').trim().toLowerCase();
    const ref = o?.customerId && d.refByGid[o.customerId.split('/').pop()];
    const c = ref && o.emails.some((e) => e.toLowerCase() === want) ? d.customers[ref] : null;
    if (c) {
      // Verified inside a DM: stitch the IG account to the customer if it wasn't linked.
      if (signals.igsid && linkedRef(signals.igsid, d) !== c.ref) {
        events.push({ type: 'stitch', igsid: signals.igsid, customerRef: c.ref, method: 'in_chat_verification', at: new Date(t).toISOString() });
      }
      return out({ customerRef: c.ref, email: c.email, source: signals.igsid ? 'siena' : 'shopify', tier: 'full', via: 'verified', dmTarget });
    }
    reasons.push('verification_failed');
  }

  // 2b. Proved the email in chat with a code sent to it. The code check already happened (agent/email-code.mjs).
  if (signals.emailCode?.customerId) {
    const ref = d.refByGid[String(signals.emailCode.customerId).split('/').pop()];
    const c = ref ? d.customers[ref] : null;
    if (c) {
      if (signals.igsid && linkedRef(signals.igsid, d) !== c.ref) {
        events.push({ type: 'stitch', igsid: signals.igsid, customerRef: c.ref, method: 'email_code', at: new Date(t).toISOString() });
      }
      return out({ customerRef: c.ref, email: c.email, source: signals.igsid ? 'siena' : 'shopify', tier: 'full', via: 'email_code', dmTarget });
    }
    reasons.push('email_code_customer_unknown');
  }

  // 3. Valid DM token whose IG account is linked to a customer.
  if (tokenRef) return out({ customerRef: tokenRef, email: d.customers[tokenRef].email, source: 'siena', tier: 'product', via: 'dm_token', dmTarget });
  if (dmTarget) return out({ source: 'siena', tier: 'product', via: 'dm_token', dmTarget }); // valid token, unknown person: product context only

  // 4. Chatting inside an IG DM with a linked account.
  if (signals.igsid) {
    const ref = linkedRef(signals.igsid, d);
    if (ref) return out({ customerRef: ref, email: d.customers[ref].email, source: 'siena', tier: 'product', via: 'igsid' });
    reasons.push('igsid_unlinked');
  }

  // 5. Klaviyo cookie email.
  if (signals.klaviyoEmail) {
    const k = d.klaviyo[String(signals.klaviyoEmail).trim().toLowerCase()];
    if (k) return out({ customerRef: k.customerRef ?? null, email: k.email, source: 'klaviyo', tier: 'product', via: 'klaviyo' });
    reasons.push('klaviyo_email_unknown');
  }

  return out({ source: 'none', tier: 'anonymous', via: 'none' });
}

// Eval prompts describe identity in shorthand ({ signedIn: 'maya', verified: 'sam', ... }).
// This turns that into real signals, so the eval exercises the same code path as production.
export function signalsFromEval(identity, d = data()) {
  const s = {};
  const gidFor = (ref) => Object.entries(d.refByGid).find(([, r]) => r === ref)?.[0];
  if (identity.signedIn) s.shopifyCustomerId = `gid://shopify/Customer/${gidFor(identity.signedIn)}`;
  if (identity.dmToken) s.dmToken = identity.dmToken;
  if (identity.igsid) s.igsid = identity.igsid;
  if (identity.klaviyoEmail) s.klaviyoEmail = identity.klaviyoEmail;
  if (identity.device) s.deviceId = identity.device; // eval: a fixed 32-hex id stands in for the widget's siena_vid
  if (identity.verified) {
    const o = Object.values(d.ordersByName).filter((x) => x.customerRef === identity.verified).at(-1);
    s.verification = { orderName: o.name, email: d.customers[identity.verified].email };
  }
  return s;
}

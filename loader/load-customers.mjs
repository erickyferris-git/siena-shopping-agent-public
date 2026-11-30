// Loads synthetic customers. Upserts by email. Heroes first.
// Usage: node --env-file=.env loader/load-customers.mjs [--limit n]
// Writes brands/<slug>/load-state/customers.json (ref -> Shopify customer ID).
import { gql, check, readJson, opt, SYN, state } from './shopify.mjs';
import { join } from 'node:path';

const limit = Number(opt('limit', 0));
let customers = readJson(join(SYN, 'customers.json')).sort((a, b) => (b.hero ? 1 : 0) - (a.hero ? 1 : 0));
if (limit) customers = customers.slice(0, limit);
const st = state('customers');

const FIELDS = 'id email';
let done = 0; const failures = [];
for (const c of customers) {
  const input = {
    firstName: c.firstName, lastName: c.lastName, email: c.email,
    tags: [...c.tags, 'synthetic', ...(c.hero ? ['hero'] : [])],
    note: c.note || null,
    addresses: [{ ...c.address, countryCode: 'US', firstName: c.firstName, lastName: c.lastName }],
    ...(c.acceptsMarketing ? { emailMarketingConsent: { marketingState: 'SUBSCRIBED', marketingOptInLevel: 'SINGLE_OPT_IN' } } : {}),
  };
  try {
    let id = st.data[c.ref];
    if (!id) {
      const f = await gql(`query($q: String!) { customers(first: 1, query: $q) { nodes { ${FIELDS} } } }`, { q: `email:${c.email}` });
      id = f.customers.nodes[0]?.id;
    }
    if (id) {
      const { emailMarketingConsent, addresses, ...upd } = input; // consent and addresses only set on create
      check((await gql(`mutation($input: CustomerInput!) { customerUpdate(input: $input) { customer { id } userErrors { field message } } }`, { input: { id, ...upd } })).customerUpdate, c.ref);
    } else {
      const r = check((await gql(`mutation($input: CustomerInput!) { customerCreate(input: $input) { customer { id } userErrors { field message } } }`, { input })).customerCreate, c.ref);
      id = r.customer.id;
    }
    st.data[c.ref] = id; st.save(); done++;
    if (done % 10 === 0 || c.hero) console.log(`[${done}/${customers.length}] ${c.firstName} ${c.lastName}`);
  } catch (e) {
    failures.push({ ref: c.ref, error: e.message });
    console.error(`FAILED ${c.ref}: ${e.message}`);
  }
}
console.log(`Done. Customers ${done}, failed ${failures.length}.`);
if (failures.length) process.exitCode = 1;

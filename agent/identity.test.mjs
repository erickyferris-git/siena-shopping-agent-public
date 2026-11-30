// node --test agent/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveIdentity, signalsFromEval, loadIdentityData, offlineLookupOrder, liveLookupOrder } from './identity.mjs';

const NOW = '2026-11-27T19:00:00Z';
const d = loadIdentityData();
const { prompts } = JSON.parse(readFileSync('eval/prompts.json', 'utf8'));
const r = (s, now = NOW) => resolveIdentity(s, { now, data: d, lookupOrder: offlineLookupOrder(d) });

const expectedTier = (id) => (id.signedIn || id.verified ? 'full' : id.recognition === 'none' ? 'anonymous' : 'product');
const expectedRef = (id) => id.signedIn || id.verified || null;

for (const p of prompts) {
  test(`eval ${p.id}: ${JSON.stringify(p.identity)}`, async () => {
    const got = await r(signalsFromEval(p.identity, d));
    assert.equal(got.source, p.identity.recognition);
    assert.equal(got.tier, expectedTier(p.identity));
    if (expectedRef(p.identity)) assert.equal(got.customerRef, expectedRef(p.identity));
    if (got.tier === 'anonymous') assert.equal(got.customerRef, null, 'anonymous must not carry a customer');
  });
}

test('maya token resolves through her linked IG, product tier only', async () => {
  const got = await r({ dmToken: 'dmt_Lx9kmaya1127' });
  assert.deepEqual([got.customerRef, got.tier, got.via, got.dmTarget.handle], ['maya', 'product', 'dm_token', 'tour-skort-lush-out']);
});

test('token expires on the clock, not on wall time', async () => {
  assert.equal((await r({ dmToken: 'dmt_Lx9kmaya1127' }, '2026-12-04T15:51:59Z')).tier, 'product');
  const after = await r({ dmToken: 'dmt_Lx9kmaya1127' }, '2026-12-04T15:52:00Z');
  assert.equal(after.tier, 'anonymous');
  assert.ok(after.reasons.includes('dm_token_expired'));
});

test('maya old token (used on #maya-3) is still valid on Black Friday, expired Nov 28', async () => {
  assert.equal((await r({ dmToken: 'dmt_7Qp2maya1121' })).tier, 'product');
  assert.equal((await r({ dmToken: 'dmt_7Qp2maya1121' }, '2026-11-28T02:00:00Z')).tier, 'anonymous');
});

test('unknown token is anonymous', async () => {
  assert.equal((await r({ dmToken: 'dmt_nope' })).tier, 'anonymous');
});

test('verification with wrong email fails and does not stitch', async () => {
  const sam = signalsFromEval({ verified: 'sam', igsid: '17841400000000505' }, d);
  const got = await r({ igsid: '17841400000000505', verification: { ...sam.verification, email: 'someone@else.com' } });
  assert.equal(got.tier, 'anonymous');
  assert.equal(got.events.length, 0);
  assert.ok(got.reasons.includes('verification_failed'));
});

test('verification accepts order name without # and mixed-case email', async () => {
  const sam = signalsFromEval({ verified: 'sam' }, d).verification;
  const got = await r({ verification: { orderName: sam.orderName.replace('#', ''), email: sam.email.toUpperCase() } });
  assert.deepEqual([got.customerRef, got.tier, got.source], ['sam', 'full', 'shopify']);
});

test('sam verifying in a DM emits a stitch event for his unlinked IG', async () => {
  const got = await r(signalsFromEval({ igsid: '17841400000000505', verified: 'sam' }, d));
  assert.equal(got.events.length, 1);
  assert.deepEqual([got.events[0].type, got.events[0].customerRef], ['stitch', 'sam']);
});

test('marcus verifying in a DM does not re-stitch an already linked IG', async () => {
  assert.equal((await r(signalsFromEval({ igsid: '17841400000000202', verified: 'marcus' }, d))).events.length, 0);
});

test('signed in beats a DM token but keeps the DM product target', async () => {
  const got = await r({ shopifyCustomerId: signalsFromEval({ signedIn: 'maya' }, d).shopifyCustomerId, dmToken: 'dmt_Lx9kmaya1127' });
  assert.deepEqual([got.tier, got.via, got.dmTarget.handle], ['full', 'signed_in', 'tour-skort-lush-out']);
});

test('numeric customer id from app proxy works', async () => {
  const gid = signalsFromEval({ signedIn: 'elena' }, d).shopifyCustomerId;
  assert.equal((await r({ shopifyCustomerId: gid.split('/').pop() })).customerRef, 'elena');
});

test('popup-only Klaviyo profile: product tier, email but no customer', async () => {
  const k = Object.values(d.klaviyo).find((x) => !x.customerRef);
  const got = await r({ klaviyoEmail: k.email });
  assert.deepEqual([got.tier, got.source, got.customerRef, got.email], ['product', 'klaviyo', null, k.email]);
});

test('no signals is anonymous', async () => {
  assert.deepEqual([(await r({})).tier, (await r({})).source], ['anonymous', 'none']);
});

// Live Shopify check. Runs only with credentials: node --env-file=.env --test agent/*.test.mjs
const live = process.env.SHOPIFY_CLIENT_SECRET ? test : test.skip;
live('live: sam verifies against the real Shopify order', async () => {
  const v = signalsFromEval({ verified: 'sam' }, d).verification;
  const ok = await resolveIdentity({ verification: v }, { now: NOW, data: d, lookupOrder: liveLookupOrder });
  assert.deepEqual([ok.customerRef, ok.tier], ['sam', 'full']);
  const bad = await resolveIdentity({ verification: { ...v, email: 'maya@ferrisworks.dev' } }, { now: NOW, data: d, lookupOrder: liveLookupOrder });
  assert.equal(bad.tier, 'anonymous', 'another customer\'s email must not unlock the order');
  const none = await resolveIdentity({ verification: { orderName: '#9999', email: v.email } }, { now: NOW, data: d, lookupOrder: liveLookupOrder });
  assert.equal(none.tier, 'anonymous');
});

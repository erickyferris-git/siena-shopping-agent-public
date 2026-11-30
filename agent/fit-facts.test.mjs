// Fit facts: who gets a key, when map_size saves, and what the next session's context shows. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitKey, createMemoryStore, fitFactNote } from './fit-facts.mjs';
import { runTool } from './tools.mjs';
import { buildContext } from './context.mjs';

const NOW = Date.parse('2026-11-18T19:00:00Z');
const sess = (identity, lastUserText, store = createMemoryStore()) => ({ id: 'ses_test', identity, now: NOW, turn: 2, lastUserText, proposals: new Map(), log: [], signals: {}, fitStore: store, fitFacts: [] });
const ask = { brand: 'Peter Millar', category: 'tops', dept: 'men', size: 'L', fit: 'fits_well', handle: null };

test('fitKey: customer, then IG account, then email; anonymous gets none', () => {
  assert.equal(fitKey({ tier: 'product', customerRef: 'maya', igsid: '1', email: 'm@x' }), 'customer:maya');
  assert.equal(fitKey({ tier: 'product', customerRef: null, igsid: '178', email: null }), 'igsid:178');
  assert.equal(fitKey({ tier: 'product', customerRef: null, igsid: null, email: 'Pop@Example.com' }), 'email:pop@example.com');
  assert.equal(fitKey({ tier: 'anonymous', customerRef: null, igsid: '178' }), null);
});

test('map_size saves to the profile when the shopper named the brand', async () => {
  const store = createMemoryStore();
  const s = sess({ tier: 'product', customerRef: 'marcus', source: 'siena' }, 'I wear an L in Peter Millar, fits fine', store);
  const r = await runTool('map_size', ask, s);
  assert.equal(r.size, 'XL');
  assert.equal(store.rows.length, 1);
  assert.deepEqual([store.rows[0].key, store.rows[0].brand, store.rows[0].size, store.rows[0].sessionId], ['customer:marcus', 'Peter Millar', 'XL', 'ses_test']);
  assert.equal(s.log.find((e) => e.type === 'size_mapped').saved, 'profile');
});

test('map_size does not save a brand the shopper did not name this turn', async () => {
  const store = createMemoryStore();
  const s = sess({ tier: 'product', customerRef: 'marcus' }, 'what size should I get in this?', store);
  const r = await runTool('map_size', ask, s);
  assert.equal(r.match, true); // still answers, from a fact loaded earlier
  assert.equal(store.rows.length, 0);
});

test('anonymous: kept on the session only', async () => {
  const store = createMemoryStore();
  const s = sess({ tier: 'anonymous', customerRef: null }, 'peter millar L', store);
  await runTool('map_size', ask, s);
  assert.equal(store.rows.length, 0);
  assert.equal(s.fitFacts.length, 1);
});

test('unknown brand: nothing saved, no size', async () => {
  const store = createMemoryStore();
  const s = sess({ tier: 'product', customerRef: 'marcus' }, 'I wear a medium in Galvin Green', store);
  const r = await runTool('map_size', { ...ask, brand: 'Galvin Green', size: 'M' }, s);
  assert.equal(r.match, false);
  assert.equal(store.rows.length, 0);
});

const fact = (over = {}) => ({ at: '2026-11-21T15:00:00Z', key: 'customer:elena', brand: 'G/FORE', category: 'tops', dept: 'women', theirSize: 'M', fit: 'snug', size: 'L', alternative: 'M', ...over });

test('a newer fact for the same kind of item replaces the older one', () => {
  const store = createMemoryStore([fact({ size: 'M' }), fact({ size: 'L' }), fact({ category: 'womens_bottoms', size: 'S' })]);
  const got = store.load('customer:elena');
  assert.equal(got.length, 2);
  assert.equal(got.find((f) => f.category === 'tops').size, 'L');
});

test('next session: saved facts appear in product and full context, never anonymous', async () => {
  const fitFacts = [fact()];
  const product = await buildContext({ tier: 'product', source: 'klaviyo', customerRef: 'elena' }, { now: NOW, fitFacts });
  assert.match(product.text, /wears G\/FORE M in tops, fits snug\. Mapped to Bad Birdie L \(or M\)/);
  assert.ok(product.injected.some((x) => x.ref === 'fit:tops:women'));
  const full = await buildContext({ tier: 'full', source: 'shopify', customerRef: 'elena', via: 'signed_in' }, { now: NOW, fitFacts, loadOrders: async () => [] });
  assert.match(full.text, /G\/FORE M/);
  const anon = await buildContext({ tier: 'anonymous', source: 'none', customerRef: null }, { now: NOW, fitFacts });
  assert.doesNotMatch(anon.text, /G\/FORE/);
});

test('product tier with no customer record (unlinked DM token, popup email) still gets its fit facts', async () => {
  const ctx = await buildContext({ tier: 'product', source: 'siena', customerRef: null, igsid: '178' }, { now: NOW, fitFacts: [fact({ key: 'igsid:178' })] });
  assert.match(ctx.text, /G\/FORE M/);
  assert.doesNotMatch(ctx.text, /178/);
});

test('fact note never includes the key or contact details', () => {
  const note = fitFactNote(fact({ key: 'email:pop@example.com' }));
  assert.doesNotMatch(note, /pop@example|email:/);
});

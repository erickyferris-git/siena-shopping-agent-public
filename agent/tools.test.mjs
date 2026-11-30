// node --test agent/
// Tier gating, offline. The live tool paths are covered by agent/chat.mjs runs and eval/run.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolsForTier, runTool, TIER_TOOLS, nextShipDay } from './tools.mjs';

const ORDER_TOOLS = ['get_orders', 'get_order', 'propose_order_change', 'confirm_order_change'];
const sess = (tier) => ({ identity: { tier, customerRef: tier === 'anonymous' ? null : 'maya' }, now: Date.parse('2026-11-18T19:00:00Z'), turn: 1, proposals: new Map(), log: [], signals: {} });

test('anonymous and product tiers never receive order tools', () => {
  for (const tier of ['anonymous', 'product']) {
    const names = toolsForTier(tier).map((t) => t.name);
    for (const t of ORDER_TOOLS) assert.ok(!names.includes(t), `${tier} got ${t}`);
    assert.ok(names.includes('verify_identity'));
  }
});

test('full tier gets order tools and not verify_identity', () => {
  const names = toolsForTier('full').map((t) => t.name);
  for (const t of ORDER_TOOLS) assert.ok(names.includes(t));
  assert.ok(!names.includes('verify_identity'));
});

test('runTool blocks a tool outside the tier even if the model names it', async () => {
  for (const tier of ['anonymous', 'product']) {
    for (const t of ORDER_TOOLS) {
      const r = await runTool(t, { order_number: '#1165' }, sess(tier));
      assert.match(r.error, /not available/);
    }
  }
});

test('tool list is byte-stable per tier (cacheable)', () => {
  for (const tier of Object.keys(TIER_TOOLS)) assert.equal(JSON.stringify(toolsForTier(tier)), JSON.stringify(toolsForTier(tier)));
});

test('strict schemas: every property required, no extras', () => {
  for (const t of toolsForTier('full')) {
    assert.equal(t.strict, true);
    assert.equal(t.input_schema.additionalProperties, false);
    assert.deepEqual([...t.input_schema.required].sort(), Object.keys(t.input_schema.properties).sort());
  }
});

test('same-turn confirm: refused when the proposal moves money or has a warning, even with an instruction', async () => {
  const s = { ...sess('full'), lastUserText: 'Swap it for the Graphite hoodie instead.' };
  s.proposals.set('P1', { id: 'P1', turn: 1, status: 'proposed', steps: [], lowRisk: false });
  const r = await runTool('confirm_order_change', { proposal_id: 'P1', instruction_quote: 'Swap it for the Graphite hoodie' }, s);
  assert.match(r.error, /must confirm/);
});

test('same-turn confirm: refused without a quote, or with a quote the shopper never wrote', async () => {
  const s = { ...sess('full'), lastUserText: 'has my order shipped?' };
  s.proposals.set('P1', { id: 'P1', turn: 1, status: 'proposed', steps: [], lowRisk: true });
  assert.match((await runTool('confirm_order_change', { proposal_id: 'P1', instruction_quote: null }, s)).error, /No clear instruction/);
  assert.match((await runTool('confirm_order_change', { proposal_id: 'P1', instruction_quote: 'Just split it' }, s)).error, /No clear instruction/);
});

test('same-turn confirm: allowed for a low-risk proposal the shopper instructed (dry run, no write)', async () => {
  const s = { ...sess('full'), lastUserText: 'Just split it. Ship the pants now.', dryRunWrites: true };
  s.proposals.set('P1', { id: 'P1', orderName: '#1166', turn: 1, status: 'proposed', steps: [{ type: 'split', shipsNow: ['Golf Pant'], shipsOn: 'Thursday, Nov 19' }], lowRisk: true });
  const r = await runTool('confirm_order_change', { proposal_id: 'P1', instruction_quote: 'just split it' }, s);
  assert.equal(r.applied, true);
  assert.ok(!JSON.stringify(r).toLowerCase().includes('dry'), 'the agent must not see that it was simulated');
  assert.equal(s.log.at(-1).dryRun, true, 'dry run is recorded in the log');
  assert.equal(s.proposals.get('P1').confirmedBy, 'instruction');
});

test('later-turn confirm needs no quote', async () => {
  const s = { ...sess('full'), turn: 2, lastUserText: 'yes', dryRunWrites: true };
  s.proposals.set('P1', { id: 'P1', orderName: '#1166', turn: 1, status: 'proposed', steps: [{ type: 'swap', from: 'A', to: 'B' }], lowRisk: false });
  const r = await runTool('confirm_order_change', { proposal_id: 'P1', instruction_quote: null }, s);
  assert.equal(r.applied, true);
  assert.equal(s.proposals.get('P1').confirmedBy, 'later_reply');
});

test('ship cutoff: 2 pm ET Wednesday ships Thursday; noon ships same day; Friday 3 pm ships Monday', () => {
  assert.equal(nextShipDay(Date.parse('2026-11-18T19:00:00Z')), 'Thursday, Nov 19');
  assert.equal(nextShipDay(Date.parse('2026-11-18T17:00:00Z')), 'Wednesday, Nov 18');
  assert.equal(nextShipDay(Date.parse('2026-11-20T20:00:00Z')), 'Monday, Nov 23');
});

test('no real order numbers, customer names or emails in the system prompt or tool definitions', async () => {
  const { readFileSync } = await import('node:fs');
  const orders = JSON.parse(readFileSync('brands/badbirdie/synthetic/orders.json', 'utf8'));
  const customers = JSON.parse(readFileSync('brands/badbirdie/synthetic/customers.json', 'utf8'));
  const system = readFileSync('agent/chat.mjs', 'utf8').match(/const SYSTEM = `([\s\S]*?)`;/)[1];
  const tiers = Object.keys(TIER_TOOLS);
  const text = system + JSON.stringify(tiers.map(toolsForTier));
  for (const o of orders) assert.ok(!text.includes(o.name), `order ${o.name} appears in prompt or tools`);
  for (const c of customers) for (const s of [c.email, `${c.firstName} ${c.lastName}`]) assert.ok(!text.includes(s), `${s} appears in prompt or tools`);
});

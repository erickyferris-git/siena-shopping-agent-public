import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepLabel, stepLabels } from './steps.mjs';

test('labels say what the tool does, in plain words', () => {
  assert.equal(stepLabel('get_product', { handle: 'tour-skort-lush-out' }), 'Checking stock on the Tour Skort Lush Out');
  assert.equal(stepLabel('search_catalog', { query: 'sleeveless polo', in_stock_size: 'M' }), 'Looking for sleeveless polo in M');
  assert.equal(stepLabel('search_catalog', { query: '', on_sale: true }), 'Looking through the sale');
  assert.equal(stepLabel('get_policy', { topic: 'returns' }), 'Reading the returns policy');
  assert.equal(stepLabel('map_size', { brand: 'lululemon', size: 'M' }), 'Comparing your lululemon size to ours');
  assert.equal(stepLabel('get_order', { order_number: '#1188' }), 'Looking up order #1188');
  assert.equal(stepLabel('nope', {}), 'Working on it');
});

test('never echoes an email', () => {
  const l = stepLabel('verify_identity', { order_number: '1188', email: 'sam@ferrisworks.dev' });
  assert.equal(l, 'Verifying order #1188');
  assert.ok(!/@/.test(stepLabels([{ name: 'remember_shopper', input: { scope: 'email', email: 'a@b.co' } }]).join(' ')));
});

test('long queries are clipped and duplicates dropped', () => {
  assert.ok(stepLabel('search_catalog', { query: 'x'.repeat(80) }).length < 50);
  assert.deepEqual(stepLabels([{ name: 'get_orders' }, { name: 'get_orders' }, { name: 'get_policy', input: { topic: 'shipping' } }]), ['Looking up your orders', 'Checking shipping times']);
});

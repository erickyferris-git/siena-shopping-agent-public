// node --test agent/
// Remember on this device (plan step 11b), offline: consent check, keys, the tool, and what the context shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceKey, isConsent, DEVICE_ID, createDeviceMemoryStore } from './device.mjs';
import { createMemoryStore } from './fit-facts.mjs';
import { createInterestMemoryStore } from './interests.mjs';
import { runTool, toolsForTier } from './tools.mjs';
import { buildContext } from './context.mjs';

const VID = 'e1a1e1a1e1a1e1a1e1a1e1a1e1a1e1a1';
const KEY = deviceKey(VID);

test('device key is a hash, never the raw id', () => {
  assert.match(KEY, /^device:[a-f0-9]{32}$/);
  assert.ok(!KEY.includes(VID));
  assert.equal(deviceKey(VID), KEY);
  assert.equal(deviceKey(null), null);
  assert.ok(DEVICE_ID.test(VID));
  assert.ok(!DEVICE_ID.test('not-a-device-id'));
});

test('consent: the quote must be in their latest message, say yes, and not say no', () => {
  assert.ok(isConsent('Yes, remember it', 'Yes, remember it'));
  assert.ok(isConsent('sure', 'Sure!'));
  assert.ok(!isConsent('Yes, remember it', 'What about the navy one?'), 'quote not in the message');
  assert.ok(!isConsent('No thanks', 'No thanks'), 'no yes word');
  assert.ok(!isConsent('remember', "Don't remember it"), 'message says no');
  assert.ok(!isConsent('', 'Yes'));
});

test('fit store loads across a device key and a stronger key, newest wins', () => {
  const s = createMemoryStore([
    { key: KEY, category: 'tops', dept: 'men', size: 'L', at: '1' },
    { key: 'customer:maya', category: 'tops', dept: 'men', size: 'XL', at: '2' },
    { key: 'customer:other', category: 'womens_bottoms', size: 'M', at: '3' },
  ]);
  assert.deepEqual(s.load([KEY, 'customer:maya']).map((f) => f.size), ['XL']);
  assert.deepEqual(s.load(KEY).map((f) => f.size), ['L']);
  assert.deepEqual(s.load([]), []);
  assert.deepEqual(s.load(null), []);
});

const anonSession = (over = {}) => ({
  id: 'ses_test', identity: { tier: 'anonymous', customerRef: null, source: 'none' }, now: Date.parse('2026-11-27T19:00:00Z'),
  turn: 2, log: [], signals: {}, lastUserText: 'Yes, remember it',
  device: { key: KEY, remembered: false }, deviceStore: createDeviceMemoryStore(),
  fitStore: createMemoryStore(), interestStore: createInterestMemoryStore(),
  fitFacts: [{ key: null, category: 'tops', dept: 'men', brand: 'FootJoy', theirSize: 'L', size: 'L', at: '2026-11-27T19:00:00Z' }],
  interests: [{ key: null, type: 'color', value: 'navy' }, { key: null, type: 'carted', value: 'core-polo-lush-out', size: 'L' }],
  ...over,
  shopperKey() { return this.device?.remembered ? this.device.key : null; },
});

test('remember_shopper is offered to anonymous shoppers only', () => {
  assert.ok(toolsForTier('anonymous').some((t) => t.name === 'remember_shopper'));
  for (const tier of ['product', 'full']) assert.ok(!toolsForTier(tier).some((t) => t.name === 'remember_shopper'));
});

test('remember_shopper saves this session\'s size and allowed preferences under the device key', async () => {
  const s = anonSession();
  const r = await runTool('remember_shopper', { scope: 'device', consent_quote: 'Yes, remember it' }, s);
  assert.equal(r.remembered, true);
  assert.deepEqual(r.saved, { sizes: 1, preferences: 1 });
  assert.ok(s.deviceStore.has(KEY));
  assert.deepEqual(s.fitStore.rows.map((f) => [f.key, f.size]), [[KEY, 'L']]);
  assert.deepEqual(s.interestStore.rows.map((i) => i.type), ['color'], 'carted items stay off a shared device');
});

test('remember_shopper refuses without a yes, without a device, and is a no-op the second time', async () => {
  const noYes = anonSession({ lastUserText: 'Is the navy one in stock?' });
  assert.equal((await runTool('remember_shopper', { scope: 'device', consent_quote: 'Yes, remember it' }, noYes)).remembered, false);
  assert.equal(noYes.deviceStore.rows.length, 0);
  assert.equal(noYes.fitStore.rows.length, 0);

  const noDevice = anonSession({ device: null });
  assert.equal((await runTool('remember_shopper', { scope: 'device', consent_quote: 'Yes, remember it' }, noDevice)).remembered, false);

  const twice = anonSession();
  await runTool('remember_shopper', { scope: 'device', consent_quote: 'Yes, remember it' }, twice);
  const again = await runTool('remember_shopper', { scope: 'device', consent_quote: 'Yes, remember it' }, twice);
  assert.equal(again.remembered, true);
  assert.equal(twice.deviceStore.rows.length, 1);
  assert.equal(twice.fitStore.rows.length, 1);
});

test('anonymous context: remembered device shows saved sizes, and nothing ever invites an offer', async () => {
  const id = { tier: 'anonymous', source: 'none', via: 'none', customerRef: null };
  const fact = { key: KEY, category: 'tops', dept: 'men', brand: 'FootJoy', theirSize: 'L', size: 'L', at: '2026-11-27T19:00:00Z' };
  const remembered = await buildContext(id, { now: '2026-11-27T19:00:00Z', fitFacts: [fact], device: { key: KEY, remembered: true } });
  assert.match(remembered.text, /Remembered on this device/);
  assert.match(remembered.text, /FootJoy L/);
  assert.ok(remembered.injected.some((x) => x.kind === 'fact'));

  const notYet = await buildContext(id, { now: '2026-11-27T19:00:00Z', fitFacts: [], device: { key: KEY, remembered: false } });
  assert.ok(!/Remember/.test(notYet.text), 'never prompts the agent to offer remembering');

  const none = await buildContext(id, { now: '2026-11-27T19:00:00Z' });
  assert.ok(!/Remember/.test(none.text));
});

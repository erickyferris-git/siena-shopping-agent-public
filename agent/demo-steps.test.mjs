// node --test agent/
// Demo panel steps (agent/demo-steps.mjs): parsing the demo guide, the fetch cache, and the /demo-steps route.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGuide, createDemoSteps, toText } from './demo-steps.mjs';
import { createApp } from './server.mjs';

const OPTS = { base: 'https://productos.example/shopping-agent-demo.html', storeUrl: 'https://store.example', publicUrl: 'https://siena.example' };
const GUIDE = `
<section class="act" id="prep"><div class="wrap"><h2>Before you start</h2></div></section>
<section class="act" id="maya">
  <div class="wrap">
    <div class="act-head"><span class="num">Act 4</span><h2>Maya, from a <em>gift campaign DM</em></h2></div>
    <div class="open"><a class="btn store" href="https://siena.example/demo/maya">Open Maya's DM</a></div>
    <ol class="steps">
      <li class="step" data-id="d1"><input class="check" type="checkbox"><p class="do">Tap <q>Add M with BF25</q> &amp; wait.</p><p class="see"><b>You'll see</b>M &rarr; M/L, "Added".</p><p class="why"><b>Why it matters</b>x</p></li>
      <li class="step" data-id="d2"><input class="check" type="checkbox"><p class="do"><a class="newtab" href="https://store.example/products/x">Open X in a new tab</a>.</p><p class="see"><b>You'll see</b>It.</p></li>
    </ol>
  </div>
</section>
<section class="act" id="product-os">
  <div class="act-head"><span class="num">Act 6</span><h2>The plan</h2></div>
  <ol class="steps"><li class="step" data-id="f1"><p class="do"><a href="./#/metrics" target="_blank">Open Metrics</a>.</p><p class="see"><b>You'll see</b>Metrics.</p></li></ol>
</section>`;

test('toText keeps quotes and entities, drops tags', () => {
  assert.equal(toText('Tap <q>Yes</q> &amp; <b>go</b> &rarr; now'), 'Tap “Yes” & go → now');
});

test('parseGuide reads acts with steps, their text, links and where each act starts', () => {
  const { acts } = parseGuide(GUIDE, OPTS);
  assert.deepEqual(acts.map((a) => a.id), ['maya', 'product-os'], 'sections without steps are skipped');
  const [maya, pos] = acts;
  assert.deepEqual([maya.num, maya.title, maya.external], ['Act 4', 'Maya, from a gift campaign DM', false]);
  assert.equal(maya.start, `https://store.example/?siena_reset=1&siena_go=${encodeURIComponent('https://siena.example/demo/maya?siena_demo=1')}`);
  assert.deepEqual(maya.steps[0], { id: 'd1', do: 'Tap “Add M with BF25” & wait.', see: 'M → M/L, "Added".', link: null });
  assert.equal(maya.steps[1].link, 'https://store.example/products/x');
  assert.deepEqual([pos.start, pos.external, pos.steps[0].link], ['https://productos.example/#/metrics', true, 'https://productos.example/#/metrics']);
});

test('createDemoSteps caches for the TTL and serves the last good copy when the guide fails', async () => {
  let t = 0, calls = 0, fail = false;
  const fetchImpl = async () => { calls++; if (fail) throw new Error('down'); return { ok: true, text: async () => GUIDE }; };
  const get = createDemoSteps({ url: OPTS.base, storeUrl: OPTS.storeUrl, publicUrl: OPTS.publicUrl, fetchImpl, ttlMs: 1000, now: () => t });
  assert.equal((await get()).acts.length, 2);
  await get(); assert.equal(calls, 1);
  t = 5000; fail = true;
  assert.equal((await get()).acts.length, 2, 'stale copy served');
  const cold = createDemoSteps({ url: OPTS.base, storeUrl: OPTS.storeUrl, publicUrl: OPTS.publicUrl, fetchImpl, now: () => t });
  await assert.rejects(cold());
});

test('GET /demo-steps is public JSON readable from the store origin', async () => {
  const { server } = createApp({ secret: 's', makeSession: async () => ({}), clock: () => new Date(), demoSteps: async () => parseGuide(GUIDE, OPTS) });
  await new Promise((r) => server.listen(0, r));
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/demo-steps`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.equal((await r.json()).acts[0].id, 'maya');
  } finally { server.close(); }
});

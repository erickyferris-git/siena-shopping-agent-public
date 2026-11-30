// node --test agent/
// Plan step 11e, offline: the holdout setting, the Siena vs holdout comparison, openers and asking metrics, and the
// server routes that decide and record groups.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentGroup, effectiveSettings, cleanSettings, planCoverage, createSettingsMemoryStore } from './settings.mjs';
import { buildExperiment, buildOpeners, buildAsking, pValue, verdict, holdoutNeeded, daysToKnow } from './experiment.mjs';
import { buildFunnel } from './report.mjs';
import { metricsHtml } from './metrics-page.mjs';
import { buildMetrics, DEMO_DIR, demoOrders, demoGroupOrders } from './metrics.mjs';
import { createApp } from './server.mjs';

const dev = (i) => i.toString(16).padStart(32, '0');

// ---------- settings ----------
test('settings are clamped to 0..50, unknown fields dropped, and the plan can only raise the holdout', () => {
  assert.deepEqual(cleanSettings({ holdoutPct: 80, openerHoldoutPct: -5, admin: true }), { holdoutPct: 50, openerHoldoutPct: 0 });
  assert.deepEqual(cleanSettings({ holdoutPct: 'abc' }), {});
  assert.equal(effectiveSettings({ holdoutPct: 10 }, 100).effectiveHoldoutPct, 10);
  const trial = effectiveSettings({ holdoutPct: 10 }, 25);
  assert.deepEqual([trial.effectiveHoldoutPct, trial.cappedByPlan], [75, true]);
  assert.equal(effectiveSettings({ holdoutPct: 40 }, 90).effectiveHoldoutPct, 40);
  assert.equal(planCoverage({}), 100);
  assert.equal(planCoverage({ SIENA_PLAN_COVERAGE_PCT: '25' }), 25);
});

test('groups are sticky, near the set share, and DM or no-id visitors are never held out', () => {
  assert.equal(agentGroup({ deviceId: dev(1), holdoutPct: 10 }), agentGroup({ deviceId: dev(1), holdoutPct: 10 }));
  assert.equal(agentGroup({ deviceId: dev(1), holdoutPct: 0 }), 'siena');
  assert.equal(agentGroup({ deviceId: dev(1), dm: true, holdoutPct: 50 }), 'dm');
  assert.equal(agentGroup({ deviceId: 'short', holdoutPct: 50 }), 'none');
  let held = 0;
  for (let i = 0; i < 4000; i++) if (agentGroup({ deviceId: dev(i), holdoutPct: 10 }) === 'holdout') held++;
  assert.ok(held > 300 && held < 500, `held ${held} of 4000`);
  // Raising the holdout only moves devices into it; nobody held out at 10% comes back at 20%.
  for (let i = 0; i < 500; i++) if (agentGroup({ deviceId: dev(i), holdoutPct: 10 }) === 'holdout') assert.equal(agentGroup({ deviceId: dev(i), holdoutPct: 20 }), 'holdout');
});

// ---------- comparison ----------
test('p-value, verdict and days to know behave at the edges', () => {
  assert.ok(pValue(200, 10000, 100, 10000) < 0.001);
  assert.ok(pValue(101, 10000, 100, 10000) > 0.9);
  assert.equal(pValue(1, 0, 1, 10), null);
  assert.equal(verdict({ ordersA: 500, visitorsA: 10000, ordersB: 10, visitorsB: 1000 }), 'too_early');
  assert.equal(verdict({ ordersA: 400, visitorsA: 10000, ordersB: 200, visitorsB: 10000 }), 'siena_ahead');
  assert.equal(verdict({ ordersA: 200, visitorsA: 10000, ordersB: 400, visitorsB: 10000 }), 'siena_behind');
  assert.equal(holdoutNeeded(0.02, 0.02, 9), null);
  // A 10% vs 9% gap with a 50/50 split needs about 13,500 per side.
  const n = holdoutNeeded(0.1, 0.09, 1);
  assert.ok(n > 12000 && n < 15000, String(n));
  assert.equal(daysToKnow({ pA: 0.1, pB: 0.09, visitorsA: 20000, visitorsB: 20000, days: 10 }), 0);
  assert.equal(daysToKnow({ pA: 0.1, pB: 0.09, visitorsA: 1000, visitorsB: 1000, days: 10 }), Math.ceil((n - 1000) / 100));
});

test('Siena vs holdout counts devices once, every tagged order, and leaves DM visitors out', () => {
  const widget = [
    { event: 'visit', group: 'siena', vh: 'a', at: '2026-11-24T10:00:00Z' },
    { event: 'visit', group: 'siena', vh: 'a', at: '2026-11-24T11:00:00Z' },
    { event: 'visit', group: 'siena', vh: 'b', at: '2026-11-24T11:00:00Z' },
    { event: 'visit', group: 'holdout', vh: 'c', at: '2026-11-25T11:00:00Z' },
    { event: 'visit', group: 'dm', vh: 'd', at: '2026-11-24T11:00:00Z' },
    { event: 'carted', group: 'siena', vh: 'a' }, { event: 'carted', group: 'siena', vh: 'a' }, { event: 'carted', group: 'holdout', vh: 'c' },
    { event: 'carted', group: 'siena', vh: 'zz' }, // a cart from a device with no visit in range doesn't count
  ];
  const orders = [
    { group: 'siena', total: 100, refunded: 0, conv: 'x' }, { group: 'siena', total: 50, refunded: 50 },
    { group: 'holdout', total: 80, refunded: 0 }, { group: 'dm', total: 999, refunded: 0 },
  ];
  const e = buildExperiment({ widget, orders });
  assert.deepEqual([e.siena.visitors, e.holdout.visitors, e.siena.carted, e.holdout.carted], [2, 1, 1, 1]);
  assert.deepEqual([e.siena.orders, e.holdout.orders, e.siena.withChat], [2, 1, 1]);
  assert.equal(e.siena.revenue, 100);
  assert.equal(e.siena.refundedPct, 50);
  assert.equal(e.days, 2);
  assert.equal(e.verdict, 'too_early');
  assert.equal(buildExperiment({ widget, orders: null }).verdict, 'no_data');
  // Daily rollups (demo data) add up the same way.
  const r = buildExperiment({ widget: [{ event: 'visits', group: 'siena', count: 900, at: '2026-11-24T12:00:00Z' }, { event: 'visits', group: 'holdout', count: 100, at: '2026-11-24T12:00:00Z' }], orders: [] });
  assert.deepEqual([r.siena.visitors, r.holdout.visitors], [900, 100]);
});

test('held-out visitors are left out of the share who open the chat', () => {
  const f = buildFunnel({ starts: [], turns: [], widget: [{ event: 'visit', group: 'siena' }, { event: 'visit', group: 'holdout' }, { event: 'visit' }] });
  assert.equal(f.visitors, 2);
});

test('openers: devices that got one vs held back, joined to chats after it', () => {
  const widget = [
    { event: 'opener_offered', kind: 'size_help', device: 'a', at: '2026-11-24T10:00:00Z' },
    { event: 'opener_shown', kind: 'size_help', device: 'a', at: '2026-11-24T10:00:00Z' },
    { event: 'opener_clicked', kind: 'size_help', device: 'a', at: '2026-11-24T10:00:05Z' },
    { event: 'opener_offered', kind: 'runs_small', device: 'b', at: '2026-11-24T10:00:00Z' },
    { event: 'opener_shown', kind: 'runs_small', device: 'b', at: '2026-11-24T10:00:00Z' },
    { event: 'opener_held_out', kind: 'size_help', device: 'c', at: '2026-11-24T10:00:00Z' },
    { event: 'session_start', sessionId: 's1', vh: 'a', at: '2026-11-24T10:00:06Z' },
    { event: 'session_start', sessionId: 's2', vh: 'b', at: '2026-11-24T09:00:00Z' }, // before the opener: doesn't count
    { event: 'add_to_cart', sessionId: 's1' },
  ];
  const o = buildOpeners({ widget });
  assert.deepEqual([o.offered, o.heldOut, o.shown, o.clicked, o.clickPct], [2, 1, 2, 1, 50]);
  assert.deepEqual([o.got.devices, o.got.openedChatPct, o.got.cartPct, o.held.devices, o.held.openedChatPct], [2, 50, 50, 1, 0]);
  assert.equal(o.byKind.size_help.clickPct, 100);
});

test('asking: answered questions, tapped buttons, remember yes rate, stitches and Klaviyo', () => {
  const turns = [
    { sessionId: 's1', turn: 1, choices: ['S', 'M'], userText: 'what size' },
    { sessionId: 's1', turn: 2, userText: 'M', rememberOffered: true },
    { sessionId: 's2', turn: 1, choices: ['Yes', 'No'], userText: 'hi' },
    { sessionId: 's3', turn: 1, userText: 'hello', rememberOffered: true, device: 'remembered', fitFactsLoaded: ['F1'] },
  ];
  const events = [
    { type: 'remembered', scope: 'device', sessionId: 's1' }, { type: 'remembered', scope: 'email', sessionId: 's9' },
    { type: 'marketing_consent' }, { type: 'chat_email_stitch', via: 'order', sizes: 2 },
    { type: 'klaviyo_subscribed' }, { type: 'klaviyo_subscribe_failed', skipped: 'not_configured' },
  ];
  const starts = [{ tier: 'anonymous', device: 'remembered' }, { tier: 'product', device: 'remembered' }, { tier: 'anonymous', device: 'available' }];
  const a = buildAsking({ turns, events, starts });
  assert.deepEqual(a.questions, { asked: 2, answered: 1, answeredPct: 50, tappedChip: 1, tappedPct: 100 });
  assert.deepEqual([a.remember.offeredSessions, a.remember.deviceAcceptPct, a.remember.byScope.email, a.remember.marketingYes], [2, 50, 1, 1]);
  assert.deepEqual([a.returning.rememberedDeviceSessions, a.returning.sessionsUsingSavedSize], [2, 1]);
  assert.deepEqual([a.email.stitches, a.email.sizesMoved, a.email.klaviyoSent, a.email.klaviyoFailed, a.email.klaviyoNotConfigured], [1, 2, 1, 0, 1]);
  assert.deepEqual([a.recognition.device, a.recognition.chatEmail], [1, 1]);
});

// ---------- server ----------
async function withApp(opts, fn) {
  const logged = [], made = [], openerCalls = [];
  const makeSession = async (o) => { made.push(o); return { identity: { tier: 'anonymous', via: 'none', source: 'none', reasons: [] } }; };
  const opener = async (args) => { openerCalls.push(args); return { opener: { kind: 'size_help', text: 'Hi', chips: [] }, held: false, kind: 'size_help', tier: 'anonymous' }; };
  const { server } = createApp({ secret: 'x', makeSession, clock: () => new Date(), log: (r) => logged.push(r), opener, adminKey: 'k3y', metrics: async () => ({ ok: true }), ...opts });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body, headers = { 'Content-Type': 'application/json' }) => {
    const res = await fetch(`${base}${path}`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body), redirect: 'manual' });
    return { status: res.status, location: res.headers.get('location'), body: await res.json().catch(() => null) };
  };
  try { await fn({ post, logged, made, openerCalls, base }); } finally { server.close(); }
}
const heldDevice = () => { for (let i = 0; ; i++) if (agentGroup({ deviceId: dev(i), holdoutPct: 50 }) === 'holdout') return dev(i); };
const shownDevice = () => { for (let i = 0; ; i++) if (agentGroup({ deviceId: dev(i), holdoutPct: 50 }) === 'siena') return dev(i); };

test('/visit decides the group, logs it with a hashed device, and hides Siena from the holdout', () => withApp({ settings: createSettingsMemoryStore({ holdoutPct: 50 }) }, async ({ post, logged }) => {
  const h = await post('/proxy/visit', { deviceId: heldDevice() });
  assert.deepEqual([h.body.group, h.body.show], ['holdout', false]);
  assert.match(h.body.vh, /^[a-f0-9]{16}$/);
  const s = await post('/proxy/visit', { deviceId: shownDevice() });
  assert.deepEqual([s.body.group, s.body.show], ['siena', true]);
  assert.equal((await post('/proxy/visit', { deviceId: heldDevice(), dm: true })).body.group, 'dm');
  assert.equal((await post('/proxy/visit', {})).body.group, 'none');
  assert.deepEqual(logged.filter((l) => l.event === 'visit').map((l) => l.group), ['holdout', 'siena', 'dm', 'none']);
  assert.ok(!JSON.stringify(logged).includes(heldDevice()), 'raw device id never logged');
}));

test('without a settings store nobody is held out', () => withApp({}, async ({ post }) => {
  assert.equal((await post('/proxy/visit', { deviceId: heldDevice() })).body.group, 'siena');
}));

test('held-out devices get no opener, others get the opener holdout from settings', () => withApp({ settings: createSettingsMemoryStore({ holdoutPct: 50, openerHoldoutPct: 30 }) }, async ({ post, openerCalls }) => {
  assert.equal((await post('/proxy/opener', { page: 'core-polo-test', deviceId: heldDevice() })).body.opener, null);
  assert.equal(openerCalls.length, 0);
  assert.equal((await post('/proxy/opener', { page: 'core-polo-test', deviceId: shownDevice() })).body.opener.kind, 'size_help');
  assert.equal(openerCalls[0].holdoutPct, 30);
}));

test('/carted logs the group for any device id, and session_start carries group and hashed device', () => withApp({ settings: createSettingsMemoryStore({ holdoutPct: 50 }) }, async ({ post, logged }) => {
  assert.equal((await post('/proxy/carted', { deviceId: heldDevice() })).status, 200);
  assert.equal((await post('/proxy/carted', { deviceId: 'nope' })).status, 400);
  assert.equal(logged.find((l) => l.event === 'carted').group, 'holdout');
  await post('/proxy/session', { deviceId: shownDevice() });
  const s = logged.find((l) => l.event === 'session_start');
  assert.deepEqual([s.group, s.vh?.length], ['siena', 16]);
}));

test('/admin/settings needs the key, clamps, logs the change, and a form post goes back to the page', () => {
  const settings = createSettingsMemoryStore({ holdoutPct: 10 });
  return withApp({ settings }, async ({ post, logged }) => {
    assert.equal((await post('/admin/settings', { holdoutPct: 30 })).status, 401);
    assert.equal((await post('/admin/settings?key=wrong', { holdoutPct: 30 })).status, 401);
    const ok = await post('/admin/settings', { holdoutPct: 90 }, { 'Content-Type': 'application/json', 'x-admin-key': 'k3y' });
    assert.equal(ok.body.holdoutPct, 50);
    const form = await post('/admin/settings', 'key=k3y&holdoutPct=20&openerHoldoutPct=5', { 'Content-Type': 'application/x-www-form-urlencoded' });
    assert.equal(form.status, 303);
    assert.match(form.location, /^\/admin\/metrics\?key=k3y&format=html#difference$/);
    assert.deepEqual(settings.get(), { holdoutPct: 20, openerHoldoutPct: 5 });
    assert.equal(logged.filter((l) => l.event === 'settings_changed').length, 2);
  });
});

test('the admin report carries the running settings', () => withApp({ settings: createSettingsMemoryStore({ holdoutPct: 15 }) }, async ({ base }) => {
  const r = await (await fetch(`${base}/admin/metrics?key=k3y`)).json();
  assert.deepEqual([r.ok, r.settings.effectiveHoldoutPct], [true, 15]);
}));

test('the page shows the comparison, a settings form with the key, and disables it on demo data', () => {
  const report = { ...buildMetrics({ dir: DEMO_DIR, orders: demoOrders(), groupOrders: demoGroupOrders() }), settings: effectiveSettings({ holdoutPct: 10 }, 25) };
  const html = metricsHtml(report, { query: new URLSearchParams({ key: 'k3y' }) });
  assert.match(html, /Does Siena make a difference/);
  assert.match(html, /name="key" value="k3y"/);
  assert.match(html, /Your plan shows Siena to 25%/);
  assert.ok(!/type="submit" disabled/.test(html));
  assert.match(metricsHtml(report, { query: new URLSearchParams({ key: 'k3y' }), demo: true }), /type="submit" disabled/);
  assert.match(metricsHtml({ ...report, settings: undefined }), /Settings show on the live server/);
});

test('/report/demo is public, reads only the demo data, and never carries settings', async () => {
  const seen = [];
  const { server } = createApp({ secret: 'x', makeSession: async () => ({}), clock: () => new Date(), adminKey: 'k3y', settings: createSettingsMemoryStore({ holdoutPct: 20 }),
    metrics: async (range) => { seen.push(range); return { ok: true }; }, metricsHtml: (r, o) => `<p>${o.publicDemo}|${o.demo}|${r.settings ? 'settings' : 'none'}</p>` });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/report/demo?data=live&days=7`);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '<p>true|true|none</p>');
    assert.equal(seen[0].demo, true);
    assert.equal((await fetch(`${base}/admin/metrics`)).status, 401, 'the live report still needs the key');
  } finally { server.close(); }
});

// ---------- anonymous Q&A and links (agent/history.mjs) ----------
test('anonymous questions join a person only through a proven link, and stay in the bucket otherwise', async () => {
  const { buildLinks, historyFor, ownersByDevice, logId } = await import('./history.mjs');
  const turns = [
    { at: '2026-11-20T10:00:00Z', sessionId: 's1', vh: 'v1', identity: { tier: 'anonymous' }, userText: 'does it run small', replyText: 'Yes, size up' },
    { at: '2026-11-21T10:00:00Z', sessionId: 's2', vh: 'v1', identity: { tier: 'full', customerRef: 'maya' }, userText: 'where is my order', replyText: 'Monday' },
    { at: '2026-11-20T11:00:00Z', sessionId: 's3', vh: 'v2', identity: { tier: 'anonymous' }, userText: 'hi', replyText: 'hello' },
    { at: '2026-11-20T12:00:00Z', sessionId: 's4', vh: 'v3', identity: { tier: 'anonymous' }, userText: 'x', replyText: 'y' },
  ];
  const links = [
    { at: '2026-11-21T10:00:00Z', vh: 'v1', to: 'customer:maya', via: 'signed_in', proven: true },
    { at: '2026-11-20T11:05:00Z', vh: 'v2', to: 'customer:maya', via: 'typed', proven: false }, // a stranger typing Maya's email
    { at: '2026-11-20T12:05:00Z', vh: 'v3', to: 'email:abc', via: 'typed', proven: false },
  ];
  const h = historyFor('customer:maya', { turns, links });
  assert.deepEqual(h.map((x) => [x.sessionId, x.known, x.a]), [['s1', false, 'Yes, size up'], ['s2', true, 'Monday']]);
  const b = buildLinks({ turns, links });
  assert.deepEqual([b.anonymousDevices, b.linkedDevices, b.stillAnonymousDevices, b.waitingOnEmailProof, b.linkedTurns], [3, 1, 2, 2, 1]);
  // The latest proven owner wins on a shared computer.
  assert.equal(ownersByDevice([...links, { at: '2026-11-25T00:00:00Z', vh: 'v1', to: 'customer:sam', via: 'signed_in', proven: true }]).get('v1'), 'customer:sam');
  assert.equal(logId('a'.repeat(32)).length, 16);
});

// ---------- weekly themes (agent/themes.mjs) ----------
test('themes: counts and quotes come from the logs, invented or repeated ids are dropped', async () => {
  const { buildThemes, themesDue, MIN_ROWS } = await import('./themes.mjs');
  const turns = Array.from({ length: 24 }, (_, i) => ({ at: `2026-11-2${i < 12 ? 3 : 4}T1${i % 10}:00:00Z`, sessionId: `s${i % 8}`, turn: i, vh: i % 2 ? 'v1' : null, identity: { tier: i % 3 ? 'anonymous' : 'full' }, userText: i < 10 ? `does the tour skort run small ${i}` : `does bf25 work on sale stuff ${i}`, replyText: 'answer' }));
  const widget = [{ event: 'add_to_cart', sessionId: 's1', at: '2026-11-23T12:00:00Z' }];
  const events = [{ type: 'handoff', sessionId: 's2', at: '2026-11-23T12:00:00Z' }];
  let seenRows;
  const call = async ({ rows }) => { seenRows = rows; return { output: { themes: [
    { title: 'Skort sizing', what_shoppers_want: 'Their size', ids: [1, 2, 3, 999], how_the_agent_did: 'handled', recommendation: 'Add the fit note', owner: 'Brand merchandising', why: 'Many ask' },
    { title: 'BF25 on sale items', what_shoppers_want: 'A discount', ids: [3, 11, 12, 13], how_the_agent_did: 'missed', recommendation: 'Say it in the greeting', owner: 'Not a role', why: 'Confusion' },
  ] } }; };
  const r = await buildThemes({ turns, widget, events, links: [], since: '2026-11-23T00:00:00Z', until: '2026-11-25T00:00:00Z', call });
  assert.equal(seenRows.length, 24);
  const [a, b] = r.themes;
  assert.deepEqual([a.title, a.questions], ['Skort sizing', 3], 'id 999 was dropped');
  assert.deepEqual([b.title, b.questions], ['BF25 on sale items', 3], 'id 3 already belonged to the first theme');
  assert.equal(b.owner, 'Shopping PM', 'unknown owner falls back');
  assert.ok(a.quotes.every((q) => /tour skort/.test(q.q)), 'quotes are real questions');
  const few = await buildThemes({ turns: turns.slice(0, 5), widget, events, links: [], call });
  assert.match(few.skipped, /themes need/);
  assert.equal(themesDue({ last: null, newQuestions: MIN_ROWS }), true);
  assert.equal(themesDue({ last: { generatedAt: new Date().toISOString() }, newQuestions: 500 }), false);
  assert.equal(themesDue({ last: null, newQuestions: 3 }), false);
});

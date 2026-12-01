// Widget server and app proxy signature tests. No network, no model: makeSession is a fake that records signals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { proxyMessage, signProxy, verifyProxy } from './proxy-auth.mjs';
import { createApp, clockFrom } from './server.mjs';

const SECRET = 'test-secret';
const now = () => Math.floor(Date.now() / 1000);

function signedQuery(extra = {}, secret = SECRET) {
  const p = new URLSearchParams({ shop: 'sienashopping.myshopify.com', path_prefix: '/apps/siena', timestamp: String(now()), ...extra });
  p.set('signature', signProxy(p, secret));
  return p;
}

// ---------- proxy-auth ----------
test('message matches Shopify docs example', () => {
  // Example from Shopify's app proxy docs: sorted, key=value, no separator, repeated keys joined with ","
  const p = new URLSearchParams('extra=1&extra=2&shop=shop-name.myshopify.com&logged_in_customer_id=1&path_prefix=%2Fapps%2Fawesome_reviews&timestamp=1317327555&signature=x');
  assert.equal(proxyMessage(p), 'extra=1,2logged_in_customer_id=1path_prefix=/apps/awesome_reviewsshop=shop-name.myshopify.comtimestamp=1317327555');
  assert.equal(signProxy(p, 'hush'), createHmac('sha256', 'hush').update(proxyMessage(p)).digest('hex'));
});

test('valid signature returns the customer id', () => {
  const r = verifyProxy(signedQuery({ logged_in_customer_id: '123456' }), SECRET);
  assert.deepEqual([r.valid, r.customerId], [true, '123456']);
});

test('valid signature, signed out: valid with no customer', () => {
  const r = verifyProxy(signedQuery({ logged_in_customer_id: '' }), SECRET);
  assert.deepEqual([r.valid, r.customerId], [true, null]);
});

test('missing signature is anonymous', () => {
  const p = new URLSearchParams({ shop: 'x', logged_in_customer_id: '123', timestamp: String(now()) });
  assert.deepEqual(verifyProxy(p, SECRET), { valid: false, customerId: null, reason: 'missing_signature' });
});

test('wrong secret is rejected', () => {
  const r = verifyProxy(signedQuery({ logged_in_customer_id: '123' }, 'other'), SECRET);
  assert.deepEqual([r.valid, r.customerId, r.reason], [false, null, 'bad_signature']);
});

test('tampered customer id is rejected', () => {
  const p = signedQuery({ logged_in_customer_id: '123' });
  p.set('logged_in_customer_id', '999');
  assert.equal(verifyProxy(p, SECRET).reason, 'bad_signature');
});

test('garbage signature is rejected without throwing', () => {
  const p = signedQuery({ logged_in_customer_id: '123' });
  p.set('signature', 'zz-not-hex');
  assert.equal(verifyProxy(p, SECRET).reason, 'bad_signature');
});

test('stale timestamp is rejected', () => {
  const r = verifyProxy(signedQuery({ logged_in_customer_id: '123', timestamp: String(now() - 3600) }), SECRET);
  assert.equal(r.reason, 'stale_timestamp');
});

test('no secret configured means nothing verifies', () => {
  assert.equal(verifyProxy(signedQuery({ logged_in_customer_id: '123' }), '').valid, false);
});

// ---------- server ----------
async function withApp(fn) {
  const made = [];
  const makeSession = async (opts) => {
    const s = {
      opts, turn: 0,
      identity: { tier: opts.signals.shopifyCustomerId ? 'full' : opts.signals.dmToken ? 'product' : 'anonymous', via: 'x', source: 'x', reasons: [] },
      greeting: opts.signals.dmToken ? { kind: 'dm_carryover', text: 'Following up from your DM.', item: 'real-one', note: null, code: 'BF25', chips: [] } : undefined,
      send: async (text, { onText }) => { s.turn++; onText('Hel'); onText('lo'); return { text: 'Hello', products: ['real-one', 'made-up'] }; },
    };
    made.push(s);
    return s;
  };
  const cardCatalog = async () => new Map([['real-one', { handle: 'real-one', title: 'Real One', price: 10, available: true }]]);
  const { server } = createApp({ secret: SECRET, makeSession, cardCatalog, clock: () => new Date('2026-11-18T19:00:00Z') });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { query, body } = {}) => {
    const res = await fetch(`${base}${path}${query ? `?${query}` : ''}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
  };
  try { await fn({ call, made }); } finally { server.close(); }
}

test('signed customer id reaches the session as a Shopify gid', () => withApp(async ({ call, made }) => {
  const r = await call('POST', '/proxy/session', { query: signedQuery({ logged_in_customer_id: '42' }), body: {} });
  assert.equal(r.status, 200);
  assert.equal(r.body.tier, 'full');
  assert.equal(made[0].opts.signals.shopifyCustomerId, 'gid://shopify/Customer/42');
}));

test('customer id from the client body or unsigned query is ignored', () => withApp(async ({ call, made }) => {
  await call('POST', '/proxy/session', { query: 'logged_in_customer_id=42', body: { shopifyCustomerId: '42', logged_in_customer_id: '42', signals: { shopifyCustomerId: '42' } } });
  assert.deepEqual(made[0].opts.signals, {});
}));

test('bad signature is anonymous even with a customer id', () => withApp(async ({ call, made }) => {
  const r = await call('POST', '/proxy/session', { query: signedQuery({ logged_in_customer_id: '42' }, 'wrong'), body: {} });
  assert.equal(r.body.tier, 'anonymous');
  assert.equal(made[0].opts.signals.shopifyCustomerId, undefined);
}));

test('dm token and page pass through only when well-formed', () => withApp(async ({ call, made }) => {
  await call('POST', '/proxy/session', { body: { dmToken: 'dmt_Lx9kmaya1117', page: 'tour-skort-lush-out' } });
  assert.equal(made[0].opts.signals.dmToken, 'dmt_Lx9kmaya1117');
  assert.equal(made[0].opts.page, 'tour-skort-lush-out');
  await call('POST', '/proxy/session', { body: { dmToken: 'nope', page: '../etc' } });
  assert.deepEqual([made[1].opts.signals.dmToken, made[1].opts.page], [undefined, null]);
}));

test('a DM session returns its carry-over greeting; others get none', () => withApp(async ({ call }) => {
  const dm = await call('POST', '/proxy/session', { body: { dmToken: 'dmt_Lx9kmaya1127', page: 'tour-skort-lush-out' } });
  const g = dm.body.greeting;
  assert.deepEqual([g.kind, g.text, g.chips], ['dm_carryover', 'Following up from your DM.', []]);
  assert.deepEqual(g.cards.map((c) => [c.handle, c.code]), [['real-one', 'BF25']]);
  const plain = await call('POST', '/proxy/session', { body: { page: 'tour-skort-lush-out' } });
  assert.equal(plain.body.greeting, undefined);
}));

test('session bound to a signed customer refuses a different or missing customer', () => withApp(async ({ call, made }) => {
  const { body } = await call('POST', '/proxy/session', { query: signedQuery({ logged_in_customer_id: '42' }), body: {} });
  const msg = { sessionId: body.sessionId, text: 'where is my order' };
  assert.equal((await call('POST', '/proxy/message', { query: signedQuery({ logged_in_customer_id: '43' }), body: msg })).status, 409);
  assert.equal((await call('POST', '/proxy/message', { body: msg })).status, 409);
  // Resuming with a different customer starts a fresh session instead of reusing the full-tier one.
  const r = await call('POST', '/proxy/session', { body: { sessionId: body.sessionId } });
  assert.notEqual(r.body.sessionId, body.sessionId);
  assert.equal(r.body.tier, 'anonymous');
  assert.equal(made.length, 2);
}));

test('message then poll returns the streamed text', () => withApp(async ({ call }) => {
  const q = signedQuery({ logged_in_customer_id: '42' });
  const { body: s } = await call('POST', '/proxy/session', { query: q, body: {} });
  const { body: t } = await call('POST', '/proxy/message', { query: q, body: { sessionId: s.sessionId, text: 'hi' } });
  let out = '', from = 0, done = false, cards = [];
  for (let i = 0; i < 20 && !done; i++) {
    // Shopify signs the whole forwarded query, including the widget's own params.
    const { body } = await call('GET', '/proxy/turn', { query: signedQuery({ logged_in_customer_id: '42', sessionId: s.sessionId, turnId: t.turnId, from: String(from) }) });
    out += body.text; from = body.next; done = body.done; cards = body.cards;
  }
  assert.equal(out, 'Hello');
  assert.deepEqual(cards.map((c) => c.handle), ['real-one']); // made-up handle never becomes a card
}));

test('stream returns SSE events ending in done', () => withApp(async ({ call }) => {
  const { body: s } = await call('POST', '/proxy/session', { body: {} });
  const { body: t } = await call('POST', '/proxy/message', { body: { sessionId: s.sessionId, text: 'hi' } });
  const r = await call('GET', '/proxy/stream', { query: `sessionId=${s.sessionId}&turnId=${t.turnId}` });
  assert.match(r.body, /event: done/);
}));

test('rejects empty and oversized messages, unknown sessions and routes', () => withApp(async ({ call }) => {
  const { body: s } = await call('POST', '/proxy/session', { body: {} });
  assert.equal((await call('POST', '/proxy/message', { body: { sessionId: s.sessionId, text: '  ' } })).status, 400);
  assert.equal((await call('POST', '/proxy/message', { body: { sessionId: s.sessionId, text: 'x'.repeat(2001) } })).status, 400);
  assert.equal((await call('POST', '/proxy/message', { body: { sessionId: 'ses_nope', text: 'hi' } })).status, 404);
  assert.equal((await call('GET', '/nope')).status, 404);
}));

test('clock defaults to the eval anchor, real and ISO overrides work', () => {
  assert.equal(clockFrom({}, '2026-11-18T19:00:00Z')().toISOString(), '2026-11-18T19:00:00.000Z');
  assert.ok(Math.abs(clockFrom({ SIENA_CLOCK: 'real' }, 'x')().getTime() - Date.now()) < 1000);
  assert.equal(clockFrom({ SIENA_CLOCK: '2026-11-19T15:00:00Z' }, 'x')().toISOString(), '2026-11-19T15:00:00.000Z');
  assert.throws(() => clockFrom({ SIENA_CLOCK: 'soon' }, 'x'));
});

// ---------- widget events and admin metrics ----------
test('add to cart event is logged for a live session, rejected otherwise', async () => {
  const logged = [];
  const makeSession = async () => ({ turn: 0, identity: { tier: 'product', via: 'x', source: 'x', reasons: [] }, send: async () => ({ text: '' }) });
  const { server } = createApp({ secret: SECRET, makeSession, clock: () => new Date(), log: (r) => logged.push(r) });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const { sessionId } = await (await post('/proxy/session', {})).json();
    assert.equal((await post('/proxy/event', { sessionId, type: 'add_to_cart', handle: 'core-polo-x', size: 'XL', suggested: true, kept: true })).status, 200);
    const e = logged.find((x) => x.event === 'add_to_cart');
    assert.deepEqual([e.sessionId, e.handle, e.size, e.suggested, e.kept, e.tier], [sessionId, 'core-polo-x', 'XL', true, true, 'product']);
    assert.equal((await post('/proxy/event', { sessionId: 'nope', type: 'add_to_cart', handle: 'x' })).status, 404);
    assert.equal((await post('/proxy/event', { sessionId, type: 'other', handle: 'x' })).status, 400);
    assert.equal((await post('/proxy/event', { sessionId, type: 'add_to_cart', handle: '../etc' })).status, 400);
  } finally { server.close(); }
});

test('session returns a conversation ref, and add to cart from a card saves a carted interest', async () => {
  const logged = [];
  const carts = [];
  const makeSession = async () => ({ turn: 0, identity: { tier: 'product', via: 'x', source: 'x', reasons: [] }, send: async () => ({ text: '' }), recordCart: (h, size) => { carts.push([h, size]); return true; } });
  const { server } = createApp({ secret: SECRET, makeSession, clock: () => new Date(), log: (r) => logged.push(r) });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const { sessionId, conv } = await (await post('/proxy/session', {})).json();
    assert.match(conv, /^[0-9a-f]{16}$/);
    assert.ok(!sessionId.includes(conv));
    assert.equal(logged.find((x) => x.event === 'session_start').conv, conv);
    assert.equal((await (await post('/proxy/session', { sessionId })).json()).conv, conv);
    await post('/proxy/event', { sessionId, type: 'add_to_cart', handle: 'tour-skort-lush-out', size: 'M' });
    assert.deepEqual(carts, [['tour-skort-lush-out', 'M']]);
    assert.equal(logged.find((x) => x.event === 'add_to_cart').interestSaved, true);
  } finally { server.close(); }
});

test('visit is logged without a session, with a clean page handle only', async () => {
  const logged = [];
  const { server } = createApp({ secret: SECRET, makeSession: async () => ({}), clock: () => new Date(), log: (r) => logged.push(r) });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body) => fetch(`${base}/proxy/visit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    assert.equal((await post({ page: 'tour-skort-lush-out', dm: true })).status, 200);
    await post({ page: '../etc' });
    assert.deepEqual(logged.filter((l) => l.event === 'visit').map((l) => [l.page, l.dm, l.signedIn]), [['tour-skort-lush-out', true, false], [null, false, false]]);
  } finally { server.close(); }
});

test('admin metrics needs the key, and does not exist without one', async () => {
  const seen = [];
  const metrics = async (range) => { seen.push(range); return { ok: true }; };
  const start = async (adminKey) => {
    const { server } = createApp({ secret: SECRET, makeSession: async () => ({}), clock: () => new Date(), adminKey, metrics, metricsHtml: () => '<p>m</p>' });
    await new Promise((r) => server.listen(0, r));
    return { server, base: `http://127.0.0.1:${server.address().port}` };
  };
  const a = await start('k3y');
  try {
    assert.equal((await fetch(`${a.base}/admin/metrics`)).status, 401);
    assert.equal((await fetch(`${a.base}/admin/metrics?key=wrong`)).status, 401);
    const ok = await fetch(`${a.base}/admin/metrics?key=k3y&since=2026-11-21`);
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true });
    assert.equal(seen[0].since, '2026-11-21T00:00:00.000Z');
    await fetch(`${a.base}/admin/metrics?key=k3y&window=bf`);
    assert.deepEqual(seen.at(-1), { since: '2026-11-27T05:00:00.000Z', until: '2026-12-01T05:00:00.000Z', demo: false });
    assert.equal((await fetch(`${a.base}/admin/metrics`, { headers: { 'x-admin-key': 'k3y' } })).status, 200);
    assert.match(await (await fetch(`${a.base}/admin/metrics?key=k3y&format=html`)).text(), /<p>m<\/p>/);
  } finally { a.server.close(); }
  const b = await start(null);
  try { assert.equal((await fetch(`${b.base}/admin/metrics?key=anything`)).status, 404); } finally { b.server.close(); }
});

// ---------- widget assets ----------
test('widget JS and CSS are served with caching, gzip and 304s', async () => {
  const { loadWidgetAssets } = await import('./widget-assets.mjs');
  const { server } = createApp({ secret: SECRET, makeSession: async () => ({}), clock: () => new Date(), widgetAssets: loadWidgetAssets() });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const js = await fetch(`${base}/widget/siena-chat.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);
    assert.match(await js.text(), /siena-chat-root/);
    const css = await fetch(`${base}/widget/siena-chat.css`);
    assert.match(css.headers.get('content-type'), /text\/css/);
    const again = await fetch(`${base}/widget/siena-chat.js`, { headers: { 'If-None-Match': js.headers.get('etag') } });
    assert.equal(again.status, 304);
    assert.equal((await fetch(`${base}/widget/other.js`)).status, 404);
    assert.equal((await fetch(`${base}/widget/siena-chat.js`, { method: 'POST' })).status, 404);
  } finally { server.close(); }
});

test('after a handoff the model is never called again; messages are held for the team', async () => {
  const logged = [];
  let sends = 0;
  const makeSession = async () => {
    const s = {
      turn: 0, identity: { tier: 'anonymous', via: 'x', source: 'x', reasons: [] },
      send: async () => { sends++; s.turn++; s.handoff = { id: 'HO-1' }; return { text: 'Passing you to the team.', products: [] }; },
    };
    return s;
  };
  const { server } = createApp({ secret: SECRET, makeSession, clock: () => new Date(), log: (r) => logged.push(r) });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  try {
    const { sessionId } = await post('/proxy/session', {});
    const { turnId } = await post('/proxy/message', { sessionId, text: 'I want a person' });
    let t;
    do { t = await fetch(`${base}/proxy/turn?sessionId=${sessionId}&turnId=${turnId}`).then((r) => r.json()); } while (!t.done);
    assert.equal(t.handoff, 'HO-1');
    const held = await post('/proxy/message', { sessionId, text: 'Still there?' });
    assert.deepEqual([held.held, held.handoff, held.turnId], [true, 'HO-1', undefined]);
    assert.equal(sends, 1);
    assert.equal(logged.find((l) => l.event === 'handoff_message').text, 'Still there?');
    assert.equal((await post('/proxy/session', { sessionId })).handoff, 'HO-1');
  } finally { server.close(); }
});

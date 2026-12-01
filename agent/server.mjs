// Widget server. Sits behind the Shopify app proxy: the storefront calls /apps/siena/*, Shopify signs the
// request and forwards it here as /proxy/*. Wraps createSession from agent/chat.mjs; it does not reimplement the loop.
//
// Run:  node --env-file=.env agent/server.mjs   (PORT, default 8787; SIENA_CLOCK, see below)
//
// Identity rule: the Shopify customer id comes only from a verified proxy signature (logged_in_customer_id).
// Nothing the browser sends can set it. Unsigned or badly signed requests are anonymous.
// A session is bound to the signed customer it started with. If a later request carries a different signed
// customer (signed out, or someone else), the server refuses it with 409 and the widget starts a new session.
//
// Endpoints (all under /proxy):
//   POST /session  { sessionId?, dmToken?, page?, deviceId? }  -> { sessionId, conv, tier, resumed }
//   conv is convRef(sessionId). The widget writes it to cart attribute siena_conv on the first add to cart, so orders
//   from a chat can be counted (agent/metrics.mjs funnel). It can't be turned back into the session id.
//   POST /message  { sessionId, text }               -> { turnId }, or { held: true, handoff } once handed off
//   After handoff_to_human, the model is never called again in that session: messages are logged for the team
//   (widget.jsonl handoff_message) and the widget shows that a person will reply. This is the fix for the
//   "AI keeps replying after escalation" complaint.
//   GET  /turn?sessionId&turnId&from=N               -> { text, next, done, tier, error }   (poll)
//   GET  /stream?sessionId&turnId                    -> SSE: delta / done (with product cards and quick replies) / error events
//   POST /event    { sessionId, type: 'add_to_cart', handle, size, suggested, kept } -> { ok }   (widget.jsonl)
//   POST /opener   { page, dmToken?, deviceId } -> { opener: { kind, text, chips } | null }   The line shown beside the
//                  launcher before the chat opens (agent/openers.mjs). Held-out devices get null; logged either way.
//                  The server keeps what it served per device for 30 minutes, so a chat opened from it knows what it said.
//   POST /opener/event { deviceId, type: shown | clicked | dismissed, kind } -> { ok }   (widget.jsonl)
//   POST /carted   { deviceId, dm? } -> { ok }   the cart has something in it (any source), once per tab, both groups.
//   POST /visit    { page?, dm?, deviceId? } -> { ok, group, show, vh }   one per browser tab session, before any chat
//                  (widget.jsonl visit). The denominator for "share of visitors who opened the chat", and where the
//                  holdout is decided (agent/settings.mjs): group holdout means the widget stays hidden. The widget
//                  writes group and vh to cart attributes siena_group and siena_vh, so every order, with or without a
//                  chat, says which group placed it (agent/experiment.mjs).
// Outside the proxy: GET /widget/siena-chat.js|css (the widget itself; the extension only ships a loader, see
// agent/widget-assets.mjs), GET /p/<code> (DM short link) and GET /demo/<ref> (simulated DM page), see agent/links.mjs.
// GET /demo-steps -> the demo guide's acts and steps for the store's demo panel (agent/demo-steps.mjs, widget/siena-demo.js).
// GET /admin/metrics?key=&days=7|14|28&since=&until=&window=bf&data=demo&format=html  -> metrics read-out (agent/metrics.mjs). Needs SIENA_ADMIN_KEY;
// days counts back from now (from the end of the demo data with data=demo); since/until override it. window=bf is
// Black Friday to Cyber Monday (Nov 27 to Nov 30 ET) and overrides both. data=demo reads the synthetic logs from
// generator/runtime-demo.mjs, and the page says so.
// POST /admin/settings (same key, JSON or form) { holdoutPct, openerHoldoutPct } -> saves agent/settings.mjs values. A form
// post redirects back to the metrics page.
// without it the route doesn't exist. The key can also go in an x-admin-key header.
//
// Clock: SIENA_CLOCK=real uses the wall clock. Unset, it uses the eval anchor (Black Friday, Fri Nov 27, 2026, 2:00 pm ET),
// because the demo stories (ship cutoff passed, Sam's change window) only hold at that time. Any ISO string also works.
import { createServer as createHttpServer } from 'node:http';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { verifyProxy } from './proxy-auth.mjs';
import { buildCards, buildOrderCards } from './cards.mjs';
import { serveWidgetAsset } from './widget-assets.mjs';
import { convRef } from './runtime.mjs';
import { RANGES } from './record.mjs';
import { DEVICE_ID } from './device.mjs';
import { effectiveSettings, agentGroup } from './settings.mjs';
import { logId } from './history.mjs';

const DEMO_END = '2026-11-28T00:00:00.000Z'; // end of the synthetic demo logs, the day after Black Friday (agent/metrics.mjs DEMO_END)

export const LIMITS = { maxText: 2000, maxTurns: 40, maxSessions: 500, sessionTtlMs: 2 * 60 * 60 * 1000, maxEvents: 100 };
const DM_TOKEN = /^dmt_[A-Za-z0-9]{4,40}$/;
const HANDLE = /^[a-z0-9][a-z0-9-]{0,120}$/;

export function clockFrom(env, evalClock) {
  const v = env.SIENA_CLOCK;
  if (!v) return () => new Date(evalClock);
  if (v === 'real') return () => new Date();
  const t = new Date(v);
  if (Number.isNaN(t.getTime())) throw new Error(`Bad SIENA_CLOCK: ${v}`);
  return () => t;
}

const id = (p) => `${p}_${randomBytes(16).toString('hex')}`;

const digest = (v) => createHash('sha256').update(String(v)).digest();
// Logs carry a short hash of the device id, enough to join opener events, never the id itself.
const hashId = (v) => logId(v); // agent/history.mjs: the same hash turns.jsonl carries as vh
export const keyMatches = (given, want) => !!want && !!given && timingSafeEqual(digest(given), digest(want));

// deps: { secret, makeSession(opts) -> session, clock() -> Date, model?, log?, cardCatalog?() -> Map, links?, opener?(args) -> result,
//         adminKey?, metrics?({ since, until }) -> report, metricsHtml?(report) -> string, widgetAssets? (loadWidgetAssets()),
//         settings? (agent/settings.mjs store; without one nobody is held out), coverage? (plan coverage %, default 100),
//         demoSteps?() -> { acts } (agent/demo-steps.mjs) }
export function createApp({ secret, makeSession, clock, model, log = () => {}, cardCatalog = async () => new Map(), links = null, adminKey = null, metrics = null, metricsHtml = null, record = null, ask = null, widgetAssets = null, opener = null, settings = null, coverage = 100, outbox = null, demoSteps = null }) {
  const current = () => (settings ? effectiveSettings(settings.get(), coverage) : { effectiveHoldoutPct: 0, openerHoldoutPct: 0 });
  const groupOf = (deviceId, dm) => agentGroup({ deviceId, dm, holdoutPct: current().effectiveHoldoutPct });
  const sessions = new Map(); // sessionId -> { session, customerId, createdAt, lastAt, turns: Map, busy }
  const openers = new Map(); // deviceId -> { kind, text, at }: what /opener served, for a chat opened from it
  const OPENER_TTL_MS = 30 * 60 * 1000;

  const sweep = () => {
    const cut = Date.now() - LIMITS.sessionTtlMs;
    for (const [k, s] of sessions) if (s.lastAt < cut) sessions.delete(k);
  };

  // Ask Siena limits: 12 questions per visitor per 10 minutes, 400 a day across everyone.
  const ASK_LIMIT = { perIp: 12, windowMs: 10 * 60 * 1000, perDay: 400 };
  const askHits = new Map(); // ip -> [timestamps]
  let askDay = { day: '', n: 0 };
  const askAllowed = (ip) => {
    const now = Date.now(), today = new Date(now).toISOString().slice(0, 10);
    if (askDay.day !== today) askDay = { day: today, n: 0 };
    if (askDay.n >= ASK_LIMIT.perDay) return false;
    const recent = (askHits.get(ip) ?? []).filter((t) => now - t < ASK_LIMIT.windowMs);
    if (recent.length >= ASK_LIMIT.perIp) { askHits.set(ip, recent); return false; }
    recent.push(now); askHits.set(ip, recent); askDay.n++;
    if (askHits.size > 5000) for (const [k, v] of askHits) if (!v.some((t) => now - t < ASK_LIMIT.windowMs)) askHits.delete(k);
    return true;
  };

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  };

  const readBody = (req) => new Promise((resolve, reject) => {
    let raw = '';
    const form = String(req.headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded');
    req.on('data', (c) => { raw += c; if (raw.length > 16_000) { reject(new Error('too_large')); req.destroy(); } });
    req.on('end', () => { try { resolve(form ? Object.fromEntries(new URLSearchParams(raw)) : raw ? JSON.parse(raw) : {}); } catch { reject(new Error('bad_json')); } });
    req.on('error', reject);
  });

  // What every reply tells the widget about the session: identity tier, and the handoff id once handed to a person.
  const meta = (s) => ({ tier: s.session.identity.tier, handoff: s.session.handoff?.id ?? null });

  // Look up a session and enforce the customer binding.
  const getSession = (sessionId, auth) => {
    const s = typeof sessionId === 'string' ? sessions.get(sessionId) : null;
    if (!s) return { error: [404, { error: 'no_session' }] };
    if (s.customerId !== auth.customerId) return { error: [409, { error: 'session_reset' }] };
    s.lastAt = Date.now();
    return { s };
  };

  async function handle(req, res) {
    const url = new URL(req.url, 'http://local');
    if (url.pathname === '/health') return send(res, 200, { ok: true });
    if (serveWidgetAsset(req, res, url.pathname, widgetAssets)) return;

    // DM short links and the simulated DM page (served on the tunnel host, not through the proxy).
    const html = (status, body) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(body); };
    const short = req.method === 'GET' && links && url.pathname.match(/^\/p\/([A-Za-z0-9]{2,20})$/);
    if (short) {
      const add = url.searchParams.get('add');
      const page = await links.redirect(short[1], { add });
      log({ event: 'dm_link_click', code: short[1], found: !!page, ...(add ? { add } : {}) });
      return page ? html(200, page) : html(404, 'Link not found');
    }
    // The demo guide's steps for the store's demo panel. Public (the guide is public), readable from the store's origin.
    if (req.method === 'GET' && url.pathname === '/demo-steps' && demoSteps) {
      let body;
      try { body = JSON.stringify(await demoSteps()); } catch (e) { log({ event: 'demo_steps_error', error: e.message }); return send(res, 502, { error: 'guide_unavailable' }); }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60', 'Access-Control-Allow-Origin': '*' });
      return res.end(body);
    }
    const demo = req.method === 'GET' && links && url.pathname.match(/^\/demo\/([a-z0-9-]{1,40})$/);
    if (demo) {
      const page = await links.demo(demo[1]);
      return page ? html(200, page) : html(404, 'Demo not found');
    }
    // GET /record/demo: the shared record (agent/record.mjs, agent/record-page.mjs) on the synthetic fixtures. No key:
    // sample data only, no emails or addresses.
    if (req.method === 'GET' && url.pathname === '/record/demo' && record) return html(200, await record(url.searchParams));
    // POST /record/ask { question, page, range, history }: Ask Siena on the record's sample data (agent/record-ask.mjs).
    // Public like the record, so it's capped per visitor and per day to bound model spend.
    if (req.method === 'POST' && url.pathname === '/record/ask' && ask) {
      const ip = String(req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? '').split(',')[0].trim() || 'unknown';
      if (!askAllowed(ip)) return send(res, 429, { error: 'rate_limited', message: 'That is a lot of questions in a short time. Try again in a few minutes.' });
      let body;
      try { body = await readBody(req); } catch { return send(res, 400, { error: 'bad_request', message: 'Siena could not read that question.' }); }
      try {
        const out = await ask(body);
        return send(res, out.status ?? 200, out.body);
      } catch (e) {
        log({ event: 'record_ask_error', error: e.message });
        return send(res, 502, { error: 'ask_failed', message: 'Siena could not answer that right now. Try again in a moment.' });
      }
    }
    // GET /report/demo: the same page on the synthetic demo logs only, no key, for the public demo guide. It never reads
    // live logs or settings. Takes the record's ?range= (and the older days and window=bf options).
    const publicDemo = !!(req.method === 'GET' && url.pathname === '/report/demo' && metrics && metricsHtml);
    if (publicDemo || (req.method === 'GET' && url.pathname === '/admin/metrics' && adminKey && metrics)) {
      if (!publicDemo && !keyMatches(req.headers['x-admin-key'] ?? url.searchParams.get('key'), adminKey)) return send(res, 401, { error: 'unauthorized' });
      const when = (k) => { const v = url.searchParams.get(k); const t = v ? new Date(v) : null; return t && !Number.isNaN(t.getTime()) ? t.toISOString() : null; };
      const demo = publicDemo || url.searchParams.get('data') === 'demo';
      const days = [7, 14, 28].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : null;
      const anchor = demo ? new Date(DEMO_END).getTime() : Date.now();
      // The record's date ranges (?range=bf|30d|90d|12m, midnight ET to midnight ET), so the report and the record show
      // the same dates. ?window=bf is the old Black Friday link; ?days= and since/until still work for admin URLs.
      const custom = days || when('since') || when('until');
      const rk = RANGES[url.searchParams.get('range')] ? url.searchParams.get('range') : url.searchParams.get('window') === 'bf' ? 'bf' : custom ? null : '12m';
      const win = rk ? { since: `${RANGES[rk].from}T05:00:00.000Z`, until: `${RANGES[rk].to}T05:00:00.000Z` } : null;
      const since = win?.since ?? when('since') ?? (days ? new Date(anchor - days * 864e5).toISOString() : null);
      const report = { ...(await metrics({ since, until: win?.until ?? when('until'), demo })), ...(settings && !publicDemo ? { settings: current() } : {}) };
      if (publicDemo) return html(200, metricsHtml(report, { query: new URLSearchParams(), range: rk ?? '12m', days: null, demo: true, publicDemo: true }));
      if (url.searchParams.get('format') === 'html' && metricsHtml) {
        const query = new URLSearchParams();
        if (url.searchParams.get('key')) query.set('key', url.searchParams.get('key'));
        if (demo) query.set('data', 'demo');
        return html(200, metricsHtml(report, { query, range: rk, days, demo }));
      }
      return send(res, 200, report);
    }
    // Order codes the chat would have emailed, while no mail provider is connected (agent/mailer.mjs). Admin key only.
    if (req.method === 'GET' && url.pathname === '/admin/outbox' && adminKey && outbox) {
      if (!keyMatches(req.headers['x-admin-key'] ?? url.searchParams.get('key'), adminKey)) return send(res, 401, { error: 'unauthorized' });
      return html(200, outbox.html(outbox.read()));
    }
    if (req.method === 'POST' && url.pathname === '/admin/settings' && adminKey && settings) {
      const body = await readBody(req);
      const given = req.headers['x-admin-key'] ?? url.searchParams.get('key') ?? body.key;
      if (!keyMatches(given, adminKey)) return send(res, 401, { error: 'unauthorized' });
      const before = current();
      settings.set(body);
      const after = current();
      log({ event: 'settings_changed', from: { holdoutPct: before.holdoutPct, openerHoldoutPct: before.openerHoldoutPct }, to: { holdoutPct: after.holdoutPct, openerHoldoutPct: after.openerHoldoutPct } });
      if (String(req.headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded')) {
        const back = new URLSearchParams({ key: String(body.key ?? ''), format: 'html' });
        res.writeHead(303, { Location: `/admin/metrics?${back}#difference`, 'Cache-Control': 'no-store' });
        return res.end();
      }
      return send(res, 200, after);
    }
    if (!url.pathname.startsWith('/proxy/')) return send(res, 404, { error: 'not_found' });
    const route = url.pathname.slice('/proxy'.length);
    const auth = verifyProxy(url.searchParams, secret);
    if (!auth.valid && url.searchParams.has('signature')) log({ event: 'proxy_signature_rejected', reason: auth.reason });

    // Diagnostic: shows whether Shopify forwarded the request and signed it. Never echoes the customer id.
    if (req.method === 'GET' && route === '/ping') return send(res, 200, { ok: true, signed: auth.valid, reason: auth.reason, signedIn: !!auth.customerId });

    if (req.method === 'POST' && route === '/session') {
      const body = await readBody(req);
      if (body.sessionId) {
        const { s } = getSession(body.sessionId, auth);
        if (s) return send(res, 200, { sessionId: body.sessionId, conv: convRef(body.sessionId), ...meta(s), resumed: true });
        // Unknown session, or one bound to a different signed customer: start a fresh one.
      }
      sweep();
      if (sessions.size >= LIMITS.maxSessions) return send(res, 503, { error: 'busy' });
      const signals = {};
      if (auth.customerId) signals.shopifyCustomerId = `gid://shopify/Customer/${auth.customerId}`;
      if (typeof body.dmToken === 'string' && DM_TOKEN.test(body.dmToken)) signals.dmToken = body.dmToken;
      // Random per-browser id from the widget. Never an identity: it only finds what this browser chose to remember.
      if (typeof body.deviceId === 'string' && DEVICE_ID.test(body.deviceId)) signals.deviceId = body.deviceId;
      const page = typeof body.page === 'string' && HANDLE.test(body.page) ? body.page : null;
      // Opened from the opener bubble: pass the line we served (never text from the page) so the agent knows what it said.
      const served = body.fromOpener === true && signals.deviceId ? openers.get(signals.deviceId) : null;
      const openerText = served && Date.now() - served.at < OPENER_TTL_MS ? served.text : null;
      const sessionId = id('ses');
      const session = await makeSession({ signals, page, now: clock(), sessionId, ...(model ? { model } : {}), ...(openerText ? { opener: openerText } : {}) });
      sessions.set(sessionId, { session, customerId: auth.customerId, createdAt: Date.now(), lastAt: Date.now(), turns: new Map(), busy: false });
      const idn = session.identity;
      const vh = signals.deviceId ? hashId(signals.deviceId) : null;
      log({ event: 'session_start', sessionId, conv: convRef(sessionId), tier: idn.tier, via: idn.via, source: idn.source, signed: auth.valid, page, reasons: idn.reasons, device: session.device ? (session.device.remembered ? 'remembered' : 'available') : null, vh, group: groupOf(signals.deviceId, !!signals.dmToken) });
      // greeting: arrived from a DM link, the chat's first line and the DM's product as a card with her size picked
      // (agent/openers.mjs dmGreeting). The card carries the DM's code, which its Add to cart applies to the cart.
      let greeting = null;
      if (session.greeting) {
        const g = session.greeting;
        let cards = [];
        if (g.item) {
          try {
            const handle = g.item.split(':')[0];
            cards = buildCards([g.item], await cardCatalog(), g.note ? { [handle]: g.note } : {}).map((c) => (g.code ? { ...c, code: g.code } : c));
          } catch (e) { log({ event: 'cards_error', error: e.message }); }
        }
        greeting = { kind: g.kind, text: g.text, cards, chips: g.chips ?? [] };
      }
      return send(res, 200, { sessionId, conv: convRef(sessionId), tier: idn.tier, resumed: false, ...(greeting ? { greeting } : {}) });
    }

    if (req.method === 'POST' && route === '/message') {
      const body = await readBody(req);
      const { s, error } = getSession(body.sessionId, auth);
      if (error) return send(res, ...error);
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text || text.length > LIMITS.maxText) return send(res, 400, { error: 'bad_text' });
      if (s.busy) return send(res, 409, { error: 'turn_in_progress' });
      if (s.session.handoff) {
        if ((s.held = (s.held ?? 0) + 1) > LIMITS.maxTurns) return send(res, 429, { error: 'turn_limit' });
        log({ event: 'handoff_message', sessionId: body.sessionId, handoff: s.session.handoff.id, tier: s.session.identity.tier, text });
        return send(res, 200, { held: true, ...meta(s) });
      }
      if (s.session.turn >= LIMITS.maxTurns) return send(res, 429, { error: 'turn_limit' });
      const turnId = id('turn');
      const turn = { text: '', cards: [], choices: [], mail: null, steps: [], stepN: 0, done: false, error: null, listeners: new Set() };
      s.turns.set(turnId, turn);
      s.busy = true;
      const notify = (ev) => { for (const l of turn.listeners) l(ev); };
      s.session.send(text, {
        onText: (d) => { turn.text += d; notify({ type: 'delta', text: d }); },
        onStep: (steps) => { if (!steps?.length) return; turn.steps = steps; turn.stepN++; notify({ type: 'step', steps, n: turn.stepN }); },
      })
        .then(async (r) => {
          let cards = [];
          try {
            const cat = await cardCatalog();
            const changed = buildOrderCards(r.orderCards, cat);
            const asked = (r.products ?? []).filter((h) => !changed.some((c) => c.handle === String(h).split(':')[0]));
            const shop = buildCards(asked, cat, r.productNotes);
            if (asked.length !== shop.length) log({ event: 'cards_dropped', asked, shown: shop.map((c) => c.handle) });
            cards = [...changed, ...shop];
          } catch (e) { log({ event: 'cards_error', error: e.message }); }
          turn.text = r.text; turn.cards = cards; turn.choices = r.choices ?? []; turn.mail = r.demoMail ?? null; turn.done = true;
          notify({ type: 'done', text: r.text, cards, choices: turn.choices, mail: turn.mail, ...meta(s) });
        })
        .catch((e) => { turn.error = 'agent_error'; turn.done = true; log({ event: 'turn_error', error: e.message }); notify({ type: 'error' }); })
        .finally(() => { s.busy = false; });
      return send(res, 200, { turnId });
    }

    if (req.method === 'POST' && route === '/opener') {
      const body = await readBody(req);
      if (!opener) return send(res, 200, { opener: null });
      const page = typeof body.page === 'string' && HANDLE.test(body.page) ? body.page : null;
      const deviceId = typeof body.deviceId === 'string' && DEVICE_ID.test(body.deviceId) ? body.deviceId : null;
      if (!page || !deviceId) return send(res, 200, { opener: null });
      const signals = { deviceId };
      if (auth.customerId) signals.shopifyCustomerId = `gid://shopify/Customer/${auth.customerId}`;
      if (typeof body.dmToken === 'string' && DM_TOKEN.test(body.dmToken)) signals.dmToken = body.dmToken;
      if (groupOf(deviceId, !!signals.dmToken) === 'holdout') return send(res, 200, { opener: null }); // never sees Siena
      let r;
      try { r = await opener({ signals, page, now: clock(), holdoutPct: current().openerHoldoutPct }); } catch (e) { log({ event: 'opener_error', error: e.message }); return send(res, 200, { opener: null }); }
      if (openers.size > 5000) openers.clear();
      if (r.opener) openers.set(deviceId, { kind: r.opener.kind, text: r.opener.text, at: Date.now() });
      if (r.kind) log({ event: r.held ? 'opener_held_out' : 'opener_offered', kind: r.kind, tier: r.tier, page, device: hashId(deviceId) });
      return send(res, 200, { opener: r.opener });
    }

    if (req.method === 'POST' && route === '/opener/event') {
      const body = await readBody(req);
      const type = ['shown', 'clicked', 'dismissed'].includes(body.type) ? body.type : null;
      const deviceId = typeof body.deviceId === 'string' && DEVICE_ID.test(body.deviceId) ? body.deviceId : null;
      const kind = typeof body.kind === 'string' && /^[a-z_]{1,20}$/.test(body.kind) ? body.kind : null;
      if (!type || !deviceId) return send(res, 400, { error: 'bad_event' });
      log({ event: `opener_${type}`, kind, device: hashId(deviceId) });
      return send(res, 200, { ok: true });
    }

    if (req.method === 'POST' && route === '/visit') {
      const body = await readBody(req);
      const page = typeof body.page === 'string' && HANDLE.test(body.page) ? body.page : null;
      const deviceId = typeof body.deviceId === 'string' && DEVICE_ID.test(body.deviceId) ? body.deviceId : null;
      const group = groupOf(deviceId, body.dm === true);
      const vh = deviceId ? hashId(deviceId) : null;
      log({ event: 'visit', page, dm: body.dm === true, signedIn: !!auth.customerId, group, vh });
      return send(res, 200, { ok: true, group, show: group !== 'holdout', vh });
    }

    // Something in the cart, once per device per tab, for both groups (the holdout never sees a chat card, so this is
    // how its add to cart is counted). widget.jsonl carted.
    if (req.method === 'POST' && route === '/carted') {
      const body = await readBody(req);
      const deviceId = typeof body.deviceId === 'string' && DEVICE_ID.test(body.deviceId) ? body.deviceId : null;
      if (!deviceId) return send(res, 400, { error: 'bad_event' });
      log({ event: 'carted', group: groupOf(deviceId, body.dm === true), vh: hashId(deviceId) });
      return send(res, 200, { ok: true });
    }

    // Widget events. Only add to cart today: did the shopper keep the size the agent preselected? Joined to map_size
    // calls (events.jsonl size_mapped) by sessionId and handle in agent/metrics.mjs.
    if (req.method === 'POST' && route === '/event') {
      const body = await readBody(req);
      const { s, error } = getSession(body.sessionId, auth);
      if (error) return send(res, ...error);
      if (body.type !== 'add_to_cart' || typeof body.handle !== 'string' || !HANDLE.test(body.handle)) return send(res, 400, { error: 'bad_event' });
      if ((s.events = (s.events ?? 0) + 1) > LIMITS.maxEvents) return send(res, 429, { error: 'event_limit' });
      const size = typeof body.size === 'string' ? body.size.slice(0, 24) : null;
      let interestSaved = false;
      try { interestSaved = !!s.session.recordCart?.(body.handle, size); } catch (e) { log({ event: 'interest_error', error: e.message }); }
      log({ event: 'add_to_cart', sessionId: body.sessionId, tier: s.session.identity.tier, handle: body.handle, size, suggested: body.suggested === true, kept: body.kept === true, interestSaved });
      return send(res, 200, { ok: true });
    }

    if (req.method === 'GET' && (route === '/turn' || route === '/stream')) {
      const { s, error } = getSession(url.searchParams.get('sessionId'), auth);
      if (error) return send(res, ...error);
      const turn = s.turns.get(url.searchParams.get('turnId'));
      if (!turn) return send(res, 404, { error: 'no_turn' });

      if (route === '/turn') {
        const from = Math.max(0, Number(url.searchParams.get('from')) || 0);
        return send(res, 200, { text: turn.text.slice(from), next: turn.text.length, done: turn.done, steps: turn.done ? [] : turn.steps, stepN: turn.stepN, ...(turn.done && !turn.error ? { full: turn.text } : {}), cards: turn.done ? turn.cards : [], choices: turn.done ? turn.choices : [], mail: turn.done ? turn.mail : null, ...meta(s), error: turn.error });
      }

      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      const write = (ev) => res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
      if (turn.text) write({ type: 'delta', text: turn.text });
      if (!turn.done && turn.steps.length) write({ type: 'step', steps: turn.steps, n: turn.stepN });
      if (turn.done) { write(turn.error ? { type: 'error' } : { type: 'done', text: turn.text, cards: turn.cards, choices: turn.choices, mail: turn.mail, ...meta(s) }); return res.end(); }
      const l = (ev) => { write(ev); if (ev.type === 'done' || ev.type === 'error') { turn.listeners.delete(l); res.end(); } };
      turn.listeners.add(l);
      req.on('close', () => turn.listeners.delete(l));
      return;
    }

    return send(res, 404, { error: 'not_found' });
  }

  const server = createHttpServer((req, res) => {
    handle(req, res).catch((e) => {
      const known = { too_large: 413, bad_json: 400 }[e.message];
      log({ event: 'request_error', error: e.message });
      if (!res.headersSent) send(res, known ?? 500, { error: known ? e.message : 'server_error' });
      else res.end();
    });
  });
  return { server, sessions };
}

// ---------- run ----------
if (import.meta.url === `file://${process.argv[1]}`) {
  const { createSession, EVAL_CLOCK, DEFAULT_MODEL } = await import('./chat.mjs');
  const { RUNTIME, appendLog } = await import('./runtime.mjs');
  const secret = process.env.SHOPIFY_CLIENT_SECRET;
  if (!secret) throw new Error('SHOPIFY_CLIENT_SECRET missing: proxy signatures cannot be checked');
  const clock = clockFrom(process.env, EVAL_CLOCK);
  const model = process.env.SIENA_MODEL || DEFAULT_MODEL;
  const log = (rec) => {
    const entry = { at: new Date().toISOString(), ...rec };
    appendLog('widget.jsonl', entry);
    console.log(JSON.stringify(entry));
  };
  const { liveCardCatalog } = await import('./cards.mjs');
  const { createLinks } = await import('./links.mjs');
  const publicUrl = process.env.SIENA_PUBLIC_URL || 'https://siena.ferrisworks.dev';
  const links = createLinks({ storeUrl: `https://${process.env.SHOPIFY_STORE}`, publicUrl, catalog: liveCardCatalog });
  const { createDemoSteps } = await import('./demo-steps.mjs');
  const demoSteps = createDemoSteps({ url: process.env.SIENA_DEMO_GUIDE_URL || 'https://productos.ferrisworks.dev/shopping-agent-demo.html', storeUrl: `https://${process.env.SHOPIFY_STORE}`, publicUrl });
  const { buildMetrics, metricsHtml, DEMO_DIR, demoOrders, demoGroupOrders } = await import('./metrics.mjs');
  const adminKey = process.env.SIENA_ADMIN_KEY || null;
  // The shared record page: fixtures don't change while the server runs, so join them once.
  const { loadRecordData, buildRecord } = await import('./record.mjs');
  const { recordHtml } = await import('./record-page.mjs');
  // One joined record per date range, built on first use.
  const { rangeKey } = await import('./record.mjs');
  let recordRaw = null;
  const records = new Map();
  const recordFor = (k) => { if (!records.has(k)) records.set(k, buildRecord(recordRaw ??= loadRecordData(), RANGES[k])); return records.get(k); };
  // The record tour (agent/record-tour.mjs): built once from the 12-month record and Black Friday's chats, shown on the
  // record pages and the public Shopping Agent report.
  const { buildTour } = await import('./record-tour.mjs');
  let tourData = null;
  const tour = () => {
    try { return tourData ??= buildTour(recordFor('12m'), buildMetrics({ dir: DEMO_DIR, since: `${RANGES.bf.from}T05:00:00.000Z`, until: `${RANGES.bf.to}T05:00:00.000Z`, orders: demoOrders(), groupOrders: demoGroupOrders() })); } catch (e) { log({ event: 'tour_error', error: e.message }); return null; }
  };
  const record = async (query) => recordHtml(recordFor(rangeKey(query.get('range'))), { query, tour: tour() });
  // Ask Siena (agent/record-ask.mjs): the record and the Shopping Agent report for the range as context, built once per
  // range. Questions are not logged, only their length and the token usage.
  const { askContext, askSiena, cleanAsk, refLinks } = await import('./record-ask.mjs');
  const { PAGES } = await import('./record-shell.mjs');
  const askContexts = new Map();
  const ask = async (body) => {
    const c = cleanAsk(body);
    if (c.error) return { status: 400, body: { error: 'bad_question', message: c.error } };
    const k = rangeKey(body.range), page = Object.hasOwn(PAGES, body.page ?? '') ? body.page : 'overview', r = recordFor(k);
    if (!askContexts.has(k)) {
      const shopping = await metrics({ demo: true, since: `${RANGES[k].from}T05:00:00.000Z`, until: `${RANGES[k].to}T05:00:00.000Z` });
      askContexts.set(k, askContext(r, { range: k, shopping }));
    }
    const out = await askSiena({ question: c.question, history: c.history, context: askContexts.get(k), page });
    log({ event: 'record_ask', range: k, page, chars: c.question.length, turns: c.history.length, model: out.model, input: out.usage?.input_tokens, cached: out.usage?.cache_read_input_tokens, output: out.usage?.output_tokens });
    return { status: 200, body: { answer: out.answer, refs: refLinks(out.refs, r, k) } };
  };
  const { loadWidgetAssets } = await import('./widget-assets.mjs');
  // Orders for the funnel come live from Shopify; if that fails the read-out still renders without the order step.
  const { chatOrders, groupOrders } = await import('./shop.mjs');
  const metrics = async ({ demo, ...range }) => {
    if (demo) return buildMetrics({ dir: DEMO_DIR, ...range, orders: demoOrders(), groupOrders: demoGroupOrders() });
    let orders = null, tagged = null;
    try { orders = await chatOrders({ since: range.since }); } catch (e) { log({ event: 'metrics_orders_error', error: e.message }); }
    try { tagged = await groupOrders({ since: range.since }); } catch (e) { log({ event: 'metrics_group_orders_error', error: e.message }); }
    return buildMetrics({ dir: RUNTIME, ...range, orders, groupOrders: tagged });
  };
  // Openers read the same stores the chat writes (fit facts, interests, remembered devices) and the live product.
  const { openerFor } = await import('./openers.mjs');
  const { resolveIdentity } = await import('./identity.mjs');
  const { liveLoaders, loadContextData } = await import('./context.mjs');
  const { createFileStore } = await import('./fit-facts.mjs');
  const { createInterestFileStore } = await import('./interests.mjs');
  const { createDeviceFileStore } = await import('./device.mjs');
  const ld = await liveLoaders();
  const ctx = loadContextData();
  const openerDeps = {
    resolveIdentity, loadProduct: ld.loadProduct,
    fitStore: createFileStore(), interestStore: createInterestFileStore(), deviceStore: createDeviceFileStore(),
    hasFitHistory: (ref, now) => (ctx.conversationsByRef[ref] ?? []).some((c) => new Date(c.createdAt) <= now && (c.facts ?? []).some((f) => f.type === 'fit')),
  };
  const opener = (args) => openerFor(args, openerDeps);
  const { createSettingsFileStore, planCoverage } = await import('./settings.mjs');
  const settings = createSettingsFileStore();
  // Remember by email (agent/pending.mjs): an order placed from a chat, with the email typed in that chat, proves it.
  // Checked every 15 minutes against the last 7 days of chat orders.
  const { promoteFromOrders, createPromotionFileStore, createConsentFileStore } = await import('./pending.mjs');
  const { subscribeEmail } = await import('./klaviyo.mjs');
  const consentStore = createConsentFileStore();
  const { loadIdentityData } = await import('./identity.mjs');
  const promotionStore = createPromotionFileStore();
  const { linkDevice, emailRef } = await import('./history.mjs');
  const { readJsonl } = await import('./metrics.mjs');
  const linked = new Set(readJsonl(`${RUNTIME}/links.jsonl`).map((l) => `${l.vh}|${l.to}`));
  const promoteOrders = async () => {
    try {
      const orders = await chatOrders({ since: new Date(Date.now() - 7 * 864e5).toISOString() });
      // Orders placed from a browser that chatted: tie its earlier anonymous Q&A to the buyer (agent/history.mjs).
      const refByGid = loadIdentityData().refByGid;
      for (const o of await groupOrders({ since: new Date(Date.now() - 7 * 864e5).toISOString(), max: 1000 })) {
        if (!o.vh) continue;
        const ref = o.customerId ? refByGid[String(o.customerId).split('/').pop()] : null;
        const to = ref ? `customer:${ref}` : o.email ? emailRef(o.email) : null;
        if (!to || linked.has(`${o.vh}|${to}`)) continue;
        linked.add(`${o.vh}|${to}`);
        linkDevice({ vh: o.vh, to, via: 'order', proven: true });
      }
      await promoteFromOrders({ orders, refByGid, fitStore: openerDeps.fitStore, interestStore: openerDeps.interestStore, promotionStore, consentStore, subscribe: subscribeEmail, log: (e) => appendLog('events.jsonl', { at: new Date().toISOString(), ...e }) });
    } catch (e) { log({ event: 'promote_orders_error', error: e.message }); }
  };
  // Weekly theme read (agent/themes.mjs): checked daily, runs when the last read is a week old and 20+ new questions came in.
  const themes = await import('./themes.mjs');
  const checkThemes = async () => {
    try {
      const last = themes.readThemes();
      const since = last?.generatedAt ?? new Date(Date.now() - 7 * 864e5).toISOString();
      const newQuestions = readJsonl(`${RUNTIME}/turns.jsonl`).filter((t) => t.userText && t.at >= since).length;
      if (!themes.themesDue({ last, newQuestions })) return;
      const r = await themes.runThemes();
      log({ event: 'themes_written', rows: r.rows, themes: r.themes.length, model: r.model ?? null });
    } catch (e) { log({ event: 'themes_error', error: e.message }); }
  };
  setTimeout(checkThemes, 120_000).unref?.();
  setInterval(checkThemes, 24 * 3600_000).unref?.();
  setTimeout(promoteOrders, 30_000).unref?.();
  setInterval(promoteOrders, 15 * 60_000).unref?.();
  const mailer = await import('./mailer.mjs');
  const { server } = createApp({ outbox: mailer.mailMode() === 'outbox' ? { read: mailer.readOutbox, html: mailer.outboxHtml } : null, secret, makeSession: createSession, clock, model, log, cardCatalog: liveCardCatalog, links, adminKey, metrics, metricsHtml: (rep, o = {}) => metricsHtml(rep, o.publicDemo ? { ...o, tour: tour() } : o), record, ask, widgetAssets: loadWidgetAssets(), opener, settings, coverage: planCoverage(), demoSteps });
  const port = Number(process.env.PORT || 8787);
  server.listen(port, () => console.log(`widget server on :${port}, clock ${clock().toISOString()}${process.env.SIENA_CLOCK ? '' : ' (eval anchor)'}, model ${model}, logs ${RUNTIME}${adminKey ? ', /admin/metrics on' : ''}`));
}

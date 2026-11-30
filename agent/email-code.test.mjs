// node --test agent/
// Order access by emailed code: the rules in agent/email-code.mjs, the two tools, and the identity signal. Offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startCode, checkCode, codesInText, redactCodes, createSendLimiter, CODE_TTL_MS, MAX_CODE_TRIES, MAX_SENDS_PER_SESSION } from './email-code.mjs';
import { runTool, toolsForTier } from './tools.mjs';
import { resolveIdentity, offlineLookupEmail, loadIdentityData } from './identity.mjs';
import { codeEmail, sendCodeEmail, readOutbox, mailMode, isDemoInbox } from './mailer.mjs';
import { stepLabel } from './steps.mjs';

const d = loadIdentityData();
const lookupEmail = offlineLookupEmail(d);
const flush = () => new Promise((ok) => setImmediate(ok));
const deps = (mail, extra = {}) => ({ lookupEmail, sendMail: async (m) => { mail.push(m); }, limiter: createSendLimiter(), ...extra });

test('codes in text: 6 digits, spaced or dashed; order numbers and prices never match', () => {
  assert.deepEqual(codesInText('my code is 042917'), ['042917']);
  assert.deepEqual(codesInText('it says 042 917'), ['042917']);
  assert.deepEqual(codesInText('042-917 thanks'), ['042917']);
  assert.deepEqual(codesInText('order #1188 for $150'), []);
  assert.equal(redactCodes('code 042917 or 042 917'), 'code [code] or [code]');
});

test('known email: a code is emailed, a wrong code fails, the right one works once', async () => {
  const mail = [];
  const s = { id: 'ses_a' };
  assert.deepEqual(await startCode(s, 'Maya@FerrisWorks.dev', deps(mail)), { ok: true });
  await flush();
  assert.equal(mail.length, 1);
  assert.match(mail[0].code, /^\d{6}$/);
  assert.equal(mail[0].to, 'Maya@FerrisWorks.dev');
  const wrong = mail[0].code === '000000' ? '111111' : '000000';
  assert.equal(checkCode(s, wrong).reason, 'wrong');
  const ok = checkCode(s, mail[0].code);
  assert.equal(ok.ok, true);
  assert.match(ok.customerId, /^gid:\/\/shopify\/Customer\//);
  assert.equal(checkCode(s, mail[0].code).reason, 'no_code'); // one use
});

test('unknown email: same result, nothing emailed, and no code can pass', async () => {
  const mail = [];
  const s = { id: 'ses_b' };
  assert.deepEqual(await startCode(s, 'stranger@example.com', deps(mail)), { ok: true });
  await flush();
  assert.equal(mail.length, 0);
  for (const c of ['000000', '123456', '999999']) assert.equal(checkCode(s, c).reason, 'wrong');
});

test('a code expires and allows only so many tries', async () => {
  const mail = [];
  const t0 = Date.parse('2026-11-30T12:00:00Z');
  const s = { id: 'ses_c' };
  await startCode(s, 'sam@ferrisworks.dev', deps(mail, { now: t0 }));
  await flush();
  assert.equal(checkCode(s, mail[0].code, { now: t0 + CODE_TTL_MS + 1 }).reason, 'expired');

  const s2 = { id: 'ses_d' };
  await startCode(s2, 'sam@ferrisworks.dev', deps(mail, { now: t0 }));
  await flush();
  const right = mail.at(-1).code;
  const wrong = right === '000000' ? '111111' : '000000';
  for (let i = 0; i < MAX_CODE_TRIES; i++) checkCode(s2, wrong, { now: t0 });
  assert.equal(checkCode(s2, right, { now: t0 }).reason, 'too_many');
});

test('send limits: per chat, and per email across chats', async () => {
  const mail = [];
  const limiter = createSendLimiter({ max: 2 });
  const s = { id: 'ses_e' };
  for (let i = 0; i < MAX_SENDS_PER_SESSION; i++) assert.equal((await startCode(s, `a${i}@example.com`, deps(mail))).ok, true);
  assert.equal((await startCode(s, 'z@example.com', deps(mail))).reason, 'session_limit');
  assert.equal((await startCode({ id: 'x1' }, 'sam@ferrisworks.dev', deps(mail, { limiter }))).ok, true);
  assert.equal((await startCode({ id: 'x2' }, 'sam@ferrisworks.dev', deps(mail, { limiter }))).ok, true);
  assert.equal((await startCode({ id: 'x3' }, 'SAM@ferrisworks.dev', deps(mail, { limiter }))).reason, 'email_limit');
});

test('identity: an email code signal gives full tier via email_code', async () => {
  const customerId = (await lookupEmail('sam@ferrisworks.dev')).customerId;
  const id = await resolveIdentity({ emailCode: { email: 'sam@ferrisworks.dev', customerId } }, { data: d });
  assert.equal(id.tier, 'full');
  assert.equal(id.via, 'email_code');
  assert.equal(id.customerRef, 'sam');
  assert.equal((await resolveIdentity({ emailCode: { email: 'x@y.co', customerId: null } }, { data: d })).tier, 'anonymous');
});

// A session stub shaped like chat.mjs's, enough for the two tools.
function session(mail) {
  const s = {
    id: 'ses_tool', identity: { tier: 'anonymous', customerRef: null }, now: Date.parse('2026-11-27T19:00:00Z'), turn: 1, log: [], signals: {},
    lookupEmail, sendMail: async (m) => { mail.push(m); },
    onUpgrade: async (id) => { s.identity = id; },
  };
  return s;
}

test('tools: anonymous and product tiers get both; full does not', () => {
  for (const tier of ['anonymous', 'product']) {
    const names = toolsForTier(tier).map((t) => t.name);
    assert.ok(names.includes('send_email_code') && names.includes('check_email_code'), tier);
  }
  const full = toolsForTier('full').map((t) => t.name);
  assert.ok(!full.includes('send_email_code') && !full.includes('check_email_code'));
});

test('tools: email and code must be in the shopper\'s latest message', async () => {
  const mail = [];
  const s = session(mail);
  s.lastUserText = 'I lost my order number';
  assert.equal((await runTool('send_email_code', { email: 'sam@ferrisworks.dev' }, s)).sent, false);
  assert.equal(mail.length, 0);
  s.lastUserText = "it's sam@ferrisworks.dev";
  assert.equal((await runTool('send_email_code', { email: 'sam@ferrisworks.dev' }, s)).sent, true);
  await flush();
  s.lastUserText = 'what now?';
  const r = await runTool('check_email_code', { code: mail[0].code }, s); // model can't pass a code the shopper didn't type
  assert.equal(r.verified, false);
  assert.equal(s.identity.tier, 'anonymous');
});

test('tools: send then check upgrades to full; a stranger gets the same send reply', async () => {
  const mail = [];
  const s = session(mail);
  s.lastUserText = 'sam@ferrisworks.dev';
  const known = await runTool('send_email_code', { email: 'sam@ferrisworks.dev' }, s);
  await flush();
  s.lastUserText = `the code is ${mail[0].code.slice(0, 3)} ${mail[0].code.slice(3)}`;
  const r = await runTool('check_email_code', { code: mail[0].code }, s);
  assert.equal(r.verified, true);
  assert.equal(s.identity.tier, 'full');
  assert.equal(s.identity.via, 'email_code');
  assert.ok(s.log.some((e) => e.type === 'verification_succeeded' && e.method === 'email_code'));
  assert.ok(!JSON.stringify(s.log).includes('sam@ferrisworks.dev'), 'email never logged');

  const s2 = session(mail);
  s2.lastUserText = 'nobody@example.com';
  const unknown = await runTool('send_email_code', { email: 'nobody@example.com' }, s2);
  assert.deepEqual(unknown, known);
});

test('mailer: outbox without a provider; Resend when configured', async () => {
  assert.equal(mailMode({}), 'outbox');
  assert.equal(mailMode({ RESEND_API_KEY: 'k', SIENA_MAIL_FROM: 'a@b.co' }), 'resend');
  await sendCodeEmail({ to: 'sam@ferrisworks.dev', code: '123456', ttlMinutes: 10 }, { env: {} });
  assert.equal(readOutbox()[0].code, '123456');
  const calls = [];
  await sendCodeEmail({ to: 'sam@ferrisworks.dev', code: '654321', ttlMinutes: 10 }, { env: { RESEND_API_KEY: 'k', SIENA_MAIL_FROM: 'Bad Birdie <orders@x.dev>' }, fetchImpl: async (u, o) => { calls.push([u, JSON.parse(o.body)]); return { ok: true }; } });
  assert.equal(calls[0][0], 'https://api.resend.com/emails');
  assert.deepEqual(calls[0][1].to, ['sam@ferrisworks.dev']);
  assert.match(codeEmail({ code: '654321', ttlMinutes: 10 }).subject, /654321/);
});

test('step labels never echo the email or code', () => {
  assert.equal(stepLabel('send_email_code', { email: 'sam@ferrisworks.dev' }), 'Sending you a code');
  assert.equal(stepLabel('check_email_code', { code: '123456' }), 'Checking your code');
});

test('demo inbox: only demo domains, and SIENA_DEMO_INBOX can change or turn it off', () => {
  assert.equal(isDemoInbox('Maya@FerrisWorks.dev', {}), true);
  assert.equal(isDemoInbox('someone@gmail.com', {}), false);
  assert.equal(isDemoInbox('x@evil-ferrisworks.dev', {}), false);
  assert.equal(isDemoInbox('maya@ferrisworks.dev', { SIENA_DEMO_INBOX: 'off' }), false);
  assert.equal(isDemoInbox('a@shop.test', { SIENA_DEMO_INBOX: 'demo.test, shop.test' }), true);
  assert.equal(isDemoInbox('not-an-email', {}), false);
});

test('demo inbox: the emailed code is also put on the session for the chat, only for a demo customer with orders', async () => {
  const mail = [];
  const s = { id: 'ses_demo' };
  await startCode(s, 'maya@ferrisworks.dev', deps(mail, { demoInbox: (e) => isDemoInbox(e, {}) }));
  await flush();
  assert.deepEqual(s.demoMail, { to: 'maya@ferrisworks.dev', code: mail[0].code });
  const real = { id: 'ses_real' };
  await startCode(real, 'maya@ferrisworks.dev', deps([], { demoInbox: () => false }));
  assert.equal(real.demoMail, undefined);
  const none = { id: 'ses_none' };
  await startCode(none, 'nobody@ferrisworks.dev', deps([], { demoInbox: () => true })); // no orders: nothing sent, nothing shown
  assert.equal(none.demoMail, undefined);
});

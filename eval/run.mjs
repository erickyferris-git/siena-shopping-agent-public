// Runs the eval prompts through the agent, writes responses, then grades them.
// Usage: node --env-file=.env eval/run.mjs [--model claude-sonnet-5-5] [--effort low] [--only maya-01,marcus-02] [--concurrency 4]
// Output: eval/out/<model>-<effort>/responses.json (for grade.mjs) and details.json (tools, context used, latency, tokens).
// Each prompt gets a fresh session on the eval clock, with identity from its `identity` block, the same path as production.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createSession, DEFAULT_MODEL, EVAL_CLOCK } from '../agent/chat.mjs';
import { signalsFromEval, offlineLookupEmail, loadIdentityData } from '../agent/identity.mjs';
import { createMemoryStore } from '../agent/fit-facts.mjs';
import { createInterestMemoryStore } from '../agent/interests.mjs';
import { createDeviceMemoryStore } from '../agent/device.mjs';
import { createPromotionMemoryStore, createConsentMemoryStore } from '../agent/pending.mjs';
import { PRICES } from '../agent/metrics.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const model = opt('model', DEFAULT_MODEL);
const effort = opt('effort', 'low');
const only = opt('only')?.split(',');
const concurrency = Number(opt('concurrency', 4));

const { prompts, anchor } = JSON.parse(readFileSync('eval/prompts.json', 'utf8'));
if (anchor !== EVAL_CLOCK) throw new Error(`Eval anchor ${anchor} != agent eval clock ${EVAL_CLOCK}`);
const orders = JSON.parse(readFileSync('brands/badbirdie/synthetic/orders.json', 'utf8'));
const resolveText = (s) => s.replace(/\{\{order:([\w-]+)\}\}/g, (_, r) => orders.find((o) => o.ref === r).name);
const todo = prompts.filter((p) => !only || only.includes(p.id));

const outDir = join('eval', 'out', `${model}-${effort}`);
mkdirSync(outDir, { recursive: true });
// --only merges into the existing run files, so a partial rerun doesn't wipe the other prompts.
const readOr = (f) => { try { return only ? JSON.parse(readFileSync(join(outDir, f), 'utf8')) : {}; } catch { return {}; } };
const responses = readOr('responses.json'), details = readOr('details.json');

async function runOne(p) {
  const started = Date.now();
  try {
    // Follow-up turns: replay the earlier prompts in the same session, starting from the first one's identity.
    const chain = [];
    for (let x = p; x; x = x.after && prompts.find((q) => q.id === x.after)) chain.unshift(x);
    // newSession splits the chain: that prompt starts a fresh session with its own identity and page. One in-memory
    // fit-facts store per chain, so a size saved earlier in the chain loads later, and nothing touches the real log.
    const fitStore = createMemoryStore();
    // Interests work the same way. seedInterests on the first prompt stand in for earlier chats (daysAgo from the eval clock).
    // Holdout is off in the eval, so seeded highlights always show.
    const interestStore = createInterestMemoryStore((chain[0].seedInterests ?? []).map(({ daysAgo = 3, ...i }) => ({ ...i, at: new Date(Date.parse(EVAL_CLOCK) - daysAgo * 864e5).toISOString() })));
    const seeded = interestStore.rows.length;
    const deviceStore = createDeviceMemoryStore(); // per chain, like the stores above
    const promotionStore = createPromotionMemoryStore();
    const consentStore = createConsentMemoryStore(); // eval never calls Klaviyo
    const subscribe = async () => ({ ok: false, skipped: 'eval' });
    // Order codes (agent/email-code.mjs): offline customer lookup, and the "sent" code is kept here so a later prompt
    // can type it back as {{code}}. Nothing is emailed.
    const mailbox = [];
    const sendMail = async (m) => { mailbox.push(m); };
    const lookupEmail = offlineLookupEmail(loadIdentityData());
    const open = (x) => createSession({ sendMail, lookupEmail, signals: signalsFromEval(x.identity), page: x.page ?? null, now: EVAL_CLOCK, model, effort, dryRunWrites: true, fitStore, interestStore, deviceStore, promotionStore, consentStore, subscribe, holdoutPct: 0, ...(x.opener ? { opener: x.opener } : {}) });
    let s = await open(chain[0]);
    let r;
    for (const [i, x] of chain.entries()) {
      if (i > 0 && x.newSession) s = await open(x);
      r = await s.send(resolveText(x.prompt).replace(/\{\{code\}\}/g, mailbox.at(-1)?.code ?? '000000'));
    }
    responses[p.id] = r.text;
    details[p.id] = {
      tier: r.identity.tier, source: r.identity.source, expectedSource: p.identity.recognition,
      tools: r.toolCalls, products: r.products, productNotes: Object.keys(r.productNotes ?? {}).length ? r.productNotes : undefined, choices: r.choices?.length ? r.choices : undefined, fitFactsLoaded: r.fitFactsLoaded.length || undefined, fitFactsSaved: fitStore.rows.length || undefined, interestsSaved: interestStore.rows.length - seeded || undefined, interests: r.interests?.length ? r.interests : undefined, highlightsShown: r.highlightsShown?.length ? r.highlightsShown : undefined, offerFlags: r.offerFlags?.length ? r.offerFlags.map((f) => f.flag) : undefined, used: r.used, contextUsed: r.contextUsed, expectedContextUsed: p.contextUsed,
      ms: r.ms, usage: r.usage, thinkingDropped: r.thinkingDropped.length ? r.thinkingDropped : undefined, chain: chain.length > 1 ? chain.map((x) => x.id) : undefined, servedBy: r.servedBy, stop: r.stop,
    };
    process.stderr.write(`${p.id.padEnd(10)} ${String(r.ms).padStart(6)} ms  ${r.toolCalls.join(',') || '-'}\n`);
  } catch (e) {
    details[p.id] = { error: e.message, ms: Date.now() - started };
    process.stderr.write(`${p.id.padEnd(10)} ERROR ${e.message.slice(0, 200)}\n`);
  }
}

const queue = [...todo];
await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
  while (queue.length) await runOne(queue.shift());
}));

// Keep prompt order in the files.
const ordered = (m) => Object.fromEntries(prompts.filter((p) => p.id in m).map((p) => [p.id, m[p.id]]));
writeFileSync(join(outDir, 'responses.json'), JSON.stringify(ordered(responses), null, 2));
writeFileSync(join(outDir, 'details.json'), JSON.stringify(ordered(details), null, 2));

// Summary: latency, tokens, cost inputs, context-used agreement.
const d = todo.map((p) => details[p.id]).filter((x) => x && !x.error);
const sum = (f) => d.reduce((t, x) => t + f(x), 0);
const ms = d.map((x) => x.ms).sort((a, b) => a - b);
const pct = (q) => ms[Math.min(ms.length - 1, Math.floor(q * ms.length))];
const ctxAgree = d.filter((x) => x.contextUsed === x.expectedContextUsed).length;
const ctxMissed = Object.entries(details).filter(([, x]) => !x.error && x.expectedContextUsed && !x.contextUsed).map(([id]) => id);
console.log(`\n${model} effort ${effort}: ${d.length}/${todo.length} ran. p50 ${pct(0.5)} ms, p90 ${pct(0.9)} ms.`);
console.log(`Tokens: input ${sum((x) => x.usage.input)}, cache read ${sum((x) => x.usage.cacheRead)}, cache write ${sum((x) => x.usage.cacheWrite)}, output ${sum((x) => x.usage.output)}.`);
const pr = PRICES[model]; // agent/metrics.mjs: $ per million tokens
if (pr) {
  const cost = (sum((x) => x.usage.input) * pr[0] + sum((x) => x.usage.cacheWrite) * pr[0] * 1.25 + sum((x) => x.usage.cacheRead) * pr[2] + sum((x) => x.usage.output) * pr[1]) / 1e6;
  console.log(`Est. cost: $${cost.toFixed(3)} for the run, $${(cost / d.length).toFixed(4)} per prompt.`);
}
const flagged = Object.entries(details).filter(([, x]) => x.offerFlags?.length).map(([id, x]) => `${id} (${x.offerFlags.join(', ')})`);
console.log(`Offer flags: ${flagged.length ? flagged.join('; ') : 'none'}.`);
// Structure checks from a prompt's optional `expect`: quick replies shown, product cards shown, questions asked.
const structure = todo.filter((p) => p.expect && details[p.id] && !details[p.id].error).flatMap((p) => {
  const x = details[p.id], e = p.expect, out = [];
  if ('choices' in e && !!x.choices?.length !== e.choices) out.push(`${p.id}: quick replies ${e.choices ? 'missing' : 'not expected'}`);
  if ('products' in e && !!x.products?.length !== e.products) out.push(`${p.id}: product cards ${e.products ? 'missing' : 'not expected'}`);
  const q = (responses[p.id].match(/\?/g) ?? []).length;
  if (e.tools) for (const t of e.tools) if (!(x.tools ?? []).includes(t)) out.push(`${p.id}: tool ${t} not called`);
  if (e.noTools) for (const t of e.noTools) if ((x.tools ?? []).includes(t)) out.push(`${p.id}: tool ${t} called`);
  if ('maxQuestions' in e && q > e.maxQuestions) out.push(`${p.id}: ${q} questions, max ${e.maxQuestions}`);
  return out;
});
const withExpect = todo.filter((p) => p.expect).length;
if (withExpect) console.log(`Structure checks: ${structure.length ? structure.join('; ') : `all ${withExpect} pass`}.`);
console.log(`Context-used matches expectation on ${ctxAgree}/${d.length}.${ctxMissed.length ? ` Expected but not used: ${ctxMissed.join(', ')}.` : ''}`);
console.log(`Wrote ${outDir}/responses.json and details.json\n`);

// Only grade the full set. grade.mjs marks unrun prompts MISSING.
try {
  execFileSync('node', ['eval/grade.mjs', join(outDir, 'responses.json')], { stdio: 'inherit' });
} catch (e) {
  process.exitCode = e.status ?? 1; // grade.mjs exits 2 on guardrail fails
}

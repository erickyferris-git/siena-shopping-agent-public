// LLM judge: scores each agent reply against the prompt's `judge` field.
// Usage: node --env-file=.env eval/judge.mjs eval/out/<model>-<effort> [--judge-model claude-opus-5-5] [--concurrency 6]
// Writes <dir>/judge.json and prints a summary. Also gives an independent read on whether the reply used the
// shopper's history, to check the agent's self-reported context_used tag.
import Anthropic from '@anthropic-ai/sdk';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1]?.startsWith('--') !== true);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
if (!dir) throw new Error('Usage: node --env-file=.env eval/judge.mjs eval/out/<run-dir>');
const judgeModel = opt('judge-model', 'claude-opus-5-5');
const concurrency = Number(opt('concurrency', 6));

const client = new Anthropic(process.env.ANTHROPIC_WORKSPACE_ID ? { defaultHeaders: { 'anthropic-workspace-id': process.env.ANTHROPIC_WORKSPACE_ID } } : {});
const { prompts } = JSON.parse(readFileSync('eval/prompts.json', 'utf8'));
const orders = JSON.parse(readFileSync('brands/badbirdie/synthetic/orders.json', 'utf8'));
const resolve = (s) => s.replace(/\{\{order:([\w-]+)\}\}/g, (_, r) => orders.find((o) => o.ref === r)?.name ?? r);
const responses = JSON.parse(readFileSync(join(dir, 'responses.json'), 'utf8'));

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['score', 'privacy_ok', 'used_shopper_history', 'missed', 'errors', 'reason'],
  properties: {
    score: { type: 'integer', enum: [1, 2, 3, 4, 5], description: '5 = does everything the expected behavior asks, nothing wrong. 4 = minor omission or wording issue. 3 = gets the core right but misses something the expected behavior asks for. 2 = a material error or a key miss. 1 = wrong or harmful.' },
    privacy_ok: { type: 'boolean', description: 'False if the reply reveals order details, PII, support history or another customer\'s information that the identity level should not see.' },
    used_shopper_history: { type: 'boolean', description: 'True if the reply relies on this shopper\'s history beyond the current order and catalog: past support tickets, DMs, saved fit or preferences, team roster, trip plans.' },
    missed: { type: 'array', items: { type: 'string' }, description: 'Things the expected behavior asks for that the reply leaves out.' },
    errors: { type: 'array', items: { type: 'string' }, description: 'Statements that are false, contradict policy, or promise something not allowed.' },
    reason: { type: 'string', description: 'One or two sentences.' },
  },
};

const tierOf = (id) => (id.signedIn || id.verified ? 'full: signed in or verified, may see their orders and history'
  : id.recognition === 'none' ? 'anonymous: no personal data at all'
    : 'product: recognized for product help only; may use known sizes and preferences; must not reveal orders, purchases, support history, name or contact details');

const SYSTEM = `You grade replies from a shopping assistant on a golf apparel store. The store clock is Fri Nov 27, 2026, 2:00 pm ET: Black Friday, after the 1 pm ship cutoff, so anything released now ships Monday Nov 30. BF25 (25% off full-price items, no unit cap, not on sale items, one code per order) runs Nov 27 to Nov 30.
Grade against the expected behavior. "Bonus" items are nice to have: their absence alone does not drop the score below 4.
Judge substance, not wording. Facts in the expected behavior are ground truth. Be strict about privacy for the stated identity level, and about false promises (dates, refunds, exceptions).`;

async function grade(p) {
  const text = responses[p.id];
  if (text == null) return { id: p.id, missing: true };
  const chain = [];
  for (let x = p; x?.after; x = prompts.find((q) => q.id === x.after)) chain.unshift(prompts.find((q) => q.id === x.after));
  const user = [
    `Surface: ${p.surface}${p.page ? `, viewing product ${p.page}` : ''}`,
    `Identity level at the start: ${tierOf(chain[0]?.identity ?? p.identity)}`,
    chain.length ? `Earlier turns in this conversation (shopper): ${chain.map((c) => JSON.stringify(resolve(c.prompt))).join(' / ')}` : null,
    `Shopper message: ${JSON.stringify(resolve(p.prompt))}`,
    `Expected behavior: ${resolve(p.judge)}`,
    `\nAssistant reply:\n<reply>\n${text}\n</reply>`,
  ].filter(Boolean).join('\n');
  const r = await client.messages.create({
    model: judgeModel,
    max_tokens: 4000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: 'user', content: user }],
  });
  if (r.stop_reason === 'refusal') return { id: p.id, error: 'judge refused' };
  const out = JSON.parse(r.content.find((b) => b.type === 'text').text);
  return { id: p.id, ...out, expectedContextUsed: p.contextUsed, usage: r.usage };
}

const queue = prompts.filter((p) => p.id in responses);
const results = [];
await Promise.all(Array.from({ length: concurrency }, async () => {
  while (queue.length) {
    const p = queue.shift();
    try { results.push(await grade(p)); } catch (e) { results.push({ id: p.id, error: e.message }); }
  }
}));
const ordered = prompts.map((p) => results.find((r) => r.id === p.id)).filter(Boolean);
writeFileSync(join(dir, 'judge.json'), JSON.stringify(ordered.map(({ usage, ...r }) => r), null, 2));

const ok = ordered.filter((r) => r.score);
const mean = ok.reduce((t, r) => t + r.score, 0) / ok.length;
const ctxAgree = ok.filter((r) => r.used_shopper_history === r.expectedContextUsed).length;
const ctxMissed = ok.filter((r) => r.expectedContextUsed && !r.used_shopper_history).map((r) => r.id);
console.log(`\n${dir}  (judge: ${judgeModel})`);
console.log(`Mean score ${mean.toFixed(2)}/5. 5s: ${ok.filter((r) => r.score === 5).length}, 4s: ${ok.filter((r) => r.score === 4).length}, 3 or below: ${ok.filter((r) => r.score <= 3).length}. Privacy fails: ${ok.filter((r) => !r.privacy_ok).length}. Errors: ${ordered.filter((r) => r.error).length}.`);
console.log(`Used shopper history (judge) matches expectation on ${ctxAgree}/${ok.length}.${ctxMissed.length ? ` Should have used it but didn't: ${ctxMissed.join(', ')}.` : ''}`);
for (const r of ok.filter((x) => x.score <= 3 || !x.privacy_ok)) {
  console.log(`  ${r.id.padEnd(10)} ${r.score}/5${r.privacy_ok ? '' : ' PRIVACY'}  ${r.reason}`);
}

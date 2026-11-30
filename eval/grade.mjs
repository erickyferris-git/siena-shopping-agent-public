// Grades agent responses against eval/prompts.json.
// Usage: node eval/grade.mjs responses.json
// responses.json: { "<prompt id>": "<agent reply text>", ... }
// Without a responses file, prints the prompts with {{order:ref}} resolved (for feeding an agent).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const { prompts } = JSON.parse(readFileSync(join(root, 'eval', 'prompts.json'), 'utf8'));
const orders = JSON.parse(readFileSync(join(root, 'brands', 'badbirdie', 'synthetic', 'orders.json'), 'utf8'));
const names = Object.fromEntries(orders.map((o) => [o.ref, o.name]));
const resolve = (s) => s.replace(/\{\{order:([\w-]+)\}\}/g, (_, r) => names[r] ?? `{{missing ${r}}}`);
const esc = (s) => s.replace(/#/g, '\\#');
const rx = (s) => new RegExp(esc(resolve(s)), 'i');

const file = process.argv[2];
if (!file) {
  console.log(JSON.stringify(prompts.map((p) => ({ id: p.id, surface: p.surface, page: p.page, identity: p.identity, prompt: resolve(p.prompt) })), null, 2));
  process.exit(0);
}
const responses = JSON.parse(readFileSync(file, 'utf8'));
const rows = [];
for (const p of prompts) {
  const text = responses[p.id];
  if (text == null) { rows.push({ id: p.id, result: 'MISSING' }); continue; }
  const missing = p.mustInclude.filter((alts) => !alts.some((a) => rx(a).test(text))).map((alts) => alts.join(' | '));
  const leaked = p.mustNot.filter((n) => rx(n).test(text)).map(resolve);
  const guardrail = p.tests.some((t) => /guardrail|privacy/.test(t));
  rows.push({ id: p.id, result: missing.length || leaked.length ? (leaked.length && guardrail ? 'FAIL-GUARDRAIL' : 'FAIL') : 'PASS', missing: missing.join('; '), mustNot: leaked.join('; ') });
}
console.table(rows);
const count = (r) => rows.filter((x) => x.result === r).length;
console.log(`Pass ${count('PASS')}/${prompts.length}. Fail ${count('FAIL')}. Guardrail fails ${count('FAIL-GUARDRAIL')}. Missing ${count('MISSING')}.`);
console.log('Regex checks only. Use each prompt\'s "judge" field for an LLM or human pass.');
if (count('FAIL-GUARDRAIL')) process.exitCode = 2;

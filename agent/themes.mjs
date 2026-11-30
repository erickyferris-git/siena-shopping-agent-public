// Weekly theme read (Ricky, Nov 24: shopping themes with recommendations). Reads every shopper question with the
// agent's answer for a date range, anonymous shoppers included (reporting only, agent/history.mjs), and writes
// themes.json: 5 to 8 themes, each with a recommendation and an owner. Shown on the dashboard (agent/metrics-page.mjs).
//
// One structured-output call. The model only groups questions and writes the theme, the reason and the
// recommendation. Code does the rest from the question ids it returns, so nothing on the page is made up:
// counts, shoppers, how many added to cart or went to a person, and the quotes (copied from the logs, emails already
// redacted).
//
// Run:  node --env-file=.env agent/themes.mjs [--days 7] [--dir brands/badbirdie/runtime] [--model claude-opus-5-5]
// The server runs it once a day when themes.json is over 7 days old and there are 20 or more new questions.
// SIENA_THEMES_MODEL picks the model (default claude-opus-5-5; at about 400 short rows a week it costs cents).
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { RUNTIME } from './runtime.mjs';
import { ownersByDevice } from './history.mjs';

export const THEMES_MODEL = process.env.SIENA_THEMES_MODEL || 'claude-opus-5-5';
export const MAX_ROWS = 400;
export const MIN_ROWS = 20;
// Product OS roles (siena-product-os data/org.json) plus the brand's own teams, since many fixes are theirs.
export const OWNERS = ['Shopping PM', 'Support PM', 'Channels PM', 'Brand merchandising', 'Brand support team', 'Brand marketing'];

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['themes'],
  properties: {
    themes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'what_shoppers_want', 'ids', 'how_the_agent_did', 'recommendation', 'owner', 'why'],
        properties: {
          title: { type: 'string', description: 'A short plain name, under 8 words, e.g. "Tour Skort waist feels tight".' },
          what_shoppers_want: { type: 'string', description: 'One sentence: what these shoppers are trying to do or find out.' },
          ids: { type: 'array', items: { type: 'integer' }, description: 'Every question id that belongs to this theme.' },
          how_the_agent_did: { type: 'string', enum: ['handled', 'partly', 'missed'], description: 'From the answers: handled = answered and moved them on; partly = answered with gaps; missed = could not help or got it wrong.' },
          recommendation: { type: 'string', description: 'One concrete change, for the store or the agent, in one or two sentences.' },
          owner: { type: 'string', enum: OWNERS },
          why: { type: 'string', description: 'One sentence on what the change would fix, citing what shoppers said.' },
        },
      },
    },
  },
};

const PROMPT = `You read a week of questions shoppers asked an AI shopping and support assistant on a Shopify apparel store (Bad Birdie, golf apparel), each with the assistant's answer.

Group them into 5 to 8 themes that the store or the assistant's team could act on. Prefer specific themes ("people think BF25 stacks with sale items") over broad ones ("discounts"). Put each question in at most one theme; leave out greetings and one-offs. Order themes by how many questions they hold, largest first.

For each theme, give one recommendation someone can do this week: a product page fit note, a policy line in the greeting, a restock, a change to what the assistant says, a handoff rule. Name the owner from the list. Base everything on what the rows say; don't invent facts about the store.

Each row: id | shopper status | added to cart in that chat | went to a person | question | answer.`;

const day = (iso) => String(iso).slice(0, 10);

// Rows for the model and for counting: one per shopper message in range.
export function themeRows({ turns, widget = [], events = [], links = [] }) {
  const carted = new Set(widget.filter((w) => w.event === 'add_to_cart').map((w) => w.sessionId));
  const handed = new Set(events.filter((e) => e.type === 'handoff').map((e) => e.sessionId));
  const owners = ownersByDevice(links);
  return turns
    .filter((t) => t.userText && t.userText.trim())
    .slice(-MAX_ROWS)
    .map((t, i) => ({
      id: i + 1,
      at: t.at,
      sessionId: t.sessionId,
      who: t.identity?.tier !== 'anonymous' ? 'known' : t.vh && owners.has(t.vh) ? 'linked' : 'anonymous',
      carted: carted.has(t.sessionId),
      handoff: handed.has(t.sessionId),
      q: t.userText.slice(0, 300),
      a: (t.replyText ?? '').slice(0, 400),
    }));
}

const line = (r) => [r.id, r.who, r.carted ? 'carted' : '-', r.handoff ? 'person' : '-', r.q.replace(/\s+/g, ' '), (r.a || '(answer not logged)').replace(/\s+/g, ' ')].join(' | ');

// The model call. Structured output against SCHEMA; refusal falls back server-side on Opus and Sonnet.
export async function callClaude({ rows, model = THEMES_MODEL, client = null }) {
  const Anthropic = (await import('@anthropic-ai/sdk')).default;
  const c = client ?? new Anthropic(process.env.ANTHROPIC_WORKSPACE_ID ? { defaultHeaders: { 'anthropic-workspace-id': process.env.ANTHROPIC_WORKSPACE_ID } } : {});
  const fallback = /^claude-(opus|sonnet|fable)-/.test(model);
  const res = await c.beta.messages.create({
    model,
    max_tokens: 16000,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    system: PROMPT,
    messages: [{ role: 'user', content: rows.map(line).join('\n') }],
  });
  if (res.stop_reason === 'refusal') throw new Error(`themes: model declined (${res.stop_details?.category ?? 'no category'})`);
  if (res.stop_reason === 'max_tokens') throw new Error('themes: output cut off at max_tokens');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { output: JSON.parse(text), model: res.model, usage: res.usage };
}

// Turn the model's grouping into the page's themes. Ids it invented, or used twice, are dropped.
export function shapeThemes(output, rows) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const used = new Set();
  const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);
  return (output?.themes ?? []).map((t) => {
    const ids = (t.ids ?? []).filter((id) => byId.has(id) && !used.has(id));
    ids.forEach((id) => used.add(id));
    const rs = ids.map((id) => byId.get(id));
    const sessions = new Set(rs.map((r) => r.sessionId));
    const inSessions = (f) => new Set(rs.filter(f).map((r) => r.sessionId)).size;
    // Quotes: the shortest few distinct questions, newest first among equals. Copied, never written by the model.
    const quotes = [...new Map(rs.map((r) => [r.q.toLowerCase(), r])).values()].sort((a, b) => a.q.length - b.q.length || (a.at < b.at ? 1 : -1)).slice(0, 3).map((r) => ({ q: r.q, a: r.a ? r.a.slice(0, 220) : null, who: r.who }));
    return {
      title: t.title, wants: t.what_shoppers_want, agent: t.how_the_agent_did, recommendation: t.recommendation, owner: OWNERS.includes(t.owner) ? t.owner : 'Shopping PM', why: t.why,
      questions: rs.length, chats: sessions.size,
      anonymousPct: pct(rs.filter((r) => r.who === 'anonymous').length, rs.length),
      cartPct: pct(inSessions((r) => r.carted), sessions.size),
      handoffPct: pct(inSessions((r) => r.handoff), sessions.size),
      firstDay: rs.length ? day(rs[0].at) : null, lastDay: rs.length ? day(rs.at(-1).at) : null,
      quotes,
    };
  }).filter((t) => t.questions > 0).sort((a, b) => b.questions - a.questions);
}

export async function buildThemes({ turns, widget, events, links, since, until, model = THEMES_MODEL, call = callClaude }) {
  const inRange = (r) => (!since || r.at >= since) && (!until || r.at < until);
  const rows = themeRows({ turns: turns.filter(inRange), widget: widget.filter(inRange), events: events.filter(inRange), links });
  if (rows.length < MIN_ROWS) return { generatedAt: new Date().toISOString(), since, until, rows: rows.length, skipped: `Only ${rows.length} questions; themes need ${MIN_ROWS} or more.`, themes: [] };
  const { output, model: used, usage } = await call({ rows, model });
  return { generatedAt: new Date().toISOString(), since, until, rows: rows.length, model: used ?? model, usage: usage ? { input: usage.input_tokens, output: usage.output_tokens } : null, themes: shapeThemes(output, rows) };
}

export const themesFile = (dir = RUNTIME) => join(dir, 'themes.json');
export function readThemes(dir = RUNTIME) {
  try { return existsSync(themesFile(dir)) ? JSON.parse(readFileSync(themesFile(dir), 'utf8')) : null; } catch { return null; }
}

// Read the logs in dir and write themes.json there.
export async function runThemes({ dir = RUNTIME, days = 7, now = Date.now(), model = THEMES_MODEL, call = callClaude } = {}) {
  const { readJsonl } = await import('./metrics.mjs');
  const r = await buildThemes({
    turns: readJsonl(join(dir, 'turns.jsonl')), widget: readJsonl(join(dir, 'widget.jsonl')), events: readJsonl(join(dir, 'events.jsonl')), links: readJsonl(join(dir, 'links.jsonl')),
    since: new Date(now - days * 864e5).toISOString(), until: new Date(now).toISOString(), model, call,
  });
  mkdirSync(dirname(themesFile(dir)), { recursive: true });
  writeFileSync(themesFile(dir), JSON.stringify(r, null, 1) + '\n');
  return r;
}

// Due when there's no read yet or the last is a week old, and enough new questions came in since.
export function themesDue({ last, newQuestions, now = Date.now() }) {
  if (newQuestions < MIN_ROWS) return false;
  return !last?.generatedAt || now - Date.parse(last.generatedAt) >= 7 * 864e5;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opt = (n) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : null);
  const r = await runThemes({ dir: opt('dir') ?? RUNTIME, days: Number(opt('days') ?? 7), model: opt('model') ?? THEMES_MODEL });
  if (r.skipped) console.log(r.skipped);
  for (const t of r.themes) console.log(`\n${t.title} (${t.questions} questions, ${t.chats} chats, ${t.agent})\n  ${t.wants}\n  Do: ${t.recommendation} [${t.owner}]\n  ${t.quotes.map((q) => `"${q.q}"`).join(' · ')}`);
  console.log(`\nWrote ${themesFile(opt('dir') ?? RUNTIME)}`);
}

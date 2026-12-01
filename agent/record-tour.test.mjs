// node --test agent/
// The Siena Record tour (agent/record-tour.mjs): every step opens a real page and rings something that page has.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRecordData, buildRecord, RANGES } from './record.mjs';
import { recordHtml } from './record-page.mjs';
import { buildTour, tourPanel } from './record-tour.mjs';
import { buildMetrics, metricsHtml, DEMO_DIR, demoOrders, demoGroupOrders } from './metrics.mjs';

const raw = loadRecordData();
const r = buildRecord(raw, RANGES['12m']);
const bfWin = { since: `${RANGES.bf.from}T05:00:00.000Z`, until: `${RANGES.bf.to}T05:00:00.000Z` };
const bf = buildMetrics({ dir: DEMO_DIR, ...bfWin, orders: demoOrders(), groupOrders: demoGroupOrders() });
const tour = buildTour(r, bf);
const steps = tour.acts.flatMap((a) => a.steps);

// Render the page a step opens, the way the server would.
function pageFor(href) {
  const u = new URL(href, 'http://local');
  if (u.pathname === '/report/demo') return metricsHtml(bf, { query: new URLSearchParams(), range: u.searchParams.get('range') ?? '12m', demo: true, publicDemo: true, tour });
  return recordHtml(buildRecord(raw, RANGES[u.searchParams.get('range') ?? '12m']), { query: u.searchParams, tour });
}
const has = (html, sel) => {
  if (sel.startsWith('#')) return html.includes(`id="${sel.slice(1)}"`);
  if (sel.startsWith('[')) return html.includes(sel.slice(1, -1));
  return html.includes(`class="${sel.slice(1).split('.').join(' ')}"`);
};

test('the tour covers record, sales, support, social, the agents and Ask Siena, with unique step ids', () => {
  assert.deepEqual(tour.acts.map((a) => a.id), ['record', 'sales', 'support', 'social', 'agents', 'ask']);
  assert.equal(new Set(steps.map((s) => s.id)).size, steps.length);
  assert.ok(steps.length >= 15);
  for (const s of steps) assert.ok(s.do && s.see && s.href.startsWith('/') && s.target, s.id);
  assert.ok(steps.at(-1).ask, 'the last step offers a question for Ask Siena');
});

test('every step opens a page that has what the step rings', () => {
  for (const s of steps) {
    const html = pageFor(s.href);
    assert.ok(has(html, s.target), `${s.id}: ${s.target} on ${s.href}`);
    assert.ok(html.includes('id="tour-data"'), `${s.id}: the page carries the tour`);
    assert.ok(html.includes('data-tour-start'), `${s.id}: the page has the Tour button`);
  }
});

test('the words come from the record, not typed numbers', () => {
  const text = JSON.stringify(tour);
  assert.ok(text.includes(`$${Math.round(r.totals.revenue).toLocaleString('en-US')}`), 'sales total');
  assert.ok(text.includes(`${r.agents.social.ordered} of ${r.agents.social.links.length} DM links`), 'DM links');
  assert.ok(text.includes('Maya Okafor'));
});

test('the panel script carries the tour as JSON that cannot close its script tag', () => {
  const html = tourPanel({ acts: [{ id: 'x', num: 'Part 1', title: 't', steps: [{ id: 's', do: '</script><b>', see: 'x', href: '/record/demo', target: '.tiles' }] }] });
  assert.ok(!html.includes('</script><b>'));
  assert.equal(tourPanel(null), '');
});

test('the Shopping Agent report renders its Ask Siena panel after the buttons that open it', () => {
  const html = metricsHtml(bf, { query: new URLSearchParams(), range: 'bf', demo: true, publicDemo: true, tour });
  assert.ok(html.indexOf('id="ask"') > html.indexOf('data-ask-open'));
  assert.ok(html.indexOf('window.sienaAsk') > html.indexOf('id="ask"'), 'the Ask script runs after its panel exists');
});

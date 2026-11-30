// The /admin/metrics page. Server-rendered HTML from a buildMetrics report: no client framework, inline SVG charts,
// one small script for chart tooltips. Siena's light palette and type on every device, like siena.cx and Product OS.
// Chart series are Siena sky, peach and violet (validated); Siena coral is the accent for single-series charts.
//
// metricsHtml(report, { query, days, demo }):
//   query  URLSearchParams to keep on range links (key, data), without days
//   days   the selected range (7, 14, 28 or null for all)
//   demo   true when the report reads the synthetic demo logs; the page says so at the top
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n0 = (v) => (v == null ? '–' : Number(v).toLocaleString('en-US'));
const pc = (v) => (v == null ? '–' : `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`);
const usd = (v, d = 0) => (v == null ? '–' : `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`);
const secs = (ms) => (ms == null ? '–' : `${(ms / 1000).toFixed(1)}s`);
const sum = (o) => Object.values(o ?? {}).reduce((a, b) => a + b, 0);
const pctOf = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : null);
const label = (s) => String(s).replace(/_/g, ' ');
const sentence = (s) => { const t = label(s); return t.charAt(0).toUpperCase() + t.slice(1); };
// Plain names for the codes the logs use.
// Shopper types (recognition tier) and topics share a key ("product"), so they get separate maps.
const TIER_NAMES = { anonymous: 'Not recognized', product: 'Known from a DM link or email', full: 'Signed in or verified' };
const tierName = (k) => TIER_NAMES[k] ?? sentence(k);
const NAMES = {
  sizing: 'Sizing', order: 'Orders', stock: 'Stock', returns: 'Returns', discounts: 'Discounts', 'black-friday': 'Black Friday', product: 'Products', other: 'Other',
  carted: 'Added to cart', waitlist: 'Waiting for a size', deals: 'Wants deals', style: 'Style', color: 'Color', avoid: "Doesn't want",
  price_drop: 'Price dropped', style_on_sale: 'A style they like on sale', back_in_stock: 'Size back in stock',
};
const name = (k) => NAMES[k] ?? sentence(k);
// "ss-core-polo-the-blooming-back-nine XL" -> "Ss core polo the blooming back nine, XL"
const handleLabel = (s) => { const [h, size] = String(s).split(' '); return `${sentence(h.replace(/-/g, ' '))}${size ? `, ${size}` : ''}`; };
const shortDay = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const niceMax = (v) => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v); };

// ---------- charts ----------
// Spark: one series, area plus line, endpoint marked.
function spark(values, { w = 132, h = 34, color = 'var(--accent)' } = {}) {
  if (values.length < 2) return '';
  const max = Math.max(...values, 1);
  const x = (i) => (i / (values.length - 1)) * (w - 4) + 2;
  const y = (v) => h - 3 - (v / max) * (h - 8);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">
<path d="M${pts[0]} L${pts.join(' L')} L${x(values.length - 1).toFixed(1)},${h - 2} L2,${h - 2} Z" fill="${color}" opacity=".12"/>
<path d="M${pts.join(' L')}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
<circle cx="${x(values.length - 1).toFixed(1)}" cy="${y(values.at(-1)).toFixed(1)}" r="3" fill="${color}" stroke="var(--surface)" stroke-width="2"/></svg>`;
}

// Line chart over days. series: [{ name, values, color }]. One y-axis. Hover columns carry a tooltip.
function lineChart(days, series, { h = 220, area = false, fmt = n0 } = {}) {
  if (!days.length) return '<p class="empty">No days in this range yet.</p>';
  const W = 720, L = 44, R = 12, T = 12, B = 30;
  const max = niceMax(Math.max(...series.flatMap((s) => s.values), 1));
  const iw = W - L - R, ih = h - T - B;
  const x = (i) => L + (days.length === 1 ? iw / 2 : (i / (days.length - 1)) * iw);
  const y = (v) => T + ih - (v / max) * ih;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const every = Math.max(1, Math.ceil(days.length / 6));
  const grid = ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}" class="${t === 0 ? 'axis' : 'grid'}"/><text x="${L - 8}" y="${(y(t) + 5).toFixed(1)}" class="tick" text-anchor="end">${esc(fmt(Math.round(t * 10) / 10))}</text>`).join('');
  const last = days.length - 1;
  const showTick = (i) => i === last || (i % every === 0 && last - i >= every * 0.7);
  const xt = days.map((d, i) => (showTick(i) ? `<text x="${x(i).toFixed(1)}" y="${h - 8}" class="tick" text-anchor="${i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle'}">${esc(shortDay(d))}</text>` : '')).join('');
  const lines = series.map((s) => {
    const pts = s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
    const fill = area ? `<path d="M${pts[0]} L${pts.join(' L')} L${x(days.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z" fill="${s.color}" opacity=".1"/>` : '';
    const end = `<circle cx="${x(days.length - 1).toFixed(1)}" cy="${y(s.values.at(-1)).toFixed(1)}" r="4" fill="${s.color}" stroke="var(--surface)" stroke-width="2"/>`;
    return `${fill}<path d="M${pts.join(' L')}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${end}`;
  }).join('');
  const colW = iw / Math.max(days.length - 1, 1);
  const hits = days.map((d, i) => {
    const tip = `${shortDay(d)}|${series.map((s) => `${s.name}: ${fmt(s.values[i])}`).join('|')}`;
    return `<rect class="hit" x="${(x(i) - colW / 2).toFixed(1)}" y="${T}" width="${colW.toFixed(1)}" height="${ih}" data-tip="${esc(tip)}" data-x="${x(i).toFixed(1)}"/>`;
  }).join('');
  const legend = series.length > 1 ? `<div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  return `${legend}<div class="chart"><svg viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(series.map((s) => s.name).join(', '))} by day"><g>${grid}${xt}</g><line class="cross" x1="0" x2="0" y1="${T}" y2="${T + ih}" hidden/>${lines}${hits}</svg><div class="tip" hidden></div></div>`;
}

// Horizontal bars. items: [{ label, value, note? }]. Scaled to the largest value.
function bars(items, { color = 'var(--s1)', fmt = n0, max = null, empty = 'Nothing yet.', wrap = false } = {}) {
  if (!items.length) return `<p class="empty">${esc(empty)}</p>`;
  const m = max ?? Math.max(...items.map((i) => i.value), 1);
  return `<ul class="bars${wrap ? ' wrap' : ''}">${items.map((i) => `<li><span class="bl" title="${esc(i.label)}">${esc(i.label)}</span><span class="bt"><span class="bf" style="width:${Math.max(2, (100 * i.value) / m).toFixed(1)}%;background:${i.color ?? color}"></span></span><span class="bv">${esc(fmt(i.value))}${i.note ? ` <span class="faint">${esc(i.note)}</span>` : ''}</span></li>`).join('')}</ul>`;
}
const entries = (o, n = 8) => Object.entries(o ?? {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ label: k, value: v }));

function kpi(name, value, { sub = '', trend = null, color } = {}) {
  return `<div class="kpi"><div class="kl">${esc(name)}</div><div class="kv">${value}</div>${trend ? spark(trend, { color }) : ''}<div class="ks">${sub}</div></div>`;
}

const STEP_NAMES = { chats: 'Opened chat', wrote: 'Sent a message', saw_products: 'Saw products', added_to_cart: 'Added to cart', ordered: 'Ordered' };
function funnelBlock(f) {
  const visitors = f.visitors ? `<p class="visitors"><b>${n0(f.visitors)}</b> store visitors · <b>${pc(f.openedPct)}</b> opened the chat</p>` : '<p class="visitors faint">Visitor counts start with the Nov 23 widget, so the share who open the chat shows from then.</p>';
  const max = f.steps[0]?.sessions || 1;
  const rows = f.steps.map((s, i) => {
    const w = s.sessions == null ? 0 : (100 * s.sessions) / max;
    const drop = i > 0 && s.pctOfPrevious != null ? `<span class="chip">${pc(s.pctOfPrevious)} of the step before</span>` : '';
    return `<li><div class="fs"><span class="fn">${esc(STEP_NAMES[s.step] ?? sentence(s.step))}</span>${drop}</div><div class="ft"><span class="ff" style="width:${w.toFixed(1)}%"></span></div><div class="fv"><b>${n0(s.sessions)}</b><span class="faint">${i ? pc(s.pctOfChats) : ''}</span></div></li>`;
  }).join('');
  return `${visitors}<ol class="funnel">${rows}</ol>`;
}

// Does knowing the shopper help? Conversion on shopping chats by group, with lift over anonymous shoppers.
function liftTable(f) {
  const t = f.shoppingByTier, h = f.historyEffect;
  if (!t) return '';
  const basis = f.liftBasis === 'order' ? 'orders' : 'carts';
  const row = (name, r, cls = '') => `<tr class="${cls}"><th>${name}</th><td class="num">${n0(r.chats)}</td><td class="num">${pc(r.cartPct)}</td>${f.ordersAvailable ? `<td class="num">${pc(r.orderPct)}</td>` : ''}<td class="num">${r.lift == null ? '–' : `<span class="x ${r.lift >= 1.2 ? 'up' : ''}">${r.lift}×</span>`}</td></tr>`;
  const small = Math.min(t.anonymous.chats, t.product.chats, t.full.chats, h.used.chats, h.notUsed.chats) < 100;
  return `<div class="tw"><table class="tiers"><thead><tr><th></th><th class="num">Chats</th><th class="num">Cart</th>${f.ordersAvailable ? '<th class="num">Order</th>' : ''}<th class="num">Orders vs not recognized</th></tr></thead><tbody>
${row('Not recognized', t.anonymous)}${row('Known from a DM link or Klaviyo', t.product)}${row('Signed in or verified', t.full)}
<tr class="sep"><th colspan="${f.ordersAvailable ? 5 : 4}">Recognized shoppers</th></tr>${row('Agent used their history', h.used)}${row('History not used', h.notUsed)}
</tbody></table></div><p class="note">Only shopping chats count here: at least one message about sizing, products, stock or deals, so chats about an existing order don't skew a group. The last column compares each group with shoppers the agent didn't recognize: 1.6× means 60% more ${basis === 'order' || basis === 'orders' ? 'orders' : 'carts'}.${small ? ' Some groups have under 100 chats, so small gaps may be chance.' : ''}</p>`;
}

function byTierTable(f) {
  const rows = Object.entries(f.byTier ?? {}).sort((a, b) => (b[1][0]?.sessions ?? 0) - (a[1][0]?.sessions ?? 0));
  if (!rows.length) return '';
  const steps = rows[0][1].map((s) => s.step);
  const head = { chats: 'Chats', wrote: 'Wrote', saw_products: 'Products', added_to_cart: 'Cart', ordered: 'Order' };
  return `<div class="tw"><table class="tiers"><thead><tr><th></th>${steps.map((s) => `<th class="num">${esc(head[s] ?? label(s))}</th>`).join('')}</tr></thead><tbody>${rows.map(([tier, ss]) => `<tr><th>${esc(tierName(tier))}</th>${ss.map((s, i) => `<td class="num" title="${esc(`${n0(s.sessions)} chats`)}">${i ? pc(s.pctOfChats) : n0(s.sessions)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function sourceBar(r) {
  const order = [['siena', 'Only through Siena', 'var(--s1)'], ['shopify', 'Shopify sign-in', 'var(--s2)'], ['klaviyo', 'Klaviyo', 'var(--s3)'], ['none', 'Not recognized', 'var(--idle)']];
  const total = sum(r.bySource) || 1;
  const segs = order.map(([k, name, color]) => ({ k, name, color, v: r.bySource?.[k] ?? 0 })).filter((s) => s.v);
  return `<div class="stack" role="img" aria-label="Chats by how the shopper was recognized">${segs.map((s) => `<span style="width:${((100 * s.v) / total).toFixed(2)}%;background:${s.color}" title="${esc(`${s.name}: ${s.v} (${pc(pctOf(s.v, total))})`)}"></span>`).join('')}</div>
<ul class="keys">${segs.map((s) => `<li><i style="background:${s.color}"></i>${esc(s.name)} <b>${pc(pctOf(s.v, total))}</b> <span class="faint">${n0(s.v)}</span></li>`).join('')}</ul>`;
}

function flagRows(flags) {
  const names = { code_unprompted: ['Code offered without being asked', 'warn'], unknown_code: ['Made-up code', 'bad'], final_sale_unsaid: ['Sale item without "final sale"', 'bad'], code_with_sale_item: ['Code next to a sale item', 'warn'] };
  const list = Object.entries(names).map(([k, [name, sev]]) => ({ k, name, sev, v: flags?.[k] ?? 0 }));
  return `<ul class="flags">${list.map((f) => `<li><span class="pill ${f.v ? f.sev : 'ok'}">${f.v ? (f.sev === 'bad' ? 'Fix' : 'Review') : 'Clear'}</span><span>${esc(f.name)}</span><b>${n0(f.v)}</b></li>`).join('')}</ul>`;
}

function rising(list) {
  const rows = (list ?? []).filter((t) => t.last7Pct || t.prior7Pct).slice(0, 8);
  if (!rows.length) return '<p class="empty">Needs two weeks of messages.</p>';
  const max = Math.max(...rows.map((t) => Math.max(t.last7Pct, t.prior7Pct)), 1);
  return `<ul class="bars">${rows.map((t) => {
    const cls = t.changePts >= 2 ? 'up' : t.changePts <= -2 ? 'down' : 'flat';
    return `<li><span class="bl">${esc(name(t.topic))}</span><span class="bt"><span class="bf" style="width:${((100 * t.last7Pct) / max).toFixed(1)}%;background:var(--s1)"></span><span class="bm" style="left:${((100 * t.prior7Pct) / max).toFixed(1)}%" title="Prior 7 days: ${pc(t.prior7Pct)}"></span></span><span class="bv">${pc(t.last7Pct)} <span class="delta ${cls}">${t.changePts > 0 ? '+' : ''}${t.changePts} points</span></span></li>`;
  }).join('')}</ul><p class="note"><span class="bm-key"></span> marks the 7 days before.</p>`;
}

function holdoutBlock(h) {
  const max = Math.max(h.shown.ratePct ?? 0, h.holdout.ratePct ?? 0, 1);
  const row = (name, a, color) => `<li><span class="bl">${esc(name)}</span><span class="bt"><span class="bf" style="width:${(((a.ratePct ?? 0) * 100) / max).toFixed(1)}%;background:${color}"></span></span><span class="bv">${pc(a.ratePct)} <span class="faint">${n0(a.cartedAHighlight)} of ${n0(a.sessions)}</span></span></li>`;
  const lift = h.liftPts == null ? '–' : `${h.liftPts > 0 ? '+' : ''}${h.liftPts} points`;
  const small = Math.min(h.shown.sessions, h.holdout.sessions) < 100;
  return `<div class="lift"><span class="big">${esc(lift)}</span><span>more added the item to cart when they saw the alert${small ? ' <span class="pill warn">Few shoppers, may be chance</span>' : ''}</span></div><ul class="bars">${row('Saw the alert', h.shown, 'var(--s1)')}${row('Alert held back', h.holdout, 'var(--idle-strong)')}</ul>`;
}

const WHO = { known: 'Known in that chat', linked: 'Anonymous then, known now', anonymous: 'Still anonymous' };
const qrow = (q) => `<tr><td class="nowrap faint">${esc(new Date(q.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }))}</td><td><span class="topic t-${esc(q.topic)}">${esc(name(q.topic))}</span></td><td class="q">${esc(q.text)}${q.answer ? `<div class="ans">${esc(q.answer)}</div>` : ''}</td><td class="faint">${esc(tierName(q.tier))}${q.who && q.who !== 'known' ? `<div class="who who-${esc(q.who)}">${esc(WHO[q.who])}</div>` : ''}</td></tr>`;

// Shared record bet kill rule (Product OS): Siena-only recognition under 5% at day 90.
const KILL_LINE = 5;
const TARGET_LINE = 15; // Product OS target for Siena-only recognition at day 90
const soPill = (v) => (v == null ? '' : v >= TARGET_LINE ? `<span class="pill ok">At ${TARGET_LINE}% target</span>` : v >= KILL_LINE ? `<span class="pill warn">Under ${TARGET_LINE}% target</span>` : `<span class="pill bad">Under ${KILL_LINE}% stop line</span>`);


// ---------- Siena vs holdout (agent/experiment.mjs) and the settings that control it (agent/settings.mjs) ----------
const VERDICT = {
  no_data: ['warn', 'No holdout data yet'],
  too_early: ['warn', 'Too early'],
  not_clear: ['warn', 'Could still be chance'],
  siena_ahead: ['ok', 'Siena ahead'],
  siena_behind: ['bad', 'Siena behind'],
};
const verdictPill = (v) => { const [c, t] = VERDICT[v] ?? VERDICT.no_data; return `<span class="pill ${c}">${esc(t)}</span>`; };
const signed = (v, unit = '%') => (v == null ? '–' : `${v > 0 ? '+' : ''}${Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 })}${unit}`);
const daysText = (n) => (n == null ? null : n === 0 ? 'enough traffic now' : n > 365 ? 'over a year more at this split' : `about ${n} more days at this split`);

function experimentBlock(e) {
  const row = (label, a, b, gap, pill = '') => `<tr><td>${esc(label)}</td><td class="num">${a}</td><td class="num">${b}</td><td class="num">${gap}${pill}</td></tr>`;
  const ord = e.ordersAvailable;
  const rows = [
    row('Visitors', n0(e.siena.visitors), n0(e.holdout.visitors), ''),
    row('Put something in the cart', pc(e.siena.cartRatePct), pc(e.holdout.cartRatePct), signed(e.cartRateLift), ` ${verdictPill(e.cartVerdict)}`),
    ord ? row('Ordered', pc(e.siena.orderRatePct), pc(e.holdout.orderRatePct), signed(e.orderRateLift), ` ${verdictPill(e.verdict)}`) : '',
    ord ? row('Revenue per visitor', usd(e.siena.revenuePerVisitor, 2), usd(e.holdout.revenuePerVisitor, 2), signed(e.revenuePerVisitorLift)) : '',
    ord ? row('Orders refunded', pc(e.siena.refundedPct), pc(e.holdout.refundedPct), signed(e.refundGapPts, ' pts')) : '',
  ].join('');
  const when = [daysText(e.cartDaysToKnow) && `Cart: ${daysText(e.cartDaysToKnow)}.`, daysText(e.orderDaysToKnow) && `Orders: ${daysText(e.orderDaysToKnow)}.`].filter(Boolean).join(' ');
  const head = e.verdict === 'siena_ahead' && e.addedRevenue > 0
    ? `<div class="lift"><span class="big">${usd(e.addedRevenue)}</span><span>more revenue from shoppers who could see Siena than if they'd bought like the holdout</span></div>`
    : `<p class="sub">A gap only counts once it's bigger than chance. ${when ? esc(when) : 'Once the holdout has a few days of traffic, this says how long until the answer is clear.'}</p>`;
  return `${head}<div class="scroll"><table class="xt"><thead><tr><th></th><th class="num">With Siena</th><th class="num">Holdout</th><th class="num">Gap</th></tr></thead><tbody>${rows}</tbody></table></div>${ord ? '' : '<p class="note">Orders not loaded, so only the cart line shows.</p>'}<p class="note">${esc(e.note)}</p>`;
}

function settingsBlock(st, query, demo) {
  if (!st) return '<p class="empty">Settings show on the live server.</p>';
  const plan = st.planCoveragePct < 100 ? `<p class="note">Your plan shows Siena to ${pc(st.planCoveragePct)} of shoppers, so at least ${pc(100 - st.planCoveragePct)} are held out whatever you set here.</p>` : '';
  const off = demo ? ' disabled' : '';
  return `<form method="post" action="/admin/settings" class="settings">
    <input type="hidden" name="key" value="${esc(query.get('key') ?? '')}">
    <label><span>Shoppers who never see Siena</span><span class="in"><input type="number" name="holdoutPct" min="0" max="50" step="1" value="${esc(st.holdoutPct)}"${off}>%</span></label>
    <label><span>Of the rest, shoppers who don't get the opener</span><span class="in"><input type="number" name="openerHoldoutPct" min="0" max="50" step="1" value="${esc(st.openerHoldoutPct)}"${off}>%</span></label>
    <button type="submit"${off}>Save</button>
  </form>
  <p class="note">Running now: ${pc(st.effectiveHoldoutPct)} held out${st.cappedByPlan ? ' (set by your plan)' : ''}. A bigger holdout gets an answer sooner, and more shoppers go without Siena while it runs. 0% turns the comparison off. Changes reach shoppers on their next visit; each shopper stays in the same group.${demo ? ' Switch to Live to change them.' : ''}</p>${plan}`;
}

function askingBlocks(o, a) {
  const kinds = Object.entries(o.byKind ?? {}).map(([k, v]) => ({ label: OPENER_NAMES[k] ?? sentence(k), value: v.clickPct ?? 0, raw: v }));
  const openers = o.offered || o.heldOut
    ? `<div class="lift"><span class="big">${pc(o.clickPct)}</span><span>of shoppers who saw an opener tapped it · ${pc(o.dismissPct)} closed it</span></div>
       <table class="xt"><thead><tr><th></th><th class="num">Got the opener</th><th class="num">Held back</th></tr></thead><tbody>
       <tr><td>Opened the chat</td><td class="num">${pc(o.got.openedChatPct)}</td><td class="num">${pc(o.held.openedChatPct)}</td></tr>
       <tr><td>Added from a chat card</td><td class="num">${pc(o.got.cartPct)}</td><td class="num">${pc(o.held.cartPct)}</td></tr>
       <tr><td>Shoppers</td><td class="num">${n0(o.got.devices)}</td><td class="num">${n0(o.held.devices)}</td></tr></tbody></table>
       <p class="mono" style="margin:16px 0 6px">Tapped, by opener</p>${bars(kinds, { fmt: pc, color: 'var(--s1)' })}`
    : '<p class="empty">No openers shown yet.</p>';
  const q = a.questions;
  const questions = q.asked
    ? `<div class="lift"><span class="big">${pc(q.answeredPct)}</span><span>of questions with quick replies got an answer</span></div><p class="sub">${n0(q.asked)} questions asked. ${pc(q.tappedPct)} of answers were a tapped button.</p>`
    : '<p class="empty">No quick-reply questions yet.</p>';
  const r = a.remember, e = a.email;
  const scopes = Object.entries(r.byScope).map(([k, v]) => `${n0(v)} ${k === 'device' ? 'on this device' : k === 'email' ? 'by email' : 'brand emails'}`).join(' · ') || 'none yet';
  const remember = `<div class="lift"><span class="big">${pc(r.deviceAcceptPct)}</span><span>said yes when offered to remember their size on this device</span></div>
    <p class="sub">Offered in ${n0(r.offeredSessions)} chats. Yeses: ${esc(scopes)}.</p>
    <ul class="kv-list"><li><span>Came back on a remembered device</span><b>${n0(a.returning.rememberedDeviceSessions)}</b></li>
    <li><span>Chats that used a saved size</span><b>${n0(a.returning.sessionsUsingSavedSize)}</b></li>
    <li><span>Typed emails proven later</span><b>${n0(e.stitches)}</b></li>
    <li><span>Sent to Klaviyo</span><b>${n0(e.klaviyoSent)}${e.klaviyoFailed ? ` <span class="pill bad">${n0(e.klaviyoFailed)} failed</span>` : ''}</b></li></ul>
    ${a.links ? `<p class="note">Anonymous questions: ${n0(a.links.anonymousTurns)} from ${n0(a.links.anonymousDevices)} browsers. ${n0(a.links.linkedDevices)} of those browsers (${pc(a.links.linkedPct)}) later proved who they are, so their questions now sit on that person's record; ${n0(a.links.stillAnonymousDevices)} are still anonymous${a.links.waitingOnEmailProof ? `, ${n0(a.links.waitingOnEmailProof)} waiting on a typed email to be proven` : ''}.</p>` : ''}
    <p class="note">Recognized by a remembered device: ${n0(a.recognition.device)} chats; by a typed email proven later: ${n0(a.recognition.chatEmail)}. Neither counts toward "Known only through Siena".</p>`;
  return `<div class="grid3"><div class="panel"><h3>Openers</h3><p class="sub">The line beside the chat button on product pages. Some shoppers are held back so the difference shows.</p>${openers}</div><div class="panel"><h3>Questions the agent asked</h3><p class="sub">The agent asks before it guesses: usual size, fit, what it's for.</p>${questions}</div><div class="panel"><h3>Remembering</h3><p class="sub">Only with the shopper's yes.</p>${remember}</div></div>`;
}
const OPENER_NAMES = { size_help: 'Size help', runs_small: 'Runs small', runs_large: 'Runs big', saved_size: 'Saved size', fit_history: 'Fit notes', highlight: 'Back in stock or cheaper' };


// ---------- weekly themes (agent/themes.mjs) ----------
const AGENT_DID = { handled: ['ok', 'Agent handles it'], partly: ['warn', 'Agent partly helps'], missed: ['bad', 'Agent misses it'] };
function themesBlock(th) {
  if (!th) return '<p class="empty">The first read runs once there are 20 shopper questions in a week. It reads every question with its answer, anonymous shoppers included, and groups them into themes with a recommendation each.</p>';
  if (!th.themes?.length) return `<p class="empty">${esc(th.skipped ?? 'No themes in the last read.')}</p>`;
  const card = (t) => { const [c, label] = AGENT_DID[t.agent] ?? AGENT_DID.partly; return `<article class="theme">
    <div class="th-head"><h3>${esc(t.title)}</h3><span class="pill ${c}">${esc(label)}</span></div>
    <p class="sub">${esc(t.wants)}</p>
    <p class="th-n"><b>${n0(t.questions)}</b> questions in ${n0(t.chats)} chats · ${pc(t.anonymousPct)} anonymous · ${pc(t.cartPct)} added to cart · ${pc(t.handoffPct)} went to a person</p>
    <ul class="th-q">${t.quotes.map((q) => `<li>"${esc(q.q)}"</li>`).join('')}</ul>
    <div class="th-do"><span class="mono">Do this</span><p>${esc(t.recommendation)}</p><p class="faint">${esc(t.why)} Owner: ${esc(t.owner)}</p></div>
  </article>`; };
  const when = th.since ? `${shortDay(th.since.slice(0, 10))} to ${shortDay(th.until.slice(0, 10))}` : '';
  return `<p class="note" style="margin:0 0 12px">Read of ${n0(th.rows)} questions${when ? `, ${esc(when)}` : ''}. Counts and quotes come straight from the logs; the model only groups them and writes the recommendation.</p><div class="themes">${th.themes.map(card).join('')}</div>`;
}

// ---------- page ----------
// The brief at the top: what to do, most urgent first (agent/attention.mjs).
function attentionBlock(att, bfOn) {
  const acts = att.items.filter((i) => i.level === 'act'), watches = att.items.filter((i) => i.level !== 'act');
  const count = [acts.length && `${acts.length} to act on`, watches.length && `${watches.length} to watch`].filter(Boolean).join(', ');
  const see = (i) => (i.see ? ` · <a href="#${esc(i.see)}">See the detail</a>` : '');
  // Watch items: one compact row each, so the act cards and the KPIs stay near the top.
  const row = (i) => `<li><span class="lvl">Watch</span><div><p class="att-find">${esc(i.finding)}</p><p class="att-do"><b>Do this:</b> ${esc(i.action)}</p><p class="att-meta">${esc(i.owner)} · Based on ${esc(i.basis)} · Target: ${esc(i.line)}${see(i)}</p></div></li>`;
  const card = (i) => `<li class="${i.level}">
      <div class="att-head"><span class="lvl ${i.level}">${i.level === 'act' ? 'Act now' : 'Watch'}</span><span class="att-owner">${esc(i.owner)}</span></div>
      <p class="att-find">${esc(i.finding)}</p>
      <p class="att-why">${esc(i.why)}</p>
      <p class="att-do"><b>Do this:</b> ${esc(i.action)}</p>
      <p class="att-meta">Based on ${esc(i.basis)} · Target: ${esc(i.line)}${see(i)}</p>
    </li>`;
  return `<section id="attention" class="attention">
    <h2>Needs attention${bfOn ? ' this Black Friday' : ''}${count ? `<span class="att-count">${count}</span>` : ''}</h2>
    <p class="lede">What the numbers in this date range say to do, most urgent first. Act now: a number missed its target, and there's enough data to trust it. Watch: worth a look, but not a decision yet. Targets come from the product plan; ones marked new were added for this report.</p>
    ${acts.length ? `<ol class="att">${acts.map(card).join('')}</ol>` : ''}
    ${watches.length ? `<h3 class="att-sub">Worth a look</h3><ul class="att-watch">${watches.map(row).join('')}</ul>` : ''}
    ${att.items.length ? '' : '<p class="att-none">Nothing needs attention in this range.</p>'}
    ${att.onTrack.length ? `<p class="att-foot"><b>On track</b>${att.onTrack.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</p>` : ''}
    ${att.tooThin.length ? `<p class="att-foot"><b>Not enough data yet</b>${att.tooThin.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</p>` : ''}
  </section>`;
}

export function metricsHtml(r, { query = new URLSearchParams(), days = null, demo = false, publicDemo = false } = {}) {
  const d = r.trends?.byDay ?? [];
  const series = (k) => d.map((x) => x[k] ?? 0);
  const f = r.funnel;
  const io = r.interestsOffers;
  const ordered = f.steps.find((s) => s.step === 'ordered');
  const carted = f.steps.find((s) => s.step === 'added_to_cart');
  const bfOn = query.get('window') === 'bf';
  const range = (n, text) => { const q = new URLSearchParams(query); q.delete('window'); if (n) q.set('days', n); else q.delete('days'); q.set('format', 'html'); return `<a href="?${esc(q.toString())}" class="${!bfOn && (days ?? null) === n ? 'on' : ''}">${text}</a>`; };
  const bfRange = () => { const q = new URLSearchParams(query); q.delete('days'); q.set('window', 'bf'); q.set('format', 'html'); return `<a href="?${esc(q.toString())}" class="${bfOn ? 'on' : ''}">Black Friday</a>`; };
  const att = r.attention ?? { items: [], onTrack: [], tooThin: [] };
  // Live / Demo switch: same key and range, with or without data=demo.
  const source = (wantDemo, text) => { const q = new URLSearchParams(query); if (wantDemo) q.set('data', 'demo'); else q.delete('data'); if (days) q.set('days', days); q.set('format', 'html'); return `<a href="?${esc(q.toString())}" class="${wantDemo === demo ? 'on' : ''}">${text}</a>`; };
  const jsonQ = new URLSearchParams(query); if (days) jsonQ.set('days', days); jsonQ.delete('format');
  const span = d.length ? `${shortDay(d[0].day)} to ${shortDay(d.at(-1).day)}, 2026` : 'No data yet';
  const dealsLast = d.slice(-7).reduce((t, x) => t + (x.dealAsks ?? 0), 0);
  const turnsLast = d.slice(-7).reduce((t, x) => t + (x.turns ?? 0), 0);

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Shopping Agent Report</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400;500&family=Instrument+Serif&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
/* Layout: one 1180px column; KPI strip, then two-up panels that stack under 900px.
   Colors: siena.cx's light palette on every device, same as Product OS (no dark theme). Chart series are Siena
   sky, peach and violet, in that order (validated for color-blind separation and contrast on white); coral is the accent. */
:root{--bg:#f3f0eb;--paper:#faf7f1;--surface:#fff;--sand:#efe5d0;--ink:#122023;--ink2:#2a3639;--muted:#5d6769;--faint:#8a9294;--line:#e2ddd3;--line2:#d6cfc1;
--accent:#fb5646;--accent-soft:#fde3df;--s1:#2e79d8;--s2:#c9762f;--s3:#6a62b8;--idle:#d9d3c7;--idle-strong:#a39c90;
--good:#1f7a4d;--good-soft:#e0f0e6;--warn:#9a6200;--warn-soft:#fbefd6;--bad:#c2382b;--bad-soft:#fbe3df;--demo:#8a7a12;--demo-soft:#f7f0c6;
--display:"Instrument Serif","Iowan Old Style",Georgia,serif;--sans:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--mono:"Geist Mono",ui-monospace,SFMono-Regular,Menlo,monospace;color-scheme:light}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 var(--sans);font-variant-numeric:tabular-nums}
a{color:inherit}
.wrap{max-width:1180px;margin:0 auto;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
header{background:var(--paper);border-bottom:1px solid var(--line)}
.top{display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding-block:14px}
.brand{display:flex;align-items:baseline;gap:10px;margin-right:auto}
.brand b{font-family:var(--display);font-weight:400;font-size:26px;letter-spacing:-.01em}
.mono,.brand span,.kl,.eyebrow,th,.tick{font-family:var(--mono);font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.ranges{display:flex;gap:2px;background:var(--sand);border-radius:999px;padding:3px}
.ranges a{text-decoration:none;padding:4px 12px;border-radius:999px;color:var(--muted);font-weight:500;font-size:13px}
.ranges a:hover{color:var(--ink)}
.ranges a.on{background:var(--ink);color:var(--paper)}
.ranges a:focus-visible,a:focus-visible{outline:2px solid var(--s1);outline-offset:2px}
.ranges.source a.on{background:${demo ? 'var(--demo)' : 'var(--ink)'}}
.badge{font-family:var(--mono);font-size:11px;letter-spacing:.06em;text-transform:uppercase;padding:4px 10px;border-radius:999px;background:var(--good-soft);color:var(--good)}
.badge.demo{background:var(--demo-soft);color:var(--demo)}
.hero{padding-block:28px 8px;display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px 24px}
h1{font-family:var(--display);font-weight:400;font-size:clamp(36px,6vw,52px);line-height:1.02;letter-spacing:-.02em;margin:0;text-wrap:balance}
.hero p{margin:0 0 6px;color:var(--muted)}
.demo-note{margin:14px 0 0;padding:10px 14px;border-radius:8px;background:var(--demo-soft);color:var(--ink2);font-size:13px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin-block:22px 8px}
.kpi{background:var(--surface);padding:14px 16px 12px;display:flex;flex-direction:column;gap:4px;min-width:0}
.kv .pill{font-family:var(--mono);font-size:10px;vertical-align:middle;margin-left:4px;position:relative;top:-6px}
.x{font-weight:600;padding:1px 7px;border-radius:999px;background:var(--sand)}
.x.up{background:var(--good-soft);color:var(--good)}
table.tiers tbody th{font-family:var(--sans);font-size:13px;letter-spacing:0;text-transform:none;color:var(--ink);white-space:normal;font-weight:500}
table.tiers tbody tr.sep th{font-family:var(--mono);font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--faint);font-weight:500}
tr.sep th{padding-top:14px;color:var(--faint);border-bottom:1px solid var(--line)}
.kv{font-family:var(--display);font-size:38px;line-height:1;letter-spacing:-.01em}
.ks{color:var(--muted);font-size:12px;min-height:18px}
.spark{display:block;margin-top:2px;max-width:100%}
section{padding-block:30px 6px}
h2{font-family:var(--display);font-weight:400;font-size:30px;line-height:1.1;margin:0 0 4px;text-wrap:balance}
.lede{color:var(--muted);margin:0 0 16px;max-width:68ch}
.grid2{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:16px}
.grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
@media (max-width:900px){.grid2,.grid3{grid-template-columns:minmax(0,1fr)}}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px 18px;min-width:0}
.panel h3{font-size:14px;font-weight:600;margin:0 0 2px}
.panel .sub{color:var(--muted);font-size:12px;margin:0 0 12px}
.empty{color:var(--faint);font-size:13px;margin:6px 0}
.note{color:var(--faint);font-size:12px;margin:10px 0 0}
.faint{color:var(--faint)}
.chip{font-size:11px;color:var(--muted);background:var(--sand);border-radius:999px;padding:1px 8px;white-space:nowrap}
/* funnel */
.visitors{margin:0 0 14px;padding-bottom:12px;border-bottom:1px solid var(--line);font-size:13px;color:var(--muted)}
.visitors b{color:var(--ink);font-weight:600}
.funnel{list-style:none;margin:0;padding:0;display:grid;gap:12px}
.funnel li{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"s v" "t t";gap:4px 12px}
.fs{grid-area:s;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.fn{font-weight:500}
.ft{grid-area:t;height:14px;background:var(--sand);border-radius:4px;overflow:hidden}
.ff{display:block;height:100%;background:var(--accent);border-radius:4px}
.fv{grid-area:v;display:flex;gap:8px;align-items:baseline;justify-content:flex-end}
.fv b{font-size:16px}
.money{display:flex;gap:28px;flex-wrap:wrap;margin-top:18px;padding-top:14px;border-top:1px solid var(--line)}
.money div{display:flex;flex-direction:column}
.money b{font-family:var(--display);font-weight:400;font-size:28px;line-height:1.1}
/* bars */
.bars{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.bars li{display:grid;grid-template-columns:minmax(80px,38%) minmax(0,1fr) auto;gap:10px;align-items:center}
.bl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
.bt{position:relative;height:10px;background:var(--sand);border-radius:3px}
.bf{display:block;height:100%;border-radius:3px}
.bm{position:absolute;top:-3px;width:2px;height:16px;background:var(--ink);opacity:.55;transform:translateX(-1px)}
.bm-key{display:inline-block;width:2px;height:12px;background:var(--ink);opacity:.55;vertical-align:-1px;margin-right:4px}
.bv{font-size:13px;white-space:nowrap;text-align:right}
.bars.wrap li{grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"l v" "t t";gap:3px 10px}
.bars.wrap .bl{grid-area:l;white-space:normal}
.bars.wrap .bt{grid-area:t}
.bars.wrap .bv{grid-area:v}
table.tiers th,table.tiers td{padding:7px 6px}
.delta{font-size:11px;padding:1px 6px;border-radius:999px;margin-left:4px}
.delta.up{background:color-mix(in srgb,var(--s1) 18%,transparent);color:var(--ink)}
.delta.down{background:var(--sand);color:var(--muted)}
.delta.flat{background:var(--sand);color:var(--muted)}
/* charts */
.chart{position:relative}
.chart svg{display:block;width:100%;height:auto;overflow:visible}
.grid{stroke:var(--line);stroke-width:1}
.axis{stroke:var(--line2);stroke-width:1}
.tick{fill:var(--faint);font-size:13px;text-transform:none;letter-spacing:0}
.hit{fill:transparent;cursor:crosshair}
.cross{stroke:var(--faint);stroke-width:1;stroke-dasharray:3 3}
.tip{position:absolute;top:4px;pointer-events:none;background:var(--ink);color:var(--paper);font-size:12px;line-height:1.45;padding:6px 9px;border-radius:6px;white-space:nowrap;z-index:2}
.tip b{display:block;font-weight:600}
.legend{display:flex;gap:16px;flex-wrap:wrap;font-size:12px;color:var(--muted);margin-bottom:6px}
.legend i,.keys i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}
.stack{display:flex;gap:2px;height:18px;border-radius:4px;overflow:hidden;margin:4px 0 12px}
.stack span{display:block;height:100%}
.keys{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:6px 16px;font-size:13px}
/* stats */
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:14px 18px;margin:0}
.stats div{display:flex;flex-direction:column;gap:2px;min-width:0}
.stats dt{font-size:12px;color:var(--muted)}
.stats dd{margin:0;font-size:20px;font-weight:500}
.lift{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.big{font-family:var(--display);font-size:40px;line-height:1}
.pill{font-family:var(--mono);font-size:10px;letter-spacing:.06em;text-transform:uppercase;padding:2px 8px;border-radius:999px;white-space:nowrap}
.pill.ok{background:var(--good-soft);color:var(--good)}
.pill.warn{background:var(--warn-soft);color:var(--warn)}
.pill.bad{background:var(--bad-soft);color:var(--bad)}
.flags{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.flags li{display:grid;grid-template-columns:62px minmax(0,1fr) auto;gap:10px;align-items:center;font-size:13px}
.reasons{list-style:none;margin:0;padding:0;display:grid;gap:6px;font-size:13px;color:var(--ink2)}
.reasons li{padding-left:10px;border-left:2px solid var(--line2)}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 12px}
.chips span{background:var(--sand);border-radius:999px;padding:2px 10px;font-size:12px}
.chips b{font-weight:600;margin-left:4px}
/* tables */
.tw{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{padding:7px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{font-weight:500;white-space:nowrap}
td.num,th.num{text-align:right}
.nowrap{white-space:nowrap}
td.q{min-width:220px}
.topic{font-size:11px;padding:1px 8px;border-radius:999px;background:var(--sand);color:var(--ink2);white-space:nowrap}
.t-sizing{background:color-mix(in srgb,var(--s1) 16%,transparent)}
.t-order{background:color-mix(in srgb,var(--s2) 18%,transparent)}
.t-discounts{background:var(--accent-soft)}
.t-product{background:color-mix(in srgb,var(--s3) 18%,transparent)}
/* Needs attention: the brief at the top. Act cards carry the coral edge, watch cards amber. */
.attention{padding-block:26px 4px}
.att-count{font-family:var(--sans);font-size:15px;color:var(--muted);margin-left:8px}
.att{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
@media (max-width:900px){.att{grid-template-columns:minmax(0,1fr)}}
.att li{background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--warn);border-radius:10px;padding:14px 16px;display:flex;flex-direction:column;gap:6px;min-width:0}
.att li.act{border-left-color:var(--accent)}
.att-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.lvl{font-family:var(--mono);font-size:11px;letter-spacing:.06em;text-transform:uppercase;padding:2px 8px;border-radius:999px;background:var(--warn-soft);color:var(--warn)}
.lvl.act{background:var(--bad-soft);color:var(--bad)}
.att-owner{font-size:12px;color:var(--muted);margin-left:auto}
.att-find{margin:0;font-size:16px;font-weight:600;line-height:1.35;color:var(--ink)}
.att-why{margin:0;color:var(--muted);font-size:13px}
.att-do{margin:0;font-size:14px}.att-do b{font-weight:600}
.att-meta{margin:2px 0 0;font-size:12px;color:var(--faint)}
.att-meta a{color:var(--muted)}
.att-foot{margin:12px 0 0;font-size:13px;color:var(--muted);display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.att-foot b{color:var(--ink);font-weight:600;margin-right:4px}
.att-sub{font-size:14px;font-weight:600;margin:20px 0 8px}
.att-watch{list-style:none;margin:0;padding:0;background:var(--surface);border:1px solid var(--line);border-radius:10px}
.att-watch li{display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px;align-items:start;padding:12px 16px;border-top:1px solid var(--line)}
.att-watch li:first-child{border-top:0}
.att-watch .att-find{font-size:14px}.att-watch .att-do{font-size:13px}
.att-none{background:var(--good-soft);color:var(--good);border-radius:10px;padding:12px 16px;margin:0}
.xt{width:100%;border-collapse:collapse;font-size:13px}
.xt th{font-weight:500;color:var(--muted);font-size:12px;text-align:left;padding:6px 8px;border-bottom:1px solid var(--line)}
.xt td{padding:8px;border-bottom:1px solid var(--line)}
.xt .num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.xt .pill{margin-left:6px}
.scroll{overflow-x:auto}
.settings{display:grid;gap:12px}
.settings label{display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:13px}
.settings .in{display:inline-flex;align-items:center;gap:4px;font-family:var(--mono)}
.settings input{width:64px;font:inherit;padding:6px 8px;border:1px solid var(--line2);border-radius:8px;background:var(--paper);color:var(--ink)}
.settings button{justify-self:start;font:inherit;font-weight:600;padding:8px 16px;border-radius:999px;border:0;background:var(--ink);color:#fff;cursor:pointer}
.settings button[disabled],.settings input[disabled]{opacity:.5;cursor:not-allowed}
.ans{color:var(--muted);font-size:12px;margin-top:4px;padding-left:10px;border-left:2px solid var(--line2);white-space:pre-line}
.who{font-size:11px;margin-top:2px}.who-linked{color:var(--good)}
.themes{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px}
.theme{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px 18px;min-width:0}
.th-head{display:flex;justify-content:space-between;align-items:start;gap:10px}.th-head h3{font-size:15px;font-weight:600;margin:0 0 4px}
.th-n{font-size:12px;color:var(--muted);margin:0 0 8px}
.th-q{margin:0 0 10px;padding-left:16px;font-size:13px;color:var(--ink2)}.th-q li{margin:2px 0}
.th-do{background:var(--paper);border-radius:8px;padding:10px 12px}.th-do p{margin:4px 0 0;font-size:13px}
@media (max-width:700px){.themes{grid-template-columns:minmax(0,1fr)}}
.kv-list{list-style:none;margin:12px 0 0;padding:0;font-size:13px}
.kv-list li{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-top:1px solid var(--line)}
footer{color:var(--faint);font-size:12px;padding-block:28px 40px;margin-top:28px;border-top:1px solid var(--line)}
footer p{margin:0 0 6px;max-width:90ch}
@media (prefers-reduced-motion:no-preference){.ff,.bf{transition:width .4s ease}}
</style></head><body>
<header><div class="wrap top">
  <div class="brand"><b>Siena</b><span>Shopping Agent report</span></div>
  <nav class="ranges" aria-label="Date range">${range(7, '7 days')}${range(14, '14 days')}${range(28, '28 days')}${range(null, 'All')}${bfRange()}</nav>
  ${publicDemo ? '<nav class="ranges source" aria-label="Data"><a class="on">Demo data</a></nav>' : `<nav class="ranges source" aria-label="Data">${source(false, 'Live')}${source(true, 'Demo data')}</nav>`}
</div></header>
<main class="wrap">
  <div class="hero"><h1>Conversations</h1><p>${esc(span)} · ${n0(r.counts.turns)} shopper messages · Bad Birdie store</p></div>
  ${demo ? '<p class="demo-note"><b>Made-up data.</b> Four weeks of sample chats, ending on Black Friday at 2 pm ET when the demo is set, to show how the report reads and what the weekend tells you to do. ' + (publicDemo ? 'This public copy only shows sample data.' : 'Switch to Live at the top for real chats.') + '</p>' : (f.steps[0]?.sessions ?? 0) < 50 ? '<p class="demo-note">Live traffic is still light, so most charts are sparse. Switch to Demo data at the top to see the report with four weeks of synthetic traffic.</p>' : ''}

  ${attentionBlock(att, bfOn)}

  <div class="kpis">
    ${kpi('Opened chat', n0(f.steps[0]?.sessions), { sub: `${f.openedPct != null ? `${pc(f.openedPct)} of visitors. ` : ''}${pc(f.steps[1]?.pctOfChats)} sent a message`, trend: series('chats') })}
    ${kpi('Known only through Siena', pc(r.recognition.sienaOnlyPct), { sub: `${soPill(r.recognition.sienaOnlyPct)} ${pc(r.recognition.recognizedAtStartPct)} recognized at all`, trend: series('sienaOnlyPct'), color: 'var(--s1)' })}
    ${kpi('Chat to cart', pc(carted?.pctOfChats), { sub: `${n0(carted?.sessions)} chats added an item`, trend: series('addToCart'), color: 'var(--s1)' })}
    ${kpi('Orders from chat', f.ordersAvailable ? n0(f.assistedOrders) : '–', { sub: f.ordersAvailable ? `${pc(ordered?.pctOfChats)} of chats` : 'Orders not loaded', trend: f.ordersAvailable ? series('orders') : null, color: 'var(--s2)' })}
    ${kpi('Revenue from chat', f.ordersAvailable ? usd(f.assistedRevenue) : '–', { sub: f.averageOrder != null ? `${usd(f.averageOrder)} average order` : '' })}
    ${kpi('Model fees per reply', usd(r.perf.costPerTurn, 3), { sub: `Typical reply in ${secs(r.perf.p50ms)}, 9 in 10 under ${secs(r.perf.p90ms)}` })}
  </div>

  <section id="difference">
    <h2>Does Siena make a difference?</h2>
    <p class="lede">${r.settings && !r.settings.effectiveHoldoutPct ? 'Every shopper sees Siena right now, so there is nothing to compare against. Set a holdout in Settings when you want proof: that share of shoppers never sees Siena, and this compares the whole store with and without it, chat or no chat.' : `${r.settings ? pc(r.settings.effectiveHoldoutPct) + ' of shoppers' : 'A share of shoppers'} never see Siena. Every cart says which group it came from, so this compares the whole store with and without Siena, chat or no chat.`}</p>
    <div class="grid2">
      <div class="panel"><h3>With Siena vs the holdout</h3>${experimentBlock(r.experiment)}</div>
      <div class="panel"><h3>Settings</h3><p class="sub">Yours to change.</p>${settingsBlock(r.settings, query, demo)}</div>
    </div>
  </section>

  <section id="asking">
    <h2>Asking and remembering</h2>
    <p class="lede">What the agent does before the shopper asks: the opener, its questions, and offers to remember their size.</p>
    ${askingBlocks(r.openers, { ...r.asking, links: r.links })}
  </section>

  <section id="themes">
    <h2>What shoppers are asking about</h2>
    <p class="lede">Themes from a weekly read of every question and answer, anonymous shoppers included, each with one change to make and who owns it.</p>
    ${themesBlock(r.themes)}
  </section>

  <section id="funnel">
    <h2>From chat to order</h2>
    <p class="lede">A chat starts when a shopper opens the chat panel. Each step counts those chats. An order counts when the shopper added something to the cart from the chat, and the whole order total counts as revenue from chat.</p>
    <div class="grid2">
      <div class="panel">${funnelBlock(f)}${f.ordersAvailable ? `<div class="money"><div><span class="mono">Revenue from chat</span><b>${usd(f.assistedRevenue)}</b></div><div><span class="mono">Orders</span><b>${n0(f.assistedOrders)}</b></div><div><span class="mono">Average order</span><b>${usd(f.averageOrder)}</b></div></div>` : `<p class="note">${esc(f.note)}</p>`}</div>
      <div class="panel"><h3>Does knowing the shopper help?</h3><p class="sub">How often chats lead to a cart or an order when the agent knows the shopper, compared with shoppers it doesn't know.</p>${liftTable(f)}</div>
    </div>
  </section>

  <section id="trends">
    <h2>Trends by day</h2>
    <p class="lede">Hover a day for its numbers.</p>
    <div class="grid2">
      <div class="panel"><h3>Chats opened</h3><p class="sub">Shoppers who opened the chat panel on the storefront.</p>${lineChart(d.map((x) => x.day), [{ name: 'Chats opened', values: series('chats'), color: 'var(--accent)' }], { area: true })}</div>
      <div class="panel"><h3>Added to cart and ordered</h3><p class="sub">Chats with an add to cart from a card, and chats that led to an order.</p>${lineChart(d.map((x) => x.day), [{ name: 'Added to cart', values: series('addToCart'), color: 'var(--s1)' }, ...(f.ordersAvailable ? [{ name: 'Ordered', values: series('orders'), color: 'var(--s2)' }] : [])])}</div>
    </div>
    <div class="grid2" style="margin-top:16px">
      <div class="panel"><h3>What shoppers ask about</h3><p class="sub">Share of messages in the last 7 days, against the 7 days before.</p>${rising(r.trends.rising)}</div>
      <div class="panel"><h3>Discount questions</h3><p class="sub">Messages asking about codes, sales or price.</p>${lineChart(d.map((x) => x.day), [{ name: 'Discount questions', values: series('dealAsks'), color: 'var(--s2)' }], { area: true })}<p class="note">${n0(dealsLast)} of ${n0(turnsLast)} messages in the last 7 days (${pc(pctOf(dealsLast, turnsLast))}).</p></div>
    </div>
  </section>

  <section id="offers">
    <h2>Interests, sales and discounts</h2>
    <p class="lede">What shoppers told the agent they want, whether pointing out a sale changed what they did, and whether discount rules held.</p>
    <div class="grid3">
      <div class="panel"><h3>Alerts: shown or held back</h3><p class="sub">The agent mentions a price drop, a size back in stock, or a sale in a style the shopper likes. For ${pc(100 * io.highlights.holdout.sessions / Math.max(1, io.highlights.shown.sessions + io.highlights.holdout.sessions))} of shoppers it holds the alert back, so we can see if alerts make a difference.</p>${holdoutBlock(io.highlights)}<p class="mono" style="margin:16px 0 6px">Kinds of alert</p>${bars(entries(io.highlights.byKind).map((x) => ({ ...x, label: name(x.label) })), { color: 'var(--s3)' })}<p class="note">The agent mentioned an alert in ${n0(io.highlights.usedInReply)} replies.</p></div>
      <div class="panel"><h3>Interests captured</h3><p class="sub">${n0(io.captured)} picked up in chat, ${n0(io.saved)} saved to shopper profiles, ${n0(io.dropped)} not saved because the shopper didn't say it or the product doesn't exist.</p>${bars(entries(io.savedByType).map((x) => ({ ...x, label: name(x.label) })))}<p class="mono" style="margin:14px 0 4px">Styles wanted</p><div class="chips">${entries(io.topStyles, 6).map((x) => `<span>${esc(x.label)}<b>${n0(x.value)}</b></span>`).join('') || '<span class="faint">None yet</span>'}</div><p class="mono" style="margin:0 0 4px">Colors wanted · not wanted</p><div class="chips">${entries(io.topColors, 4).map((x) => `<span>${esc(x.label)}<b>${n0(x.value)}</b></span>`).join('')}${entries(io.topAvoid, 3).map((x) => `<span class="faint">no ${esc(x.label)}<b>${n0(x.value)}</b></span>`).join('')}</div></div>
      <div class="panel"><h3>Discount rules</h3><p class="sub">${n0(io.offers.dealAsks)} discount questions (${pc(io.offers.dealAskPct)} of messages). A code was named in ${n0(io.offers.turnsNamingACode)} replies.</p>${flagRows(io.offers.flags)}${bars(entries(io.offers.byCode), { color: 'var(--s2)', empty: 'No codes named.' })}</div>
    </div>
  </section>

  <section id="demand">
    <h2>Demand we're not meeting</h2>
    <p class="lede">Sizes shoppers wanted while sold out, brands the agent can't compare sizes against, and why chats went to a person.</p>
    <div class="grid3">
      <div class="panel"><h3>Sold-out sizes wanted</h3><p class="sub">Shoppers who asked for a size while it was sold out. ${n0(sum(r.trends.demand.waitlist))} requests.</p>${bars(entries(r.trends.demand.waitlist, 8).map((x) => ({ ...x, label: r.trends.demand.titles?.[x.label.split(' ')[0]] ? `${r.trends.demand.titles[x.label.split(' ')[0]]}, ${x.label.split(' ')[1]}` : handleLabel(x.label), note: r.trends.demand.restock?.[x.label] ? `restock ${shortDay(r.trends.demand.restock[x.label])}` : 'no restock date' })), { color: 'var(--accent)', empty: 'No sold-out asks yet.', wrap: true })}<p class="note">Sizes with many asks and no restock date are worth reordering.</p></div>
      <div class="panel"><h3>Brands we can't compare sizes with</h3><p class="sub">Shoppers named a brand we can't compare sizes with, so the agent could only point to the size guide.</p>${bars(entries(r.trends.demand.noMatchBrands, 8), { color: 'var(--s2)', empty: 'Every brand matched.' })}<p class="mono" style="margin:14px 0 6px">Brands shoppers already wear</p>${bars(entries(r.competitorBrands.byBrand, 6), { color: 'var(--s1)' })}</div>
      <div class="panel"><h3>Why chats went to a person</h3><p class="sub">${n0(r.trends.demand.handoffs)} chats passed to a person, ${pc(pctOf(r.trends.demand.handoffs, f.steps[1]?.sessions))} of chats with a message.</p>${bars(entries(r.trends.demand.handoffGroups, 7), { color: 'var(--s3)', empty: 'No chats passed to a person.' })}<p class="mono" style="margin:14px 0 6px">Latest reasons</p><ul class="reasons">${(r.trends.demand.handoffReasons ?? []).slice(0, 4).map((h) => `<li>${esc(h.reason)}</li>`).join('') || '<li class="faint">None yet</li>'}</ul></div>
    </div>
  </section>

  <section id="known">
    <h2>Who the agent knew</h2>
    <p class="lede">"Only through Siena" counts shoppers that Shopify and Klaviyo didn't know, recognized from an Instagram DM link, a linked Instagram account, or confirming who they are in a DM. A brand can't get this without Siena, and it decides whether the paid Shopping Agent continues: under ${KILL_LINE}% of chats after 90 days, it stops. Here it's ${pc(r.recognition.sienaOnlyPct)} of all chats and ${pc(pctOf(r.recognition.bySource?.siena ?? 0, r.recognition.recognizedAtStart))} of recognized chats.</p>
    <div class="grid2">
      <div class="panel"><h3>Chats by how the shopper was recognized</h3><p class="sub">At the start of the chat.</p>${sourceBar(r.recognition)}<dl class="stats" style="margin-top:16px"><div><dt>Verified in chat</dt><dd>${n0(r.identity.verificationSucceeded)}</dd></div><div><dt>Verification failed</dt><dd>${n0(r.identity.verificationFailed)}</dd></div><div><dt>Instagram linked to a customer</dt><dd>${n0(r.identity.stitches)}</dd></div><div><dt>History used</dt><dd>${pc(r.context.contextUsedWhenHistoryPct)}</dd></div></dl><p class="note">History used: replies that changed because of the shopper's past support tickets, DMs, sizes or interests, when there was history to use. The agent reports this itself and tends to over-count, so treat it as a ceiling.</p></div>
      <div class="panel"><h3>Sizing, cards and order changes</h3><p class="sub">What the agent did in chat.</p><dl class="stats"><div><dt>Size questions</dt><dd>${n0(r.sizing.mapSizeCalls)}</dd></div><div><dt>Brand we could compare</dt><dd>${pc(pctOf(r.sizing.matched, r.sizing.mapSizeCalls))}</dd></div><div><dt>Sizes saved</dt><dd>${n0(r.sizing.fitFactsWritten)}</dd></div><div><dt>Kept suggested size</dt><dd>${pc(r.cards.keptSuggestedPct)}</dd></div><div><dt>Product cards shown</dt><dd>${n0(r.cards.cardsAsked)}</dd></div><div><dt>Products not shown</dt><dd>${n0(r.cards.cardsDropped)}</dd></div><div><dt>Order changes made</dt><dd>${n0(r.orders.applied + r.orders.appliedDryRun)}</dd></div><div><dt>Passed to a person</dt><dd>${n0(r.identity.handoffs)}</dd></div></dl><p class="note">Kept suggested size: the shopper added the size the agent picked on the product card. Products not shown: the agent named a product the store doesn't sell, so no card appeared.</p></div>
    </div>
  </section>

  <section id="questions">
    <h2>Latest questions</h2>
    <p class="lede">The most recent shopper messages and the agent's answers, newest first, anonymous shoppers included. When an anonymous browser later proves who it is, its questions join that person's record here. The agent never uses anonymous history in a chat. Topics are a rough guess from keywords.</p>
    <div class="panel"><div class="tw"><table><thead><tr><th>When (ET)</th><th>Topic</th><th>Message</th><th>Shopper</th></tr></thead><tbody>${(r.questions.recent ?? []).slice(0, 25).map(qrow).join('') || '<tr><td colspan="4" class="empty">No messages yet.</td></tr>'}</tbody></table></div></div>
  </section>
</main>
<footer><div class="wrap">
  <p>Generated ${esc(new Date(r.generatedAt).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }))} ET. Dates use real time, not the demo store clock.</p>
  <p>Alerts are held back from 1 in 10 known shoppers, always the same ones, so the two groups can be compared. With few shoppers held back, a gap can be chance.</p>
  <p><a href="?${esc(jsonQ.toString())}">Download the data (JSON)</a></p>
</div></footer>
<script>
document.querySelectorAll('.chart').forEach(function (c) {
  var tip = c.querySelector('.tip'), svg = c.querySelector('svg'), cross = c.querySelector('.cross');
  c.addEventListener('pointermove', function (e) {
    var h = e.target.closest && e.target.closest('.hit');
    if (!h) { tip.hidden = true; cross.setAttribute('hidden', ''); return; }
    var parts = h.getAttribute('data-tip').split('|');
    tip.innerHTML = '';
    var b = document.createElement('b'); b.textContent = parts[0]; tip.appendChild(b);
    parts.slice(1).forEach(function (p) { var s = document.createElement('div'); s.textContent = p; tip.appendChild(s); });
    var x = Number(h.getAttribute('data-x'));
    cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.removeAttribute('hidden');
    tip.hidden = false;
    var px = x / svg.viewBox.baseVal.width * c.clientWidth;
    tip.style.left = Math.min(Math.max(0, px + 12), c.clientWidth - tip.offsetWidth) + 'px';
  });
  c.addEventListener('pointerleave', function () { tip.hidden = true; cross.setAttribute('hidden', ''); });
});
</script>
</body></html>`;
}

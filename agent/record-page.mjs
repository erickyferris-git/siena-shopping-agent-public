// GET /record/demo: Siena Record as a product page (data from agent/record.mjs, record-overview.mjs, record-agents.mjs).
// Server-rendered in the shared app shell (agent/record-shell.mjs: sidebar, header bar with the date range, Ask Siena).
// Every page follows the same order: summary line, KPI tiles, what to act on, then the detail.
//   ?view=overview (default)  KPIs, what to act on (with dollar value and owner), trends, reviews, where it sells
//   ?view=products            promotion, sales and failures per product; ?show= filter, ?q= search, ?p=<handle> opens one
//   ?view=customers           one profile per customer across every channel; ?show=, ?q=, ?c=<ref> opens one
//   ?view=support|social      the Support and Social agents; support takes ?channel=
//   ?range=bf|30d|90d|12m     the date range, on every page and every link
// Charts are inline SVG with one hover/focus tooltip per period (all series), a legend, and a table view.
// Palette: sky, peach, violet (validated for color-blind separation on white), gray for "everything else". Light only.
import { topicName } from './record-agents.mjs';
import { RANGES, rangeKey } from './record.mjs';
import { icon, sidebar, headerBar, askPanel, toolbar, pageHref, SHELL_CSS, ASK_JS } from './record-shell.mjs';
import { tourPanel, TOUR_CSS } from './record-tour.mjs';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n) => `$${Math.round(n ?? 0).toLocaleString('en-US')}`;
const n0 = (n) => Math.round(n ?? 0).toLocaleString('en-US');
const moneyK = (n) => (Math.abs(n) >= 10000 ? `$${(n / 1000).toFixed(1)}K` : money(n));
const pct = (x, d = 0) => `${((x ?? 0) * 100).toFixed(d)}%`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
const mon = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
const monY = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
// Links inside the record keep the selected range. Rendering is synchronous, so the range is set once per page.
let RANGE = '12m';
const link = (params) => `?${new URLSearchParams(Object.entries({ ...params, range: RANGE === '12m' ? null : RANGE }).filter(([, v]) => v != null && v !== '')).toString()}`;
const C = { sky: '#2e79d8', peach: '#c9762f', violet: '#6a62b8', gray: '#cfc8bb' };

export function recordHtml(r, { query = new URLSearchParams(), tour = null } = {}) {
  const v = query.get('view');
  const view = ['customers', 'products', 'support', 'social'].includes(v) ? v : 'overview';
  const show = query.get('show') ?? 'all';
  const q = (query.get('q') ?? '').trim().slice(0, 80);
  RANGE = rangeKey(query.get('range'));
  const w = r.window;
  const titles = {
    overview: ['Overview', 'How products sell, where they fail, who buys them, and what to do about it.'], products: ['Products', 'Promotion, sales and failures for each product, side by side.'], customers: ['Customers', 'One profile per customer across Shopify, support, Instagram and Klaviyo.'],
    support: ['Support Agent', 'Tickets, DMs and review replies: what Siena answered, what went to a person, and what to fix upstream.'],
    social: ['Social Agent', 'Instagram DMs as a sales and identity source: DM links, comment-to-DM campaigns, and accounts tied to customers.'],
  };
  const body = view === 'customers' ? customersView(r, query.get('c'), show, q, Number(query.get('page')) || 1) : view === 'products' ? productsView(r, query.get('p'), show, q) : view === 'support' ? supportView(r, query.get('channel')) : view === 'social' ? socialView(r) : overviewView(r);
  const rangeHref = (k) => pageHref(view, { range: k });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Agent of Record · Siena</title>
<meta name="description" content="Every product and customer in one record: what the brand promotes, what sells and where it fails.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400;500&family=Instrument+Serif&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>${CSS}${SHELL_CSS}${TOUR_CSS}</style></head><body>
<div class="app">
${sidebar(view, { range: RANGE })}
<div class="main">
  ${headerBar({ title: titles[view][0], sub: titles[view][1], range: RANGE, rangeHref, dates: w.label })}
  <main class="content">${body}</main>
</div></div>
${askPanel({ page: view, range: RANGE, suggestions: SUGGEST[view] })}
<div id="tip" role="status" aria-live="polite" hidden></div>
<script>${JS}${ASK_JS}</script>${tourPanel(tour)}
</body></html>`;
}

// Starter questions for Ask Siena, per page.
const SUGGEST = {
  overview: ['What should we fix first, and what is it worth?', 'Which products get returned most, and why?', 'How did Black Friday compare with the rest of November?'],
  products: ['Which products run small?', 'What sells without being promoted?', 'Which sold-out sizes are shoppers asking for?'],
  customers: ['Who are our best customers, and what do they buy?', 'Tell me about Maya Okafor.', 'Which customers returned something for fit?'],
  support: ['Why do tickets go to a person?', 'What do shoppers ask before they buy?', 'Which products cause the most tickets?'],
  social: ['Which DM links turned into orders?', 'How do Instagram followers become known customers?', 'How did the Gift Guide campaign do?'],
};
const phrase = (r) => (RANGES[RANGE] ?? RANGES['12m']).phrase;

// ---------- Overview ----------
function overviewView(r) {
  const o = r.overview, k = o.kpis, s = o.series, m = o.months;
  const vals = (obj) => m.map((x) => obj[x] ?? 0);
  const salesTotal = m.map((x) => (s.sales.dm[x] ?? 0) + (s.sales.other[x] ?? 0));
  const contactsTotal = m.map((x) => Object.values(s.contacts).reduce((t, c) => t + (c[x] ?? 0), 0));
  const best = m[salesTotal.indexOf(Math.max(...salesTotal))];
  const lead = o.insights[0];
  const summary = `${money(k.revenue)} in sales ${phrase(r)}, ${pct(k.repeatRate)} of buyers came back, and AI resolved ${pct(k.aiRate)} of support. ${lead ? `Top finding: ${/^[A-Z]{2}/.test(lead.title) ? lead.title : lead.title.charAt(0).toLowerCase() + lead.title.slice(1)}.` : ''}`;

  const tiles = [
    tile('Sales', money(k.revenue), `${n0(k.orders)} orders · ${money(k.aov)} average`, spark(salesTotal, C.sky)),
    tile('Return rate', pct(k.returnRate, 1), `${n0(k.returns)} returns · ${money(k.refunded)} refunded`, spark(m.map((x) => (s.returns.fit[x] ?? 0) + (s.returns.other[x] ?? 0)), C.peach)),
    tile('Sales from Instagram DMs', money(k.dmRevenue), `${pct(k.dmShare)} of sales, credited to the post`, spark(vals(s.sales.dm), C.sky)),
    tile('Average rating', `${o.reviews.stats.avg.toFixed(1)} ★`, `${n0(o.reviews.stats.count)} reviews, all answered`, spark(m.map((x) => o.reviews.series.good[x] + o.reviews.series.mixed[x] + o.reviews.series.bad[x]), C.peach)),
    tile('Repeat buyers', pct(k.repeatRate), 'bought more than once'),
    tile('Resolved by AI', pct(k.aiRate), `${n0(k.contacts)} tickets and DMs`, spark(contactsTotal, C.violet)),
  ].join('');

  const cards = o.insights.map((i, n) => `<article class="ins">
<div class="ins-top"><span class="team">${esc(i.team)}</span><span class="rank">${n + 1}</span></div>
${i.value != null ? `<div class="ins-val">${money(i.value)}<small>${esc(i.valueLabel)}</small></div>` : ''}
<h3>${esc(i.title)}</h3><p>${esc(i.body)}</p>
<a class="act" href="${link(i.link)}${i.link.p || i.link.c ? '#detail' : i.anchor ? `#${i.anchor}` : ''}">${esc(i.action)}${icon('arrow', 14)}</a></article>`).join('');

  const chatTopics = ['Sizing', 'Discounts', 'Orders'];
  const wk = o.chat.weeks;
  const chatSeries = [
    ...chatTopics.map((t, i) => ({ name: t, color: [C.sky, C.peach, C.violet][i], values: wk.map((x) => o.chat.byWeek[x]?.[t] ?? 0) })),
    { name: 'Everything else', color: C.gray, values: wk.map((x) => Object.entries(o.chat.byWeek[x] ?? {}).filter(([t]) => !chatTopics.includes(t)).reduce((a, [, n]) => a + n, 0)) },
  ];
  const wkLabel = (x) => new Date(`${x}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const count = (n) => `${n}`;

  return `<p class="summary">${esc(summary)}</p>
<div class="tiles">${tiles}</div>
<section id="act"><div class="sec-head"><h2>What to act on</h2><p>Ranked by the sales each one touches. Every finding links to the products and customers behind it.</p></div>
<div class="ins-grid">${cards}</div></section>
<section><div class="sec-head"><h2>Trends</h2><p>Monthly from ${monY(m[0])} to ${monY(m.at(-1))}. Hover or tab to a month for its numbers.</p></div>
<div class="charts">
${chartCard('Sales by month', `Peak: ${monY(best)}, Black Friday. Instagram DM links: ${money(k.dmRevenue)} in this range.`, columns({ id: 'sales', labels: m.map(mon), full: m.map(monY), series: [{ name: 'Through Instagram DM links', color: C.sky, values: vals(s.sales.dm) }, { name: 'All other sales', color: C.gray, values: vals(s.sales.other) }], fmt: money, tick: moneyK }))}
${chartCard('Returns by month', `${n0(k.returns)} returns, ${pct(k.returnRate, 1)} of units. Fit (too small or too big) is most of them.`, columns({ id: 'returns', labels: m.map(mon), full: m.map(monY), series: [{ name: 'Fit', color: C.peach, values: vals(s.returns.fit) }, { name: 'Other reasons', color: C.gray, values: vals(s.returns.other) }], fmt: count, tick: count }))}
${chartCard('Tickets and DMs by month', `${n0(k.contacts)} contacts, ${pct(k.aiRate)} resolved by AI. Instagram DMs and chat rise into Black Friday.`, columns({ id: 'contacts', labels: m.map(mon), full: m.map(monY), series: Object.entries(s.contacts).map(([name, obj], i) => ({ name, color: [C.sky, C.peach, C.violet][i], values: vals(obj) })), fmt: count, tick: count }))}
${chartCard('What shoppers ask the agent, by week', `${o.chat.total.toLocaleString('en-US')} chat messages over ${wk.length} weeks. Discount questions jump in Black Friday week.`, columns({ id: 'chat', labels: wk.map(wkLabel), full: wk.map((x) => `Week of ${wkLabel(x)}`), series: chatSeries, fmt: count, tick: count }))}
</div>
<div class="chart wide"><div class="ch-head"><h3>Average spend by how well you know the customer</h3><p>Buyers grouped by how many channels they're known in: Shopify, email, chat, Instagram DM, a linked Instagram account, Klaviyo.</p></div>
${hbars(o.byReach.map((g) => ({ label: g.label, sub: `${n0(g.customers)} buyers`, value: g.avgSpend })), money)}
${table(['Known in', 'Buyers', 'Average spend'], o.byReach.map((g) => [g.label, g.customers, money(g.avgSpend)]))}</div>
</section>
${reviewsSection(r)}
${whereSection(r)}`;
}

// ---------- Agents: Support and Social (data from agent/record-agents.mjs) ----------
function insCard(i, n) {
  const href = i.page ? pageHref(i.page, { range: RANGE }) : `${i.link ? link(i.link) : ''}${i.anchor ? `#${i.anchor}` : ''}`;
  return `<article class="ins">
<div class="ins-top"><span class="team">${esc(i.team)}</span><span class="rank">${n + 1}</span></div>
${i.value != null ? `<div class="ins-val">${money(i.value)}<small>${esc(i.valueLabel)}</small></div>` : ''}
<h3>${esc(i.title)}</h3><p>${esc(i.body)}</p>
<a class="act" href="${esc(href)}">${esc(i.action)}${icon('arrow', 14)}</a></article>`;
}
const mins = (m) => (m == null ? '–' : m < 60 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1)} h`);
const byLabel = (by) => (by === 'ai' ? 'Answered by AI' : 'AI, then a person');
function threadList(list) {
  return `<ul class="plain">${list.map((c) => `<li><span class="kind ${c.channel === 'Instagram DM' ? 'dm' : 'ticket'}">${esc(c.channel)}</span><b>${esc(c.who)}</b> · ${esc(c.topicName ?? '')}"${esc(c.ask)}"
${c.answer ? `<p class="reply"><span class="kind dm">Siena replied</span>${esc(c.answer)}</p>` : ''}<div class="small">${day(c.at)} · ${esc(byLabel(c.by))}${c.open ? ' · still open' : ''}</div></li>`).join('') || '<li class="small">Nothing yet.</li>'}</ul>`;
}

function supportView(r, ch) {
  const all = r.agents.support, channel = all.byChannel?.[ch] ? ch : null;
  const s = channel ? all.byChannel[channel] : all, o = r.overview, m = o.months, rv = o.reviews.stats;
  const chips = [['all', 'All channels', link({ view: 'support' })], ...Object.keys(all.byChannel ?? {}).map((c) => [c, c, link({ view: 'support', channel: c })])];
  const contactsTotal = m.map((x) => Object.entries(o.series.contacts).filter(([k]) => !channel || k === channel).reduce((t, [, c]) => t + (c[x] ?? 0), 0));
  const summary = `${n0(s.contacts)} tickets and DMs ${phrase(r)}${channel ? ` through ${channel}` : ''}. Siena answered all of them first and resolved ${pct(s.aiRate)} without a person; ${n0(s.toPerson)} went to someone on the team. Most contacts are shoppers asking about a product before they buy.`;
  const tiles = [
    tile('Tickets and DMs', n0(s.contacts), `${s.channels.map((c) => `${c.n} ${c.name === 'Instagram DM' ? 'DMs' : c.name.toLowerCase()}`).join(' · ')}`, spark(contactsTotal, C.violet)),
    tile('Resolved by AI', pct(s.aiRate), `${n0(s.contacts - s.toPerson)} of ${n0(s.contacts)}`),
    tile('Went to a person', String(s.toPerson), `${s.open} still open`),
    tile('First reply', mins(s.replyMin), 'median, every channel'),
    tile('Reviews answered', pct(rv.answered / (rv.count || 1)), `${n0(rv.count)} reviews · median ${rv.medianReplyMin} min`),
  ].join('');
  const handoffs = s.handoffs.map((c) => ({ ...c, topicName: `${topicName(c.topic)} · ` }));
  const latest = s.latest.map((c) => ({ ...c, topicName: `${topicName(c.topic)} · ` }));
  return `${toolbar({ chips, on: channel ?? 'all', label: 'Channel' })}<p class="summary">${esc(summary)}</p>
<div class="tiles">${tiles}</div>
<section id="act"><div class="sec-head"><h2>What to act on</h2><p>What the tickets say to fix, and who owns it. Most fixes sit upstream of Support: the product page, the size guide, the Shopping Agent.</p></div>
<div class="ins-grid">${s.findings.map(insCard).join('')}</div></section>
<section><div class="sec-head"><h2>Volume and topics</h2><p>Every ticket and DM in the window, by month, topic and channel.</p></div>
<div class="charts">
${chartCard('Tickets and DMs by month', `${n0(s.contacts)} contacts. Instagram DMs and chat rise into Black Friday.`, columns({ id: 'sup-contacts', labels: m.map(mon), full: m.map(monY), series: Object.entries(o.series.contacts).filter(([name]) => !channel || name === channel).map(([name, obj], i) => ({ name, color: [C.sky, C.peach, C.violet][i], values: m.map((x) => obj[x] ?? 0) })), fmt: (n) => `${n}`, tick: (n) => `${n}` }))}
<div class="chart"><div class="ch-head"><h3>What people contact Support about</h3><p>Each topic with how many went to a person.</p></div>
${hbars(s.topics.map((t) => ({ label: t.name, sub: t.toPerson ? `${n0(t.toPerson)} went to a person` : 'all resolved by AI', value: t.n })), (n) => `${n}`)}
${table(['Topic', 'Contacts', 'Went to a person'], s.topics.map((t) => [t.name, t.n, t.toPerson]))}</div>
<div class="chart"><div class="ch-head"><h3>By channel</h3><p>Share resolved by AI in each channel.</p></div>
${hbars(s.channels.map((c) => ({ label: c.name, sub: `${pct(c.aiRate)} resolved by AI`, value: c.n })), (n) => `${n}`)}
${table(['Channel', 'Contacts', 'Resolved by AI'], s.channels.map((c) => [c.name, c.n, pct(c.aiRate)]))}</div>
<div class="chart" id="handoffs"><div class="ch-head"><h3>Went to a person</h3><p>Siena answered first, then handed over with the customer's history.</p></div>${threadList(handoffs)}</div>
</div></section>
<section><div class="sec-head"><h2>Latest tickets and DMs</h2><p>Newest first, with Siena's first answer.</p></div><div class="card" style="padding:6px 18px">${threadList(latest)}</div></section>`;
}

function socialView(r) {
  const s = r.agents.social, o = r.overview, m = o.months;
  const camp = s.campaigns[0];
  const summary = `${n0(s.links.length)} product links sent in Instagram DMs, ${s.ordered} ended in an order worth ${money(s.dmRevenue)} in total. ${n0(s.linked)} of ${n0(s.igAccounts)} Instagram accounts that messaged the brand are now tied to a customer, so their DMs, orders and sizes sit on one profile.`;
  const tiles = [
    tile('Sales from DM links', money(s.dmRevenue), `${n0(s.ordered)} of ${n0(s.links.length)} links ordered`, spark(m.map((x) => o.series.sales.dm[x] ?? 0), C.sky)),
    tile('Instagram DMs', String(s.dms), `${pct(s.dmAiRate)} resolved by AI · first reply ${mins(s.dmReplyMin)}`, spark(m.map((x) => o.series.contacts['Instagram DM']?.[x] ?? 0), C.sky)),
    tile('Accounts tied to a customer', `${n0(s.linked)} of ${n0(s.igAccounts)}`, `${n0(s.unresolved)} not tied yet`),
    tile('Links opened', pct(s.opened / (s.links.length || 1)), `${n0(s.opened)} of ${n0(s.links.length)}`),
    tile('Comment-to-DM campaigns', String(s.campaigns.length), camp ? `${camp.post?.title ?? 'Campaign'} · comment ${camp.keyword}` : 'none yet'),
  ].join('');
  const linkRows = s.links.map((l) => `<tr><td><span class="mono-s">${esc(l.url)}</span><div class="small">${day(l.at)}</div></td><td><a class="row" href="${link({ view: 'products', p: l.handle })}#detail">${esc(l.product)}</a></td><td>${esc(l.who)}</td><td>${l.opened ? 'Opened' : '<span class="small">Not yet</span>'}</td><td class="n">${l.order ? `${esc(l.order.name)}<div class="small">${money(l.order.total)}</div>` : '<span class="small">None</span>'}</td></tr>`).join('');
  const idRows = [...s.byMethod.map((x) => ({ label: x.name, sub: 'tied to a customer', value: x.n })), { label: 'Not tied yet', sub: 'DM\'d, no email or order', value: s.unresolved }];
  const latest = s.latest.map((c) => ({ ...c, topicName: `${topicName(c.topic)} · ` }));
  return `<p class="summary">${esc(summary)}</p>
<div class="tiles">${tiles}</div>
<section id="act"><div class="sec-head"><h2>What to act on</h2><p>Ranked by the sales each one touches. DMs are a sales channel and the way Siena learns who an Instagram follower is.</p></div>
<div class="ins-grid">${s.findings.map(insCard).join('')}</div></section>
<section><div class="sec-head"><h2>Sales and identity from DMs</h2><p>Monthly, and how each Instagram account got tied to a customer.</p></div>
<div class="charts">
${chartCard('Sales through DM links, by month', `${money(s.dmRevenue)} in this range, each credited to the DM that sent the link.`, columns({ id: 'soc-sales', labels: m.map(mon), full: m.map(monY), series: [{ name: 'Through Instagram DM links', color: C.sky, values: m.map((x) => o.series.sales.dm[x] ?? 0) }], fmt: money, tick: moneyK }))}
${chartCard('Instagram DMs by month', `${n0(s.dms)} DMs, mostly product questions.`, columns({ id: 'soc-dms', labels: m.map(mon), full: m.map(monY), series: [{ name: 'Instagram DMs', color: C.violet, values: m.map((x) => o.series.contacts['Instagram DM']?.[x] ?? 0) }], fmt: (n) => `${n}`, tick: (n) => `${n}` }))}
<div class="chart" id="identity"><div class="ch-head"><h3>How Instagram accounts got tied to customers</h3><p>${n0(s.linked)} of ${n0(s.igAccounts)} accounts that messaged the brand. Shopify and Klaviyo can't make this link on their own.</p></div>
${hbars(idRows, (n) => `${n}`)}${table(['How', 'Accounts'], idRows.map((x) => [x.label, x.value]))}</div>
<div class="chart" id="campaigns"><div class="ch-head"><h3>Comment-to-DM campaigns</h3><p>A post asks followers to comment a word; Siena DMs the code and a link that ties the order back to the post.</p></div>
${camp ? `<div class="mini"><span class="eyebrow">${esc(camp.post?.title ?? 'Campaign')} · ${day(camp.at)}</span><p>"${esc(camp.post?.caption ?? '')}"</p><p class="small">Comment <b>${esc(camp.keyword)}</b> → DM with <b>${esc(camp.code)}</b>: ${esc(camp.offer)}.</p></div>` : '<p class="small">No campaigns yet.</p>'}</div>
</div></section>
<section id="links"><div class="sec-head"><h2>DM links</h2><p>Every product link sent in a DM, newest first, and what came of it.</p></div>
<div class="card scroll"><table><thead><tr><th>Link</th><th>Product</th><th>Sent to</th><th>Opened</th><th class="n">Order</th></tr></thead><tbody>${linkRows || '<tr><td colspan="5" class="small">No links yet.</td></tr>'}</tbody></table></div></section>
<section><div class="sec-head"><h2>Latest DMs</h2><p>Newest first, with Siena's first answer.</p></div><div class="card" style="padding:6px 18px">${threadList(latest)}</div></section>`;
}

function reviewsSection(r) {
  const o = r.overview, rv = o.reviews, st = rv.stats, m = o.months;
  const low = r.products.flatMap((p) => p.reviews.filter((x) => x.rating <= 3).map((x) => ({ ...x, product: p }))).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 4);
  const lows = low.map((x) => `<li><div class="rv-top"><span class="stars" aria-label="${x.rating} of 5 stars">${'★'.repeat(x.rating)}<span>${'★'.repeat(5 - x.rating)}</span></span><a href="${link({ view: 'products', p: x.product.handle })}#detail">${esc(x.product.title)}</a><span class="small">${day(x.at)} · size ${esc(x.size)}</span></div>
<p>"${esc(x.text)}"</p>${x.reply ? `<p class="reply"><span class="kind ${x.reply.by === 'ai' ? 'dm' : 'ticket'}">${x.reply.by === 'ai' ? 'Siena replied' : 'Siena, then a person'}</span>${esc(x.reply.text)}</p>` : ''}</li>`).join('');
  const fitShare = st.fitVotes ? st.small / st.fitVotes : 0;
  return `<section id="reviews"><div class="sec-head"><h2>Reviews</h2><p>Pulled from the store's reviews and answered in public by Siena Support. Low ratings go to a person.</p></div>
<div class="tiles small4">
${tile('Average rating', `${st.avg.toFixed(1)} ★`, `${n0(st.count)} reviews ${phrase(r)}`)}
${tile('Answered', pct(st.answered / (st.count || 1)), `median reply ${st.medianReplyMin} min`)}
${tile('Went to a person', String(st.toPerson), '2 stars or lower')}
${tile('Say it runs small', pct(fitShare), `${n0(st.small)} of ${n0(st.fitVotes)} reviews that mention fit`)}
</div>
<div class="charts" style="margin-top:12px">
${chartCard('Reviews by month', 'Most reviews are 4 or 5 stars. The low ones line up with fit returns.', columns({ id: 'reviews', labels: m.map(mon), full: m.map(monY), series: [{ name: '4 or 5 stars', color: C.sky, values: m.map((x) => rv.series.good[x]) }, { name: '3 stars', color: C.gray, values: m.map((x) => rv.series.mixed[x]) }, { name: '1 or 2 stars', color: C.peach, values: m.map((x) => rv.series.bad[x]) }], fmt: (n) => `${n}`, tick: (n) => `${n}` }))}
<div class="chart"><div class="ch-head"><h3>Latest low reviews and the replies</h3><p>What went wrong, in the shopper's words, and how Siena answered.</p></div><ul class="plain rv">${lows || '<li class="small">No low reviews.</li>'}</ul></div>
</div></section>`;
}

function whereSection(r) {
  const g = r.overview.geo, m = r.overview.months, s = g.seasonality;
  const KIND = { polo: 'Polos', hat: 'Hats', quarterzip: 'Quarterzips', hoodie: 'Hoodies', 'long sleeve': 'Long sleeves', pant: 'Pants', short: 'Shorts', skort: 'Skorts', sock: 'Socks' };
  const split = g.kinds.slice().sort((a, b) => b.warmShare - a.warmShare).map((k) => `<li><span class="hl">${esc(KIND[k.kind] ?? k.kind)}<small>${n0(k.units)} sold</small></span><span class="split" role="img" aria-label="${pct(k.warmShare)} warm states, ${pct(1 - k.warmShare)} four-season states"><span style="width:${(100 * k.warmShare).toFixed(1)}%;background:${C.peach}"></span><span style="width:${(100 * (1 - k.warmShare)).toFixed(1)}%;background:${C.violet}"></span><i style="left:${(100 * g.warmShare).toFixed(1)}%"></i></span><span class="hv">${pct(k.warmShare)}</span></li>`).join('');
  const sizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
  return `<section id="where"><div class="sec-head"><h2>Where it sells</h2><p>From shipping addresses, by state. Warm states (golf all year): ${['AZ', 'CA', 'FL', 'GA', 'NV', 'SC', 'TX'].join(', ')}. Everything else is four-season.</p></div>
<div class="charts">
<div class="chart"><div class="ch-head"><h3>Sales by region</h3><p>${esc(g.regions[0].name)} leads with ${pct(g.regions[0].share)} of sales.</p></div>
${hbars(g.regions.map((x) => ({ label: x.name, sub: `${n0(x.orders)} orders · ${x.states.join(', ')}`, value: x.sales })), money)}
${table(['Region', 'States', 'Orders', 'Sales', 'Share'], g.regions.map((x) => [x.name, x.states.join(', '), x.orders, money(x.sales), pct(x.share)]))}</div>
${chartCard('Sales by month, warm vs four-season states', `Four-season states buy ${pct(s.seasonalSpring)} of their year in March to June. Warm states peak in the fall (${pct(s.warmFall)} in September to November).`, columns({ id: 'climate', labels: m.map(mon), full: m.map(monY), series: [{ name: 'Warm states', color: C.peach, values: m.map((x) => g.climate.warm[x]) }, { name: 'Four-season states', color: C.violet, values: m.map((x) => g.climate.seasonal[x]) }], fmt: money, tick: moneyK }))}
<div class="chart"><div class="ch-head"><h3>What each region buys</h3><p>Share of units shipped to warm states. The line marks their share of all sales (${pct(g.warmShare)}): to the right, a warm-state product; to the left, a four-season one.</p></div>
<ul class="legend"><li><i style="background:${C.peach}"></i>Warm states</li><li><i style="background:${C.violet}"></i>Four-season states</li></ul>
<ul class="hbars">${split}</ul>
${table(['Product type', 'Warm states', 'Four-season states', 'Warm share'], g.kinds.map((k) => [KIND[k.kind] ?? k.kind, k.warm, k.seasonal, pct(k.warmShare)]))}</div>
${chartCard('Polo size curve', `${n0(g.poloUnits)} polos. XL and XXL are ${pct(g.poloBigShare)} of them${(g.polo.XL ?? 0) > (g.polo.L ?? 0) ? ', and XL outsells L' : ''}.`, columns({ id: 'polo', labels: sizes, full: sizes.map((z) => `Size ${z}`), series: [{ name: 'Polos sold', color: C.sky, values: sizes.map((z) => g.polo[z] ?? 0) }], fmt: (n) => `${n}`, tick: (n) => `${n}` }))}
</div></section>`;
}

function tile(label, value, sub, sparkSvg = '') {
  return `<div class="tile"><span class="tl">${esc(label)}</span><span class="tv">${esc(value)}</span><span class="ts">${esc(sub)}</span>${sparkSvg}</div>`;
}

function spark(values, color) {
  if (values.length < 2) return '';
  const W = 120, H = 28, max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${((i * W) / (values.length - 1)).toFixed(1)},${(H - 4 - (v / max) * (H - 8)).toFixed(1)}`);
  const last = pts.at(-1).split(',');
  return `<svg class="spark" width="${W}" height="${H}" viewBox="-5 0 ${W + 10} ${H}" aria-hidden="true"><polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${last[0]}" cy="${last[1]}" r="4" fill="${color}" stroke="#fff" stroke-width="2"/></svg>`;
}

function chartCard(title, sub, inner) {
  return `<div class="chart"><div class="ch-head"><h3>${esc(title)}</h3><p>${esc(sub)}</p></div>${inner}</div>`;
}

// Four gridline steps. Counts get whole-number ticks (a max divisible by 4 while small).
function niceMax(v, whole = false) {
  if (v <= 4) return 4;
  if (whole && v <= 40) return Math.ceil(v / 4) * 4;
  const mag = 10 ** Math.floor(Math.log10(v)), n = v / mag;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 4 ? 4 : n <= 5 ? 5 : n <= 8 ? 8 : 10;
  return step * mag;
}

// Stacked columns: one band per period, 2px surface gap between segments, 4px rounded top on the stack, one axis.
function columns({ id, labels, full, series, fmt, tick }) {
  const W = 560, H = 220, L = 46, R = 8, T = 10, B = 26;
  const totals = labels.map((_, i) => series.reduce((s, x) => s + (x.values[i] ?? 0), 0));
  const max = niceMax(Math.max(...totals), totals.every(Number.isInteger));
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max];
  const band = (W - L - R) / labels.length, bw = Math.min(24, band * 0.6);
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const grid = ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="#ece7dd"/><text x="${L - 8}" y="${y(t) + 4}" text-anchor="end" class="ax">${esc(tick(t))}</text>`).join('');
  const bars = labels.map((lab, i) => {
    const x = L + band * i + (band - bw) / 2;
    const segs = series.map((s) => ({ s, v: s.values[i] ?? 0 })).filter((z) => z.v > 0);
    let acc = 0, out = '';
    segs.forEach((z, j) => {
      const y0 = y(acc), y1 = y(acc + z.v);
      acc += z.v;
      const h = y0 - y1 - (j > 0 ? 2 : 0);
      if (h <= 0.5) return;
      out += j === segs.length - 1 ? `<path d="${roundTop(x, y1, bw, h, Math.min(4, h))}" fill="${z.s.color}"/>` : `<rect x="${x}" y="${y1}" width="${bw}" height="${h}" fill="${z.s.color}"/>`;
    });
    const rows = JSON.stringify(series.map((s) => [s.name, fmt(s.values[i] ?? 0), s.color]));
    const hit = `<rect class="hit" x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}" fill="transparent" tabindex="0" aria-label="${esc(`${full[i]}: ${series.map((s) => `${s.name} ${fmt(s.values[i] ?? 0)}`).join(', ')}`)}" data-title="${esc(full[i])}" data-total="${esc(series.length > 1 ? `Total ${fmt(totals[i])}` : '')}" data-rows="${esc(rows)}"/>`;
    return `<g class="col">${out}${hit}<text x="${L + band * i + band / 2}" y="${H - 8}" text-anchor="middle" class="ax">${esc(lab)}</text></g>`;
  }).join('');
  const legend = `<ul class="legend">${series.map((s) => `<li><i style="background:${s.color}"></i>${esc(s.name)}</li>`).join('')}</ul>`;
  const svg = `<svg class="plot" viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(series.map((s) => s.name).join(', '))}">${grid}<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="#cfc8bb"/>${bars}</svg>`;
  const multi = series.length > 1;
  const tbl = table(['', ...series.map((s) => s.name), ...(multi ? ['Total'] : [])], labels.map((_, i) => [full[i], ...series.map((s) => fmt(s.values[i] ?? 0)), ...(multi ? [fmt(totals[i])] : [])]));
  return `${legend}<div class="plotwrap" id="ch-${id}">${svg}</div>${tbl}`;
}
const roundTop = (x, y, w, h, r) => `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;

function hbars(rows, fmt) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return `<ul class="hbars">${rows.map((r) => `<li><span class="hl">${esc(r.label)}<small>${esc(r.sub)}</small></span><span class="ht"><span class="hb" style="width:${Math.max(2, (100 * r.value) / max).toFixed(1)}%"></span></span><span class="hv">${esc(fmt(r.value))}</span></li>`).join('')}</ul>`;
}

function table(head, rows) {
  return `<details class="tbl"><summary>Show table</summary><div class="scroll"><table><thead><tr>${head.map((h, i) => `<th class="${i ? 'n' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td class="${i ? 'n' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
}

// ---------- Products ----------
function productsView(r, open, show, q = '') {
  const filters = [['all', 'All'], ['act', 'Needs action'], ['fails', 'Returned or ticketed'], ['promoted', 'Promoted']];
  const pick = { all: () => true, act: (p) => p.signal && p.signal.level !== 'good', fails: (p) => p.returns.units || p.support.length, promoted: (p) => p.promoted };
  const needle = q.toLowerCase();
  const list = r.products.filter(pick[show] ?? pick.all).filter((p) => !needle || `${p.title} ${p.type ?? ''} ${p.handle}`.toLowerCase().includes(needle));
  const rows = list.map((p) => `<tr class="${p.handle === open ? 'on' : ''}">
<td><a class="row" href="${link({ view: 'products', show: show === 'all' ? null : show, q: q || null, p: p.handle })}#detail">${esc(p.title)}</a><div class="small">${esc(p.type ?? '')}</div></td>
<td>${promoTags(p) || '<span class="small">None</span>'}</td>
<td class="n">${p.sold.units}<div class="small">${money(p.sold.revenue)}</div></td>
<td class="n">${p.returns.units ? `${p.returns.units}<div class="small">${pct(p.returns.rate)}</div>` : '<span class="small">0</span>'}</td>
<td class="n">${p.support.length || '<span class="small">0</span>'}</td>
<td class="n">${p.questions.length || '<span class="small">0</span>'}</td>
<td class="n">${p.rating != null ? `${p.rating.toFixed(1)} ★<div class="small">${p.reviews.length}</div>` : '<span class="small">None</span>'}</td>
<td>${p.signal ? `<span class="sig ${p.signal.level}">${esc(p.signal.text)}</span>` : ''}</td></tr>`).join('');
  const sel = r.products.find((p) => p.handle === open);
  return `${toolbar({ chips: filters.map(([k, l]) => [k, l, link({ view: 'products', show: k, q: q || null })]), on: show, search: { name: 'q', value: q, placeholder: 'Search products', hidden: { view: 'products', show: show === 'all' ? null : show, range: RANGE === '12m' ? null : RANGE } }, count: `${list.length} products` })}
${sel ? productDetail(sel, show) : ''}
<div class="card scroll"><table><thead><tr><th>Product</th><th>Promoted</th><th class="n">Sold</th><th class="n">Returned</th><th class="n">Tickets</th><th class="n">Questions</th><th class="n">Rating</th><th>What to do</th></tr></thead><tbody>${rows || '<tr><td colspan="8" class="small">No products match.</td></tr>'}</tbody></table></div>`;
}

function promoTags(p) {
  return [p.promo.post && `<span class="tag">${esc(p.promo.post)} post</span>`, p.promo.dmLinks && `<span class="tag">${p.promo.dmLinks} DM link${p.promo.dmLinks > 1 ? 's' : ''}</span>`, p.onSale && '<span class="tag">On sale</span>', p.promo.alerts && `<span class="tag">${p.promo.alerts} chat alerts</span>`].filter(Boolean).join('');
}

function productDetail(p, show) {
  const said = p.questions.slice(0, 12).map((q) => `<li><span class="kind">${esc(q.channel)}</span>"${esc(q.text)}"<div class="small">${day(q.at)}${q.category ? ` · ${esc(q.category)}` : ''}</div></li>`).join('');
  const fails = [
    ...p.returns.reasons.map((x) => `<li><span class="kind return">Return</span>${esc(x.text)}<div class="small">${day(x.at)}</div></li>`),
    ...p.support.map((x) => `<li><span class="kind ticket">${esc(x.channel)}</span>${esc(x.topic.replace(/_/g, ' '))}: "${esc(x.text)}"<div class="small">${day(x.at)}</div></li>`),
    ...p.soldOut.map((s) => `<li><span class="kind">Sold out</span>${esc(s.size)}${s.restock ? `, back ${day(s.restock)}` : ', no restock date'}${p.wanted.bySize[s.size] ? ` · ${p.wanted.bySize[s.size]} shoppers asked` : ''}</li>`),
    ...(p.wanted.waitlist ? [`<li><span class="kind">Wanted</span>${p.wanted.waitlist} shoppers asked for a size while it was sold out${Object.keys(p.wanted.bySize).length ? `: ${Object.entries(p.wanted.bySize).map(([k, v]) => `${esc(k)} ${v}`).join(', ')}` : ''}</li>`] : []),
  ].join('');
  return `<div class="card detail" id="detail"><div class="dhead"><div><span class="eyebrow">${esc(p.type ?? 'Product')}</span><h2>${esc(p.title)}</h2></div><a class="close" href="${link({ view: 'products', show })}">Close</a></div>
${p.signal ? `<p><span class="sig ${p.signal.level}">${esc(p.signal.text)}</span></p>` : ''}
${p.fitNote ? `<p class="small">Fit note on file: "${esc(p.fitNote)}"</p>` : ''}
<div class="three">
<div class="mini"><h3>Promoted</h3>${promoTags(p) || '<p class="small">Not promoted.</p>'}${p.promo.dmLinks ? `<p class="small">${p.promo.dmOrders} of ${p.promo.dmLinks} DM links to it ended in an order.</p>` : ''}</div>
<div class="mini"><h3>Sells</h3><div class="big">${money(p.sold.revenue)}</div><p class="small">${p.sold.units} sold in ${p.sold.orders} orders${p.sold.viaDm ? `, ${p.sold.viaDm} through a DM link` : ''}. ${p.wanted.carted} added to cart from chat.</p></div>
<div class="mini"><h3>Fails</h3><div class="big">${p.returns.units ? pct(p.returns.rate) : '0%'}</div><p class="small">returned${p.returns.reasons.length ? `, ${pct(p.returns.fitShare)} of reasons about fit` : ''}. ${p.support.length} support tickets.</p></div>
</div>
${p.reviews.length ? `<div class="mini" style="margin-top:12px"><h3>Reviews <span class="small">${p.rating.toFixed(1)} ★ from ${p.reviews.length}${p.reviewFit.votes ? ` · ${p.reviewFit.small} of ${p.reviewFit.votes} say it runs small` : ''}</span></h3><ul class="plain rv">${p.reviews.slice(0, 5).map((x) => `<li><div class="rv-top"><span class="stars" aria-label="${x.rating} of 5 stars">${'★'.repeat(x.rating)}<span>${'★'.repeat(5 - x.rating)}</span></span><b>${esc(x.headline)}</b><span class="small">${day(x.at)} · size ${esc(x.size)}</span></div><p>"${esc(x.text)}"</p>${x.reply ? `<p class="reply"><span class="kind ${x.reply.by === 'ai' ? 'dm' : 'ticket'}">${x.reply.by === 'ai' ? 'Siena replied' : 'Siena, then a person'}</span>${esc(x.reply.text)}</p>` : ''}</li>`).join('')}</ul></div>` : ''}
<div class="two">
<div><h3>What shoppers asked</h3>${said ? `<ul class="plain">${said}</ul>` : '<p class="small">No questions yet.</p>'}</div>
<div><h3>Where it fails</h3>${fails ? `<ul class="plain">${fails}</ul>` : '<p class="small">No returns, tickets or sold-out sizes.</p>'}</div>
</div></div>`;
}

// ---------- Customers ----------
function customersView(r, open, show = 'all', q = '', page = 1) {
  const filters = [['all', 'All'], ['multi', 'Known in 3+ channels'], ['instagram', 'Instagram linked'], ['repeat', 'Repeat buyers'], ['returned', 'Returned'], ['contacted', 'Contacted support']];
  const pick = { all: () => true, multi: (c) => c.channels.length >= 3, instagram: (c) => !!c.igHandle, repeat: (c) => c.orders >= 2, returned: (c) => c.returned > 0, contacted: (c) => c.contacts > 0 };
  const key = pick[show] ? show : 'all', needle = q.toLowerCase();
  const list = r.customers.filter(pick[key]).filter((c) => !needle || `${c.name} ${c.city ?? ''} ${c.igHandle ?? ''}`.toLowerCase().includes(needle));
  // 50 a page: a brand has thousands of customers. Filter, search and page stay on every link.
  const PER = 50, pages = Math.max(1, Math.ceil(list.length / PER)), pg = Math.min(Math.max(1, page), pages);
  const at = (n, extra = {}) => link({ view: 'customers', show: key === 'all' ? null : key, q: q || null, page: n > 1 ? n : null, ...extra });
  const pager = pages > 1 ? `<nav class="pager" aria-label="Pages">${pg > 1 ? `<a href="${at(pg - 1)}">Previous</a>` : '<span></span>'}<span class="small">Page ${pg} of ${pages}</span>${pg < pages ? `<a href="${at(pg + 1)}">Next</a>` : '<span></span>'}</nav>` : '';
  const rows = list.slice((pg - 1) * PER, pg * PER).map((c) => `<tr class="${c.ref === open ? 'on' : ''}">
<td><a class="row" href="${at(pg, { c: c.ref })}#detail">${esc(c.name)}</a><div class="small">${esc(c.city ?? '')}${c.igHandle ? ` · @${esc(c.igHandle)}` : ''}</div></td>
<td>${c.channels.map((x) => `<span class="tag">${esc(x)}</span>`).join('')}</td>
<td class="n">${c.orders}<div class="small">${money(c.spend)}</div></td>
<td class="n">${c.returned || '<span class="small">0</span>'}</td>
<td class="n">${c.contacts || '<span class="small">0</span>'}</td>
<td class="n small">${day(c.lastAt)}</td></tr>`).join('');
  const sel = r.customers.find((c) => c.ref === open);
  const bar = toolbar({ chips: filters.map(([k, l]) => [k, l, link({ view: 'customers', show: k === 'all' ? null : k, q: q || null })]), on: key, search: { name: 'q', value: q, placeholder: 'Search customers', hidden: { view: 'customers', show: key === 'all' ? null : key, range: RANGE === '12m' ? null : RANGE } }, count: `${list.length.toLocaleString('en-US')} customers` });
  return `${bar}${sel ? customerDetail(sel) : ''}
<div class="card scroll"><table><thead><tr><th>Customer</th><th>Seen in</th><th class="n">Orders</th><th class="n">Returns</th><th class="n">Tickets and DMs</th><th class="n">Last seen</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="small">No customers match.</td></tr>'}</tbody></table></div>${pager}`;
}

function customerDetail(c) {
  const sizes = Object.entries(c.sizes).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(' / ') : v}`).join(' · ');
  const facts = c.facts.map((f) => `<li><span class="kind">${esc(f.type)}</span>${esc(f.note)}<div class="small">${esc(f.channel)}, ${day(f.at)}</div></li>`).join('');
  const tl = c.timeline.map((e) => `<li><span class="kind ${e.kind}">${esc(e.kind === 'link' ? 'DM link' : e.kind)}</span>${esc(e.text)}${e.amount != null ? ` · ${money(e.amount)}` : ''}<div class="small">${day(e.at)}${e.by ? ` · ${e.by === 'ai' ? 'answered by AI' : 'AI, then a person'}` : ''}</div></li>`).join('');
  return `<div class="card detail" id="detail"><div class="dhead"><div><span class="eyebrow">${esc(c.channels.join(' · '))}</span><h2>${esc(c.name)}</h2></div><a class="close" href="${link({ view: 'customers' })}">Close</a></div>
<div class="three">
<div class="mini"><h3>Sizes</h3><p>${esc(sizes || 'None on file')}</p></div>
<div class="mini"><h3>Sales</h3><div class="big">${money(c.spend)}</div><p class="small">${c.orders} orders, ${c.returned} returned</p></div>
<div class="mini"><h3>Reach</h3><p class="small">${c.igHandle ? `Instagram @${esc(c.igHandle)}` : 'No Instagram link'}<br>${c.klaviyo ? 'Subscribed in Klaviyo' : 'Not subscribed'}</p></div>
</div>
<div class="two">
<div><h3>Timeline</h3><ul class="plain">${tl || '<li class="small">Nothing yet.</li>'}</ul></div>
<div><h3>What they told us</h3>${facts ? `<ul class="plain">${facts}</ul>` : '<p class="small">Nothing saved yet.</p>'}</div>
</div></div>`;
}

const CSS = `
:root{--bg:#f3f0eb;--paper:#faf7f1;--surface:#fff;--sand:#efe5d0;--ink:#122023;--ink2:#2a3639;--muted:#5d6769;--faint:#8a9294;--line:#e2ddd3;
--accent:#fb5646;--sky:#2e79d8;--good:#1f7a4d;--good-soft:#e0f0e6;--warn:#9a6200;--warn-soft:#fbefd6;--bad:#c2382b;--bad-soft:#fbe3df;
--display:"Instrument Serif","Iowan Old Style",Georgia,serif;--sans:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--mono:"Geist Mono",ui-monospace,SFMono-Regular,Menlo,monospace;color-scheme:light}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 var(--sans);font-variant-numeric:tabular-nums}
a{color:inherit}a:focus-visible,.hit:focus-visible,summary:focus-visible{outline:2px solid var(--sky);outline-offset:2px}
.eyebrow,.tl,.team,th{font-family:var(--mono);font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.summary{font-size:17px;line-height:1.5;margin:0 0 18px;max-width:80ch;color:var(--ink2)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}
.tile{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:3px;min-width:0}
.tv{font-family:var(--display);font-size:36px;line-height:1.05}
.ts{color:var(--muted);font-size:12px}
.spark{margin-top:6px;max-width:100%}
section{margin-top:34px}
.sec-head{margin-bottom:14px}
h2{font-family:var(--display);font-weight:400;font-size:28px;line-height:1.1;margin:0}
.sec-head p{margin:4px 0 0;color:var(--muted)}
h3{font-size:14px;font-weight:600;margin:0 0 6px}
.ins-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:12px}
.ins{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px 18px;display:flex;flex-direction:column;gap:6px;min-width:0}
.ins-top{display:flex;justify-content:space-between;align-items:center}
.rank{font-family:var(--mono);font-size:11px;color:var(--faint)}
.ins-val{font-family:var(--display);font-size:34px;line-height:1.05}
.ins-val small{font-family:var(--sans);font-size:12px;color:var(--muted);margin-left:8px}
.ins h3{font-size:15px;margin:2px 0 0}
.ins p{margin:0;color:var(--ink2)}
.act{margin-top:auto;padding-top:8px;display:inline-flex;gap:6px;align-items:center;font-weight:600;text-decoration:none;color:var(--ink)}
.act:hover{color:var(--sky)}
.charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.chart{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px 18px;min-width:0}
.chart.wide{margin-top:12px}
.ch-head p{margin:0 0 10px;color:var(--muted);font-size:13px}
.legend{list-style:none;margin:0 0 6px;padding:0;display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:var(--ink2)}
.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}
.plot{width:100%;height:auto;display:block;overflow:visible}
.ax{font-family:var(--mono);font-size:10px;fill:var(--muted)}
.col:hover path,.col:hover rect:not(.hit),.col:focus-within path,.col:focus-within rect:not(.hit){filter:brightness(1.12)}
.hit{cursor:crosshair}
details.tbl{margin-top:8px}details.tbl summary{cursor:pointer;color:var(--muted);font-size:12px}
.hbars{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:10px}
.hbars li{display:grid;grid-template-columns:minmax(110px,22%) minmax(0,1fr) 70px;gap:12px;align-items:center}
.hl small{display:block;color:var(--muted);font-size:11px}
.ht{height:14px}.hb{display:block;height:14px;border-radius:0 4px 4px 0;background:var(--sky)}
.hv{text-align:right;font-weight:600}
.split{position:relative;display:flex;gap:2px;height:14px}.split span{display:block;height:14px}.split span:first-child{border-radius:4px 0 0 4px}.split span:last-child{border-radius:0 4px 4px 0}
.split i{position:absolute;top:-4px;bottom:-4px;width:2px;background:var(--ink);transform:translateX(-1px)}
.tiles.small4{grid-template-columns:repeat(auto-fit,minmax(200px,1fr))}
.stars{color:#c9762f;letter-spacing:1px;margin-right:8px}.stars span{color:#e2ddd3}
.rv-top{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:baseline}.rv-top a{font-weight:500}
ul.rv p{margin:4px 0 0}.reply{color:var(--ink2);font-size:13px}
.kind.review{background:#f6ead9;color:#9a5a1c}
#tip{position:fixed;z-index:10;pointer-events:none;background:var(--ink);color:var(--paper);border-radius:8px;padding:8px 10px;font-size:12px;min-width:170px;box-shadow:0 6px 20px rgba(0,0,0,.18)}
#tip .tt{font-weight:600;margin-bottom:4px}
#tip .tr{display:flex;align-items:center;gap:12px;justify-content:space-between}
#tip .tr span{display:flex;align-items:center;gap:6px;color:#c9d0d1}
#tip .tr i{display:inline-block;width:12px;height:2px;border-radius:1px}
#tip .tr b{font-weight:600}
#tip .tot{border-top:1px solid #3a4649;margin-top:4px;padding-top:4px;color:#c9d0d1}
.card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:6px 14px;min-width:0}
.scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{padding:9px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
tbody tr:last-child td{border-bottom:0}
th{font-weight:500;white-space:nowrap}
td.n,th.n{text-align:right;white-space:nowrap}
tbody tr:hover{background:var(--paper)}tr.on{background:var(--paper)}
td a.row{text-decoration:none;font-weight:500}td a.row:hover{text-decoration:underline}
.small{color:var(--muted);font-size:12px}
.mono-s{font-family:var(--mono);font-size:12px}
.pager{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:12px}.pager a{font-weight:600;text-decoration:none;padding:6px 12px;border:1px solid var(--line);border-radius:999px;background:var(--surface)}.pager a:hover{border-color:var(--ink2)}
.mini p{margin:6px 0 0}
.sig{display:inline-block;padding:2px 8px;border-radius:6px;font-size:12px;line-height:1.4}
.sig.bad{background:var(--bad-soft);color:var(--bad)}.sig.warn{background:var(--warn-soft);color:var(--warn)}.sig.good{background:var(--good-soft);color:var(--good)}
.tag{display:inline-block;padding:1px 7px;border-radius:999px;background:var(--sand);color:var(--ink2);margin:0 4px 4px 0;font-family:var(--mono);font-size:10px;letter-spacing:.04em;text-transform:uppercase}
.detail{padding:18px 20px;margin-bottom:14px;border-color:var(--ink)}
.dhead{display:flex;justify-content:space-between;gap:12px;align-items:baseline}
.close{font-size:13px;color:var(--muted)}
.three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:12px}
.two{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:24px;margin-top:16px}
.mini{border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.big{font-family:var(--display);font-size:30px;line-height:1.1}
ul.plain{list-style:none;margin:0;padding:0}ul.plain li{padding:8px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}ul.plain li:last-child{border-bottom:0}
.kind{font-family:var(--mono);font-size:10px;letter-spacing:.06em;text-transform:uppercase;padding:1px 6px;border-radius:4px;background:var(--sand);margin-right:6px}
.kind.order{background:var(--good-soft);color:var(--good)}.kind.return{background:var(--bad-soft);color:var(--bad)}.kind.dm,.kind.link{background:#e4edf9;color:var(--sky)}.kind.ticket{background:var(--warn-soft);color:var(--warn)}
@media (max-width:980px){.charts{grid-template-columns:minmax(0,1fr)}}
@media (max-width:820px){
.three,.two{grid-template-columns:minmax(0,1fr)}
.ins-grid{grid-template-columns:minmax(0,1fr)}
.hbars li{grid-template-columns:90px minmax(0,1fr) 56px}
}`;

// One tooltip for every chart: every series for the hovered or focused period. Built with textContent, never innerHTML.
const JS = `
(function(){
  var tip=document.getElementById('tip');
  function show(el,x,y){
    var rows=[];try{rows=JSON.parse(el.getAttribute('data-rows')||'[]');}catch(e){}
    tip.textContent='';
    var t=document.createElement('div');t.className='tt';t.textContent=el.getAttribute('data-title');tip.appendChild(t);
    rows.forEach(function(r){var row=document.createElement('div');row.className='tr';var s=document.createElement('span');var i=document.createElement('i');i.style.background=r[2];s.appendChild(i);s.appendChild(document.createTextNode(r[0]));var b=document.createElement('b');b.textContent=r[1];row.appendChild(s);row.appendChild(b);tip.appendChild(row);});
    var tot=el.getAttribute('data-total');if(tot){var d=document.createElement('div');d.className='tot';d.textContent=tot;tip.appendChild(d);}
    tip.hidden=false;
    var w=tip.offsetWidth,h=tip.offsetHeight;
    tip.style.left=Math.min(window.innerWidth-w-8,Math.max(8,x+14))+'px';
    tip.style.top=Math.max(8,y-h-12)+'px';
  }
  function hide(){tip.hidden=true;}
  document.querySelectorAll('.hit').forEach(function(el){
    el.addEventListener('pointermove',function(e){show(el,e.clientX,e.clientY);});
    el.addEventListener('pointerleave',hide);
    el.addEventListener('focus',function(){var r=el.getBoundingClientRect();show(el,r.left+r.width/2,r.top+20);});
    el.addEventListener('blur',hide);
  });
})();`;

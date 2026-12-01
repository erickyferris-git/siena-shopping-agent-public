// The Siena Record tour: the same dark step panel as the store's demo panel (widget/siena-demo.js), bottom left, on
// every page of the record and its agents. It walks through what connecting social, sales and support teaches a brand,
// one step per finding: each step opens its page (view, filter, product or customer), scrolls to the part that shows
// it and rings it. The words come from the record's own numbers (buildTour), so they stay true to the data.
// Start: the header's Tour button or ?tour=start; ?tour=<step id> opens a step; the panel's close button ends it.
// State: localStorage sienatour_on / sienatour_step / sienatour_min (per browser, wrapped in try/catch).
import { pageHref } from './record-shell.mjs';

const n0 = (n) => Math.round(n ?? 0).toLocaleString('en-US');
const money = (n) => `$${Math.round(n ?? 0).toLocaleString('en-US')}`;
const pct = (x) => `${Math.round((x ?? 0) * 100)}%`;
const lc = (t) => t.charAt(0).toLowerCase() + t.slice(1);

// r: the 12-month record (agent/record.mjs). shopping: the Shopping Agent report for Black Friday (agent/metrics.mjs),
// optional. Every step: id, do (what to look at), see (what it teaches), href (where it opens), target (what it rings),
// ask (a question the step can send to Ask Siena).
export function buildTour(r, shopping = null) {
  const o = r.overview, k = o.kpis, s = r.agents.support, so = r.agents.social;
  const find = (re) => o.insights.find((i) => re.test(i.title));
  const season = find(/four-season/i), polo = find(/XL and XXL/i), soldOut = find(/sizes you didn't have/i), fit = find(/^Fit causes/i), reach = find(/channels spend/i);
  const fitProduct = r.products.find((p) => p.returns.reasons.some((x) => x.fit) && !p.fitNote && p.reviewFit.small) ?? r.products.find((p) => p.returns.reasons.some((x) => x.fit));
  const waitProduct = [...r.products].sort((a, b) => b.wanted.waitlist - a.wanted.waitlist)[0];
  const maya = r.customers.find((c) => c.ref === 'maya') ?? r.customers[0];
  const top4 = o.byReach?.at(-1), one = o.byReach?.[0];
  const bfAct = shopping?.attention?.items?.filter((i) => i.level === 'act') ?? [];
  const bfChats = shopping?.funnel?.steps?.[0]?.sessions;
  const href = (page, extra = {}) => pageHref(page, extra);

  const acts = [
    { id: 'record', title: 'One record', steps: [
      { id: 'headline', do: 'Start on the Overview. Every number here joins Shopify, support, Instagram DMs, reviews and the Shopping Agent for one brand.', see: `${money(k.revenue)} in sales over 12 months, ${pct(k.repeatRate)} of buyers came back, and AI resolved ${pct(k.aiRate)} of support. No single tool the brand uses today shows all three.`, href: href('overview'), target: '.tiles' },
      { id: 'act-on', do: 'Scroll to What to act on. Each finding is ranked by the sales it touches, with an owner and a next step.', see: `${o.insights.length} findings this year. The top one is worth ${money(o.insights[0]?.value)}. Each names who owns it and links to the products and customers behind it.`, href: href('overview'), target: '#act' },
    ] },
    { id: 'sales', title: 'Sales: when and where it sells', steps: [
      season && { id: 'seasons', do: 'Open Where it sells. Shipping states split the year into warm and four-season markets.', see: `${season.title}. ${season.body.split('. ')[0]}. Launching spring styles in March for those states touches ${money(season.value)}.`, href: href('overview'), target: '#where' },
      polo && { id: 'sizes', do: 'Look at the polo size curve in the same section.', see: `${polo.title}. ${polo.body.split('. ').slice(-1)[0]} Polos in those sizes brought ${money(polo.value)}.`, href: href('overview'), target: '#where' },
      soldOut && waitProduct && { id: 'sold-out', do: `Open ${waitProduct.title}: the chat logs every shopper who asked for a size that was sold out.`, see: `${soldOut.title}. ${waitProduct.wanted.waitlist} asked for this one alone, and Shopify only ever sees the sale that didn't happen.`, href: `${href('products', { p: waitProduct.handle })}#detail`, target: '#detail' },
    ].filter(Boolean) },
    { id: 'support', title: 'Support teaches product', steps: [
      { id: 'support-agent', do: 'Open the Support Agent. Tickets, DMs and review replies sit in the same record as the orders they are about.', see: `${n0(s.contacts)} contacts, ${pct(s.aiRate)} resolved by AI. ${n0(s.toPerson)} went to a person, with the customer's history in hand.`, href: href('support'), target: '.tiles' },
      fit && { id: 'fit', do: 'Filter Products to Returned or ticketed. Returns, tickets and reviews line up on the same products.', see: `${fit.title}. ${fit.body.split('. ').slice(-1)[0]}`, href: href('products', { show: 'fails' }), target: '.card.scroll' },
      fitProduct && { id: 'fit-product', do: `Open ${fitProduct.title}. Its return reason, its reviews and its fit note, or the lack of one, sit on one page.`, see: `Returned for fit${fitProduct.reviewFit.small ? `, ${fitProduct.reviewFit.small} review${fitProduct.reviewFit.small > 1 ? 's say' : ' says'} it runs small` : ''}, and ${fitProduct.fitNote ? 'its fit note isn\'t stopping it' : 'there is no fit note on the page'}. Support sees the complaint; the record turns it into a product fix.`, href: `${href('products', { p: fitProduct.handle })}#detail`, target: '#detail' },
    ].filter(Boolean) },
    { id: 'social', title: 'Social teaches sales and identity', steps: [
      { id: 'dm-links', do: 'Open the Social Agent. Product links sent in Instagram DMs carry a token that ties the order back to the DM.', see: `${n0(so.ordered)} of ${n0(so.links.length)} DM links ended in an order, ${money(so.dmRevenue)} that Ads Manager never sees.`, href: href('social'), target: '#links' },
      { id: 'identity', do: 'Look at how Instagram accounts got tied to customers.', see: `${n0(so.linked)} of ${n0(so.igAccounts)} accounts that messaged the brand are now known customers: ${so.byMethod.map((m) => `${lc(m.name)} (${m.n})`).join(', ')}. Shopify and Klaviyo can't make this link.`, href: href('social'), target: '#identity' },
      reach && top4 && one && { id: 'reach', do: 'Filter Customers to Known in 3+ channels.', see: `${top4.customers} customers known in 4 or more channels average ${money(top4.avgSpend)}, ${(top4.avgSpend / Math.max(1, one.avgSpend)).toFixed(1)}× the ${money(one.avgSpend)} of buyers seen only in Shopify. Each channel Siena links adds to what the agents know.`, href: href('customers', { show: 'multi' }), target: '.card.scroll' },
      maya && { id: 'maya', do: `Open ${maya.name}. One profile across ${maya.channels.join(', ')}.`, see: `${maya.orders} orders, ${money(maya.spend)}, her sizes, her DMs and her reviews in one timeline. That's what lets any agent answer her like it knows her.`, href: `${href('customers', { c: maya.ref })}#detail`, target: '#detail' },
    ].filter(Boolean) },
    { id: 'agents', title: 'The agents learn from each other', steps: [
      { id: 'pre-sale', do: 'Back on the Support Agent, read What to act on.', see: `${s.topics.find((t) => t.topic === 'product_question')?.n ?? 0} support contacts were shoppers asking before they bought: the same questions the Shopping Agent answers on the store, with their size and history.`, href: href('support'), target: '#act' },
      { id: 'shopping', do: 'Open the Shopping Agent on Black Friday.', see: bfAct.length ? `${bfChats ?? 'The'} chats today. First to act on, owned by the ${bfAct[0].owner}: "${bfAct[0].finding}"` : 'What shoppers asked the agent today, and what to change next.', href: href('shopping', { range: 'bf' }), target: '#attention' },
      bfAct[1] && { id: 'bf-questions', do: 'Read the rest of What to act on.', see: `${bfAct.slice(1).map((i) => i.finding).join(' ')} Each one has an owner and a next step.`, href: href('shopping', { range: 'bf' }), target: '#attention' },
    ].filter(Boolean) },
    { id: 'ask', title: 'Ask Siena', steps: [
      { id: 'ask-siena', do: 'Ask Siena about anything in the record. Try the question below, or type your own.', see: 'It answers from the joined data for the dates you picked, with links to the products, customers and pages behind the answer.', href: href('overview'), target: '[data-ask-open]', ask: 'What should we fix first, and what is it worth?' },
    ] },
  ];
  acts.forEach((a, i) => { a.num = `Part ${i + 1}`; });
  return { acts: acts.filter((a) => a.steps.length) };
}

// The panel's data and script, for the end of <body>. JSON goes in a script tag with "<" escaped.
export function tourPanel(tour) {
  if (!tour?.acts?.length) return '';
  return `<script type="application/json" id="tour-data">${JSON.stringify(tour).replace(/</g, '\\u003c')}</script><script>${TOUR_JS}</script>`;
}

export const TOUR_CSS = `
.tour-btn{display:inline-flex;gap:8px;align-items:center;font:inherit;font-weight:600;padding:9px 14px;border-radius:999px;border:1px solid var(--line);background:var(--surface);color:var(--ink);cursor:pointer;white-space:nowrap}
.tour-btn:hover{border-color:var(--ink2)}
.bar-actions{display:flex;gap:8px;align-items:center}
.tour-ring{outline:3px solid #2e79d8;outline-offset:6px;border-radius:12px;animation:tour-pulse 1.6s ease-out 2}
@keyframes tour-pulse{0%{outline-color:rgba(46,121,216,1)}50%{outline-color:rgba(46,121,216,.35)}100%{outline-color:rgba(46,121,216,1)}}
#siena-tour{position:fixed;left:16px;bottom:16px;z-index:15;width:360px;max-width:calc(100vw - 32px);font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#f4f4f5;-webkit-font-smoothing:antialiased}
#siena-tour *{box-sizing:border-box;margin:0}
#siena-tour .sd-box{background:rgba(24,24,27,.95);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,.1);border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.35);overflow:hidden}
#siena-tour .sd-anim{animation:sd-in .35s cubic-bezier(.2,.8,.2,1) both}
@keyframes sd-in{from{opacity:0;transform:translateY(10px)}}
#siena-tour .sd-top{display:flex;align-items:center;gap:6px;padding:10px 10px 0}
#siena-tour select{flex:1;min-width:0;appearance:none;-webkit-appearance:none;background:#27272a url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2710%27 height=%276%27%3E%3Cpath d=%27M1 1l4 4 4-4%27 fill=%27none%27 stroke=%27%23a1a1aa%27 stroke-width=%271.5%27/%3E%3C/svg%3E") no-repeat right 10px center;color:#f4f4f5;border:1px solid rgba(255,255,255,.12);border-radius:9px;padding:7px 26px 7px 10px;font-family:inherit;font-size:13px;font-weight:600;line-height:1.2;cursor:pointer}
#siena-tour button{font:inherit;color:inherit;cursor:pointer;border:0;background:none}
#siena-tour .sd-ic{width:30px;height:30px;flex:none;border-radius:8px;display:grid;place-items:center;color:#a1a1aa}
#siena-tour .sd-ic:hover{background:rgba(255,255,255,.08);color:#fff}
#siena-tour .sd-body{padding:10px 14px 12px}
#siena-tour .sd-act{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#a1a1aa;margin-bottom:6px}
#siena-tour .sd-do{font-size:14px;font-weight:600;color:#fff}
#siena-tour .sd-see{margin-top:8px;color:#d4d4d8}
#siena-tour .sd-see b{display:block;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#a1a1aa;font-weight:600;margin-bottom:2px}
#siena-tour .sd-foot{display:flex;align-items:center;gap:8px;padding:0 10px 10px;flex-wrap:wrap}
#siena-tour .sd-btn{height:34px;padding:0 14px;border-radius:9px;background:#27272a;border:1px solid rgba(255,255,255,.12);font-weight:600}
#siena-tour .sd-btn:hover{background:#3f3f46}
#siena-tour .sd-btn:disabled{opacity:.35;cursor:default}
#siena-tour .sd-next{margin-left:auto;background:#fff;color:#18181b;border-color:#fff}
#siena-tour .sd-next:hover{background:#e4e4e7}
#siena-tour .sd-link{display:inline-flex;align-items:center;height:34px;padding:0 12px;border-radius:9px;color:#93c5fd;font-weight:600;text-decoration:none}
#siena-tour .sd-link:hover{background:rgba(147,197,253,.12)}
#siena-tour .sd-pill{display:flex;align-items:center;gap:8px;height:38px;padding:0 14px;border-radius:19px;background:rgba(24,24,27,.95);border:1px solid rgba(255,255,255,.1);box-shadow:0 8px 24px rgba(0,0,0,.3);font-weight:600;color:#f4f4f5}
#siena-tour .sd-dot{width:8px;height:8px;border-radius:50%;background:#22c55e}
@media (prefers-reduced-motion:reduce){#siena-tour .sd-anim,.tour-ring{animation:none}}
@media (max-width:820px){.tour-btn span{display:none}.tour-btn{padding:10px}}`;

// The panel. Text only through textContent; links only from the tour data the server rendered.
const TOUR_JS = `
(function(){
  var data; try { data = JSON.parse(document.getElementById('tour-data').textContent); } catch (e) { return; }
  var ls = { get: function(k){ try { return localStorage.getItem(k); } catch (e) { return null; } }, set: function(k, v){ try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} } };
  var flat = []; data.acts.forEach(function(a){ a.steps.forEach(function(s, i){ flat.push({ act: a, step: s, i: i }); }); });
  if (!flat.length) return;
  var qs = new URLSearchParams(location.search), q = qs.get('tour');
  var idx = function(id){ return flat.findIndex(function(f){ return f.step.id === id; }); };
  // Where a step lives, without its hash or the tour param, so two steps on the same page don't reload it.
  var place = function(href){ var u = new URL(href, location.origin); u.hash = ''; u.searchParams.delete('tour'); u.searchParams.sort(); return u.pathname + u.search; };
  var here = function(){ var u = new URL(location.href); u.hash = ''; u.searchParams.delete('tour'); u.searchParams.sort(); return u.pathname + u.search; };
  var withTour = function(href, id){ var u = new URL(href, location.origin); u.searchParams.set('tour', id); return u.pathname + u.search + u.hash; };
  function start(){ ls.set('sienatour_on', '1'); ls.set('sienatour_min', '0'); location.href = withTour(flat[0].step.href, flat[0].step.id); }
  document.querySelectorAll('[data-tour-start]').forEach(function(b){ b.addEventListener('click', start); });
  if (q === 'start') { start(); return; }
  if (q && idx(q) >= 0) { ls.set('sienatour_on', '1'); ls.set('sienatour_step', q); }
  if (ls.get('sienatour_on') !== '1') return;
  var cur = Math.max(0, idx(ls.get('sienatour_step')));
  var small = window.matchMedia && matchMedia('(max-width: 600px)').matches;
  var minimized = ls.get('sienatour_min') != null ? ls.get('sienatour_min') === '1' : small;
  var root = document.createElement('div'); root.id = 'siena-tour'; root.setAttribute('role', 'region'); root.setAttribute('aria-label', 'Agent of Record tour'); document.body.appendChild(root);
  function el(tag, cls, text){ var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  var ICON = { min: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 12h14"/></svg>', close: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>' };
  var ringed = null;
  function ring(){
    if (ringed) ringed.classList.remove('tour-ring');
    var s = flat[cur].step; if (minimized || place(s.href) !== here() || !s.target) return;
    var t = null; try { t = document.querySelector(s.target); } catch (e) {}
    if (!t) return;
    t.classList.add('tour-ring'); ringed = t;
    t.scrollIntoView({ behavior: 'smooth', block: t.offsetHeight > window.innerHeight * 0.7 ? 'start' : 'center' });
  }
  function go(n){
    if (n < 0 || n >= flat.length) return;
    cur = n; var s = flat[n].step; ls.set('sienatour_step', s.id);
    if (place(s.href) !== here()) { location.href = withTour(s.href, s.id); return; }
    try { history.replaceState(null, '', withTour(location.href, s.id)); } catch (e) {}
    draw(); ring();
  }
  var shown = null;
  function draw(){
    root.textContent = '';
    var f = flat[cur], a = f.act, s = f.step;
    var anim = shown !== (minimized ? 'pill' : 'box') ? ' sd-anim' : ''; shown = minimized ? 'pill' : 'box';
    if (minimized) {
      var pill = el('button', 'sd-pill' + anim); pill.type = 'button'; pill.setAttribute('aria-label', 'Show the tour');
      pill.appendChild(el('span', 'sd-dot')); pill.appendChild(el('span', null, a.num + ' · Step ' + (f.i + 1) + ' of ' + a.steps.length));
      pill.addEventListener('click', function(){ minimized = false; ls.set('sienatour_min', '0'); draw(); ring(); });
      root.appendChild(pill); return;
    }
    var box = el('div', 'sd-box' + anim), top = el('div', 'sd-top');
    var sel = el('select'); sel.setAttribute('aria-label', 'Tour step');
    data.acts.forEach(function(act){ var g = document.createElement('optgroup'); g.label = act.num + ' · ' + act.title;
      act.steps.forEach(function(st, i){ var o = el('option', null, act.num.replace('Part ', '') + '.' + (i + 1) + '  ' + st.do.slice(0, 56) + (st.do.length > 56 ? '…' : '')); o.value = String(idx(st.id)); g.appendChild(o); });
      sel.appendChild(g); });
    sel.value = String(cur); sel.addEventListener('change', function(){ go(Number(sel.value)); });
    top.appendChild(sel);
    var min = el('button', 'sd-ic'); min.type = 'button'; min.innerHTML = ICON.min; min.title = 'Minimize'; min.setAttribute('aria-label', 'Minimize');
    min.addEventListener('click', function(){ minimized = true; ls.set('sienatour_min', '1'); if (ringed) ringed.classList.remove('tour-ring'); draw(); });
    var x = el('button', 'sd-ic'); x.type = 'button'; x.innerHTML = ICON.close; x.title = 'End the tour'; x.setAttribute('aria-label', 'End the tour');
    x.addEventListener('click', function(){ ls.set('sienatour_on', null); ls.set('sienatour_step', null); if (ringed) ringed.classList.remove('tour-ring'); root.remove(); });
    top.appendChild(min); top.appendChild(x); box.appendChild(top);
    var body = el('div', 'sd-body');
    body.appendChild(el('p', 'sd-act', a.num + ' · ' + a.title + ' · Step ' + (f.i + 1) + ' of ' + a.steps.length));
    body.appendChild(el('p', 'sd-do', s.do));
    if (s.see) { var see = el('p', 'sd-see'); see.appendChild(el('b', null, 'What it shows')); see.appendChild(document.createTextNode(s.see)); body.appendChild(see); }
    if (s.ask) { var aq = el('p', 'sd-see'); aq.appendChild(el('b', null, 'Try asking')); aq.appendChild(document.createTextNode('“' + s.ask + '”')); body.appendChild(aq); }
    box.appendChild(body);
    var foot = el('div', 'sd-foot');
    var back = el('button', 'sd-btn', 'Back'); back.type = 'button'; back.disabled = cur === 0; back.addEventListener('click', function(){ go(cur - 1); });
    foot.appendChild(back);
    if (place(s.href) !== here()) { var ln = el('a', 'sd-link', 'Go to this step'); ln.href = withTour(s.href, s.id); foot.appendChild(ln); }
    else if (s.ask && window.sienaAsk) { var ab = el('button', 'sd-link', 'Ask Siena this'); ab.type = 'button'; ab.addEventListener('click', function(){ window.sienaAsk(s.ask); }); foot.appendChild(ab); }
    var last = cur === flat.length - 1, nextAct = !last && flat[cur + 1].act !== a;
    var next = el('button', 'sd-btn sd-next', last ? 'Done' : nextAct ? 'Start ' + flat[cur + 1].act.num : 'Next'); next.type = 'button';
    next.addEventListener('click', function(){ if (last) { ls.set('sienatour_on', null); ls.set('sienatour_step', null); if (ringed) ringed.classList.remove('tour-ring'); root.remove(); } else go(cur + 1); });
    foot.appendChild(next); box.appendChild(foot); root.appendChild(box);
  }
  root.addEventListener('keydown', function(e){ if (e.target.tagName === 'SELECT') return; if (e.key === 'ArrowRight') go(cur + 1); if (e.key === 'ArrowLeft') go(cur - 1); });
  draw();
  if (document.readyState === 'complete') setTimeout(ring, 150); else window.addEventListener('load', function(){ setTimeout(ring, 150); });
})();`;

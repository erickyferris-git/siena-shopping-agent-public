// The app shell every page of Siena Record shares: the record (Overview, Products, Customers) and its agents (Shopping,
// Support, Social). One sidebar, one header bar with the same filters in the same place, and the Ask Siena panel.
// Used by agent/record-page.mjs (/record/demo) and agent/metrics-page.mjs (/report/demo, /admin/metrics), so the two
// can't drift apart. Server-rendered; the only script is the Ask Siena panel (ASK_JS), which builds every node with
// textContent and only follows links the server built.
import { RANGES, DEFAULT_RANGE } from './record.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const ICON = {
  overview: '<path d="M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-4H4zM14 8h6V4h-6z"/>',
  products: '<path d="M20 7 12 3 4 7v10l8 4 8-4zM4 7l8 4 8-4M12 11v10"/>',
  customers: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c.6-3.4 3-5.5 6-5.5s5.4 2.1 6 5.5M16 4.6a3.2 3.2 0 0 1 0 6.3M18 14.8c1.6.8 2.7 2.6 3 5.2"/>',
  shopping: '<path d="M4 5h16v11H8l-4 4z"/><path d="M8 10h8M8 13h5"/>',
  support: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><path d="M4 14h3v5H5a1 1 0 0 1-1-1zM20 14h-3v5h2a1 1 0 0 0 1-1z"/>',
  social: '<rect x="4" y="4" width="16" height="16" rx="5"/><circle cx="12" cy="12" r="3.5"/><path d="M16.5 7.5h.01"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.5 2.5M15.2 15.2l2.5 2.5M6.3 17.7l2.5-2.5M15.2 8.8l2.5-2.5"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  play: '<circle cx="12" cy="12" r="9"/><path d="m10 8.5 5 3.5-5 3.5z"/>',
};
export const icon = (k, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

// Where each page lives. The Shopping Agent report reads the same ?range= (agent/server.mjs maps it onto its chat logs).
export const PAGES = {
  overview: { name: 'Overview', path: '/record/demo', view: 'overview' },
  products: { name: 'Products', path: '/record/demo', view: 'products' },
  customers: { name: 'Customers', path: '/record/demo', view: 'customers' },
  shopping: { name: 'Shopping Agent', path: '/report/demo' },
  support: { name: 'Support Agent', path: '/record/demo', view: 'support' },
  social: { name: 'Social Agent', path: '/record/demo', view: 'social' },
};
export function pageHref(page, { range = DEFAULT_RANGE, ...extra } = {}) {
  const p = PAGES[page] ?? PAGES.overview;
  const q = new URLSearchParams(Object.entries({ view: p.view, ...extra, range: range === DEFAULT_RANGE ? null : range }).filter(([, v]) => v != null && v !== ''));
  const s = q.toString();
  return `${p.path}${s ? `?${s}` : ''}`;
}

export function sidebar(active, { range = DEFAULT_RANGE, foot = 'Sample workspace. Synthetic customers, orders, tickets and chats on a dev store.' } = {}) {
  const item = (k) => `<a href="${esc(pageHref(k, { range }))}" class="${active === k ? 'on' : ''}"${active === k ? ' aria-current="page"' : ''}>${icon(k)}<span>${PAGES[k].name}</span></a>`;
  return `<aside class="side">
  <a class="logo" href="${esc(pageHref('overview', { range }))}" aria-label="Siena Agent of Record"><span>Siena</span><b>Agent of Record</b></a>
  <div class="ws"><span class="av">BB</span><span><b>Bad Birdie</b><small>Shopify · Instagram · Klaviyo · Reviews</small></span></div>
  <nav class="nav" aria-label="Record">${['overview', 'products', 'customers'].map(item).join('')}<span class="navsep">Agents</span>${['shopping', 'support', 'social'].map(item).join('')}</nav>
  <p class="sidefoot">${esc(foot)}</p>
</aside>`;
}

// The header bar: title and one line on the left, Ask Siena on the right; the date range, its dates and when the data
// was updated underneath, the same on every page. rangeHref(key) builds the link for a range on this page.
// note: a short line after the dates (the sample-data badge, a message count). extra: more filter groups (Live / Demo).
export function headerBar({ title, sub, range = DEFAULT_RANGE, rangeHref, dates, note = '', extra = '' }) {
  const r = RANGES[range] ?? RANGES[DEFAULT_RANGE];
  const chips = Object.values(RANGES).map((x) => `<a href="${esc(rangeHref(x.key))}" class="${x.key === r.key ? 'on' : ''}"${x.key === r.key ? ' aria-current="true"' : ''}>${esc(x.name)}</a>`).join('');
  return `<header class="bar">
  <div class="bar-top"><div><h1>${esc(title)}</h1><p>${esc(sub)}</p></div>
    <div class="bar-actions"><button type="button" class="tour-btn" data-tour-start>${icon('play', 15)}<span>Tour</span></button><button type="button" class="ask-btn" data-ask-open aria-controls="ask" aria-expanded="false">${icon('spark', 15)}<span>Ask Siena</span></button></div></div>
  <div class="filterbar"><nav class="seg" aria-label="Date range">${chips}</nav>
    <span class="range">${icon('calendar', 15)}<span>${esc(dates ?? r.label)}</span></span>${extra}
    <span class="upd">Updated Nov 27, 2026, 2:00 pm ET</span><span class="badge-demo">Sample data</span>${note ? `<span class="upd">${esc(note)}</span>` : ''}</div>
</header>`;
}

// Chips and a search box under the header for filters that belong to one page (products, customers, support).
// chips: [[key, label, href]]; search: { name, value, hidden: {k: v} } submits a GET form to the same page.
export function toolbar({ chips = [], on, label = 'Filter', search = null, count = '' }) {
  const form = search ? `<form class="search" method="get" role="search">${Object.entries(search.hidden ?? {}).filter(([, v]) => v != null && v !== '').map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('')}${icon('search', 15)}<input type="search" name="${esc(search.name)}" value="${esc(search.value ?? '')}" placeholder="${esc(search.placeholder ?? 'Search')}" aria-label="${esc(search.placeholder ?? 'Search')}"></form>` : '';
  return `<div class="toolbar">${chips.length ? `<nav class="chips" aria-label="${esc(label)}">${chips.map(([k, l, href]) => `<a href="${esc(href)}" class="${on === k ? 'on' : ''}"${on === k ? ' aria-current="true"' : ''}>${esc(l)}</a>`).join('')}</nav>` : ''}${form}${count ? `<span class="small">${esc(count)}</span>` : ''}</div>`;
}

// The Ask Siena panel. Questions go to POST /record/ask with the page and range, and the answer comes back with links
// to the products, customers and pages it used. The conversation lives in the page only.
export function askPanel({ page, range = DEFAULT_RANGE, suggestions = [] }) {
  const r = RANGES[range] ?? RANGES[DEFAULT_RANGE];
  return `<aside id="ask" class="ask" hidden aria-label="Ask Siena" data-page="${esc(page)}" data-range="${esc(r.key)}">
  <div class="ask-head"><div><b>Ask Siena</b><span>Answers from this record, ${esc(r.label)}. Sample data.</span></div><button type="button" class="ask-x" data-ask-close aria-label="Close">${icon('close', 16)}</button></div>
  <div class="ask-log" role="log" aria-live="polite">
    <div class="ask-empty"><p>Ask about any product, customer, order, return, review, ticket, DM or chat in the record.</p>
    <div class="ask-sugg">${suggestions.map((s) => `<button type="button" data-ask-q="${esc(s)}">${esc(s)}</button>`).join('')}</div></div>
  </div>
  <form class="ask-form"><textarea name="q" rows="2" maxlength="500" required placeholder="Ask about sales, returns, customers, tickets…" aria-label="Your question"></textarea><button type="submit">Ask</button></form>
</aside>`;
}

export const SHELL_CSS = `
.app{display:grid;grid-template-columns:232px minmax(0,1fr);min-height:100vh}
.side{background:var(--paper);border-right:1px solid var(--line);padding:18px 14px;display:flex;flex-direction:column;gap:18px;position:sticky;top:0;height:100vh}
.logo{display:flex;flex-direction:column;gap:2px;text-decoration:none;padding:0 6px}
.logo b{font-family:var(--display);font-weight:400;font-size:26px;line-height:1.05;letter-spacing:-.01em}
.logo span,.navsep{font-family:var(--mono);font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.ws{display:flex;gap:10px;align-items:center;padding:10px;border:1px solid var(--line);border-radius:10px;background:var(--surface)}
.ws .av{width:30px;height:30px;border-radius:8px;background:var(--ink);color:var(--paper);display:grid;place-items:center;font-size:12px;font-weight:600;flex:none}
.ws b{display:block;font-size:13px}.ws small{color:var(--muted);font-size:11px}
.nav{display:flex;flex-direction:column;gap:2px}
.nav a{display:flex;gap:10px;align-items:center;padding:8px 10px;border-radius:8px;text-decoration:none;color:var(--ink2);font-weight:500}
.nav a:hover{background:var(--sand)}.nav a.on{background:var(--ink);color:var(--paper)}
.navsep{padding:14px 10px 4px}
.sidefoot{margin-top:auto;color:var(--faint);font-size:11px;padding:0 6px}
.main{min-width:0}
.bar{padding:24px 32px 14px;border-bottom:1px solid var(--line);background:var(--paper)}
.bar-top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}
.bar h1{font-family:var(--display);font-weight:400;font-size:38px;line-height:1;margin:0}
.bar p{margin:6px 0 0;color:var(--muted)}
.filterbar{display:flex;gap:10px 12px;align-items:center;flex-wrap:wrap;margin-top:16px}
.seg{display:flex;gap:2px;background:var(--sand);border-radius:999px;padding:3px;max-width:100%;overflow-x:auto}
.seg a{text-decoration:none;padding:4px 12px;border-radius:999px;color:var(--muted);font-weight:500;font-size:13px;white-space:nowrap}
.seg a:hover{color:var(--ink)}.seg a.on{background:var(--ink);color:var(--paper)}
.range{display:inline-flex;gap:8px;align-items:center;padding:5px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);font-weight:500;font-size:13px}
.upd{color:var(--muted);font-size:12px}
.badge-demo{font-family:var(--mono);font-size:10px;letter-spacing:.06em;text-transform:uppercase;padding:3px 8px;border-radius:999px;background:#f7f0c6;color:#8a7a12}
.content{padding:24px 32px 48px;max-width:1240px}
.toolbar{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:14px}
.chips{display:flex;gap:2px;background:var(--sand);border-radius:999px;padding:3px;max-width:100%;overflow-x:auto}
.chips a{text-decoration:none;padding:5px 14px;border-radius:999px;color:var(--muted);font-weight:500;font-size:13px;white-space:nowrap}
.chips a.on{background:var(--ink);color:var(--paper)}
.search{display:flex;align-items:center;gap:8px;padding:0 10px;border:1px solid var(--line);border-radius:999px;background:var(--surface);color:var(--muted);min-width:min(260px,100%)}
.search input{border:0;outline:0;background:transparent;font:inherit;padding:7px 0;color:var(--ink);width:100%}
.search:focus-within{outline:2px solid var(--sky,#2e79d8);outline-offset:1px}
.ask-btn{display:inline-flex;gap:8px;align-items:center;font:inherit;font-weight:600;padding:9px 16px;border-radius:999px;border:0;background:var(--ink);color:var(--paper);cursor:pointer;white-space:nowrap}
.ask-btn:hover{background:#26363a}
.ask{position:fixed;z-index:20;top:0;right:0;bottom:0;width:min(420px,100vw);background:var(--surface);border-left:1px solid var(--line);box-shadow:-12px 0 32px rgba(18,32,35,.12);display:flex;flex-direction:column}
.ask[hidden]{display:none}
.ask-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;padding:18px 18px 14px;border-bottom:1px solid var(--line);background:var(--paper)}
.ask-head b{display:block;font-family:var(--display);font-weight:400;font-size:26px;line-height:1.1}
.ask-head span{display:block;color:var(--muted);font-size:12px;margin-top:2px}
.ask-x{border:0;background:transparent;color:var(--muted);cursor:pointer;padding:6px;border-radius:8px}.ask-x:hover{background:var(--sand);color:var(--ink)}
.ask-log{flex:1;overflow-y:auto;padding:16px 18px;display:flex;flex-direction:column;gap:14px}
.ask-empty p{margin:0 0 12px;color:var(--ink2)}
.ask-sugg{display:flex;flex-direction:column;gap:6px}
.ask-sugg button{text-align:left;font:inherit;font-size:13px;padding:8px 12px;border:1px solid var(--line);border-radius:10px;background:var(--paper);color:var(--ink2);cursor:pointer}
.ask-sugg button:hover{border-color:var(--ink2)}
.ask-q{align-self:flex-end;max-width:88%;background:var(--ink);color:var(--paper);padding:8px 12px;border-radius:12px 12px 2px 12px;font-size:14px;overflow-wrap:anywhere}
.ask-a{max-width:100%;font-size:14px;color:var(--ink);overflow-wrap:anywhere}
.ask-a p{margin:0 0 8px}
.ask-a .refs{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}
.ask-a .refs a{font-size:12px;text-decoration:none;padding:3px 10px;border-radius:999px;background:var(--sand);color:var(--ink2)}
.ask-a .refs a:hover{background:var(--ink);color:var(--paper)}
.ask-a.err{color:var(--bad,#c2382b)}
.ask-wait{color:var(--muted);font-size:13px}
.ask-form{display:flex;gap:8px;padding:12px 18px 16px;border-top:1px solid var(--line);background:var(--paper)}
.ask-form textarea{flex:1;font:inherit;font-size:14px;resize:none;padding:9px 12px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--ink)}
.ask-form button{font:inherit;font-weight:600;padding:0 16px;border-radius:10px;border:0;background:var(--ink);color:var(--paper);cursor:pointer}
.ask-form button[disabled]{opacity:.5;cursor:wait}
@media (max-width:820px){
.app{grid-template-columns:minmax(0,1fr)}
.side{position:static;height:auto;flex-direction:row;flex-wrap:wrap;align-items:center;gap:10px;padding:12px 16px;border-right:0;border-bottom:1px solid var(--line)}
.ws,.sidefoot,.navsep{display:none}
.nav{flex-direction:row;overflow-x:auto;width:100%}
.nav a{padding:6px 10px;white-space:nowrap}
.bar{padding:18px 16px 12px}.content{padding:18px 16px 40px}
.bar h1{font-size:32px}
.ask-btn span{display:none}.ask-btn{padding:10px}
}`;

// Ask Siena: open/close, suggestions, send, render. Text only through textContent; links only from the server's refs,
// and only same-site paths. Keeps up to the last 3 exchanges as history for follow-up questions.
export const ASK_JS = `
(function(){
  var panel=document.getElementById('ask'); if(!panel) return;
  var log=panel.querySelector('.ask-log'), form=panel.querySelector('.ask-form'), box=form.querySelector('textarea'), btn=form.querySelector('button');
  var opener=null, history=[], busy=false;
  // The tour's last step sends a question through here.
  window.sienaAsk=function(q){ open(); box.value=q; send(); };
  function open(e){ opener=e&&e.currentTarget; panel.hidden=false; document.querySelectorAll('[data-ask-open]').forEach(function(b){b.setAttribute('aria-expanded','true');}); box.focus(); }
  function close(){ panel.hidden=true; document.querySelectorAll('[data-ask-open]').forEach(function(b){b.setAttribute('aria-expanded','false');}); if(opener) opener.focus(); }
  document.querySelectorAll('[data-ask-open]').forEach(function(b){ b.addEventListener('click', open); });
  panel.querySelector('[data-ask-close]').addEventListener('click', close);
  document.addEventListener('keydown', function(e){ if(e.key==='Escape' && !panel.hidden) close(); });
  panel.querySelectorAll('[data-ask-q]').forEach(function(b){ b.addEventListener('click', function(){ box.value=b.getAttribute('data-ask-q'); send(); }); });
  box.addEventListener('keydown', function(e){ if(e.key==='Enter' && !e.shiftKey){ e.preventDefault(); send(); } });
  form.addEventListener('submit', function(e){ e.preventDefault(); send(); });
  function add(cls, text){ var d=document.createElement('div'); d.className=cls; if(text!=null) d.textContent=text; log.appendChild(d); log.scrollTop=log.scrollHeight; return d; }
  function answer(data){
    var d=add('ask-a');
    String(data.answer||'').split(/\\n{2,}/).forEach(function(par){ var p=document.createElement('p'); p.textContent=par; d.appendChild(p); });
    var refs=(data.refs||[]).filter(function(r){ return r && typeof r.href==='string' && r.href.charAt(0)==='/' && r.href.charAt(1)!=='/'; });
    if(refs.length){ var w=document.createElement('div'); w.className='refs'; refs.forEach(function(r){ var a=document.createElement('a'); a.href=r.href; a.textContent=r.label; w.appendChild(a); }); d.appendChild(w); }
    log.scrollTop=log.scrollHeight;
  }
  function send(){
    var q=box.value.trim(); if(!q || busy) return;
    var empty=log.querySelector('.ask-empty'); if(empty) empty.remove();
    add('ask-q', q); box.value=''; busy=true; btn.disabled=true;
    var wait=add('ask-wait', 'Reading the record…');
    fetch('/record/ask', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ question:q, page: panel.getAttribute('data-page'), range: panel.getAttribute('data-range'), history: history.slice(-6) }) })
      .then(function(r){ return r.json().then(function(j){ return { ok:r.ok, j:j }; }); })
      .then(function(x){ wait.remove(); if(!x.ok){ add('ask-a err', x.j && x.j.message ? x.j.message : 'Siena could not answer that. Try again in a moment.'); return; } answer(x.j); history.push({ role:'user', content:q }, { role:'assistant', content:String(x.j.answer||'') }); })
      .catch(function(){ wait.remove(); add('ask-a err', 'Siena could not answer that. Check your connection and try again.'); })
      .then(function(){ busy=false; btn.disabled=false; box.focus(); });
  }
})();`;

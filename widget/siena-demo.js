// Demo panel: the demo guide's steps on the store itself, so the presenter can walk through them without the guide open.
// Loaded by widget/siena-chat.js only in demo mode (?siena_demo=1, remembered in this browser; ?siena_demo=0 or the
// panel's close button turns it off), and always on the simulated DM page (agent/links.mjs, data-force). Shoppers never
// see it.
//
// Steps come from GET /demo-steps (agent/demo-steps.mjs), which reads the guide itself. One dropdown lists every step by
// act; Back and Next step through them. Moving to another act (dropdown, or Next past an act's last step) resets the store
// tab and opens where that act starts, the same links as the guide's "Reset for testing"; the report and Product OS acts
// open in a new tab instead. Storage keys start with sienademo_, not siena_, so the reset leaves them alone.
(function () {
  var me = document.currentScript;
  if (!me || document.getElementById('siena-demo')) return;
  var HOST = (me.dataset.host || me.src.replace(/\/widget\/.*$/, '')).replace(/\/$/, '');
  var force = me.dataset.force === '1';
  var homeAct = me.dataset.act || null; // the DM page: show this act's steps if the stored step is from another
  var ls = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} },
  };
  var qs = new URLSearchParams(location.search);
  if (qs.get('siena_demo') === '0') { ls.set('sienademo_on', null); return; }
  if (qs.get('siena_demo') === '1') ls.set('sienademo_on', '1');
  if (!force && ls.get('sienademo_on') !== '1') return;

  var css = [
    '#siena-demo{position:fixed;left:16px;bottom:16px;z-index:2147483000;width:340px;max-width:calc(100vw - 96px);font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#f4f4f5;-webkit-font-smoothing:antialiased}',
    '#siena-demo *{box-sizing:border-box;margin:0}',
    '#siena-demo .sd-box{background:rgba(24,24,27,.94);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,.1);border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.35);overflow:hidden}',
    '#siena-demo .sd-anim{animation:sd-in .35s cubic-bezier(.2,.8,.2,1) both}',
    '@keyframes sd-in{from{opacity:0;transform:translateY(10px)}}',
    '#siena-demo .sd-top{display:flex;align-items:center;gap:6px;padding:10px 10px 0}',
    '#siena-demo select{flex:1;min-width:0;appearance:none;-webkit-appearance:none;background:#27272a url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2710%27 height=%276%27%3E%3Cpath d=%27M1 1l4 4 4-4%27 fill=%27none%27 stroke=%27%23a1a1aa%27 stroke-width=%271.5%27/%3E%3C/svg%3E") no-repeat right 10px center;color:#f4f4f5;border:1px solid rgba(255,255,255,.12);border-radius:9px;padding:7px 26px 7px 10px;font-family:inherit;font-size:13px;font-weight:600;line-height:1.2;cursor:pointer}',
    '#siena-demo button{font:inherit;color:inherit;cursor:pointer;border:0;background:none}',
    '#siena-demo .sd-ic{width:30px;height:30px;flex:none;border-radius:8px;display:grid;place-items:center;color:#a1a1aa}',
    '#siena-demo .sd-ic:hover{background:rgba(255,255,255,.08);color:#fff}',
    '#siena-demo .sd-body{padding:10px 14px 12px}',
    '#siena-demo .sd-act{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#a1a1aa;margin-bottom:6px}',
    '#siena-demo .sd-do{font-size:14px;font-weight:600;color:#fff}',
    '#siena-demo .sd-see{margin-top:8px;color:#d4d4d8}',
    '#siena-demo .sd-see b{display:block;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#a1a1aa;font-weight:600;margin-bottom:2px}',
    '#siena-demo .sd-foot{display:flex;align-items:center;gap:8px;padding:0 10px 10px}',
    '#siena-demo .sd-btn{height:34px;padding:0 14px;border-radius:9px;background:#27272a;border:1px solid rgba(255,255,255,.12);font-weight:600}',
    '#siena-demo .sd-btn:hover{background:#3f3f46}',
    '#siena-demo .sd-btn:disabled{opacity:.35;cursor:default}',
    '#siena-demo .sd-next{margin-left:auto;background:#fff;color:#18181b;border-color:#fff}',
    '#siena-demo .sd-next:hover{background:#e4e4e7}',
    '#siena-demo .sd-link{display:inline-flex;align-items:center;height:34px;padding:0 12px;border-radius:9px;color:#93c5fd;font-weight:600;text-decoration:none}',
    '#siena-demo .sd-link:hover{background:rgba(147,197,253,.12)}',
    '#siena-demo .sd-count{color:#71717a;font-size:12px;white-space:nowrap}',
    '#siena-demo .sd-pill{display:flex;align-items:center;gap:8px;height:38px;padding:0 14px;border-radius:19px;background:rgba(24,24,27,.94);border:1px solid rgba(255,255,255,.1);box-shadow:0 8px 24px rgba(0,0,0,.3);font-weight:600}',
    '#siena-demo .sd-dot{width:8px;height:8px;border-radius:50%;background:#22c55e}',
    '#siena-demo .sd-err{padding:12px 14px;color:#d4d4d8}',
    '@media (prefers-reduced-motion:reduce){#siena-demo .sd-anim{animation:none}}',
  ].join('\n');
  var style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
  var root = document.createElement('div'); root.id = 'siena-demo'; root.setAttribute('role', 'region'); root.setAttribute('aria-label', 'Demo steps');
  document.body.appendChild(root);

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  var ICON = {
    min: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 12h14"/></svg>',
    close: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  };

  var acts = [], flat = [], cur = 0;
  var small = window.matchMedia && matchMedia('(max-width: 600px)').matches;
  var minimized = ls.get('sienademo_min') != null ? ls.get('sienademo_min') === '1' : small;

  fetch(HOST + '/demo-steps').then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (d) {
    acts = d.acts || [];
    acts.forEach(function (a) { a.steps.forEach(function (s, i) { flat.push({ act: a, step: s, i: i }); }); });
    if (!flat.length) throw new Error('empty');
    var saved = ls.get('sienademo_step');
    var at = flat.findIndex(function (f) { return f.step.id === saved; });
    if (homeAct && (at < 0 || flat[at].act.id !== homeAct)) at = flat.findIndex(function (f) { return f.act.id === homeAct; });
    cur = Math.max(0, at);
    draw();
  }).catch(function () {
    root.innerHTML = '';
    var box = el('div', 'sd-box'); box.appendChild(el('div', 'sd-err', 'Demo steps unavailable. Check siena.ferrisworks.dev/health.'));
    root.appendChild(box);
  });

  // Go to step n. An act change opens where that act starts (store acts reset the tab first).
  function go(n, opening) {
    if (n < 0 || n >= flat.length) return;
    var from = flat[cur].act, to = flat[n].act;
    cur = n; ls.set('sienademo_step', flat[n].step.id);
    if (opening && to !== from && to.start) {
      if (to.external) window.open(to.start, '_blank', 'noopener');
      else { location.href = to.start; return; }
    }
    draw();
  }

  // Fades in when it first appears or changes between panel and pill, not on every step change.
  var shown = null;
  function draw() {
    root.innerHTML = '';
    var f = flat[cur], a = f.act, s = f.step;
    var anim = shown !== (minimized ? 'pill' : 'box') ? ' sd-anim' : '';
    shown = minimized ? 'pill' : 'box';
    if (minimized) {
      var pill = el('button', 'sd-pill' + anim); pill.type = 'button'; pill.setAttribute('aria-label', 'Show demo steps');
      pill.appendChild(el('span', 'sd-dot'));
      pill.appendChild(el('span', null, a.num + ' · Step ' + (f.i + 1) + ' of ' + a.steps.length));
      pill.addEventListener('click', function () { minimized = false; ls.set('sienademo_min', '0'); draw(); });
      root.appendChild(pill);
      return;
    }
    var box = el('div', 'sd-box' + anim);
    var top = el('div', 'sd-top');
    var sel = el('select'); sel.setAttribute('aria-label', 'Demo step');
    acts.forEach(function (act) {
      var g = document.createElement('optgroup'); g.label = act.num + ' · ' + act.title;
      act.steps.forEach(function (st, i) {
        var o = el('option', null, act.num.replace('Act ', '') + '.' + (i + 1) + '  ' + st.do.slice(0, 60) + (st.do.length > 60 ? '…' : ''));
        o.value = String(flat.findIndex(function (x) { return x.step === st; }));
        g.appendChild(o);
      });
      sel.appendChild(g);
    });
    sel.value = String(cur);
    sel.addEventListener('change', function () { go(Number(sel.value), true); });
    top.appendChild(sel);
    var min = el('button', 'sd-ic'); min.type = 'button'; min.innerHTML = ICON.min; min.title = 'Minimize'; min.setAttribute('aria-label', 'Minimize');
    min.addEventListener('click', function () { minimized = true; ls.set('sienademo_min', '1'); draw(); });
    var x = el('button', 'sd-ic'); x.type = 'button'; x.innerHTML = ICON.close; x.title = 'Turn off demo mode'; x.setAttribute('aria-label', 'Turn off demo mode');
    x.addEventListener('click', function () { ls.set('sienademo_on', null); root.remove(); });
    top.appendChild(min); top.appendChild(x);
    box.appendChild(top);

    var body = el('div', 'sd-body');
    body.appendChild(el('p', 'sd-act', a.num + ' · ' + a.title + ' · Step ' + (f.i + 1) + ' of ' + a.steps.length));
    body.appendChild(el('p', 'sd-do', s.do));
    if (s.see) { var see = el('p', 'sd-see'); see.appendChild(el('b', null, "You'll see")); see.appendChild(document.createTextNode(s.see)); body.appendChild(see); }
    box.appendChild(body);

    var foot = el('div', 'sd-foot');
    var back = el('button', 'sd-btn', 'Back'); back.type = 'button'; back.disabled = cur === 0;
    back.addEventListener('click', function () { go(cur - 1, false); });
    foot.appendChild(back);
    // The step's own link (a new tab, the report, Product OS), or a way to rerun this act from the start.
    if (s.link || (a.start && f.i === 0)) {
      var ln = el('a', 'sd-link', s.link ? 'Open link' : a.external ? 'Open' : 'Restart act');
      ln.href = s.link || a.start;
      if (s.link || a.external) { ln.target = '_blank'; ln.rel = 'noopener'; }
      foot.appendChild(ln);
    }
    var last = cur === flat.length - 1, nextAct = !last && flat[cur + 1].act !== a;
    var next = el('button', 'sd-btn sd-next', last ? 'Done' : nextAct ? 'Start ' + flat[cur + 1].act.num : 'Next'); next.type = 'button'; next.disabled = last;
    next.addEventListener('click', function () { go(cur + 1, true); });
    foot.appendChild(next);
    box.appendChild(foot);
    root.appendChild(box);
  }

  // Arrow keys step through when the panel has focus.
  root.addEventListener('keydown', function (e) {
    if (e.target.tagName === 'SELECT') return;
    if (e.key === 'ArrowRight') go(cur + 1, true);
    if (e.key === 'ArrowLeft') go(cur - 1, false);
  });
})();

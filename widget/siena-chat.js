// Siena chat widget. Served by the widget server at /widget/siena-chat.js (agent/widget-assets.mjs) and pulled in by the
// loader in extensions/siena-widget/assets/siena-chat.js. Deploy = `git push`; no size cap, no `shopify app deploy`.
//
// 1. DM link: ?siena=dmt_... is stored and written to cart attributes as siena_dm_token, so it lands on the order as a
//    note attribute (the order webhook resolves it later). It's also sent to the server as dmToken.
// 2. Chat: talks to /apps/siena/* (app proxy). Shopify signs each request and adds logged_in_customer_id. No customer id
//    is sent from here.
// 3. Product cards come from the server (live Shopify data). Add to cart uses the storefront's own /cart/add.js.
// 4. The conversation is kept in sessionStorage so it survives moving between pages (tapping a card, say). Each tab is
//    its own conversation with its own server session.
// 5. Past conversations: each one is also saved to localStorage (last 10) and listed under the history button. They
//    open read-only, because the server session (and so the agent's memory of it) is gone. Conversations that reached
//    the signed-in tier are never saved there, so order details don't stay on a shared computer.
(function () {
  var root = document.getElementById('siena-chat-root');
  if (!root || root.dataset.ready) return;
  root.dataset.ready = '1';

  var PROXY = root.dataset.proxy || '/apps/siena';
  var BASE = (window.Shopify && Shopify.routes && Shopify.routes.root ? Shopify.routes.root : '/').replace(/\/$/, '');
  var TOKEN_RE = /^dmt_[A-Za-z0-9]{4,40}$/;
  function keeper(s) {
    return {
      get: function (k) { try { return s().getItem(k); } catch (e) { return null; } },
      set: function (k, v) { try { v == null ? s().removeItem(k) : s().setItem(k, v); } catch (e) {} },
    };
  }
  var store = keeper(function () { return localStorage; });
  var tab = keeper(function () { return sessionStorage; });

  // ---------- demo reset ----------
  // ?siena_reset=1 on any store page makes this browser a stranger again (demo guide's reset links): every siena_* key in
  // both storages goes (device id, opener snooze, chat log, past chats, DM token), the cart is emptied and its DM token
  // blanked, and the parameter is taken out of the address. Runs before anything reads storage, so a DM token in the
  // same link (?siena_reset=1&siena=dmt_...) starts a fresh DM visit. Cart reads and writes below wait for the reset.
  var cartReady = Promise.resolve();
  var qs = new URLSearchParams(location.search);
  if (qs.has('siena_reset')) {
    [function () { return localStorage; }, function () { return sessionStorage; }].forEach(function (s) {
      try { var st = s(); Object.keys(st).forEach(function (k) { if (k.indexOf('siena_') === 0) st.removeItem(k); }); } catch (e) {}
    });
    var cartRoot = (window.Shopify && Shopify.routes && Shopify.routes.root ? Shopify.routes.root : '/').replace(/\/$/, '');
    cartReady = post(cartRoot + '/cart/clear.js', {})
      .then(function () { return post(cartRoot + '/cart/update.js', { attributes: { siena_dm_token: '' } }); })
      .catch(function () {});
    qs.delete('siena_reset');
    // Then on to a simulated DM page (the demo panel's Act 4 start): only this widget host's /demo/ pages.
    var goTo = qs.get('siena_go'); qs.delete('siena_go');
    try { window.history.replaceState(window.history.state, '', location.pathname + (qs.toString() ? '?' + qs : '') + location.hash); } catch (e) {}
    var host = (root.dataset.host || 'https://siena.ferrisworks.dev').replace(/\/$/, '');
    if (goTo && goTo.indexOf(host + '/demo/') === 0) { cartReady.then(function () { location.replace(goTo); }); return; }
  }

  // ---------- demo panel ----------
  // The demo guide's steps on the store (widget/siena-demo.js), only in demo mode: ?siena_demo=1 turns it on for this
  // browser, ?siena_demo=0 or the panel's close button turns it off. The key isn't siena_*, so a reset keeps it.
  try {
    var dm = qs.get('siena_demo');
    if (dm === '1' || (dm !== '0' && localStorage.getItem('sienademo_on') === '1')) {
      var ds = document.createElement('script');
      ds.src = (root.dataset.host || 'https://siena.ferrisworks.dev').replace(/\/$/, '') + '/widget/siena-demo.js';
      document.body.appendChild(ds);
    } else if (dm === '0') localStorage.removeItem('sienademo_on');
  } catch (e) {}

  // ---------- DM token ----------
  var fresh = new URLSearchParams(location.search).get('siena');
  if (fresh && TOKEN_RE.test(fresh)) {
    if (store.get('siena_dm_token') !== fresh) { tab.set('siena_session', null); tab.set('siena_log', null); tab.set('siena_conv', null); tab.set('siena_greet', null); } // new link, new conversation
    store.set('siena_dm_token', fresh);
  } else fresh = null;
  var dmToken = store.get('siena_dm_token');
  // Random id for this browser, made once. Not an identity: the server uses it only to find what the shopper chose to
  // have remembered on this device. No storage (private mode) means no id, and nothing is remembered.
  var deviceId = store.get('siena_vid');
  if (!/^[a-f0-9]{32}$/.test(deviceId || '') && window.crypto && crypto.getRandomValues) {
    var b = new Uint8Array(16); crypto.getRandomValues(b);
    deviceId = Array.prototype.map.call(b, function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
    store.set('siena_vid', deviceId);
    if (store.get('siena_vid') !== deviceId) deviceId = null;
  }
  if (dmToken && !TOKEN_RE.test(dmToken)) { dmToken = null; store.set('siena_dm_token', null); }
  if (dmToken && store.get('siena_cart_token') !== dmToken) {
    cartReady.then(function () { return post(BASE + '/cart/update.js', { attributes: { siena_dm_token: dmToken } }); })
      .then(function (r) { if (r.ok) store.set('siena_cart_token', dmToken); }).catch(function () {});
  }
  var page = root.dataset.page || ((location.pathname.match(/\/products\/([a-z0-9-]+)/) || [])[1] || '');

  function post(url, body) {
    return fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }

  // ---------- holdout (plan step 11e) ----------
  // The server puts each device in Siena or the holdout (agent/settings.mjs), once per tab with the visit. Held-out
  // shoppers never see the widget. Every cart says which group it came from (siena_group, siena_vh), so all orders,
  // with or without a chat, can be compared (agent/experiment.mjs). The launcher waits for the answer on a tab's first
  // page; if the server can't be reached it shows, and the cart isn't tagged.
  var group = tab.get('siena_group');
  var cartKey = function (t) { return String(t || '').split('?')[0]; };
  function tagCart(g, vh) {
    if (g !== 'siena' && g !== 'holdout' && g !== 'dm') return;
    var want = g + '|' + (vh || '');
    var ct = cartKey(decodeURIComponent((document.cookie.match(/(?:^|;\s*)cart=([^;]+)/) || [])[1] || ''));
    if (ct && tab.get('siena_tagged') === ct + '|' + want) return;
    cartReady.then(function () { return post(BASE + '/cart/update.js', { attributes: { siena_group: g, siena_vh: vh || '' } }); })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (c) { if (c && c.token) tab.set('siena_tagged', cartKey(c.token) + '|' + want); }).catch(function () {});
  }
  function applyGroup(g, vh) {
    group = g;
    if (g === 'holdout') root.style.display = 'none'; else root.style.visibility = '';
    tagCart(g, vh);
    checkCart();
  }
  // Something in the cart, from any button on the store: reported once per tab, for both groups, so add to cart can be
  // compared with the holdout (who never see a chat card). One small /cart.js read per page until then.
  function checkCart() {
    if (!deviceId || tab.get('siena_carted') || (group !== 'siena' && group !== 'holdout')) return;
    cartReady.then(function () { return fetch(BASE + '/cart.js', { credentials: 'same-origin' }); }).then(function (r) { return r.json(); }).then(function (c) {
      if (c && c.item_count > 0 && !tab.get('siena_carted')) { tab.set('siena_carted', '1'); post(PROXY + '/carted', { deviceId: deviceId, dm: !!dmToken }).catch(function () {}); }
    }).catch(function () {});
  }
  if (group) applyGroup(group, tab.get('siena_vh'));
  else {
    root.style.visibility = 'hidden';
    // One visit per browser tab session, so the report can show what share of visitors open the chat.
    fetch(PROXY + '/visit', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page: page || null, dm: !!dmToken, deviceId: deviceId }) })
      .then(function (r) { return r.json(); })
      .then(function (r) {
        var g = r && r.group;
        if (!g) return applyGroup('error');
        tab.set('siena_group', g); tab.set('siena_vh', r.vh || '');
        applyGroup(g, r.vh);
      }).catch(function () { applyGroup('error'); });
  }

  // ---------- UI ----------
  if (root.dataset.color) root.style.setProperty('--siena-accent', root.dataset.color);
  var svg = function (d, s) { return '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="' + d + '"/></svg>'; };
  var MARK = '<span class="siena-mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
  var circle = function (cls, label, d, extra) { return '<button class="siena-ic ' + cls + '" type="button" aria-label="' + label + '" title="' + label + '"' + (extra || '') + '>' + d + '</button>'; };
  root.innerHTML =
    '<button class="siena-launcher" type="button" aria-expanded="false" aria-controls="siena-panel">' + MARK + '<span class="siena-launcher-t"></span></button>' +
    '<section class="siena-panel" id="siena-panel" role="dialog" aria-label="Chat" hidden>' +
      '<div class="siena-log" aria-live="polite"></div>' +
      '<div class="siena-list" hidden></div>' +
      // Glass: what scrolls under the top buttons and the composer blurs and fades.
      '<div class="siena-glass siena-glass-top" aria-hidden="true"></div><div class="siena-glass siena-glass-bottom" aria-hidden="true"></div>' +
      '<header>' +
        circle('siena-hist', 'Past conversations', svg('M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2', 18), ' aria-pressed="false"') +
        circle('siena-hist siena-add-chat', 'New chat', svg('M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z', 17)) +
        '<span class="siena-sp"></span>' +
        '<a class="siena-ic siena-cartbtn" aria-label="Cart" title="Cart" hidden>' + svg('M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20 8H6.2M9 20.5h.01M17 20.5h.01', 18) + '<b></b></a>' +
        circle('siena-expand', 'Expand chat', svg('M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7', 17) + svg('M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7', 17), ' aria-pressed="false"') +
        circle('siena-close', 'Close chat', svg('M6 6l12 12M18 6L6 18', 18)) +
      '</header>' +
      '<div class="siena-grip siena-grip-n"></div><div class="siena-grip siena-grip-w"></div><div class="siena-grip siena-grip-nw"></div>' +
      '<button class="siena-ic siena-down" type="button" aria-label="Scroll to latest" hidden>' + svg('M12 5v14M5 12l7 7 7-7', 18) + '</button>' +
      '<div class="siena-bottom">' +
        '<div class="siena-past" hidden><span></span><button type="button" class="siena-back">Back to current chat</button></div>' +
        '<form class="siena-form"><textarea rows="1" maxlength="2000" placeholder="Ask anything" aria-label="Message"></textarea>' +
        '<button class="siena-send" type="submit" aria-label="Send">' + svg('M12 19V5M5 12l7-7 7 7', 18) + '</button></form>' +
        '<div class="siena-foot">AI assistant · Powered by Siena</div>' +
      '</div>' +
    '</section>';
  var launcher = root.querySelector('.siena-launcher');
  var panel = root.querySelector('.siena-panel');
  var log = root.querySelector('.siena-log');
  var form = root.querySelector('.siena-form');
  var input = form.querySelector('textarea');
  var sendBtn = form.querySelector('button');
  var title = root.dataset.title || 'Chat';
  // The store's name as a wordmark at the top of the chat ("Bad Birdie assistant" -> "Bad Birdie").
  var brand = title.replace(/\s+(assistant|chat|help)$/i, '') || title;
  launcher.querySelector('.siena-launcher-t').textContent = page ? 'Help with sizing' : 'Chat with us';
  var statusEl = el('span', 'siena-status');
  // The status line shows what the agent may use, so the shopper can see the tier.
  function setStatus(tier) {
    statusEl.classList.toggle('siena-status-team', !!handedOff);
    statusEl.textContent = handedOff ? 'With the team · AI replies paused' : tier === 'full' ? 'Signed in · order help is on' : tier === 'product' ? 'Personalized for you' : 'Replies in seconds';
  }
  var handedOff = tab.get('siena_handoff');
  setStatus(tab.get('siena_tier'));

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function bottom() { log.scrollTop = log.scrollHeight; }
  // Scroll to latest: a round button over the composer when the shopper has scrolled up.
  var downBtn = root.querySelector('.siena-down');
  log.addEventListener('scroll', function () { downBtn.hidden = log.scrollHeight - log.scrollTop - log.clientHeight < 120; }, { passive: true });
  downBtn.addEventListener('click', function () { log.scrollTo({ top: log.scrollHeight, behavior: 'smooth' }); });

  // Escape everything, then allow **bold** only. Model text never becomes markup otherwise.
  function render(node, text) {
    var safe = String(text || '').replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
    node.innerHTML = safe.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  }

  // History: [{ w: 'user'|'agent'|'note', t: text, c?: cards }]
  var history = [];
  try { history = JSON.parse(tab.get('siena_log') || '[]') || []; } catch (e) { history = []; }
  // Just arrived from a DM link with an empty chat: show "Picking up from your DM" until the server's DM greeting comes
  // back with the session, instead of flashing the default greeting first.
  var dmWaiting = !!fresh && !history.length && !tab.get('siena_greet');
  var waitStart = Date.now();
  var convId = tab.get('siena_conv');
  if (!convId) { convId = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); tab.set('siena_conv', convId); }
  function convos() { try { return JSON.parse(store.get('siena_convos') || '[]') || []; } catch (e) { return []; } }
  // Upsert this conversation into the saved list (newest first, last 10). Signed-in conversations are dropped instead.
  function saveConvo() {
    var list = convos().filter(function (c) { return c.id !== convId; });
    var first = history.filter(function (h) { return h.w === 'user'; })[0];
    if (first && tab.get('siena_tier') !== 'full') list.unshift({ id: convId, at: Date.now(), t: first.t.slice(0, 80), log: history.slice(-40) });
    store.set('siena_convos', JSON.stringify(list.slice(0, 10)));
  }
  function remember(item) { history.push(item); tab.set('siena_log', JSON.stringify(history.slice(-40))); saveConvo(); }

  function bubble(who, text) {
    var b = el('div', 'siena-msg siena-' + who);
    render(b, text);
    log.appendChild(b);
    bottom();
    return b;
  }

  function held() { log.appendChild(el('div', 'siena-held', 'Sent to the team')); bottom(); }

  // "View cart" opens the cart inside the chat (showCart); Checkout goes to the store's checkout.
  function checkoutLink() { var pay = el('a', 'siena-btn siena-btn-main', 'Checkout'); pay.href = BASE + '/checkout'; return pay; }
  function cartLinks(n) {
    var cart = el('button', 'siena-btn', 'View cart'); cart.type = 'button';
    cart.addEventListener('click', showCart);
    n.appendChild(cart); n.appendChild(checkoutLink());
  }

  // ---------- cart in the chat ----------
  // The storefront's own /cart.js, drawn as a block at the end of the thread: each item with photo, size and price, the
  // codes applied with what they took off, and the total. Not saved to the history: it's a look at the cart right now,
  // so a newer look replaces it. Waits for a code still being applied (discountPending) so the total is the real one.
  var discountPending = Promise.resolve();
  function showCart() {
    var old = log.querySelector('.siena-cartview'); if (old) old.remove();
    var box = el('div', 'siena-cartview siena-cartview-loading');
    box.appendChild(el('div', 'siena-cartview-h', 'Your cart'));
    log.appendChild(box); bottom();
    discountPending.then(function () { return fetch(BASE + '/cart.js', { credentials: 'same-origin' }); }).then(function (r) { return r.json(); }).then(function (c) {
      box.classList.remove('siena-cartview-loading');
      var cents = function (n) { return money((n || 0) / 100); };
      if (!c || !c.items || !c.items.length) { box.appendChild(el('p', 'siena-cartview-empty', 'Your cart is empty.')); bottom(); return; }
      c.items.forEach(function (it) {
        var row = el('a', 'siena-cartview-item'); row.href = BASE + (it.url || '/cart');
        if (it.image) { var img = el('img'); img.src = it.image + (it.image.indexOf('?') < 0 ? '?' : '&') + 'width=120'; img.alt = ''; img.onload = bottom; row.appendChild(img); }
        var mid = el('span', 'siena-cartview-mid');
        mid.appendChild(el('span', 'siena-cartview-t', it.product_title || it.title));
        var sub = [it.variant_title && !/^Default Title$/i.test(it.variant_title) ? (/^(OS|One Size)$/i.test(it.variant_title) ? 'One size' : 'Size ' + it.variant_title) : null, it.quantity > 1 ? 'Qty ' + it.quantity : null].filter(Boolean).join(' · ');
        if (sub) mid.appendChild(el('span', 'siena-cartview-s', sub));
        row.appendChild(mid);
        var pr = el('span', 'siena-cartview-p', cents(it.final_line_price));
        if (it.original_line_price > it.final_line_price) { pr.appendChild(document.createTextNode(' ')); pr.appendChild(el('s', null, cents(it.original_line_price))); }
        row.appendChild(pr);
        box.appendChild(row);
      });
      var sums = el('div', 'siena-cartview-sums');
      (c.cart_level_discount_applications || []).forEach(function (d) {
        var line = el('div', 'siena-cartview-line siena-cartview-off');
        line.appendChild(el('span', null, (d.title || 'Discount') + ' applied'));
        line.appendChild(el('span', null, '−' + cents(d.total_allocated_amount)));
        sums.appendChild(line);
      });
      var total = el('div', 'siena-cartview-line siena-cartview-total');
      total.appendChild(el('span', null, 'Total'));
      total.appendChild(el('span', null, cents(c.total_price)));
      sums.appendChild(total);
      box.appendChild(sums);
      var foot = el('div', 'siena-cartview-foot');
      foot.appendChild(el('span', 'siena-cartview-note', 'Shipping and taxes at checkout.'));
      foot.appendChild(checkoutLink());
      box.appendChild(foot);
      bottom();
    }).catch(function () { box.classList.remove('siena-cartview-loading'); box.appendChild(el('p', 'siena-cartview-empty', "Couldn't load your cart. Try again in a moment.")); });
  }
  // Add-to-cart confirmation. If the card is in the log, it goes in the card as a footer; otherwise a note line.
  function note(text, handle) {
    var box = handle && [].slice.call(log.querySelectorAll('.siena-card')).filter(function (c) { return c.dataset.handle === handle; }).pop();
    if (box) return added(box, text, false);
    var n = el('div', 'siena-note');
    n.appendChild(el('span', null, text + ' '));
    cartLinks(n);
    log.appendChild(n);
    bottom();
  }
  function added(box, text, live) {
    if (box.querySelector('.siena-card-foot')) return;
    var b = box.querySelector('.siena-add');
    if (b) { b.disabled = true; b.textContent = 'Added'; }
    var foot = el('div', 'siena-card-foot');
    var inner = el('div', 'siena-card-foot-in');
    inner.appendChild(el('span', 'siena-card-foot-t', text));
    var links = el('span', 'siena-card-foot-a'); cartLinks(links); inner.appendChild(links);
    foot.appendChild(inner);
    box.appendChild(foot);
    box.classList.add('siena-card-added');
    if (live) { box.classList.remove('siena-pop'); void box.offsetWidth; box.classList.add('siena-pop'); setTimeout(bottom, 420); }
    bottom();
  }

  // Handoff: a divider, then the AI stays out of the thread. Messages after it go to the team (server holds them).
  function divider() {
    var d = el('div', 'siena-divider');
    d.appendChild(el('span', null, 'Passed to our team · AI replies paused'));
    log.appendChild(d);
    bottom();
  }
  function handoff(id) {
    if (!id || handedOff) return;
    handedOff = id; tab.set('siena_handoff', id);
    showChips(null); divider(); remember({ w: 'handoff' });
    input.placeholder = 'Message the team';
    setStatus(tab.get('siena_tier'));
  }
  if (handedOff) input.placeholder = 'Message the team';

  // Cart button in the top bar: shown once something is in the cart, with the count.
  var cartBtn = root.querySelector('.siena-cartbtn');
  cartBtn.href = BASE + '/cart';
  // Opens the cart in the chat; a modified click (new tab) still goes to the cart page.
  cartBtn.addEventListener('click', function (e) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    if (log.hidden) view('chat');
    showCart();
  });
  function cartCount() {
    cartReady.then(function () { return fetch(BASE + '/cart.js', { credentials: 'same-origin' }); }).then(function (r) { return r.json(); }).then(function (c) {
      var n = (c && c.item_count) || 0;
      cartBtn.hidden = !n; cartBtn.querySelector('b').textContent = n > 9 ? '9+' : String(n);
    }).catch(function () {});
  }

  function money(n) { return '$' + (Math.round(n * 100) / 100).toFixed(n % 1 ? 2 : 0); }

  // An item the agent just changed in the shopper's order: what's in the order now. No size picker or Add to cart.
  function orderCard(c, live) {
    var changed = c.state !== 'in';
    var box = el('div', 'siena-card siena-card-order' + (changed ? ' siena-card-added' + (live ? ' siena-pop' : '') : ''));
    box.dataset.handle = c.handle || '';
    var link = el('a', 'siena-card-link');
    link.href = BASE + c.url;
    if (c.image) { var img = el('img'); img.src = c.image; img.alt = ''; img.onload = bottom; link.appendChild(img); }
    link.appendChild(el('span', 'siena-card-title', c.title));
    box.appendChild(link);
    var body = el('div', 'siena-card-body');
    body.appendChild(el('span', 'siena-card-price', money(c.price)));
    var sz = el('span', 'siena-card-change');
    if (c.was) { sz.appendChild(el('s', null, c.was)); sz.appendChild(document.createTextNode(' \u2192 ')); }
    sz.appendChild(el('b', null, /^(OS|Default Title)$/i.test(c.size || '') ? 'One size' : (changed ? '' : 'Size ') + c.size));
    body.appendChild(sz);
    if (c.giftNote) body.appendChild(el('span', 'siena-card-why', 'Gift note: \u201c' + c.giftNote + '\u201d'));
    box.appendChild(body);
    var foot = el('div', 'siena-card-foot' + (changed ? '' : ' siena-card-foot-plain'));
    var inner = el('div', 'siena-card-foot-in');
    inner.appendChild(el('span', 'siena-card-foot-t', (changed ? 'Updated in order ' : 'In order ') + (c.order || '')));
    foot.appendChild(inner);
    box.appendChild(foot);
    if (changed) setTimeout(bottom, 420);
    return box;
  }

  function card(c, live) {
    if (c.kind === 'order') return orderCard(c, live);
    var box = el('div', 'siena-card');
    box.dataset.handle = c.handle || '';
    var link = el('a', 'siena-card-link');
    link.href = BASE + c.url;
    if (c.image) { var img = el('img'); img.src = c.image; img.alt = ''; img.onload = bottom; link.appendChild(img); }
    link.appendChild(el('span', 'siena-card-title', c.title));
    box.appendChild(link);
    var body = el('div', 'siena-card-body');
    var pr = el('span', 'siena-card-price', money(c.price));
    if (c.compareAtPrice) { pr.appendChild(document.createTextNode(' ')); pr.appendChild(el('s', null, money(c.compareAtPrice))); }
    body.appendChild(pr);
    var tags = [];
    if (c.finalSale) tags.push('Final sale');
    if (c.requestedSoldOut) tags.push(c.requestedSoldOut + ' sold out');
    if (!c.sizes || !c.sizes.length) tags.push('Sold out');
    if (tags.length) body.appendChild(el('span', 'siena-card-tag', tags.join(' · ')));
    // Why the agent picked this size (plain text from the server, never markup).
    if (c.why) body.appendChild(el('span', 'siena-card-why', c.why));

    if (c.sizes && c.sizes.length) {
      var chosen = c.selected ? c.sizes.filter(function (s) { return s.id === c.selected; })[0] : c.sizes.length === 1 ? c.sizes[0] : null;
      // The agent's size pick, shown on the photo: the record at work.
      if (c.selected && chosen && c.sizes.length > 1) link.appendChild(el('span', 'siena-badge', 'Your size: ' + chosen.size));
      var add = el('button', 'siena-add');
      add.type = 'button';
      // The button names the size once one is chosen: "Add M to cart". A card from a DM greeting carries the DM's code
      // (c.code): "Add M with BF25", and adding applies the code to the cart.
      var label = function () {
        var sz = chosen && c.sizes.length > 1 ? chosen.size + ' ' : '';
        add.textContent = c.code ? 'Add ' + sz + 'with ' + c.code : sz ? 'Add ' + sz + 'to cart' : 'Add to cart';
      };
      label();
      if (c.sizes.length > 1) {
        var row = el('div', 'siena-sizes');
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', 'Size for ' + c.title);
        c.sizes.forEach(function (s) {
          var b = el('button', 'siena-sz', s.size);
          b.type = 'button';
          b.setAttribute('aria-pressed', String(s === chosen));
          b.addEventListener('click', function () {
            chosen = s;
            row.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
            if (!add.disabled) label();
          });
          row.appendChild(b);
        });
        body.appendChild(row);
      }
      add.addEventListener('click', function () {
        if (!chosen) { row.classList.remove('siena-shake'); void row.offsetWidth; row.classList.add('siena-shake'); return; }
        var id = chosen.id, size = chosen.size, pick = c.sizes.length > 1;
        add.disabled = true; add.textContent = 'Adding…';
        post(BASE + '/cart/add.js', { items: [{ id: id, quantity: 1 }] }).then(function (r) {
          if (!r.ok) throw new Error('add_failed');
          // Confirmed as soon as the item is in. The DM's code is applied after, in the background (Ajax cart discount
          // field, the /discount/<code> link as a fallback); View cart waits for it so the total is right.
          var msg = 'Added ' + (pick ? size + ' ' : '') + 'to your cart' + (c.code ? ' with ' + c.code : '');
          added(box, msg, true); remember({ w: 'note', t: msg, h: c.handle });
          cartCount();
          if (c.code) {
            discountPending = discountPending.then(function () {
              return post(BASE + '/cart/update.js', { discount: c.code }).then(function (r2) { if (!r2.ok) throw new Error('discount_failed'); })
                .catch(function () { return fetch(BASE + '/discount/' + encodeURIComponent(c.code) + '?redirect=' + encodeURIComponent(BASE + '/cart.js'), { credentials: 'same-origin' }); })
                .catch(function () {});
            });
          }
          discountPending.then(function () { document.dispatchEvent(new CustomEvent('cart:refresh', { bubbles: true })); });
          // For the metrics: was a size preselected, and did the shopper keep it?
          // Tag the cart with this conversation so the order can be counted in the funnel. Once per conversation.
          // After the code, so the two cart updates don't overwrite each other.
          if (conv && store.get('siena_cart_conv') !== conv) discountPending.then(function () { return post(BASE + '/cart/update.js', { attributes: { siena_conv: conv } }); }).then(function (r2) { if (r2 && r2.ok) store.set('siena_cart_conv', conv); }).catch(function () {});
          if (sessionId) api('POST', '/event', { sessionId: sessionId, type: 'add_to_cart', handle: c.handle, size: size, suggested: !!c.selected, kept: !!c.selected && id === c.selected }).catch(function () {});
        }).catch(function () { add.disabled = false; add.textContent = 'Try again'; setTimeout(label, 2500); });
      });
      body.appendChild(add);
    }
    box.appendChild(body);
    return box;
  }

  function addCards(cards, live, cls) {
    if (!cards || !cards.length) return;
    // One product: a wide card (photo left, details right) instead of a narrow card with empty space beside it.
    var wrap = el('div', 'siena-cards' + (cards.length === 1 ? ' siena-cards-one' : '') + (cls ? ' ' + cls : ''));
    cards.forEach(function (c) { wrap.appendChild(card(c, live)); });
    log.appendChild(wrap);
    bottom();
  }

  // Resize: the panel is pinned bottom-right, so its top and left edges (and that corner) are the ones to drag.
  // Size is a per-browser convenience in localStorage; CSS max sizes keep it inside the window. Double-click resets.
  var expandBtn = root.querySelector('.siena-expand');
  function expand(on) {
    panel.classList.toggle('siena-expanded', on);
    expandBtn.setAttribute('aria-pressed', String(on));
    expandBtn.setAttribute('aria-label', on ? 'Shrink chat' : 'Expand chat');
    store.set('siena_expanded', on ? '1' : null);
    bottom();
  }
  expandBtn.addEventListener('click', function () { expand(!panel.classList.contains('siena-expanded')); });
  if (store.get('siena_expanded')) expand(true);
  function size(w, h) {
    if (w) expand(false);
    panel.style.width = w ? w + 'px' : ''; panel.style.height = h ? h + 'px' : '';
    store.set('siena_size', w ? w + 'x' + h : null);
  }
  var saved = (store.get('siena_size') || '').split('x');
  if (saved.length === 2) { panel.style.width = saved[0] + 'px'; panel.style.height = saved[1] + 'px'; }
  root.querySelectorAll('.siena-grip').forEach(function (g) {
    var dx = !/-n$/.test(g.className), dy = !/-w$/.test(g.className);
    g.addEventListener('dblclick', function () { size(); });
    g.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      var r = panel.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
      g.setPointerCapture(e.pointerId);
      panel.classList.add('siena-resizing');
      var move = function (m) {
        var w = dx ? Math.round(Math.max(340, Math.min(innerWidth - 40, r.width + x0 - m.clientX))) : Math.round(r.width);
        var h = dy ? Math.round(Math.max(420, Math.min(innerHeight - 40, r.height + y0 - m.clientY))) : Math.round(r.height);
        size(w, h);
      };
      var up = function () { g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); panel.classList.remove('siena-resizing'); };
      g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
    });
  });

  function open(show) {
    panel.hidden = !show;
    launcher.setAttribute('aria-expanded', String(show));
    tab.set('siena_open', show ? '1' : null);
    if (show) { input.focus(); bottom(); cartCount(); ensureSession().catch(function () {}); }
  }
  launcher.addEventListener('click', function () { open(panel.hidden); });
  root.querySelector('.siena-close').addEventListener('click', function () { open(false); });

  // Tappable answers: suggested questions before the first message, then the agent's quick replies (<choices>).
  // Only the latest set is shown; it goes away as soon as the shopper sends anything.
  var chips = null;
  function submit() { form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit')); }
  // start: the suggested questions of an empty chat, stacked; otherwise quick replies, aligned right (they're her answers).
  function showChips(list, start) {
    if (chips) chips.remove();
    chips = null;
    if (!list || !list.length || handedOff) return;
    chips = el('div', 'siena-chips' + (start ? ' siena-chips-start' : ''));
    list.forEach(function (q) {
      var b = el('button', 'siena-chip', q);
      b.type = 'button';
      b.addEventListener('click', function () { input.value = q; submit(); });
      chips.appendChild(b);
    });
    log.appendChild(chips);
    bottom();
  }
  // Draw a conversation into the log. readOnly: an earlier conversation, no chips and no composer.
  // arrive: the DM greeting landing now. Its line types in like a live reply, then its product card pops in.
  function draw(items, readOnly, arrive) {
    log.innerHTML = ''; chips = null;
    var hero = el('div', 'siena-hero');
    hero.appendChild(el('div', 'siena-brand', brand));
    hero.appendChild(statusEl);
    log.appendChild(hero);
    // Opened from the opener bubble: its line is the greeting and its answers are the first chips.
    // From a DM link (dm): the server's line plus the DM's product card, and no suggested questions.
    var greet = null; try { greet = JSON.parse(tab.get('siena_greet') || 'null'); } catch (e) {}
    if (!readOnly && !items.length && !greet && dmWaiting) {
      var wait = el('div', 'siena-think');
      wait.innerHTML = MARK;
      wait.appendChild(el('span', 'siena-think-t', 'Picking up from your DM'));
      log.appendChild(wait);
      return;
    }
    var first = bubble('agent', (greet && greet.t) || root.dataset.greeting || 'Hi! How can I help?');
    if (greet && greet.dm && arrive && !items.length && !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      typeIn(first, greet.t, function () { addCards(greet.c, true, 'siena-arrive'); });
      return;
    }
    if (greet && greet.dm) addCards(greet.c);
    items.forEach(function (h) {
      if (h.w === 'note') return note(h.t, h.h);
      if (h.w === 'handoff') return divider();
      if (h.w === 'held') return held();
      bubble(h.w, h.t);
      addCards(h.c);
    });
    if (readOnly) return;
    var last = items[items.length - 1];
    showChips(!last ? (greet && greet.dm ? null : greet && greet.q && greet.q.length ? greet.q : page ? ['What size should I get?', 'Is it in stock?', 'Track or change my order'] : ['Help me find a gift', 'Track or change my order', 'Shipping and returns']) : last.w === 'agent' ? last.q : null, !last);
  }
  draw(history);

  // ---------- past conversations ----------
  var histBtn = root.querySelector('.siena-hist:not(.siena-add-chat)');
  var addChatBtn = root.querySelector('.siena-add-chat');
  var list = root.querySelector('.siena-list');
  var past = root.querySelector('.siena-past');
  function day(t) { return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
  function view(mode, c) { // 'chat' | 'list' | 'past'
    list.hidden = mode !== 'list';
    log.hidden = mode === 'list';
    past.hidden = mode !== 'past';
    form.hidden = mode !== 'chat';
    histBtn.setAttribute('aria-pressed', String(mode === 'list'));
    if (mode === 'past') { past.firstChild.textContent = 'Earlier chat · ' + day(c.at); draw(c.log, true); log.scrollTop = 0; }
    if (mode === 'chat') { draw(history); input.focus(); }
  }
  function newChat() {
    history = []; tab.set('siena_log', null); tab.set('siena_greet', null);
    convId = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); tab.set('siena_conv', convId);
    sessionId = null; tab.set('siena_session', null);
    handedOff = null; tab.set('siena_handoff', null); input.placeholder = 'Ask anything';
    setStatus(tab.get('siena_tier'));
    view('chat');
  }
  function showList() {
    list.innerHTML = '';
    var top = el('button', 'siena-new', '+ New chat'); top.type = 'button';
    top.addEventListener('click', newChat);
    list.appendChild(top);
    var saved = convos();
    if (!saved.length) list.appendChild(el('p', 'siena-empty', 'No past conversations yet.'));
    saved.forEach(function (c) {
      var b = el('button', 'siena-item'); b.type = 'button';
      b.appendChild(el('span', 'siena-item-t', c.t));
      b.appendChild(el('span', 'siena-item-d', c.id === convId ? 'Current chat' : day(c.at) + ' · ' + (function (n) { return n + (n === 1 ? ' message' : ' messages'); })(c.log.filter(function (h) { return h.w === 'user'; }).length)));
      b.addEventListener('click', function () { c.id === convId ? view('chat') : view('past', c); });
      list.appendChild(b);
    });
    view('list');
  }
  addChatBtn.addEventListener('click', function () { if (history.length || !list.hidden || !past.hidden) newChat(); else input.focus(); });
  histBtn.addEventListener('click', function () { list.hidden ? showList() : view('chat'); });
  root.querySelector('.siena-back').addEventListener('click', function () { view('chat'); });

  // ---------- server ----------
  function api(method, path, body, query) {
    var qs = query ? '?' + new URLSearchParams(query).toString() : '';
    return fetch(PROXY + path + qs, {
      method: method, credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { j._status = r.status; return j; });
    });
  }

  function tier(t) { if (t) { tab.set('siena_tier', t); setStatus(t); } }
  function meta(r) { tier(r.tier); handoff(r.handoff); }
  var sessionId = tab.get('siena_session');
  var conv = tab.get('siena_conv_ref');
  var starting = null;
  function ensureSession(force) {
    if (sessionId && !force && !starting) return Promise.resolve(sessionId);
    if (starting && !force) return starting;
    starting = api('POST', '/session', { sessionId: force ? null : sessionId, dmToken: dmToken, page: page, deviceId: deviceId, fromOpener: !!tab.get('siena_greet') }).then(function (r) {
      starting = null;
      if (!r.sessionId) throw new Error(r.error || 'session_failed');
      sessionId = r.sessionId;
      tab.set('siena_session', sessionId);
      if (r.conv) { conv = r.conv; tab.set('siena_conv_ref', conv); }
      // Arrived from a DM link: the server's line and the DM's product card replace the default greeting while the chat
      // is still empty. Shown after the "Picking up" line has been up a moment, so it reads as a reply arriving.
      var waited = dmWaiting; dmWaiting = false;
      if (r.greeting && r.greeting.text && !history.length) {
        tab.set('siena_greet', JSON.stringify({ t: r.greeting.text, q: [], c: r.greeting.cards || [], dm: 1 }));
        setTimeout(function () { if (!history.length && !log.hidden) draw(history, false, waited); }, waited ? Math.max(0, 900 - (Date.now() - waitStart)) : 0);
      } else if (waited) endWait();
      // A new server session (restart, sign-in) isn't handed off, whatever this tab remembers.
      if (!r.handoff && handedOff) { handedOff = null; tab.set('siena_handoff', null); input.placeholder = 'Ask anything'; }
      meta(r);
      return sessionId;
    }, function (e) { starting = null; throw e; });
    starting.catch(endWait);
    return starting;
  }
  // No DM greeting after all (server down, expired link): fall back to the normal greeting.
  function endWait() {
    if (!dmWaiting && !log.querySelector('.siena-hero + .siena-think')) return;
    dmWaiting = false;
    if (!history.length && !log.hidden) draw(history);
  }
  // Type a line into a bubble a few words at a time, like a streamed reply, then call done.
  function typeIn(node, text, done) {
    var words = String(text).split(/(\s+)/), i = 0;
    node.textContent = '';
    var t = setInterval(function () {
      i = Math.min(words.length, i + 2);
      render(node, words.slice(0, i).join(''));
      bottom();
      if (i >= words.length) { clearInterval(t); render(node, text); setTimeout(done, 120); }
    }, 45);
  }

  // Thinking line under the pending reply: the mark turns and the label says what the agent is doing, in plain words.
  // Labels come from the server (agent/steps.mjs, one per tool call); before the first one it's "Reading your question".
  function thinking(after) {
    var box = el('div', 'siena-think');
    box.innerHTML = MARK;
    var label = el('span', 'siena-think-t', 'Reading your question');
    box.appendChild(label);
    after.parentNode.insertBefore(box, after.nextSibling);
    bottom();
    var list = [], i = 0, cycle = null, swapT = null;
    var swap = function (t) {
      if (label.textContent === t) return;
      clearTimeout(swapT);
      label.classList.add('siena-out');
      swapT = setTimeout(function () { label.textContent = t; label.classList.remove('siena-out'); }, 200);
    };
    var idle = setTimeout(function () { if (!list.length) swap('Thinking it through'); }, 2400);
    return {
      steps: function (s) {
        if (!s || !s.length) return;
        list = s; i = 0; clearInterval(cycle);
        box.hidden = false; swap(list[0]); bottom();
        if (list.length > 1) cycle = setInterval(function () { i = (i + 1) % list.length; swap(list[i]); }, 1900);
      },
      hide: function () { box.hidden = true; },
      remove: function () { clearTimeout(idle); clearTimeout(swapT); clearInterval(cycle); box.remove(); },
    };
  }

  // Demo inbox: an order code sent to a demo customer comes back with the reply (agent/mailer.mjs isDemoInbox) and shows
  // as a simulated email notification at the top of the screen. Tapping it puts the code in the message box.
  var mailNote = null;
  function showMail(m) {
    if (!m || !m.code) return;
    if (mailNote) mailNote.remove();
    var n = el('button', 'siena-mail'); n.type = 'button';
    n.setAttribute('aria-label', 'Simulated email from ' + brand + ': your code is ' + m.code + '. Tap to use it.');
    var top = el('span', 'siena-mail-top');
    top.appendChild(el('span', 'siena-mail-app', 'Mail'));
    top.appendChild(el('span', 'siena-mail-when', 'now'));
    n.appendChild(top);
    n.appendChild(el('span', 'siena-mail-from', brand));
    n.appendChild(el('span', 'siena-mail-subj', 'Your ' + brand + ' code: ' + m.code));
    n.appendChild(el('span', 'siena-mail-to', 'To ' + m.to + ' · Simulated email for the demo · Tap to use the code'));
    var gone = function () { if (mailNote === n) mailNote = null; n.classList.add('siena-mail-out'); setTimeout(function () { n.remove(); }, 300); };
    n.addEventListener('click', function () {
      input.value = m.code; input.dispatchEvent(new Event('input', { bubbles: true })); input.focus(); gone();
    });
    root.appendChild(n); mailNote = n;
    setTimeout(function () { if (mailNote === n) gone(); }, 30000);
  }

  // Deliver a reply: SSE first, polling if the stream fails (or if the embed is set to poll).
  function follow(turnId, b, think) {
    return new Promise(function (resolve) {
      var text = '';
      var stepN = 0;
      var onSteps = function (steps, n) { if (n && n !== stepN) { stepN = n; if (think) think.steps(steps); } };
      var finish = function (ok, final, cards, m, choices) {
        if (think) think.remove();
        if (final != null) text = final;
        render(b, ok ? text : (text || 'Sorry, something went wrong. Please try again.'));
        b.classList.remove('siena-pending');
        if (ok) { addCards(cards, true); showChips(choices); remember({ w: 'agent', t: text, c: cards, q: choices && choices.length ? choices : undefined }); }
        if (m) meta(m);
        if (ok && m && m.mail) setTimeout(function () { showMail(m.mail); }, 1200); // lands a beat after the reply, like mail
        resolve();
      };
      var poll = function () {
        api('GET', '/turn', null, { sessionId: sessionId, turnId: turnId, from: String(text.length) }).then(function (r) {
          if (r._status !== 200) return finish(false);
          if (r.text && think) think.hide();
          onSteps(r.steps, r.stepN);
          text += r.text || ''; render(b, text); bottom();
          if (r.done) return finish(!r.error, r.full != null ? r.full : null, r.cards, r, r.choices); // full: final text, minus any dropped narration
          setTimeout(poll, 350);
        }, function () { setTimeout(poll, 1000); });
      };
      if (root.dataset.transport === 'poll' || !window.EventSource) return poll();
      var es = new EventSource(PROXY + '/stream?' + new URLSearchParams({ sessionId: sessionId, turnId: turnId }));
      var settled = false;
      es.addEventListener('delta', function (e) { if (think) think.hide(); text += JSON.parse(e.data).text; render(b, text); bottom(); });
      es.addEventListener('step', function (e) { var d = JSON.parse(e.data); onSteps(d.steps, d.n); });
      es.addEventListener('done', function (e) { settled = true; es.close(); var d = JSON.parse(e.data); finish(true, d.text, d.cards, d, d.choices); });
      es.addEventListener('error', function (e) {
        es.close();
        if (settled) return;
        settled = true;
        if (e.data) return finish(false); // server-sent error event
        poll(); // transport failed: carry on from what we have
      });
    });
  }

  function sendMessage(text, retried) {
    return ensureSession().then(function () {
      return api('POST', '/message', { sessionId: sessionId, text: text });
    }).then(function (r) {
      // 404: server restarted. 409 session_reset: signed in or out since the session began.
      if ((r._status === 404 || r.error === 'session_reset') && !retried) {
        sessionId = null; tab.set('siena_session', null);
        return ensureSession(true).then(function () { return sendMessage(text, true); });
      }
      if (r.held) { meta(r); return null; }
      if (!r.turnId) throw new Error(r.error || 'send_failed');
      return r.turnId;
    });
  }

  var busy = false;
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = input.value.trim();
    if (!text || busy) return;
    busy = true; sendBtn.disabled = true; histBtn.disabled = addChatBtn.disabled = true;
    input.value = '';
    showChips(null);
    bubble('user', text);
    remember({ w: 'user', t: text });
    // After a handoff there is no AI reply to wait for.
    var b = handedOff ? null : bubble('agent', '');
    if (b) b.classList.add('siena-pending');
    var think = b ? thinking(b) : null;
    sendMessage(text).then(function (turnId) {
      if (turnId == null) { if (think) think.remove(); if (b) b.remove(); held(); remember({ w: 'held' }); return; }
      return follow(turnId, b || bubble('agent', ''), think);
    }).catch(function (err) {
      if (think) think.remove();
      if (!b) b = bubble('agent', '');
      b.classList.remove('siena-pending');
      b.textContent = err && err.message === 'turn_limit' ? 'Chat limit reached. Start a new chat from the history button.' : 'Sorry, I couldn’t reach the assistant. Please try again.';
    }).then(function () { busy = false; sendBtn.disabled = false; histBtn.disabled = addChatBtn.disabled = false; input.focus(); });
  });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  });

  // ---------- opener (plan step 11c) ----------
  // One line beside the launcher on product pages, chosen by the server (agent/openers.mjs). It never opens the panel.
  // At most once per tab, not for 7 days after a dismiss, and never when the chat is open, has history, or came from a DM.
  // Shows after 8 seconds, or sooner when the shopper opens a size chart or changes size twice (theme markup varies,
  // so time is the fallback).
  var OPENER_WAIT = 8000, OPENER_SNOOZE = 7 * 864e5;
  function openerAllowed() {
    if (!page || !deviceId || fresh || group === 'holdout' || tab.get('siena_open') || tab.get('siena_opener') || history.length) return false;
    var off = Number(store.get('siena_opener_off') || 0);
    return !(off && Date.now() - off < OPENER_SNOOZE);
  }
  if (openerAllowed()) {
    var teaser = null, takeOpener = null, fired = false, sizeChanges = 0, timer = null;
    var oEvent = function (type, kind) { api('POST', '/opener/event', { deviceId: deviceId, type: type, kind: kind }).catch(function () {}); };
    var dropTeaser = function () { if (teaser) { teaser.remove(); teaser = null; } };
    var onChange = function (e) {
      var t = e.target;
      if (t && t.matches && t.matches('select[name="id"], input[name^="options"], select[name^="options"], variant-radios input, variant-selects select') && ++sizeChanges >= 2) fire();
    };
    var onClick = function (e) {
      var t = e.target && e.target.closest && e.target.closest('a, button');
      if (t && !root.contains(t) && /size (guide|chart)/i.test((t.textContent || '') + ' ' + (t.getAttribute('href') || '').replace(/[-_]/g, ' '))) fire();
    };
    var fire = function () {
      if (fired) return;
      fired = true; clearTimeout(timer);
      document.removeEventListener('change', onChange, true);
      document.removeEventListener('click', onClick, true);
      if (!panel.hidden || !openerAllowed()) return;
      api('POST', '/opener', { page: page, dmToken: dmToken, deviceId: deviceId }).then(function (r) {
        var o = r && r.opener;
        if (!o || !o.text || !panel.hidden) return;
        tab.set('siena_opener', '1');
        teaser = el('div', 'siena-teaser');
        teaser.setAttribute('role', 'status');
        var go = el('button', 'siena-teaser-text', o.text); go.type = 'button';
        var x = el('button', 'siena-teaser-close', '\u00d7'); x.type = 'button'; x.setAttribute('aria-label', 'Dismiss');
        go.insertAdjacentHTML('afterbegin', MARK);
        teaser.appendChild(go); teaser.appendChild(x);
        root.insertBefore(teaser, launcher);
        oEvent('shown', o.kind);
        takeOpener = function () {
          oEvent('clicked', o.kind);
          tab.set('siena_greet', JSON.stringify({ t: o.text, q: (o.chips || []).slice(0, 5) }));
          dropTeaser(); draw(history); open(true);
        };
        go.addEventListener('click', takeOpener);
        x.addEventListener('click', function () { oEvent('dismissed', o.kind); store.set('siena_opener_off', String(Date.now())); dropTeaser(); });
      }).catch(function () {});
    };
    document.addEventListener('change', onChange, true);
    document.addEventListener('click', onClick, true);
    timer = setTimeout(fire, OPENER_WAIT);
    // The chat button while the bubble shows counts as taking the bubble: most shoppers click the button, not the line.
    launcher.addEventListener('click', function () { fired = true; clearTimeout(timer); if (teaser && takeOpener) takeOpener(); else dropTeaser(); });
  }

  // Opened from a DM link, or open on the previous page: start open.
  if (fresh || tab.get('siena_open')) open(true);
})();

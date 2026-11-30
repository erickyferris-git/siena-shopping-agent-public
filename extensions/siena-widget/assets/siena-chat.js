// Siena chat loader. The widget itself (widget/siena-chat.js and .css) is served by the widget server at
// data-host/widget/*, so it can grow past theme check's 10 KB cap and deploys with `git push`, not `shopify app deploy`.
// The stylesheet loads first so the launcher never shows unstyled.
(function () {
  var r = document.getElementById('siena-chat-root');
  if (!r || r.dataset.loaded) return;
  r.dataset.loaded = '1';
  var h = (r.dataset.host || 'https://siena.ferrisworks.dev').replace(/\/$/, '') + '/widget/siena-chat.';
  var l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = h + 'css';
  l.onload = l.onerror = function () {
    var s = document.createElement('script');
    s.src = h + 'js';
    document.head.appendChild(s);
  };
  document.head.appendChild(l);
})();

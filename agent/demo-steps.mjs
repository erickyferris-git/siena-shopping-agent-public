// Demo steps for the store's demo panel (widget/siena-demo.js), read from the demo guide itself
// (siena-product-os/shopping-agent-demo.html, live at productos.ferrisworks.dev), so the guide stays the one source.
//
//   GET /demo-steps -> { acts: [{ id, num, title, start, external, steps: [{ id, do, see, link }] }] }
//
// parseGuide(html) reads each <section class="act"> with steps: its number and title, and each
// <li class="step" data-id> with its "do" and "You'll see" text as plain text (<q> becomes curly quotes) and the first
// link in the "do". start is where the act begins: store acts reset the store tab first (?siena_reset=1, the same
// links as the guide's "Reset for testing"); Act 4 resets and then goes on to Maya's DM (siena_go, widget/siena-chat.js).
// Other acts (report, Product OS) start at their first link and open in a new tab (external).
// The guide is fetched at most every 5 minutes; if a fetch fails the last good copy is served.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rarr: '→', larr: '←', middot: '·', mdash: '—', ndash: '–', hellip: '…' };
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ENTITIES[e.toLowerCase()] ?? m;
});
export const toText = (html) => decode(String(html ?? '')
  .replace(/<q>/g, '“').replace(/<\/q>/g, '”')
  .replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

export function parseGuide(html, { base, storeUrl, publicUrl }) {
  const abs = (href) => { try { return new URL(decode(href), base).href; } catch { return null; } };
  const store = (path) => `${storeUrl}${path}`;
  const STARTS = {
    'new-shopper': store('/products/tour-skort-lush-out?siena_reset=1'),
    'order-change': store('/?siena_reset=1'),
    rules: store('/products/velocity-hoodie-graphite?siena_reset=1'),
    // The DM page is another origin, so it gets demo mode in its own address.
    maya: store(`/?siena_reset=1&siena_go=${encodeURIComponent(`${publicUrl}/demo/maya?siena_demo=1`)}`),
  };
  const acts = [];
  for (const sec of String(html).split(/<section class="act"/).slice(1)) {
    const id = (sec.match(/^\s*id="([a-z0-9-]+)"/) ?? [])[1];
    const steps = [...sec.matchAll(/<li class="step" data-id="([a-z0-9]+)">([\s\S]*?)<\/li>/g)].map(([, sid, body]) => {
      const doHtml = (body.match(/<p class="do">([\s\S]*?)<\/p>/) ?? [])[1] ?? '';
      const seeHtml = (body.match(/<p class="see">([\s\S]*?)<\/p>/) ?? [])[1] ?? '';
      const href = (doHtml.match(/<a [^>]*href="([^"]+)"/) ?? [])[1];
      return { id: sid, do: toText(doHtml), see: toText(seeHtml.replace(/<b>You'll see<\/b>/, '')), link: href ? abs(href) : null };
    });
    if (!id || !steps.length) continue;
    const num = toText((sec.match(/<span class="num">([\s\S]*?)<\/span>/) ?? [])[1]);
    const title = toText((sec.match(/<h2>([\s\S]*?)<\/h2>/) ?? [])[1]);
    const open = (sec.match(/<div class="open"[^>]*>\s*<a [^>]*href="([^"]+)"/) ?? [])[1];
    const start = STARTS[id] ?? (open ? abs(open) : steps.find((s) => s.link)?.link ?? null);
    acts.push({ id, num, title, start, external: !STARTS[id], steps });
  }
  return { acts };
}

export function createDemoSteps({ url, storeUrl, publicUrl, fetchImpl = fetch, ttlMs = 5 * 60_000, now = () => Date.now() }) {
  let cache = null; // { at, data }
  return async function get() {
    if (cache && now() - cache.at < ttlMs) return cache.data;
    try {
      const r = await fetchImpl(url, { headers: { 'User-Agent': 'siena-demo-steps' } });
      if (!r.ok) throw new Error(`guide ${r.status}`);
      const data = parseGuide(await r.text(), { base: url, storeUrl, publicUrl });
      if (!data.acts.length) throw new Error('guide has no steps');
      cache = { at: now(), data };
    } catch (e) {
      if (!cache) throw e;
      cache.at = now() - ttlMs + 30_000; // retry in 30 s, serve the last good copy meanwhile
    }
    return cache.data;
  };
}

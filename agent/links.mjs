// DM short links and the simulated DM page for demos. Served on the tunnel host directly, not through the app proxy.
//
//   GET /p/<code>        The DM short link (badbirdie.link/p/Lx9k in the synthetic data). Serves Open Graph tags so a
//                        real Instagram DM shows a product preview, then sends the browser to the product page with
//                        ?siena=<token>. The widget picks the token up from there.
//                        ?add=<variant id> first adds that variant through Shopify's /cart/add, then returns to the same
//                        product page with the token. Only variants of the link's own product are accepted.
//   GET /demo/<ref>      The customer's latest DM conversation that carried a token, drawn as a phone DM thread in the
//                        familiar social-app style (header, grey and gradient bubbles, quick replies, composer). Labeled as
//                        simulated; no platform name or logo. A comment-to-DM campaign (conversation.campaign) opens with
//                        the brand's post, her keyword comment and the code card. The linked product shows as a card with
//                        her saved size preselected. Everything answers in the thread: "Add <size> to cart" replies with a
//                        bag link that does the real add (a Shopify cart can't be filled from another site), and "How does
//                        it fit?" answers from the brand's fit note and her own exchange history. On desktop the thread
//                        sits in a phone frame; on a phone it is full screen.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function loadLinkData(root = join(process.cwd(), 'brands', 'badbirdie', 'synthetic')) {
  const read = (f) => JSON.parse(readFileSync(join(root, f), 'utf8'));
  const tokens = read('dm-tokens.json');
  const byCode = new Map(tokens.filter((t) => t.shortUrl).map((t) => [t.shortUrl.split('/').pop(), t]));
  const customers = Object.fromEntries(read('customers.json').map((c) => [c.ref, c]));
  const config = read('store-config.json');
  return { byCode, tokens, conversations: read('conversations.json'), customers, orders: read('orders.json'), fitNotes: config.fitNotes ?? [] };
}

// The brand's fit note for a product handle (store-config fitNotes, the same notes the agent reads).
export function fitNoteFor(fitNotes, handle) {
  return (fitNotes ?? []).find((n) => new RegExp(n.match).test(handle ?? ''))?.note ?? null;
}

// Her exchange in the same product line: a free replacement line after a paid line of the same product in another size.
export function swapFor(orders, ref, fitNotes, handle) {
  const note = (fitNotes ?? []).find((n) => new RegExp(n.match).test(handle ?? ''));
  if (!note) return null;
  const re = new RegExp(note.match);
  const lines = (orders ?? []).filter((o) => o.customerRef === ref)
    .flatMap((o) => (o.lines ?? []).map((l) => ({ ...l, at: o.processedAt })))
    .filter((l) => re.test(l.handle)).sort((a, b) => a.at.localeCompare(b.at));
  for (const swap of lines.filter((l) => l.price === 0)) {
    const from = lines.find((l) => l.handle === swap.handle && l.price > 0 && l.at < swap.at && l.variantTitle !== swap.variantTitle);
    if (from) return { from: from.variantTitle, to: swap.variantTitle, name: swap.title.split(' - ').slice(1).join(' - ') || swap.title, month: MONTHS[new Date(swap.at).getUTCMonth()] };
  }
  return null;
}

// Her saved size for this kind of product: customers.json sizes are keyed by product kind (top, skort, pant).
// Also used by the chat's DM greeting (agent/chat.mjs), so the DM page and the store chat pick the same size.
export function sizedVariant(customer, p) {
  if (!customer?.sizes || !p?.variants?.length) return null;
  const hay = `${p.type ?? ''} ${p.title ?? ''} ${p.handle ?? ''}`.toLowerCase();
  const key = Object.keys(customer.sizes).find((k) => hay.includes(k));
  if (!key) return null;
  const norm = (x) => String(x).toLowerCase().replace(/[\s"]/g, '');
  const want = [customer.sizes[key]].flat().map(norm); // pant sizes are ['27"', 'M'], variant title '27" / M'
  return p.variants.find((v) => v.available && [want.join('/'), want.at(-1)].includes(norm(v.size))) ?? null;
}

export function createLinks({ data = loadLinkData(), storeUrl, publicUrl, catalog }) {
  const shortFor = (token) => [...data.byCode].find(([, t]) => t.token === token)?.[0] ?? null;

  async function productFor(handle) {
    try { return (await catalog()).get(handle) ?? null; } catch { return null; }
  }

  async function redirect(code, { add = null } = {}) {
    const t = data.byCode.get(code);
    if (!t || t.target?.type !== 'product') return null;
    const p = await productFor(t.target.handle);
    const page = `/products/${t.target.handle}?siena=${encodeURIComponent(t.token)}`;
    const variant = add && p?.variants?.find((v) => String(v.id) === String(add));
    const dest = variant
      ? `${storeUrl}/cart/add?id=${variant.id}&quantity=1&return_to=${encodeURIComponent(page)}`
      : `${storeUrl}${page}`;
    const title = p?.title ?? 'Bad Birdie';
    return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta property="og:type" content="product"><meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(p ? `$${p.price} at Bad Birdie` : 'Bad Birdie')}">
${p?.image ? `<meta property="og:image" content="${esc(p.image.replace(/width=\d+/, 'width=1200'))}">` : ''}
<meta http-equiv="refresh" content="0;url=${esc(dest)}">
<script>location.replace(${JSON.stringify(dest)})</script></head>
<body><a href="${esc(dest)}">Continue to ${esc(title)}</a></body></html>`;
  }

  // The fit answer, built only from the brand's fit note, her saved size and her own exchange.
  function fitAnswer(p, sized, note, swap) {
    const line = (p?.title ?? '').split(' - ')[0] || 'This style';
    const parts = [];
    if (note) parts.push(`The ${line} ${note.charAt(0).toLowerCase()}${note.slice(1)}`);
    if (swap) parts.push(`You swapped your ${swap.name} from ${swap.from} to ${swap.to} in ${swap.month}, so the **${swap.to}** is your size here.`);
    else if (sized) parts.push(`Your saved size is **${sized.size}**, so that's the one I'd pick.`);
    if (sized) parts.push(`The ${sized.size} is in stock. Want me to add it?`);
    else parts.push('Your usual size is sold out in this one right now. Ask here and I can suggest a close match.');
    return parts.join(' ');
  }

  async function demo(ref) {
    const c = data.customers[ref];
    if (!c) return null;
    const conv = data.conversations
      .filter((x) => x.customerRef === ref && x.channel === 'ig_dm' && x.tokens?.length)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
    if (!conv) return null;
    const token = data.tokens.find((t) => t.token === conv.tokens.at(-1));
    const code = shortFor(token.token);
    const link = `${publicUrl}/p/${code}`;
    const p = await productFor(token.target?.handle);
    const sized = sizedVariant(c, p);
    const note = fitNoteFor(data.fitNotes, token.target?.handle);
    const swap = swapFor(data.orders, ref, data.fitNotes, token.target?.handle);
    const when = new Date(conv.createdAt).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' });
    const money = (n) => `$${Number(n).toFixed(Number(n) % 1 ? 2 : 0)}`;
    const camp = conv.campaign ?? null;
    const brand = 'Bad Birdie', handle = 'badbirdie';
    const icon = (d, w = 24) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

    const sizes = (p?.variants ?? []).filter((v) => v.available);
    const why = swap ? `You swapped to ${swap.to} in the ${swap.name}` : sized ? `Your saved size is ${sized.size}` : '';

    // Items in thread order; each is a bubble or card on one side. Grouping and the brand avatar are worked out after.
    const items = [];
    if (camp) {
      items.push({ side: 'out', kind: 'post', html: `<div class="post">
  <div class="post-head"><span class="av sm">B</span><b>${esc(handle)}</b></div>
  <div class="post-art"><span class="post-kicker">Holiday ${new Date(conv.createdAt).getUTCFullYear()}</span><span class="post-title">${esc(camp.post?.title ?? 'Gift Guide')}</span><span class="post-cta">Comment <b>${esc(camp.keyword)}</b> for the code</span></div>
  <p class="post-cap"><b>${esc(handle)}</b> ${esc(camp.post?.caption ?? '')}</p>
</div>` });
      items.push({ side: 'out', kind: 'comment', label: 'You commented on their post', html: `<div class="b">${esc(camp.keyword)}</div>` });
    }
    const msgs = conv.messages.map((m) => (Array.isArray(m) ? { role: m[0], text: m[1] } : m));
    msgs.forEach(({ role, text }, i) => {
      const mine = role === 'customer'; // the page is the shopper's phone
      const body = esc(text).replace(/\S*badbirdie\.link\/p\/\w+/g, `<a href="${esc(link)}">${esc(link.replace(/^https?:\/\//, ''))}</a>`);
      items.push({ side: mine ? 'out' : 'in', kind: 'msg', label: camp && i === 0 && !mine ? 'Replied to your comment' : null, html: `<div class="b">${body}</div>` });
      if (camp && i === 0 && !mine) {
        items.push({ side: 'in', kind: 'card', html: `<div class="card code-card">
  <div class="card-body"><span class="code-label">Your code</span><span class="code" id="code">${esc(camp.code)}</span><span class="card-sub">${esc(camp.offer ?? '')}</span></div>
  <button type="button" class="card-btn" id="copy" data-code="${esc(camp.code)}">Copy code</button>
</div>` });
      }
      if (!mine && /badbirdie\.link\/p\//.test(text) && p) {
        items.push({ side: 'in', kind: 'card', html: `<div class="card product">
  <a class="card-img" href="${esc(link)}">${p.image ? `<img src="${esc(p.image.replace(/width=\d+/, 'width=600'))}" alt="">` : ''}${sized && sizes.length > 1 ? `<span class="badge">Your size: ${esc(sized.size)}</span>` : ''}</a>
  <div class="card-body">
    <a class="card-title" href="${esc(link)}">${esc(p.title)}</a>
    <span class="card-price">${esc(money(p.price))}${p.compareAtPrice ? ` <s>${esc(money(p.compareAtPrice))}</s>` : ''}${camp && !p.compareAtPrice ? ` · ${esc(money(p.price * 0.75))} with ${esc(camp.code)}` : ''}</span>
    ${sizes.length ? '' : '<span class="card-sub">Sold out</span>'}
    ${why && sized ? `<span class="card-why">${esc(why)}</span>` : ''}
    ${sizes.length > 1 ? `<div class="sizes" role="group" aria-label="Size for ${esc(p.title)}">${sizes.map((v) => `<button type="button" class="sz" data-variant="${esc(v.id)}" aria-pressed="${sized && v.id === sized.id}">${esc(v.size)}</button>`).join('')}</div>` : ''}
  </div>
  ${sizes.length ? `<button type="button" class="card-btn primary" id="add" data-variant="${esc(sized?.id ?? (sizes.length === 1 ? sizes[0].id : ''))}">${sized ? `Add ${esc(sized.size)} to cart` : 'Add to cart'}</button>` : ''}
  <a class="card-btn" href="${esc(link)}">View on site</a>
</div>` });
      }
    });

    const thread = items.map((it, i) => {
      const prev = items[i - 1], next = items[i + 1];
      const first = !prev || prev.side !== it.side || it.label, last = !next || next.side !== it.side || next.label;
      const avatar = it.side === 'in' ? `<span class="slot">${last ? '<span class="av sm">B</span>' : ''}</span>` : '';
      return `${it.label ? `<div class="ctx ${it.side}">${esc(it.label)}</div>` : ''}<div class="row ${it.side} k-${it.kind}${first ? ' first' : ''}${last ? ' last' : ''}">${avatar}${it.html}</div>`;
    }).join('\n');

    const client = { link, title: p?.title ?? '', code: camp?.code ?? '', fit: fitAnswer(p, sized, note, swap), variants: Object.fromEntries(sizes.map((v) => [v.id, v.size])) };
    const replies = [`<button type="button" class="qr" data-ask="fit">How does it fit?</button>`, sized ? `<button type="button" class="qr" data-ask="add">Add ${esc(sized.size)} to cart</button>` : ''].join('');

    return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(handle)} · Messages</title>
<style>
  * { box-sizing:border-box; } html,body { margin:0; }
  :root { --ink:#000; --muted:#737373; --line:#dbdbdb; --in:#efefef; --blue:#0095f6; --out:linear-gradient(160deg,#a033ff 0%,#5b51f0 45%,#0095f6 100%); }
  body { background:#fff; color:var(--ink); font:15px/1.34 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif; -webkit-font-smoothing:antialiased; }
  button { font:inherit; color:inherit; cursor:pointer; }
  .screen { height:100vh; height:100dvh; display:flex; flex-direction:column; max-width:480px; margin:0 auto; background:#fff; position:relative; }
  .status { display:none; }

  /* Header */
  .top { display:flex; align-items:center; gap:10px; padding:8px 12px 8px 6px; border-bottom:1px solid var(--line); background:#fff; flex:none; }
  .top .back { border:0; background:none; padding:6px; display:grid; place-items:center; }
  .top .who { display:flex; flex-direction:column; min-width:0; flex:1; line-height:1.2; }
  .top .who b { font-size:16px; display:flex; align-items:center; gap:4px; }
  .top .who span { font-size:12px; color:var(--muted); }
  .top .acts { display:flex; gap:14px; }
  .tick { width:14px; height:14px; border-radius:50%; background:var(--blue); display:inline-grid; place-items:center; }
  .av { width:44px; height:44px; flex:none; border-radius:50%; background:#111; color:#fff; display:grid; place-items:center; font:700 17px/1 Georgia,serif; box-shadow:0 0 0 2px #fff, 0 0 0 4px #e1306c; }
  .av.sm { width:28px; height:28px; font-size:12px; box-shadow:none; }
  .av.lg { width:88px; height:88px; font-size:34px; box-shadow:none; }

  /* Thread */
  .thread { flex:1; min-height:0; overflow-y:auto; padding:0 12px 12px; display:flex; flex-direction:column; scroll-behavior:smooth; }
  .thread > * { flex-shrink:0; }
  .intro { display:flex; flex-direction:column; align-items:center; text-align:center; padding:28px 0 18px; gap:2px; }
  .intro b { font-size:20px; margin-top:10px; }
  .intro span { color:var(--muted); font-size:14px; }
  .intro .pill { margin-top:12px; border:0; background:var(--in); border-radius:8px; padding:7px 16px; font-weight:600; font-size:14px; }
  .intro .sim { margin-top:14px; font-size:12px; color:var(--muted); background:#fafafa; border:1px solid var(--line); border-radius:999px; padding:4px 10px; }
  .time { align-self:center; font-size:12px; color:var(--muted); font-weight:600; margin:10px 0 8px; }
  .ctx { font-size:12px; color:var(--muted); margin:10px 0 4px; }
  .ctx.out { align-self:flex-end; margin-right:4px; } .ctx.in { margin-left:38px; }
  .row { display:flex; align-items:flex-end; gap:8px; margin-top:2px; max-width:100%; }
  .row.first { margin-top:8px; }
  .row.out { justify-content:flex-end; }
  .slot { width:28px; flex:none; }
  .b { max-width:min(78%, 300px); padding:8px 12px; border-radius:22px; white-space:pre-wrap; overflow-wrap:anywhere; }
  .in .b { background:var(--in); }
  .out .b { background:var(--out); background-attachment:fixed; color:#fff; }
  .in:not(.first) .b { border-top-left-radius:6px; } .in:not(.last) .b { border-bottom-left-radius:6px; }
  .out:not(.first) .b { border-top-right-radius:6px; } .out:not(.last) .b { border-bottom-right-radius:6px; }
  .b a { color:inherit; text-decoration:underline; }
  .b strong { font-weight:650; }
  .typing { display:flex; gap:4px; padding:13px 14px; }
  .typing i { width:7px; height:7px; border-radius:50%; background:#8e8e8e; animation:dot 1s infinite ease-in-out; }
  .typing i:nth-child(2) { animation-delay:.15s; } .typing i:nth-child(3) { animation-delay:.3s; }
  @keyframes dot { 0%,60%,100% { opacity:.35; transform:none; } 30% { opacity:1; transform:translateY(-3px); } }

  /* Their post, shared into the thread */
  .post { width:220px; border-radius:18px; overflow:hidden; border:1px solid var(--line); background:#fff; }
  .post-head { display:flex; align-items:center; gap:8px; padding:8px 10px; font-size:13px; }
  .post-art { aspect-ratio:1; display:flex; flex-direction:column; justify-content:center; align-items:center; gap:6px; text-align:center; padding:18px;
    background:radial-gradient(70% 60% at 30% 25%, #2e6b4a 0%, transparent 70%), radial-gradient(60% 60% at 80% 85%, #8c1d2c 0%, transparent 70%), #163a2a; color:#f7efe2; }
  .post-kicker { font-size:10px; letter-spacing:.18em; text-transform:uppercase; opacity:.8; }
  .post-title { font:italic 600 30px/1.05 Georgia,"Times New Roman",serif; }
  .post-cta { margin-top:8px; font-size:12px; background:#f7efe2; color:#163a2a; border-radius:999px; padding:5px 12px; }
  .post-cap { margin:0; padding:8px 10px 10px; font-size:13px; line-height:1.35; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }

  /* Cards the brand sends: code and product */
  .card { width:min(260px, 78%); border-radius:18px; overflow:hidden; background:#fff; border:1px solid var(--line); display:flex; flex-direction:column; }
  .card-body { padding:12px 14px; display:flex; flex-direction:column; gap:3px; }
  .card-btn { display:block; width:100%; border:0; border-top:1px solid var(--line); background:#fff; padding:11px; text-align:center; font-weight:600; font-size:14px; color:var(--ink); text-decoration:none; }
  .card-btn.primary { color:var(--blue); }
  .card-btn:disabled { color:var(--muted); cursor:default; }
  .card-btn:not(:disabled):active { background:#fafafa; }
  .code-card .card-body { align-items:center; text-align:center; padding:16px 14px; background:#fafafa; }
  .code-label { font-size:11px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); }
  .code { font:700 26px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace; letter-spacing:.08em; border:1.5px dashed #c7c7c7; border-radius:10px; padding:4px 14px; margin:4px 0; }
  .card-sub, .card-why { font-size:13px; color:var(--muted); }
  .card-why { color:#1d7a46; display:flex; gap:6px; align-items:center; }
  .card-why::before { content:""; width:6px; height:6px; border-radius:50%; background:#22a35a; flex:none; }
  .card-img { position:relative; display:block; aspect-ratio:4/3; background:#f2f2f2; }
  .card-img img { width:100%; height:100%; object-fit:cover; display:block; }
  .badge { position:absolute; left:10px; top:10px; background:#fff; border-radius:999px; padding:4px 10px; font-size:12px; font-weight:650; box-shadow:0 1px 4px rgba(0,0,0,.15); color:#000; }
  .card-title { font-weight:650; color:inherit; text-decoration:none; }
  .card-price { font-size:14px; } .card-price s { color:var(--muted); }
  .sizes { display:flex; gap:6px; flex-wrap:wrap; margin-top:8px; }
  .sz { min-width:38px; height:34px; padding:0 10px; border-radius:10px; border:1px solid var(--line); background:#fff; font-size:14px; font-weight:600; }
  .sz[aria-pressed="true"] { background:#000; border-color:#000; color:#fff; }
  .shake { animation:shake .3s; }
  @keyframes shake { 25% { transform:translateX(-4px); } 75% { transform:translateX(4px); } }

  /* Quick replies and composer */
  .qrs { display:flex; gap:8px; padding:8px 12px 0; overflow-x:auto; justify-content:flex-end; flex:none; scrollbar-width:none; }
  .qrs[hidden] { display:none; }
  .qr { flex:none; border:1px solid var(--line); background:#fff; border-radius:999px; padding:8px 14px; font-size:14px; font-weight:600; color:var(--blue); }
  .composer { display:flex; align-items:center; gap:10px; margin:8px 12px calc(10px + env(safe-area-inset-bottom)); padding:5px 14px 5px 5px; border-radius:999px; background:var(--in); flex:none; }
  .cam { width:34px; height:34px; border-radius:50%; background:var(--blue); color:#fff; display:grid; place-items:center; flex:none; }
  .composer input { flex:1; min-width:0; border:0; background:none; font:inherit; outline:none; color:var(--muted); }
  .composer .tools { display:flex; gap:12px; color:#000; }
  @media (prefers-reduced-motion: no-preference) { .pop { animation:pop .25s ease-out; } }
  @media (prefers-reduced-motion: reduce) { .typing i { animation:none; } .thread { scroll-behavior:auto; } }
  @keyframes pop { from { opacity:0; transform:translateY(6px); } }
  .caption { display:none; }

  /* Desktop: the thread sits in a phone on a warm backdrop */
  @media (min-width:700px) and (min-height:640px) {
    body { background:radial-gradient(40% 50% at 30% 40%, #fec79680, transparent 70%), radial-gradient(40% 50% at 70% 60%, #97bdff70, transparent 70%), #f3f0eb; min-height:100vh; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:18px; padding:32px 16px; }
    .phone { width:390px; height:min(844px, calc(100vh - 110px)); padding:12px; border-radius:58px; background:#111; box-shadow:0 0 0 2px #2a2a2a, 0 40px 80px -30px rgba(18,32,35,.55); position:relative; }
    .phone::before { content:""; position:absolute; top:22px; left:50%; width:110px; height:30px; margin-left:-55px; border-radius:20px; background:#000; z-index:5; }
    .screen { min-height:0; height:100%; max-width:none; border-radius:46px; overflow:hidden; }
    .status { display:flex; justify-content:space-between; align-items:center; padding:16px 30px 6px; font-size:14px; font-weight:600; flex:none; }
    .status span:last-child { letter-spacing:2px; font-size:11px; }
    .caption { display:block; font-size:13px; line-height:1.45; color:#5f6b6d; text-align:center; max-width:420px; margin:0; }
  }
</style></head><body>
<div class="phone"><div class="screen">
<div class="status" aria-hidden="true"><span>10:40</span><span>●●● ▮</span></div>
<header class="top">
  <button class="back" type="button" aria-label="Back">${icon('<path d="M15 5l-7 7 7 7"/>', 26)}</button>
  <span class="av" aria-hidden="true">B</span>
  <div class="who"><b>${esc(handle)} <span class="tick" aria-label="Verified">${icon('<path d="M6 12.5l4 4 8-9"/>', 10).replace('stroke="currentColor"', 'stroke="#fff"').replace('stroke-width="1.9"', 'stroke-width="3.5"')}</span></b><span>${esc(brand)} · Business chat</span></div>
  <div class="acts" aria-hidden="true">${icon('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z"/>')}${icon('<rect x="2" y="6" width="14" height="12" rx="3"/><path d="M16 10l6-3v10l-6-3"/>')}</div>
</header>
<div class="thread" id="thread" aria-live="polite">
  <div class="intro"><span class="av lg" aria-hidden="true">B</span><b>${esc(brand)}</b><span>${esc(handle)} · Golf apparel</span><button type="button" class="pill" tabindex="-1">View profile</button><span class="sim">Simulated DM for the Siena demo · ${esc(c.firstName)}'s phone</span></div>
  <div class="time">${esc(when)}</div>
${thread}
</div>
<div class="qrs" id="chips">${replies}</div>
<div class="composer" aria-hidden="true"><span class="cam">${icon('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>', 18)}</span><input placeholder="Message..." disabled tabindex="-1"><span class="tools">${icon('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>', 22)}${icon('<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="9" cy="9" r="1.6"/><path d="M21 15l-5-5-9 9"/>', 22)}${icon('<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 007 0M9 9.5h.01M15 9.5h.01"/>', 22)}</span></div>
</div></div>
<p class="caption">${camp ? `${esc(c.firstName)} commented ${esc(camp.keyword)} on the ${esc((camp.post?.title ?? 'campaign').replace(/^the /i, ''))} post and the brand DM'd her the code. ` : ''}Pick a size, add to cart or ask how it fits, all in the thread. The product link continues on the store with the chat. Simulated for the Siena demo.</p>
<script>
(function () {
  var D = ${JSON.stringify(client).replace(/</g, '\\u003c')};
  var log = document.getElementById('thread'), add = document.getElementById('add'), chips = document.getElementById('chips'), copy = document.getElementById('copy');
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function render(node, text) { node.innerHTML = String(text).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }).replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>'); }
  function bottom() { log.scrollTop = log.scrollHeight; }
  // Append a bubble, regrouping with the row before it the way the server did.
  function row(side, node) {
    var prev = log.lastElementChild, same = prev && prev.classList.contains('row') && prev.classList.contains(side);
    if (same) prev.classList.remove('last');
    var r = el('div', 'row ' + side + (same ? '' : ' first') + ' last pop');
    if (side === 'in') {
      if (same) { var s = prev.querySelector('.slot'); if (s) s.innerHTML = ''; }
      var slot = el('span', 'slot'); slot.appendChild(el('span', 'av sm', 'B')); r.appendChild(slot);
    }
    r.appendChild(node); log.appendChild(r); bottom(); return r;
  }
  function say(text) { var b = el('div', 'b'); render(b, text); return row('out', b); }
  function reply(text, then) {
    var t = el('div', 'b typing'); t.innerHTML = '<i></i><i></i><i></i>'; t.setAttribute('aria-label', 'typing');
    var r = row('in', t);
    setTimeout(function () { t.className = 'b'; t.removeAttribute('aria-label'); render(t, text); r.classList.add('pop'); bottom(); if (then) then(); }, 900);
  }
  var sizes = document.querySelector('.sizes'), chosen = add && add.dataset.variant;
  function label() { if (add && !add.disabled) add.textContent = chosen && D.variants[chosen] && sizes ? 'Add ' + D.variants[chosen] + ' to cart' : 'Add to cart'; }
  if (sizes) sizes.addEventListener('click', function (e) {
    var b = e.target.closest('.sz'); if (!b) return;
    chosen = b.dataset.variant;
    sizes.querySelectorAll('.sz').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
    label();
    var q = chips && chips.querySelector('[data-ask="add"]'); if (q) q.textContent = 'Add ' + D.variants[chosen] + ' to cart';
  });
  function addToBag() {
    if (!add || add.disabled) return;
    if (!chosen) { sizes.classList.remove('shake'); void sizes.offsetWidth; sizes.classList.add('shake'); return; }
    var size = D.variants[chosen];
    add.disabled = true; add.textContent = 'Added to cart ✓';
    if (sizes) sizes.querySelectorAll('.sz').forEach(function (x) { x.disabled = true; });
    var q = chips && chips.querySelector('[data-ask="add"]'); if (q) { q.remove(); if (!chips.children.length) chips.hidden = true; }
    reply('Added ' + D.title + (size ? ' in ' + size : '') + ' to your bag.' + (D.code ? ' Use ' + D.code + ' at checkout.' : ''), function () {
      var c = el('div', 'card'); var a = el('a', 'card-btn primary', 'View bag'); a.href = D.link + '?add=' + encodeURIComponent(chosen); c.appendChild(a);
      row('in', c);
    });
  }
  if (add) add.addEventListener('click', addToBag);
  if (copy) copy.addEventListener('click', function () {
    var done = function () { copy.textContent = 'Copied ✓'; setTimeout(function () { copy.textContent = 'Copy code'; }, 1600); };
    try { navigator.clipboard.writeText(copy.dataset.code).then(done, done); } catch (e) { done(); }
  });
  // Open at the latest message, like a chat; again once the product photo has its height.
  bottom(); log.querySelectorAll('img').forEach(function (i) { i.addEventListener('load', bottom); });
  if (chips) chips.addEventListener('click', function (e) {
    var b = e.target.closest('.qr'); if (!b) return;
    var ask = b.dataset.ask; b.remove(); if (!chips.children.length) chips.hidden = true;
    say(b.textContent);
    if (ask === 'add') { setTimeout(addToBag, 300); return; }
    reply(D.fit);
  });
})();
</script>
<script src="${esc(publicUrl)}/widget/siena-demo.js" data-host="${esc(publicUrl)}" data-act="maya"></script>
</body></html>`;
  }

  return { redirect, demo, shortFor };
}

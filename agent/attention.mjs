// What needs attention: turns a buildMetrics report into a short, ranked list of things to act on.
// Each item is one finding with its number, why it matters, the action, and the owner (Product OS roles,
// siena-product-os data/org.json). Plain code, no LLM.
//
// buildAttention(report) -> { items: [{ id, level, finding, why, action, owner, see, basis, line }], onTrack: [string], tooThin: [string] }
//   tooThin  checks with far too little data to say anything (under a third of their minimum sample); listed, not judged
//   level  'act'   the line is crossed and there's enough data to trust it
//          'watch' worth a look: crossed on thin data, or moving the wrong way
//   see    the page section that holds the detail (an id on agent/metrics-page.mjs)
//   basis  the sample behind the number, so nobody acts on five sessions
//
// Lines come from Product OS metrics (data/metrics.json) where one exists. The rest are marked proposed in `line`.

const n0 = (v) => Number(v).toLocaleString('en-US');
const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);
const OWNER = { shopping: 'Shopping PM', channels: 'Channels PM', eng: 'Director of Engineering', support: 'Support PM', deploy: 'Deployment lead', record: 'Record PM' };
const MIN = { sessions: 100, carts: 30, maps: 30, waitlist: 5, handoffs: 10, chats: 150 };


const SMALL = new Set(['and', 'for', 'the', 'of', 'in']);
const CAPS = new Set(['sl', 'ss', 'ls', 'qz']);
const words = (h) => String(h).split('-').map((w, i) => (CAPS.has(w) ? w.toUpperCase() : i && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
// "tour-skort-graystone M" -> "Tour Skort Graystone, M"; "black-friday" -> "Black Friday"
const label = (h) => { const [handle, size] = String(h).split(' '); return `${words(handle)}${size ? `, ${size}` : ''}`; };

export function buildAttention(r) {
  const items = [];
  const onTrack = [];
  const add = (x) => items.push(x);
  const sessions = r.recognition.sessions;
  const thin = (n, min) => n < min;
  const tooThin = [];
  const skip = (name, n, min) => { if (n < min / 3) { tooThin.push(`${name} (${n} so far, ${min} needed)`); return true; } return false; };

  // 1. Siena-only recognition: the shared record bet's main metric (Product OS).
  const so = r.recognition.sienaOnlyPct;
  if (so != null) {
    const basis = `${n0(sessions)} chats`;
    if (so < 15) add({ id: 'recognition', level: so < 5 || !thin(sessions, MIN.sessions) ? 'act' : 'watch',
      finding: `Only ${so}% of shoppers were recognized through Siena alone, under the 15% target${so < 5 ? ' and the 5% stop point' : ''}.`,
      why: 'This shows how many shoppers the store knows only because of Siena, which Shopify and Klaviyo can\'t match. Under 5% after 90 days, we stop adding data sources and the Shopping Agent sells as a basic add-on.',
      action: 'Send more DM links, and send them after a product question, not on first contact.', owner: OWNER.record, see: 'known', basis, line: '15%, stop under 5% (product plan)' });
    else onTrack.push(`Known only through Siena: ${so}%`);
  }

  // 2. Reply time.
  const p90 = r.perf.p90ms;
  if (p90 != null) {
    const s = Math.round(p90 / 100) / 10;
    if (s > 8) add({ id: 'latency', level: thin(r.context.turns, MIN.sessions) ? 'watch' : 'act',
      finding: `Replies are slow: 1 in 10 takes longer than ${s} seconds. The target is under 8.`,
      why: 'Shoppers leave while they wait, and replies slow down further on busy days.',
      action: 'Keep product details on hand between chats instead of looking them up every time. Keep stock checks live. If replies are still slow, test the faster, cheaper model and switch if its answers score as well (4.3 of 5 or better).', owner: OWNER.eng, see: 'trends', basis: `${n0(r.context.turns)} replies`, line: 'under 8 seconds for 9 in 10 replies (product plan)' });
    else onTrack.push(`9 in 10 replies under ${s} seconds`);
  }

  // 3. Final sale not disclosed: a policy and trust risk, any count matters.
  const flags = r.interestsOffers?.offers?.flags ?? {};
  if (flags.final_sale_unsaid) add({ id: 'final-sale', level: 'act',
    finding: `${flags.final_sale_unsaid} replies showed a sale item without saying it's final sale.`,
    why: 'Shoppers who find out after buying that they can\'t return it ask for refunds and leave bad reviews.',
    action: 'Read those chats, then tighten the agent\'s instructions so it always says final sale. Rerun the test questions before and after.', owner: OWNER.shopping, see: 'offers', basis: `${n0(r.context.turns)} replies`, line: 'zero (new)' });
  if (flags.code_unprompted) add({ id: 'code-unprompted', level: 'watch',
    finding: `${flags.code_unprompted} replies offered a discount code nobody asked for.`,
    why: 'A code nobody asked for gives away money on a sale that would have happened anyway.',
    action: 'Read those chats to see which code and why. If it keeps happening, add a test question for it.', owner: OWNER.shopping, see: 'offers', basis: `${n0(r.context.turns)} replies`, line: 'zero (new)' });

  // 4. Unmet demand: what shoppers wait for.
  const waitlist = Object.entries(r.trends?.demand?.waitlist ?? {}).sort((a, b) => b[1] - a[1]);
  if (waitlist.length && waitlist[0][1] >= MIN.waitlist) {
    const [[top, n], ...rest] = waitlist;
    add({ id: 'demand', level: 'act',
      finding: `${n} shoppers are waiting for ${label(top)}${rest.length ? `, then ${label(rest[0][0])} (${rest[0][1]})` : ''}.`,
      why: 'Each one is a sale the store can still make if stock comes back, or lose to another brand if it doesn\'t.',
      action: 'Share the waitlist with the brand to confirm the restock and the order quantity. Point waiting shoppers to an in-stock alternative.', owner: OWNER.deploy, see: 'demand', basis: `${waitlist.reduce((t, [, c]) => t + c, 0)} waitlist requests`, line: 'under 5 shoppers waiting on one size (new)' });
  }

  // 5. Size table gaps: brands shoppers name that the table can't map.
  const maps = r.sizing.mapSizeCalls;
  if (maps && !skip('Brands we can compare sizes with', maps, MIN.maps)) {
    const missPct = pct(r.sizing.noMatchFallback, maps);
    const missing = Object.entries(r.sizing.byBrand ?? {}).filter(([k]) => k.startsWith('other: ')).sort((a, b) => b[1] - a[1]).slice(0, 2);
    if (missPct > 25) add({ id: 'size-gaps', level: thin(maps, MIN.maps) ? 'watch' : 'act',
      finding: `In ${missPct}% of size questions, the shopper named a brand we can't compare sizes with${missing.length ? `, mostly ${missing.map(([k, c]) => `${k.slice(7)} (${c})`).join(' and ')}` : ''}.`,
      why: 'Then the agent can only point to the size chart, and that\'s where wrong sizes and returns come from.',
      action: `Add ${missing.map(([k]) => k.slice(7)).join(' and ') || 'the most named brands'} to the size comparison table next.`, owner: OWNER.shopping, see: 'demand', basis: `${n0(maps)} size questions`, line: 'under 25% with no match (new)' });
    else onTrack.push(`Sizes compared for ${100 - missPct}% of brands named`);
  }

  // 6. Mapped sizes kept: early read on fit returns.
  const mapped = r.sizing.addToCartAfterMap, kept = r.sizing.keptMappedSize;
  if (mapped && !skip('Compared sizes kept', mapped, MIN.carts)) {
    const k = pct(kept, mapped);
    if (k < 70) add({ id: 'mapped-kept', level: thin(mapped, MIN.carts) ? 'watch' : 'act',
      finding: `When the agent picked a size by comparing with another brand, shoppers kept that size only ${k}% of the time (${kept} of ${mapped}).`,
      why: 'If shoppers change the size, the comparison is probably wrong. Fewer returns for fit is what brands pay us for at renewal.',
      action: 'Look at which sizes shoppers picked instead, brand by brand, and fix the comparisons that are off.', owner: OWNER.shopping, see: 'known', basis: `${mapped} items added after a size comparison`, line: '70% or more kept (new)' });
  }
  const ks = r.cards.keptSuggestedPct;
  if (ks != null && ks >= 70) onTrack.push(`Shoppers kept the suggested size ${ks}% of the time`);

  // 7. Does knowing the shopper help? The proof for the shared record bet.
  const f = r.funnel;
  const h = f?.historyEffect;
  if (h?.used?.chats && h?.notUsed?.chats && !skip('Orders when history is used', h.notUsed.chats, 50)) {
    const used = h.used.orderPct, not = h.notUsed.orderPct, n = h.used.chats + h.notUsed.chats;
    const lift = not ? Math.round(((used - not) / not) * 100) : null;
    if (lift == null || lift < 20) add({ id: 'history-lift', level: thin(n, MIN.chats) || h.notUsed.chats < 50 ? 'watch' : 'act',
      finding: `Knowing the shopper's history isn't bringing more orders yet: ${used}% of chats end in an order when the agent used it, ${not}% when it didn't.`,
      why: 'Brands pay for the Shopping Agent because it uses what Siena knows about each shopper. The target is 20% more orders.',
      action: `Read chats where the agent used the shopper's history and they didn't buy. ${h.notUsed.chats < 50 ? `Only ${h.notUsed.chats} chats to compare with so far, so wait for more before deciding.` : 'Improve what the agent is told about the shopper before adding new data sources.'}`, owner: OWNER.shopping, see: 'funnel', basis: `${n0(n)} shopping chats with known shoppers`, line: '20% more orders (product plan)' });
    else onTrack.push(`${lift}% more orders when history is used`);
  }

  // 8. Highlights: keep or cut, but only once the holdout is big enough.
  const hl = r.interestsOffers?.highlights;
  if (hl?.shown?.sessions && !skip('Alerts, compared with shoppers who didn\'t see them', hl.holdout.sessions, 50)) {
    if (hl.holdout.sessions < 50) add({ id: 'highlights', level: 'watch',
      finding: `Sale and restock alerts look like they help (${hl.shown.ratePct}% added the item to cart, against ${hl.holdout.ratePct}% of shoppers who didn't see them), but only ${hl.holdout.sessions} shoppers didn't see them.`,
      why: 'With so few shoppers in the comparison group, a big gap can be chance. Keeping alerts on affects price and trust.',
      action: 'Keep holding alerts back from 1 in 10 shoppers. Decide once 50 or more have been held back.', owner: OWNER.shopping, see: 'offers', basis: `${hl.shown.sessions} saw alerts, ${hl.holdout.sessions} didn't`, line: '50 shoppers held back before deciding (new)' });
    else onTrack.push(`Alerts add ${hl.liftPts} points to add-to-cart`);
  }

  // 9. Rising topics: what shoppers suddenly ask about.
  // Needs a real prior week: a topic that went from nothing to something in a one-day range isn't a trend.
  const rising = (r.trends?.rising ?? []).filter((t) => t.changePts >= 5 && t.prior7Pct > 0 && t.topic !== 'other');
  if (rising.length) {
    const t = rising[0];
    add({ id: 'rising', level: 'watch',
      finding: `Questions about ${t.topic === 'black-friday' ? 'Black Friday' : t.topic} jumped to ${t.last7Pct}% of messages in the last 7 days, from ${t.prior7Pct}% the week before.`,
      why: 'A question many shoppers ask is one the store should answer before they ask.',
      action: t.topic === 'black-friday' || t.topic === 'discounts'
        ? 'Put the offer terms (BF25: 25% off full price, not on sale items, ends Mon Nov 30) in the greeting and suggested questions.'
        : 'Add a suggested question or a product page note that answers it.', owner: OWNER.shopping, see: 'trends', basis: 'last 7 days against the 7 before', line: 'no jump of 5 points or more (new)' });
  }

  // 9a. Themes the agent missed (agent/themes.mjs, the weekly read of what shoppers wrote). Up to two, largest first.
  for (const t of (r.themes?.themes ?? []).filter((x) => x.agent === 'missed' && x.questions >= 5).slice(0, 2)) {
    add({ id: `theme-${t.title}`, level: 'watch', finding: `${t.questions} questions about "${t.title}", and the agent couldn't help with most of them.`,
      why: t.why, action: t.recommendation, owner: t.owner, see: 'themes', basis: `${t.questions} questions in ${t.chats} chats, weekly read of ${r.themes.rows}`, line: 'themes the agent handles (weekly read)' });
  }

  // 9b. Offer questions in this range. On a sale weekend the share itself is the signal.
  const asked = r.questions.logged;
  const offerAsks = (r.questions.byTopic['black-friday'] ?? 0) + (r.questions.byTopic.discounts ?? 0);
  const offerPct = pct(offerAsks, asked);
  if (asked >= 50 && offerPct > 20) add({ id: 'offer-questions', level: 'act',
    finding: `${offerPct}% of questions are about Black Friday, codes or sales (${offerAsks} of ${asked}).`,
    why: 'Shoppers asking how the offer works are ready to buy. Each one who has to ask might stop there.',
    action: 'Put the BF25 terms (25% off full price, not on sale items, ends Mon Nov 30) in the chat greeting and the suggested questions.', owner: OWNER.shopping, see: 'questions', basis: `${n0(asked)} questions`, line: 'under 20% (new)' });

  // 10. Handoffs: volume and the leading reason.
  const hk = r.trends?.demand?.handoffGroups ?? {}; // grouped by agent/report.mjs handoffGroup, same as the page
  const handoffs = r.identity.handoffs;
  const per100 = sessions ? Math.round((1000 * handoffs) / sessions) / 10 : null;
  const [topKind, topN] = Object.entries(hk).sort((a, b) => b[1] - a[1])[0] ?? [];
  if (per100 != null && per100 > 10) add({ id: 'handoffs', level: 'act',
    finding: `${per100} of every 100 chats were passed to a person, over the 10 target. Top reason: ${topKind.toLowerCase()} (${topN} of ${handoffs}).`,
    why: 'Each one takes a person\'s time, and busy weekends run out of people first.',
    action: `Add a person to the support team for busy days, and teach the agent to handle ${topKind.toLowerCase()} cases itself.`, owner: OWNER.support, see: 'demand', basis: `${handoffs} chats passed to a person`, line: 'under 10 per 100 chats (new)' });
  else if (topKind && handoffs >= MIN.handoffs && topN / handoffs >= 0.3) add({ id: 'handoff-reason', level: 'watch',
    finding: `${Math.round((100 * topN) / handoffs)}% of chats passed to a person had the same reason: ${topKind.toLowerCase()} (${topN} of ${handoffs}).`,
    why: 'When one reason leads, the agent is usually missing one answer or one rule.',
    action: `Read those chats and give the agent what it needs to finish them itself.`, owner: OWNER.support, see: 'demand', basis: `${handoffs} chats passed to a person`, line: 'under 30% from one reason (new)' });
  if (per100 != null && per100 <= 10) onTrack.push(`${per100} of 100 chats passed to a person`);

  // 11. Cost.
  const cost = r.perf.costPerTurn;
  if (cost != null) {
    if (cost > 0.02) add({ id: 'cost', level: 'act', finding: `Each reply costs $${cost} in AI model fees, over the $0.02 target.`, why: 'The cost grows with every chat on busy days.', action: 'Test the next cheaper model and switch if its answers score as well (4.3 of 5 or better).', owner: OWNER.shopping, see: 'trends', basis: `${n0(r.context.turns)} replies`, line: 'under $0.02 a reply (product plan)' });
    else onTrack.push(`$${cost} in model fees per reply`);
  }

  const order = { act: 0, watch: 1 };
  items.sort((a, b) => order[a.level] - order[b.level]);
  // The offer-questions item already says what the rising discounts topic would.
  const out = items.some((i) => i.id === 'offer-questions') ? items.filter((i) => !(i.id === 'rising' && /discounts|black friday/i.test(i.finding))) : items;
  return { items: out, onTrack, tooThin };
}

// The agents inside the shared record: Support (tickets, DMs and review replies) and Social (Instagram DMs as a sales
// and identity source: DM links, comment-to-DM campaigns, Instagram accounts linked to customers). Rendered by
// agent/record-page.mjs at /record/demo?view=support and ?view=social. The Shopping Agent has its own report
// (/report/demo, agent/metrics-page.mjs) in the same app shell. Demo fixtures only, same window as the rest of the record.
const n0 = (n) => Math.round(n ?? 0).toLocaleString('en-US');
const TOPIC = {
  product_question: 'Product questions', return: 'Returns', order_status: 'Order status', discount: 'Discounts', team_order: 'Team orders',
  exchange_fit: 'Exchanges for fit', backorder: 'Backorders', order_change: 'Order changes',
};
export const topicName = (t) => TOPIC[t] ?? String(t).replace(/_/g, ' ');
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const count = (xs, key) => xs.reduce((o, x) => { const k = key(x); o[k] = (o[k] ?? 0) + 1; return o; }, {});
const titleFromHandle = (h) => h.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

// Minutes from the shopper's first message to the first answer.
function firstReplyMin(c) {
  const q = (c.messages ?? []).find((m) => m.role === 'customer'), a = (c.messages ?? []).find((m) => m.role === 'agent' && q && m.at >= q.at);
  return q && a ? (new Date(a.at) - new Date(q.at)) / 60000 : null;
}

export function buildAgents(d, { CHANNEL, overview, products }) {
  const custName = new Map(d.customers.map((c) => [c.ref, `${c.firstName} ${c.lastName}`]));
  const igRef = new Map(d.igLinks.filter((l) => l.customerRef).map((l) => [l.igsid, l.customerRef]));
  const igHandle = new Map(d.igLinks.filter((l) => l.igHandle).map((l) => [l.igsid, l.igHandle]));
  const who = (c) => custName.get(c.customerRef ?? igRef.get(c.igsid)) ?? (igHandle.get(c.igsid) ? `@${igHandle.get(c.igsid)}` : 'Anonymous shopper');
  const thread = (c) => ({
    id: c.id, at: c.createdAt, channel: CHANNEL[c.channel] ?? c.channel, topic: c.topic, by: c.handledBy, open: c.status === 'open', who: who(c),
    customerRef: c.customerRef ?? igRef.get(c.igsid) ?? null,
    ask: (c.messages ?? []).find((m) => m.role === 'customer')?.text ?? '', answer: (c.messages ?? []).find((m) => m.role === 'agent')?.text ?? '',
    replyMin: firstReplyMin(c),
  });
  const convs = d.conversations.map(thread).sort((a, b) => String(b.at).localeCompare(String(a.at)));

  // ---------- Support ----------
  // One summary for a set of contacts: all of them, or one channel's (the Support page's channel filter).
  const fitReturns = products.reduce((t, p) => t + p.returns.reasons.filter((x) => x.fit).length, 0);
  const allReturns = products.reduce((t, p) => t + p.returns.reasons.length, 0);
  const rv = overview.reviews.stats;
  const supportFor = (list, { channel = null } = {}) => {
    const toPerson = list.filter((c) => c.by !== 'ai');
    const topics = Object.entries(count(list, (c) => c.topic)).map(([topic, n]) => ({ topic, name: topicName(topic), n, toPerson: list.filter((c) => c.topic === topic && c.by !== 'ai').length })).sort((x, y) => y.n - x.n);
    const channels = Object.entries(count(list, (c) => c.channel)).map(([name, n]) => ({ name, n, aiRate: list.filter((c) => c.channel === name && c.by === 'ai').length / n })).sort((x, y) => y.n - x.n);
    const returnsN = list.filter((c) => ['return', 'exchange_fit'].includes(c.topic)).length;
    const preSale = list.filter((c) => c.topic === 'product_question');
    const findings = [
      toPerson.length && {
        team: 'Support', title: `${n0(toPerson.length)} of ${n0(list.length)} contacts went to a person`,
        body: `${Object.entries(count(toPerson, (c) => topicName(c.topic))).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k.toLowerCase()} (${v})`).join(', ')}. The AI answered first every time, so the person picks up with the history in hand.`,
        action: 'Read the handoffs', anchor: 'handoffs',
      },
      returnsN && {
        team: 'Support and product', title: `Returns and exchanges are ${Math.round((100 * returnsN) / list.length)}% of contacts`,
        body: `${returnsN} contacts. Fit is behind ${fitReturns} of ${allReturns} refunds, so a fit note on the product page stops the ticket before it starts.`,
        action: 'See products returned or ticketed', link: { view: 'products', show: 'fails' },
      },
      preSale.length && {
        team: 'Support and Shopping', title: `${n0(preSale.length)} contacts were shoppers asking before they bought`,
        body: `Product questions are the biggest topic${channel ? '' : ', mostly in Instagram DMs and chat'}. The Shopping Agent answers the same questions on the store, with the shopper's size and history.`,
        action: 'Open the Shopping Agent report', page: 'shopping',
      },
      !channel && rv.count && {
        team: 'Support', title: `Every review answered, median reply ${rv.medianReplyMin} minutes`,
        body: `${n0(rv.count)} reviews. ${n0(rv.toPerson)} low ratings went to a person after Siena's first reply.`,
        action: 'See the reviews', link: { view: 'overview' }, anchor: 'reviews',
      },
    ].filter(Boolean);
    return {
      contacts: list.length, aiRate: list.length ? (list.length - toPerson.length) / list.length : 0, toPerson: toPerson.length,
      open: list.filter((c) => c.open).length, replyMin: median(list.map((c) => c.replyMin).filter((x) => x != null)),
      topics, channels, handoffs: toPerson, latest: list.slice(0, 10), findings,
    };
  };
  const support = supportFor(convs);
  support.byChannel = Object.fromEntries(support.channels.map((c) => [c.name, supportFor(convs.filter((x) => x.channel === c.name), { channel: c.name })]));

  // ---------- Social ----------
  const orderByRef = new Map(d.orders.map((o) => [o.ref, o]));
  const links = d.dmTokens.filter((t) => t.target?.type === 'product').map((t) => {
    const o = t.orderRef ? orderByRef.get(t.orderRef) : null;
    return { url: t.shortUrl, at: t.issuedAt, handle: t.target.handle, product: products.find((p) => p.handle === t.target.handle)?.title ?? titleFromHandle(t.target.handle), opened: !!t.redeemedAt, order: o ? { name: o.name, total: o.total } : null, who: custName.get(igRef.get(t.igsid)) ?? (igHandle.get(t.igsid) ? `@${igHandle.get(t.igsid)}` : 'Instagram shopper') };
  }).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const dms = convs.filter((c) => c.channel === 'Instagram DM');
  const linked = d.igLinks.filter((l) => l.status === 'linked');
  const METHOD = { dm_token_order: 'Ordered from a DM link', email_in_dm: 'Gave an email in a DM', support_merge: 'Matched to a ticket by Support' };
  const lc1 = (t) => t.charAt(0).toLowerCase() + t.slice(1);
  const byMethod = Object.entries(count(linked, (l) => METHOD[l.method] ?? 'Other')).map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n);
  const campaigns = d.conversations.filter((c) => c.campaign).map((c) => ({ ...c.campaign, at: c.createdAt, who: who(c), tokens: (c.tokens ?? []).length }));
  const dmRevenue = links.reduce((s, l) => s + (l.order?.total ?? 0), 0);
  const ordered = links.filter((l) => l.order).length;
  const unresolved = d.igLinks.filter((l) => l.status !== 'linked').length;
  const reach4 = overview.byReach?.at(-1), reach1 = overview.byReach?.[0];
  const socialFindings = [
    links.length && {
      team: 'Marketing', value: dmRevenue, valueLabel: 'from DM links',
      title: `${n0(ordered)} of ${n0(links.length)} DM links ended in an order`, body: `Each sale is credited to the DM, and to the post that started it. Ads Manager doesn't see these sales.`,
      action: 'See the links', anchor: 'links',
    },
    unresolved && {
      team: 'Social and Support', title: `${unresolved} Instagram accounts aren't tied to a customer yet`,
      body: `${linked.length} are linked: ${byMethod.map((m) => `${lc1(m.name)} (${m.n})`).join(', ')}. The rest DM'd the brand but never gave an email or ordered from a link.`,
      action: 'Ask for an email when a DM turns into an order question', anchor: 'identity',
    },
    reach4 && reach1 && {
      team: 'CX and retention', title: `Customers known in 4 or more channels spend ${(reach4.avgSpend / Math.max(1, reach1.avgSpend)).toFixed(1)}× more`,
      body: `${reach4.customers} customers average $${Math.round(reach4.avgSpend)}, against $${Math.round(reach1.avgSpend)} for buyers seen only in Shopify. Instagram is the easiest channel to add: a DM link adds it with the order.`,
      action: 'See customers', link: { view: 'customers' },
    },
    campaigns.length && {
      team: 'Marketing', title: `Comment-to-DM: "${campaigns[0].post?.title ?? 'Campaign'}" sent ${campaigns[0].code} by DM`,
      body: `Shoppers commented ${campaigns[0].keyword} and got the code in a DM, with a link that ties the order back to the post. ${campaigns[0].offer}.`,
      action: 'Use it on the next two posts', anchor: 'campaigns',
    },
  ].filter(Boolean);
  const social = {
    dms: dms.length, dmAiRate: dms.length ? dms.filter((c) => c.by === 'ai').length / dms.length : 0, dmReplyMin: median(dms.map((c) => c.replyMin).filter((x) => x != null)),
    links, ordered, opened: links.filter((l) => l.opened).length, dmRevenue, linked: linked.length, igAccounts: d.igLinks.length, unresolved, byMethod,
    campaigns, dmTopics: Object.entries(count(dms, (c) => topicName(c.topic))).map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n),
    latest: dms.slice(0, 8), findings: socialFindings,
  };
  return { support, social };
}

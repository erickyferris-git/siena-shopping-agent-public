// The shared record's Overview (agent/record.mjs builds the rest): monthly trends across sales, returns and support,
// chat questions by week, spend by how well we know the customer, and the few findings worth acting on, each with
// its dollar value, the team that owns it and the next step. Every number comes from the record; nothing is typed in.

const MONTHS = (w) => {
  const out = [];
  // Calendar months the window touches, so a window starting mid-month still has a bucket for every later month.
  for (let t = new Date(`${w.from.slice(0, 7)}-01T00:00:00Z`); t < new Date(`${w.to}T00:00:00Z`); t.setUTCMonth(t.getUTCMonth() + 1)) out.push(t.toISOString().slice(0, 7));
  return out;
};
const lineValue = (o, rl) => { const l = (o.lines ?? []).find((x) => x.sku === rl.sku); return l ? (rl.quantity ?? 1) * (l.price ?? 0) : 0; };
const money = (n) => `$${Math.round(n ?? 0).toLocaleString('en-US')}`;
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const pct = (x) => `${Math.round((x ?? 0) * 100)}%`;

// Where orders ship: region and climate from the shipping address (state only). No income or demographic guesses from ZIP.
const REGION = { CA: 'West', OR: 'West', WA: 'West', NV: 'West', UT: 'West', CO: 'West', ID: 'West', AZ: 'Southwest', TX: 'Southwest', NM: 'Southwest', OK: 'Southwest',
  FL: 'Southeast', SC: 'Southeast', NC: 'Southeast', GA: 'Southeast', TN: 'Southeast', KY: 'Southeast', AL: 'Southeast', VA: 'Southeast',
  LA: 'Southeast', MS: 'Southeast', AR: 'Southeast', WV: 'Southeast', MT: 'West', WY: 'West', NE: 'Midwest', KS: 'Midwest', IA: 'Midwest', SD: 'Midwest', ND: 'Midwest',
  IL: 'Midwest', MN: 'Midwest', MO: 'Midwest', OH: 'Midwest', MI: 'Midwest', WI: 'Midwest', IN: 'Midwest', PA: 'Northeast', MA: 'Northeast', NJ: 'Northeast', NY: 'Northeast', CT: 'Northeast',
  DC: 'Northeast', MD: 'Northeast', DE: 'Northeast', RI: 'Northeast', NH: 'Northeast', VT: 'Northeast', ME: 'Northeast' };
const WARM = new Set(['CA', 'AZ', 'FL', 'TX', 'NV', 'SC', 'GA']); // golf all year
const KINDS = ['polo', 'hat', 'quarterzip', 'hoodie', 'long sleeve', 'pant', 'short', 'skort', 'sock'];
const kindOf = (l) => { const t = `${l.productType} ${l.title}`.toLowerCase(); return KINDS.find((k) => t.includes(k)) ?? 'other'; };
const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

// Chat questions by topic. First match wins, so the order is the priority.
const TOPIC_RULES = [
  ['Sizing', /\b(size|sizes|sizing|fit|fits|small|large|runs?|waist|inseam|xs|xl)\b/i],
  ['Stock', /\b(stock|sold out|restock|available|back in)\b/i],
  ['Discounts', /\b(code|codes|discount|bf25|welcome10|team15|sale|deals?|price|promo|black friday)\b/i],
  ['Orders', /\b(order|ship|shipping|deliver|delivery|track|tracking|arrive|return|exchange|refund)\b/i],
];
export const topicOfQuestion = (text) => TOPIC_RULES.find(([, rx]) => rx.test(text ?? ''))?.[0] ?? 'Product and style';

export function buildOverview(d, w, products, customers, dmOrderRefs, { FIT_RX, CHANNEL, inWindow }) {
  const months = MONTHS(w);
  const blank = () => Object.fromEntries(months.map((m) => [m, 0]));
  const sales = { dm: blank(), other: blank() }, orders = blank(), units = blank();
  const returns = { fit: blank(), other: blank() }, refunded = blank();
  const contacts = { 'Instagram DM': blank(), Email: blank(), Chat: blank() };
  let fitRefund = 0;
  for (const o of d.orders) {
    const m = o.processedAt.slice(0, 7);
    (dmOrderRefs.has(o.ref) ? sales.dm : sales.other)[m] += o.total ?? 0;
    orders[m]++;
    units[m] += (o.lines ?? []).reduce((s, l) => s + (l.quantity ?? 1), 0);
    if (o.refund && inWindow(o.refund.at, w)) {
      const rm = o.refund.at.slice(0, 7);
      const value = (o.refund.lines ?? []).reduce((s, rl) => s + lineValue(o, rl), 0);
      const fit = FIT_RX.test(o.refund.reason ?? '');
      (fit ? returns.fit : returns.other)[rm]++;
      refunded[rm] += value;
      if (fit) fitRefund += value;
    }
  }
  for (const c of d.conversations) { const k = CHANNEL[c.channel] ?? c.channel; if (contacts[k]) contacts[k][c.createdAt.slice(0, 7)]++; }

  // Chat questions by week (Mondays), by topic.
  const weekOf = (iso) => { const t = new Date(iso); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
  // A week with under four days of logs (the first one) would read as a dip, so it's left out.
  const days = {};
  for (const t of d.turns) (days[weekOf(t.at)] ??= new Set()).add(t.at.slice(0, 10));
  const full = new Set(Object.keys(days).filter((wk) => days[wk].size >= 4));
  const byWeek = {};
  for (const t of d.turns) {
    if (!t.userText || !full.has(weekOf(t.at))) continue;
    const wk = weekOf(t.at), k = topicOfQuestion(t.userText);
    byWeek[wk] ??= {};
    byWeek[wk][k] = (byWeek[wk][k] ?? 0) + 1;
  }
  const weeks = Object.keys(byWeek).sort();
  const topicTotals = {};
  for (const wk of weeks) for (const [k, v] of Object.entries(byWeek[wk])) topicTotals[k] = (topicTotals[k] ?? 0) + v;
  const top = Object.entries(topicTotals).sort((a, b) => b[1] - a[1]);
  const allQ = sum(topicTotals);

  // Average spend by how many channels the customer is known in (buyers only).
  const byReach = [1, 2, 3, 4].map((n) => {
    const g = customers.filter((c) => c.orders && (n < 4 ? c.channels.length === n : c.channels.length >= 4));
    return { label: n < 4 ? `${n} channel${n > 1 ? 's' : ''}` : '4 or more', customers: g.length, avgSpend: g.length ? g.reduce((s, c) => s + c.spend, 0) / g.length : 0 };
  });

  const revenue = d.orders.reduce((s, o) => s + (o.total ?? 0), 0);
  const dmRevenue = sum(sales.dm);
  const retUnits = products.reduce((s, p) => s + p.returns.units, 0);
  const fitReturns = sum(returns.fit), allReturns = fitReturns + sum(returns.other);
  const aiResolved = d.conversations.filter((c) => c.handledBy === 'ai').length;
  const buyers = customers.filter((c) => c.orders), repeat = buyers.filter((c) => c.orders > 1);
  const repeatRevenue = repeat.reduce((s, c) => s + c.spend, 0);
  const dmTokens = d.dmTokens.filter((t) => t.target?.type === 'product');
  const dmOrdered = dmTokens.filter((t) => t.orderRef).length;

  const avgPrice = (p) => (p.sold.units ? p.sold.revenue / p.sold.units : null);
  const demand = products.filter((p) => p.wanted.waitlist && avgPrice(p)).map((p) => ({ p, value: p.wanted.waitlist * avgPrice(p) })).sort((a, b) => b.value - a.value);
  const fitCount = (p) => p.returns.reasons.filter((r) => r.fit).length;
  const fitReturned = products.filter((p) => fitCount(p) > 0).sort((a, b) => fitCount(b) - fitCount(a));
  const noNote = fitReturned.filter((p) => !p.fitNote);
  const unpromoted = products.filter((p) => !p.promoted && p.sold.units >= 8).sort((a, b) => b.sold.revenue - a.sold.revenue);
  const one = byReach[0];
  const most = byReach[3];

  const insights = [
    fitReturns && {
      team: 'Product and merchandising', value: fitRefund, valueLabel: 'refunded for fit',
      title: `Fit causes ${fitReturns.toLocaleString('en-US')} of ${allReturns.toLocaleString('en-US')} returns`,
      body: `${fitReturned.slice(0, 3).map((p) => p.title).join(', ')} came back too small or too big.${noNote.length ? ` ${noNote.length} of the ${fitReturned.length} have no fit note on the product page.` : ''}`,
      action: noNote.length ? `Add fit notes to ${noNote.length} products` : 'Show the fit note above Add to cart',
      link: { view: 'products', show: 'fails' },
    },
    demand.length && {
      team: 'Merchandising', value: demand.reduce((s, x) => s + x.value, 0), valueLabel: 'asked for while sold out',
      title: `${demand.reduce((s, x) => s + x.p.wanted.waitlist, 0)} shoppers asked for sizes you didn't have`,
      body: `${demand[0].p.title} leads: ${Object.entries(demand[0].p.wanted.bySize).map(([k, v]) => `${v} asked for ${k}`).join(', ')}.${demand[1] ? ` ${demand[1].p.title} is next.` : ''}`,
      action: `Reorder ${demand[0].p.title}`,
      link: { view: 'products', p: demand[0].p.handle },
    },
    dmOrdered && dmTokens.length >= 10 && {
      team: 'Marketing', value: dmRevenue, valueLabel: 'from Instagram DM links',
      title: `${dmOrdered.toLocaleString('en-US')} of ${dmTokens.length.toLocaleString('en-US')} DM links ended in an order`,
      body: `Links sent in Instagram DMs brought ${Math.round((100 * dmRevenue) / revenue)}% of sales, each credited to the post that started the conversation. Ads Manager doesn't see these sales.`,
      action: 'Use comment-to-DM on the next two posts',
      link: { view: 'customers', c: 'maya' },
    },
    most.customers >= 10 && one.avgSpend && most.avgSpend > one.avgSpend && {
      team: 'CX and retention', value: most.avgSpend - one.avgSpend, valueLabel: 'more per customer',
      title: `Customers known in 4+ channels spend ${(most.avgSpend / one.avgSpend).toFixed(1)}× more`,
      body: `${most.customers} customers average ${money(most.avgSpend)}, against ${money(one.avgSpend)} for buyers seen only in Shopify. ${most.customers < 50 ? 'Small group, so watch it as it grows. ' : ''}${repeat.length.toLocaleString('en-US')} of ${buyers.length.toLocaleString('en-US')} buyers came back, and repeat buyers bring ${Math.round((100 * repeatRevenue) / revenue)}% of sales.`,
      action: 'Link Instagram and email to every buyer',
      link: { view: 'customers' },
    },
    unpromoted.length && {
      team: 'Marketing', value: unpromoted[0].sold.revenue, valueLabel: 'sold with no promotion',
      title: `${unpromoted[0].title} sells without being promoted`,
      body: `${unpromoted[0].sold.units} sold with no post, DM link or sale.${unpromoted[1] ? ` ${unpromoted[1].title} is next.` : ''}`,
      action: 'Feature it in the next post',
      link: { view: 'products', p: unpromoted[0].handle },
    },
    top.length && {
      team: 'Product and CX', value: null, valueLabel: null,
      title: `${top[0][0]} is what shoppers ask about most`,
      body: `${Math.round((100 * top[0][1]) / allQ)}% of ${allQ.toLocaleString('en-US')} chat messages over the last ${weeks.length} weeks, then ${top.slice(1, 3).map(([k, v]) => `${k.toLowerCase()} (${Math.round((100 * v) / allQ)}%)`).join(' and ')}. AI resolved ${aiResolved.toLocaleString('en-US')} of ${d.conversations.length.toLocaleString('en-US')} support contacts; ${(d.conversations.length - aiResolved).toLocaleString('en-US')} went to a person.`,
      action: 'Answer the top sizing questions on product pages',
      link: { view: 'products', show: 'act' },
    },
  ].filter(Boolean);

  // ---- Reviews (answered by Siena Support) ----
  const reviews = d.reviews ?? [];
  const rv = { good: blank(), mixed: blank(), bad: blank() };
  for (const r of reviews) { const mm = r.createdAt.slice(0, 7); if (mm in rv.good) (r.rating >= 4 ? rv.good : r.rating === 3 ? rv.mixed : rv.bad)[mm]++; }
  const replyMins = reviews.filter((r) => r.reply?.by === 'ai').map((r) => (Date.parse(r.reply.at) - Date.parse(r.createdAt)) / 60e3).sort((a, b) => a - b);
  const reviewStats = {
    count: reviews.length, avg: reviews.length ? reviews.reduce((a, r) => a + r.rating, 0) / reviews.length : 0,
    answered: reviews.filter((r) => r.reply).length, toPerson: reviews.filter((r) => r.reply?.by === 'ai_then_human').length,
    medianReplyMin: replyMins.length ? Math.round(replyMins[Math.floor(replyMins.length / 2)]) : null,
    small: reviews.filter((r) => r.fit === 'small').length, fitVotes: reviews.filter((r) => r.fit).length,
  };
  const smallNoNote = products.filter((p) => !p.fitNote && !fitReturned.includes(p) && p.reviewFit.small >= 2 && p.reviewFit.small / p.reviewFit.votes >= 0.5);

  // ---- Where it sells (shipping address) ----
  const regions = {}, climate = { warm: blank(), seasonal: blank() }, kinds = {}, polo = Object.fromEntries(SIZE_ORDER.map((z) => [z, 0]));
  let poloBigRevenue = 0;
  for (const o of d.orders) {
    const st = o.shippingAddress?.provinceCode, region = REGION[st] ?? 'Other', band = WARM.has(st) ? 'warm' : 'seasonal';
    const g = (regions[region] ??= { name: region, sales: 0, orders: 0, states: new Set() });
    g.sales += o.total ?? 0; g.orders++; if (st) g.states.add(st);
    climate[band][o.processedAt.slice(0, 7)] += o.total ?? 0;
    for (const l of o.lines ?? []) {
      const k = kindOf(l);
      const kk = (kinds[k] ??= { kind: k, warm: 0, seasonal: 0 });
      kk[band] += l.quantity ?? 1;
      if (k === 'polo' && l.variantTitle in polo) { polo[l.variantTitle] += l.quantity ?? 1; if (/^XX?L$/.test(l.variantTitle)) poloBigRevenue += (l.quantity ?? 1) * (l.price ?? 0); }
    }
  }
  const regionList = Object.values(regions).map((g) => ({ name: g.name, sales: g.sales, orders: g.orders, states: [...g.states].sort(), share: revenue ? g.sales / revenue : 0 })).sort((a, b) => b.sales - a.sales);
  const share = (obj, ms) => { const t = sum(obj); return t ? ms.reduce((a, mm) => a + (obj[mm] ?? 0), 0) / t : 0; };
  const spring = months.filter((mm) => ['03', '04', '05', '06'].includes(mm.slice(5))), fall = months.filter((mm) => ['09', '10', '11'].includes(mm.slice(5)));
  const seasonality = { seasonalSpring: share(climate.seasonal, spring), warmSpring: share(climate.warm, spring), warmFall: share(climate.warm, fall), seasonalFall: share(climate.seasonal, fall) };
  const kindList = KINDS.map((k) => kinds[k]).filter((k) => k && k.warm + k.seasonal >= 5).map((k) => ({ ...k, units: k.warm + k.seasonal, warmShare: k.warm / (k.warm + k.seasonal) }));
  const poloUnits = sum(polo), poloBig = polo.XL + polo.XXL;
  const geo = { regions: regionList, climate, warmShare: revenue ? sum(climate.warm) / revenue : 0, seasonality, kinds: kindList, polo, poloUnits, poloBigShare: poloUnits ? poloBig / poloUnits : 0 };

  const fit = insights.find((i) => /^Fit causes/.test(i.title));
  if (fit && reviewStats.small) {
    fit.title = `Fit causes ${fitReturns.toLocaleString('en-US')} of ${allReturns.toLocaleString('en-US')} returns, and ${reviewStats.small.toLocaleString('en-US')} reviews say "runs small"`;
    if (smallNoNote.length) fit.body += ` Reviews flag ${smallNoNote.length} more with no fit note: ${smallNoNote.slice(0, 2).map((p) => p.title).join(', ')}.`;
    fit.action = `Add fit notes to ${noNote.length + smallNoNote.length} products`;
  }
  if (seasonality.seasonalSpring > seasonality.warmSpring + 0.08) insights.push({
    team: 'Merchandising and marketing', value: spring.reduce((a, mm) => a + climate.seasonal[mm], 0), valueLabel: 'four-season states, March to June',
    title: `Four-season states buy ${pct(seasonality.seasonalSpring)} of their year in March to June`,
    body: `Warm states peak in the fall instead: ${pct(seasonality.warmFall)} of their sales land in September to November, against ${pct(seasonality.warmSpring)} in spring. One national calendar is early for some regions and late for others.`,
    action: 'Launch spring styles to four-season states in March',
    link: { view: 'overview' }, anchor: 'where',
  });
  if (geo.poloBigShare >= 0.25) insights.push({
    team: 'Merchandising and inventory', value: poloBigRevenue, valueLabel: 'polos sold in XL and XXL',
    title: `XL and XXL are ${pct(geo.poloBigShare)} of polos sold`,
    body: `${['XS', 'S', 'M', 'L', 'XL', 'XXL'].filter((z) => polo[z]).sort((a, b) => polo[b] - polo[a]).slice(0, 3).map((z, i) => `${i ? '' : 'By size: '}${z} ${pct(polo[z] / poloUnits)}`).join(', ')}.${polo.XL > polo.L ? ' XL outsells L.' : ''} A standard size curve under-buys the big sizes.`,
    action: 'Buy deeper in XL and XXL polos',
    link: { view: 'overview' }, anchor: 'where',
  });
  insights.sort((a, b) => (b.value ?? -1) - (a.value ?? -1));

  const allUnits = sum(units);
  return {
    reviews: { stats: reviewStats, series: rv, smallNoNote: smallNoNote.map((p) => ({ handle: p.handle, title: p.title, small: p.reviewFit.small, votes: p.reviewFit.votes })) },
    geo,
    months, insights, byReach,
    kpis: {
      revenue, orders: d.orders.length, aov: d.orders.length ? revenue / d.orders.length : 0,
      returnRate: allUnits ? retUnits / allUnits : 0, refunded: sum(refunded), returns: allReturns,
      dmShare: revenue ? dmRevenue / revenue : 0, dmRevenue,
      repeatRate: buyers.length ? repeat.length / buyers.length : 0,
      aiRate: d.conversations.length ? aiResolved / d.conversations.length : 0, contacts: d.conversations.length,
    },
    series: { sales, orders, returns, refunded, contacts },
    chat: { weeks, byWeek, topics: top.map(([k]) => k), total: allQ },
  };
}

// What the agent is doing, in plain words, for the widget's thinking line ("Checking stock on the Tour Skort").
// Built from the tool calls the agent actually makes, so the line never claims work that isn't happening.
// Never echoes an email or anything the shopper didn't already see; order numbers are fine (she typed them).

const POLICY = {
  shipping: 'Checking shipping times',
  returns: 'Reading the returns policy',
  'order-changes': 'Checking when orders can still change',
  'team-orders': 'Reading the team orders policy',
  'size-guide': 'Reading the size guide',
  faq: 'Checking the store FAQ',
  discounts: 'Checking current offers',
};

const clip = (s, n = 32) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
};
// "tour-skort-lush-out" -> "Tour Skort Lush Out"
const titleOf = (handle) => clip(String(handle ?? '').split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' '), 36);
const num = (n) => { const d = String(n ?? '').replace(/[^0-9]/g, ''); return d ? ` #${d}` : ''; };

export function stepLabel(name, input = {}) {
  switch (name) {
    case 'search_catalog': {
      const q = clip(input.query);
      const size = input.in_stock_size ? ` in ${clip(input.in_stock_size, 8)}` : '';
      if (input.on_sale) return q ? `Looking for ${q} on sale${size}` : 'Looking through the sale';
      return q ? `Looking for ${q}${size}` : 'Looking through the store';
    }
    case 'get_product': return input.handle ? `Checking stock on the ${titleOf(input.handle)}` : 'Checking sizes and stock';
    case 'get_policy': return POLICY[input.topic] ?? 'Checking the store policy';
    case 'map_size': return input.brand ? `Comparing your ${clip(input.brand, 20)} size to ours` : 'Comparing sizes';
    case 'remember_shopper': return input.scope === 'device' ? 'Saving your size on this device' : input.scope === 'marketing' ? 'Signing you up' : 'Saving your details';
    case 'verify_identity': return `Verifying order${num(input.order_number)}`;
    case 'send_email_code': return 'Sending you a code';
    case 'check_email_code': return 'Checking your code';
    case 'get_orders': return 'Looking up your orders';
    case 'get_order': return `Looking up order${num(input.order_number)}`;
    case 'propose_order_change': return `Checking the change to order${num(input.order_number)}`;
    case 'confirm_order_change': return `Updating order${num(input.order_number)}`;
    case 'handoff_to_human': return 'Passing this to the team';
    default: return 'Working on it';
  }
}

// One round's tool calls -> distinct labels, in call order.
export function stepLabels(uses) {
  return [...new Set((uses ?? []).map((u) => stepLabel(u.name, u.input)))];
}

export const AFTER_TOOLS = 'Putting your answer together';

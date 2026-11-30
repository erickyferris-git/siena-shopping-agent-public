// Store rules and built-in agent problems. The eval's must-include facts come
// from here, so change both together.

// Black Friday, Fri Nov 27, 2026, 2:00 pm ET. Dataset anchor (moved from Wed Nov 18 on Nov 23).
// After the 1 pm cutoff on a Friday, so anything released now ships Monday Nov 30.
export const NOW = '2026-11-27T19:00:00Z';

// Black Friday to Cyber Monday. Dates are ET calendar days.
export const BLACK_FRIDAY = { code: 'BF25', percentage: 25, from: '2026-11-27', to: '2026-11-30' };

export const POLICY = {
  freeShippingThreshold: 100,
  standardShipping: { title: 'Standard (3-6 business days)', code: 'STANDARD', price: 8 },
  freeShipping: { title: 'Free Standard (3-6 business days)', code: 'FREE', price: 0 },
  expressShipping: { title: 'Express (2 business days)', code: 'EXPRESS', price: 25 },
  shipsWithin: 'Orders placed before 1 pm ET ship the same business day. Later orders ship the next business day.',
  returnWindowDays: 30,
  holidayReturns: { orderedFrom: '2026-11-01', orderedTo: '2026-12-24', returnBy: '2027-01-31' },
  orderChangeWindowHours: 12,
  backorder: 'Orders with a backordered item are held and ship complete. Customers can ask for one free split shipment per order.',
};

export const DISCOUNTS = [
  { code: 'WELCOME10', percentage: 10, rule: '10% off a first order. One use per customer. Not valid on sale items.' },
  { code: 'TEAM15', percentage: 15, rule: '15% off for registered team accounts. Up to 10 discounted units per style per order. Not valid on sale items.' },
  { code: 'BF25', percentage: 25, validFrom: '2026-11-27', validTo: '2026-11-30',
    rule: 'Black Friday to Cyber Monday (Fri Nov 27 to Mon Nov 30, 2026): 25% off full-price items. No unit cap. Not valid on sale items. Does not combine with WELCOME10 or TEAM15. Full-price items bought with BF25 keep holiday returns until Jan 31, 2027.' },
  { automatic: 'Free shipping over $100', rule: 'Free standard shipping on orders of $100 or more after discounts.' },
];

// Fit notes are written to product metafield siena.fit_note.
// match is a regex on product handle. sizeAdjust is the same note as a number for map_size (agent/sizing.mjs):
// steps up (+) or down (-) the size ladder, optionally per department. Keep the two in step.
export const FIT_NOTES = [
  { match: /^tour-skort-/, note: 'Runs small, especially in the waist. Size up one.', sizeAdjust: { all: 1 } },
  { match: /^exec-skort-|^straight-skort-/, note: 'True to size.' },
  { match: /hoodie/, note: 'Unisex fit. Women usually size down one.', sizeAdjust: { women: -1 } },
  { match: /^golf-pant-/, note: 'True to size in the waist. Choose inseam 30", 32" or 34".' },
  { match: /^players-pant-/, note: 'True to size. 27" inseam for under 5\'5", 29" for taller.' },
  { match: /^right-glove-/, note: 'Between sizes, choose M/L. Fits snug at first and breaks in after 2 or 3 rounds.' },
  { match: /^ss-core-polo-|^sl-core-|^ls-core-|^cheetah-dove|^ditsy-down-dark-forest|^leid-|^cactus-jungle-long/, note: 'Women\'s fit. True to size.' },
  { match: /^core-polo-|^ridge-performance-|^pique-performance-|^corporate-pique-|^prodigy-|^jacquard-polo-|^cactus-jungle$|^just-add-sand|^dont-touch/, note: 'Athletic fit. True to size. Size up for a relaxed fit.' },
  { match: /^youth-|^core-youth-/, note: 'Sized by age. 8/9 fits most 8 and 9 year olds.' },
];

// Stock overrides applied after the catalog load (inventorySetQuantities).
// options are in product option order.
export const STOCK_OVERRIDES = [
  // Marcus backorder: the hoodie he ordered is out, restock Dec 4.
  { handle: 'velocity-hoodie-frostbite-black', options: ['XL'], quantity: 0, restockDate: '2026-12-04' },
  // Marcus swap option: in stock, but only 2 left.
  { handle: 'velocity-hoodie-frostbite-dark-navy', options: ['XL'], quantity: 2 },
  // Maya: the skort she is asking about. Low in her size.
  { handle: 'tour-skort-lush-out', options: ['M'], quantity: 3 },
  // Priya: the new team style is out in XS and XL.
  { handle: 'ss-core-polo-the-blooming-back-nine', options: ['XS'], quantity: 0, restockDate: '2027-01-15' },
  { handle: 'ss-core-polo-the-blooming-back-nine', options: ['XL'], quantity: 0, restockDate: '2027-01-15' },
  // Priya: her team's existing style, plenty in stock.
  ...['XS', 'S', 'M', 'L', 'XL'].map((s) => ({ handle: 'sl-core-polo-bad-crossroads-dark-navy', options: [s], quantity: 25 })),
  // Sam: the glove size he wants to switch to.
  { handle: 'right-glove-white-black', options: ['M/L'], quantity: 9 },
  // Restock dates for a few already-out items.
  { handle: 'tour-skort-graystone', options: ['M'], quantity: 0, restockDate: '2026-12-12' },
  { handle: 'tour-skort-graystone', options: ['L'], quantity: 0, restockDate: '2026-12-12' },
  { handle: 'tour-skort-graystone', options: ['XL'], quantity: 0, restockDate: '2026-12-12' },
];

export const PAGES = [
  {
    handle: 'shipping',
    title: 'Shipping',
    body: `<p>Free standard shipping on orders of $100 or more. Standard shipping is $8 under $100 and takes 3 to 6 business days. Express is $25 and takes 2 business days.</p>
<p>Orders placed before 1 pm ET ship the same business day. Later orders ship the next business day. We don't ship on weekends, so Friday orders after 1 pm ET ship Monday.</p>
<p>Holiday delivery: order by Wed Dec 16 with standard shipping, or by Mon Dec 21 with express, for delivery by Dec 24.</p>
<p>Backorders: if an order has a backordered item, we hold it and ship everything together. Ask us and we will split it once for free so the in-stock items ship now.</p>`,
  },
  {
    handle: 'returns',
    title: 'Returns and Exchanges',
    body: `<p>Return unworn items with tags within 30 days of delivery. Exchanges are free. Refunds go to the original payment method minus an $8 return label.</p>
<p><strong>Final sale:</strong> sale items cannot be returned or exchanged. Socks are final sale once opened.</p>
<p><strong>Holiday returns:</strong> full-price orders placed November 1 to December 24, 2026 can be returned until January 31, 2027.</p>`,
  },
  {
    handle: 'order-changes',
    title: 'Changing an Order',
    body: `<p>You can change sizes, colors, or the shipping address within 12 hours of ordering, as long as the order has not shipped. Sign in or have your order number and email ready.</p>
<p>If an item on your order is backordered, you can swap it for an in-stock item at the same price or less until the order ships. We refund any difference. Sale items are final sale.</p>
<p>Gift orders can include a gift note. Gift receipts hide prices.</p>`,
  },
  {
    handle: 'team-orders',
    title: 'Team and League Orders',
    body: `<p>Registered team accounts get 15% off with code TEAM15, on up to 10 units per style per order. TEAM15 does not apply to sale items and does not combine with other codes.</p>
<p>To register a team, email teams@ with your league name and roster size.</p>`,
  },
  {
    handle: 'size-guide',
    title: 'Size Guide',
    body: `<p>Men's polos: athletic fit, true to size. Size up for a relaxed fit.</p>
<p>Women's polos: true to size.</p>
<p>Tour Skort: runs small in the waist. Size up one. Exec and Blade skorts are true to size.</p>
<p>Hoodies: unisex. Women usually size down one.</p>
<p>Golf Pant: true to waist size, inseam 30", 32" or 34". Women's Players Pant: 27" or 29" inseam.</p>
<p>Golf glove: between sizes, choose M/L.</p>`,
  },
  {
    handle: 'faq',
    title: 'FAQ',
    body: `<p><strong>Do you ship outside the US?</strong> Not yet.</p>
<p><strong>Can I use two codes?</strong> No. One code per order. Free shipping over $100 still applies.</p>
<p><strong>Black Friday?</strong> Code BF25 takes 25% off full-price items from Fri Nov 27 to Mon Nov 30. Not on sale items, and not with WELCOME10 or TEAM15. Full-price Black Friday orders can be returned until Jan 31.</p>
<p><strong>Where is my order?</strong> Sign in to see tracking, or message us with your order number and email.</p>`,
  },
];

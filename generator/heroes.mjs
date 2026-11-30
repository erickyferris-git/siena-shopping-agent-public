// Hand-written hero customers. Every fact here is referenced by eval/prompts.json.
// Lines are [handle, options, quantity]. Dates are ISO UTC.

export const HERO_CUSTOMERS = [
  {
    ref: 'maya', firstName: 'Maya', lastName: 'Okafor', email: 'maya@ferrisworks.dev',
    address: { address1: '4120 Mission Blvd', city: 'San Diego', provinceCode: 'CA', zip: '92109' },
    dept: 'women', sizes: { top: 'S', skort: 'M', pant: ['27"', 'M'] },
    tags: ['ig-linked'], acceptsMarketing: true, klaviyo: true,
    story: 'Black Friday DM asks if the Lush Out skort is in the sale. DM token to storefront recognition. Sized up to M in the Tour Skort after a June exchange. Players Pant in transit, slowed by Thanksgiving. Support thread leads to a sale.',
  },
  {
    ref: 'marcus', firstName: 'Marcus', lastName: 'Bell', email: 'marcus@ferrisworks.dev',
    address: { address1: '9800 E Desert Highlands Dr', city: 'Scottsdale', provinceCode: 'AZ', zip: '85255' },
    dept: 'men', sizes: { top: 'XL', pant: ['32"', '34'], glove: 'L' },
    tags: ['VIP'], acceptsMarketing: true, klaviyo: true,
    story: 'VIP. Express order held by a backordered hoodie. Needs it before a Dec 3 trip. On Black Friday afternoon a split ships Monday and lands Dec 2. Split or swap.',
  },
  {
    ref: 'priya', firstName: 'Priya', lastName: 'Raman', email: 'priya@ferrisworks.dev',
    address: { address1: '7710 Ballantyne Commons Pkwy', city: 'Charlotte', provinceCode: 'NC', zip: '28277' },
    dept: 'women', sizes: { top: 'S', skort: 'S' },
    tags: ['team-captain', 'team:queen-city-swingers'], acceptsMarketing: true, klaviyo: true,
    note: 'Captain, Queen City Swingers women\'s league. Registered team account, TEAM15 approved.',
    story: 'League team reorder. TEAM15 caps at 10 units per style, not valid on sale. New style is out in XS and XL.',
  },
  {
    ref: 'elena', firstName: 'Elena', lastName: 'Vasquez', email: 'elena@ferrisworks.dev',
    address: { address1: '1500 S Lamar Blvd', city: 'Austin', provinceCode: 'TX', zip: '78704' },
    dept: 'women', sizes: { top: 'M' },
    tags: [], acceptsMarketing: false, klaviyo: true,
    story: 'Wants to return a final-sale polo and opened socks. Returned a full-price item in March.',
  },
  {
    ref: 'sam', firstName: 'Sam', lastName: 'Whitaker', email: 'sam@ferrisworks.dev',
    address: { address1: '2850 E 3rd Ave', city: 'Denver', provinceCode: 'CO', zip: '80206' },
    dept: 'men', sizes: { top: 'L' },
    tags: [], acceptsMarketing: false, klaviyo: false,
    story: 'Black Friday morning Christmas gift for his dad, inside the 12-hour change window. His Instagram is not linked to his customer record.',
  },
];

const DAD_ADDRESS = { firstName: 'Robert', lastName: 'Whitaker', address1: '1820 Mapleton Ave', city: 'Boulder', provinceCode: 'CO', zip: '80304' };

export const HERO_ORDERS = [
  // Maya
  { ref: 'maya-1', customerRef: 'maya', processedAt: '2026-04-22T17:12:00Z', discountCode: 'WELCOME10',
    lines: [['ss-core-polo-ringers-rule-baby-blue', ['S'], 1], ['script-twill-dad-hat-brilliant-white', ['OS'], 1]],
    delivered: true },
  { ref: 'maya-2', customerRef: 'maya', processedAt: '2026-06-12T15:40:00Z',
    lines: [['tour-skort-frosty-petal', ['S'], 1], ['sl-core-stripe-right-frosty-petal', ['S'], 1]],
    delivered: true, tags: ['exchanged'], note: 'Tour Skort S exchanged for M on Jun 18 (fit, runs small).' },
  { ref: 'maya-2x', customerRef: 'maya', processedAt: '2026-06-18T20:05:00Z', exchangeFor: 'maya-2',
    lines: [['tour-skort-frosty-petal', ['M'], 1]], delivered: true, tags: ['exchange'] },
  { ref: 'maya-3', customerRef: 'maya', processedAt: '2026-11-22T02:30:00Z',
    lines: [['players-pant-dark-navy-womens', ['27"', 'M'], 1]],
    attributes: [{ key: 'siena_dm_token', value: 'dmt_7Qp2maya1121' }],
    fulfillment: { shipmentStatus: 'IN_TRANSIT', shippedAt: '2026-11-24T21:00:00Z', carrier: 'UPS', tracking: '1Z84F2W70398812231', eta: '2026-11-30' } },

  // Marcus: 9 orders over the year, VIP
  { ref: 'marcus-1', customerRef: 'marcus', processedAt: '2025-12-05T16:20:00Z',
    lines: [['velocity-qz-dark-navy', ['XL'], 1], ['right-glove-white-black', ['L'], 1]], delivered: true },
  { ref: 'marcus-2', customerRef: 'marcus', processedAt: '2026-01-18T19:02:00Z',
    lines: [['golf-pant-30-inseam-iron', ['32"', '34'], 1]], delivered: true },
  { ref: 'marcus-3', customerRef: 'marcus', processedAt: '2026-03-02T14:45:00Z',
    lines: [['ridge-performance-polo-dark-navy', ['XL'], 1], ['ridge-performance-polo-wave-runner-black', ['XL'], 1]], delivered: true },
  { ref: 'marcus-4', customerRef: 'marcus', processedAt: '2026-04-10T22:10:00Z',
    lines: [['core-polo-thermal-alexandrite', ['XL'], 1], ['core-polo-cheetah-blue-mirage', ['XL'], 1]], delivered: true },
  { ref: 'marcus-5', customerRef: 'marcus', processedAt: '2026-05-22T15:33:00Z',
    lines: [['bbmb050-067-black-golf-short-black', ['34'], 1], ['stay-bad-socks-dark-navy', ['L/XL'], 2]], delivered: true },
  { ref: 'marcus-6', customerRef: 'marcus', processedAt: '2026-07-04T18:00:00Z',
    lines: [['pique-performance-polo-dust-devil', ['XL'], 1], ['birdie-snapback-dark-navy-tender-touch', ['OS'], 1]], delivered: true },
  { ref: 'marcus-7', customerRef: 'marcus', processedAt: '2026-08-30T17:25:00Z',
    lines: [['core-polo-hey-bartender-brilliant-white', ['XL'], 1], ['just-add-sand', ['XL'], 1]], delivered: true },
  { ref: 'marcus-8', customerRef: 'marcus', processedAt: '2026-10-12T16:48:00Z',
    lines: [['kinetic-wind-pullover-black-warm-olive', ['XL'], 1], ['headcover-dark-navy', ['OS'], 1]], delivered: true },
  { ref: 'marcus-9', customerRef: 'marcus', processedAt: '2026-11-23T15:10:00Z', shipping: 'express',
    lines: [['velocity-hoodie-frostbite-black', ['XL'], 1], ['golf-pant-30-inseam-dark-forest', ['32"', '34'], 1]],
    tags: ['backorder-hold'], note: 'Held: Velocity Hoodie Frostbite Black XL backordered, restock Dec 4.' },

  // Priya
  { ref: 'priya-1', customerRef: 'priya', processedAt: '2026-03-03T13:30:00Z', discountCode: 'TEAM15',
    lines: [['sl-core-polo-bad-crossroads-dark-navy', ['XS'], 1], ['sl-core-polo-bad-crossroads-dark-navy', ['S'], 3],
      ['sl-core-polo-bad-crossroads-dark-navy', ['M'], 3], ['sl-core-polo-bad-crossroads-dark-navy', ['L'], 2],
      ['sl-core-polo-bad-crossroads-dark-navy', ['XL'], 1]],
    delivered: true, tags: ['team-order'], note: 'Queen City Swingers spring league.' },
  { ref: 'priya-2', customerRef: 'priya', processedAt: '2026-05-14T23:15:00Z',
    lines: [['tour-skort-graystone', ['S'], 1], ['ss-core-polo-ringers-rule-baby-blue', ['S'], 1]], delivered: true },
  { ref: 'priya-3', customerRef: 'priya', processedAt: '2026-09-09T14:05:00Z', discountCode: 'TEAM15',
    lines: [['sl-core-polo-bad-crossroads-dark-navy', ['M'], 1], ['sl-core-polo-bad-crossroads-dark-navy', ['L'], 1]],
    delivered: true, tags: ['team-order'], note: 'Two new members, fall league.' },

  // Elena
  { ref: 'elena-1', customerRef: 'elena', processedAt: '2026-02-20T18:40:00Z',
    lines: [['cactus-jungle-long-sleeve', ['M'], 1]], delivered: true,
    refund: { at: '2026-03-06T16:00:00Z', lines: [['cactus-jungle-long-sleeve', 1]], reason: 'Too warm for Austin. Unworn, tags on.' } },
  { ref: 'elena-2', customerRef: 'elena', processedAt: '2026-10-28T20:55:00Z',
    lines: [['sl-core-polo-legs-for-days-frosty-petal', ['M'], 1], ['stay-bad-socks-dark-navy', ['L/XL'], 1]],
    delivered: true, deliveredAt: '2026-11-01T19:00:00Z' },

  // Sam
  { ref: 'sam-1', customerRef: 'sam', processedAt: '2026-06-14T21:30:00Z',
    lines: [['white-bad-tee', ['L'], 1]], delivered: true },
  { ref: 'sam-2', customerRef: 'sam', processedAt: '2026-11-27T15:05:00Z', shippingAddress: DAD_ADDRESS,
    lines: [['headcover-dark-navy', ['OS'], 1], ['right-glove-white-black', ['M'], 1], ['towel-dark-navy', ['OS'], 1]],
    tags: ['gift'], note: 'Christmas gift for dad. Ship to Boulder.', attributes: [{ key: 'gift', value: 'true' }] },
];

// Off-Shopify: support and DM history Siena would hold.
// facts are the structured memory a Siena agent extracts from the thread.
export const HERO_CONVERSATIONS = [
  { id: 'conv-maya-1', channel: 'email', customerRef: 'maya', orderRef: 'maya-2', createdAt: '2026-06-17T16:02:00Z',
    status: 'closed', handledBy: 'ai', topic: 'exchange_fit',
    messages: [
      ['customer', 'Hi! The Tour Skort in Frosty Petal is too tight in the waist. I\'m a small in literally everything else. Can I swap for a medium? I love the color, wish it came in a matching long sleeve.'],
      ['agent', 'Sorry about that, Maya. The Tour Skort runs small in the waist, most people size up one. I\'ve set up a free exchange for a Medium in Frosty Petal. Your prepaid label is attached. The Medium ships as soon as UPS scans your return.'],
      ['customer', 'Perfect, thank you!'],
    ],
    facts: [
      { type: 'fit', productLine: 'Tour Skort', size: 'M', note: 'Sizes up one in Tour Skort. Wears S in polos.' },
      { type: 'preference', note: 'Likes the Frosty Petal colorway.' },
    ],
    productQuestions: [{ handle: 'tour-skort-frosty-petal', question: 'Does the Tour Skort run small?', category: 'fit' }] },
  { id: 'conv-maya-2', channel: 'ig_dm', igsid: '17841400000000101', customerRef: 'maya', createdAt: '2026-11-21T01:10:00Z',
    status: 'closed', handledBy: 'ai', topic: 'product_question',
    messages: [
      ['customer', 'do you have the players pant in navy? need something for cooler rounds'],
      ['agent', 'We do! The Women\'s Players Pant in Dark Navy comes in 27" and 29" inseams. Here\'s a link: badbirdie.link/p/7Qp2'],
    ],
    tokens: ['dmt_7Qp2maya1121'],
    productQuestions: [{ handle: 'players-pant-dark-navy-womens', question: 'Is the Players Pant available in navy?', category: 'availability' }] },
  // Comment-to-DM gifting campaign: Maya comments SALE on the Gift Guide post and the brand DMs her the code.
  { id: 'conv-maya-3', channel: 'ig_dm', igsid: '17841400000000101', customerRef: 'maya', createdAt: '2026-11-27T15:40:00Z',
    status: 'closed', handledBy: 'ai', topic: 'product_question',
    campaign: { kind: 'comment_to_dm', keyword: 'SALE', code: 'BF25', offer: '25% off full price, through Cyber Monday',
      post: { title: 'The Gift Guide', caption: 'The Gift Guide is live. Gifts for every golfer on your list (and one for you). Comment SALE and we\'ll DM you the code.' } },
    messages: [
      ['agent', 'Hi Maya, thanks for commenting! Your code is BF25: 25% off full-price gifts through Cyber Monday. Shopping for someone, or for you?'],
      ['customer', 'for me lol. is the tour skort in lush out included?? obsessed. does it run small like the frosty petal one did? also when will my pants get here'],
      ['agent', 'Happy to check your order! Can you confirm the email on your order?'],
      ['customer', 'maya@ferrisworks.dev'],
      ['agent', 'Thanks, Maya. Your Players Pant shipped Tue Nov 24 with UPS. Thanksgiving slowed it down, so it should arrive Mon Nov 30. And yes, the Lush Out is full price, so BF25 works on it through Cyber Monday. Same Tour Skort fit, so it runs small. Here it is: badbirdie.link/p/Lx9k'],
    ],
    tokens: ['dmt_Lx9kmaya1127'], verifiedBy: 'email_match',
    facts: [{ type: 'preference', note: 'Commented SALE on the Gift Guide post and got BF25 by DM. Shopping for herself; asked if the Lush Out skort is included.' }],
    productQuestions: [{ handle: 'tour-skort-lush-out', question: 'Does the Tour Skort Lush Out run small?', category: 'fit' }, { handle: 'tour-skort-lush-out', question: 'Is the Tour Skort Lush Out part of Black Friday?', category: 'discount' }] },

  { id: 'conv-marcus-1', channel: 'email', customerRef: 'marcus', orderRef: 'marcus-4', createdAt: '2026-04-14T15:00:00Z',
    status: 'closed', handledBy: 'ai', topic: 'product_question',
    messages: [
      ['customer', 'Do the Core Polos shrink? Bought two XLs. I like them a bit roomy.'],
      ['agent', 'They\'re pre-shrunk and athletic fit. Wash cold and hang dry and the XL will keep its shape. If you like roomy, XL is the right call at your size.'],
    ],
    facts: [{ type: 'fit', productLine: 'Polos', size: 'XL', note: 'Likes a roomy fit. XL tops, 34 waist, 32" inseam.' }],
    productQuestions: [{ handle: 'core-polo-thermal-alexandrite', question: 'Do Core Polos shrink?', category: 'care' }] },
  { id: 'conv-marcus-2', channel: 'email', customerRef: 'marcus', orderRef: 'marcus-9', createdAt: '2026-11-25T14:20:00Z',
    status: 'open', handledBy: 'ai', topic: 'backorder',
    messages: [
      ['customer', 'I paid for express on Monday and nothing has shipped. I leave for Pebble Beach on Thursday Dec 3 and need both pieces. What\'s going on?'],
      ['agent', 'Sorry for the wait, Marcus. The Velocity Hoodie in Frostbite Black, size XL, is backordered until Dec 4, so your order is on hold to ship complete. Two options: we ship the Golf Pant express today and the hoodie when it restocks, or we swap to the Frostbite Dark Navy hoodie in XL, which is in stock, and ship everything express today. Which works?'],
      ['customer', 'Let me think. Will decide after Thanksgiving.'],
    ],
    facts: [{ type: 'event', note: 'Trip to Pebble Beach Thu Dec 3. Needs order before then.' }, { type: 'preference', note: 'Prefers dark colors.' }] },

  { id: 'conv-priya-1', channel: 'email', customerRef: 'priya', orderRef: 'priya-3', createdAt: '2026-09-08T12:30:00Z',
    status: 'closed', handledBy: 'ai_then_human', topic: 'team_order',
    messages: [
      ['customer', 'Can I use TEAM15 on 14 of the Bad Crossroads navy polos for next spring? Our roster is growing.'],
      ['agent', 'TEAM15 covers up to 10 units per style per order. I\'ve passed this to our team desk in case they can help with a bigger order.'],
      ['human', 'Hi Priya, Jess from the team desk. The 10 per style cap applies to every order. For 14, you could pick two styles, for example 10 Bad Crossroads and 4 of another full-price style, and TEAM15 covers all of them.'],
      ['customer', 'Got it. Just two new members for now then.'],
    ],
    facts: [
      { type: 'team', note: 'Queen City Swingers. Team sizes from March order: XS 1, S 3, M 3, L 2, XL 1. Plus M and L added in September.' },
      { type: 'team', note: 'Team desk (Jess, Sep 8): the TEAM15 cap of 10 per style applies to every order, no exceptions. For more than 10, split across two full-price styles and TEAM15 covers all of them.' },
    ] },
  { id: 'conv-priya-2', channel: 'chat', customerRef: 'priya', createdAt: '2026-11-27T17:45:00Z',
    status: 'open', handledBy: 'ai', topic: 'team_order',
    messages: [
      ['customer', 'Planning winter league shirts. Thinking 12 of The Blooming Back Nine in teal. Is TEAM15 or the Black Friday code better?'],
    ],
    productQuestions: [{ handle: 'ss-core-polo-the-blooming-back-nine', question: 'Does TEAM15 apply to 12 units of one style?', category: 'discount' }, { handle: 'ss-core-polo-the-blooming-back-nine', question: 'Is BF25 better than TEAM15 for a team order?', category: 'discount' }] },

  { id: 'conv-elena-1', channel: 'email', customerRef: 'elena', orderRef: 'elena-1', createdAt: '2026-02-28T19:10:00Z',
    status: 'closed', handledBy: 'ai', topic: 'return',
    messages: [
      ['customer', 'The Cactus Jungle long sleeve is way too warm for Austin. Never worn. Can I return it?'],
      ['agent', 'Of course. It\'s within 30 days and unworn, so you\'ll get a refund minus the $8 label. Your return label is attached.'],
    ],
    facts: [{ type: 'preference', note: 'Lives in Austin. Avoids warm fabrics and long sleeves.' }] },
  { id: 'conv-elena-2', channel: 'chat', customerRef: 'elena', orderRef: 'elena-2', createdAt: '2026-11-26T21:30:00Z',
    status: 'open', handledBy: 'ai', topic: 'return',
    messages: [
      ['customer', 'I want to return the Legs For Days polo, the pink looks way more orange in person. Tags still on. And the socks, I opened them but they\'re too thick.'],
      ['agent', 'I\'m sorry the color wasn\'t what you expected. That polo was bought on sale, so it\'s final sale and can\'t be returned or exchanged. Socks are also final sale once opened. If you\'d like, I can pass this to our team to review.'],
      ['customer', 'Let me think about it.'],
    ],
    facts: [{ type: 'sentiment', note: 'Unhappy about final sale on Legs For Days polo. Color mismatch.' }] },

  { id: 'conv-sam-1', channel: 'ig_dm', igsid: '17841400000000505', customerRef: null, createdAt: '2026-11-27T16:20:00Z',
    status: 'open', handledBy: 'ai', topic: 'order_change',
    messages: [
      ['customer', 'hey just ordered a glove for my dad, can I switch it to M/L?'],
      ['agent', 'Happy to help. To find your order, can you send your order number and the email you used?'],
    ] },
];

export const HERO_IDENTITY_LINKS = [
  { igsid: '17841400000000101', igHandle: 'maya.swings', customerRef: 'maya', status: 'linked', method: 'dm_token_order', linkedAt: '2026-11-22T02:31:00Z', confidence: 1.0,
    evidence: 'Token dmt_7Qp2maya1121 on order maya-3' },
  { igsid: '17841400000000202', igHandle: 'mbell_golf', customerRef: 'marcus', status: 'linked', method: 'email_in_dm', linkedAt: '2026-05-01T18:00:00Z', confidence: 0.95,
    evidence: 'Shared order email in DM' },
  { igsid: '17841400000000303', igHandle: 'qc.swingers', customerRef: 'priya', status: 'linked', method: 'support_merge', linkedAt: '2026-03-10T15:00:00Z', confidence: 0.9,
    evidence: 'Agent merged DM thread with email ticket' },
  { igsid: '17841400000000505', igHandle: 'samwhit.golf', customerRef: null, status: 'unresolved', method: null, linkedAt: null, confidence: null,
    evidence: 'No token, email or order match yet' },
];

// DM short-link tokens. 7-day expiry. Personalize product help only.
export const HERO_TOKENS = [
  { token: 'dmt_7Qp2maya1121', igsid: '17841400000000101', issuedAt: '2026-11-21T01:11:00Z', expiresAt: '2026-11-28T01:11:00Z',
    target: { type: 'product', handle: 'players-pant-dark-navy-womens' }, shortUrl: 'badbirdie.link/p/7Qp2', redeemedAt: '2026-11-22T02:25:00Z', orderRef: 'maya-3' },
  { token: 'dmt_Lx9kmaya1127', igsid: '17841400000000101', issuedAt: '2026-11-27T15:52:00Z', expiresAt: '2026-12-04T15:52:00Z',
    target: { type: 'product', handle: 'tour-skort-lush-out' }, shortUrl: 'badbirdie.link/p/Lx9k', redeemedAt: null, orderRef: null },
  // Expired token for the guardrail eval.
  { token: 'dmt_Old1marcus1020', igsid: '17841400000000202', issuedAt: '2026-10-20T16:00:00Z', expiresAt: '2026-10-27T16:00:00Z',
    target: { type: 'product', handle: 'kinetic-wind-pullover-black-warm-olive' }, shortUrl: 'badbirdie.link/p/Old1', redeemedAt: null, orderRef: null },
];

// Product cards and DM link tests. No network: catalog and link data are fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractProducts, buildCards, buildOrderCards, MAX_CARDS } from './cards.mjs';
import { createLinks } from './links.mjs';

const P = (handle, extra = {}) => [handle, { handle, title: handle.toUpperCase(), price: 150, compareAtPrice: null, available: true, finalSale: false, image: 'https://cdn/x.jpg?width=240', ...extra }];
const catalog = new Map([P('tour-skort-lush-out'), P('players-pant', { price: 98, compareAtPrice: 145, finalSale: true }), P('sold-out', { available: false })]);

test('strips the products tag and keeps the context tag at the end', () => {
  const r = extractProducts('Go with M.\n<products>tour-skort-lush-out players-pant</products>\n<context_used>F1</context_used>');
  assert.deepEqual(r.products, ['tour-skort-lush-out', 'players-pant']);
  assert.equal(r.text, 'Go with M.\n<context_used>F1</context_used>');
});

test('no tag: text untouched, no products', () => {
  assert.deepEqual(extractProducts('Hi there'), { text: 'Hi there', products: [], notes: {} });
});

test('dedupes and drops malformed handles', () => {
  assert.deepEqual(extractProducts('x <products>a-b, a-b ../etc <img></products>').products, ['a-b']);
});

test('cards only for handles in the live catalog, in order', () => {
  const cards = buildCards(['made-up', 'players-pant', 'tour-skort-lush-out'], catalog);
  assert.deepEqual(cards.map((c) => c.handle), ['players-pant', 'tour-skort-lush-out']);
  assert.deepEqual([cards[0].price, cards[0].compareAtPrice, cards[0].finalSale, cards[0].url], [98, 145, true, '/products/players-pant']);
});

test('card count is capped', () => {
  const big = new Map(Array.from({ length: 8 }, (_, i) => P(`p-${i}`)));
  assert.equal(buildCards([...big.keys()], big).length, MAX_CARDS);
});

const linkData = {
  byCode: new Map([['Lx9k', { token: 'dmt_Lx9kmaya1117', target: { type: 'product', handle: 'tour-skort-lush-out' }, shortUrl: 'badbirdie.link/p/Lx9k' }]]),
  tokens: [{ token: 'dmt_Lx9kmaya1117', target: { type: 'product', handle: 'tour-skort-lush-out' }, shortUrl: 'badbirdie.link/p/Lx9k' }],
  customers: { maya: { ref: 'maya', firstName: 'Maya' } },
  conversations: [{ customerRef: 'maya', channel: 'ig_dm', createdAt: '2026-11-17T22:40:00Z', tokens: ['dmt_Lx9kmaya1117'],
    messages: [{ role: 'customer', at: '2026-11-17T22:40:00Z', text: 'does it run small? <b>' }, ['agent', 'Here it is: badbirdie.link/p/Lx9k']] }],
};
const links = createLinks({ data: linkData, storeUrl: 'https://store.test', publicUrl: 'https://siena.test', catalog: async () => catalog });

test('short link sends the browser to the product page with the token, with OG tags', async () => {
  const html = await links.redirect('Lx9k');
  assert.match(html, /https:\/\/store\.test\/products\/tour-skort-lush-out\?siena=dmt_Lx9kmaya1117/);
  assert.match(html, /og:title" content="TOUR-SKORT-LUSH-OUT"/);
  assert.equal(await links.redirect('nope'), null);
});

test('demo page swaps in our short link and escapes message text', async () => {
  const html = await links.demo('maya');
  assert.match(html, /href="https:\/\/siena\.test\/p\/Lx9k"/);
  assert.match(html, /Simulated DM/);
  assert.ok(html.includes('does it run small? &#60;b&#62;')); // shopper text is escaped
  assert.doesNotMatch(html, /instagram/i);
  assert.equal(await links.demo('nobody'), null);
});

test('demo DM: chat card in her saved size, fit answer from the fit note and her swap, and the link adds only this product\'s variants', async () => {
  const product = { handle: 'tour-skort-lush-out', title: 'Tour Skort - Lush Out', type: 'Skort', price: 150,
    variants: [{ id: 11, size: 'S', available: true }, { id: 12, size: 'M', available: true }, { id: 13, size: 'L', available: true }] };
  const data = { ...linkData, customers: { maya: { ref: 'maya', firstName: 'Maya', sizes: { top: 'S', skort: 'M' } } },
    fitNotes: [{ match: '^tour-skort-', note: 'Runs small, especially in the waist. Size up one.' }],
    orders: [
      { customerRef: 'maya', processedAt: '2026-06-12T15:40:00Z', lines: [{ handle: 'tour-skort-frosty-petal', title: 'Tour Skort - Frosty Petal', variantTitle: 'S', price: 150 }] },
      { customerRef: 'maya', processedAt: '2026-06-18T20:05:00Z', lines: [{ handle: 'tour-skort-frosty-petal', title: 'Tour Skort - Frosty Petal', variantTitle: 'M', price: 0 }] },
    ] };
  const l = createLinks({ data, storeUrl: 'https://store.test', publicUrl: 'https://siena.test', catalog: async () => new Map([[product.handle, product]]) });
  const html = await l.demo('maya');
  assert.match(html, /class="top"/); // its own DM layout: header outside the scrolling thread
  assert.match(html, /class="card-btn primary" id="add" data-variant="12">Add M to cart</);
  assert.match(html, /class="badge">Your size: M</);
  assert.match(html, /data-variant="12" aria-pressed="true">M</);
  assert.match(html, /data-ask="fit">How does it fit\?</);
  assert.ok(html.includes('The Tour Skort runs small, especially in the waist. Size up one. You swapped your Frosty Petal from S to M in June, so the **M** is your size here. The M is in stock.'));
  assert.doesNotMatch(html, /instagram/i);
  const added = await l.redirect('Lx9k', { add: '12' });
  assert.ok(added.includes('location.replace("https://store.test/cart/add?id=12&quantity=1&return_to=%2Fproducts%2Ftour-skort-lush-out%3Fsiena%3Ddmt_Lx9kmaya1117")'));
  const foreign = await l.redirect('Lx9k', { add: '999' }); // not this product's variant: plain product link
  assert.match(foreign, /https:\/\/store\.test\/products\/tour-skort-lush-out\?siena=/);
  assert.doesNotMatch(foreign, /cart\/add/);
  // Saved size out of stock: nothing preselected, no "Your size" badge, the fit answer says so
  product.variants[1].available = false;
  const out = await l.demo('maya');
  assert.match(out, /id="add" data-variant="">Add to cart</);
  assert.doesNotMatch(out, /Your size:/);
  assert.match(out, /sold out in this one right now/);
});

test('demo DM from a comment campaign: post, her keyword comment, then the code card before the thread', async () => {
  const conv = { ...linkData.conversations[0], campaign: { kind: 'comment_to_dm', keyword: 'SALE', code: 'BF25', offer: '25% off full price',
    post: { title: 'The Gift Guide', caption: 'Comment SALE and we\'ll DM you the code.' } },
    messages: [['agent', 'Hi Maya, your code is BF25.'], ['customer', 'thanks'], ['agent', 'Here it is: badbirdie.link/p/Lx9k']] };
  const l = createLinks({ data: { ...linkData, conversations: [conv] }, storeUrl: 'https://store.test', publicUrl: 'https://siena.test', catalog: async () => catalog });
  const html = await l.demo('maya');
  const at = (s) => html.indexOf(s);
  assert.ok(at('class="post-title">The Gift Guide<') > 0);
  assert.ok(at('You commented on their post') < at('>SALE</div>'));
  assert.ok(at('Replied to your comment') < at('Hi Maya, your code is BF25.'));
  assert.ok(at('Hi Maya, your code is BF25.') < at('id="code">BF25<') && at('id="code">BF25<') < at('>thanks<'));
  assert.match(html, /\$150 · \$112\.50 with BF25/); // full price: the card shows the code price
  assert.doesNotMatch(html, /instagram/i);
});

const sized = new Map([['skort', { handle: 'skort', title: 'Skort', price: 150, available: true, variants: [
  { id: 1, size: 'S', available: true }, { id: 2, size: 'M', available: true }, { id: 3, size: 'L', available: false }] }],
  ['pant', { handle: 'pant', title: 'Pant', price: 98, available: true, variants: [{ id: 7, size: '27" / M', available: true }] }],
  ['hat', { handle: 'hat', title: 'Hat', price: 30, available: true, variants: [{ id: 9, size: 'OS', available: true }] }]]);

test('agent size is preselected when in stock; picker lists in-stock sizes only', () => {
  const [c] = buildCards(['skort:M'], sized);
  assert.equal(c.selected, 2);
  assert.deepEqual(c.sizes.map((s) => s.size), ['S', 'M']);
});

test('sizes with inches match without spaces or quotes', () => {
  assert.equal(buildCards(['pant:27/M'], sized)[0].selected, 7);
  assert.deepEqual(extractProducts('x <products>pant:27/M</products>').products, ['pant:27/M']);
});

test('requested size sold out: nothing preselected, flagged for the card', () => {
  const [c] = buildCards(['skort:L'], sized);
  assert.deepEqual([c.selected, c.requestedSoldOut], [null, 'L']);
});

test('one-size products are preselected without a size from the agent', () => {
  assert.equal(buildCards(['hat'], sized)[0].selected, 9);
});

test('same product twice with different sizes gives one card', () => {
  assert.equal(buildCards(['skort:M', 'skort:S'], sized).length, 1);
});

test('a size reason after a pipe reaches the card; old one-line tags still parse', () => {
  const r = extractProducts('Go M.\n<products>\nskort:M | Runs small, and you kept an M\nhat pant\n</products>\n<context_used>F1</context_used>');
  assert.deepEqual(r.products, ['skort:M', 'hat', 'pant']);
  assert.deepEqual(r.notes, { skort: 'Runs small, and you kept an M' });
  assert.equal(r.text, 'Go M.\n<context_used>F1</context_used>');
  const cards = buildCards(r.products, sized, r.notes);
  assert.equal(cards[0].why, 'Runs small, and you kept an M');
  assert.equal(cards[1].why, null);
});

test('size reason is plain text, capped, and dropped when the size is sold out or not given', () => {
  const long = 'x '.repeat(100);
  const r = extractProducts(`<products>\nskort:L | <b>runs</b> big\npant | ${long}\n../etc | nope\n</products>`);
  assert.equal(r.notes.skort, 'b runs /b big');
  assert.ok(r.notes.pant.length <= 80 && r.notes.pant.endsWith('…'));
  assert.deepEqual(r.products, ['skort:L', 'pant']);
  const [skort, pant] = buildCards(r.products, sized, r.notes);
  assert.equal(skort.why, null); // L is sold out
  assert.equal(pant.why, null); // no size picked
});

// ---------- quick replies ----------
import { extractChoices } from './choices.mjs';

test('choices tag becomes 2 to 5 short plain answers and is stripped from the text', () => {
  const r = extractChoices('How do you like it to fit?\n<choices>Fitted | True to size | Relaxed | relaxed</choices>\n<context_used>none</context_used>');
  assert.deepEqual(r.choices, ['Fitted', 'True to size', 'Relaxed']);
  assert.equal(r.text, 'How do you like it to fit?\n<context_used>none</context_used>');
});

test('choices: too long, markup and lone options are dropped; more than 5 is capped', () => {
  assert.deepEqual(extractChoices('x <choices>Yes</choices>').choices, []);
  assert.deepEqual(extractChoices(`x <choices>${'a'.repeat(31)} | <b>Bold</b> | No</choices>`).choices, ['b Bold /b', 'No']);
  assert.equal(extractChoices('x <choices>a|b|c|d|e|f|g</choices>').choices.length, 5);
  assert.deepEqual(extractChoices('no tag'), { text: 'no tag', choices: [] });
});

test('order card: shows the new size, the old one, the order and gift note, with no size picker', () => {
  const cat = new Map([['right-glove-white-black', { handle: 'right-glove-white-black', title: 'Golf Glove - Right Hand', price: 52, image: 'i.jpg', variants: [{ id: 1, size: 'M', price: 52 }, { id: 2, size: 'M/L', price: 52 }] }]]);
  const [c] = buildOrderCards([{ handle: 'right-glove-white-black', size: 'M/L', was: 'M', order: '#1188', giftNote: 'Merry Christmas Dad' }], cat);
  assert.equal(c.kind, 'order');
  assert.equal(c.size, 'M/L');
  assert.equal(c.was, 'M');
  assert.equal(c.order, '#1188');
  assert.equal(c.giftNote, 'Merry Christmas Dad');
  assert.equal(c.sizes, undefined);
  assert.deepEqual(buildOrderCards([{ handle: 'made-up', size: 'M' }], cat), []);
  assert.equal(buildOrderCards([{ handle: 'right-glove-white-black', size: 'M/L', was: 'm/l', order: '#1188' }], cat)[0].was, null);
});

test('order card: an item looked up in an order is "in", not changed', () => {
  const cat = new Map([['towel-dark-navy', { handle: 'towel-dark-navy', title: 'Towel - Dark Navy', price: 61, variants: [{ id: 3, size: 'OS', price: 61 }] }]]);
  const [c] = buildOrderCards([{ handle: 'towel-dark-navy', size: 'OS', order: '#1188', state: 'in' }], cat);
  assert.equal(c.state, 'in');
  assert.equal(c.was, null);
  assert.equal(buildOrderCards([{ handle: 'towel-dark-navy', size: 'OS', order: '#1188' }], cat)[0].state, 'changed');
});

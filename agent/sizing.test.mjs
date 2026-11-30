import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapSize, brandKey, brandInText, normLetter, parseWaist } from './sizing.mjs';
import { buildSizeMap } from '../generator/size-map.mjs';

const table = buildSizeMap();
const m = (input, product) => mapSize({ dept: null, fit: 'fits_well', ...input }, { table, product });
const letters = (type, handle, sizes, dept, outOf = []) => ({ handle, type, dept, variants: sizes.map((s) => ({ size: s, available: !outOf.includes(s) })) });

const mensPolo = letters("Men's Polo", 'core-polo-test', ['S', 'M', 'L', 'XL', 'XXL', '3XL'], 'men');
const womensPolo = letters("Women's Polo", 'ss-core-polo-test', ['XS', 'S', 'M', 'L', 'XL'], 'women');
const tourSkort = letters("Women's Skort", 'tour-skort-lush-out', ['XS', 'S', 'M', 'L', 'XL'], 'women', ['L']);
const hoodie = letters('Hoodie', 'velocity-hoodie-test', ['S', 'M', 'L', 'XL', 'XXL', '3XL'], 'unisex');
const golfPant = { handle: 'golf-pant-dark-forest', type: "Men's Pants", dept: 'men', variants: ['30', '32', '34'].flatMap((i) => ['30', '32', '34', '36', '38'].map((w) => ({ size: `${i}" / ${w}`, available: !(i === '32' && w === '36') }))) };

test('the table is labeled illustrative', () => {
  assert.equal(table.illustrative, true);
  assert.match(table.label, /not real/i);
  assert.equal(m({ brand: 'FootJoy', category: 'tops', size: 'L' }, mensPolo).illustrative, true);
});

test('brand names and aliases', () => {
  assert.equal(brandKey('Foot Joy'), 'footjoy');
  assert.equal(brandKey('FJ'), 'footjoy');
  assert.equal(brandKey('G/FORE'), 'gfore');
  assert.equal(brandKey('Nike'), 'nikegolf');
  assert.equal(brandKey('lulu'), 'lululemon');
  assert.equal(brandKey('Galvin Green'), null);
  assert.equal(brandKey('Fjallraven'), null);
});

test('brandInText needs the brand in the shopper message', () => {
  assert.ok(brandInText('petermillar', 'I wear an L in peter millar polos'));
  assert.ok(brandInText('footjoy', 'my FJ pants are 34x32'));
  assert.ok(!brandInText('footjoy', 'I went fjord fishing'));
  assert.ok(!brandInText('gfore', 'what size should I get?'));
});

test('size words and waists', () => {
  assert.equal(normLetter('medium'), 'M');
  assert.equal(normLetter('X-Large'), 'XL');
  assert.equal(normLetter('2XL'), 'XXL');
  assert.deepEqual(parseWaist('34x32'), { waist: 34, inseam: 32 });
  assert.deepEqual(parseWaist('34 waist'), { waist: 34, inseam: null });
  assert.equal(parseWaist('large'), null);
});

test('straight match, high confidence, card size', () => {
  const r = m({ brand: 'FootJoy', category: 'tops', size: 'L' }, mensPolo);
  assert.equal(r.size, 'L');
  assert.equal(r.cardSize, 'L');
  assert.equal(r.confidence, 'high');
  assert.equal(r.alternative, null);
  assert.equal(r.inStock, true);
});

test('roomier brand sits between two of ours: picks the larger, gives the other', () => {
  const r = m({ brand: 'Peter Millar', category: 'tops', size: 'L' }, mensPolo);
  assert.equal(r.size, 'XL');
  assert.equal(r.alternative, 'L');
  assert.equal(r.confidence, 'medium');
  assert.match(r.reason, /between our L and XL/);
});

test('snug moves up one, loose moves down one', () => {
  assert.equal(m({ brand: 'Nike Golf', category: 'tops', size: 'M', fit: 'snug' }, mensPolo).size, 'L');
  assert.equal(m({ brand: 'Nike Golf', category: 'tops', size: 'M', fit: 'loose' }, mensPolo).size, 'S');
});

test('fit unknown drops confidence to medium', () => {
  assert.equal(m({ brand: 'FootJoy', category: 'tops', size: 'L', fit: null }, mensPolo).confidence, 'medium');
});

test('G/FORE women: slim, so M sits between our S and M; snug moves it to between M and L', () => {
  const r = m({ brand: 'G/FORE', category: 'tops', dept: 'women', size: 'M', fit: 'snug' }, womensPolo);
  assert.equal(r.size, 'L');
  assert.equal(r.alternative, 'M');
  assert.equal(m({ brand: 'G/FORE', category: 'tops', dept: 'women', size: 'M' }, womensPolo).size, 'M');
});

test('Tour Skort runs small: product fit note sizes up', () => {
  const r = m({ brand: 'Nike Golf', category: 'womens_bottoms', size: 'S' }, tourSkort);
  assert.equal(r.size, 'M');
  assert.match(r.reason, /Size up one/);
  assert.equal(r.inStock, true);
});

test('lululemon women numeric sizes, and a sold out size reports inStock false', () => {
  const r = m({ brand: 'lululemon', category: 'womens_bottoms', size: '8' }, tourSkort);
  assert.equal(r.size, 'L'); // 8 = our M, Tour Skort +1
  assert.equal(r.inStock, false);
  const six = m({ brand: 'lululemon', category: 'womens_bottoms', size: '6' });
  assert.deepEqual([six.size, six.alternative], ['M', 'S']);
});

test('women in a unisex hoodie size down one', () => {
  assert.equal(m({ brand: 'FootJoy', category: 'outerwear', dept: 'women', size: 'M' }, hoodie).size, 'S');
  assert.equal(m({ brand: 'FootJoy', category: 'outerwear', dept: 'men', size: 'M' }, hoodie).size, 'L'); // FJ outerwear roomy: between M and L
});

test('a size the product does not make clamps to the nearest, low confidence', () => {
  const r = m({ brand: 'FootJoy', category: 'outerwear', dept: 'women', size: 'S' }, hoodie);
  assert.equal(r.size, 'S');
  assert.equal(r.confidence, 'low');
});

test('men\'s pants: waist, inseam and the card size in inseam/waist form', () => {
  const r = m({ brand: 'FootJoy', category: 'mens_pants', size: '34x32' }, golfPant);
  assert.equal(r.size, '34');
  assert.equal(r.cardSize, '32/34');
  const g = m({ brand: 'G/FORE', category: 'mens_pants', size: '34x31' }, golfPant);
  assert.equal(g.size, '34'); // runs an inch small: 33, between 32 and 34
  assert.equal(g.alternative, '32');
  assert.match(g.reason, /32" is the closest|30" is the closest/);
  const noInseam = m({ brand: 'Nike', category: 'mens_pants', size: '36' }, golfPant);
  assert.equal(noInseam.cardSize, null);
  assert.equal(noInseam.needs, 'inseam');
  assert.equal(m({ brand: 'Nike', category: 'mens_pants', size: '36x32' }, golfPant).inStock, false);
});

test('unknown brand never returns a size', () => {
  const r = m({ brand: 'Galvin Green', category: 'tops', size: 'M' }, mensPolo);
  assert.equal(r.match, false);
  assert.equal(r.size, undefined);
  assert.equal(r.fallback, 'size-guide');
});

test('no comparison for products outside the categories', () => {
  const glove = letters('Golf Glove', 'right-glove-test', ['S', 'M', 'M/L', 'L'], 'unisex');
  assert.equal(m({ brand: 'FootJoy', category: 'tops', size: 'M' }, glove).match, false);
});

test('tops without a department and no product asks for it', () => {
  const r = m({ brand: 'FootJoy', category: 'tops', size: 'M' });
  assert.equal(r.match, false);
  assert.match(r.reason, /men's or women's/);
});

test('comparing a different category is a starting point, not high confidence', () => {
  const r = m({ brand: 'FootJoy', category: 'outerwear', dept: 'men', size: 'L' }, mensPolo);
  assert.notEqual(r.confidence, 'high');
});

test('unreadable size falls back', () => {
  assert.equal(m({ brand: 'FootJoy', category: 'tops', size: 'regular' }, mensPolo).match, false);
});

test('a usual size with no brand maps one to one, then the fit note; saved only if typed', async () => {
  const { mapSize, isUsual, sizeInText } = await import('./sizing.mjs');
  const skort = { handle: 'tour-skort-test', type: "Women's Skort", dept: 'women', variants: ['XS', 'S', 'M', 'L', 'XL'].map((size) => ({ size, available: true })) };
  const r = mapSize({ brand: 'usual', category: 'womens_bottoms', size: 'S' }, { product: skort });
  assert.deepEqual([r.match, r.brand, r.size, r.cardSize], [true, 'usual', 'M', 'M']);
  assert.equal(mapSize({ brand: 'usual', category: 'tops', dept: 'men', size: 'L' }).size, 'L');
  assert.equal(mapSize({ brand: 'usual', category: 'tops', size: 'L' }).match, false, "tops need men's or women's");
  assert.ok(isUsual('usual') && isUsual('Usual size') && !isUsual('FootJoy'));
  assert.ok(sizeInText('S', "I'm usually S") && !sizeInText('M', "I'm usually S"));
});

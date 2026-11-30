import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractCompetitors } from './competitors.mjs';

test('extracts a competitor the shopper named and strips the tag', () => {
  const r = extractCompetitors('Go with a 34.\n<shopper_owns>FootJoy | Performance pant | 34 | a bit long</shopper_owns>\n<products>players-pant:34</products>', 'My FootJoy pants are a 34, a bit long');
  assert.deepEqual(r.competitors, [{ brand: 'FootJoy', item: 'Performance pant', size: '34', fit: 'a bit long' }]);
  assert.equal(r.text, 'Go with a 34.\n<products>players-pant:34</products>');
});

test('brand must be in the shopper message (spacing and case ignored)', () => {
  const r = extractCompetitors('x <shopper_owns>Peter Millar | polo | L |\nG/FORE | shoes | 10 |</shopper_owns>', 'I wear an L in peter millar polos');
  assert.deepEqual(r.competitors.map((c) => c.brand), ['Peter Millar']);
  assert.equal(r.dropped.length, 1);
  assert.equal(r.competitors[0].fit, null);
});

test('never logs Bad Birdie itself, and no tag means nothing', () => {
  assert.equal(extractCompetitors('<shopper_owns>Bad Birdie | polo | M |</shopper_owns>', 'my bad birdie polo is M').competitors.length, 0);
  const r = extractCompetitors('Hi there', 'FootJoy');
  assert.deepEqual(r, { text: 'Hi there', competitors: [], dropped: [] });
});

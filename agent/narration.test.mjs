import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNarration, stripNarration } from './narration.mjs';

test('drops reasoning about the shopper before a tool call (Act 2, Nov 27)', () => {
  const leak = 'The shopper clearly asked for this exact change, with no price difference and no warnings, so I\'ll confirm it.';
  assert.ok(isNarration(leak));
  assert.equal(stripNarration(leak), '');
});

test('keeps a short heads-up and real answers', () => {
  assert.equal(stripNarration('Let me check that order.'), 'Let me check that order.');
  const answer = 'No, BF25 doesn\'t work on this hoodie. It\'s already on sale.';
  assert.equal(stripNarration(answer), answer);
});

test('keeps the answer and drops only the narrating sentence', () => {
  assert.equal(stripNarration('Good news, M/L is in stock. The user wants a gift note too, so I should add it.'), 'Good news, M/L is in stock.');
});

test('mentions of tool fields count as narration', () => {
  assert.ok(isNarration('I will pass instruction_quote now.'));
});

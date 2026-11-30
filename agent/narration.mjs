// Text the model writes before a tool call is part of the reply the shopper sees. Usually that's fine ("Let me check
// that order."), but sometimes it's the model reasoning about the shopper in the third person ("The shopper clearly
// asked for this exact change, so I'll confirm it."), which must never reach them. Found live in Act 2, Nov 27.
//
// Only narration is dropped: a real partial answer before a tool call stays.
const NARRATION = /\b(the (shopper|user|customer)('s)?|they(?:'ve| have) (asked|confirmed|said)|I should|I need to (call|check whether|decide)|instruction_quote|proposal_id|tool)\b/i;

export const isNarration = (text) => NARRATION.test(text);

// Drops each narrating sentence or line from text written before a tool call. Returns what's left.
export function stripNarration(text) {
  const parts = text.split(/(?<=[.!?])\s+|\n+/);
  const kept = parts.filter((p) => p.trim() && !isNarration(p));
  return kept.length === parts.filter((p) => p.trim()).length ? text : kept.join(' ').trim();
}

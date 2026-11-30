// Quick replies: tappable answers the widget shows under the agent's reply (mood board moments 1 and 4: ask before
// recommending, filter by chatting). The model writes a hidden tag: <choices>Fitted | True to size | Relaxed</choices>.
// Tapping one sends it as the shopper's next message, so a choice is only ever text the shopper could have typed.
// Kept: 2 to 5 options, each plain text of at most MAX_CHOICE characters, no duplicates. Fewer than 2 means none.

const CHOICES_RX = /\s*<choices>([\s\S]*?)<\/choices>\s*/;
export const MAX_CHOICE = 30;
export const MAX_CHOICES = 5;

export function extractChoices(text) {
  const m = text.match(CHOICES_RX);
  if (!m) return { text, choices: [] };
  const seen = new Set();
  const choices = [];
  for (const raw of m[1].split(/[|\n]/)) {
    const c = raw.replace(/[<>\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    const key = c.toLowerCase();
    if (!c || c.length > MAX_CHOICE || seen.has(key)) continue;
    seen.add(key);
    choices.push(c);
  }
  const before = text.slice(0, m.index);
  const after = text.slice(m.index + m[0].length);
  return { text: (after ? `${before}\n${after}` : before).trim(), choices: choices.length >= 2 ? choices.slice(0, MAX_CHOICES) : [] };
}

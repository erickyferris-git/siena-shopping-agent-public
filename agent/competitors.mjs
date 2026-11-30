// Competitor products the shopper says they own or wear.
// The model writes a hidden tag, one item per line: <shopper_owns>FootJoy | HydroLite rain jacket | L | roomy in the shoulders</shopper_owns>
// (brand | item | size | fit, blanks allowed). Code keeps a line only if the brand appears in the shopper's own message,
// so the model can't log something from history or make one up. Logged to competitors.jsonl for reporting and, later,
// cross-brand size mapping.

const OWNS_RX = /\s*<shopper_owns>([\s\S]*?)<\/shopper_owns>\s*/;
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const clip = (s, n) => String(s ?? '').trim().slice(0, n) || null;
const OWN_BRAND = new Set(['badbirdie']);

export function extractCompetitors(text, userText = '') {
  const m = text.match(OWNS_RX);
  if (!m) return { text, competitors: [], dropped: [] };
  const said = norm(userText);
  const competitors = [];
  const dropped = [];
  for (const line of m[1].split('\n').map((l) => l.trim()).filter(Boolean)) {
    const [brand, item, size, fit] = line.split('|');
    const b = clip(brand, 40);
    const key = norm(b);
    if (!key || OWN_BRAND.has(key) || !said.includes(key)) { dropped.push(line.slice(0, 120)); continue; }
    competitors.push({ brand: b, item: clip(item, 80), size: clip(size, 16), fit: clip(fit, 120) });
  }
  const before = text.slice(0, m.index);
  const after = text.slice(m.index + m[0].length);
  return { text: (after ? `${before}\n${after}` : before).trim(), competitors: competitors.slice(0, 5), dropped };
}

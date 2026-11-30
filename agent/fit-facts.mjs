// Fit facts Siena learns in chat ("wears Peter Millar L, mapped to our XL"). Kept in Siena's own layer, never written
// to Shopify: it's data Siena holds that the merchant's platform doesn't.
//
// Stored as fit-facts.jsonl on the runtime disk. Key, strongest first:
//   customer:<ref>   signed in, verified, or a DM token / IG account linked to a customer
//   igsid:<id>       product tier through a DM token whose IG account isn't linked yet
//   email:<email>    Klaviyo popup-only profile, no customer record (Ricky approved Nov 21)
//   pending:<hash>   a typed email, save-only: never loaded, moved to a real key once proven (agent/pending.mjs)
//   device:<hash>    anonymous, but said yes to "remember on this device" (agent/device.mjs). Chosen in chat.mjs, not here.
// Anonymous shoppers get no key: the map_size result stays in their session history only.
//
// One fact per (category, dept): a newer one replaces the older when loaded.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RUNTIME } from './runtime.mjs';

export function fitKey(identity) {
  if (!identity || identity.tier === 'anonymous') return null;
  if (identity.customerRef) return `customer:${identity.customerRef}`;
  if (identity.igsid) return `igsid:${identity.igsid}`;
  if (identity.email) return `email:${String(identity.email).toLowerCase()}`;
  return null;
}

// load() takes one key or a list (a remembered device plus a stronger key). Rows are in the order they were saved,
// so across keys the newest fact still wins.
export const keyList = (key) => [].concat(key ?? []).filter(Boolean);

const latest = (facts) => {
  const by = new Map();
  for (const f of facts) by.set(`${f.category}|${f.dept ?? ''}`, f);
  return [...by.values()];
};

export function createFileStore(file = join(RUNTIME, 'fit-facts.jsonl')) {
  return {
    load(key) {
      const ks = keyList(key);
      if (!ks.length || !existsSync(file)) return [];
      const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      return latest(rows.filter((r) => ks.includes(r.key)));
    },
    // Every row for a key, not deduped: pending rows carry the session and device that typed the email (agent/pending.mjs).
    all(key) {
      if (!key || !existsSync(file)) return [];
      return readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { const r = JSON.parse(l); return r.key === key ? [r] : []; } catch { return []; } });
    },
    save(fact) {
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, JSON.stringify(fact) + '\n');
    },
  };
}

// Tests and eval: same interface, nothing touches the disk.
export function createMemoryStore(initial = []) {
  const rows = [...initial];
  return { rows, load: (key) => { const ks = keyList(key); return ks.length ? latest(rows.filter((r) => ks.includes(r.key))) : []; }, all: (key) => rows.filter((r) => r.key === key), save: (fact) => rows.push(fact) };
}

// The line the model sees in the <shopper> block.
export function fitFactNote(f) {
  const fit = f.fit === 'snug' ? ', fits snug' : f.fit === 'loose' ? ', fits loose' : f.fit === 'fits_well' ? ', fits well' : '';
  const what = { tops: 'tops', outerwear: 'outerwear', mens_pants: 'pants', womens_bottoms: 'skorts and pants' }[f.category] ?? f.category;
  const day = new Date(f.at).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' });
  if (f.brand === 'usual') return `Told us on ${day}: usually wears ${f.theirSize} in ${what}${fit} (no brand given). That was ${f.size}${f.productLine ? ` in ${f.productLine}` : ''}. Call map_size with brand "usual" and size ${f.theirSize} for a different product.`;
  return `Told us on ${day}: wears ${f.brand} ${f.theirSize} in ${what}${fit}. Mapped to Bad Birdie ${f.size}${f.alternative ? ` (or ${f.alternative})` : ''}${f.productLine ? ` for ${f.productLine}` : ''}. Base it on the ${f.brand} size and call map_size again for a different product.`;
}

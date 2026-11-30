// Brand settings the merchant controls from the dashboard (/admin/metrics, "Does Siena make a difference?" section).
// Plan step 11e, Ricky Nov 24: the holdout is the brand's setting, and the point is to show what Siena improves.
//
//   holdoutPct        share of shoppers who never see Siena: no launcher, no opener, no chat. 0 to 50, default 0.
//                     They are the control group: their orders are compared with everyone else's.
//                     Ricky, Nov 24: 100% coverage for now to drive revenue; the holdout is ready for when we want proof.
//   openerHoldoutPct  of shoppers who do see Siena, the share who don't get the opener bubble. 0 to 50, default 0.
//
// The plan can cap coverage: SIENA_PLAN_COVERAGE_PCT (ours, in Render, never on the dashboard), for example 25 on a
// free trial. Shoppers outside coverage are held out as well, so the effective holdout is at least 100 - coverage.
// A share of shoppers, not a number of chats: a chat cap would switch Siena off later in the month, so the shoppers
// without it would differ by date (and by Black Friday), and the comparison would be wrong.
//
// Groups are sticky per device (hash of the widget's siena_vid). Raising the holdout moves some devices from Siena
// into the holdout; lowering it moves some back. DM link visitors always see Siena (they came from a Siena DM) and are
// left out of the comparison, as are browsers that can't keep a device id.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { RUNTIME } from './runtime.mjs';
import { DEVICE_ID } from './device.mjs';

export const DEFAULTS = { holdoutPct: 0, openerHoldoutPct: Number(process.env.SIENA_OPENER_HOLDOUT_PCT ?? 0) };
export const MAX_HOLDOUT = 50;

const clampPct = (v, max = MAX_HOLDOUT) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : null;
};

// Only known fields, clamped. Returns the fields that were valid.
export function cleanSettings(input = {}) {
  const out = {};
  for (const k of ['holdoutPct', 'openerHoldoutPct']) {
    if (input[k] === undefined || input[k] === '') continue;
    const v = clampPct(input[k]);
    if (v != null) out[k] = v;
  }
  return out;
}

export function planCoverage(env = process.env) {
  const v = clampPct(env.SIENA_PLAN_COVERAGE_PCT, 100);
  return v == null ? 100 : v;
}

// What the storefront actually runs with.
export function effectiveSettings(settings = {}, coverage = 100) {
  const s = { ...DEFAULTS, ...cleanSettings(settings) };
  const holdoutPct = Math.max(s.holdoutPct, 100 - coverage);
  return { ...s, planCoveragePct: coverage, effectiveHoldoutPct: holdoutPct, cappedByPlan: holdoutPct > s.holdoutPct };
}

const bucket = (salt, id) => parseInt(createHash('sha256').update(`${salt}:${id}`).digest('hex').slice(0, 8), 16) % 100;

// 'siena' | 'holdout' | 'dm' | 'none'. Only siena and holdout are compared.
export function agentGroup({ deviceId, dm = false, holdoutPct = 0 }) {
  if (dm) return 'dm';
  if (!DEVICE_ID.test(String(deviceId ?? ''))) return 'none';
  return holdoutPct > 0 && bucket('agent', deviceId) < holdoutPct ? 'holdout' : 'siena';
}

export function createSettingsFileStore(file = join(RUNTIME, 'settings.json')) {
  let cache = null;
  return {
    get() {
      if (cache) return cache;
      try { cache = existsSync(file) ? cleanSettings(JSON.parse(readFileSync(file, 'utf8'))) : {}; } catch { cache = {}; }
      return cache;
    },
    set(patch) {
      cache = { ...this.get(), ...cleanSettings(patch) };
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(cache, null, 1) + '\n');
      return cache;
    },
  };
}
export function createSettingsMemoryStore(initial = {}) {
  let s = cleanSettings(initial);
  return { get: () => s, set: (p) => (s = { ...s, ...cleanSettings(p) }) };
}

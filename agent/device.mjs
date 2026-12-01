// Remember on this device (plan step 11b). The widget makes a random id once per browser (siena_vid in localStorage)
// and sends it with each new session. It never raises the tier: a device id is not an identity, only a place to keep
// what this shopper chose to have remembered here.
//
// Since Nov 30 every browser gets its key, device:<hash>, at its first chat, with no question (agent/chat.mjs createSession);
// before that it needed the shopper's yes (tool remember_shopper, kept for older paths). Fit facts and a few
// interest types are then saved under it and loaded in later sessions on the same browser. The raw id is never stored.
//
// devices.jsonl on the runtime disk holds one row per device: { key, at, sessionId, auto } (auto: saved without a yes).
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { RUNTIME } from './runtime.mjs';

// What the widget sends: 32 hex characters (128 random bits).
export const DEVICE_ID = /^[a-f0-9]{32}$/;

export const deviceKey = (deviceId) => (deviceId ? `device:${createHash('sha256').update(String(deviceId)).digest('hex').slice(0, 32)}` : null);

// Interests a device key may hold. Carted, product and waitlist items stay off: devices are shared, and what someone
// looked at or put in a cart is more personal than a size or a color they like.
export const DEVICE_INTEREST_TYPES = new Set(['style', 'color', 'avoid', 'budget', 'deals']);

// The shopper's yes. The quote must be in their latest message, say yes, and not say no.
const YES_RX = /\b(yes|yeah|yep|yup|sure|ok|okay|please|remember)\b/i;
const NO_RX = /\b(no|nope|nah|don'?t|do not|not now|never)\b/i;
const norm = (x) => String(x ?? '').toLowerCase().replace(/[^a-z0-9']+/g, ' ').trim();
export function isConsent(quote, userText) {
  const q = norm(quote);
  return !!q && norm(userText).includes(q) && YES_RX.test(q) && !NO_RX.test(norm(userText));
}

export function createDeviceFileStore(file = join(RUNTIME, 'devices.jsonl')) {
  return {
    has(key) {
      if (!key || !existsSync(file)) return false;
      return readFileSync(file, 'utf8').split('\n').some((l) => { try { return JSON.parse(l).key === key; } catch { return false; } });
    },
    save(row) {
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, JSON.stringify(row) + '\n');
    },
  };
}

// Tests and eval: same interface, nothing touches the disk.
export function createDeviceMemoryStore(initial = []) {
  const rows = [...initial];
  return { rows, has: (key) => !!key && rows.some((r) => r.key === key), save: (r) => rows.push(r) };
}

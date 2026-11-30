// App proxy signature check. Shopify signs every request it forwards through /apps/siena/*.
// The customer id is trusted only when it arrives here with a valid signature. Anything else is anonymous.
//
// Shopify's scheme: drop `signature`, sort the remaining query params by key, write each as key=value
// (repeated keys joined with ","), concatenate with no separator, HMAC-SHA256 with the app secret, hex.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const MAX_AGE_S = 300; // reject signed requests older than 5 minutes (replay window)

export function proxyMessage(params) {
  const groups = new Map();
  for (const [k, v] of params) {
    if (k === 'signature') continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(v);
  }
  return [...groups.keys()].sort().map((k) => `${k}=${groups.get(k).join(',')}`).join('');
}

export function signProxy(params, secret) {
  return createHmac('sha256', secret).update(proxyMessage(params)).digest('hex');
}

// params: URLSearchParams of the incoming request. Returns { valid, shop, customerId, reason }.
// customerId is a numeric string or null. It's set only when valid is true.
export function verifyProxy(params, secret, { now = Date.now() } = {}) {
  const sig = params.get('signature');
  if (!secret) return { valid: false, customerId: null, reason: 'no_secret' };
  if (!sig) return { valid: false, customerId: null, reason: 'missing_signature' };
  const want = Buffer.from(signProxy(params, secret), 'hex');
  const got = Buffer.from(sig, 'hex');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return { valid: false, customerId: null, reason: 'bad_signature' };
  const ts = Number(params.get('timestamp'));
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > MAX_AGE_S) return { valid: false, customerId: null, reason: 'stale_timestamp' };
  const id = params.get('logged_in_customer_id');
  return { valid: true, shop: params.get('shop'), customerId: id && /^\d+$/.test(id) ? id : null, reason: null };
}

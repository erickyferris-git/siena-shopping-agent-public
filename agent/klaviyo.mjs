// Klaviyo email subscription (plan step 11d, Ricky Nov 23: connect the "yes, send me emails" to Klaviyo).
//
// Only called for an email that is proven (agent/pending.mjs sendProvenConsents): Klaviyo's subscribe call removes
// UNSUBSCRIBE, SPAM_REPORT and USER_SUPPRESSED suppressions for the address, on any list, so sending a typed email
// straight away would let a stranger re-subscribe someone who opted out.
//
// API: POST https://a.klaviyo.com/api/profile-subscription-bulk-create-jobs, revision 2026-07-15, 202 with no body.
// Scopes: lists:write, profiles:write, subscriptions:write. No consented_at (only allowed with historical_import), and
// no historical_import, so the list's own double opt-in setting still applies.
//
// Env: KLAVIYO_PRIVATE_KEY (or KLAVIYO_API_KEY), KLAVIYO_LIST_ID. Missing either: nothing is sent and the result says
// not_configured.
// Check the key and list without subscribing anyone: node --env-file=.env agent/klaviyo.mjs --check
// Test one real address you control:              node --env-file=.env agent/klaviyo.mjs --test you@example.com
export const KLAVIYO_URL = 'https://a.klaviyo.com/api/profile-subscription-bulk-create-jobs';
export const KLAVIYO_REVISION = '2026-07-15';
const envKey = () => process.env.KLAVIYO_PRIVATE_KEY || process.env.KLAVIYO_API_KEY;
const headers = (key) => ({ Authorization: `Klaviyo-API-Key ${key}`, revision: KLAVIYO_REVISION, 'content-type': 'application/vnd.api+json', accept: 'application/vnd.api+json' });

export function subscribeBody(email, listId, source = 'Siena shopping chat') {
  return {
    data: {
      type: 'profile-subscription-bulk-create-job',
      attributes: {
        custom_source: source,
        profiles: { data: [{ type: 'profile', attributes: { email, subscriptions: { email: { marketing: { consent: 'SUBSCRIBED' } } } } }] },
      },
      relationships: { list: { data: { type: 'list', id: listId } } },
    },
  };
}

export async function subscribeEmail(email, { key = envKey(), listId = process.env.KLAVIYO_LIST_ID, fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  if (!key || !listId) return { ok: false, skipped: 'not_configured' };
  const res = await fetchImpl(KLAVIYO_URL, {
    method: 'POST',
    headers: headers(key),
    body: JSON.stringify(subscribeBody(email, listId)),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 202) return { ok: true, status: 202 };
  let detail = null;
  try { detail = (await res.json())?.errors?.[0]?.detail ?? null; } catch {}
  return { ok: false, status: res.status, detail };
}

// Read the list's name with the key: proves both are right, sends nothing to anyone.
export async function checkList({ key = envKey(), listId = process.env.KLAVIYO_LIST_ID, fetchImpl = globalThis.fetch } = {}) {
  if (!key || !listId) return { ok: false, skipped: 'not_configured', hasKey: !!key, hasList: !!listId };
  const res = await fetchImpl(`https://a.klaviyo.com/api/lists/${encodeURIComponent(listId)}`, { headers: headers(key), signal: AbortSignal.timeout(8000) });
  let body = null;
  try { body = await res.json(); } catch {}
  return res.ok ? { ok: true, list: body?.data?.attributes?.name ?? null, optIn: body?.data?.attributes?.opt_in_process ?? null } : { ok: false, status: res.status, detail: body?.errors?.[0]?.detail ?? null };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes('--check')) { console.log(await checkList()); process.exit(0); }
  const i = process.argv.indexOf('--test');
  const email = i >= 0 ? process.argv[i + 1] : null;
  if (!email) { console.error('Usage: node --env-file=.env agent/klaviyo.mjs --test you@example.com'); process.exit(1); }
  console.log(await subscribeEmail(email));
}

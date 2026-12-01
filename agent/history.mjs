// Every shopper's questions and answers, anonymous included (Ricky, Nov 24: track Q&A for everyone, and link it once
// we know who they are; until then it sits in the anonymous bucket).
//
// Each turn in turns.jsonl carries vh, a one-way hash of the widget's siena_vid (localStorage, made on first visit),
// with the shopper's text and the agent's reply (emails redacted). links.jsonl ties a vh to a person when this browser
// proves who it is:
//   signed_in, verified, klaviyo, dm token   setIdentity in agent/chat.mjs (to customer:<ref>, proven)
//   an order placed from this browser         siena_vh on the order (server promoteOrders, proven)
//   an email typed in the chat                to pending:<hash>, NOT proven: anyone can type anyone's email. It counts
//                                             once the same email is proven (agent/pending.mjs rules).
// A device with no proven link is the anonymous bucket.
//
// This is the brand's record and reporting, not the agent's memory: the agent never sees a shopper's anonymous
// question history in a chat. Since Nov 30 a browser brings back only its sizes and style preferences
// (agent/device.mjs). A shared computer can hold someone else's questions, which is why they stay out of the chat.
//
// CLI: node agent/history.mjs --customer maya [--dir brands/badbirdie/runtime]   (one person's Q&A, all devices)
//      node agent/history.mjs --anonymous                                          (the anonymous bucket, counts)
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { RUNTIME, appendLog } from './runtime.mjs';

// Same hash the server logs for devices (visit, session_start, openers), so all rows join.
export const logId = (deviceId) => (deviceId ? createHash('sha256').update(`log:${deviceId}`).digest('hex').slice(0, 16) : null);
export const emailRef = (email) => `email:${createHash('sha256').update(`email:${String(email).trim().toLowerCase()}`).digest('hex').slice(0, 32)}`;

export function linkDevice({ vh, to, via, proven, sessionId = null, log = (r) => appendLog('links.jsonl', r) }) {
  if (!vh || !to) return null;
  const row = { at: new Date().toISOString(), vh, to, via, proven: !!proven, sessionId };
  log(row);
  return row;
}

// Proven owner of each device: the latest proven link wins (a shared computer can change hands).
export function ownersByDevice(links) {
  const m = new Map();
  for (const l of [...links].filter((x) => x.proven).sort((a, b) => (a.at < b.at ? -1 : 1))) m.set(l.vh, l.to);
  return m;
}

// One person's Q&A: turns where they were known, plus turns from devices proven to be theirs (before they were known).
export function historyFor(ref, { turns, links }) {
  const devices = new Set([...links].filter((l) => l.proven && l.to === ref).map((l) => l.vh));
  const ref0 = ref.startsWith('customer:') ? ref.slice('customer:'.length) : null;
  return turns
    .filter((t) => (ref0 && t.identity?.customerRef === ref0) || (t.vh && devices.has(t.vh)))
    .map((t) => ({ at: t.at, sessionId: t.sessionId, tier: t.identity?.tier, known: !!t.identity?.customerRef, q: t.userText, a: t.replyText ?? null }));
}

// Turns and devices still in the anonymous bucket vs linked to a person.
export function buildLinks({ turns = [], links = [] }) {
  const owners = ownersByDevice(links);
  const anonTurns = turns.filter((t) => t.identity?.tier === 'anonymous');
  const anonDevices = new Set(anonTurns.map((t) => t.vh).filter(Boolean));
  const linked = [...anonDevices].filter((d) => owners.has(d));
  const typedOnly = new Set(links.filter((l) => !l.proven).map((l) => l.vh));
  return {
    anonymousTurns: anonTurns.length,
    anonymousTurnsWithDevice: anonTurns.filter((t) => t.vh).length,
    anonymousDevices: anonDevices.size,
    linkedDevices: linked.length,
    linkedPct: anonDevices.size ? Math.round((1000 * linked.length) / anonDevices.size) / 10 : null,
    linkedTurns: anonTurns.filter((t) => t.vh && owners.has(t.vh)).length,
    stillAnonymousDevices: anonDevices.size - linked.length,
    waitingOnEmailProof: [...anonDevices].filter((d) => !owners.has(d) && typedOnly.has(d)).length,
    byVia: links.filter((l) => l.proven).reduce((m, l) => ({ ...m, [l.via]: (m[l.via] ?? 0) + 1 }), {}),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opt = (n) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : null);
  const dir = opt('dir') ?? RUNTIME;
  const { readJsonl } = await import('./metrics.mjs');
  const turns = readJsonl(join(dir, 'turns.jsonl'));
  const links = readJsonl(join(dir, 'links.jsonl'));
  if (opt('customer')) {
    for (const h of historyFor(`customer:${opt('customer')}`, { turns, links })) console.log(`${h.at} ${h.known ? 'known' : 'before sign-in'}\n  Q: ${h.q}\n  A: ${(h.a ?? '(not logged)').slice(0, 400)}\n`);
  } else console.log(buildLinks({ turns, links }));
}

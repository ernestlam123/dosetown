// Keeps a public page from spending the whole model budget.
// It counts model calls in memory, so it needs no database and forgets everything on restart.
// Each server instance counts on its own. The hard stop is the spend cap in Google AI Studio (see README).
import { createHash, randomBytes } from 'node:crypto';

export const COST = { plan: 1, test: 6, rewrite: 2 }; // model calls per action

export function createLimiter({ perVisitor = 200, visitorWindowMs = 3_600_000, total = 2_000, totalWindowMs = 86_400_000, maxVisitors = 5_000, now = Date.now } = {}) {
  const salt = randomBytes(16); // new on every start, so the hashes cannot be matched to an address later
  const visitors = new Map();
  let all = { start: now(), used: 0 };

  return function take(address, cost) {
    const t = now();
    if (t - all.start >= totalWindowMs) all = { start: t, used: 0 };
    const id = createHash('sha256').update(salt).update(network(address)).digest('base64');
    let v = visitors.get(id);
    if (!v || t - v.start >= visitorWindowMs) {
      if (visitors.size >= maxVisitors) for (const [k, x] of visitors) if (t - x.start >= visitorWindowMs) visitors.delete(k);
      if (visitors.size >= maxVisitors) visitors.delete(visitors.keys().next().value);
      v = { start: t, used: 0 };
      visitors.set(id, v);
    }
    const wait = (w, ms) => ({ ok: false, retryAfter: Math.max(1, Math.ceil((w.start + ms - t) / 1000)) });
    if (all.used + cost > total) return { scope: 'site', ...wait(all, totalWindowMs) };
    if (v.used + cost > perVisitor) return { scope: 'visitor', ...wait(v, visitorWindowMs) };
    all.used += cost;
    v.used += cost;
    return { ok: true };
  };
}

// One IPv6 customer holds a whole /64, so count the network, not the address.
function network(address) {
  const a = String(address || 'unknown').trim().toLowerCase();
  if (!a.includes(':') || a.includes('.')) return a;
  const [head, tail = ''] = a.split('::');
  const left = head.split(':').filter(Boolean);
  const right = tail.split(':').filter(Boolean);
  const full = a.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':');
}

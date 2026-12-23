import test from 'node:test';
import assert from 'node:assert/strict';
import { createLimiter } from '../lib/limits.js';
import handler, { useLimiter } from '../api/dosetown.js';
import { fakeFetch } from '../scripts/fake-gemini.mjs';

test('one visitor cannot use more than the hourly share, and gets it back later', () => {
  let t = 0;
  const take = createLimiter({ perVisitor: 12, total: 1000, now: () => t });
  assert.ok(take('1.1.1.1', 6).ok);
  assert.ok(take('1.1.1.1', 6).ok);
  const no = take('1.1.1.1', 1);
  assert.deepEqual([no.ok, no.scope, no.retryAfter], [false, 'visitor', 3600]);
  assert.ok(take('2.2.2.2', 6).ok, 'someone else is not affected');
  t = 3_600_000;
  assert.ok(take('1.1.1.1', 6).ok);
});

test('all visitors together cannot pass the daily total', () => {
  let t = 0;
  const take = createLimiter({ perVisitor: 100, total: 30, now: () => t });
  for (let i = 0; i < 5; i++) assert.ok(take(`10.0.0.${i}`, 6).ok);
  assert.equal(take('10.0.0.9', 1).scope, 'site');
  t = 86_400_000;
  assert.ok(take('10.0.0.9', 1).ok);
});

test('changing the end of an IPv6 address does not help', () => {
  const take = createLimiter({ perVisitor: 6 });
  assert.ok(take('2001:db8:1:2::1', 6).ok);
  assert.equal(take('2001:db8:1:2:ffff:1:2:3', 6).ok, false);
  assert.equal(take('2001:0db8:0001:0002::9', 6).ok, false);
  assert.ok(take('2001:db8:1:3::1', 6).ok);
});

test('memory stays bounded when addresses keep changing', () => {
  const take = createLimiter({ maxVisitors: 50, total: 1e9 });
  for (let i = 0; i < 5_000; i++) assert.ok(take(`10.${i >> 8}.${i & 255}.1`, 1).ok);
});

test('the function answers 429 with a wait time, 503 when paused, and bad requests cost nothing', async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.DOSETOWN_LIVE = 'on';
  globalThis.fetch = fakeFetch;
  useLimiter(createLimiter({ perVisitor: 7 }));
  const LABEL = 'Take two tablets by mouth twice daily.';
  const plan = { pillsPerDose: 2, dosesPerDay: 2, days: null, drug: null };
  const post = async (body) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await handler({ method: 'POST', headers: { origin: 'https://a.test', host: 'a.test', 'x-forwarded-for': '9.9.9.9' }, body }, res);
    return res;
  };
  for (let i = 0; i < 20; i++) {
    assert.equal((await post({ action: 'nope', text: LABEL })).code, 400);
    assert.equal((await post({ action: 'test', text: LABEL, plan: { ...plan, pillsPerDose: 5 } })).code, 422);
  }
  assert.equal((await post({ action: 'plan', text: LABEL })).code, 200);
  assert.equal((await post({ action: 'test', text: LABEL, plan })).code, 200);
  const blocked = await post({ action: 'test', text: LABEL, plan });
  assert.equal(blocked.code, 429);
  assert.ok(Number(blocked.headers['Retry-After']) > 0);
  assert.match(blocked.body.error, /hourly limit/);
  delete process.env.DOSETOWN_LIVE;
  assert.equal((await post({ action: 'plan', text: LABEL })).code, 503, 'off is the default');
});

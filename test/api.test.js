import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/dosetown.js';
import { fakeFetch } from '../scripts/fake-gemini.mjs';
import { runLoop } from '../public/loop.js';

const SECRET = 'Maria Lopez';
const LABEL = 'Take two tablets by mouth twice daily.';
const PLAN = { drug: null, pillsPerDose: 2, dosesPerDay: 2, days: null };
const H = { origin: 'https://dosetown.test', host: 'dosetown.test' };
let logs;
let sent;

beforeEach(() => {
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.DOSETOWN_LIVE = 'on';
  logs = []; sent = [];
  console.error = (...a) => logs.push(a.join(' '));
  globalThis.fetch = (url, init) => { sent.push(JSON.parse(init.body)); return fakeFetch(url, init); };
});

async function post(body, { headers = H, method = 'POST' } = {}) {
  const res = {
    headers: {}, setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; },
  };
  const req = { method, headers };
  Object.defineProperty(req, 'body', { get: () => (typeof body === 'string' ? JSON.parse(body) : body) });
  await handler(req, res);
  return res;
}
const answer = (obj) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }));
const promptOf = (b) => b.contents[0].parts[0].text;

test('the plan step reads a label and refuses what is not supported', async () => {
  assert.deepEqual((await post({ action: 'plan', text: LABEL })).body.plan, { ...PLAN, minGapHours: 6 });
  const no = await post({ action: 'plan', text: 'Take 5 ml by mouth daily.' });
  assert.equal(no.code, 422);
  assert.match(no.body.error, /Only tablets/);
});

test('the test step runs six dummies, and each prompt holds only what that dummy can see', async () => {
  const { code, body } = await post({ action: 'test', text: LABEL, plan: PLAN });
  assert.equal(code, 200);
  assert.equal(body.results.length, 6);
  assert.equal(sent.length, 6);
  const vocabulary = promptOf(sent[1]);
  assert.doesNotMatch(vocabulary, /tablets|twice/);
  assert.match(vocabulary, /Take two ▢ by mouth ▢ daily\./);
  assert.ok(sent.every((b) => !promptOf(b).includes('dosesPerDay')), 'the dummies never see the plan');
});

test('the rewrite step retries once with the reason, then returns a clean label', async () => {
  const { body: { results } } = await post({ action: 'test', text: LABEL, plan: PLAN });
  sent.length = 0;
  const { body } = await post({ action: 'rewrite', text: LABEL, original: LABEL, plan: PLAN, results });
  assert.equal(body.action, 'rewrite');
  assert.equal(body.rejected.length, 1);
  assert.match(body.rejected[0].problems.join(), /with food/);
  assert.match(promptOf(sent[1]), /failed the fact check: "with food" is new advice/);
  assert.deepEqual(body.newTimes, ['morning', 'evening']);
});

test('two rejected drafts go to a person', async () => {
  globalThis.fetch = async () => answer({ action: 'rewrite', strategy: 's', question: '', text: '9 pills' });
  const { body } = await post({ action: 'rewrite', text: LABEL, original: LABEL, plan: PLAN, results: [] });
  assert.equal(body.action, 'ask_human');
  assert.equal(body.rejected.length, 2);
});

test('the fact check looks at exactly the text that is shown', async () => {
  const label = 'Take two tablets daily. Do not drive.';
  const long = `Take 2 pills. ${'x'.repeat(590)} Do not drive.`; // the warning falls past the 600 character cut
  globalThis.fetch = async () => answer({ action: 'rewrite', strategy: 's', question: '', text: long });
  const { body } = await post({ action: 'rewrite', text: label, original: label, plan: { ...PLAN, dosesPerDay: 1 }, results: [] });
  assert.equal(body.action, 'ask_human');
});

test('a dose that contradicts the label stops before any model call', async () => {
  for (const action of ['test', 'rewrite']) {
    const { code, body } = await post({ action, text: LABEL, original: LABEL, plan: { ...PLAN, pillsPerDose: 3 }, results: [] });
    assert.ok(code === 422 || body.action === 'ask_human');
  }
  assert.equal(sent.length, 0);
});

test('bad requests are refused without calling the model', async () => {
  const cases = [
    [405, { action: 'plan', text: LABEL }, { method: 'GET' }],
    [403, { action: 'plan', text: LABEL }, { headers: { host: H.host } }],
    [403, { action: 'plan', text: LABEL }, { headers: { ...H, origin: 'https://evil.test' } }],
    [403, { action: 'plan', text: LABEL }, { headers: { ...H, 'sec-fetch-site': 'cross-site' } }],
    [413, { action: 'plan', text: LABEL }, { headers: { ...H, 'content-length': '999999' } }],
    [400, '{ not json', {}], [400, null, {}], [400, { action: 'plan', text: '   ' }, {}],
    [400, { action: 'plan', text: { a: 1 } }, {}], [400, { action: 'test', text: LABEL, plan: { pillsPerDose: 'x' } }, {}],
    [400, { action: 'drop_tables', text: LABEL, plan: PLAN }, {}],
  ];
  for (const [code, body, options] of cases) assert.equal((await post(body, options)).code, code, JSON.stringify([body, options]));
  assert.equal(sent.length, 0);
});

test('what a visitor types never reaches the log or an error message', async () => {
  const text = `${SECRET}. ${LABEL}`;
  const failures = [
    async () => new Response(JSON.stringify({ error: { message: `Invalid: ${text}` } }), { status: 400 }),
    async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: `not json ${text}` }] } }] })),
    async () => { throw new TypeError(`fetch failed ${text}`); },
    async () => new Response(JSON.stringify({ candidates: [] })),
  ];
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => real(fn, 0);
  try {
    for (const f of failures) {
      globalThis.fetch = f;
      const { code, body } = await post({ action: 'plan', text });
      assert.equal(code, 502);
      assert.doesNotMatch(JSON.stringify(body), new RegExp(SECRET));
    }
    assert.equal((await post(`${SECRET} {`)).code, 400);
  } finally { globalThis.setTimeout = real; }
  assert.ok(logs.length >= failures.length);
  assert.doesNotMatch(logs.join('\n'), new RegExp(`${SECRET}|tablets`));
});

test('the log names the cause of a refusal, but only when it is a plain code', async () => {
  const cases = [
    [{ status: 'INVALID_ARGUMENT', message: SECRET, details: [{ reason: 'API_KEY_INVALID' }] }, 'dosetown model_400_API_KEY_INVALID'],
    [{ status: 'FAILED_PRECONDITION', message: 'User location is not supported for the API use.' }, 'dosetown model_400_FAILED_PRECONDITION'],
    [{ status: `${SECRET} takes Metformin` }, 'dosetown model_400'],
  ];
  for (const [error, line] of cases) {
    globalThis.fetch = async () => new Response(JSON.stringify({ error }), { status: 400 });
    assert.equal((await post({ action: 'plan', text: LABEL })).code, 502);
    assert.equal(logs.at(-1), line);
  }
});

test('without the switch, the public site never calls the model', async () => {
  delete process.env.DOSETOWN_LIVE;
  assert.equal((await post({ action: 'plan', text: LABEL })).code, 503);
  assert.equal(sent.length, 0);
});

test('scripts wait out a limit per minute, but stop at once at the daily limit', async () => {
  const { askJson } = await import('../lib/gemini.js');
  const real = globalThis.setTimeout; const waits = [];
  globalThis.setTimeout = (fn, ms) => { waits.push(ms); return real(fn, 0); };
  const quota = (id) => new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', details: [{ violations: [{ quotaId: id }] }] } }), { status: 429 });
  let n = 0;
  globalThis.fetch = async () => (++n < 3 ? quota('GenerateRequestsPerMinutePerProjectPerModel-FreeTier') : answer({ ok: 1 }));
  assert.deepEqual(await askJson('x', { type: 'object' }, { patient: true }), { ok: 1 });
  assert.deepEqual(waits.filter((w) => w === 30_000).length, 2);
  n = 0;
  globalThis.fetch = async () => { n++; return quota('GenerateRequestsPerDayPerProjectPerModel-FreeTier'); };
  await assert.rejects(askJson('x', { type: 'object' }, { patient: true }), /model_429_DAILY_LIMIT/);
  assert.equal(n, 1);
  globalThis.setTimeout = real;
});

test('GEMINI_RPM spreads calls out evenly', async () => {
  const { askJson } = await import('../lib/gemini.js');
  process.env.GEMINI_RPM = '1200'; // one every 50 ms
  const at = [];
  globalThis.fetch = async () => { at.push(performance.now()); return answer({ ok: 1 }); };
  await Promise.all(Array.from({ length: 6 }, () => askJson('x', { type: 'object' })));
  delete process.env.GEMINI_RPM;
  assert.ok(at.at(-1) - at[0] >= 230, `six calls took only ${at.at(-1) - at[0]} ms`);
});

test('a slow model can never push one request past 60 seconds', async () => {
  const realNow = Date.now; const realSet = globalThis.setTimeout; const realTimeout = AbortSignal.timeout;
  for (const behaviour of ['hangs', 'slow 503', 'slow and wrong']) {
    let clock = 0;
    Date.now = () => clock;
    globalThis.setTimeout = (fn, ms) => { clock += ms; return realSet(fn, 0); };
    let limit = 0;
    AbortSignal.timeout = (ms) => { limit = ms; return undefined; };
    globalThis.fetch = async () => {
      if (behaviour === 'hangs') { clock += limit; throw Object.assign(new Error('t'), { name: 'TimeoutError' }); }
      clock += Math.min(limit, 14_000);
      return behaviour === 'slow 503' ? new Response('busy', { status: 503 })
        : answer({ action: 'rewrite', strategy: '', question: '', text: '9 pills' });
    };
    await post({ action: 'rewrite', text: LABEL, original: LABEL, plan: PLAN, results: [] });
    assert.ok(clock <= 55_000, `${behaviour}: ${clock / 1000} s`);
  }
  Date.now = realNow; globalThis.setTimeout = realSet; AbortSignal.timeout = realTimeout;
});

test('after a timeout the next attempt thinks less', async () => {
  const levels = [];
  globalThis.fetch = async (url, init) => {
    levels.push(JSON.parse(init.body).generationConfig.thinkingConfig.thinkingLevel);
    if (levels.length === 1) throw Object.assign(new Error('t'), { name: 'TimeoutError' });
    return answer({ action: 'ask_human', strategy: '', question: 'When?', text: '' });
  };
  await post({ action: 'rewrite', text: LABEL, original: LABEL, plan: PLAN, results: [] });
  assert.deepEqual(levels, ['medium', 'low']);
});

const call = async (action, data) => {
  const { code, body } = await post({ action, ...data });
  if (code !== 200) throw new Error(body.error);
  return body;
};

test('the whole loop: test, rewrite, retest until all six are right', async () => {
  const steps = [];
  const run = await runLoop({ original: LABEL, plan: PLAN, call, onStep: (s) => steps.push(s.type) });
  assert.equal(run.outcome, 'passed');
  assert.equal(run.rounds.at(-1).correct, 6);
  assert.ok(run.rounds[0].correct < 6, 'the original label must fail for someone');
  assert.ok(run.rounds.length <= 4);
  assert.deepEqual(steps.slice(0, 4), ['testing', 'tested', 'deciding', 'decided']);
});

test('the loop stops for a person, and after four rounds it keeps the best version', async () => {
  const fake = (scores, decide) => async (action, data) => {
    if (action === 'rewrite') return decide(data);
    const good = scores.shift();
    return { results: Array.from({ length: 6 }, (_, i) => ({ failures: i < good ? [] : [{ code: 'x', message: 'x' }] })) };
  };
  const asks = await runLoop({ original: 'a', plan: PLAN, call: fake([2], () => ({ action: 'ask_human', question: 'When?' })) });
  assert.equal(asks.outcome, 'needs_human');
  assert.equal(asks.rounds.length, 1);
  let histories = [];
  const stuck = await runLoop({ original: 'a', plan: PLAN, call: fake([2, 5, 3, 4], (d) => { histories.push(d.history.length); return { action: 'rewrite', text: `v${histories.length}` }; }) });
  assert.equal(stuck.outcome, 'gave_up');
  assert.equal(stuck.rounds.length, 4);
  assert.equal(stuck.best, 2);
  assert.deepEqual(histories, [0, 1, 2]);
});

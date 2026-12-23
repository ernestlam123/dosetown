// The only server function. It never stores or logs the text a visitor enters.
import { cleanPlan, planConflict, tidy } from '../lib/engine.js';
import { readPlan, runRewrite, runTest } from '../lib/agent.js';
import { ModelError } from '../lib/gemini.js';
import { COST, createLimiter } from '../lib/limits.js';

const BUDGET_MS = 50_000; // the function is stopped at 60 seconds, so finish well before that
const MAX_BODY = 20_000;

const setting = (name, fallback) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : fallback);
let take = createLimiter({ perVisitor: setting('LIMIT_PER_VISITOR_HOUR', 200), total: setting('LIMIT_PER_DAY', 2_000) });
export const useLimiter = (limiter) => { take = limiter; }; // for tests

// Vercel sets this header itself, so a visitor cannot fake it there.
const visitor = (req) => String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();

function sameOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin') return false;
  try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
}

export default async function handler(req, res) {
  const deadline = Date.now() + BUDGET_MS;
  const send = (status, body) => { res.setHeader('Cache-Control', 'no-store'); return res.status(status).json(body); };

  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(405, { error: 'POST only' }); }
  if (!sameOrigin(req)) return send(403, { error: 'Not allowed' });
  // Off unless it is switched on, so a public site without a paid key can never call the model.
  if (process.env.DOSETOWN_LIVE !== 'on') return send(503, { error: 'Live tests are switched off on this site. The recorded runs still work.' });
  if (Number(req.headers['content-length'] ?? 0) > MAX_BODY) return send(413, { error: 'Too much text.' });

  let body;
  try { body = req.body; } catch { return send(400, { error: 'Send valid JSON.' }); }
  if (!body || typeof body !== 'object') return send(400, { error: 'Send valid JSON.' });

  const text = tidy(body.text);
  if (!text) return send(400, { error: 'Enter a label first.' });
  if (!Object.hasOwn(COST, body.action)) return send(400, { error: 'Unknown action' });
  const spend = () => {
    const limit = take(visitor(req), COST[body.action]);
    if (limit.ok) return true;
    res.setHeader('Retry-After', String(limit.retryAfter));
    send(429, {
      error: limit.scope === 'site' ? 'Live tests have reached the daily limit. The recorded runs still work.'
        : `You have reached the hourly limit for live tests. Try again in ${Math.ceil(limit.retryAfter / 60)} minutes.`,
    });
    return false;
  };

  try {
    if (body.action === 'plan') {
      if (!spend()) return undefined;
      const out = await readPlan(text, { deadline });
      return out.plan ? send(200, out) : send(422, { error: out.unsupported });
    }

    const plan = cleanPlan(body.plan);
    if (!plan) return send(400, { error: 'Check the plan values.' });
    const original = tidy(body.original) || text;

    const conflict = planConflict(original, plan);
    if (conflict) return send(422, { error: conflict });
    if (!spend()) return undefined;
    if (body.action === 'test') return send(200, await runTest(text, plan, { deadline }));
    return send(200, await runRewrite({ original, text, plan, results: body.results, history: body.history }, { deadline }));
  } catch (e) {
    // Error text can contain what the visitor typed, so only a short code is logged.
    console.error('dosetown', e instanceof ModelError ? e.message : 'unexpected_error');
    return send(502, { error: 'The model did not answer. Try again in a minute.' });
  }
}

// One small client for the Gemini REST API.
// Docs: https://ai.google.dev/gemini-api/docs/generate-content/structured-output

export const DEFAULT_MODEL = 'gemini-3.5-flash-lite'; // has the largest free quota
export const modelName = () => process.env.GEMINI_MODEL || DEFAULT_MODEL;

const ATTEMPT_MS = { low: 15_000, medium: 25_000, high: 25_000 };
const ENOUGH_MS = 3_000; // do not start another attempt with less time than this

// Carries short codes only. Google can echo the prompt in an error message,
// so the message from Google never leaves this file.
export class ModelError extends Error {
  constructor(code, reason = '') {
    super(`model_${code}${reason && `_${reason}`}`);
    this.code = code;
    this.reason = reason;
  }
}

// Google also names the cause in capitals, such as API_KEY_INVALID. Nothing else is kept.
async function reasonOf(response) {
  try {
    const { error } = await response.json();
    const quotas = (error.details ?? []).flatMap((d) => d.violations ?? []);
    if (quotas.some((v) => /PerDay/.test(v.quotaId))) return 'DAILY_LIMIT';
    const name = error.details?.find((d) => d.reason)?.reason ?? error.status;
    return /^[A-Z][A-Z_]{2,39}$/.test(name) ? name : '';
  } catch { return ''; }
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

// The free quota also has a limit per minute. GEMINI_RPM spreads the calls out evenly.
let nextStart = 0;
async function waitForTurn() {
  const perMinute = Number(process.env.GEMINI_RPM);
  if (!(perMinute > 0)) return;
  const start = Math.max(Date.now(), nextStart);
  nextStart = start + 60_000 / perMinute;
  if (start > Date.now()) await pause(start - Date.now());
}

// patient: for scripts that may wait. They try longer, and wait out a limit per minute.
export async function askJson(prompt, schema, { thinking = 'low', patient = false, deadline = Date.now() + (patient ? 900_000 : 50_000), onUsage } = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new ModelError('no_key');
  const model = modelName();

  const generationConfig = {
    responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } },
    maxOutputTokens: 8192, // bounds the cost of one runaway answer
  };
  // Gemini 3 and later take a thinking level. Older models reject the field.
  const takesLevel = /^gemini-(?:[3-9]|\d\d)/.test(model);

  let last = new ModelError('timeout');
  for (let attempt = 0; attempt < (patient ? 7 : 3); attempt++) {
    if (attempt > 0) await pause(patient ? (last.code === 429 ? 30_000 : 4_000 * attempt) : 1_000 * attempt);
    await waitForTurn();
    const left = deadline - Date.now();
    if (left < ENOUGH_MS) throw last;
    const level = last.code === 'timeout' && attempt > 0 ? 'low' : thinking; // too slow once: think less
    if (takesLevel) generationConfig.thinkingConfig = { thinkingLevel: level };

    let r;
    let data;
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig }),
        signal: AbortSignal.timeout(Math.min(ATTEMPT_MS[level] * (patient ? 3 : 1), left)),
      });
      if (r.ok) data = await r.json();
    } catch (e) {
      last = new ModelError(e?.name === 'TimeoutError' ? 'timeout' : 'network');
      continue;
    }
    if (!r.ok) {
      last = new ModelError(r.status, await reasonOf(r));
      if ((r.status === 429 && last.reason !== 'DAILY_LIMIT') || r.status >= 500) continue;
      throw last; // a bad key or a bad request will not get better
    }

    onUsage?.(data.usageMetadata);
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought).map((p) => p.text ?? '').join('');
    try {
      return JSON.parse(text);
    } catch {
      last = new ModelError(text ? 'bad_json' : 'empty_answer');
    }
  }
  throw last;
}

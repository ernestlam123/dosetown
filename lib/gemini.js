// One small client for the Gemini REST API.
// Docs: https://ai.google.dev/gemini-api/docs/generate-content/structured-output

export const DEFAULT_MODEL = 'gemini-3.8-flash';
export const modelName = () => process.env.GEMINI_MODEL || DEFAULT_MODEL;

const ATTEMPTS = 3;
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
    const name = error.details?.find((d) => d.reason)?.reason ?? error.status;
    return /^[A-Z][A-Z_]{2,39}$/.test(name) ? name : '';
  } catch { return ''; }
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

export async function askJson(prompt, schema, { thinking = 'low', deadline = Date.now() + 50_000, onUsage } = {}) {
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
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt > 0) await pause(1000 * attempt);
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
        signal: AbortSignal.timeout(Math.min(ATTEMPT_MS[level], left)),
      });
      if (r.ok) data = await r.json();
    } catch (e) {
      last = new ModelError(e?.name === 'TimeoutError' ? 'timeout' : 'network');
      continue;
    }
    if (!r.ok) {
      last = new ModelError(r.status, await reasonOf(r));
      if (r.status === 429 || r.status >= 500) continue;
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

// Setup shared by the scripts that a person runs on their own computer.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelName } from '../lib/gemini.js';
import { fakeFetch } from './fake-gemini.mjs';

export const root = fileURLToPath(new URL('..', import.meta.url));
export const fake = process.argv.includes('--fake');

const usage = { calls: 0, in: 0, out: 0 };
export const onUsage = (u) => {
  usage.calls++;
  usage.in += u?.promptTokenCount ?? 0;
  usage.out += (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0);
};
export function printUsage() {
  if (fake) return;
  console.log(`${usage.calls} model calls, ${usage.in} input and ${usage.out} output tokens. Without billing on the Google project, this is free.`);
}

export function setup() {
  if (fake) {
    process.env.GEMINI_API_KEY = 'fake';
    globalThis.fetch = fakeFetch;
    console.log('Using the scripted stand-in. This is NOT Gemini and NOT a result.\n');
    return;
  }
  try { process.loadEnvFile(join(root, '.env')); } catch { /* no .env file */ }
  process.env.GEMINI_RPM ||= '12'; // the free quota of the default model allows about 15 a minute
  if (!process.env.GEMINI_API_KEY) {
    console.error('GEMINI_API_KEY is not set. Copy .env.example to .env and put your key in it.');
    process.exit(1);
  }
}

export const source = () => (fake ? 'stand-in' : 'gemini-api');
export const model = () => (fake ? 'scripted stand-in' : modelName());

export function save(path, data) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), `${JSON.stringify(data)}\n`);
}

const HINTS = {
  DAILY_LIMIT: 'The free quota for today is used up. It starts again at midnight Pacific time (17:00 in Japan, 16:00 in Taiwan).',
  API_KEY_INVALID: 'Google does not accept the key. Check GEMINI_API_KEY in .env.',
  FAILED_PRECONDITION: 'Google does not offer the Gemini API where you are, or the project needs billing. Taiwan is supported. Hong Kong, Macau and mainland China are not. See https://ai.google.dev/gemini-api/docs/available-regions',
  400: 'Google refused the request. Check GEMINI_API_KEY and GEMINI_MODEL in .env.',
  401: 'Google does not accept the key. Check GEMINI_API_KEY in .env.',
  403: 'Google does not accept the key. Check GEMINI_API_KEY in .env and that the project may use this model.',
  404: 'Google does not know this model. Check GEMINI_MODEL in .env.',
  429: 'Google says the limit is reached. Wait a few minutes, or look at the Rate limit page in Google AI Studio.',
  network: 'No connection to Google. Check the internet connection.',
  timeout: 'Google was too slow. Try again.',
};
export function explain(e) {
  return e?.code ? `${HINTS[e.reason] ?? HINTS[e.code] ?? 'Google did not give a usable answer. Try again.'} (${e.message})` : String(e?.stack ?? e);
}

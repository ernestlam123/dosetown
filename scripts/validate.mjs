// Gives the "Limited vocabulary" dummy the ten labels that 359 real patients read, and compares the scores.
//   npm run validate        real Gemini, needs GEMINI_API_KEY in .env
//   npm run validate -- 10  fewer readings, if the free quota is too small for 20
//   npm run validate:fake   scripted stand-in; prints numbers but never saves them
// The result is saved whether it is good or bad. Progress is kept in .cache, so it can be stopped and continued.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DUMMIES, cleanReading } from '../lib/engine.js';
import { READING_SCHEMA, readPrompt } from '../lib/agent.js';
import { askJson } from '../lib/gemini.js';
import { STUDY, isRight, missRate, summarize, variants } from '../lib/study.js';
import { explain, fake, model, onUsage, printUsage, root, save, setup, source } from './shared.mjs';

const READINGS = Number(process.argv.slice(2).find((a) => /^([5-9]|[1-9]\d)$/.test(a))) || 20; // per distinct masked text
const WORKERS = 6;
const CACHE = '.cache/validation.json';
const OUT = 'public/data/validation.json';

setup();
const { life } = DUMMIES.find((d) => d.id === 'vocabulary');
const jobs = STUDY.labels.flatMap((label, i) => variants(label.text).map((v) => ({ i, label, ...v, prompt: readPrompt(life, v.seen) })));
// A changed prompt or model starts fresh instead of mixing two experiments.
const key = createHash('sha256').update(JSON.stringify([model(), READING_SCHEMA, jobs.map((j) => j.prompt)])).digest('hex').slice(0, 16);

let cache = { key, answers: jobs.map(() => []) };
if (!fake) {
  try {
    const old = JSON.parse(readFileSync(join(root, CACHE), 'utf8'));
    if (old.key === key) cache = old;
  } catch { /* nothing to continue */ }
}

const todo = [];
cache.answers = cache.answers.map((a) => a.slice(0, READINGS));
for (let n = 0; n < READINGS; n++) jobs.forEach((_, j) => { if (n >= cache.answers[j].length) todo.push(j); });
const total = jobs.length * READINGS;
console.log(`${jobs.length} distinct masked labels, ${READINGS} readings each: ${total} model calls, ${total - todo.length} already done.`);
if (!fake && todo.length) console.log(`The calls are spread out to stay inside the free quota: about ${Math.ceil(todo.length / Number(process.env.GEMINI_RPM))} minutes.`);

let done = total - todo.length;
let failed = null;
await Promise.all(Array.from({ length: WORKERS }, async () => {
  while (todo.length && !failed) {
    const j = todo.shift();
    try {
      const raw = await askJson(jobs[j].prompt, READING_SCHEMA, { onUsage, patient: true });
      cache.answers[j].push(isRight(jobs[j].label, cleanReading(raw)) ? 1 : 0);
      if (++done % 30 === 0) { console.log(`  ${done} of ${total}`); if (!fake) save(CACHE, cache); }
    } catch (e) { failed = e; }
  }
}));
if (!fake) save(CACHE, cache);
if (failed) {
  console.error(`\nStopped at ${done} of ${total}. ${explain(failed)}\nProgress is saved. Run the same command again to continue.`);
  printUsage();
  process.exit(1);
}

const counts = STUDY.labels.map((_, i) => jobs.flatMap((job, j) => (job.i !== i ? [] : [{
  seen: job.seen, hidden: job.hidden, of: job.of, right: cache.answers[j].reduce((a, b) => a + b, 0), total: READINGS,
}])));
const result = summarize(counts);
const f = (x, d = 0) => (x === null ? 'not defined' : x.toFixed(d));

console.log('\nPercent correct, patients / dummy');
STUDY.labels.forEach((label, i) => {
  const row = result.cells.filter((c) => c.label === i).map((c) => `${f(c.human).padStart(3)} /${f(c.dummy).padStart(4)}`).join('   ');
  console.log(`  ${row}   ${label.text}`);
});
const { main, everything, baseline } = result;
console.log(`\nMain comparison (${main.points} points, Metformin and Glyburide):`);
console.log(`  Spearman correlation ${f(main.spearman, 2)}   mean absolute error ${f(main.mae, 1)} points`);
console.log(`  Always guessing ${f(baseline.guess)} % would give an error of ${f(baseline.mae, 1)} points.`);
console.log(`All ${everything.points} points: Spearman ${f(everything.spearman, 2)}, error ${f(everything.mae, 1)} points.`);

if (fake) {
  console.log('\nStand-in numbers. Nothing was saved.');
} else {
  save(OUT, {
    status: 'done', source: source(), model: model(), ranAt: new Date().toISOString(), readings: READINGS,
    missRates: Object.fromEntries(STUDY.groups.map((g) => [g.id, missRate(g)])), ...result, counts,
  });
  console.log(`\nSaved to ${OUT}. The page "How real are the dummies?" now shows it.`);
  printUsage();
}

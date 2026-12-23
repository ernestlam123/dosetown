// Records real agent runs into public/data/recordings.json. The home page plays that file,
// so visitors see a real run at once, even when the API is down.
//   npm run record        real Gemini, needs GEMINI_API_KEY in .env
//   npm run record:fake   scripted stand-in, only for working on the page
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanPlan, tidy } from '../lib/engine.js';
import { readPlan, runRewrite, runTest } from '../lib/agent.js';
import { runLoop } from '../public/loop.js';
import { explain, model, onUsage, printUsage, root, save, setup, source } from './shared.mjs';

const OUT = 'public/data/recordings.json';
setup();
const examples = JSON.parse(readFileSync(join(root, 'scripts/examples.json'), 'utf8'));
let previous = {};
try { previous = JSON.parse(readFileSync(join(root, OUT), 'utf8')); } catch { /* first recording */ }

const call = (action, data) => {
  const options = { onUsage, patient: true };
  if (action === 'test') return runTest(data.text, data.plan, options);
  return runRewrite(data, options);
};
const same = (a, b) => ['pillsPerDose', 'dosesPerDay', 'days'].every((k) => a?.[k] === b[k]);

const runs = [];
if (source() === 'gemini-api') console.log(`Recording with ${model()}. The calls are spread out to stay inside the free quota, so this takes 5 to 10 minutes.`);
try {
  for (const example of examples) {
    const label = tidy(example.label);
    const plan = cleanPlan(example.plan); // written by a person, like the confirm step on the page
    console.log(`\nLabel: ${label.replace(/\n/g, ' / ')}`);
    const read = await readPlan(label, { onUsage, patient: true });
    const planMatched = same(read.plan, plan);
    console.log(planMatched ? '  The model read the plan correctly.' : `  The model read a different plan: ${JSON.stringify(read.plan ?? read.unsupported)}. Using the one in examples.json.`);
    const run = await runLoop({
      original: label, plan, call,
      onStep: (s) => {
        if (s.type === 'tested') console.log(`  Version ${s.round.n}: ${s.round.correct} of ${s.round.results.length} correct`);
        if (s.type === 'decided') {
          for (const r of s.round.decision.rejected) console.log(`  Fact check stopped a draft: ${r.problems.join('; ')}`);
          console.log(`  Agent: ${s.round.decision.action === 'rewrite' ? s.round.decision.strategy : `asks a person: ${s.round.decision.question}`}`);
        }
      },
    });
    console.log(`  Outcome: ${run.outcome}`);
    runs.push({ label, plan, planMatched, ...run });
  }
} catch (e) {
  console.error(`\nStopped. ${explain(e)}\nNothing was saved. The old recording is still in place.`);
  printUsage();
  process.exit(1);
}

save(OUT, {
  source: source(), model: model(), recordedAt: new Date().toISOString(),
  take: previous.source === 'gemini-api' && source() === 'gemini-api' ? (previous.take ?? 1) + 1 : 1, // shown on the page
  runs,
});
console.log(`\nSaved ${runs.length} runs to ${OUT}.`);
printUsage();

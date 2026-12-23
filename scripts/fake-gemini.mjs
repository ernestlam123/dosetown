// A scripted stand-in for the Gemini API, for tests and for working on the page without a key.
// It follows simple rules. It is not a language model, and its output is never a result.

const NUM = { one: 1, once: 1, two: 2, twice: 2, three: 3, four: 4, five: 5, six: 6, half: 0.5, '½': 0.5 };
const NUM_RE = /\d+(?:\.\d+)?|½|\b(?:one|two|three|four|five|six|half)\b/i;
const toNum = (s) => NUM[s.toLowerCase()] ?? Number(s);
const pillWord = (n) => `${n} pill${n === 1 ? '' : 's'}`;

const TIMES = [
  ['morning', /☀|\bmorning\b|\bbreakfast\b/i], ['noon', /\bnoon\b|\blunch\b/i],
  ['evening', /☾|\bevening\b|\bsupper\b|\bdinner\b/i], ['bedtime', /\bbedtime\b/i],
];
const DAY = { morning: 8, noon: 12, evening: 18, bedtime: 22 };
const NIGHT = { morning: 8, noon: 18, evening: 18, bedtime: 8 };

function timesPerDay(text) {
  const every = text.match(/every (\d+) hours?/i);
  if (every) return Math.round(24 / Number(every[1]));
  const times = text.match(/\b(\d+|two|three|four) times\b/i);
  if (times) return toNum(times[1]);
  if (/\btwice\b/i.test(text)) return 2;
  return 1;
}

const doseIn = (s) => s.replace(/\bevery \d+ hours?\b/gi, '').replace(/\d+\s*(?:mg|mcg|ml|days?|weeks?)\b/gi, '')
  .replace(/\bat \d+(?:\s*[ap]\.?m\.?)?/gi, '').match(NUM_RE)?.[0];

function read(seen, life) {
  const night = /overnight/.test(life);
  const clock = night ? NIGHT : DAY;
  const byHour = new Map();
  const first = doseIn(seen);
  for (const part of seen.split(/\n|(?<=[a-z]\.)\s(?=[A-Z▢])|\band\b/)) {
    const n = doseIn(part);
    const at = part.match(/\bat (\d+)(?:\s*([ap])\.?m)?/i);
    if (at && (n || first)) byHour.set((Number(at[1]) % 12) + (at[2] === 'p' ? 12 : 0), toNum(n ?? first));
    else for (const [name, re] of TIMES) if ((n || first) && re.test(part)) byHour.set(clock[name], toNum(n ?? first));
  }
  if (!byHour.size && first) {
    const hours = { 1: [8], 2: [8, 18], 3: [8, 12, 18], 4: [8, 12, 18, 22] }[timesPerDay(seen)] ?? [8];
    for (const h of hours) byHour.set(night && h === 12 ? 22 : h, toNum(first));
  }
  const days = seen.match(/\b(\d+) days?\b/i);
  const unclear = night && /☀|\bmorning\b/i.test(seen);
  return {
    doses: [...byHour].map(([hour, pills]) => ({ hour, pills })),
    days: days ? Number(days[1]) : null,
    question: unclear ? 'Does "morning" mean when I get home at 08:00, or when I wake up at 17:00?' : null,
  };
}

function extractPlan(text) {
  const no = { supported: false, reason: '', drug: null, pillsPerDose: null, dosesPerDay: null, days: null };
  if (/\bml\b|teaspoon|inject|apply|puff|drops|patch/i.test(text)) return { ...no, reason: 'Only tablets, pills and capsules are supported.' };
  if (/as needed|\d\s*(?:-|to)\s*\d+ (?:tab|pill|cap)/i.test(text)) return { ...no, reason: 'The dose on this label is not fixed.' };
  const pills = text.replace(/\d+\s*(?:mg|mcg)\b/gi, '').match(new RegExp(`(${NUM_RE.source})\\s*(?:a\\s+)?(?:tablets?|pills?|capsules?)`, 'i'));
  if (!pills) return { ...no, reason: 'No tablet dose was found on this label.' };
  const days = text.match(/for (\d+) days?/i);
  const drug = text.match(/^([A-Z][a-z]{4,})(?: \d+ ?mg|\.)/);
  const slots = (text.match(/\bmorning\b|\bnoon\b|\bevening\b|\bbedtime\b|\d+\s*[ap]\.?m/gi) ?? []).length;
  return {
    supported: true, reason: '', drug: drug ? drug[1] : null, pillsPerDose: toNum(pills[1]),
    dosesPerDay: Math.max(timesPerDay(text), slots), days: days ? Number(days[1]) : null,
  };
}

function rewrite(prompt) {
  const plan = JSON.parse(prompt.match(/^Confirmed plan: (.*)$/m)[1]);
  const original = prompt.match(/<original>\n([\s\S]*?)\n<\/original>/)[1];
  const current = prompt.match(/<current>\n([\s\S]*?)\n<\/current>/)[1];
  const dose = pillWord(plan.pillsPerDose);
  const slots = { 1: ['Morning'], 2: ['Morning', 'Evening'], 3: ['Morning', 'Noon', 'Evening'] }[plan.dosesPerDay];
  if (!slots || /☀/.test(current)) {
    return { action: 'ask_human', strategy: '', text: '', question: 'Which times of day should this medicine be taken?' };
  }
  const icons = /\bmorning\b/i.test(current);
  const head = [plan.drug, original.match(/\d+ ?mg\b/i)?.[0]].filter(Boolean).join(' ');
  const lines = icons
    ? slots.map((s) => `${{ Morning: '☀ ', Evening: '☾ ' }[s] ?? ''}${s}: ${dose}`)
    : slots.map((s) => `Take ${dose} in the ${s.toLowerCase()}.`.replace('in the noon', 'at noon'));
  const warnings = original.split(/(?<=[.!])\s+|\n/).filter((s) => /do not|don't|never|avoid|may cause/i.test(s));
  const slip = !icons && !prompt.includes('<rejected>') ? ['Take it with food.'] : []; // makes the fact lock work for its living
  return {
    action: 'rewrite', question: '',
    strategy: icons ? 'Put an icon and one dose on each line so digits alone are enough.'
      : 'Used digits and named the time of day instead of counting times per day.',
    text: [head, ...lines, plan.days ? `For ${plan.days} days` : '', ...warnings, ...slip].filter(Boolean).join('\n'),
  };
}

export function fakeAnswer(prompt, schema) {
  const label = () => prompt.match(/<label>\n([\s\S]*?)\n<\/label>/)[1];
  if (schema.properties.supported) return extractPlan(label());
  if (schema.properties.doses) return read(label(), prompt.match(/^The reader's day: (.*)$/m)[1]);
  return rewrite(prompt);
}

// Same shape as fetch(). It refuses any request that does not match Google's documented format.
export async function fakeFetch(url, init) {
  const bad = (why) => new Response(JSON.stringify({ error: { code: 400, message: why } }), { status: 400 });
  if (!/^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/[\w.-]+:generateContent$/.test(url)) return bad(`url ${url}`);
  if (init.method !== 'POST' || !init.headers['x-goog-api-key']) return bad('method or key');
  const body = JSON.parse(init.body);
  const config = body.generationConfig;
  const format = config?.responseFormat?.text;
  if (format?.mimeType !== 'APPLICATION_JSON' || format.schema?.type !== 'object') return bad('responseFormat');
  if (config.thinkingConfig && !['low', 'medium', 'high'].includes(config.thinkingConfig.thinkingLevel)) return bad('thinkingLevel');
  const answer = fakeAnswer(body.contents[0].parts[0].text, format.schema);
  return new Response(JSON.stringify({
    candidates: [{ content: { role: 'model', parts: [{ text: 'thinking...', thought: true }, { text: JSON.stringify(answer) }] }, finishReason: 'STOP' }],
  }), { status: 200 });
}

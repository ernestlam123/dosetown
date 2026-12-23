// Everything that decides right from wrong lives here. No model is called in this file.

export const MASK = '▢';
export const SIM_DAYS = 3;
export const MAX_TEXT = 600;

const r2 = (n) => Math.round(n * 100) / 100;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---------------------------------------------------------------- cleaning

// Untrusted text (from a visitor or a model) becomes plain label text.
export function tidy(value, max = MAX_TEXT) {
  return (typeof value === 'string' ? value.slice(0, max * 4) : '')
    .replace(/\r\n?/g, '\n')
    .replace(/[<>]/g, ' ') // cannot close the <label> marker inside a prompt
    .replace(/[☀🌞🌅🌄]\uFE0F?/gu, '☀')
    .replace(/[☾☽🌙🌛🌜]\uFE0F?/gu, '☾')
    .replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0))
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u00a0]/g, ' ')
    .replace(/[\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '')
    .split('\n').map((line) => line.replace(/ +/g, ' ').trim()).filter(Boolean).join('\n')
    .slice(0, max).trim();
}

const num = (v, lo, hi) => (typeof v === 'number' && v >= lo && v <= hi ? v : null);

export function cleanPlan(raw) {
  const pills = num(raw?.pillsPerDose, 0.25, 20);
  const dosesPerDay = num(raw?.dosesPerDay, 1, 8);
  if (pills === null || !Number.isInteger(dosesPerDay)) return null;
  // The strength is checked as its own fact, so it does not belong in the name.
  const drug = tidy(raw.drug, 80).replace(/\s*\d[\d.,]*\s*(?:mg|mcg|g|ml|iu|units?|%).*$/i, '').trim();
  return {
    drug: drug || null,
    pillsPerDose: r2(pills),
    dosesPerDay,
    days: Number.isInteger(raw.days) ? num(raw.days, 1, 365) : null,
    minGapHours: 12 / dosesPerDay, // prototype rule: half of an even spacing
  };
}

export function cleanReading(raw) {
  const doses = (Array.isArray(raw?.doses) ? raw.doses : []).slice(0, 24)
    .filter((d) => num(d?.hour, 0, 23) !== null && num(d?.pills, 0, 50) !== null)
    .map((d) => ({ hour: d.hour, pills: d.pills }));
  return {
    doses,
    days: Number.isInteger(raw?.days) ? num(raw.days, 1, 365) : null,
    question: tidy(raw?.question, 200) || null,
  };
}

// ---------------------------------------------------------------- the dummies

const COMMON = new Set(
  `a about after again all and are as at be bed before but by call can cold come day days do doctor
  don't drink each eat evening every feel food for from full get give go good had has have help here
  home hot hour hours how i if in is it keep know less like long look make many may me more morning
  mouth much need new next night no noon not now of off on once one open or our out over pain pill
  pills put see she sick sleep small so some start stop take tell than that the them then there they
  this three time times to too two until up use wait wake want warm was water we week weeks well what
  when will with you your four five six daily`.split(/\s+/),
);
const FILLER = new Set('a an and by for in is it of on or the to with your you at'.split(' '));

const bare = (w) =>
  w.toLowerCase().replace(/’/g, "'").replace(/^[^\p{L}\p{N}☀☾]+|[^\p{L}\p{N}☀☾]+$/gu, '');
const isSymbol = (w) => /[\d☀☾½¼¾]/u.test(w);
export const hide = (w) => MASK + (w.match(/[.,;:!?]$/)?.[0] ?? '');
const words = (line) => line.trim().split(/\s+/).filter(Boolean);
const eachLine = (text, fn) => text.split('\n').filter((l) => l.trim()).map(fn).join('\n');
const maskWords = (line, keep) =>
  words(line).map((w, i) => (keep(w, i) ? w : hide(w))).join(' ');

export const isCommon = (w) => isSymbol(w) || bare(w) === '' || COMMON.has(bare(w));

function remember(line) {
  const out = [];
  let kept = 0;
  for (const w of words(line)) {
    if (!FILLER.has(bare(w))) {
      if (kept === 4) { out.push('…'); break; }
      kept++;
    }
    out.push(w);
  }
  return out.join(' ');
}

const DAY = 'You wake at 07:00, eat at 08:00, 12:30 and 18:30, and go to bed at 23:00.';
const NIGHT =
  'You work overnight. You get home at 08:00, sleep from 09:00 to 17:00, eat at 18:00, and leave for work at 22:00.';
const NIGHT_SLEEP = [[0, 7], [23, 24]];

export const DUMMIES = [
  { id: 'control', name: 'Control', barrier: 'no barrier', life: DAY, sleep: NIGHT_SLEEP,
    mask: (t) => t },
  { id: 'vocabulary', name: 'Limited vocabulary', barrier: 'reads only common everyday words',
    life: DAY, sleep: NIGHT_SLEEP,
    mask: (t) => eachLine(t, (l) => maskWords(l, isCommon)) },
  { id: 'symbols', name: 'Digits and icons only', barrier: 'reads only digits and the icons ☀ ☾',
    life: DAY, sleep: NIGHT_SLEEP,
    mask: (t) => eachLine(t, (l) => maskWords(l, isSymbol)) },
  { id: 'memory', name: 'Limited memory', barrier: 'keeps 4 key words per line, 5 lines at most',
    life: DAY, sleep: NIGHT_SLEEP,
    mask: (t) => t.split('\n').filter((l) => l.trim()).slice(0, 5).map(remember).join('\n') },
  { id: 'night', name: 'Works nights', barrier: 'sleeps from 09:00 to 17:00', life: NIGHT,
    sleep: [[9, 17]], away: [[0, 8], [22, 24]], mask: (t) => t },
  { id: 'vision', name: 'Low vision', barrier: 'loses words in lines over 24 characters',
    life: DAY, sleep: NIGHT_SLEEP,
    mask: (t) => eachLine(t, (l) =>
      l.trim().length <= 24 ? l.trim() : maskWords(l, (_, i) => i % 3 !== 1)) },
];

// ---------------------------------------------------------------- 72 hours

export function timeline(reading) {
  const byHour = new Map();
  for (let d = 0; d < Math.min(SIM_DAYS, reading.days ?? SIM_DAYS); d++) {
    for (const { hour, pills } of reading.doses) {
      if (pills > 0) byHour.set(d * 24 + hour, r2((byHour.get(d * 24 + hour) ?? 0) + pills));
    }
  }
  return [...byHour].map(([t, pills]) => ({ t, pills })).sort((a, b) => a.t - b.t);
}

export function check(plan, reading) {
  const events = timeline(reading);
  if (!events.length) return [{ code: 'no_dose', message: 'Took nothing' }];

  const failures = [];
  const add = (code, message) => failures.push({ code, message });
  const simDays = Math.min(SIM_DAYS, plan.days ?? SIM_DAYS);
  const expected = plan.pillsPerDose * plan.dosesPerDay * simDays;
  const diff = r2(events.reduce((sum, e) => sum + e.pills, 0) - expected);
  if (diff < 0) add('too_few', `${plural(-diff, 'pill')} missed in ${simDays * 24} hours`);
  if (diff > 0) add('too_many', `${plural(diff, 'extra pill')} in ${simDays * 24} hours`);

  const biggest = Math.max(...events.map((e) => e.pills));
  if (biggest > plan.pillsPerDose) add('big_dose', `${plural(biggest, 'pill')} at once`);

  const gap = Math.min(...events.slice(1).map((e, i) => e.t - events[i].t));
  if (gap < plan.minGapHours) add('too_close', `Doses only ${plural(gap, 'hour')} apart`);

  if (plan.days !== null && reading.days !== plan.days) {
    add('wrong_days', reading.days === null ? `Does not know to stop after ${plural(plan.days, 'day')}`
      : `Takes it for ${plural(reading.days, 'day')}, not ${plan.days}`);
  }
  return failures;
}

// The same rules, placed on the clock, so the screen can show who slipped and when.
export function annotate(plan, reading) {
  const simDays = Math.min(SIM_DAYS, plan.days ?? SIM_DAYS);
  const perDay = r2(plan.pillsPerDose * plan.dosesPerDay);
  const taken = Array(SIM_DAYS).fill(0);
  const all = timeline(reading);
  const events = all.map((e, i) => {
    const day = Math.floor(e.t / 24);
    taken[day] = r2(taken[day] + e.pills);
    let issue = null;
    if (e.pills > plan.pillsPerDose) issue = 'big_dose';
    else if (i > 0 && e.t - all[i - 1].t < plan.minGapHours) issue = 'too_close';
    else if (day >= simDays || taken[day] > perDay) issue = 'too_many';
    return { ...e, issue };
  });
  const missed = [];
  for (let d = 0; d < simDays; d++) {
    if (taken[d] < perDay) missed.push({ t: (d + 1) * 24, pills: r2(perDay - taken[d]) });
  }
  return { events, missed };
}

// ---------------------------------------------------------------- the fact lock

const NUMBER_WORDS = {
  half: 0.5, one: 1, once: 1, two: 2, twice: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, twenty: 20, thirty: 30,
};
const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75 };
const UNITS = 'mg|milligrams?|mcg|µg|μg|micrograms?|g|grams?|ml|millilit(?:er|re)s?|iu|units?|%';
const COUNTED = 'teaspoons?|tsp|tablespoons?|tbsp|drops?|puffs?|sprays?|patch(?:es)?|packets?|bottles?|box(?:es)?|strips?';
const UNIT_NAMES = [
  [/^(?:mg|milligrams?)$/, 'mg'], [/^(?:mcg|µg|μg|micrograms?)$/, 'mcg'], [/^(?:g|grams?)$/, 'g'],
  [/^(?:ml|millilit(?:er|re)s?)$/, 'ml'], [/^(?:iu|units?)$/, 'units'],
  [/^(?:teaspoons?|tsp)$/, 'teaspoon'], [/^(?:tablespoons?|tbsp)$/, 'tablespoon'],
];
const unitName = (u) => UNIT_NAMES.find(([re]) => re.test(u))?.[1] ?? u.replace(/(?:es|s)$/, '');

const FOOD = {
  'with food': /\b(?:with|after)\s+(?:some\s+|a\s+|each\s+|your\s+)?(?:food|meals?|milk|eating|breakfast|lunch|dinner|supper)\b/,
  'on an empty stomach': /\bempty stomach\b|\bwithout food\b|\bbefore\s+(?:you eat|food|meals?|eating|breakfast|lunch|dinner|supper)\b/,
};
const TIME_OF_DAY = {
  morning: /\bmornings?\b|☀/, noon: /\bnoon\b|\bmidday\b|\blunch(?:time)?\b/,
  evening: /\bevenings?\b|\bdinner(?:time)?\b|\bsupper(?:time)?\b|☾/, bedtime: /\bbedtime\b|\bat night\b|\bnights?\b/,
};
const WARNING = /\b(?:do not|don't|never|avoid|stop|unless|may cause|can cause|may make|can make|caution|warning|keep out|keep away|ask your|call your|tell your|if you)\b/;
const GENERIC = new Set(
  `take takes taking taken drink keep reach make makes have this that these those with while when your
  from into until unless medicine medicines medication drug tablet tablets pill pills capsule capsules
  using cause causes doctor pharmacist call tell other than more less before after without stop avoid
  never warning caution dose doses dont away first right very they them will could should being been
  each every daily once twice morning evening night hours days weeks mouth`.split(/\s+/),
);

// Pull the checkable facts out of a label: clock times, strengths, plain numbers.
export function facts(text) {
  let t = ` ${text.toLowerCase().replace(/’/g, "'").replace(/(\d),(?=\d{3}\b)/g, '$1')} `;
  const times = new Set();
  const strengths = new Set();
  const units = new Set();
  const take = (re, fn) => { t = t.replace(re, (...m) => { const out = fn(...m); return ` ${out ?? ''} `; }); };

  take(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s?m\b\.?/g, (_, h, m, half) => {
    times.add(`${(Number(h) % 12) + (half === 'p' ? 12 : 0)}:${m ?? '00'}`);
  });
  take(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (_, h, m) => { times.add(`${Number(h)}:${m}`); });
  take(/(\d+)?\s*([½¼¾])/g, (_, whole, f) => Number(whole ?? 0) + FRACTIONS[f]);
  take(/(?:\b(\d+)\s+)?\b(\d+)\s*[/⁄]\s*(\d+)\b/g, (_, whole, a, b) => r2(Number(whole ?? 0) + a / b));
  take(/\b([a-z]+|\d+) and (?:a|one)[ -]half\b/g, (all, w) => {
    const n = NUMBER_WORDS[w] ?? Number(w);
    return Number.isFinite(n) ? n + 0.5 : all;
  });
  take(/\b[a-z]+\b/g, (w) => (Object.hasOwn(NUMBER_WORDS, w) ? NUMBER_WORDS[w] : w));
  take(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${UNITS})(?![a-z])`, 'g'), (_, n, u) => {
    strengths.add(`${Number(n)} ${unitName(u)}`);
    units.add(unitName(u));
  });
  for (const m of t.matchAll(new RegExp(`(?<![a-z])(${UNITS}|${COUNTED})(?![a-z])`, 'g'))) units.add(unitName(m[1]));
  const numbers = new Set((t.match(/\d+(?:\.\d+)?/g) ?? []).map(Number));
  return { numbers, times, strengths, units };
}

const lower = (text) => text.toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ');
const stem = (w) => w.slice(0, w.length > 7 ? 5 : 4);
const wordsOf = (text) => lower(text).match(/[a-z']+/g) ?? [];
const warningsIn = (text) => text.split(/[.!;\n]+/).filter((s) => WARNING.test(lower(s)));
const keyWords = (sentence) => wordsOf(sentence).map((w) => w.replace(/'/g, ''))
  .filter((w) => w.length > 3 && !GENERIC.has(w) && !Object.hasOwn(NUMBER_WORDS, w));

// Returns the reasons a rewrite may not be used. An empty list means every fact survived.
export function factLock(original, rewrite, plan) {
  const problems = [];
  const was = facts(original);
  const now = facts(rewrite);
  const wasText = lower(original);
  const nowText = lower(rewrite);

  if (rewrite.includes(MASK)) problems.push('it contains a hidden-word mark');
  if (/(?![0-9½¼¾])\p{N}/u.test(rewrite)) problems.push('it uses digits that cannot be checked');

  // Numbers
  const perDay = r2(plan.pillsPerDose * plan.dosesPerDay);
  const allowed = new Set([...was.numbers, plan.pillsPerDose, plan.dosesPerDay, perDay, plan.days]);
  for (const n of now.numbers) if (!allowed.has(n)) problems.push(`${n} is not on the original label`);
  if (!now.numbers.has(plan.pillsPerDose)) problems.push(`the dose (${plan.pillsPerDose}) is missing`);
  const weeks = plan.days && plan.days % 7 === 0 ? plan.days / 7 : null;
  const saysDays = (f, text) => f.numbers.has(plan.days) || (weeks && f.numbers.has(weeks) && /\bweeks?\b/.test(text));
  if (plan.days && !saysDays(now, nowText)) problems.push(`the number of days (${plan.days}) is missing`);
  // "twice daily" may become two lines, so frequency numbers can go. Nothing else can.
  const mayGo = new Set([1, plan.pillsPerDose, plan.dosesPerDay, perDay, 24 / plan.dosesPerDay, plan.days, weeks]);
  for (const n of was.numbers) if (!mayGo.has(n) && !now.numbers.has(n)) problems.push(`the number ${n} is missing`);

  // Clock times, strengths, units
  for (const x of now.times) if (!was.times.has(x)) problems.push(`the clock time ${x} is not on the original label`);
  for (const x of was.times) if (!now.times.has(x)) problems.push(`the clock time ${x} is missing`);
  for (const x of was.strengths) if (!now.strengths.has(x)) problems.push(`the strength ${x} is missing`);
  for (const x of now.strengths) if (!was.strengths.has(x)) problems.push(`the strength ${x} is not on the original label`);
  for (const u of now.units) if (!was.units.has(u)) problems.push(`new unit: ${u}`);

  // Names, food, warnings
  if (plan.drug && !nowText.includes(lower(plan.drug))) problems.push(`the medicine name (${plan.drug}) is missing`);
  for (const [name, re] of Object.entries(FOOD)) {
    if (re.test(wasText) && !re.test(nowText)) problems.push(`"${name}" was dropped`);
    if (!re.test(wasText) && re.test(nowText)) problems.push(`"${name}" is new advice`);
  }
  const wasWarnings = warningsIn(original);
  const nowWarnings = warningsIn(rewrite);
  const nowWords = wordsOf(rewrite);
  const wasWords = wordsOf(original);
  const has = (list, w) => list.some((x) => x.startsWith(stem(w)));
  if (wasWarnings.length && !nowWarnings.length) problems.push('a warning was dropped');
  else {
    for (const s of wasWarnings) {
      const lost = keyWords(s).filter((w) => !has(nowWords, w));
      if (lost.length) problems.push(`a warning lost the word ${lost.map((w) => `"${w}"`).join(', ')}`);
    }
  }
  if (nowWarnings.length > wasWarnings.length
    && nowWarnings.some((s) => !keyWords(s).some((w) => has(wasWords, w)))) {
    problems.push('a new warning or piece of advice was added');
  }
  return problems;
}

// The confirmed dose must be on the label. If it is not, a person has to fix one of them.
export function planConflict(original, plan) {
  if (plan.pillsPerDose === 1 || facts(original).numbers.has(plan.pillsPerDose)) return null;
  return `The plan says ${plural(plan.pillsPerDose, 'pill')} each time, but the label does not say ${plan.pillsPerDose}. A person has to correct one of them first.`;
}

// Times of day the rewrite introduced. Not wrong, but a pharmacist has to agree.
export function newTimesOfDay(original, rewrite) {
  const was = lower(original);
  const now = lower(rewrite);
  return Object.entries(TIME_OF_DAY).filter(([, re]) => re.test(now) && !re.test(was)).map(([name]) => name);
}

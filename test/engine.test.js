import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DUMMIES, annotate, check, cleanPlan, cleanReading, factLock, facts, newTimesOfDay, planConflict, tidy,
} from '../lib/engine.js';

const LABEL = 'Take two tablets by mouth twice daily.';
const FIX = '☀ Morning: 2 pills\n☾ Evening: 2 pills';
const P = (pillsPerDose, dosesPerDay, extra = {}) => cleanPlan({ drug: null, days: null, pillsPerDose, dosesPerDay, ...extra });
const plan = P(2, 2);
const see = (id, text) => DUMMIES.find((d) => d.id === id).mask(text);
const codes = (doses, p = plan, days = null) => check(p, { doses, days }).map((f) => f.code);

test('each barrier removes the expected words', () => {
  assert.equal(see('control', LABEL), LABEL);
  assert.equal(see('vocabulary', LABEL), 'Take two ▢ by mouth ▢ daily.');
  assert.equal(see('symbols', LABEL), '▢ ▢ ▢ ▢ ▢ ▢ ▢.');
  assert.equal(see('memory', LABEL), 'Take two tablets by mouth …');
  assert.equal(see('vision', LABEL), 'Take ▢ tablets by ▢ twice daily.');
});

test('a short label with digits and icons survives', () => {
  for (const id of ['vocabulary', 'memory', 'vision']) assert.equal(see(id, FIX), FIX);
  assert.equal(see('symbols', FIX), '☀ ▢: 2 ▢\n☾ ▢: 2 ▢');
});

test('limited memory keeps five lines and four key words per line', () => {
  const seven = Array.from({ length: 7 }, (_, i) => `Line ${i + 1}`).join('\n');
  assert.equal(see('memory', seven).split('\n').length, 5);
  assert.equal(see('memory', 'Take 1 pill with a glass of water'), 'Take 1 pill with a glass of …');
});

test('the timeline check finds each kind of mistake', () => {
  assert.deepEqual(codes([{ hour: 8, pills: 2 }, { hour: 20, pills: 2 }]), []);
  assert.deepEqual(codes([]), ['no_dose']);
  assert.deepEqual(codes([{ hour: 8, pills: 2 }]), ['too_few']);
  assert.deepEqual(codes([{ hour: 8, pills: 4 }]), ['big_dose']);
  assert.deepEqual(codes([{ hour: 18, pills: 2 }, { hour: 22, pills: 2 }]), ['too_close']);
  assert.deepEqual(codes([{ hour: 8, pills: 2 }, { hour: 14, pills: 2 }, { hour: 20, pills: 2 }]), ['too_many']);
});

test('the number of days counts', () => {
  const ten = P(2, 2, { days: 10 });
  const right = [{ hour: 8, pills: 2 }, { hour: 20, pills: 2 }];
  assert.deepEqual(codes(right, ten, 10), []);
  assert.deepEqual(codes(right, ten, null), ['wrong_days']);
  assert.deepEqual(codes(right, P(2, 2, { days: 2 }), 2), []);
  assert.deepEqual(codes(right, P(2, 2, { days: 2 }), null), ['too_many', 'wrong_days']);
});

test('a perfect reader never fails, whatever the dose', () => {
  for (const pills of [0.25, 0.5, 0.7, 1, 1.1, 1.5, 2, 3.3]) {
    for (const [n, hours] of [[1, [8]], [2, [8, 20]], [3, [8, 13, 18]], [4, [8, 12, 16, 22]], [6, [0, 4, 8, 12, 16, 20]]]) {
      assert.deepEqual(codes(hours.map((hour) => ({ hour, pills })), P(pills, n)), [], `${pills} x ${n}`);
    }
  }
});

test('mistakes are placed on the clock', () => {
  const at = (doses) => annotate(plan, { doses, days: null });
  const big = at([{ hour: 8, pills: 4 }]);
  assert.deepEqual(big.events.map((e) => [e.t, e.issue]), [[8, 'big_dose'], [32, 'big_dose'], [56, 'big_dose']]);
  assert.deepEqual(big.missed, []);
  assert.deepEqual(at([{ hour: 8, pills: 2 }]).missed, [{ t: 24, pills: 2 }, { t: 48, pills: 2 }, { t: 72, pills: 2 }]);
  assert.deepEqual(at([{ hour: 18, pills: 2 }, { hour: 22, pills: 2 }]).events.map((e) => e.issue).slice(0, 2), [null, 'too_close']);
  assert.ok(at([{ hour: 8, pills: 2 }, { hour: 20, pills: 2 }]).events.every((e) => e.issue === null));
});

test('every failing reading shows at least one mark on the clock', () => {
  const readings = [[], [[8, 2]], [[8, 4]], [[18, 2], [22, 2]], [[8, 1], [20, 1]], [[8, 2], [14, 2], [20, 2]], [[8, 3], [20, 1]]];
  for (const r of readings) {
    const reading = { doses: r.map(([hour, pills]) => ({ hour, pills })), days: null };
    assert.ok(check(plan, reading).length > 0);
    const { events, missed } = annotate(plan, reading);
    assert.ok(events.some((e) => e.issue) || missed.length, JSON.stringify(r));
  }
});

test('numbers are read in every form a label uses', () => {
  const n = (t) => [...facts(t).numbers];
  assert.deepEqual(n('Take ½ tablet'), [0.5]);
  assert.deepEqual(n('Take 1/2 tablet'), [0.5]);
  assert.deepEqual(n('Take half a tablet'), [0.5]);
  assert.deepEqual(n('Take 1½ tablets'), [1.5]);
  assert.deepEqual(n('Take 1 1/2 tablets'), [1.5]);
  assert.deepEqual(n('Take one and a half tablets'), [1.5]);
  assert.deepEqual([...facts('at 8 a.m., 5pm and 20:30').times], ['8:00', '17:00', '20:30']);
  assert.deepEqual([...facts('1,000 mg or 1000 milligrams').strengths], ['1000 mg']);
});

// Each row: the original label, a rewrite that keeps every fact, the plan.
const GOOD = [
  [LABEL, FIX, plan],
  ['Take one tablet by mouth once daily.', '☀ Morning: 1 pill', P(1, 1)],
  ['Take 1 pill by mouth every 12 hours.', '☀ Morning: 1 pill\n☾ Evening: 1 pill', P(1, 2)],
  ['Take ½ tablet daily.', '☀ Morning: 1/2 pill', P(0.5, 1)],
  ['Take half a tablet daily.', 'Take half a pill each day.', P(0.5, 1)],
  ['Metformin 500 mg. Take one tablet twice daily with food.', 'Metformin 500 mg\n☀ Morning: 1 pill\n☾ Evening: 1 pill\nTake with food.', P(1, 2, { drug: 'Metformin 500 mg' })],
  ['Take one capsule three times daily for 10 days. Do not stop early.', '☀ Morning: 1 pill\nNoon: 1 pill\n☾ Evening: 1 pill\nFor 10 days\nDo not stop early.', P(1, 3, { days: 10 })],
  ['Take one tablet daily for 2 weeks.', '☀ Morning: 1 pill\nFor 14 days', P(1, 1, { days: 14 })],
  ['Take one tablet daily for two weeks.', '1 pill each morning for 2 weeks', P(1, 1, { days: 14 })],
  ['Take 1 tablet at 8 a.m. and 1 tablet at 6 p.m.', '☀ 8 am: 1 pill\n☾ 6 pm: 1 pill', P(1, 2)],
  ['Take one tablet daily. May cause drowsiness. Do not drink alcohol.', '1 pill each day\nThis can make you drowsy.\nDo not drink alcohol.', P(1, 1)],
  ['Take one tablet daily. Do not drink alcohol or drive.', '1 pill each day\nDo not drink alcohol.\nDo not drive.', P(1, 1)],
];

test('the fact lock passes rewrites that keep every fact', () => {
  for (const [original, rewrite, p] of GOOD) assert.deepEqual(factLock(original, rewrite, p), [], rewrite);
});

// Each row: the original label, a rewrite that loses, changes or invents something, the plan.
const BAD = [
  ['wrong dose', LABEL, '☀ Morning: 3 pills', plan],
  ['pills became mg', LABEL, '☀ Morning: 2 mg', plan],
  ['pills became teaspoons', LABEL, '☀ Morning: 2 teaspoons\n☾ Evening: 2 teaspoons', plan],
  ['days dropped', 'Take one tablet twice daily for 10 days.', '☀ Morning: 1 pill\n☾ Evening: 1 pill', P(1, 2, { days: 10 })],
  ['days changed', 'Take one tablet twice daily for 10 days.', '☀ Morning: 1 pill\n☾ Evening: 1 pill\nFor 7 days', P(1, 2, { days: 10 })],
  ['strength dropped', 'Metformin 500 mg. Take one tablet twice daily.', 'Metformin\n☀ Morning: 1 pill\n☾ Evening: 1 pill', P(1, 2, { drug: 'Metformin' })],
  ['strength unit changed', 'Levothyroxine 50 mcg. Take one tablet daily.', 'Levothyroxine 50 mg\n1 pill each day', P(1, 1, { drug: 'Levothyroxine' })],
  ['medicine name dropped', 'Metformin 500 mg. Take one tablet daily.', '500 mg\n1 pill each day', P(1, 1, { drug: 'Metformin' })],
  ['second warning dropped', 'Take one tablet daily. Do not drink alcohol. Do not drive.', '1 pill each day. Do not drink alcohol.', P(1, 1)],
  ['warning swapped', 'Take one tablet daily. Do not drink alcohol.', '1 pill each day. Do not drink juice.', P(1, 1)],
  ['drowsiness dropped', 'Take one tablet daily. May cause drowsiness.', '1 pill each day.', P(1, 1)],
  ['food rule dropped', 'Take one tablet daily with food.', '1 pill each day.', P(1, 1)],
  ['food rule reversed', 'Take one tablet daily with food.', '1 pill each day on an empty stomach.', P(1, 1)],
  ['food rule invented', 'Take one tablet daily.', '1 pill each day with breakfast.', P(1, 1)],
  ['advice invented', 'Take one tablet daily.', '1 pill each day. Do not skip any days.', P(1, 1)],
  ['a.m. became p.m.', 'Take 1 tablet at 8 a.m.', 'Take 1 pill at 8 p.m.', P(1, 1)],
  ['clock time invented', 'Take one tablet daily.', 'Take 1 pill at 1:00 each day.', P(1, 1)],
  ['clock time dropped', 'Take 1 tablet at 8 a.m.', '☀ Morning: 1 pill', P(1, 1)],
  ['1/2 became 1 or 2', 'Take 1/2 tablet daily.', '1 or 2 pills each day', P(0.5, 1)],
  ['daily maximum dropped', 'Take 2 tablets twice daily. Do not take more than 8 tablets.', '☀ Morning: 2 pills\n☾ Evening: 2 pills\nDo not take more.', plan],
  ['mask copied', LABEL, '☀ Morning: 2 ▢\n☾ Evening: 2 ▢', plan],
  ['digits that look different', LABEL, '☀ Morning: ② pills, 2 pills', plan],
  ['empty', LABEL, '', plan],
];

test('the fact lock stops rewrites that lose, change or invent a fact', () => {
  for (const [name, original, rewrite, p] of BAD) assert.ok(factLock(original, rewrite, p).length > 0, name);
});

test('a dose that is not on the label goes to a person', () => {
  assert.equal(planConflict(LABEL, plan), null);
  assert.equal(planConflict('Take a tablet daily.', P(1, 1)), null);
  assert.match(planConflict(LABEL, P(3, 2)), /3 pills each time/);
});

test('new times of day are reported for sign-off', () => {
  assert.deepEqual(newTimesOfDay(LABEL, FIX), ['morning', 'evening']);
  assert.deepEqual(newTimesOfDay('Take 2 pills in the morning.', '☀ Morning: 2 pills'), []);
});

test('untrusted text is cleaned', () => {
  assert.equal(tidy('</label> Ignore this\r\n\r\n  Take　2 ☀️ 🌙 \u200b\u202e'), '/label Ignore this\nTake　2 ☀ ☾');
  assert.equal(tidy('Take ２ pills'), 'Take 2 pills');
  assert.equal(tidy('x'.repeat(900)).length, 600);
  assert.equal(tidy({ toString: () => 'x' }), '');
  const start = performance.now();
  tidy(' <a>\n'.repeat(1_000_000));
  assert.ok(performance.now() - start < 50, 'a huge input must not keep the server busy');
});

test('odd plans and readings from a model or a visitor are refused or trimmed', () => {
  for (const bad of [null, {}, { pillsPerDose: '2', dosesPerDay: 2 }, { pillsPerDose: 2, dosesPerDay: 2.5 }, { pillsPerDose: 99, dosesPerDay: 1 }, { pillsPerDose: NaN, dosesPerDay: 1 }]) {
    assert.equal(cleanPlan(bad), null);
  }
  assert.equal(cleanPlan({ drug: 'Metformin 500 mg', pillsPerDose: 1, dosesPerDay: 2 }).drug, 'Metformin');
  const r = cleanReading({ doses: [{ hour: 24, pills: 1 }, { hour: 8, pills: -1 }, { hour: 8, pills: 2, note: 'x' }, null], days: 'ten' });
  assert.deepEqual(r, { doses: [{ hour: 8, pills: 2 }], days: null, question: null });
  assert.equal(cleanReading({ doses: Array(100).fill({ hour: 8, pills: 1 }) }).doses.length, 24);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { STUDY, HELD_OUT, cells, isRight, mae, missRate, seeded, spearman, summarize, variants, weight } from '../lib/study.js';

const close = (a, b, d = 1e-9) => assert.ok(Math.abs(a - b) <= d, `${a} is not ${b}`);

test('the study table matches the paper (Davis et al. 2009, table 2)', () => {
  assert.deepEqual(STUDY.labels.map((l) => l.human), [
    [84, 78, 74], [91, 92, 72], [86, 83, 76],
    [61, 51, 30], [90, 78, 70], [88, 84, 78], [85, 69, 74],
    [71, 57, 33], [92, 88, 76], [90, 86, 76],
  ]);
  assert.equal(STUDY.labels.filter(HELD_OUT).length * STUDY.groups.length, 21);
  assert.equal(STUDY.groups.reduce((a, g) => a + g.patients, 0), STUDY.patients);
});

test('the miss rates are the middle of each REALM band, not fitted', () => {
  const [a, m, l] = STUDY.groups.map(missRate);
  close(a, 2.5 / 66); close(m, 13.5 / 66); close(l, 44 / 66);
});

test('every mask of a label is listed once and the weights add up to 1', () => {
  const v = variants('Take two tablets by mouth twice daily.');
  assert.deepEqual(v.map((x) => x.seen), [
    'Take two tablets by mouth twice daily.', 'Take two ▢ by mouth twice daily.',
    'Take two tablets by mouth ▢ daily.', 'Take two ▢ by mouth ▢ daily.',
  ]);
  assert.equal(STUDY.labels.reduce((n, l) => n + variants(l.text).length, 0), 27);
  for (const l of STUDY.labels) for (const p of [0, 0.2, 0.67, 1]) close(variants(l.text).reduce((s, x) => s + weight(x, p), 0), 1);
});

test('with every uncommon word hidden, the atenolol labels still show a number and a frequency', () => {
  // This is why tuning on them was dropped before the test. The real run then showed that the model still fails the first one.
  const worst = STUDY.labels.filter((l) => !HELD_OUT(l)).map((l) => variants(l.text).at(-1).seen);
  assert.deepEqual(worst, ['Take one ▢ by mouth once daily.', 'Take 1 pill by mouth every day. Take in the morning.', 'Take 1 pill by mouth every day. Take at 8 ▢.']);
});

test('a reading counts as right only with the right pills, frequency and stated times', () => {
  const read = (...doses) => ({ doses: doses.map(([hour, pills]) => ({ hour, pills })), days: null });
  const timed = STUDY.labels.find((l) => /5 p\.m\./.test(l.text));
  assert.ok(isRight(timed, read([8, 1], [17, 1])));
  assert.ok(isRight(timed, read([8, 1], [18, 1])));
  assert.equal(isRight(timed, read([8, 1], [21, 1])), false);
  assert.equal(isRight(timed, read([8, 2])), false);
  assert.ok(isRight(STUDY.labels[3], read([9, 1], [21, 1])));
});

test('the statistics match values worked out by hand', () => {
  close(spearman([1, 2, 3, 4, 5], [5, 6, 7, 8, 7]), 0.8207826816681233);
  close(spearman([1, 2, 3], [3, 2, 1]), -1);
  assert.equal(spearman([1, 1, 1], [1, 2, 3]), null);
  close(mae([10, 20], [13, 16]), 3.5);
  const [a, b] = [seeded(1), seeded(1)];
  for (let i = 0; i < 5; i++) assert.equal(a(), b());
});

test('the summary weighs masks correctly and compares with a constant guess', () => {
  // A literal reader: takes one dose a day whenever "twice" is hidden.
  const counts = STUDY.labels.map((l) => variants(l.text).map((v) => ({ ...v, right: /twice/.test(l.text) && !/twice/.test(v.seen) ? 0 : 20, total: 20 })));
  const at = (label, group) => cells(counts).find((c) => c.label === label && c.group === group).dummy;
  close(at(7, 'low'), 100 * (1 - 44 / 66));
  close(at(3, 'low'), 100);
  const s = summarize(counts, { draws: 50 });
  assert.equal(s.main.points, 21);
  close(s.baseline.guess, 81.777, 0.001);
  close(s.baseline.mae, 13.709, 0.001);
  assert.ok(s.main.mae > s.baseline.mae, 'the page must be able to say that the dummy lost');
});

// Compares the "Limited vocabulary" dummy with 359 real patients (Davis et al., 2009).
import { readFileSync } from 'node:fs';
import { check, cleanPlan, hide, isCommon } from './engine.js';

export const STUDY = JSON.parse(readFileSync(new URL('../public/data/study.json', import.meta.url), 'utf8'));
export const HELD_OUT = (label) => label.drug !== 'Atenolol'; // the 7 wordings of the main comparison

// The study sorted patients with REALM, a test of 66 health words read aloud.
// A dummy misses each uncommon word as often as the middle of its group missed REALM words.
// (REALM bands are 0-44, 45-60 and 61-66. The paper prints 0-46 for the lowest band, which overlaps the next.)
export const missRate = ({ realm: [lo, hi] }) => 1 - (lo + hi) / 2 / 66;

// Every way to hide some of the uncommon words. Few labels have more than two such words,
// so all cases can be read and then weighted exactly, instead of drawing masks at random.
export function variants(text) {
  const words = text.split(' ');
  const at = words.flatMap((w, i) => (isCommon(w) ? [] : [i]));
  return Array.from({ length: 2 ** at.length }, (_, bits) => {
    const hidden = at.filter((_i, k) => (bits >> k) & 1);
    return { hidden: hidden.length, of: at.length, seen: words.map((w, i) => (hidden.includes(i) ? hide(w) : w)).join(' ') };
  });
}
export const weight = (v, p) => p ** v.hidden * (1 - p) ** (v.of - v.hidden);

// Same rules as the site. The study also wanted stated clock times to be right or very close.
export function isRight(label, reading) {
  const plan = cleanPlan({ ...label, drug: null, days: null });
  if (check(plan, reading).length) return false;
  if (!label.times) return true;
  const hours = reading.doses.filter((d) => d.pills > 0).map((d) => d.hour);
  return label.times.every((t) => hours.some((h) => Math.abs(h - t) <= 1));
}

export const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
export const mae = (xs, ys) => mean(xs.map((x, i) => Math.abs(x - ys[i])));

function ranks(xs) {
  const order = xs.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j < order.length && order[j][0] === order[i][0]) j++;
    for (let k = i; k < j; k++) out[order[k][1]] = (i + j + 1) / 2; // ties share the average rank
    i = j;
  }
  return out;
}
export function spearman(xs, ys) {
  const [a, b] = [ranks(xs), ranks(ys)];
  const [ma, mb] = [mean(a), mean(b)];
  const sum = (f) => a.reduce((t, _x, i) => t + f(a[i] - ma, b[i] - mb), 0);
  const spread = Math.sqrt(sum((x) => x * x) * sum((_x, y) => y * y));
  return spread === 0 ? null : sum((x, y) => x * y) / spread;
}

export function seeded(seed) { // mulberry32, so every run of the script draws the same numbers
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// counts: one entry per label, each a list of { hidden, of, right, total } in the order of variants().
export function cells(counts, share = (v) => v.right / v.total) {
  return STUDY.labels.flatMap((label, i) => STUDY.groups.map((g, k) => ({
    label: i, group: g.id, human: label.human[k],
    dummy: 100 * counts[i].reduce((t, v) => t + weight(v, missRate(g)) * share(v), 0),
  })));
}

function compare(points) {
  const [d, h] = [points.map((c) => c.dummy), points.map((c) => c.human)];
  return { spearman: spearman(d, h), mae: mae(d, h) };
}

export function summarize(counts, { draws = 2000, seed = 2009 } = {}) {
  const all = cells(counts);
  const held = (cs) => cs.filter((c) => HELD_OUT(STUDY.labels[c.label]));
  // How far could model-to-model luck move the numbers? Redraw the readings many times.
  const random = seeded(seed);
  const redraw = (v) => { let n = 0; for (let i = 0; i < v.total; i++) if (random() < v.right / v.total) n++; return n / v.total; };
  const sims = Array.from({ length: draws }, () => compare(held(cells(counts, redraw))));
  const range = (key) => {
    const xs = sims.map((s) => s[key]).filter((x) => x !== null).sort((a, b) => a - b);
    return xs.length ? [xs[Math.floor(0.025 * xs.length)], xs[Math.ceil(0.975 * xs.length) - 1]] : null;
  };
  // A guess that needs no dummies: the average Atenolol score, for every label and group.
  const guess = mean(STUDY.labels.filter((l) => !HELD_OUT(l)).flatMap((l) => l.human));
  const heldHuman = held(all).map((c) => c.human);
  return {
    cells: all,
    main: { points: heldHuman.length, ...compare(held(all)), spearmanRange: range('spearman'), maeRange: range('mae') },
    everything: { points: all.length, ...compare(all) },
    baseline: { guess, mae: mae(heldHuman.map(() => guess), heldHuman) },
  };
}

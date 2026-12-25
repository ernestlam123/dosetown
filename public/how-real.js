import { $, el, niceDate } from './dom.js';

const get = async (path) => { const r = await fetch(path); if (!r.ok) throw new Error(path); return r.json(); };
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const pct = (x) => `${Math.round(x)}%`;
const held = (label) => label.drug !== 'Atenolol';

function dot(kind, x) {
  const d = el('span', `mark ${kind}`);
  d.style.left = `${x}%`;
  return d;
}

function cell(group, human, dummy) {
  const track = el('div', dummy !== null && Math.abs(human - dummy) < 7 ? 'track near' : 'track'); // near: move the two dots apart vertically
  if (dummy !== null) {
    const link = el('span', 'link');
    link.style.left = `${Math.min(human, dummy)}%`;
    link.style.width = `${Math.abs(human - dummy)}%`;
    track.append(link);
  }
  track.append(dot('patients', human));
  if (dummy !== null) track.append(dot('dummy', dummy));
  const tip = el('span', 'tip', el('b', '', pct(human)), ' patients');
  if (dummy !== null) tip.append(el('br'), el('b', '', pct(dummy)), ' dummy');
  return el('div', 'cell', track, tip);
}

function draw(study, dummyAt, done) {
  const order = study.labels.map((l, i) => ({ l, i, score: mean(l.human) })).sort((a, b) => a.score - b.score);
  const rows = (list) => list.flatMap(({ l, i }) => [
    el('p', 'wording', l.text),
    ...study.groups.map((g, k) => cell(g, l.human[k], dummyAt(i, g.id))),
  ]);
  const axis = () => study.groups.map(() => el('div', 'axis', el('span', '', '0'), el('span', '', '50'), el('span', '', '100%')));
  $('chart').replaceChildren(
    el('p', 'corner', 'Main comparison: seven labels'),
    ...study.groups.map((g) => el('p', 'group', el('b', '', g.name), el('br'), `${g.patients} patients`)),
    ...rows(order.filter((x) => held(x.l))),
    el('p', 'corner', 'Also read: three atenolol labels'),
    ...study.groups.map(() => el('span', 'gap')),
    ...rows(order.filter((x) => !held(x.l))),
    el('span', 'corner'), ...axis(),
  );
  $('legend').replaceChildren(el('li', '', el('span', 'mark patients'), 'Patients'), done ? el('li', '', el('span', 'mark dummy'), 'Dummy') : '');

  const head = el('tr', '', el('th', '', 'Label'), ...study.groups.flatMap((g) => [`${g.name}: patients`, ...(done ? [`${g.name}: dummy`] : [])].map((t) => el('th', 'num', t))));
  head.querySelectorAll('th').forEach((th) => { th.scope = 'col'; });
  const body = order.map(({ l, i }) => {
    const th = el('th', '', `${l.text} (${l.drug})`);
    th.scope = 'row';
    return el('tr', '', th, ...study.groups.flatMap((g, k) => [pct(l.human[k]), ...(done ? [pct(dummyAt(i, g.id))] : [])].map((t) => el('td', 'num', t))));
  });
  $('table').replaceChildren(el('caption', 'sr-only', 'Percent of correct answers'), el('thead', '', head), el('tbody', '', ...body));
}

function explain(study, v) {
  if (v.status !== 'done') {
    $('answer').textContent = 'We have not run this comparison yet. The chart shows the patients only.';
    return;
  }
  const { main, baseline } = v;
  $('readings').textContent = String(v.readings);
  const closer = main.mae < baseline.mae;
  const range = (r, d) => (r ? ` (range from repeated readings: ${r[0].toFixed(d)} to ${r[1].toFixed(d)})` : '');
  $('answer').replaceChildren(
    el('strong', '', `On average the dummy was ${main.mae.toFixed(0)} points away from the patients. `),
    `Guessing ${pct(baseline.guess)} every time would have been ${baseline.mae.toFixed(0)} points away, so ${closer ? 'the dummy did better than a constant guess' : 'a constant guess did better than the dummy'}. `,
    main.spearman === null ? 'The dummy gave every label the same score, so there is no rank correlation. '
      : `The rank correlation (Spearman) over ${main.points} points was ${main.spearman.toFixed(2)}${range(main.spearmanRange, 2)}, where 1 means the same order and 0 means no link. `,
    `Tested with ${v.model} on ${niceDate(v.ranAt)}.`,
  );
  const worst = v.cells.filter((c) => held(study.labels[c.label])).sort((a, b) => Math.abs(b.dummy - b.human) - Math.abs(a.dummy - a.human)).slice(0, 3);
  const masked = v.counts[0].find((c) => c.hidden === 1); // the first label has one uncommon word: "tablet"
  $('gaps').replaceChildren(
    el('p', '', el('strong', '', 'Sometimes it gives up too easily.'), ` “${study.labels[0].text}” With “tablet” hidden, the label still says how many and how often, but the dummy read it correctly ${masked.right} of ${masked.total} times. In the study, ${pct(study.labels[0].human[2])} of the low readers understood the full label.`),
    el('p', '', 'The three largest gaps:'), el('ul', '', ...worst.map((c) => {
    const g = study.groups.find((x) => x.id === c.group);
    return el('li', '', `“${study.labels[c.label].text}” ${g.name} readers: patients ${pct(c.human)}, dummy ${pct(c.dummy)}.`);
  })));
}

try {
  const [study, v] = await Promise.all([get('/data/study.json'), get('/data/validation.json')]);
  const done = v.status === 'done';
  const at = new Map((v.cells ?? []).map((c) => [`${c.label}/${c.group}`, c.dummy]));
  draw(study, (i, g) => (done ? at.get(`${i}/${g}`) : null), done);
  explain(study, v);
} catch {
  $('answer').textContent = 'The numbers did not load. Reload the page to try again.';
}
document.body.classList.remove('loading');

import { $, curly, el, labelText, niceDate, versionName } from './dom.js';
import { passed, runLoop } from './loop.js';
import { LIVE, STAND_IN } from './settings.js';
import { createStage } from './stage.js';

const stage = createStage();

// ---------------------------------------------------------------- the agent's log and the sign-off list

const names = (results) => results.filter((r) => !passed(r)).map((r) => r.name).join(', ');
const step = (title, ...body) => el('li', '', el('h3', '', title), ...body);

function logRound(round, i, total) {
  const items = [step(`Tested ${i === 0 ? 'the original' : `rewrite ${i}`}`, el('p', '',
    round.correct === total ? `All ${total} took it right.` : `${round.correct} of ${total} took it right. Wrong: ${names(round.results)}.`))];
  const d = round.decision;
  if (!d) return items;
  for (const r of d.rejected ?? []) {
    items.push(step('Fact check stopped a draft', el('p', '', curly(`Reason: ${r.problems.join('; ')}.`))));
  }
  if (d.action === 'rewrite') {
    items.push(step(`Wrote rewrite ${i + 1}`, el('p', '', curly(d.strategy)), el('p', 'label-line', labelText(d.text))));
  }
  return items;
}

function renderLog(run) {
  const total = run.rounds[0].results.length;
  const items = run.rounds.flatMap((r, i) => logRound(r, i, total));
  const last = run.rounds.at(-1);
  if (run.planMatched === false) items.unshift(step('Read the dose', el('p', '', 'Gemini read a different dosing plan from this label. A person corrected it before the test.')));
  if (run.outcome === 'needs_human') items.push(step('Stopped to ask a person', el('p', '', curly(last.decision.question)), run.live ? el('p', '', 'Put the answer into the label below, then test it again.') : null));
  if (run.outcome === 'passed') items.push(step('Stopped', el('p', '', run.rounds.length === 1 ? 'The original label already works for all six.' : 'All six took it right, so there is nothing left to fix.')));
  if (run.outcome === 'gave_up') items.push(step('Stopped after four rounds', el('p', '', `${versionName(run.best - 1)} did best, with ${run.rounds[run.best - 1].correct} of ${total}. A person has to finish this label.`)));
  $('log').replaceChildren(...items);
}

// About the version that would be used: the best one so far.
function renderSignoff(run) {
  const items = [];
  const at = (run.best ?? run.rounds.length) - 1;
  const times = at > 0 ? run.rounds[at - 1].decision.newTimes ?? [] : [];
  if (run.outcome === 'needs_human') items.push(`The agent needs an answer: ${run.rounds.at(-1).decision.question}`);
  if (times.length) items.push(`${versionName(at)} adds a time of day (${times.join(', ')}) that the original does not give. A pharmacist has to confirm it.`);
  const every = run.label.match(/every \d+ hours?/i)?.[0].toLowerCase();
  if (at > 0 && every && !run.rounds[at].text.toLowerCase().includes(every)) items.push(`The original says ${every}. ${versionName(at)} does not, so the time between doses can be longer or shorter. A pharmacist has to decide if that is safe.`);
  for (const r of run.rounds[at].results) if (r.question) items.push(`“${r.name}” asks: ${r.question}`);
  items.push('A pharmacist or doctor has to approve any label that a patient will use.');
  $('signoff').replaceChildren(...items.map((t) => el('li', '', curly(t))));
}

// ---------------------------------------------------------------- recorded runs

let recording = null;

// ?run=0&version=2&hour=40 opens the page at one exact moment, for screenshots and links.
const query = new URLSearchParams(location.search);
const asked = (key, max) => {
  const n = Number(query.get(key) ?? NaN);
  return Number.isInteger(n) && n >= 0 && n <= max ? n : null;
};

function showRecorded(i, moment = null) {
  const run = recording.runs[i];
  const real = recording.source === 'gemini-api';
  $('placeholder').hidden = real;
  $('source').textContent = real
    ? `Recorded with ${recording.model}, ${niceDate(recording.recordedAt)}${recording.take > 1 ? `, take ${recording.take}` : ''}`
    : 'Placeholder run, not made by Gemini';
  stage.load(run, moment);
  renderLog(run);
  renderSignoff(run);
}

async function loadRecording() {
  try {
    const r = await fetch('/data/recordings.json');
    if (!r.ok) throw new Error();
    recording = await r.json();
    recording.runs.forEach((run, i) => {
      const o = el('option', '', run.label.replace(/\n/g, ' '));
      o.value = String(i);
      $('runs').append(o);
    });
    const first = asked('run', recording.runs.length - 1) ?? 0;
    $('runs').value = String(first);
    const hour = asked('hour', 72);
    showRecorded(first, hour === null ? null : { hour, version: asked('version', recording.runs[first].rounds.length - 1) ?? 0 });
  } catch {
    $('verdict').textContent = 'The recorded run did not load. Reload the page to try again.';
  }
}
$('runs').addEventListener('change', (e) => (e.target.value === 'live' ? showLive() : showRecorded(Number(e.target.value))));

// A finished live run stays in the list until the page is closed.
let live = null;
function showLive() {
  $('placeholder').hidden = !STAND_IN;
  $('source').textContent = 'Live run';
  stage.load({ ...live, live: false });
  renderLog(live);
  renderSignoff(live);
}
function addLiveOption(text) {
  $('runs').querySelector('[value="live"]')?.remove();
  const o = el('option', '', text.replace(/\n/g, ' '));
  o.value = 'live';
  $('runs').prepend(o);
  o.selected = true;
}

// ---------------------------------------------------------------- live test

const say = (text) => { $('formStatus').textContent = text; };
let confirmed = null; // the label text the plan was read from

async function api(action, data) {
  let r;
  try {
    r = await fetch('/api/dosetown', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...data }),
    });
  } catch {
    throw new Error('No connection to the server. Check your internet connection and try again.');
  }
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error || `The server did not answer (${r.status}). Try again in a minute.`);
  return out;
}

function onSubmit(form, work) {
  $(form).addEventListener('submit', async (event) => {
    event.preventDefault();
    const buttons = document.querySelectorAll('form button, #runs');
    buttons.forEach((b) => { b.disabled = true; });
    try { await work(); } catch (e) { say(e.message); }
    buttons.forEach((b) => { b.disabled = false; });
  });
}

onSubmit('labelForm', async () => {
  $('planForm').hidden = true;
  say('Reading the label.');
  const text = $('label').value;
  const { plan } = await api('plan', { text });
  confirmed = { text, drug: plan.drug };
  $('pills').value = plan.pillsPerDose;
  $('times').value = plan.dosesPerDay;
  $('days').value = plan.days ?? '';
  $('planForm').hidden = false;
  say('');
  $('planTitle').focus();
});
$('label').addEventListener('input', () => { $('planForm').hidden = true; }); // a changed label needs a new plan

onSubmit('planForm', async () => {
  const plan = {
    drug: confirmed.drug,
    pillsPerDose: Number($('pills').value),
    dosesPerDay: Number($('times').value),
    days: $('days').value ? Number($('days').value) : null,
  };
  const run = { label: confirmed.text, plan, rounds: [], live: true, outcome: null };
  const seen = [];
  const out = await runLoop({
    original: confirmed.text, plan, call: api,
    onStep: (s) => {
      if (s.type === 'testing') say(`${versionName(s.n - 1)}: six dummies are living by this label.`);
      if (s.type === 'tested') {
        seen.push(s.round);
        if (seen.length === 1) {
          run.rounds = [s.round];
          $('placeholder').hidden = !STAND_IN;
          addLiveOption(confirmed.text);
          $('source').textContent = 'Live run';
          stage.load(run);
          $('verdict').focus({ preventScroll: true });
          $('title').scrollIntoView({ block: 'start' });
        } else stage.add(s.round);
        renderLog({ ...run, rounds: seen });
        renderSignoff({ ...run, rounds: seen });
      }
      if (s.type === 'deciding') { say('The agent is choosing a fix.'); $('source').textContent = 'Live run: the agent is choosing a fix'; }
      if (s.type === 'decided') { $('source').textContent = 'Live run: testing the new label'; renderLog({ ...run, rounds: seen }); }
    },
  }).catch((e) => {
    if (seen.length) $('source').textContent = `Live run stopped. ${e.message}`;
    throw e;
  });
  Object.assign(run, { outcome: out.outcome, best: out.best });
  live = run;
  $('source').textContent = 'Live run, finished';
  say('The test is finished. The result is at the top of the page.');
  renderLog(run);
  renderSignoff(run);
});

$('tryLive').hidden = !LIVE;
$('tryOff').hidden = LIVE;
loadRecording().finally(() => document.body.classList.remove('loading'));

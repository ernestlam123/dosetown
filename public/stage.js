// The building: six rooms, one clock, 72 hours.
import { $, el, icon, labelText, plural, versionName } from './dom.js';
import { passed } from './loop.js';

const HOURS = 72;
const SPEED = 4; // simulated hours per second
const PAUSE_BETWEEN = 2200; // ms on the final state before the next version starts
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const pct = (hours) => `${(hours / HOURS) * 100}%`;
const pad = (n) => String(n).padStart(2, '0');
const clockText = (t) => (t >= HOURS ? 'Day 3, 24:00' : `Day ${Math.floor(t / 24) + 1}, ${pad(Math.floor(t % 24))}:00`);
const inside = (spans, hour) => spans.some(([from, to]) => hour >= from && hour < to);

// Sky colours through the day. The background is the clock.
const SKY = [[0, '102354'], [5, '1f3a7d'], [6.5, 'c98a8f'], [8, 'bfe3f5'], [11, '8fd0f5'], [16, '8fd0f5'], [18, 'f5b877'], [19.5, '8a5a8c'], [21, '22357a'], [24, '102354']];
const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
function sky(hour) {
  const i = Math.max(1, SKY.findIndex(([h]) => h >= hour));
  const [[h0, c0], [h1, c1]] = [SKY[i - 1], SKY[i]];
  const k = (hour - h0) / (h1 - h0);
  const [a, b] = [rgb(c0), rgb(c1)];
  return `rgb(${a.map((x, j) => Math.round(x + (b[j] - x) * k)).join(' ')})`;
}

const POSTER = { vocabulary: 'ABC', symbols: '123', memory: '. . .' };
const ISSUE = {
  big_dose: (e) => `${plural(e.pills, 'pill')} at once`,
  too_close: (e) => `${plural(e.pills, 'pill')} too soon`,
  too_many: (e) => `${plural(e.pills, 'extra pill')}`,
};

export function createStage() {
  let run = null; // { label, plan, rounds, live }
  let current = 0;
  let time = 0;
  let playing = false;
  let follow = true; // keep moving to newer versions until the person takes over
  let last = 0;
  let timer = 0;
  let rooms = [];

  const hourInput = $('hour');
  const playButton = $('play');
  const perDay = () => run.plan.pillsPerDose * run.plan.dosesPerDay;
  const planDays = () => Math.min(3, run.plan.days ?? 3);

  function buildRooms() {
    const template = $('roomTemplate').content.firstElementChild;
    rooms = run.rounds[0].results.map((r) => {
      const node = template.cloneNode(true);
      node.dataset.dummy = r.id;
      node.querySelector('h3').textContent = r.name;
      node.querySelector('.barrier').append(labelText(r.barrier[0].toUpperCase() + r.barrier.slice(1)));
      node.querySelector('.poster text').textContent = POSTER[r.id] ?? '';
      const strip = node.querySelector('.strip');
      for (let d = 0; d < 3; d++) {
        for (const [from, to] of r.sleep) {
          const s = el('span', 'sleep');
          s.style.left = pct(d * 24 + from);
          s.style.width = pct(to - from);
          strip.prepend(s);
        }
        const tally = el('span', 'tally');
        tally.dataset.day = String(d);
        tally.style.left = pct(d * 24);
        strip.append(tally);
      }
      return {
        node, strip, notes: node.querySelector('.notes'), status: node.querySelector('.status'),
        badge: node.querySelector('.badge use'), bubble: node.querySelector('.bubble text'),
        head: strip.querySelector('.playhead'), tallies: [...strip.querySelectorAll('.tally')], doses: node.querySelector('.doses'),
        marks: [],
      };
    });
    $('rooms').replaceChildren(...rooms.map((r) => r.node));
    $('rooms').classList.remove('roomy');
  }

  // All versions of a note share one grid cell, so the building keeps its size when the version changes.
  function addVersion(i) {
    const round = run.rounds[i];
    round.results.forEach((r, k) => {
      if (verdictAt(r, HOURS).text.length > 36) $('rooms').classList.add('roomy'); // leave space for two lines from the start
      rooms[k].notes.append(el('p', 'note', el('span', 'sr-only', 'This dummy sees: '), labelText(r.seen || 'nothing')));
    });
    $('labelCard').append(el('p', '', el('span', 'sr-only', `${versionName(i)} label: `), labelText(round.text)));
    const input = el('input');
    Object.assign(input, { type: 'radio', name: 'version', value: String(i), id: `v${i}` });
    const label = el('label', '', versionName(i));
    label.htmlFor = input.id;
    $('versions').append(input, label);
  }

  function showVersion(i) {
    current = i;
    const { results } = run.rounds[i];
    $(`v${i}`).checked = true;
    [...$('labelCard').children].forEach((p, k) => p.classList.toggle('on', k === i));
    rooms.forEach((room, k) => {
      const r = results[k];
      [...room.notes.children].forEach((n, j) => n.classList.toggle('on', j === i));
      room.marks.forEach((m) => m.node.remove());
      room.marks = r.events.map((e) => {
        const node = el('span', `dose${e.issue ? ' wrong' : ''}`, el('b', '', String(e.pills)));
        node.style.left = pct(e.t + 0.5);
        room.strip.append(node);
        return { ...e, node };
      });
      room.doses.replaceChildren(
        ...r.events.map((e) => el('li', '', `${clockText(e.t)}: took ${plural(e.pills, 'pill')}${e.issue ? `. Mistake: ${ISSUE[e.issue](e)}` : ''}.`)),
        ...r.missed.map((m) => el('li', '', `Day ${m.t / 24}: ${plural(m.pills, 'pill')} short.`)),
      );
    });
    draw(true);
  }

  // What can be said about one room at time t. Only the past counts.
  function verdictAt(r, t) {
    const past = [...r.events.filter((e) => e.issue && e.t <= t), ...r.missed.filter((m) => m.t <= t)].sort((a, b) => a.t - b.t);
    if (t >= HOURS) {
      if (!passed(r)) return { state: 'bad', text: r.failures.map((f) => f.message).join('. ') };
      return r.question ? { state: 'ask', text: 'Right doses, but has a question' } : { state: 'ok', text: 'Right doses at the right times' };
    }
    if (past.length) {
      const p = past.at(-1);
      return { state: 'bad', text: p.issue ? `${clockText(p.t)}: ${ISSUE[p.issue](p)}` : `Day ${p.t / 24}: ${plural(p.pills, 'pill')} short` };
    }
    const taken = r.events.filter((e) => e.t <= t).at(-1);
    return { state: 'wait', text: taken ? `${clockText(taken.t)}: took ${plural(taken.pills, 'pill')}` : 'No dose yet' };
  }

  let drawnHour = -1;
  function draw(force = false) {
    const t = Math.min(time, HOURS);
    const hour = t >= HOURS ? 24 : t % 24;
    $('town').style.setProperty('--sky', sky(hour));
    const day = hour >= 6 && hour < 18;
    const x = day ? (hour - 6) / 12 : ((hour + 6) % 24) / 12;
    const orb = $('orb');
    orb.classList.toggle('moon', !day);
    orb.style.left = `${4 + x * 92}%`;
    orb.style.top = `${10 + 22 * (2 * x - 1) ** 2}px`;
    for (const room of rooms) room.head.style.left = pct(t);

    const whole = Math.floor(t);
    if (whole === drawnHour && !force) return;
    drawnHour = whole;
    hourInput.value = String(whole);
    hourInput.setAttribute('aria-valuetext', clockText(whole));
    $('clock').textContent = clockText(whole);

    let good = 0;
    run.rounds[current].results.forEach((r, k) => {
      const room = rooms[k];
      const v = verdictAt(r, whole);
      if (v.state !== 'bad') good++;
      const now = whole >= HOURS ? 23.9 : whole % 24;
      const dose = room.marks.find((m) => m.t <= whole && whole < m.t + 2);
      const cls = room.node.classList;
      cls.toggle('taking', Boolean(dose) && whole < HOURS);
      cls.toggle('wrong-dose', Boolean(dose?.issue));
      if (dose) room.bubble.textContent = String(dose.pills);
      const awake = Boolean(dose) && whole < HOURS;
      cls.toggle('asleep', !awake && inside(r.sleep, now));
      cls.toggle('away', !awake && inside(r.away ?? [], now));
      for (const s of ['ok', 'bad', 'ask', 'wait']) cls.toggle(s, v.state === s);
      room.badge.setAttribute('href', `#i-${v.state}`);
      room.status.textContent = v.text;
      room.marks.forEach((m) => m.node.classList.toggle('on', m.t <= whole));
      room.tallies.forEach((tally, d) => {
        const want = d < planDays() ? perDay() : 0;
        const got = Math.round(100 * r.events.filter((e) => Math.floor(e.t / 24) === d).reduce((a, e) => a + e.pills, 0)) / 100;
        const over = whole >= (d + 1) * 24;
        tally.textContent = over && (want || got) ? `${got} of ${want}` : '';
        tally.classList.toggle('off', got !== want);
      });
    });
    const n = rooms.length;
    $('verdict').textContent = whole >= HOURS ? `${good} of ${n} took it right` : `${good} of ${n} on track so far`;
  }

  function setPlayButton() {
    const label = playing ? 'Pause' : time >= HOURS ? 'Replay' : 'Play';
    playButton.replaceChildren(icon(playing ? 'pause' : 'play'), el('span', '', label));
  }

  // A live run shows every version. A recording goes straight from the original to the best one.
  const nextVersion = () => {
    const next = run.live ? current + 1 : (run.best ?? run.rounds.length) - 1;
    return next > current && next < run.rounds.length ? next : null;
  };

  function ended() {
    playing = false;
    setPlayButton();
    const { results, correct } = run.rounds[current];
    $('announce').textContent = `${versionName(current)}: ${correct} of ${results.length} dummies took it right.`;
    // With reduced motion a recording stays on the original until the person picks another version.
    if (follow && nextVersion() !== null && (run.live || !calm.matches)) {
      timer = setTimeout(() => { if (follow) { showVersion(nextVersion()); play(); } }, PAUSE_BETWEEN);
    }
  }

  function frame(now) {
    if (!playing) return;
    time = Math.min(HOURS, time + ((now - last) / 1000) * SPEED * (run.live ? 2 : 1));
    last = now;
    draw();
    if (time >= HOURS) ended(); else requestAnimationFrame(frame);
  }

  function play() {
    clearTimeout(timer);
    if (time >= HOURS) time = 0;
    if (calm.matches && follow) { time = HOURS; draw(true); ended(); return; } // no motion unless asked for
    playing = true;
    last = performance.now();
    setPlayButton();
    draw(true);
    requestAnimationFrame(frame);
  }
  function pause() { playing = false; clearTimeout(timer); setPlayButton(); }
  function takeOver() { follow = false; clearTimeout(timer); }

  playButton.addEventListener('click', () => {
    if (!run) return;
    takeOver();
    if (playing) pause(); else play();
  });
  hourInput.addEventListener('input', () => {
    if (!run) return;
    takeOver(); pause();
    time = Number(hourInput.value);
    draw(true);
    setPlayButton();
  });
  $('versions').addEventListener('change', (e) => {
    takeOver();
    const wasPlaying = playing;
    showVersion(Number(e.target.value));
    const { results, correct } = run.rounds[current];
    if (!wasPlaying) $('announce').textContent = `${versionName(current)}: ${correct} of ${results.length} dummies took it right.`;
  });
  document.addEventListener('visibilitychange', () => { last = performance.now(); });

  return {
    // Plays from the start, or stands still at a given { version, hour }.
    load(next, moment = null) {
      pause();
      run = next;
      follow = !moment;
      time = moment ? moment.hour : 0;
      drawnHour = -1;
      $('labelCard').replaceChildren();
      $('versions').querySelectorAll('input, label').forEach((n) => n.remove());
      buildRooms();
      run.rounds.forEach((_, i) => addVersion(i));
      showVersion(moment?.version ?? 0);
      if (follow) play(); else setPlayButton();
    },
    // A live run adds versions while the building is already playing.
    add(round) {
      run.rounds.push(round);
      addVersion(run.rounds.length - 1);
      if (follow && !playing && time >= HOURS) { clearTimeout(timer); showVersion(run.rounds.length - 1); play(); }
    },
  };
}

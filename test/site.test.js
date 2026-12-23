import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const at = (p) => new URL(`../${p}`, import.meta.url);
const read = (p) => readFileSync(at(p), 'utf8');
const files = readdirSync(at('public'));

test('the security policy allows nothing inline and nothing from other sites', () => {
  const headers = Object.fromEntries(JSON.parse(read('vercel.json')).headers[0].headers.map((h) => [h.key, h.value]));
  assert.doesNotMatch(headers['Content-Security-Policy'], /unsafe|\*|https?:|data:/);
  for (const k of ['Strict-Transport-Security', 'X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Permissions-Policy']) assert.ok(headers[k], k);
  for (const f of files.filter((x) => x.endsWith('.html'))) {
    assert.doesNotMatch(read(`public/${f}`), /<script(?![^>]*\bsrc=)|<style|\son\w+="|\sstyle="/i, f);
  }
});

test('page scripts never turn text into markup or store anything in the browser', () => {
  for (const f of files.filter((x) => x.endsWith('.js'))) {
    assert.doesNotMatch(read(`public/${f}`), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|localStorage|sessionStorage|document\.cookie/, f);
  }
});

test('every page says that this is an educational prototype', () => {
  for (const f of ['index.html', 'how-real.html', 'privacy.html']) {
    const html = read(`public/${f}`);
    assert.match(html, /educational prototype/i, f);
    assert.match(html, /not (?:been )?clinically validated/i, f);
  }
});

test('placeholder data says that it is placeholder data', () => {
  const rec = JSON.parse(read('public/data/recordings.json'));
  assert.ok(['gemini-api', 'stand-in'].includes(rec.source));
  assert.ok(rec.runs.length >= 1 && rec.runs.every((r) => r.rounds[0].results.length === 6));
  assert.match(read('public/index.html'), /id="placeholder"/);
  assert.match(read('public/app.js'), /\$\('placeholder'\)\.hidden = real/);
});

test('the public site has live tests off, and its privacy page says so', () => {
  assert.match(read('public/settings.js'), /^export const LIVE = false;$/m);
  assert.match(read('public/privacy.html'), /This site plays recorded runs/);
});

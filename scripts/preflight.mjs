// Checks to run before sharing the site.
//   npm run preflight                               the files in this folder
//   npm run preflight -- https://your-site.vercel.app   the files and the live site
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { root } from './shared.mjs';

const site = process.argv.slice(2).find((a) => a.startsWith('http'))?.replace(/\/+$/, '');
const count = { ok: 0, todo: 0, warn: 0 };
const ok = (text) => { count.ok++; console.log(`  ok    ${text}`); };
const todo = (text) => { count.todo++; console.log(`  TODO  ${text}`); };
const warn = (text) => { count.warn++; console.log(`  check ${text}`); };
const test = (pass, good, bad) => (pass ? ok(good) : todo(bad ?? good));
const read = (p) => readFileSync(join(root, p), 'utf8');
const json = (p) => { try { return JSON.parse(read(p)); } catch { return {}; } };

const SKIP = new Set(['node_modules', '.git', '.vercel', '.cache']);
const walk = (dir) => readdirSync(dir).flatMap((n) => {
  if (SKIP.has(n)) return [];
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const files = walk(root).map((p) => relative(root, p).replaceAll('\\', '/'));
const texts = files.filter((f) => /\.(m?js|json|html|css|md|txt|svg|example)$/.test(f));
const pages = files.filter((f) => /^public\/.*\.html$/.test(f));

console.log('\nReal data');
const rec = json('public/data/recordings.json');
test(rec.source === 'gemini-api', `the recorded runs come from ${rec.model}`, 'public/data/recordings.json is placeholder data. Run: npm run record');
const val = json('public/data/validation.json');
test(val.status === 'done' && val.source === 'gemini-api', `the study comparison ran with ${val.model}`, 'the study comparison has not run. Run: npm run validate');

console.log('\nPlaceholders');
const marks = texts.filter((f) => !f.startsWith('scripts/')).flatMap((f) => read(f).split('\n').flatMap((l, i) => (l.includes('YOUR-GITHUB') ? [`${f}:${i + 1}`] : [])));
test(!marks.length, 'no placeholder links', `replace YOUR-GITHUB with your GitHub name in ${marks.join(', ')}`);

console.log('\nSecrets');
const KEY = /AIza[\w-]{35}|\bAQ\.[\w-]{30,}|\bsk-[\w-]{20,}|\bgh[pousr]_\w{30,}/;
const own = existsSync(join(root, '.env')) ? read('.env').match(/^GEMINI_API_KEY=\s*["']?([^\s"']+)/m)?.[1] : null;
const leaks = files.filter((f) => f !== '.env' && ![".woff2", ".png"].includes(extname(f)))
  .filter((f) => { const t = read(f); return KEY.test(t) || (own && t.includes(own)); });
test(!leaks.length, 'no key in any file', `a key is written in ${leaks.join(', ')}. Remove it and create a new key.`);
try {
  const tracked = execFileSync('git', ['ls-files', '.env'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  test(!tracked.trim(), '.env is not in git', '.env is in git. Remove it with: git rm --cached .env  and create a new key.');
} catch { warn('this folder is not a git repository yet, so git was not checked'); }

console.log('\nPages and links');
const external = new Set();
for (const page of pages) {
  const html = read(page);
  const wrong = [];
  if (/<script(?![^>]*\bsrc=)/i.test(html) || /<style/i.test(html) || /\son\w+="/i.test(html) || /\sstyle="/i.test(html)) wrong.push('has inline code that the security policy blocks');
  if (!/<html lang="en">/.test(html) || !/<title>[^<]+<\/title>/.test(html) || !/name="viewport"/.test(html)) wrong.push('misses a title, language or viewport');
  for (const [, url] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    if (/^https?:/.test(url)) { external.add(url); continue; }
    const [path, id] = url.split('#');
    const file = !path ? page : path === '/' ? 'public/index.html' : `public${path}${extname(path) ? '' : '.html'}`;
    if (!files.includes(file)) wrong.push(`broken link ${url}`);
    else if (id && file.endsWith('.html') && !read(file).includes(`id="${id}"`)) wrong.push(`broken anchor ${url}`);
  }
  test(!wrong.length, page, `${page}: ${wrong.join('; ')}`);
}
for (const url of external) {
  if (url.includes('YOUR-GITHUB')) continue;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': 'Mozilla/5.0 (link check)' } });
    if (r.ok) ok(url); else warn(`${url} answered ${r.status}. Open it in a browser.`);
  } catch { warn(`${url} did not answer. Open it in a browser.`); }
}

if (site) {
  console.log(`\nLive site ${site}`);
  const get = (path, options = {}) => fetch(site + path, { redirect: 'manual', signal: AbortSignal.timeout(60_000), ...options });
  try {
    const home = await get('/');
    test(home.status === 200, 'the home page loads', `the home page answers ${home.status}. If it asks for a login, turn off Deployment Protection in Vercel.`);
    const want = JSON.parse(read('vercel.json')).headers[0].headers;
    for (const h of want) test(home.headers.get(h.key) === h.value, `header ${h.key}`, `header ${h.key} is missing or different`);
    const live = [await home.text()];
    for (const f of files.filter((x) => /^public\/.*\.(html|js|css|json|svg|woff2|txt)$/.test(x) && x !== 'public/404.html')) {
      const path = `/${f.slice(7).replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, '')}`;
      const r = await get(path);
      if (r.status !== 200) todo(`${path} answers ${r.status}`);
      if (!f.endsWith('.woff2')) live.push(await r.text());
    }
    test(!live.some((t) => KEY.test(t) || (own && t.includes(own))), 'no key in anything the site sends');
    for (const p of ['/.env', '/package.json', '/lib/engine.js', '/scripts/record.mjs', '/.git/config']) {
      const { status } = await get(p);
      test(status === 404, `${p} is not public`, `${p} answers ${status}, but it must not be public`);
    }
    test((await get('/no-such-page')).status === 404, 'a wrong address gives a 404 page');
    const post = (headers) => get('/api/dosetown', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ action: 'plan', text: 'Take two tablets by mouth twice daily.' }) });
    test((await get('/api/dosetown')).status === 405, 'the function refuses GET');
    test((await post({ Origin: 'https://example.com' })).status === 403, 'the function refuses other websites');
    const r = await post({ Origin: site });
    const body = await r.json().catch(() => ({}));
    if (!/LIVE = true/.test(read('public/settings.js'))) test(r.status === 503, 'live tests are off, so the site cannot spend anything', `live tests should be off, but the function answers ${r.status}`);
    else test(r.status === 200 && body.plan?.pillsPerDose === 2, 'the function reads a label with Gemini', `the function answers ${r.status}: ${body.error ?? 'no plan'}. Check GEMINI_API_KEY in Vercel and redeploy.`);
  } catch (e) { todo(`the live site did not answer (${e.message})`); }
}

console.log(`\n${count.ok} ok, ${count.todo} to do, ${count.warn} to check by hand.${site ? '' : ' Add the address of the live site to check that too.'}`);
process.exit(count.todo ? 1 : 0);

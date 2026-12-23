// Takes the 3:2 screenshots for the Devpost image gallery with the Chrome or Edge on this computer.
//   npm run gallery         after npm run record; refuses to photograph placeholder data
//   npm run gallery:fake    to try the script itself
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './dev.mjs';
import { fake, root } from './shared.mjs';

const json = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));
const rec = json('public/data/recordings.json');
if (rec.source !== 'gemini-api' && !fake) {
  console.error('The recorded runs are placeholder data, so there is nothing real to photograph yet. Run: npm run record');
  process.exit(1);
}

const P = process.env;
const browsers = [
  P.CHROME_PATH,
  ...[P.PROGRAMFILES, P['PROGRAMFILES(X86)'], P.LOCALAPPDATA].filter(Boolean).flatMap((d) => [join(d, 'Google/Chrome/Application/chrome.exe'), join(d, 'Microsoft/Edge/Application/msedge.exe')]),
  ...['/Applications', join(homedir(), 'Applications')].flatMap((d) => [`${d}/Google Chrome.app/Contents/MacOS/Google Chrome`, `${d}/Microsoft Edge.app/Contents/MacOS/Microsoft Edge`]),
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
].filter(Boolean);
const browser = browsers.find((p) => existsSync(p));
if (!browser) {
  console.error('Chrome or Edge was not found. Set CHROME_PATH in your terminal to the program file and try again.');
  process.exit(1);
}

const last = rec.runs[0].rounds.length - 1;
const shots = [
  ['06-original', '/?run=0&version=0&hour=72'],
  ...(last > 0 ? [['07-rewrite', `/?run=0&version=${last}&hour=72`]] : []),
  ['08-agent-log', '/?run=0&version=0&hour=72', '#h-agent'],
  ...(json('public/data/validation.json').status === 'done' ? [['09-how-real', '/how-real']] : []),
];

const PORT = 4173;
const server = await startServer({ fake: true, port: PORT }); // only shows the recorded files; no model is called
const profile = mkdtempSync(join(tmpdir(), 'dosetown-'));
const chrome = spawn(browser, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', '--force-prefers-reduced-motion',
  ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((done, fail) => {
  let text = '';
  chrome.stderr.on('data', (d) => { text += d; const m = text.match(/ws:\/\/\S+/); if (m) done(m[0]); });
  chrome.on('exit', () => fail(new Error('The browser closed before it was ready.')));
  setTimeout(() => fail(new Error('The browser did not start in time.')), 20_000).unref();
});

const ws = new WebSocket(wsUrl);
await new Promise((done, fail) => { ws.onopen = done; ws.onerror = () => fail(new Error('No connection to the browser.')); });
let id = 0;
const waiting = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (waiting.has(d.id)) { waiting.get(d.id)(d.result ?? {}); waiting.delete(d.id); } };
const send = (method, params = {}, sessionId) => new Promise((done) => { waiting.set(++id, done); ws.send(JSON.stringify({ id, method, params, sessionId })); });

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const run = (expression) => send('Runtime.evaluate', { expression, awaitPromise: true }, sessionId);
await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1000, deviceScaleFactor: 1.6, mobile: false }, sessionId);

mkdirSync(join(root, 'gallery'), { recursive: true });
for (const [name, path, scrollTo] of shots) {
  await send('Page.navigate', { url: `http://localhost:${PORT}${path}` }, sessionId);
  await run('new Promise((done) => { const t = setInterval(() => { if (document.readyState === "complete" && document.body && !document.body.classList.contains("loading")) { clearInterval(t); document.fonts.ready.then(() => setTimeout(done, 200)); } }, 50); })');
  if (scrollTo) await run(`window.scrollTo(0, document.querySelector(${JSON.stringify(scrollTo)}).getBoundingClientRect().top + scrollY - 48); new Promise((d) => setTimeout(d, 200))`);
  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  const file = `${fake ? 'PLACEHOLDER-' : ''}${name}.png`;
  writeFileSync(join(root, 'gallery', file), Buffer.from(data, 'base64'));
  console.log(`gallery/${file}`);
}
ws.close();
chrome.kill();
server.close();
setTimeout(() => { try { rmSync(profile, { recursive: true, force: true }); } catch { /* the browser still holds it */ } process.exit(0); }, 500);

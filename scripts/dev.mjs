// Local server that behaves like Vercel for this project: same headers, same clean URLs, same function.
//   npm run dev        real Gemini, needs GEMINI_API_KEY in .env
//   npm run dev:fake   scripted stand-in, no key and no cost
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fakeFetch } from './fake-gemini.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
  '.png': 'image/png', '.txt': 'text/plain; charset=utf-8',
};

// live: turns the live test on, as on your own computer. The public site keeps it off.
export async function startServer({ fake = false, live = false, port = 3000 } = {}) {
  if (live) process.env.DOSETOWN_LIVE = 'on';
  if (fake) { process.env.GEMINI_API_KEY = 'fake'; globalThis.fetch = fakeFetch; }
  const { default: handler } = await import('../api/dosetown.js');
  const { headers } = JSON.parse(await readFile(join(root, 'vercel.json'), 'utf8'));

  const server = createServer(async (req, res) => {
    for (const h of headers[0].headers) res.setHeader(h.key, h.value);
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);

    if (path === '/api/dosetown') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks).toString();
      Object.defineProperty(req, 'body', { get: () => (raw ? JSON.parse(raw) : undefined) });
      res.status = (code) => { res.statusCode = code; return res; };
      res.json = (obj) => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)); return res; };
      return handler(req, res);
    }

    if (live && path === '/settings.js') { res.writeHead(200, { 'Content-Type': TYPES['.js'] }); return res.end(`export const LIVE = true;\nexport const STAND_IN = ${fake};\n`); }
    if (path.endsWith('.html')) { res.writeHead(308, { Location: path.replace(/(?:index)?\.html$/, '') || '/' }); return res.end(); }
    const safe = normalize(path).replace(/^([/\\])+/, '');
    const names = path === '/' ? ['index.html'] : extname(safe) ? [safe] : [`${safe}.html`];
    for (const name of [...names, '404.html']) {
      if (name.includes('..')) continue;
      try {
        const file = await readFile(join(root, 'public', name));
        res.writeHead(name === '404.html' ? 404 : 200, { 'Content-Type': TYPES[extname(name)] ?? 'application/octet-stream' });
        return res.end(file);
      } catch { /* try the next name */ }
    }
    res.writeHead(404); res.end('Not found');
  });
  await new Promise((done) => server.listen(port, '127.0.0.1', done));
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try { process.loadEnvFile(join(root, '.env')); } catch { /* no .env file */ }
  const fake = process.argv.includes('--fake');
  if (!fake && !process.env.GEMINI_API_KEY) {
    console.error('GEMINI_API_KEY is not set. Put it in a file named .env, or run: npm run dev:fake');
    process.exit(1);
  }
  const port = Number(process.env.PORT) || 3000;
  if (!fake) process.env.GEMINI_RPM ||= '12';
  await startServer({ fake, port, live: true });
  console.log(`Dosetown runs at http://localhost:${port} (${fake ? 'scripted stand-in, not Gemini' : 'real Gemini'})`);
}

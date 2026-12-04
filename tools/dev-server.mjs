// Local dev server: serves the static site and runs the api/*.js functions the
// way Vercel does, reading secrets from .env.local (git-ignored).
//   npm run dev   ->  http://localhost:5173

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');
const PORT = Number(process.env.PORT) || 5173;

// Load .env.local without printing it.
const envFile = join(ROOT, '.env.local');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.bin': 'application/octet-stream', '.png': 'image/png',
};

async function runApi(name, url, req, res) {
  const file = join(ROOT, 'api', `${name}.js`);
  if (!existsSync(file)) return false;
  // Re-import when the file changes, so edits show up without a restart.
  const { mtimeMs } = await stat(file);
  const { default: handler } = await import(`${pathToFileURL(file).href}?v=${mtimeMs}`);
  req.query = Object.fromEntries(url.searchParams);
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); return res; };
  await handler(req, res);
  return true;
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    const api = url.pathname.match(/^\/api\/([\w-]+)$/);
    if (api && await runApi(api[1], url, req, res)) return;

    let path = normalize(join(ROOT, decodeURIComponent(url.pathname)));
    if (!path.startsWith(ROOT) || /[\\/](\.env|\.git|node_modules)/.test(path.slice(ROOT.length))) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    if ((await stat(path).catch(() => null))?.isDirectory()) path = join(path, 'index.html');
    const body = await readFile(path);
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch (err) {
    if (err.code === 'ENOENT') { res.writeHead(404).end('Not found'); return; }
    console.error(err);
    if (!res.headersSent) res.writeHead(500).end('Server error');
  }
}).listen(PORT, () => {
  console.log(`Crop Match on http://localhost:${PORT}`);
  console.log(`Pexels photos: ${process.env.PEXELS_API_KEY ? 'on' : 'off (no PEXELS_API_KEY in .env.local)'}`);
});

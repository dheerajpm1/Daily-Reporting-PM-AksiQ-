// Local development server: serves /public and runs the /api functions.
// Usage: copy .env.example to .env, fill it in, then `npm run dev`.
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
if (existsSync(join(root, '.env'))) {
  for (const line of readFileSync(join(root, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png' };
const API = new Set(['auth', 'state', 'act', 'admin']);

export function startServer(port = Number(process.env.PORT) || 3000) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const m = url.pathname.match(/^\/api\/([a-z]+)$/);
    if (m) {
      if (!API.has(m[1])) { res.statusCode = 404; return res.end('Not found'); }
      const mod = await import(pathToFileURL(join(root, 'api', m[1] + '.js')).href);
      return mod.default(req, res);
    }
    const file = normalize(join(root, 'public', url.pathname === '/' ? 'index.html' : url.pathname));
    if (!file.startsWith(join(root, 'public')) || !existsSync(file) || !statSync(file).isFile()) {
      res.statusCode = 404; return res.end('Not found');
    }
    res.setHeader('content-type', types[extname(file)] || 'application/octet-stream');
    res.end(readFileSync(file));
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await startServer();
  console.log(`Daily task report running at http://localhost:${process.env.PORT || 3000}`);
}

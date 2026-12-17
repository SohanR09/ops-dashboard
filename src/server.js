// Local server: JSON API under /api, static page from /public.
// (On Vercel the same API runs as functions in api/ instead; see README.)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi, loadData, sendJson } from './api.js';

export { loadData, parseFilters } from './api.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUBLIC_DIR = path.join(root, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

export function createServer(data = loadData()) {
  const api = createApi(data);

  return http.createServer(async (req, res) => {
    const notFound = () => { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found'); };
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'Only GET is supported' });

      const m = url.pathname.match(/^\/api\/([a-z]+)\/?$/);
      if (url.pathname.startsWith('/api/')) {
        const { status, body } = api(m?.[1], url.searchParams);
        return sendJson(res, status, body);
      }

      const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const file = path.resolve(PUBLIC_DIR, rel);
      if (!file.startsWith(PUBLIC_DIR + path.sep)) return notFound();
      const content = await readFile(file).catch(() => null);
      if (!content) return notFound();
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(content);
    } catch {
      // e.g. a malformed URL such as /%E0: answer instead of crashing the server
      if (!res.headersSent) notFound();
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3000);
  const data = loadData();
  createServer(data).listen(port, () => {
    console.log(`Service health dashboard: http://localhost:${port}`);
    console.log(`Loaded ${data.rows.length} rows for ${data.services.length} services (${data.range.from} to ${data.range.to}); ${data.issues.length} data issues handled.`);
  });
}

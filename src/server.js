// Zero-dependency HTTP server: JSON API under /api, static page from /public.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanUsage, isValidDate } from './clean.js';
import { filterRows, summarize, RULES } from './metrics.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUBLIC_DIR = path.join(root, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

export function loadData(file = process.env.DATA_FILE ?? path.join(root, 'data', 'service-usage.json')) {
  return cleanUsage(JSON.parse(readFileSync(file, 'utf8')));
}

class BadRequest extends Error {}

/** Parse and validate ?service=a,b&from=YYYY-MM-DD&to=YYYY-MM-DD&q=text */
export function parseFilters(params, known) {
  const services = (params.get('service') ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const unknown = services.filter((s) => !known.includes(s));
  if (unknown.length) throw new BadRequest(`Unknown service: ${unknown.join(', ')}`);
  const from = params.get('from') || undefined;
  const to = params.get('to') || undefined;
  for (const [k, v] of [['from', from], ['to', to]]) if (v && !isValidDate(v)) throw new BadRequest(`"${k}" must be a date like 2026-10-01`);
  if (from && to && from > to) throw new BadRequest('"from" is after "to"');
  const q = (params.get('q') ?? '').slice(0, 100);
  return { services, from, to, q };
}

export function createServer(data = loadData()) {
  const meta = { services: data.services, range: data.range, rules: RULES, issueCount: data.issues.length };

  const api = {
    '/api/meta': () => meta,
    '/api/issues': () => ({ issues: data.issues }),
    '/api/usage': (p) => ({ rows: filterRows(data.rows, parseFilters(p, data.services)) }),
    '/api/summary': (p) => {
      const f = parseFilters(p, data.services);
      return { filters: f, ...summarize(filterRows(data.rows, f)) };
    },
  };

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (status, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
      res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
    };

    if (req.method !== 'GET') return send(405, { error: 'Only GET is supported' });

    if (url.pathname.startsWith('/api/')) {
      const handler = api[url.pathname];
      if (!handler) return send(404, { error: 'Not found' });
      try { return send(200, handler(url.searchParams)); }
      catch (e) {
        if (e instanceof BadRequest) return send(400, { error: e.message });
        console.error(e);
        return send(500, { error: 'Internal error' });
      }
    }

    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.resolve(PUBLIC_DIR, rel);
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(404, 'Not found', 'text/plain');
    try {
      send(200, await readFile(file), TYPES[path.extname(file)] ?? 'application/octet-stream');
    } catch {
      send(404, 'Not found', 'text/plain');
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

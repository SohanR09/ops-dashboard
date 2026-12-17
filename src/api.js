// The API, independent of how it is hosted. Used by:
//   - src/server.js  (local: one long-running Node server)
//   - api/*.js       (Vercel: one serverless function per endpoint)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanUsage, isValidDate } from './clean.js';
import { filterRows, summarize, RULES } from './metrics.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export function loadData(file = process.env.DATA_FILE ?? path.join(root, 'data', 'service-usage.json')) {
  return cleanUsage(JSON.parse(readFileSync(file, 'utf8')));
}

export class BadRequest extends Error {}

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

export const ROUTES = ['meta', 'issues', 'usage', 'summary'];

/** Returns handle(route, searchParams) -> { status, body }. */
export function createApi(data) {
  const meta = { services: data.services, range: data.range, rules: RULES, issueCount: data.issues.length };
  const routes = {
    meta: () => meta,
    issues: () => ({ issues: data.issues }),
    usage: (p) => ({ rows: filterRows(data.rows, parseFilters(p, data.services)) }),
    summary: (p) => {
      const f = parseFilters(p, data.services);
      return { filters: f, ...summarize(filterRows(data.rows, f)) };
    },
  };
  return (route, params = new URLSearchParams()) => {
    const fn = routes[route];
    if (!fn) return { status: 404, body: { error: 'Not found' } };
    try {
      return { status: 200, body: fn(params) };
    } catch (e) {
      if (e instanceof BadRequest) return { status: 400, body: { error: e.message } };
      console.error(e);
      return { status: 500, body: { error: 'Internal error' } };
    }
  };
}

export function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

// Vercel function for one route. Data is loaded once per warm instance.
let shared;
export function vercelHandler(route) {
  return (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'Only GET is supported' });
    shared ??= createApi(loadData());
    const params = new URL(req.url ?? '/', 'http://localhost').searchParams;
    const { status, body } = shared(route, params);
    sendJson(res, status, body);
  };
}

// Checks the Vercel setup without Vercel: each api/*.js function is called
// with a minimal request/response, the way Vercel's Node runtime calls it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { ROUTES } from '../src/api.js';

function call(handler, url, method = 'GET') {
  const res = { statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = b; } };
  handler({ method, url }, res);
  return { status: res.statusCode, type: res.headers['content-type'], json: JSON.parse(res.body) };
}

test('there is a Vercel function for every API route the page uses', () => {
  const page = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const used = [...page.matchAll(/\/api\/([a-z]+)/g)].map((m) => m[1]);
  for (const r of new Set([...used, ...ROUTES])) assert.ok(existsSync(new URL(`../api/${r}.js`, import.meta.url)), `api/${r}.js missing`);
});

test('functions answer like the local server', async () => {
  const summary = (await import('../api/summary.js')).default;
  const ok = call(summary, '/api/summary?service=search&from=2026-10-10');
  assert.equal(ok.status, 200);
  assert.match(ok.type, /application\/json/);
  assert.deepEqual(ok.json.services.map((s) => s.service), ['search']);
  assert.equal(ok.json.alerts[0].service, 'search');

  assert.deepEqual(call(summary, '/api/summary?service=nope').json, { error: 'Unknown service: nope' });
  assert.equal(call(summary, '/api/summary', 'POST').status, 405);

  const meta = (await import('../api/meta.js')).default;
  assert.equal(call(meta, '/api/meta').json.services.length, 8);
  const issues = (await import('../api/issues.js')).default;
  assert.equal(call(issues, '/api/issues').json.issues.length, 7);
  const usage = (await import('../api/usage.js')).default;
  assert.equal(call(usage, '/api/usage?service=payments-api').json.rows.length, 30);
});

test('vercel.json serves public/ and ships the data file with the functions', () => {
  const cfg = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(cfg.outputDirectory, 'public');
  assert.ok(existsSync(new URL('../public/index.html', import.meta.url)));
  assert.match(cfg.functions['api/*.js'].includeFiles, /^data\//);
});

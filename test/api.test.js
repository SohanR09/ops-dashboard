import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';

let server, base;
before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const get = async (p) => { const r = await fetch(base + p); return { status: r.status, type: r.headers.get('content-type'), body: r.headers.get('content-type').includes('json') ? await r.json() : await r.text() }; };

test('GET /api/meta lists the eight clean service names', async () => {
  const { status, body } = await get('/api/meta');
  assert.equal(status, 200);
  assert.equal(body.services.length, 8);
  assert.ok(!body.services.includes('Payments-API'));
});

test('GET /api/summary filters by service and date', async () => {
  const { status, body } = await get('/api/summary?service=search,ledger&from=2026-10-10&to=2026-10-30');
  assert.equal(status, 200);
  assert.deepEqual(body.services.map((s) => s.service).sort(), ['ledger', 'search']);
  assert.equal(body.range.from, '2026-10-10');
  assert.equal(body.alerts[0].service, 'search');
});

test('GET /api/usage returns cleaned rows', async () => {
  const { body } = await get('/api/usage?service=payments-api');
  assert.equal(body.rows.length, 30); // duplicate dropped, Payments-API conflict excluded
});

test('bad input gets a 400 with a readable message', async () => {
  assert.deepEqual(await get('/api/summary?service=nope').then((r) => [r.status, r.body.error]), [400, 'Unknown service: nope']);
  assert.equal((await get('/api/summary?from=10/01/2026')).status, 400);
  assert.equal((await get('/api/summary?from=2026-10-20&to=2026-10-01')).status, 400);
});

test('serves the page, and not files outside public/', async () => {
  const page = await get('/');
  assert.equal(page.status, 200);
  assert.match(page.body, /Service health/);
  assert.equal((await get('/..%2Fsrc%2Fserver.js')).status, 404);
  assert.equal((await get('/api/nope')).status, 404);
});

test('a malformed URL gets a 404 instead of crashing the server', async () => {
  assert.equal((await get('/%E0')).status, 404);
  assert.equal((await get('/api/meta')).status, 200); // still up
});

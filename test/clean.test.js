import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanUsage } from '../src/clean.js';

const row = (o = {}) => ({ date: '2026-10-01', service: 'auth-api', region: 'ap-south-1', requests: 1000, errors: 10, p95_ms: 90, cost_usd: 5, ...o });
const types = (issues) => issues.map((i) => i.type);

test('rejects input that is not an array', () => {
  assert.throws(() => cleanUsage({}), /JSON array/);
});

test('drops an exact duplicate and keeps one copy', () => {
  const { rows, issues } = cleanUsage([row(), row()]);
  assert.equal(rows.length, 1);
  assert.deepEqual(types(issues), ['exact_duplicate']);
});

test('normalises service-name casing', () => {
  const { rows, issues } = cleanUsage([row({ service: '  Auth-API ' })]);
  assert.equal(rows[0].service, 'auth-api');
  assert.deepEqual(types(issues), ['service_name_normalized']);
});

test('a renamed row that clashes with a real row is excluded, the real row is kept', () => {
  const real = row({ service: 'payments-api', requests: 90000 });
  const clash = row({ service: 'Payments-API', requests: 590000 });
  // clash listed first on purpose: the outcome must not depend on file order
  const { rows, issues } = cleanUsage([clash, real]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].requests, 90000);
  assert.deepEqual(types(issues), ['conflicting_row']);
  assert.equal(issues[0].index, 0);
});

test('conflicting row gets a hint when one missing service matches its volume', () => {
  const data = [
    row({ date: '2026-10-01', service: 'web-gateway', requests: 600000 }),
    row({ date: '2026-10-02', service: 'web-gateway', requests: 580000 }),
    row({ date: '2026-10-01', service: 'payments-api', requests: 90000 }),
    row({ date: '2026-10-02', service: 'payments-api', requests: 91000 }),
    row({ date: '2026-10-02', service: 'Payments-API', requests: 590000 }), // ...but web-gateway's 10-02 is present, so no hint
  ];
  let { issues } = cleanUsage(data);
  assert.doesNotMatch(issues.find((i) => i.type === 'conflicting_row').message, /mislabelled/);

  data.splice(1, 1); // now web-gateway has no row on 10-02
  ({ issues } = cleanUsage(data));
  assert.match(issues.find((i) => i.type === 'conflicting_row').message, /mislabelled web-gateway/);
  assert.ok(issues.some((i) => i.type === 'missing_day' && i.service === 'web-gateway' && i.date === '2026-10-02'));
});

test('negative or missing cost becomes null (unknown), never zero or abs()', () => {
  const { rows, issues } = cleanUsage([row({ cost_usd: -130.28 }), row({ date: '2026-10-02', cost_usd: null })]);
  assert.equal(rows[0].cost_usd, null);
  assert.equal(rows[1].cost_usd, null);
  assert.deepEqual(types(issues), ['negative_cost', 'missing_cost']);
});

test('null p95 keeps the row but marks latency unknown', () => {
  const { rows, issues } = cleanUsage([row({ p95_ms: null })]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].p95_ms, null);
  assert.equal(rows[0].requests, 1000);
  assert.deepEqual(types(issues), ['missing_p95']);
});

test('rows that cannot be trusted at all are excluded', () => {
  const { rows, issues } = cleanUsage([
    row({ date: '2026-02-30' }),
    row({ requests: 'lots' }),
    row({ errors: 2000 }),
    row({ service: '' }),
    null,
  ]);
  assert.equal(rows.length, 0);
  assert.deepEqual(types(issues).sort(), ['errors_exceed_requests', 'invalid_date', 'invalid_requests', 'missing_service', 'not_an_object']);
  assert.ok(issues.every((i) => i.action === 'excluded'));
});

test('sorts out-of-order rows and says so', () => {
  const { rows, issues } = cleanUsage([row({ date: '2026-10-02' }), row({ date: '2026-10-01' })]);
  assert.deepEqual(rows.map((r) => r.date), ['2026-10-01', '2026-10-02']);
  assert.deepEqual(types(issues), ['out_of_order']);
});

test('the real file: every known rough edge is handled', () => {
  const raw = JSON.parse(readFileSync(new URL('../data/service-usage.json', import.meta.url)));
  const { rows, issues, services, range } = cleanUsage(raw);

  assert.equal(raw.length, 241);
  assert.equal(rows.length, 239); // minus 1 duplicate, minus 1 conflicting "Payments-API" row
  assert.deepEqual(services, ['auth-api', 'ledger', 'media-resize', 'notifications', 'payments-api', 'reports', 'search', 'web-gateway']);
  assert.deepEqual(range, { from: '2026-10-01', to: '2026-10-30' });
  assert.deepEqual(types(issues).sort(), [
    'conflicting_row', 'exact_duplicate', 'missing_day', 'missing_p95', 'missing_p95', 'negative_cost', 'out_of_order',
  ]);
  // one row per service per day
  assert.equal(new Set(rows.map((r) => `${r.date}|${r.service}`)).size, rows.length);
  assert.ok(rows.every((r) => r.cost_usd == null || r.cost_usd >= 0));
});

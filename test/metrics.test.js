import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanUsage, dateSpan } from '../src/clean.js';
import { filterRows, summarize } from '../src/metrics.js';

const real = cleanUsage(JSON.parse(readFileSync(new URL('../data/service-usage.json', import.meta.url))));

// Build a synthetic service: steady 0.5% errors, 100ms p95, with an optional change in the last `n` days.
function synth(service, { days = 14, lastN = 0, errFactor = 1, p95Factor = 1, weekendDip = true } = {}) {
  return dateSpan('2026-10-01', '2026-10-' + String(days).padStart(2, '0')).map((date, i) => {
    const wk = [0, 6].includes(new Date(date + 'T00:00:00Z').getUTCDay());
    const requests = weekendDip && wk ? 6000 : 10000;
    const late = i >= days - lastN;
    return { date, service, region: 'x', requests, errors: Math.round(requests * 0.005 * (late ? errFactor : 1)),
      p95_ms: 100 * (late ? p95Factor : 1), cost_usd: requests / 1000 };
  });
}

test('error rate is errors / requests summed, not an average of daily rates', () => {
  const rows = [
    { date: '2026-10-01', service: 'a', region: 'x', requests: 1000, errors: 100, p95_ms: 1, cost_usd: 1 }, // 10%
    { date: '2026-10-02', service: 'a', region: 'x', requests: 9000, errors: 0, p95_ms: 1, cost_usd: 1 },   // 0%
  ];
  assert.equal(summarize(rows).totals.errorRate, 0.01); // not 5%
});

test('steady service with weekend dips is not flagged', () => {
  const s = summarize(synth('steady'));
  assert.equal(s.services[0].status, 'ok');
  assert.deepEqual(s.alerts, []);
});

test('a jump in errors is flagged as getting worse, with an onset date', () => {
  const s = summarize(synth('bad', { lastN: 5, errFactor: 3 }));
  const svc = s.services[0];
  assert.equal(svc.status, 'worse');
  assert.deepEqual(svc.reasons, ['errors']);
  assert.equal(svc.since, '2026-10-10');
});

test('a latency rise alone is flagged too', () => {
  assert.deepEqual(summarize(synth('slow', { lastN: 7, p95Factor: 1.5 })).services[0].reasons, ['latency']);
});

test('a big relative change on a tiny error rate is not flagged (absolute floor)', () => {
  // 0.5% -> 0.6% is +20% relative and only +0.1 pp: noise, not an incident
  assert.equal(summarize(synth('tiny', { lastN: 7, errFactor: 1.2 })).services[0].status, 'ok');
});

test('unknown cost is left out of spend, and counted', () => {
  const rows = synth('a', { days: 4 });
  rows[1].cost_usd = null;
  const { totals } = summarize(rows);
  assert.equal(totals.costMissingDays, 1);
  assert.equal(totals.cost, rows.filter((r) => r.cost_usd != null).reduce((a, r) => a + r.cost_usd, 0));
});

test('filters: service, inclusive date range, and search over service or region', () => {
  assert.ok(filterRows(real.rows, { services: ['search'] }).every((r) => r.service === 'search'));
  const ranged = filterRows(real.rows, { from: '2026-10-10', to: '2026-10-12' });
  assert.deepEqual([...new Set(ranged.map((r) => r.date))], ['2026-10-10', '2026-10-11', '2026-10-12']);
  assert.deepEqual([...new Set(filterRows(real.rows, { q: 'EU-west' }).map((r) => r.service))], ['reports']);
  assert.deepEqual([...new Set(filterRows(real.rows, { q: 'media' }).map((r) => r.service))], ['media-resize']);
});

test('the real data: only search is getting worse, from about Oct 21', () => {
  const s = summarize(real.rows);
  assert.deepEqual(s.alerts.map((a) => a.service), ['search']);
  const search = s.services.find((x) => x.service === 'search');
  assert.deepEqual(search.reasons, ['errors', 'latency']);
  assert.equal(search.since, '2026-10-21');
  assert.ok(search.recent.errorRate > 3 * search.prior.errorRate);
  assert.equal(s.compare.recentFrom, '2026-10-24');
  assert.equal(s.compare.priorFrom, '2026-10-17');
});

test('too short a range gives totals but no comparison', () => {
  const s = summarize(filterRows(real.rows, { from: '2026-10-29', to: '2026-10-30' }));
  assert.equal(s.compare, null);
  assert.deepEqual(s.alerts, []);
  assert.ok(s.totals.requests > 0);
});

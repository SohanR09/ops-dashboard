// Everything the page shows is computed here, so the API and the tests
// share one definition of each number.

import { dateSpan, addDays } from './clean.js';

// Thresholds for "getting worse". Windows are 7 days so each holds one of
// every weekday: the weekend traffic dip in this data cancels out.
export const RULES = {
  windowDays: 7,
  errorRate: { worse: 1.5, watch: 1.25, minAbsDelta: 0.002 }, // ratio + at least 0.2 percentage points
  p95: { worse: 1.3, watch: 1.15 },
};

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
export function median(xs) {
  const v = xs.filter((x) => x != null);
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const rate = (rows) => {
  const req = sum(rows.map((r) => r.requests));
  return req ? sum(rows.map((r) => r.errors)) / req : null;
};
const ratio = (a, b) => (a != null && b) ? a / b : null;

/** Filter rows by service list, inclusive date range and free-text query (service or region). */
export function filterRows(rows, { services, from, to, q } = {}) {
  const set = services?.length ? new Set(services) : null;
  const needle = q?.trim().toLowerCase();
  return rows.filter((r) =>
    (!set || set.has(r.service)) &&
    (!from || r.date >= from) &&
    (!to || r.date <= to) &&
    (!needle || r.service.includes(needle) || r.region.toLowerCase().includes(needle)));
}

/** Split the date range into the last `n` days and the `n` days before them. */
export function windows(dates, n = RULES.windowDays) {
  const w = Math.min(n, Math.floor(dates.length / 2));
  if (w < 2) return null;
  const recent = dates.slice(-w);
  const prior = dates.slice(-2 * w, -w);
  return { days: w, recent: new Set(recent), prior: new Set(prior),
    recentFrom: recent[0], priorFrom: prior[0], priorTo: prior[prior.length - 1], to: recent[recent.length - 1] };
}

function classify(recent, prior) {
  const reasons = [];
  let level = 0; // 0 ok, 1 watch, 2 worse
  const er = ratio(recent.errorRate, prior.errorRate);
  const erDelta = recent.errorRate != null && prior.errorRate != null ? recent.errorRate - prior.errorRate : 0;
  if (er != null && erDelta >= RULES.errorRate.minAbsDelta) {
    if (er >= RULES.errorRate.worse) { level = 2; reasons.push('errors'); }
    else if (er >= RULES.errorRate.watch) { level = Math.max(level, 1); reasons.push('errors'); }
  }
  const pr = ratio(recent.p95, prior.p95);
  if (pr != null) {
    if (pr >= RULES.p95.worse) { level = 2; reasons.push('latency'); }
    else if (pr >= RULES.p95.watch) { level = Math.max(level, 1); reasons.push('latency'); }
  }
  return { status: ['ok', 'watch', 'worse'][level], reasons, errorRateRatio: er, p95Ratio: pr };
}

/**
 * Start of the current run of bad days: walk back from the last day while
 * the day's error rate or p95 is >= 1.5x the median of the first half of the range.
 */
function onset(daily, dates) {
  const half = dates.slice(0, Math.floor(dates.length / 2));
  const baseErr = median(half.map((d) => daily[d]?.errorRate));
  const baseP95 = median(half.map((d) => daily[d]?.p95));
  const bad = (d) => daily[d] && (
    (baseErr && daily[d].errorRate >= 1.5 * baseErr) || (baseP95 && daily[d].p95 != null && daily[d].p95 >= 1.5 * baseP95));
  let start = null;
  for (let i = dates.length - 1; i >= 0; i--) {
    const d = dates[i];
    if (!daily[d]) continue; // a gap doesn't end the run
    if (!bad(d)) break;
    start = d;
  }
  return start;
}

/**
 * @param {import('./clean.js').Row[]} rows already filtered
 */
export function summarize(rows) {
  if (!rows.length) return { empty: true, range: null, totals: null, compare: null, services: [], alerts: [], dates: [] };

  const allDates = rows.map((r) => r.date).sort();
  const dates = dateSpan(allDates[0], allDates.at(-1));
  const win = windows(dates);

  const costRows = rows.filter((r) => r.cost_usd != null);
  const totals = {
    requests: sum(rows.map((r) => r.requests)),
    errors: sum(rows.map((r) => r.errors)),
    errorRate: rate(rows),
    cost: sum(costRows.map((r) => r.cost_usd)),
    costMissingDays: rows.length - costRows.length,
  };
  totals.costPerMillion = totals.requests ? totals.cost / (totals.requests / 1e6) : null;

  let compare = null;
  if (win) {
    const rec = rows.filter((r) => win.recent.has(r.date));
    const pri = rows.filter((r) => win.prior.has(r.date));
    const perDay = (rs, n) => sum(rs.filter((r) => r.cost_usd != null).map((r) => r.cost_usd)) / n;
    compare = {
      days: win.days, recentFrom: win.recentFrom, to: win.to, priorFrom: win.priorFrom, priorTo: win.priorTo,
      errorRate: { recent: rate(rec), prior: rate(pri) },
      costPerDay: { recent: perDay(rec, win.days), prior: perDay(pri, win.days) },
      requestsPerDay: { recent: sum(rec.map((r) => r.requests)) / win.days, prior: sum(pri.map((r) => r.requests)) / win.days },
      // Which service the recent errors come from, largest first.
      errorShare: Object.entries(rec.reduce((m, r) => ({ ...m, [r.service]: (m[r.service] ?? 0) + r.errors }), {}))
        .map(([service, errors]) => ({ service, share: errors / (sum(rec.map((r) => r.errors)) || 1) }))
        .sort((a, b) => b.share - a.share),
    };
  }

  const byService = new Map();
  for (const r of rows) {
    if (!byService.has(r.service)) byService.set(r.service, []);
    byService.get(r.service).push(r);
  }

  const services = [...byService.entries()].map(([service, rs]) => {
    const daily = Object.fromEntries(rs.map((r) => [r.date, {
      requests: r.requests, errors: r.errors, errorRate: r.requests ? r.errors / r.requests : null, p95: r.p95_ms, cost: r.cost_usd,
    }]));
    const cost = sum(rs.filter((r) => r.cost_usd != null).map((r) => r.cost_usd));
    const requests = sum(rs.map((r) => r.requests));
    const out = {
      service,
      region: [...new Set(rs.map((r) => r.region))].join(', '),
      days: rs.length,
      requests,
      errorRate: rate(rs),
      p95Median: median(rs.map((r) => r.p95_ms)),
      cost,
      costPerMillion: requests ? cost / (requests / 1e6) : null,
      series: dates.map((d) => ({ date: d, ...(daily[d] ?? { requests: null, errors: null, errorRate: null, p95: null, cost: null }) })),
      recent: null, prior: null, status: 'ok', reasons: [], since: null,
    };
    if (win) {
      const rec = rs.filter((r) => win.recent.has(r.date));
      const pri = rs.filter((r) => win.prior.has(r.date));
      out.recent = { errorRate: rate(rec), p95: median(rec.map((r) => r.p95_ms)) };
      out.prior = { errorRate: rate(pri), p95: median(pri.map((r) => r.p95_ms)) };
      Object.assign(out, classify(out.recent, out.prior));
      if (out.status === 'worse') out.since = onset(daily, dates);
    }
    return out;
  });

  const rank = { worse: 0, watch: 1, ok: 2 };
  services.sort((a, b) => rank[a.status] - rank[b.status] || b.cost - a.cost);

  const alerts = services.filter((s) => s.status !== 'ok').map((s) => ({
    service: s.service, status: s.status, reasons: s.reasons, since: s.since,
    errorRate: { recent: s.recent.errorRate, prior: s.prior.errorRate, ratio: s.errorRateRatio },
    p95: { recent: s.recent.p95, prior: s.prior.p95, ratio: s.p95Ratio },
  }));

  return { empty: false, range: { from: dates[0], to: dates.at(-1), days: dates.length }, totals, compare, services, alerts, dates };
}



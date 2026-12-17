// Turns the raw usage export into rows we can trust, plus a list of every
// change we made. Rule of thumb: fix what is unambiguous, never invent a
// value, and surface everything else instead of hiding it.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** @typedef {{date:string, service:string, region:string, requests:number, errors:number, p95_ms:number|null, cost_usd:number|null}} Row */
// `index` is the 0-based position in the source array; messages use 1-based "record" numbers.
/** @typedef {{type:string, action:'fixed'|'excluded'|'flagged', index:number|null, date?:string, service?:string, message:string}} Issue */

export function isValidDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function normalizeService(name) {
  return typeof name === 'string' ? name.trim().toLowerCase() : '';
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const sameValues = (a, b) =>
  a.region === b.region && a.requests === b.requests && a.errors === b.errors &&
  a.p95_ms === b.p95_ms && a.cost_usd === b.cost_usd;

function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function addDays(date, n) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function dateSpan(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * @param {unknown} raw parsed JSON
 * @returns {{rows: Row[], issues: Issue[], services: string[], range: {from:string,to:string}|null}}
 */
export function cleanUsage(raw) {
  if (!Array.isArray(raw)) throw new Error('Expected the usage file to contain a JSON array');

  /** @type {Issue[]} */
  const issues = [];
  /** @type {Map<string, {row: Row, index: number, renamed: boolean}>} */
  const byKey = new Map();
  /** @type {{row: Row, index: number, renamed: boolean}[]} */
  const conflicts = [];
  let lastDate = '';
  let outOfOrder = 0;

  raw.forEach((rec, index) => {
    const exclude = (type, message) =>
      issues.push({ type, action: 'excluded', index, date: rec?.date, service: rec?.service, message });

    if (!rec || typeof rec !== 'object') return exclude('not_an_object', 'Entry is not an object.');
    if (!isValidDate(rec.date)) return exclude('invalid_date', `Date "${rec.date}" is not a valid YYYY-MM-DD date.`);

    const service = normalizeService(rec.service);
    if (!service) return exclude('missing_service', 'Service name is missing.');
    if (!isNum(rec.requests) || rec.requests < 0) return exclude('invalid_requests', `requests = ${rec.requests} is not a non-negative number.`);
    if (!isNum(rec.errors) || rec.errors < 0) return exclude('invalid_errors', `errors = ${rec.errors} is not a non-negative number.`);
    if (rec.errors > rec.requests) return exclude('errors_exceed_requests', `errors (${rec.errors}) > requests (${rec.requests}).`);

    if (rec.date < lastDate) outOfOrder++;
    if (rec.date > lastDate) lastDate = rec.date;

    /** @type {Row} */
    const row = {
      date: rec.date,
      service,
      region: typeof rec.region === 'string' ? rec.region.trim() : 'unknown',
      requests: rec.requests,
      errors: rec.errors,
      p95_ms: rec.p95_ms,
      cost_usd: rec.cost_usd,
    };

    if (!isNum(row.p95_ms) || row.p95_ms < 0) {
      issues.push({ type: 'missing_p95', action: 'flagged', index, date: row.date, service,
        message: `p95 latency is ${JSON.stringify(rec.p95_ms)}; kept the row, left latency out of latency stats for that day.` });
      row.p95_ms = null;
    }
    if (!isNum(row.cost_usd)) {
      issues.push({ type: 'missing_cost', action: 'flagged', index, date: row.date, service,
        message: `cost is ${JSON.stringify(rec.cost_usd)}; kept the row, left it out of spend totals.` });
      row.cost_usd = null;
    } else if (row.cost_usd < 0) {
      issues.push({ type: 'negative_cost', action: 'flagged', index, date: row.date, service,
        message: `cost is ${row.cost_usd}. Usage cost can't be negative; possibly a sign error, but the true value is not guessed. Left out of spend totals.` });
      row.cost_usd = null;
    }

    const renamed = typeof rec.service === 'string' && rec.service !== service;
    const entry = { row, index, renamed };
    const key = `${row.date}|${service}`;
    const existing = byKey.get(key);

    if (!existing) {
      byKey.set(key, entry);
    } else if (sameValues(existing.row, row)) {
      issues.push({ type: 'exact_duplicate', action: 'excluded', index, date: row.date, service,
        message: `Exact duplicate of record ${existing.index + 1}; dropped so it isn't counted twice.` });
    } else {
      // Two different rows claim the same service and day. Prefer the one
      // whose name didn't need fixing; otherwise keep the first we saw.
      if (existing.renamed && !renamed) {
        byKey.set(key, entry);
        conflicts.push(existing);
      } else {
        conflicts.push(entry);
      }
    }
  });

  // Report name fixes only for rows we actually kept.
  for (const e of byKey.values()) {
    if (e.renamed) issues.push({ type: 'service_name_normalized', action: 'fixed', index: e.index, date: e.row.date, service: e.row.service,
      message: `Service "${raw[e.index].service}" normalised to "${e.row.service}".` });
  }

  const rows = [...byKey.values()].map((e) => e.row)
    .sort((a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service));

  const services = [...new Set(rows.map((r) => r.service))].sort();
  const range = rows.length ? { from: rows[0].date, to: rows[rows.length - 1].date } : null;

  // Which service/day slots are empty? Used both as an issue and as a hint
  // for where a conflicting row probably belongs.
  const have = new Set(rows.map((r) => `${r.date}|${r.service}`));
  const missing = [];
  if (range) {
    for (const s of services) for (const d of dateSpan(range.from, range.to)) {
      if (!have.has(`${d}|${s}`)) missing.push({ date: d, service: s });
    }
  }

  const typicalRequests = Object.fromEntries(services.map((s) =>
    [s, median(rows.filter((r) => r.service === s).map((r) => r.requests))]));

  for (const c of conflicts) {
    const original = raw[c.index].service;
    const kept = byKey.get(`${c.row.date}|${c.row.service}`);
    let hint = '';
    const candidates = missing.filter((m) => m.date === c.row.date &&
      Math.abs(c.row.requests - typicalRequests[m.service]) / typicalRequests[m.service] < 0.25);
    if (candidates.length === 1) {
      const m = candidates[0];
      hint = ` Its volume (${c.row.requests.toLocaleString('en-US')} requests) matches ${m.service}, which has no row that day; it is probably a mislabelled ${m.service} row, but that is not assumed.`;
    }
    issues.push({ type: 'conflicting_row', action: 'excluded', index: c.index, date: c.row.date, service: c.row.service,
      message: `"${original}" on ${c.row.date} conflicts with record ${kept.index + 1} for ${c.row.service} (different numbers). Kept record ${kept.index + 1}, excluded this one.${hint}` });
  }

  for (const m of missing) {
    issues.push({ type: 'missing_day', action: 'flagged', index: null, date: m.date, service: m.service,
      message: `No usable row for ${m.service} on ${m.date}; charts show a gap.` });
  }

  if (outOfOrder) {
    issues.push({ type: 'out_of_order', action: 'fixed', index: null,
      message: `${outOfOrder} row${outOfOrder > 1 ? 's were' : ' was'} out of date order in the file; rows are sorted by date before use.` });
  }

  issues.sort((a, b) => (a.index ?? Infinity) - (b.index ?? Infinity));
  return { rows, issues, services, range };
}

# Service health — morning page

A small API and one page for an operations lead with ten minutes: **what's getting worse, how bad it is overall, and what it costs**, built over 30 days of usage data for 8 services.

```bash
npm start        # http://localhost:3000   (PORT=4000 npm start to change)
npm test         # 24 tests, no install needed
```

Needs Node 20+. There are **no dependencies**, so there's no `npm install` step. The server, tests and page use only what Node and the browser ship with.

## What the page shows, top to bottom

1. **What needs attention.** It flags any service getting worse on its own, with the evidence: *"search is getting worse: error rate 2.70% in the last 7 days, up from 0.84% (3.2×); p95 1,102 ms, up from 264 ms (4.2×); above its usual level every day since Oct 21; 67% of all errors in the last 7 days came from search."*
2. **Filters:** service (multi-select), date range, and search over service or region. Filters stay in the URL, so a view can be shared.
3. **Three numbers:**
   - **Getting worse:** 1 of 8 services.
   - **Error rate, last 7 days:** 0.60%, ▲72% on the week before, with which service is driving it.
   - **Spend:** $16,713 for the range, plus the recent $/day against the week before.
4. **Daily chart:** error rate, p95, spend or requests per service. Weekends are shaded, and hovering (or using the arrow keys) shows every service's value for that day.
5. **Service table:** status, last 7 days against the 7 before, requests, spend, **$ per 1M requests**, and a sparkline. Clicking a row focuses on that service.
6. **Data issues handled:** every change made to the data, and why.

What I'd want the ops lead to take away from this data:
- **search started degrading around Oct 21** and is still getting worse (error rate ~0.8% → ~3.6% by Oct 30, p95 ~250 ms → ~1.4 s). It causes about two thirds of all errors.
- **reports costs about $4,500 per million requests**, roughly 5–50× every other service. It's a small line on the bill ($1,447/month), but it's worth asking why.

## Data issues found, and what I did

The rule: **fix only what is unambiguous, never invent a value, and show everything else.**

| Issue in the file | Handling | Why |
|---|---|---|
| Exact duplicate row (payments-api, Oct 12) | Dropped one copy | Counting it twice inflates traffic and spend. |
| `"Payments-API"` on Oct 19: wrong casing, and it clashes with the real payments-api row for that day (588k requests vs 95k) | **Excluded**, with a note that it's probably web-gateway's row | Its volume, latency and cost match web-gateway, which has no row that day. That's a strong guess, but still a guess, so I don't relabel it. web-gateway shows a one-day gap instead. |
| Negative cost (search, Oct 9: −$130.28) | Cost set to unknown, left out of spend totals; the row's traffic and errors are kept | Likely a sign flip, but `abs()` would be inventing data. The spend tile says one record is left out. |
| `p95_ms: null` (media-resize Oct 5, auth-api Oct 15) | Row kept; latency treated as unknown for that day | The requests and errors on those rows are still good. |
| One row out of date order (ledger, Oct 25) | Sorted | Harmless once noticed. |
| Missing day (web-gateway, Oct 19) | Reported; charts show a gap instead of drawing a line through it | Interpolating would hide the problem above. |

The cleaner also guards against problems this file doesn't have: invalid dates, non-numeric counts, `errors > requests`, empty service names. Those rows are excluded and reported, and the tests cover each case.

## Decisions worth knowing

- **"Getting worse" compares the last 7 days with the 7 before.** Traffic drops about 40% every weekend, so comparing whole weeks cancels that out. A naive day-over-day check flags every Monday.
- **Flag thresholds** (`src/metrics.js` → `RULES`): error rate ≥1.5× *and* at least +0.2 percentage points, or median p95 ≥1.3×. "Watch" is a lower tier (1.25× / 1.15×). The absolute floor stops a 0.10% → 0.16% blip from raising an alarm.
- **Error rate is Σerrors / Σrequests**, never an average of daily percentages; a test pins this down.
- **Latency is never averaged across services or days.** Percentiles don't add up, so the page shows the median of daily p95s per service and no fleet-wide "p95" number.
- **"Since Oct 21"** is the start of the current run of days where the service's error rate or p95 is ≥1.5× its median from the first half of the range.

## API

All endpoints are `GET` and return JSON. Filters: `service=a,b`, `from=YYYY-MM-DD`, `to=YYYY-MM-DD`, `q=text`. Bad input gets a `400` with a readable message.

| Endpoint | Returns |
|---|---|
| `/api/meta` | service names, date range, rules |
| `/api/summary` | totals, 7-day comparison, per-service stats with status, alerts, daily series |
| `/api/usage` | the cleaned rows |
| `/api/issues` | every data issue and what was done about it |

## Layout

```
src/clean.js      raw JSON -> trusted rows + issue list
src/metrics.js    filtering, totals, comparison, "getting worse" detection
src/server.js     node:http server, API + static files
public/           the page (plain HTML/CSS/JS, hand-drawn SVG chart)
test/             node:test: cleaning, metrics, API
data/             service-usage.json
```

## Checking my own work

- The tests cover each cleaning rule (including one that caught a real bug: a misnamed row reported as both "fixed" and "excluded"), the detector on synthetic data (steady data with weekend dips isn't flagged, an error jump is, a latency-only rise is, a tiny change isn't), the filters, and the API, including bad input and path traversal.
- I recomputed the headline numbers (totals, 7-day error rates, search's share of errors, spend per day) with a separate script working from the raw file. They match the API exactly.
- I looked at the page in a real browser: light and dark mode, desktop and phone width, the hover readout, single-service view, too-short date range, and empty results.

## What I'd change

**I'd move the "probably" decisions out of code and into the data owner's hands.** Right now the `Payments-API` row and the negative cost are excluded, with a heuristic hint. With more time I'd keep a small, reviewed `corrections.json` (e.g. "record 152 → web-gateway, confirmed by X") applied after validation, and push a schema check upstream so the export can't produce these rows in the first place. Today a mislabelled row costs web-gateway a day of data. With a confirmed correction it wouldn't.

Next on the list:
- Per-service, weekday-aware baselines instead of one global threshold, tuned against real incident history.
- A true period p95 needs latency histograms, not daily p95s.
- If this became a team page, the data would move to a database with history, and the API would add caching and pagination.

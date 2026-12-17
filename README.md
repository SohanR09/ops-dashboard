# Service health: morning dashboard

One page an operations lead can open each morning and, in ten minutes, answer three questions about 30 days of usage data for 8 services:

1. **Is anything getting worse?**
2. **How healthy are we overall?**
3. **What is it costing?**

It's a small Node.js API plus a plain HTML/CSS/JavaScript page. There's no framework and no third-party dependencies.

![The dashboard: search flagged as getting worse, three headline numbers, daily error-rate chart](docs/screenshot.png)

---

## Quick start

Needs **Node.js 20 or newer** ([download](https://nodejs.org)).

| System | Command |
|---|---|
| macOS / Linux / Git Bash | `./run.sh` |
| Windows (Command Prompt, PowerShell, or double-click) | `run.bat` |
| Anywhere | `npm run setup-and-start` |

Then open **http://localhost:3000**. Press `Ctrl+C` to stop.

Each command checks your Node version, runs `npm install`, and starts the server. There are no third-party packages yet, so the install step finishes instantly; it's there so the command keeps working if packages are added later.

**Run the tests:**

```bash
npm test
```

**Use a different port:**

```bash
PORT=4000 ./run.sh                 # macOS / Linux
set PORT=4000 && run.bat           # Windows Command Prompt
$env:PORT=4000; .\run.bat          # Windows PowerShell
```

### Deploy to Vercel

The repo is ready for Vercel as-is; `vercel.json` sets everything up.

1. Push the repo to GitHub.
2. In Vercel, choose **Add New → Project** and import the repo. Leave the settings as they are: `vercel.json` sets the framework preset to **Other** and serves `public/`.
3. Click **Deploy**.

Vercel doesn't run a long-lived server, so it hosts the app differently from your machine:

| | Locally (`run.sh` / `run.bat`) | On Vercel |
|---|---|---|
| The page (`public/`) | Served by `src/server.js` | Served as static files |
| The API (`/api/...`) | Handled by `src/server.js` | One function per endpoint in `api/` |
| Shared logic | `src/api.js` | `src/api.js` (the same code) |

Both use the same `src/api.js`, so the numbers are identical; a test checks this.

---

## What the data says

- **search is getting worse, and it started around Oct 21.** Its error rate went from 0.84% to 2.70% (3.2×) week on week, reaching 3.6% on Oct 30. Its p95 latency went from 264 ms to 1,102 ms (4.2×). search alone produced **67% of all errors** in the last 7 days.
- **Every other service is steady.** Weekend traffic drops by about 40%, and that's normal, not a problem.
- **reports is the most expensive service per request:** about **$4,549 per million requests**, roughly 3× to 50× the others. It's a small part of the bill ($1,447 for the month), but worth asking why.

---

## What's on the page

From top to bottom:

| Section | What it shows |
|---|---|
| **Alert** | Any service getting worse, found automatically, with the evidence: how much worse, since when, and its share of errors. Its **Investigate →** button filters to that service. |
| **Filters** | Services (click a chip to show or hide), period presets (All / Last 14 days / Last 7 days), exact From and To dates, and a search over service or region. The filters are kept in the URL, so you can share a view. |
| **Three headline numbers** | **Getting worse** (1 of 8), **error rate over the last 7 days** (0.60%, ▲72% on the week before), and **spend** ($16,713 for the month, plus spend per day). Click a tile to jump to its chart. |
| **Daily chart** | Error rate, p95 latency, spend or requests per service. Weekends are shaded. Hover (or click the chart and use ← →) to see every service's value for a day. Hover a name in the legend to highlight its line; click it to keep it highlighted. |
| **Services table** | Status, error rate and p95 for the last 7 days (with the week before underneath), requests, spend, **$ per 1M requests**, and a small trend line. Click a column header to sort, and a row or its **Focus** button to show only that service. |
| **Data issues handled** | Open by default. Lists every problem found in the data and what was done about it. |

Everything clickable shares one indigo style, with a hover state and a visible focus ring for keyboard users.

---

## Data issues found, and what I did

**Rule:** fix only what is certain, never invent a value, and show everything else.

| Issue in the file | What I did | Why |
|---|---|---|
| **Exact duplicate row** (payments-api, Oct 12) | Dropped one copy | Counting it twice would inflate traffic and spend. |
| **`"Payments-API"` row on Oct 19.** Wrong casing, and it clashes with the real payments-api row for that day (588k requests vs 95k). | **Excluded**, with a note that it is probably web-gateway's row | Its volume, latency and cost match web-gateway, which has no row that day. That's a strong guess, but still a guess, so I don't relabel it. |
| **Missing day** (web-gateway, Oct 19), the result of the row above | Reported; the chart shows a gap | Drawing a line through the gap would hide the problem. |
| **Negative cost** (search, Oct 9: −$130.28) | Cost treated as unknown and left out of spend totals; the row's traffic and errors are kept | It's probably a sign error, but flipping it would be inventing data. The spend tile says one record is left out. |
| **Missing p95 latency** (media-resize Oct 5, auth-api Oct 15) | Row kept; latency treated as unknown for that day | The requests and errors on those rows are still good. |
| **Row out of date order** (ledger, Oct 25) | Rows sorted by date | Harmless once sorted. |

The cleaner also rejects problems this file doesn't have, such as invalid dates, non-numeric counts, more errors than requests, and empty service names. Each is excluded and reported, and each has a test.

---

## How "getting worse" is decided

- **It compares the last 7 days with the 7 days before.** Traffic drops about 40% every weekend; comparing whole weeks cancels that out, so Mondays don't set off false alarms.
- **Getting worse:** error rate at least 1.5× higher *and* at least 0.2 percentage points higher, **or** median p95 latency at least 1.3× higher.
- **Watch:** a milder version of the same (1.25× error rate, 1.15× latency).
- **The 0.2-point minimum** stops a tiny change, such as 0.10% → 0.16%, from raising an alarm.
- **"Since Oct 21"** is the first day of the current run of days where the service's error rate or p95 was at least 1.5× its normal level (its median over the first half of the range).

The thresholds are in one place: `RULES` in `src/metrics.js`.

### Other choices

- **Error rate is total errors ÷ total requests**, not an average of daily percentages. Averaging would give a quiet day the same weight as a busy one. A test checks this.
- **Latency is never averaged across services.** Percentiles can't be added or averaged meaningfully, so each service shows the median of its daily p95 values and there is no fleet-wide p95 number.

---

## API

All endpoints are `GET` and return JSON.

| Endpoint | Returns |
|---|---|
| `/api/meta` | Service names, date range, detection rules |
| `/api/summary` | Totals, week-on-week comparison, per-service stats and status, alerts, daily series |
| `/api/usage` | The cleaned rows |
| `/api/issues` | Every data issue and what was done about it |

**Filters** (on `/api/summary` and `/api/usage`):

| Parameter | Example | Meaning |
|---|---|---|
| `service` | `search,ledger` | One or more services |
| `from`, `to` | `2026-10-10` | Date range, inclusive |
| `q` | `ap-south` | Text search over service or region |

```bash
curl "http://localhost:3000/api/summary?service=search&from=2026-10-15"
curl "http://localhost:3000/api/usage?q=eu-west"
```

Bad input returns `400` with a readable message, for example `{"error":"Unknown service: nope"}`.

---

## Project structure

```
run.sh, run.bat      One-command start (macOS/Linux, Windows)
scripts/start.js     Runs npm install, then starts the server
src/clean.js         Raw JSON -> trusted rows + list of issues
src/metrics.js       Filtering, totals, comparisons, "getting worse" detection
src/api.js           The API itself, shared by the local server and Vercel
src/server.js        Local HTTP server: the API + serves the page
api/                 Vercel functions, one per endpoint (meta, summary, usage, issues)
vercel.json          Vercel settings: serve public/, bundle data/ with the functions
public/              The page: index.html, styles.css, app.js (chart drawn as SVG)
test/                Tests for cleaning, metrics and the API
data/                service-usage.json
docs/                Screenshot used in this README
```

---

## Tests

`npm test` runs 28 tests using Node's built-in test runner.

| File | Covers |
|---|---|
| `test/clean.test.js` | Every cleaning rule, plus the real file: exactly the expected issues, one row per service per day |
| `test/metrics.test.js` | Error-rate maths; detection on test data (steady weeks with weekend dips aren't flagged; an error jump, or a latency rise alone, is; a tiny change isn't); filters; search flagged from Oct 21 in the real data |
| `test/api.test.js` | Endpoints, filters, `400` on bad input, `404` on unknown paths, files outside `public/` can't be read, and a malformed URL can't crash the server |
| `test/vercel.test.js` | A Vercel function exists for every endpoint the page calls; the functions return the same answers as the local server; `vercel.json` serves `public/` and bundles the data |

## How I checked my own work

- **Tests:** they caught one real bug, where a misnamed row was reported as both "fixed" and "excluded". It's now fixed and covered by a test.
- **Independent recount:** I recalculated the headline numbers (totals, weekly error rates, search's share of errors, spend per day) with a separate script reading the raw file. They match the API exactly.
- **In a browser:** I looked at the page at desktop and phone widths, the hover readout, the single-service view, a date range too short to compare, and the empty state.

---

## What I'd change

**I'd move the "probably" decisions out of the code and into the data owner's hands.** Right now the `Payments-API` row and the negative cost are left out, with a hint about what they probably are. With more time I'd keep a small, reviewed `corrections.json` (for example "record 152 is web-gateway, confirmed by the data owner") and apply it after validation. I'd also add a schema check where the data is exported, so these rows can't be produced in the first place. Today the mislabelled row costs web-gateway a day of data. A confirmed correction would get it back.

Next on the list:
- A baseline for each service that accounts for the day of the week, instead of one set of thresholds for all, tuned against real incident history.
- A true p95 for a whole period needs the raw latency distribution, not daily p95 values.
- If this became a page the team relies on, a database with history behind the API, plus caching.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `Node.js is not installed` / `Node 20 or newer is needed` | Install Node 20+ from [nodejs.org](https://nodejs.org), then open a new terminal. |
| `./run.sh: Permission denied` | Run `chmod +x run.sh` once, or use `bash run.sh`. |
| `EADDRINUSE` (port already in use) | Something else is using port 3000; start on another port (see *Quick start*). |
| PowerShell says `run.bat` is not recognised | Use `.\run.bat`. |
| Vercel shows a 404 or a blank page | Check that the project's **Root Directory** is the repo root (where `vercel.json` is), and that the deployment uses the latest commit. |
| Vercel page loads but shows "Couldn't load data" | Open `/api/meta` on your Vercel URL. If it errors, check the function logs under the deployment's **Logs** tab. |

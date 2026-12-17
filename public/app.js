// Page logic: no framework, no build step. All numbers come from /api/summary;
// this file only lays them out. Service names are inserted with textContent.

const $ = (sel) => document.querySelector(sel);
const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs = {}, ...children) {
  const node = tag.startsWith('svg:') ? document.createElementNS(SVG_NS, tag.slice(4)) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.setAttribute('class', v);
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c instanceof Node ? c : String(c));
  return node;
}

// ---------- formatting ----------
const pct = (v, d = 2) => (v == null ? '—' : `${(v * 100).toFixed(d)}%`);
const ms = (v) => (v == null ? '—' : `${Math.round(v).toLocaleString('en-US')} ms`);
const usd = (v, d = 0) => (v == null ? '—' : `$${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`);
const compact = (v) => (v == null ? '—' : Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(v));
const times = (r) => `${r >= 10 ? Math.round(r) : r.toFixed(1)}×`;
const fmtDate = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const fmtRange = (a, b) => (a.slice(0, 7) === b.slice(0, 7)
  ? `${fmtDate(a)}–${Number(b.slice(8))}, ${b.slice(0, 4)}`
  : `${fmtDate(a)} – ${fmtDate(b)}, ${b.slice(0, 4)}`);
const isWeekend = (d) => [0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay());

const METRICS = {
  errorRate: { label: 'Error rate', title: 'Daily error rate', fmt: (v) => pct(v), axis: (v) => `${+(v * 100).toFixed(2)}%` },
  p95: { label: 'p95 latency', title: 'Daily p95 latency', fmt: ms, axis: (v) => `${compact(v)} ms` },
  cost: { label: 'Spend', title: 'Daily spend', fmt: (v) => usd(v, 2), axis: (v) => usd(v) },
  requests: { label: 'Requests', title: 'Daily requests', fmt: (v) => (v == null ? '—' : v.toLocaleString('en-US')), axis: compact },
};

// ---------- state ----------
let meta;
let summary;
const state = { services: new Set(), from: '', to: '', q: '', metric: 'errorRate' };
const colorOf = (s) => `var(--s${(meta.services.indexOf(s) % 8) + 1})`;

function readUrl() {
  const p = new URLSearchParams(location.search);
  (p.get('service') ?? '').split(',').filter((s) => meta.services.includes(s)).forEach((s) => state.services.add(s));
  state.from = p.get('from') ?? '';
  state.to = p.get('to') ?? '';
  state.q = p.get('q') ?? '';
  if (METRICS[p.get('metric')]) state.metric = p.get('metric');
}

function query() {
  const p = new URLSearchParams();
  if (state.services.size && state.services.size < meta.services.length) p.set('service', [...state.services].join(','));
  if (state.from) p.set('from', state.from);
  if (state.to) p.set('to', state.to);
  if (state.q) p.set('q', state.q);
  return p;
}

async function getJSON(url) {
  const res = await fetch(url);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body;
}

// ---------- boot ----------
async function init() {
  try {
    [meta] = await Promise.all([getJSON('/api/meta')]);
  } catch (e) {
    $('#attention').replaceChildren(el('div', { class: 'alert' }, el('h3', {}, `Couldn't load data: ${e.message}`)));
    return;
  }
  readUrl();
  $('#subtitle').textContent = `${meta.services.length} services · ${fmtRange(meta.range.from, meta.range.to)} · trends compare the last 7 days with the 7 before`;
  buildFilters();
  buildMetricSwitch();
  loadIssues();
  await refresh();
  let t;
  new ResizeObserver(() => { clearTimeout(t); t = setTimeout(() => summary && drawChart(), 80); }).observe($('#chart-wrap'));
}

function buildFilters() {
  const chips = $('#service-chips');
  const allChip = el('label', { class: 'chip' },
    el('input', { type: 'checkbox', id: 'chip-all', onchange: () => { state.services.clear(); syncChips(); refresh(); } }),
    'All');
  chips.append(allChip);
  for (const s of meta.services) {
    chips.append(el('label', { class: 'chip' },
      el('input', { type: 'checkbox', value: s, onchange: (e) => {
        if (state.services.size === 0) state.services = new Set(meta.services); // start from "all"
        e.target.checked ? state.services.add(s) : state.services.delete(s);
        if (state.services.size === meta.services.length) state.services.clear();
        syncChips();
        refresh();
      } }),
      el('span', { class: 'key', style: { background: colorOf(s) } }), s));
  }
  syncChips();

  for (const id of ['from', 'to']) {
    const input = $('#' + id);
    input.min = meta.range.from; input.max = meta.range.to; input.value = state[id];
    input.addEventListener('change', () => { state[id] = input.value; refresh(); });
  }
  const q = $('#q');
  q.value = state.q;
  let t;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { state.q = q.value.trim(); refresh(); }, 200); });
  $('#reset').addEventListener('click', () => {
    state.services.clear(); state.from = state.to = state.q = '';
    $('#from').value = $('#to').value = $('#q').value = '';
    syncChips(); refresh();
  });
}

function syncChips() {
  const all = state.services.size === 0;
  $('#chip-all').checked = all;
  for (const input of document.querySelectorAll('#service-chips input[value]')) input.checked = all || state.services.has(input.value);
}

function buildMetricSwitch() {
  const wrap = $('#metric');
  for (const [key, m] of Object.entries(METRICS)) {
    wrap.append(el('button', { type: 'button', role: 'radio', 'data-metric': key, onclick: () => { state.metric = key; syncMetric(); drawChart(); writeUrl(); } }, m.label));
  }
  syncMetric();
}
function syncMetric() {
  for (const b of document.querySelectorAll('#metric button')) b.setAttribute('aria-checked', String(b.dataset.metric === state.metric));
  $('#chart-title').textContent = METRICS[state.metric].title;
}

function writeUrl() {
  const p = query();
  if (state.metric !== 'errorRate') p.set('metric', state.metric);
  const qs = p.toString();
  history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
}

let inflight = 0;
async function refresh() {
  writeUrl();
  const ticket = ++inflight;
  try {
    const s = await getJSON(`/api/summary?${query()}`);
    if (ticket !== inflight) return; // a newer request superseded this one
    summary = s;
    renderAttention(); renderKpis(); drawChart(); renderTable();
  } catch (e) {
    $('#attention').replaceChildren(el('div', { class: 'alert' }, el('h3', {}, e.message)));
  }
}

// ---------- attention ----------
function renderAttention() {
  const box = $('#attention');
  if (summary.empty) return box.replaceChildren();
  if (!summary.compare) {
    return box.replaceChildren(el('div', { class: 'all-clear neutral' }, 'Pick a range of at least 4 days to see which services are getting worse.'));
  }
  if (!summary.alerts.length) {
    return box.replaceChildren(el('div', { class: 'all-clear' },
      el('span', { class: 'status ok' }, el('span', { class: 'dot' })),
      `No service in this view is getting worse (${fmtRange(summary.compare.recentFrom, summary.compare.to)} vs the 7 days before).`));
  }
  box.replaceChildren(...summary.alerts.map((a) => {
    const share = summary.compare.errorShare.find((x) => x.service === a.service);
    const items = [];
    if (a.reasons.includes('errors')) items.push(`Error rate ${pct(a.errorRate.recent)} in the last ${summary.compare.days} days, up from ${pct(a.errorRate.prior)} the ${summary.compare.days} before (${times(a.errorRate.ratio)}).`);
    if (a.reasons.includes('latency')) items.push(`p95 latency ${ms(a.p95.recent)}, up from ${ms(a.p95.prior)} (${times(a.p95.ratio)}).`);
    if (a.since) items.push(`Above its usual level every day since ${fmtDate(a.since)}.`);
    if (share && summary.services.length > 1 && share.share >= 0.25) items.push(`${pct(share.share, 0)} of all errors in this view over the last ${summary.compare.days} days came from ${a.service}.`);
    const only = state.services.size === 1 && state.services.has(a.service);
    return el('div', { class: `alert ${a.status}` },
      el('div', {},
        el('h3', {}, el('span', { class: `status ${a.status}` }, el('span', { class: 'dot' })),
          a.status === 'worse' ? `${a.service} is getting worse` : `${a.service}: worth watching`),
        el('ul', {}, items.map((t) => el('li', {}, t)))),
      only ? null : el('button', { type: 'button', onclick: () => { state.services = new Set([a.service]); syncChips(); refresh(); } }, `Show only ${a.service}`));
  }));
}

// ---------- KPI tiles ----------
function delta(recent, prior, { higherIsBad = true, fmt }) {
  if (recent == null || prior == null || !prior) return null;
  const change = recent / prior - 1;
  if (Math.abs(change) < 0.03) return el('span', {}, `about the same as ${fmt(prior)} the week before`);
  const up = change > 0;
  const cls = higherIsBad == null ? '' : (up === higherIsBad ? 'delta-up' : 'delta-down');
  return el('span', {}, el('span', { class: cls }, `${up ? '▲' : '▼'} ${Math.abs(change * 100).toFixed(0)}%`), ` from ${fmt(prior)} the week before`);
}

function tile(label, value, ...detail) {
  return el('div', { class: 'tile' }, el('div', { class: 'label' }, label), el('div', { class: 'value' }, value), ...detail.filter(Boolean).map((d) => el('div', { class: 'detail' }, d)));
}

function renderKpis() {
  const box = $('#kpis');
  if (summary.empty) return box.replaceChildren(el('div', { class: 'tile empty' }, 'No data matches these filters.'));
  const { totals, compare, services, alerts } = summary;
  const worse = alerts.filter((a) => a.status === 'worse');
  const tiles = [];

  tiles.push(compare
    ? tile('Getting worse', `${worse.length} of ${services.length}`,
        worse.length ? worse.map((a) => a.service).join(', ') : 'No service trending worse',
        alerts.length > worse.length ? `${alerts.length - worse.length} more worth watching` : null)
    : tile('Getting worse', '—', 'Needs at least 4 days to compare'));

  if (compare) {
    const top = compare.errorShare[0];
    tiles.push(tile(`Error rate, last ${compare.days} days`, pct(compare.errorRate.recent),
      delta(compare.errorRate.recent, compare.errorRate.prior, { fmt: (v) => pct(v) }),
      top && services.length > 1 ? `${top.service} accounts for ${pct(top.share, 0)} of errors` : null));
  } else {
    tiles.push(tile('Error rate in range', pct(totals.errorRate), `${compact(totals.errors)} errors / ${compact(totals.requests)} requests`));
  }

  tiles.push(tile(`Spend, ${fmtRange(summary.range.from, summary.range.to)}`, usd(totals.cost),
    compare ? el('span', {}, `${usd(compare.costPerDay.recent)}/day lately · `, delta(compare.costPerDay.recent, compare.costPerDay.prior, { higherIsBad: null, fmt: (v) => `${usd(v)}/day` })) : null,
    totals.costMissingDays ? `Leaves out ${totals.costMissingDays} record${totals.costMissingDays > 1 ? 's' : ''} with unusable cost (see data issues)` : null));

  box.replaceChildren(...tiles);
}

// ---------- chart ----------
// Round tick step (1, 2, 2.5 or 5 × 10^n) giving about four gridlines above zero.
function niceScale(dataMax) {
  if (!dataMax) return { max: 1, step: 0.25 };
  const raw = dataMax / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= raw);
  return { max: Math.ceil(dataMax / step - 1e-9) * step, step };
}

function drawChart() {
  const svg = $('#chart');
  const legend = $('#legend');
  const tip = $('#tooltip');
  tip.hidden = true;
  if (!summary || summary.empty) {
    svg.removeAttribute('viewBox');
    svg.replaceChildren(el('svg:text', { x: '50%', y: '50%', 'text-anchor': 'middle' }, 'No data matches these filters.'));
    legend.replaceChildren();
    return;
  }

  const metric = METRICS[state.metric];
  const dates = summary.dates;
  const series = summary.services.map((s) => ({ service: s.service, status: s.status, values: s.series.map((p) => p[state.metric]) }))
    .sort((a, b) => meta.services.indexOf(a.service) - meta.services.indexOf(b.service));
  const direct = series.length <= 4;

  const W = svg.clientWidth || 800, H = 300;
  const m = { top: 12, right: direct ? 96 : 16, bottom: 26, left: 58 };
  const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);

  const { max, step: tick } = niceScale(Math.max(0, ...series.flatMap((s) => s.values.filter((v) => v != null))));
  const step = dates.length > 1 ? iw / (dates.length - 1) : 0;
  const x = (i) => m.left + (dates.length > 1 ? i * step : iw / 2);
  const y = (v) => m.top + ih - (v / max) * ih;

  const nodes = [];
  // weekend bands
  dates.forEach((d, i) => {
    if (isWeekend(d)) nodes.push(el('svg:rect', { x: x(i) - step / 2, y: m.top, width: Math.max(step, 2), height: ih, fill: 'var(--weekend)' }));
  });
  // grid + y labels
  for (let k = 0; k * tick <= max + 1e-9; k++) {
    const v = k * tick;
    nodes.push(el('svg:line', { x1: m.left, x2: m.left + iw, y1: y(v), y2: y(v), stroke: k === 0 ? 'var(--border)' : 'var(--grid)' }));
    nodes.push(el('svg:text', { x: m.left - 8, y: y(v) + 4, 'text-anchor': 'end' }, metric.axis(v)));
  }
  // x labels
  const every = Math.max(1, Math.ceil(dates.length / Math.max(2, Math.floor(iw / 70))));
  dates.forEach((d, i) => {
    if (i % every === 0) nodes.push(el('svg:text', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, fmtDate(d)));
  });
  // lines (gaps break the line rather than interpolating)
  for (const s of series) {
    let dStr = '', pen = false;
    s.values.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      dStr += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    nodes.push(el('svg:path', { d: dStr, fill: 'none', stroke: colorOf(s.service), 'stroke-width': s.status === 'worse' ? 2.5 : 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    // isolated points (a value with gaps on both sides) would be invisible as a path
    s.values.forEach((v, i) => {
      if (v != null && s.values[i - 1] == null && s.values[i + 1] == null) nodes.push(el('svg:circle', { cx: x(i), cy: y(v), r: 3, fill: colorOf(s.service) }));
    });
  }
  // direct labels at line ends, nudged apart
  if (direct) {
    const ends = series.map((s) => {
      const i = s.values.findLastIndex((v) => v != null);
      return i < 0 ? null : { s, i, y: y(s.values[i]) };
    }).filter(Boolean).sort((a, b) => a.y - b.y);
    for (let k = 1; k < ends.length; k++) ends[k].y = Math.max(ends[k].y, ends[k - 1].y + 14);
    for (const e of ends) nodes.push(el('svg:text', { class: 'direct', x: x(e.i) + 8, y: e.y + 4 }, e.s.service));
  }

  const hair = el('svg:line', { y1: m.top, y2: m.top + ih, stroke: 'var(--text-secondary)', 'stroke-width': 1, visibility: 'hidden' });
  const dots = el('svg:g', {});
  const overlay = el('svg:rect', { x: m.left - step / 2, y: m.top, width: iw + step, height: ih, fill: 'transparent', tabindex: 0, 'aria-label': 'Chart: move pointer or use arrow keys for daily values' });
  nodes.push(hair, dots, overlay);
  svg.replaceChildren(...nodes);

  let current = -1;
  const show = (i) => {
    current = i;
    hair.setAttribute('x1', x(i)); hair.setAttribute('x2', x(i)); hair.setAttribute('visibility', 'visible');
    dots.replaceChildren(...series.filter((s) => s.values[i] != null).map((s) =>
      el('svg:circle', { cx: x(i), cy: y(s.values[i]), r: 4, fill: colorOf(s.service), stroke: 'var(--surface-1)', 'stroke-width': 2 })));
    const rows = series.map((s) => ({ s, v: s.values[i] })).sort((a, b) => (b.v ?? -1) - (a.v ?? -1));
    tip.replaceChildren(
      el('div', { class: 't-date' }, `${fmtDate(dates[i])}${isWeekend(dates[i]) ? ' (weekend)' : ''}`),
      ...rows.map(({ s, v }) => el('div', { class: 't-row' },
        el('span', { class: 'key', style: { background: colorOf(s.service) } }), el('b', {}, v == null ? 'no data' : metric.fmt(v)), el('span', {}, s.service))));
    tip.hidden = false;
    const wrapW = $('#chart-wrap').clientWidth;
    const tw = tip.offsetWidth;
    const px = (x(i) / W) * wrapW;
    tip.style.left = `${px + 14 + tw > wrapW ? px - tw - 14 : px + 14}px`;
    tip.style.top = `${m.top}px`;
  };
  const hide = () => { tip.hidden = true; hair.setAttribute('visibility', 'hidden'); dots.replaceChildren(); current = -1; };
  overlay.addEventListener('pointermove', (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    show(Math.max(0, Math.min(dates.length - 1, Math.round((px - m.left) / (step || 1)))));
  });
  overlay.addEventListener('pointerleave', hide);
  overlay.addEventListener('blur', hide);
  overlay.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') show(Math.min(dates.length - 1, current + 1));
    else if (e.key === 'ArrowLeft') show(Math.max(0, current < 0 ? dates.length - 1 : current - 1));
    else if (e.key === 'Escape') hide();
  });

  legend.replaceChildren(...(series.length >= 2 ? series.map((s) =>
    el('span', {}, el('span', { class: 'key', style: { background: colorOf(s.service) } }), s.service)) : []));
}

// ---------- table ----------
function sparkline(values, max, status) {
  const w = 110, h = 26, n = values.length;
  const pts = values.map((v, i) => (v == null ? null : `${((i / Math.max(1, n - 1)) * (w - 2) + 1).toFixed(1)},${(h - 2 - (v / (max || 1)) * (h - 4)).toFixed(1)}`));
  const segs = [];
  let cur = [];
  for (const p of pts) { if (p) cur.push(p); else if (cur.length) { segs.push(cur); cur = []; } }
  if (cur.length) segs.push(cur);
  return el('svg:svg', { class: `spark ${status}`, width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' },
    ...segs.map((s) => el('svg:polyline', { points: s.join(' ') })));
}

function was(recent, prior, fmt) {
  if (recent == null) return '—';
  return [fmt(recent), prior == null ? null : el('span', { class: 'was' }, `was ${fmt(prior)}`)];
}

function renderTable() {
  const tbody = $('#services-table tbody');
  const c = summary.compare;
  $('#window-note').textContent = c
    ? `"Last 7d" is ${fmtRange(c.recentFrom, c.to)}, compared with ${fmtRange(c.priorFrom, c.priorTo)}. Click a row to focus on that service.`
    : '';
  if (summary.empty) return tbody.replaceChildren(el('tr', {}, el('td', { colspan: 8, class: 'empty' }, 'No data matches these filters.')));
  const sparkMax = Math.max(...summary.services.flatMap((s) => s.series.map((p) => p.errorRate ?? 0)));
  const label = { worse: 'Getting worse', watch: 'Watch', ok: 'Steady' };
  tbody.replaceChildren(...summary.services.map((s) => el('tr', {
    tabindex: 0,
    onclick: () => focusService(s.service),
    onkeydown: (e) => { if (e.key === 'Enter') focusService(s.service); },
  },
    el('td', {}, el('div', { class: 'svc' }, el('span', { class: 'key', style: { background: colorOf(s.service) } }), s.service), el('span', { class: 'region' }, s.region)),
    el('td', {}, c ? el('span', { class: `status ${s.status}` }, el('span', { class: 'dot' }), label[s.status]) : '—'),
    el('td', { class: 'num' }, c ? was(s.recent.errorRate, s.prior.errorRate, (v) => pct(v)) : pct(s.errorRate)),
    el('td', { class: 'num' }, c ? was(s.recent.p95, s.prior.p95, ms) : ms(s.p95Median)),
    el('td', { class: 'num' }, compact(s.requests)),
    el('td', { class: 'num' }, usd(s.cost)),
    el('td', { class: 'num' }, usd(s.costPerMillion)),
    el('td', {}, sparkline(s.series.map((p) => p.errorRate), sparkMax, s.status)),
  )));
}

function focusService(s) {
  const only = state.services.size === 1 && state.services.has(s);
  state.services = only ? new Set() : new Set([s]);
  syncChips();
  refresh();
}

// ---------- data issues ----------
async function loadIssues() {
  const { issues } = await getJSON('/api/issues');
  const link = $('#issues-link');
  link.hidden = !issues.length;
  link.textContent = `${issues.length} data issues handled`;
  link.addEventListener('click', () => { $('#issues-details').open = true; });
  const counts = issues.reduce((m, i) => ({ ...m, [i.action]: (m[i.action] ?? 0) + 1 }), {});
  $('#issues-summary').textContent = Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(' · ');
  $('#issues-list').replaceChildren(...issues.map((i) => el('li', {},
    el('span', { class: `tag ${i.action}` }, i.action),
    el('div', {},
      el('div', { class: 'where' }, [i.index != null ? `Record ${i.index + 1}` : null, i.date, i.service].filter(Boolean).join(' · ')),
      el('div', {}, i.message)))));
}

init();

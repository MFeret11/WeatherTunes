// Normals: what this time of year is usually like at a place, from 30 years of the
// same weeks (Open-Meteo's ERA5 archive), so the song can tell when today is rare
// (src/score/rare.js, RARE in mapping.js).
//
// Two corrections make today comparable with those years:
//   - Warming: each year's temperatures move along the 30-year trend to this year,
//     or most warm days would count as rare just for being recent.
//   - Model: the archive and the forecast are different weather models (the forecast's
//     skies run clearer, its downpours heavier, and its models change). So the forecast
//     model's own last FIT_YEARS of the same weeks are compared with the archive's, and
//     today's value is moved by the difference before it's ranked (onArchiveScale).
//
// Only the weeks around today are asked for, one small request a year, so a place costs
// a fraction of one long request. They're kept in this browser for half a year, but only
// once every request has been answered: with years missing, or the model correction, today
// would be ranked wrongly (or not at all) for all that time.

import { getJson } from "./weather.js";
import { clamp } from "./util.js";

const ARCHIVE_API = "https://archive-api.open-meteo.com/v1/archive";
const MODEL_API = "https://historical-forecast-api.open-meteo.com/v1/forecast";
export const NORMAL_YEARS = 30;
const FIT_YEARS = 2;          // the forecast model's most recent years, for the model correction
const MODEL_SINCE = 2022;     // the historical forecast API keeps full forecasts from here on
const HALF_WINDOW = 15;       // days either side of the half-month's middle
const ARCHIVE_LAG_DAYS = 7;   // the archive runs a few days behind
const PARALLEL = 4;          // requests at once: Open-Meteo refuses more than about 5 at a time from one visitor
const RETRY_MS = 400;         // wait before asking again for a year that was refused
const KEEP_DAYS = 180;
const MIN_WET_DAYS = 5;       // fewer wet days than this in either model: no rain correction
export const DAILY = {
  tmax: "temperature_2m_max", tmin: "temperature_2m_min", rain: "precipitation_sum",
  snow: "snowfall_sum", cloud: "cloud_cover_mean", gust: "wind_gusts_10m_max",
};
// The shares of days each stored value marks (more of them in the tails, where rarity is).
export const QUANTILES = [0.005, 0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95, 0.98, 0.99, 0.995];

const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const median = (xs) => quantile([...xs].sort((a, b) => a - b), 0.5);

/** The value a share p of the sorted values sit at or below (linear between neighbours). */
function quantile(sorted, p) {
  const x = p * (sorted.length - 1), i = Math.floor(x);
  return i + 1 < sorted.length ? sorted[i] + (sorted[i + 1] - sorted[i]) * (x - i) : sorted[i];
}

export function quantilesOf(values) {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? QUANTILES.map((p) => +quantile(s, p).toFixed(2)) : null;
}

/** About what share of days are at least v (from a quantilesOf table). No table: 1. */
export function shareAtLeast(q, v) {
  if (!q) return 1;
  const P = QUANTILES, n = q.length;
  if (v <= q[0]) return 1;
  if (v > q[n - 1]) return 1 - P[n - 1];
  const i = q.findIndex((x) => x >= v);
  return 1 - (P[i - 1] + ((P[i] - P[i - 1]) * (v - q[i - 1])) / (q[i] - q[i - 1]));
}

/** About what share of days are at most v. No table: 1. */
export function shareAtMost(q, v) {
  if (!q) return 1;
  const P = QUANTILES, n = q.length;
  if (v >= q[n - 1]) return 1;
  if (v < q[0]) return P[0];
  let i = n - 1;
  while (q[i] > v) i--;
  return P[i] + ((P[i + 1] - P[i]) * (v - q[i])) / (q[i + 1] - q[i]);
}

/** Today's forecast value moved onto the archive's scale (see the top of this file). */
export function onArchiveScale(N, k, v) {
  const fit = N.fit?.[k];
  if (fit == null) return v;
  if (k === "rain" || k === "snow") return v * fit;
  const x = v + fit;
  return k === "cloud" ? clamp(x, 0, 100) : x;
}

/**
 * The half-month a date falls in: { index 0–23, middle "MM-DD" }. The normals for it
 * cover HALF_WINDOW days either side of its middle in each year.
 */
export function periodOf(date) {
  const m = Number(date.slice(5, 7)), d = Number(date.slice(8, 10));
  const second = d > 15;
  return { index: (m - 1) * 2 + (second ? 1 : 0), middle: `${date.slice(5, 7)}-${second ? "23" : "08"}` };
}

/** The window's first and last day in a year: [start, end] as ISO dates. */
export function windowIn(year, middle) {
  const mid = Date.parse(`${year}-${middle}T00:00:00Z`);
  return [iso(mid - HALF_WINDOW * DAY), iso(mid + HALF_WINDOW * DAY)];
}

function windowUrl(api, lat, lon, year, middle) {
  const [start, end] = windowIn(year, middle);
  const q = new URLSearchParams({
    latitude: lat.toFixed(1), longitude: lon.toFixed(1), start_date: start, end_date: end,
    timezone: "auto", daily: Object.values(DAILY).join(","),
  });
  return `${api}?${q}`;
}

/** A daily response as rows: [{ year, tmax, tmin, rain, snow, cloud, gust }], complete rows only. */
export function rowsOf(daily, year) {
  const d = daily || {};
  return (d.time || []).map((_, i) => {
    const r = { year };
    for (const [k, field] of Object.entries(DAILY)) r[k] = d[field]?.[i];
    return r;
  }).filter((r) => Object.keys(DAILY).every((k) => Number.isFinite(r[k])));
}

/**
 * The normals from the archive's rows and the forecast model's recent rows:
 *   q         a quantilesOf table per measure (temperatures moved to `year` along their trend)
 *   fit       per measure, the model correction onArchiveScale applies
 *   wetShare  share of days with at least 1 mm
 *   days, years, period
 */
export function buildNormals(archive, model, { year, period }) {
  const q = {}, fit = {};
  for (const k of Object.keys(DAILY)) {
    let vals = archive.map((r) => r[k]);
    if (k === "tmax" || k === "tmin") {
      const ys = archive.map((r) => r.year);
      const my = ys.reduce((a, b) => a + b, 0) / ys.length, mv = vals.reduce((a, b) => a + b, 0) / vals.length;
      const den = ys.reduce((a, y) => a + (y - my) ** 2, 0);
      const slope = den ? ys.reduce((a, y, i) => a + (y - my) * (vals[i] - mv), 0) / den : 0;
      vals = vals.map((v, i) => v + slope * (year - ys[i]));
    }
    q[k] = quantilesOf(vals);
    const fitYears = new Set(model.map((r) => r.year));
    const same = archive.filter((r) => fitYears.has(r.year));
    if (!model.length || !same.length) continue;
    if (k === "rain" || k === "snow") {
      const wet = (rows) => rows.map((r) => r[k]).filter((v) => v >= 1);
      const a = wet(same), m = wet(model);
      if (a.length >= MIN_WET_DAYS && m.length >= MIN_WET_DAYS) fit[k] = +((a.reduce((x, y) => x + y, 0) / a.length) / (m.reduce((x, y) => x + y, 0) / m.length)).toFixed(3);
    } else {
      fit[k] = +(median(same.map((r) => r[k])) - median(model.map((r) => r[k]))).toFixed(2);
    }
  }
  return {
    period: period.index, years: new Set(archive.map((r) => r.year)).size, days: archive.length,
    wetShare: +(archive.filter((r) => r.rain >= 1).length / Math.max(1, archive.length)).toFixed(3),
    q, fit,
  };
}

/** Run the jobs at most `n` at a time; each result, or null if it failed. */
async function inTurn(jobs, n) {
  const out = new Array(jobs.length).fill(null);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => {
    while (next < jobs.length) {
      const i = next++;
      try { out[i] = await jobs[i](); } catch { /* left out */ }
    }
  }));
  return out;
}

function local() {
  try { return window.localStorage; } catch { return null; }
}

const inflight = new Map(); // cache key → the request under way

/**
 * The normals for a place's time of year (see buildNormals), kept in this browser for
 * KEEP_DAYS. Fails if any of the requests did, and the next call tries again. `date` is the place's own date if known; otherwise it's guessed from the
 * longitude (close enough: the normals cover half a month).
 */
export async function normalsFor(lat, lon, { date = null, fetchFn = fetch, storage = local(), now = Date.now() } = {}) {
  const today = date || iso(now + (lon / 15) * 3600000);
  const period = periodOf(today);
  const key = `wt:normals:${lat.toFixed(1)},${lon.toFixed(1)}:${period.index}`;
  try {
    const hit = storage && JSON.parse(storage.getItem(key));
    if (hit && now - hit.savedAt < KEEP_DAYS * DAY && hit.complete && hit.normals?.q) return hit.normals;
  } catch { /* fetch instead */ }
  if (inflight.has(key)) return inflight.get(key);
  const job = (async () => {
    const year = Number(today.slice(0, 4));
    const done = (y, lag) => Date.parse(windowIn(y, period.middle)[1]) <= now - lag * DAY;
    const last = done(year, ARCHIVE_LAG_DAYS) ? year : year - 1;
    const years = Array.from({ length: NORMAL_YEARS }, (_, i) => last - i);
    const modelLast = done(year, 1) ? year : year - 1;
    const fitYears = Array.from({ length: FIT_YEARS }, (_, i) => modelLast - i)
      .filter((y) => Date.parse(windowIn(y, period.middle)[0]) >= Date.parse(`${MODEL_SINCE}-01-01`) && years.includes(y));
    const get = (url) => getJson(url, fetchFn).catch(async () => {
      await new Promise((r) => setTimeout(r, RETRY_MS));
      return getJson(url, fetchFn);
    });
    const fetchRows = (api, y) => async () => rowsOf((await get(windowUrl(api, lat, lon, y, period.middle))).daily, y);
    const got = await inTurn([...years.map((y) => fetchRows(ARCHIVE_API, y)), ...fitYears.map((y) => fetchRows(MODEL_API, y))], PARALLEL);
    const missing = got.filter((rows) => !rows).length;
    if (missing) throw new Error(`${missing} of ${got.length} requests for past weather failed`);
    const archive = got.slice(0, years.length).flat();
    const model = got.slice(years.length).flat();
    if (!archive.length) throw new Error("no past weather for this place");
    const normals = buildNormals(archive, model, { year, period });
    try { storage && storage.setItem(key, JSON.stringify({ savedAt: now, complete: true, normals })); } catch { /* full */ }
    return normals;
  })();
  inflight.set(key, job);
  const landed = () => inflight.delete(key);
  job.then(landed, landed);
  return job;
}

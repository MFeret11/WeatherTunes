// Rare weather: how unusual today is for this place at this time of year, from
// 30 years of the same weeks (f.extras.normals, see src/climate.js). Pure.
//
// Each measure is ranked against those days: rain or snow this heavy, a high this
// warm, a low this cold, a sky this clear or this grey, gusts this strong. "1 in N"
// means about one day in N at this time of year is at least this far out.

import * as M from "../mapping.js";
import { clamp, mean } from "../util.js";
import { shareAtLeast, shareAtMost, onArchiveScale } from "../climate.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "early December", "mid-March", "late July" for an ISO date. */
export function timeOfYear(date) {
  const m = Number(String(date).slice(5, 7)), d = Number(String(date).slice(8, 10));
  const part = d <= 10 ? "early " : d <= 20 ? "mid-" : "late ";
  return `${part}${MONTHS[m - 1] ?? ""}`;
}

/** The hour of the largest (or smallest) value, daylight hours first when asked. */
function peakHour(H, value, { low = false, daylight = false } = {}) {
  const pool = daylight && H.some((h) => h.isDay) ? H.filter((h) => h.isDay) : H;
  const best = pool.reduce((a, h) => ((low ? value(h) < value(a) : value(h) > value(a)) ? h : a));
  return best.hour;
}

/**
 * The day's rare events, rarest first: [{ kind, oneIn, level, amount, mood, peak }].
 *   kind    wet, snow, warm, cold, clear, grey or windy
 *   oneIn   about one day in this many at this time of year is at least as far out
 *   level   1 (from RARE.levels.twist), 2 (lift) or 3 (stretch)
 *   amount  0 at the twist level to 1 at the stretch level
 *   mood    welcome (rain in a dry place, snow, a clear sky), warm, cold or strange
 *   peak    the hour it's strongest
 * Returns { events, top, period } or null when there are no normals.
 */
export function rareDay(f, stats) {
  const N = f.extras?.normals;
  const R = M.RARE;
  if (!N?.q || !(N.days >= R.minDays)) return null;
  const H = f.hours;
  const snowCm = H.reduce((a, h) => a + (h.snowfall ?? 0), 0);
  const cloud = mean(H.map((h) => h.cloud));
  const at = (k, v) => onArchiveScale(N, k, v); // today on the archive's scale
  const found = [
    // [kind, share of days at least this far out, mood, peak hour]
    ["wet", stats.precipSum >= R.minWetMm ? shareAtLeast(N.q.rain, at("rain", stats.precipSum)) : 1,
      N.wetShare < R.dryShare ? "welcome" : "strange", () => peakHour(H, (h) => h.precip)],
    ["snow", snowCm >= R.minSnowCm ? shareAtLeast(N.q.snow, at("snow", snowCm)) : 1, "welcome", () => peakHour(H, (h) => h.snowfall ?? 0)],
    ["warm", shareAtLeast(N.q.tmax, at("tmax", stats.tMax)), "warm", () => stats.tMaxHour],
    ["cold", shareAtMost(N.q.tmin, at("tmin", stats.tMin)), "cold", () => stats.tMinHour],
    ["clear", shareAtMost(N.q.cloud, at("cloud", cloud)), "welcome", () => peakHour(H, (h) => h.cloud, { low: true, daylight: true })],
    // On a wet day the grey sky is part of the rain, so it isn't counted on its own.
    ["grey", stats.precipSum >= R.minWetMm ? 1 : shareAtLeast(N.q.cloud, at("cloud", cloud)), "strange", () => peakHour(H, (h) => h.cloud, { daylight: true })],
    ["windy", shareAtLeast(N.q.gust, at("gust", stats.gustMax)), "strange", () => peakHour(H, (h) => h.gust)],
  ];
  const L = R.levels;
  const events = found
    .filter(([kind, share]) => Number.isFinite(share) && share > 0 && 1 / share >= L.twist)
    .map(([kind, share, mood, peak]) => {
      const oneIn = Math.round(1 / share);
      const level = oneIn >= L.stretch ? 3 : oneIn >= L.lift ? 2 : 1;
      const amount = +clamp(Math.log(oneIn / L.twist) / Math.log(L.stretch / L.twist), 0, 1).toFixed(3);
      return { kind, oneIn, level, amount, mood, peak: peak() };
    })
    .sort((a, b) => b.oneIn - a.oneIn || R.order.indexOf(a.kind) - R.order.indexOf(b.kind));
  // Relief: rain in a dry place (the drier the place, and the rarer the rain, the more),
  // or snow where it seldom falls. 0–1.
  const weight = (kind) => { const e = events.find((x) => x.kind === kind); return e ? 0.5 + 0.5 * e.amount : 0; };
  const dryness = stats.precipSum >= R.minWetMm ? clamp(1 - N.wetShare / R.dryShare, 0, 1) : 0;
  const relief = +Math.max(dryness ? clamp(dryness + weight("wet"), 0, 1) : 0, weight("snow")).toFixed(3);
  return { events, top: events[0] ?? null, relief, period: timeOfYear(f.date), years: N.years };
}

/** How much a kind of rare event colours the music: 0 when it isn't rare, else 0.5 (1 in 10) to 1 (1 in 100). */
export const rareWeight = (rare, kind) => {
  const e = rare?.events.find((x) => x.kind === kind);
  return e ? 0.5 + 0.5 * e.amount : 0;
};

/** True when the kind is rare today at all (level 1 or more). */
export const isRare = (rare, kind) => !!rare?.events.some((e) => e.kind === kind);


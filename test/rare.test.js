import { test, assert, equal } from "./harness.js";
import { normalizeForecast } from "../src/weather.js";
import { compose } from "../src/compose.js";
import { analyze } from "../src/score/analyze.js";
import { linerNotes, notesAsText } from "../src/score/liner.js";
import { rareDay, timeOfYear } from "../src/score/rare.js";
import { quantilesOf, shareAtLeast, shareAtMost, buildNormals, onArchiveScale, periodOf, windowIn, normalsFor, DAILY } from "../src/climate.js";
import * as M from "../src/mapping.js";

const drizzle = await (await fetch("../samples/london-drizzle.json")).json();
const spring = await (await fetch("../samples/kyoto-spring.json")).json();

// Thirty years of the same weeks, made up: `row(year, i)` gives one day's values.
function rows(row, years = [1995, 2024], perYear = 31) {
  const out = [];
  for (let y = years[0]; y <= years[1]; y++) for (let i = 0; i < perYear; i++) out.push({ year: y, ...row(y, i) });
  return out;
}
// Wide enough that London's drizzly November day is ordinary in every way but its rain.
const plain = (y, i) => ({ tmax: 5 + (i % 21), tmin: -5 + (i % 21), rain: 0, snow: 0, cloud: (i * 3) % 101, gust: 10 + ((i * 2) % 61) });
const DRY = buildNormals(rows((y, i) => ({ ...plain(y, i), rain: i === 0 && y % 3 === 0 ? 4 : 0 })), [], { year: 2025, period: periodOf("2025-11-14") });
// Highs here never pass 14 °C.
const COOL = buildNormals(rows((y, i) => ({ ...plain(y, i), tmax: 5 + (i % 10) })), [], { year: 2025, period: periodOf("2025-11-14") });
const WET = buildNormals(rows((y, i) => ({ ...plain(y, i), rain: i % 2 ? 0 : 5 + (i % 7) * 4 })), [], { year: 2025, period: periodOf("2025-11-14") });
const withNormals = (r, normals, date) => {
  const x = structuredClone(r);
  if (date) x.daily.time = [date];
  x.extras = { ...(x.extras || {}), normals };
  return normalizeForecast(x);
};

// ---- climate.js --------------------------------------------------------------

test("shares of days at least or at most a value, from the quantile table", () => {
  const q = quantilesOf(Array.from({ length: 1000 }, (_, i) => i + 1));
  assert(Math.abs(shareAtLeast(q, 950) - 0.05) < 0.003, `top 5%: ${shareAtLeast(q, 950)}`);
  assert(Math.abs(shareAtMost(q, 20) - 0.02) < 0.003, `bottom 2%: ${shareAtMost(q, 20)}`);
  equal(shareAtLeast(q, 0), 1, "below everything: every day is at least this");
  assert(shareAtLeast(q, 5000) < 0.0051, "beyond the table: as rare as the last step");
  equal(shareAtLeast(null, 3), 1, "no table: never rare");
  const rain = quantilesOf([...Array(900).fill(0), ...Array.from({ length: 100 }, (_, i) => i / 4)]);
  equal(shareAtLeast(rain, 0), 1, "a dry day is never a rare amount of rain");
});

test("normals move temperatures along their trend to this year, and correct the model", () => {
  const warming = rows((y, i) => ({ ...plain(y, 0), cloud: 40, tmax: 10 + 0.1 * (y - 1995) + (i % 3) / 10 }));
  const model = rows((y, i) => ({ ...plain(y, 0), tmax: 10 + 0.1 * (y - 1995) + (i % 3) / 10, cloud: 25 }), [2023, 2024]);
  const N = buildNormals(warming, model, { year: 2025, period: periodOf("2025-12-04") });
  const mid = N.q.tmax[6]; // the middle (QUANTILES[6] = 0.5)
  assert(Math.abs(mid - 13.1) < 0.05, `middle of the trend-adjusted highs is this year's: ${mid}`);
  equal(N.fit.cloud, 15, "the forecast model's skies run 15 points clearer here");
  equal(onArchiveScale(N, "cloud", 95), 100, "moved onto the archive's scale, and capped at 100 %");
  equal(N.years, 30);
  equal(N.days, 930);
});

test("the weeks around today: half-month periods, across the new year too", () => {
  equal(periodOf("2026-12-04"), { index: 22, middle: "12-08" });
  equal(periodOf("2026-07-20"), { index: 13, middle: "07-23" });
  equal(windowIn(2025, "12-08"), ["2025-11-23", "2025-12-23"]);
  equal(windowIn(2026, "01-08"), ["2025-12-24", "2026-01-23"]);
  equal(timeOfYear("2026-12-04"), "early December");
  equal(timeOfYear("2026-03-15"), "mid-March");
});

test("normals: one small request a year, rounded, then kept in the browser", async () => {
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    const q = new URL(url).searchParams, start = Date.parse(q.get("start_date")), end = Date.parse(q.get("end_date"));
    const time = [];
    for (let t = start; t <= end; t += 86400000) time.push(new Date(t).toISOString().slice(0, 10));
    const daily = { time };
    for (const field of Object.values(DAILY)) daily[field] = time.map(() => 5);
    return { ok: true, json: async () => ({ daily }) };
  };
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const now = Date.UTC(2026, 11, 4);
  const N = await normalsFor(33.4, -112.1, { date: "2026-12-04", fetchFn: fakeFetch, storage, now });
  const archive = calls.filter((u) => u.includes("archive-api")), model = calls.filter((u) => u.includes("historical-forecast-api"));
  equal(archive.length, 30, "thirty years");
  equal(model.length, 2, "the forecast model's last two years");
  assert(archive.every((u) => u.includes("latitude=33.4") && u.includes("longitude=-112.1")), "rounded coordinates");
  assert(archive.some((u) => u.includes("start_date=2025-11-23")) && !archive.some((u) => u.includes("start_date=2026-11-23")), "this year's weeks aren't in the archive yet");
  equal(N.days, 930);
  await normalsFor(33.4, -112.1, { date: "2026-12-04", fetchFn: fakeFetch, storage, now });
  equal(calls.length, 32, "second time from the browser's copy");
});

test("normals: an incomplete download isn't used or kept, and is asked for again next time", async () => {
  const answer = (url) => {
    const q = new URL(url).searchParams, time = [];
    for (let t = Date.parse(q.get("start_date")); t <= Date.parse(q.get("end_date")); t += 86400000) time.push(new Date(t).toISOString().slice(0, 10));
    const daily = { time };
    for (const field of Object.values(DAILY)) daily[field] = time.map(() => 5);
    return { ok: true, json: async () => ({ daily }) };
  };
  const refused = { ok: false, status: 429 };
  const now = Date.UTC(2026, 11, 4);
  for (const [what, fails] of [
    ["some years", (u) => u.includes("archive-api") && u.includes("start_date=199")],
    ["the forecast model's years", (u) => u.includes("historical-forecast-api")],
  ]) {
    const mem = new Map();
    const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
    const ask = (fetchFn) => normalsFor(33.4, -112.1, { date: "2026-12-04", fetchFn, storage, now }).catch(() => null);
    equal(await ask(async (u) => (fails(u) ? refused : answer(u))), null, `${what} missing: left out`);
    equal(mem.size, 0, `${what} missing: nothing kept`);
    equal((await ask(async (u) => answer(u)))?.years, 30, `${what} missing: complete the next time`);
    // A copy from before incomplete ones were turned away.
    const [key, kept] = [...mem][0];
    mem.set(key, JSON.stringify({ ...JSON.parse(kept), complete: undefined, normals: { ...JSON.parse(kept).normals, years: 8 } }));
    equal((await ask(async (u) => answer(u)))?.years, 30, "an old incomplete copy is replaced");
  }
});

// ---- rare.js -----------------------------------------------------------------

test("the same rain is rare and welcome in a dry place, ordinary in a wet one", () => {
  const dry = analyze(withNormals(drizzle, DRY)).rare, wet = analyze(withNormals(drizzle, WET)).rare;
  const rain = dry.events.find((e) => e.kind === "wet");
  assert(rain && rain.mood === "welcome" && rain.oneIn >= M.RARE.levels.twist, `dry place: ${JSON.stringify(dry.events)}`);
  assert(dry.relief > 0.5, `relief ${dry.relief}`);
  assert(!wet.events.some((e) => e.kind === "wet"), "wet place: just another rainy day");
  equal(wet.relief, 0);
  assert(!dry.events.some((e) => e.kind === "grey"), "on a wet day the grey sky belongs to the rain");
  equal(rareDay(withNormals(drizzle, null), analyze(withNormals(drizzle, null)).stats), null, "no normals: no rarity");
  equal(analyze(withNormals(drizzle, { ...DRY, days: 100 })).rare, null, "too few days to judge");
});

test("welcome rain brightens the song; with no normals it's note-for-note the same", () => {
  const plainSong = compose(normalizeForecast(drizzle));
  const none = compose(withNormals(drizzle, null));
  equal(none.melody, plainSong.melody);
  equal(none.meta.chords, plainSong.meta.chords);
  const dry = compose(withNormals(drizzle, DRY)), wet = compose(withNormals(drizzle, WET));
  assert(dry.meta.brightness > wet.meta.brightness + 0.3, `brighter: ${dry.meta.brightness} vs ${wet.meta.brightness}`);
  equal(wet.melody, plainSong.melody, "in a wet place it's the song it always was");
  const dryHours = dry.chimes.filter((c) => c.kind === "petrichor").map((c) => c.bar);
  const H = withNormals(drizzle, DRY).hours;
  assert(dryHours.length, "petrichor");
  assert(dryHours.every((b) => H[b].precip < 0.1 && (H[b - 1].precip >= 0.1 || H[b - 2]?.precip >= 0.1)), "petrichor only just after the rain");
});

test("a 1-in-200 warm day: a chord outside the key, a pivot, then the whole song a step higher", () => {
  // Kyoto's 20.6 °C spring day, where highs never pass 14 °C, is off the chart.
  const f = withNormals(spring, COOL, "2025-11-14");
  const s = compose(f, { stretch: false });
  const turn = s.meta.rare.turn;
  equal(s.meta.rare.events[0].kind, "warm");
  assert(turn.lift && turn.pivot, "a lift");
  const t = turn.twist.bar;
  equal(s.meta.chords[t], "II", "the warm chord: major II, the raised fourth");
  equal(s.meta.chords[turn.pivot.bar], "V/II");
  const plainSong = compose(withNormals(spring, null, "2025-11-14"), { stretch: false });
  for (let b = 0; b < t; b++) equal(s.meta.chords[b], plainSong.meta.chords[b], `bar ${b} as before`);
  const twisted = new Set(plainSong.meta.twists.flatMap((x) => [x.bar, x.bar + 1]));
  for (let b = turn.lift.bar; b < M.BARS; b++) {
    if (twisted.has(b)) continue; // the plain song's own twist there gives way to the new key
    equal((s.meta.barShifts[b] - plainSong.meta.barShifts[b] + 12) % 12, M.RARE.liftSemitones, `bar ${b} lifted`);
  }
  const bells = s.chimes.filter((c) => c.kind === "rare");
  equal(bells.length, M.RARE.motif.notes);
  assert(bells.every((c, i) => i === 0 || c.midi > bells[i - 1].midi), "the bells rise");
  equal(bells[0].midi % 12, (s.meta.root + M.RARE.liftSemitones) % 12, "from the new home note");
  const last = s.melody[s.melody.length - 1];
  assert(s.meta.chordPcs[M.BARS - 1].includes(last.midi % 12), "the melody still ends on the (new) chord");
  const notes = notesAsText(linerNotes(f, analyze(f), s.meta, s, "us")).join(" ");
  assert(/fewer than 1 day in 200 here in mid-November/.test(notes) && /climbs a step into a new key/.test(notes), notes);
  assert(compose(f).meta.timeline, "the rarest days play the rare chord twice");
});

import { test, assert, equal } from "./harness.js";
import { openingPlace, forecastUrl, todayOnly, fetchForecast, fetchExtras, searchPlaces, findPlace, featuredPlace, randomPlace, RANDOM_CITIES, roundCoord, FEATURED, normalizeForecast, dewPoint, feelsLike } from "../src/weather.js";

const sample = await (await fetch("../samples/kyoto-spring.json")).json();

/** The requests for this time of year's normals (src/climate.js). */
const isNormals = (u) => u.includes("archive-api") || u.includes("historical-forecast-api");

/** One year's answer to such a request, every value 5. */
function yearOf(u) {
  const q = new URL(u).searchParams, daily = { time: [] };
  for (let t = Date.parse(q.get("start_date")); t <= Date.parse(q.get("end_date")); t += 86400000) daily.time.push(new Date(t).toISOString().slice(0, 10));
  for (const field of q.get("daily").split(",")) daily[field] = daily.time.map(() => 5);
  return { daily };
}

/** A fake fetch that records calls and answers from a function. */
function fakeFetch(answer) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const { status = 200, body } = answer(url);
    return { ok: status < 400, status, json: async () => body };
  };
  fn.calls = calls;
  return fn;
}
function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), size: () => m.size };
}

test("coordinates are rounded to 0.1° before they leave the browser", () => {
  const u = new URL(forecastUrl(39.95234, -75.16379));
  equal(u.searchParams.get("latitude"), "40.0");
  equal(u.searchParams.get("longitude"), "-75.2");
  equal(u.searchParams.get("timezone"), "auto");
  equal(u.searchParams.get("forecast_days"), "1");
  for (const v of ["temperature_2m", "precipitation_probability", "weather_code", "is_day"]) {
    assert(u.searchParams.get("hourly").includes(v), v);
  }
  equal(roundCoord(-0.04), -0);
});

test("fetchForecast normalizes, rounds and caches for an hour", async () => {
  const f1 = fakeFetch(() => ({ body: sample }));
  const storage = memoryStorage();
  const place = { name: "Kyoto, Japan", lat: 35.0116, lon: 135.7681 };
  const forecastCalls = () => f1.calls.filter((u) => u.includes("hourly=temperature_2m")).length;
  const a = await fetchForecast(place, { fetchFn: f1, storage, now: 1000 });
  equal(a.hours.length, 24);
  equal(a.name, "Kyoto, Japan");
  equal([a.lat, a.lon], [35, 135.8]);
  const b = await fetchForecast({ ...place, lat: 35.04 }, { fetchFn: f1, storage, now: 1000 + 59 * 60000 });
  equal(forecastCalls(), 1, "second call within the hour uses the cache");
  equal(b.hours, a.hours);
  await fetchForecast(place, { fetchFn: f1, storage, now: 1000 + 61 * 60000 });
  equal(forecastCalls(), 2, "stale cache refetches");
});

test("fetchForecast works with storage blocked", async () => {
  const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  const f = await fetchForecast({ name: "X", lat: 1, lon: 2 }, { fetchFn: fakeFetch(() => ({ body: sample })), storage: blocked });
  equal(f.hours.length, 24);
  const g = await fetchForecast({ name: "X", lat: 1, lon: 2 }, { fetchFn: fakeFetch(() => ({ body: sample })), storage: null });
  equal(g.hours.length, 24);
});

test("fetchForecast reports service errors and empty answers", async () => {
  let err = null;
  try { await fetchForecast({ name: "X", lat: 1, lon: 2 }, { fetchFn: fakeFetch(() => ({ status: 429, body: {} })), storage: null }); }
  catch (e) { err = e; }
  assert(err && /429/.test(err.message), "HTTP error surfaces");
  err = null;
  try { await fetchForecast({ name: "X", lat: 1, lon: 2 }, { fetchFn: fakeFetch(() => ({ body: { error: true } })), storage: null }); }
  catch (e) { err = e; }
  assert(err, "missing hourly data is an error");
});

test("searchPlaces builds readable labels and rounded coordinates", async () => {
  const body = { results: [
    { name: "Paris", admin1: "Île-de-France", country: "France", country_code: "FR", latitude: 48.85341, longitude: 2.3488 },
    { name: "Paris", admin1: "Texas", country: "United States", latitude: 33.66094, longitude: -95.55551 },
    { name: "Singapore", admin1: "Singapore", country: "Singapore", latitude: 1.28967, longitude: 103.85007 },
  ] };
  const f = fakeFetch(() => ({ body }));
  const r = await searchPlaces("  paris ", { fetchFn: f });
  equal(r.map((p) => p.label), ["Paris, Île-de-France, France", "Paris, Texas, United States", "Singapore"]);
  equal(r[0], { name: "Paris, France", label: "Paris, Île-de-France, France", region: "Île-de-France", country: "France", lat: 48.9, lon: 2.3, cc: "FR" });
  equal(new URL(f.calls[0]).searchParams.get("name"), "paris");
  equal(await searchPlaces("p", { fetchFn: f }), [], "one letter doesn't search");
  equal(f.calls.length, 1);
  equal(await searchPlaces("zzzz", { fetchFn: fakeFetch(() => ({ body: {} })) }), [], "no results");
});

test("findPlace picks among same-named places by what follows the comma", async () => {
  const body = { results: [
    { name: "Paris", admin1: "Île-de-France", country: "France", country_code: "FR", latitude: 48.85, longitude: 2.35 },
    { name: "Paris", admin1: "Texas", country: "United States", country_code: "US", latitude: 33.66, longitude: -95.56 },
  ] };
  const f = fakeFetch(() => ({ body }));
  equal((await findPlace("Paris", { fetchFn: f })).region, "Île-de-France", "no comma: the first match");
  equal(new URL(f.calls[0]).searchParams.get("count"), "1");
  equal((await findPlace("Paris, Texas", { fetchFn: f })).name, "Paris, Texas", "named by its region");
  equal((await findPlace("Paris, FR", { fetchFn: f })).name, "Paris, France", "named by its country");
  equal(new URL(f.calls[1]).searchParams.get("name"), "Paris", "only the name is searched");
  equal((await findPlace("Paris, us", { fetchFn: f })).region, "Texas", "a country code");
  equal((await findPlace("paris, united", { fetchFn: f })).region, "Texas", "the start of a country name");
  equal(await findPlace("Paris, Kentucky", { fetchFn: f }), null, "nothing fits: no guess");
});

test("featured city changes daily and cycles through the list", () => {
  const a = featuredPlace(new Date(2026, 9, 23));
  const b = featuredPlace(new Date(2026, 9, 24));
  assert(a !== b, "next day, next city");
  equal(featuredPlace(new Date(2026, 9, 23, 23, 59)), a, "same all day");
  const seen = new Set();
  for (let d = 0; d < FEATURED.length; d++) seen.add(featuredPlace(new Date(2026, 0, 1 + d)).name);
  equal(seen.size, FEATURED.length);
});

test("random city: well-formed list, never repeats the current city", () => {
  const names = new Set(RANDOM_CITIES.map((p) => p.name));
  equal(names.size, RANDOM_CITIES.length, "no duplicates");
  for (const p of RANDOM_CITIES) {
    assert(Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && /^[A-Z]{2}$/.test(p.cc), p.name);
    equal(p.lat, roundCoord(p.lat), `${p.name} lat rounded`);
  }
  const first = RANDOM_CITIES[0].name;
  equal(randomPlace(null, () => 0).name, first);
  assert(randomPlace(first, () => 0).name !== first, "skips the current city");
  assert(randomPlace(first, () => 0.9999), "top of range is in bounds");
});

test("extras: air quality, Kp, holidays and recent lows come back in one shape", async () => {
  const f = fakeFetch((url) => {
    if (url.includes("air-quality")) return { body: { hourly: { us_aqi: Array(24).fill(80) } } };
    if (url.includes("swpc")) return { body: [{ time_tag: "2025-04-26T00:00:00", kp: 5.33 }] };
    if (url.includes("nager")) return { body: [{ date: "2025-04-29", name: "Shōwa Day", localName: "昭和の日", global: true, counties: null }] };
    return { status: 404, body: {} };
  });
  const x = await fetchExtras(35, 135.8, "JP", { fetchFn: f, now: Date.UTC(2025, 3, 26) });
  equal(x.aqi.length, 24);
  equal(x.kp, [{ time: "2025-04-26T00:00:00", kp: 5.33 }]);
  equal(x.holidays[0].name, "Shōwa Day");
  equal(f.calls.filter((u) => !isNormals(u)).length, 3, "air, Kp and holidays only (and the normals): the lows come with the forecast");
  for (const u of f.calls) {
    const q = new URL(u).searchParams;
    if (q.has("latitude")) assert(q.get("latitude") === "35.0" && q.get("longitude") === "135.8", `rounded: ${u}`);
  }
});

test("one forecast request brings today's hours and the recent lows", async () => {
  const u = new URL(forecastUrl(35, 135.8));
  equal(u.searchParams.get("past_days"), "60");
  assert(u.searchParams.get("daily").includes("temperature_2m_min"));
  // Three days of hours around now, 61 days of lows ending today.
  const times = Array.from({ length: 72 }, (_, i) => `2025-04-${25 + Math.floor((i + 10) / 24)}T${String((i + 10) % 24).padStart(2, "0")}:00`);
  const days = Array.from({ length: 61 }, (_, i) => new Date(Date.UTC(2025, 1, 25 + i)).toISOString().slice(0, 10));
  const combined = {
    ...sample,
    hourly: { ...sample.hourly, time: times, temperature_2m: times.map((_, i) => i) },
    daily: { time: days, sunrise: days.map((d) => `${d}T05:00`), sunset: days.map((d) => `${d}T18:30`), temperature_2m_min: days.map((_, i) => i % 2 ? 4 : 1) },
  };
  equal(days.at(-1), "2025-04-26");
  const t = todayOnly(combined);
  equal(t.hourly.time.length, 24);
  equal(t.hourly.time[0], "2025-04-26T00:00");
  equal(t.hourly.temperature_2m[0], 14, "the hour values follow their times");
  equal(t.daily.sunrise, ["2025-04-26T05:00"]);
  equal(t.minTemps.length, 60, "today's own low is left out");
  const f = fakeFetch((url) => (url.includes("api.open-meteo.com/v1/forecast") ? { body: combined } : { status: 503, body: {} }));
  const day = await fetchForecast({ name: "Kyoto", lat: 35, lon: 135.8, cc: "JP" }, { fetchFn: f, storage: null });
  equal(day.date, "2025-04-26");
  equal(day.hours.length, 24);
  equal(day.extras.minTemps.length, 60);
  equal(f.calls.filter((c) => c.includes("/v1/forecast") && !isNormals(c)).length, 1, "no separate request for the lows");
});

test("extras: a failing service is simply left out", async () => {
  const f = fakeFetch((url) => (url.includes("hourly=temperature_2m") ? { body: sample } : { status: 503, body: {} }));
  const day = await fetchForecast({ name: "Kyoto", lat: 35, lon: 135.8, cc: "JP" }, { fetchFn: f, storage: null });
  equal(day.hours.length, 24);
  equal(day.extras, { aqi: null, kp: null, holidays: null, minTemps: null, normals: null });
});

test("dew point and feels-like", () => {
  assert(Math.abs(dewPoint(30, 70) - 23.9) < 0.3, `dew ${dewPoint(30, 70)}`);
  assert(Math.abs(dewPoint(10, 100) - 10) < 0.05, "saturated air: dew point = temperature");
  assert(feelsLike(32, 80, 5) > 38, "humid heat feels hotter");
  assert(feelsLike(-5, 70, 40) < -12, "wind feels colder");
  const f = normalizeForecast(sample);
  assert(f.hours.every((h) => Number.isFinite(h.dew) && Number.isFinite(h.feels) && Number.isFinite(h.uv)), "every hour has them");
  equal(f.country, "JP");
});

test("the cache isn't used across the place's midnight", async () => {
  const storage = memoryStorage();
  const f1 = fakeFetch((url) => (url.includes("/v1/forecast") ? { body: { ...sample, utc_offset_seconds: 9 * 3600 } } : { status: 404, body: {} }));
  const calls = () => f1.calls.filter((u) => u.includes("/v1/forecast") && !isNormals(u)).length;
  const place = { name: "Kyoto, Japan", lat: 35.0, lon: 135.8 };
  const lateEvening = Date.UTC(2025, 3, 26, 14, 40); // 11:40 pm in Kyoto
  await fetchForecast(place, { fetchFn: f1, storage, now: lateEvening });
  await fetchForecast(place, { fetchFn: f1, storage, now: lateEvening + 10 * 60000 });
  equal(calls(), 1, "ten minutes later, the same evening: cached");
  await fetchForecast(place, { fetchFn: f1, storage, now: lateEvening + 30 * 60000 });
  equal(calls(), 2, "past midnight there: fetched again");
});

test("holidays around New Year are asked for both years", async () => {
  for (const y of [2025, 2026]) try { localStorage.removeItem(`wt:holidays:AU:${y}`); } catch { /* blocked */ }
  const f = fakeFetch((url) => (url.includes("nager") ? { body: [{ date: `${url.match(/Holidays\/(\d+)/)[1]}-01-01`, name: "New Year's Day", global: true }] } : { status: 404, body: {} }));
  // 7 am on 1 January 2026 in Sydney, still 31 December in UTC.
  const x = await fetchExtras(-33.9, 151.2, "AU", { fetchFn: f, now: Date.UTC(2025, 11, 31, 20) });
  equal(x.holidays.map((h) => h.date), ["2025-01-01", "2026-01-01"]);
});

test("index.html preloads exactly the modules the page imports", async () => {
  const html = await (await fetch("../index.html")).text();
  const listed = [...html.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map((m) => new URL(m[1], new URL("../", location.href)).href).sort();
  const seen = new Set();
  const walk = async (url) => {
    if (seen.has(url)) return;
    seen.add(url);
    const src = await (await fetch(url)).text();
    await Promise.all([...src.matchAll(/from\s+"(\.[^"]+)"/g)].map((m) => walk(new URL(m[1], url).href)));
  };
  const main = new URL("../src/main.js", location.href).href;
  await walk(main);
  seen.delete(main);
  equal(listed, [...seen].sort());
});

test("two requests for the same place at once share one fetch", async () => {
  const storage = memoryStorage();
  const f = fakeFetch((url) => (url.includes("/v1/forecast") ? { body: sample } : { status: 404, body: {} }));
  const place = { name: "Kyoto, Japan", lat: 35.0, lon: 135.8 };
  const [a, b] = await Promise.all([fetchForecast(place, { fetchFn: f, storage }), fetchForecast(place, { fetchFn: f, storage })]);
  equal(f.calls.filter((u) => u.includes("/v1/forecast") && !isNormals(u)).length, 1);
  equal(a.hours, b.hours);
  // A failure isn't kept: the next request tries again.
  const down = fakeFetch(() => ({ status: 503, body: {} }));
  const other = { name: "Oslo, Norway", lat: 59.9, lon: 10.8 };
  let failed = 0;
  for (let i = 0; i < 2; i++) await fetchForecast(other, { fetchFn: down, storage }).catch(() => failed++);
  equal(failed, 2);
  equal(down.calls.filter((u) => u.includes("/v1/forecast")).length, 2);
});

test("the opening place: a shared link, else the last search, else the featured city", () => {
  const q = (s) => new URLSearchParams(s);
  const saved = { kind: "search", place: { name: "Oslo, Norway", lat: 59.9, lon: 10.8, cc: "NO" } };
  equal(openingPlace(q("lat=35.0&lon=135.8&name=Kyoto&cc=jp"), saved), { kind: "link", place: { name: "Kyoto", lat: 35, lon: 135.8, cc: "JP" } });
  equal(openingPlace(q("lat=north&lon=1"), saved).kind, "search");
  equal(openingPlace(q(""), saved).place.name, "Oslo, Norway");
  equal(openingPlace(q(""), { kind: "geo" }).kind, "featured");
  equal(openingPlace(q(""), null).kind, "featured");
});

test("a recorded song's forecast is used as it was, without normals that arrived since", async () => {
  const place = { name: "Kyoto, Japan", lat: 35, lon: 135.8 };
  const raw = { ...todayOnly(sample), extras: { aqi: null, kp: null, holidays: null, minTemps: null, normals: null } };
  const kept = { getItem: () => JSON.stringify({ savedAt: Date.now(), raw }), setItem() {} };
  const f = fakeFetch((u) => ({ body: isNormals(u) ? yearOf(u) : {} }));
  equal((await fetchForecast(place, { fetchFn: f, storage: kept, addNormals: false })).extras.normals, null);
  equal(f.calls.length, 0, "nothing asked for");
  assert((await fetchForecast(place, { fetchFn: f, storage: kept })).extras.normals?.q, "otherwise they're added");
});

test("the morning render can wait longer for the optional services", async () => {
  const slow = async (u) => {
    if (isNormals(u)) await new Promise((r) => setTimeout(r, 20));
    return { ok: true, status: 200, json: async () => (isNormals(u) ? yearOf(u) : sample) };
  };
  const place = { name: "Elsewhere", lat: 12.3, lon: 45.6 };
  equal((await fetchForecast(place, { fetchFn: slow, storage: null, extrasMs: 5 })).extras.normals, null, "too slow: left out");
  assert((await fetchForecast({ ...place, lat: 13.3 }, { fetchFn: slow, storage: null, extrasMs: 5000 })).extras.normals?.q, "waited for");
});

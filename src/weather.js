// Open-Meteo access: today's forecast for a place, city search, and turning a
// /v1/forecast response into a clean Forecast object (exactly 24 hours, no
// nulls, plain field names).

import { normalsFor } from "./climate.js";

const FIELDS = {
  temp: "temperature_2m",
  rh: "relative_humidity_2m",
  pressure: "pressure_msl",
  wind: "wind_speed_10m",
  gust: "wind_gusts_10m",
  dir: "wind_direction_10m",
  pop: "precipitation_probability",
  precip: "precipitation",
  cloud: "cloud_cover",
  code: "weather_code",
  isDay: "is_day",
  cape: "cape",
  uv: "uv_index",
  snowDepth: "snow_depth",
  snowfall: "snowfall",
};
export const HOURLY_FIELDS = Object.values(FIELDS);
// Used only when a whole column is missing.
const DEFAULTS = { temp: 15, rh: 60, pressure: 1013, wind: 10, gust: 15, dir: 0, pop: 0, precip: 0, cloud: 50, code: 0, isDay: 1, cape: 0, uv: 0, snowDepth: 0, snowfall: 0 };
// These are categories, so gaps copy the nearest value instead of averaging.
const DISCRETE = new Set(["code", "isDay"]);

/** Fill nulls by linear interpolation (or nearest value for categories). */
function fillGaps(values, fallback, discrete) {
  const out = values.slice();
  const known = out.map((v, i) => (v == null || Number.isNaN(v) ? -1 : i)).filter((i) => i >= 0);
  if (!known.length) return out.map(() => fallback);
  for (let i = 0; i < out.length; i++) {
    if (out[i] != null && !Number.isNaN(out[i])) continue;
    const prev = known.filter((k) => k < i).pop();
    const next = known.find((k) => k > i);
    if (prev == null) out[i] = out[next];
    else if (next == null) out[i] = out[prev];
    else if (discrete) out[i] = i - prev <= next - i ? out[prev] : out[next];
    else out[i] = out[prev] + ((out[next] - out[prev]) * (i - prev)) / (next - prev);
  }
  return out;
}

function hourOf(iso) {
  // "2025-07-09T05:26" → 5.433 (local time, as returned with timezone=auto)
  const m = /T(\d\d):(\d\d)/.exec(iso || "");
  return m ? Number(m[1]) + Number(m[2]) / 60 : null;
}

/** Dew point (°C) from temperature and relative humidity (Magnus formula). */
export function dewPoint(t, rh) {
  const g = Math.log(Math.max(1, rh) / 100) + (17.62 * t) / (243.12 + t);
  return (243.12 * g) / (17.62 - g);
}

/**
 * Feels-like temperature (°C): the Australian apparent temperature, which
 * Open-Meteo also uses. Humidity makes warm air feel hotter; wind makes it feel colder.
 */
export function feelsLike(t, rh, windKmh) {
  const e = (rh / 100) * 6.105 * Math.exp((17.27 * t) / (237.7 + t)); // water vapour pressure, hPa
  return t + 0.33 * e - 0.7 * (windKmh / 3.6) - 4;
}

/**
 * Extra data from other services, in the same shape for live days and samples:
 *   aqi       24 hourly US AQI values (Open-Meteo air quality)
 *   kp        [{ time: UTC ISO, kp }] 3-hourly geomagnetic activity (NOAA SWPC / GFZ)
 *   holidays  [{ date, name, localName, global }] public holidays (Nager.Date)
 *   minTemps  the daily low (°C) of each of the previous weeks' days, oldest first
 *   normals   this time of year here over 30 years (src/climate.js), for rare weather
 * Any of them may be missing; the song simply leaves that part out.
 */
function normalizeExtras(x, date) {
  const nums = (a) => (Array.isArray(a) ? a : null);
  const aqi = nums(x?.aqi)?.slice(0, 24);
  return {
    aqi: aqi && aqi.filter((v) => Number.isFinite(v)).length >= 12 ? fillGaps(aqi.concat(Array(24 - aqi.length).fill(null)), 0, false) : null,
    kp: nums(x?.kp)?.filter((k) => Number.isFinite(k.kp) && k.time).map((k) => ({ t: Date.parse(/Z$/.test(k.time) ? k.time : k.time + "Z"), kp: k.kp })) ?? null,
    holidays: nums(x?.holidays)?.filter((hd) => hd.date === date && hd.global !== false).map((hd) => ({ name: hd.name, localName: hd.localName })) ?? null,
    minTemps: nums(x?.minTemps)?.filter((v) => Number.isFinite(v)) ?? null,
    normals: x?.normals?.q ? x.normals : null,
  };
}

export function normalizeForecast(raw, name) {
  const h = raw.hourly || {};
  const cols = {};
  for (const [key, src] of Object.entries(FIELDS)) {
    let col = (h[src] || []).slice(0, 24);
    while (col.length < 24) col.push(null);
    cols[key] = fillGaps(col, DEFAULTS[key], DISCRETE.has(key));
  }
  const hours = Array.from({ length: 24 }, (_, i) => {
    const o = { hour: i };
    for (const key of Object.keys(FIELDS)) o[key] = cols[key][i];
    o.snowDepth = Math.max(0, o.snowDepth * 100); // metres → cm
    o.dew = +dewPoint(o.temp, o.rh).toFixed(2);
    o.feels = +feelsLike(o.temp, o.rh, o.wind).toFixed(2);
    return o;
  });

  const d = raw.daily || {};
  let sunrise = hourOf(d.sunrise && d.sunrise[0]);
  let sunset = hourOf(d.sunset && d.sunset[0]);
  // Polar night or midnight sun: Open-Meteo returns equal times.
  if (sunrise != null && sunrise === sunset) sunrise = sunset = null;

  const date = (d.time && d.time[0]) || ((h.time && h.time[0]) || "").slice(0, 10);
  return {
    name: name || raw.name || "Somewhere",
    lat: raw.latitude,
    lon: raw.longitude,
    timezone: raw.timezone,
    utcOffset: Number.isFinite(raw.utc_offset_seconds) ? raw.utc_offset_seconds / 60 : 0,
    country: raw.country_code || null,
    elevation: Number.isFinite(raw.elevation) ? raw.elevation : null, // metres; null when unknown
    date,
    sunrise,
    sunset,
    hours,
    has: { uv: Array.isArray(h.uv_index), snowDepth: Array.isArray(h.snow_depth) },
    extras: normalizeExtras(raw.extras, date),
  };
}

// ---- Fetching ----------------------------------------------------------------

const FORECAST_API = "https://api.open-meteo.com/v1/forecast";
const AIR_API = "https://air-quality-api.open-meteo.com/v1/air-quality";
const KP_API = "https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json";
const HOLIDAY_API = "https://date.nager.at/api/v3/PublicHolidays";
const FROST_DAYS = 60; // how far back to look for an earlier frost
const GEOCODE_API = "https://geocoding-api.open-meteo.com/v1/search";
const CACHE_MINUTES = 60; // Open-Meteo updates hourly
const TIMEOUT_MS = 10000;
const EXTRAS_MS = 2500; // the optional services (air, Kp, holidays) hold the song up no longer than this

/** Coordinates are rounded to 0.1° (about 11 km) before they leave the browser. */
export const roundCoord = (x) => Math.round(Number(x) * 10) / 10;

export function forecastUrl(lat, lon) {
  const q = new URLSearchParams({
    latitude: roundCoord(lat).toFixed(1),
    longitude: roundCoord(lon).toFixed(1),
    hourly: Object.values(FIELDS).join(","),
    // The daily lows reach back FROST_DAYS for "first frost". Hourly is kept to
    // the three days around now (always covering all of today there), then
    // todayOnly() trims both to today.
    daily: "sunrise,sunset,temperature_2m_min",
    timezone: "auto",
    forecast_days: "1",
    past_days: String(FROST_DAYS),
    past_hours: "24",
    forecast_hours: "48",
  });
  return `${FORECAST_API}?${q}`;
}

/**
 * The combined forecast cut back to the place's own today: 24 hourly steps from
 * midnight and today's sunrise and sunset. The earlier daily lows move to
 * extras.minTemps, oldest first.
 */
export function todayOnly(raw) {
  const d = raw.daily || {}, h = raw.hourly || {};
  const days = d.time || [];
  if (days.length <= 1) return raw; // already one day (older cache or a sample)
  const today = days.length - 1;
  const date = days[today];
  const keep = (h.time || []).map((t, i) => (String(t).startsWith(date) ? i : -1)).filter((i) => i >= 0);
  const hourly = {};
  for (const [k, v] of Object.entries(h)) hourly[k] = Array.isArray(v) ? keep.map((i) => v[i]) : v;
  const daily = {};
  for (const [k, v] of Object.entries(d)) if (k !== "temperature_2m_min") daily[k] = Array.isArray(v) ? [v[today]] : v;
  const mins = d.temperature_2m_min;
  return { ...raw, hourly, daily, minTemps: Array.isArray(mins) ? mins.slice(0, today) : null };
}

export function airUrl(lat, lon) {
  const q = new URLSearchParams({
    latitude: roundCoord(lat).toFixed(1), longitude: roundCoord(lon).toFixed(1),
    hourly: "us_aqi", timezone: "auto", forecast_days: "1",
  });
  return `${AIR_API}?${q}`;
}

export async function getJson(url, fetchFn, ms = TIMEOUT_MS) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetchFn(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`weather service returned ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

function session() {
  try { return window.sessionStorage; } catch { return null; }
}

const inflight = new WeakMap(); // storage → Map(cache key → the request under way)

/**
 * Today's forecast (in the place's own time zone) as a normalized Forecast.
 * place = { name, lat, lon }. Cached for an hour per session.
 *   extrasMs    how long to wait for the optional services (see fetchExtras)
 *   addNormals  false: use a cached forecast exactly as it is, even if normals have
 *               arrived since, because a song has already been recorded from it
 */
export async function fetchForecast(place, { fetchFn = fetch, storage = session(), now = Date.now(), extrasMs = EXTRAS_MS, addNormals = true } = {}) {
  const lat = roundCoord(place.lat);
  const lon = roundCoord(place.lon);
  const key = `wt:forecast:${lat.toFixed(1)},${lon.toFixed(1)}`;
  let raw = null;
  try {
    const hit = storage && JSON.parse(storage.getItem(key));
    // Fresh, and saved on the place's same calendar day: after its midnight, "today" is a new forecast.
    const localDay = (t) => Math.floor((t + (hit.raw.utc_offset_seconds || 0) * 1000) / 86400000);
    if (hit && now - hit.savedAt < CACHE_MINUTES * 60000 && hit.raw.extras && localDay(hit.savedAt) === localDay(now)) raw = hit.raw;
  } catch { /* bad or blocked cache: fetch instead */ }
  if (!raw) {
    // A request for the same place that's already on its way is shared (warmUp() starts
    // the opening one before the rest of the page has loaded).
    const flights = storage && (inflight.get(storage) ?? inflight.set(storage, new Map()).get(storage));
    let flight = flights?.get(key);
    if (!flight) {
      flight = (async () => {
        const forecast = getJson(forecastUrl(lat, lon), fetchFn);
        const extras = fetchExtras(lat, lon, place.cc, { fetchFn, now, ms: extrasMs, after: forecast });
        const { minTemps, ...day } = todayOnly(await forecast);
        if (!day.hourly || !day.hourly.temperature_2m) throw new Error("forecast had no hourly data");
        day.extras = { ...(await extras), minTemps: minTemps ?? null };
        try { storage && storage.setItem(key, JSON.stringify({ savedAt: now, raw: day })); } catch { /* full or blocked */ }
        return day;
      })();
      const landed = () => flights?.delete(key);
      flights?.set(key, flight);
      flight.then(landed, landed);
    }
    raw = { ...(await flight) };
  } else if (addNormals && !raw.extras.normals) {
    // Kept from before the normals arrived (they're slow the first time): add them if they're in now.
    const normals = await within(normalsFor(lat, lon, { date: raw.daily?.time?.[0], fetchFn, now }), EXTRAS_MS).catch(() => null);
    if (normals) {
      raw = { ...raw, extras: { ...raw.extras, normals } };
      try { storage && storage.setItem(key, JSON.stringify({ savedAt: now, raw })); } catch { /* full or blocked */ }
    }
  }
  raw.country_code = place.cc || null;
  const f = normalizeForecast(raw, place.name);
  f.lat = lat; // the rounded values, so the song's seed matches a shared link
  f.lon = lon;
  return f;
}

/**
 * Air quality, geomagnetic activity, holidays and normals, fetched alongside the forecast
 * (the recent lows come with the forecast itself). Each is optional: a slow or failed one is left out after a few
 * seconds, so it never holds up the song.
 */
export async function fetchExtras(lat, lon, cc, { fetchFn = fetch, now = Date.now(), ms = EXTRAS_MS, after = null } = {}) {
  const quiet = (p) => p.catch(() => null);
  // The place's own date isn't known until the forecast is back, and around New Year
  // it can be a year ahead of UTC or behind it (time zones run from −12 to +14 hours).
  // So then both years are asked for; normalizeExtras() keeps the day that matches.
  const years = [...new Set([-12, 14].map((h) => new Date(now + h * 3600000).getUTCFullYear()))];
  const [air, kp, holidays, normals] = await Promise.all([
    quiet(getJson(airUrl(lat, lon), fetchFn, ms)),
    quiet(getJson(KP_API, fetchFn, ms)),
    cc ? quiet(Promise.all(years.map((y) => holidaysFor(y, cc, fetchFn, ms))).then((lists) => lists.flat())) : null,
    // The normals are many small requests, so they wait for the forecast (`after`) to be
    // back: Open-Meteo slows or refuses a visitor's requests when too many run at once.
    // They keep loading after the wait, so they're kept for next time.
    quiet(within(Promise.resolve(after).then(() => normalsFor(lat, lon, { fetchFn, now })), ms)),
  ]);
  return {
    aqi: air?.hourly?.us_aqi ?? null,
    kp: Array.isArray(kp) ? kp.map((k) => ({ time: k.time_tag, kp: k.kp })) : null,
    holidays,
    normals,
  };
}

/** p, or null if it takes longer than ms (p carries on). */
const within = (p, ms) => Promise.race([p, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);

/** A country's public holidays for a year, kept in this browser for a week. */
export async function holidaysFor(year, cc, fetchFn = fetch, ms = EXTRAS_MS) {
  const key = `wt:holidays:${cc}:${year}`;
  let store = null;
  try { store = window.localStorage; } catch { /* blocked */ }
  try {
    const hit = store && JSON.parse(store.getItem(key));
    if (hit && Date.now() - hit.savedAt < 7 * 86400000) return hit.list;
  } catch { /* fetch instead */ }
  const list = (await getJson(`${HOLIDAY_API}/${year}/${encodeURIComponent(cc)}`, fetchFn, ms))
    .map(({ date, name, localName, global }) => ({ date, name, localName, global }));
  try { store && store.setItem(key, JSON.stringify({ savedAt: Date.now(), list })); } catch { /* full */ }
  return list;
}

/** City search. Returns [{ name, label, lat, lon }], best matches first. */
export async function searchPlaces(query, { fetchFn = fetch, count = 6 } = {}) {
  const name = String(query || "").trim();
  if (name.length < 2) return [];
  const q = new URLSearchParams({ name, count: String(count), language: "en", format: "json" });
  const data = await getJson(`${GEOCODE_API}?${q}`, fetchFn);
  return (data.results || []).map((r) => {
    const parts = [r.name, r.admin1, r.country].filter((x, i, a) => x && a.indexOf(x) === i);
    return {
      name: r.country ? `${r.name}, ${r.country}` : r.name,
      label: parts.join(", "),
      region: r.admin1 || null,
      country: r.country || null,
      lat: roundCoord(r.latitude),
      lon: roundCoord(r.longitude),
      cc: r.country_code || null,
    };
  });
}

/**
 * One place from a name, for a dashboard card's city option. "Paris" is the first match;
 * "Paris, Texas", "Paris, FR" or "Portland, Oregon" pick among the matches by the part after
 * the comma (a country code, or the start of the country or region name). Null if none fits.
 */
export async function findPlace(text, { fetchFn = fetch } = {}) {
  const [name, ...rest] = String(text || "").split(",");
  const within = rest.join(",").trim().toLowerCase();
  const found = await searchPlaces(name, { fetchFn, count: within ? 20 : 1 });
  if (!within) return found[0] ?? null;
  const fits = (p) => (p.cc || "").toLowerCase() === within
    || [p.region, p.country].some((x) => (x || "").toLowerCase().startsWith(within));
  const hit = found.find(fits);
  if (!hit) return null;
  // Name it the way it was asked for when the region told it apart: "Paris, Texas".
  const byRegion = hit.region && hit.region.toLowerCase().startsWith(within) && hit.region !== hit.country;
  return byRegion ? { ...hit, name: `${hit.label.split(", ")[0]}, ${hit.region}` } : hit;
}

// "Song of the day" before someone picks a place: one city per day, in turn.
export const FEATURED = [
  { name: "Kyoto, Japan", lat: 35.0, lon: 135.8, cc: "JP" },
  { name: "Reykjavik, Iceland", lat: 64.1, lon: -21.9, cc: "IS" },
  { name: "New Orleans, United States", lat: 30.0, lon: -90.1, cc: "US" },
  { name: "Cape Town, South Africa", lat: -33.9, lon: 18.4, cc: "ZA" },
  { name: "Buenos Aires, Argentina", lat: -34.6, lon: -58.4, cc: "AR" },
  { name: "Mumbai, India", lat: 19.1, lon: 72.9, cc: "IN" },
  { name: "Vienna, Austria", lat: 48.2, lon: 16.4, cc: "AT" },
  { name: "Sydney, Australia", lat: -33.9, lon: 151.2, cc: "AU" },
  { name: "Havana, Cuba", lat: 23.1, lon: -82.4, cc: "CU" },
  { name: "Nashville, United States", lat: 36.2, lon: -86.8, cc: "US" },
  { name: "Lagos, Nigeria", lat: 6.5, lon: 3.4, cc: "NG" },
  { name: "Seoul, South Korea", lat: 37.6, lon: 127.0, cc: "KR" },
  { name: "Lisbon, Portugal", lat: 38.7, lon: -9.1, cc: "PT" },
  { name: "Anchorage, United States", lat: 61.2, lon: -149.9, cc: "US" },
];

export function featuredPlace(date = new Date()) {
  const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
  return FEATURED[day % FEATURED.length];
}

/**
 * The place the page opens on when nothing else is asked for: a shared link's place,
 * else the last city searched for, else today's featured city. { kind, place }.
 * `q` is the page's URLSearchParams; `saved` is what main.js keeps as wt:place.
 */
export function openingPlace(q, saved, date = new Date()) {
  if (q.get("lat") && q.get("lon") && Number.isFinite(+q.get("lat")) && Number.isFinite(+q.get("lon"))) {
    const cc = /^[A-Za-z]{2}$/.test(q.get("cc") || "") ? q.get("cc").toUpperCase() : null;
    return { kind: "link", place: { name: q.get("name") || "Shared place", lat: +q.get("lat"), lon: +q.get("lon"), cc } };
  }
  if (saved && saved.kind === "search" && saved.place) return { kind: "search", place: saved.place };
  return { kind: "featured", place: featuredPlace(date) };
}

/**
 * Ask for the opening place's forecast right away, while the rest of the page's code
 * is still loading (index.html calls this first). main.js then finds the request
 * under way, or already answered. Sample days and the kitchen display don't need it.
 */
export function warmUp() {
  try {
    const q = new URLSearchParams(location.search);
    if (q.has("kitchen") || q.get("sample") || q.get("local")) return;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem("wt:place")); } catch { /* blocked or bad */ }
    fetchForecast(openingPlace(q, saved).place).catch(() => {}); // main.js asks again and reports any failure
  } catch { /* the page asks again anyway */ }
}

// "Random city": the featured cities plus a spread of climates, from desert to
// monsoon to polar, so a few clicks cover very different songs.
export const RANDOM_CITIES = [
  ...FEATURED,
  { name: "Cairo, Egypt", lat: 30.0, lon: 31.2, cc: "EG" },
  { name: "Marrakesh, Morocco", lat: 31.6, lon: -8.0, cc: "MA" },
  { name: "Nairobi, Kenya", lat: -1.3, lon: 36.8, cc: "KE" },
  { name: "Addis Ababa, Ethiopia", lat: 9.0, lon: 38.7, cc: "ET" },
  { name: "Dakar, Senegal", lat: 14.7, lon: -17.4, cc: "SN" },
  { name: "Zanzibar City, Tanzania", lat: -6.2, lon: 39.2, cc: "TZ" },
  { name: "Windhoek, Namibia", lat: -22.6, lon: 17.1, cc: "NA" },
  { name: "Antananarivo, Madagascar", lat: -18.9, lon: 47.5, cc: "MG" },
  { name: "Dubai, United Arab Emirates", lat: 25.2, lon: 55.3, cc: "AE" },
  { name: "Istanbul, Turkey", lat: 41.0, lon: 29.0, cc: "TR" },
  { name: "Tbilisi, Georgia", lat: 41.7, lon: 44.8, cc: "GE" },
  { name: "Kathmandu, Nepal", lat: 27.7, lon: 85.3, cc: "NP" },
  { name: "Dhaka, Bangladesh", lat: 23.8, lon: 90.4, cc: "BD" },
  { name: "Colombo, Sri Lanka", lat: 6.9, lon: 79.9, cc: "LK" },
  { name: "Bangkok, Thailand", lat: 13.8, lon: 100.5, cc: "TH" },
  { name: "Hanoi, Vietnam", lat: 21.0, lon: 105.8, cc: "VN" },
  { name: "Singapore", lat: 1.3, lon: 103.8, cc: "SG" },
  { name: "Manila, Philippines", lat: 14.6, lon: 121.0, cc: "PH" },
  { name: "Taipei, Taiwan", lat: 25.0, lon: 121.6, cc: "TW" },
  { name: "Ulaanbaatar, Mongolia", lat: 47.9, lon: 106.9, cc: "MN" },
  { name: "Sapporo, Japan", lat: 43.1, lon: 141.4, cc: "JP" },
  { name: "Almaty, Kazakhstan", lat: 43.2, lon: 76.9, cc: "KZ" },
  { name: "Yakutsk, Russia", lat: 62.0, lon: 129.7, cc: "RU" },
  { name: "Darwin, Australia", lat: -12.5, lon: 130.8, cc: "AU" },
  { name: "Alice Springs, Australia", lat: -23.7, lon: 133.9, cc: "AU" },
  { name: "Hobart, Australia", lat: -42.9, lon: 147.3, cc: "AU" },
  { name: "Wellington, New Zealand", lat: -41.3, lon: 174.8, cc: "NZ" },
  { name: "Suva, Fiji", lat: -18.1, lon: 178.4, cc: "FJ" },
  { name: "Honolulu, United States", lat: 21.3, lon: -157.9, cc: "US" },
  { name: "Edinburgh, United Kingdom", lat: 56.0, lon: -3.2, cc: "GB" },
  { name: "Dublin, Ireland", lat: 53.3, lon: -6.3, cc: "IE" },
  { name: "Bergen, Norway", lat: 60.4, lon: 5.3, cc: "NO" },
  { name: "Tromsø, Norway", lat: 69.6, lon: 19.0, cc: "NO" },
  { name: "Helsinki, Finland", lat: 60.2, lon: 24.9, cc: "FI" },
  { name: "Prague, Czechia", lat: 50.1, lon: 14.4, cc: "CZ" },
  { name: "Marseille, France", lat: 43.3, lon: 5.4, cc: "FR" },
  { name: "Seville, Spain", lat: 37.4, lon: -6.0, cc: "ES" },
  { name: "Naples, Italy", lat: 40.9, lon: 14.3, cc: "IT" },
  { name: "Athens, Greece", lat: 38.0, lon: 23.7, cc: "GR" },
  { name: "Nuuk, Greenland", lat: 64.2, lon: -51.7, cc: "GL" },
  { name: "Vancouver, Canada", lat: 49.3, lon: -123.1, cc: "CA" },
  { name: "Winnipeg, Canada", lat: 49.9, lon: -97.1, cc: "CA" },
  { name: "Montreal, Canada", lat: 45.5, lon: -73.6, cc: "CA" },
  { name: "Seattle, United States", lat: 47.6, lon: -122.3, cc: "US" },
  { name: "Phoenix, United States", lat: 33.4, lon: -112.1, cc: "US" },
  { name: "Denver, United States", lat: 39.7, lon: -105.0, cc: "US" },
  { name: "Chicago, United States", lat: 41.9, lon: -87.6, cc: "US" },
  { name: "Miami, United States", lat: 25.8, lon: -80.2, cc: "US" },
  { name: "Mexico City, Mexico", lat: 19.4, lon: -99.1, cc: "MX" },
  { name: "San José, Costa Rica", lat: 9.9, lon: -84.1, cc: "CR" },
  { name: "Bogotá, Colombia", lat: 4.7, lon: -74.1, cc: "CO" },
  { name: "Quito, Ecuador", lat: -0.2, lon: -78.5, cc: "EC" },
  { name: "Lima, Peru", lat: -12.0, lon: -77.0, cc: "PE" },
  { name: "Manaus, Brazil", lat: -3.1, lon: -60.0, cc: "BR" },
  { name: "Rio de Janeiro, Brazil", lat: -22.9, lon: -43.2, cc: "BR" },
  { name: "Santiago, Chile", lat: -33.4, lon: -70.7, cc: "CL" },
  { name: "Ushuaia, Argentina", lat: -54.8, lon: -68.3, cc: "AR" },
  // Places known for their weather: the wettest, hottest, coldest, windiest,
  // foggiest and stormiest towns on Earth.
  { name: "Sohra, India", lat: 25.3, lon: 91.7, cc: "IN" }, // among the wettest places on Earth
  { name: "Hilo, United States", lat: 19.7, lon: -155.1, cc: "US" }, // wettest US city
  { name: "Bogor, Indonesia", lat: -6.6, lon: 106.8, cc: "ID" }, // thunder most days of the year
  { name: "Maracaibo, Venezuela", lat: 10.7, lon: -71.6, cc: "VE" }, // Catatumbo lightning nearby
  { name: "Kuwait City, Kuwait", lat: 29.4, lon: 48.0, cc: "KW" }, // summer highs near 50 °C
  { name: "Jacobabad, Pakistan", lat: 28.3, lon: 68.4, cc: "PK" }, // heat and humidity at the limit
  { name: "Ahvaz, Iran", lat: 31.3, lon: 48.7, cc: "IR" },
  { name: "Timbuktu, Mali", lat: 16.8, lon: -3.0, cc: "ML" }, // Saharan heat and dust
  { name: "Death Valley, United States", lat: 36.5, lon: -116.9, cc: "US" }, // the hottest air ever measured
  { name: "Yuma, United States", lat: 32.7, lon: -114.6, cc: "US" }, // the sunniest city
  { name: "Arica, Chile", lat: -18.5, lon: -70.3, cc: "CL" }, // the driest city: years without rain
  { name: "Oymyakon, Russia", lat: 63.5, lon: 142.8, cc: "RU" }, // the coldest town people live in
  { name: "Norilsk, Russia", lat: 69.3, lon: 88.2, cc: "RU" }, // polar night and blizzards
  { name: "Harbin, China", lat: 45.8, lon: 126.6, cc: "CN" }, // the ice city
  { name: "Fairbanks, United States", lat: 64.8, lon: -147.7, cc: "US" },
  { name: "Utqiaġvik, United States", lat: 71.3, lon: -156.8, cc: "US" }, // two months without sunrise
  { name: "Longyearbyen, Svalbard", lat: 78.2, lon: 15.6, cc: "SJ" }, // the northernmost town
  { name: "Iqaluit, Canada", lat: 63.7, lon: -68.5, cc: "CA" },
  { name: "Mount Washington, United States", lat: 44.3, lon: -71.3, cc: "US" }, // home of the world's worst weather
  { name: "Buffalo, United States", lat: 42.9, lon: -78.9, cc: "US" }, // lake-effect snow
  { name: "Aomori, Japan", lat: 40.8, lon: 140.7, cc: "JP" }, // the snowiest city
  { name: "Oklahoma City, United States", lat: 35.5, lon: -97.5, cc: "US" }, // tornado alley
  { name: "San Juan, Puerto Rico", lat: 18.5, lon: -66.1, cc: "PR" }, // hurricane season
  { name: "Hong Kong", lat: 22.3, lon: 114.2, cc: "HK" }, // typhoons
  { name: "Naha, Japan", lat: 26.2, lon: 127.7, cc: "JP" }, // typhoon alley
  { name: "San Francisco, United States", lat: 37.8, lon: -122.4, cc: "US" }, // summer fog
  { name: "Tórshavn, Faroe Islands", lat: 62.0, lon: -6.8, cc: "FO" }, // the cloudiest capital
  { name: "Punta Arenas, Chile", lat: -53.2, lon: -70.9, cc: "CL" }, // relentless wind
  { name: "La Paz, Bolivia", lat: -16.5, lon: -68.1, cc: "BO" }, // thin air, fierce sun
  { name: "Lhasa, Tibet", lat: 29.7, lon: 91.1, cc: "CN" }, // high, dry and sunny
];

/** A random city, never the one already playing. */
export function randomPlace(currentName = null, rand = Math.random) {
  const pool = RANDOM_CITIES.filter((p) => p.name !== currentName);
  return pool[Math.floor(rand() * pool.length)];
}

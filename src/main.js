// The page: pick a place (your location, a searched city, today's featured
// city or a sample day), get today's forecast, play it, explain it.
// Or hear the place's year: the Season suite plays a typical day from each season.

import { normalizeForecast, fetchForecast, searchPlaces, findPlace, openingPlace, randomPlace, roundCoord } from "./weather.js";
import { compose } from "./compose.js";
import { hourLabel, cap, esc } from "./util.js";
import { describe } from "./describe.js";
import { Player, SAMPLE_RATE } from "./stream.js";
import { songSeconds } from "./engine.js";
import { toWav, wavName } from "./wav.js";
import { dateAt, songKey, usable, loadSong, saveSong } from "./songcache.js";
import { weatherIcon, tempColor } from "./icons.js";
import { coverArt, showFlags } from "./cover.js";
import { pressing } from "./vinyl.js";
import { CODES, SUITE } from "./mapping.js";
import { fetchSuite } from "./seasons.js";
import { renderHours } from "./hours.js";
import { sleeveBackHtml } from "./sleeve.js";

const SAMPLES = [
  ["phoenix-heat", "Phoenix · hot and clear"],
  ["kyoto-spring", "Kyoto · clear spring day"],
  ["philadelphia-autumn", "Philadelphia · crisp autumn day"],
  ["honolulu-flat", "Honolulu · breezy, even temperatures"],
  ["mcmurdo-cold", "McMurdo Station · polar night, −38 °C"],
  ["london-drizzle", "London · overcast drizzle"],
  ["mumbai-monsoon", "Mumbai · monsoon"],
  ["houston-storms", "Houston · flooding downpour"],
  ["oslo-snow", "Oslo · snowstorm"],
  ["reykjavik-wind", "Reykjavik · gale"],
];
// Your own location has no place name, so holidays use your browser's region.
const BROWSER_CC = (navigator.language || "").split("-")[1]?.toUpperCase() || null;
const KIND_LABELS = {
  featured: "Featured city",
  search: "Today in",
  link: "Today in",
  geo: "Where you are",
  sample: "Sample day",
  home: "Today's forecast",
};

const $ = (id) => document.getElementById(id);
const playBtn = $("play");
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

// Kitchen display (?kitchen): one place and its song, made ready each morning by
// tools/kitchen_render.py, and nothing else on the page. See startKitchen().
// &widget is the small version that sits on the dashboard itself.
const KITCHEN = new URLSearchParams(location.search).has("kitchen");
const WIDGET = KITCHEN && new URLSearchParams(location.search).has("widget");
document.documentElement.classList.toggle("kitchen", KITCHEN);
document.documentElement.classList.toggle("widget", WIDGET);
// &nonumbers: the widget's chart shows only the shape of the day (no temperature or
// rain numbers), for a dashboard that already shows numbers from another forecast.
const NO_NUMBERS = WIDGET && new URLSearchParams(location.search).has("nonumbers");
// &card is the full version for a dashboard card: the site's player, sized to fit its card.
const IN_CARD = KITCHEN && !WIDGET && new URLSearchParams(location.search).has("card");
document.documentElement.classList.toggle("in-card", IN_CARD);

let playing = false;
let forecast = null;
let score = null;
let current = null; // { kind, place?, sample? }
// The Season suite, while it's on: { place, movements: [{ season, date, climate, forecast, score }], index }.
// `forecast` and `score` then point at the movement on show.
let suite = null;
let loadToken = 0;
const muted = {}; // the player can mute parts; nothing on the page does since the factors went
// US-style units for US visitors (and the two other countries using °F), metric for everyone else.
const region = (navigator.language || "").split("-")[1];
// A dashboard card says which units its house uses (&units=us|metric, kitchen mode only).
const askedUnits = KITCHEN ? new URLSearchParams(location.search).get("units") : null;
let units = (["us", "metric"].includes(askedUnits) && askedUnits) || store.get("wt:units") || (["US", "LR", "MM"].includes(region) ? "us" : "metric");

// ---- Header: the lights fader, same as mferet.com (same saved "lights" and "theme") ----
// mferet.com dims smoothly; this page has only light and dark, so it switches at 50.

{
  const root = document.documentElement;
  const input = document.querySelector(".lights input");
  const label = document.querySelector(".lights-label");
  const describe = (v) => (v === 0 ? "Movie mode" : `Lights ${v}%`);
  const show = (v) => {
    input.value = v;
    input.setAttribute("aria-valuetext", describe(v));
    label.textContent = describe(v);
  };
  let level = root.dataset.theme === "dark" ? 0 : 100;
  try {
    const saved = localStorage.getItem("lights");
    // Use the saved level only if it agrees with the theme this page opened in (kitchen mode can override it).
    if (saved !== null && !isNaN(+saved) && (+saved < 50) === (root.dataset.theme === "dark")) level = +saved;
  } catch { /* private mode */ }
  input.addEventListener("input", () => {
    const v = +input.value;
    root.dataset.theme = v < 50 ? "dark" : "light";
    show(v);
    try {
      localStorage.setItem("lights", String(v));
      localStorage.setItem("theme", root.dataset.theme);
    } catch { /* private mode */ }
  });
  show(level);
}

// iPhones and iPads mute web audio in silent mode; only they need the tip.
const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
$("ios-hint").hidden = !ios;

// ---- Status line -------------------------------------------------------------

function status(text, isError = false) {
  $("status").textContent = text || "";
  $("status").classList.toggle("error", isError);
}

// ---- Loading a place ---------------------------------------------------------

/**
 * kind: featured | search | link | geo | sample | home.  place: { name, lat, lon }.  sample: fixture id.
 * storage: where fetchForecast looks for a cached forecast (the kitchen display's morning one).
 */
async function choose({ kind, place, sample, reveal = false, storage }) {
  const token = ++loadToken;
  const wasPlaying = playing;
  $("results").hidden = true;
  playBtn.disabled = true;
  dlBtn.disabled = !!rendering;
  let f;
  try {
    if (kind === "sample") {
      status("");
      f = normalizeForecast(await (await fetch(`samples/${sample}.json`)).json());
    } else {
      status(`Getting today's forecast for ${place.name}…`);
      f = await fetchForecast(place, { storage });
      status("");
    }
  } catch (e) {
    if (token !== loadToken) return;
    console.warn(e);
    if (KITCHEN) { // a far-off sample day would only confuse the kitchen
      status("Couldn't reach the weather service. Try again in a minute.", true);
      $("place-kind").textContent = "";
      return;
    }
    const fallback = SAMPLES[Math.floor(Math.random() * SAMPLES.length)][0];
    status(`Couldn't reach the weather service right now, so here's a sample day instead.`, true);
    kind = "sample";
    sample = fallback;
    try {
      f = normalizeForecast(await (await fetch(`samples/${sample}.json`)).json());
    } catch (e2) { // offline altogether: say so instead of sitting on "Loading…"
      console.warn(e2);
      if (token !== loadToken) return;
      status("Couldn't reach the weather service. Check your connection and try again.", true);
      if (!score) $("place-kind").textContent = "";
      playBtn.disabled = !score;
      return;
    }
  }
  if (token !== loadToken) return; // a newer choice won

  current = { kind, place, sample };
  suite = null;
  forecast = f;
  score = compose(forecast, { units });
  $("sample").value = kind === "sample" ? sample : "";
  render();
  rememberAndLink();
  // The finder sits below the player, so bring the new song into view if it's scrolled off.
  if (reveal && document.querySelector(".player").getBoundingClientRect().top < 0) {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.querySelector(".player").scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }
  playBtn.disabled = false;
  dlBtn.disabled = !!rendering;
  if (wasPlaying) play();
}

/** Keep the URL shareable for cities and samples. Your own location never goes in the URL. */
function rememberAndLink() {
  const url = new URL(location.href);
  for (const k of ["sample", "lat", "lon", "name", "cc"]) url.searchParams.delete(k);
  const { kind, place, sample } = current;
  url.searchParams.delete("suite");
  if (suite && kind !== "geo") url.searchParams.set("suite", "1");
  if (kind === "sample") url.searchParams.set("sample", sample);
  if (kind === "search" || kind === "link") {
    url.searchParams.set("name", place.name);
    url.searchParams.set("lat", roundCoord(place.lat).toFixed(1));
    url.searchParams.set("lon", roundCoord(place.lon).toFixed(1));
    if (place.cc) url.searchParams.set("cc", place.cc);
  }
  history.replaceState(null, "", url);
  if (kind === "search") store.set("wt:place", { kind: "search", place });
  if (kind === "geo") store.set("wt:place", { kind: "geo" });
}

// ---- Rendering -----------------------------------------------------------------

function render() {
  // Start rendering now, so Play has less to wait for. Not on the kitchen display: it
  // plays the morning's recording, and stays open all day, so it shouldn't render unasked.
  if (!KITCHEN) player.prepare(score, retro, muted);
  const m = score.meta;
  const mv = suite?.movements[suite.index];
  $("place-kind").textContent = mv ? `Season suite · ${suite.index + 1} of ${suite.movements.length}` : KIND_LABELS[current.kind];
  // "New Orleans, United States": the town large, the rest smaller (its own line on a phone).
  const [town, ...where] = m.name.split(", ");
  const part = (cls, text) => Object.assign(document.createElement("span"), { className: cls, textContent: text });
  $("place-name").replaceChildren(town, ...(where.length ? [part("pn-sep", ", "), part("pn-rest", where.join(", "))] : []));
  const date = new Date(`${m.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  $("units").textContent = units === "us" ? "Show °C" : "Show °F";
  idleLine();

  // High, low and the wettest hour, for the header line.
  const hiI = forecast.hours.reduce((b, h, i, a) => (h.temp > a[b].temp ? i : b), 0);
  const loI = forecast.hours.reduce((b, h, i, a) => (h.temp < a[b].temp ? i : b), 0);
  const wetI = forecast.hours.reduce((b, h, i, a) => (h.pop > a[b].pop ? i : b), 0);
  const wet = forecast.hours[wetI].pop;
  // The header line is the weather; the music theory lives in the liner notes.
  const whole = (c) => (units === "us" ? `${Math.round((c * 9) / 5 + 32)}\u00a0°F` : `${Math.round(c)}\u00a0°C`);
  const wetWord = weatherIcon(forecast.hours[wetI].code, 1).label === "Snow" ? "Snow" : "Rain";
  const wetText = wet >= 10 ? `${wetWord}\u00a0${wet}%` : "Dry";
  const full = (mv ? `Typical ${seasonWord(mv.season)} day · ` : "") + `${date} · High\u00a0${whole(forecast.hours[hiI].temp)} · Low\u00a0${whole(forecast.hours[loI].temp)} · ${wetText}`;
  // Phones get a compact line: no year, high and low as arrows, no units.
  const deg0 = (c) => `${Math.round(units === "us" ? (c * 9) / 5 + 32 : c)}°`;
  const shortDate = mv ? cap(seasonWord(mv.season)) : new Date(`${m.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const short = `${shortDate} · ↑${deg0(forecast.hours[hiI].temp)} ↓${deg0(forecast.hours[loI].temp)} · ${wetText}`;
  $("summary").innerHTML = `<span class="sum-full">${esc(full)}</span><span class="sum-short" aria-hidden="true">${esc(short)}</span>`;
  $("cover").innerHTML = coverArt(forecast, m);
  $("cover").style.setProperty("--label", tempColor(forecast.hours[hiI].temp));
  const vinyl = document.querySelector(".vinyl");
  const press = pressing(forecast, m);
  vinyl.style.setProperty("--label", tempColor(forecast.hours[hiI].temp));
  vinyl.style.setProperty("--disc", press.base);
  vinyl.style.setProperty("--press", press.pattern);
  vinyl.dataset.press = press.kind;
  vinyl.title = press.name;
  renderSuite();
  $("rain-key").textContent = forecast.observed ? "Rain or snow" : "Chance of rain or snow";

  renderHours($("hours"), { forecast, score, units, widget: WIDGET, noNumbers: NO_NUMBERS });
  fold($("desc"), [describe(forecast, units)], 1);
  renderChips();
}

// ---- Also today: the sky's rarer events, as small chips (the moon, air and UV are on the sleeve) ----

const CHIP = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const CHIP_ICONS = {
  eclipse: CHIP('<circle cx="12" cy="12" r="7" fill="#b5503c"/><path d="M5 12a7 7 0 0 1 7-7" stroke="currentColor" stroke-width="1.6" fill="none"/>'),
  aurora: CHIP('<path d="M3 16c3-6 5-6 7-2s4 4 6-1 4-5 5-4" stroke="#3fbf7f" stroke-width="2" fill="none" stroke-linecap="round"/><path d="M3 20c3-4 6-4 9-1s6 1 9-2" stroke="#7a6cf0" stroke-width="1.6" fill="none" stroke-linecap="round" opacity=".7"/>'),
  meteor: CHIP('<path d="M4 4l11 11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".55"/><circle cx="16.5" cy="16.5" r="3" fill="var(--sun)"/>'),
  season: CHIP('<path d="M4 18h16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M7 18a5 5 0 0 1 10 0" fill="var(--sun)"/><path d="M12 6v3M6 9.5l1.6 1.6M18 9.5l-1.6 1.6" stroke="var(--sun)" stroke-width="1.6" stroke-linecap="round"/>'),
  holiday: CHIP('<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z" fill="var(--sun)"/>'),
  snow: CHIP('<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" stroke="var(--accent-2)" stroke-width="1.6" stroke-linecap="round"/>'),
  frost: CHIP('<path d="M12 4v16M5 8l14 8M5 16l14-8" stroke="var(--accent-2)" stroke-width="1.3" stroke-linecap="round"/><circle cx="12" cy="12" r="2" fill="var(--accent-2)"/>'),
};

function renderChips() {
  const sk = score.meta.sky;
  const chips = [];
  const add = (icon, text, tone = "") => chips.push(`<li class="chip ${tone}">${icon}<span>${esc(text)}</span></li>`);
  if (sk.eclipse) add(CHIP_ICONS.eclipse, `${sk.eclipse.type === "total" ? "Total" : "Partial"} lunar eclipse · ${hourLabel(sk.eclipse.hour)}`, "event");
  const lights = forecast.lat >= 0 ? "Northern lights" : "Southern lights";
  const auroraBars = sk.aurora.map((a, b) => (a >= 0.25 ? b : -1)).filter((b) => b >= 0);
  if (auroraBars.length) add(CHIP_ICONS.aurora, `${lights} possible · Kp ${Math.round(sk.kpMax * 10) / 10}`, "event");
  else if (sk.auroraReach.some((r, b) => r >= 0.25 && sk.dark[b] >= 0.9)) add(CHIP_ICONS.aurora, `${lights} in reach, but cloudy`);
  if (sk.shower) add(CHIP_ICONS.meteor, `${sk.shower.name} meteor shower${sk.shower.peak ? " · peak" : ""}`, "event");
  if (sk.season) add(CHIP_ICONS.season, `${sk.season.name} · ${hourLabel(sk.season.hour)}`, "event");
  if (sk.holiday) add(CHIP_ICONS.holiday, sk.holiday.name, "event");
  if (sk.snowCm >= 1) add(CHIP_ICONS.snow, `${units === "us" ? `${Math.round(sk.snowCm / 2.54)} in` : `${Math.round(sk.snowCm)} cm`} of snow on the ground`);
  if (sk.firstFrost) add(CHIP_ICONS.frost, "First frost of the season", "event");
  else if (sk.frostHours.length) add(CHIP_ICONS.frost, "Frost early");
  $("extras").innerHTML = chips.join("");
}

const sleeve = $("sleeve");
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
// How long the front stays up before the sleeve turns itself over (ms).
const SLEEVE_HOLD = 2600;
let sleeveTimer = 0;
function turnSleeve(back, slow = false) {
  clearTimeout(sleeveTimer);
  sleeve.classList.toggle("turning", slow && back);
  sleeve.classList.toggle("flipped", back);
}
sleeve.querySelector(".sleeve-card").addEventListener("animationend", (e) => {
  if (e.animationName === "sleeve-turn") sleeve.classList.remove("turning");
});
/**
 * A dashboard card is too small for the liner notes, so the card (card/weathertunes-card.js)
 * lays this page over the whole dashboard while they're open. Where it can't, they open inside the card.
 */
function cardNotes(open) {
  if (!IN_CARD) return;
  document.documentElement.classList.toggle("notes-open", open);
  window.frameElement?.dispatchEvent(new CustomEvent("wt-notes", { detail: open }));
}
$("cover").addEventListener("click", () => {
  if (!score) return;
  cardNotes(true);
  sleeve.querySelector(".sleeve-front").innerHTML = coverArt(forecast, score.meta).replace(/id="cv-/g, 'id="sl-').replace(/url\(#cv-/g, "url(#sl-");
  document.querySelector(".sleeve-back").innerHTML = sleeveBackHtml({ forecast, score, extraNotes: suite ? suiteNotes() : "" });
  turnSleeve(false);
  sleeve.showModal();
  $("sleeve-close").focus();
  notesFade();
  // Picked up face first, held a moment to look at, then slowly turned over.
  if (reduceMotion()) turnSleeve(true);
  else sleeveTimer = setTimeout(() => turnSleeve(true, true), SLEEVE_HOLD);
});
// The notes scroll inside the sleeve; their bottom edge fades while there is more below.
function notesFade() {
  const n = sleeve.querySelector(".sb-notes");
  if (n) n.classList.toggle("notes-more", n.scrollTop + n.clientHeight < n.scrollHeight - 4);
}
sleeve.addEventListener("scroll", notesFade, true); // scroll doesn't bubble, so catch it on the way down
addEventListener("resize", notesFade);
$("sleeve-turn").addEventListener("click", () => turnSleeve(!sleeve.classList.contains("flipped")));
sleeve.querySelector(".sleeve-card").addEventListener("click", (e) => {
  if (!e.target.closest(".sb-notes")) turnSleeve(!sleeve.classList.contains("flipped"));
});
$("sleeve-close").addEventListener("click", () => sleeve.close());
sleeve.addEventListener("close", () => {
  clearTimeout(sleeveTimer);
  cardNotes(false);
});
// A click on the dimmed backdrop (outside the sleeve and its buttons) puts it down.
sleeve.addEventListener("click", (e) => { if (e.target === sleeve) sleeve.close(); });

// ---- Folded text: the first sentences, then "More" for the rest ------------------

const sentences = (t) => t.split(/(?<=[.!?])\s+(?=[A-Z"“])/);

/** Fill `el` with paragraphs, showing only the first `keep` sentences until "More" is pressed. */
function fold(el, paragraphs, keep) {
  const lead = sentences(paragraphs[0] ?? "");
  const shown = lead.slice(0, keep).join(" ");
  const rest = [lead.slice(keep).join(" "), ...paragraphs.slice(1)].filter(Boolean);
  const box = document.createElement("div");
  box.className = "fold";
  box.innerHTML = `<p>${esc(shown)}${rest.length ? `<span class="fold-rest">${lead.length > keep ? " " + esc(lead.slice(keep).join(" ")) : ""}</span>` : ""}</p>` +
    paragraphs.slice(1).map((t) => `<p class="fold-rest">${esc(t)}</p>`).join("") +
    (rest.length ? `<button class="more" type="button" aria-expanded="false">More</button>` : "");
  box.querySelector(".more")?.addEventListener("click", (e) => {
    const open = box.classList.toggle("open");
    e.currentTarget.setAttribute("aria-expanded", open);
    e.currentTarget.textContent = open ? "Less" : "More";
  });
  el.replaceChildren(box);
}

// ---- Season suite ----------------------------------------------------------------

/** A season's name inside a sentence: "summer", but months stay "Dec–Feb". */
const seasonWord = (season) => (/^[A-Z][a-z]+$/.test(season.name) ? season.name.toLowerCase() : season.name);

/** How often it rains or snows in a season, in words. */
function wetWords(share) {
  if (share < 0.08) return "it seldom rains or snows";
  if (share >= 0.65) return "it rains or snows most days";
  if (share >= 0.42) return "it rains or snows about every other day";
  return `it rains or snows about one day in ${Math.round(1 / share)}`;
}

const longDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });

/** The suite's opening liner notes (HTML, for the back of the sleeve): what it is, then a line per season. */
function suiteNotes() {
  const mv = suite.movements;
  const years = Math.min(...mv.map((x) => x.climate.years));
  const town = suite.place.name.split(",")[0];
  const around = (c) => (units === "us" ? `${Math.round((c * 9) / 5 + 32)}\u00a0°F` : `${Math.round(c)}\u00a0°C`);
  const rows = mv.map((x, i) => {
    const m = x.score.meta;
    return `<li${i === suite.index ? ' class="on"' : ""}><b>${esc(x.season.name)}</b> <span>${esc(longDate(x.date))} · usually around ${around(x.climate.temp)}, and ${wetWords(x.climate.wetShare)} · ${esc(`${m.rootName} ${m.modeLabel}, ${m.bpm} BPM`)}</span></li>`;
  }).join("");
  return `<p class="suite-note">This is ${esc(town)}'s year in ${mv.length} movements. Each is a real day: the one closest to its season's usual temperature, cloud, rain and wind over the last ${years} years.</p>` +
    `<ul class="suite-list">${rows}</ul>`;
}

/** The strip of movements under the title: one button per season, the current one marked. */
function renderSuite() {
  const strip = $("movements");
  const btn = $("suite");
  btn.setAttribute("aria-pressed", String(!!suite));
  btn.querySelector("span").textContent = suite ? "Back to today" : "Season suite";
  btn.title = suite ? "Back to this place's forecast for today." : "This place's year: a typical day from each season, played as one piece.";
  strip.hidden = !suite;
  if (!suite) { strip.replaceChildren(); return; }
  strip.replaceChildren(...suite.movements.map((x, i) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "movement";
    if (i === suite.index) b.setAttribute("aria-current", "true");
    const hi = Math.max(...x.forecast.hours.map((h) => h.temp));
    b.style.setProperty("--label", tempColor(hi));
    b.innerHTML = `<b>${esc(x.season.name)}</b><small>${esc(new Date(`${x.date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }))}</small>`;
    b.title = `${x.season.name}: ${longDate(x.date)}`;
    b.addEventListener("click", () => {
      showMovement(i);
      if (playing) play();
    });
    li.append(b);
    return li;
  }));
}

function showMovement(i) {
  suite.index = i;
  forecast = suite.movements[i].forecast;
  score = suite.movements[i].score;
  render();
}

async function startSuite() {
  const place = current.place ?? { name: forecast.name, lat: forecast.lat, lon: forecast.lon, cc: forecast.country };
  const token = ++loadToken;
  const btn = $("suite");
  const label = btn.querySelector("span");
  btn.disabled = playBtn.disabled = true;
  label.textContent = "Finding the seasons…";
  status("");
  try {
    const movements = await fetchSuite(place);
    if (token !== loadToken) return;
    const wasPlaying = playing;
    if (wasPlaying) stop();
    suite = { place, index: 0, today: { forecast, score }, movements: movements.map((x) => ({ ...x, score: compose(x.forecast, { units }) })) };
    showMovement(0);
    rememberAndLink();
    if (wasPlaying) play();
  } catch (e) {
    console.warn(e);
    if (token === loadToken) {
      renderSuite();
      status(`Couldn't put together ${place.name}'s seasons right now. Try again in a moment.`, true);
    }
  } finally {
    // Another place may have been picked meanwhile: that load looks after Play,
    // but this button is ours to hand back either way.
    btn.disabled = false;
    if (token === loadToken) playBtn.disabled = false;
    else renderSuite();
  }
}

/** Back to today's song for the same place. */
function endSuite() {
  const wasPlaying = playing;
  if (wasPlaying) stop();
  ({ forecast, score } = suite.today);
  suite = null;
  if (score) score = compose(forecast, { units });
  render();
  rememberAndLink();
}

$("suite").addEventListener("click", () => (suite ? endSuite() : startSuite()));

// ---- Live sky: the player darkens, rains and flashes with the hour being played ----

function skyAt(bar) {
  const card = document.querySelector(".player");
  if (bar == null) {
    card.style.removeProperty("--dim");
    card.style.removeProperty("--energy");
    card.style.removeProperty("--wet");
    card.style.removeProperty("--flakes");
    card.dataset.phase = "";
    return;
  }
  const h = forecast.hours[bar];
  card.style.setProperty("--dim", (1 - score.meta.hourBrightness[bar]).toFixed(2));
  card.style.setProperty("--energy", score.automation.energy[bar].toFixed(2));
  // Rain streaks or falling snow, heavier with the hour's precipitation.
  const fall = Math.min(1, h.precip / 4 + (h.precip > 0 ? 0.2 : 0));
  const snowing = CODES.snow.includes(h.code);
  card.style.setProperty("--wet", (snowing ? 0 : fall).toFixed(2));
  card.style.setProperty("--flakes", (snowing ? Math.max(fall, 0.25) : 0).toFixed(2));
  card.dataset.phase = score.meta.arc.phases[bar];
}

function onEvent(type) {
  if (type !== "thunder" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const f = document.querySelector(".sky .flash");
  f.classList.remove("on");
  void f.offsetWidth; // restart the animation
  f.classList.add("on");
}

let shownBar = null; // the hour the song is on, for putting the line back after a wait
function highlight(bar) {
  shownBar = bar;
  $("nowhour").classList.remove("note", "idle"); // the song needs the line now
  // The widget's chart has no hour columns: a line follows the song instead.
  const now = WIDGET && $("hours").querySelector(".wh-now");
  if (now) {
    now.hidden = bar == null;
    if (bar != null) now.style.left = `${(((bar + 0.5) / 24) * 100).toFixed(2)}%`;
  }
  for (const [i, el] of [...$("hours").querySelectorAll(".hour")].entries()) el.classList.toggle("now", i === bar);
  if (bar == null) $("nowhour").textContent = "";
  else {
    const h = forecast.hours[bar];
    $("nowhour").textContent = `${hourLabel(bar)} · ${weatherIcon(h.code, h.isDay).label} · ${units === "us" ? Math.round((h.temp * 9) / 5 + 32) + "\u00a0°F" : Math.round(h.temp) + "\u00a0°C"}`;
  }
  skyAt(bar);
}

// ---- Playback ------------------------------------------------------------------

// Songs are rendered ahead and played as audio, so phones don't have to keep up
// with the synths live (see stream.js). Play waits a moment while the start renders.
const player = new Player({
  onBar: highlight,
  onEvent,
  onWait: (waiting) => {
    if (playing) playBtn.querySelector("span").textContent = waiting ? playWaitLabel() : "Stop";
    showWait(playing && waiting);
  },
  onEnd: (error) => {
    playing = false;
    setPlayState(false);
    if (error) status("Couldn't play this song. Try again, or try Download.", true);
  },
  // The suite moved on to its next season: show that day.
  onTrack: (i) => {
    if (suite && suite.movements[i]) showMovement(i);
  },
});

window.wtPlayer = player; // lets test/smoke.html follow playback

function play() {
  playing = true;
  showPlayer();
  setPlayState(true);
  if (suite) {
    const rest = suite.movements.slice(suite.index + 1).map((x) => x.score);
    player.play(score, { retro, muted, queue: rest, track: suite.index });
  } else player.play(score, { retro, muted });
  keepKitchenSong();
}

function stop() {
  playing = false;
  player.stop();
  setPlayState(false);
}

function setPlayState(on) {
  playBtn.querySelector("span").textContent = on ? (player.isWaiting ? playWaitLabel() : "Stop") : "Play";
  document.querySelector(".player").classList.toggle("playing", on);
  showWait(on && player.isWaiting);
  kitchenIdle();
  idleLine();
}

/**
 * Before Play (on the site), the line under the buttons says how long the song is, so a
 * first-time visitor knows what they're about to hear. It's the line the song uses later.
 */
function idleLine() {
  if (KITCHEN) return;
  const line = $("nowhour");
  if (playing || line.classList.contains("note")) return line.classList.remove("idle");
  const secs = score && !suite ? Math.round(songSeconds(score)) : 0;
  const m = Math.floor(secs / 60), sec = secs % 60;
  line.textContent = secs ? `A song of ${m ? `${m} min ` : ""}${sec ? `${sec} s` : ""}`.trim() + ", one bar for each hour" : "";
  line.classList.toggle("idle", secs > 0);
}

// While a song gets ready (or catches up mid-song), the button counts down and fills
// from left to right; until the render's speed is known, a soft shimmer moves across it.
let waitTimer = null;
let shownSecs = null; // the countdown only ticks down, unless the estimate grows a lot
function waitLabel() {
  const word = player.t0 != null ? "Buffering…" : "Starting…";
  const info = player.waitInfo();
  if (!info || info.seconds == null) { shownSecs = null; return word; }
  const est = Math.ceil(info.seconds);
  shownSecs = shownSecs == null || est < shownSecs || est > shownSecs + 3 ? est : shownSecs;
  return shownSecs >= 2 ? `${word} ${shownSecs} s` : word;
}
/**
 * The dashboard card's wording: on its Play button, or over the widget's chart (the
 * widget has no Play button). Over plain http the song arrives all at once, so there's no estimate: it counts up instead.
 * Call after waitLabel(), which works out shownSecs.
 */
function composingLabel() {
  const word = player.t0 != null ? "Buffering…" : "Composing…";
  if (shownSecs != null) return shownSecs >= 2 ? `${word} ${shownSecs} s left` : word;
  const waited = Math.floor(player.waitInfo()?.waited ?? 0);
  return !window.isSecureContext && waited >= 3 ? `${word} ${waited} s so far` : word;
}
/**
 * What the Play button says while it waits. On the site it just says Stop (its fill shows
 * the progress) and the countdown goes on the line below, so the buttons never move.
 */
function playWaitLabel() {
  const label = waitLabel();
  return IN_CARD ? composingLabel() : KITCHEN ? label : "Stop";
}
function showWait(on) {
  playBtn.classList.toggle("preparing", on);
  clearInterval(waitTimer);
  $("composing").hidden = !on;
  if (!on) {
    playBtn.style.removeProperty("--prep");
    shownSecs = null;
    if (!KITCHEN) highlight(playing ? shownBar : null); // back from the countdown to the hour
    return;
  }
  const tick = () => {
    const info = player.waitInfo();
    if (info?.fraction != null) playBtn.style.setProperty("--prep", info.fraction.toFixed(3));
    else playBtn.style.removeProperty("--prep");
    playBtn.querySelector("span").textContent = playWaitLabel();
    $("composing").textContent = composingLabel();
    if (!KITCHEN) {
      $("nowhour").classList.remove("idle", "note");
      $("nowhour").textContent = composingLabel();
    }
  };
  tick();
  waitTimer = setInterval(tick, 250);
}

playBtn.addEventListener("click", () => (playing ? stop() : play()));

// ---- 32-bit mode: lighter instruments (see RETRO32 in mapping.js), so songs render faster.
// On by default for touch screens, remembered once chosen. Switching mid-song is heard
// a moment later, once the rest of the song has rendered the new way.
const retroBtn = $("retro");
// A dashboard card can choose the starting sound (&sound=full|32bit, kitchen mode only).
const askedSound = KITCHEN ? new URLSearchParams(location.search).get("sound") : null;
let retro = askedSound === "32bit" ? true : askedSound === "full" ? false
  : store.get("wt:retro") ?? matchMedia("(pointer: coarse)").matches;
retroBtn.setAttribute("aria-pressed", String(retro));
retroBtn.addEventListener("click", () => {
  retro = !retro;
  store.set("wt:retro", retro);
  retroBtn.setAttribute("aria-pressed", String(retro));
  player.update(retro, muted);
  // The button's tooltip never shows on a phone, so say what it did.
  lineNote(retro ? "32-bit on: simpler instruments, quicker to start" : "32-bit off: full instruments");
});

/** A short note on the line under the buttons (the site only), until the song needs the line. */
let noteTimer = null;
function lineNote(text) {
  if (KITCHEN) return;
  const line = $("nowhour");
  clearTimeout(noteTimer);
  line.textContent = text;
  line.classList.add("note");
  line.classList.remove("idle");
  noteTimer = setTimeout(() => {
    line.classList.remove("note");
    if (!playing) line.textContent = "";
    idleLine();
  }, 5000);
}

// ---- Download: save the song as a WAV, as it sounds now
// (32-bit mode carries over). It reuses the render Play made, if nothing's changed.
const dlBtn = $("download");
let rendering = null;
dlBtn.addEventListener("click", async () => {
  if (!score || rendering) return;
  const s = score;
  const label = dlBtn.querySelector("span");
  rendering = s;
  dlBtn.disabled = true;
  label.textContent = "Preparing…";
  try {
    // In the suite, the whole year: every movement, overlapping as they play.
    const scores = suite ? suite.movements.map((x) => x.score) : [s];
    const parts = [];
    for (const sc of scores) {
      const r = player.render(sc, retro, muted);
      await r.promise;
      if (r.error) throw r.error;
      parts.push(r.audio());
    }
    const audio = parts.length === 1 ? parts[0] : joinAudio(parts, SUITE.overlapSec);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(toWav(audio));
    a.download = suite ? wavName(`${suite.place.name.split(",")[0]} season suite`, "") : wavName(s.meta.name, s.meta.date);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    label.textContent = "Download";
  } catch (e) {
    console.warn(e);
    label.textContent = "Couldn't save, try again";
  } finally {
    rendering = null;
    dlBtn.disabled = !score;
  }
});

/** Songs one after another, each starting `overlap` seconds before the last one ends. */
function joinAudio(parts, overlap) {
  const sr = parts[0].sampleRate;
  const step = Math.round(overlap * sr);
  const length = parts.reduce((n, p) => n + p.length, 0) - step * (parts.length - 1);
  const ch = [new Float32Array(length), new Float32Array(length)];
  let at = 0;
  for (const p of parts) {
    for (let c = 0; c < 2; c++) {
      const src = p.getChannelData(c);
      for (let i = 0; i < src.length; i++) ch[c][at + i] += src[i];
    }
    at += p.length - step;
  }
  return { numberOfChannels: 2, sampleRate: sr, length, getChannelData: (c) => ch[c] };
}

// ---- Controls ----------------------------------------------------------------------

for (const [id, label] of SAMPLES) $("sample").add(new Option(label, id));
$("sample").addEventListener("change", (e) => {
  if (e.target.value) choose({ kind: "sample", sample: e.target.value, reveal: true });
});

$("units").addEventListener("click", () => {
  units = units === "us" ? "metric" : "us";
  store.set("wt:units", units);
  if (forecast) {
    // Only the wording changes; the music is identical.
    if (suite) for (const x of suite.movements) x.score = compose(x.forecast, { units });
    score = suite ? suite.movements[suite.index].score : compose(forecast, { units });
    render();
  }
});

function locate(reveal = false) {
  if (!navigator.geolocation) {
    status("This browser can't share its location. Search for a city instead.", true);
    return;
  }
  status("Finding your location…");
  navigator.geolocation.getCurrentPosition(
    (pos) => choose({ kind: "geo", place: { name: "Near you", lat: pos.coords.latitude, lon: pos.coords.longitude, cc: BROWSER_CC }, reveal }),
    (err) => {
      const blocked = err.code === err.PERMISSION_DENIED;
      status(blocked
        ? "Location access is off for this site. Search for a city instead."
        : "Couldn't find your location. Search for a city instead.", true);
    },
    { enableHighAccuracy: false, timeout: 15000, maximumAge: 3600000 },
  );
}
$("geo").addEventListener("click", () => locate(true));

// On phones the place finder sits below the player; this jumps down to it.
for (const b of document.querySelectorAll(".change-place")) b.addEventListener("click", () => {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  $("finder").scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  $("q").focus({ preventScroll: true });
});

// The site header is sticky and wraps to two rows on phones; scrolling leaves room for it.
const siteHeader = document.querySelector(".site-header");
// Phones: the links sit behind a Menu button (same as mferet.com's site.js). Without the script the nav is a swipe strip.
{
  const nav = siteHeader?.querySelector(".site-nav");
  if (nav) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "menu-btn";
    btn.setAttribute("aria-expanded", "false");
    nav.id ||= "site-nav";
    btn.setAttribute("aria-controls", nav.id);
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg><span>Menu</span>';
    nav.before(btn);
    siteHeader.classList.add("has-menu");
    const set = (open) => {
      nav.classList.toggle("open", open);
      btn.setAttribute("aria-expanded", String(open));
    };
    btn.addEventListener("click", () => set(!nav.classList.contains("open")));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && nav.classList.contains("open")) { set(false); btn.focus(); }
    });
    document.addEventListener("click", (e) => { if (!siteHeader.contains(e.target)) set(false); });
  }
}
const headRoom = () => document.documentElement.style.setProperty("--head", `${siteHeader?.offsetHeight ?? 60}px`);
headRoom();
addEventListener("resize", headRoom);

/**
 * When a song starts and the hour-by-hour chart is off screen, scroll so the cover,
 * the Stop button and the chart are all in view together.
 */
function showPlayer() {
  const card = document.querySelector(".player");
  const stage = card.querySelector(".stage");
  const top = card.getBoundingClientRect().top;
  const head = siteHeader?.offsetHeight ?? 0;
  if (top >= head && stage.getBoundingClientRect().bottom <= innerHeight) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  scrollBy({ top: top - head - 8, behavior: reduce ? "auto" : "smooth" });
}

/** A search result was chosen: clear the box and the list, then load it. */
function pickPlace(p) {
  $("q").value = "";
  $("results").replaceChildren();
  $("results").hidden = true;
  status("");
  choose({ kind: "search", place: p, reveal: true });
}

$("search").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("q").value.trim();
  const list = $("results");
  if (q.length < 2) {
    status("Type at least two letters of a city name.", true);
    return;
  }
  status(`Searching for “${q}”…`);
  try {
    const places = await searchPlaces(q);
    if (!places.length) {
      list.hidden = true;
      status(`No places found for “${q}”. Try another spelling or a nearby city.`, true);
      return;
    }
    status(places.length === 1 ? "" : `${places.length} places match. Pick one:`);
    list.replaceChildren(...places.map((p) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = p.label;
      b.addEventListener("click", () => pickPlace(p));
      li.append(b);
      return li;
    }));
    list.hidden = false;
    if (places.length === 1) pickPlace(places[0]);
    else list.querySelector("button").focus();
  } catch (err) {
    console.warn(err);
    status("City search isn't responding right now. Try again in a moment, or pick a sample day.", true);
  }
});

// A random city behaves like a searched one: shareable and remembered.
$("random").addEventListener("click", () => {
  pickPlace(randomPlace(current && current.place ? current.place.name : null));
});

// ---- Start-up: link → last place → your location (if already allowed) → featured city ----

async function geoAlreadyAllowed() {
  try {
    return (await navigator.permissions.query({ name: "geolocation" })).state === "granted";
  } catch {
    return false;
  }
}

// ---- Kitchen display ------------------------------------------------------------
// Each morning tools/kitchen_render.py saves today's forecast and the finished song
// in cache/ next to this page, so the song plays the moment it's tapped. The Home
// Assistant card (card/weathertunes-card.js) uses the same layout, but names the place
// itself and has no morning render unless &data= points at one: the song is then made
// here when it's first tapped, then kept for the rest of the day (songcache.js).
//   ?kitchen            this layout, for the place in cache/day.json
//   &lat= &lon= &name=  the place, instead of the one in day.json (&cc= its country)
//   &city=<name>        or a city to look up (the first match is used)
//   &units=us|metric    the house's units
//   &theme=light|dark   light or dark (see the script in index.html; default dark)
//   &flags=0            no flags on the cover or its back (builds without the flag files)
//   &widget             the compact version, for a dashboard card: tap anywhere to play
//   &nonumbers          with &widget: no temperature or rain numbers on the chart
//   &card               the full version for a dashboard card, sized to fit it
//   &autoplay           start playing at once, where the browser allows it
//   &return=<seconds>   when embedded (a Home Assistant dashboard), go back to the
//                       page that opened this one after that long without a song playing
//   &data=<path>        where day.json and the song are (default cache/ next to this page)
//   &entry=<path>       the page to reload through for a new day (kitchen.html, which
//                       always points at the newest copy of the app)
const kitchenQ = new URLSearchParams(location.search);
const sameSitePath = (p) => (p && /^\/[\w./%-]*$/.test(p) && !p.startsWith("//") ? p : null);
// A place in the address means there's a morning render only if &data= says where.
const KITCHEN_PLACED = kitchenQ.has("lat") || kitchenQ.has("city");
const KITCHEN_DATA = sameSitePath(kitchenQ.get("data")) || (KITCHEN_PLACED ? null : "cache");
const kitchenFile = (name) => `${KITCHEN_DATA.replace(/\/?$/, "/")}${name}`;
const KITCHEN_ENTRY = sameSitePath(kitchenQ.get("entry")?.split("?")[0]) ? kitchenQ.get("entry") : null;

/** The morning's saved day, or null if there isn't one. Fields: date, place, raw, audio. */
async function kitchenDay() {
  if (!KITCHEN_DATA) return null;
  try {
    const r = await fetch(kitchenFile("day.json"), { cache: "no-store" });
    if (!r.ok) throw new Error(`day.json: ${r.status}`);
    return await r.json();
  } catch (e) {
    console.warn(e);
    return null;
  }
}

/** The morning's song, decoded, or null. */
async function kitchenRecording(day) {
  try {
    const r = await fetch(kitchenFile(`${day.audio}?d=${day.date}`), { cache: "no-store" });
    if (!r.ok) throw new Error(`${day.audio}: ${r.status}`);
    return await decodeSong(await r.arrayBuffer());
  } catch (e) {
    console.warn(e);
    return null;
  }
}

const decodeSong = (bytes) => new OfflineAudioContext(2, 1, SAMPLE_RATE).decodeAudioData(bytes);

/** A stand-in for fetchForecast's storage that always has this forecast. */
const savedForecast = (raw) => ({ getItem: () => JSON.stringify({ savedAt: Date.now(), raw }), setItem() {} });

// The release this file belongs to (tools/build_card.py puts ?v= on every file). Songs are
// only kept in a released card, so while working on the code a change is always heard.
const RELEASE = new URL(import.meta.url).searchParams.get("v");
let toKeep = null; // { key, storage, saving }: the song to keep once it's made, if there is one

/** sessionStorage for fetchForecast, which also remembers the forecast that went through it. */
function watchedStorage() {
  const note = (text) => {
    try { seen.raw = JSON.parse(text)?.raw ?? null; } catch { seen.raw = null; }
    return text;
  };
  const seen = {
    raw: null,
    getItem(k) { return note(sessionStorage.getItem(k)); },
    setItem(k, text) { note(text); sessionStorage.setItem(k, text); },
  };
  return seen;
}

/** Once the song being played has been made, keep it for the rest of the day. */
async function keepKitchenSong() {
  const keep = toKeep;
  if (!keep || keep.saving || !keep.storage.raw) return;
  keep.saving = true;
  const mode = retro, { date, utcOffset } = forecast;
  const render = player.render(score, mode, muted); // the one play() just started
  await render.promise;
  if (!render.error) {
    const wav = await toWav(render.audio()).arrayBuffer();
    await saveSong(keep.key, { version: RELEASE, retro: mode, date, utcOffset, raw: keep.storage.raw, wav });
  } else keep.saving = false; // try again on the next tap
}

const embedded = (() => { try { return window.parent !== window && !!window.parent.history; } catch { return false; } })();
function kitchenBack() {
  try { window.parent.history.back(); } catch { /* not ours to steer */ }
}
let idleTimer = null;
function kitchenIdle() {
  clearTimeout(idleTimer);
  const secs = Number(new URLSearchParams(location.search).get("return"));
  if (KITCHEN && embedded && secs > 0 && !playing) idleTimer = setTimeout(kitchenBack, secs * 1000);
}

/**
 * The display stays open for days, so reload (when no song is playing or being read about) once the
 * morning's new day is saved, or, if it never comes, once it's well into the day.
 */
async function kitchenRefresh() {
  if (playing || sleeve.open) return;
  const shown = forecast?.date;
  const reload = () => (KITCHEN_ENTRY ? location.replace(KITCHEN_ENTRY) : location.reload());
  if (!KITCHEN_DATA) {
    // No morning render to wait for: the new day starts at the place's own midnight.
    if (!forecast) return reload(); // the first try failed (offline?): try again
    if (shown !== dateAt(forecast.utcOffset)) reload();
    return;
  }
  const day = await kitchenDay();
  const today = new Date().toLocaleDateString("en-CA");
  if (day?.date && day.date !== shown) reload();
  else if (shown !== today && new Date().getHours() >= 7) reload();
}

/**
 * The place named in the address (&lat=&lon=&name=, or &city= looked up), or null.
 * A looked-up city is remembered, so the lookup happens once per browser.
 */
async function kitchenPlace() {
  const lat = Number(kitchenQ.get("lat")), lon = Number(kitchenQ.get("lon"));
  const cc = /^[A-Za-z]{2}$/.test(kitchenQ.get("cc") ?? "") ? kitchenQ.get("cc").toUpperCase() : null;
  const city = (kitchenQ.get("city") || "").trim().slice(0, 80);
  if (city) {
    const key = `wt:city:${city.toLowerCase()}`;
    const hit = store.get(key);
    if (hit && Number.isFinite(hit.lat) && Number.isFinite(hit.lon)) return hit;
    const first = await findPlace(city);
    if (!first) throw new Error(`no place called ${city}`);
    const place = { name: first.name, lat: first.lat, lon: first.lon, cc: first.cc ?? null };
    store.set(key, place);
    return place;
  }
  if (kitchenQ.has("lat") && kitchenQ.has("lon") && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
    return { name: (kitchenQ.get("name") || "Home").slice(0, 60), lat: roundCoord(lat), lon: roundCoord(lon), cc };
  }
  return null;
}

async function startKitchen() {
  const q = new URLSearchParams(location.search);
  $("kitchen-back").hidden = !embedded || WIDGET || IN_CARD;
  // The widget is all one button: a tap anywhere plays or stops the song.
  if (WIDGET) {
    document.querySelector(".player").addEventListener("click", () => {
      if (!playBtn.disabled) playing ? stop() : play();
    });
  }
  $("kitchen-back").addEventListener("click", kitchenBack);
  kitchenIdle();
  if (q.get("flags") === "0") showFlags(false);
  setInterval(kitchenRefresh, 10 * 60 * 1000);
  let asked = null;
  try {
    asked = await kitchenPlace();
  } catch (e) {
    console.warn(e);
    $("place-kind").textContent = "";
    status(q.get("city") ? `Couldn't find a place called ${q.get("city").trim().slice(0, 80)}.` : "Couldn't look the place up. Try again in a minute.", true);
    return;
  }
  let day = await kitchenDay();
  // A morning render made for somewhere else is no use to the place that was asked for.
  const samePlace = (a, b) => roundCoord(a.lat) === roundCoord(b.lat) && roundCoord(a.lon) === roundCoord(b.lon);
  if (asked && day?.place && !samePlace(asked, day.place)) day = null;
  if (!asked && (!day || !day.place)) {
    $("place-kind").textContent = "";
    status("Today's forecast isn't ready yet.", true);
    return;
  }
  day ??= { place: asked };
  // A day from an earlier morning (the render failed): fetch and play today's live instead.
  const today = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local time
  const fresh = day.date === today && day.raw;
  let storage = fresh ? savedForecast(day.raw) : undefined;
  let recording = fresh && day.audio ? await kitchenRecording(day) : null;
  // No morning render: play the song this browser made earlier today, or keep the one it makes.
  if (asked && !fresh && RELEASE) {
    const key = songKey(asked);
    const song = await loadSong(key);
    if (usable(song, { version: RELEASE, retro })) recording = await decodeSong(song.wav).catch(() => null);
    if (recording) storage = savedForecast(song.raw);
    else toKeep = { key, storage: (storage = watchedStorage()), saving: false };
  }
  await choose({ kind: "home", place: day.place, storage });
  // Straight after choose(), before the player starts an early render of its own.
  if (recording && score && !player.adopt(score, recording)) console.warn("The saved song doesn't match today's; making it here instead.");
  if (q.has("autoplay") && score) {
    const ctx = player.wake();
    await new Promise((r) => setTimeout(r, 300));
    if (ctx.state === "running" && !playing) play();
  }
}

const q = new URLSearchParams(location.search);
const saved = store.get("wt:place");
if (KITCHEN) {
  await startKitchen();
} else if (q.get("sample") && SAMPLES.some(([id]) => id === q.get("sample"))) {
  await choose({ kind: "sample", sample: q.get("sample") });
} else if (/^[a-z0-9-]{1,40}$/.test(q.get("local") || "")) {
  // Dev only: a day from a local, unpublished tuning set (local/ordinary/, not in the repo).
  await choose({ kind: "sample", sample: `../local/ordinary/${q.get("local")}` });
} else {
  // The same choice warmUp() made (weather.js), so its forecast is already on the way.
  const opening = openingPlace(q, saved);
  await choose(opening);
  // The featured city was something to show while the browser finds you.
  if (opening.kind === "featured" && saved && saved.kind === "geo" && (await geoAlreadyAllowed())) locate();
}
if (q.get("suite") === "1" && current) startSuite();

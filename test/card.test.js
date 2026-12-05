import { test, assert, equal } from "./harness.js";
// The Home Assistant card: its options, and the app address it builds from them.
import "../card/weathertunes-card.js";

const SETTLE_MS = 1000; // as in the card
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const hass = (more = {}) => ({
  config: { latitude: 51.5074, longitude: -0.1278, location_name: "Home", country: "GB", unit_system: { temperature: "°C" }, ...more },
  themes: { darkMode: false },
});

/** A card with this config and house. Not added to the page, so its frame never loads. */
function card(config = {}, house = hass()) {
  const c = document.createElement("weathertunes-card");
  c.setConfig(config);
  c.hass = house;
  return c;
}
const frameSrc = (c) => c.shadowRoot.querySelector("iframe").getAttribute("src");
const params = (c) => new URL(frameSrc(c), location.href).searchParams;

const throws = (fn, what) => {
  try { fn(); } catch { return; }
  throw new Error(`should have been refused: ${what}`);
};

test("card: home's place is rounded to 0.1° and goes in the app's address", () => {
  const p = params(card());
  equal([p.get("lat"), p.get("lon"), p.get("name"), p.get("cc")], ["51.5", "-0.1", "Home", "GB"]);
  equal([p.get("units"), p.get("flags"), p.get("theme")], ["metric", "0", "light"]);
  assert(p.has("kitchen") && p.has("card") && !p.has("widget"), "full layout by default");
});

test("card: a city replaces home, and °F means US units", () => {
  const p = params(card({ city: " Oslo " }, hass({ unit_system: { temperature: "°F" } })));
  equal([p.get("city"), p.get("lat"), p.get("units")], ["Oslo", null, "us"]);
});

test("card: compact layout and a data folder", () => {
  const p = params(card({ layout: "compact", data: "/local/weathertunes/cache/" }));
  assert(p.has("widget") && !p.has("card"), "compact is the app's widget");
  equal(p.get("data"), "/local/weathertunes/cache/");
});

test("card: bad options are refused with a message", () => {
  throws(() => card({ layout: "huge" }), "unknown layout");
  throws(() => card({ city: 42 }), "city that isn't text");
  throws(() => card({ data: "https://example.com/x/" }), "data on another site");
  throws(() => card({ data: "//example.com/x/" }), "data on another site, no scheme");
});

test("card: no place known yet means no frame", () => {
  equal(frameSrc(card({}, hass({ latitude: null }))), null);
});

test("card: typing a city reloads the app once, after the typing stops", async () => {
  const c = card();
  const first = frameSrc(c);
  for (const typed of ["O", "Os", "Osl", "Oslo"]) c.setConfig({ city: typed });
  equal(frameSrc(c), first, "still the first address while typing");
  await wait(SETTLE_MS + 100);
  equal(params(c).get("city"), "Oslo");
});

test("card: changing back before it settles keeps the frame as it was", async () => {
  const c = card();
  const first = frameSrc(c);
  c.setConfig({ city: "Oslo" });
  c.setConfig({});
  await wait(SETTLE_MS + 100);
  equal(frameSrc(c), first);
});

test("card: a light/dark switch doesn't reload the app", async () => {
  const c = card();
  const first = frameSrc(c);
  c.hass = { ...hass(), themes: { darkMode: true } };
  await wait(SETTLE_MS + 100);
  equal(frameSrc(c), first);
});

test("card: the visual editor offers everything but the YAML-only data folder", () => {
  const names = (schema) => schema.flatMap((s) => (s.schema ? names(s.schema) : [s.name]));
  equal(names(customElements.get("weathertunes-card").getConfigForm().schema),
    ["layout", "city", "zone", "units", "theme", "colors", "sound", "hide_numbers"]);
});

const withZone = (more = {}) => ({
  ...hass(),
  states: { "zone.work": { attributes: { latitude: 40.7128, longitude: -74.006, friendly_name: "Work", ...more } } },
});

test("card: a zone's place is used, rounded, and wins over a city", () => {
  const p = params(card({ zone: "zone.work", city: "Oslo" }, withZone()));
  equal([p.get("lat"), p.get("lon"), p.get("name"), p.get("city")], ["40.7", "-74.0", "Work", null]);
});

test("card: a missing zone says so instead of showing an empty card", () => {
  const c = card({ zone: "zone.gone" }, withZone());
  const problem = c.shadowRoot.querySelector(".problem");
  assert(!problem.hidden && /zone\.gone/.test(problem.textContent), "the problem is shown");
  equal(frameSrc(c), null);
});

test("card: units, light/dark and sound can be set; auto follows Home Assistant", () => {
  const dark = { ...hass({ unit_system: { temperature: "°F" } }), themes: { darkMode: true } };
  let p = params(card({}, dark));
  equal([p.get("units"), p.get("theme"), p.get("sound")], ["us", "dark", null]);
  p = params(card({ units: "metric", theme: "light", sound: "32bit" }, dark));
  equal([p.get("units"), p.get("theme"), p.get("sound")], ["metric", "light", "32bit"]);
});

test("card: hide_numbers is for the compact layout only", () => {
  assert(params(card({ layout: "compact", hide_numbers: true })).has("nonumbers"), "compact");
  assert(!params(card({ hide_numbers: true })).has("nonumbers"), "full has no small chart");
});

test("card: more bad options are refused", () => {
  throws(() => card({ zone: "person.me" }), "a zone that isn't a zone");
  throws(() => card({ units: "imperial" }), "unknown units");
  throws(() => card({ colors: "pink" }), "unknown colours");
  throws(() => card({ hide_numbers: "yes" }), "hide_numbers that isn't true or false");
});

test("card: the theme's main colour goes to the app, and a new one doesn't reload it", async () => {
  const c = document.createElement("weathertunes-card");
  c.style.cssText = "display:none; --primary-color: #009ac7; --text-primary-color: #fff";
  document.body.append(c);
  try {
    c.setConfig({});
    c.hass = hass();
    const first = frameSrc(c);
    equal([params(c).get("accent"), params(c).get("onaccent")], ["#009ac7", "#fff"]);
    c.style.setProperty("--primary-color", "#e91e63");
    c.hass = { ...hass(), themes: { darkMode: false, theme: "pink" } };
    await wait(SETTLE_MS + 100);
    equal(frameSrc(c), first);
    c.setConfig({ colors: "weathertunes" });
    await wait(SETTLE_MS + 100);
    equal(frameSrc(c), first, "switching colours is done live too");
  } finally {
    c.remove();
  }
});

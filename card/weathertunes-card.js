// WeatherTunes card for Home Assistant dashboards.
//
//   type: custom:weathertunes-card
//   layout: compact                    # optional: just the cover and a small chart (default: full)
//   city: Paris, Texas                 # optional: another place instead of your home
//   zone: zone.work                    # optional: a zone's place instead (wins over city)
//   units: auto                        # auto (Home Assistant's) | metric | us
//   theme: auto                        # auto (the dashboard's light/dark) | light | dark
//   colors: home_assistant             # home_assistant (the theme's main colour) | weathertunes
//   sound: auto                        # auto | full | 32bit (lighter, makes the song faster)
//   hide_numbers: false                # compact layout: the chart without temperatures or rain %
//   data: /local/weathertunes/cache/   # optional, YAML only: a folder with a song rendered ahead of time
//
// The card is deliberately thin. It holds an iframe of the WeatherTunes app (the files
// next to this one) in one of two layouts, so the app's styles and
// Home Assistant's never meet, and a change in Home Assistant's frontend has very
// little here to break. Everything runs in the browser.
//
// Privacy: the home's coordinates are rounded to 0.1° (about 11 km) before they
// leave this file, and go only to the weather service (Open-Meteo), as on the site.

const VERSION = "__VERSION__"; // stamped by tools/build_card.py
const HERE = new URL(".", import.meta.url).href; // /local/community/WeatherTunes/
const APP = "wt-app.html";
const ROW_PX = 56; // a sections-view row
const ROW_GAP_PX = 8; // and the gap between two
// Each layout: the app's name for it, and its size in sections-view rows.
const LAYOUTS = {
  full: { flag: "card", rows: 8, minRows: 7, maxRows: 14 }, // the site's player and hour-by-hour chart
  compact: { flag: "widget", rows: 3, minRows: 2, maxRows: 5 }, // the cover and a small chart; tap anywhere to play
};
const DEFAULT_LAYOUT = "full";
// Options with a fixed set of answers; the first is the default.
const CHOICES = {
  units: ["auto", "metric", "us"],
  theme: ["auto", "light", "dark"],
  colors: ["home_assistant", "weathertunes"],
  sound: ["auto", "full", "32bit"],
};
// Parts of the app's address it can change while running, so a change there doesn't reload it.
const LIVE = ["theme", "accent", "onaccent"];
// While someone types a city in the visual editor, every keystroke is a new config. Wait
// this long after the last one before loading the app, so it looks up the whole name once.
const SETTLE_MS = 1000;
const heightPx = (rows) => rows * ROW_PX + (rows - 1) * ROW_GAP_PX;
const round1 = (x) => (Math.round(Number(x) * 10) / 10).toFixed(1);
const samePath = (p) => (typeof p === "string" && /^\/[\w./%-]*$/.test(p) && !p.startsWith("//") ? p : null);

class WeatherTunesCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; height: 100%; }
        ha-card { height: 100%; min-height: var(--wt-min-height); overflow: hidden; display: flex; }
        /* The frame is a popover only so it can be laid over the whole dashboard for the
           liner notes. Moving an iframe in the page would reload it and stop the song;
           opening its popover doesn't. Until then it sits in the card like any other box. */
        .frame { position: static; display: flex; flex: 1; width: auto; height: auto; max-width: none; max-height: none;
          margin: 0; padding: 0; border: 0; overflow: hidden; background: transparent; }
        .frame:popover-open { position: fixed; inset: 0; width: 100vw; height: 100dvh; }
        iframe { flex: 1; width: 100%; border: 0; display: block; background: transparent; color-scheme: normal; }
        .problem { margin: auto; padding: 16px; color: var(--secondary-text-color); text-align: center; }
        .problem[hidden], .frame[hidden] { display: none; }
      </style>
      <ha-card><p class="problem" hidden></p><div class="frame" popover="manual"><iframe title="WeatherTunes: today's forecast as music" loading="lazy"></iframe></div></ha-card>`;
    this._frame = this.shadowRoot.querySelector("iframe");
    this._problem = this.shadowRoot.querySelector(".problem");
    this._frame.addEventListener("wt-notes", (e) => this._notes(e.detail));
    this._frame.addEventListener("load", () => {
      this._notes(false); // a fresh page has no notes open
      this._theme(); // in case the theme's colours weren't known when the address was made
    });
    this._config = {};
    this._src = null; // the app's address now in the frame, without the theme
    this._pending = null; // a change of address waiting for SETTLE_MS
  }

  setConfig(config) {
    if (config.layout != null && !Object.hasOwn(LAYOUTS, config.layout)) throw new Error(`layout must be one of: ${Object.keys(LAYOUTS).join(", ")}`);
    if (config.city != null && typeof config.city !== "string") throw new Error("city must be a place name, for example: Oslo");
    if (config.zone != null && !(typeof config.zone === "string" && /^zone\.\w+$/.test(config.zone))) throw new Error("zone must be a zone entity, for example: zone.work");
    for (const [name, allowed] of Object.entries(CHOICES)) {
      if (config[name] != null && !allowed.includes(config[name])) throw new Error(`${name} must be one of: ${allowed.join(", ")}`);
    }
    if (config.hide_numbers != null && typeof config.hide_numbers !== "boolean") throw new Error("hide_numbers must be true or false");
    if (config.data != null && !samePath(config.data)) throw new Error("data must be a path on this server, for example: /local/weathertunes/cache/");
    this._config = config;
    this._themesSeen = null; // the theme options may have changed: apply them again
    this._size();
    this._update();
  }

  /** Home Assistant says which kind of view the card is in: "grid" is a sections view. */
  set layout(view) {
    this._view = view;
    this._size();
  }

  /** A sections view gives the card its height, down to minRows. Other views don't, so it takes its normal size. */
  _size() {
    const { rows, minRows } = this._layout();
    this.style.setProperty("--wt-min-height", `${heightPx(this._view === "grid" ? minRows : rows)}px`);
  }

  _layout() {
    return LAYOUTS[this._config.layout ?? DEFAULT_LAYOUT];
  }

  /** An option's value, or its default. */
  _option(name) {
    return this._config[name] ?? CHOICES[name][0];
  }

  /** Lay the app over the whole dashboard while its liner notes are open. */
  _notes(open) {
    const box = this._frame.parentElement;
    if (!box.showPopover) return; // an older browser: the notes open inside the card
    if (open !== box.matches(":popover-open")) open ? box.showPopover() : box.hidePopover();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  /** The app's address for these options, or a sentence saying why there isn't one. */
  _url() {
    const c = this._hass?.config;
    if (!c) return null;
    const q = new URLSearchParams();
    const city = (this._config.city || "").trim();
    const zone = this._config.zone && this._hass.states?.[this._config.zone];
    if (this._config.zone && !zone) return { problem: `There's no zone called ${this._config.zone}.` };
    const place = zone
      ? { lat: zone.attributes?.latitude, lon: zone.attributes?.longitude, name: zone.attributes?.friendly_name }
      : { lat: c.latitude, lon: c.longitude, name: c.location_name };
    if (city && !zone) q.set("city", city);
    else {
      if (!Number.isFinite(place.lat) || !Number.isFinite(place.lon)) return zone ? { problem: `The zone ${this._config.zone} has no location.` } : null;
      q.set("lat", round1(place.lat));
      q.set("lon", round1(place.lon));
      q.set("name", place.name || "Home");
      if (c.country) q.set("cc", c.country); // for public holidays
    }
    const units = this._option("units");
    q.set("units", units !== "auto" ? units : /F/.test(c.unit_system?.temperature || "") ? "us" : "metric");
    q.set("flags", "0");
    if (this._option("sound") !== "auto") q.set("sound", this._option("sound"));
    if (this._config.hide_numbers && this._layout() === LAYOUTS.compact) q.set("nonumbers", "1");
    if (this._config.data) q.set("data", this._config.data);
    // The rest the app can change while running (see _theme()); they're here for its first paint.
    q.set("theme", this._dark() ? "dark" : "light");
    const { accent, onAccent } = this._colors();
    if (accent) q.set("accent", accent);
    if (onAccent) q.set("onaccent", onAccent);
    const key = new URLSearchParams([...q].filter(([k]) => !LIVE.includes(k)));
    const start = `${HERE}${APP}?v=${encodeURIComponent(VERSION)}&kitchen&${this._layout().flag}&`;
    return { url: start + q, key: start + key };
  }

  _dark() {
    const theme = this._option("theme");
    return theme === "auto" ? !!this._hass?.themes?.darkMode : theme === "dark";
  }

  /** The dashboard theme's main colour and the text colour that goes on it, unless the card keeps its own. */
  _colors() {
    if (this._option("colors") !== "home_assistant" || !this.isConnected) return {};
    const style = getComputedStyle(this);
    return {
      accent: style.getPropertyValue("--primary-color").trim() || null,
      onAccent: style.getPropertyValue("--text-primary-color").trim() || null,
    };
  }

  /** Follow a light/dark switch or a new theme without reloading the app, which would cut a playing song off. */
  _theme() {
    try {
      const win = this._frame.contentWindow;
      const root = this._frame.contentDocument?.documentElement;
      if (root?.dataset.theme) root.dataset.theme = this._dark() ? "dark" : "light";
      const { accent, onAccent } = this._colors();
      win?.wtSetAccent?.(accent, onAccent);
    } catch { /* the frame is still loading */ }
  }

  _update() {
    const found = this._url();
    if (!found) return;
    this._problem.hidden = !found.problem;
    this._problem.textContent = found.problem || "";
    this._frame.parentElement.hidden = !!found.problem;
    if (found.problem) return;
    const { url, key } = found;
    clearTimeout(this._pending);
    this._pending = null;
    if (key === this._src) {
      // Home Assistant sends a new `themes` only when the theme or light/dark changes.
      if (this._hass.themes !== this._themesSeen) {
        this._themesSeen = this._hass.themes;
        this._theme();
      }
      return;
    }
    const load = () => {
      this._pending = null;
      this._src = key;
      this._frame.src = url;
    };
    // The first address loads at once; a change waits until the options stop changing.
    if (this._src == null) load();
    else this._pending = setTimeout(load, SETTLE_MS);
  }

  // Masonry view: height in units of about 50 px.
  getCardSize() {
    return Math.ceil(heightPx(this._layout().rows) / 50);
  }

  // Sections view.
  getGridOptions() {
    const { rows, minRows, maxRows } = this._layout();
    return { columns: 12, rows, min_columns: 6, min_rows: minRows, max_rows: maxRows };
  }

  static getStubConfig() {
    return {};
  }

  // The visual editor, built by Home Assistant from this description. `data` is left out
  // on purpose: it needs tools/kitchen_render.py running on a server, which a Marketplace
  // install doesn't have. It's set in YAML.
  static getConfigForm() {
    const labels = {
      layout: "Layout",
      city: "City (leave empty for your home)",
      zone: "Or a zone",
      look: "Look and sound",
      units: "Units",
      theme: "Light or dark",
      colors: "Colours",
      sound: "Sound",
      hide_numbers: "Hide the chart's numbers (compact layout)",
    };
    const helpers = {
      city: "For example Oslo. If several places share the name, add the country or region: Paris, Texas or Paris, FR.",
      zone: "Plays the forecast for one of your zones instead, such as work.",
      sound: "32-bit uses simpler instruments, so the song is ready sooner on phones and tablets.",
      hide_numbers: "Shows only the shape of the day, for a dashboard that already shows a forecast.",
    };
    const pick = (name, options) => ({ name, default: CHOICES[name][0], selector: { select: { mode: "dropdown", options } } });
    return {
      schema: [
        { name: "layout", default: DEFAULT_LAYOUT, selector: { select: { mode: "dropdown", options: [
          { value: "full", label: "Full: cover, Play button and hour-by-hour chart" },
          { value: "compact", label: "Compact: cover and a small chart" },
        ] } } },
        { name: "city", selector: { text: {} } },
        { name: "zone", selector: { entity: { domain: "zone" } } },
        { name: "look", type: "expandable", flatten: true, schema: [
          pick("units", [
            { value: "auto", label: "As set in Home Assistant" },
            { value: "metric", label: "Metric: °C, mm, km/h" },
            { value: "us", label: "US: °F, inches, mph" },
          ]),
          pick("theme", [
            { value: "auto", label: "Follow the dashboard" },
            { value: "light", label: "Always light" },
            { value: "dark", label: "Always dark" },
          ]),
          pick("colors", [
            { value: "home_assistant", label: "Match my theme" },
            { value: "weathertunes", label: "WeatherTunes purple" },
          ]),
          pick("sound", [
            { value: "auto", label: "Automatic: 32-bit on touch screens" },
            { value: "full", label: "Full instruments" },
            { value: "32bit", label: "32-bit" },
          ]),
          { name: "hide_numbers", selector: { boolean: {} } },
        ] },
      ],
      computeLabel: (s) => labels[s.name],
      computeHelper: (s) => helpers[s.name],
    };
  }
}

if (!customElements.get("weathertunes-card")) {
  customElements.define("weathertunes-card", WeatherTunesCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "weathertunes-card",
    name: "WeatherTunes",
    description: "Today's forecast, played as music. Tap the record to hear your day.",
    preview: true,
    documentationURL: "https://github.com/MFeret11/WeatherTunes#home-assistant-card",
  });
  console.info(`%c WeatherTunes card %c ${VERSION} `, "background:#1d3557;color:#fff", "background:#e9c46a;color:#000");
}

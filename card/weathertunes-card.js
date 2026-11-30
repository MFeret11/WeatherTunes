// WeatherTunes card for Home Assistant dashboards.
//
//   type: custom:weathertunes-card
//   city: Oslo                         # optional: another place instead of your home
//   data: /local/weathertunes/cache/   # optional: a folder with a song rendered ahead of time
//
// The card is deliberately thin. It holds an iframe of the WeatherTunes app in its
// compact "widget" layout (the files next to this one), so the app's styles and
// Home Assistant's never meet, and a change in Home Assistant's frontend has very
// little here to break. Everything runs in the browser.
//
// Privacy: the home's coordinates are rounded to 0.1° (about 10 km) before they
// leave this file, and go only to the weather service (Open-Meteo), as on the site.

const VERSION = "__VERSION__"; // stamped by tools/build_card.py
const HERE = new URL(".", import.meta.url).href; // /local/community/WeatherTunes/
const APP = "wt-app.html";
const ROW_PX = 56; // a sections-view row; three of them fit the cover and the chart
const round1 = (x) => (Math.round(Number(x) * 10) / 10).toFixed(1);
const samePath = (p) => (typeof p === "string" && /^\/[\w./%-]*$/.test(p) && !p.startsWith("//") ? p : null);

class WeatherTunesCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; height: 100%; }
        ha-card { height: 100%; min-height: ${ROW_PX * 3}px; overflow: hidden; display: flex; }
        iframe { flex: 1; width: 100%; min-height: ${ROW_PX * 3}px; border: 0; display: block; background: transparent; color-scheme: normal; }
      </style>
      <ha-card><iframe title="WeatherTunes: today's forecast as music" loading="lazy"></iframe></ha-card>`;
    this._frame = this.shadowRoot.querySelector("iframe");
    this._config = {};
    this._src = null;
  }

  setConfig(config) {
    if (config.city != null && typeof config.city !== "string") throw new Error("city must be a place name, for example: Oslo");
    if (config.data != null && !samePath(config.data)) throw new Error("data must be a path on this server, for example: /local/weathertunes/cache/");
    this._config = config;
    this._update();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  /** The app's address for this house. It only changes when the place or the options do. */
  _url() {
    const c = this._hass?.config;
    if (!c) return null;
    const q = new URLSearchParams();
    const city = (this._config.city || "").trim();
    if (city) q.set("city", city);
    else {
      if (!Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) return null;
      q.set("lat", round1(c.latitude));
      q.set("lon", round1(c.longitude));
      q.set("name", c.location_name || "Home");
      if (c.country) q.set("cc", c.country); // for public holidays
    }
    q.set("units", /F/.test(c.unit_system?.temperature || "") ? "us" : "metric");
    q.set("flags", "0");
    if (this._config.data) q.set("data", this._config.data);
    q.set("theme", this._dark() ? "dark" : "light"); // as it loads; later changes go through _theme()
    return `${HERE}${APP}?v=${encodeURIComponent(VERSION)}&kitchen&widget&${q}`;
  }

  _dark() {
    return !!this._hass?.themes?.darkMode;
  }

  /** Follow a light/dark switch without reloading the app, which would cut a playing song off. */
  _theme() {
    try {
      const root = this._frame.contentDocument?.documentElement;
      if (root?.dataset.theme) root.dataset.theme = this._dark() ? "dark" : "light";
    } catch { /* the frame is still loading */ }
  }

  _update() {
    const url = this._url();
    if (!url) return;
    const key = url.replace(/&theme=\w+/, "");
    if (key !== this._src) {
      this._src = key;
      this._frame.src = url;
    } else this._theme();
  }

  // Masonry view: height in units of about 50 px.
  getCardSize() {
    return 3;
  }

  // Sections view.
  getGridOptions() {
    return { columns: 12, rows: 3, min_columns: 6, min_rows: 2, max_rows: 5 };
  }

  static getStubConfig() {
    return {};
  }

  // The visual editor, built by Home Assistant from this description.
  static getConfigForm() {
    const labels = {
      city: "City (leave empty for your home)",
      data: "Folder with a song rendered ahead of time",
    };
    const helpers = {
      city: "Any place name, for example Oslo or Kyoto. The first match is used.",
      data: "Advanced, usually empty. A path on this server such as /local/weathertunes/cache/.",
    };
    return {
      schema: [
        { name: "city", selector: { text: {} } },
        { name: "data", selector: { text: {} } },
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

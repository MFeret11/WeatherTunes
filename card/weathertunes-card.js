// WeatherTunes card for Home Assistant dashboards.
//
//   type: custom:weathertunes-card
//   layout: compact                    # optional: just the cover and a small chart (default: full)
//   city: Oslo                         # optional: another place instead of your home
//   data: /local/weathertunes/cache/   # optional: a folder with a song rendered ahead of time
//
// The card is deliberately thin. It holds an iframe of the WeatherTunes app (the files
// next to this one) in one of two layouts, so the app's styles and
// Home Assistant's never meet, and a change in Home Assistant's frontend has very
// little here to break. Everything runs in the browser.
//
// Privacy: the home's coordinates are rounded to 0.1° (about 10 km) before they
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
      </style>
      <ha-card><div class="frame" popover="manual"><iframe title="WeatherTunes: today's forecast as music" loading="lazy"></iframe></div></ha-card>`;
    this._frame = this.shadowRoot.querySelector("iframe");
    this._frame.addEventListener("wt-notes", (e) => this._notes(e.detail));
    this._frame.addEventListener("load", () => this._notes(false)); // a fresh page has no notes open
    this._config = {};
    this._src = null;
  }

  setConfig(config) {
    if (config.layout != null && !Object.hasOwn(LAYOUTS, config.layout)) throw new Error(`layout must be one of: ${Object.keys(LAYOUTS).join(", ")}`);
    if (config.city != null && typeof config.city !== "string") throw new Error("city must be a place name, for example: Oslo");
    if (config.data != null && !samePath(config.data)) throw new Error("data must be a path on this server, for example: /local/weathertunes/cache/");
    this._config = config;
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
    return `${HERE}${APP}?v=${encodeURIComponent(VERSION)}&kitchen&${this._layout().flag}&${q}`;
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

  // The visual editor, built by Home Assistant from this description.
  static getConfigForm() {
    const labels = {
      layout: "Layout",
      city: "City (leave empty for your home)",
      data: "Folder with a song rendered ahead of time",
    };
    const helpers = {
      city: "Any place name, for example Oslo or Kyoto. The first match is used.",
      data: "Advanced, usually empty. A path on this server such as /local/weathertunes/cache/.",
    };
    return {
      schema: [
        { name: "layout", default: DEFAULT_LAYOUT, selector: { select: { mode: "dropdown", options: [
          { value: "full", label: "Full: cover, Play button and hour-by-hour chart" },
          { value: "compact", label: "Compact: cover and a small chart" },
        ] } } },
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

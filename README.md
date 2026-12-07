# WeatherTunes

[![CI](https://github.com/MFeret11/WeatherTunes/actions/workflows/ci.yml/badge.svg)](https://github.com/MFeret11/WeatherTunes/actions/workflows/ci.yml)

Turns a day's weather forecast into a short piece of music you can play in the browser.

Each hour of the day gets two beats (half a bar), so a song lasts about 20 seconds. The temperature curve shapes the melody, cloud and rain pick the scale (bright Lydian on sunny days down to dark Phrygian in storms), air pressure picks the key, wind sets the tempo, and rain, snow, fog and storms add their own sounds. The sky and the air play too: moonlight lifts the night, a moonrise rings a bell, auroras add a shimmering chord, meteor showers send shooting-star runs, hazy air crackles, strong sun shimmers, snow on the ground hushes the room, and frost, solstices and public holidays get their own bells. Music-theory rules keep it in tune: every note is in the scale, strong beats land on chord tones, and phrases resolve. The same place and day always gives the same song.

Every song comes with liner notes explaining why it sounds the way it does.

**Live at [mferet.com/WeatherTunes](https://mferet.com/WeatherTunes/).** Use your location or search for any city to hear today's forecast there, or try one of ten sample days. Season suite plays a place's year: a typical day from each season, back to back. It also comes as a [Home Assistant card](#home-assistant-card). Next up: a full synth panel and a play-along keyboard. See [SPEC.md](SPEC.md) for the plan.

## Home Assistant card

![WeatherTunes on a Home Assistant dashboard: the full layout with today's forecast, a Play button and the hour-by-hour chart, and the compact layout set to Reykjavik](docs/ha-card.png)

The same player works as a card on [Home Assistant](https://www.home-assistant.io/) dashboards. It plays today's forecast for your home, from the location Home Assistant already knows. It all runs in the browser showing the dashboard: there's no integration, add-on or API key, and nothing new runs on your Home Assistant server.

### Install

It needs Home Assistant 2026.11 or newer, and installs from the Marketplace (called HACS before 2026.11).

[![Open WeatherTunes in the Marketplace of your Home Assistant](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=MFeret11&repository=WeatherTunes&category=plugin)

1. Select the button above. Or, in the Marketplace, open **Add from link**, paste `https://github.com/MFeret11/WeatherTunes` and choose the type **Dashboard**. WeatherTunes isn't in the Marketplace's catalog yet, so it's added from its GitHub link, which needs the Marketplace connected to a GitHub account. It asks you to connect one if it isn't.
2. Install it, and reload the page when it asks. The Marketplace adds the card to your dashboard resources. If yours are managed in YAML, add `/local/community/WeatherTunes/weathertunes-card.js` as a `module` yourself.
3. Edit a dashboard, add a card and pick **WeatherTunes**. Tap Play to hear your day.

### Options

All are optional, and all but `data` are in the card's visual editor.

| Option | What it does |
|---|---|
| `layout` | `full` (the default): the cover, a Play button and the hour-by-hour chart. `compact`: the cover and a small chart; tap anywhere to play. |
| `city` | Another place instead of your home, for example `Oslo`. If several places share the name, add the country or region after a comma: `Paris, Texas`, `Paris, FR`. Without one, the first match in Open-Meteo's place search is used. |
| `zone` | One of your zones instead, such as `zone.work`. Wins over `city`. |
| `units` | `auto` (the default) follows Home Assistant's temperature unit; `metric` or `us` to choose. |
| `theme` | `auto` (the default) follows the dashboard's light or dark mode; `light` or `dark` to fix it. |
| `colors` | `home_assistant` (the default) uses your theme's main colour for the Play button; `weathertunes` keeps the card's own purple. |
| `sound` | `auto` (the default) uses 32-bit sound on touch screens and low-end computers (4 CPU threads or fewer, or 4 GB of memory or less); `full` or `32bit` to choose. 32-bit uses simpler instruments, so the song is ready sooner. |
| `hide_numbers` | `true` shows the compact chart without temperatures or rain chances, for a dashboard that already shows a forecast. |
| `data` | Advanced, YAML only, usually left out: a folder on your Home Assistant server holding today's song made ahead of time by `tools/kitchen_render.py`, such as `/local/weathertunes/cache/`. |

```yaml
type: custom:weathertunes-card
layout: compact
city: Paris, Texas
hide_numbers: true
```

### What to expect

The first tap each day composes the song in your browser. On a laptop it starts playing within a couple of seconds on a calm day and after about 20 seconds in a storm; phones and tablets can take longer. A countdown on the Play button (over the chart in the compact layout) shows how long is left. The song is then kept in the browser for the rest of the day, so later taps play at once.

Browsers only let a song start before it's finished over `https://`. If you reach Home Assistant over plain `http://`, as many homes do, the whole song is composed first and the count goes up instead of down.

### Privacy

Your home's coordinates are rounded to 0.1° (about 11 km) before they leave the card, and go only to [Open-Meteo](https://open-meteo.com/), for the forecast, air quality and the past 30 years of the same weeks. The card also asks NOAA for aurora activity and Nager.Date for public holidays, and those see at most your country. Its fonts and code are all installed with it, so it loads nothing from anywhere else, and everything it keeps stays in your browser.

### Support

WeatherTunes is a hobby project. [Issues](https://github.com/MFeret11/WeatherTunes/issues) are welcome, though replies may take a while.

## Run it

It's a static site with no build step:

```bash
python3 -m http.server 8090
# open http://localhost:8090/
```

## Tests

The tests run in the browser, so there's nothing to install:

- `test/index.html`: tests for the composer (in-scale notes, chord tones on strong beats, cadences, ranges, determinism, missing-data handling), the weather code (rounding, caching, errors, search, extras) and the sky maths (checked against published moon phases, eclipses and solstices)
- `test/summary.html`: what every sample day turns into, for tuning by ear
- `test/render.html?fixture=london-drizzle`: renders a song offline and reports peak level, loudness and clipping (add `&solo=melody` to check one layer)
- `test/smoke.html`: drives the real page against the live weather service: featured city, search, units, samples, shared links, error fallback, and a song playing once and stopping. Run it in real time (not with `--virtual-time-budget`), since it waits on the audio clock; it posts its result to `/__result` like `render.html`.

CI runs `test/index.html` in headless Chrome on every push, along with a [gitleaks](https://github.com/gitleaks/gitleaks) secret scan, and builds the Home Assistant card, which stops if any file points at one that isn't there.

The two pages that wait on the audio clock have a runner that serves the repo, opens the page in real time and prints what it reports: `tools/run_page.py "test/render.html?fixture=london-drizzle"` or `tools/run_page.py test/smoke.html` (exit code 1 if any check fails).

Headless: `tools/headless.sh --virtual-time-budget=20000 --dump-dom http://localhost:8090/test/` (wraps `chromium --headless=new` and deletes its temp files afterwards, even if the run is killed)

## How it's built

- `src/compose.js`: forecast → score. Pure JavaScript with no audio or DOM code, so it's easy to test. It reads like a table of contents: one call per layer, in `src/score/`.
- `src/score/`: the composer's parts. `context.js` builds what every layer shares (the day's analysis from `analyze.js`, the story and chords from `story.js` and `harmony.js`, the outlier traits from `traits.js`, the sky from `sky.js`); `melody.js`, `rhythm.js`, `pad.js`, `texture.js` and `skylayers.js` each write their layers; `automation.js` adds the per-hour mix and the score's meta, and `liner.js` the liner notes.
- `src/mapping.js`: every tunable number in the weather → music mapping, grouped by musical area (a contents list sits at the top).
- `src/theory.js` and `src/util.js`: music theory (modes, triads, note names), and shared helpers (seeded random numbers, display formatting).
- `src/engine.js`: builds a score's instruments and effects with [Tone.js](https://tonejs.github.io/) (bundled in `vendor/`, MIT).
- `src/stream.js`: plays a song by rendering it offline and streaming the audio to a plain buffer player as it's made (through `src/tap.worklet.js`), so phones never have to run the synths live. Mid-song mute and 32-bit changes render the rest again (starting early enough that held notes carry on) and crossfade over. It also plays a queue of songs for the Season suite.
- `src/weather.js`: fetches today's [Open-Meteo](https://open-meteo.com/) forecast and city search, plus air quality, aurora activity ([NOAA SWPC](https://www.swpc.noaa.gov/)), public holidays ([Nager.Date](https://date.nager.at/)) and recent lows. Caches it for an hour and cleans it up (fills gaps, 24 hours, dew point and feels-like).
- `src/climate.js` and `src/score/rare.js`: rare weather. Fetches the same weeks of the past 30 years for the place, then ranks today against them, so a rainy day in the desert can sound like the event it is there.
- `src/sky.js`: the moon's phase, rise and set, lunar eclipses, solstices and equinoxes, meteor showers and magnetic latitude, all worked out in the browser.
- `src/seasons.js`: the Season suite. Finds each season's most typical recent day from 30 years of daily weather ([Open-Meteo](https://open-meteo.com/)'s ERA5 archive), then fetches those days hour by hour.
- `src/describe.js`: the forecast in plain words, like a forecaster would say it.
- `src/main.js`: the page. Picks a place, plays the song, follows the song across the chart hour by hour, and turns the cover over to show the liner notes.
- `src/hours.js`: the hour-by-hour chart (sky icons with tonight's moon and any aurora, the temperature line, rain bars), and the plainer chart for the kitchen widget.
- `src/sleeve.js`: the back of the sleeve: credits, liner notes, the moon, air and UV, and the barcode.
- `src/cover.js`: draws the day's album cover from the forecast (sky colour by hour, sun at the hottest hour, rain, snow and lightning).
- `src/songcache.js`: keeps today's finished song in the browser (IndexedDB), one per place, so the Home Assistant card plays at once after the first tap of the day.
- `card/weathertunes-card.js`: the Home Assistant card. It's deliberately thin: it holds the app in an iframe, passes in the home's rounded location and the light or dark theme, and sizes itself for both kinds of dashboard.
- `tools/build_card.py`: builds the card's release files. The Marketplace installs a flat list of files and browsers keep them for a month, so it gives every file a flat name and puts a version on every reference between them. Pushing a `v*` tag runs it and publishes a release (`.github/workflows/release.yml`).
- `vendor/fonts/`: the card's own copies of the site's fonts (SIL Open Font License), fetched by `tools/fetch_fonts.py`, so a card in someone's home doesn't call Google Fonts.
- `samples/`: real forecasts for ten contrasting days, fetched with `tools/fetch_fixtures.py`.

Weather and air-quality data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0). Aurora activity from NOAA's Space Weather Prediction Center (public domain); the sample days use GFZ Potsdam's Kp index (CC BY 4.0). Public holidays from [Nager.Date](https://date.nager.at/).

## History

Started in 2022 as a Python script that read the National Weather Service API and played tones with pyo. It was rebuilt for the browser in 2026 so anyone, anywhere, can hear their own day.

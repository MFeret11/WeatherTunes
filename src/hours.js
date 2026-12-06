// The hour-by-hour chart under the player: sky icons where the weather changes,
// a temperature line (the melody's contour) and rain bars. The kitchen widget
// (?kitchen&widget) gets a plainer chart that fits a phone-narrow card.

import { hourLabel, formatTemp, formatSpeed } from "./util.js";
import { weatherIcon, tempColor } from "./icons.js";


const shortHour = (i) => (i === 0 ? "midnight" : i === 12 ? "noon" : `${i % 12} ${i < 12 ? "am" : "pm"}`);
const degIn = (units) => (c) => `${units === "us" ? Math.round((c * 9) / 5 + 32) : Math.round(c)}°`;

/** Picks which hours get a label: most important first, none closer than `gap` columns. */
function spaced(candidates, gap) {
  const kept = [];
  for (const i of candidates) if (!kept.some((k) => Math.abs(k - i) < gap)) kept.push(i);
  return new Set(kept);
}

/** Smooth path through the points that never overshoots them (monotone cubic). */
function smoothPath(pts) {
  const n = pts.length;
  const d = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / (p[0] - pts[i][0]));
  const m = pts.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  let path = `M${pts[0][0]} ${pts[0][1].toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], h = (x1 - x0) / 3;
    path += `C${x0 + h} ${(y0 + m[i] * h).toFixed(2)} ${x1 - h} ${(y1 - m[i + 1] * h).toFixed(2)} ${x1} ${y1.toFixed(2)}`;
  }
  return path;
}

// The widget's chart (?kitchen&widget): a dashboard card can be phone-narrow, where
// 24 columns of icons and labels pile up. So the widget draws a plainer chart: the
// temperature line with only the high and low marked, a thin rain line under it, and
// three hour marks. Its vertical scale never stretches less than WIDGET_SPAN degrees
// over the full height, so a mild day looks mild instead of like a mountain range.
const WIDGET_SPAN = 14; // °C, about 25 °F

function renderWidgetHours(box, { forecast, units, noNumbers }) {
  const deg = degIn(units);
  const hours = forecast.hours;
  const temps = hours.map((h) => h.temp);
  const lo = Math.min(...temps), hi = Math.max(...temps);
  const span = Math.max(hi - lo, WIDGET_SPAN);
  const base = lo - (span - (hi - lo)) / 2;
  const y = (c) => (1 - (c - base) / span) * 100;
  const hiI = temps.indexOf(hi), loI = temps.indexOf(lo);
  const pts = temps.map((c, i) => [i + 0.5, y(c)]);
  const line = smoothPath([[0, pts[0][1]], ...pts, [24, pts[23][1]]]);
  const stops = hours.map((h, i) => `<stop offset="${((i + 0.5) / 24).toFixed(4)}" stop-color="${tempColor(h.temp)}"/>`).join("");
  // Daylight as a faint lighter band behind the line.
  const day = hours.map((h) => h.isDay);
  const dayStops = day.map((d, i) => `rgba(255,255,255,${d ? 0.05 : 0}) ${((i / 24) * 100).toFixed(2)}% ${(((i + 1) / 24) * 100).toFixed(2)}%`).join(", ");

  const pops = hours.map((h) => h.pop);
  const wet = Math.max(...pops);
  const dry = wet < 10;
  const wetI = pops.indexOf(wet);
  const rainPts = pops.map((p, i) => [i + 0.5, 100 - p]);
  const rain = smoothPath([[0, rainPts[0][1]], ...rainPts, [24, rainPts[23][1]]]);

  // Labels are HTML over the stretched SVGs, so text never gets squashed.
  const at = (i) => `left:${(((i + 0.5) / 24) * 100).toFixed(2)}%`;
  const edge = (i) => (i < 2 ? " l" : i > 21 ? " r" : "");
  const mark = (i, c, kind) =>
    `<span class="wh-dot ${kind}" style="${at(i)};top:${y(c).toFixed(1)}%"></span>` +
    (noNumbers ? "" : `<b class="wh-t ${kind}${edge(i)}" style="${at(i)};top:${y(c).toFixed(1)}%">${deg(c)}</b>`);

  box.className = "hours wchart" + (dry ? " dry" : "");
  box.style.setProperty("--daylight", `linear-gradient(to right, ${dayStops})`);
  box.innerHTML = `
    <div class="wh-temp">
      <svg viewBox="0 0 24 100" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="wh-grad" x1="0" x2="1" y1="0" y2="0">${stops}</linearGradient>
          <linearGradient id="wh-fade" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".4"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
          <mask id="wh-mask" maskContentUnits="userSpaceOnUse"><rect width="24" height="100" fill="url(#wh-fade)"/></mask>
        </defs>
        <path d="${line}V100H0Z" fill="url(#wh-grad)" mask="url(#wh-mask)"/>
        <path d="${line}" fill="none" stroke="url(#wh-grad)" stroke-width="2.5" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      </svg>
      ${mark(hiI, hi, "hi")}${loI !== hiI ? mark(loI, lo, "lo") : ""}
    </div>
    <div class="wh-rain">${dry ? `<span class="wh-dry">No rain expected</span>` : `
      <svg viewBox="0 0 24 100" preserveAspectRatio="none" aria-hidden="true">
        <path d="${rain}V100H0Z" class="wh-rain-fill"/>
        <path d="${rain}" class="wh-rain-line" vector-effect="non-scaling-stroke"/>
      </svg>
      ${noNumbers ? "" : `<b class="wh-pop${edge(wetI)}" style="${at(wetI)};top:${(100 - wet).toFixed(1)}%">${wet}%</b>`}`}
    </div>
    <div class="wh-axis">${[6, 12, 18].map((i) => `<span style="left:${((i / 24) * 100).toFixed(2)}%">${shortHour(i)}</span>`).join("")}</div>
    <span class="wh-now" hidden></span>`;
  box.setAttribute("aria-label", `Hourly forecast. High ${deg(hi)} at ${hourLabel(hiI)}, low ${deg(lo)} at ${hourLabel(loI)}. ` +
    (dry ? "No rain expected." : `Best chance of rain ${wet}% at ${hourLabel(wetI)}.`));
}

/**
 * Draws the day into `box` (#hours): `forecast` and `score` are the day and its song,
 * `units` is "us" or "metric", `widget` picks the plainer kitchen-widget chart and
 * `noNumbers` leaves its numbers off.
 */
export function renderHours(box, { forecast, score, units, widget = false, noNumbers = false }) {
  if (widget) return renderWidgetHours(box, { forecast, units, noNumbers });
  const deg = degIn(units);
  const hours = forecast.hours;
  const temps = hours.map((h) => h.temp);
  const lo = Math.min(...temps), hi = Math.max(...temps);
  const span = Math.max(hi - lo, 8);
  const base = lo - (span - (hi - lo)) / 2;
  const t = temps.map((c) => (c - base) / span);
  const hiI = temps.indexOf(hi), loI = temps.indexOf(lo);
  const sk = score.meta.sky;
  const moonLook = { illum: sk.moon.illum, waxing: sk.moon.waxing, south: forecast.lat < 0 };

  // Temperature labels: high and low always, then every third hour where there's room.
  // On a narrow chart (the kitchen widget on a phone) labels need more columns between them.
  const colW = box.clientWidth / 24;
  const tGap = colW > 0 ? Math.max(2, Math.ceil(24 / colW)) : 2;
  const tLabels = spaced([hiI, loI, ...hours.map((_, i) => i).filter((i) => i % 3 === 0)], tGap);
  // Rain labels: one at the start of each peak (a steady 100% all day gets one label), wettest first.
  const pops = hours.map((h) => h.pop);
  const dry = Math.max(...pops) < 10;
  // Label the peaks of 20% or more; on a day that never gets there, still label its wettest hour.
  const labelFrom = Math.max(10, Math.min(20, Math.max(...pops)));
  const peaks = pops.map((p, i) => i).filter((i) => pops[i] >= labelFrom && (i === 0 || pops[i] > pops[i - 1]) && (i === 23 || pops[i] >= pops[i + 1]));
  const rLabels = spaced(peaks.sort((a, b) => pops[b] - pops[a]), 4);

  // The line: x is the column centre (0–24), y is 0 (hot) to 100 (cold); runs edge to edge.
  const pts = t.map((v, i) => [i + 0.5, (1 - v) * 100]);
  const line = smoothPath([[0, pts[0][1]], ...pts, [24, pts[23][1]]]);
  const stops = hours.map((h, i) => `<stop offset="${((i + 0.5) / 24).toFixed(4)}" stop-color="${tempColor(h.temp)}"/>`).join("");
  const svg = `<svg class="hr-line" viewBox="0 0 24 100" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="hr-temp" x1="0" x2="1" y1="0" y2="0">${stops}</linearGradient>
      <linearGradient id="hr-fade" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
      <mask id="hr-mask" maskContentUnits="userSpaceOnUse"><rect width="24" height="130" fill="url(#hr-fade)"/></mask>
    </defs>
    <path d="${line}V130H0Z" fill="url(#hr-temp)" mask="url(#hr-mask)"/>
    <path d="${line}" fill="none" stroke="url(#hr-temp)" stroke-width="3" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
  </svg>`;

  // Icons only where the sky changes (a new kind of weather, sunrise or sunset, the moon
  // rising or setting). Phones have narrow columns, so there a change right after the
  // last icon waits for room (gap columns), and shows only if it still differs by then.
  const icons = hours.map((h, i) => weatherIcon(h.code, h.isDay, { ...moonLook, up: sk.moon.alt[i] > 0 }));
  const changes = (gap) => {
    const shown = new Set();
    let last = null, at = -Infinity;
    icons.forEach((ic, i) => {
      const look = ic.svg.replace(/<title>[^<]*<\/title>|aria-label="[^"]*"/g, ""); // "clear" and "mostly clear" look the same
      if (look !== last && i - at >= gap) { shown.add(i); last = look; at = i; }
    });
    return shown;
  };
  const iconWide = changes(1), iconNarrow = changes(3);
  // A thin bar runs on from each icon to the next one, tinted by the sky it carries on.
  const tint = (i) => {
    const l = icons[i].label;
    if (l === "Thunderstorm") return "var(--bolt)";
    if (l === "Snow") return "var(--accent-2)";
    if (/rain|drizzle/i.test(l)) return "var(--rain)";
    if (l === "Fog" || l === "Overcast") return "var(--cloud-edge)";
    return hours[i].isDay ? "var(--sun)" : "var(--moon)";
  };
  const runBar = (shown, i, kind) => {
    const isIcon = shown.has(i);
    if (isIcon && (i === 23 || shown.has(i + 1))) return ""; // the next hour has its own icon
    let from = i;
    while (!shown.has(from)) from--;
    const ends = i === 23 || shown.has(i + 1);
    return `<span class="run ${kind}${isIcon ? " from" : ""}${ends ? " to" : ""}" style="--run:${tint(from)}"></span>`;
  };

  const cols = hours.map((h, i) => {
    const col = document.createElement("div");
    const aur = sk.aurora[i];
    col.className = "hour" + (h.isDay ? "" : " night") + (i === hiI ? " hi" : "") + (i === loI ? " lo" : "") + (aur >= 0.25 ? " aurora" : "") +
      (tLabels.has(i) ? " show-t" : "") + (i % 3 ? "" : " major") + (i % 6 ? "" : " axis6") +
      (iconWide.has(i) ? " sky-wide" : "") + (iconNarrow.has(i) ? " sky-narrow" : "") + (i === 0 ? " first" : i === 23 ? " last" : "");
    col.style.setProperty("--t", t[i].toFixed(3));
    col.style.setProperty("--pop", (h.pop / 100).toFixed(2));
    col.style.setProperty("--bar", tempColor(h.temp));
    col.style.setProperty("--aur", aur.toFixed(2));
    const icon = icons[i];
    col.title = `${hourLabel(i)}: ${icon.label}, ${formatTemp(h.temp, units)}, ${h.cloud}% cloud, ${h.pop}% rain, wind ${formatSpeed(h.wind, units)}`;
    col.innerHTML = `<span class="icon">${icon.svg}</span>${runBar(iconWide, i, "w")}${runBar(iconNarrow, i, "n")}<span class="tv">${deg(h.temp)}</span><span class="dot"></span>` +
      `<span class="rain">${h.pop >= 5 ? `<i></i>` : ""}${rLabels.has(i) ? `<b>${h.pop}%</b>` : ""}</span>` +
      `<span class="lbl">${i % 3 ? "" : shortHour(i)}</span>`;
    return col;
  });
  box.classList.toggle("dry", dry);
  box.innerHTML = svg + (dry ? `<p class="hr-dry">No rain or snow expected</p>` : "");
  box.append(...cols);
  box.setAttribute("aria-label", `Hourly forecast. High ${deg(hi)} at ${hourLabel(hiI)}, low ${deg(lo)} at ${hourLabel(loI)}. ` +
    (dry ? "No rain expected." : `Best chance of rain ${Math.max(...pops)}% at ${hourLabel(pops.indexOf(Math.max(...pops)))}.`));
}

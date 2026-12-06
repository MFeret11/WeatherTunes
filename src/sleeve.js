// The back of the record sleeve: the credits (key, tempo, chords, voices), the
// liner notes with what to listen for and when, the moon, air and UV, and a
// made-up barcode and catalogue number from the song's seed.

import { hourLabel, aqiCategory, uvCategory, cap, esc } from "./util.js";
import { cueTimes } from "./engine.js";
import { pressing } from "./vinyl.js";
import { flagUrl } from "./cover.js";


/** A made-up barcode and catalogue number for the day, from the song's seed. */
function barcode(seed) {
  let h = (seed >>> 0) || 1;
  const r = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
  let x = 0, bars = "";
  for (let i = 0; i < 34; i++) {
    const w = 0.6 + Math.floor(r() * 3) * 0.6;
    if (i % 2 === 0) bars += `<rect x="${x.toFixed(1)}" width="${w.toFixed(1)}" height="${i < 2 || i > 31 ? 20 : 17}"/>`;
    x += w + 0.4;
  }
  const digits = String(seed >>> 0).padStart(10, "0").slice(-10);
  return { svg: `<svg viewBox="0 0 ${x.toFixed(1)} 20" preserveAspectRatio="none" aria-hidden="true">${bars}</svg>`, digits: `0 ${digits.slice(0, 5)} ${digits.slice(5)} 7` };
}

/** The liner notes as HTML: the day in a line, the story, then what to listen for and when. */
function linerHtml(m, score) {
  const L = m.liner;
  const at = cueTimes(score).bars;
  const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  const listen = (L.listen ?? []).map((x) => `<li><time>${clock(at[x.bar] ?? 0)}</time> ${esc(x.text)}</li>`).join("");
  return (L.lead ? `<p class="sb-lead">${esc(L.lead)}</p>` : "") +
    L.paragraphs.map((t, i) => `<p${i === 0 ? ' class="sb-story"' : ""}>${esc(t)}</p>`).join("") +
    (listen ? `<h3 class="sb-listen-h">Listen for</h3><ul class="sb-listen">${listen}</ul>` : "");
}

/** The moon, the air and the sun, for the back of the sleeve. */
function overheadHtml(score) {
  const sk = score.meta.sky;
  const m = sk.moon;
  const rows = [];
  const times = [m.rise != null && `rises ${hourLabel(m.rise)}`, m.set != null && `sets ${hourLabel(m.set)}`].filter(Boolean);
  rows.push(["Moon", `${cap(m.phase)}, ${Math.round(m.illum * 100)}% lit${times.length ? `, ${times.join(", ")}` : m.alt.some((a) => a > 0) ? ", up all day" : ", below the horizon"}`]);
  if (sk.aqiMax != null) rows.push(["Air", `${Math.round(sk.aqiMax)}, ${aqiCategory(sk.aqiMax)}`]);
  if (sk.uvMax != null) rows.push(["UV", `${Math.round(sk.uvMax)}, ${uvCategory(sk.uvMax)}${sk.uvMax >= 3 ? `, peaks ${hourLabel(sk.uvMaxHour)}` : ""}`]);
  return `<h3 class="sb-listen-h">Overhead</h3><ul class="sb-listen sb-over">${rows.map(([k, v]) => `<li><b>${k}</b><span>${esc(v)}</span></li>`).join("")}</ul>`;
}

/**
 * The back of the sleeve as HTML, for the day's `forecast` and `score`. `extraNotes`
 * (HTML) goes before the liner notes: the Season suite's notes, when one is playing.
 */
export function sleeveBackHtml({ forecast, score, extraNotes = "" }) {
  const m = score.meta;
  const press = pressing(forecast, m);
  const date = new Date(`${m.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const credits = [
    ["Key", `${m.rootName} ${m.modeLabel}`],
    ["Tempo", `${m.bpm} BPM`],
    ["Chords", m.progression.join("–")],
    ["Melody", cap(m.voices.melody.label)],
    ["Pad", cap(m.voices.pad.label)],
    ["Pressing", press.name.split(",")[0]],
  ];
  const code = barcode(m.seed ?? 0);
  const cat = `WT-${((m.seed ?? 0) >>> 0).toString(16).toUpperCase().padStart(8, "0").slice(-6)}`;
  const cc = /^[A-Za-z]{2}$/.test(forecast.country ?? "") ? forecast.country.toLowerCase() : null;
  return `
    <header class="sb-head"><span>WEATHERTUNES · ${cat}</span>${flagUrl(cc) ? `<img src="${flagUrl(cc)}" alt="" width="20" height="15">` : ""}</header>
    <h2 id="sleeve-title" class="sb-title">${esc(m.name.split(",")[0])}</h2>
    <p class="sb-date">${esc(date)}</p>
    <dl class="sb-credits">${credits.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
    <div class="sb-notes">${extraNotes}${linerHtml(m, score)}${overheadHtml(score)}</div>
    <footer class="sb-foot">
      <div class="sb-code">${code.svg}<span>${code.digits}</span></div>
      <small>Played from the forecast. Weather data by Open-Meteo.com (CC BY 4.0).</small>
    </footer>`;
}

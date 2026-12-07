// Page wording that needs no page state: folded paragraphs ("More" for the rest),
// season words, and the Season suite's liner notes.

import { esc, wholeTemp } from "./util.js";

// ---- Folded text: the first sentences, then "More" for the rest

const sentences = (t) => t.split(/(?<=[.!?])\s+(?=[A-Z"“])/);

/** Fill `el` with paragraphs, showing only the first `keep` sentences until "More" is pressed. */
export function fold(el, paragraphs, keep) {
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

// ---- The Season suite in words

/** A season's name inside a sentence: "summer", but months stay "Dec–Feb". */
export const seasonWord = (season) => (/^[A-Z][a-z]+$/.test(season.name) ? season.name.toLowerCase() : season.name);

/** How often it rains or snows in a season, in words. */
function wetWords(share) {
  if (share < 0.08) return "it seldom rains or snows";
  if (share >= 0.65) return "it rains or snows most days";
  if (share >= 0.42) return "it rains or snows about every other day";
  return `it rains or snows about one day in ${Math.round(1 / share)}`;
}

export const longDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });

/** The suite's opening liner notes (HTML, for the back of the sleeve): what it is, then a line per season. */
export function suiteNotes(suite, units) {
  const mv = suite.movements;
  const years = Math.min(...mv.map((x) => x.climate.years));
  const town = suite.place.name.split(",")[0];
  const rows = mv.map((x, i) => {
    const m = x.score.meta;
    return `<li${i === suite.index ? ' class="on"' : ""}><b>${esc(x.season.name)}</b> <span>${esc(longDate(x.date))} · usually around ${wholeTemp(x.climate.temp, units)}, and ${wetWords(x.climate.wetShare)} · ${esc(`${m.rootName} ${m.modeLabel}, ${m.bpm} BPM`)}</span></li>`;
  }).join("");
  return `<p class="suite-note">This is ${esc(town)}'s year in ${mv.length} movements. Each is a real day: the one closest to its season's usual temperature, cloud, rain and wind over the last ${years} years.</p>` +
    `<ul class="suite-list">${rows}</ul>`;
}

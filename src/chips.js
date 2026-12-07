// Also today: the sky's rarer events, as small chips under the player
// (the moon, air and UV are on the back of the sleeve).

import { hourLabel, esc } from "./util.js";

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

/** The chips for a song's sky (score.meta.sky), as list items. `lat` picks northern or southern lights. */
export function chipsHtml(sk, lat, units) {
  const chips = [];
  const add = (icon, text, tone = "") => chips.push(`<li class="chip ${tone}">${icon}<span>${esc(text)}</span></li>`);
  if (sk.eclipse) add(CHIP_ICONS.eclipse, `${sk.eclipse.type === "total" ? "Total" : "Partial"} lunar eclipse · ${hourLabel(sk.eclipse.hour)}`, "event");
  const lights = lat >= 0 ? "Northern lights" : "Southern lights";
  const auroraBars = sk.aurora.map((a, b) => (a >= 0.25 ? b : -1)).filter((b) => b >= 0);
  if (auroraBars.length) add(CHIP_ICONS.aurora, `${lights} possible · Kp ${Math.round(sk.kpMax * 10) / 10}`, "event");
  else if (sk.auroraReach.some((r, b) => r >= 0.25 && sk.dark[b] >= 0.9)) add(CHIP_ICONS.aurora, `${lights} in reach, but cloudy`);
  if (sk.shower) add(CHIP_ICONS.meteor, `${sk.shower.name} meteor shower${sk.shower.peak ? " · peak" : ""}`, "event");
  if (sk.season) add(CHIP_ICONS.season, `${sk.season.name} · ${hourLabel(sk.season.hour)}`, "event");
  if (sk.holiday) add(CHIP_ICONS.holiday, sk.holiday.name, "event");
  if (sk.snowCm >= 1) add(CHIP_ICONS.snow, `${units === "us" ? `${Math.round(sk.snowCm / 2.54)} in` : `${Math.round(sk.snowCm)} cm`} of snow on the ground`);
  if (sk.firstFrost) add(CHIP_ICONS.frost, "First frost of the season", "event");
  else if (sk.frostHours.length) add(CHIP_ICONS.frost, "Frost early");
  return chips.join("");
}

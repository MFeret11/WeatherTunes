import { test, assert, equal } from "./harness.js";
// Saving and loading are checked in test/songcache.html: IndexedDB never answers on the
// simulated clock these tests run on.
import { dateAt, usable } from "../src/songcache.js";

const NOON = Date.UTC(2026, 10, 29, 12);
const HOUR = 3600000;
const song = (more) => ({ version: "1.0.0", retro: true, date: "2026-11-29", utcOffset: 0, raw: {}, wav: new ArrayBuffer(8), ...more });

test("the date follows the place's own clock", () => {
  equal(dateAt(0, NOON), "2026-11-29");
  equal(dateAt(13 * 60, NOON), "2026-11-30");
  equal(dateAt(-13 * 60, NOON), "2026-11-28");
});

test("a kept song plays only on its own day, with the same release and sound mode", () => {
  const now = { version: "1.0.0", retro: true, now: NOON };
  assert(usable(song(), now), "same day");
  assert(!usable(null, now), "nothing kept");
  assert(!usable(song(), { ...now, now: NOON + 12 * HOUR }), "after midnight");
  assert(!usable(song(), { ...now, version: "1.0.1" }), "a new release");
  assert(!usable(song(), { ...now, retro: false }), "the other sound mode");
  assert(!usable(song({ wav: null }), now), "no audio");
});

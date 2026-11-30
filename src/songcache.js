// Keeps today's finished song (and the forecast it was made from) in this browser, so
// the Home Assistant card makes it once a day: a second tap, or a reload, plays at once.
// One song per place, so two cards for two places don't push each other out. Every
// failure here (private window, full disk) only means the song is made again.

const DB = "weathertunes";
const STORE = "songs";
const KEEP_HOURS = 36; // a new day's song replaces the last; this clears out places no longer shown

/** The date (YYYY-MM-DD) at a place `utcOffset` minutes ahead of UTC. */
export function dateAt(utcOffset, now = Date.now()) {
  return new Date(now + utcOffset * 60000).toISOString().slice(0, 10);
}

/** What a song is kept under. Everything here is part of the song or its cover. */
export function songKey({ lat, lon, cc, name }) {
  return JSON.stringify([lat, lon, cc || null, name]);
}

/** Can a kept song be played now? Only on its own day, by the same release and sound mode. */
export function usable(song, { version, retro, now = Date.now() }) {
  return !!song && !!song.raw && !!song.wav && song.version === version && song.retro === retro
    && song.date === dateAt(song.utcOffset, now);
}

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Run `work(store)` in one transaction, and return the result of the request it returns (if any). */
async function withStore(mode, work) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** The song kept under `key`, or null. Check it with usable(). */
export async function loadSong(key) {
  try {
    return (await withStore("readonly", (s) => s.get(key))) ?? null;
  } catch (e) {
    console.warn(e);
    return null;
  }
}

/**
 * Keep a song: { version, retro, date, utcOffset, raw, wav }. `raw` is the forecast it
 * was made from and `wav` an ArrayBuffer. Also removes songs older than KEEP_HOURS.
 */
export async function saveSong(key, song, now = Date.now()) {
  try {
    await withStore("readwrite", (s) => {
      s.put({ ...song, savedAt: now }, key);
      s.openCursor().onsuccess = (e) => {
        const c = e.target.result;
        if (!c) return;
        if (now - c.value.savedAt > KEEP_HOURS * 3600000) c.delete();
        c.continue();
      };
    });
    return true;
  } catch (e) {
    console.warn("Couldn't keep today's song; it will be made again next time.", e);
    return false;
  }
}

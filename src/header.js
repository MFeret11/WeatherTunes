// The site header, shared with mferet.com: the lights fader (same saved "lights"
// and "theme") and, on phones, the Menu button. mferet.com dims smoothly; this page
// has only light and dark, so it switches at 50.

/** The lights fader in the header. */
export function setUpLights() {
  const root = document.documentElement;
  const input = document.querySelector(".lights input");
  const label = document.querySelector(".lights-label");
  const describe = (v) => (v === 0 ? "Movie mode" : `Lights ${v}%`);
  const show = (v) => {
    input.value = v;
    input.setAttribute("aria-valuetext", describe(v));
    label.textContent = describe(v);
  };
  let level = root.dataset.theme === "dark" ? 0 : 100;
  try {
    const saved = localStorage.getItem("lights");
    // Use the saved level only if it agrees with the theme this page opened in (kitchen mode can override it).
    if (saved !== null && !isNaN(+saved) && (+saved < 50) === (root.dataset.theme === "dark")) level = +saved;
  } catch { /* private mode */ }
  input.addEventListener("input", () => {
    const v = +input.value;
    root.dataset.theme = v < 50 ? "dark" : "light";
    show(v);
    try {
      localStorage.setItem("lights", String(v));
      localStorage.setItem("theme", root.dataset.theme);
    } catch { /* private mode */ }
  });
  show(level);
}

/** Phones: the links sit behind a Menu button (same as mferet.com's site.js). Without the script the nav is a swipe strip. */
export function setUpMenu(siteHeader) {
  const nav = siteHeader?.querySelector(".site-nav");
  if (nav) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "menu-btn";
    btn.setAttribute("aria-expanded", "false");
    nav.id ||= "site-nav";
    btn.setAttribute("aria-controls", nav.id);
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg><span>Menu</span>';
    nav.before(btn);
    siteHeader.classList.add("has-menu");
    const set = (open) => {
      nav.classList.toggle("open", open);
      btn.setAttribute("aria-expanded", String(open));
    };
    btn.addEventListener("click", () => set(!nav.classList.contains("open")));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && nav.classList.contains("open")) { set(false); btn.focus(); }
    });
    document.addEventListener("click", (e) => { if (!siteHeader.contains(e.target)) set(false); });
  }
}

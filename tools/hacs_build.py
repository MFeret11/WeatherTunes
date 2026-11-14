#!/usr/bin/env python3
"""Builds the Home Assistant card's release files (see SPEC.md §9.1).

HACS installs a dashboard card as a flat list of files: a release's attached files,
with no folders. It then serves them from /hacsfiles/WeatherTunes/ with headers that
let a browser keep them for a month. This script copies the card and the app into
one flat folder that suits both facts:

  - every file gets a flat name (src/score/melody.js -> wt-score-melody.js), and every
    reference between files is rewritten to match;
  - every reference carries ?v=<version>, so a new release is fetched afresh and an
    old tablet never mixes two versions.

No bundler and no npm: the app has no build step, and this keeps it that way. It
only rewrites the three kinds of reference the code uses (import/export ... from,
import(), and new URL(..., import.meta.url)), and stops if it meets one it can't place.

Left out of the card build: the sample days and the flag files (the card runs with
&flags=0), and the web fonts (see FONTS below).

Usage: tools/hacs_build.py --version 1.2.3 [--out dist]
"""
import argparse
import posixpath
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CARD = "weathertunes-card.js"

# Files outside src/ that the app needs, and their flat names.
EXTRA = {
    "index.html": "wt-app.html",
    "styles.css": "wt-styles.css",
    "vendor/tone-15.1.22.js": "wt-tone.js",
    "vendor/tone-LICENSE.md": "wt-tone-LICENSE.md",
}
# References the card build doesn't ship. They stay in the code but are never followed.
NOT_SHIPPED = {"vendor/flags/"}

SPEC = r"""(["'])(\.\.?/[^"'\n]*)\2"""  # always follows one group, so the quote is group 2
REFERENCES = [
    re.compile(r"""(\bfrom\s*)""" + SPEC),  # import x from "./y.js", export { x } from "./y.js"
    re.compile(r"""(\bimport\s*)""" + SPEC),  # import "./y.js"
    re.compile(r"""(\bimport\s*\(\s*)""" + SPEC),  # import("./y.js")
    re.compile(r"""(\bnew\s+URL\s*\(\s*)""" + SPEC + r"""(?=\s*,\s*import\.meta\.url)"""),
]


def flat_names():
    names = dict(EXTRA)
    for path in sorted((ROOT / "src").rglob("*.js")):
        rel = path.relative_to(ROOT).as_posix()
        names[rel] = "wt-" + rel[len("src/"):].replace("/", "-")
    if len(set(names.values())) != len(names):
        raise SystemExit("two files would get the same flat name")
    return names


def rewrite_js(text, rel, names, version):
    """Point every relative reference in one JavaScript file at its flat, versioned name."""
    here = posixpath.dirname(rel)

    def swap(m):
        target = posixpath.normpath(posixpath.join(here, m.group(3)))
        if m.group(3).endswith("/"):
            target += "/"
        if target in NOT_SHIPPED:
            return m.group(0)
        if target not in names:
            raise SystemExit(f"{rel}: can't place {m.group(3)!r} (resolved to {target})")
        return f"{m.group(1)}{m.group(2)}./{names[target]}?v={version}{m.group(2)}"

    for pattern in REFERENCES:
        text = pattern.sub(swap, text)
    return text


def rewrite_html(text, names, version):
    """The app's page: local files by their flat names, and nothing fetched from other sites' CDNs."""
    # The site's own trimmings mean nothing inside a dashboard card.
    text = re.sub(r"[ \t]*<meta (?:property|name)=\"(?:og:|twitter:|description)[^>]*>\n", "", text)
    text = re.sub(r"[ \t]*<link rel=\"(?:icon|apple-touch-icon)\"[^>]*>\n", "", text)
    # FONTS: the site loads its lettering from Google Fonts. A card in someone's house
    # shouldn't call a third party for that, so the card build goes without until the
    # fonts are shipped alongside it.
    text = re.sub(r"[ \t]*<link rel=\"(?:preconnect|stylesheet)\" href=\"https://fonts\.[^>]*>\n", "", text)

    def attr(m):
        target = m.group(3)
        if target not in names:
            raise SystemExit(f"index.html: can't place {target!r}")
        return f'{m.group(1)}{m.group(2)}{names[target]}?v={version}{m.group(2)}'

    text = re.sub(r"""(\b(?:href|src)=)(")((?:src/|styles\.css)[^"]*)\2""", attr, text)
    # The one inline module: import { warmUp } from "./src/weather.js".
    text = rewrite_js(text, "index.html", names, version)
    if re.search(r"""["'](?:\./)?(?:src|vendor)/""", text):
        raise SystemExit("index.html: a reference to src/ or vendor/ was left behind")
    return text


def build(version, out):
    if not re.fullmatch(r"[0-9A-Za-z][0-9A-Za-z.+-]{0,40}", version):
        raise SystemExit(f"odd version: {version!r}")
    names = flat_names()
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    for rel, flat in names.items():
        src = ROOT / rel
        if rel.endswith(".js") and rel.startswith("src/"):
            (out / flat).write_text(rewrite_js(src.read_text(), rel, names, version))
        elif rel == "index.html":
            (out / flat).write_text(rewrite_html(src.read_text(), names, version))
        else:
            shutil.copyfile(src, out / flat)
    card = (ROOT / "card" / CARD).read_text()
    if card.count('"__VERSION__"') != 1:
        raise SystemExit("card: expected one version placeholder")
    (out / CARD).write_text(card.replace('"__VERSION__"', f'"{version}"'))
    files = sorted(p.name for p in out.iterdir())
    # Every versioned reference in the built files must be to a file that's there.
    for name in files:
        if name.endswith((".js", ".html")) and name != names["vendor/tone-15.1.22.js"]:
            for ref in re.findall(r"""["'](?:\./)?([\w.-]+)\?v=""" + re.escape(version) + r"""["']""", (out / name).read_text()):
                if ref not in files:
                    raise SystemExit(f"{name}: points at {ref}, which wasn't built")
    return files


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--version", required=True, help="the release this build is for, e.g. 1.2.3")
    ap.add_argument("--out", type=Path, default=ROOT / "dist")
    args = ap.parse_args()
    files = build(args.version.removeprefix("v"), args.out.resolve())
    print(f"{len(files)} files in {args.out}", file=sys.stderr)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Downloads the site's web fonts into vendor/fonts/ for the Home Assistant card.

The site loads its fonts from Google Fonts. A card in someone's house shouldn't call a
third party for lettering, so the card ships them (tools/build_card.py). This reads
the Google Fonts link in index.html, so run it again after changing that link.

Only the Latin and Latin Extended letters are kept; other scripts use the device's own
fonts. Each font's license (all are SIL Open Font License) is saved beside it.

Usage: tools/fetch_fonts.py
"""
import re
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "vendor" / "fonts"
SUBSETS = {"latin", "latin-ext"}
# Google sends small woff2 files only to browsers it recognises.
BROWSER = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"
LICENSE = "https://raw.githubusercontent.com/google/fonts/main/ofl/{}/OFL.txt"


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": BROWSER}), timeout=30).read()


def main():
    link = re.search(r'href="(https://fonts\.googleapis\.com/css2[^"]*)"', (ROOT / "index.html").read_text())
    css = get(link.group(1).replace("&amp;", "&")).decode()
    OUT.mkdir(parents=True, exist_ok=True)
    rules, files, families = [], {}, set()
    for subset, rule in re.findall(r"/\* ([\w-]+) \*/\s*(@font-face \{.*?\})", css, re.S):
        if subset not in SUBSETS:
            continue
        family = re.search(r"font-family: '([^']+)'", rule).group(1)
        url = re.search(r"url\((https://fonts\.gstatic\.com/[^)]+\.woff2)\)", rule).group(1)
        slug = family.lower().replace(" ", "")
        families.add(slug)
        if url not in files:  # several weights can share one variable font file
            files[url] = f"{slug}-{subset}.woff2"
            if list(files.values()).count(files[url]) > 1:
                raise SystemExit(f"two different files would be called {files[url]}")
            (OUT / files[url]).write_bytes(get(url))
        rules.append(rule.replace(f"url({url})", f'url("{files[url]}")'))
    (OUT / "fonts.css").write_text("/* Made by tools/fetch_fonts.py. */\n" + "\n".join(rules) + "\n")
    for slug in sorted(families):
        (OUT / f"{slug}-OFL.txt").write_bytes(get(LICENSE.format(slug)))
    print(f"{len(files)} font files, {len(families)} families in {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()

#!/usr/bin/env -S uv run --quiet --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["typst>=0.13"]
# ///
"""
render_letter.py — cover-letter markdown -> Typst -> PDF + extraction check,
the file -> file half of scripts/render-letter (which checks the markdown out
of Postgres and registers the PDF). Same pipeline the bash script ran:

  * HTML comments and '#' heading lines are dropped; paragraphs are blocks
    separated by blank lines; the last two paragraphs are the sign-off.
  * hyphenated compounds are #box[]-wrapped so poppler can't dehyphenate them
    at a line break (an unwrapped render once extracted "PXE-netboot" as
    "PXEnetboot").
  * gate: every body sentence recoverable verbatim from pdftotext,
    exactly 1 page, no raw ligature codepoints.

Usage: render_letter.py <letter.md> <out.typ> <out.pdf> --name N --contact C [--json R.json]
"""
import argparse
import datetime
import json
import pathlib
import re
import subprocess
import sys

import typst

ap = argparse.ArgumentParser()
ap.add_argument("md")
ap.add_argument("typ")
ap.add_argument("pdf")
ap.add_argument("--name", required=True)
ap.add_argument("--contact", required=True)
ap.add_argument("--json", default=None)
a = ap.parse_args()

src = pathlib.Path(a.md).read_text(encoding="utf-8")
body = re.sub(r"<!--.*?-->", "", src, flags=re.S)
body = re.sub(r"^#.*$", "", body, flags=re.M).strip()
paras = [p.strip().replace("\n", " ") for p in body.split("\n\n") if p.strip()]
if len(paras) < 2:
    sys.exit("cover letter needs at least a body paragraph and a sign-off")
if "[SLOT" in body:
    sys.exit("cover letter still has unfilled [SLOT: ...] placeholders — fill or remove them before rendering")


def esc(s):
    s = s.replace("\\", "\\\\").replace('"', '\\"').replace("@", "\\@")
    s = s.replace("#", "\\#").replace("$", "\\$")
    # No hyphenated compound may land on a line break
    return re.sub(r"\b[\w+]+(?:-[\w+]+)+\b", lambda m: f"#box[{m.group(0)}]", s)


def esc_plain(s):
    return s.replace("\\", "\\\\").replace("@", "\\@").replace("#", "\\#").replace("$", "\\$")


today = datetime.date.today().strftime("%B %-d, %Y")
typ = f'''#set page(paper: "us-letter", margin: (x: 1.1in, y: 1.1in))
#set text(font: "Avenir Next", size: 10.5pt)
#set par(leading: 0.72em)
#text(size: 17pt, weight: "semibold", fill: rgb("#0e6ba8"))[{esc_plain(a.name)}]
#v(2pt)
#text(size: 9pt)[{esc_plain(a.contact)}]
#v(4pt)
#line(length: 100%, stroke: 0.5pt + rgb("#0e6ba8"))
#v(10pt)
#text(size: 9.5pt)[{today}]
#v(6pt)
'''
for p in paras[:-2]:
    typ += f"\n{esc(p)}\n#v(6pt)\n"
typ += f"\n{esc(paras[-2])}\n#v(4pt)\n{esc(paras[-1])}\n"
pathlib.Path(a.typ).write_text(typ, encoding="utf-8")
typst.compile(a.typ, output=a.pdf)

pdf = subprocess.run(["pdftotext", a.pdf, "-"], capture_output=True, text=True, check=True).stdout
# normalize whitespace AND unicode quotes (Typst smart-quotes ' -> U+2019)
norm = lambda s: re.sub(r"\s+", " ", s.translate(str.maketrans({"’": "'", "‘": "'", "“": '"', "”": '"'})))
pdfn = norm(pdf)
fails = [s for s in re.split(r"(?<=[.!?])\s+", norm(body).strip()) if s and s not in pdfn]
info = subprocess.run(["pdfinfo", a.pdf], capture_output=True, text=True).stdout
npages = int(re.search(r"Pages:\s+(\d+)", info).group(1))
lig = len(re.findall(r"[ﬀ-ﬆ]", pdf))
checks = [
    {"label": "every sentence verbatim", "ok": not fails,
     "detail": "" if not fails else f"{len(fails)} missing, e.g. {fails[0][:80]!r}"},
    {"label": "1 page", "ok": npages == 1, "detail": "" if npages == 1 else f"got {npages}"},
    {"label": "no raw ligature codepoints", "ok": lig == 0, "detail": "" if lig == 0 else f"found {lig}"},
]
for c in checks:
    print(f"  {'PASS' if c['ok'] else 'FAIL'}  {c['label']}" + (f" — {c['detail']}" if c["detail"] else ""))
for f in fails:
    print("        MISSING:", f[:80])
ok = all(c["ok"] for c in checks)
if a.json:
    pathlib.Path(a.json).write_text(json.dumps({"pages": npages, "ok": ok, "checks": checks}), encoding="utf-8")
sys.exit(0 if ok else 1)

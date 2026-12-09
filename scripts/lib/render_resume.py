#!/usr/bin/env -S uv run --quiet --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["typst>=0.13"]
# ///
"""
render_resume.py — the Typst renderer + pdftotext extraction gate behind
scripts/render-resume. A pure file -> file tool: it knows
nothing about the database. scripts/render-resume (Node) checks the markdown
out of Postgres, calls this, and registers the outputs.

Usage (normally via scripts/render-resume, not by hand):
    render_resume.py <file.md> --out-dir DIR [--stem NAME] [--template NAME]
                     [--app] [--png] [--ppi N] [--json RESULT.json]

Templates: --template NAME resolves templates/NAME.typ; every template exports
the same `resume(name:, contact:, body)` show function, so the markdown
parsing/emission contract is identical across designs. A non-default template
suffixes the output stem ("<stem>--<name>") so it never clobbers the default
render — except with an explicit --stem (the recruiter-facing application
filename is kept as-is; last render wins).

--app: application mode — unresolved TODO markers in the draft's comments are
reported as a warning (comments never reach the PDF, but a draft with open
TODOs is not final).

Pipeline per file:
  1. Strip internal annotations: HTML comments and [NEEDED: ...] markers
     (bullet text before a marker is kept; bullets that were only a marker
     are dropped).
  2. Parse the constrained markdown structure (# name, contact line,
     ## sections, ### entries with trailing "(dates)", - bullets, paragraphs).
  3. Emit <stem>.typ (imports templates/<template>.typ) and compile to
     <stem>.pdf via the typst Python API.
  4. Run pdftotext and CHECK: annotations absent, contact present, section /
     entry reading order, every bullet and paragraph recovered verbatim,
     all Skills keywords present, no ligature corruption (content-driven
     ff/fi/fl word check + tell-tale fragment scan + raw U+FB00-FB06 scan).

Exit 0 only if every check on every file passes. Rendered appearance proves
nothing — the extraction check is the definition of done.
--json writes [{md, pdf, typ, pages, ok, checks: [{label, ok, detail}]}] so
the caller can record the gate result next to the file.
"""

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import typst

ROOT = Path(__file__).resolve().parent.parent.parent  # this file lives in scripts/lib/
OUT = ROOT / "out"
TEMPLATES_DIR = ROOT / "templates"
DEFAULT_TEMPLATE = "modern-accent"  # "resume" is the original plain design

# Fragments that only exist when fi/fl/ff ligatures were destroyed
# ("workflow" -> "workow").
TELLTALES = re.compile(
    r"\b(workow|workows|eciency|ecient|ocial|oce|oces|trac|ve|fth|rst|"
    r"eld|elds|nal|conguration|congurations|prole|proles|rewall|rewalls|"
    r"certied|speciy|trac-shaping)\b",
    re.I,
)
LIG_CODEPOINTS = re.compile(r"[ﬀ-ﬆ]")
NEEDED = re.compile(r"[ \t]*\[NEEDED:[^\]]*\]")
HTML_COMMENT = re.compile(r"<!--.*?-->", re.S)
BOLD = re.compile(r"\*\*(.+?)\*\*")
# Hyphenated compounds get #box[] so they never break at end-of-line, where
# pdftotext dehyphenates them ("fifth-generation" -> "fifthgeneration").
COMPOUND = re.compile(r"(?<![\w\-–])([A-Za-z0-9]+(?:[-–][A-Za-z0-9/]+)+)(?![\w\-–])")
TYPST_SPECIALS = set("\\#$[]<>@*_`~")


# ---------------------------------------------------------------- parsing

def strip_internal(md: str) -> str:
    md = HTML_COMMENT.sub("", md)
    md = NEEDED.sub("", md)
    return md


def parse(md: str) -> dict:
    doc = {"name": None, "contact": None, "sections": []}
    cur = None          # current section dict
    para: list[str] = []

    def flush():
        nonlocal para
        if para:
            text = " ".join(para).strip()
            if text:
                if cur is not None:
                    cur["blocks"].append(("para", text))
                elif doc["contact"] is None:
                    doc["contact"] = text
            para = []

    for raw in md.splitlines():
        line = raw.rstrip()
        stripped = line.strip()
        if not stripped:
            flush()
        elif stripped.startswith("### "):
            flush()
            m = re.match(r"^###\s+(.*?)\s*(?:\(([^)]*)\))?\s*$", stripped)
            cur["blocks"].append(("entry", m.group(1), m.group(2) or ""))
        elif stripped.startswith("## "):
            flush()
            cur = {"title": stripped[3:].strip(), "blocks": []}
            doc["sections"].append(cur)
        elif stripped.startswith("# "):
            flush()
            if doc["name"] is None:
                doc["name"] = stripped[2:].strip()
        elif stripped.startswith("- "):
            flush()
            text = stripped[2:].strip()
            # bullets left empty (or as orphaned dashes) by [NEEDED] removal are dropped
            if text.strip(" -–—,"):
                cur["blocks"].append(("bullet", clean_tail(text)))
        else:
            para.append(stripped)
    flush()
    return doc


def clean_tail(text: str) -> str:
    """Trim orphaned trailing separators left behind by [NEEDED] removal."""
    return text.rstrip().rstrip("—–-,").rstrip()


# ------------------------------------------------------------ typst emit

def esc(s: str) -> str:
    return "".join("\\" + c if c in TYPST_SPECIALS else c for c in s)


def inline(s: str) -> str:
    """Markdown inline (**bold**) -> Typst markup, escaped, compounds boxed."""
    parts = BOLD.split(s)
    out = []
    for i, part in enumerate(parts):
        t = COMPOUND.sub(lambda m: f"#box[{m.group(1)}]", esc(part))
        out.append(f"*{t}*" if i % 2 else t)
    return "".join(out)


def emit(doc: dict, template_import: str) -> str:
    L = [
        "// GENERATED by scripts/render-resume — do not edit; edit the source .md instead.",
        f'#import "{template_import}": resume',
        "#show: resume.with(",
        f"  name: [{inline(doc['name'])}],",
        f"  contact: [{inline(doc['contact'])}],",
        ")",
    ]
    for sec in doc["sections"]:
        L += ["", f"= {inline(sec['title'])}"]
        prev = None
        for blk in sec["blocks"]:
            kind = blk[0]
            if kind == "entry":
                title, dates = blk[1], blk[2]
                line = f"== {inline(title)}"
                if dates:
                    line += f" #h(1fr) {inline(dates)}"
                L += ["", line]
            elif kind == "para":
                L += ["", inline(blk[1])]
            else:  # bullet
                if prev != "bullet":
                    L.append("")
                L.append(f"- {inline(blk[1])}")
            prev = kind
    return "\n".join(L) + "\n"


# ---------------------------------------------------------- verification

def plain(s: str) -> str:
    return BOLD.sub(r"\1", s)


def norm(s: str) -> str:
    s = (s.replace("’", "'").replace("‘", "'")
          .replace("“", '"').replace("”", '"')
          .replace("­", ""))
    return re.sub(r"\s+", " ", s).strip()


def skills_keywords(doc: dict):
    """Every keyword fragment from the Skills section, label and values."""
    for sec in doc["sections"]:
        if sec["title"].strip().lower() != "skills":
            continue
        for blk in sec["blocks"]:
            if blk[0] != "bullet":
                continue
            text = plain(blk[1])
            label, colon, value = text.partition(":")
            if colon:
                yield label.strip()
            else:
                value = text
            for frag in re.split(r"[,;()]", value):
                frag = frag.strip(" .")
                if len(frag) > 1:
                    yield frag


def verify(doc: dict, pdf: Path) -> list[tuple[str, bool, str]]:
    raw = subprocess.run(
        ["pdftotext", "-enc", "UTF-8", str(pdf), "-"],
        capture_output=True, text=True, check=True,
    ).stdout
    ntext = norm(raw)
    lower = ntext.lower()
    checks: list[tuple[str, bool, str]] = []

    def add(label, ok, detail=""):
        checks.append((label, ok, detail))

    # 1. internal annotations must never reach the PDF
    leak = "[NEEDED" in ntext or "READ BEFORE SENDING" in ntext
    add("annotations stripped", not leak, "found internal annotation text" if leak else "")

    # 2. contact block
    missing = [p for p in (doc["name"], doc["contact"]) if norm(p) not in ntext]
    add("name + contact present", not missing, "; ".join(map(norm, missing)))

    # 3. reading order: sections and entries appear in source order
    seq = []
    for sec in doc["sections"]:
        seq.append(sec["title"])
        seq += [b[1] for b in sec["blocks"] if b[0] == "entry"]
    pos, ok, bad = 0, True, ""
    for h in seq:
        i = lower.find(norm(plain(h)).lower(), pos)
        if i < 0:
            ok, bad = False, f"heading out of order or missing: {h!r}"
            break
        pos = i
    add("reading order (headings in sequence)", ok, bad)

    # 4. every bullet and paragraph recovered verbatim
    misses = []
    for sec in doc["sections"]:
        for blk in sec["blocks"]:
            if blk[0] in ("bullet", "para") and norm(plain(blk[1])) not in ntext:
                misses.append(blk[1][:60])
    add("bullet/paragraph text present", not misses,
        f"{len(misses)} missing, e.g. {misses[0]!r}" if misses else "")

    # 5. all Skills keywords present
    kw_miss = [k for k in skills_keywords(doc) if norm(k).lower() not in lower]
    add("skill keywords present", not kw_miss, ", ".join(kw_miss))

    # 6a. content-driven ligature check: every ff/fi/fl word survives intact
    src_text = " ".join(
        plain(b[1]) for s in doc["sections"] for b in s["blocks"] if b[0] != "entry"
    ) + " " + " ".join(s["title"] for s in doc["sections"])
    lig_words = {w for w in re.findall(r"[A-Za-z]*(?:ff|fi|fl)[A-Za-z]*", src_text)}
    lig_miss = [w for w in sorted(lig_words) if w.lower() not in lower]
    add(f"ligature words intact ({len(lig_words)} checked)", not lig_miss, ", ".join(lig_miss))

    # 6b. tell-tale corrupted fragments
    m = TELLTALES.search(ntext)
    add("no ligature tell-tale fragments", m is None, f"found {m.group(0)!r}" if m else "")

    # 6c. raw ligature codepoints in the text layer
    m = LIG_CODEPOINTS.search(raw)
    add("no raw ligature codepoints (U+FB00-FB06)", m is None,
        f"found {m.group(0)!r}" if m else "")

    return checks


def page_count(pdf: Path) -> int:
    info = subprocess.run(["pdfinfo", str(pdf)], capture_output=True, text=True).stdout
    m = re.search(r"^Pages:\s+(\d+)", info, re.M)
    return int(m.group(1)) if m else -1


# ----------------------------------------------------------------- main

def render(md_path: Path, template: str = DEFAULT_TEMPLATE,
           out_dir: Path | None = None, png: bool = False,
           ppi: float = 150.0, stem: str | None = None, app: bool = False) -> dict:
    template_path = TEMPLATES_DIR / f"{template}.typ"
    if not template_path.exists():
        known = ", ".join(sorted(p.stem for p in TEMPLATES_DIR.glob("*.typ")))
        sys.exit(f"unknown template {template!r} — available: {known}")
    raw = md_path.read_text(encoding="utf-8")
    outdir = out_dir.resolve() if out_dir else OUT
    if stem is None:
        stem = md_path.stem
        if template != DEFAULT_TEMPLATE:
            stem += f"--{template}"
    doc = parse(strip_internal(raw))
    outdir.mkdir(parents=True, exist_ok=True)
    typ = outdir / (stem + ".typ")
    pdf = outdir / (stem + ".pdf")
    template_import = Path(os.path.relpath(template_path, outdir)).as_posix()
    typ.write_text(emit(doc, template_import), encoding="utf-8")
    typst.compile(str(typ), output=str(pdf), root=str(ROOT))
    if png:
        try:
            typst.compile(str(typ), output=str(outdir / (stem + ".png")),
                          root=str(ROOT), format="png", ppi=ppi)
        except Exception as e:  # multi-page PNG export raises; PDF is the artifact
            print(f"  WARN  PNG preview failed for {stem}: {e}")

    checks = verify(doc, pdf)
    ok = all(c[1] for c in checks)
    pages = page_count(pdf)

    print(f"\n{os.path.relpath(md_path, ROOT)} -> {os.path.relpath(pdf, ROOT)}  "
          f"[{pages} page{'s' if pages != 1 else ''}]")
    for label, passed, detail in checks:
        print(f"  {'PASS' if passed else 'FAIL'}  {label}" + (f" — {detail}" if detail else ""))
    if pages > 1:
        print("  WARN  exceeds one page — tighten content or template")
    if app:
        todos = len(re.findall(r"TODO|OPEN REQUIREMENTS \(", raw))
        needed = len(NEEDED.findall(raw))
        if todos or needed:
            print(f"  WARN  draft has {todos} TODO marker(s) and {needed} [NEEDED] "
                  "marker(s) in its comments — stripped from the PDF, but this "
                  "draft is not final (docs/workflows/tailor.md steps 3-5)")
    return {
        "md": str(md_path), "pdf": str(pdf), "typ": str(typ), "pages": pages, "ok": ok,
        "checks": [{"label": l, "ok": p, "detail": d} for l, p, d in checks],
    }


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(prog="render_resume.py")
    ap.add_argument("files", nargs="+", help="markdown files to render")
    ap.add_argument("--template", default=DEFAULT_TEMPLATE,
                    help=f"design template name -> templates/<name>.typ (default: {DEFAULT_TEMPLATE})")
    ap.add_argument("--out-dir", type=Path, default=None, help="output directory (default: out/)")
    ap.add_argument("--stem", default=None, help="output filename stem (single file only)")
    ap.add_argument("--app", action="store_true", help="application mode: warn on open TODO markers")
    ap.add_argument("--png", action="store_true", help="also emit a PNG preview")
    ap.add_argument("--ppi", type=float, default=150.0, help="PNG resolution (default 150)")
    ap.add_argument("--json", type=Path, default=None, help="write per-file results as JSON")
    args = ap.parse_args(argv)
    files = [Path(a).resolve() for a in args.files]
    if args.stem and len(files) != 1:
        sys.exit("--stem needs exactly one input file")
    results = [render(f, template=args.template, out_dir=args.out_dir, png=args.png,
                      ppi=args.ppi, stem=args.stem, app=args.app) for f in files]
    if args.json:
        args.json.write_text(json.dumps(results, indent=1), encoding="utf-8")
    failed = sum(1 for r in results if not r["ok"])
    print(f"\n{len(results) - failed}/{len(results)} PDFs passed extraction verification.")
    if failed:
        print("FAILED — fix the template or renderer, never the check.",
              file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

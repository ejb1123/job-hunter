// Design variant 10 — Numbered accent.
// Gill Sans with deep-green numbered section headers ("01  Summary").
// REPLACES the left-rail direction: poppler's pdftotext segments a spatially
// separated label rail into its own column block regardless of baseline
// alignment (verified across three geometries), which breaks the reading-
// order extraction check. Numbers are plain body
// text, so the content stream stays strictly linear.
// Same contract as templates/resume.typ.

#let accent = rgb("#1f6f43")

#let resume(name: [], contact: [], body) = {
  let n = counter("section")
  set page(paper: "us-letter", margin: (x: 0.7in, top: 0.55in, bottom: 0.5in))
  set text(
    font: "Gill Sans",
    size: 9.7pt,
    hyphenate: false,
    ligatures: false,
  )
  set par(justify: false, leading: 0.5em, spacing: 0.55em)
  set list(marker: [•], indent: 0.1em, body-indent: 0.5em, spacing: 0.5em)

  show heading.where(level: 1): it => block(above: 1.1em, below: 0.5em)[
    #n.step()
    #text(size: 10pt, weight: "semibold", fill: accent)[#context n.display("01")]
    #h(0.45em)
    #text(size: 10pt, weight: "semibold", tracking: 0.07em, upper(it.body))
  ]
  show heading.where(level: 2): it => block(
    above: 0.85em,
    below: 0.35em,
    text(size: 9.7pt, weight: "semibold", it.body),
  )

  text(size: 20pt, weight: "semibold", name)
  v(0.3em)
  text(size: 8.8pt, contact)
  v(0.5em)

  body
}

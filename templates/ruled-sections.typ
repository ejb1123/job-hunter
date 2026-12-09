// Design variant 9 — Ruled sections.
// Georgia with a full-width hairline under every section header and a
// slightly warm gray palette. Same contract as templates/resume.typ.

#let ink = rgb("#2b2622")
#let warm = rgb("#8a7d72")
#let hairline = rgb("#c4b8ac")

#let resume(name: [], contact: [], body) = {
  set page(paper: "us-letter", margin: (x: 0.72in, top: 0.55in, bottom: 0.5in))
  set text(
    font: "Georgia",
    size: 9.4pt,
    fill: ink,
    hyphenate: false,
    ligatures: false,
  )
  set par(justify: false, leading: 0.48em, spacing: 0.52em)
  set list(marker: [•], indent: 0.1em, body-indent: 0.5em, spacing: 0.48em)

  show heading.where(level: 1): it => block(above: 1.05em, below: 0.5em)[
    #text(size: 9.8pt, weight: "bold", fill: warm, tracking: 0.06em, upper(it.body))
    #v(-0.55em)
    #line(length: 100%, stroke: 0.6pt + hairline)
  ]
  show heading.where(level: 2): it => block(
    above: 0.8em,
    below: 0.3em,
    text(size: 9.4pt, weight: "bold", it.body),
  )

  text(size: 17pt, weight: "bold", name)
  v(0.25em)
  text(size: 8.8pt, fill: warm, contact)
  v(0.4em)

  body
}

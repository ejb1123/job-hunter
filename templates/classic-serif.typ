// Design variant 1 — Classic serif.
// Palatino, generous margins, centered name, understated bold headers.
// Same contract as templates/resume.typ; extraction-verified by scripts/render-resume.

#let resume(name: [], contact: [], body) = {
  set page(paper: "us-letter", margin: (x: 0.85in, top: 0.6in, bottom: 0.55in))
  set text(
    font: "Palatino",
    size: 9.7pt,
    hyphenate: false,
    ligatures: false,
  )
  set par(justify: false, leading: 0.5em, spacing: 0.55em)
  set list(marker: [•], indent: 0.1em, body-indent: 0.5em, spacing: 0.5em)

  show heading.where(level: 1): it => block(
    above: 1.0em,
    below: 0.45em,
    text(size: 10.5pt, weight: "bold", tracking: 0.05em, upper(it.body)),
  )
  show heading.where(level: 2): it => block(
    above: 0.85em,
    below: 0.35em,
    text(size: 9.7pt, weight: "bold", it.body),
  )

  align(center)[
    #text(size: 16.5pt, weight: "bold")[#name] \
    #v(0.1em)
    #text(size: 9.2pt)[#contact]
  ]
  v(0.25em)

  body
}

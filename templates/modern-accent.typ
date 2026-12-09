// Design variant 3 — Modern accent.
// Avenir Next with one restrained accent color on the name and section heads.
// Hierarchy is still carried by weight/size — color is never the only signal.
// Same contract as templates/resume.typ.

#let accent = rgb("#0e6ba8")

#let resume(name: [], contact: [], body) = {
  set page(paper: "us-letter", margin: (x: 0.7in, top: 0.55in, bottom: 0.5in))
  set text(
    font: "Avenir Next",
    size: 9.6pt,
    hyphenate: false,
    ligatures: false,
  )
  set par(justify: false, leading: 0.5em, spacing: 0.55em)
  set list(marker: [•], indent: 0.1em, body-indent: 0.5em, spacing: 0.5em)

  show heading.where(level: 1): it => block(
    above: 1.0em,
    below: 0.45em,
    text(size: 10pt, weight: "semibold", tracking: 0.06em, fill: accent, upper(it.body)),
  )
  show heading.where(level: 2): it => block(
    above: 0.8em,
    below: 0.35em,
    text(size: 9.6pt, weight: "semibold", it.body),
  )

  text(size: 21pt, weight: "semibold", fill: accent, name)
  v(0.3em)
  text(size: 8.8pt, contact)
  v(0.5em)

  body
}

// Design variant 6 — High-contrast header.
// Full-width near-black name band with reversed (white) name + contact,
// Futura display over a Helvetica body, roomy section spacing.
// Same contract as templates/resume.typ.

#let band = rgb("#1c1c1e")

#let resume(name: [], contact: [], body) = {
  set page(paper: "us-letter", margin: (x: 0.7in, top: 0.5in, bottom: 0.5in))
  set text(
    font: "Helvetica",
    size: 9.5pt,
    hyphenate: false,
    ligatures: false,
  )
  set par(justify: false, leading: 0.5em, spacing: 0.55em)
  set list(marker: [•], indent: 0.1em, body-indent: 0.5em, spacing: 0.5em)

  show heading.where(level: 1): it => block(
    above: 1.15em,
    below: 0.55em,
    text(font: "Futura", size: 10.5pt, weight: "medium", tracking: 0.07em, upper(it.body)),
  )
  show heading.where(level: 2): it => block(
    above: 0.85em,
    below: 0.35em,
    text(size: 9.5pt, weight: "bold", it.body),
  )

  block(width: 100%, fill: band, inset: (x: 0.28in, y: 0.19in))[
    #text(font: "Futura", size: 19pt, weight: "medium", fill: white, name) \
    #v(0.15em)
    #text(size: 8.8pt, fill: white, contact)
  ]
  v(0.3em)

  body
}

// Design variant 7 — Compact dense.
// Charter at 9.2pt, tight margins and leading: maximum content per square
// inch while staying readable. Same contract as templates/resume.typ.

#let resume(name: [], contact: [], body) = {
  set page(paper: "us-letter", margin: (x: 0.5in, top: 0.4in, bottom: 0.4in))
  set text(
    font: "Charter",
    size: 9.2pt,
    hyphenate: false,
    ligatures: false,
  )
  set par(justify: false, leading: 0.42em, spacing: 0.45em)
  set list(marker: [•], indent: 0.1em, body-indent: 0.45em, spacing: 0.4em)

  show heading.where(level: 1): it => block(
    above: 0.8em,
    below: 0.35em,
    text(size: 9.6pt, weight: "bold", tracking: 0.05em, upper(it.body)),
  )
  show heading.where(level: 2): it => block(
    above: 0.65em,
    below: 0.25em,
    text(size: 9.2pt, weight: "bold", it.body),
  )

  text(size: 13.5pt, weight: "bold", name)
  h(1fr)
  text(size: 8.8pt, contact)
  v(0.15em)

  body
}

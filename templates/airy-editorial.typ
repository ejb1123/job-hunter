// Design variant 8 — Airy editorial.
// Athelas (book serif), wide margins, generous leading, gray micro-headers,
// a large quiet name. Whitespace is the design. Same contract as resume.typ.

#let ink = rgb("#222222")
#let soft = rgb("#6d6d6d")

#let resume(name: [], contact: [], body) = {
  set page(paper: "us-letter", margin: (x: 1.0in, top: 0.65in, bottom: 0.6in))
  set text(
    font: "Athelas",
    size: 9.3pt,
    fill: ink,
    hyphenate: false,
    ligatures: false,
  )
  set par(justify: false, leading: 0.58em, spacing: 0.65em)
  set list(marker: [•], indent: 0.1em, body-indent: 0.55em, spacing: 0.55em)

  show heading.where(level: 1): it => block(
    above: 1.35em,
    below: 0.6em,
    text(size: 8.3pt, fill: soft, tracking: 0.08em, upper(it.body)),
  )
  show heading.where(level: 2): it => block(
    above: 0.9em,
    below: 0.4em,
    text(size: 9.3pt, weight: "bold", it.body),
  )

  text(size: 23pt, name)
  v(0.4em)
  text(size: 8.6pt, fill: soft, contact)
  v(0.6em)

  body
}

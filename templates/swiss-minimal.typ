// Design variant 2 — Swiss minimal.
// Helvetica Neue on a tight grid: large light name, small tracked headers,
// thin hairline rules. Same contract as templates/resume.typ.

#let rule-color = rgb("#9a9a9a")

#let resume(name: [], contact: [], body) = {
  set page(paper: "us-letter", margin: (x: 0.7in, top: 0.55in, bottom: 0.5in))
  set text(
    font: "Helvetica Neue",
    size: 9.5pt,
    hyphenate: false,
    ligatures: false,
  )
  set par(justify: false, leading: 0.5em, spacing: 0.55em)
  set list(marker: [•], indent: 0.1em, body-indent: 0.5em, spacing: 0.5em)

  show heading.where(level: 1): it => block(above: 1.05em, below: 0.5em)[
    #line(length: 100%, stroke: 0.5pt + rule-color)
    #v(0.35em)
    #text(size: 8.5pt, weight: "medium", tracking: 0.08em, upper(it.body))
  ]
  show heading.where(level: 2): it => block(
    above: 0.8em,
    below: 0.35em,
    text(size: 9.5pt, weight: "bold", it.body),
  )

  // Large, light name; contact right below in small type. Left-aligned grid.
  text(size: 25pt, weight: 200, name)
  v(0.35em)
  text(size: 8.7pt, contact)
  v(0.5em)

  body
}

// Design variant 4 — Engineer's mono.
// Body in Seravek (humanist sans); name, contact, and section headers in
// Menlo for a subtle terminal flavor. (SF Mono is not visible to Typst on
// this machine — verified via pdffonts probe.) Same contract as resume.typ.

#let mono = "Menlo"

#let resume(name: [], contact: [], body) = {
  set page(paper: "us-letter", margin: (x: 0.68in, top: 0.55in, bottom: 0.5in))
  set text(
    font: "Seravek",
    size: 9.7pt,
    hyphenate: false,
    ligatures: false,
  )
  set par(justify: false, leading: 0.5em, spacing: 0.55em)
  set list(marker: [•], indent: 0.1em, body-indent: 0.5em, spacing: 0.5em)

  show heading.where(level: 1): it => block(
    above: 1.05em,
    below: 0.5em,
    text(font: mono, size: 8.8pt, weight: "bold", tracking: 0.04em, upper(it.body)),
  )
  show heading.where(level: 2): it => block(
    above: 0.8em,
    below: 0.35em,
    text(size: 9.7pt, weight: "semibold", it.body),
  )

  text(font: mono, size: 16pt, weight: "bold", name)
  v(0.3em)
  text(font: mono, size: 7.8pt, contact)
  v(0.5em)

  body
}

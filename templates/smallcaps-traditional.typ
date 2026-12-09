// Design variant 5 — Small-caps traditional.
// Hoefler Text (real smcp small capitals), centered name and contact,
// small-caps section headers. Same contract as templates/resume.typ.

#let resume(name: [], contact: [], body) = {
  set page(paper: "us-letter", margin: (x: 0.8in, top: 0.55in, bottom: 0.5in))
  set text(
    font: "Hoefler Text",
    size: 9.4pt,
    hyphenate: false,
    ligatures: false,
  )
  set par(justify: false, leading: 0.48em, spacing: 0.5em)
  set list(marker: [•], indent: 0.1em, body-indent: 0.5em, spacing: 0.45em)

  // Hoefler Text's tilde is a baseline swung dash — "~1,000" reads like
  // "-1,000". Render just the tilde in Georgia (mid-height); the extracted
  // character is unchanged.
  show "~": set text(font: "Georgia")

  show heading.where(level: 1): it => block(
    above: 0.95em,
    below: 0.4em,
    text(size: 11pt, tracking: 0.07em, smallcaps(it.body)),
  )
  show heading.where(level: 2): it => block(
    above: 0.8em,
    below: 0.3em,
    text(size: 9.4pt, weight: "bold", it.body),
  )

  align(center)[
    #text(size: 17pt)[#name] \
    #v(0.1em)
    #text(size: 9pt)[#contact]
  ]
  v(0.2em)

  body
}

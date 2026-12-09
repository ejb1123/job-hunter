// job-hunter resume template — ATS-safe by construction.
//
// Constraints (the PDF must pass the pdftotext extraction check):
//   - single column; no tables, graphics, or multi-column blocks
//   - contact info in body flow, never a page header/footer region
//   - literal bullet glyphs (pdftotext extracts them; CSS-style markers vanish)
//   - hyphenation off; justify off (soft hyphens corrupt extraction)
//   - every output is verified with pdftotext by scripts/render-resume
//
// Generated .typ files (out/*.typ) import this and call:
//   #show: resume.with(name: [...], contact: [...])

#let resume(name: [], contact: [], body) = {
  set page(paper: "us-letter", margin: (x: 0.65in, top: 0.5in, bottom: 0.5in))
  set text(
    font: ("Helvetica Neue", "Helvetica", "Arial"),
    size: 10pt,
    hyphenate: false,
  )
  set par(justify: false, leading: 0.5em, spacing: 0.55em)
  set list(marker: [•], indent: 0.1em, body-indent: 0.5em, spacing: 0.5em)

  // Section headers: uppercase bold, typography-only hierarchy (no rules/graphics).
  show heading.where(level: 1): it => block(
    above: 0.95em,
    below: 0.45em,
    text(size: 10.5pt, weight: "bold", tracking: 0.07em, upper(it.body)),
  )
  // Entry headers (role — company, location  +  right-aligned dates).
  show heading.where(level: 2): it => block(
    above: 0.8em,
    below: 0.35em,
    text(size: 10pt, weight: "bold", it.body),
  )

  // Name + contact live in the body text flow.
  align(center)[
    #text(size: 15.5pt, weight: "bold")[#name] \
    #v(0.05em)
    #text(size: 9.5pt)[#contact]
  ]
  v(0.2em)

  body
}

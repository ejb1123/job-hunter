// Requirement extraction from a posting's description text: bullet lists
// under requirement-ish headers, prose requirement sections, and a flagged
// fallback when a posting has no recognizable sections. Shared by
// scripts/score-posting (the fit worksheet) and scripts/lib/ats.mjs (the ATS
// rubric for postings that have no worksheet). Heuristic, no LLM.

const MUST_HDR = /(requirement|qualification|must[- ]have|what you.?.?ll need|what you.?.?ll bring|who you are|what we.?.?re looking for|about you|minimum|what you bring|we require|your experience|what you need|you should have|we expect|we are looking for)/i;
const NICE_HDR = /(nice to have|nice-to-have|preferred|bonus|a plus|plus:|great if|desirable|extra credit|even better|stand out|additional qualifications)/i;
const RESP_HDR = /(what you.?.?ll do|responsibilit|day.to.day|day to day|you will|what your day|the role|what success looks like|you.?.?ll own|your impact)/i;
const OTHER_HDR = /(benefit|perk|we offer|compensation|salary|about us|about the (company|team)|why (join|you.?.?ll love)|equal opportunity|our stack|interview process|where this role|how to apply|privacy)/i;
// Sentences in requirement-section prose that read as requirements.
const REQ_SENTENCE = /(experience|skills?|proficien|knowledge|comfortable|ability to|familiar|you (have|are|enjoy|excel|thrive)|track record|background in|understanding of|expertise|years)/i;
// Legal/comp boilerplate that sneaks into requirement sections.
const BOILERPLATE = /(salary range|pay range|pay transparency|equal opportunity|discriminat|401k|applicant privacy|reasonable accommodation|visa sponsorship|background check|e-verify)/i;

import { cleanScrapedText } from "../../app/src/lib/text.mjs";

export function extractRequirements(text) {
  const reqs = [];
  const push = (kind, section, t, uncertain = false) => {
    const clean = t.trim().slice(0, 280);
    if (clean.length >= 12 && !BOILERPLATE.test(clean) && !reqs.some((r) => r.text === clean))
      reqs.push({ kind, section, text: clean, uncertain });
  };
  let mode = null;
  // Entities and markdown escapes decoded first ("10\+ years"
  // never matched), and bold/italic markers off a line before the header
  // tests ("**Benefits:**" must read as a header ending in a colon).
  for (const raw of cleanScrapedText(text).split("\n")) {
    const line = raw.trim().replace(/^(?:\*\*|__)(.+?)(?:\*\*|__)\s*$/, "$1").replace(/^\*\*|\*\*$/g, "").trim();
    if (!line) continue;
    const isBullet = /^[-*•·]\s+/.test(line);
    const stripped = line.replace(/^[-*•·]\s+/, "");
    if (!isBullet && line.length < 100) {
      if (NICE_HDR.test(line)) { mode = "nice"; continue; }
      if (MUST_HDR.test(line)) { mode = "must"; continue; }
      if (OTHER_HDR.test(line)) { mode = null; continue; }
      if (RESP_HDR.test(line)) { mode = "resp"; continue; }
      if (line.length < 60 && /:$/.test(line)) { mode = null; continue; } // unknown section
    }
    if (!mode) continue;
    if (isBullet) {
      // Responsibilities count as must-be-able-to-do rows (the memo's
      // "responsibilities" extraction), labeled by section for transparency.
      push(mode === "nice" ? "nice" : "must",
        mode === "resp" ? "responsibilities" : "requirements", stripped);
    } else if (mode !== "resp" && line.length >= 40) {
      // Requirement sections written as prose (no bullets): sentence-split
      // and keep the sentences that read like requirements.
      for (const s of line.split(/(?<=[.!?])\s+/)) {
        if (REQ_SENTENCE.test(s) && s.length >= 30) push(mode, "requirements-prose", s);
      }
    }
  }
  if (!reqs.length) {
    // No recognizable sections at all — fall back to experience-ish lines
    // anywhere; everything is flagged uncertain for hand review.
    for (const raw of String(text ?? "").split("\n")) {
      const line = raw.trim().replace(/^[-*•·]\s+/, "");
      if (/(experience|years|proficien|knowledge of|familiar(ity)? with|expertise)/i.test(line) && line.length >= 20) {
        push("must", "fallback", line, true);
      }
    }
  }
  return reqs.slice(0, 40);
}

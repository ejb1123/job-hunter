// Markdown rendering. Runs on the server for stored documents and in the
// browser for DocView's live edit preview — same module, same options, so
// both get the same sanitizing. Security posture:
// posting.md is scraped external content and is treated as hostile; the same
// policy applies to every document for consistency.
//
//   html: false   raw HTML in the source is never parsed — markdown-it escapes
//                 it to literal text (<script> arrives as &lt;script&gt;).
//   validateLink  markdown-it's built-in check refuses javascript:, vbscript:,
//                 file: and non-image data: URLs; a hostile link renders as
//                 plain text, not an <a>.
//   linkify       bare http(s) URLs become links (digests and frozen postings
//                 are full of them); linkified URLs pass validateLink too.
//
// Our own drafts carry internal HTML comments (bank-entry annotations, AUTO
// markers). With html:false those would render as escaped literal noise, so
// the rendered view strips them; the source view shows the raw file untouched.
import MarkdownIt from "markdown-it";

const md = new MarkdownIt({ html: false, linkify: true });

// All rendered links open in a new tab with the reverse-tabnabbing guard.
const renderToken = (tokens, idx, options, env, self) => self.renderToken(tokens, idx, options);
const defaultLinkOpen = md.renderer.rules.link_open ?? renderToken;
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet("target", "_blank");
  tokens[idx].attrSet("rel", "noopener noreferrer");
  return defaultLinkOpen(tokens, idx, options, env, self);
};

const stripHtmlComments = (src) => src.replace(/<!--[\s\S]*?-->/g, "");

/** Render markdown to sanitized HTML (a string for dangerouslySetInnerHTML). */
export function renderMarkdown(src) {
  return md.render(stripHtmlComments(src ?? ""));
}

"use client";

import { useDeferredValue, useMemo, useState } from "react";
import ActionForm, { Submit } from "./ActionForm";
import { FieldRow } from "./ui/Field";
import { renderMarkdown } from "../../lib/markdown";

// Document panel: preview / source / edit, plus a copyable locator (the
// `scripts/jh` command that prints the same text — the data lives in the
// database, so a command replaces the old file path). The preview is either
// pre-sanitized HTML from lib/markdown.js (html prop — markdown-it with
// html:false, see that file's security notes) or arbitrary React children
// (e.g. the worksheet table). The source view is the stored text, monospace,
// whitespace intact.
//
// edit: { action, hidden, note? } adds an "Edit" tab — a textarea posting
// `content` (plus the hidden fields) to the server action. On a wide window
// the editor sits beside a live preview of what is being typed (same
// renderer, same sanitizing); on a narrow one the editor stands alone.
const LABEL = { rendered: "Preview", source: "Source", edit: "Edit" };

export default function DocView({ path, raw, html, children, edit }) {
  const [view, setView] = useState("rendered");
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState(null); // null until the editor is touched
  const text = draft ?? raw ?? "";
  const deferred = useDeferredValue(text);
  const liveHtml = useMemo(() => (view === "edit" ? renderMarkdown(deferred) : ""), [view, deferred]);
  const dirty = draft != null && draft !== (raw ?? "");

  async function copyPath() {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable: the text is still selectable */
    }
  }

  const tab = (name) => (
    <button type="button" role="tab" className="ui-tab" aria-selected={view === name} onClick={() => setView(name)}>
      {LABEL[name]}
      {name === "edit" && dirty ? " •" : ""}
    </button>
  );

  return (
    <div className="ui-doc">
      <div className="ui-doc-bar">
        <span className="ui-tabs" role="tablist">
          {tab("rendered")}
          {tab("source")}
          {edit && tab("edit")}
        </span>
        {path && <code className="ui-doc-path">{path}</code>}
        {path && (
          <button type="button" className="ui-tab" onClick={copyPath} title="Copy the command that prints this document">
            {copied ? "Copied" : "Copy"}
          </button>
        )}
      </div>
      {view === "edit" && edit ? (
        <div className="ui-doc-edit">
          <ActionForm action={edit.action} hidden={edit.hidden} layout="fill">
            <textarea
              name="content"
              value={text}
              onChange={(e) => setDraft(e.target.value)}
              spellCheck="true"
              aria-label="Document source"
            />
            <FieldRow>
              <Submit primary>Save</Submit>
              <span className="muted">{edit.note ?? "Markdown. The previous version is kept in the revision history."}</span>
            </FieldRow>
          </ActionForm>
          <div className="ui-doc-live" aria-label="Live preview">
            <p className="ui-doc-live-label">Preview of the text on the left{dirty ? ", not saved yet" : ""}</p>
            <div className="ui-prose" dangerouslySetInnerHTML={{ __html: liveHtml }} />
          </div>
        </div>
      ) : view === "source" ? (
        <pre className="ui-pre">{raw}</pre>
      ) : html != null ? (
        <div className="ui-prose" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <div className="ui-doc-body">{children}</div>
      )}
    </div>
  );
}

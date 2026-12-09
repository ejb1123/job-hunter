"use client";
// A value to paste somewhere else (the Workday Skills field): the text in a
// read-only box that selects itself on focus, plus a Copy button that reports
// its own outcome. Works without the clipboard API too: select and copy.
import { useState } from "react";
import Button from "./ui/Button";

export default function CopyText({ text, label = "Copy" }) {
  const [state, setState] = useState("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("done");
    } catch {
      setState("manual");
    }
    setTimeout(() => setState("idle"), 2500);
  }
  return (
    <span className="ui-copy">
      <input readOnly value={text} aria-label="Text to copy" onFocus={(e) => e.currentTarget.select()} />
      <Button onClick={copy}>{state === "done" ? "Copied" : label}</Button>
      {state === "manual" && <span className="muted">select the text and copy it</span>}
    </span>
  );
}

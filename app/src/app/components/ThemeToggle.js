"use client";

import { useEffect, useState } from "react";

// Three-state theme cycle: system -> light -> dark -> system.
// "system" clears the override so tokens.css decides (dark unless the system
// prefers light); explicit choices pin [data-theme] on <html> and persist to
// localStorage. The inline script in layout.js applies the stored choice
// before first paint. Rendered as a sidebar row.
const ORDER = ["system", "light", "dark"];
const GLYPH = { system: "◐", light: "○", dark: "●" };

export default function ThemeToggle() {
  const [mode, setMode] = useState("system");

  useEffect(() => {
    try {
      const stored = localStorage.getItem("theme");
      if (stored === "light" || stored === "dark") setMode(stored);
    } catch {
      /* localStorage unavailable: stay on system */
    }
  }, []);

  function cycle() {
    const next = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length];
    setMode(next);
    try {
      if (next === "system") {
        delete document.documentElement.dataset.theme;
        localStorage.removeItem("theme");
      } else {
        document.documentElement.dataset.theme = next;
        localStorage.setItem("theme", next);
      }
    } catch {
      /* still applies for this page view via dataset */
    }
  }

  return (
    <button type="button" className="ui-rail-link" onClick={cycle} title="Cycle theme: system, light, dark">
      <span className="ui-rail-key" aria-hidden="true">
        {GLYPH[mode]}
      </span>
      <span className="ui-rail-label">Theme: {mode}</span>
    </button>
  );
}

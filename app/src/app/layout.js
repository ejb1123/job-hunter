import "@fontsource-variable/ibm-plex-sans";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./globals.css";
import Nav from "./components/Nav";
import Keyboard from "./components/Keyboard";
import Assistant from "./components/Assistant";

export const metadata = {
  title: { default: "job-hunter", template: "%s · job-hunter" },
  description: "Local-first job search pipeline",
  // The app has native dark mode; this tag tells the Dark Reader extension to
  // stand down. Without it, Dark Reader injects --darkreader-* inline styles
  // before React hydrates, causing hydration-mismatch warnings on any element
  // with an inline style (seen on /pipeline's stage columns, 2026-08-12) and
  // double-darkening the dark theme.
  other: { "darkreader-lock": "true" },
};

// Runs synchronously before the body renders so a stored theme or sidebar
// choice (or an open assistant drawer) never flashes the wrong state. No stored theme = no data-theme
// attribute: dark, unless the system prefers light (tokens.css).
const init = `(function(){try{var d=document.documentElement,t=localStorage.getItem("theme");if(t==="light"||t==="dark")d.dataset.theme=t;if(localStorage.getItem("nav")==="collapsed")d.dataset.nav="collapsed";if(localStorage.getItem("asst-open")==="1")d.dataset.asst="open"}catch(e){}})()`;

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: init }} />
        <div className="ui-shell">
          <Nav />
          <main className="ui-main">{children}</main>
        </div>
        <Assistant />
        <Keyboard />
      </body>
    </html>
  );
}

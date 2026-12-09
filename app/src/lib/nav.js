// The app's pages, in sidebar order. `key` is the letter that follows g to
// jump there; `count` names a field of GET /api/nav. Shared by the sidebar
// (components/Nav.js) and the keyboard layer (components/Keyboard.js).
export const NAV_LINKS = [
  { href: "/", label: "Today", key: "t", also: [], count: "attention", hot: true, countTitle: "things that need you today" },
  { href: "/pipeline", label: "Pipeline", key: "p", also: ["/applications"], count: "active", countTitle: "applications in play" },
  { href: "/postings", label: "Postings", key: "o", also: [], count: "postings", countTitle: "open postings" },
  { href: "/contacts", label: "Contacts", key: "c", also: ["/outreach"] },
  { href: "/mail", label: "Job mail", key: "m", also: [] },
  { href: "/bank", label: "Experience bank", key: "b", also: [] },
  { href: "/resumes", label: "Resumes", key: "r", also: [] },
  { href: "/facts", label: "Facts needed", key: "f", also: [], count: "facts", countTitle: "open questions" },
  { href: "/runs", label: "Runs", key: "u", also: ["/digests"] },
  { href: "/feedback", label: "Feedback", key: "k", also: [], count: "feedback", countTitle: "open feedback items", foot: true },
  { href: "/settings", label: "Settings", key: "s", also: [], foot: true },
];

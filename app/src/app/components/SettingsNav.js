"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/settings", label: "Automation & profile" },
  { href: "/settings/sources", label: "Sources & watch companies" },
  { href: "/settings/filters", label: "Tracks & filters" },
  { href: "/settings/watchlist", label: "Local watchlist" },
  { href: "/settings/gmail", label: "Gmail" },
];

export default function SettingsNav() {
  const path = usePathname() ?? "";
  return (
    <nav className="ui-subnav" aria-label="Settings sections">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} aria-current={path === t.href ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

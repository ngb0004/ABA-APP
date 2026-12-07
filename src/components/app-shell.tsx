"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { IdleWatcher } from "./idle-watcher";
import { Lion } from "./lion";
import { APP_NAME } from "@/lib/brand";
import { tutorialForPath } from "../../tutorials/manifest";

type NavItem = { href: string; label: string; icon: ReactNode };

const I = (d: string) => (
  <svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
);
const ICONS = {
  caseload: I("M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z"),
  clients: I(
    "M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M21 19v-1a4 4 0 0 0-3-3.9M15.5 3.1a3.5 3.5 0 0 1 0 6.8",
  ),
  payors: I("M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6zM9 12l2 2 4-4"),
  audit: I("M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"),
  settings: I(
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  ),
  help: I("M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"),
  play: I("M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM10 8.5v7l6-3.5z"),
  menu: I("M4 7h16M4 12h16M4 17h16"),
};

/** The signed-in frame: black sidebar with the lion and menu, a top bar with the user, and the page. */
export function AppShell(props: {
  children: ReactNode;
  user: { name: string; role: string };
  /** Which admin menus this person (or the member being viewed as) has. */
  menu: { audit: boolean; settings: boolean };
  /** The "Viewing as" banner, when an admin views the app as someone. */
  banner?: ReactNode;
  demo: boolean;
  logout: ReactNode;
  idle: { timeoutSeconds: number; warningSeconds: number };
}) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const items: NavItem[] = [
    { href: "/", label: "Caseload", icon: ICONS.caseload },
    { href: "/clients", label: "Clients", icon: ICONS.clients },
    { href: "/payors", label: "Payor rules", icon: ICONS.payors },
    ...(props.menu.audit ? [{ href: "/audit", label: "Audit log", icon: ICONS.audit }] : []),
    ...(props.menu.settings ? [{ href: "/settings", label: "Settings", icon: ICONS.settings }] : []),
    { href: "/help", label: "Help", icon: ICONS.help },
  ];
  // A how-to video for this page, if there is one (tutorials/manifest.ts).
  const howTo = tutorialForPath(path);
  const active = (href: string) =>
    href === "/" ? path === "/" : path.startsWith(href) || (href === "/clients" && path.startsWith("/plans"));
  const initials = props.user.name
    .split(/\s+/)
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <div className={`shell${open ? " menu-open" : ""}`}>
      <aside
        className="sidebar"
        aria-label="Main menu"
        onClick={(e) => e.target === e.currentTarget && setOpen(false)}
      >
        <Link href="/" className="brand">
          <Lion size={40} />
          {APP_NAME}
        </Link>
        <nav className="nav">
          {items.map((it) => (
            <Link key={it.href} href={it.href} className={active(it.href) ? "active" : undefined}>
              {it.icon}
              {it.label}
            </Link>
          ))}
        </nav>
        <div className="sidebar-card">
          <strong>{props.demo ? "Demo site" : "Synthetic data only"}</strong>
          {props.demo
            ? "Fictional clients only. Never enter or upload real client information here."
            : "This build holds fictional clients only. Do not enter real client information."}
        </div>
      </aside>
      <div className="content">
        <div className="topbar">
          <button className="menu-toggle" aria-label="Open menu" onClick={() => setOpen(true)}>
            {ICONS.menu}
          </button>
          <Link href="/account" className="who" title="Your preferences" data-testid="your-preferences">
            <span className="avatar" aria-hidden="true">
              {initials || "?"}
            </span>
            <span>
              <span className="name">{props.user.name}</span>
              <span className="role" style={{ display: "block" }}>
                {props.user.role}
              </span>
            </span>
          </Link>
          <span className="spacer" />
          {howTo && (
            <Link
              href={`/help#${howTo.key}`}
              className="watch-how"
              data-testid="watch-how"
              aria-label={`Watch how: ${howTo.title} (video)`}
            >
              {ICONS.play}
              <span className="watch-how-text">Watch how</span>
            </Link>
          )}
          <span className="demo-pill">
            {props.demo ? "Demo: fictional data only" : "Synthetic data only"}
          </span>
          {props.logout}
        </div>
        {props.banner}
        <IdleWatcher {...props.idle} />
        <main>{props.children}</main>
      </div>
    </div>
  );
}

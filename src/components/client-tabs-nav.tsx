"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { clientTabForPath, type ClientTab } from "@/lib/client-tabs";

/** The client tab bar (see ClientTabs). The current tab follows the URL. */
export function ClientTabsNav({ tabs }: { tabs: ClientTab[] }) {
  const current = clientTabForPath(usePathname());
  const nav = useRef<HTMLElement>(null);
  // On a phone the bar scrolls sideways: bring the current tab into view without moving the page.
  useEffect(() => {
    const el = nav.current;
    const active = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!el || !active || el.scrollWidth <= el.clientWidth) return;
    const left = active.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft;
    el.scrollLeft = Math.max(0, left - (el.clientWidth - active.offsetWidth) / 2);
  }, [current]);
  return (
    <nav ref={nav} className="tabs client-tabs" aria-label="Client" data-testid="client-tabs">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === current ? "page" : undefined}
          data-testid={t.testId}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

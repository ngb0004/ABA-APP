"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * Behavior for the server-rendered plan section navigator (plan-section-nav.tsx):
 * scroll-spy (aria-current on the section in view), jumping to a section and
 * focusing its heading, and the narrow-screen disclosure. The list markup and
 * state markers come in as children, from the same data as the section cards.
 */
export function SectionNavController(props: {
  sections: { key: string; title: string }[];
  children: ReactNode;
}) {
  const { sections } = props;
  const [current, setCurrent] = useState<string | null>(sections[0]?.key ?? null);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const keys = sections.map((s) => s.key).join(" ");

  const anchor = (key: string) => document.getElementById(`section-${key}`);
  /** The narrow-screen bar is showing (the wide-screen column hides the toggle). */
  const barMode = () => !!toggle.current && toggle.current.offsetParent !== null;

  // Scroll-spy: the current section is the last whose top has passed the line just
  // below the sticky offset (scroll-margin-top). An IntersectionObserver watching a
  // thin band at that line says when a section crosses it.
  useEffect(() => {
    const list = keys ? keys.split(" ") : [];
    const els = list.map(anchor).filter((e): e is HTMLElement => !!e);
    if (!els.length) return;
    const nav = panel.current?.closest("nav") as HTMLElement | null;
    const layout = nav?.parentElement ?? null;
    const lineOf = () => parseFloat(getComputedStyle(els[0]!).scrollMarginTop || "0") + 8;
    const compute = () => {
      const line = lineOf();
      let cur = list[0]!;
      for (const el of els) if (el.getBoundingClientRect().top <= line) cur = el.id.slice("section-".length);
      setCurrent(cur);
    };
    let io: IntersectionObserver | null = null;
    const observe = () => {
      // Sections sit below the narrow-screen bar: offset them by its height.
      if (layout && nav) {
        if (barMode()) layout.style.setProperty("--plan-nav-offset", `${Math.ceil(nav.offsetHeight) + 12}px`);
        else layout.style.removeProperty("--plan-nav-offset");
      }
      io?.disconnect();
      const line = Math.round(lineOf());
      const below = Math.max(0, window.innerHeight - line - 2);
      io = new IntersectionObserver(compute, { rootMargin: `-${line}px 0px -${below}px 0px` });
      els.forEach((e) => io!.observe(e));
      compute();
    };
    observe();
    window.addEventListener("resize", observe);
    return () => {
      io?.disconnect();
      window.removeEventListener("resize", observe);
    };
  }, [keys]);

  // Mark the current entry (the list is server-rendered, so mark it in the DOM),
  // and keep it visible inside the column when the column scrolls on its own.
  useEffect(() => {
    const root = panel.current;
    if (!root) return;
    let mark: HTMLElement | null = null;
    root.querySelectorAll<HTMLElement>(".plan-nav-list a[data-nav-key]").forEach((a) => {
      const on = a.dataset.navKey === current;
      if (on) {
        a.setAttribute("aria-current", "true");
        mark = a;
      } else a.removeAttribute("aria-current");
    });
    // The wide-screen column scrolls on its own; on narrow screens the open list does.
    const scroller = barMode() ? (open ? root : null) : root.closest("nav");
    if (mark && scroller && scroller.scrollHeight > scroller.clientHeight) {
      const box = scroller.getBoundingClientRect();
      const r = (mark as HTMLElement).getBoundingClientRect();
      // The summary stays pinned at the top of the list: keep the entry clear of it.
      const head = root.querySelector<HTMLElement>(".plan-nav-summary")?.offsetHeight ?? 0;
      if (r.top < box.top + head || r.bottom > box.bottom)
        scroller.scrollTop += r.top - box.top - head - (box.height - head - r.height) / 2;
    }
  });

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) toggle.current?.focus();
  }, []);

  // Close the narrow-screen list on a click outside it.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const nav = panel.current?.closest("nav");
      if (nav && !nav.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  function jump(key: string) {
    const el = anchor(key);
    if (!el) return false;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setOpen(false);
    setCurrent(key);
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    history.replaceState(history.state, "", `#section-${key}`);
    const heading = el.querySelector<HTMLElement>("h2") ?? el;
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
    return true;
  }

  const index = Math.max(
    0,
    sections.findIndex((s) => s.key === current),
  );
  const shown = sections[index];

  return (
    <>
      <button
        ref={toggle}
        type="button"
        className="plan-nav-toggle"
        aria-expanded={open}
        aria-controls={panelId}
        data-testid="plan-nav-bar"
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            e.preventDefault();
            close(true);
          }
        }}
      >
        <span className="plan-nav-toggle-text">
          {shown ? (
            <>
              <span className="plan-nav-of">
                Section {index + 1} of {sections.length}:
              </span>{" "}
              {shown.title}
            </>
          ) : (
            "Sections"
          )}
        </span>
        <span className="plan-nav-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      <div
        id={panelId}
        ref={panel}
        className={`plan-nav-panel${open ? " open" : ""}`}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            e.preventDefault();
            close(true);
          }
        }}
        onClick={(e) => {
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[data-nav-key]");
          if (a && jump(a.dataset.navKey!)) e.preventDefault();
        }}
      >
        {props.children}
      </div>
    </>
  );
}

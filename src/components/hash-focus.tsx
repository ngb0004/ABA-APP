"use client";

import { useEffect } from "react";

/**
 * Moves keyboard focus (and the view) to the element the URL's #anchor names, so a link from the
 * packet checklist lands a keyboard or screen-reader user on the section to act on, not the page top.
 */
export function HashFocus() {
  useEffect(() => {
    const go = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      const el = id ? document.getElementById(id) : null;
      if (!el) return;
      if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
      el.scrollIntoView({ block: "start" });
      el.focus({ preventScroll: true });
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, []);
  return null;
}

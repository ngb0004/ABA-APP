/**
 * The plan page's section navigator: one entry per section, in plan order, with
 * its full "N. Title" label and compact state markers (text, never color alone).
 * Built from the same section data as the cards, so it re-renders with them.
 */
import { sectionDone } from "./sections";

export type NavSectionInput = {
  key: string;
  ordinal: number;
  title: string;
  state: string;
  content: string;
  items: { status: string | null }[];
  redraftReason?: string | null;
  drift?: { status: "unchanged" | "changed" | "not_recorded" } | null;
};

/** A marker's badge class matches the section card's badge colors. */
export type NavMarker = { cls: string; text: string; icon?: string };

export type NavItem = {
  key: string;
  ordinal: number;
  title: string;
  /** "N. Title": the full title, never the number alone. */
  label: string;
  state: string;
  /** The section's state marker, then any flags (redraft, changed values, open items). */
  markers: NavMarker[];
  needsReview: boolean;
};

export type NavModel = {
  items: NavItem[];
  total: number;
  /** Approved or not applicable: done, as in the plan's progress panel. */
  done: number;
  /** Approved only. */
  approved: number;
  notApplicable: number;
  /** "N of M approved", or, when some are not applicable, "N of M done (A approved, B not applicable)". */
  summary: string;
  /** The first section still needing the BCBA, or null when every section is done. */
  next: NavItem | null;
};

function stateMarker(s: NavSectionInput): NavMarker {
  switch (s.state) {
    case "approved":
      return { cls: "approved", text: "Approved", icon: "✓" };
    case "not_applicable":
      return { cls: "na", text: "Not applicable" };
    case "edited":
      return { cls: "edited", text: "Edited" };
    case "draft":
      return { cls: "draft", text: s.content.trim() ? "Draft" : "Not started" };
    default:
      return { cls: "draft", text: s.state.replace(/_/g, " ") };
  }
}

export function sectionNavModel(sections: NavSectionInput[]): NavModel {
  const items = [...sections]
    .sort((a, b) => a.ordinal - b.ordinal)
    .map((s): NavItem => {
      const done = sectionDone(s.state);
      const na = s.state === "not_applicable";
      const redraft = !!s.redraftReason && !na;
      const changed = s.state === "approved" && !!s.drift && s.drift.status !== "unchanged";
      const open = done ? 0 : s.items.filter((i) => i.status === null).length;
      const markers = [stateMarker(s)];
      if (redraft) markers.push({ cls: "warn", text: "Needs redraft" });
      if (changed) markers.push({ cls: "changed", text: "Values changed" });
      if (open > 0) markers.push({ cls: "todo", text: `${open} open ${open === 1 ? "item" : "items"}` });
      return {
        key: s.key,
        ordinal: s.ordinal,
        title: s.title,
        label: `${s.ordinal}. ${s.title}`,
        state: s.state,
        markers,
        needsReview: !done || redraft || changed,
      };
    });
  const done = sections.filter((s) => sectionDone(s.state)).length;
  const approved = sections.filter((s) => s.state === "approved").length;
  const notApplicable = sections.filter((s) => s.state === "not_applicable").length;
  return {
    items,
    total: items.length,
    done,
    approved,
    notApplicable,
    summary:
      notApplicable > 0
        ? `${done} of ${items.length} done (${approved} approved, ${notApplicable} not applicable)`
        : `${approved} of ${items.length} approved`,
    next: items.find((i) => i.needsReview) ?? null,
  };
}

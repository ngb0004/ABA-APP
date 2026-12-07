import { describe, expect, it } from "vitest";
import { sectionNavModel, type NavSectionInput } from "@/lib/plan/section-nav";

const sec = (over: Partial<NavSectionInput> & { key: string; ordinal: number }): NavSectionInput => ({
  title: `Title ${over.key}`,
  state: "draft",
  content: "",
  items: [],
  redraftReason: null,
  drift: null,
  ...over,
});

describe("plan section navigator model", () => {
  const sections = [
    sec({
      key: "c",
      ordinal: 3,
      title: "Assessment Results",
      state: "edited",
      content: "x",
      items: [{ status: null }],
    }),
    sec({ key: "a", ordinal: 1, title: "Client Information", state: "approved", content: "x" }),
    sec({ key: "b", ordinal: 2, title: "Diagnosis and Referral", state: "not_applicable" }),
    sec({
      key: "d",
      ordinal: 4,
      title: "Goal Summary",
      state: "draft",
      content: "text",
      redraftReason: "The plan's assessments changed.",
      items: [{ status: null }, { status: null }, { status: "answered" }],
    }),
    sec({ key: "e", ordinal: 5, title: "Crisis Plan", state: "draft" }),
  ];
  const m = sectionNavModel(sections);

  it("lists sections in plan order with the full title, never the number alone", () => {
    expect(m.items.map((i) => i.key)).toEqual(["a", "b", "c", "d", "e"]);
    expect(m.items.map((i) => i.label)).toEqual([
      "1. Client Information",
      "2. Diagnosis and Referral",
      "3. Assessment Results",
      "4. Goal Summary",
      "5. Crisis Plan",
    ]);
  });

  it("gives each section a text state marker in the card's badge colors, plus flags", () => {
    const markers = Object.fromEntries(m.items.map((i) => [i.key, i.markers]));
    expect(markers.a).toEqual([{ cls: "approved", text: "Approved", icon: "✓" }]);
    expect(markers.b).toEqual([{ cls: "na", text: "Not applicable" }]);
    expect(markers.c).toEqual([
      { cls: "edited", text: "Edited" },
      { cls: "todo", text: "1 open item" },
    ]);
    expect(markers.d).toEqual([
      { cls: "draft", text: "Draft" },
      { cls: "warn", text: "Needs redraft" },
      { cls: "todo", text: "2 open items" },
    ]);
    expect(markers.e).toEqual([{ cls: "draft", text: "Not started" }]);
  });

  it("counts approved and not-applicable sections as done, and says which is which", () => {
    expect(m.done).toBe(2);
    expect(m.approved).toBe(1);
    expect(m.notApplicable).toBe(1);
    expect(m.total).toBe(5);
    expect(m.summary).toBe("2 of 5 done (1 approved, 1 not applicable)");
  });

  it("never calls a not-applicable section approved", () => {
    const n = sectionNavModel([
      sec({ key: "a", ordinal: 1, state: "not_applicable" }),
      sec({ key: "b", ordinal: 2, state: "not_applicable" }),
      sec({ key: "c", ordinal: 3, state: "draft" }),
    ]);
    expect(n.approved).toBe(0);
    expect(n.summary).toBe("2 of 3 done (0 approved, 2 not applicable)");
  });

  it("the next section to review is the first not done", () => {
    expect(m.next?.key).toBe("c");
    expect(m.next?.label).toBe("3. Assessment Results");
  });

  it("an approved section whose values changed needs review again; open items on done sections are not counted", () => {
    const n = sectionNavModel([
      sec({ key: "a", ordinal: 1, state: "approved", items: [{ status: null }] }),
      sec({ key: "b", ordinal: 2, state: "approved", drift: { status: "changed" } }),
      sec({ key: "c", ordinal: 3, state: "approved", drift: { status: "unchanged" } }),
    ]);
    expect(n.items[0]!.markers).toEqual([{ cls: "approved", text: "Approved", icon: "✓" }]);
    expect(n.items[1]!.markers.map((x) => x.text)).toEqual(["Approved", "Values changed"]);
    expect(n.next?.key).toBe("b");
    expect(n.summary).toBe("3 of 3 approved");
  });

  it("has no next section when every section is done", () => {
    const n = sectionNavModel([
      sec({ key: "a", ordinal: 1, state: "approved" }),
      sec({ key: "b", ordinal: 2, state: "not_applicable", redraftReason: "ignored when not applicable" }),
    ]);
    expect(n.next).toBeNull();
    expect(n.items[1]!.markers).toEqual([{ cls: "na", text: "Not applicable" }]);
  });
});

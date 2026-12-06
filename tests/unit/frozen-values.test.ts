import { describe, expect, it } from "vitest";
import { SourcedContext, type SourcedValue } from "@/lib/firewall";
import {
  FrozenValuesSchema,
  frozenContext,
  renderApprovedText,
  renumberFrozenGoalKeys,
  sectionValueDrift,
  snapshotValues,
  usedValueKeys,
} from "@/lib/plan/frozen";

const v = (key: string, value: string | number, display = String(value)): SourcedValue => ({
  key,
  label: `Label of ${key}`,
  value,
  display,
  source: { kind: "test", description: `Source of ${key}`, href: `/src/${key}` },
  facts: ["qualitative fact"],
});

const live = (over: Record<string, SourcedValue> = {}) =>
  new SourcedContext(
    [
      v("client.name", "Alpha"),
      v("caregiver.primary", "Alpha's mother"),
      v("score.total.2", 42, "42"),
      v("goal.3.current_pct", 0.8, "80%"),
      v("auth.97153.hours_per_week", 40, "40 hours"),
    ].map((x) => over[x.key] ?? x),
  );

describe("values used by a section", () => {
  it("counts explicit tokens and the [Client]/[Caregiver] placeholders the renderer resolves", () => {
    const text = "[Client] scored {{score.total.2}}; [Caregiver] attended. Again {{ score.total.2 }}.";
    expect(usedValueKeys(text, live())).toEqual(["caregiver.primary", "client.name", "score.total.2"]);
    expect(usedValueKeys("No figures here.", live())).toEqual([]);
  });
});

describe("snapshot at approval", () => {
  it("stores the value, display, label and source of every value the text uses, nothing else", () => {
    const snap = snapshotValues("[Client] reached {{goal.3.current_pct}}.", live());
    expect(Object.keys(snap).sort()).toEqual(["client.name", "goal.3.current_pct"]);
    expect(snap["goal.3.current_pct"]).toEqual({
      value: 0.8,
      display: "80%",
      label: "Label of goal.3.current_pct",
      source: { kind: "test", description: "Source of goal.3.current_pct", href: "/src/goal.3.current_pct" },
    });
    expect(FrozenValuesSchema.parse(snap)).toEqual(snap);
  });

  it("refuses to snapshot a reference to a value that does not exist", () => {
    expect(() => snapshotValues("{{score.total.9}}", live())).toThrow(/score\.total\.9/);
  });

  it("renders approved text from the snapshot, not from live values", () => {
    const text = "[Client] reached {{goal.3.current_pct}}.";
    const snap = snapshotValues(text, live());
    const changed = live({ "goal.3.current_pct": v("goal.3.current_pct", 0.9, "90%") });
    expect(renderApprovedText(text, snap, changed, "text")).toBe("Alpha reached 80%.");
    expect(renderApprovedText(text, snap, changed, "html")).toContain(">80%</a>");
    // A section with no snapshot (not approved) renders live.
    expect(renderApprovedText(text, null, changed, "text")).toBe("Alpha reached 90%.");
    expect(frozenContext(snap).get("goal.3.current_pct")!.display).toBe("80%");
  });
});

describe("drift since approval", () => {
  const text = "[Client] scored {{score.total.2}} and reached {{goal.3.current_pct}}.";

  it("is empty while every live value matches the snapshot", () => {
    const snap = snapshotValues(text, live());
    expect(sectionValueDrift(text, snap, live())).toEqual({ status: "unchanged", changes: [] });
  });

  it("lists each changed value as old → new", () => {
    const snap = snapshotValues(text, live());
    const now = live({ "goal.3.current_pct": v("goal.3.current_pct", 0.85, "85%") });
    expect(sectionValueDrift(text, snap, now)).toEqual({
      status: "changed",
      changes: [{ key: "goal.3.current_pct", label: "Label of goal.3.current_pct", old: "80%", new: "85%" }],
    });
  });

  it("counts a change in the underlying value even when the display is the same", () => {
    const snap = snapshotValues(text, live());
    const now = live({ "score.total.2": v("score.total.2", 42.4, "42") });
    expect(sectionValueDrift(text, snap, now).changes.map((c) => c.key)).toEqual(["score.total.2"]);
  });

  it("reports a value that is no longer on record", () => {
    const snap = snapshotValues(text, live());
    const now = new SourcedContext(
      live()
        .values()
        .filter((x) => x.key !== "score.total.2"),
    );
    expect(sectionValueDrift(text, snap, now).changes).toEqual([
      { key: "score.total.2", label: "Label of score.total.2", old: "42", new: null },
    ]);
  });

  it("treats an approval without a snapshot as not recorded when the text uses values", () => {
    expect(sectionValueDrift(text, null, live()).status).toBe("not_recorded");
    expect(sectionValueDrift("Plain words only.", null, live()).status).toBe("unchanged");
  });
});

describe("goal renumbering", () => {
  it("moves snapshot keys with the goal tokens when an earlier goal is removed", () => {
    const snap = {
      "goal.2.current_pct": { value: 1, display: "1", label: "a", source: { kind: "k", description: "d" } },
      "goal.4.current_pct": { value: 2, display: "2", label: "b", source: { kind: "k", description: "d" } },
      "client.name": { value: "A", display: "A", label: "c", source: { kind: "k", description: "d" } },
    };
    expect(Object.keys(renumberFrozenGoalKeys(snap, 3)).sort()).toEqual([
      "client.name",
      "goal.2.current_pct",
      "goal.3.current_pct",
    ]);
    expect(renumberFrozenGoalKeys(snap, 3)["goal.3.current_pct"]!.display).toBe("2");
  });
});

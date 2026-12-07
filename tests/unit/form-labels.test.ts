import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { clientFields } from "@/components/client-fields";
import { RECORDED_EVENTS } from "@/lib/payors/evaluate";
import { eventOptions, eventWords } from "@/lib/payors/event-labels";
import { allowedSigners, signerDisplay } from "@/lib/intake/derive";
import { describeMissingValue, fillMissingValues, missingValues } from "@/lib/goals/checks";

/** The event rules as the payor library holds them: payor name and params, from seed/payors.yaml. */
function seedEventRules() {
  const seed = parse(readFileSync("seed/payors.yaml", "utf8")) as {
    payors: { name: string; rules?: { type: string; params?: unknown }[] }[];
  };
  return seed.payors.flatMap((p) =>
    (p.rules ?? [])
      .filter((r) => r.type === "event_trigger")
      .map((r) => ({ payorName: p.name, params: r.params })),
  );
}

describe("payor event check boxes", () => {
  it("show words from the payor rule data, never raw identifiers", () => {
    const opts = eventOptions(RECORDED_EVENTS, seedEventRules());
    expect(opts.map((o) => o.value)).toEqual(RECORDED_EVENTS);
    for (const o of opts) {
      expect(o.label).not.toMatch(/_/);
      expect(o.label).not.toBe(o.value.replace(/_/g, " "));
    }
    const byValue = Object.fromEntries(opts.map((o) => [o.value, o.label]));
    expect(byValue.bcba_transfer).toMatch(/^BCBA transfer \(Amerigroup .*: Transition of care form/);
    expect(byValue.insurance_changed_to_umr).toMatch(/^Insurance changed to UMR \(UMR/);
    expect(byValue.plan_is_aetna_better_health_medicaid).toMatch(/^Plan is Aetna Better Health Medicaid \(/);
  });

  it("read as words even without rule data (the edit form)", () => {
    expect(eventWords("bcba_transfer")).toBe("BCBA transfer");
    const events = clientFields.find((f) => f.name === "events")!;
    expect(events.options!.map((o) => (typeof o === "string" ? o : o.label))).toContain("BCBA transfer");
  });
});

describe("guardian 'May sign'", () => {
  const guardians = [
    { name: "Pat Testcase", relationship: "mother", legalCustody: true, canSign: true },
    { name: "Sam Testcase", relationship: "father", legalCustody: false, canSign: false },
  ];

  it("shows a ticked guardian at once, saying what signing waits on", () => {
    const d = signerDisplay(allowedSigners({}, guardians), guardians);
    expect(d.now).toBe("Not known yet: it depends on the custody arrangement asked in intake");
    expect(d.pending).toBe(
      "Marked as may sign: Pat Testcase. They are listed as signers once the custody arrangement is recorded in the parent intake.",
    );
  });

  it("once custody is recorded, a custodial guardian is a signer and nothing is pending", () => {
    const d = signerDisplay(
      allowedSigners({ custody_arrangement: { value: "Joint legal custody" } }, guardians),
      guardians,
    );
    expect(d).toEqual({ now: "Pat Testcase", pending: null });
  });

  it("a ticked guardian without legal custody is explained, not silently dropped", () => {
    const g = [{ name: "Sam Testcase", relationship: "father", legalCustody: false, canSign: true }];
    const d = signerDisplay(allowedSigners({ custody_arrangement: { value: "Sole legal custody" } }, g), g);
    expect(d.pending).toMatch(/without legal custody they cannot sign/);
  });

  it("the form explains the dependency next to the box", () => {
    const list = clientFields.find((f) => f.name === "guardians")!;
    const canSign = list.fields!.find((f) => f.name === "canSign")!;
    expect(canSign.checkedHelp).toMatch(/custody arrangement is recorded in the parent intake/);
  });
});

describe("goal values with no data yet", () => {
  const has = (k: string) => k === "goal.1.introduced";
  it("render as a clear phrase, not [missing value]", () => {
    expect(fillMissingValues("Baseline is {{goal.1.baseline_pct}} since {{goal.1.introduced}}.", has)).toBe(
      "Baseline is (no data yet) since {{goal.1.introduced}}.",
    );
  });
  it("are listed with the unresolved placeholders", () => {
    expect(
      missingValues(has, "Baseline {{goal.1.baseline_pct}}", "{{goal.1.baseline_pct}} and {{x.y}}"),
    ).toEqual(["baseline: no data yet", "{{x.y}}: no value on record"]);
    expect(describeMissingValue("goal.2.projected_mastery")).toBe("projected mastery: not on record");
  });
});

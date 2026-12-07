import { describe, expect, it } from "vitest";
import type { Role } from "@prisma/client";
import type { PlanBundle } from "@/lib/plan/context";
import type { Rule, RuleResult, ScopeFinding } from "@/lib/payors/types";
import { RULE_TYPES } from "@/lib/payors/types";
import type { SectionDrift } from "@/lib/plan/frozen";
import {
  CHECKLIST_KINDS,
  CHECKLIST_LINK_DECISIONS,
  CHECKLIST_RULE_TYPES,
  checklistLink,
  documentTarget,
  payorDocumentLink,
} from "@/lib/services/checklist-links";
import { buildChecklist, linkChecklist } from "@/lib/services/packets";
import { documentPresent } from "@/lib/payors/evaluate";
import type { EvalContext } from "@/lib/payors/context";

const ids = { planId: "plan-1", clientId: "client-1" };

describe("checklist link decisions", () => {
  it("records a decision for every checklist kind (a new kind fails here until it gets one)", () => {
    // Update this list deliberately: [] means "no in-app place, show no link".
    expect(CHECKLIST_LINK_DECISIONS).toEqual({
      plan_sections: ["section"],
      plan_values: ["section"],
      goal_graphs: ["goal"],
      vbmapp_grid: ["assessments"],
      attachment: [],
      "rule:required_document": ["attachment", "plan", "goal"],
      "rule:outcome_measure_schedule": ["assessments"],
      "rule:signature_type": [],
      "rule:event_trigger": ["attachment", "plan", "goal"],
      "rule:submission_channel": [],
      payor_scope: ["insurance"],
      letter_requirement: [],
      letter_deadline: [],
    });
    expect(Object.keys(CHECKLIST_LINK_DECISIONS).sort()).toEqual([...CHECKLIST_KINDS].sort());
  });

  it("has a kind for every payor rule type the checklist shows", () => {
    for (const t of CHECKLIST_RULE_TYPES) {
      expect(RULE_TYPES).toContain(t);
      expect(CHECKLIST_KINDS).toContain(`rule:${t}`);
    }
    const ruleKinds = CHECKLIST_KINDS.filter((k) => k.startsWith("rule:")).map((k) => k.slice(5));
    expect(ruleKinds.sort()).toEqual([...CHECKLIST_RULE_TYPES].sort());
  });

  it("maps payor document names to where they are recorded", () => {
    expect(documentTarget("Diagnostic evaluation")).toEqual({
      to: "attachment",
      attachmentKind: "diagnostic_evaluation",
    });
    expect(documentTarget("Most recent IEP, IFSP, and/or 504 plan")).toEqual({
      to: "attachment",
      attachmentKind: "iep",
    });
    expect(documentTarget("PA cover sheet (Appendix D)")).toEqual({
      to: "attachment",
      attachmentKind: "payor_form",
      title: "PA cover sheet (Appendix D)",
    });
    expect(documentTarget("Fictional payor cover page")).toEqual({
      to: "attachment",
      attachmentKind: "payor_form",
      title: "Fictional payor cover page",
    });
    expect(documentTarget("Letter of medical necessity")).toEqual({
      to: "attachment",
      attachmentKind: "other",
      title: "Letter of medical necessity",
    });
    expect(documentTarget("Treatment plan")).toEqual({ to: "plan" });
    expect(documentTarget("Updated data and graphs")).toEqual({ to: "goal", goalId: null });
    // A payor's requirements reference is read via the payor document link, not attached.
    expect(documentTarget("Fictional Payor ABA Documentation Requirements")).toBeUndefined();
  });

  it("prefills the payor's document name as the title, so the recorded attachment satisfies the rule", () => {
    const t = documentTarget("PA cover sheet (Appendix D)")!;
    const link = checklistLink(t, ids, "BCBA")!;
    expect(link.href).toBe(
      "/clients/client-1/records?attach=payor_form&title=PA%20cover%20sheet%20(Appendix%20D)#attachments",
    );
    const title = new URL(link.href, "http://x").searchParams.get("title")!;
    const ctx = {
      attachments: [{ kind: "payor_form", title, documentDate: null }],
    } as unknown as EvalContext;
    expect(documentPresent("PA cover sheet (Appendix D)", ctx).present).toBe(true);
  });
});

describe("checklistLink", () => {
  const section = {
    to: "section",
    sectionKey: "background",
    ordinal: 2,
    title: "Background",
    why: "approve",
  } as const;

  it("links each target to its page and anchor", () => {
    expect(checklistLink(section, ids, "BCBA")).toEqual({
      label: "Go to section 2. Background (first not approved)",
      href: "/plans/plan-1#section-background",
    });
    expect(checklistLink({ to: "goal", goalId: "g1" }, ids, "BCBA")?.href).toBe(
      "/clients/client-1/goals#goal-g1",
    );
    expect(checklistLink({ to: "assessments" }, ids, "BCBA")?.href).toBe("/clients/client-1/assessments");
    expect(checklistLink({ to: "attachment", attachmentKind: "iep" }, ids, "BCBA")).toEqual({
      label: "Record the IEP under Attachments",
      href: "/clients/client-1/records?attach=iep#attachments",
    });
    expect(
      checklistLink({ to: "attachment", attachmentKind: "diagnostic_evaluation", review: true }, ids, "BCBA"),
    ).toEqual({
      label: "Review the diagnostic evaluation under Attachments",
      href: "/clients/client-1/records#attachments",
    });
    expect(checklistLink({ to: "insurance" }, ids, "AUTH_COORDINATOR")?.href).toBe(
      "/clients/client-1/records#insurance",
    );
    expect(checklistLink({ to: "plan" }, ids, "AUTH_COORDINATOR")?.href).toBe("/plans/plan-1");
  });

  it("gives no link to a page the role cannot open or act on", () => {
    // Auth coordinators see goal names only, not goal data.
    expect(checklistLink({ to: "goal", goalId: "g1" }, ids, "AUTH_COORDINATOR")).toBeUndefined();
    const none: Role[] = ["PARENT"];
    for (const role of none) {
      expect(checklistLink(section, ids, role)).toBeUndefined();
      expect(checklistLink({ to: "attachment", attachmentKind: "iep" }, ids, role)).toBeUndefined();
    }
    expect(checklistLink({ to: "attachment", attachmentKind: "iep" }, ids, "RBT")).toBeUndefined();
    expect(checklistLink(section, ids, null)).toBeUndefined();
  });

  it("links a payor document out only over http(s)", () => {
    expect(payorDocumentLink({ name: "PA manual", url: "https://example.org/pa.pdf" })).toEqual({
      label: "Payor document: PA manual",
      href: "https://example.org/pa.pdf",
    });
    expect(payorDocumentLink({ name: "x", url: "javascript:alert(1)" })).toBeUndefined();
    expect(payorDocumentLink({ name: "x", url: null })).toBeUndefined();
  });
});

const rule = (type: Rule["type"], params: Record<string, unknown>, url: string | null = null): Rule =>
  ({
    id: `r-${type}`,
    payorKey: "p",
    type,
    params,
    verified: true,
    source: { key: null, name: "Fictional payor manual", version: null, section: null, url },
    notes: null,
  }) as unknown as Rule;

const result = (r: Rule, rawStatus: RuleResult["rawStatus"], documentOnFile?: boolean): RuleResult => ({
  rule: r,
  status: rawStatus,
  rawStatus,
  message: `${r.type} message`,
  evidence: [],
  ...(documentOnFile !== undefined ? { documentOnFile } : {}),
});

function bundle(): PlanBundle {
  return {
    plan: {
      id: ids.planId,
      sections: [
        { key: "intro", ordinal: 1, title: "Introduction", state: "approved" },
        { key: "background", ordinal: 2, title: "Background", state: "draft" },
        { key: "goals", ordinal: 3, title: "Goals", state: "edited" },
      ],
    },
    client: { id: ids.clientId, attachments: [{ id: "a1", title: "Old evaluation" }] },
    goals: [
      { id: "g1", dataPoints: [{}] },
      { id: "g2", dataPoints: [] },
    ],
    administrations: [],
    letters: [
      {
        id: "l1",
        status: "confirmed",
        extracted: {
          requirements: ["Send a fade plan"],
          fields: [{ field: "deadline", value: "2027-01-01", verified: true }],
        },
      },
    ],
  } as unknown as PlanBundle;
}

describe("buildChecklist targets", () => {
  const results = [
    result(rule("required_document", { doc: "Diagnostic evaluation" }, "https://example.org/m.pdf"), "fail"),
    result(rule("outcome_measure_schedule", {}), "warn"),
    result(rule("signature_type", {}), "warn"),
    result(rule("event_trigger", { event: "x", requires: "PA cover sheet" }), "fail", false),
    result(rule("submission_channel", {}, "https://example.org/s.pdf"), "pass"),
  ];
  const scope: ScopeFinding[] = [{ id: "scope:state", status: "warn", message: "Wrong state", evidence: [] }];
  const drift = new Map<string, SectionDrift>([
    ["intro", { status: "changed", changes: [] } as unknown as SectionDrift],
  ]);
  const items = buildChecklist(bundle(), results, {}, scope, drift);

  it("covers every kind and stays inside each kind's decision", () => {
    expect(new Set(items.map((i) => i.kind))).toEqual(new Set(CHECKLIST_KINDS));
    for (const i of items) {
      expect(CHECKLIST_KINDS).toContain(i.kind);
      if (i.status === "ok") expect(i.target).toBeUndefined();
      else if (i.target) expect(CHECKLIST_LINK_DECISIONS[i.kind]).toContain(i.target.to);
      else expect(CHECKLIST_LINK_DECISIONS[i.kind]).toEqual([]);
    }
  });

  it("points at the first unapproved section, the first changed one, and the first goal without data", () => {
    const by = (k: string) => items.find((i) => i.key === k)!;
    expect(by("auto:plan").target).toMatchObject({ to: "section", sectionKey: "background" });
    expect(by("auto:values").target).toMatchObject({ to: "section", sectionKey: "intro", why: "reapprove" });
    expect(by("auto:graphs").target).toEqual({ to: "goal", goalId: "g2" });
    expect(by("auto:vbmapp").target).toEqual({ to: "assessments" });
  });

  it("links an event only when it occurred and its document is missing", () => {
    const guidance = buildChecklist(
      bundle(),
      [result(rule("event_trigger", { event: "x", requires: "PA cover sheet" }), "warn")],
      {},
    ).find((i) => i.kind === "rule:event_trigger")!;
    expect(guidance.status).toBe("todo");
    expect(guidance.target).toBeUndefined();
    // warn_only: the event occurred and the recommended document is missing.
    const recommended = buildChecklist(
      bundle(),
      [
        result(
          rule("event_trigger", { event: "x", requires: "Diagnostic evaluation", warn_only: true }),
          "warn",
          false,
        ),
      ],
      {},
    ).find((i) => i.kind === "rule:event_trigger")!;
    expect(recommended.status).toBe("todo");
    expect(recommended.target).toEqual({ to: "attachment", attachmentKind: "diagnostic_evaluation" });
  });

  it("asks to review, not record, a document already on file that needs a manual check", () => {
    const row = buildChecklist(
      bundle(),
      [
        result(
          rule("required_document", { doc: "Diagnostic evaluation", must_include: ["x"] }),
          "warn",
          true,
        ),
      ],
      {},
    ).find((i) => i.kind === "rule:required_document")!;
    expect(row.target).toEqual({ to: "attachment", attachmentKind: "diagnostic_evaluation", review: true });
    expect(linkChecklist([row], ids, "BCBA")[0]!.goTo?.label).toBe(
      "Review the diagnostic evaluation under Attachments",
    );
  });

  it("anchors a missing updated-data row on the first goal without data", () => {
    const row = buildChecklist(
      bundle(),
      [result(rule("required_document", { doc: "Updated data from previous authorization" }), "fail")],
      {},
    ).find((i) => i.kind === "rule:required_document")!;
    expect(row.target).toEqual({ to: "goal", goalId: "g2" });
  });

  it("gives a payor requirements reference only the payor document link", () => {
    const row = buildChecklist(
      bundle(),
      [
        result(
          rule(
            "required_document",
            { doc: "Fictional ABA Documentation Requirements" },
            "https://example.org/r.pdf",
          ),
          "fail",
        ),
      ],
      {},
    ).find((i) => i.kind === "rule:required_document")!;
    expect(row.target).toBeUndefined();
    expect(row.payorSource).toEqual({ name: "Fictional payor manual", url: "https://example.org/r.pdf" });
  });

  it("resolves links for the viewer and keeps ok and done rows unchanged", () => {
    const rows = linkChecklist(items, ids, "BCBA");
    const doc = rows.find((i) => i.kind === "rule:required_document")!;
    expect(doc.goTo?.href).toBe("/clients/client-1/records?attach=diagnostic_evaluation#attachments");
    expect(doc.payorDocument).toEqual({
      label: "Payor document: Fictional payor manual",
      href: "https://example.org/m.pdf",
    });
    expect(doc.action).toBe("Obtain from Fictional payor manual");
    expect(rows.find((i) => i.kind === "rule:event_trigger")!.goTo?.href).toContain("attach=payor_form");
    expect(rows.find((i) => i.kind === "payor_scope")!.goTo?.href).toBe(
      "/clients/client-1/records#insurance",
    );
    for (const r of rows.filter((i) => i.status === "ok")) {
      expect(r.goTo).toBeUndefined();
      expect(r.payorDocument).toBeUndefined();
    }
    const done = linkChecklist(
      buildChecklist(bundle(), results, { "rule:r-required_document": true }, scope, drift),
      ids,
      "BCBA",
    );
    expect(done.find((i) => i.kind === "rule:required_document")!.goTo).toBeUndefined();
    // No role (an inactive client's read-only packet): no links at all.
    expect(linkChecklist(items, ids, null).some((i) => "goTo" in i)).toBe(false);
  });
});

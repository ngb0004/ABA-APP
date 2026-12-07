import { describe, expect, it } from "vitest";
import { actionLabel, auditDetails, recordLabel } from "@/lib/audit-labels";

describe("audit log labels", () => {
  it("names actions in plain words, with acronyms in capitals", () => {
    expect(actionLabel("ai:call")).toBe("AI call");
    expect(actionLabel("ai:privacy_blocked")).toBe("AI call blocked for privacy");
    expect(actionLabel("payor_rule:verify")).toBe("Payor rule: verify");
    expect(actionLabel("auth:mfa_enrolled")).toBe("MFA set up");
    expect(actionLabel("vbmapp:confirm")).toBe("VB-MAPP import confirmed");
    expect(actionLabel("read:findMany")).toBe("Record read (findMany)");
    expect(actionLabel("write:update")).toBe("Record write (update)");
    expect(actionLabel("intake:submit")).toBe("Intake submitted");
  });

  it("names records instead of showing model names", () => {
    expect(recordLabel("PlanSection")).toBe("Plan section");
    expect(recordLabel("BenefitsCheck")).toBe("Benefits check");
    expect(recordLabel("VbmappImport")).toBe("VB-MAPP import");
    expect(recordLabel("VbmappAdministration")).toBe("VB-MAPP administration");
    expect(recordLabel("ClientPayor")).toBe("Client insurance");
    expect(recordLabel("Goal")).toBe("Goal");
  });

  it("keeps the full details (an AI call's prompt hash is never cut off)", () => {
    const meta = {
      promptHash: "a".repeat(64),
      model: "mock-model",
      provider: "mock",
      task: "draft_section",
      section: "treatment_goals",
      attempt: 1,
      outcome: "ok",
      clientId: "00000000-0000-4000-8000-000000000000",
    };
    const d = auditDetails(meta);
    expect(d.long).toBe(true);
    expect(d.preview.length).toBeLessThanOrEqual(161);
    expect(d.full).toContain(meta.promptHash);
    expect(auditDetails({ a: 1 })).toEqual({ full: '{\n  "a": 1\n}', preview: '{"a":1}', long: false });
  });
});

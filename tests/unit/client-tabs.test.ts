import { describe, expect, it } from "vitest";
import { clientTabForPath, clientTabs } from "@/lib/client-tabs";
import { initialPlanFirst, packetState } from "@/lib/services/client-plans";

const ID = "11111111-2222-4333-8444-555555555555";
const keys = (role: Parameters<typeof clientTabs>[0]) => clientTabs(role, ID).map((t) => t.key);

describe("client tabs", () => {
  it("puts Treatment plan between Goals and Records, before Payor requirements", () => {
    expect(clientTabs("BCBA", ID).map((t) => t.label)).toEqual([
      "Overview",
      "Intake",
      "Assessments",
      "Goals",
      "Treatment plan",
      "Records",
      "Payor requirements",
    ]);
  });

  it("links each tab to the client's page and keeps the existing test ids", () => {
    const tabs = clientTabs("BCBA", ID);
    expect(tabs.find((t) => t.key === "plans")).toMatchObject({
      href: `/clients/${ID}/plans`,
      testId: "plans-link",
    });
    expect(tabs.find((t) => t.key === "overview")!.href).toBe(`/clients/${ID}`);
    expect(tabs.find((t) => t.key === "records")!.testId).toBe("records-link");
    expect(tabs.find((t) => t.key === "requirements")!.testId).toBe("requirements-link");
    expect(tabs.find((t) => t.key === "assessments")!.testId).toBe("assessments-link");
  });

  it("shows each role only the tabs it may open", () => {
    expect(keys("BCBA")).toEqual([
      "overview",
      "intake",
      "assessments",
      "goals",
      "plans",
      "records",
      "requirements",
    ]);
    expect(keys("BCaBA")).toEqual([
      "overview",
      "intake",
      "assessments",
      "goals",
      "plans",
      "records",
      "requirements",
    ]);
    // The coordinator sees plans and payor requirements, not the intake.
    expect(keys("AUTH_COORDINATOR")).toEqual([
      "overview",
      "assessments",
      "goals",
      "plans",
      "records",
      "requirements",
    ]);
    // RBTs work from Goals: no treatment plan, no payor requirements.
    expect(keys("RBT")).toEqual(["overview", "intake", "assessments", "goals", "records"]);
    expect(keys("PARENT")).toEqual([]);
    expect(keys(null)).toEqual([]);
  });

  it("marks the tab a route belongs to", () => {
    expect(clientTabForPath(`/clients/${ID}`)).toBe("overview");
    expect(clientTabForPath(`/clients/${ID}/intake`)).toBe("intake");
    expect(clientTabForPath(`/clients/${ID}/assessments`)).toBe("assessments");
    expect(clientTabForPath(`/clients/${ID}/vbmapp`)).toBe("assessments");
    expect(clientTabForPath(`/clients/${ID}/goals`)).toBe("goals");
    expect(clientTabForPath(`/clients/${ID}/plans`)).toBe("plans");
    expect(clientTabForPath(`/clients/${ID}/records?tab=x`)).toBe("records");
    expect(clientTabForPath(`/clients/${ID}/requirements#a`)).toBe("requirements");
    // A plan and its packet belong to the Treatment plan tab.
    expect(clientTabForPath(`/plans/${ID}`)).toBe("plans");
    expect(clientTabForPath(`/plans/${ID}/packet`)).toBe("plans");
    expect(clientTabForPath("/clients")).toBeNull();
    expect(clientTabForPath("/clients/new")).toBeNull();
    expect(clientTabForPath("/payors")).toBeNull();
    expect(clientTabForPath(null)).toBeNull();
  });
});

describe("plan list facts", () => {
  it("packet state: not exported, exported, submitted", () => {
    expect(packetState(null)).toBe("not_exported");
    expect(packetState({ status: "draft", exportedAt: null })).toBe("not_exported");
    expect(packetState({ status: "ready", exportedAt: new Date() })).toBe("exported");
    expect(packetState({ status: "submitted", exportedAt: new Date() })).toBe("submitted");
  });

  it("the initial plan comes first until there is a plan or a reauthorization", () => {
    expect(initialPlanFirst(null, 0)).toBe(true);
    expect(initialPlanFirst("initial", 0)).toBe(true);
    expect(initialPlanFirst("initial", 1)).toBe(false);
    expect(initialPlanFirst("reauth", 0)).toBe(false);
  });
});

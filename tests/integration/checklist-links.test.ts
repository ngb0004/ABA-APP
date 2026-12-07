import { describe, expect, it } from "vitest";
import { packetView } from "@/lib/services/packets";
import { createPlan, planView } from "@/lib/services/plans";
import { sectionDone } from "@/lib/plan/sections";
import { AS_OF } from "../helpers/synthetic-eval";
import { clientId, ctxAs } from "../helpers/ctx";

const bcba = ctxAs("BCBA");

describe("packet checklist links", () => {
  it("links an unapproved plan to its first unapproved section's anchor", async () => {
    const plan = await createPlan(bcba, clientId("client2"), "reauth");
    const first = (await planView(bcba, plan.id, AS_OF)).sections.find((s) => !sectionDone(s.state))!;
    const pv = await packetView(bcba, plan.id, AS_OF);
    const item = pv.checklist.find((i) => i.kind === "plan_sections")!;
    expect(item.status).toBe("missing");
    expect(item.goTo).toEqual({
      label: `Go to section ${first.ordinal}. ${first.title} (first not approved)`,
      href: `/plans/${plan.id}#section-${first.key}`,
    });
    // Ok rows carry no link; every link stays inside the app or is the payor's own document.
    for (const i of pv.checklist) {
      if (i.status === "ok" || i.done) expect(i.goTo).toBeUndefined();
      if (i.goTo) expect(i.goTo.href.startsWith("/")).toBe(true);
      if (i.payorDocument) expect(i.payorDocument.href).toMatch(/^https?:\/\//);
    }

    // The auth coordinator manages the packet but does not see goal data: no link to it.
    const ac = await packetView(ctxAs("AUTH_COORDINATOR"), plan.id, AS_OF);
    expect(ac.checklist.find((i) => i.kind === "plan_sections")!.goTo?.href).toBe(item.goTo!.href);
    expect(ac.checklist.some((i) => i.goTo?.href.includes("/goals"))).toBe(false);
  });
});

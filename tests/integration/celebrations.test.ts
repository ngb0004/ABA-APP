import { afterAll, describe, expect, it } from "vitest";
import { db, withOrg } from "@/lib/db";
import {
  goalApprovalProgress,
  planSectionProgress,
  setCelebrationsPreference,
  showCelebrationsFor,
} from "@/lib/services/celebrations";
import { createPlan, markSectionNotApplicable } from "@/lib/services/plans";
import { clientId, ctxAs, userOf } from "../helpers/ctx";

const bcba = ctxAs("BCBA");
const rbt = ctxAs("RBT");

afterAll(async () => {
  await db().user.updateMany({
    where: { id: { in: [bcba.userId, rbt.userId] } },
    data: { showCelebrations: true },
  });
});

describe("celebrations preference", () => {
  it("is on by default for every user", async () => {
    expect(await showCelebrationsFor(userOf("PARENT").id)).toBe(true);
    expect(await showCelebrationsFor(bcba.userId)).toBe(true);
  });

  it("changes only the signed-in person's own setting, for any role, and is audited", async () => {
    await setCelebrationsPreference(rbt, { showCelebrations: false });
    expect(await showCelebrationsFor(rbt.userId)).toBe(false);
    expect(await showCelebrationsFor(bcba.userId)).toBe(true);
    const events = await withOrg(bcba, (tx) =>
      tx.auditEvent.findMany({
        where: { action: "user:preferences_update", entityId: rbt.userId },
        orderBy: { createdAt: "desc" },
        take: 1,
      }),
    );
    expect(events[0]).toMatchObject({
      userId: rbt.userId,
      entityType: "User",
      meta: { showCelebrations: false, previous: true },
    });
    await setCelebrationsPreference(rbt, { showCelebrations: true });
    expect(await showCelebrationsFor(rbt.userId)).toBe(true);
  });

  it("accepts only a boolean", async () => {
    await expect(setCelebrationsPreference(bcba, { showCelebrations: "no" })).rejects.toThrow();
    await expect(
      setCelebrationsPreference(bcba, { showCelebrations: false, userId: rbt.userId }),
    ).rejects.toThrow();
    expect(await showCelebrationsFor(rbt.userId)).toBe(true);
  });
});

describe("celebration progress", () => {
  it("counts a plan's done sections as the plan page does", async () => {
    const plan = await createPlan(bcba, clientId("client1"), "initial");
    const start = await planSectionProgress(bcba, plan.id);
    expect(start.done).toBe(0);
    expect(start.total).toBeGreaterThan(10);
    await markSectionNotApplicable(bcba, plan.id, "school_plan", "Home services only");
    expect(await planSectionProgress(bcba, plan.id)).toEqual({ done: 1, total: start.total });
  });

  it("counts a client's current goals", async () => {
    const goal = await withOrg(bcba, (tx) =>
      tx.goal.findFirstOrThrow({ where: { clientId: clientId("client1") }, select: { id: true } }),
    );
    const p = await goalApprovalProgress(bcba, goal.id);
    expect(p.total).toBeGreaterThan(0);
    expect(p.done).toBeLessThanOrEqual(p.total);
  });
});

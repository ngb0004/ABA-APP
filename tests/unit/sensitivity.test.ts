import { describe, expect, it } from "vitest";
import { visibleClientsWhere } from "@/lib/access/clients";
import {
  canSeeField,
  fieldAccess,
  redactClient,
  redactMemberIds,
  redactRestricted,
  requireGroup,
} from "@/lib/sensitivity";

const client = {
  id: "c",
  dob: new Date("2022-01-01T00:00:00Z"),
  guardians: [{ name: "Pat Example", relationship: "parent", legalCustody: true, canSign: true }],
};

describe("field sensitivity per role", () => {
  it("tags model fields with a group and answers per role", () => {
    expect(canSeeField("RBT", "Client", "dob")).toBe(false);
    expect(canSeeField("RBT", "Client", "firstName")).toBe(true);
    expect(canSeeField("BCaBA", "ClientPayor", "memberId")).toBe(false);
    expect(canSeeField("AUTH_COORDINATOR", "ClientPayor", "memberId")).toBe(true);
    expect(canSeeField("AUTH_COORDINATOR", "Goal", "objective")).toBe(false);
    expect(canSeeField("AUTH_COORDINATOR", "AssessmentScore", "value")).toBe(false);
    expect(canSeeField("BCBA", "PlanSection", "items.restricted_statement.note")).toBe(true);
    expect(canSeeField("BCaBA", "PlanSection", "items.restricted_statement.note")).toBe(false);
    expect(canSeeField(null, "Client", "firstName")).toBe(false);
  });

  it("an RBT gets no date of birth and no custody flags; the BCBA gets both", () => {
    const r = redactClient("RBT", client);
    expect(r.dob).toBeNull();
    expect(r.guardians).toEqual([{ name: "Pat Example", relationship: "parent" }]);
    expect(redactClient("BCBA", client)).toEqual(client);
    expect(redactClient("AUTH_COORDINATOR", client).guardians[0]).toHaveProperty("legalCustody", true);
  });

  it("member IDs only for the BCBA and the coordinator", () => {
    const rows = [{ id: "p", memberId: "SYN-1" }];
    expect(redactMemberIds("BCaBA", rows)).toEqual([{ id: "p", memberId: null }]);
    expect(redactMemberIds("RBT", rows)[0]!.memberId).toBeNull();
    expect(redactMemberIds("AUTH_COORDINATOR", rows)[0]!.memberId).toBe("SYN-1");
  });

  it("restricted intake answers for the BCBA only", () => {
    const answers = { a: 1, b: 2 };
    const of = (k: string) => (k === "b" ? "restricted" : "normal") as "restricted" | "normal";
    expect(redactRestricted(answers, of, "BCBA")).toEqual(answers);
    for (const r of ["BCaBA", "RBT", "AUTH_COORDINATOR", "PARENT"] as const)
      expect(redactRestricted(answers, of, r)).toEqual({ a: 1 });
  });

  it("flags for views, and a refusal for pages made of one group", () => {
    expect(fieldAccess("RBT")).toEqual({
      birthDate: false,
      memberId: false,
      payor: false,
      custody: false,
      intake: true,
      restricted: false,
      clinical: true,
    });
    expect(() => requireGroup("AUTH_COORDINATOR", "clinical")).toThrow("Forbidden: field:clinical");
    expect(() => requireGroup("RBT", "clinical")).not.toThrow();
  });
});

describe("client list filter", () => {
  const base = { orgId: "o", userId: "u" };
  it("all for the BCBA and coordinator, assigned for BCaBA and RBT, none for a parent", () => {
    expect(visibleClientsWhere({ ...base, role: "BCBA" })).toEqual({});
    expect(visibleClientsWhere({ ...base, role: "AUTH_COORDINATOR" })).toEqual({});
    expect(visibleClientsWhere({ ...base, role: "RBT" })).toEqual({
      assignments: { some: { membership: { userId: "u", orgId: "o", role: "RBT" } } },
    });
    expect(visibleClientsWhere({ ...base, role: "PARENT" })).toEqual({ id: { in: [] } });
    expect(visibleClientsWhere({ ...base, userId: null, role: "RBT" })).toEqual({ id: { in: [] } });
  });
});

import type { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { viewAsRefusal, type ViewAsMember } from "@/lib/auth/view-as";
import { ACTIONS, ADMIN_ACTIONS, can, PERMISSIONS } from "@/lib/permissions";
import { canSeeGroup } from "@/lib/sensitivity";

const STAFF: Role[] = ["BCBA", "BCaBA", "RBT", "AUTH_COORDINATOR"];

describe("the admin add-on (permissions)", () => {
  it("only an admin manages the practice, whatever the role", () => {
    for (const role of [...STAFF, "PARENT" as const]) {
      expect(can(role, "org:manage")).toBe(false);
      expect(can({ role, isAdmin: false }, "org:manage")).toBe(false);
      expect(PERMISSIONS[role]).not.toContain("org:manage");
    }
    for (const role of STAFF) expect(can({ role, isAdmin: true }, "org:manage")).toBe(true);
    // A parent account is never an admin, even if a flag said so.
    expect(can({ role: "PARENT", isAdmin: true }, "org:manage")).toBe(false);
    expect(can({ role: "PARENT", isAdmin: true }, "client:read")).toBe(false);
  });

  it("adds client and team management to any staff role, never clinical sign-off or restricted fields", () => {
    for (const role of STAFF) {
      const admin = { role, isAdmin: true };
      // Managing insurance needs the payor group: never for an admin RBT (no insurance details).
      for (const a of ADMIN_ACTIONS)
        expect(can(admin, a)).toBe(a !== "insurance:manage" || canSeeGroup(role, "payor"));
      for (const a of [
        "section:approve",
        "plan:sign",
        "plan:finalize",
        "goal:approve",
        "client:read_restricted",
      ] as const)
        expect(can(admin, a)).toBe(can(role, a));
    }
    // An RBT admin can now edit any client and its care team.
    expect(can({ role: "RBT", isAdmin: true }, "client:write")).toBe(true);
    expect(can({ role: "RBT", isAdmin: true }, "client:assign")).toBe(true);
    expect(can({ role: "RBT", isAdmin: false }, "client:assign")).toBe(false);
    expect(can({ role: "RBT", isAdmin: true }, "insurance:manage")).toBe(false);
    expect(can({ role: "BCaBA", isAdmin: true }, "insurance:manage")).toBe(true);
  });

  it("a role passed alone keeps its own permissions (no admin add-on)", () => {
    for (const role of STAFF)
      for (const a of ACTIONS)
        if (a !== "org:manage") expect(can(role, a)).toBe(PERMISSIONS[role].includes(a));
  });
});

const member = (role: Role, over: Partial<ViewAsMember> = {}): ViewAsMember => ({
  userId: `${role}-user`,
  role,
  isAdmin: false,
  name: `${role} person`,
  isPlatformCurator: false,
  ...over,
});
const admin = (role: Role) => ({ userId: "admin-user", role, isAdmin: true });

describe("who an admin may view as", () => {
  it("a BCBA admin may view as any other staff member, never a parent, a curator, or themselves", () => {
    for (const r of STAFF) expect(viewAsRefusal(admin("BCBA"), member(r), "organization")).toBeNull();
    expect(viewAsRefusal(admin("BCBA"), member("BCBA", { isAdmin: true }), "organization")).toBeNull();
    expect(viewAsRefusal(admin("BCBA"), member("PARENT"), "organization")).toMatch(/Parent/);
    expect(viewAsRefusal(admin("BCBA"), member("BCBA", { isPlatformCurator: true }), "organization")).toMatch(
      /Yoma support/,
    );
    expect(viewAsRefusal(admin("BCBA"), member("BCBA", { userId: "admin-user" }), "organization")).toMatch(
      /yourself/,
    );
  });

  it("never reveals more than the admin may see: an office-manager admin cannot view as a clinician", () => {
    const coord = admin("AUTH_COORDINATOR");
    expect(viewAsRefusal(coord, member("BCBA"), "organization")).toMatch(
      /can see information your own role can't/,
    );
    expect(viewAsRefusal(coord, member("RBT"), "organization")).toMatch(/can't/);
    expect(viewAsRefusal(coord, member("BCaBA"), "organization")).toMatch(/can't/);
    // An RBT admin cannot view as the BCBA (restricted history, approvals) either.
    expect(viewAsRefusal(admin("RBT"), member("BCBA"), "organization")).toMatch(/can't/);
    // ...but may view as another RBT.
    expect(viewAsRefusal(admin("RBT"), member("RBT"), "organization")).toBeNull();
  });

  it("only an admin, and never on the Solo plan", () => {
    expect(
      viewAsRefusal({ userId: "x", role: "BCBA", isAdmin: false }, member("RBT"), "organization"),
    ).toMatch(/Only an admin/);
    expect(viewAsRefusal(admin("BCBA"), member("RBT"), "solo")).toMatch(/Solo plan/);
  });
});

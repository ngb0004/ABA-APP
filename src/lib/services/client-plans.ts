import { assertClientIdAccess } from "../access/clients";
import { toDay, type Day } from "../dates";
import { withOrg, type OrgCtx } from "../db";
import { registerClientNames } from "../log";
import { requirePermission } from "../permissions";
import { sectionDone } from "../plan/sections";

/** Where a plan's packet stands: never exported, exported (ready to hand off), or submitted to the payor. */
export type PacketState = "not_exported" | "exported" | "submitted";

export function packetState(p: { status: string; exportedAt: Date | null } | null | undefined): PacketState {
  if (p?.status === "submitted") return "submitted";
  return p?.exportedAt ? "exported" : "not_exported";
}

export const PACKET_STATE_LABEL: Record<PacketState, string> = {
  not_exported: "not exported",
  exported: "exported",
  submitted: "submitted",
};

/**
 * Which plan the client needs next: the initial plan when there is no authorization yet, or only an
 * initial one and no plan written; otherwise a reauthorization.
 */
export function initialPlanFirst(latestAuthKind: string | null | undefined, planCount: number): boolean {
  return !latestAuthKind || (latestAuthKind === "initial" && planCount === 0);
}

export type ClientPlanRow = {
  id: string;
  type: "initial" | "reauth";
  status: string;
  createdOn: Day;
  authorization: { startDate: Day; endDate: Day } | null;
  approved: number;
  sections: number;
  packet: PacketState;
  /** Not yet submitted to the payor: the plan is still being worked on. */
  open: boolean;
};

/**
 * A client's treatment plans for the Treatment plan tab: the current plan (the most recent one whose
 * packet is not yet submitted) and every other plan, newest first. Other plans can still be open (an
 * initial plan left unsubmitted when a reauthorization was started); `open` marks them.
 */
export async function clientPlans(ctx: OrgCtx, clientId: string) {
  requirePermission(ctx.role, "plan:read");
  return withOrg(ctx, async (tx) => {
    await assertClientIdAccess(tx, ctx, clientId);
    const client = await tx.client.findUniqueOrThrow({
      where: { id: clientId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        status: true,
        inactiveSince: true,
        inactiveReason: true,
        inactiveNote: true,
      },
    });
    registerClientNames(client);
    const latestAuth = await tx.authorization.findFirst({
      where: { clientId },
      orderBy: { endDate: "desc" },
      select: { kind: true },
    });
    const plans = await tx.plan.findMany({
      where: { clientId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        type: true,
        status: true,
        createdOn: true,
        authorization: { select: { startDate: true, endDate: true } },
        packet: { select: { status: true, exportedAt: true } },
        sections: { select: { state: true } },
      },
    });
    const rows: ClientPlanRow[] = plans.map((p) => {
      const packet = packetState(p.packet);
      return {
        id: p.id,
        type: p.type === "reauth" ? "reauth" : "initial",
        status: p.status,
        createdOn: toDay(p.createdOn),
        authorization: p.authorization
          ? { startDate: toDay(p.authorization.startDate), endDate: toDay(p.authorization.endDate) }
          : null,
        approved: p.sections.filter((s) => sectionDone(s.state)).length,
        sections: p.sections.length,
        packet,
        open: packet !== "submitted",
      };
    });
    const current = rows.find((r) => r.packet !== "submitted") ?? null;
    return {
      client,
      current,
      earlier: rows.filter((r) => r !== current),
      initialFirst: initialPlanFirst(latestAuth?.kind, rows.length),
    };
  });
}

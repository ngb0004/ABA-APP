import { NextResponse } from "next/server";
import { z } from "zod";
import { ctxFromSession, sessionFromRequest } from "@/lib/auth/session";
import { endViewAs, startViewAs } from "@/lib/auth/view-as";
import type { OrgCtx } from "@/lib/db";
import { DENIED_STATUSES, recordAccessDenied } from "@/lib/server/access-denied";
import { assertSameOrigin, errorResponse, readJson } from "@/lib/server/api";

const Start = z.object({ membershipId: z.uuid("Choose a team member") }).strict();

/**
 * Start "View as" (an admin, on their own session) or exit it. These two requests are the only
 * changes allowed while viewing as someone: exiting must always work, and starting is refused while
 * one is on. Each is audited (view_as:start / view_as:end).
 */
export async function POST(req: Request) {
  let ctx: OrgCtx | null = null;
  try {
    assertSameOrigin(req);
    const s = await sessionFromRequest(req);
    ctx = ctxFromSession(s);
    const { membershipId } = await readJson(req, Start);
    // The admin's own context: a view-as already on is refused inside startViewAs.
    const own = ctx.viewAs ? ctx : ctxFromSession({ ...s, viewAs: undefined });
    const r = await startViewAs(own, s.id, membershipId);
    return NextResponse.json({ ok: true, name: r.name, role: r.role, endsAt: r.endsAt.toISOString() });
  } catch (e) {
    const res = errorResponse(e, req);
    if (DENIED_STATUSES.has(res.status))
      await recordAccessDenied(ctx, { status: res.status, method: "POST", path: "/api/view-as", error: e });
    return res;
  }
}

export async function DELETE(req: Request) {
  try {
    assertSameOrigin(req);
    const s = await sessionFromRequest(req);
    await endViewAs(s.id, { orgId: s.orgId, userId: s.userId, role: s.role, isAdmin: s.isAdmin }, "exit");
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e, req);
  }
}

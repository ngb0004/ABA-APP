import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { currentSession } from "./current-session";
import { audit } from "../audit";
import { ctxFromSession } from "../auth/session";
import { withOrg, type OrgCtx } from "../db";
import { log } from "../log";
import { routePattern } from "./access-denied";
import { ForbiddenError } from "../log";
import { recordAccessDenied } from "./access-denied";
import { loadOr404 } from "./not-found";

export type PageCtx = OrgCtx & { role: NonNullable<OrgCtx["role"]>; isPlatformCurator: boolean };

/**
 * For server components: a fully authenticated org context, or redirect to login. While an admin
 * views as someone it is that member's context (read only), and the page view is audit-logged once
 * per request under the admin (view_as:page).
 */
export const requirePageCtx = cache(async (): Promise<PageCtx> => {
  const r = await currentSession();
  const s = r.session;
  if (r.ended === "idle") redirect("/login?reason=idle");
  if (!s || !s.orgId || !s.role) redirect("/login");
  const ctx = ctxFromSession({ ...s, orgId: s.orgId });
  if (ctx.viewAs) await auditViewAsPage(ctx);
  return { ...ctx, role: ctx.role!, isPlatformCurator: !!ctx.isPlatformCurator };
});

/** view_as:page: which page the admin opened while viewing as someone (route with ids, ids apart). */
async function auditViewAsPage(ctx: OrgCtx) {
  const path = (await headers()).get("x-yoma-page-path") ?? "";
  const { route, targetIds } = routePattern(path);
  try {
    await withOrg(ctx, (tx) =>
      audit(tx, {
        action: "view_as:page",
        entityType: "Route",
        entityId: targetIds[0] ?? null,
        meta: { route, targetIds },
      }),
    );
  } catch {
    log.error("Could not record a view-as page view", { route });
  }
}

export { asOfToday, practiceAsOf } from "./as-of";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Loads the record a page is about. A well-formed id that matches nothing (deleted, or another
 * org's row hidden by RLS) shows the normal 404 page instead of a server error.
 */
export async function orNotFound<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await loadOr404(load, notFound);
  } catch (e) {
    // A page this role may not open (e.g. payor requirements for an RBT) is "not found" too, and
    // audited like a refused API call. Refused clients (src/lib/access/clients.ts) arrive as 404s,
    // already audited.
    if (e instanceof ForbiddenError) {
      const s = (await currentSession()).session;
      await recordAccessDenied(s?.orgId ? ctxFromSession({ ...s, orgId: s.orgId }) : null, {
        status: 403,
        method: "GET",
        path: "/(page)",
        error: e,
      });
      notFound();
    }
    throw e;
  }
}

/** Route ids are UUIDs; anything else is a 404, not a server error. */
export async function uuidParam(params: Promise<{ id: string }>): Promise<string> {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  return id;
}

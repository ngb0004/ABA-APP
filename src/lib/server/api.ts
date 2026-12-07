import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { audit } from "../audit";
import { ctxFromRequest } from "../auth/session";
import { ViewAsReadOnlyError } from "../auth/view-as";
import { withOrg, type OrgCtx } from "../db";
import { HttpError, log } from "../log";
import { DENIED_STATUSES, recordAccessDenied, routePattern } from "./access-denied";
import { formatIssues } from "./zod-messages";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Handler<P> = (req: Request, ctx: OrgCtx, params: P) => Promise<Response | unknown>;

export const isMutating = (method: string) => method !== "GET" && method !== "HEAD";

/**
 * While an admin views as someone, a mutating request is refused before it runs (403, audited as
 * view_as:refused under the admin) and a read is audited as view_as:read. Every transaction is also
 * read only (src/lib/db.ts withOrg), so a write slipping past this check fails in the database.
 */
export async function guardViewAs(ctx: OrgCtx, req: Request) {
  if (!ctx.viewAs) return;
  const { route, targetIds } = routePattern(new URL(req.url).pathname);
  const refused = isMutating(req.method);
  try {
    await withOrg(ctx, (tx) =>
      audit(tx, {
        action: refused ? "view_as:refused" : "view_as:read",
        entityType: "Route",
        entityId: targetIds[0] ?? null,
        meta: { method: req.method, route, targetIds, ...(refused ? { status: 403 } : {}) },
      }),
    );
  } catch {
    log.error("Could not record a view-as request", { route });
  }
  if (refused) {
    log.warn("View-as mutation refused", { method: req.method, route });
    throw new ViewAsReadOnlyError(ctx.viewAs.targetName);
  }
}

/**
 * Wraps a route handler: authenticates (password + MFA + org), rejects
 * cross-origin mutations, refuses every mutation while viewing as someone, and maps errors to JSON
 * without leaking details.
 */
export function api<P = Record<string, string>>(fn: Handler<P>) {
  return async (req: Request, route: { params: Promise<P> }) => {
    let ctx: OrgCtx | null = null;
    try {
      if (isMutating(req.method)) assertSameOrigin(req);
      ctx = await ctxFromRequest(req);
      await guardViewAs(ctx, req);
      const params = await route.params;
      // Record ids are UUIDs; anything else is a 404, not a database error.
      for (const [k, v] of Object.entries((params ?? {}) as Record<string, unknown>))
        if ((k === "id" || k.endsWith("Id")) && (typeof v !== "string" || !UUID.test(v)))
          throw new HttpError(404, "Not found");
      const out = await fn(req, ctx, params);
      return out instanceof Response ? out : NextResponse.json(out ?? { ok: true });
    } catch (e) {
      const res = errorResponse(e, req);
      // A refused client (src/lib/access/clients.ts) wrote its own access:denied row already.
      const audited = !!(e as { audited?: unknown } | null)?.audited;
      if (DENIED_STATUSES.has(res.status) && !audited)
        await recordAccessDenied(ctx, {
          status: res.status,
          method: req.method,
          path: new URL(req.url).pathname,
          error: e,
        });
      return res;
    }
  };
}

export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (new URL(origin).host !== host) throw new HttpError(403, "Cross-origin request rejected");
}

/**
 * What an unhandled error was, for the server log: its kind, the route pattern (ids replaced),
 * a database error's code and the table/column it names, an upstream API's status, and the
 * first stack frame. Structure only: never the message, which can quote query data.
 */
export function errorShape(e: unknown, req?: Request): Record<string, unknown> {
  const out: Record<string, unknown> = { name: e instanceof Error ? e.name : typeof e };
  if (req)
    out.route = `${req.method} ${new URL(req.url).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id")}`;
  const x = (e ?? {}) as {
    code?: unknown;
    status?: unknown;
    meta?: Record<string, unknown>;
    stack?: unknown;
  };
  if (typeof x.code === "string" && /^[A-Z0-9_]{2,12}$/.test(x.code)) out.code = x.code;
  if (typeof x.status === "number") out.upstreamStatus = x.status;
  if (x.meta && typeof x.meta === "object")
    for (const k of ["modelName", "table", "column", "field_name", "target", "constraint"]) {
      const v = x.meta[k];
      if (typeof v === "string" && /^[\w."-]{1,80}$/.test(v)) out[k] = v;
      else if (Array.isArray(v) && v.every((s) => typeof s === "string" && /^[\w."-]{1,80}$/.test(s)))
        out[k] = v;
    }
  if (typeof x.stack === "string") {
    const frame = x.stack.split("\n").find((l) => /^\s+at /.test(l));
    if (frame)
      out.at = frame
        .trim()
        .replace(/\(.*[\\/](src|node_modules)[\\/]/, "($1/")
        .slice(0, 160);
  }
  return out;
}

/** The HTTP status of an error returned by the AI service's SDK (it carries status and headers), else null. */
function aiServiceStatus(e: unknown): number | null {
  if (!(e instanceof Error) || e instanceof HttpError) return null;
  const x = e as { status?: unknown; headers?: unknown };
  return typeof x.status === "number" && x.headers !== undefined ? x.status : null;
}

export function errorResponse(e: unknown, req?: Request) {
  if (e instanceof HttpError)
    return NextResponse.json(
      { ...e.data, error: e.message, ...(e.issues?.length ? { issues: e.issues } : {}) },
      { status: e.status },
    );
  if (e instanceof ZodError)
    return NextResponse.json(
      { error: "Please fix the following:", issues: formatIssues(e.issues) },
      { status: 400 },
    );
  if (e instanceof Error && e.name === "AiPrivacyError")
    return NextResponse.json(
      {
        error:
          "This text still holds an identifier (a name, date of birth, or member ID), so it was not sent to the AI. Remove it and try again.",
      },
      { status: 422 },
    );
  if (e instanceof Error && e.name === "AiFirewallError")
    return NextResponse.json({ error: e.message }, { status: 422 });
  const upstream = aiServiceStatus(e);
  if (upstream !== null) {
    log.error("AI service error", errorShape(e, req));
    if (upstream === 401 || upstream === 403)
      return NextResponse.json(
        {
          error:
            "The AI service refused this app's access key, so nothing was drafted. An administrator needs to update the AI key.",
        },
        { status: 503 },
      );
    if (upstream === 429 || upstream >= 500)
      return NextResponse.json(
        { error: "The AI service is busy right now, so nothing was drafted. Try again in a minute." },
        { status: 503 },
      );
    return NextResponse.json(
      {
        error:
          "The AI service returned an error, so nothing was drafted. Try again; if it keeps happening, tell your administrator.",
      },
      { status: 502 },
    );
  }
  // A write inside a view-as (read only) transaction: the database refused it.
  if (e instanceof Error && /read-only transaction/.test(e.message))
    return NextResponse.json(
      { error: "You're viewing as someone else, which is read only. Nothing was changed.", viewAs: true },
      { status: 403 },
    );
  if (e instanceof Error && /Record to update not found|No .* found/.test(e.message))
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  // Never echo internal errors: they can contain query data.
  log.error("Unhandled API error", errorShape(e, req));
  return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
}

export async function readJson<T>(req: Request, schema: { parse: (x: unknown) => T }): Promise<T> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new HttpError(400, "Expected a JSON body");
  }
  return schema.parse(body);
}

export async function readUpload(
  req: Request,
  maxBytes: number,
  /** Fields that may be longer than 500 characters (up to 200,000), e.g. JSON options. */
  longFields: string[] = [],
): Promise<{ filename: string; data: Buffer; fields: Record<string, string> }> {
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw new HttpError(400, "No file uploaded");
  if (file.size > maxBytes) throw new HttpError(413, "File too large");
  const fields: Record<string, string> = {};
  for (const [k, v] of form.entries())
    if (typeof v === "string") {
      if (longFields.includes(k) && v.length > 200_000) throw new HttpError(413, "Too much form data");
      fields[k] = v.slice(0, longFields.includes(k) ? 200_000 : 500);
    }
  return { filename: file.name, data: Buffer.from(await file.arrayBuffer()), fields };
}

import type { Metadata } from "next";
import Link from "next/link";
import { db, withOrg } from "@/lib/db";
import { requirePermission } from "@/lib/permissions";
import { requirePageCtx } from "@/lib/server/page-session";
import { orgSettings } from "@/lib/services/clients";
import { formatInstant } from "@/lib/clock";
import { actionLabel, auditDetails, recordLabel } from "@/lib/audit-labels";

export const metadata: Metadata = { title: "Audit log" };

const PAGE_SIZE = 300;
/** Automatic per-query events ("read:findMany", "write:update"). Hidden unless asked for. */
const AUTO_PREFIXES = ["read:", "write:"];

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ all?: string; before?: string; beforeId?: string }>;
}) {
  const ctx = await requirePageCtx();
  requirePermission(ctx, "audit:read");
  const sp = await searchParams;
  const showAll = sp.all === "1";
  const before = sp.before && !Number.isNaN(Date.parse(sp.before)) ? new Date(sp.before) : null;
  // Many events share a millisecond: page by (time, id) so none is skipped at a page boundary.
  const beforeId = sp.beforeId && /^[0-9a-f-]{36}$/i.test(sp.beforeId) ? sp.beforeId : null;
  const { rows, users, timeZone } = await withOrg(ctx, async (tx) => {
    const rows = await tx.auditEvent.findMany({
      where: {
        ...(before
          ? beforeId
            ? { OR: [{ createdAt: { lt: before } }, { createdAt: before, id: { lt: beforeId } }] }
            : { createdAt: { lt: before } }
          : {}),
        ...(showAll ? {} : { NOT: AUTO_PREFIXES.map((p) => ({ action: { startsWith: p } })) }),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: PAGE_SIZE,
    });
    // RLS also shows the caller's own memberships elsewhere: scope to this practice.
    const members = await tx.membership.findMany({
      where: { orgId: ctx.orgId },
      include: { user: { select: { name: true, email: true } } },
    });
    const org = await tx.org.findUnique({ where: { id: ctx.orgId }, select: { settings: true } });
    return {
      timeZone: orgSettings(org?.settings).timeZone,
      rows,
      users: new Map(members.map((m) => [m.userId, m.user.name || m.user.email])),
    };
  });
  // People no longer on the team keep their name on what they did (identity rows are global).
  const viewedAs = (m: unknown) =>
    m && typeof m === "object" && typeof (m as { viewedAs?: unknown }).viewedAs === "string"
      ? (m as { viewedAs: string }).viewedAs
      : null;
  const missing = [
    ...new Set(
      rows.flatMap((r) => [r.userId, viewedAs(r.meta)]).filter((id): id is string => !!id && !users.has(id)),
    ),
  ];
  if (missing.length)
    for (const u of await db().user.findMany({
      where: { id: { in: missing } },
      select: { id: true, name: true },
    }))
      users.set(u.id, `${u.name} (former member)`);
  const who = (id: string) => users.get(id) ?? `former member ${id.slice(0, 8)}`;
  const href = (q: { all?: boolean; before?: string; beforeId?: string }) => {
    const p = new URLSearchParams();
    if (q.all) p.set("all", "1");
    if (q.before) p.set("before", q.before);
    if (q.beforeId) p.set("beforeId", q.beforeId);
    const s = p.toString();
    return s ? `/audit?${s}` : "/audit";
  };
  const last = rows.at(-1);
  return (
    <>
      <h1>Audit log</h1>
      <p className="muted">
        Append-only. Shows {PAGE_SIZE} events at a time for this organization, newest first. IDs only; no
        client details are stored in audit metadata.
        {process.env.APP_AS_OF &&
          ` This site's calendar is pinned to ${process.env.APP_AS_OF}: events recorded after that day are shown on it (hover a time for the recorded UTC time).`}
      </p>
      <p className="row">
        {showAll ? (
          <Link href={href({ before: sp.before, beforeId: sp.beforeId })} data-testid="audit-hide-auto">
            Hide record reads and writes
          </Link>
        ) : (
          <Link
            href={href({ all: true, before: sp.before, beforeId: sp.beforeId })}
            data-testid="audit-show-auto"
          >
            Show record reads and writes
          </Link>
        )}
        <span className="muted">
          {showAll
            ? "Showing every event, including each automatic record read and write."
            : "Showing sign-ins, approvals, AI calls, exports and other actions. Automatic record reads and writes are hidden."}
        </span>
      </p>
      <div className="panel table-wrap">
        <table className="stack">
          <thead>
            <tr>
              <th>When</th>
              <th>User</th>
              <th>Action</th>
              <th>Record</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-label="When" style={{ whiteSpace: "nowrap" }} title={r.createdAt.toISOString()}>
                  {formatInstant(r.createdAt, timeZone, { seconds: true })}
                </td>
                <td data-label="User" className="muted">
                  {r.userId ? who(r.userId) : "system"}
                  {viewedAs(r.meta) && <div>viewing as {who(viewedAs(r.meta)!)}</div>}
                </td>
                <td data-label="Action" title={r.action}>
                  {actionLabel(r.action)}
                </td>
                <td data-label="Record" title={r.entityType}>
                  {recordLabel(r.entityType)}{" "}
                  <span className="muted" title={r.entityId ?? undefined}>
                    {r.entityId?.slice(0, 8)}
                  </span>
                </td>
                <td data-label="Details">
                  <AuditDetails meta={r.meta} />
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={5} className="muted">
                  No events.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="row">
        {before && <Link href={href({ all: showAll })}>Newest events</Link>}
        {rows.length === PAGE_SIZE && last && (
          <Link href={href({ all: showAll, before: last.createdAt.toISOString(), beforeId: last.id })}>
            Older events
          </Link>
        )}
      </p>
    </>
  );
}

/** An event's full details: a one-line preview that opens to show everything (e.g. an AI call's prompt hash). */
function AuditDetails({ meta }: { meta: unknown }) {
  const d = auditDetails(meta);
  const code = { fontSize: 11, overflowWrap: "anywhere" } as const;
  if (!d.long) return <code style={code}>{d.preview}</code>;
  return (
    <details data-testid="audit-details">
      <summary>
        <code style={code}>{d.preview}</code>
      </summary>
      <pre style={{ ...code, whiteSpace: "pre-wrap", margin: "4px 0 0" }}>{d.full}</pre>
    </details>
  );
}

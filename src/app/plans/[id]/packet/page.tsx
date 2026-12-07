import { SamplePicker } from "@/components/row-menu";
import type { Metadata } from "next";
import Link from "next/link";
import { ClientTabs } from "@/components/client-tabs";
import { sectionDone } from "@/lib/plan/sections";
import { ActionButton, UploadForm } from "@/components/actions";
import { DEMO_SAMPLES, isDemo } from "@/lib/demo";
import { sampleFilesAllowed } from "@/lib/env";
import { AuditPanel } from "@/components/audit-panel";
import { ChecklistToggle, ExportButton, LetterReview } from "@/components/letter-review";
import { Status } from "@/components/status";
import { withOrg } from "@/lib/db";
import { can } from "@/lib/permissions";
import { packetView } from "@/lib/services/packets";
import { planView } from "@/lib/services/plans";
import { practiceTimeZone } from "@/lib/services/clients";
import { formatInstant } from "@/lib/clock";
import { practiceAsOf, orNotFound, requirePageCtx, uuidParam } from "@/lib/server/page-session";
import { InactiveBanner } from "@/components/inactive-banner";

export const metadata: Metadata = { title: "Packet and export" };

export default async function PacketPage({ params }: { params: Promise<{ id: string }> }) {
  const id = await uuidParam(params);
  const ctx = await requirePageCtx();
  const asOf = await practiceAsOf(ctx);
  const [pv, plan, timeZone] = await orNotFound(() =>
    Promise.all([packetView(ctx, id, asOf), planView(ctx, id, asOf), practiceTimeZone(ctx)]),
  );
  const b = pv.bundle;
  const initial = plan.bundle.plan.type !== "reauth";
  // Name the payor document behind each payor-rule row, so similar rows from two payors can be told apart.
  const ruleIds = pv.checklist.filter((i) => i.key.startsWith("rule:")).map((i) => i.key.slice(5));
  const ruleSources = new Map(
    (ruleIds.length
      ? await withOrg(ctx, (tx) =>
          tx.payorRule.findMany({
            where: { id: { in: ruleIds } },
            select: {
              id: true,
              payor: { select: { name: true } },
              sourceDocument: { select: { name: true } },
            },
          }),
        )
      : []
    ).map((r) => [
      `rule:${r.id}`,
      r.sourceDocument ? `${r.payor.name}: ${r.sourceDocument.name}` : r.payor.name,
    ]),
  );
  const unapproved = plan.sections.filter((s) => !sectionDone(s.state)).length;
  // An inactive client's packet is read-only: no letters, checklist changes, export, or hand-off.
  const inactive = pv.inactive;
  const role = inactive ? null : ctx.role;
  const changed = plan.sections.filter((x) => x.drift && x.drift.status !== "unchanged");
  const blocked = inactive || unapproved > 0 || plan.blockers.length > 0 || changed.length > 0;
  // An inactive client's fully approved plan can still be exported, read-only, as approved.
  const copyable = inactive && unapproved === 0 && pv.packet?.status !== "submitted";
  return (
    <>
      <p>
        <Link href={`/plans/${id}`}>← Plan</Link>
      </p>
      <ClientTabs who={ctx} clientId={b.client.id} />
      <h1>
        {initial ? "Initial request packet" : "Reauthorization packet"}: {b.client.firstName}{" "}
        {b.client.lastName}
      </h1>
      <InactiveBanner client={b.client} />
      <p>
        Hand-off status:{" "}
        <span className="badge info" data-testid="packet-status">
          {pv.packet?.status ?? "draft"}
        </span>
        {pv.packet?.exportedAt && (
          <span className="muted">
            {" "}
            · exported {formatInstant(pv.packet.exportedAt, timeZone)} · sha256{" "}
            {pv.packet.pdfSha256?.slice(0, 12)}…
          </span>
        )}
      </p>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Payor letters</h2>
        {can(role, "letter:upload") && (
          <UploadForm
            url={`/api/plans/${id}/letters`}
            accept=".pdf,.txt"
            label="Upload a payor letter (PDF or text)"
            testId="letter-upload"
          />
        )}
        {can(role, "letter:upload") && isDemo() && (
          <p className="muted">
            Uploading your own files is turned off on the demo site. Only the fictional sample letters below
            are accepted.
          </p>
        )}
        {can(role, "letter:upload") && sampleFilesAllowed() && (
          <SamplePicker
            label={`Or load a fictional sample letter${initial ? " (reauthorization letters)" : ""}`}
            urlPrefix={`/api/plans/${id}/letters?sample=`}
            samples={DEMO_SAMPLES.letters}
            testId="sample-letters"
          />
        )}
        {b.letters.map((l) => (
          <LetterReview
            key={l.id}
            letter={{
              id: l.id,
              filename: l.filename,
              status: l.status,
              classification: l.classification,
              extracted: l.extracted as never,
            }}
          />
        ))}
      </div>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Checklist</h2>
        <div className="table-wrap">
          <table className="stack">
            <thead>
              <tr>
                <th>Status</th>
                <th>Item</th>
                <th>Source</th>
                <th>Done</th>
              </tr>
            </thead>
            <tbody>
              {pv.checklist.map((i) => (
                <tr key={i.key}>
                  <td data-label="">
                    <Status s={i.done ? "ok" : i.status} />
                  </td>
                  <td data-label="">
                    {i.label}
                    {i.notes?.map((n) => (
                      <div key={n} className="muted" data-testid="checklist-note">
                        {n}
                      </div>
                    ))}
                    {i.action && <div className="muted">Suggested action: {i.action}</div>}
                    {(i.goTo || i.payorDocument) && (
                      <div className="checklist-links">
                        {i.goTo && (
                          <Link href={i.goTo.href} data-testid={`checklist-go-${i.kind}`}>
                            {i.goTo.label} <span aria-hidden="true">→</span>
                          </Link>
                        )}
                        {i.payorDocument && (
                          <a
                            href={i.payorDocument.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-testid="checklist-payor-document"
                          >
                            {i.payorDocument.label}
                            <span className="visually-hidden"> (opens in a new tab)</span>{" "}
                            <span aria-hidden="true">↗</span>
                          </a>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="muted" data-label="Source">
                    {i.source.replace("_", " ")}
                    {ruleSources.get(i.key) && <div>{ruleSources.get(i.key)}</div>}
                  </td>
                  <td data-label="Done">
                    {i.source !== "auto" && can(role, "packet:manage") && (
                      <ChecklistToggle planId={id} itemKey={i.key} done={!!i.done} label={i.label} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Export</h2>
        {inactive ? (
          copyable ? (
            <div className="alert info" data-testid="export-copy">
              The client is inactive. Export makes a read-only copy of the plan as it was approved; nothing in
              the plan changes.
            </div>
          ) : (
            <div className="alert danger" data-testid="export-blocked">
              Export is blocked: the client is inactive and{" "}
              {pv.packet?.status === "submitted"
                ? "the packet was submitted (download it below)"
                : "not every section was approved"}
              .
            </div>
          )
        ) : blocked ? (
          <div className="alert danger" data-testid="export-blocked">
            Export is blocked: {unapproved} {unapproved === 1 ? "section" : "sections"} not approved;{" "}
            {plan.blockers.length} audit {plan.blockers.length === 1 ? "check" : "checks"} failing
            {changed.length > 0 && (
              <>
                ; values changed since approval in {changed.length}{" "}
                {changed.length === 1 ? "section" : "sections"}
              </>
            )}
            .
          </div>
        ) : (
          <div className="alert info">All sections approved and the pre-submission audit passes.</div>
        )}
        {changed.map((x) => (
          <div key={x.key} className="alert warn" data-testid={`packet-drift-${x.key}`}>
            <strong>
              {x.ordinal}. {x.title}: values changed since approval.
            </strong>
            {x.drift!.changes.length > 0 ? (
              <ul className="drift-list">
                {x.drift!.changes.map((c) => (
                  <li key={c.key}>
                    {c.label}: <span className="old-value">{c.old ?? "not on record"}</span> →{" "}
                    <strong>{c.new ?? "no longer on record"}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              " Approved before approved values were recorded."
            )}{" "}
            <Link href={`/plans/${id}#section-${x.key}`}>Re-approve on the plan</Link>
          </div>
        ))}
        <div className="row">
          {can(inactive ? ctx.role : role, "export:pdf") &&
            (inactive ? (
              copyable && <ExportButton planId={id} disabled={false} label="Export read-only copy (PDF)" />
            ) : (
              <ExportButton planId={id} disabled={blocked} />
            ))}
          {pv.packet?.status === "ready" && can(role, "packet:manage") && (
            <ActionButton url={`/api/plans/${id}/packet/submit`} testId="mark-submitted">
              Mark submitted
            </ActionButton>
          )}
        </div>
        {pv.exports.length > 0 && can(ctx, "export:pdf") && (
          <div className="table-wrap">
            <table className="stack" data-testid="export-versions">
              <thead>
                <tr>
                  <th>Exported</th>
                  <th>Kind</th>
                  <th>SHA-256</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {pv.exports.map((e) => (
                  <tr key={e.id}>
                    <td data-label="">{formatInstant(e.createdAt, timeZone)}</td>
                    <td data-label="Kind">
                      {e.kind === "copy" ? "read-only copy" : "packet"}
                      {pv.packet?.status === "submitted" && pv.packet.pdfSha256 === e.sha256 && (
                        <span className="badge ok" style={{ marginLeft: 6 }}>
                          submitted
                        </span>
                      )}
                    </td>
                    <td data-label="SHA-256">
                      <code>{e.sha256.slice(0, 12)}…</code>
                    </td>
                    <td data-label="">
                      <a href={`/api/plans/${id}/export?version=${e.id}`} data-testid="download-export">
                        Download
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted">
          Every export is kept with its hash; a download is checked against it and recorded. The PDF contains:
          cover and payor request form placeholder (with a link to the official form), the plan, goals with
          graphs, the VB-MAPP grid, the attachment index, and a table of sources for every figure.
        </p>
      </div>
      <AuditPanel checks={plan.checks} />
    </>
  );
}

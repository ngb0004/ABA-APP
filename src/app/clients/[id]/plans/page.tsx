import type { Metadata } from "next";
import Link from "next/link";
import { ClientTabs } from "@/components/client-tabs";
import { InactiveBanner } from "@/components/inactive-banner";
import { StartPlanButtons } from "@/components/start-plan-buttons";
import { can } from "@/lib/permissions";
import { clientPlans, PACKET_STATE_LABEL, type ClientPlanRow } from "@/lib/services/client-plans";
import { orNotFound, requirePageCtx, uuidParam } from "@/lib/server/page-session";

// Client names stay out of tab titles: browser history and sync are outside the app's safeguards.
export const metadata: Metadata = { title: "Treatment plan" };

const typeLabel = (p: ClientPlanRow) => (p.type === "reauth" ? "Reauthorization" : "Initial");
const authLabel = (p: ClientPlanRow) =>
  p.authorization ? `${p.authorization.startDate} to ${p.authorization.endDate}` : "No authorization on file";

export default async function ClientPlansPage({ params }: { params: Promise<{ id: string }> }) {
  const id = await uuidParam(params);
  const ctx = await requirePageCtx();
  const { client, current, earlier, initialFirst } = await orNotFound(() => clientPlans(ctx, id));
  const inactive = client.status === "inactive";
  const mayStart = can(ctx.role, "plan:create") && !inactive;
  const packets = can(ctx.role, "packet:manage");
  const none = !current && !earlier.length;
  return (
    <>
      <p>
        <Link href={`/clients/${id}`}>
          ← {client.firstName} {client.lastName}
        </Link>
      </p>
      <ClientTabs role={ctx.role} clientId={id} />
      <h1>Treatment plan</h1>
      <InactiveBanner client={client} />

      {none && (
        <div className="panel" data-testid="plans-empty">
          <h2 style={{ marginTop: 0 }}>No treatment plan yet</h2>
          <p>
            A treatment plan is the document the BCBA writes and approves section by section from this
            client&apos;s assessments, intake and goals; its packet is what goes to the payor for
            authorization.
          </p>
          {mayStart && <StartPlanButtons clientId={id} initialFirst={initialFirst} />}
          {inactive && <p className="muted">Reactivate the client to start a plan.</p>}
        </div>
      )}

      {current && (
        <section className="panel" data-testid="current-plan">
          <h2 style={{ marginTop: 0 }}>
            {typeLabel(current)} treatment plan <span className="badge info">current</span>
          </h2>
          <PlanFacts p={current} />
          <div className="progress" aria-hidden="true">
            <span
              style={{ width: `${Math.round((current.approved / Math.max(1, current.sections)) * 100)}%` }}
            />
          </div>
          <div className="row">
            <Link className="btn" href={`/plans/${current.id}`} data-testid="open-current-plan">
              Open plan
            </Link>
            {packets && (
              <Link
                className="btn secondary"
                href={`/plans/${current.id}/packet`}
                data-testid="current-packet"
              >
                Packet
              </Link>
            )}
          </div>
        </section>
      )}

      {mayStart && !none && (
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Start a new plan</h2>
          <p className="muted">
            Other plans stay as they are. The client&apos;s goals that are not yet on a plan move to the new
            one.
          </p>
          <StartPlanButtons clientId={id} initialFirst={initialFirst} />
        </div>
      )}
      {inactive && !none && <p className="muted">Reactivate the client to start a new plan.</p>}

      {earlier.length > 0 && (
        <section className="panel" data-testid="earlier-plans">
          <h2 style={{ marginTop: 0 }}>Other plans</h2>
          <div className="table-wrap">
            <table className="stack">
              <thead>
                <tr>
                  <th>Plan</th>
                  <th>Created</th>
                  <th>Authorization</th>
                  <th>Sections approved</th>
                  <th>Packet</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {earlier.map((p) => (
                  <tr key={p.id} data-testid="earlier-plan">
                    <td data-label="Plan">
                      <Link href={`/plans/${p.id}`}>{typeLabel(p)} plan</Link>
                      {p.open && (
                        <>
                          {" "}
                          <span className="badge warn" data-testid="plan-open">
                            open, not submitted
                          </span>
                        </>
                      )}
                    </td>
                    <td data-label="Created">{p.createdOn}</td>
                    <td data-label="Authorization">{authLabel(p)}</td>
                    <td data-label="Sections approved">
                      {p.approved} of {p.sections}
                    </td>
                    <td data-label="Packet">{PACKET_STATE_LABEL[p.packet]}</td>
                    <td data-label="">
                      <span className="row" style={{ gap: 12 }}>
                        <Link href={`/plans/${p.id}`}>Open plan</Link>
                        {packets && <Link href={`/plans/${p.id}/packet`}>Packet</Link>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

function PlanFacts({ p }: { p: ClientPlanRow }) {
  return (
    <table style={{ maxWidth: 560 }}>
      <tbody>
        <tr>
          <th>Type</th>
          <td>{typeLabel(p)}</td>
        </tr>
        <tr>
          <th>Created</th>
          <td>{p.createdOn}</td>
        </tr>
        <tr>
          <th>Authorization period</th>
          <td>{authLabel(p)}</td>
        </tr>
        <tr>
          <th>Progress</th>
          <td data-testid="plan-progress">
            {p.approved} of {p.sections} sections approved
          </td>
        </tr>
        <tr>
          <th>Packet</th>
          <td data-testid="plan-packet-state">{PACKET_STATE_LABEL[p.packet]}</td>
        </tr>
      </tbody>
    </table>
  );
}

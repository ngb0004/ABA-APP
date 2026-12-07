import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton } from "@/components/actions";
import { CareTeamPanel } from "@/components/care-team-panel";
import { ClientStatusMenu } from "@/components/client-status-menu";
import { InactiveBanner } from "@/components/inactive-banner";
import { label } from "@/components/labels";
import { RuleSource, Status } from "@/components/status";
import { toDay } from "@/lib/dates";
import { can } from "@/lib/permissions";
import { signerDisplay } from "@/lib/intake/derive";
import { clientDetail, practiceTimeZone } from "@/lib/services/clients";
import { recordAccessView } from "@/lib/services/record-export";
import { RecordAccessPanel, RELATION_LABELS } from "@/components/record-access";
import { instantDay, practiceToday } from "@/lib/clock";
import { orNotFound, requirePageCtx, uuidParam } from "@/lib/server/page-session";

// Client names stay out of tab titles: browser history and sync are outside the app's safeguards.
export const metadata: Metadata = { title: "Client" };

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const id = await uuidParam(params);
  const ctx = await requirePageCtx();
  const timeZone = await practiceTimeZone(ctx);
  // Today: the pinned demo date, else today in the practice's time zone (the same day everywhere).
  const today = practiceToday(timeZone);
  const d = await orNotFound(() => clientDetail(ctx, id, today));
  const c = d.client;
  // No authorization yet, or only an initial one and no plan written: the initial plan comes first.
  // Otherwise the next plan is a reauthorization.
  const initialFirst = !d.auth || (d.auth.kind === "initial" && c.plans.length === 0);
  // Who may sign, and guardians ticked "may sign" still waiting on the custody answer.
  const signerText = d.signers ? signerDisplay(d.signers, c.guardians) : null;
  const pct = (n: number | null) => (n === null ? "n/a" : `${Math.round(n * 100)}%`);
  // Right of access (BCBA only): open requests show their due date until delivered.
  const access = can(ctx.role, "record:export") ? await recordAccessView(ctx, id, today) : null;
  const openRequests = (access?.requests ?? [])
    .filter((r) => !r.deliveredOn)
    .map((r) => ({
      id: r.id,
      label: `${r.requestedBy} (${RELATION_LABELS[r.requesterRelation]}), requested ${r.requestedOn}, due ${r.dueOn}`,
    }));
  return (
    <>
      <div className="page-head">
        <h1>
          {c.firstName} {c.lastName} {c.isSynthetic && <span className="badge info">synthetic</span>}{" "}
          {d.inactive && <span className="badge na">inactive</span>}
        </h1>
        {can(ctx.role, "client:status") && (
          <ClientStatusMenu
            clientId={id}
            inactive={d.inactive}
            today={today}
            recordExport={access ? { openRequests } : undefined}
          />
        )}
      </div>
      <InactiveBanner client={c} />
      <div className="row" style={{ marginBottom: 12 }}>
        {can(ctx.role, "intake:read") && (
          <Link className="btn secondary" href={`/clients/${id}/intake`}>
            Intake
          </Link>
        )}
        <Link className="btn secondary" href={`/clients/${id}/assessments`} data-testid="assessments-link">
          Assessments
        </Link>
        <Link className="btn secondary" href={`/clients/${id}/goals`}>
          Goals
        </Link>
        <Link className="btn secondary" href={`/clients/${id}/records`} data-testid="records-link">
          Records
        </Link>
        {can(ctx.role, "payor:read") && (
          <Link
            className="btn secondary"
            href={`/clients/${id}/requirements`}
            data-testid="requirements-link"
          >
            Payor requirements
          </Link>
        )}
      </div>

      {access && (access.requests.length > 0 || access.exports.length > 0) && (
        <RecordAccessPanel
          clientId={id}
          today={today}
          requests={access.requests}
          exports={access.exports.map((e) => ({
            id: e.id,
            sha256: e.sha256,
            createdAt: instantDay(e.createdAt, timeZone),
          }))}
        />
      )}

      {d.alerts.length > 0 && (
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Alerts</h2>
          {d.alerts.map((a, i) => (
            <div key={i} className={`alert ${a.level}`} data-testid="client-alert">
              {a.message}
              {a.source && <span className="alert-source"> · Source: {a.source}</span>}
            </div>
          ))}
        </div>
      )}

      <div className="grid2">
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Client</h2>
          <table>
            <tbody>
              <tr>
                <th>{c.dob ? "Date of birth" : "Age"}</th>
                <td data-testid="client-dob">{c.dob ? `${toDay(c.dob)} (age ${d.age})` : d.age}</td>
              </tr>
              <tr>
                <th>Service location</th>
                <td>
                  {(c.serviceAddress as { line1?: string; city?: string; state?: string }).line1},{" "}
                  {(c.serviceAddress as { city?: string }).city},{" "}
                  {(c.serviceAddress as { state?: string }).state}
                </td>
              </tr>
              <tr>
                <th>Diagnoses</th>
                <td>
                  {!c.diagnoses.length && <span className="muted">None yet (add on Records)</span>}
                  {c.diagnoses.map((x) => (
                    <div key={x.id}>
                      {x.icd10Code} / DSM-5 {x.dsm5Code}: {x.dsm5Label}
                      {x.isPrimary ? " (primary)" : ""}
                    </div>
                  ))}
                </td>
              </tr>
              {d.see.payor && (
                <tr>
                  <th>Payors</th>
                  <td>
                    {!c.payors.length && <span className="muted">None yet (add on Records)</span>}
                    {c.payors.map((p) => (
                      <div key={p.id}>
                        {p.payor.name} ({p.priority}){p.memberId && ` · Member ID ${p.memberId}`}
                      </div>
                    ))}
                  </td>
                </tr>
              )}
              <tr>
                <th>Guardians</th>
                <td>
                  {!c.guardians.length && <span className="muted">None recorded</span>}
                  {c.guardians.map((g, i) => (
                    <div key={i}>
                      {g.name}, {g.relationship}
                      {g.legalCustody ? " (legal custody)" : ""}
                      {g.canSign ? " · marked may sign" : ""}
                    </div>
                  ))}
                </td>
              </tr>
              {d.signers && (
                <tr>
                  <th>May sign</th>
                  <td>
                    {signerText!.now} <div className="muted">{d.signers.reason}</div>
                    {signerText!.pending && (
                      <div className="alert info" data-testid="signers-pending">
                        {signerText!.pending}{" "}
                        <Link href={`/clients/${id}/intake`}>Open the parent intake</Link>
                      </div>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Staff safety summary</h2>
          {!d.see.intake ? (
            <p className="muted">
              Safety flags, prior evaluations and availability come from intake and are visible to the
              clinical team.
            </p>
          ) : d.safety.length === 0 ? (
            <p className="muted">No safety flags from intake.</p>
          ) : (
            d.safety.map((s) => (
              <div key={s.fieldId} className="alert danger" data-testid="safety-flag">
                {s.label}
                {s.detail ? `: ${s.detail}` : ""}
              </div>
            ))
          )}
          {d.see.intake && <h3>Prior evaluations to attach</h3>}
          {!d.see.intake ? null : d.uploads.length === 0 ? (
            <p className="muted">None listed at intake.</p>
          ) : (
            <ul>
              {d.uploads.map((u, i) => (
                <li key={i}>
                  {u.label}{" "}
                  {d.inactive ? (
                    !u.uploaded && <span className="muted">· not uploaded</span>
                  ) : (
                    <Status s={u.uploaded ? "ok" : "missing"} />
                  )}
                  {!u.uploaded && !d.inactive && (
                    <span className="muted"> · record it under Attachments on Records</span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {d.see.intake && (
            <>
              <h3>Availability</h3>
              <p>
                {d.availability.available == null
                  ? "Availability not recorded in intake"
                  : `${d.availability.available} h/week available`}
                ;{" "}
                {d.availability.recommended == null
                  ? "no recommended hours on the authorization"
                  : `${d.availability.recommended} h/week recommended`}{" "}
                {d.availability.fits === false && !d.inactive && (
                  <span className="badge warn">does not fit</span>
                )}
              </p>
            </>
          )}
        </div>
      </div>

      {d.auth && (
        <div className="panel" id="authorization">
          <h2 style={{ marginTop: 0 }}>Authorization {d.auth.authNumber}</h2>
          <p>
            {d.see.payor && `${d.auth.payor.name} · `}
            {toDay(d.auth.startDate)} to {toDay(d.auth.endDate)} · {label(d.auth.kind)}
          </p>
          <h3>Utilization (delivered vs approved)</h3>
          {d.inactive && (
            <p className="muted" data-testid="inactive-history">
              Shown as of the inactive date
              {d.client.inactiveSince ? ` (${toDay(d.client.inactiveSince)})` : ""}. Delivery is no longer
              flagged while the client is inactive.
            </p>
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>CPT</th>
                  <th>Basis</th>
                  <th>Approved / week</th>
                  <th>Approved total</th>
                  <th>Delivered to date</th>
                  <th>Expected to date</th>
                  <th>% to date</th>
                  <th>Flag</th>
                </tr>
              </thead>
              <tbody>
                {d.utilization.map((u) => (
                  <tr key={u.cptCode}>
                    <td>{u.cptCode}</td>
                    <td>{u.unitBasis === "auth" ? "per authorization" : `per ${u.unitBasis}`}</td>
                    <td>{u.unitBasis === "auth" ? "" : u.approvedPerWeek}</td>
                    <td>{u.approvedTotal}</td>
                    <td>{u.deliveredToDate}</td>
                    <td>{u.unitBasis === "auth" ? "-" : u.expectedToDate}</td>
                    <td>{u.unitBasis === "auth" ? `${pct(u.pctToDate)} of total` : pct(u.pctToDate)}</td>
                    <td>{u.flag ? <span className="badge warn">{u.flag}-delivery</span> : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {d.utilization.length === 0 && <p className="muted">No approved units on this authorization.</p>}
          {d.utilization.some((u) => u.unitBasis === "auth") && (
            <p className="muted">
              Codes approved per authorization have no weekly schedule, so they show the share of the approved
              total used so far instead of an expected amount.
            </p>
          )}
          <details>
            <summary>Weekly detail</summary>
            {d.utilization
              .filter((u) => u.weeks.length && u.unitBasis !== "auth")
              .map((u) => (
                <div key={u.cptCode} className="table-wrap">
                  <h3>{u.cptCode}</h3>
                  <table>
                    <thead>
                      <tr>
                        <th>Week</th>
                        <th>Delivered</th>
                        <th>Approved</th>
                        <th>%</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {u.weeks.map((w) => (
                        <tr key={w.weekStart}>
                          <td>{w.weekStart}</td>
                          <td>{w.delivered}</td>
                          <td>{w.approved}</td>
                          <td>{Math.round(w.pct * 100)}%</td>
                          <td>{w.flag && <span className="badge warn">{w.flag}</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
          </details>
          <h3>Supervision by month</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Direct h</th>
                  <th>Supervision h</th>
                  <th>Ratio</th>
                  <th>In-person supervision sessions</th>
                  <th>Per technician</th>
                </tr>
              </thead>
              <tbody>
                {d.supervision.map((m) => (
                  <tr key={m.month}>
                    <td>{m.month}</td>
                    <td>{m.directHours}</td>
                    <td>{m.supervisionHours}</td>
                    <td>{pct(m.ratio)}</td>
                    <td>{m.inPersonSupervisionSessions}</td>
                    <td>{m.perTechnician.map((t) => `${t.providerId}: ${pct(t.ratio)}`).join("; ")}</td>
                  </tr>
                ))}
                {!d.supervision.length && (
                  <tr>
                    <td colSpan={6} className="muted">
                      No sessions recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="muted">Payor thresholds are evaluated under Payor rules below.</p>
        </div>
      )}

      {d.see.payor && (
        <details className="panel collapsible" data-testid="client-payor-rules">
          <summary>
            <h2>Payor rules</h2>
            <span className="row" style={{ gap: 6 }}>
              {(["fail", "warn", "pass", "n/a"] as const).map((st) => {
                const n = d.ruleResults.filter((r) => r.status === st).length;
                return n ? (
                  <span key={st} className={`badge ${st === "n/a" ? "na" : st}`}>
                    {n} {st}
                  </span>
                ) : null;
              })}
              {!d.ruleResults.length && <span className="muted">none yet</span>}
            </span>
          </summary>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Rule</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {d.ruleResults.map((r) => (
                  <tr key={r.rule.id}>
                    <td>
                      <Status s={r.status} />
                      {r.rawStatus !== r.status && <div className="muted">would {r.rawStatus}</div>}
                    </td>
                    <td>{r.rule.type.replace(/_/g, " ")}</td>
                    <td>
                      {r.message}
                      {r.evidence.length > 0 && (
                        <details>
                          <summary className="muted">Evidence</summary>
                          <ul>
                            {r.evidence.map((e, i) => (
                              <li key={i}>{e}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                      <div>
                        <RuleSource r={r.rule} />
                      </div>
                    </td>
                  </tr>
                ))}
                {!d.ruleResults.length && (
                  <tr>
                    <td colSpan={3} className="muted">
                      No payor rules apply yet. Add the client&apos;s insurance on Records.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </details>
      )}

      <div className="grid2">
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Next 60 days</h2>
          {!d.events.length && (
            <p className="muted">
              {d.inactive
                ? "Nothing is due: the client is inactive."
                : !d.see.payor
                  ? "Authorization and payor due dates are shown to the BCBA and the auth coordinator."
                  : d.auth
                    ? "Nothing due in the next 60 days."
                    : "Add an authorization on Records to see due dates."}
            </p>
          )}
          <ul>
            {d.events.map((e, i) => (
              <li key={i}>
                {e.date}: {e.label}
              </li>
            ))}
          </ul>
        </div>
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Attachments</h2>
          {!c.attachments.length && <p className="muted">None recorded yet (add on Records).</p>}
          <ul>
            {c.attachments.map((a) => (
              <li key={a.id}>
                {a.title}{" "}
                <span className="muted">
                  ({label(a.kind)}
                  {a.documentDate ? `, ${toDay(a.documentDate)}` : ""})
                  {a.caregiverSigned ? "" : " · not caregiver-signed"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <CareTeamPanel ctx={ctx} clientId={id} />

      {can(ctx.role, "plan:read") && (
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Treatment plans</h2>
          {!c.plans.length && <p className="muted">No plans yet.</p>}
          <ul>
            {c.plans.map((p) => (
              <li key={p.id}>
                <Link href={`/plans/${p.id}`}>
                  {p.type === "reauth" ? "Reauthorization" : "Initial"} plan
                </Link>{" "}
                <span className="muted">
                  created {instantDay(p.createdAt, timeZone)} · {p.status}
                </span>
              </li>
            ))}
          </ul>
          {d.inactive && <p className="muted">Reactivate the client to start a new plan.</p>}
          {can(ctx.role, "plan:create") && !d.inactive && (
            <div className="row">
              <ActionButton
                url={`/api/clients/${id}/plans`}
                body={{ type: "initial" }}
                redirectKey="planId"
                redirectPrefix="/plans/"
                secondary={!initialFirst}
                testId="new-initial-plan"
              >
                New initial plan
              </ActionButton>
              <ActionButton
                url={`/api/clients/${id}/plans`}
                body={{ type: "reauth" }}
                redirectKey="planId"
                redirectPrefix="/plans/"
                secondary={initialFirst}
                testId="new-reauth-plan"
              >
                New reauth plan
              </ActionButton>
            </div>
          )}
        </div>
      )}
    </>
  );
}

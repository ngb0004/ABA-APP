import type { Metadata } from "next";
import { RoleSelect } from "@/components/row-menu";
import { label } from "@/components/labels";
import { RecordForm, type FieldSpec } from "@/components/record-form";
import { AddMember, AdminToggle, InviteMenu, MemberMenu, UpgradePrompt } from "@/components/team-access";
import { VIEW_AS_MAX_MINUTES, viewAsRefusal } from "@/lib/auth/view-as";
import { PLAN_LABEL, upgradeMode } from "@/lib/services/practice-plan";
import { formatInstant } from "@/lib/clock";
import { CelebrationsToggle } from "@/components/celebrate";
import { showCelebrationsFor } from "@/lib/services/celebrations";
import { MEMBER_ROLES, practiceSettings } from "@/lib/services/records";
import { orgSettings } from "@/lib/services/clients";
import { orNotFound, requirePageCtx } from "@/lib/server/page-session";
import { STATE_NAMES, US_STATES } from "@/lib/payors/types";
import { timeZoneGroups } from "@/lib/time-format";

export const metadata: Metadata = { title: "Practice settings" };

const settingsFields: FieldSpec[] = [
  { name: "name", label: "Practice name" },
  { name: "npi", label: "NPI", optional: true, placeholder: "SYN-NPI-…" },
  { name: "taxId", label: "Tax ID", optional: true },
  {
    name: "timeZone",
    label: "Time zone (times across the app are shown in this zone)",
    type: "select",
    // The common US zones first, then every other zone by region.
    optionGroups: timeZoneGroups(),
  },
  {
    name: "reauthLeadDays",
    label: "Submit reauths this many days before the authorization ends",
    type: "number",
  },
  {
    name: "assessmentDueDays",
    label: "Assessments due before authorization ends (days)",
    type: "number",
    help: "Reassessments and outcome measures that would lapse before the next authorization are due this many days before the current one ends.",
  },
  {
    name: "statesServed",
    label: "States we serve (the Payor rules page shows these first)",
    type: "multiselect",
    options: US_STATES.map((s) => ({ value: s, label: `${STATE_NAMES[s]} (${s})` })),
    help: "With none chosen, the Payor rules page shows only payors that apply in every state.",
  },
  {
    name: "offices",
    label: "Offices (the service state's office address goes on payor forms)",
    type: "list",
    addLabel: "Add office",
    fields: [
      { name: "state", label: "State", placeholder: "GA" },
      { name: "address", label: "Address" },
    ],
  },
];

export default async function SettingsPage() {
  const ctx = await requirePageCtx();
  // Someone who may not manage the practice (a member being viewed as, read only) gets "not found".
  const { org, members, invites } = await orNotFound(() => practiceSettings(ctx));
  const s = orgSettings(org.settings);
  const raw = org.settings as { npi?: string; taxId?: string };
  const tz = s.timeZone;
  const bcbaCount = members.filter((m) => m.role === "BCBA").length;
  const solo = org.plan === "solo";
  const adminCount = members.filter((m) => m.isAdmin).length;
  const roleLabels = Object.fromEntries(MEMBER_ROLES.map((r) => [r, label(r)]));
  // Read only while viewing as someone: no controls (the server refuses changes anyway).
  const editable = !ctx.viewAs;
  const mayViewAs = (m: (typeof members)[number]) =>
    editable &&
    !viewAsRefusal(
      { userId: ctx.userId!, role: ctx.role, isAdmin: !!ctx.isAdmin },
      { userId: m.userId, role: m.role, isAdmin: m.isAdmin, name: m.name, isPlatformCurator: false },
      solo ? "solo" : "organization",
    );
  return (
    <>
      <h1>Practice settings</h1>
      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Practice</h2>
        <RecordForm
          url="/api/settings"
          method="PUT"
          fields={settingsFields}
          submitLabel="Save settings"
          testId="settings-form"
          initial={{
            name: org.name,
            npi: raw.npi ?? "",
            taxId: raw.taxId ?? "",
            reauthLeadDays: s.reauthLeadDays,
            assessmentDueDays: s.assessmentDueDays,
            offices: s.offices,
            statesServed: s.statesServed,
            timeZone: s.timeZone,
          }}
        />
      </div>
      <div className="panel" data-testid="team">
        <h2 style={{ marginTop: 0 }}>
          Team
          <span className="badge info plan-badge" data-testid="practice-plan">
            {PLAN_LABEL[solo ? "solo" : "organization"]} plan
          </span>
        </h2>
        <div className="table-wrap">
          <table className="stack">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                {!solo && <th>Admin</th>}
                <th>Sign-in</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id} data-member={m.email}>
                  <td data-label="Name">{m.name}</td>
                  <td data-label="Email">{m.email}</td>
                  <td data-label="Role">
                    {editable && !solo && m.userId !== ctx.userId && m.role !== "PARENT" ? (
                      <RoleSelect
                        url={`/api/settings/members/${m.id}`}
                        name={m.name}
                        role={m.role}
                        options={MEMBER_ROLES.map((r) => ({ value: r, label: label(r) }))}
                      />
                    ) : (
                      label(m.role)
                    )}
                  </td>
                  {!solo && (
                    <td data-label="Admin">
                      {editable && m.role !== "PARENT" ? (
                        <AdminToggle
                          url={`/api/settings/members/${m.id}`}
                          name={m.name}
                          isAdmin={m.isAdmin}
                          lastAdmin={m.isAdmin && adminCount <= 1}
                        />
                      ) : m.isAdmin ? (
                        "Admin"
                      ) : (
                        ""
                      )}
                    </td>
                  )}
                  <td data-label="Sign-in">
                    {m.locked ? (
                      <span className="badge warn">locked</span>
                    ) : m.recoveryPending ? (
                      <span className="badge info">reset: link sent</span>
                    ) : m.mfaEnabled ? (
                      "set up"
                    ) : (
                      "not yet"
                    )}
                  </td>
                  <td data-label="">
                    {editable && m.userId !== ctx.userId && (
                      <MemberMenu
                        id={m.id}
                        name={m.name}
                        email={m.email}
                        locked={m.locked}
                        canReset={ctx.role === "BCBA" && !(m.role === "BCBA" && bcbaCount <= 1)}
                        canViewAs={mayViewAs(m)}
                        viewAsMinutes={VIEW_AS_MAX_MINUTES}
                        roleLabels={roleLabels}
                      />
                    )}
                  </td>
                </tr>
              ))}
              {invites.map((i) => (
                <tr key={i.id} data-invite={i.email}>
                  <td data-label="Name">{i.name}</td>
                  <td data-label="Email">{i.email}</td>
                  <td data-label="Role">{label(i.role)}</td>
                  {!solo && <td data-label="Admin" />}
                  <td data-label="Sign-in">
                    {i.expired ? (
                      <span className="badge stale">invite expired</span>
                    ) : (
                      <span className="badge info" title={`Expires ${formatInstant(i.expiresAt, tz)}`}>
                        invited
                      </span>
                    )}
                  </td>
                  <td data-label="">{editable && <InviteMenu id={i.id} name={i.name} email={i.email} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {solo ? (
          <UpgradePrompt selfServe={editable && upgradeMode() === "self_serve"} />
        ) : (
          editable && <AddMember roles={MEMBER_ROLES.map((r) => ({ value: r, label: label(r) }))} />
        )}
      </div>
      <div className="panel" id="preferences">
        <h2 style={{ marginTop: 0 }}>Your preferences</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Just for you, not the practice.
        </p>
        <CelebrationsToggle initial={ctx.userId ? await showCelebrationsFor(ctx.userId) : true} />
      </div>
    </>
  );
}

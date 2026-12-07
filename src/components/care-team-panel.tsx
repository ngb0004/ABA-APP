import type { OrgCtx } from "@/lib/db";
import { careTeam, CASE_ROLE_LABEL } from "@/lib/services/assignments";
import { AssignStaffSelect } from "./care-team";
import { label } from "./labels";
import { RowMenu } from "./row-menu";

/**
 * The client's care team. BCaBAs and RBTs see only the clients they are on; a BCBA adds people with
 * the "Assign staff" select and removes them from each row's ⋯ menu.
 */
export async function CareTeamPanel({ ctx, clientId }: { ctx: OrgCtx; clientId: string }) {
  const t = await careTeam(ctx, clientId);
  // Solo plan: the one BCBA is the whole care team, so there is nothing to show or change.
  if (t.solo) return null;
  return (
    <div className="panel" data-testid="care-team">
      <h2 style={{ marginTop: 0 }}>Care team</h2>
      {!t.members.length && (
        <p className="muted">
          Nobody assigned yet. BCaBAs and RBTs see this client only once they are assigned.
        </p>
      )}
      {t.members.length > 0 && (
        <table>
          <tbody>
            {t.members.map((m) => (
              <tr key={m.id} data-testid="care-team-member">
                <td>
                  {m.name}
                  <div className="muted">
                    {label(m.role)}
                    {m.caseRole ? ` · ${CASE_ROLE_LABEL[m.caseRole]}` : ""}
                    {!m.grantsAccess ? " · sees every client" : ""}
                  </div>
                </td>
                {t.canAssign && (
                  <td style={{ width: 1 }}>
                    <RowMenu
                      name={m.name}
                      remove={{
                        url: `/api/clients/${clientId}/care-team/${m.id}`,
                        label: "Remove from care team",
                        confirm: `Remove ${m.name} from this client's care team?${m.grantsAccess ? " They will no longer see this client." : ""}`,
                      }}
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {t.canAssign && (
        <AssignStaffSelect
          clientId={clientId}
          candidates={t.candidates.map((c) => ({
            membershipId: c.membershipId,
            name: c.name,
            roleLabel: label(c.role),
          }))}
        />
      )}
    </div>
  );
}

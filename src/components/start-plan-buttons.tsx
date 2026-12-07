import { ActionButton } from "./actions";

/**
 * "Start initial plan" and "Start reauthorization plan". The one the client needs next is the
 * primary button. Callers show it only to roles with plan:create, for active clients.
 */
export function StartPlanButtons({ clientId, initialFirst }: { clientId: string; initialFirst: boolean }) {
  return (
    <div className="row">
      <ActionButton
        url={`/api/clients/${clientId}/plans`}
        body={{ type: "initial" }}
        redirectKey="planId"
        redirectPrefix="/plans/"
        secondary={!initialFirst}
        testId="new-initial-plan"
      >
        Start initial plan
      </ActionButton>
      <ActionButton
        url={`/api/clients/${clientId}/plans`}
        body={{ type: "reauth" }}
        redirectKey="planId"
        redirectPrefix="/plans/"
        secondary={initialFirst}
        testId="new-reauth-plan"
      >
        Start reauthorization plan
      </ActionButton>
    </div>
  );
}

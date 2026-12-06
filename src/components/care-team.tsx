"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { send } from "./actions";

/** One "Assign staff" select: choosing a person adds them to the client's care team. */
export function AssignStaffSelect(props: {
  clientId: string;
  candidates: { membershipId: string; name: string; roleLabel: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div style={{ marginTop: 8 }}>
      <select
        className="inline-select"
        aria-label="Assign staff"
        data-testid="assign-staff"
        value=""
        disabled={busy || !props.candidates.length}
        onChange={async (e) => {
          const membershipId = e.target.value;
          if (!membershipId) return;
          setBusy(true);
          setError(null);
          const r = await send(`/api/clients/${props.clientId}/care-team`, "POST", { membershipId });
          setBusy(false);
          if (!r.ok) return setError(String(r.data.error ?? "Could not assign"));
          router.refresh();
        }}
      >
        <option value="">{props.candidates.length ? "Assign staff…" : "Everyone is assigned"}</option>
        {props.candidates.map((c) => (
          <option key={c.membershipId} value={c.membershipId}>
            {c.name} ({c.roleLabel})
          </option>
        ))}
      </select>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

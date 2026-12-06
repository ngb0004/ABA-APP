"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { send } from "./actions";
import { RowMenu } from "./row-menu";

const errorText = (data: Record<string, unknown>, fallback: string) =>
  [String(data.error ?? fallback), ...((data.issues as string[] | undefined) ?? [])].join("\n");

export const RELATION_LABELS: Record<string, string> = {
  parent: "Parent",
  guardian: "Guardian",
  other: "Other",
};
export const METHOD_LABELS: Record<string, string> = {
  portal: "Secure portal",
  email: "Encrypted email",
  mail: "Mail",
  in_person: "In person",
  other: "Other",
};

export type OpenRequest = { id: string; label: string };

/**
 * "Client record export" (the client's ⋯ menu, BCBA only): log who asked, or pick an open request,
 * then produce the ZIP and download it.
 */
export function RecordExportForm(props: {
  clientId: string;
  today: string;
  openRequests: OpenRequest[];
  onDone: () => void;
}) {
  const router = useRouter();
  const [requestId, setRequestId] = useState(props.openRequests[0]?.id ?? "new");
  const [requestedBy, setRequestedBy] = useState("");
  const [relation, setRelation] = useState("parent");
  const [requestedOn, setRequestedOn] = useState(props.today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; sha256: string } | null>(null);
  const isNew = requestId === "new";

  if (done)
    return (
      <div data-testid="record-export-done">
        <p style={{ marginTop: 0 }}>
          The export is ready. It holds the record as a PDF, CSV files of sessions, goal data and assessment
          scores, every exported packet, and a manifest of SHA-256 hashes. The download is recorded as a
          disclosure.
        </p>
        <p className="muted">
          SHA-256 <code>{done.sha256.slice(0, 16)}…</code>
        </p>
        <div className="row">
          <a
            className="btn"
            href={`/api/clients/${props.clientId}/record-exports/${done.id}`}
            data-testid="record-export-download"
          >
            Download (ZIP)
          </a>
          <button type="button" className="secondary" onClick={props.onDone}>
            Close
          </button>
        </div>
        <p className="muted">
          When it has reached the family, mark the request delivered under Record requests.
        </p>
      </div>
    );

  return (
    <form
      data-testid="record-export-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        let rid = requestId;
        if (isNew) {
          const r = await send(`/api/clients/${props.clientId}/record-requests`, "POST", {
            requestedBy: requestedBy.trim(),
            requesterRelation: relation,
            requestedOn,
          });
          if (!r.ok) {
            setBusy(false);
            return setError(errorText(r.data, "Could not record the request"));
          }
          rid = String(r.data.id);
          setRequestId(rid);
        }
        const x = await send(`/api/clients/${props.clientId}/record-exports`, "POST", { requestId: rid });
        setBusy(false);
        if (!x.ok) return setError(errorText(x.data, "Could not produce the export"));
        setDone({ id: String(x.data.id), sha256: String(x.data.sha256) });
        router.refresh();
      }}
    >
      <p className="muted" style={{ marginTop: 0 }}>
        A copy of everything on record for this client, including restricted intake history, for the family
        that asked (HIPAA right of access: due within 30 days of the request).
      </p>
      {props.openRequests.length > 0 && (
        <>
          <label htmlFor="record-request">Request</label>
          <select id="record-request" value={requestId} onChange={(e) => setRequestId(e.target.value)}>
            {props.openRequests.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
            <option value="new">A new request…</option>
          </select>
        </>
      )}
      {isNew && (
        <>
          <label htmlFor="requested-by">Who asked</label>
          <input
            id="requested-by"
            required
            maxLength={120}
            value={requestedBy}
            onChange={(e) => setRequestedBy(e.target.value)}
          />
          <label htmlFor="requester-relation">Relationship to the client</label>
          <select id="requester-relation" value={relation} onChange={(e) => setRelation(e.target.value)}>
            {Object.entries(RELATION_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <label htmlFor="requested-on">Requested on</label>
          <input
            id="requested-on"
            type="date"
            required
            max={props.today}
            value={requestedOn}
            onChange={(e) => setRequestedOn(e.target.value)}
          />
        </>
      )}
      <div className="row" style={{ marginTop: 8 }}>
        <button type="submit" disabled={busy || (isNew && (!requestedBy.trim() || !requestedOn))}>
          {busy ? "Producing…" : "Produce export"}
        </button>
        <button type="button" className="secondary" onClick={props.onDone}>
          Cancel
        </button>
      </div>
      {error && (
        <div className="error" role="alert" style={{ whiteSpace: "pre-line" }}>
          {error}
        </div>
      )}
    </form>
  );
}

function DeliveredForm(props: {
  clientId: string;
  requestId: string;
  requestedOn: string;
  today: string;
  onDone: () => void;
}) {
  const router = useRouter();
  const [deliveredOn, setDeliveredOn] = useState(props.today);
  const [method, setMethod] = useState("portal");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      data-testid="delivered-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const r = await send(
          `/api/clients/${props.clientId}/record-requests/${props.requestId}/delivered`,
          "POST",
          { deliveredOn, method },
        );
        setBusy(false);
        if (!r.ok) return setError(errorText(r.data, "Could not save"));
        props.onDone();
        router.refresh();
      }}
    >
      <label htmlFor="delivered-on">Delivered on</label>
      <input
        id="delivered-on"
        type="date"
        required
        min={props.requestedOn}
        max={props.today}
        value={deliveredOn}
        onChange={(e) => setDeliveredOn(e.target.value)}
      />
      <label htmlFor="delivery-method">How</label>
      <select id="delivery-method" value={method} onChange={(e) => setMethod(e.target.value)}>
        {Object.entries(METHOD_LABELS).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <div className="row" style={{ marginTop: 8 }}>
        <button type="submit" disabled={busy || !deliveredOn}>
          {busy ? "Saving…" : "Mark delivered"}
        </button>
        <button type="button" className="secondary" onClick={props.onDone}>
          Cancel
        </button>
      </div>
      {error && (
        <div className="error" role="alert" style={{ whiteSpace: "pre-line" }}>
          {error}
        </div>
      )}
    </form>
  );
}

type RequestRow = {
  id: string;
  requestedBy: string;
  requesterRelation: string;
  requestedOn: string;
  dueOn: string;
  deliveredOn: string | null;
  method: string | null;
  state:
    | { status: "delivered"; deliveredOn: string }
    | { status: "open"; dueOn: string; daysLeft: number }
    | { status: "overdue"; dueOn: string; daysOverdue: number };
};

/** The client page's Record requests panel (BCBA only): due dates until delivered, and the exports made. */
export function RecordAccessPanel(props: {
  clientId: string;
  today: string;
  requests: RequestRow[];
  exports: { id: string; createdAt: string; sha256: string }[];
}) {
  return (
    <div className="panel" data-testid="record-requests">
      <h2 style={{ marginTop: 0 }}>Record requests</h2>
      <div className="table-wrap">
        <table className="stack">
          <thead>
            <tr>
              <th>Requested by</th>
              <th>Requested</th>
              <th>Due</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {props.requests.map((r) => (
              <tr key={r.id} data-testid="record-request-row">
                <td data-label="">
                  {r.requestedBy} <span className="muted">({RELATION_LABELS[r.requesterRelation]})</span>
                </td>
                <td data-label="Requested">{r.requestedOn}</td>
                <td data-label="Due">{r.dueOn}</td>
                <td data-label="Status">
                  {r.state.status === "delivered" ? (
                    <span className="badge ok">
                      delivered {r.state.deliveredOn}
                      {r.method ? ` · ${METHOD_LABELS[r.method]}` : ""}
                    </span>
                  ) : r.state.status === "overdue" ? (
                    <span className="badge danger" data-testid="record-request-due">
                      overdue by {r.state.daysOverdue} {r.state.daysOverdue === 1 ? "day" : "days"}
                    </span>
                  ) : (
                    <span className="badge warn" data-testid="record-request-due">
                      due in {r.state.daysLeft} {r.state.daysLeft === 1 ? "day" : "days"}
                    </span>
                  )}
                </td>
                <td data-label="">
                  {!r.deliveredOn && (
                    <RowMenu
                      name="record request"
                      actions={[
                        {
                          label: "Mark delivered…",
                          title: "Mark the record request delivered",
                          content: (close) => (
                            <DeliveredForm
                              clientId={props.clientId}
                              requestId={r.id}
                              requestedOn={r.requestedOn}
                              today={props.today}
                              onDone={close}
                            />
                          ),
                        },
                      ]}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {props.exports.length > 0 && (
        <details>
          <summary className="muted">Exports produced ({props.exports.length})</summary>
          <ul>
            {props.exports.map((e) => (
              <li key={e.id}>
                <a href={`/api/clients/${props.clientId}/record-exports/${e.id}`}>{e.createdAt}</a>{" "}
                <span className="muted">
                  SHA-256 <code>{e.sha256.slice(0, 12)}…</code>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

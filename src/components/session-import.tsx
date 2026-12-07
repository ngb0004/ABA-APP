"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  FIELD_LABELS,
  IMPORT_FIELDS,
  type ColumnMapping,
  type ImportField,
} from "@/lib/imports/session-profiles";

type Role = "BCBA" | "BCaBA" | "RBT" | "by_code";
type StaffChoice = { role: Role; code: string | null };
/** In the form: a role not chosen yet (a named person the file gives no hint for) is null. */
type StaffDraft = { role: Role | null; code: string | null };
type RowStatus = "ready" | "warning" | "duplicate" | "skipped" | "unmatched" | "error";
type Row = {
  row: number;
  status: RowStatus;
  messages: string[];
  clientKey: string | null;
  clientId: string | null;
  date: string | null;
  startMinute: number | null;
  cptCode: string | null;
  units: number | null;
  unitsFrom: "file" | "duration" | null;
  minutes: number | null;
  providerRole: string | null;
  providerId: string | null;
  inPerson: boolean;
};
type Preview = {
  file: { format: string; rows: number; sample: boolean; dateShiftDays: number };
  profile: string;
  detected: { key: string; matched: number };
  profiles: { key: string; name: string }[];
  headers: string[];
  ignored: { header: string; why: string }[];
  mapping: ColumnMapping;
  mappingFrom: "given" | "saved" | "suggested";
  problems: string[];
  clients:
    | {
        key: string;
        label: string;
        rows: number;
        suggestion: string | null;
        via: string | null;
        candidates: string[];
      }[]
    | null;
  staff:
    | {
        key: string;
        label: string;
        rows: number;
        /** role null: nothing says what this person is; the person chooses. */
        suggestion: StaffDraft;
        member: string | null;
        saved: boolean;
      }[]
    | null;
  clientOptions: { id: string; name: string; inactive: boolean }[];
  rows: Row[] | null;
  counts: Record<RowStatus, number> | null;
};
type Step = "file" | "mapping" | "match" | "review" | "done";

const STATUS_LABEL: Record<RowStatus, string> = {
  ready: "Ready",
  warning: "Check",
  duplicate: "Duplicate",
  skipped: "Skipped",
  unmatched: "No client match",
  error: "Problem",
};
const STATUS_BADGE: Record<RowStatus, string> = {
  ready: "ok",
  warning: "warn",
  duplicate: "warn",
  skipped: "na",
  unmatched: "warn",
  error: "fail",
};
const ROLE_LABEL: Record<Role, string> = {
  BCBA: "BCBA",
  BCaBA: "BCaBA",
  RBT: "RBT",
  by_code: "Usual role for each code",
};
const SKIP = "__skip";

const clock = (m: number | null) =>
  m === null
    ? ""
    : `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${m < 720 ? "AM" : "PM"}`;

/**
 * The session import: file → column mapping → client and staff matching → row review → import, then
 * undo. The file stays in the browser and is sent again with each step; the server keeps nothing
 * until the import itself.
 */
export function SessionImport(props: {
  /** Started from one client's Records page. */
  clientId?: string;
  clientName?: string;
  samples: string[];
  accept: string;
  demo: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("file");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [profile, setProfile] = useState<string | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [clientMatches, setClientMatches] = useState<Record<string, string>>({});
  const [staffMatches, setStaffMatches] = useState<Record<string, StaffDraft>>({});
  const [include, setInclude] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ importId: string; created: number; month: string | null } | null>(
    null,
  );
  const [undone, setUndone] = useState<string | null>(null);

  /** Only the staff with a role chosen (the server refuses a choice without one). */
  const staffForServer = (): Record<string, StaffChoice> =>
    Object.fromEntries(
      Object.entries(staffMatches).flatMap(([k, v]) => (v.role ? [[k, { role: v.role, code: v.code }]] : [])),
    );
  const matchesForServer = () =>
    Object.fromEntries(
      Object.entries(clientMatches)
        .filter(([, v]) => v !== "")
        .map(([k, v]) => [k, v === SKIP ? null : v]),
    );

  async function call(url: string, f: File, options: Record<string, unknown>) {
    const fd = new FormData();
    fd.append("file", f);
    fd.append("options", JSON.stringify({ clientId: props.clientId ?? null, ...options }));
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          [
            String(data.error ?? "Something went wrong"),
            ...((data.issues as string[] | undefined) ?? []),
          ].join("\n"),
        );
        return null;
      }
      return data;
    } finally {
      setBusy(false);
    }
  }

  async function start(f: File) {
    setFile(f);
    setResult(null);
    setUndone(null);
    const p = (await call("/api/session-imports/preview", f, {})) as Preview | null;
    if (!p) return;
    setPreview(p);
    setProfile(p.profile);
    setMapping(p.mapping);
    setStep("mapping");
  }

  async function changeProfile(key: string) {
    if (!file) return;
    const p = (await call("/api/session-imports/preview", file, { profile: key })) as Preview | null;
    if (!p) return;
    setPreview(p);
    setProfile(p.profile);
    setMapping(p.mapping);
  }

  async function confirmMapping() {
    if (!file) return;
    const p = (await call("/api/session-imports/preview", file, { profile, mapping })) as Preview | null;
    if (!p) return;
    setPreview(p);
    if (p.problems.length) return;
    // Suggestions are pre-selected; the person confirms each one on the next screen.
    setClientMatches(
      Object.fromEntries(
        (p.clients ?? []).map((c) => [
          c.key,
          props.clientId ? (c.suggestion === props.clientId ? props.clientId : SKIP) : (c.suggestion ?? ""),
        ]),
      ),
    );
    setStaffMatches(Object.fromEntries((p.staff ?? []).map((s) => [s.key, s.suggestion])));
    setStep("match");
  }

  async function checkRows() {
    if (!file) return;
    const p = (await call("/api/session-imports/preview", file, {
      profile,
      mapping,
      clientMatches: matchesForServer(),
      staffMatches: staffForServer(),
    })) as Preview | null;
    if (!p) return;
    setPreview(p);
    setInclude([]);
    setStep("review");
  }

  async function commit() {
    if (!file) return;
    const r = await call("/api/session-imports", file, {
      profile,
      mapping,
      clientMatches: matchesForServer(),
      staffMatches: staffForServer(),
      include,
    });
    if (!r) return;
    setResult(r as { importId: string; created: number; month: string | null });
    setStep("done");
    router.refresh();
  }

  async function undo() {
    if (
      !result ||
      !window.confirm("Undo this import? Sessions it created are removed (unless changed since).")
    )
      return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/session-imports/${result.importId}/undo`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(String(data.error ?? "Could not undo"));
    setUndone(
      `Import undone: ${data.removed} ${data.removed === 1 ? "session" : "sessions"} removed` +
        (data.keptChanged || data.keptInactive
          ? `; ${data.keptChanged + data.keptInactive} kept (changed since, or the client is inactive)`
          : "") +
        ".",
    );
    router.refresh();
  }

  const clientName = (id: string | null) =>
    id ? (preview?.clientOptions.find((c) => c.id === id)?.name ?? "") : "";
  const counts = preview?.counts;
  const toImport =
    preview?.rows?.filter(
      (r) =>
        r.status === "ready" ||
        ((r.status === "warning" || r.status === "duplicate") && include.includes(r.row)),
    ).length ?? 0;
  const allClientsChosen = Object.values(clientMatches).every((v) => v !== "");
  const allStaffChosen = (preview?.staff ?? []).every((s) => !!staffMatches[s.key]?.role);

  return (
    <div data-testid="session-import">
      <ol className="steps muted" style={{ display: "flex", gap: 16, paddingLeft: 18, flexWrap: "wrap" }}>
        {(["file", "mapping", "match", "review", "done"] as Step[]).map((s, i) => (
          <li key={s} style={{ fontWeight: s === step ? 700 : 400 }}>
            {["Choose file", "Columns", "Clients and staff", "Check rows", "Imported"][i]}
          </li>
        ))}
      </ol>

      {step === "file" && (
        <div className="panel">
          <label htmlFor="session-file">
            A session export from your data-collection or practice-management system (.csv, .xlsx, .xls).
            Notes are never imported, and macros in workbooks are never run.
          </label>
          <div className="row">
            <input
              id="session-file"
              data-testid="import-file"
              type="file"
              accept={props.accept}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void start(f);
              }}
            />
          </div>
          {props.demo && (
            <p className="muted">
              Uploading your own files is turned off on the demo site. Use one of the fictional sample files
              below.
            </p>
          )}
          {props.samples.length > 0 && (
            <p>
              Or try a fictional sample:{" "}
              {props.samples.map((n) => (
                <button
                  key={n}
                  type="button"
                  className="secondary small"
                  style={{ marginRight: 6 }}
                  data-testid={`import-sample-${n}`}
                  disabled={busy}
                  onClick={async () => {
                    const res = await fetch(`/api/session-imports/samples/${encodeURIComponent(n)}`);
                    if (!res.ok) return setError("Could not load the sample file");
                    void start(new File([await res.blob()], n));
                  }}
                >
                  {n}
                </button>
              ))}
            </p>
          )}
        </div>
      )}

      {step === "mapping" && preview && (
        <div className="panel" data-testid="import-mapping">
          <h2 style={{ marginTop: 0 }}>Which column is which?</h2>
          <p className="alert warn">
            {preview.detected.key !== "generic"
              ? `This looks like an export from ${preview.profiles.find((p) => p.key === preview.detected.key)?.name}. `
              : "We could not tell which system this export came from. "}
            Each system lets practices choose their own report columns, so our guesses can be wrong: check
            every column below before going on.
            {preview.mappingFrom === "saved" &&
              " The columns you confirmed last time for this system are filled in."}
          </p>
          {preview.file.sample && (
            <p className="alert info" data-testid="sample-note">
              Fictional sample file: its dates are moved {Math.abs(preview.file.dateShiftDays)} days so they
              fall inside the sample clients&apos; authorizations.
            </p>
          )}
          <div className="row" style={{ alignItems: "center" }}>
            <label htmlFor="import-profile">Exported from</label>
            <select
              id="import-profile"
              data-testid="import-profile"
              value={profile ?? ""}
              disabled={busy}
              onChange={(e) => void changeProfile(e.target.value)}
            >
              {preview.profiles.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name}
                </option>
              ))}
            </select>
            <span className="muted">
              {preview.file.rows} {preview.file.rows === 1 ? "row" : "rows"}
            </span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>In this app</th>
                  <th>Column in your file</th>
                </tr>
              </thead>
              <tbody>
                {IMPORT_FIELDS.map((f: ImportField) => (
                  <tr key={f}>
                    <td>
                      <label htmlFor={`map-${f}`}>{FIELD_LABELS[f]}</label>
                    </td>
                    <td>
                      <select
                        id={`map-${f}`}
                        data-testid={`mapping-${f}`}
                        value={mapping[f] ?? ""}
                        onChange={(e) => setMapping({ ...mapping, [f]: e.target.value || undefined })}
                      >
                        <option value="">Not in this file</option>
                        {preview.headers
                          .filter((h) => !preview.ignored.some((i) => i.header === h))
                          .map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.ignored.length > 0 && (
            <p className="muted" data-testid="ignored-columns">
              Never imported: {preview.ignored.map((i) => `${i.header} (${i.why})`).join(", ")}.
            </p>
          )}
          {preview.problems.length > 0 && (
            <ul className="error" role="alert" data-testid="mapping-problems">
              {preview.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          <div className="row">
            <button type="button" className="secondary" onClick={() => setStep("file")}>
              Back
            </button>
            <button
              type="button"
              data-testid="confirm-mapping"
              disabled={busy}
              onClick={() => void confirmMapping()}
            >
              {busy ? "Checking…" : "Confirm columns"}
            </button>
          </div>
        </div>
      )}

      {step === "match" && preview?.clients && preview.staff && (
        <div className="panel" data-testid="import-matching">
          <h2 style={{ marginTop: 0 }}>Clients</h2>
          {preview.clients.length === 0 ? (
            <p className="muted">
              The file has no client column: every session is for {props.clientName ?? "this client"}.
            </p>
          ) : (
            <>
              <p className="muted">
                {props.clientId
                  ? `Only ${props.clientName ?? "this client"}'s sessions are imported here. Confirm which name in the file is this client.`
                  : "Confirm the client for each name in the file. Clients are never created by an import: a name with no client stays unmatched and its rows are listed, not imported."}
              </p>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>In the file</th>
                      <th>Rows</th>
                      <th>Client in this app</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.clients.map((c, i) => (
                      <tr key={c.key}>
                        <td>
                          {c.label}
                          <div className="muted">
                            {c.via === "client_id"
                              ? "Suggested by the client ID you confirmed before"
                              : c.via === "name"
                                ? "Suggested by name"
                                : "No match found"}
                          </div>
                        </td>
                        <td>{c.rows}</td>
                        <td>
                          <select
                            aria-label={`Client for ${c.label}`}
                            data-testid={`client-match-${i}`}
                            value={clientMatches[c.key] ?? ""}
                            onChange={(e) => setClientMatches({ ...clientMatches, [c.key]: e.target.value })}
                          >
                            {props.clientId ? (
                              <>
                                <option value={props.clientId}>{props.clientName ?? "This client"}</option>
                                <option value={SKIP}>Another client (skip)</option>
                              </>
                            ) : (
                              <>
                                <option value="">Not matched (rows are listed, not imported)</option>
                                {[
                                  ...c.candidates,
                                  ...preview.clientOptions
                                    .map((o) => o.id)
                                    .filter((id) => !c.candidates.includes(id)),
                                ].map((id) => {
                                  const o = preview.clientOptions.find((x) => x.id === id)!;
                                  return (
                                    <option key={id} value={id}>
                                      {o.name}
                                      {o.inactive ? " (inactive)" : ""}
                                    </option>
                                  );
                                })}
                                <option value={SKIP}>Do not import</option>
                              </>
                            )}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <h2>Staff</h2>
          <p className="muted">
            Sessions record a role and a short staff code (such as RBT-A), never a name. Use the codes you
            already use in this app so supervision is counted per technician. A code is needed for 97153
            sessions; for other codes it is optional. When the file does not say what someone is, choose their
            role.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>In the file</th>
                  <th>Rows</th>
                  <th>Role</th>
                  <th>Staff code</th>
                </tr>
              </thead>
              <tbody>
                {preview.staff.map((s, i) => (
                  <tr key={s.key}>
                    <td>
                      {s.label}
                      {s.member && <div className="muted">Team member: {s.member}</div>}
                      {s.saved && <div className="muted">As confirmed last time</div>}
                    </td>
                    <td>{s.rows}</td>
                    <td>
                      <select
                        aria-label={`Role for ${s.label}`}
                        data-testid={`staff-role-${i}`}
                        value={staffMatches[s.key]?.role ?? ""}
                        onChange={(e) =>
                          setStaffMatches({
                            ...staffMatches,
                            [s.key]: {
                              code: staffMatches[s.key]?.code ?? null,
                              role: e.target.value as Role,
                            },
                          })
                        }
                      >
                        {!staffMatches[s.key]?.role && (
                          <option value="" disabled>
                            Choose a role
                          </option>
                        )}
                        {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        aria-label={`Staff code for ${s.label}`}
                        data-testid={`staff-code-${i}`}
                        placeholder="RBT-A"
                        maxLength={20}
                        value={staffMatches[s.key]?.code ?? ""}
                        onChange={(e) =>
                          setStaffMatches({
                            ...staffMatches,
                            [s.key]: {
                              role: staffMatches[s.key]?.role ?? null,
                              code: e.target.value || null,
                            },
                          })
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!allClientsChosen && (
            <p className="muted">
              Rows for clients left unmatched are listed on the next screen and not imported.
            </p>
          )}
          {!allStaffChosen && (
            <p className="muted" data-testid="staff-role-needed">
              Choose a role for each staff member before checking the rows.
            </p>
          )}
          <div className="row">
            <button type="button" className="secondary" onClick={() => setStep("mapping")}>
              Back
            </button>
            <button
              type="button"
              data-testid="check-rows"
              disabled={busy || !allStaffChosen}
              onClick={() => void checkRows()}
            >
              {busy ? "Checking…" : "Confirm and check rows"}
            </button>
          </div>
        </div>
      )}

      {step === "review" && preview?.rows && counts && (
        <div className="panel" data-testid="import-review">
          <h2 style={{ marginTop: 0 }}>Check the rows</h2>
          <p data-testid="import-counts">
            {counts.ready} ready · {counts.warning} to check · {counts.duplicate} duplicates ·{" "}
            {counts.skipped} skipped · {counts.unmatched} without a client match · {counts.error} with
            problems
          </p>
          <p className="muted">
            Only ready rows are imported. Tick a row marked Check or Duplicate to import it anyway. Rows with
            problems and skipped rows are never imported. Units come from the file; where the file has none,
            from the minutes (15-minute units: a unit once 8 minutes or more are reached).
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Status</th>
                  <th>Client</th>
                  <th>Date</th>
                  <th>Start</th>
                  <th>Code</th>
                  <th>Units</th>
                  <th>Staff</th>
                  <th>Where</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.row} data-testid={`import-row-${r.row}`}>
                    <td>{r.row}</td>
                    <td>
                      <span className={`badge ${STATUS_BADGE[r.status]}`}>{STATUS_LABEL[r.status]}</span>
                      {r.messages.map((m) => (
                        <div key={m} className="muted">
                          {m}
                        </div>
                      ))}
                    </td>
                    <td>
                      {clientName(r.clientId) ||
                        preview.clients?.find((c) => c.key === r.clientKey)?.label ||
                        props.clientName ||
                        ""}
                    </td>
                    <td>{r.date ?? ""}</td>
                    <td>{clock(r.startMinute)}</td>
                    <td>{r.cptCode ?? ""}</td>
                    <td>
                      {r.units ?? ""}
                      {r.units !== null && r.unitsFrom === "duration" && (
                        <div className="muted">from {r.minutes} min</div>
                      )}
                    </td>
                    <td>
                      {r.providerRole ?? ""} {r.providerId ?? ""}
                    </td>
                    <td>{r.inPerson ? "in person" : "remote"}</td>
                    <td>
                      {(r.status === "warning" || r.status === "duplicate") && (
                        <label style={{ fontWeight: 400 }}>
                          <input
                            type="checkbox"
                            data-testid={`include-${r.row}`}
                            checked={include.includes(r.row)}
                            onChange={(e) =>
                              setInclude(
                                e.target.checked ? [...include, r.row] : include.filter((x) => x !== r.row),
                              )
                            }
                          />{" "}
                          Import anyway
                        </label>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row">
            <button type="button" className="secondary" onClick={() => setStep("match")}>
              Back
            </button>
            <button
              type="button"
              data-testid="commit-import"
              disabled={busy || toImport === 0}
              onClick={() => void commit()}
            >
              {busy ? "Importing…" : `Import ${toImport} ${toImport === 1 ? "session" : "sessions"}`}
            </button>
          </div>
        </div>
      )}

      {step === "done" && result && (
        <div className="panel" data-testid="import-result">
          <p className="alert info" role="status">
            Imported {result.created} {result.created === 1 ? "session" : "sessions"}. Each one records this
            import and its row in the file.
          </p>
          {result.month && props.clientId && (
            <p>
              <Link
                href={`/clients/${props.clientId}/records?month=${result.month}#sessions`}
                data-testid="open-month"
              >
                See the sessions
              </Link>
            </p>
          )}
          {undone ? (
            <p className="alert warn" role="status" data-testid="undo-result">
              {undone}
            </p>
          ) : (
            <button
              type="button"
              className="secondary"
              data-testid="undo-import"
              disabled={busy}
              onClick={() => void undo()}
            >
              Undo this import
            </button>
          )}
          <p>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setStep("file");
                setFile(null);
                setPreview(null);
                setResult(null);
                setUndone(null);
              }}
            >
              Import another file
            </button>
          </p>
        </div>
      )}

      {error && (
        <div className="error" role="alert" data-testid="import-error">
          {error}
        </div>
      )}
    </div>
  );
}

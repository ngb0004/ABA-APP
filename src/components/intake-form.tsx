"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BLOCKS, DAYS, type IntakeAnswers, type IntakeField } from "@/lib/intake/schema";
import { applySaved, IntakeAutosave, intakePayload, type IntakeAutosaveState } from "@/lib/intake/autosave";
import { send } from "./actions";
import { formatClock } from "@/lib/time-format";

type Answer = Record<string, unknown>;

const UNSAVED_WARNING = "Some intake answers are not saved yet. Leave this page anyway?";

function autosaveText(s: IntakeAutosaveState): string {
  if (s.saving) return "Saving…";
  if (s.error) return `Not saved: ${s.error}`;
  if (s.issues.length) return `Saved, except: ${s.issues.join("; ")}`;
  if (s.dirty) return "Unsaved changes";
  return s.saved ? "All changes saved" : "";
}

export function IntakeForm({
  clientId,
  fields,
  initial,
  canSubmit,
}: {
  clientId: string;
  fields: IntakeField[];
  initial: IntakeAnswers;
  canSubmit: boolean;
}) {
  const router = useRouter();
  const [answers, setAnswers] = useState<Record<string, Answer>>(initial as Record<string, Answer>);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fieldIds = fields.map((f) => f.id);
  const fieldIdsRef = useRef(fieldIds);
  fieldIdsRef.current = fieldIds;
  /**
   * What the server is known to hold: the answers the page opened with, then each save that worked.
   * Saves send only what differs from it, so a stale page never erases answers saved elsewhere.
   */
  const baseRef = useRef<Record<string, unknown>>({ ...initial });
  const changes = (a: Record<string, Answer>) => intakePayload(fieldIdsRef.current, a, baseRef.current);
  const [queue] = useState(
    () =>
      new IntakeAutosave({
        save: async (payload, keepalive) => {
          const res = await fetch(`/api/clients/${clientId}/intake`, {
            method: "PUT",
            // Background save: not idle-timeout activity by itself (the typing that caused it already is).
            headers: { "content-type": "application/json", "x-yoma-background": "1" },
            body: JSON.stringify({ answers: payload, submit: false }),
            keepalive,
          });
          const data = (res.headers.get("content-type")?.includes("json") ? await res.json() : {}) as Record<
            string,
            unknown
          >;
          if (res.ok) baseRef.current = applySaved(baseRef.current, payload);
          return res.ok
            ? { ok: true, issues: Array.isArray(data.issues) ? data.issues.map(String) : [] }
            : { ok: false, error: String(data.error ?? "Could not save") };
        },
      }),
  );
  const state: IntakeAutosaveState = useSyncExternalStore(queue.subscribe, queue.getState, queue.getState);
  const touched = useRef(false);
  useEffect(() => {
    if (!touched.current) return;
    queue.change(changes(answers));
  }, [answers, queue]);
  useEffect(() => {
    // Leaving with unsaved answers: warn first (closing the tab, reloading, or a link in the app),
    // and send what is unsaved in a request that outlives the page.
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!queue.hasUnsaved()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a || !queue.hasUnsaved() || a.getAttribute("target") === "_blank") return;
      if (!window.confirm(UNSAVED_WARNING)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const onHide = () => queue.leave();
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onHide);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("click", onClick, true);
      queue.leave();
    };
  }, [queue]);
  const set = (id: string, a: Answer | undefined) => {
    touched.current = true;
    setAnswers((prev) => {
      const next = { ...prev };
      if (a === undefined) delete next[id];
      else next[id] = a;
      return next;
    });
  };
  const groups = [...new Set(fields.map((f) => f.group))];

  async function saveDraft() {
    setMsg(null);
    queue.change(changes(answers));
    const ok = await queue.flush();
    const s = queue.getState();
    setMsg(
      ok
        ? { ok: true, text: "Draft saved." }
        : s.error
          ? { ok: false, text: s.error }
          : { ok: true, text: `Draft saved, except: ${s.issues.join("; ")}` },
    );
    router.refresh();
  }

  async function submit() {
    setMsg(null);
    // Save the draft first, so a Submit refused for missing answers loses nothing typed.
    queue.change(changes(answers));
    await queue.flush();
    // Only what is still unsaved (normally nothing): the server checks the answers it holds.
    const r = await send(`/api/clients/${clientId}/intake`, "PUT", {
      answers: changes(answers),
      submit: true,
    });
    setMsg(
      r.ok
        ? { ok: true, text: "Intake submitted." }
        : {
            ok: false,
            text: `${String(r.data.error)}${r.data.draftSaved ? " Your answers are saved as a draft." : ""}`,
          },
    );
    router.refresh();
  }

  return (
    <div>
      {groups.map((g) => (
        <div className="panel" key={g}>
          <h2 style={{ marginTop: 0 }}>{g}</h2>
          {fields
            .filter((f) => f.group === g)
            .map((f) => {
              const a = answers[f.id];
              const na = a?.na === true;
              return (
                <div
                  key={f.id}
                  style={{ borderBottom: "1px solid var(--border)", padding: "6px 0" }}
                  data-field={f.id}
                >
                  <label>
                    {f.label}{" "}
                    {f.sensitivity === "restricted" && (
                      <span className="badge danger">restricted: BCBA only, never sent to AI</span>
                    )}
                    {f.safetyFlag && (
                      <span className="badge warn" style={{ marginLeft: 4 }}>
                        safety
                      </span>
                    )}
                  </label>
                  <div className="row">
                    <label style={{ fontWeight: 400, margin: 0 }}>
                      <input
                        type="checkbox"
                        checked={na}
                        onChange={(e) => set(f.id, e.target.checked ? { na: true } : undefined)}
                      />{" "}
                      None / not applicable
                    </label>
                  </div>
                  {!na && <FieldInput field={f} answer={a} onChange={(v) => set(f.id, v)} />}
                </div>
              );
            })}
        </div>
      ))}
      <div className="row">
        <button className="secondary" onClick={saveDraft}>
          Save draft
        </button>
        {canSubmit && <button onClick={submit}>Submit intake</button>}
        <span className="muted" aria-live="polite" data-testid="intake-autosave">
          {autosaveText(state)}
        </span>
      </div>
      {msg && (
        <div className={msg.ok ? "alert info" : "error"} role="status">
          {msg.text}
        </div>
      )}
    </div>
  );
}

function FieldInput({
  field,
  answer,
  onChange,
}: {
  field: IntakeField;
  answer: Answer | undefined;
  onChange: (a: Answer | undefined) => void;
}) {
  const value = answer?.value as unknown;
  const comment = (answer?.comment as string | undefined) ?? "";
  const withComment = (v: unknown) =>
    onChange(v === undefined || v === "" ? undefined : { value: v, ...(comment ? { comment } : {}) });
  const commentBox = [
    "yes_no",
    "likert",
    "intensity",
    "checklist",
    "select",
    "frequency_duration",
    "date",
  ].includes(field.type) && (
    <input
      placeholder="Comment (optional)"
      value={comment}
      onChange={(e) =>
        answer?.value !== undefined &&
        onChange({ value: answer.value, ...(e.target.value ? { comment: e.target.value } : {}) })
      }
      style={{ width: "100%", marginTop: 4 }}
    />
  );
  switch (field.type) {
    case "yes_no":
      return (
        <div>
          <div className="row">
            {[true, false].map((v) => (
              <label key={String(v)} style={{ fontWeight: 400, margin: 0 }}>
                <input type="radio" name={field.id} checked={value === v} onChange={() => withComment(v)} />{" "}
                {v ? "Yes" : "No"}
              </label>
            ))}
          </div>
          {commentBox}
        </div>
      );
    case "likert":
    case "intensity":
    case "select":
      return (
        <div>
          <select value={(value as string) ?? ""} onChange={(e) => withComment(e.target.value)}>
            <option value="">Choose…</option>
            {field.options!.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
          {commentBox}
        </div>
      );
    case "checklist": {
      const arr = (value as string[] | undefined) ?? [];
      return (
        <div>
          <div className="row">
            {field.options!.map((o) => (
              <label key={o} style={{ fontWeight: 400, margin: 0 }}>
                <input
                  type="checkbox"
                  checked={arr.includes(o)}
                  onChange={(e) => {
                    const next = e.target.checked ? [...arr, o] : arr.filter((x) => x !== o);
                    withComment(next.length ? next : undefined);
                  }}
                />{" "}
                {o}
              </label>
            ))}
          </div>
          {commentBox}
        </div>
      );
    }
    case "date":
      return (
        <div>
          <input type="date" value={(value as string) ?? ""} onChange={(e) => withComment(e.target.value)} />
          {commentBox}
        </div>
      );
    case "text":
      return (
        <textarea
          style={{ minHeight: 60, fontFamily: "inherit" }}
          value={(value as string) ?? ""}
          onChange={(e) => onChange(e.target.value ? { value: e.target.value } : undefined)}
        />
      );
    case "frequency_duration": {
      const v = (value as { count: number; per: string; durationMinutes: number } | undefined) ?? {
        count: 0,
        per: "day",
        durationMinutes: 0,
      };
      const upd = (p: Partial<typeof v>) => withComment({ ...v, ...p });
      return (
        <div className="row">
          <input
            type="number"
            min={0}
            style={{ width: 80 }}
            value={v.count}
            onChange={(e) => upd({ count: Number(e.target.value) })}
          />{" "}
          times per
          <select value={v.per} onChange={(e) => upd({ per: e.target.value })}>
            {["day", "week", "month"].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          lasting{" "}
          <input
            type="number"
            min={0}
            style={{ width: 80 }}
            value={v.durationMinutes}
            onChange={(e) => upd({ durationMinutes: Number(e.target.value) })}
          />{" "}
          minutes
          {commentBox}
        </div>
      );
    }
    case "medication_table":
    case "prior_evaluation_table": {
      const cols =
        field.type === "medication_table" ? ["name", "dose", "purpose"] : ["type", "provider", "date"];
      const rows = (value as Record<string, string>[] | undefined) ?? [];
      const upd = (next: Record<string, string>[]) => onChange(next.length ? { value: next } : undefined);
      return (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {cols.map((c) => (
                  <th key={c}>{c}</th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  {cols.map((c) => (
                    <td key={c}>
                      <input
                        type={c === "date" ? "date" : "text"}
                        value={r[c] ?? ""}
                        onChange={(e) =>
                          upd(rows.map((x, j) => (j === i ? { ...x, [c]: e.target.value } : x)))
                        }
                      />
                    </td>
                  ))}
                  <td>
                    <button className="secondary" onClick={() => upd(rows.filter((_, j) => j !== i))}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button
            className="secondary"
            onClick={() => upd([...rows, Object.fromEntries(cols.map((c) => [c, ""]))])}
          >
            Add row
          </button>
        </div>
      );
    }
    case "availability_grid": {
      const grid = (value as Record<string, number[]> | undefined) ?? {};
      const toggle = (d: string, b: number) => {
        const cur = grid[d] ?? [];
        const next = { ...grid, [d]: cur.includes(b) ? cur.filter((x) => x !== b) : [...cur, b].sort() };
        onChange({ value: next });
      };
      return (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th />
                {BLOCKS.map(([a, b]) => (
                  <th key={a}>
                    {formatClock(a * 60)}–{formatClock(b * 60)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {DAYS.map((d) => (
                <tr key={d}>
                  <th>{d}</th>
                  {BLOCKS.map((_, i) => (
                    <td key={i}>
                      <input
                        type="checkbox"
                        checked={(grid[d] ?? []).includes(i)}
                        onChange={() => toggle(d, i)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
  }
}

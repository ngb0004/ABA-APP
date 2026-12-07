"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { send } from "./actions";
import { useCelebrate } from "./celebrate";

type Choice = "replace" | "new" | "skip";

export type ImportConflict = {
  adminNumber: number;
  existing: { testDate: string | null; total: number | null };
  incoming: { testDate: string | null; total: number };
  sameDate: boolean;
  defaultChoice: Choice;
  newNumber: number;
  /** "New" only for a test dated after every administration on file (numbers follow the dates). */
  newAllowed: boolean;
  /** The sentence naming what a replace removes and what takes its place. */
  replaceSummary: string;
};

export function ImportConfirm({
  importId,
  clientId,
  phiDetected,
  conflicts = [],
}: {
  importId: string;
  clientId: string;
  phiDetected: boolean;
  conflicts?: ImportConflict[];
}) {
  const router = useRouter();
  const celebrate = useCelebrate();
  const [strip, setStrip] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(conflicts.map((c) => [String(c.adminNumber), c.defaultChoice])),
  );
  /** Replacements the BCBA has confirmed, by administration number. */
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const unconfirmed = conflicts.filter(
    (c) => choices[String(c.adminNumber)] === "replace" && !confirmed[String(c.adminNumber)],
  );
  const d = (x: string | null) => x ?? "no date";
  return (
    <div>
      {conflicts.map((c) => {
        const k = String(c.adminNumber);
        return (
          <fieldset key={k} className="alert warn" data-testid="import-conflict" style={{ marginBottom: 8 }}>
            <legend>
              Administration {c.adminNumber} is already on file ({d(c.existing.testDate)}, total{" "}
              {c.existing.total ?? "none"})
            </legend>
            <p style={{ margin: "4px 0" }}>
              This workbook&apos;s administration {c.adminNumber} was tested {d(c.incoming.testDate)} (total{" "}
              {c.incoming.total}).{" "}
              {c.sameDate
                ? "The test dates match: this looks like a corrected copy of the same test."
                : c.newAllowed
                  ? "The test dates differ: importing it as a new administration keeps the one on file."
                  : "This test is not dated after the administrations on file, so it cannot be the newest one: keep the one on file (or replace it)."}
            </p>
            <label style={{ fontWeight: 400, display: "block" }}>
              <input
                type="radio"
                name={`choice-${k}`}
                data-testid={`keep-${k}`}
                checked={choices[k] === "skip"}
                onChange={() => setChoices((p) => ({ ...p, [k]: "skip" }))}
              />{" "}
              Keep administration {c.adminNumber} on file (this workbook&apos;s copy is not saved)
            </label>
            {c.newAllowed && (
              <label style={{ fontWeight: 400, display: "block" }}>
                <input
                  type="radio"
                  name={`choice-${k}`}
                  checked={choices[k] === "new"}
                  onChange={() => setChoices((p) => ({ ...p, [k]: "new" }))}
                />{" "}
                Import as a new administration (number {c.newNumber})
              </label>
            )}
            <label style={{ fontWeight: 400, display: "block" }}>
              <input
                type="radio"
                name={`choice-${k}`}
                checked={choices[k] === "replace"}
                onChange={() => setChoices((p) => ({ ...p, [k]: "replace" }))}
              />{" "}
              Replace administration {c.adminNumber}
            </label>
            {choices[k] === "replace" && (
              <label style={{ fontWeight: 400, display: "block", marginTop: 4 }}>
                <input
                  type="checkbox"
                  data-testid={`confirm-replace-${k}`}
                  checked={!!confirmed[k]}
                  onChange={(e) => setConfirmed((p) => ({ ...p, [k]: e.target.checked }))}
                />{" "}
                {c.replaceSummary} I confirm the replacement.
              </label>
            )}
          </fieldset>
        );
      })}
      {phiDetected && (
        <label style={{ fontWeight: 400 }}>
          <input type="checkbox" checked={strip} onChange={(e) => setStrip(e.target.checked)} /> Strip the
          child&apos;s name / date of birth from this import (they are never stored)
        </label>
      )}
      <div className="row">
        <button
          data-testid="confirm-import"
          disabled={(phiDetected && !strip) || unconfirmed.length > 0}
          onClick={async () => {
            const r = await send(`/api/vbmapp/imports/${importId}/confirm`, "POST", {
              stripPhi: strip,
              ...(conflicts.length ? { choices } : {}),
            });
            if (!r.ok)
              return setError(
                [
                  String(r.data.error),
                  ...(Array.isArray(r.data.issues) ? r.data.issues.map(String) : []),
                ].join(" "),
              );
            celebrate({ kind: "assessment" });
            router.push(`/clients/${clientId}/vbmapp`);
            router.refresh();
          }}
        >
          I reviewed the grid and flags: save
        </button>
        <button
          className="secondary"
          onClick={async () => {
            await send(`/api/vbmapp/imports/${importId}/discard`, "POST", {});
            router.push(`/clients/${clientId}/vbmapp`);
          }}
        >
          Discard
        </button>
      </div>
      {unconfirmed.length > 0 && (
        <p className="muted">Confirm each replacement above, or choose to keep the one on file.</p>
      )}
      {error && <div className="error">{error}</div>}
    </div>
  );
}

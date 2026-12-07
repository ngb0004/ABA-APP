"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { AbllsGridProposal, GridCell } from "@/lib/ablls/grid-parse";
import type { AbllsSection } from "@/lib/ablls/codes";
import type { ImportFlag } from "@/lib/assessments/extract/match";
import { sectionTotals } from "@/lib/ablls/totals";
import { send } from "./actions";
import { RowMenu } from "./row-menu";

const CELL_FLAGS: Record<string, string> = {
  unreadable: "unreadable",
  over_max: "more than the item's highest score",
  ocr_unsure: "unclear in the picture",
  unknown_color: "shading color not in the key",
  column_unclear: "column unclear",
  not_applicable: "marked N/A",
};

type AdminState = {
  include: boolean;
  administeredOn: string;
  administeredBy: string;
  notes: string;
  /** Typed values by item code ("" = not scored). */
  values: Record<string, string>;
  checked: string[];
  leftBlank: string[];
};

const str = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));

/**
 * Review of an ABLLS-R skills grid import: one panel per administration found in the file, each
 * with its date and the BCBA's initials, and every section's item scores. The BCBA ticks each
 * section with scores as checked against the file (there is no "check all"), and enters or
 * deliberately leaves blank every score that could not be read. Section totals are previewed
 * here and computed again on the server.
 */
export function AbllsGridReview(props: {
  importId: string;
  clientId: string;
  grid: AbllsGridProposal;
  flags: ImportFlag[];
  sections: AbllsSection[];
  recorded: string[];
  phiDetected: boolean;
  layoutVerified: boolean;
  canConfirm: boolean;
  canDiscard: boolean;
  today: string;
}) {
  const router = useRouter();
  const g = props.grid;
  const letters = props.sections.filter((s) => g.items.some((i) => i.letter === s.letter));
  const cellOf = (code: string, admin: number): GridCell | undefined =>
    g.items.find((i) => i.code === code)?.cells.find((c) => c.admin === admin);
  const [admins, setAdmins] = useState<AdminState[]>(() =>
    g.administrations.map((a) => {
      const date = a.date?.value ?? "";
      return {
        include: !(date && props.recorded.includes(date)),
        administeredOn: date,
        administeredBy: "",
        notes: "",
        values: Object.fromEntries(
          g.items.map((i) => [i.code, str(i.cells.find((c) => c.admin === a.admin)?.value)]),
        ),
        checked: [],
        leftBlank: [],
      };
    }),
  );
  const [stripPhi, setStripPhi] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const patch = (k: number, p: Partial<AdminState>) =>
    setAdmins((xs) => xs.map((x, i) => (i === k ? { ...x, ...p } : x)));

  /** Valid typed scores of one administration; problems for the ones that are not. */
  function scored(a: AdminState) {
    const ok: { code: string; value: number }[] = [];
    const bad: string[] = [];
    for (const i of g.items) {
      const t = (a.values[i.code] ?? "").trim();
      if (t === "") continue;
      const v = Number(t);
      if (!Number.isInteger(v) || v < 0 || v > i.max) bad.push(i.code);
      else ok.push({ code: i.code, value: v });
    }
    return { ok, bad };
  }

  const blockers: string[] = [];
  const kept = admins.filter((a) => a.include);
  if (!kept.length) blockers.push("at least one administration to import");
  admins.forEach((a, k) => {
    if (!a.include) return;
    const n = g.administrations[k]!.admin;
    const { ok, bad } = scored(a);
    if (!a.administeredOn) blockers.push(`the date of administration ${n}`);
    if (!a.administeredBy.trim()) blockers.push(`your initials for administration ${n}`);
    if (bad.length)
      blockers.push(`${bad.length} score${bad.length === 1 ? "" : "s"} out of range in administration ${n}`);
    if (!ok.length) blockers.push(`at least one score in administration ${n}`);
    const withScores = new Set(ok.map((i) => i.code.replace(/\d+$/, "")));
    const unchecked = [...withScores].filter((l) => !a.checked.includes(l));
    if (unchecked.length)
      blockers.push(
        `section${unchecked.length === 1 ? "" : "s"} ${unchecked.sort().join(", ")} to check (administration ${n})`,
      );
    const open = g.items.filter((i) => {
      const c = i.cells.find((x) => x.admin === n);
      return (
        c &&
        c.value === null &&
        c.flag &&
        c.flag !== "not_applicable" &&
        (a.values[i.code] ?? "").trim() === "" &&
        !a.leftBlank.includes(i.code)
      );
    });
    if (open.length)
      blockers.push(
        `${open.length} unreadable score${open.length === 1 ? "" : "s"} to enter or leave blank (administration ${n})`,
      );
  });
  if (props.phiDetected && !stripPhi) blockers.push("confirming that no name, birth date, or ID is imported");

  async function confirm() {
    setBusy(true);
    setError(null);
    const r = await send(`/api/assessments/imports/${props.importId}/confirm`, "POST", {
      stripPhi,
      administrations: admins.map((a, k) => ({
        admin: g.administrations[k]!.admin,
        include: a.include,
        administeredOn: a.administeredOn,
        administeredBy: a.administeredBy.trim(),
        notes: a.notes.trim() || null,
        items: scored(a).ok,
        checkedSections: a.checked,
        leftBlank: a.leftBlank,
      })),
    });
    setBusy(false);
    if (!r.ok)
      return setError(
        [
          String(r.data.error ?? "Could not confirm"),
          ...((r.data.issues as string[] | undefined) ?? []),
        ].join("\n"),
      );
    router.push(`/clients/${props.clientId}/assessments`);
    router.refresh();
  }

  return (
    <>
      {(props.flags.length > 0 || props.phiDetected) && (
        <div className="panel" data-testid="import-flags">
          <h2>Before you confirm</h2>
          {props.flags.map((f, i) => (
            <div key={i} className={`alert ${f.severity === "warn" ? "warn" : ""}`} data-testid="import-flag">
              {f.message}
              {f.locations.length > 0 && <div className="alert-source">At {f.locations.join(", ")}</div>}
            </div>
          ))}
          {props.phiDetected && (
            <label style={{ fontWeight: 400 }}>
              <input
                type="checkbox"
                data-testid="import-strip-phi"
                checked={stripPhi}
                onChange={(e) => setStripPhi(e.target.checked)}
              />{" "}
              I understand the name, birth date, or ID in this file is not imported (it was never stored)
            </label>
          )}
        </div>
      )}

      <div className="panel">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>ABLLS-R skills grid</h2>
          {props.canDiscard && (
            <RowMenu
              name="import"
              testId="import-menu"
              actions={[
                {
                  label: "Discard import",
                  request: {
                    url: `/api/assessments/imports/${props.importId}/discard`,
                    confirm: "Discard this import? Nothing from it is saved.",
                  },
                },
              ]}
            />
          )}
        </div>
        <p className="muted" data-testid="grid-summary">
          {g.stats.codes} item codes in {letters.length} section{letters.length === 1 ? "" : "s"},{" "}
          {g.administrations.length} administration{g.administrations.length === 1 ? "" : "s"}, scores read
          from{" "}
          {g.mode === "shading"
            ? "shaded boxes (each color is an administration; a box counts for its administration and every later one)"
            : "the numbers beside each item"}
          . Item codes and scores are stored; never item wording.
          {g.mode === "shading" && " An item with no shaded box is left blank (not scored)."}
        </p>
        {!props.layoutVerified && (
          <p className="muted" data-testid="grid-layout-note">
            Each item&apos;s highest score comes from the box layout of the ABLLS-R grid, not yet verified by
            a BCBA against the protocol.
          </p>
        )}
      </div>

      {admins.map((a, k) => {
        const ga = g.administrations[k]!;
        const n = ga.admin;
        const recorded = !!ga.date && props.recorded.includes(ga.date.value);
        const { ok } = scored(a);
        let totals: ReturnType<typeof sectionTotals> | null = null;
        try {
          totals = sectionTotals({ sections: props.sections }, ok);
        } catch {
          totals = null;
        }
        return (
          <div className="panel" key={n} data-testid="grid-admin" data-admin={n}>
            <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
              <h2 style={{ margin: 0 }}>
                Administration {n}{" "}
                {ga.color && (
                  <span
                    aria-hidden
                    style={{ display: "inline-block", width: 12, height: 12, background: `#${ga.color}` }}
                  />
                )}
              </h2>
              <label style={{ fontWeight: 400, margin: 0 }}>
                <input
                  type="checkbox"
                  data-testid="grid-admin-include"
                  checked={a.include}
                  onChange={(e) => patch(k, { include: e.target.checked })}
                />{" "}
                Import this administration
              </label>
            </div>
            {recorded && (
              <p className="muted" data-testid="grid-admin-recorded">
                An ABLLS-R from {ga.date!.value} is already recorded for this client, so this one starts
                unticked.
              </p>
            )}
            {a.include && (
              <>
                <div className="grid2">
                  <div>
                    <label htmlFor={`grid-${n}-date`}>Date administered</label>
                    <input
                      id={`grid-${n}-date`}
                      type="date"
                      max={props.today}
                      value={a.administeredOn}
                      onChange={(e) => patch(k, { administeredOn: e.target.value })}
                    />
                    <div className="muted">
                      {ga.date ? `Found at ${ga.date.location}` : "Not found in the file"}
                    </div>
                  </div>
                  <div>
                    <label htmlFor={`grid-${n}-by`}>Administered by</label>
                    <input
                      id={`grid-${n}-by`}
                      placeholder="AS or BCBA-Q"
                      value={a.administeredBy}
                      onChange={(e) => patch(k, { administeredBy: e.target.value })}
                    />
                    <div className="muted">
                      Initials or a staff code, never a name (never read from the file)
                    </div>
                  </div>
                </div>
                {totals && totals.total.sections > 0 && (
                  <p data-testid="grid-admin-total">
                    Total {totals.total.value} of {totals.total.possible} ({totals.total.percent}%) across{" "}
                    {totals.total.sections} scored section
                    {totals.total.sections === 1 ? "" : "s"}
                  </p>
                )}
                {letters.map((s) => {
                  const items = g.items.filter((i) => i.letter === s.letter);
                  const t = totals?.sections.find((x) => x.letter === s.letter);
                  const flagged = items.filter((i) => i.cells.find((c) => c.admin === n)?.flag).length;
                  const hasScores = !!t;
                  return (
                    <details
                      key={s.letter}
                      data-testid="grid-section"
                      data-section={s.letter}
                      open={flagged > 0}
                    >
                      <summary>
                        <strong>
                          {s.letter} {s.name}
                        </strong>{" "}
                        <span className="muted">
                          {t ? `${t.value} of ${t.possible} (${t.percent}%)` : "not scored"}
                          {flagged > 0 ? ` · ${flagged} flagged` : ""}
                        </span>
                      </summary>
                      <label style={{ fontWeight: 400 }}>
                        <input
                          type="checkbox"
                          data-testid="grid-section-checked"
                          aria-label={`Section ${s.letter} checked against the file (administration ${n})`}
                          disabled={!hasScores}
                          checked={a.checked.includes(s.letter)}
                          onChange={(e) =>
                            patch(k, {
                              checked: e.target.checked
                                ? [...a.checked, s.letter]
                                : a.checked.filter((x) => x !== s.letter),
                            })
                          }
                        />{" "}
                        Checked against the file
                      </label>
                      <div className="row" style={{ flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                        {items.map((i) => {
                          const c = cellOf(i.code, n);
                          const v = a.values[i.code] ?? "";
                          const needs = !!c && c.value === null && !!c.flag && c.flag !== "not_applicable";
                          return (
                            <div
                              key={i.code}
                              data-testid="grid-item"
                              data-code={i.code}
                              title={c ? `Found at ${c.location}` : undefined}
                              style={{
                                border: `1px solid ${c?.flag ? "#d97706" : "#cbd5e1"}`,
                                borderRadius: 4,
                                padding: "2px 4px",
                              }}
                            >
                              <label htmlFor={`grid-${n}-${i.code}`} style={{ margin: 0, fontWeight: 400 }}>
                                {i.code}
                              </label>{" "}
                              <input
                                id={`grid-${n}-${i.code}`}
                                type="number"
                                min={0}
                                max={i.max}
                                step={1}
                                inputMode="numeric"
                                aria-label={`${i.code} score, 0 to ${i.max} (administration ${n})`}
                                style={{ width: 48 }}
                                value={v}
                                onChange={(e) =>
                                  patch(k, { values: { ...a.values, [i.code]: e.target.value } })
                                }
                              />
                              <span className="muted"> /{i.max}</span>
                              {c?.flag && (
                                <div>
                                  <span
                                    className={`badge ${c.flag === "ocr_unsure" || c.flag === "not_applicable" ? "warn" : "danger"}`}
                                  >
                                    {CELL_FLAGS[c.flag] ?? c.flag}
                                    {c.read ? ` (read "${c.read}")` : ""}
                                  </span>
                                </div>
                              )}
                              {needs && v.trim() === "" && (
                                <label style={{ fontWeight: 400, margin: 0, display: "block" }}>
                                  <input
                                    type="checkbox"
                                    data-testid="grid-leave-blank"
                                    checked={a.leftBlank.includes(i.code)}
                                    onChange={(e) =>
                                      patch(k, {
                                        leftBlank: e.target.checked
                                          ? [...a.leftBlank, i.code]
                                          : a.leftBlank.filter((x) => x !== i.code),
                                      })
                                    }
                                  />{" "}
                                  leave blank
                                </label>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </details>
                  );
                })}
                <label htmlFor={`grid-${n}-notes`}>Notes</label>
                <input
                  id={`grid-${n}-notes`}
                  value={a.notes}
                  placeholder="Optional. No names, birth dates, or IDs"
                  onChange={(e) => patch(k, { notes: e.target.value })}
                />
              </>
            )}
          </div>
        );
      })}

      <div className="panel">
        {props.canConfirm ? (
          <>
            <div className="row">
              <button
                type="button"
                data-testid="confirm-assessment-import"
                disabled={busy || blockers.length > 0}
                onClick={confirm}
              >
                {busy
                  ? "Saving…"
                  : `Confirm ${kept.length === 1 ? "administration" : `${kept.length} administrations`}`}
              </button>
              {blockers.length > 0 && (
                <span className="muted" data-testid="import-blockers">
                  Still needed: {blockers.join(", ")}
                </span>
              )}
            </div>
            <p className="muted">
              Each administration kept becomes a confirmed ABLLS-R; its section totals are computed from the
              items. Confirmed scores are locked.
            </p>
          </>
        ) : (
          <p className="muted">A BCBA confirms imported scores.</p>
        )}
        {error && (
          <div className="error" role="alert" style={{ whiteSpace: "pre-line" }}>
            {error}
          </div>
        )}
      </div>
    </>
  );
}

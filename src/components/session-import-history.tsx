import Link from "next/link";
import { ActionButton } from "./actions";

export type ImportHistoryRow = {
  id: string;
  createdAt: string;
  /** The day of the import, and of its undo, in the practice's time zone. */
  createdDay: string;
  undoneDay: string | null;
  /** Started from one client's Records page (false: a practice-wide import). */
  scoped: boolean;
  /** On a client's page: this client's sessions from the import still recorded. */
  clientRemaining: number | null;
  profile: string;
  filename: string;
  status: string;
  rowCount: number;
  createdCount: number;
  duplicateCount: number;
  skippedCount: number;
  errorCount: number;
  remaining: number;
  keptOnUndo: number;
  by: string | null;
  undoneAt: string | null;
  undoneBy: string | null;
};

/**
 * Recent session imports with their counts, and Undo for one not yet undone. On one client's page
 * (clientName given) a practice-wide import shows that client's sessions only and is undone from the
 * practice's Import sessions page: undoing it removes every client's sessions.
 */
export function SessionImportHistory({
  rows,
  testId,
  clientName,
}: {
  rows: ImportHistoryRow[];
  testId?: string;
  clientName?: string;
}) {
  if (!rows.length) return <p className="muted">No imports yet.</p>;
  return (
    <div className="table-wrap" data-testid={testId}>
      <table>
        <thead>
          <tr>
            <th>Imported</th>
            <th>From</th>
            <th>Rows</th>
            <th>Sessions</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} data-testid={`import-history-${r.id}`}>
              <td>
                {r.createdDay}
                {r.by ? ` by ${r.by}` : ""}
                <div className="muted">{r.filename}</div>
              </td>
              <td>{r.profile}</td>
              <td>
                {clientName && !r.scoped ? "Whole file (several clients): " : ""}
                {r.rowCount} rows: {r.createdCount} imported, {r.duplicateCount} duplicates, {r.skippedCount}{" "}
                skipped, {r.errorCount} with problems
              </td>
              <td>
                {r.status === "undone" ? (
                  <span className="badge na">
                    Undone {r.undoneDay}
                    {r.undoneBy ? ` by ${r.undoneBy}` : ""}
                    {r.keptOnUndo ? ` (${r.keptOnUndo} kept: changed since or client inactive)` : ""}
                  </span>
                ) : clientName && !r.scoped && r.clientRemaining !== null ? (
                  `${r.clientRemaining} of ${clientName}'s still recorded`
                ) : (
                  `${r.remaining} still recorded`
                )}
              </td>
              <td>
                {r.status !== "undone" && clientName && !r.scoped && (
                  <span className="muted" data-testid={`undo-practice-${r.id}`}>
                    Practice-wide import: undo it from <Link href="/sessions/import">Import sessions</Link>{" "}
                    (it removes every client&apos;s sessions)
                  </span>
                )}
                {r.status !== "undone" && (!clientName || r.scoped) && (
                  <ActionButton
                    url={`/api/session-imports/${r.id}/undo`}
                    secondary
                    small
                    confirm="Undo this import? The sessions it created are removed, unless they were changed since."
                    testId={`undo-${r.id}`}
                  >
                    Undo
                  </ActionButton>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

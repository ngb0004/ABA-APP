import { ActionButton } from "./actions";

export type ImportHistoryRow = {
  id: string;
  createdAt: string;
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

/** Recent session imports with their counts, and Undo for one not yet undone. */
export function SessionImportHistory({ rows, testId }: { rows: ImportHistoryRow[]; testId?: string }) {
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
                {r.createdAt.slice(0, 10)}
                {r.by ? ` by ${r.by}` : ""}
                <div className="muted">{r.filename}</div>
              </td>
              <td>{r.profile}</td>
              <td>
                {r.rowCount} rows: {r.createdCount} imported, {r.duplicateCount} duplicates, {r.skippedCount}{" "}
                skipped, {r.errorCount} with problems
              </td>
              <td>
                {r.status === "undone" ? (
                  <span className="badge na">
                    Undone {r.undoneAt?.slice(0, 10)}
                    {r.undoneBy ? ` by ${r.undoneBy}` : ""}
                    {r.keptOnUndo ? ` (${r.keptOnUndo} kept: changed since or client inactive)` : ""}
                  </span>
                ) : (
                  `${r.remaining} still recorded`
                )}
              </td>
              <td>
                {r.status !== "undone" && (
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

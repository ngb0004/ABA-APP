import type { Metadata } from "next";
import Link from "next/link";
import { SessionImport } from "@/components/session-import";
import { SessionImportHistory } from "@/components/session-import-history";
import { DEMO_SAMPLES, isDemo } from "@/lib/demo";
import { sampleFilesAllowed } from "@/lib/env";
import { SESSION_IMPORT_ACCEPT } from "@/lib/imports/session-file";
import { orNotFound, requirePageCtx } from "@/lib/server/page-session";
import { sessionImports } from "@/lib/services/session-imports";

export const metadata: Metadata = { title: "Import sessions" };

/** Practice-level import: one export covering many clients. */
export default async function ImportSessionsPage() {
  const ctx = await requirePageCtx();
  // Another role gets the normal 404 (audited as access:denied).
  const history = await orNotFound(() => sessionImports(ctx));
  return (
    <>
      <p>
        <Link href="/clients">← Clients</Link>
      </p>
      <h1>Import sessions</h1>
      <p className="page-sub">
        From a session export of CentralReach, Catalyst, Rethink, Motivity, Theralytics, or another system
        (CSV or Excel), covering one client or many.
      </p>
      <p className="alert warn">
        v1.0 holds fictional clients only: sessions attach to clients already in the app, and an import never
        creates a client. Use de-identified or fictional files only.
      </p>
      <SessionImport
        samples={sampleFilesAllowed() ? [...DEMO_SAMPLES.sessions] : []}
        accept={SESSION_IMPORT_ACCEPT}
        demo={isDemo()}
      />
      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Recent imports</h2>
        <SessionImportHistory rows={history} testId="import-history" />
      </div>
    </>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { InactiveBanner } from "@/components/inactive-banner";
import { SessionImport } from "@/components/session-import";
import { SessionImportHistory } from "@/components/session-import-history";
import { DEMO_SAMPLES, isDemo } from "@/lib/demo";
import { sampleFilesAllowed } from "@/lib/env";
import { SESSION_IMPORT_ACCEPT } from "@/lib/imports/session-file";
import { orNotFound, requirePageCtx, uuidParam } from "@/lib/server/page-session";
import { importClient, sessionImports } from "@/lib/services/session-imports";

export const metadata: Metadata = { title: "Import sessions" };

/** One client's import, from the Records page: only this client's sessions in the file are imported. */
export default async function ClientImportSessionsPage({ params }: { params: Promise<{ id: string }> }) {
  const id = await uuidParam(params);
  const ctx = await requirePageCtx();
  const [history, status] = await orNotFound(() =>
    Promise.all([sessionImports(ctx, { clientId: id }), importClient(ctx, id)]),
  );
  const name = `${status.firstName} ${status.lastName}`;
  return (
    <>
      <p>
        <Link href={`/clients/${id}/records#sessions`}>← {name}: Records</Link>
      </p>
      <h1>Import sessions</h1>
      <p className="page-sub">
        {name}&apos;s sessions from an export of CentralReach, Catalyst, Rethink, Motivity, Theralytics, or
        another system (CSV or Excel). If the file covers several clients, only this client&apos;s rows are
        imported; use <Link href="/sessions/import">Import sessions for the practice</Link> to bring in
        everyone at once.
      </p>
      <InactiveBanner client={status} />
      {status.status !== "inactive" && (
        <SessionImport
          clientId={id}
          clientName={name}
          samples={sampleFilesAllowed() ? [...DEMO_SAMPLES.sessions] : []}
          accept={SESSION_IMPORT_ACCEPT}
          demo={isDemo()}
        />
      )}
      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Imports with {name}&apos;s sessions</h2>
        <SessionImportHistory rows={history} testId="import-history" clientName={name} />
      </div>
    </>
  );
}

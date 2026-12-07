-- Session imports from practice-management / data-collection exports (CSV, XLSX).
-- Never the file's bytes, text, or uploaded name: its hash, a neutral name, the confirmed column
-- mapping, and counts. Every session an import creates names the import and the file's row.

CREATE TABLE "session_import" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "clientId" UUID,
    "profile" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "fileSha256" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "mapping" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'imported',
    "rowCount" INTEGER NOT NULL,
    "createdCount" INTEGER NOT NULL,
    "duplicateCount" INTEGER NOT NULL,
    "skippedCount" INTEGER NOT NULL,
    "errorCount" INTEGER NOT NULL,
    "clientIds" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "dateShiftDays" INTEGER NOT NULL DEFAULT 0,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneById" UUID,
    "undoneAt" TIMESTAMP(3),
    "keptOnUndo" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "session_import_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "session_import_profile_check" CHECK ("profile" ~ '^[a-z][a-z0-9_]{0,31}$'),
    CONSTRAINT "session_import_status_check" CHECK ("status" IN ('imported', 'undone')),
    CONSTRAINT "session_import_format_check" CHECK ("format" IN ('csv', 'xlsx', 'xls')),
    CONSTRAINT "session_import_sha_check" CHECK ("fileSha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "session_import_filename_length_check" CHECK (char_length("filename") <= 120),
    CONSTRAINT "session_import_counts_check" CHECK (
      "rowCount" >= 0 AND "createdCount" >= 0 AND "duplicateCount" >= 0 AND "skippedCount" >= 0
      AND "errorCount" >= 0 AND "keptOnUndo" >= 0),
    -- An undone import always says who undid it, and when.
    CONSTRAINT "session_import_undone_check"
      CHECK ("status" = 'imported' OR ("undoneById" IS NOT NULL AND "undoneAt" IS NOT NULL))
);
CREATE INDEX "session_import_org_id_createdAt_idx" ON "session_import"("org_id", "createdAt");
ALTER TABLE "session_import" ADD CONSTRAINT "session_import_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Each imported session points at its import and the file row it came from.
ALTER TABLE "service_session" ADD COLUMN "importId" UUID;
ALTER TABLE "service_session" ADD COLUMN "sourceRow" INTEGER;
ALTER TABLE "service_session" ADD COLUMN "importFingerprint" TEXT;
ALTER TABLE "service_session" ADD CONSTRAINT "service_session_importId_fkey"
  FOREIGN KEY ("importId") REFERENCES "session_import"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_session" ADD CONSTRAINT "service_session_import_source_check"
  CHECK (("importId" IS NULL) = ("sourceRow" IS NULL) AND ("sourceRow" IS NULL OR "sourceRow" >= 1));
CREATE INDEX "service_session_importId_idx" ON "service_session"("importId");

-- The column mapping a practice confirmed for each export profile.
CREATE TABLE "session_import_mapping" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "profile" TEXT NOT NULL,
    "mapping" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" UUID,

    CONSTRAINT "session_import_mapping_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "session_import_mapping_profile_check" CHECK ("profile" ~ '^[a-z][a-z0-9_]{0,31}$')
);
CREATE UNIQUE INDEX "session_import_mapping_org_id_profile_key"
  ON "session_import_mapping"("org_id", "profile");

-- The practice's own id for a client in another system's export, saved on a confirmed match.
CREATE TABLE "client_source_id" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "profile" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_source_id_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "client_source_id_profile_check" CHECK ("profile" ~ '^[a-z][a-z0-9_]{0,31}$'),
    CONSTRAINT "client_source_id_length_check" CHECK (char_length("sourceId") BETWEEN 1 AND 64)
);
CREATE UNIQUE INDEX "client_source_id_org_id_profile_sourceId_key"
  ON "client_source_id"("org_id", "profile", "sourceId");
CREATE INDEX "client_source_id_clientId_idx" ON "client_source_id"("clientId");
ALTER TABLE "client_source_id" ADD CONSTRAINT "client_source_id_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security: a practice's imports, mappings and source ids are its own.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['session_import', 'session_import_mapping', 'client_source_id'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY org_isolation ON %I USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org())', t);
  END LOOP;
END $$;

-- Care-team scope (migration 20261207090000_client_assignments): a client's source ids follow the
-- client; a one-client import follows its client; a practice-level import (no client) is for the
-- roles that see every client.
CREATE POLICY client_access ON "client_source_id" AS RESTRICTIVE
  USING (app_client_visible("clientId")) WITH CHECK (app_client_visible("clientId"));
CREATE POLICY client_access ON "session_import" AS RESTRICTIVE
  USING (CASE WHEN "clientId" IS NULL THEN app_sees_all_clients() ELSE app_client_visible("clientId") END)
  WITH CHECK (CASE WHEN "clientId" IS NULL THEN app_sees_all_clients() ELSE app_client_visible("clientId") END);

-- Imports are kept as history (undo sets status); DELETE stays only so the synthetic seed can reload
-- a practice's data. No app code path deletes an import.
GRANT SELECT, INSERT, UPDATE, DELETE ON "session_import" TO aba_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "session_import_mapping" TO aba_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "client_source_id" TO aba_app;

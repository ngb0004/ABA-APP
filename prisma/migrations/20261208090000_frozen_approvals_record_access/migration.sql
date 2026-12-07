-- Frozen approvals, kept export versions, and right-of-access (164.524) record requests and exports.

-- The values each approved section's {{tokens}} rendered to when the BCBA approved it
-- (src/lib/plan/frozen.ts). Null until approved; cleared on reopen.
ALTER TABLE "plan_section" ADD COLUMN "approvedValues" JSONB;
-- On approve / re-approve revisions: the snapshot approved (and, on a re-approval, the one it replaced).
ALTER TABLE "plan_section_revision" ADD COLUMN "values" JSONB;

-- Every exported packet PDF, kept with its hash. Append-only: a person's session can add and read
-- rows, never change or delete them (system_delete_only below). The file is exports/<planId>.<sha256>.pdf.
CREATE TABLE "packet_export" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "sha256" TEXT NOT NULL,
    -- packet: the payor packet (sets the plan finalized); copy: a read-only copy of an inactive
    -- client's approved plan (changes nothing else).
    "kind" TEXT NOT NULL DEFAULT 'packet',
    "byteSize" INTEGER NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "packet_export_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "packet_export_kind_check" CHECK ("kind" IN ('packet', 'copy')),
    CONSTRAINT "packet_export_sha_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);
CREATE INDEX "packet_export_planId_idx" ON "packet_export"("planId");
ALTER TABLE "packet_export" ADD CONSTRAINT "packet_export_org_id_fkey"
  FOREIGN KEY ("org_id") REFERENCES "org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "packet_export" ADD CONSTRAINT "packet_export_planId_fkey"
  FOREIGN KEY ("planId") REFERENCES "plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Exports made before this table existed. Both tables force row-level security even for their
-- owner, so without lifting FORCE for this one statement the SELECT would see no packets and the
-- history would silently stay empty on a database that already holds exports.
ALTER TABLE "packet" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "packet_export" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "packet_export" ("id", "org_id", "planId", "sha256", "kind", "byteSize", "createdAt")
SELECT gen_random_uuid(), "org_id", "planId", "pdfSha256", 'packet', 0, COALESCE("exportedAt", CURRENT_TIMESTAMP)
FROM "packet" WHERE "pdfSha256" IS NOT NULL;
ALTER TABLE "packet" FORCE ROW LEVEL SECURITY;
ALTER TABLE "packet_export" FORCE ROW LEVEL SECURITY;

-- A submitted packet's PDF and hash never change (the copy the payor received).
CREATE OR REPLACE FUNCTION packet_submitted_is_final() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'submitted' AND (
       NEW."pdfSha256" IS DISTINCT FROM OLD."pdfSha256"
    OR NEW."exportedAt" IS DISTINCT FROM OLD."exportedAt"
    OR NEW."status" <> 'submitted') THEN
    RAISE EXCEPTION 'A submitted packet''s PDF cannot be changed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER packet_submitted_is_final BEFORE UPDATE ON "packet"
  FOR EACH ROW EXECUTE FUNCTION packet_submitted_is_final();

-- A family's request for a copy of the record (HIPAA right of access): who asked (as the BCBA
-- wrote it), when, when it is due (30 days), and when and how it was delivered.
CREATE TABLE "record_request" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "requestedBy" TEXT NOT NULL,
    -- parent | guardian | other
    "requesterRelation" TEXT NOT NULL,
    "requestedOn" DATE NOT NULL,
    "dueOn" DATE NOT NULL,
    "deliveredOn" DATE,
    -- portal | email | mail | in_person | other
    "method" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "record_request_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "record_request_relation_check" CHECK ("requesterRelation" IN ('parent', 'guardian', 'other')),
    CONSTRAINT "record_request_method_check"
      CHECK ("method" IS NULL OR "method" IN ('portal', 'email', 'mail', 'in_person', 'other')),
    CONSTRAINT "record_request_delivered_check"
      CHECK (("deliveredOn" IS NULL) = ("method" IS NULL) AND ("deliveredOn" IS NULL OR "deliveredOn" >= "requestedOn"))
);
CREATE INDEX "record_request_clientId_idx" ON "record_request"("clientId");
ALTER TABLE "record_request" ADD CONSTRAINT "record_request_org_id_fkey"
  FOREIGN KEY ("org_id") REFERENCES "org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "record_request" ADD CONSTRAINT "record_request_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Each record export produced: the ZIP's hash and the manifest (file names and SHA-256 only).
-- Append-only, like packet_export. The file is exports/records/<clientId>.<sha256>.zip.
CREATE TABLE "record_export" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "requestId" UUID,
    "sha256" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "manifest" JSONB NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "record_export_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "record_export_sha_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);
CREATE INDEX "record_export_clientId_idx" ON "record_export"("clientId");
ALTER TABLE "record_export" ADD CONSTRAINT "record_export_org_id_fkey"
  FOREIGN KEY ("org_id") REFERENCES "org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "record_export" ADD CONSTRAINT "record_export_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "record_export" ADD CONSTRAINT "record_export_requestId_fkey"
  FOREIGN KEY ("requestId") REFERENCES "record_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant isolation and per-client access, as on every client table
-- (prisma/migrations/20261207090000_client_assignments/migration.sql).
ALTER TABLE "packet_export" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "packet_export" FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON "packet_export"
  USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
CREATE POLICY client_access ON "packet_export" AS RESTRICTIVE
  USING (app_sees_all_clients() OR EXISTS (SELECT 1 FROM "plan" p WHERE p.id = "packet_export"."planId"))
  WITH CHECK (app_sees_all_clients() OR EXISTS (SELECT 1 FROM "plan" p WHERE p.id = "packet_export"."planId"));
GRANT SELECT, INSERT, DELETE ON "packet_export" TO aba_app;
REVOKE UPDATE ON "packet_export" FROM aba_app;

ALTER TABLE "record_request" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "record_request" FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON "record_request"
  USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
CREATE POLICY client_access ON "record_request" AS RESTRICTIVE
  USING (app_client_visible("clientId")) WITH CHECK (app_client_visible("clientId"));
GRANT SELECT, INSERT, UPDATE, DELETE ON "record_request" TO aba_app;

ALTER TABLE "record_export" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "record_export" FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON "record_export"
  USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
CREATE POLICY client_access ON "record_export" AS RESTRICTIVE
  USING (app_client_visible("clientId")) WITH CHECK (app_client_visible("clientId"));
GRANT SELECT, INSERT, DELETE ON "record_export" TO aba_app;
REVOKE UPDATE ON "record_export" FROM aba_app;

-- Rows are never deleted from a person's session (any role): only the system context (no user, no
-- role; set by withOrg() for the synthetic seed, which rebuilds a practice's demo data) may.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['packet_export', 'record_request', 'record_export'] LOOP
    EXECUTE format(
      'CREATE POLICY system_delete_only ON %I AS RESTRICTIVE FOR DELETE USING (app_current_role() = ''SYSTEM'')', t);
  END LOOP;
END $$;

-- A row may only point at a client (or plan) the session can see: a foreign key is checked without
-- row-level security, so without this a practice could file a row against another practice's id.
CREATE OR REPLACE FUNCTION app_parent_visible() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  IF TG_TABLE_NAME = 'packet_export' THEN
    SELECT EXISTS (SELECT 1 FROM "plan" p WHERE p.id = NEW."planId" AND p.org_id = NEW.org_id) INTO ok;
  ELSE
    SELECT EXISTS (SELECT 1 FROM "client" c WHERE c.id = NEW."clientId" AND c.org_id = NEW.org_id) INTO ok;
  END IF;
  IF NOT ok THEN
    RAISE EXCEPTION 'The referenced record is not visible to this session';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER packet_export_parent_visible BEFORE INSERT OR UPDATE ON "packet_export"
  FOR EACH ROW EXECUTE FUNCTION app_parent_visible();
CREATE TRIGGER record_request_parent_visible BEFORE INSERT OR UPDATE ON "record_request"
  FOR EACH ROW EXECUTE FUNCTION app_parent_visible();
CREATE TRIGGER record_export_parent_visible BEFORE INSERT OR UPDATE ON "record_export"
  FOR EACH ROW EXECUTE FUNCTION app_parent_visible();

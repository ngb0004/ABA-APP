-- Per-client staff assignment (the care team) and the per-client access rule in the database.
--
-- The rule (mirrored in src/lib/access/clients.ts, which the services check first):
--   BCBA and auth coordinator: every client in the practice.
--   BCaBA and RBT: only clients they are assigned to.
--   Parent (or a session with no role): none.
--   SYSTEM: scheduled jobs and the seed (no user, no role), set only by withOrg() in src/lib/db.ts.
-- Enforced as RESTRICTIVE policies, so they narrow the existing org_isolation policies (both must pass).

CREATE TABLE "client_assignment" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "caseRole" TEXT,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assignedById" UUID,

    CONSTRAINT "client_assignment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "client_assignment_case_role_check"
      CHECK ("caseRole" IS NULL OR "caseRole" IN ('supervising', 'direct', 'backup'))
);

CREATE UNIQUE INDEX "client_assignment_clientId_membershipId_key" ON "client_assignment"("clientId", "membershipId");
CREATE INDEX "client_assignment_membershipId_idx" ON "client_assignment"("membershipId");

ALTER TABLE "client_assignment" ADD CONSTRAINT "client_assignment_org_id_fkey"
  FOREIGN KEY ("org_id") REFERENCES "org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "client_assignment" ADD CONSTRAINT "client_assignment_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Removing a member removes their assignments (the service deletes them first, audited; this is the backstop).
ALTER TABLE "client_assignment" ADD CONSTRAINT "client_assignment_membershipId_fkey"
  FOREIGN KEY ("membershipId") REFERENCES "membership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Org isolation only: the access function below reads this table, so a policy on it that called the
-- function would recurse. Rows hold ids only (which member is on which client's care team).
ALTER TABLE "client_assignment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "client_assignment" FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON "client_assignment"
  USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
GRANT SELECT, INSERT, UPDATE, DELETE ON "client_assignment" TO aba_app;

CREATE OR REPLACE FUNCTION app_current_role() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.current_role', true), '') $$;

-- Roles that see every client of the practice.
CREATE OR REPLACE FUNCTION app_sees_all_clients() RETURNS boolean
  LANGUAGE sql STABLE AS $$
    SELECT COALESCE(app_current_role() IN ('BCBA', 'AUTH_COORDINATOR', 'SYSTEM'), false)
  $$;

-- May the session see this client? All-client roles, or an assignment of the session's own
-- membership (same practice, same role as the session) to the client.
CREATE OR REPLACE FUNCTION app_client_visible(cid uuid) RETURNS boolean
  LANGUAGE sql STABLE AS $$
    SELECT app_sees_all_clients() OR EXISTS (
      SELECT 1 FROM "client_assignment" a
      JOIN "membership" m ON m.id = a."membershipId"
      WHERE a."clientId" = cid
        AND a.org_id = app_current_org()
        AND m."userId" = app_current_user()
        AND m.role::text = app_current_role()
    )
  $$;

CREATE POLICY client_access ON "client" AS RESTRICTIVE
  USING (app_client_visible(id)) WITH CHECK (app_client_visible(id));

-- Tables with their own client column.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'diagnosis','client_payor','benefits_check','attachment','authorization','service_session',
    'intake','vbmapp_import','vbmapp_administration','assessment','assessment_import','goal','plan',
    'payor_letter'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY client_access ON %I AS RESTRICTIVE USING (app_client_visible("clientId")) WITH CHECK (app_client_visible("clientId"))', t);
  END LOOP;
END $$;

-- Tables reached through a parent row: visible when the parent is (the parent's own policies apply
-- inside the EXISTS). All-client roles skip the lookup.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('authorization_unit', 'authorization', 'authorizationId'),
    ('milestone_score', 'vbmapp_administration', 'administrationId'),
    ('assessment_score', 'assessment', 'assessmentId'),
    ('goal_data_point', 'goal', 'goalId'),
    ('goal_phase_change', 'goal', 'goalId'),
    ('plan_section', 'plan', 'planId'),
    ('plan_section_revision', 'plan_section', 'sectionId'),
    ('packet', 'plan', 'planId')
  ) AS v(child, parent, fk) LOOP
    EXECUTE format(
      'CREATE POLICY client_access ON %1$I AS RESTRICTIVE
         USING (app_sees_all_clients() OR EXISTS (SELECT 1 FROM %2$I p WHERE p.id = %1$I.%3$I))
         WITH CHECK (app_sees_all_clients() OR EXISTS (SELECT 1 FROM %2$I p WHERE p.id = %1$I.%3$I))',
      r.child, r.parent, r.fk);
  END LOOP;
END $$;

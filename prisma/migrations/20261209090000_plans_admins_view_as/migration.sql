-- Practice plans (Solo / Organization), the admin add-on on a membership, and read-only "view as".
--
--   org.plan               solo | organization. Existing practices stay organization.
--   membership.isAdmin     The admin add-on (any staff role). Admins see every client of the practice
--                          (app_sees_all_clients below) and manage the team. Existing BCBAs become
--                          admins, so every practice keeps someone who can manage it.
--   auth_session.viewAs*   An admin viewing the app as another member, read only. Set and cleared
--                          only by src/lib/auth/view-as.ts; reads use the viewed member's scope
--                          (app.scope_user below) while app.current_user stays the admin.

ALTER TABLE "org" ADD COLUMN "plan" TEXT NOT NULL DEFAULT 'organization';
ALTER TABLE "org" ADD CONSTRAINT "org_plan_check" CHECK ("plan" IN ('solo', 'organization'));

ALTER TABLE "membership" ADD COLUMN "isAdmin" BOOLEAN NOT NULL DEFAULT false;
-- A parent account is never staff, so never an admin.
ALTER TABLE "membership" ADD CONSTRAINT "membership_parent_not_admin_check"
  CHECK (NOT ("isAdmin" AND "role" = 'PARENT'));

ALTER TABLE "auth_session" ADD COLUMN "viewAsUserId" UUID;
ALTER TABLE "auth_session" ADD COLUMN "viewAsStartedAt" TIMESTAMP(3);

-- Existing practices: every BCBA (not a platform curator) becomes an admin; a practice with no
-- such BCBA gets one staff member as admin. membership forces RLS even for its owner, so FORCE is
-- lifted for these statements only.
ALTER TABLE "membership" NO FORCE ROW LEVEL SECURITY;
UPDATE "membership" m SET "isAdmin" = true
  WHERE m."role" = 'BCBA'
    AND NOT EXISTS (SELECT 1 FROM "user" u WHERE u."id" = m."userId" AND u."isPlatformCurator");
UPDATE "membership" m SET "isAdmin" = true
  WHERE m."id" IN (
    SELECT DISTINCT ON (x."org_id") x."id" FROM "membership" x
    WHERE x."role" <> 'PARENT'
      AND NOT EXISTS (SELECT 1 FROM "membership" a WHERE a."org_id" = x."org_id" AND a."isAdmin")
    ORDER BY x."org_id", x."role", x."id"
  );
ALTER TABLE "membership" FORCE ROW LEVEL SECURITY;

-- The member whose client scope applies to this transaction's reads: the viewed member while an
-- admin views as them, otherwise the signed-in user. Set only by withOrg() in src/lib/db.ts.
CREATE OR REPLACE FUNCTION app_scope_user() RETURNS uuid
  LANGUAGE sql STABLE AS $$
    SELECT COALESCE(NULLIF(current_setting('app.scope_user', true), '')::uuid, app_current_user())
  $$;

-- Roles that see every client of the practice, plus an admin membership of the scope user (same
-- practice, same role as the session). The admin flag is read from the database, never trusted
-- from the session.
CREATE OR REPLACE FUNCTION app_sees_all_clients() RETURNS boolean
  LANGUAGE sql STABLE AS $$
    SELECT COALESCE(app_current_role() IN ('BCBA', 'AUTH_COORDINATOR', 'SYSTEM'), false)
      OR EXISTS (
        SELECT 1 FROM "membership" m
        WHERE m."userId" = app_scope_user()
          AND m.org_id = app_current_org()
          AND m.role::text = app_current_role()
          AND m."isAdmin"
      )
  $$;

CREATE OR REPLACE FUNCTION app_client_visible(cid uuid) RETURNS boolean
  LANGUAGE sql STABLE AS $$
    SELECT app_sees_all_clients() OR EXISTS (
      SELECT 1 FROM "client_assignment" a
      JOIN "membership" m ON m.id = a."membershipId"
      WHERE a."clientId" = cid
        AND a.org_id = app_current_org()
        AND m."userId" = app_scope_user()
        AND m.role::text = app_current_role()
    )
  $$;

-- Solo plan: exactly one account, a BCBA. The services refuse first with a plain message; this is
-- the backstop (an invite accepted after a downgrade, a direct write).
CREATE OR REPLACE FUNCTION membership_solo_plan_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE p text;
BEGIN
  SELECT "plan" INTO p FROM "org" WHERE "id" = NEW.org_id;
  IF p = 'solo' THEN
    IF NEW."role" <> 'BCBA' THEN
      RAISE EXCEPTION 'solo_plan: the Solo plan has one account, a BCBA';
    END IF;
    IF EXISTS (SELECT 1 FROM "membership" WHERE org_id = NEW.org_id AND "id" <> NEW."id") THEN
      RAISE EXCEPTION 'solo_plan: the Solo plan has one account';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER membership_solo_plan BEFORE INSERT OR UPDATE OF "role", "org_id" ON "membership"
  FOR EACH ROW EXECUTE FUNCTION membership_solo_plan_guard();

CREATE OR REPLACE FUNCTION org_solo_plan_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."plan" = 'solo' AND OLD."plan" IS DISTINCT FROM 'solo' THEN
    IF (SELECT count(*) FROM "membership" WHERE org_id = NEW."id") > 1
       OR EXISTS (SELECT 1 FROM "membership" WHERE org_id = NEW."id" AND "role" <> 'BCBA') THEN
      RAISE EXCEPTION 'solo_plan: the Solo plan has one account, a BCBA';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER org_solo_plan BEFORE UPDATE OF "plan" ON "org"
  FOR EACH ROW EXECUTE FUNCTION org_solo_plan_guard();

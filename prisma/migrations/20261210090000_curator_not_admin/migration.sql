-- A platform curator's account (Yoma support) is never a practice admin: it is hidden from the team
-- and only Yoma changes it, so a practice could neither see nor remove its admin powers. The
-- 20261209090000 migration's fallback could pick a curator's membership as a practice's admin; this
-- takes the add-on off every curator membership, and a practice left with no admin gets one of its
-- own staff (never a parent, never a curator), as that migration intended. From now on
-- scripts/set-curator.ts takes the add-on off when it grants the flag (src/lib/auth/curator.ts).
ALTER TABLE "membership" NO FORCE ROW LEVEL SECURITY;
UPDATE "membership" m SET "isAdmin" = false
  WHERE m."isAdmin"
    AND EXISTS (SELECT 1 FROM "user" u WHERE u."id" = m."userId" AND u."isPlatformCurator");
UPDATE "membership" m SET "isAdmin" = true
  WHERE m."id" IN (
    SELECT DISTINCT ON (x."org_id") x."id" FROM "membership" x
    WHERE x."role" <> 'PARENT'
      AND NOT EXISTS (SELECT 1 FROM "user" u WHERE u."id" = x."userId" AND u."isPlatformCurator")
      AND NOT EXISTS (SELECT 1 FROM "membership" a WHERE a."org_id" = x."org_id" AND a."isAdmin")
    ORDER BY x."org_id", x."role", x."id"
  );
ALTER TABLE "membership" FORCE ROW LEVEL SECURITY;

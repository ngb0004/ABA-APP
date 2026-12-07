-- The day the app considered "today" when the plan was created (APP_AS_OF on demos and in tests,
-- otherwise the real date). Date rules (the assessment window, evaluation-date checks) use it;
-- createdAt stays the real timestamp for the audit trail.
--
-- "plan" forces row-level security even for its owner, so a plain UPDATE here sees no rows and
-- the NOT NULL step then fails on any database that already holds plans. FORCE is lifted only
-- for the backfill, inside this transaction. Safe to re-run after a failed attempt (the hosted
-- demo resolves the earlier failed run and applies this again: scripts/demo-start.ts).
BEGIN;
ALTER TABLE "plan" ADD COLUMN IF NOT EXISTS "createdOn" DATE;
ALTER TABLE "plan" NO FORCE ROW LEVEL SECURITY;
UPDATE "plan" SET "createdOn" = ("createdAt" AT TIME ZONE 'UTC')::date WHERE "createdOn" IS NULL;
ALTER TABLE "plan" FORCE ROW LEVEL SECURITY;
ALTER TABLE "plan" ALTER COLUMN "createdOn" SET NOT NULL;
COMMIT;

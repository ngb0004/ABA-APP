-- The day the app considered "today" when the plan was created (APP_AS_OF on demos and in tests,
-- otherwise the real date). Date rules (the assessment window, evaluation-date checks) use it;
-- createdAt stays the real timestamp for the audit trail.
ALTER TABLE "plan" ADD COLUMN "createdOn" DATE;
UPDATE "plan" SET "createdOn" = ("createdAt" AT TIME ZONE 'UTC')::date;
ALTER TABLE "plan" ALTER COLUMN "createdOn" SET NOT NULL;

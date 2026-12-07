-- A per-user preference: show a short celebration when the person finishes their own work.
-- The "user" table holds identity rows (no org data, no RLS); the app role already has
-- SELECT/UPDATE on it, and the service changes only the signed-in person's own row.
ALTER TABLE "user" ADD COLUMN "showCelebrations" BOOLEAN NOT NULL DEFAULT true;

-- ABLLS-R item scores, imported from a filled skills grid (Excel, CSV, PDF, or a photo) and
-- confirmed by a BCBA. Item codes ("C57"), section letters, and whole-number scores only: never
-- item wording (rule 9). The assessment's area scores (section totals) are computed from these
-- in code when the import is confirmed and stored as ordinary assessment scores.
--
-- One grid can hold several administrations, so one import can now give several assessments:
-- "importPart" numbers them (0 for an ordinary import) and replaces the one-per-import index.

ALTER TABLE "assessment" ADD COLUMN "importPart" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "assessment" ADD CONSTRAINT "assessment_import_part_check"
  CHECK ("importPart" >= 0 AND "importPart" <= 20);
DROP INDEX "assessment_importId_unique";
-- One assessment per administration of an import, even when two confirms race.
CREATE UNIQUE INDEX "assessment_importId_importPart_unique"
  ON "assessment" ("importId", "importPart") WHERE "importId" IS NOT NULL;

-- CreateTable
CREATE TABLE "assessment_item_score" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "assessmentId" UUID NOT NULL,
    "itemCode" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "itemNumber" INTEGER NOT NULL,
    "value" INTEGER NOT NULL,
    "possible" INTEGER NOT NULL,
    "provenance" JSONB,

    CONSTRAINT "assessment_item_score_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "assessment_item_score_code_check" CHECK ("itemCode" ~ '^[A-Z][1-9][0-9]?$'),
    CONSTRAINT "assessment_item_score_section_check"
      CHECK ("section" ~ '^[A-Z]$' AND "itemCode" = "section" || "itemNumber"::text),
    CONSTRAINT "assessment_item_score_value_check"
      CHECK ("possible" BETWEEN 1 AND 9 AND "value" BETWEEN 0 AND "possible")
);

CREATE UNIQUE INDEX "assessment_item_score_assessmentId_itemCode_key"
  ON "assessment_item_score"("assessmentId", "itemCode");

ALTER TABLE "assessment_item_score" ADD CONSTRAINT "assessment_item_score_assessmentId_fkey"
  FOREIGN KEY ("assessmentId") REFERENCES "assessment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security: a practice's item scores are its own, and visible only with their assessment
-- (care-team access, as for assessment_score).
ALTER TABLE "assessment_item_score" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "assessment_item_score" FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON "assessment_item_score"
  USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
CREATE POLICY client_access ON "assessment_item_score" AS RESTRICTIVE
  USING (app_sees_all_clients() OR EXISTS (SELECT 1 FROM "assessment" p WHERE p.id = "assessment_item_score"."assessmentId"))
  WITH CHECK (app_sees_all_clients() OR EXISTS (SELECT 1 FROM "assessment" p WHERE p.id = "assessment_item_score"."assessmentId"));

-- Written once when an import is confirmed; confirmed assessments are locked. DELETE stays only so
-- the synthetic seed can reload a practice's data; no app code path deletes an item score.
GRANT SELECT, INSERT, DELETE ON "assessment_item_score" TO aba_app;

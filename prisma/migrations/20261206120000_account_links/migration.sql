-- Invite links and account-recovery links (single use, expiring, stored only as a keyed hash).
--
-- An invite row is the practice's pending membership: the membership itself is created only when
-- the invited person has set their password (or signed in with their existing one) and passed the
-- authenticator step, so a pending invite never grants access to anything.

CREATE TABLE "account_link" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "role" "Role",
    "userId" UUID,
    "tokenHash" TEXT NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "account_link_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "account_link_kind_check" CHECK ("kind" IN ('invite', 'recovery')),
    CONSTRAINT "account_link_invite_check" CHECK ("kind" <> 'invite' OR ("role" IS NOT NULL AND "name" IS NOT NULL)),
    CONSTRAINT "account_link_recovery_check" CHECK ("kind" <> 'recovery' OR "userId" IS NOT NULL),
    CONSTRAINT "account_link_email_check" CHECK ("email" = lower("email"))
);

CREATE UNIQUE INDEX "account_link_tokenHash_key" ON "account_link"("tokenHash");
CREATE INDEX "account_link_org_id_kind_email_idx" ON "account_link"("org_id", "kind", "email");

ALTER TABLE "account_link" ADD CONSTRAINT "account_link_org_id_fkey"
  FOREIGN KEY ("org_id") REFERENCES "org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security. Practice screens see their own practice's links (org_isolation). The person
-- opening a link has no session and no org yet: they can read exactly the one row whose hash they
-- put in app.link_token_hash for the current transaction, which needs the token itself (only its
-- keyed hash is stored). Read-only: using the link then runs in that row's org scope.
ALTER TABLE "account_link" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "account_link" FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON "account_link"
  USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
CREATE POLICY link_by_token_hash ON "account_link" FOR SELECT
  USING ("tokenHash" = NULLIF(current_setting('app.link_token_hash', true), ''));

-- Links are revoked or used, never deleted (they are part of the access record).
GRANT SELECT, INSERT, UPDATE ON "account_link" TO aba_app;
REVOKE DELETE, TRUNCATE ON "account_link" FROM aba_app;

-- An invite being accepted by an existing account: the membership is created only once that
-- sign-in has passed the authenticator step (the hash of the invite token, never the token).
ALTER TABLE "auth_session" ADD COLUMN "pendingInviteHash" TEXT;

-- Admin-chosen temporary passwords are gone (invite links replace them). Any account still on one
-- loses it: the person gets a recovery link from their practice instead.
-- Their sign-ins end too: a session opened with the temporary password (by whoever saw it) must not
-- go on to enroll an authenticator and become a full session. Any authenticator set up under the
-- temporary password goes as well; they set both again from the recovery link.
DELETE FROM "auth_session" WHERE "userId" IN (SELECT "id" FROM "user" WHERE "mustChangePassword");
UPDATE "user"
   SET "passwordHash" = '!unset', "totpSecret" = NULL, "mfaEnabled" = false, "lastTotpStep" = NULL
 WHERE "mustChangePassword";
ALTER TABLE "user" DROP COLUMN "mustChangePassword";

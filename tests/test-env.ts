// Tests always run against the separate aba_test database.
export const config = {
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://aba_app:aba_app_dev@localhost:5432/aba_test",
  DIRECT_DATABASE_URL:
    process.env.TEST_DIRECT_DATABASE_URL ?? "postgresql://aba_owner:aba_owner_dev@localhost:5432/aba_test",
  LLM_PROVIDER: "mock",
  LLM_MODEL: "mock-model",
  SESSION_SECRET: "test-secret-not-for-production",
  // The tests' fixed "today" (tests/helpers/synthetic-eval.ts AS_OF): the seed must use the same
  // date, or seeded records drift into the future as the real calendar moves on.
  SEED_AS_OF: "2026-10-29",
  // ...and the app's own "today" (src/lib/server/as-of.ts), for code that does not take a date.
  APP_AS_OF: "2026-10-29",
};

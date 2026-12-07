import { z } from "zod";

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  LLM_PROVIDER: z.enum(["anthropic", "bedrock", "mock"]).default("mock"),
  /** Unset: claude-opus-5-5 (direct API) or anthropic.claude-opus-5-5 (Bedrock). */
  LLM_MODEL: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  /** Region of the Bedrock endpoint; BEDROCK_REGION wins over AWS_REGION. Required for LLM_PROVIDER=bedrock. */
  BEDROCK_REGION: z.string().optional(),
  AWS_REGION: z.string().optional(),
  /**
   * Read only to refuse them in production: Bedrock credentials come from the task's IAM role
   * (default AWS credential chain), never from static keys or a bearer token in the environment.
   */
  AWS_BEARER_TOKEN_BEDROCK: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SESSION_TOKEN: z.string().optional(),
  AWS_PROFILE: z.string().optional(),
  /**
   * Read only to refuse it in production. The Bedrock SDK would send every request (payload and
   * signed Authorization header) to this host instead of the AWS endpoint; BedrockProvider passes
   * the endpoint explicitly, so it is ignored, and production refuses it being set at all.
   */
  ANTHROPIC_BEDROCK_MANTLE_BASE_URL: z.string().optional(),
  SESSION_SECRET: z.string().min(8).default("change-me-local-dev-only"),
  /** Absolute session lifetime. HIPAA_DEPLOYMENT.md: 12 hours or less. */
  SESSION_HOURS: z.coerce.number().positive().max(12).default(12),
  /** Signed out after this long without activity (see src/lib/auth/idle.ts for what counts). */
  SESSION_IDLE_MINUTES: z.coerce.number().positive().max(30).default(30),
  /** Consecutive failed sign-in attempts (password or authenticator code) before the account locks. */
  AUTH_MAX_FAILED_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(5),
  AUTH_LOCKOUT_MINUTES: z.coerce
    .number()
    .positive()
    .max(24 * 60)
    .default(15),
  /** Sign-in requests allowed per client IP per window (token bucket). */
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(20),
  AUTH_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(1).default(300),
  /**
   * Reverse proxies in front of the app that append to X-Forwarded-For (Railway edge, an ALB: 1;
   * CloudFront + ALB: 2). Without a proxy, Next.js itself fills the header with the socket address,
   * so 1 is also right locally. 0 ignores the header: every client shares one rate-limit bucket.
   */
  TRUSTED_PROXY_COUNT: z.coerce.number().int().min(0).max(10).default(1),
  /**
   * Where this instance runs. "production" marks a deployment that may hold PHI (AWS, under a BAA):
   * it refuses demo mode, sample-file imports, and a database connection without verified TLS.
   */
  DEPLOYMENT: z.enum(["local", "demo", "production"]).default("local"),
  /**
   * The app's public address (https://app.example.com), used in emailed invite and recovery links.
   * Required in production, so a link is never built from a request's Host header. Elsewhere the
   * request's own origin is used when it is not set.
   */
  APP_URL: z.string().url().optional(),
  /** How long an invite link works (single use). */
  INVITE_LINK_HOURS: z.coerce
    .number()
    .positive()
    .max(14 * 24)
    .default(72),
  /** How long an account-recovery link works (single use). */
  RECOVERY_LINK_HOURS: z.coerce.number().positive().max(72).default(24),
  /**
   * What "Upgrade to Organization" does on a Solo practice: "self_serve" changes the plan at once
   * (local and the demo, no payment yet), "contact" shows "contact us" (production, until billing
   * exists). Unset: contact in production, self_serve elsewhere (src/lib/services/practice-plan.ts).
   */
  PLAN_UPGRADE: z.enum(["self_serve", "contact"]).optional(),
  DEMO_MODE: z.string().optional(),
  NODE_ENV: z.string().optional(),
});

/** Placeholder secrets that ship in the repo (.env.example, scripts) and must never run in production. */
const PLACEHOLDER_SECRET = /change-me|not-for-production/i;

/**
 * Prisma 6 (Rust engine) reads sslmode only as disable | prefer | require; anything else, including
 * verify-full, silently becomes prefer. Certificate checks need sslaccept=strict and an sslcert CA.
 */
export function databaseTlsProblem(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "DATABASE_URL is not a URL";
  }
  const q = u.searchParams;
  if (q.get("sslmode") !== "require") return "DATABASE_URL must set sslmode=require";
  if (q.get("sslaccept") !== "strict")
    return "DATABASE_URL must set sslaccept=strict (verify the server certificate)";
  if (!q.get("sslcert")) return "DATABASE_URL must set sslcert to the database CA bundle";
  return null;
}

/** Startup checks: the problems that make this configuration unsafe, as plain sentences (no values). */
export function configProblems(e: z.infer<typeof EnvSchema>): string[] {
  const problems: string[] = [];
  if (e.NODE_ENV === "production" || e.DEPLOYMENT === "production") {
    if (e.SESSION_SECRET.length < 32 || PLACEHOLDER_SECRET.test(e.SESSION_SECRET))
      problems.push("SESSION_SECRET must be a random value of at least 32 characters, not the placeholder");
  }
  if (e.DEPLOYMENT === "production") {
    if (e.DEMO_MODE === "true") problems.push("DEMO_MODE cannot be on in a production deployment");
    // Only Bedrock (under the BAA) in production: never the direct API, and never the mock, whose
    // canned drafts must not land in a real treatment plan.
    if (e.LLM_PROVIDER !== "bedrock")
      problems.push(
        "A production deployment sends AI calls through Bedrock under the BAA: set LLM_PROVIDER=bedrock (not the direct API or the mock)",
      );
    if (
      e.AWS_BEARER_TOKEN_BEDROCK ||
      e.AWS_SECRET_ACCESS_KEY ||
      e.AWS_ACCESS_KEY_ID ||
      e.AWS_SESSION_TOKEN ||
      e.AWS_PROFILE
    )
      problems.push(
        "AWS credentials must come from the task's IAM role, not AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_SESSION_TOKEN, AWS_PROFILE or AWS_BEARER_TOKEN_BEDROCK in the environment",
      );
    if (e.ANTHROPIC_BEDROCK_MANTLE_BASE_URL)
      problems.push(
        "ANTHROPIC_BEDROCK_MANTLE_BASE_URL must not be set in production: AI calls go only to the AWS Bedrock endpoint",
      );
    if (!e.APP_URL?.startsWith("https://"))
      problems.push("APP_URL must be set to the app's https address (invite and recovery links use it)");
    const tls = databaseTlsProblem(e.DATABASE_URL);
    if (tls) problems.push(tls);
  }
  if (e.LLM_PROVIDER === "bedrock" && !bedrockRegion(e))
    problems.push("LLM_PROVIDER=bedrock needs BEDROCK_REGION or AWS_REGION");
  return problems;
}

/** The Bedrock endpoint's region: BEDROCK_REGION, else AWS_REGION. */
export function bedrockRegion(e: { BEDROCK_REGION?: string; AWS_REGION?: string }): string | undefined {
  return e.BEDROCK_REGION?.trim() || e.AWS_REGION?.trim() || undefined;
}

export type Env = z.infer<typeof EnvSchema>;

/** Parsed lazily so tests can set process.env before first use. */
export function env(): Env {
  const e = EnvSchema.parse(process.env);
  const problems = configProblems(e);
  if (problems.length) throw new Error(`Unsafe configuration: ${problems.join("; ")}.`);
  return e;
}

/** Bundled synthetic sample files can be imported anywhere but a production (PHI) deployment. */
export function sampleFilesAllowed(): boolean {
  return process.env.DEMO_MODE === "true" || (process.env.DEPLOYMENT ?? "local") !== "production";
}

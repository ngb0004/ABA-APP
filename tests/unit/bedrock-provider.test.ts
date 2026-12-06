import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ctorCalls: unknown[] = [];
const createCalls: Record<string, unknown>[] = [];
let nextResponse: Record<string, unknown> = {};

vi.mock("@anthropic-ai/bedrock-sdk", () => ({
  AnthropicBedrockMantle: class {
    messages = {
      create: async (body: Record<string, unknown>) => {
        createCalls.push(body);
        return nextResponse;
      },
    };
    constructor(opts: unknown) {
      ctorCalls.push(opts);
    }
  },
}));

const { BedrockProvider, BedrockStopError, bedrockModelId, BEDROCK_DEFAULT_MODEL } =
  await import("@/lib/ai/bedrock");
const { configProblems } = await import("@/lib/env");

const ok = (text: string) => ({
  model: "anthropic.claude-opus-5-5",
  stop_reason: "end_turn",
  content: [
    { type: "thinking", thinking: "" },
    { type: "text", text },
  ],
});

beforeEach(() => {
  ctorCalls.length = 0;
  createCalls.length = 0;
  nextResponse = ok("Draft for [Client].");
});

describe("BedrockProvider", () => {
  it("builds the Mantle client with the region and no API key (IAM role credentials only)", () => {
    const p = new BedrockProvider(undefined, { region: "us-east-1" });
    expect(ctorCalls).toEqual([
      { awsRegion: "us-east-1", baseURL: "https://bedrock-mantle.us-east-1.api.aws/anthropic", apiKey: null },
    ]);
    expect(p.name).toBe("bedrock");
    expect(p.model).toBe(BEDROCK_DEFAULT_MODEL);
    expect(BEDROCK_DEFAULT_MODEL).toBe("anthropic.claude-opus-5-5");
  });

  it("always targets the AWS endpoint: the SDK's base-URL override and odd region values are ignored or refused", () => {
    process.env.ANTHROPIC_BEDROCK_MANTLE_BASE_URL = "https://proxy.example.test/anthropic";
    try {
      new BedrockProvider(undefined, { region: "us-gov-west-1" });
      expect(ctorCalls.at(-1)).toMatchObject({
        baseURL: "https://bedrock-mantle.us-gov-west-1.api.aws/anthropic",
      });
    } finally {
      delete process.env.ANTHROPIC_BEDROCK_MANTLE_BASE_URL;
    }
    for (const region of ["example.test/x#", "us-east-1.evil.test", "US-EAST-1"])
      expect(() => new BedrockProvider(undefined, { region })).toThrow(/region name/);
  });

  it("requires a region", () => {
    expect(() => new BedrockProvider(undefined, { region: undefined })).toThrow(/REGION/);
    expect(() => new BedrockProvider(undefined, { region: "  " })).toThrow(/REGION/);
    expect(ctorCalls).toHaveLength(0);
  });

  it("uses Bedrock model ids with the anthropic. prefix; LLM_MODEL overrides the default", () => {
    expect(bedrockModelId(undefined)).toBe("anthropic.claude-opus-5-5");
    expect(bedrockModelId("")).toBe("anthropic.claude-opus-5-5");
    expect(bedrockModelId("claude-sonnet-5-5")).toBe("anthropic.claude-sonnet-5-5");
    expect(bedrockModelId("anthropic.claude-opus-5-5")).toBe("anthropic.claude-opus-5-5");
    expect(bedrockModelId("us.anthropic.claude-opus-5-5")).toBe("us.anthropic.claude-opus-5-5");
    expect(new BedrockProvider("claude-sonnet-5-5", { region: "us-west-2" }).model).toBe(
      "anthropic.claude-sonnet-5-5",
    );
  });

  it("sends the same settings as the direct provider and none the model rejects", async () => {
    const p = new BedrockProvider(undefined, { region: "us-east-1" });
    const res = await p.complete({ system: "sys", user: '{"task":"x"}' });
    expect(res).toEqual({ text: "Draft for [Client].", model: "anthropic.claude-opus-5-5" });
    expect(createCalls).toHaveLength(1);
    const body = createCalls[0]!;
    expect(body).toEqual({
      model: "anthropic.claude-opus-5-5",
      max_tokens: 16000,
      system: "sys",
      messages: [{ role: "user", content: '{"task":"x"}' }],
      output_config: { effort: "medium" },
    });
    for (const forbidden of ["temperature", "top_p", "top_k", "thinking", "betas", "fallbacks"])
      expect(body).not.toHaveProperty(forbidden);
    expect(JSON.stringify(body)).not.toMatch(/budget_tokens|disabled/);
  });

  it("treats a refusal as a failed call, never as text", async () => {
    nextResponse = {
      model: "anthropic.claude-opus-5-5",
      stop_reason: "refusal",
      stop_details: { type: "refusal", category: null, explanation: null },
      content: [{ type: "text", text: "partial words" }],
    };
    const p = new BedrockProvider(undefined, { region: "us-east-1" });
    const err = await p.complete({ system: "s", user: "u" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BedrockStopError);
    expect((err as InstanceType<typeof BedrockStopError>).stopReason).toBe("refusal");
    expect(String(err)).not.toMatch(/partial words/);
  });

  it("treats a cut-off answer as a failed call", async () => {
    nextResponse = { ...ok("half a sente"), stop_reason: "max_tokens" };
    const p = new BedrockProvider(undefined, { region: "us-east-1" });
    await expect(p.complete({ system: "s", user: "u" })).rejects.toThrow(/cut off/);
  });
});

describe("Bedrock configuration", () => {
  const STRONG = "a".repeat(16) + "b".repeat(16) + "c";
  const prod = {
    DATABASE_URL:
      "postgresql://aba_app:x@db.internal:5432/aba?sslmode=require&sslaccept=strict&sslcert=/etc/ssl/rds.pem",
    LLM_PROVIDER: "bedrock" as const,
    SESSION_SECRET: STRONG,
    SESSION_HOURS: 12,
    SESSION_IDLE_MINUTES: 30,
    AUTH_MAX_FAILED_ATTEMPTS: 5,
    AUTH_LOCKOUT_MINUTES: 15,
    AUTH_RATE_LIMIT_MAX: 20,
    AUTH_RATE_LIMIT_WINDOW_SECONDS: 300,
    TRUSTED_PROXY_COUNT: 1,
    DEPLOYMENT: "production" as const,
    APP_URL: "https://app.example.test",
    INVITE_LINK_HOURS: 72,
    RECOVERY_LINK_HOURS: 24,
  };

  it("a production deployment on Bedrock starts without any API key", () => {
    expect(configProblems({ ...prod, AWS_REGION: "us-east-1" })).toEqual([]);
    expect(configProblems({ ...prod, BEDROCK_REGION: "us-east-1" })).toEqual([]);
  });

  it("refuses Bedrock without a region", () => {
    expect(configProblems(prod).join(" ")).toMatch(/BEDROCK_REGION or AWS_REGION/);
    expect(configProblems({ ...prod, DEPLOYMENT: "local" as const }).join(" ")).toMatch(/REGION/);
  });

  it("refuses static AWS keys or a Bedrock bearer token in a production environment", () => {
    const withRegion = { ...prod, AWS_REGION: "us-east-1" };
    expect(configProblems({ ...withRegion, AWS_SECRET_ACCESS_KEY: "x" }).join(" ")).toMatch(/IAM role/);
    expect(configProblems({ ...withRegion, AWS_BEARER_TOKEN_BEDROCK: "x" }).join(" ")).toMatch(/IAM role/);
    for (const k of ["AWS_ACCESS_KEY_ID", "AWS_SESSION_TOKEN", "AWS_PROFILE"])
      expect(configProblems({ ...withRegion, [k]: "x" }).join(" ")).toMatch(/IAM role/);
  });

  it("refuses a Bedrock base-URL override in production", () => {
    const withRegion = { ...prod, AWS_REGION: "us-east-1" };
    expect(
      configProblems({ ...withRegion, ANTHROPIC_BEDROCK_MANTLE_BASE_URL: "https://proxy.example.test" }).join(
        " ",
      ),
    ).toMatch(/ANTHROPIC_BEDROCK_MANTLE_BASE_URL/);
  });

  it("refuses the mock (or no provider set) in production", () => {
    expect(configProblems({ ...prod, LLM_PROVIDER: "mock" as const }).join(" ")).toMatch(
      /LLM_PROVIDER=bedrock/,
    );
    expect(configProblems({ ...prod, LLM_PROVIDER: "mock" as const, DEPLOYMENT: "demo" as const })).toEqual(
      [],
    );
  });
});

describe("the single AI module", () => {
  const ROOT = path.resolve(__dirname, "../..");
  const AI_DIR = path.join(ROOT, "src/lib/ai");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = path.join(dir, f);
      if (statSync(p).isDirectory()) return f === "node_modules" ? [] : files(p);
      return /\.(ts|tsx|mts|js|mjs)$/.test(f) ? [p] : [];
    });

  it("is the only code that imports a model provider or a model SDK", () => {
    const offenders: string[] = [];
    const providerImport =
      /from\s+["'](?:@anthropic-ai\/[^"']+|[^"']*\/ai\/(?:anthropic|bedrock|mock)|\.\/(?:anthropic|bedrock))["']|import\(\s*["'](?:@anthropic-ai\/[^"']+|[^"']*\/ai\/(?:anthropic|bedrock))["']/;
    for (const dir of ["src", "scripts", "seed", "e2e"]) {
      const abs = path.join(ROOT, dir);
      for (const f of files(abs)) {
        if (f.startsWith(AI_DIR + path.sep)) continue;
        if (providerImport.test(readFileSync(f, "utf8"))) offenders.push(path.relative(ROOT, f));
      }
    }
    expect(offenders).toEqual([]);
  });
});

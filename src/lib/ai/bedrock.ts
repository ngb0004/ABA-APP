import { AnthropicBedrockMantle } from "@anthropic-ai/bedrock-sdk";
import type { LlmProvider, LlmRequest, LlmResponse } from "./provider";

/** The Bedrock model used when LLM_MODEL is not set. Bedrock model IDs carry an "anthropic." prefix. */
export const BEDROCK_DEFAULT_MODEL = "anthropic.claude-opus-5-5";

/** A first-party model name ("claude-opus-5-5") becomes its Bedrock ID; a prefixed ID is kept. */
export function bedrockModelId(model: string | undefined): string {
  const m = model?.trim();
  if (!m) return BEDROCK_DEFAULT_MODEL;
  return /(^|\.)anthropic\./.test(m) ? m : `anthropic.${m}`;
}

/** An AWS region name (us-east-1, us-gov-west-1); anything else could point the endpoint elsewhere. */
const AWS_REGION_NAME = /^[a-z]{2}(-[a-z]+)+-\d{1,2}$/;

/**
 * The AWS Bedrock Mantle endpoint for a region. Always passed to the client explicitly, so an
 * ANTHROPIC_BEDROCK_MANTLE_BASE_URL in the environment can never redirect calls to another host.
 */
export function bedrockMantleBaseUrl(region: string): string {
  if (!AWS_REGION_NAME.test(region))
    throw new Error("BEDROCK_REGION or AWS_REGION is not an AWS region name");
  return `https://bedrock-mantle.${region}.api.aws/anthropic`;
}

/** The subset of the Mantle client this provider uses (tests pass a fake). */
export type BedrockMessagesClient = Pick<AnthropicBedrockMantle, "messages">;

export type BedrockProviderOptions = {
  /** AWS region of the Bedrock endpoint (BEDROCK_REGION, else AWS_REGION). Required. */
  region: string | undefined;
  /** Injected client, for tests. */
  client?: BedrockMessagesClient;
};

/** A refusal or cut-off answer is a failure of the call, never text to show or store. */
export class BedrockStopError extends Error {
  name = "BedrockStopError";
  constructor(
    message: string,
    public stopReason: "refusal" | "max_tokens",
  ) {
    super(message);
  }
}

/**
 * Claude on Amazon Bedrock (the Mantle Messages endpoint), for deployments that hold PHI under the
 * AWS BAA. Credentials come only from the default AWS credential chain (the ECS task's IAM role in
 * production): no API key is passed, and the Bedrock bearer-token environment variable is ignored.
 *
 * This class only sends a payload that src/lib/ai/index.ts has already pseudonymized, filtered
 * and checked; nothing else may import it (tests/unit/ai-imports.test.ts).
 *
 * Request settings match AnthropicProvider: same max_tokens and effort, no sampling parameters, no
 * thinking budget (thinking is adaptive by default). Server-side refusal fallbacks are not offered
 * on Bedrock, so a refusal is an error the BCBA sees, like a numeric-firewall rejection.
 */
export class BedrockProvider implements LlmProvider {
  readonly name = "bedrock";
  readonly model: string;
  private client: BedrockMessagesClient;

  constructor(model: string | undefined, opts: BedrockProviderOptions) {
    const region = opts.region?.trim();
    if (!region) throw new Error("BedrockProvider needs BEDROCK_REGION or AWS_REGION");
    const baseURL = bedrockMantleBaseUrl(region);
    this.model = bedrockModelId(model);
    // apiKey: null skips AWS_BEARER_TOKEN_BEDROCK, so requests are SigV4-signed with the role's
    // credentials; baseURL is explicit, so the SDK's base-URL environment override is ignored.
    this.client = opts.client ?? new AnthropicBedrockMantle({ awsRegion: region, baseURL, apiKey: null });
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: req.maxTokens ?? 16000,
      system: req.system,
      messages: [{ role: "user", content: req.user }],
      output_config: { effort: "medium" },
    });
    if (response.stop_reason === "refusal")
      throw new BedrockStopError("The model declined this request", "refusal");
    if (response.stop_reason === "max_tokens")
      throw new BedrockStopError("The model response was cut off", "max_tokens");
    const text = response.content
      .filter((b) => b.type === "text")
      .map((b) => (b as { text: string }).text)
      .join("");
    return { text, model: response.model };
  }
}

import { afterEach, describe, expect, it } from "vitest";
import { LinkTokenSchema, linkTokenHash, linkUrl, newLinkToken } from "@/lib/auth/links";

afterEach(() => {
  process.env.SESSION_SECRET = "test-secret-not-for-production";
});

describe("link tokens", () => {
  it("are 32 random bytes, base64url", () => {
    const a = newLinkToken();
    const b = newLinkToken();
    expect(a).not.toBe(b);
    expect(LinkTokenSchema.safeParse(a).success).toBe(true);
    expect(Buffer.from(a, "base64url")).toHaveLength(32);
  });

  it("are stored as a SHA-256 HMAC peppered with the server secret", () => {
    const t = newLinkToken();
    const h = linkTokenHash(t);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(linkTokenHash(t)).toBe(h);
    process.env.SESSION_SECRET = "another-secret-for-this-test-only";
    expect(linkTokenHash(t)).not.toBe(h);
  });

  it("make invite and recovery addresses", () => {
    expect(linkUrl("https://app.example.test/", "invite", "tok")).toBe("https://app.example.test/invite/tok");
    expect(linkUrl("https://app.example.test", "recovery", "tok")).toBe(
      "https://app.example.test/recover/tok",
    );
  });

  it("reject anything that is not a token", () => {
    for (const bad of ["", "short", "A".repeat(44), "A".repeat(42) + "=", "../" + "A".repeat(40)])
      expect(LinkTokenSchema.safeParse(bad).success).toBe(false);
  });
});

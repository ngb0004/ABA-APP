import { afterEach, describe, expect, it } from "vitest";
import { POST as startRoute } from "@/app/api/links/start/route";
import { LINK_INVALID_MESSAGE } from "@/lib/auth/links";
import { InMemoryTokenBucket, setAuthRateLimiter } from "@/lib/auth/rate-limit";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { addMember, revokeInvite } from "@/lib/services/members";
import { ctxAs } from "../helpers/ctx";
import { deleteAccount, ORIGIN, tokenOf } from "../helpers/members";

const bcba = ctxAs("BCBA");

const post = (ip: string, body: unknown) =>
  startRoute(
    new Request("http://localhost/api/links/start", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify(body),
    }),
  );

afterEach(() => setAuthRateLimiter(undefined));

describe("link endpoints", () => {
  it("answer every unusable link the same way, and are rate-limited per IP like sign-in", async () => {
    setAuthRateLimiter(new InMemoryTokenBucket(3, 300_000));
    const bad = { kind: "invite", token: "A".repeat(43), password: "whatever-password-1" };
    for (let i = 0; i < 3; i++) {
      const r = await post("198.51.100.20", bad);
      expect(r.status).toBe(410);
      expect((await r.json()).error).toBe(LINK_INVALID_MESSAGE);
    }
    const limited = await post("198.51.100.20", bad);
    expect(limited.status).toBe(429);
    expect((await post("198.51.100.21", bad)).status).toBe(410);
  });

  it("a good link sets the pre-MFA session cookie and gives its rate-limit token back", async () => {
    setAuthRateLimiter(new InMemoryTokenBucket(1, 300_000));
    const email = "route.invite@sample-practice.test";
    await deleteAccount(email);
    const inv = await addMember(bcba, { email, name: "Route Invite", role: "RBT" }, ORIGIN);
    const res = await post("198.51.100.30", {
      kind: "invite",
      token: tokenOf(inv.link),
      password: "route-invite-password-1",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ mfaRequired: true, mfaEnrolled: false });
    expect(res.headers.get("set-cookie")).toContain(`${SESSION_COOKIE}=`);
    // The token came back, so the same address can still try.
    expect(
      (await post("198.51.100.30", { kind: "invite", token: "B".repeat(43), password: "x" })).status,
    ).toBe(410);
    expect(
      (await post("198.51.100.30", { kind: "invite", token: "B".repeat(43), password: "x" })).status,
    ).toBe(429);
    await revokeInvite(bcba, inv.id);
    await deleteAccount(email);
  });

  it("rejects requests from another origin", async () => {
    const r = await startRoute(
      new Request("http://localhost/api/links/start", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://evil.example", host: "localhost" },
        body: JSON.stringify({ kind: "invite", token: "A".repeat(43), password: "x" }),
      }),
    );
    expect(r.status).toBe(403);
  });
});

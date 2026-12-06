import { NextResponse } from "next/server";
import { z } from "zod";
import { startFromLink } from "@/lib/auth/link-signin";
import { assertAuthRateLimit, refundAuthRateLimit } from "@/lib/auth/rate-limit";
import { SESSION_COOKIE, sessionCookieOptions, SIGN_IN_FAILED_MESSAGE } from "@/lib/auth/session";
import { assertSameOrigin, errorResponse } from "@/lib/server/api";

const Body = z.object({
  kind: z.enum(["invite", "recovery"]),
  token: z.string().max(100),
  password: z.string().min(1).max(400),
});

/**
 * First step from an invite or recovery link (no session yet): choose a password, or for an invite
 * to an existing account, give that account's password. Rate-limited like sign-in.
 */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    await assertAuthRateLimit(req, "link_start");
    const { kind, token, password } = Body.parse(await req.json());
    const r = await startFromLink(token, kind, password);
    if (!r) return NextResponse.json({ error: SIGN_IN_FAILED_MESSAGE }, { status: 401 });
    refundAuthRateLimit(req);
    const res = NextResponse.json({ mfaRequired: true, mfaEnrolled: r.mfaEnabled });
    res.cookies.set(SESSION_COOKIE, r.token, sessionCookieOptions());
    return res;
  } catch (e) {
    return errorResponse(e);
  }
}

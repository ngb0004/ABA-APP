import { linkOrigin } from "@/lib/auth/links";
import { api, readJson } from "@/lib/server/api";
import { resetMemberSignIn } from "@/lib/services/members";

const Any = { parse: (x: unknown) => x };

/** "Reset sign-in…": the BCBA's own code (step-up) in the body, validated by the service. */
export const POST = api<{ id: string }>(async (req, ctx, { id }) =>
  resetMemberSignIn(ctx, id, await readJson(req, Any), linkOrigin(req)),
);

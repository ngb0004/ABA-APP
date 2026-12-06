import { linkOrigin } from "@/lib/auth/links";
import { api, readJson } from "@/lib/server/api";
import { addMember } from "@/lib/services/members";

const Any = { parse: (x: unknown) => x };

/** Invites a member (validated by NewMemberSchema in the service). */
export const POST = api(async (req, ctx) => addMember(ctx, await readJson(req, Any), linkOrigin(req)));

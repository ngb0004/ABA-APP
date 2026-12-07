import { api, readJson } from "@/lib/server/api";
import { removeMember } from "@/lib/services/members";

const Any = { parse: (x: unknown) => x };

/** Removes a member, reassigning each of their clients as chosen ({ reassign: { clientId: membershipId | null } }). */
export const POST = api<{ id: string }>(async (req, ctx, { id }) =>
  removeMember(ctx, id, await readJson(req, Any)),
);

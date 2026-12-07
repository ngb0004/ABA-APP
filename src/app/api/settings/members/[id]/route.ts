import { api, readJson } from "@/lib/server/api";
import { changeMemberRole, removeMember, setMemberAdmin } from "@/lib/services/members";

const Any = { parse: (x: unknown) => x };

/** Change a member's role ({ role }) or their admin add-on ({ isAdmin }). */
export const PATCH = api<{ id: string }>(async (req, ctx, { id }) => {
  const body = ((await readJson(req, Any)) ?? {}) as { role?: unknown; isAdmin?: unknown };
  if (body.isAdmin !== undefined) return setMemberAdmin(ctx, id, body.isAdmin);
  return changeMemberRole(ctx, id, body.role);
});
/** Remove without reassigning anyone (their clients are left for later). See ./remove for the dialog's version. */
export const DELETE = api<{ id: string }>(async (_req, ctx, { id }) => removeMember(ctx, id));

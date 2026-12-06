import { api } from "@/lib/server/api";
import { revokeInvite } from "@/lib/services/members";

export const DELETE = api<{ id: string }>(async (_req, ctx, { id }) => revokeInvite(ctx, id));

import { api } from "@/lib/server/api";
import { unlockMember } from "@/lib/services/members";

export const POST = api<{ id: string }>(async (_req, ctx, { id }) => unlockMember(ctx, id));

import { linkOrigin } from "@/lib/auth/links";
import { api } from "@/lib/server/api";
import { resendInvite } from "@/lib/services/members";

export const POST = api<{ id: string }>(async (req, ctx, { id }) => resendInvite(ctx, id, linkOrigin(req)));

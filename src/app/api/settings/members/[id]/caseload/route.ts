import { api } from "@/lib/server/api";
import { memberCaseload } from "@/lib/services/members";

/** The member's assigned clients and who could take each over (the removal dialog). Admins only. */
export const GET = api<{ id: string }>(async (_req, ctx, { id }) => memberCaseload(ctx, id));

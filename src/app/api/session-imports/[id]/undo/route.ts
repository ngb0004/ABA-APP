import { api } from "@/lib/server/api";
import { undoSessionImport } from "@/lib/services/session-imports";

export const POST = api<{ id: string }>(async (_req, ctx, { id }) => undoSessionImport(ctx, id));

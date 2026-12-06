import { api } from "@/lib/server/api";
import { unassignStaff } from "@/lib/services/assignments";

export const DELETE = api<{ id: string; rowId: string }>(async (_req, ctx, { id, rowId }) =>
  unassignStaff(ctx, id, rowId),
);

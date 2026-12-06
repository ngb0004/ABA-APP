import { api, readJson } from "@/lib/server/api";
import { AssignInput, assignStaff } from "@/lib/services/assignments";

export const POST = api<{ id: string }>(async (req, ctx, { id }) =>
  assignStaff(ctx, id, await readJson(req, AssignInput)),
);

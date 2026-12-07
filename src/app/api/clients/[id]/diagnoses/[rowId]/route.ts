import { api, readJson } from "@/lib/server/api";
import { practiceAsOf } from "@/lib/server/as-of";
import { deleteDiagnosis, saveDiagnosis } from "@/lib/services/records";

const Any = { parse: (x: unknown) => x };

export const PUT = api<{ id: string; rowId: string }>(async (req, ctx, { id, rowId }) =>
  saveDiagnosis(ctx, id, rowId, await readJson(req, Any), await practiceAsOf(ctx)),
);
export const DELETE = api<{ id: string; rowId: string }>(async (_req, ctx, { id, rowId }) =>
  deleteDiagnosis(ctx, id, rowId),
);

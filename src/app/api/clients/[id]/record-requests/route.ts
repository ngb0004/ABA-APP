import { api, readJson } from "@/lib/server/api";
import { practiceAsOf } from "@/lib/server/as-of";
import { createRecordRequest, RecordRequestInput } from "@/lib/services/record-export";

/** Log a family's request for a copy of the record (BCBA only). */
export const POST = api<{ id: string }>(async (req, ctx, { id }) => {
  const r = await createRecordRequest(
    ctx,
    id,
    await readJson(req, RecordRequestInput),
    await practiceAsOf(ctx),
  );
  return { id: r.id };
});

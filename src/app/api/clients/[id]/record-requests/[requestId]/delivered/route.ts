import { api, readJson } from "@/lib/server/api";
import { practiceAsOf } from "@/lib/server/as-of";
import { markRecordRequestDelivered, RecordDeliveredInput } from "@/lib/services/record-export";

export const POST = api<{ id: string; requestId: string }>(async (req, ctx, { id, requestId }) => {
  await markRecordRequestDelivered(
    ctx,
    id,
    requestId,
    await readJson(req, RecordDeliveredInput),
    await practiceAsOf(ctx),
  );
  return { ok: true };
});

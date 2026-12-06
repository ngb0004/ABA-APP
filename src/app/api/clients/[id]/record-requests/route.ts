import { api, readJson } from "@/lib/server/api";
import { asOfToday } from "@/lib/server/as-of";
import { createRecordRequest, RecordRequestInput } from "@/lib/services/record-export";

/** Log a family's request for a copy of the record (BCBA only). */
export const POST = api<{ id: string }>(async (req, ctx, { id }) => {
  const r = await createRecordRequest(ctx, id, await readJson(req, RecordRequestInput), asOfToday());
  return { id: r.id };
});

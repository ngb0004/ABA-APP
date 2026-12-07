import { api, readJson } from "@/lib/server/api";
import { practiceAsOf } from "@/lib/server/as-of";
import { produceRecordExport, RecordExportInput } from "@/lib/services/record-export";

/** Produce the client record export (BCBA only); download it with GET …/record-exports/<id>. */
export const POST = api<{ id: string }>(async (req, ctx, { id }) => {
  const out = await produceRecordExport(
    ctx,
    id,
    await readJson(req, RecordExportInput),
    await practiceAsOf(ctx),
  );
  return { id: out.id, sha256: out.sha256 };
});

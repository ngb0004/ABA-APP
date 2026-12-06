import { api } from "@/lib/server/api";
import { downloadRecordExport } from "@/lib/services/record-export";

export const GET = api<{ id: string; exportId: string }>(async (_req, ctx, { id, exportId }) => {
  const zip = await downloadRecordExport(ctx, id, exportId);
  return new Response(new Uint8Array(zip), {
    headers: {
      "content-type": "application/zip",
      // A neutral name: no client information in the file name.
      "content-disposition": `attachment; filename="client-record-${exportId.slice(0, 8)}.zip"`,
      "cache-control": "no-store",
    },
  });
});

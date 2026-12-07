import { sampleFile } from "@/lib/demo";
import { requirePermission } from "@/lib/permissions";
import { api } from "@/lib/server/api";

export const runtime = "nodejs";

/** A bundled fictional session export, for "Try a sample file" (404 on a production deployment). */
export const GET = api<{ name: string }>(async (_req, ctx, { name }) => {
  requirePermission(ctx.role, "session:import");
  const data = sampleFile("sessions", name);
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": name.endsWith(".csv")
        ? "text/csv"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "cache-control": "no-store",
    },
  });
});

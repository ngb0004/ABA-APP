import type { Role } from "@prisma/client";
import { clientTabs } from "@/lib/client-tabs";
import { ClientTabsNav } from "./client-tabs-nav";

/**
 * The tabs at the top of every page about one client (overview, intake, assessments, goals,
 * treatment plan, records, payor requirements), filtered to what the role may open.
 */
export function ClientTabs({ role, clientId }: { role: Role | null | undefined; clientId: string }) {
  return <ClientTabsNav tabs={clientTabs(role, clientId)} />;
}

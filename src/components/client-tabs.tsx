import { clientTabs } from "@/lib/client-tabs";
import type { Who } from "@/lib/permissions";
import { ClientTabsNav } from "./client-tabs-nav";

/**
 * The tabs at the top of every page about one client (overview, intake, assessments, goals,
 * treatment plan, records, payor requirements), filtered to what the role may open.
 */
export function ClientTabs({ who, clientId }: { who: Who; clientId: string }) {
  return <ClientTabsNav tabs={clientTabs(who, clientId)} />;
}

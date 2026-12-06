import type { Metadata } from "next";
import { LinkPage } from "@/components/link-page";

export const metadata: Metadata = { title: "Join your practice", referrer: "no-referrer" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  return <LinkPage kind="invite" token={(await params).token} />;
}

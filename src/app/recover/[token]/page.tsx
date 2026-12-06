import type { Metadata } from "next";
import { LinkPage } from "@/components/link-page";

export const metadata: Metadata = { title: "Set up your sign-in", referrer: "no-referrer" };

export default async function RecoverPage({ params }: { params: Promise<{ token: string }> }) {
  return <LinkPage kind="recovery" token={(await params).token} />;
}

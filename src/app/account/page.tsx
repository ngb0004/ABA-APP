import type { Metadata } from "next";
import { CelebrationsToggle } from "@/components/celebrate";
import { requirePageCtx } from "@/lib/server/page-session";
import { showCelebrationsFor } from "@/lib/services/celebrations";

export const metadata: Metadata = { title: "Your preferences" };

/** The signed-in person's own preferences, for every role (practice settings are the BCBA's). */
export default async function AccountPage() {
  const ctx = await requirePageCtx();
  const show = ctx.userId ? await showCelebrationsFor(ctx.userId) : true;
  return (
    <>
      <h1>Your preferences</h1>
      <div className="panel" id="preferences">
        <CelebrationsToggle initial={show} />
      </div>
    </>
  );
}

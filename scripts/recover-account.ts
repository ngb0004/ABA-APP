/**
 * Break-glass account recovery, run by a Yoma operator with database access (the app connection,
 * DATABASE_URL; row-level security applies):
 *   pnpm recover:account --email <email> --ticket <support ticket> --reason "<why; how identity was checked>"
 * Use only after checking the person's identity out of band (docs/HIPAA_DEPLOYMENT.md section 8).
 * The account's password and authenticator stop working and its sessions end. A single-use recovery
 * link (24 hours) is printed here, once, for you to give to the verified person; it is not logged or
 * stored anywhere else. The practice's other BCBAs are emailed a notice, and the practice's audit log
 * gets recovery:operator with the ticket and reason.
 */
import { userInfo } from "node:os";
import { operatorRecovery, parseRecoverArgs } from "../src/lib/services/recovery";

function origin(): string {
  const configured = process.env.APP_URL;
  if (configured) return configured;
  if (process.env.DEPLOYMENT === "production") throw new Error("APP_URL is not set");
  return `http://localhost:${process.env.PORT ?? 3000}`;
}

async function main() {
  const args = parseRecoverArgs(process.argv.slice(2));
  let operator = "cli";
  try {
    operator = `cli:${userInfo().username}`;
  } catch {
    // No OS user name (some containers): record the CLI alone.
  }
  const r = await operatorRecovery({ ...args, operator }, origin());
  console.log(
    `[recover-account] Sign-in reset. Give this link to the verified person (it works once, until ${r.expiresAt.toISOString()}):`,
  );
  console.log(r.link);
  console.log(`[recover-account] Other BCBAs notified: ${r.notified}.`);
  if (r.notifyFailed)
    console.warn(
      `[recover-account] ${r.notifyFailed} notice(s) could not be emailed: tell those BCBAs another way.`,
    );
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    const issues = (e as { issues?: { message: string }[] })?.issues;
    const msg = Array.isArray(issues)
      ? issues.map((i) => i.message).join("; ")
      : e instanceof Error
        ? e.message
        : String(e);
    const line = (
      msg
        .split("\n")
        .map((l) => l.trim())
        .find(Boolean) ?? "unknown error"
    ).replace(/postgres(ql)?:\/\/\S+/g, "[url]");
    console.error("[recover-account] failed:", line);
    process.exit(1);
  });

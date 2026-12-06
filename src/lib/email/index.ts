import { ConsoleOutbox, DemoOutbox } from "./outbox";
import type { EmailProvider } from "./provider";
import { SesProvider } from "./ses";

export { clearOutbox, ConsoleOutbox, DemoOutbox, outbox } from "./outbox";
export { SesProvider } from "./ses";
export { EmailNotConfiguredError, type EmailKind, type EmailMessage, type EmailProvider } from "./provider";

/** Read from process.env directly (like sampleFilesAllowed) so a test can switch deployments. */
const deployment = () => process.env.DEPLOYMENT ?? "local";

let override: EmailProvider | null = null;

/** Tests: use this provider instead (null restores the normal choice). */
export function setEmailProvider(p: EmailProvider | null) {
  override = p;
}

/** Production always sends through SES; the hosted demo has no email; everything else is local. */
export function emailProvider(): EmailProvider {
  if (deployment() === "production") return new SesProvider();
  if (override) return override;
  if (process.env.DEMO_MODE === "true") return new DemoOutbox();
  return new ConsoleOutbox();
}

/**
 * Whether a newly created invite or recovery link may be shown to the person who created it. Never
 * on a production deployment, whatever the provider says: there the link goes only to the invitee.
 */
export function emailLinkShownToAdmin(provider: EmailProvider = emailProvider()): boolean {
  return deployment() !== "production" && provider.showsLinkToAdmin;
}

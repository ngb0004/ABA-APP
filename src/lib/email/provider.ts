/**
 * Outgoing email. Only account messages (invite links, recovery links, recovery notices) are sent,
 * and they never carry client information.
 *
 * - ConsoleOutbox: local development and tests. Messages go to an in-memory outbox that tests read;
 *   the log line names the kind of message only (never the recipient or the link).
 * - DemoOutbox: the hosted demo, which has no email service. Nothing is sent; the inviting BCBA is
 *   shown the link once instead (with a note that production emails it and never shows it).
 * - SesProvider: production. A stub until AWS SES is set up under the BAA
 *   (docs/HIPAA_DEPLOYMENT.md section 3); until then sending fails and nothing is created.
 */
export type EmailKind = "invite" | "recovery" | "recovery_notice";

export type EmailMessage = {
  kind: EmailKind;
  to: string;
  subject: string;
  text: string;
};

export interface EmailProvider {
  readonly name: "console" | "demo" | "ses";
  /**
   * Whether the person who created a link may be shown it, because this deployment sends no real
   * email. Never true in production (emailLinkShownToAdmin also checks DEPLOYMENT).
   */
  readonly showsLinkToAdmin: boolean;
  send(message: EmailMessage): Promise<void>;
}

export class EmailNotConfiguredError extends Error {
  name = "EmailNotConfiguredError";
  constructor() {
    super("Email is not configured: set up AWS SES under the BAA before sending invite or recovery links");
  }
}

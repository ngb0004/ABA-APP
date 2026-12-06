import { EmailNotConfiguredError, type EmailMessage, type EmailProvider } from "./provider";

/**
 * Production email through AWS SES (a HIPAA-eligible service, under the AWS BAA). Not built yet:
 * docs/HIPAA_DEPLOYMENT.md section 3 lists what it needs (verified sending domain with DKIM, SES out
 * of the sandbox, an IAM role allowed ses:SendEmail from that identity only, TLS required). Until
 * then every send fails, so no invite or recovery link is created that nobody could receive.
 */
export class SesProvider implements EmailProvider {
  readonly name = "ses" as const;
  readonly showsLinkToAdmin = false;
  async send(_m: EmailMessage): Promise<void> {
    void _m;
    throw new EmailNotConfiguredError();
  }
}

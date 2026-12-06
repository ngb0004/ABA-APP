import { log } from "../log";
import type { EmailMessage, EmailProvider } from "./provider";

const g = globalThis as unknown as { __abaOutbox?: EmailMessage[] };

/** Messages "sent" in this process (local development and tests). Bounded. */
export function outbox(): EmailMessage[] {
  g.__abaOutbox ??= [];
  return g.__abaOutbox;
}

export function clearOutbox() {
  outbox().length = 0;
}

const MAX_KEPT = 200;

function keep(m: EmailMessage) {
  const box = outbox();
  box.push(m);
  if (box.length > MAX_KEPT) box.splice(0, box.length - MAX_KEPT);
}

/** Local development and tests: an in-memory outbox. The log line never holds the recipient or the link. */
export class ConsoleOutbox implements EmailProvider {
  readonly name = "console" as const;
  readonly showsLinkToAdmin = true;
  async send(m: EmailMessage) {
    keep(m);
    log.info("Email queued in the local outbox (not sent)", { kind: m.kind });
  }
}

/**
 * The hosted demo sends no email: the link is shown once to the person who created it instead.
 * Nothing is kept, so no link outlives that one response.
 */
export class DemoOutbox implements EmailProvider {
  readonly name = "demo" as const;
  readonly showsLinkToAdmin = true;
  async send(_m: EmailMessage) {
    void _m;
  }
}

import { afterEach, describe, expect, it } from "vitest";
import {
  clearOutbox,
  ConsoleOutbox,
  DemoOutbox,
  emailLinkShownToAdmin,
  emailProvider,
  EmailNotConfiguredError,
  outbox,
  setEmailProvider,
  SesProvider,
} from "@/lib/email";
import { setLogSink } from "@/lib/log";

afterEach(() => {
  delete process.env.DEPLOYMENT;
  delete process.env.DEMO_MODE;
  setEmailProvider(null);
  setLogSink((line) => process.stderr.write(line + "\n"));
});

describe("email providers", () => {
  it("are chosen by deployment: production always SES, the demo its outbox, otherwise local", () => {
    expect(emailProvider()).toBeInstanceOf(ConsoleOutbox);
    process.env.DEMO_MODE = "true";
    expect(emailProvider()).toBeInstanceOf(DemoOutbox);
    process.env.DEPLOYMENT = "production";
    expect(emailProvider()).toBeInstanceOf(SesProvider);
    // Not even a test override replaces SES in production.
    setEmailProvider(new ConsoleOutbox());
    expect(emailProvider()).toBeInstanceOf(SesProvider);
  });

  it("never show a link to the admin in production, whatever the provider claims", () => {
    expect(emailLinkShownToAdmin(new ConsoleOutbox())).toBe(true);
    expect(emailLinkShownToAdmin(new DemoOutbox())).toBe(true);
    expect(emailLinkShownToAdmin(new SesProvider())).toBe(false);
    process.env.DEPLOYMENT = "production";
    expect(emailLinkShownToAdmin(new ConsoleOutbox())).toBe(false);
    expect(emailLinkShownToAdmin(new DemoOutbox())).toBe(false);
    expect(emailLinkShownToAdmin()).toBe(false);
  });

  it("SES refuses to send until it is set up under the BAA", async () => {
    await expect(
      new SesProvider().send({ kind: "invite", to: "a@b.test", subject: "s", text: "t" }),
    ).rejects.toBeInstanceOf(EmailNotConfiguredError);
  });

  it("the local outbox keeps messages for tests and never logs the recipient or the link", async () => {
    const lines: string[] = [];
    setLogSink((l) => lines.push(l));
    clearOutbox();
    const link = "http://localhost:3000/invite/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    await new ConsoleOutbox().send({
      kind: "invite",
      to: "person@sample.test",
      subject: "Invite",
      text: link,
    });
    expect(outbox()).toHaveLength(1);
    expect(lines.join("\n")).not.toContain("person");
    expect(lines.join("\n")).not.toContain("AAAA");
    expect(lines.join("\n")).toContain("invite");
  });
});

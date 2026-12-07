/**
 * Signing in for tours, the same way the e2e suite does (password, then a TOTP code generated from
 * the synthetic dataset). Secrets stay in memory: nothing here prints a password, a TOTP secret or a
 * code. Synthetic accounts only.
 */
import { authenticator } from "otplib";
import type { Browser, Page } from "playwright";
import { buildDataset, DEMO_PASSWORD } from "../seed/synthetic/dataset";

const dataset = buildDataset("2000-01-01").orgs.flatMap((o) => o.users);

/** Synthetic sign-ins by role (Sample Practice). */
export const USERS = {
  bcba: "bcba@sample-practice.test",
  bcaba: "bcaba@sample-practice.test",
  rbt: "rbt@sample-practice.test",
  coordinator: "coordinator@sample-practice.test",
} as const;

function secretFor(email: string): string {
  const u = dataset.find((x) => x.email === email);
  if (!u) throw new Error(`Not a synthetic user: ${email}`);
  return u.totpSecret;
}

/** The app refuses a code from a 30-second step it has already accepted: wait for a fresh one. */
const usedStep = new Map<string, number>();
async function freshCode(email: string): Promise<string> {
  const step = () => Math.floor(Date.now() / 30_000);
  while (usedStep.get(email) === step()) await new Promise((r) => setTimeout(r, 500));
  usedStep.set(email, step());
  return authenticator.generate(secretFor(email));
}

/** Fills the password field without ever logging it (password inputs are masked on screen). */
export function demoPassword(): string {
  return DEMO_PASSWORD;
}

/** A current authenticator code for a synthetic user (do not caption or log it). */
export function authenticatorCode(email: string): Promise<string> {
  return freshCode(email);
}

/** Off-camera sign-in; returns the storage state for the recording context. */
export async function signInQuietly(browser: Browser, baseURL: string, email: string) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  try {
    await signInOn(page, email);
    return await context.storageState();
  } finally {
    await context.close();
  }
}

async function signInOn(page: Page, email: string) {
  await page.goto("/login");
  await page.fill("#email", email);
  await page.fill("#password", DEMO_PASSWORD);
  await page.click("button:has-text('Continue')");
  await page.locator("#code").waitFor();
  await page.fill("#code", await freshCode(email));
  await page.click("button:has-text('Verify')");
  await page.getByRole("heading", { name: "Caseload" }).waitFor({ timeout: 30_000 });
}

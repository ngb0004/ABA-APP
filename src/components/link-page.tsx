import Link from "next/link";
import { headers } from "next/headers";
import { LoginForm } from "./login-form";
import { describeLink } from "@/lib/auth/link-signin";
import { LINK_INVALID_MESSAGE, type LinkKind } from "@/lib/auth/links";
import { assertAuthRateLimit, refundAuthRateLimit } from "@/lib/auth/rate-limit";
import { isDemo } from "@/lib/demo";
import { HttpError } from "@/lib/log";

/**
 * The page an invite or recovery link opens. Rate-limited like sign-in (a valid link gives its
 * token back). Any link that cannot be used gets the same message.
 */
export async function LinkPage({ kind, token }: { kind: LinkKind; token: string }) {
  const req = { headers: await headers() };
  let message = LINK_INVALID_MESSAGE;
  try {
    await assertAuthRateLimit(req, `${kind}_view`);
    const view = await describeLink(token, kind);
    if (view) {
      refundAuthRateLimit(req);
      return (
        <LoginForm
          demo={isDemo()}
          link={{
            kind,
            token,
            practiceName: view.practiceName,
            email: view.email,
            existingAccount: view.existingAccount,
          }}
        />
      );
    }
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    message = e.message;
  }
  return (
    <div className="panel" style={{ maxWidth: 440, margin: "40px auto" }} data-testid="link-invalid">
      <h1>{kind === "invite" ? "Invite link" : "Sign-in link"}</h1>
      <p>{message}</p>
      <p>
        <Link href="/login">Go to sign in</Link>
      </p>
    </div>
  );
}

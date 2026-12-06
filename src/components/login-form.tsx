"use client";

import { useState } from "react";

type Step = "password" | "link" | "mfa" | "enroll";

/** An invite or recovery link being opened (src/lib/auth/link-signin.ts). */
export type LinkInfo = {
  kind: "invite" | "recovery";
  token: string;
  practiceName: string;
  email: string;
  existingAccount: boolean;
};

export function LoginForm({
  demo,
  notice,
  link,
}: {
  demo: boolean;
  notice?: string | null;
  link?: LinkInfo;
}) {
  const first: Step = link ? "link" : "password";
  const [step, setStep] = useState<Step>(first);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [enroll, setEnroll] = useState<{ secret: string; otpauthUrl: string; qrSvg: string } | null>(null);

  async function post(url: string, body: unknown) {
    setBusy(true);
    setError(null);
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? "Sign-in failed");
      // The sign-in ended (for example the account locked): start again from the password.
      if (data.restart) {
        setEnroll(null);
        setStep(first);
      }
    }
    return res.ok ? data : null;
  }

  async function afterPassword(mfaEnrolled: boolean) {
    if (mfaEnrolled) return setStep("mfa");
    const en = await post("/api/auth/mfa/enroll", {});
    if (en) {
      setEnroll(en);
      setStep("enroll");
    }
  }

  const codeForm = (url: string, label: string) => (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        if (await post(url, { code: String(f.get("code")).trim() })) window.location.href = "/";
      }}
    >
      <label htmlFor="code">{label}</label>
      <input
        id="code"
        name="code"
        inputMode="numeric"
        pattern="\d{6}"
        autoComplete="one-time-code"
        required
      />
      <p>
        <button disabled={busy}>Verify</button>
      </p>
    </form>
  );

  return (
    <div className="panel" style={{ maxWidth: 440, margin: "40px auto" }}>
      <h1>
        {!link
          ? "Sign in"
          : link.kind === "recovery"
            ? "Set up your sign-in again"
            : `Join ${link.practiceName}`}
      </h1>
      {notice && !error && step === "password" && (
        <p className="notice" role="status" data-testid="login-notice">
          {notice}
        </p>
      )}
      {step === "password" && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const r = await post("/api/auth/login", { email: f.get("email"), password: f.get("password") });
            if (!r) return;
            await afterPassword(r.mfaEnrolled);
          }}
        >
          <label htmlFor="email">Email</label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            required
            style={{ width: "100%" }}
          />
          <label htmlFor="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            style={{ width: "100%" }}
          />
          <p>
            <button disabled={busy}>Continue</button>
          </p>
        </form>
      )}
      {step === "link" && link && link.kind === "invite" && link.existingAccount && (
        <form
          data-testid="link-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const r = await post("/api/links/start", {
              kind: link.kind,
              token: link.token,
              password: String(f.get("password")),
            });
            if (r) await afterPassword(r.mfaEnrolled);
          }}
        >
          <p>
            <strong>{link.email}</strong> already has a sign-in. Sign in with your current password and
            authenticator to join {link.practiceName}. Nothing about your sign-in changes.
          </p>
          <label htmlFor="password">Your current password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            style={{ width: "100%" }}
          />
          <p>
            <button disabled={busy}>Continue</button>
          </p>
        </form>
      )}
      {step === "link" && link && !(link.kind === "invite" && link.existingAccount) && (
        <form
          data-testid="link-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const next = String(f.get("newPassword"));
            if (next !== String(f.get("confirmPassword"))) return setError("The two passwords do not match.");
            const r = await post("/api/links/start", { kind: link.kind, token: link.token, password: next });
            if (r) await afterPassword(r.mfaEnrolled);
          }}
        >
          <p>
            {link.kind === "invite" ? (
              <>
                Choose a password for <strong>{link.email}</strong>. Only you should know it. Next you set up
                an authenticator app.
              </>
            ) : (
              <>
                {link.practiceName} reset the sign-in for <strong>{link.email}</strong>. Choose a new
                password, then set up your authenticator app again.
              </>
            )}
          </p>
          <label htmlFor="newPassword">New password (at least 12 characters)</label>
          <input
            id="newPassword"
            name="newPassword"
            type="password"
            autoComplete="new-password"
            minLength={12}
            required
            style={{ width: "100%" }}
          />
          <label htmlFor="confirmPassword">Type it again</label>
          <input
            id="confirmPassword"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            minLength={12}
            required
            style={{ width: "100%" }}
          />
          <p>
            <button disabled={busy}>Save password</button>
          </p>
        </form>
      )}
      {step === "mfa" && (
        <>
          {codeForm("/api/auth/mfa", "Authenticator code")}
          <p className="muted">
            Enter the 6-digit code from your authenticator app.
            {!demo && (
              <>
                {" "}
                Local demo: run <code>pnpm totp</code>.
              </>
            )}
          </p>
        </>
      )}
      {step === "enroll" && enroll && (
        <>
          <p>
            <strong>Set up two-step sign-in.</strong> Scan this with an authenticator app (Google
            Authenticator, Microsoft Authenticator, or your phone&apos;s password app), then enter the 6-digit
            code it shows.
          </p>
          <div
            data-testid="mfa-qr"
            style={{ background: "#fff", display: "inline-block", padding: 8, borderRadius: 6 }}
            dangerouslySetInnerHTML={{ __html: enroll.qrSvg }}
          />
          <p className="muted">
            On this phone? <a href={enroll.otpauthUrl}>Open in your authenticator app</a>, or type this key:{" "}
            <code data-testid="mfa-secret">{enroll.secret.replace(/(.{4})/g, "$1 ").trim()}</code>
          </p>
          {codeForm("/api/auth/mfa/confirm", "Code from your authenticator app")}
        </>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

import type { Tx } from "../db";

/**
 * Authentication boundary. LocalAuthProvider (email + password + TOTP) is the
 * v1.0 implementation; a CognitoAuthProvider can replace it at deployment.
 */
export interface AuthProvider {
  createUser(input: {
    email: string;
    name: string;
    password: string;
    totpSecret?: string;
  }): Promise<{ userId: string }>;
  /** Returns the user id when the password is correct, otherwise null. */
  verifyPassword(email: string, password: string): Promise<{ userId: string; mfaEnabled: boolean } | null>;
  /**
   * The password the person chose through an invite or recovery link (Cognito: AdminSetUserPassword
   * with Permanent=true, after the app has checked the link).
   */
  setPassword(userId: string, newPassword: string): Promise<void>;
  /**
   * Account recovery: the password and the authenticator stop working, and lockout state is cleared
   * (Cognito: AdminSetUserPassword with a random value, AdminSetUserMFAPreference off, and
   * AdminUserGlobalSignOut). The person sets both again through a recovery link.
   *
   * Pass the caller's transaction so the change commits (or rolls back) with the rest of the reset:
   * a reset whose link or email then fails must not leave the account half-reset.
   */
  clearCredentials(userId: string, tx?: Tx): Promise<void>;
  /**
   * Generates a new TOTP secret and otpauth:// URI for an authenticator app.
   * Writes nothing: the caller keeps the pending secret until it is confirmed.
   */
  beginTotpEnrollment(userId: string): Promise<{ secret: string; otpauthUrl: string }>;
  /**
   * Saves the secret and enables MFA if the code matches and MFA is still off. First confirmation
   * wins. The code's time step counts as used, so it cannot be replayed to sign in.
   */
  confirmTotpEnrollment(userId: string, secret: string, code: string): Promise<boolean>;
  /**
   * Checks a sign-in code. "replayed": the code is right but its time step was already used
   * successfully for this user (only strictly later steps are accepted).
   */
  verifyTotp(userId: string, code: string): Promise<TotpResult>;
}

export type TotpResult = "ok" | "invalid" | "replayed";

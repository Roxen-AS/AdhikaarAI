import { containsPrivateEnrollmentData } from "../lib/chat-privacy";
import { parsePilotInvitations } from "../lib/pilot-invitations";
import { Router, type IRouter, type Request } from "express";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq, gt, isNull, lt, ne, sql } from "drizzle-orm";
import { db, users, wallets, lawyerProfiles, walletTransactions, conversations, sessions, authActionTokens, pilotInviteRedemptions, userLegalAcceptances, razorpayCheckoutAttempts, razorpaySubscriptions } from "@workspace/db";
import { isPublicContactPhone, LEGAL_DOCUMENTS_PUBLISHED, LEGAL_DOCUMENT_VERSIONS } from "@workspace/api-zod";
import { authActionUrl, isAuthEmailConfigured, isProductionContactAddress, sendAuthEmail, supportInboxAddress } from "../lib/auth-email";
import { ObjectStorageService } from "../lib/objectStorage";
import { enforceRateLimits } from "./rate-limit";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();
const currentLegalAcceptanceVersion = `${LEGAL_DOCUMENT_VERSIONS.terms}|${LEGAL_DOCUMENT_VERSIONS.privacyNotice}`;
const legalDocumentVersionConflict = {
  legalDocumentVersionConflict: true,
  error: "The legal documents have changed. Reload this page or update the mobile app before continuing.",
};

function submittedCurrentLegalVersions(body: { termsVersion?: unknown; privacyNoticeVersion?: unknown }): boolean {
  return body.termsVersion === LEGAL_DOCUMENT_VERSIONS.terms
    && body.privacyNoticeVersion === LEGAL_DOCUMENT_VERSIONS.privacyNotice;
}

export function hasCurrentLegalAcceptance(version: string | undefined): boolean {
  return version === currentLegalAcceptanceVersion;
}

export const legalAcceptanceReminder = {
  legalAcceptanceRequired: true,
  error: "Sign in again to review the current Terms of Service and Privacy Notice.",
};

async function startAccountSession(req: Request, account: { id: number; name: string; role: string }): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    req.session.regenerate(error => error ? reject(error) : resolve());
  });
  req.session.userId = account.id;
  req.session.legalAcceptanceVersion = currentLegalAcceptanceVersion;
  req.session.userRole = account.role;
  req.session.userName = account.name;

  // Wait for PostgreSQL before sending a success response with the new cookie.
  try {
    await new Promise<void>((resolve, reject) => {
      req.session.save(error => error ? reject(error) : resolve());
    });
  } catch (error) {
    await new Promise<void>(resolve => req.session.destroy(() => resolve()));
    throw error;
  }
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

function isSignupEmailConflict(error: unknown): boolean {
  // Drizzle can wrap the PostgreSQL error in a query error.
  for (const candidate of [error, error instanceof Error ? error.cause : undefined]) {
    if (candidate && typeof candidate === "object" && "code" in candidate && candidate.code === "23505"
      && "constraint" in candidate && candidate.constraint === "users_email_unique") return true;
  }
  return false;
}

async function recordCurrentLegalAcceptances(userId: number, accepted: boolean): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    const records = await tx.select({ documentType: userLegalAcceptances.documentType, documentVersion: userLegalAcceptances.documentVersion })
      .from(userLegalAcceptances).where(eq(userLegalAcceptances.userId, userId));
    const hasTerms = records.some((record) => record.documentType === "terms" && record.documentVersion === LEGAL_DOCUMENT_VERSIONS.terms);
    const hasPrivacyNotice = records.some((record) => record.documentType === "privacy_notice" && record.documentVersion === LEGAL_DOCUMENT_VERSIONS.privacyNotice);
    if (hasTerms && hasPrivacyNotice) return true;
    if (!accepted) return false;

    const missing = [];
    if (!hasTerms) missing.push({ userId, documentType: "terms", documentVersion: LEGAL_DOCUMENT_VERSIONS.terms });
    if (!hasPrivacyNotice) missing.push({ userId, documentType: "privacy_notice", documentVersion: LEGAL_DOCUMENT_VERSIONS.privacyNotice });
    await tx.insert(userLegalAcceptances).values(missing);
    return true;
  });
}

type AuthActionPurpose = "verify_email" | "password_reset";

function hashAuthActionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

async function lockAuthAction(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], tokenHash: string, purpose: AuthActionPurpose) {
  const matchesToken = and(eq(authActionTokens.tokenHash, tokenHash), eq(authActionTokens.purpose, purpose));
  const [candidate] = await tx.select({ userId: authActionTokens.userId })
    .from(authActionTokens).where(matchesToken);
  if (!candidate) return undefined;

  // Serialize by account before touching individual tokens. A successful action
  // deletes sibling tokens, so locking a token first can deadlock two requests.
  const [user] = await tx.select({ id: users.id }).from(users)
    .where(eq(users.id, candidate.userId)).for("update");
  if (!user) return undefined;

  const [action] = await tx.select({ id: authActionTokens.id, userId: authActionTokens.userId })
    .from(authActionTokens).where(and(
      matchesToken,
      gt(authActionTokens.expiresAt, new Date()),
      isNull(authActionTokens.consumedAt),
    )).for("update");
  return action;
}

async function issueAuthActionEmail(userId: number, email: string, purpose: AuthActionPurpose): Promise<void> {
  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = hashAuthActionToken(rawToken);
  const actionPath = purpose === "verify_email" ? "verify-email" : "reset-password";
  const actionUrl = authActionUrl(actionPath, rawToken);
  const isVerification = purpose === "verify_email";

  await db.delete(authActionTokens).where(and(
    eq(authActionTokens.userId, userId),
    lt(authActionTokens.expiresAt, new Date()),
  ));
  await db.insert(authActionTokens).values({
    userId,
    purpose,
    tokenHash,
    expiresAt: new Date(Date.now() + (isVerification ? 24 : 1) * 60 * 60 * 1000),
  });

  // Delivery can succeed even if the provider response is lost. Keep the token
  // valid until its normal expiry so an email that arrives can still be used.
  await sendAuthEmail({
    to: email,
    subject: isVerification ? "Verify your Adhikaar.AI email" : "Reset your Adhikaar.AI password",
    text: isVerification
      ? `Verify your email address by opening this link within 24 hours: ${actionUrl}\n\nIf you did not create an Adhikaar.AI account, you can ignore this email.`
      : `Reset your Adhikaar.AI password by opening this link within 1 hour: ${actionUrl}\n\nIf you did not request a password reset, you can ignore this email.`,
    html: isVerification
      ? `<p>Verify your email address to finish creating your Adhikaar.AI account.</p><p><a href="${actionUrl}">Verify email</a></p><p>This link expires in 24 hours. If you did not create this account, you can ignore this email.</p>`
      : `<p>A password reset was requested for your Adhikaar.AI account.</p><p><a href="${actionUrl}">Reset password</a></p><p>This link expires in 1 hour. If you did not request this, you can ignore this email.</p>`,
  });
}

const genericVerificationMessage = "If an unverified account exists for that email, check your inbox and spam folder for a verification link. If it doesn't arrive, try again later.";
const genericPasswordResetMessage = "If an account exists for that email, check your inbox and spam folder for password reset instructions. If they don't arrive, try again later.";

function pilotInvitations() {
  return parsePilotInvitations(process.env.PILOT_SIGNUP_INVITES ?? "", normalizeEmail);
}

const redeemedInvitationError = { code: "INVITATION_REDEEMED", error: "This pilot invitation has already been used. Ask the pilot organizer for a new code." };

const signupAccountConflict = {
  accountAlreadyExists: true,
  error: "An account with this email already exists. Sign in or request a new verification email.",
};

function requiresPilotInvitation() {
  return process.env.PUBLIC_SIGNUP_ENABLED !== "true" && (
    process.env.NODE_ENV === "production" ||
    (process.env.NODE_ENV === "test" && Boolean(process.env.PILOT_SIGNUP_INVITES))
  );
}

function getSignupPauseReason(): string | null {
  if (process.env.NODE_ENV !== "production") return null;
  if (!LEGAL_DOCUMENTS_PUBLISHED || process.env.LEGAL_DOCUMENTS_FINALIZED !== "true") {
    return "Account creation is paused until the operator has finalized the Terms and Privacy Notice.";
  }
  const publicContactFields = [
    "VITE_LEGAL_OPERATOR_NAME", "VITE_LEGAL_REGISTERED_ADDRESS",
    "VITE_LEGAL_SUPPORT_EMAIL", "VITE_LEGAL_SUPPORT_PHONE",
    "VITE_LEGAL_GRIEVANCE_OFFICER", "VITE_LEGAL_GRIEVANCE_EMAIL",
    "VITE_LEGAL_GRIEVANCE_PHONE", "VITE_LEGAL_PRIVACY_EMAIL",
  ];
  if (publicContactFields.some((field) => {
    const value = process.env[field]?.trim();
    if (!value || /^\[.*\]$/.test(value)) return true;
    if (field.endsWith("_PHONE")) return !isPublicContactPhone(value);
    if (!field.endsWith("_EMAIL")) return false;
    return !normalizeEmail(value) || !isProductionContactAddress(value);
  })) {
    return "Account creation is paused until the operator has configured the public contact details.";
  }
  if (!isAuthEmailConfigured()) return "Account creation is paused until email verification is configured.";
  if (!supportInboxAddress()) return "Account creation is paused until the support inbox is configured.";
  if (process.env.PUBLIC_SIGNUP_ENABLED !== "true" && pilotInvitations().size === 0) {
    return "Account creation is currently closed.";
  }
  return null;
}

router.get("/auth/signup-status", (_req, res): void => {
  res.setHeader("Cache-Control", "no-store");
  const message = getSignupPauseReason();
  const inviteOnly = message === null && requiresPilotInvitation();
  res.json({ available: message === null, message, inviteOnly, accountEmailAvailable: isAuthEmailConfigured() });
});

router.post("/auth/signup", async (req, res): Promise<void> => {
  const email = normalizeEmail(req.body?.email);
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const role = req.body?.role;

  if (req.body?.acceptedTerms !== true || req.body?.acknowledgedPrivacyNotice !== true) {
    res.status(400).json({ error: "Agree to the Terms of Service and acknowledge the Privacy Notice before creating an account." });
    return;
  }
  if (!submittedCurrentLegalVersions(req.body)) {
    res.status(409).json(legalDocumentVersionConflict);
    return;
  }

  if (!email || !password || !name || !role) {
    res.status(400).json({ error: "Enter a valid email, password, name, and account type." });
    return;
  }
  if (name.length > 120 || /[\u0000-\u001f\u007f]/.test(name)) {
    res.status(400).json({ error: "Name must be 120 characters or fewer." });
    return;
  }
  if (containsPrivateEnrollmentData(name)) {
    res.status(400).json({ error: "Remove identity numbers and credentials from your name." });
    return;
  }
  if (!["citizen", "lawyer"].includes(role)) {
    res.status(400).json({ error: "Role must be citizen or lawyer" });
    return;
  }
  if (password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    res.status(400).json({ error: "Password must be at least 8 characters and no more than 72 UTF-8 bytes." });
    return;
  }
  const signupPauseReason = getSignupPauseReason();
  if (signupPauseReason) {
    res.status(503).json({ signupPaused: true, error: signupPauseReason });
    return;
  }
  const verificationRequired = isAuthEmailConfigured();

  try {
    const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
    if (await enforceRateLimits(req, res, [
      { scope: "auth:signup:ip", identifier: ip, maxAttempts: 10, windowSeconds: 3600 },
      { scope: "auth:signup:email", identifier: email, maxAttempts: 4, windowSeconds: 3600 },
    ])) return;

    let inviteHash: string | undefined;
    if (requiresPilotInvitation()) {
      const expected = pilotInvitations().get(email);
      const code = typeof req.body?.invitationCode === "string" ? req.body.invitationCode.trim() : "";
      if (!expected || !/^[A-Za-z0-9_-]{32}$/.test(code)
        || !timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(hashAuthActionToken(code), "hex"))) {
        res.status(403).json({ code: "INVITATION_REQUIRED", error: "Use the email address and code from your pilot invitation." });
        return;
      }
      inviteHash = expected;
    }

    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (existing.length > 0) {
      // A competing signup can commit before this request reaches the email check.
      if (inviteHash) {
        const [used] = await db.select({ codeHash: pilotInviteRedemptions.codeHash })
          .from(pilotInviteRedemptions).where(eq(pilotInviteRedemptions.codeHash, inviteHash)).limit(1);
        if (used) {
          res.status(403).json(redeemedInvitationError);
          return;
        }
      }
      res.status(409).json(signupAccountConflict);
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await db.transaction(async (tx) => {
      if (inviteHash) {
        const [redeemed] = await tx.insert(pilotInviteRedemptions).values({ codeHash: inviteHash })
          .onConflictDoNothing().returning({ codeHash: pilotInviteRedemptions.codeHash });
        if (!redeemed) return null;
      }
      const [created] = await tx.insert(users).values({ email, passwordHash, name, role, emailVerified: !verificationRequired }).returning({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        isPlatformAdmin: users.isPlatformAdmin,
      });

      await tx.insert(wallets).values({ userId: created.id, balance: 0 });
      if (role === "lawyer") {
        await tx.insert(lawyerProfiles).values({ userId: created.id });
      }
      await tx.insert(userLegalAcceptances).values([
        { userId: created.id, documentType: "terms", documentVersion: LEGAL_DOCUMENT_VERSIONS.terms },
        { userId: created.id, documentType: "privacy_notice", documentVersion: LEGAL_DOCUMENT_VERSIONS.privacyNotice },
      ]);
      return created;
    });

    if (!user) {
      res.status(403).json(redeemedInvitationError);
      return;
    }

    if (verificationRequired) {
      try {
        await issueAuthActionEmail(user.id, user.email, "verify_email");
      } catch (err) {
        req.log.error({ err, userId: user.id }, "Signup verification email delivery failed");
        res.status(503).json({
          emailVerificationRequired: true,
          email,
          error: "Your account was created, but we could not confirm delivery of the verification email. Check your inbox and spam folder, or request a new link.",
        });
        return;
      }
      res.status(201).json({ emailVerificationRequired: true, email });
      return;
    }

    try {
      await startAccountSession(req, user);
    } catch (err) {
      req.log.error({ err, userId: user.id }, "Signup completed but session creation failed");
      res.status(503).json({ error: "Your account was created, but sign-in could not finish. Please sign in with your new credentials." });
      return;
    }

    res.status(201).json({ id: user.id, email: user.email, name: user.name, role: user.role, isPlatformAdmin: user.isPlatformAdmin });
  } catch (err) {
    if (isSignupEmailConflict(err)) {
      res.status(409).json(signupAccountConflict);
      return;
    }
    req.log.error({ err }, "Signup error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/auth/email/resend-verification", async (req, res): Promise<void> => {
  if (!isAuthEmailConfigured()) {
    res.status(503).json({ error: "Email verification is not available yet." });
    return;
  }
  const email = normalizeEmail(req.body?.email);
  try {
    const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
    const policies = [{ scope: "auth:verify-resend:ip", identifier: ip, maxAttempts: 10, windowSeconds: 3600 }];
    if (email) policies.push({ scope: "auth:verify-resend:email", identifier: email, maxAttempts: 4, windowSeconds: 3600 });
    if (await enforceRateLimits(req, res, policies)) return;

    // Keep account lookup and provider latency out of the public response.
    if (email) res.once("finish", async () => {
      try {
        const [user] = await db.select({ id: users.id, emailVerified: users.emailVerified })
          .from(users).where(eq(users.email, email));
        if (user && !user.emailVerified) {
          await issueAuthActionEmail(user.id, email, "verify_email");
        }
      } catch (err) {
        req.log.error({ err }, "Verification email resend failed");
      }
    });
    res.status(202).json({ message: genericVerificationMessage });
  } catch (err) {
    req.log.error({ err }, "Verification email resend request failed");
    res.status(500).json({ error: "Could not process the request. Please try again later." });
  }
});

router.post("/auth/email/verify", async (req, res): Promise<void> => {
  const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  if (token.length < 32 || token.length > 128) {
    res.status(400).json({ error: "This verification link is invalid or expired. Request a new one." });
    return;
  }
  try {
    const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
    if (await enforceRateLimits(req, res, [
      { scope: "auth:verify:ip", identifier: ip, maxAttempts: 30, windowSeconds: 3600 },
      { scope: "auth:verify:token", identifier: hashAuthActionToken(token), maxAttempts: 5, windowSeconds: 3600 },
    ])) return;

    const tokenHash = hashAuthActionToken(token);
    const verified = await db.transaction(async (tx) => {
      const action = await lockAuthAction(tx, tokenHash, "verify_email");
      if (!action) return false;
      await tx.update(users).set({ emailVerified: true }).where(eq(users.id, action.userId));
      await tx.update(authActionTokens).set({ consumedAt: new Date() }).where(eq(authActionTokens.id, action.id));
      await tx.delete(authActionTokens).where(and(
        eq(authActionTokens.userId, action.userId),
        eq(authActionTokens.purpose, "verify_email"),
        ne(authActionTokens.id, action.id),
      ));
      return true;
    });
    if (!verified) {
      res.status(400).json({ error: "This verification link is invalid or expired. Request a new one." });
      return;
    }
    res.json({ verified: true });
  } catch (err) {
    req.log.error({ err }, "Email verification failed");
    res.status(500).json({ error: "Could not verify this email. Please try again later." });
  }
});

router.post("/auth/password-reset/request", async (req, res): Promise<void> => {
  if (!isAuthEmailConfigured()) {
    res.status(503).json({ error: "Password recovery is not available yet." });
    return;
  }
  const email = normalizeEmail(req.body?.email);
  try {
    const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
    const policies = [{ scope: "auth:password-reset:ip", identifier: ip, maxAttempts: 10, windowSeconds: 3600 }];
    if (email) policies.push({ scope: "auth:password-reset:email", identifier: email, maxAttempts: 4, windowSeconds: 3600 });
    if (await enforceRateLimits(req, res, policies)) return;

    // Keep account lookup and provider latency out of the public response.
    if (email) res.once("finish", async () => {
      try {
        const [user] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
        if (user) {
          await issueAuthActionEmail(user.id, email, "password_reset");
        }
      } catch (err) {
        req.log.error({ err }, "Password reset email delivery failed");
      }
    });
    res.status(202).json({ message: genericPasswordResetMessage });
  } catch (err) {
    req.log.error({ err }, "Password reset request failed");
    res.status(500).json({ error: "Could not process the request. Please try again later." });
  }
});

router.post("/auth/password-reset", async (req, res): Promise<void> => {
  const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    res.status(400).json({ error: "Password must be at least 8 characters and no more than 72 UTF-8 bytes." });
    return;
  }
  if (token.length < 32 || token.length > 128) {
    res.status(400).json({ invalidResetLink: true, error: "This reset link is invalid or expired. Request a new one." });
    return;
  }
  try {
    const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
    if (await enforceRateLimits(req, res, [
      { scope: "auth:password-reset:complete:ip", identifier: ip, maxAttempts: 20, windowSeconds: 3600 },
      { scope: "auth:password-reset:complete:token", identifier: hashAuthActionToken(token), maxAttempts: 5, windowSeconds: 3600 },
    ])) return;

    const tokenHash = hashAuthActionToken(token);
    const reset = await db.transaction(async (tx) => {
      const action = await lockAuthAction(tx, tokenHash, "password_reset");
      if (!action) return false;

      const passwordHash = await bcrypt.hash(password, 12);
      await tx.update(users).set({ passwordHash }).where(eq(users.id, action.userId));
      await tx.delete(sessions).where(sql`${sessions.sess} ->> 'userId' = ${String(action.userId)}`);
      await tx.update(authActionTokens).set({ consumedAt: new Date() }).where(eq(authActionTokens.id, action.id));
      await tx.delete(authActionTokens).where(and(
        eq(authActionTokens.userId, action.userId),
        eq(authActionTokens.purpose, "password_reset"),
        ne(authActionTokens.id, action.id),
      ));
      return true;
    });
    if (!reset) {
      res.status(400).json({ invalidResetLink: true, error: "This reset link is invalid or expired. Request a new one." });
      return;
    }
    res.json({ reset: true });
  } catch (err) {
    req.log.error({ err }, "Password reset failed");
    res.status(500).json({ error: "Could not reset your password. Please try again later." });
  }
});

router.post("/auth/login", async (req, res): Promise<void> => {
  const email = normalizeEmail(req.body?.email);
  const password = typeof req.body?.password === "string" ? req.body.password : "";

  // Signup caps passwords at bcrypt's 72-byte input limit. Enforce the same
  // bound before compare so oversized requests do not waste work or authenticate
  // using a silently truncated bcrypt input.
  if (!email || !password || Buffer.byteLength(password, "utf8") > 72) {
    res.status(400).json({ error: "Enter a valid email and password." });
    return;
  }

  try {
    const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
    if (await enforceRateLimits(req, res, [
      { scope: "auth:login:ip", identifier: ip, maxAttempts: 30, windowSeconds: 900 },
      { scope: "auth:login:email", identifier: email, maxAttempts: 12, windowSeconds: 900 },
    ])) return;

    const [user] = await db.select().from(users).where(eq(users.email, email));

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }
    if (!user.emailVerified) {
      res.status(403).json({ error: "Verify your email address before signing in.", emailVerificationRequired: true });
      return;
    }

    const legalAcceptanceSubmitted = req.body?.acceptedTerms === true && req.body?.acknowledgedPrivacyNotice === true;
    const currentVersionsSubmitted = legalAcceptanceSubmitted && submittedCurrentLegalVersions(req.body);
    if (!await recordCurrentLegalAcceptances(user.id, currentVersionsSubmitted)) {
      if (legalAcceptanceSubmitted) {
        res.status(409).json(legalDocumentVersionConflict);
        return;
      }
      res.status(428).json({ legalAcceptanceRequired: true, error: "Review the current Terms of Service and Privacy Notice to continue signing in." });
      return;
    }

    await startAccountSession(req, user);

    // Validate after saving so a later reset can see and revoke this session.
    // Lock the account to wait for a reset that has already started deleting sessions.
    let credentialsStillCurrent = false;
    try {
      const [current] = await db.select({ passwordHash: users.passwordHash })
        .from(users).where(eq(users.id, user.id)).for("update");
      credentialsStillCurrent = current?.passwordHash === user.passwordHash;
    } finally {
      // A rejected login must not send a session cookie, even if store cleanup fails.
      if (!credentialsStillCurrent) {
        await new Promise<void>((resolve) => req.session.destroy((error) => {
          if (error) req.log.warn({ err: error }, "Rejected sign-in session cleanup failed");
          resolve();
        }));
      }
    }
    if (!credentialsStillCurrent) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    res.json({ id: user.id, email: user.email, name: user.name, role: user.role, isPlatformAdmin: user.isPlatformAdmin, emailVerified: user.emailVerified });
  } catch (err) {
    req.log.error({ err }, "Login error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/auth/logout", (req, res): void => {
  req.session.destroy((err: Error | null) => {
    if (err) {
      req.log.error({ err }, "Sign-out session cleanup failed");
      res.status(503).json({ error: "Sign-out could not be confirmed. Try again." });
      return;
    }
    const secure = process.env.NODE_ENV === "production";
    res.clearCookie("connect.sid", { path: "/", httpOnly: true, secure, sameSite: secure ? "none" : "lax" });
    res.json({ message: "Logged out" });
  });
});

router.delete("/auth/account", async (req, res): Promise<void> => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Not authenticated" }); return; }

  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (req.body?.confirmation !== "DELETE" || !password || Buffer.byteLength(password, "utf8") > 72) {
    res.status(400).json({ error: "Enter your password and type DELETE to confirm." });
    return;
  }

  try {
    const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
    if (await enforceRateLimits(req, res, [
      { scope: "auth:delete-account:user", identifier: String(userId), maxAttempts: 3, windowSeconds: 3600 },
      { scope: "auth:delete-account:ip", identifier: ip, maxAttempts: 10, windowSeconds: 3600 },
    ])) return;

    const [account] = await db.select({ passwordHash: users.passwordHash })
      .from(users).where(eq(users.id, userId));
    if (!account) { res.status(401).json({ error: "Not authenticated" }); return; }
    if (!await bcrypt.compare(password, account.passwordHash)) {
      res.status(401).json({ error: "Password is incorrect." });
      return;
    }

    const blocked = await db.transaction(async (tx) => {
      // Profile uploads lock this same account row before writing to storage.
      const [lockedAccount] = await tx.select({
        passwordHash: users.passwordHash,
        isPlatformAdmin: users.isPlatformAdmin,
        subscriptionPlan: users.subscriptionPlan,
        subscriptionStatus: users.subscriptionStatus,
      }).from(users).where(eq(users.id, userId)).for("update");
      if (!lockedAccount) return null;
      // A reset may have replaced the password while bcrypt was running or while waiting for the lock.
      if (lockedAccount.passwordHash !== account.passwordHash) {
        return { status: 401, error: "Your password changed. Sign in again to delete your account." };
      }
      if (lockedAccount.isPlatformAdmin) {
        return { status: 409, error: "Platform administrator accounts cannot be deleted here. Transfer or remove administrator access first." };
      }
      if (lockedAccount.subscriptionStatus === "active" && lockedAccount.subscriptionPlan !== "free") {
        return { status: 409, error: "Cancel your active paid plan before deleting your account." };
      }

      const [wallet] = await tx.select({ balance: wallets.balance }).from(wallets).where(eq(wallets.userId, userId));
      const [transaction] = await tx.select({ id: walletTransactions.id }).from(walletTransactions)
        .where(eq(walletTransactions.userId, userId)).limit(1);
      const [subscription] = await tx.select({ id: razorpaySubscriptions.subscriptionId }).from(razorpaySubscriptions)
        .where(eq(razorpaySubscriptions.userId, userId)).limit(1);
      const [checkout] = await tx.select({ id: razorpayCheckoutAttempts.attemptId }).from(razorpayCheckoutAttempts)
        .where(eq(razorpayCheckoutAttempts.userId, userId)).limit(1);
      if ((wallet?.balance ?? 0) !== 0 || transaction || subscription || checkout) {
        return { status: 409, error: "Your account has wallet or payment records that need review before deletion. Contact support to continue." };
      }

      await objectStorageService.deleteUserUploads(userId);
      // Conversations use ON DELETE SET NULL to support other retention cases;
      // explicitly remove them here so private chat content cannot be orphaned.
      await tx.delete(conversations).where(eq(conversations.userId, userId));
      // connect-pg-simple stores session data as JSON. Remove every active session
      // for this account before cascading the account's other records.
      await tx.delete(sessions).where(sql`${sessions.sess} ->> 'userId' = ${String(userId)}`);
      await tx.delete(users).where(eq(users.id, userId));
      return null;
    });
    if (blocked) {
      res.status(blocked.status).json({ error: blocked.error });
      return;
    }

    req.session.destroy((err: Error | null) => {
      if (err) req.log.warn({ err }, "Deleted account session cleanup failed");
      res.clearCookie("connect.sid", {
        path: "/",
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
      });
      res.sendStatus(204);
    });
  } catch (err) {
    req.log.error({ err }, "Account deletion failed");
    res.status(500).json({ error: "Account deletion could not be completed. Please try again or contact support." });
  }
});

router.get("/auth/me", async (req, res): Promise<void> => {
  if (!req.session.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  if (!hasCurrentLegalAcceptance(req.session.legalAcceptanceVersion)) {
    res.status(428).json(legalAcceptanceReminder);
    return;
  }

  try {
    const [user] = await db
      .select({ id: users.id, email: users.email, name: users.name, role: users.role, isPlatformAdmin: users.isPlatformAdmin, emailVerified: users.emailVerified, identityVerificationStatus: users.identityVerificationStatus })
      .from(users)
      .where(eq(users.id, req.session.userId));

    if (!user) {
      req.session.destroy(() => {});
      res.status(401).json({ error: "User not found" });
      return;
    }

    res.json(user);
  } catch (err) {
    req.log.error({ err }, "Get me error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;

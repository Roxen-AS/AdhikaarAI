import { Router, type IRouter } from "express";
import { and, desc, eq, ne, notInArray, sql } from "drizzle-orm";
import { db, users, lawyerProfiles, lawyerVerificationReviews } from "@workspace/db";
import { containsPrivateEnrollmentData } from "../lib/chat-privacy";
import { enforceRateLimits } from "./rate-limit";

const router: IRouter = Router();

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

function unsafeEnrollment(barId: string, barCouncil: string): boolean {
  return containsPrivateEnrollmentData(barId) || containsPrivateEnrollmentData(barCouncil)
    || /[\p{Cf}\p{Cc}]/u.test(barId + barCouncil);
}

function reviewerEnrollment<T extends { name: string; barId: string | null; barCouncil: string | null }>(row: T) {
  if (containsPrivateEnrollmentData(row.name)) {
    return { ...row, name: "[Sensitive information removed]", barId: null, barCouncil: null, requiresCorrection: true };
  }
  if (!unsafeEnrollment(row.barId ?? "", row.barCouncil ?? "")) return row;
  return { ...row, barId: null, barCouncil: null, requiresCorrection: true };
}

function isSignedIn(req: any, res: any): boolean {
  if (!req.session.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return false;
  }
  return true;
}

async function requirePlatformAdmin(req: any, res: any): Promise<number | null> {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Not authenticated" }); return null; }
  const [user] = await db.select({ isPlatformAdmin: users.isPlatformAdmin }).from(users).where(eq(users.id, userId));
  if (!user?.isPlatformAdmin) { res.status(403).json({ error: "Platform staff access required" }); return null; }
  return userId;
}

router.get("/verification/status", async (req, res): Promise<void> => {
  if (!isSignedIn(req, res)) return;
  try {
    if (req.session.userRole === "lawyer") {
      const [profile] = await db.select({
        status: lawyerProfiles.verificationStatus,
        submittedAt: lawyerProfiles.verificationSubmittedAt,
        reviewedAt: lawyerProfiles.verificationReviewedAt,
        note: lawyerProfiles.verificationNote,
      }).from(lawyerProfiles).where(eq(lawyerProfiles.userId, req.session.userId!));
      res.json({ role: "lawyer", ...profile, status: profile?.status ?? "unverified" });
      return;
    }
    const [citizen] = await db.select({
      status: users.identityVerificationStatus,
      verifiedAt: users.identityVerifiedAt,
    }).from(users).where(eq(users.id, req.session.userId!));
    res.json({ role: "citizen", ...citizen, status: citizen?.status ?? "unverified", available: false });
  } catch (err) {
    req.log.error({ err }, "Verification status lookup failed");
    res.status(500).json({ error: "Internal server error" });
  }
});

// A deliberate fail-closed seam: Aadhaar numbers and OTPs must go directly to an
// authorized provider's hosted flow/SDK, never through Adhikaar.AI's API.
router.post("/verification/citizen/start", async (req, res): Promise<void> => {
  if (!isSignedIn(req, res)) return;
  if (req.session.userRole !== "citizen") { res.status(403).json({ error: "Citizen account required" }); return; }
  res.status(503).json({ error: "Aadhaar verification is not available yet. We have not enabled an authorized UIDAI verification route. You can continue using the service without Aadhaar verification; no Aadhaar number or OTP was collected." });
});

router.post("/verification/lawyer/submit", async (req, res): Promise<void> => {
  if (!isSignedIn(req, res)) return;
  if (req.session.userRole !== "lawyer") { res.status(403).json({ error: "Lawyer account required" }); return; }
  const barId = typeof req.body?.barId === "string" ? req.body.barId.trim() : "";
  const barCouncil = typeof req.body?.barCouncil === "string" ? req.body.barCouncil.trim() : "";
  if (barId.length < 3 || barId.length > 100 || barCouncil.length < 3 || barCouncil.length > 120) {
    res.status(400).json({ error: "Enter a valid Bar Council enrollment ID and State Bar Council." });
    return;
  }
  if (unsafeEnrollment(barId, barCouncil)) {
    res.status(400).json({ error: "Enter only your enrollment ID and State Bar Council. Remove personal identity numbers, credentials and hidden characters." });
    return;
  }
  try {
    const userId = req.session.userId!;
    const readEnrollment = async () => {
      const [profile] = await db.select({
        status: lawyerProfiles.verificationStatus,
        verified: lawyerProfiles.verified,
        barId: lawyerProfiles.barId,
        barCouncil: lawyerProfiles.barCouncil,
        submittedAt: lawyerProfiles.verificationSubmittedAt,
      }).from(lawyerProfiles).where(eq(lawyerProfiles.userId, userId));
      return profile;
    };
    const existing = await readEnrollment();
    if (!existing) { res.status(404).json({ error: "Lawyer profile not found" }); return; }
    if (existing.verified || existing.status === "verified") {
      res.status(409).json({ error: "This lawyer profile has already been verified." });
      return;
    }
    const confirmPendingSubmission = (profile: Awaited<ReturnType<typeof readEnrollment>>) => {
      if (!profile || profile.verified || profile.status !== "pending"
        || profile.barId !== barId || profile.barCouncil !== barCouncil) return false;
      res.json({ status: profile.status, submittedAt: profile.submittedAt });
      return true;
    };
    if (existing.status === "pending") {
      if (!confirmPendingSubmission(existing)) {
        res.status(409).json({ error: "Your verification submission is already under review." });
      }
      return;
    }

    const clientIp = req.ip ?? req.socket?.remoteAddress ?? "unknown";
    if (await enforceRateLimits(req, res, [
      { scope: "verification:lawyer:user", identifier: String(req.session.userId), maxAttempts: 3, windowSeconds: 86_400 },
      { scope: "verification:lawyer:ip", identifier: clientIp, maxAttempts: 20, windowSeconds: 86_400 },
    ])) return;

    const [profile] = await db.update(lawyerProfiles).set({
      barId,
      barCouncil,
      verified: false,
      verificationStatus: "pending",
      verificationSubmittedAt: new Date(),
      verificationReviewedAt: null,
      verificationNote: null,
    }).where(and(
      eq(lawyerProfiles.userId, req.session.userId!),
      eq(lawyerProfiles.verified, false),
      notInArray(lawyerProfiles.verificationStatus, ["pending", "verified"]),
    )).returning({
      verificationStatus: lawyerProfiles.verificationStatus,
      verificationSubmittedAt: lawyerProfiles.verificationSubmittedAt,
    });
    if (!profile) {
      if (!confirmPendingSubmission(await readEnrollment())) {
        res.status(409).json({ error: "Your enrollment status changed. Refresh before submitting again." });
      }
      return;
    }
    res.json({ status: profile.verificationStatus, submittedAt: profile.verificationSubmittedAt });
  } catch (err) {
    req.log.error({ err }, "Lawyer verification submission failed");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/verification/lawyers/pending", async (req, res): Promise<void> => {
  const reviewerUserId = await requirePlatformAdmin(req, res);
  if (!reviewerUserId) return;
  try {
    const pending = await db.select({
      userId: users.id,
      name: users.name,
      barId: lawyerProfiles.barId,
      barCouncil: lawyerProfiles.barCouncil,
      submittedAt: lawyerProfiles.verificationSubmittedAt,
      reviewedAt: lawyerProfiles.verificationReviewedAt,
    }).from(lawyerProfiles).innerJoin(users, eq(users.id, lawyerProfiles.userId))
      .where(eq(lawyerProfiles.verificationStatus, "pending"))
      .orderBy(desc(lawyerProfiles.verificationSubmittedAt));
    res.json(pending.map(reviewerEnrollment));
  } catch (err) {
    req.log.error({ err }, "Pending lawyer verification lookup failed");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/verification/lawyers/approved/:userId", async (req, res): Promise<void> => {
  try {
    if (!(await requirePlatformAdmin(req, res))) return;
    const userId = Number(req.params.userId);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      res.status(400).json({ error: "Enter a valid lawyer account ID." });
      return;
    }
    const [lawyer] = await db.select({
      userId: users.id,
      name: users.name,
      barId: lawyerProfiles.barId,
      barCouncil: lawyerProfiles.barCouncil,
      submittedAt: lawyerProfiles.verificationSubmittedAt,
      reviewedAt: lawyerProfiles.verificationReviewedAt,
    }).from(lawyerProfiles).innerJoin(users, eq(users.id, lawyerProfiles.userId))
      .where(and(eq(users.id, userId), eq(lawyerProfiles.verified, true)));
    if (!lawyer) { res.status(404).json({ error: "No approved lawyer found for that account ID." }); return; }
    res.json(reviewerEnrollment(lawyer));
  } catch (err) {
    req.log.error({ err }, "Approved lawyer lookup failed");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/verification/lawyer/:userId/review", async (req, res): Promise<void> => {
  const reviewerUserId = await requirePlatformAdmin(req, res);
  if (!reviewerUserId) return;
  const lawyerUserId = Number(req.params["userId"]);
  if (!Number.isSafeInteger(lawyerUserId) || lawyerUserId <= 0) {
    res.status(400).json({ error: "Invalid lawyer account" });
    return;
  }
  if (lawyerUserId === reviewerUserId) {
    res.status(403).json({ error: "Another staff member must review your enrollment." });
    return;
  }
  const status = req.body?.status;
  if (!["verified", "rejected", "needs_changes", "revoked"].includes(status)) {
    res.status(400).json({ error: "Invalid enrollment decision." });
    return;
  }
  const expectedRevision = req.body?.expectedRevision;
  if (expectedRevision !== null && typeof expectedRevision !== "string") {
    res.status(400).json({ error: "Reload the enrollment before saving a decision." });
    return;
  }
  const evidenceType = req.body?.evidenceType;
  if (!["state_council_roll", "state_council_confirmation", "no_public_source"].includes(evidenceType)) {
    res.status(400).json({ error: "Choose the official source used for this review." });
    return;
  }
  if (status === "verified" && evidenceType === "no_public_source") {
    res.status(400).json({ error: "Approval requires a State Bar Council roll entry or direct confirmation from that Council." });
    return;
  }
  if (status === "verified" && req.body?.confirmedEnrollmentMatch !== true) {
    res.status(400).json({ error: "Confirm that the name, enrollment ID, and current status match the State Bar Council record." });
    return;
  }
  const evidenceReference = typeof req.body?.evidenceReference === "string" ? req.body.evidenceReference.trim() : "";
  if (evidenceReference.length < 8 || evidenceReference.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(evidenceReference)) {
    res.status(400).json({ error: "Add a source URL or a concise Council reference and date (8 to 1,000 characters)." });
    return;
  }
  const note = typeof req.body?.note === "string" ? req.body.note.trim() : null;
  if (note && (note.length > 1000 || containsPrivateEnrollmentData(note) || containsPrivateEnrollmentData(evidenceReference))) {
    res.status(400).json({ error: "Use at most 1,000 characters for notes and remove identity numbers and credentials from both review fields." });
    return;
  }
  if (!note || note.length < 5) {
    res.status(400).json({ error: "Add a reason of at least 5 characters. The lawyer will see this note." });
    return;
  }
  try {
    const outcome = await db.transaction(async (tx) => {
      const [existing] = await tx.select({
        status: lawyerProfiles.verificationStatus,
        barId: lawyerProfiles.barId,
        barCouncil: lawyerProfiles.barCouncil,
        verified: lawyerProfiles.verified,
        submittedAt: lawyerProfiles.verificationSubmittedAt,
        reviewedAt: lawyerProfiles.verificationReviewedAt,
      }).from(lawyerProfiles)
        .where(eq(lawyerProfiles.userId, lawyerUserId))
        .for("update");
      if (!existing) return { kind: "missing" as const };
      const eligible = status === "revoked" ? existing.verified : existing.status === "pending" && !existing.verified;
      const revision = (existing.reviewedAt ?? existing.submittedAt)?.toISOString() ?? null;
      if (!eligible || revision !== expectedRevision) return { kind: "conflict" as const };

      if (status === "verified") {
        if (!existing.barId?.trim() || !existing.barCouncil?.trim()) return { kind: "incomplete" as const };
        const [applicant] = await tx.select({ name: users.name }).from(users)
          .where(eq(users.id, lawyerUserId)).for("share");
        if (!applicant || containsPrivateEnrollmentData(applicant.name) || unsafeEnrollment(existing.barId, existing.barCouncil)) {
          return { kind: "unsafe" as const };
        }

        // Serialize approvals for the same enrollment, including case and whitespace variants.
        const normalize = (value: typeof lawyerProfiles.barId | typeof lawyerProfiles.barCouncil | string) =>
          sql<string>`regexp_replace(lower(${value}), '[[:space:]]+', '', 'g')`;
        const enrollmentId = normalize(existing.barId);
        const council = normalize(existing.barCouncil);
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(
          jsonb_build_array(${council}, ${enrollmentId})::text, 0
        ))`);
        const [duplicate] = await tx.select({ userId: lawyerProfiles.userId })
          .from(lawyerProfiles).where(and(
            ne(lawyerProfiles.userId, lawyerUserId),
            eq(lawyerProfiles.verified, true),
            sql`${normalize(lawyerProfiles.barId)} = ${enrollmentId}`,
            sql`${normalize(lawyerProfiles.barCouncil)} = ${council}`,
          )).limit(1);
        if (duplicate) return { kind: "duplicate" as const };
      }

      const [profile] = await tx.update(lawyerProfiles).set({
        verificationStatus: status,
        verified: status === "verified",
        verificationReviewedAt: new Date(),
        verificationNote: note,
      }).where(eq(lawyerProfiles.userId, lawyerUserId)).returning({
        userId: lawyerProfiles.userId,
        status: lawyerProfiles.verificationStatus,
        verified: lawyerProfiles.verified,
      });

      await tx.insert(lawyerVerificationReviews).values({
        lawyerUserId,
        reviewerUserId,
        previousStatus: existing.status,
        newStatus: status,
        note,
        evidenceType,
        evidenceReference,
      });
      return { kind: "updated" as const, profile };
    });
    if (outcome.kind === "missing") { res.status(404).json({ error: "Lawyer profile not found" }); return; }
    if (outcome.kind === "unsafe") { res.status(409).json({ error: "Request corrected enrollment details without identity numbers, credentials or hidden characters." }); return; }
    if (outcome.kind === "incomplete") { res.status(409).json({ error: "The enrollment ID or State Bar Council is missing. Request corrected details before approval." }); return; }
    if (outcome.kind === "duplicate") { res.status(409).json({ error: "This enrollment is already approved on another account. Resolve the duplicate before approving this profile." }); return; }
    if (outcome.kind === "conflict") { res.status(409).json({ error: "This enrollment changed. Refresh and check the current details before recording a decision." }); return; }
    res.json(outcome.profile);
  } catch (err) {
    req.log.error({ err }, "Lawyer verification review failed");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/verification/lawyers/reviews", async (req, res): Promise<void> => {
  const reviewerUserId = await requirePlatformAdmin(req, res);
  if (!reviewerUserId) return;
  try {
    const reviews = await db.select().from(lawyerVerificationReviews)
      .orderBy(desc(lawyerVerificationReviews.createdAt))
      .limit(100);
    res.json(reviews);
  } catch (err) {
    req.log.error({ err }, "Lawyer verification audit lookup failed");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;

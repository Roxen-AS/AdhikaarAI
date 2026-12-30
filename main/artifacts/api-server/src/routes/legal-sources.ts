import { containsPrivateEnrollmentData } from "../lib/chat-privacy";
import { Router, type IRouter } from "express";
import { and, asc, desc, eq, isNotNull, sql, getTableColumns } from "drizzle-orm";
import { db, legalSourceChunks, legalSourceReviews, legalSources, lawyerProfiles, users } from "@workspace/db";
import { legalSourceReviewDigest, type LegalSourceReviewChunk, type LegalSourceReviewMaterial } from "../lib/legal-source-integrity";
import { LEGAL_SOURCE_REVIEW_DAYS, legalSourceNeedsReview } from "../lib/legal-source-freshness";

const router: IRouter = Router();

// A new enrollment decision must never revive an earlier source approval.
const reviewerCurrent = sql<boolean>`exists (
  select 1 from users u join lawyer_profiles lp on lp.user_id = u.id
  where u.id = ${legalSources.reviewedBy} and u.is_platform_admin and u.role = 'lawyer'
    and lp.verified and lp.verification_status = 'verified'
    and ${legalSources.reviewedAt} >= lp.verification_reviewed_at
)`;

async function requirePlatformAdmin(req: any, res: any): Promise<{ userId: number; qualifiedLawyer: boolean } | null> {
  const userId = req.session?.userId;
  if (!userId) {
    res.status(401).json({ error: "Not authenticated" });
    return null;
  }
  const [user] = await db.select({ role: users.role, isPlatformAdmin: users.isPlatformAdmin })
    .from(users).where(eq(users.id, userId));
  if (!user?.isPlatformAdmin) {
    res.status(403).json({ error: "Platform staff access required" });
    return null;
  }
  if (user.role !== "lawyer") return { userId, qualifiedLawyer: false };
  const [profile] = await db.select({ verified: lawyerProfiles.verified })
    .from(lawyerProfiles).where(and(eq(lawyerProfiles.userId, userId), eq(lawyerProfiles.verificationStatus, "verified"), isNotNull(lawyerProfiles.verificationReviewedAt)));
  return { userId, qualifiedLawyer: profile?.verified === true };
}

function parseId(value: string): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function reviewMaterial(source: LegalSourceReviewMaterial, chunks: LegalSourceReviewChunk[]) {
  return legalSourceReviewDigest(source, chunks);
}

function isOfficialGovernmentUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && (url.hostname === "gov.in" || url.hostname.endsWith(".gov.in")
        || url.hostname === "nic.in" || url.hostname.endsWith(".nic.in"));
  } catch {
    return false;
  }
}

router.get("/legal-sources", async (req, res): Promise<void> => {
  const reviewer = await requirePlatformAdmin(req, res);
  if (!reviewer) return;
  try {
    const sources = await db.select({
      id: legalSources.id,
      title: legalSources.title,
      citation: legalSources.citation,
      officialUrl: legalSources.officialUrl,
      sourceAsOf: legalSources.sourceAsOf,
      status: legalSources.status,
      reviewedAt: legalSources.reviewedAt,
      reviewNote: legalSources.reviewNote,
      reviewerCurrent,
      chunkCount: db.$count(legalSourceChunks, eq(legalSourceChunks.sourceId, legalSources.id)),
    }).from(legalSources).orderBy(desc(legalSources.createdAt));
    res.setHeader("Cache-Control", "no-store");
    const now = new Date();
    res.json({
      qualifiedLawyer: reviewer.qualifiedLawyer,
      sources: sources.map((source) => ({
        ...source,
        reviewDue: source.status === "active" && (!source.reviewerCurrent || legalSourceNeedsReview(source.reviewedAt, now)),
      })),
    });
  } catch (err) {
    req.log.error({ err }, "Legal source queue lookup failed");
    res.status(500).json({ error: "The legal source queue is unavailable." });
  }
});

router.get("/legal-sources/:id", async (req, res): Promise<void> => {
  const reviewer = await requirePlatformAdmin(req, res);
  if (!reviewer) return;
  const sourceId = parseId(req.params.id);
  if (!sourceId) { res.status(400).json({ error: "Invalid legal source ID." }); return; }

  try {
    const [source] = await db.select({ ...getTableColumns(legalSources), reviewerCurrent }).from(legalSources).where(eq(legalSources.id, sourceId));
    if (!source) { res.status(404).json({ error: "Legal source not found." }); return; }
    const chunks = await db.select({
      ordinal: legalSourceChunks.ordinal,
      section: legalSourceChunks.section,
      heading: legalSourceChunks.heading,
      content: legalSourceChunks.content,
    }).from(legalSourceChunks).where(eq(legalSourceChunks.sourceId, sourceId)).orderBy(asc(legalSourceChunks.ordinal));
    const history = await db.select({
      id: legalSourceReviews.id,
      reviewerUserId: legalSourceReviews.reviewerUserId,
      reviewerName: users.name,
      previousStatus: legalSourceReviews.previousStatus,
      newStatus: legalSourceReviews.newStatus,
      reviewedContentSha256: legalSourceReviews.reviewedContentSha256,
      reviewNote: legalSourceReviews.reviewNote,
      createdAt: legalSourceReviews.createdAt,
    }).from(legalSourceReviews)
      .leftJoin(users, eq(users.id, legalSourceReviews.reviewerUserId))
      .where(eq(legalSourceReviews.sourceId, sourceId))
      .orderBy(desc(legalSourceReviews.createdAt));
    const material: LegalSourceReviewMaterial = {
      title: source.title,
      citation: source.citation,
      officialUrl: source.officialUrl,
      jurisdiction: source.jurisdiction,
      sourceAsOf: source.sourceAsOf,
    };
    const currentDigest = reviewMaterial(material, chunks);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      source,
      chunks,
      currentDigest,
      integrityMatches: source.reviewedContentSha256 === currentDigest,
      reviewDue: source.status === "active" && (!source.reviewerCurrent || legalSourceNeedsReview(source.reviewedAt)),
      reviewWindowDays: LEGAL_SOURCE_REVIEW_DAYS,
      qualifiedLawyer: reviewer.qualifiedLawyer,
      history: history.map(entry => ({
        ...entry,
        reviewerName: entry.reviewerName && containsPrivateEnrollmentData(entry.reviewerName)
          ? "[Sensitive information removed]" : entry.reviewerName,
      })),
    });
  } catch (err) {
    req.log.error({ err, sourceId }, "Legal source detail lookup failed");
    res.status(500).json({ error: "The legal source could not be loaded." });
  }
});

router.post("/legal-sources/:id/review", async (req, res): Promise<void> => {
  const reviewer = await requirePlatformAdmin(req, res);
  if (!reviewer) return;
  const sourceId = parseId(req.params.id);
  if (!sourceId) { res.status(400).json({ error: "Invalid legal source ID." }); return; }
  const status = req.body?.status;
  if (status !== "active" && status !== "archived") {
    res.status(400).json({ error: "Choose whether to activate or archive this source." });
    return;
  }
  if (status === "active" && !reviewer.qualifiedLawyer) {
    res.status(403).json({ error: "Activation requires a platform administrator whose advocate enrollment has been reviewed." });
    return;
  }
  const expectedDigest = typeof req.body?.expectedDigest === "string" ? req.body.expectedDigest : "";
  const reviewNote = typeof req.body?.reviewNote === "string" ? req.body.reviewNote.trim() : "";
  const confirmed = req.body?.confirmed === true;
  if (!/^[a-f0-9]{64}$/.test(expectedDigest)) {
    res.status(400).json({ error: "Reload the source before saving this review." });
    return;
  }
  if (reviewNote.length < 30 || reviewNote.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(reviewNote)) {
    res.status(400).json({ error: "Add a review note between 30 and 2,000 characters." });
    return;
  }
  if (status === "active" && !confirmed) {
    res.status(400).json({ error: "Confirm that you checked the displayed text against the cited official source and version." });
    return;
  }

  try {
    const outcome = await db.transaction(async (tx) => {
      const [source] = await tx.select().from(legalSources).where(eq(legalSources.id, sourceId)).for("update");
      if (!source) return { kind: "missing" as const };
      const chunks = await tx.select({
        ordinal: legalSourceChunks.ordinal,
        section: legalSourceChunks.section,
        heading: legalSourceChunks.heading,
        content: legalSourceChunks.content,
      }).from(legalSourceChunks).where(eq(legalSourceChunks.sourceId, sourceId)).orderBy(asc(legalSourceChunks.ordinal));
      if (status === "active" && (!chunks.length || !chunks.some((chunk) => chunk.content.trim()))) {
        return { kind: "empty" as const };
      }
      if (status === "active" && (!source.sourceAsOf || !isOfficialGovernmentUrl(source.officialUrl))) {
        return { kind: "source_metadata" as const };
      }
      if (status === "active") {
        const [qualifiedReviewer] = await tx.select({ userId: users.id })
          .from(users)
          .innerJoin(lawyerProfiles, eq(lawyerProfiles.userId, users.id))
          .where(and(
            eq(users.id, reviewer.userId),
            eq(users.isPlatformAdmin, true),
            eq(users.role, "lawyer"),
            eq(lawyerProfiles.verified, true),
            eq(lawyerProfiles.verificationStatus, "verified"),
            isNotNull(lawyerProfiles.verificationReviewedAt),
          )).for("share");
        if (!qualifiedReviewer) return { kind: "ineligible" as const };
      }
      const currentDigest = legalSourceReviewDigest({
        title: source.title,
        citation: source.citation,
        officialUrl: source.officialUrl,
        jurisdiction: source.jurisdiction,
        sourceAsOf: source.sourceAsOf,
      }, chunks);
      if (currentDigest !== expectedDigest) return { kind: "changed" as const };

      const now = new Date();
      const [updated] = await tx.update(legalSources).set({
        status,
        reviewedBy: reviewer.userId,
        reviewedAt: now,
        reviewedContentSha256: currentDigest,
        reviewNote,
      }).where(eq(legalSources.id, sourceId)).returning({ id: legalSources.id, status: legalSources.status, reviewedAt: legalSources.reviewedAt });
      await tx.insert(legalSourceReviews).values({
        sourceId,
        reviewerUserId: reviewer.userId,
        previousStatus: source.status,
        newStatus: status,
        reviewedContentSha256: currentDigest,
        reviewNote,
      });
      return { kind: "updated" as const, source: updated };
    });

    if (outcome.kind === "missing") { res.status(404).json({ error: "Legal source not found." }); return; }
    if (outcome.kind === "changed") { res.status(409).json({ error: "The source changed after you opened it. Reload and review the current text." }); return; }
    if (outcome.kind === "empty") { res.status(400).json({ error: "A source without extracted text cannot be activated." }); return; }
    if (outcome.kind === "source_metadata") { res.status(400).json({ error: "Activation requires an HTTPS Indian government source and a stated source version." }); return; }
    if (outcome.kind === "ineligible") { res.status(403).json({ error: "Reviewer eligibility changed. Only a verified lawyer who is also platform staff can activate sources." }); return; }
    res.json(outcome.source);
  } catch (err) {
    req.log.error({ err, sourceId }, "Legal source review failed");
    res.status(500).json({ error: "The legal source review could not be saved." });
  }
});

export default router;

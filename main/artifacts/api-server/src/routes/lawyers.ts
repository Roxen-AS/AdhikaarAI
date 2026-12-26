import { Router, type IRouter } from "express";
import { and, arrayContains, asc, desc, eq } from "drizzle-orm";
import { db, users, lawyerProfiles, connections } from "@workspace/db";
import { activePlan, planEntitlements, type AccountRole } from "../plans";
import { PRACTICE_AREAS, INDIAN_STATES } from "../lib/lawyer-profile-options";
import { containsPrivateEnrollmentData } from "../lib/chat-privacy";
import { isLawyerDirectoryEnabled, sendLawyerDirectoryUnavailable } from "../lib/lawyer-directory-gate";

const router: IRouter = Router();

// Both public endpoints share this allowlist. Enrollment fields belong to the private review flow.
const publicLawyerFields = {
  userId: users.id,
  name: users.name,
  verified: lawyerProfiles.verified,
  yearsPractice: lawyerProfiles.yearsPractice,
  profilePicUrl: lawyerProfiles.profilePicUrl,
  consultationFee: lawyerProfiles.consultationFee,
  bio: lawyerProfiles.bio,
  city: lawyerProfiles.city,
  state: lawyerProfiles.state,
  practiceAreas: lawyerProfiles.practiceAreas,
} as const;

type DirectoryRow = {
  userId: number; name: string; bio: string | null; city: string | null;
  state: string | null; practiceAreas: string[]; profilePicUrl: string | null;
};
const photoId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Legacy rows may predate validation. Omit risky public text on read without
// overwriting the lawyer's private copy or changing result limits or order.
function directoryProfile<T extends DirectoryRow>(row: T) {
  const prefix = `/api/storage/objects/uploads/${row.userId}/`;
  return {
    ...row,
    state: row.state && INDIAN_STATES.has(row.state) ? row.state : null,
    practiceAreas: row.practiceAreas.filter(area => PRACTICE_AREAS.has(area)),
    profilePicUrl: row.profilePicUrl?.startsWith(prefix) && photoId.test(row.profilePicUrl.slice(prefix.length))
      ? row.profilePicUrl : null,
    name: containsPrivateEnrollmentData(row.name) ? "Advocate" : row.name,
    bio: row.bio && containsPrivateEnrollmentData(row.bio) ? null : row.bio,
    city: row.city && containsPrivateEnrollmentData(row.city) ? null : row.city,
  };
}

router.get("/lawyers", async (req, res): Promise<void> => {
  if (!isLawyerDirectoryEnabled()) { sendLawyerDirectoryUnavailable(res); return; }
  try {
    const stateParam = req.query["state"];
    const areaParam = req.query["area"];
    if ((stateParam !== undefined && (typeof stateParam !== "string" || stateParam.length > 80))
      || (areaParam !== undefined && (typeof areaParam !== "string" || areaParam.length > 80))) {
      res.status(400).json({ error: "Invalid directory filters" });
      return;
    }
    const stateFilter = typeof stateParam === "string" && stateParam ? stateParam : undefined;
    const areaFilter = typeof areaParam === "string" && areaParam ? areaParam : undefined;

    const viewer = req.session?.userId
      ? (await db.select({
          role: users.role,
          subscriptionPlan: users.subscriptionPlan,
          subscriptionStatus: users.subscriptionStatus,
          subscriptionEndsAt: users.subscriptionEndsAt,
        }).from(users).where(eq(users.id, req.session.userId)))[0]
      : undefined;
    const viewerRole: AccountRole = viewer?.role === "lawyer" ? "lawyer" : "citizen";
    const viewerTier = activePlan(viewer ?? {});
    const resultLimit = viewerRole === "citizen"
      ? planEntitlements(viewerRole, viewerTier).lawyersPerSearch
      : 100;

    const filters = [eq(lawyerProfiles.verified, true), eq(lawyerProfiles.verificationStatus, "verified")];
    if (stateFilter) filters.push(eq(lawyerProfiles.state, stateFilter));
    if (areaFilter) filters.push(arrayContains(lawyerProfiles.practiceAreas, [areaFilter]));

    // Match the requested filters first, then sort by years in practice. Plan tier
    // only limits how many results are returned; it never changes their order.
    const ranked = await db.select(publicLawyerFields).from(lawyerProfiles)
      .innerJoin(users, eq(users.id, lawyerProfiles.userId))
      .where(and(...filters))
      .orderBy(desc(lawyerProfiles.yearsPractice), asc(users.id))
      .limit(resultLimit + 1);

    res.set("X-Plan-Tier", viewerTier);
    res.set("X-Plan-Result-Limit", String(resultLimit));
    res.set("X-Directory-Has-More", String(ranked.length > resultLimit));
    res.json(ranked.slice(0, resultLimit).map(directoryProfile));
  } catch (err) {
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/lawyers/:id", async (req, res): Promise<void> => {
  if (!isLawyerDirectoryEnabled()) { sendLawyerDirectoryUnavailable(res); return; }
  const lawyerUserId = Number(req.params["id"]);
  const viewerUserId = req.session?.userId;

  try {
    const [row] = await db.select(publicLawyerFields)
      .from(lawyerProfiles)
      .innerJoin(users, eq(users.id, lawyerProfiles.userId))
      .where(and(eq(lawyerProfiles.userId, lawyerUserId), eq(lawyerProfiles.verified, true), eq(lawyerProfiles.verificationStatus, "verified")));

    if (!row) { res.status(404).json({ error: "Lawyer not found" }); return; }

    let isConnected = false;
    if (viewerUserId) {
      const [conn] = await db.select({ id: connections.id }).from(connections).where(
        and(eq(connections.citizenId, viewerUserId), eq(connections.lawyerId, lawyerUserId), eq(connections.status, "connected"))
      );
      isConnected = !!conn;
    }

    res.json({
      ...directoryProfile(row),
      isConnected,
    });
  } catch (err) {
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;

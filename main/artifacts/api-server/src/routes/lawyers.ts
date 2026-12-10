import { Router, type IRouter } from "express";
import { and, arrayContains, asc, desc, eq } from "drizzle-orm";
import { db, users, lawyerProfiles, connections } from "@workspace/db";
import { activePlan, planEntitlements, type AccountRole } from "../plans";
import { isLawyerDirectoryEnabled, sendLawyerDirectoryUnavailable } from "../lib/lawyer-directory-gate";

const router: IRouter = Router();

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

    const filters = [eq(lawyerProfiles.verified, true)];
    if (stateFilter) filters.push(eq(lawyerProfiles.state, stateFilter));
    if (areaFilter) filters.push(arrayContains(lawyerProfiles.practiceAreas, [areaFilter]));

    // Match the requested filters first, then sort by years in practice. Plan tier
    // only limits how many results are returned; it never changes their order.
    const ranked = await db.select({
      userId: users.id,
      name: users.name,
      barCouncil: lawyerProfiles.barCouncil,
      verified: lawyerProfiles.verified,
      yearsPractice: lawyerProfiles.yearsPractice,
      profilePicUrl: lawyerProfiles.profilePicUrl,
      consultationFee: lawyerProfiles.consultationFee,
      bio: lawyerProfiles.bio,
      city: lawyerProfiles.city,
      state: lawyerProfiles.state,
      practiceAreas: lawyerProfiles.practiceAreas,
    }).from(lawyerProfiles)
      .innerJoin(users, eq(users.id, lawyerProfiles.userId))
      .where(and(...filters))
      .orderBy(desc(lawyerProfiles.yearsPractice), asc(users.id))
      .limit(resultLimit + 1);

    res.set("X-Plan-Tier", viewerTier);
    res.set("X-Plan-Result-Limit", String(resultLimit));
    res.set("X-Directory-Has-More", String(ranked.length > resultLimit));
    res.json(ranked.slice(0, resultLimit).map((row) => ({
      userId: row.userId,
      name: row.name,
      barCouncil: row.barCouncil,
      verified: row.verified,
      yearsPractice: row.yearsPractice,
      profilePicUrl: row.profilePicUrl,
      consultationFee: row.consultationFee,
      bio: row.bio,
      city: row.city,
      state: row.state,
      practiceAreas: row.practiceAreas,
    })));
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
    const [row] = await db
      .select({
        userId: users.id,
        name: users.name,
        barCouncil: lawyerProfiles.barCouncil,
        verified: lawyerProfiles.verified,
        yearsPractice: lawyerProfiles.yearsPractice,
        profilePicUrl: lawyerProfiles.profilePicUrl,
        consultationFee: lawyerProfiles.consultationFee,
        bio: lawyerProfiles.bio,
        city: lawyerProfiles.city,
        state: lawyerProfiles.state,
        practiceAreas: lawyerProfiles.practiceAreas,
      })
      .from(lawyerProfiles)
      .innerJoin(users, eq(users.id, lawyerProfiles.userId))
      .where(and(eq(lawyerProfiles.userId, lawyerUserId), eq(lawyerProfiles.verified, true)));

    if (!row) { res.status(404).json({ error: "Lawyer not found" }); return; }

    let isConnected = false;
    if (viewerUserId) {
      const [conn] = await db.select({ id: connections.id }).from(connections).where(
        and(eq(connections.citizenId, viewerUserId), eq(connections.lawyerId, lawyerUserId), eq(connections.status, "connected"))
      );
      isConnected = !!conn;
    }

    res.json({
      ...row,
      isConnected,
    });
  } catch (err) {
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;

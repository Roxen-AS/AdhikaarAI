import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import { db, monthlyUsage, users } from "@workspace/db";
import { activePlan, planEntitlements, publicPlans, type AccountRole } from "../plans";
import { isLawyerDirectoryEnabled } from "../lib/lawyer-directory-gate";

const router: IRouter = Router();

router.get("/plans/me", async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Not authenticated" }); return; }

  try {
    const [user] = await db.select({
      role: users.role,
      subscriptionPlan: users.subscriptionPlan,
      subscriptionStatus: users.subscriptionStatus,
      subscriptionEndsAt: users.subscriptionEndsAt,
    }).from(users).where(eq(users.id, userId));
    if (!user) { res.status(401).json({ error: "Not authenticated" }); return; }

    const role: AccountRole = user.role === "lawyer" ? "lawyer" : "citizen";
    const tier = activePlan(user);
    const now = new Date();
    const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
    const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const [usage] = await db.select({ aiRequests: monthlyUsage.aiRequests }).from(monthlyUsage)
      .where(and(eq(monthlyUsage.userId, userId), eq(monthlyUsage.periodStart, periodStart)));
    const entitlement = planEntitlements(role, tier);

    res.json({
      role,
      currentPlan: tier,
      monthlyAiRequests: {
        used: usage?.aiRequests ?? 0,
        limit: entitlement.monthlyAiRequests,
        remaining: Math.max(0, entitlement.monthlyAiRequests - (usage?.aiRequests ?? 0)),
        resetsAt: periodEnd.toISOString(),
      },
      lawyersPerSearch: role === "citizen" ? entitlement.lawyersPerSearch : null,
      plans: publicPlans(role),
      lawyerDirectoryAvailable: isLawyerDirectoryEnabled(),
      upgradeAvailable: false,
      upgradeMessage: "Paid plans are not available yet. Monthly prices and a verified payment flow have not been configured.",
    });
  } catch (err) {
    req.log.error({ err }, "Plan lookup failed");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;

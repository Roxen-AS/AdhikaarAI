import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import { db, monthlyUsage, users } from "@workspace/db";
import { activePlan, planEntitlements, publicPlans, type AccountRole } from "../plans";
import { isLawyerDirectoryEnabled } from "../lib/lawyer-directory-gate";

import { recoverSandboxCheckout, cancelSandboxCheckout, createSandboxCheckout, sandboxCheckoutPlans, sandboxCheckoutStatus } from "../lib/razorpay-checkout";
import { enforceRateLimits } from "./rate-limit";

const router: IRouter = Router();

router.post("/plans/sandbox-checkout", async (req, res): Promise<void> => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Not authenticated" }); return; }
  const origin = req.get("Origin");
  if (!origin || origin === "https://localhost" || origin === "capacitor://localhost") {
    res.status(403).json({ error: "Sandbox checkout is available on the web only." }); return;
  }
  const { tier, expectedAmountPaise, confirm } = req.body ?? {};
  if ((tier !== "pro" && tier !== "max" && tier !== "ultra") || !Number.isSafeInteger(expectedAmountPaise) || expectedAmountPaise <= 0 || confirm !== true) {
    res.status(400).json({ error: "Confirm the sandbox plan and displayed price." }); return;
  }
  try {
    if (!sandboxCheckoutPlans(process.env)) { res.status(503).json({ error: "Sandbox checkout is unavailable." }); return; }
    if (await enforceRateLimits(req, res, [{ scope: "billing:sandbox", identifier: String(userId), maxAttempts: 10, windowSeconds: 3600 }])) return;
    const result = await createSandboxCheckout(userId, tier, expectedAmountPaise, process.env);
    if (result.status === "ready") { res.json(result); return; }
    if (result.status === "forbidden") { res.status(403).json({ error: "Platform staff access required." }); return; }
    if (result.status === "price_changed") { res.status(409).json({ error: "Plan price changed. Reload plans before continuing." }); return; }
    if (result.status === "review_required") { res.status(409).json({ error: "A sandbox checkout needs review before another can be created." }); return; }
    res.status(503).json({ error: "Sandbox checkout is unavailable." });
  } catch (err) {
    req.log.error({ err }, "Sandbox checkout initiation failed");
    res.status(503).json({ error: "Sandbox checkout could not be confirmed. Contact support before retrying." });
  }
});

router.post("/plans/sandbox-recover", async (req, res): Promise<void> => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Not authenticated" }); return; }
  const origin = req.get("Origin");
  if (!origin || origin === "https://localhost" || origin === "capacitor://localhost") {
    res.status(403).json({ error: "Sandbox recovery is available on the web only." }); return;
  }
  const { subscriptionId } = req.body ?? {};
  if (typeof subscriptionId !== "string" || !/^sub_[A-Za-z0-9]{1,96}$/.test(subscriptionId)) {
    res.status(400).json({ error: "Enter a Razorpay test subscription ID." }); return;
  }
  try {
    if (await enforceRateLimits(req, res, [{ scope: "billing:sandbox-recover", identifier: String(userId), maxAttempts: 10, windowSeconds: 3600 }])) return;
    const result = await recoverSandboxCheckout(userId, subscriptionId, process.env);
    if (result === "linked") { res.json({ status: "linked" }); return; }
    if (result === "forbidden") { res.status(403).json({ error: "Platform staff access required." }); return; }
    if (result === "review_required") { res.status(409).json({ error: "Could not match this subscription. Check the attempt reference and test plan in Razorpay." }); return; }
    res.status(503).json({ error: "Sandbox recovery is unavailable." });
  } catch {
    res.status(503).json({ error: "Could not confirm the test subscription. Refresh status before retrying." });
  }
});

router.post("/plans/sandbox-cancel", async (req, res): Promise<void> => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Not authenticated" }); return; }
  const origin = req.get("Origin");
  if (!origin || origin === "https://localhost" || origin === "capacitor://localhost") {
    res.status(403).json({ error: "Sandbox cancellation is available on the web only." }); return;
  }
  const { subscriptionId, confirm } = req.body ?? {};
  if (typeof subscriptionId !== "string" || !/^sub_[A-Za-z0-9]{1,96}$/.test(subscriptionId) || confirm !== true) {
    res.status(400).json({ error: "Confirm the test subscription to cancel." }); return;
  }
  try {
    if (await enforceRateLimits(req, res, [{ scope: "billing:sandbox-cancel", identifier: String(userId), maxAttempts: 10, windowSeconds: 3600 }])) return;
    const result = await cancelSandboxCheckout(userId, subscriptionId, process.env);
    if (result === "cancelled") { res.json({ status: "cancelled" }); return; }
    if (result === "forbidden" || result === "not_found") { res.status(403).json({ error: "Test subscription unavailable for this account." }); return; }
    res.status(503).json({ error: "Cancellation could not be confirmed. Check Razorpay before retrying." });
  } catch (err) {
    req.log.error({ err }, "Sandbox cancellation failed");
    res.status(503).json({ error: "Cancellation could not be confirmed. Check Razorpay before retrying." });
  }
});

router.get("/plans/me", async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Not authenticated" }); return; }

  try {
    const [user] = await db.select({
      role: users.role,
      isPlatformAdmin: users.isPlatformAdmin,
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
      sandboxCheckout: user.isPlatformAdmin ? await sandboxCheckoutStatus(userId) : null,
      sandboxPlans: user.isPlatformAdmin ? (sandboxCheckoutPlans(process.env) ?? []).filter(plan => plan.role === role).map(({ tier, amountPaise }) => ({ tier, amountPaise })) : [],
      upgradeAvailable: false,
      upgradeMessage: "Paid checkout will open after payment verification and billing setup are complete.",
    });
  } catch (err) {
    req.log.error({ err }, "Plan lookup failed");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;

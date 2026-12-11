import { Router, type IRouter } from "express";
import { eq, desc } from "drizzle-orm";
import { db, wallets, walletTransactions } from "@workspace/db";

const router: IRouter = Router();

function requireAuth(req: any, res: any): boolean {
  if (!req.session?.userId) { res.status(401).json({ error: "Not authenticated" }); return false; }
  return true;
}

router.get("/wallet", async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  if (!requireAuth(req, res)) return;
  const userId = req.session!.userId!;

  try {
    const [wallet] = await db.select({ balance: wallets.balance }).from(wallets).where(eq(wallets.userId, userId));
    const transactions = await db.select().from(walletTransactions)
      .where(eq(walletTransactions.userId, userId))
      .orderBy(desc(walletTransactions.createdAt))
      .limit(50);

    res.json({ balance: wallet?.balance ?? 0, transactions });
  } catch (err) {
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/wallet/topup", async (req, res): Promise<void> => {
  if (!requireAuth(req, res)) return;
  res.status(503).json({ error: "Wallet top-ups are unavailable until a payment provider is configured." });
});

router.post("/wallet/withdraw", async (req, res): Promise<void> => {
  if (!requireAuth(req, res)) return;
  res.status(503).json({ error: "Withdrawals are unavailable until a payout provider is configured." });
});

router.post("/wallet/pay-consultation", async (req, res): Promise<void> => {
  if (!requireAuth(req, res)) return;
  res.status(503).json({ error: "Consultation payments are unavailable until a verified payment flow is configured." });
});

export default router;

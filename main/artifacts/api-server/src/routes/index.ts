import { Router, type IRouter } from "express";
import healthRouter from "./health";
import openaiRouter from "./openai";
import authRouter, { hasCurrentLegalAcceptance, legalAcceptanceReminder } from "./auth";
import lawyerRouter from "./lawyer";
import lawyersRouter from "./lawyers";
import connectionsRouter from "./connections";
import walletRouter from "./wallet";
import storageRouter from "./storage";
import verificationRouter from "./verification";
import plansRouter from "./plans";
import legalSourcesRouter from "./legal-sources";
import supportRouter from "./support";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use((req, res, next) => {
  // Keep account recovery, deletion, sign-out, and support intake reachable.
  const personalSupport = req.path === "/support" || req.path === "/support/mine";
  if (req.session.userId && !personalSupport && !hasCurrentLegalAcceptance(req.session.legalAcceptanceVersion)) {
    res.status(428).json(legalAcceptanceReminder);
    return;
  }
  next();
});
router.use(openaiRouter);
router.use(lawyerRouter);
router.use(lawyersRouter);
router.use(connectionsRouter);
router.use(walletRouter);
router.use(storageRouter);
router.use(verificationRouter);
router.use(plansRouter);
router.use(legalSourcesRouter);
router.use(supportRouter);

export default router;

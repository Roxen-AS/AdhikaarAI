import { containsExplicitChatSecret, containsPrivateEnrollmentData } from "../lib/chat-privacy";
import { Router, type IRouter } from "express";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db, supportRequestEvents, supportRequests, users } from "@workspace/db";
import { isAuthEmailConfigured, sendAuthEmail, supportInboxAddress } from "../lib/auth-email";
import { enforceRateLimits } from "./rate-limit";

const router: IRouter = Router();
const CATEGORIES = new Set(["account", "privacy", "lawyer", "safety", "billing", "other"]);
const STATUSES = new Set(["open", "in_review", "resolved"]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

function requireAuth(req: any, res: any): number | null {
  const userId = req.session?.userId;
  if (!userId) {
    res.status(401).json({ error: "Sign in to submit or track an in-app request." });
    return null;
  }
  return userId;
}

async function requirePlatformAdmin(req: any, res: any): Promise<number | null> {
  const userId = req.session?.userId;
  if (!userId) {
    res.status(401).json({ error: "Not authenticated" });
    return null;
  }
  const [user] = await db.select({ isPlatformAdmin: users.isPlatformAdmin })
    .from(users).where(eq(users.id, userId));
  if (!user?.isPlatformAdmin) {
    res.status(403).json({ error: "Platform staff access required" });
    return null;
  }
  return userId;
}

function isPlainText(value: unknown, min: number, max: number): value is string {
  return typeof value === "string" && value.trim().length >= min && value.trim().length <= max
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
}

const maskedContent = "[Sensitive information removed]";

function sensitiveTicket(subject: string, description: string) {
  return containsExplicitChatSecret(subject) || containsExplicitChatSecret(description)
    || containsExplicitChatSecret(subject + " " + description);
}

function visibleTicket<T extends { subject: string; description: string }>(ticket: T) {
  return sensitiveTicket(ticket.subject, ticket.description)
    ? { ...ticket, subject: maskedContent, description: maskedContent }
    : ticket;
}

function visibleEvent<T extends { publicMessage: string | null }>(event: T) {
  return event.publicMessage && containsExplicitChatSecret(event.publicMessage)
    ? { ...event, publicMessage: maskedContent }
    : event;
}

function canSubmitSupportRequest(): boolean {
  return process.env.NODE_ENV !== "production" || Boolean(supportInboxAddress() && isAuthEmailConfigured());
}

router.get("/support/mine", async (req, res): Promise<void> => {
  const userId = requireAuth(req, res);
  if (!userId) return;
  try {
    const requests = await db.select({
      id: supportRequests.id,
      category: supportRequests.category,
      subject: supportRequests.subject,
      description: supportRequests.description,
      status: supportRequests.status,
      acknowledgedAt: supportRequests.acknowledgedAt,
      resolvedAt: supportRequests.resolvedAt,
      createdAt: supportRequests.createdAt,
      updatedAt: supportRequests.updatedAt,
    }).from(supportRequests)
      .where(eq(supportRequests.userId, userId))
      .orderBy(desc(supportRequests.createdAt))
      .limit(100);
    const events = requests.length
      ? await db.select({
          id: supportRequestEvents.id,
          requestId: supportRequestEvents.requestId,
          fromStatus: supportRequestEvents.fromStatus,
          toStatus: supportRequestEvents.toStatus,
          publicMessage: supportRequestEvents.publicMessage,
          createdAt: supportRequestEvents.createdAt,
        }).from(supportRequestEvents)
          .where(inArray(supportRequestEvents.requestId, requests.map((item) => item.id)))
          .orderBy(desc(supportRequestEvents.createdAt))
      : [];
    res.json({ requests: requests.map(visibleTicket), events: events.map(visibleEvent), submissionAvailable: canSubmitSupportRequest() });
  } catch (err) {
    req.log.error({ err, userId }, "Support request lookup failed");
    res.status(500).json({ error: "Your support requests are unavailable." });
  }
});

router.post("/support", async (req, res): Promise<void> => {
  const userId = requireAuth(req, res);
  if (!userId) return;
  const { category, subject, description, submissionId } = req.body ?? {};
  if (typeof category !== "string" || !CATEGORIES.has(category)
    || !isPlainText(subject, 4, 120) || !isPlainText(description, 20, 4000)) {
    res.status(400).json({ error: "Choose a request type, use a 4–120 character subject, and describe the issue in 20–4,000 characters." });
    return;
  }
  if (sensitiveTicket(subject, description)) {
    res.status(400).json({ error: "Remove passwords, verification codes, identity numbers and payment credentials before submitting your request." });
    return;
  }
  if (submissionId !== undefined && (typeof submissionId !== "string" || !UUID_PATTERN.test(submissionId))) {
    res.status(400).json({ error: "Invalid support submission ID." });
    return;
  }
  const requestId: string = submissionId?.toLowerCase() ?? randomUUID();
  const reference = `ADH-${requestId.slice(0, 8).toUpperCase()}`;
  const returnExisting = async () => {
    const [existing] = await db.select({
      category: supportRequests.category,
      subject: supportRequests.subject,
      description: supportRequests.description,
      status: supportRequests.status,
      acknowledgedAt: supportRequests.acknowledgedAt,
    }).from(supportRequests).where(and(eq(supportRequests.id, requestId), eq(supportRequests.userId, userId)));
    if (!existing) return false;
    if (existing.category !== category || existing.subject !== subject.trim() || existing.description !== description.trim()) {
      res.status(409).json({ error: "This submission ID was already used for a different request." });
    } else {
      res.json({ id: requestId, reference, status: existing.status, acknowledgedAt: existing.acknowledgedAt });
    }
    return true;
  };

  try {
    const [user] = await db.select({ email: users.email, emailVerified: users.emailVerified })
      .from(users).where(eq(users.id, userId));
    if (!user?.emailVerified) {
      res.status(403).json({ error: "Verify your account email before submitting an in-app support request." });
      return;
    }
    if (submissionId && await returnExisting()) return;
    if (!canSubmitSupportRequest()) {
      res.status(503).json({ error: "In-app support is not accepting requests until a monitored inbox and transactional email are configured. Use the published support contact instead." });
      return;
    }
    const clientIp = req.ip ?? req.socket?.remoteAddress ?? "unknown";
    if (await enforceRateLimits(req, res, [
      { scope: "support:create:user", identifier: String(userId), maxAttempts: 5, windowSeconds: 86_400 },
      { scope: "support:create:ip", identifier: clientIp, maxAttempts: 20, windowSeconds: 86_400 },
    ])) return;

    const now = new Date();
    const created = await db.transaction(async (tx) => {
      const [inserted] = await tx.insert(supportRequests).values({
        id: requestId,
        userId,
        category,
        subject: subject.trim(),
        description: description.trim(),
        status: "open",
        acknowledgedAt: now,
        createdAt: now,
        updatedAt: now,
      }).onConflictDoNothing({ target: supportRequests.id }).returning({ id: supportRequests.id });
      if (!inserted) return false;
      await tx.insert(supportRequestEvents).values({
        requestId,
        actorUserId: userId,
        fromStatus: null,
        toStatus: "open",
        publicMessage: "Your request was received and is awaiting review.",
        createdAt: now,
      });
      return true;
    });
    if (!created) {
      if (!await returnExisting()) res.status(409).json({ error: "This submission ID is already in use." });
      return;
    }

    const inbox = supportInboxAddress();
    if (inbox) {
      const notification = {
        subject: `New Adhikaar.AI support request ${reference}`,
        text: `A support request was submitted. Reference: ${reference}. Sign in to the Adhikaar.AI platform staff queue to review it. The request text is not included in this notification.`,
        html: `<p>A support request was submitted.</p><p>Reference: <strong>${reference}</strong></p><p>Sign in to the Adhikaar.AI platform staff queue to review it. The request text is not included in this notification.</p>`,
      };
      const [staffEmail, receipt] = await Promise.allSettled([
        sendAuthEmail({ to: inbox, ...notification }),
        sendAuthEmail({ to: user.email, subject: `We received your Adhikaar.AI request ${reference}`, text: `We received your request. Reference: ${reference}. Sign in to Support & Contact to track its status. Do not reply with passwords, OTPs, Aadhaar numbers or full payment details.`, html: `<p>We received your request.</p><p>Reference: <strong>${reference}</strong></p><p>Sign in to Support &amp; Contact to track its status. Do not reply with passwords, OTPs, Aadhaar numbers or full payment details.</p>` }),
      ]);
      if (staffEmail.status === "rejected") req.log.error({ requestId }, "Support staff notification failed");
      if (receipt.status === "rejected") req.log.error({ requestId }, "Support receipt email failed");
    }
    res.status(201).json({ id: requestId, reference, status: "open", acknowledgedAt: now });
  } catch (err) {
    req.log.error({ err, userId }, "Support request submission failed");
    res.status(500).json({ error: "Your request could not be saved. Please try again or use the published support contact." });
  }
});

router.get("/support/admin", async (req, res): Promise<void> => {
  const staffId = await requirePlatformAdmin(req, res);
  if (!staffId) return;
  const view = req.query.view ?? "active";
  const pageParam = req.query.page ?? "1";
  const page = typeof pageParam === "string" ? Number(pageParam) : NaN;
  if ((view !== "active" && view !== "resolved") || !Number.isSafeInteger(page) || page < 1 || page > 10_000) {
    res.status(400).json({ error: "Invalid support queue view or page." });
    return;
  }
  const pageSize = 50;
  try {
    const requests = await db.select({
      id: supportRequests.id,
      userId: supportRequests.userId,
      userName: users.name,
      userEmail: users.email,
      category: supportRequests.category,
      subject: supportRequests.subject,
      description: supportRequests.description,
      status: supportRequests.status,
      acknowledgedAt: supportRequests.acknowledgedAt,
      resolvedAt: supportRequests.resolvedAt,
      createdAt: supportRequests.createdAt,
      updatedAt: supportRequests.updatedAt,
    }).from(supportRequests)
      .innerJoin(users, eq(users.id, supportRequests.userId))
      .where(view === "active" ? ne(supportRequests.status, "resolved") : eq(supportRequests.status, "resolved"))
      .orderBy(view === "active" ? asc(supportRequests.createdAt) : desc(supportRequests.updatedAt), asc(supportRequests.id))
      .limit(pageSize + 1)
      .offset((page - 1) * pageSize);
    res.json({ requests: requests.slice(0, pageSize).map(({ description, ...row }) => ({
      ...row,
      userName: containsPrivateEnrollmentData(row.userName) ? maskedContent : row.userName,
      subject: sensitiveTicket(row.subject, description) ? maskedContent : row.subject,
    })), hasNext: requests.length > pageSize && page < 10_000 });
  } catch (err) {
    req.log.error({ err, staffId }, "Support staff queue lookup failed");
    res.status(500).json({ error: "The support queue is unavailable." });
  }
});

router.get("/support/admin/:id", async (req, res): Promise<void> => {
  const staffId = await requirePlatformAdmin(req, res);
  if (!staffId) return;
  const requestId = req.params.id;
  if (!UUID_PATTERN.test(requestId)) { res.status(400).json({ error: "Invalid support reference." }); return; }
  try {
    const [request] = await db.select({
      id: supportRequests.id,
      userId: supportRequests.userId,
      userName: users.name,
      userEmail: users.email,
      category: supportRequests.category,
      subject: supportRequests.subject,
      description: supportRequests.description,
      status: supportRequests.status,
      acknowledgedAt: supportRequests.acknowledgedAt,
      resolvedAt: supportRequests.resolvedAt,
      createdAt: supportRequests.createdAt,
      updatedAt: supportRequests.updatedAt,
    }).from(supportRequests).innerJoin(users, eq(users.id, supportRequests.userId))
      .where(eq(supportRequests.id, requestId));
    if (!request) { res.status(404).json({ error: "Support request not found." }); return; }
    const events = await db.select({
      id: supportRequestEvents.id,
      fromStatus: supportRequestEvents.fromStatus,
      toStatus: supportRequestEvents.toStatus,
      publicMessage: supportRequestEvents.publicMessage,
      createdAt: supportRequestEvents.createdAt,
    }).from(supportRequestEvents).where(eq(supportRequestEvents.requestId, requestId))
      .orderBy(desc(supportRequestEvents.createdAt));
    res.json({
      request: {
        ...visibleTicket(request),
        userName: containsPrivateEnrollmentData(request.userName) ? maskedContent : request.userName,
      },
      events: events.map(visibleEvent),
    });
  } catch (err) {
    req.log.error({ err, requestId, staffId }, "Support request detail lookup failed");
    res.status(500).json({ error: "The support request could not be loaded." });
  }
});

router.post("/support/admin/:id/update", async (req, res): Promise<void> => {
  const staffId = await requirePlatformAdmin(req, res);
  if (!staffId) return;
  const requestId = req.params.id;
  if (!UUID_PATTERN.test(requestId)) { res.status(400).json({ error: "Invalid support reference." }); return; }
  const { status, message, expectedUpdatedAt } = req.body ?? {};
  if (typeof status !== "string" || !STATUSES.has(status) || !isPlainText(message, 10, 2000)) {
    res.status(400).json({ error: "Choose a valid status and add a public update of 10–2,000 characters." });
    return;
  }
  if (containsExplicitChatSecret(message)) {
    res.status(400).json({ error: "Remove credentials and identity numbers from the public update before saving." });
    return;
  }
  if (typeof expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(expectedUpdatedAt))) {
    res.status(400).json({ error: "Load the latest request details before saving an update." });
    return;
  }
  try {
    const updated = await db.transaction(async (tx) => {
      const [existing] = await tx.select({
        status: supportRequests.status,
        userId: supportRequests.userId,
        updatedAt: supportRequests.updatedAt,
      }).from(supportRequests)
        .where(eq(supportRequests.id, requestId)).for("update");
      if (!existing) return null;
      if (existing.updatedAt.toISOString() !== expectedUpdatedAt || existing.status === "resolved") return "conflict" as const;
      const now = new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1));
      await tx.update(supportRequests).set({
        status,
        updatedAt: now,
        resolvedAt: status === "resolved" ? now : null,
      }).where(eq(supportRequests.id, requestId));
      await tx.insert(supportRequestEvents).values({
        requestId,
        actorUserId: staffId,
        fromStatus: existing.status,
        toStatus: status,
        publicMessage: message.trim(),
        createdAt: now,
      });
      return { id: requestId, userId: existing.userId, status, updatedAt: now, resolvedAt: status === "resolved" ? now : null };
    });
    if (!updated) { res.status(404).json({ error: "Support request not found." }); return; }
    if (updated === "conflict") {
      res.status(409).json({ error: "This request changed or was resolved. Copy your draft if needed, then refresh the request before saving." });
      return;
    }
    const [owner] = await db.select({ email: users.email }).from(users).where(eq(users.id, updated.userId));
    if (owner) {
      const reference = `ADH-${requestId.slice(0, 8).toUpperCase()}`;
      const statusText = status === "in_review" ? "in review" : status;
      try {
        await sendAuthEmail({
          to: owner.email,
          subject: `Adhikaar.AI request ${reference} updated`,
          text: `Your request ${reference} is now ${statusText}. Sign in to Support & Contact to read the staff update.`,
          html: `<p>Your request <strong>${reference}</strong> is now ${statusText}.</p><p>Sign in to Support &amp; Contact to read the staff update.</p>`,
        });
      } catch (err) {
        req.log.error({ err, requestId }, "Support status notification delivery failed");
      }
    }
    res.json(updated);
  } catch (err) {
    req.log.error({ err, requestId, staffId }, "Support request update failed");
    res.status(500).json({ error: "The support update could not be saved." });
  }
});

export default router;

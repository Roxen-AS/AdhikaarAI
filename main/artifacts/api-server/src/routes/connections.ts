import { Router, type IRouter } from "express";
import { eq, and, or, asc, desc, getTableColumns, sql } from "drizzle-orm";
import { db, connections, platformMessages, users, lawyerProfiles, callSessions } from "@workspace/db";
import { containsExplicitChatSecret, containsPrivateEnrollmentData } from "../lib/chat-privacy";
import { enforceRateLimits } from "./rate-limit";
import { isLawyerDirectoryEnabled, sendLawyerDirectoryUnavailable } from "../lib/lawyer-directory-gate";

const router: IRouter = Router();

function currentEnrollment(lawyerId: number | typeof connections.lawyerId) {
  return and(eq(lawyerProfiles.userId, lawyerId), eq(lawyerProfiles.verified, true),
    eq(lawyerProfiles.verificationStatus, "verified"));
}

function requireAuth(req: any, res: any): boolean {
  if (!req.session?.userId) { res.status(401).json({ error: "Not authenticated" }); return false; }
  return true;
}

const CONTACT_INFO_PATTERNS = [
  /(\+91[\s\-.]?)?[6-9]\d{2}[\s\-.]?\d{3}[\s\-.]?\d{4}/g,
  /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g,
  /@[a-zA-Z0-9_.]{3,}/g,
  /\b(whatsapp|telegram|signal|instagram|facebook|twitter|linkedin)\b/gi,
  /\bwa\.me\/\d+/gi,
  /\bt\.me\/\S+/gi,
  /\b(my number|call me|reach me|contact me outside|dm me|text me)\b/gi,
  /\d{10}/g,
];

function filterMessage(text: string): { content: string; flagged: boolean } {
  let content = text;
  let flagged = false;
  for (const pattern of CONTACT_INFO_PATTERNS) {
    const copy = new RegExp(pattern.source, pattern.flags);
    if (copy.test(content)) {
      flagged = true;
      content = content.replace(new RegExp(pattern.source, pattern.flags), "[CONTACT INFO REMOVED]");
    }
  }
  return { content, flagged };
}

// Older rows may predate the write checks. Preserve message IDs and pagination.
function visibleMessage(message: typeof platformMessages.$inferSelect) {
  return containsExplicitChatSecret(message.content)
    ? { ...message, content: "[Sensitive information removed]", flagged: true }
    : message;
}

function visibleConnection(connection: typeof connections.$inferSelect) {
  return connection.note && containsExplicitChatSecret(connection.note)
    ? { ...connection, note: "[Sensitive information removed]" }
    : connection;
}

router.post("/connections", async (req, res): Promise<void> => {
  if (!isLawyerDirectoryEnabled()) { sendLawyerDirectoryUnavailable(res); return; }
  if (!requireAuth(req, res)) return;
  if (req.session!.userRole !== "citizen") { res.status(403).json({ error: "Only citizens can request connections" }); return; }

  const lawyerId = Number(req.body?.lawyerId);
  const rawNote = req.body?.note;
  if (!Number.isSafeInteger(lawyerId) || lawyerId <= 0) {
    res.status(400).json({ error: "Enter a valid lawyer account." });
    return;
  }
  if (rawNote !== undefined && rawNote !== null && typeof rawNote !== "string") {
    res.status(400).json({ error: "Connection note must be text." });
    return;
  }
  const noteText = typeof rawNote === "string" ? rawNote.trim() : "";
  if (noteText.length > 1000) {
    res.status(400).json({ error: "Connection note must be 1,000 characters or fewer." });
    return;
  }
  if (containsExplicitChatSecret(noteText)) {
    res.status(400).json({ code: "SENSITIVE_CONTENT", error: "Remove credentials and identity numbers from the connection note." });
    return;
  }
  const { content: note, flagged } = filterMessage(noteText);

  try {
    const clientIp = req.ip ?? req.socket?.remoteAddress ?? "unknown";
    if (await enforceRateLimits(req, res, [
      { scope: "connections:create:user", identifier: String(req.session!.userId), maxAttempts: 10, windowSeconds: 3600 },
      { scope: "connections:create:ip", identifier: clientIp, maxAttempts: 40, windowSeconds: 3600 },
    ])) return;

    const citizenId = req.session!.userId!;
    const result = await db.transaction(async (tx) => {
      // Serialize new requests with enrollment decisions on the same profile.
      const [eligibleLawyer] = await tx.select({ userId: lawyerProfiles.userId }).from(lawyerProfiles).where(
        currentEnrollment(lawyerId)
      ).for("update");
      if (!eligibleLawyer) return { kind: "unavailable" as const };

      const [existing] = await tx.select({ id: connections.id }).from(connections).where(
        and(eq(connections.citizenId, citizenId), eq(connections.lawyerId, lawyerId))
      );
      if (existing) return { kind: "duplicate" as const };

      const [connection] = await tx.insert(connections).values({
        citizenId, lawyerId, status: "pending", note: note || null,
      }).returning();
      return { kind: "created" as const, connection };
    });
    if (result.kind === "unavailable") { res.status(404).json({ error: "Verified lawyer not found" }); return; }
    if (result.kind === "duplicate") { res.status(409).json({ error: "Connection request already exists" }); return; }
    res.status(201).json({ ...result.connection, filtered: flagged });
  } catch (err) {
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/connections", async (req, res): Promise<void> => {
  if (!requireAuth(req, res)) return;

  const userId = req.session!.userId!;
  const role = req.session!.userRole;

  try {
    const isCitizen = role === "citizen";
    const rows = await db.select({
      ...getTableColumns(connections),
      otherUser: { id: users.id, name: users.name },
      lawyerProfile: { userId: lawyerProfiles.userId, verified: lawyerProfiles.verified, status: lawyerProfiles.verificationStatus, profilePicUrl: lawyerProfiles.profilePicUrl, consultationFee: lawyerProfiles.consultationFee },
    }).from(connections)
      .innerJoin(users, eq(users.id, isCitizen ? connections.lawyerId : connections.citizenId))
      .leftJoin(lawyerProfiles, and(eq(lawyerProfiles.userId, users.id), eq(connections.citizenId, userId)))
      .where(and(
        eq(isCitizen ? connections.citizenId : connections.lawyerId, userId),
        isCitizen ? undefined : sql`exists (select 1 from ${lawyerProfiles} where ${currentEnrollment(connections.lawyerId)})`,
      ))
      .orderBy(desc(connections.createdAt), desc(connections.id));
    res.json(rows.map(({ lawyerProfile, ...connection }) => ({
      ...visibleConnection(connection),
      otherUser: {
        ...connection.otherUser,
        name: containsPrivateEnrollmentData(connection.otherUser.name) ? (isCitizen ? "Advocate" : "Citizen") : connection.otherUser.name,
      },
      messagingPaused: isCitizen && (!lawyerProfile?.verified || lawyerProfile.status !== "verified"),
      lawyerProfile: lawyerProfile?.verified && lawyerProfile.status === "verified" ? {
        profilePicUrl: lawyerProfile.profilePicUrl,
        consultationFee: lawyerProfile.consultationFee,
      } : null,
    })));
  } catch (err) {
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/connections/:id", async (req, res): Promise<void> => {
  if (!requireAuth(req, res)) return;
  if (req.session!.userRole !== "lawyer") {
    res.status(403).json({ error: "Only lawyers can respond to connection requests" });
    return;
  }

  const id = Number(req.params["id"]);
  const { status } = req.body ?? {};

  if (!Number.isSafeInteger(id) || id <= 0 || !["connected", "declined"].includes(status)) {
    res.status(400).json({ error: "Status must be connected or declined" });
    return;
  }

  try {
    const owned = and(eq(connections.id, id), eq(connections.lawyerId, req.session!.userId!));
    const updated = await db.transaction(async (tx) => {
      const [profile] = await tx.select({ id: lawyerProfiles.userId }).from(lawyerProfiles)
        .where(currentEnrollment(req.session!.userId!)).for("share");
      if (!profile) return null;
      const [decision] = await tx.update(connections).set({ status })
        .where(and(owned, eq(connections.status, "pending"))).returning();
      return decision;
    });
    if (updated === null) { res.status(403).json({ error: "Current lawyer verification is required." }); return; }
    if (!updated) {
      const [existing] = await db.select({ id: connections.id }).from(connections).where(owned);
      if (!existing) { res.status(404).json({ error: "Connection not found" }); return; }
      res.status(409).json({ error: "This connection request has already been answered." });
      return;
    }
    res.json(visibleConnection(updated));
  } catch (err) {
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/connections/:id/messages", async (req, res): Promise<void> => {
  if (!requireAuth(req, res)) return;

  const connId = Number(req.params["id"]);
  const userId = req.session!.userId!;
  const before = req.query.before;
  const paginated = req.query.page === "latest" || before !== undefined;
  if (before !== undefined && (typeof before !== "string" || !/^\d+$/.test(before)
    || Number(before) < 1 || Number(before) > 2_147_483_647)) {
    res.status(400).json({ error: "Invalid message cursor" }); return;
  }

  try {
    const [conn] = await db.select().from(connections).where(eq(connections.id, connId));
    if (!conn || (conn.citizenId !== userId && conn.lawyerId !== userId)) {
      res.status(403).json({ error: "Forbidden" }); return;
    }

    // Citizens retain access to their own records after a revocation.
    if (conn.lawyerId === userId) {
      const [profile] = await db.select({ id: lawyerProfiles.userId }).from(lawyerProfiles)
        .where(currentEnrollment(userId));
      if (!profile) { res.status(403).json({ error: "Current lawyer verification is required." }); return; }
    }

    if (paginated) {
      const [cursor] = before === undefined ? [] : await db.select({ id: platformMessages.id })
        .from(platformMessages).where(and(eq(platformMessages.connectionId, connId), eq(platformMessages.id, Number(before))));
      if (before !== undefined && !cursor) {
        res.status(400).json({ error: "Invalid message cursor" }); return;
      }
      const size = 50;
      const newestFirst = await db.select().from(platformMessages).where(and(
        eq(platformMessages.connectionId, connId),
        cursor && sql`(${platformMessages.createdAt}, ${platformMessages.id}) < (
          select pm.created_at, pm.id from platform_messages pm where pm.id = ${cursor.id}
        )`,
      )).orderBy(desc(platformMessages.createdAt), desc(platformMessages.id)).limit(size + 1);
      const messages = newestFirst.slice(0, size).reverse();
      res.json({ messages: messages.map(visibleMessage), before: newestFirst.length > size ? messages[0].id : null });
      return;
    }

    const msgs = await db.select().from(platformMessages)
      .where(eq(platformMessages.connectionId, connId))
      .orderBy(asc(platformMessages.createdAt), asc(platformMessages.id));
    res.json(msgs.map(visibleMessage));
  } catch (err) {
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/connections/:id/messages", async (req, res): Promise<void> => {
  if (!requireAuth(req, res)) return;

  const connId = Number(req.params["id"]);
  const userId = req.session!.userId!;

  try {
    const [conn] = await db.select().from(connections).where(eq(connections.id, connId));
    if (!conn || (conn.citizenId !== userId && conn.lawyerId !== userId)) {
      res.status(403).json({ error: "Forbidden" }); return;
    }
    if (conn.status !== "connected") {
      res.status(400).json({ error: "Connection must be active to send messages" }); return;
    }

    const rawValue = req.body?.content;
    if (typeof rawValue !== "string") { res.status(400).json({ error: "Message must be text." }); return; }
    const raw = rawValue.trim();
    if (!raw) { res.status(400).json({ error: "Message cannot be empty" }); return; }
    if (containsExplicitChatSecret(raw)) {
      res.status(400).json({ code: "SENSITIVE_CONTENT", error: "Remove credentials and identity numbers before sending this message." });
      return;
    }
    if (raw.length > 5000) { res.status(400).json({ error: "Message must be 5,000 characters or fewer." }); return; }

    const clientIp = req.ip ?? req.socket?.remoteAddress ?? "unknown";
    if (await enforceRateLimits(req, res, [
      { scope: "connections:message:user", identifier: String(userId), maxAttempts: 30, windowSeconds: 300 },
      { scope: "connections:message:ip", identifier: clientIp, maxAttempts: 120, windowSeconds: 300 },
    ])) return;

    const { content, flagged } = filterMessage(raw);

    // Serialize sends from either party with staff enrollment decisions.
    const msg = await db.transaction(async (tx) => {
      const [profile] = await tx.select({ id: lawyerProfiles.userId }).from(lawyerProfiles)
        .where(currentEnrollment(conn.lawyerId)).for("share");
      if (!profile) return null;
      const [created] = await tx.insert(platformMessages).values({
        connectionId: connId, senderId: userId, content, flagged,
      }).returning();
      return created;
    });
    if (!msg) { res.status(403).json({ error: "Messaging is paused until lawyer verification is restored." }); return; }

    res.status(201).json({ ...msg, filtered: flagged });
  } catch (err) {
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/connections/:id/calls", async (req, res): Promise<void> => {
  if (!requireAuth(req, res)) return;
  res.status(503).json({ error: "Audio and video calls are not available yet." });
});

router.put("/calls/:id", async (req, res): Promise<void> => {
  if (!requireAuth(req, res)) return;

  const id = Number(req.params["id"]);
  const { status } = req.body;
  const userId = req.session!.userId!;

  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid call id" });
    return;
  }
  if (status !== "ended") {
    res.status(400).json({ error: "Only ending a call is supported" });
    return;
  }

  try {
    const [call] = await db.select().from(callSessions).where(eq(callSessions.id, id));
    if (!call) { res.status(404).json({ error: "Call not found" }); return; }

    const [conn] = await db.select().from(connections).where(eq(connections.id, call.connectionId));
    if (!conn || (conn.citizenId !== userId && conn.lawyerId !== userId)) {
      res.status(403).json({ error: "Forbidden" }); return;
    }

    const [updated] = await db.update(callSessions)
      .set({
        status: "ended",
        endedAt: new Date(),
      })
      .where(eq(callSessions.id, id))
      .returning();

    res.json(updated ?? call);
  } catch (err) {
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;

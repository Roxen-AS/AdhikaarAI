import { Router, raw, type IRouter, type Request, type Response } from "express";
import { and, eq } from "drizzle-orm";
import { Readable } from "stream";
import { db, lawyerProfiles, users } from "@workspace/db";
import { ObjectStorageService, ObjectNotFoundError, StorageConfigurationError } from "../lib/objectStorage";
import { enforceRateLimits } from "./rate-limit";
import { isLawyerDirectoryEnabled } from "../lib/lawyer-directory-gate";

const MAX_PROFILE_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_PROFILE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

router.post("/storage/uploads/profile-image", async (req, res, next) => {
  const userId = req.session?.userId;
  if (!userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  if (req.session?.userRole !== "lawyer") {
    res.status(403).json({ error: "Only lawyers can upload profile images" });
    return;
  }

  if (await enforceRateLimits(req, res, [
    { scope: "storage:profile-image:user", identifier: String(userId), maxAttempts: 10, windowSeconds: 3600 },
    { scope: "storage:profile-image:ip", identifier: "", maxAttempts: 40, windowSeconds: 3600 },
  ])) return;
  next();
}, raw({ type: [...ALLOWED_PROFILE_IMAGE_TYPES], limit: MAX_PROFILE_IMAGE_BYTES, inflate: false }), async (req, res) => {
  const contentType = req.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (!contentType || !ALLOWED_PROFILE_IMAGE_TYPES.has(contentType) || !Buffer.isBuffer(req.body) || !req.body.length) {
    res.status(400).json({ error: "Profile images must be JPEG, PNG, or WebP and no larger than 5 MB" });
    return;
  }
  try {
    const userId = req.session.userId!;
    const objectPath = await db.transaction(async (tx) => {
      const [account] = await tx.select({ role: users.role }).from(users).where(eq(users.id, userId)).for("update");
      if (account?.role !== "lawyer") return null;
      return objectStorageService.storeLawyerProfileUpload(userId, contentType, req.body);
    });
    if (!objectPath) { res.status(401).json({ error: "Lawyer account is unavailable" }); return; }
    res.status(201).json({ objectPath });
  } catch (error) {
    if (error instanceof StorageConfigurationError) {
      req.log.error({ err: error }, "Profile upload storage is unavailable");
      res.status(503).json({ error: "Profile photo uploads are temporarily unavailable. You can still edit your other profile details." });
      return;
    }
    req.log.error({ err: error }, "Error storing profile upload");
    res.status(500).json({ error: "Failed to upload profile photo" });
  }
});

/**
 * GET /storage/public-objects/*
 *
 * Serve public assets from PUBLIC_OBJECT_SEARCH_PATHS.
 * These are unconditionally public — no authentication or ACL checks.
 * IMPORTANT: Always provide this endpoint when object storage is set up.
 */
router.get("/storage/public-objects/*filePath", async (req: Request, res: Response) => {
  try {
    const raw = req.params.filePath;
    const filePath = Array.isArray(raw) ? raw.join("/") : raw;
    const file = await objectStorageService.searchPublicObject(filePath);
    if (!file) {
      res.status(404).json({ error: "File not found" });
      return;
    }

    const response = await objectStorageService.downloadObject(file);

    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));

    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    req.log.error({ err: error }, "Error serving public object");
    res.status(500).json({ error: "Failed to serve public object" });
  }
});

/**
 * GET /storage/objects/*
 *
 * Serve object entities from PRIVATE_OBJECT_DIR.
 * These are served from a separate path from /public-objects and can optionally
 * be protected with authentication or ACL checks based on the use case.
 */
router.get("/storage/objects/*path", async (req: Request, res: Response) => {
  const userId = req.session?.userId;
  if (!userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }

  try {
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join("/") : raw;
    const isOwner = wildcardPath.startsWith(`uploads/${userId}/`);
    const profileImagePath = `/api/storage/objects/${wildcardPath}`;

    if (!isOwner) {
      if (!isLawyerDirectoryEnabled()) { res.status(403).json({ error: "Forbidden" }); return; }
      const [publicProfileImage] = await db
        .select({ id: lawyerProfiles.id })
        .from(lawyerProfiles)
        .where(and(eq(lawyerProfiles.profilePicUrl, profileImagePath), eq(lawyerProfiles.verified, true), eq(lawyerProfiles.verificationStatus, "verified")));
      if (!publicProfileImage) {
        res.status(403).json({ error: "Forbidden" });
        return;
      }
    }

    const objectPath = `/objects/${wildcardPath}`;
    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);

    const response = await objectStorageService.downloadObject(objectFile);

    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.setHeader("Cache-Control", "no-store");

    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      req.log.warn({ err: error }, "Object not found");
      res.status(404).json({ error: "Object not found" });
      return;
    }
    req.log.error({ err: error }, "Error serving object");
    res.status(500).json({ error: "Failed to serve object" });
  }
});

export default router;

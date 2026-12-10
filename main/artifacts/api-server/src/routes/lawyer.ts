import { Router, type IRouter } from "express";
import { and, count, eq } from "drizzle-orm";
import { db, lawyerProfiles, lawyerCases, users } from "@workspace/db";
import { InvalidProfileImageError, ObjectNotFoundError, ObjectStorageService } from "../lib/objectStorage";
import { enforceRateLimits } from "./rate-limit";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();
const PRACTICE_AREAS = new Set([
  "Criminal Law", "Civil Law", "Family Law & Divorce", "Property & Real Estate",
  "Consumer Protection", "Labour & Employment", "Corporate & Business",
  "Constitutional Law", "Cyber Law", "RTI & Public Law", "Domestic Violence",
  "Debt Recovery", "Tax Law", "Intellectual Property",
]);
const INDIAN_STATES = new Set([
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat",
  "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh",
  "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan",
  "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
  "Delhi", "Chandigarh", "Jammu and Kashmir", "Ladakh", "Puducherry",
]);

function isSafeText(value: unknown, maxLength: number): value is string | null {
  return value === null || (typeof value === "string" && value.length <= maxLength
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value));
}

function integerInRange(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

function requireLawyer(req: any, res: any): boolean {
  if (!req.session.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return false;
  }
  if (req.session.userRole !== "lawyer") {
    res.status(403).json({ error: "Lawyer account required" });
    return false;
  }
  return true;
}

router.get("/lawyer/profile", async (req, res): Promise<void> => {
  if (!requireLawyer(req, res)) return;

  try {
    const [profile] = await db.select().from(lawyerProfiles).where(eq(lawyerProfiles.userId, req.session.userId!));
    if (!profile) {
      res.status(404).json({ error: "Profile not found" });
      return;
    }
    res.json(profile);
  } catch (err) {
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/lawyer/profile", async (req, res): Promise<void> => {
  if (!requireLawyer(req, res)) return;

  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    res.status(400).json({ error: "Enter valid profile details." });
    return;
  }

  const { yearsPractice, profilePicUrl, consultationFee, bio, city, state, practiceAreas } = req.body;
  const parsedYears = yearsPractice === undefined ? undefined : integerInRange(yearsPractice, 0, 70);
  const parsedFee = consultationFee === undefined ? undefined : integerInRange(consultationFee, 5000, 10_000_000);
  if ((yearsPractice !== undefined && parsedYears === null)
    || (consultationFee !== undefined && parsedFee === null)) {
    res.status(400).json({ error: "Years in practice must be 0–70 and the consultation fee must be ₹5,000–₹1,00,00,000." });
    return;
  }
  const cleanYearsPractice = parsedYears ?? undefined;
  const cleanConsultationFee = parsedFee ?? undefined;
  if ((bio !== undefined && !isSafeText(bio, 2000))
    || (city !== undefined && !isSafeText(city, 100))
    || (state !== undefined && !isSafeText(state, 80))) {
    res.status(400).json({ error: "Bio, city, or state contains invalid text or exceeds its length limit." });
    return;
  }
  if (typeof state === "string" && state && !INDIAN_STATES.has(state)) {
    res.status(400).json({ error: "Choose a state or territory from the list." });
    return;
  }
  if (practiceAreas !== undefined && (!Array.isArray(practiceAreas) || practiceAreas.length > PRACTICE_AREAS.size
    || practiceAreas.some((area: unknown) => typeof area !== "string" || !PRACTICE_AREAS.has(area)))) {
    res.status(400).json({ error: "Choose practice areas from the supported list." });
    return;
  }
  const normalizedAreas = practiceAreas === undefined ? undefined : [...new Set<string>(practiceAreas)];
  const normalizedBio = typeof bio === "string" ? bio.trim() : bio;
  const normalizedCity = typeof city === "string" ? city.trim() : city;
  const normalizedState = typeof state === "string" ? state.trim() : state;

  if (await enforceRateLimits(req, res, [
    { scope: "lawyer:profile:update:user", identifier: String(req.session.userId), maxAttempts: 30, windowSeconds: 3600 },
    { scope: "lawyer:profile:update:ip", identifier: "", maxAttempts: 100, windowSeconds: 3600 },
  ])) return;

  let safeProfilePicUrl = profilePicUrl;
  let newlyCreatedProfilePicUrl: string | null = null;

  if (profilePicUrl !== undefined && profilePicUrl !== null) {
    if (typeof profilePicUrl !== "string") {
      res.status(400).json({ error: "Profile photo must be uploaded through the secure profile-photo flow." });
      return;
    }
    if (await enforceRateLimits(req, res, [
      { scope: "lawyer:profile-image:process:user", identifier: String(req.session.userId), maxAttempts: 10, windowSeconds: 3600 },
      { scope: "lawyer:profile-image:process:ip", identifier: "", maxAttempts: 40, windowSeconds: 3600 },
    ])) return;
    try {
      const userId = req.session.userId!;
      safeProfilePicUrl = await db.transaction(async (tx) => {
        const [account] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
        if (!account) throw new ObjectNotFoundError();
        return objectStorageService.sanitizeAndStoreLawyerProfileImage(userId, profilePicUrl);
      });
      newlyCreatedProfilePicUrl = safeProfilePicUrl;
    } catch (err) {
      if (err instanceof ObjectNotFoundError) {
        res.status(400).json({ error: "The uploaded profile photo could not be found. Please upload it again." });
        return;
      }
      if (err instanceof InvalidProfileImageError) {
        res.status(400).json({ error: `${err.message} Use a JPEG, PNG, or WebP image no larger than 5 MB.` });
        return;
      }
      req.log.error({ err }, "Lawyer profile image validation failed");
      res.status(500).json({ error: "Could not safely process the uploaded profile photo." });
      return;
    }
  }

  try {
    const [existing] = await db.select({ id: lawyerProfiles.id, profilePicUrl: lawyerProfiles.profilePicUrl }).from(lawyerProfiles).where(eq(lawyerProfiles.userId, req.session.userId!));

    if (!existing) {
      const [profile] = await db.insert(lawyerProfiles).values({
        userId: req.session.userId!,
        yearsPractice: cleanYearsPractice ?? 0,
        profilePicUrl: safeProfilePicUrl, consultationFee: cleanConsultationFee ?? 5000,
        bio: normalizedBio, city: normalizedCity, state: normalizedState,
        practiceAreas: normalizedAreas ?? [],
      }).returning();
      res.json(profile);
      return;
    }

    const [updated] = await db
      .update(lawyerProfiles)
      .set({
        ...(cleanYearsPractice !== undefined && { yearsPractice: cleanYearsPractice }),
        ...(profilePicUrl !== undefined && { profilePicUrl: safeProfilePicUrl }),
        ...(cleanConsultationFee !== undefined && { consultationFee: cleanConsultationFee }),
        ...(bio !== undefined && { bio: normalizedBio }),
        ...(city !== undefined && { city: normalizedCity }),
        ...(state !== undefined && { state: normalizedState }),
        ...(normalizedAreas !== undefined && { practiceAreas: normalizedAreas }),
      })
      .where(eq(lawyerProfiles.userId, req.session.userId!))
      .returning();

    if (profilePicUrl !== undefined && existing.profilePicUrl !== safeProfilePicUrl) {
      try {
        await objectStorageService.deleteLawyerProfileImage(req.session.userId!, existing.profilePicUrl);
      } catch (cleanupError) {
        req.log.warn({ err: cleanupError }, "Could not remove replaced lawyer profile image");
      }
    }

    res.json(updated);
  } catch (err) {
    if (newlyCreatedProfilePicUrl) {
      try {
        await objectStorageService.deleteLawyerProfileImage(req.session.userId!, newlyCreatedProfilePicUrl);
      } catch (cleanupError) {
        req.log.warn({ err: cleanupError }, "Could not remove unreferenced processed lawyer profile image");
      }
    }
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/lawyer/cases", async (req, res): Promise<void> => {
  if (!requireLawyer(req, res)) return;

  try {
    const [profile] = await db.select({ id: lawyerProfiles.id }).from(lawyerProfiles).where(eq(lawyerProfiles.userId, req.session.userId!));
    if (!profile) { res.json([]); return; }

    const cases = await db.select().from(lawyerCases).where(eq(lawyerCases.lawyerProfileId, profile.id));
    res.json(cases);
  } catch (err) {
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/lawyer/cases", async (req, res): Promise<void> => {
  if (!requireLawyer(req, res)) return;

  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    res.status(400).json({ error: "Enter valid case details." });
    return;
  }
  const { title, court, year, outcome, description } = req.body;
  const cleanTitle = typeof title === "string" ? title.trim() : "";
  const cleanCourt = typeof court === "string" ? court.trim() : court;
  const cleanDescription = typeof description === "string" ? description.trim() : description;
  const cleanYear = year === undefined || year === null || year === "" ? undefined : integerInRange(year, 1800, new Date().getFullYear());
  if (!cleanTitle || cleanTitle.length > 120 || !isSafeText(cleanTitle, 120)
    || (court !== undefined && !isSafeText(cleanCourt, 120))
    || (description !== undefined && !isSafeText(cleanDescription, 2000))
    || (year !== undefined && year !== null && year !== "" && cleanYear === null)
    || !["win", "loss", "settled"].includes(outcome)) {
    res.status(400).json({ error: "Use a generic case label, optional court and year, and a supported outcome. Text fields have length limits." });
    return;
  }

  try {
    const [profile] = await db.select({ id: lawyerProfiles.id }).from(lawyerProfiles).where(eq(lawyerProfiles.userId, req.session.userId!));
    if (!profile) { res.status(404).json({ error: "Profile not found" }); return; }

    const [{ value: caseCount }] = await db.select({ value: count() }).from(lawyerCases)
      .where(eq(lawyerCases.lawyerProfileId, profile.id));
    if (caseCount >= 100) {
      res.status(409).json({ error: "A profile can contain up to 100 private case records." });
      return;
    }
    if (await enforceRateLimits(req, res, [
      { scope: "lawyer:case:create:user", identifier: String(req.session.userId), maxAttempts: 20, windowSeconds: 3600 },
      { scope: "lawyer:case:create:ip", identifier: "", maxAttempts: 80, windowSeconds: 3600 },
    ])) return;

    const [newCase] = await db.insert(lawyerCases).values({
      lawyerProfileId: profile.id,
      title: cleanTitle,
      court: cleanCourt || null,
      year: cleanYear,
      outcome,
      description: cleanDescription || null,
    }).returning();

    res.status(201).json(newCase);
  } catch (err) {
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/lawyer/cases/:id", async (req, res): Promise<void> => {
  if (!requireLawyer(req, res)) return;

  const id = Number(req.params["id"]);

  try {
    const [profile] = await db.select({ id: lawyerProfiles.id }).from(lawyerProfiles).where(eq(lawyerProfiles.userId, req.session.userId!));
    if (!profile) { res.status(404).json({ error: "Profile not found" }); return; }

    const [deleted] = await db.delete(lawyerCases)
      .where(and(eq(lawyerCases.id, id), eq(lawyerCases.lawyerProfileId, profile.id)))
      .returning();

    if (!deleted) { res.status(404).json({ error: "Case not found" }); return; }
    res.sendStatus(204);
  } catch (err) {
    req.log.error({ err });
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;

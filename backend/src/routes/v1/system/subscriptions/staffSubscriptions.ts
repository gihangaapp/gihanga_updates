import { Router, Request, Response } from "express";
import { Types } from "mongoose";
import { StoryFrame } from "../../../../models/StoryFrame";
import { StorySubscription } from "../../../../models/StorySubscription";
import { User } from "../../../../models/User";
import { authenticateStaff, requirePermission, AuthenticatedRequest } from "../../../../middleware/rbac";
import { logAudit } from "../../../../utils/auditLogger";
import { getStorySubscriptionPricing, updateStorySubscriptionPricing } from "../../../../lib/storySubscriptions";

const router = Router();

/**
 * Module 4 — Admin & SuperAdmin story-frame subscription controls:
 *  - Frame CRUD (names, designs, colours, tiers, availability)
 *  - Subscription pricing configuration
 *  - Manual assignment / upgrade / downgrade / revocation of a user's story
 *    subscription level, with an administrative audit trail.
 */

const TIER_VALUES = new Set(["free", "premium", "premium_plus"]);
const STYLE_VALUES = new Set(["ring", "gradient", "glow", "double", "dashed"]);

function serializeFrame(f: any) {
  return {
    id: String(f._id),
    frameId: f.frameId,
    name: f.name,
    tier: f.tier,
    color: f.color,
    colorTo: f.colorTo ?? null,
    style: f.style,
    description: f.description ?? null,
    enabled: f.enabled,
    sortOrder: f.sortOrder,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
  };
}

// GET /api/v1/system/story-subscriptions/frames
router.get("/frames", authenticateStaff, requirePermission("subscriptions.manage"), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const frames = await StoryFrame.find({}).sort({ tier: 1, sortOrder: 1, createdAt: 1 });
    const pricing = await getStorySubscriptionPricing();
    return res.json({ frames: frames.map(serializeFrame), pricing });
  } catch {
    return res.status(500).json({ error: "Failed to load story frames" });
  }
});

// POST /api/v1/system/story-subscriptions/frames
router.post("/frames", authenticateStaff, requirePermission("subscriptions.manage"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { frameId, name, tier, color, colorTo, style, description, enabled, sortOrder } = req.body ?? {};
    const cleanFrameId = String(frameId ?? "").toLowerCase().trim();
    if (!/^[a-z0-9_-]{2,40}$/.test(cleanFrameId)) {
      return res.status(400).json({ error: "frameId must be 2-40 chars: lowercase letters, numbers, - or _" });
    }
    if (!name?.trim()) return res.status(400).json({ error: "Frame name is required" });
    if (!TIER_VALUES.has(tier)) return res.status(400).json({ error: "tier must be free, premium or premium_plus" });
    if (!color || typeof color !== "string" || color.length > 32) return res.status(400).json({ error: "A frame colour is required" });
    if (style !== undefined && !STYLE_VALUES.has(style)) return res.status(400).json({ error: "Unknown frame style" });
    if (await StoryFrame.findOne({ frameId: cleanFrameId })) {
      return res.status(409).json({ error: "A frame with this id already exists" });
    }

    const frame = await StoryFrame.create({
      frameId: cleanFrameId,
      name: String(name).trim().slice(0, 64),
      tier,
      color: String(color).slice(0, 32),
      colorTo: typeof colorTo === "string" && colorTo ? String(colorTo).slice(0, 32) : undefined,
      style: style ?? "ring",
      description: typeof description === "string" && description ? description.slice(0, 300) : undefined,
      enabled: enabled === undefined ? true : Boolean(enabled),
      sortOrder: Number.isFinite(Number(sortOrder)) ? Number(sortOrder) : 0,
    });

    await logAudit({ actor: req.staffUser!.userId, actorUsername: req.staffUser!.username, action: "story_frame.created", targetId: cleanFrameId, meta: { tier, name: frame.name } });
    return res.status(201).json({ frame: serializeFrame(frame) });
  } catch (error: unknown) {
    return res.status(500).json({ error: "Failed to create frame", details: error instanceof Error ? error.message : undefined });
  }
});

// PATCH /api/v1/system/story-subscriptions/frames/:id
router.patch("/frames/:id", authenticateStaff, requirePermission("subscriptions.manage"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const frame = await StoryFrame.findById(req.params.id);
    if (!frame) return res.status(404).json({ error: "Frame not found" });

    const { name, tier, color, colorTo, style, description, enabled, sortOrder } = req.body ?? {};
    if (name !== undefined) {
      if (!String(name).trim()) return res.status(400).json({ error: "Frame name cannot be empty" });
      frame.name = String(name).trim().slice(0, 64);
    }
    if (tier !== undefined) {
      if (!TIER_VALUES.has(tier)) return res.status(400).json({ error: "tier must be free, premium or premium_plus" });
      frame.tier = tier;
    }
    if (color !== undefined) {
      if (!color || typeof color !== "string" || color.length > 32) return res.status(400).json({ error: "Invalid colour" });
      frame.color = String(color).slice(0, 32);
    }
    if (colorTo !== undefined) frame.colorTo = colorTo ? String(colorTo).slice(0, 32) : undefined;
    if (style !== undefined) {
      if (!STYLE_VALUES.has(style)) return res.status(400).json({ error: "Unknown frame style" });
      frame.style = style;
    }
    if (description !== undefined) frame.description = typeof description === "string" && description ? description.slice(0, 300) : undefined;
    if (enabled !== undefined) frame.enabled = Boolean(enabled);
    if (sortOrder !== undefined && Number.isFinite(Number(sortOrder))) frame.sortOrder = Number(sortOrder);

    await frame.save();
    await logAudit({ actor: req.staffUser!.userId, actorUsername: req.staffUser!.username, action: "story_frame.updated", targetId: frame.frameId, meta: { tier: frame.tier, enabled: frame.enabled } });
    return res.json({ frame: serializeFrame(frame) });
  } catch (error: unknown) {
    return res.status(500).json({ error: "Failed to update frame", details: error instanceof Error ? error.message : undefined });
  }
});

// DELETE /api/v1/system/story-subscriptions/frames/:id
router.delete("/frames/:id", authenticateStaff, requirePermission("subscriptions.manage"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const frame = await StoryFrame.findByIdAndDelete(req.params.id);
    if (!frame) return res.status(404).json({ error: "Frame not found" });
    await logAudit({ actor: req.staffUser!.userId, actorUsername: req.staffUser!.username, action: "story_frame.deleted", targetId: frame.frameId });
    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: "Failed to delete frame" });
  }
});

// PUT /api/v1/system/story-subscriptions/pricing — configure price + duration per tier
router.put("/pricing", authenticateStaff, requirePermission("subscriptions.manage"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pricing = await updateStorySubscriptionPricing(req.body, req.staffUser!.userId);
    await logAudit({ actor: req.staffUser!.userId, actorUsername: req.staffUser!.username, action: "story_subscription.pricing_updated", meta: { pricing } });
    return res.json({ pricing });
  } catch (error: unknown) {
    return res.status(400).json({ error: "Invalid pricing configuration", details: error instanceof Error ? error.message : undefined });
  }
});

// GET /api/v1/system/story-subscriptions/users/:userId — subscription detail
router.get("/users/:userId", authenticateStaff, requirePermission("accounts.view"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!Types.ObjectId.isValid(String(req.params.userId))) return res.status(400).json({ error: "Invalid user id" });
    const [user, subscriptions] = await Promise.all([
      User.findById(String(req.params.userId)).select("name username email isCreator"),
      StorySubscription.find({ user: String(req.params.userId) }).sort({ createdAt: -1 }).limit(50).populate("grantedBy", "username").populate("revokedBy", "username").lean(),
    ]);
    if (!user) return res.status(404).json({ error: "User not found" });
    return res.json({ user, subscriptions });
  } catch {
    return res.status(500).json({ error: "Failed to load subscriptions" });
  }
});

// POST /api/v1/system/story-subscriptions/users/:userId — grant / upgrade / downgrade
// Body: { tier, days } — tier "free" clears paid access. Audited.
router.post("/users/:userId", authenticateStaff, requirePermission("subscriptions.manage"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { tier, days, note } = req.body ?? {};
    if (!TIER_VALUES.has(tier)) return res.status(400).json({ error: "tier must be free, premium or premium_plus" });
    if (!Types.ObjectId.isValid(String(req.params.userId))) return res.status(400).json({ error: "Invalid user id" });
    const target = await User.findById(String(req.params.userId)).select("name username");
    if (!target) return res.status(404).json({ error: "User not found" });

    const now = new Date();

    if (tier === "free") {
      // Revoke paid access immediately.
      await StorySubscription.updateMany(
        { user: target._id, status: "active", tier: { $ne: "free" } },
        { $set: { status: "revoked", revokedBy: new Types.ObjectId(req.staffUser!.userId), revokedAt: now } },
      );
      await logAudit({ actor: req.staffUser!.userId, actorUsername: req.staffUser!.username, action: "story_subscription.revoked", targetUser: String(target._id), meta: { note, tier } });
      return res.json({ ok: true, tier: "free", message: "Paid story frame access revoked." });
    }

    const durationDays = Number(days);
    if (!Number.isFinite(durationDays) || durationDays < 1 || durationDays > 3650) {
      return res.status(400).json({ error: "days must be between 1 and 3650" });
    }

    // Close any currently active paid subscription (manual change supersedes).
    await StorySubscription.updateMany(
      { user: target._id, status: "active" },
      { $set: { status: "revoked", revokedBy: new Types.ObjectId(req.staffUser!.userId), revokedAt: now } },
    );

    const subscription = await StorySubscription.create({
      user: target._id,
      tier,
      status: "active",
      source: "manual",
      startedAt: now,
      expiresAt: new Date(now.getTime() + durationDays * 86_400_000),
      grantedBy: new Types.ObjectId(req.staffUser!.userId),
      note: typeof note === "string" ? note.slice(0, 500) : undefined,
    });

    await logAudit({
      actor: req.staffUser!.userId,
      actorUsername: req.staffUser!.username,
      action: "story_subscription.granted",
      targetUser: String(target._id),
      meta: { tier, days: durationDays, expiresAt: subscription.expiresAt, note },
    });

    return res.status(201).json({
      subscription,
      message: `@${target.username} now has ${tier === "premium" ? "Premium" : "Premium Plus"} story frames until ${subscription.expiresAt.toISOString().slice(0, 10)}.`,
    });
  } catch (error: unknown) {
    return res.status(500).json({ error: "Failed to update subscription", details: error instanceof Error ? error.message : undefined });
  }
});

export default router;

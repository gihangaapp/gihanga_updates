import { Router, Response } from "express";
import { LiveStream, LiveChatMessage } from "../../../../models/LiveStream";
import { ModerationRule } from "../../../../models/ModerationRule";
import { User } from "../../../../models/User";
import { AuditLog } from "../../../../models/AuditLog";
import { authenticateStaff, requirePermission, AuthenticatedRequest } from "../../../../middleware/rbac";
import { getIO } from "../../../../lib/socket";
import { broadcastForceEnd } from "../../../../lib/liveSignaling";
import { notify } from "../../../../lib/notify";
import { clearLiveViewers } from "../../../../lib/redis";
import { endStream } from "../../../../services/liveStreamService";
// Module 5 — eligibility configuration + Moderator Live permission management
import {
  getNormalLiveEligibilityConfig,
  updateNormalLiveEligibilityConfig,
  getModeratorRequirementsConfig,
  updateModeratorRequirementsConfig,
  evaluateModeratorCandidate,
} from "../../../../lib/liveEligibility";
import { ModeratorLivePermission } from "../../../../models/ModeratorLivePermission";
import { UserAchievement } from "../../../../models/Achievement";
import { Post } from "../../../../models/Post";
import { Types } from "mongoose";
import { logAudit } from "../../../../utils/auditLogger";

const router = Router();

function isStaffRoleCheck(role: string): boolean {
  return role === "moderator" || role === "admin" || role === "superadmin";
}
const HOST_FIELDS = "name username avatarHue avatarUrl isCreator verified";

// GET /api/v1/system/live — every currently-live stream, for the moderation dashboard
router.get("/", authenticateStaff, requirePermission("moderation.queue.view"), async (_req, res: Response) => {
  try {
    const streams = await LiveStream.find({ status: "live" }).sort({ viewerCount: -1 }).populate("host", HOST_FIELDS);
    return res.json({ streams });
  } catch (error: any) {
    return res.status(500).json({ error: "Failed to load live streams", details: error.message });
  }
});

// POST /api/v1/system/live/:id/force-end — moderator/admin/superadmin kill switch.
// Funnelled through the shared endStream() service (same path as host end,
// socket end and the sweeper) so the kill switch can never drift from the
// normal end-of-stream behaviour.
router.post("/:id/force-end", authenticateStaff, requirePermission("live.forceEnd"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { reason } = req.body as { reason?: string };
    const stream = await LiveStream.findById(req.params.id);
    if (!stream) return res.status(404).json({ error: "Stream not found" });

    const result = await endStream({
      streamId: String(stream._id),
      reason: reason?.trim() || "Ended by moderator",
      status: "force_ended",
      endedBy: req.staffUser!.userId,
    });

    // Compatibility: some older clients only react to broadcastForceEnd's
    // payload shape — keep emitting it alongside the service's live:ended.
    const io = getIO();
    if (io && result.changed) {
      broadcastForceEnd(io, String(stream._id), result.reason);
    }

    if (result.changed) {
      await AuditLog.create({
        actor: req.staffUser!.userId,
        action: "live.force_end",
        targetId: String(stream._id),
        meta: { reason: result.reason, host: String(stream.host) },
      });
    }

    return res.json({ stream: result.stream ?? stream });
  } catch (error) {
    return res.status(500).json({ error: "Failed to force-end stream", details: (error as Error).message });
  }
});

// GET /api/v1/system/live/alerts — flagged chat messages awaiting review
router.get("/alerts", authenticateStaff, requirePermission("live.alerts.manage"), async (_req, res: Response) => {
  try {
    const alerts = await LiveChatMessage.find({ flagged: true })
      .sort({ createdAt: -1 })
      .limit(100)
      .populate("sender", "name username")
      .populate("stream", "title host status");
    return res.json({ alerts });
  } catch (error: any) {
    return res.status(500).json({ error: "Failed to load alerts", details: error.message });
  }
});

// GET/PUT /api/v1/system/live/keywords — the flagged-keyword list live chat is checked against
router.get("/keywords", authenticateStaff, requirePermission("moderation.rules.view"), async (_req, res: Response) => {
  try {
    const rule = await ModerationRule.findOne({ key: "live_chat_keywords" });
    return res.json({ keywords: (rule?.config as any)?.keywords ?? [] });
  } catch (error: any) {
    return res.status(500).json({ error: "Failed to load keyword list", details: error.message });
  }
});

router.put("/keywords", authenticateStaff, requirePermission("moderation.rules.edit"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { keywords } = req.body;
    if (!Array.isArray(keywords)) return res.status(400).json({ error: "keywords must be an array of strings" });

    const clean = keywords.map((k: string) => String(k).trim().toLowerCase()).filter(Boolean);
    await ModerationRule.findOneAndUpdate(
      { key: "live_chat_keywords" },
      {
        key: "live_chat_keywords",
        name: "Live chat keyword alerts",
        description: "Chat messages containing these words are flagged for moderator review.",
        enabled: true,
        config: { keywords: clean },
        editableBy: "admin",
      },
      { upsert: true },
    );

    await AuditLog.create({
      actor: req.staffUser!.userId,
      action: "moderation.rules.edit",
      targetId: "live_chat_keywords",
      meta: { keywords: clean },
    });

    return res.json({ keywords: clean });
  } catch (error: any) {
    return res.status(500).json({ error: "Failed to update keyword list", details: error.message });
  }
});

// ── Module 5: Normal Live eligibility configuration ──────────────────────────

// GET /api/v1/system/live/normal-eligibility
router.get("/normal-eligibility", authenticateStaff, requirePermission("live.eligibility.manage"), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const config = await getNormalLiveEligibilityConfig();
    return res.json({ config });
  } catch {
    return res.status(500).json({ error: "Failed to load live eligibility configuration" });
  }
});

// PUT /api/v1/system/live/normal-eligibility
router.put("/normal-eligibility", authenticateStaff, requirePermission("live.eligibility.manage"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    await updateNormalLiveEligibilityConfig(req.body, req.staffUser!.userId);
    const config = await getNormalLiveEligibilityConfig();
    await logAudit({ actor: req.staffUser!.userId, actorUsername: req.staffUser!.username, action: "live.normal_eligibility_updated", meta: { config } });
    return res.json({ config });
  } catch (error: unknown) {
    return res.status(400).json({ error: "Invalid eligibility configuration", details: error instanceof Error ? error.message : undefined });
  }
});

// ── Module 5: Moderator Live requirements + permission management ────────────

// GET /api/v1/system/live/moderator-requirements
router.get("/moderator-requirements", authenticateStaff, requirePermission("live.eligibility.manage"), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const config = await getModeratorRequirementsConfig();
    return res.json({ config });
  } catch {
    return res.status(500).json({ error: "Failed to load moderator requirements" });
  }
});

// PUT /api/v1/system/live/moderator-requirements
router.put("/moderator-requirements", authenticateStaff, requirePermission("live.eligibility.manage"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    await updateModeratorRequirementsConfig(req.body, req.staffUser!.userId);
    const config = await getModeratorRequirementsConfig();
    await logAudit({ actor: req.staffUser!.userId, actorUsername: req.staffUser!.username, action: "live.moderator_requirements_updated", meta: { config } });
    return res.json({ config });
  } catch (error: unknown) {
    return res.status(400).json({ error: "Invalid moderator requirements", details: error instanceof Error ? error.message : undefined });
  }
});

// GET /api/v1/system/live/moderator-candidates — creators evaluated against
// the configured requirements, using REAL platform data.
router.get("/moderator-candidates", authenticateStaff, requirePermission("creators.view"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const config = await getModeratorRequirementsConfig();
    const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";

    const filter: Record<string, unknown> = { isCreator: true, status: "active", deletedAt: { $exists: false } };
    if (q) filter.username = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };

    const creators = await User.find(filter)
      .select("name username avatarHue avatarUrl isCreator verified followersCount postsCount createdAt")
      .sort({ followersCount: -1, createdAt: -1 })
      .limit(limit);

    const [permissions, viewAgg] = await Promise.all([
      ModeratorLivePermission.find({}).lean(),
      Post.aggregate<{ _id: string; views: number }>([
        { $match: { status: "published" } },
        { $group: { _id: { $toString: "$author" }, views: { $sum: { $ifNull: ["$viewsCount", 0] } } } },
      ]),
    ]);
    const permissionByUser = new Map(permissions.map((p) => [String(p.user), p] as const));
    const viewsByUser = new Map(viewAgg.map((v) => [v._id, v.views] as const));
    const achievementCounts = await UserAchievement.aggregate<{ _id: unknown; count: number }>([
      { $match: { revokedAt: null } },
      { $group: { _id: "$user", count: { $sum: 1 } } },
    ]);
    const achievementsByUser = new Map(achievementCounts.map((a) => [String(a._id), a.count] as const));

    const candidates = creators.map((c) => {
      const metrics = {
        createdAt: c.createdAt,
        postsCount: c.postsCount,
        followersCount: c.followersCount,
        totalViews: viewsByUser.get(String(c._id)) ?? 0,
        achievements: achievementsByUser.get(String(c._id)) ?? 0,
        verified: c.verified,
      };
      const evaluation = evaluateModeratorCandidate(metrics, config);
      const permission = permissionByUser.get(String(c._id));
      return {
        id: String(c._id),
        name: c.name,
        username: c.username,
        avatarHue: c.avatarHue,
        avatarUrl: c.avatarUrl ?? null,
        verified: c.verified,
        metrics,
        requirements: { met: evaluation.meetsRequirements, unmet: evaluation.unmet },
        permission: permission
          ? { active: permission.active, activatedAt: permission.activatedAt ?? null, note: permission.note ?? null }
          : null,
      };
    });

    return res.json({ candidates, config });
  } catch (error: unknown) {
    return res.status(500).json({ error: "Failed to load moderator candidates", details: error instanceof Error ? error.message : undefined });
  }
});

// GET /api/v1/system/live/moderator-permissions — active permissions + history
router.get("/moderator-permissions", authenticateStaff, requirePermission("creators.view"), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const [permissions, history] = await Promise.all([
      ModeratorLivePermission.find({ active: true }).populate("user", "name username avatarHue avatarUrl isCreator verified").populate("activatedBy", "username").sort({ activatedAt: -1 }).lean(),
      AuditLog.find({ action: { $in: ["live.moderator_permission.granted", "live.moderator_permission.revoked"] } })
        .populate("actor", "username")
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
    ]);
    return res.json({
      active: permissions,
      history: history.map((h) => ({
        action: h.action,
        actorUsername: (h.actor as unknown as { username?: string })?.username ?? h.actorUsername ?? null,
        targetUser: h.targetUser ?? null,
        meta: h.meta ?? null,
        createdAt: h.createdAt,
      })),
    });
  } catch {
    return res.status(500).json({ error: "Failed to load moderator permissions" });
  }
});

// POST /api/v1/system/live/moderator-permissions/:userId/activate
router.post("/moderator-permissions/:userId/activate", authenticateStaff, requirePermission("live.eligibility.manage"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!Types.ObjectId.isValid(String(req.params.userId))) return res.status(400).json({ error: "Invalid user id" });
    const target = await User.findById(String(req.params.userId)).select("name username isCreator role");
    if (!target) return res.status(404).json({ error: "User not found" });
    if (isStaffRoleCheck(target.role)) {
      return res.status(400).json({ error: "Staff accounts can already host Moderator Live streams" });
    }

    const now = new Date();
    const permission = await ModeratorLivePermission.findOneAndUpdate(
      { user: target._id },
      { $set: { active: true, activatedBy: new Types.ObjectId(req.staffUser!.userId), activatedAt: now, deactivatedBy: undefined, deactivatedAt: undefined, note: typeof req.body?.note === "string" ? req.body.note.slice(0, 500) : undefined } },
      { upsert: true, new: true },
    );

    await logAudit({
      actor: req.staffUser!.userId,
      actorUsername: req.staffUser!.username,
      action: "live.moderator_permission.granted",
      targetUser: String(target._id),
      meta: { username: target.username, note: req.body?.note },
    });
    await notify({ recipient: String(target._id), kind: "system", text: "You now have access to Moderator Live. Congratulations!" }).catch(() => undefined);
    return res.json({ permission, message: `Moderator Live activated for @${target.username}.` });
  } catch (error: unknown) {
    return res.status(500).json({ error: "Failed to activate Moderator Live", details: error instanceof Error ? error.message : undefined });
  }
});

// POST /api/v1/system/live/moderator-permissions/:userId/deactivate
router.post("/moderator-permissions/:userId/deactivate", authenticateStaff, requirePermission("live.eligibility.manage"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!Types.ObjectId.isValid(String(req.params.userId))) return res.status(400).json({ error: "Invalid user id" });
    const target = await User.findById(String(req.params.userId)).select("username");
    if (!target) return res.status(404).json({ error: "User not found" });

    const permission = await ModeratorLivePermission.findOneAndUpdate(
      { user: target._id, active: true },
      { $set: { active: false, deactivatedBy: new Types.ObjectId(req.staffUser!.userId), deactivatedAt: new Date() } },
      { new: true },
    );
    if (!permission) return res.status(404).json({ error: "No active Moderator Live permission for this user" });

    await logAudit({
      actor: req.staffUser!.userId,
      actorUsername: req.staffUser!.username,
      action: "live.moderator_permission.revoked",
      targetUser: String(target._id),
      meta: { username: target.username, reason: typeof req.body?.reason === "string" ? req.body.reason.slice(0, 500) : undefined },
    });
    await notify({ recipient: String(target._id), kind: "system", text: "Your Moderator Live access has been deactivated by an administrator." }).catch(() => undefined);
    return res.json({ permission, message: `Moderator Live deactivated for @${target.username}.` });
  } catch (error: unknown) {
    return res.status(500).json({ error: "Failed to deactivate Moderator Live", details: error instanceof Error ? error.message : undefined });
  }
});

export default router;

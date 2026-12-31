import { Router, Response } from "express";
import { Types } from "mongoose";
import { User } from "../../../../models/User";
import { authenticateStaff, requirePermission, AuthenticatedRequest } from "../../../../middleware/rbac";
import { logAudit } from "../../../../utils/auditLogger";
import {
  getMonetizationConfig,
  updateMonetizationConfig,
  computeCreatorMetrics,
  evaluateMonetizationEligibility,
} from "../../../../lib/monetization";

const router = Router();

/**
 * Module 6 — Admin monetization management.
 *
 *  - GET  /config                 : eligibility configuration (creators.view)
 *  - PUT  /config                 : update eligibility (monetization.manage, audited)
 *  - GET  /creators               : real per-creator metrics + status (creators.view)
 *  - GET  /creators/:userId       : one creator's metrics + evaluation
 *  - POST /users/:userId/enable   : enable monetization (monetization.manage, audited)
 *  - POST /users/:userId/disable  : disable monetization (monetization.manage, audited)
 *
 * NO earnings figures are produced anywhere here — only real engagement
 * records and configuration. Existing revenue reporting (staffPayments,
 * staffWallet, ad analytics) is untouched.
 */

// GET /api/v1/system/monetization/config
router.get("/config", authenticateStaff, requirePermission("creators.view"), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const config = await getMonetizationConfig();
    return res.json({ config });
  } catch {
    return res.status(500).json({ error: "Failed to load monetization configuration" });
  }
});

// PUT /api/v1/system/monetization/config
router.put("/config", authenticateStaff, requirePermission("monetization.manage"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const config = await updateMonetizationConfig(req.body, req.staffUser!.userId);
    await logAudit({ actor: req.staffUser!.userId, actorUsername: req.staffUser!.username, action: "monetization.config_updated", meta: { config } });
    return res.json({ config });
  } catch (error: unknown) {
    return res.status(400).json({ error: "Invalid monetization configuration", details: error instanceof Error ? error.message : undefined });
  }
});

// GET /api/v1/system/monetization/creators — list with real metrics
router.get("/creators", authenticateStaff, requirePermission("creators.view"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const statusFilter = typeof req.query.status === "string" ? req.query.status : undefined;
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";

    const filter: Record<string, unknown> = { isCreator: true, deletedAt: { $exists: false } };
    if (statusFilter === "active" || statusFilter === "none" || statusFilter === "disabled") {
      filter["monetization.status"] = statusFilter;
    }
    if (q) {
      filter.$or = [{ username: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }, { name: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }];
    }

    const creators = await User.find(filter)
      .select("name username email isCreator verified followersCount postsCount location monetization createdAt status")
      .sort({ followersCount: -1, createdAt: -1 })
      .limit(limit);

    const config = await getMonetizationConfig();
    const rows = await Promise.all(
      creators.map(async (c) => {
        const metrics = await computeCreatorMetrics(c);
        const evaluation = evaluateMonetizationEligibility(c, metrics, config);
        return {
          id: String(c._id),
          name: c.name,
          username: c.username,
          isCreator: c.isCreator,
          verified: c.verified,
          accountStatus: c.status,
          createdAt: c.createdAt,
          monetization: {
            status: c.monetization?.status ?? "none",
            enabledAt: c.monetization?.enabledAt ?? null,
            enabledBy: c.monetization?.enabledBy ?? null,
            note: c.monetization?.note ?? null,
          },
          location: c.location ? { country: c.location.country, province: c.location.province ?? null, district: c.location.district ?? null } : null,
          metrics,
          eligibility: { eligible: evaluation.eligible, unmet: evaluation.unmet },
        };
      }),
    );

    return res.json({ creators: rows, total: rows.length });
  } catch {
    return res.status(500).json({ error: "Failed to load creator monetization data" });
  }
});

// GET /api/v1/system/monetization/creators/:userId — one creator, full detail
router.get("/creators/:userId", authenticateStaff, requirePermission("creator.analytics.view"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!Types.ObjectId.isValid(String(req.params.userId))) return res.status(400).json({ error: "Invalid user id" });
    const creator = await User.findById(String(req.params.userId)).select("name username email isCreator verified followersCount followingCount postsCount location monetization createdAt status emailVerified");
    if (!creator) return res.status(404).json({ error: "Creator not found" });

    const [metrics, config] = await Promise.all([computeCreatorMetrics(creator), getMonetizationConfig()]);
    const evaluation = evaluateMonetizationEligibility(creator, metrics, config);
    return res.json({
      creator: {
        id: String(creator._id),
        name: creator.name,
        username: creator.username,
        email: creator.email,
        isCreator: creator.isCreator,
        verified: creator.verified,
        emailVerified: creator.emailVerified,
        accountStatus: creator.status,
        createdAt: creator.createdAt,
        monetization: {
          status: creator.monetization?.status ?? "none",
          enabledAt: creator.monetization?.enabledAt ?? null,
          disabledAt: creator.monetization?.disabledAt ?? null,
          note: creator.monetization?.note ?? null,
        },
        location: creator.location ? { country: creator.location.country, province: creator.location.province ?? null, district: creator.location.district ?? null, sector: creator.location.sector ?? null, city: creator.location.city ?? null } : null,
      },
      metrics,
      eligibility: evaluation,
    });
  } catch {
    return res.status(500).json({ error: "Failed to load creator" });
  }
});

// POST /api/v1/system/monetization/users/:userId/enable
router.post("/users/:userId/enable", authenticateStaff, requirePermission("monetization.manage"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!Types.ObjectId.isValid(String(req.params.userId))) return res.status(400).json({ error: "Invalid user id" });
    const target = await User.findById(String(req.params.userId)).select("username name monetization isCreator");
    if (!target) return res.status(404).json({ error: "User not found" });

    const now = new Date();
    target.monetization = {
      status: "active",
      enabledAt: now,
      enabledBy: new Types.ObjectId(req.staffUser!.userId),
      disabledAt: undefined,
      disabledBy: undefined,
      note: typeof req.body?.note === "string" ? req.body.note.slice(0, 500) : target.monetization?.note,
    };
    target.markModified("monetization");
    await target.save();

    await logAudit({
      actor: req.staffUser!.userId,
      actorUsername: req.staffUser!.username,
      action: "monetization.enabled",
      targetUser: String(target._id),
      meta: { username: target.username, note: req.body?.note },
    });
    return res.json({ ok: true, username: target.username, monetizationStatus: "active" });
  } catch (error: unknown) {
    return res.status(500).json({ error: "Failed to enable monetization", details: error instanceof Error ? error.message : undefined });
  }
});

// POST /api/v1/system/monetization/users/:userId/disable
router.post("/users/:userId/disable", authenticateStaff, requirePermission("monetization.manage"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!Types.ObjectId.isValid(String(req.params.userId))) return res.status(400).json({ error: "Invalid user id" });
    const target = await User.findById(String(req.params.userId)).select("username monetization");
    if (!target) return res.status(404).json({ error: "User not found" });

    const now = new Date();
    target.monetization = {
      status: "disabled",
      enabledAt: target.monetization?.enabledAt,
      enabledBy: target.monetization?.enabledBy,
      disabledAt: now,
      disabledBy: new Types.ObjectId(req.staffUser!.userId),
      note: typeof req.body?.note === "string" && req.body.note ? req.body.note.slice(0, 500) : target.monetization?.note,
    };
    target.markModified("monetization");
    await target.save();

    await logAudit({
      actor: req.staffUser!.userId,
      actorUsername: req.staffUser!.username,
      action: "monetization.disabled",
      targetUser: String(target._id),
      meta: { username: target.username, note: req.body?.note },
    });
    return res.json({ ok: true, username: target.username, monetizationStatus: "disabled" });
  } catch (error: unknown) {
    return res.status(500).json({ error: "Failed to disable monetization", details: error instanceof Error ? error.message : undefined });
  }
});

export default router;

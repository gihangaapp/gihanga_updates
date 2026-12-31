/**
 * ⚠️ COMPATIBILITY COPY — do not edit; edit the canonical file instead:
 *     src/routes/v1/system/uploads/staffUploads.ts
 *
 * This copy exists ONLY so the TypeScript build also passes if a copy of this
 * file was placed in src/routes/v1/uploads/ by an earlier manual sync (tsc
 * compiles every file under src/, and the canonical file's ../../../../
 * imports cannot resolve from this shallower folder — that produced
 * "TS2307: Cannot find module '../../../../middleware/rbac'" on Render).
 *
 * The running server mounts ONLY the canonical file (see src/app.ts); this
 * copy is never imported at runtime. Its import depth (../../../) is correct
 * for THIS folder. Safe to delete once the canonical file is the only copy.
 */
import { Router, Response } from "express";
import { authenticateStaff, requirePermission, AuthenticatedRequest } from "../../../middleware/rbac";
import { logAudit } from "../../../utils/auditLogger";
import { getUploadPricingConfig, updateUploadPricingConfig, UPLOAD_PRICING_DEFAULTS } from "../../../lib/uploadPricing";

const router = Router();

/**
 * Module 3 — Admin upload pricing configuration.
 *
 * Admin/SuperAdmin configure:
 *  1. Maximum free video duration (default 6 minutes — configurable).
 *  2. Pricing for videos exceeding the free duration (tiered rules).
 *  3. Restrictions/policies for monetized accounts (separate free limit).
 *  4. Enable/disable the whole pricing rule.
 *
 * All prices/thresholds are admin-set values stored in the Setting model —
 * nothing is hardcoded in the frontend, and no default currency amounts are
 * invented by the platform.
 */

// GET /api/v1/system/uploads/pricing
router.get("/pricing", authenticateStaff, requirePermission("uploads.pricing.manage"), async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const config = await getUploadPricingConfig();
    return res.json({
      config,
      defaults: UPLOAD_PRICING_DEFAULTS,
      pricingConfigured: config.rules.some((r) => r.flatRwf > 0 || r.perExtraMinuteRwf > 0),
    });
  } catch {
    return res.status(500).json({ error: "Failed to load upload pricing configuration" });
  }
});

// PUT /api/v1/system/uploads/pricing
router.put("/pricing", authenticateStaff, requirePermission("uploads.pricing.manage"), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updates: Parameters<typeof updateUploadPricingConfig>[0] = {};

    if (body.enabled !== undefined) updates.enabled = Boolean(body.enabled);
    if (body.freeSeconds !== undefined) {
      const n = Number(body.freeSeconds);
      if (!Number.isFinite(n) || n < 1 || n > 86_400) return res.status(400).json({ error: "freeSeconds must be between 1 and 86400" });
      updates.freeSeconds = Math.round(n);
    }
    if (body.monetizedFreeSeconds !== undefined) {
      const n = Number(body.monetizedFreeSeconds);
      if (!Number.isFinite(n) || n < 0 || n > 86_400) return res.status(400).json({ error: "monetizedFreeSeconds must be between 0 (unlimited) and 86400" });
      updates.monetizedFreeSeconds = Math.round(n);
    }
    if (body.maxVideoSeconds !== undefined) {
      if (body.maxVideoSeconds === null || body.maxVideoSeconds === "") {
        updates.maxVideoSeconds = null;
      } else {
        const n = Number(body.maxVideoSeconds);
        if (!Number.isFinite(n) || n < 1 || n > 86_400) return res.status(400).json({ error: "maxVideoSeconds must be between 1 and 86400 or null" });
        updates.maxVideoSeconds = Math.round(n);
      }
    }
    if (body.rules !== undefined) {
      if (!Array.isArray(body.rules)) return res.status(400).json({ error: "rules must be an array of tiers" });
      updates.rules = body.rules as typeof updates.rules;
    }

    const config = await updateUploadPricingConfig(updates, req.staffUser!.userId);
    await logAudit({ actor: req.staffUser!.userId, actorUsername: req.staffUser!.username, action: "uploads.pricing_updated", meta: { config } });
    return res.json({ config });
  } catch (error: unknown) {
    return res.status(400).json({ error: "Invalid upload pricing configuration", details: error instanceof Error ? error.message : undefined });
  }
});

export default router;

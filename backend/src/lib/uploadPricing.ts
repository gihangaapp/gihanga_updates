/**
 * uploadPricing.ts — Module 3
 *
 * Server-side video-upload duration pricing engine. THE authoritative source
 * for upload rules: the frontend only displays quotes returned by the backend.
 *
 * Business rule (default): non-monetized accounts can publish videos up to
 * `freeSeconds` (default 360 = six minutes) for free; longer videos require a
 * verified payment before publication. The threshold is a CONFIG default, not
 * a hardcode — Admin/SuperAdmin change it via the Setting model and the
 * staff dashboard.
 *
 * Pricing is tier-based and entirely admin-configured:
 *   rules: [{ upToSeconds | null (∞), flatRwf, perExtraMinuteRwf }]
 * The first rule whose `upToSeconds` covers the exceeded seconds applies:
 *   price = flatRwf + ceil((seconds - freeSeconds) / 60) * perExtraMinuteRwf
 *
 * NO default currency amounts are invented: shipped defaults are flat 0 /
 * extra 0 with pricing enabled, which BLOCKS over-limit publication with a
 * clear "pricing not configured" message until an admin sets real prices.
 *
 * Monetized accounts follow a separate policy key (`monetizedFreeSeconds`;
 * 0 = unlimited, the shipped default) so existing monetized privileges are
 * preserved but stay configurable.
 */

import { Setting } from "../models/Setting";
import { Types } from "mongoose";

export interface UploadPricingRule {
  /** Duration cap (seconds since publication start) this tier covers; null = no upper bound. */
  upToSeconds: number | null;
  /** Flat RWF charged when this tier applies. */
  flatRwf: number;
  /** Additional RWF per started extra minute beyond the free limit. */
  perExtraMinuteRwf: number;
}

export interface UploadPricingConfig {
  /** Master switch — when false, no duration gate is applied at all. */
  enabled: boolean;
  /** Free duration for NON-monetized accounts (default 360 s = 6 min). */
  freeSeconds: number;
  /** Free duration for MONETIZED accounts (0 = unlimited). */
  monetizedFreeSeconds: number;
  /** Admin-defined price tiers for over-limit videos. */
  rules: UploadPricingRule[];
  /** Upper bound (seconds) accepted for upload at all; null = only size limits apply. */
  maxVideoSeconds: number | null;
}

export const SETTING_KEYS = {
  enabled: "upload_pricing_enabled",
  freeSeconds: "upload_free_video_seconds",
  monetizedFreeSeconds: "upload_monetized_free_seconds",
  rules: "upload_pricing_rules",
  maxVideoSeconds: "upload_max_video_seconds",
} as const;

export const UPLOAD_PRICING_DEFAULTS: UploadPricingConfig = {
  enabled: true,
  freeSeconds: 360,
  monetizedFreeSeconds: 0, // 0 = unlimited for monetized creators (preserved behavior)
  rules: [{ upToSeconds: null, flatRwf: 0, perExtraMinuteRwf: 0 }],
  maxVideoSeconds: null,
};

export type MonetizationLike = { monetization?: { status?: string } } | null | undefined;

export function isMonetized(user: MonetizationLike): boolean {
  return user?.monetization?.status === "active";
}

function sanitizeRule(raw: unknown): UploadPricingRule | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const flat = Number(r.flatRwf);
  const extra = Number(r.perExtraMinuteRwf);
  const upTo = r.upToSeconds === null || r.upToSeconds === undefined || r.upToSeconds === "" ? null : Number(r.upToSeconds);
  if (!Number.isFinite(flat) || flat < 0 || !Number.isFinite(extra) || extra < 0) return null;
  if (upTo !== null && (!Number.isFinite(upTo) || upTo <= 0)) return null;
  return { upToSeconds: upTo, flatRwf: Math.round(flat), perExtraMinuteRwf: Math.round(extra) };
}

export function sanitizeRules(raw: unknown): UploadPricingRule[] {
  const list = Array.isArray(raw) ? raw.map(sanitizeRule).filter((r): r is UploadPricingRule => r !== null) : [];
  if (list.length === 0) return UPLOAD_PRICING_DEFAULTS.rules;
  // Keep tiers sorted by their upper bound, with null (∞) last.
  return list.sort((a, b) => {
    if (a.upToSeconds === null) return 1;
    if (b.upToSeconds === null) return -1;
    return a.upToSeconds - b.upToSeconds;
  });
}

function positiveOr(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export async function getUploadPricingConfig(): Promise<UploadPricingConfig> {
  const settings = await Setting.find({ key: { $in: Object.values(SETTING_KEYS) } }).lean();
  const map = new Map(settings.map((s) => [s.key, s.value] as const));
  const rules = sanitizeRules(map.get(SETTING_KEYS.rules));
  const maxVideoRaw = map.get(SETTING_KEYS.maxVideoSeconds);
  return {
    enabled: map.get(SETTING_KEYS.enabled) === undefined ? UPLOAD_PRICING_DEFAULTS.enabled : Boolean(map.get(SETTING_KEYS.enabled)),
    freeSeconds: Math.max(1, positiveOr(map.get(SETTING_KEYS.freeSeconds), UPLOAD_PRICING_DEFAULTS.freeSeconds)),
    monetizedFreeSeconds: positiveOr(map.get(SETTING_KEYS.monetizedFreeSeconds), UPLOAD_PRICING_DEFAULTS.monetizedFreeSeconds),
    rules,
    maxVideoSeconds:
      maxVideoRaw === undefined || maxVideoRaw === null || maxVideoRaw === ""
        ? null
        : Math.max(1, positiveOr(maxVideoRaw, 0)) || null,
  };
}

export async function updateUploadPricingConfig(
  updates: Partial<{
    enabled: boolean;
    freeSeconds: number;
    monetizedFreeSeconds: number;
    rules: UploadPricingRule[];
    maxVideoSeconds: number | null;
  }>,
  updatedBy: string,
): Promise<UploadPricingConfig> {
  const keyMap: Record<string, string> = {
    enabled: SETTING_KEYS.enabled,
    freeSeconds: SETTING_KEYS.freeSeconds,
    monetizedFreeSeconds: SETTING_KEYS.monetizedFreeSeconds,
    rules: SETTING_KEYS.rules,
    maxVideoSeconds: SETTING_KEYS.maxVideoSeconds,
  };
  const ops = Object.entries(updates)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => ({
      updateOne: {
        filter: { key: keyMap[k] },
        update: {
          $set: {
            key: keyMap[k],
            value: k === "rules" ? sanitizeRules(v) : v,
            category: "limits" as const,
            updatedBy: Types.ObjectId.isValid(updatedBy) ? new Types.ObjectId(updatedBy) : undefined,
          },
        },
        upsert: true,
      },
    }));
  if (ops.length > 0) await Setting.bulkWrite(ops);
  return getUploadPricingConfig();
}

export interface UploadRequirementInput {
  /** Measured server-side (videoDuration.ts) — never client-supplied. */
  durationSeconds: number | null;
  monetized: boolean;
  config: UploadPricingConfig;
}

export interface UploadPriceQuote {
  /** Total in RWF (whole numbers). */
  priceRwf: number;
  /** The tier rule that produced this price. */
  rule: UploadPricingRule | null;
  /** Extra minutes charged beyond the free allowance. */
  extraMinutes: number;
  breakdown: { line: string; value: string }[];
}

export type UploadRequirement =
  | { required: false; reason: "pricing-disabled" | "within-free-limit" | "monetized-unlimited" }
  | { required: true; reason: "exceeds-free-limit"; freeSeconds: number; durationSeconds: number; quote: UploadPriceQuote; pricingConfigured: boolean }
  | { required: true; reason: "unmeasurable-duration"; freeSeconds: number; durationSeconds: null; quote: null; pricingConfigured: false }
  | { required: false; reason: "exceeds-max-duration"; maxVideoSeconds: number; durationSeconds: number };

/**
 * Decides whether a video publication needs payment and at what price.
 * Pure function — trivially unit-testable.
 */
export function evaluateUploadRequirement(input: UploadRequirementInput): UploadRequirement {
  const { durationSeconds, monetized, config } = input;

  if (!config.enabled) return { required: false, reason: "pricing-disabled" };

  const limit = monetized ? config.monetizedFreeSeconds : config.freeSeconds;

  if (durationSeconds === null) {
    // Server could not measure the file. When pricing is enabled we fail
    // CLOSED for non-monetized accounts: an unmeasured video must never
    // silently bypass payment. Monetized creators with unlimited policy pass.
    if (monetized && limit === 0) return { required: false, reason: "monetized-unlimited" };
    return { required: true, reason: "unmeasurable-duration", freeSeconds: limit, durationSeconds: null, quote: null, pricingConfigured: false };
  }

  if (config.maxVideoSeconds !== null && durationSeconds > config.maxVideoSeconds) {
    return { required: false, reason: "exceeds-max-duration", maxVideoSeconds: config.maxVideoSeconds, durationSeconds };
  }

  if (monetized && limit === 0) return { required: false, reason: "monetized-unlimited" };

  if (durationSeconds <= limit) return { required: false, reason: "within-free-limit" };

  const extraSeconds = durationSeconds - limit;
  const extraMinutes = Math.ceil(extraSeconds / 60);
  const rule =
    config.rules.find((r) => r.upToSeconds === null || extraSeconds <= r.upToSeconds) ?? config.rules[config.rules.length - 1] ?? null;

  const priceRwf = rule ? rule.flatRwf + extraMinutes * rule.perExtraMinuteRwf : 0;
  const pricingConfigured = !!rule && (rule.flatRwf > 0 || rule.perExtraMinuteRwf > 0);

  return {
    required: true,
    reason: "exceeds-free-limit",
    freeSeconds: limit,
    durationSeconds,
    pricingConfigured,
    quote: {
      priceRwf,
      rule,
      extraMinutes,
      breakdown: [
        { line: "Video duration", value: `${Math.floor(durationSeconds / 60)}m ${Math.round(durationSeconds % 60)}s` },
        { line: "Free limit", value: `${Math.floor(limit / 60)} min` },
        { line: "Extra minutes", value: `${extraMinutes}` },
        ...(rule ? [{ line: "Tier", value: rule.upToSeconds === null ? "Any length" : `Up to ${Math.floor((limit + rule.upToSeconds) / 60)} min` }] : []),
        { line: "Total", value: `${priceRwf.toLocaleString()} RWF` },
      ],
    },
  };
}

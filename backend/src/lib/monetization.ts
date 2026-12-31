/**
 * monetization.ts — Module 6
 *
 * Creator monetization configuration + performance tracking.
 *
 * Factors (per the client's requirements): time (account age / eligible
 * periods), location (allowed countries), user (account status, creator,
 * verification), views, achievements, likes. All metrics are computed from
 * real backend records (Post aggregates, UserAchievement, Follow counters,
 * User.location) — never fabricated.
 *
 * NO earnings formula is invented: the platform does not have a payout engine
 * and this module only tracks eligibility + performance. A future payout
 * formula must be explicitly configured and auditable (documented in the
 * development report).
 *
 * Config lives in ONE Setting row (key `monetization_eligibility`, category
 * "monetization").
 */

import { Setting } from "../models/Setting";
import { Post } from "../models/Post";
import { UserAchievement } from "../models/Achievement";
import { Types } from "mongoose";
import type { IUser } from "../models/User";

export const MONETIZATION_ELIGIBILITY_KEY = "monetization_eligibility";

export interface MonetizationEligibilityConfig {
  requireCreator: boolean;
  requireEmailVerified: boolean;
  requirePlatformVerified: boolean;
  /** Account must be at least this many days old. */
  minAccountAgeDays: number;
  /** Restrict monetization to specific countries (ISO-2 list, empty = all). */
  allowedCountries: string[];
  /** Optional fixed period window (e.g. a program cohort); null = always. */
  eligiblePeriodStart: string | null;
  eligiblePeriodEnd: string | null;
  minPosts: number;
  minTotalViews: number;
  minTotalLikes: number;
  minFollowers: number;
  minAchievements: number;
}

export const MONETIZATION_DEFAULTS: MonetizationEligibilityConfig = {
  requireCreator: true,
  requireEmailVerified: false,
  requirePlatformVerified: false,
  minAccountAgeDays: 0,
  allowedCountries: [],
  eligiblePeriodStart: null,
  eligiblePeriodEnd: null,
  minPosts: 0,
  minTotalViews: 0,
  minTotalLikes: 0,
  minFollowers: 0,
  minAchievements: 0,
};

export interface CreatorMetrics {
  postsCount: number;
  totalViews: number;
  totalLikes: number;
  totalComments: number;
  followersCount: number;
  achievementsCount: number;
  accountAgeDays: number;
  country?: string;
  province?: string;
  district?: string;
}

function numOr(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.map((x) => String(x).toUpperCase().trim()).filter(Boolean).slice(0, 100) : [];
}

function dateOrNull(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : v;
}

export function sanitizeMonetizationConfig(raw: unknown): MonetizationEligibilityConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const countries = strList(r.allowedCountries).filter((c) => /^[A-Z]{2}$/.test(c));
  return {
    requireCreator: r.requireCreator === undefined ? MONETIZATION_DEFAULTS.requireCreator : Boolean(r.requireCreator),
    requireEmailVerified: Boolean(r.requireEmailVerified),
    requirePlatformVerified: Boolean(r.requirePlatformVerified),
    minAccountAgeDays: numOr(r.minAccountAgeDays, 0),
    allowedCountries: countries,
    eligiblePeriodStart: dateOrNull(r.eligiblePeriodStart),
    eligiblePeriodEnd: dateOrNull(r.eligiblePeriodEnd),
    minPosts: numOr(r.minPosts, 0),
    minTotalViews: numOr(r.minTotalViews, 0),
    minTotalLikes: numOr(r.minTotalLikes, 0),
    minFollowers: numOr(r.minFollowers, 0),
    minAchievements: numOr(r.minAchievements, 0),
  };
}

export async function getMonetizationConfig(): Promise<MonetizationEligibilityConfig> {
  const row = await Setting.findOne({ key: MONETIZATION_ELIGIBILITY_KEY }).lean();
  return sanitizeMonetizationConfig(row?.value);
}

export async function updateMonetizationConfig(raw: unknown, updatedBy: string): Promise<MonetizationEligibilityConfig> {
  const sanitized = sanitizeMonetizationConfig(raw);
  await Setting.updateOne(
    { key: MONETIZATION_ELIGIBILITY_KEY },
    {
      $set: {
        key: MONETIZATION_ELIGIBILITY_KEY,
        value: sanitized,
        category: "monetization",
        updatedBy: Types.ObjectId.isValid(updatedBy) ? new Types.ObjectId(updatedBy) : undefined,
      },
    },
    { upsert: true },
  );
  return sanitized;
}

/** Computes a creator's real performance metrics from backend records. */
export async function computeCreatorMetrics(user: IUser | { _id: Types.ObjectId | string; createdAt?: Date; followersCount?: number; location?: IUser["location"] }): Promise<CreatorMetrics> {
  const userId = typeof user._id === "string" ? new Types.ObjectId(user._id) : user._id;

  const [postAgg, achievementsCount] = await Promise.all([
    Post.aggregate<{ _id: null; views: number; likes: number; comments: number; posts: number }>([
      { $match: { author: userId, status: "published" } },
      {
        $group: {
          _id: null,
          views: { $sum: { $ifNull: ["$viewsCount", 0] } },
          likes: { $sum: { $ifNull: ["$likesCount", 0] } },
          comments: { $sum: { $ifNull: ["$commentsCount", 0] } },
          posts: { $sum: 1 },
        },
      },
    ]),
    UserAchievement.countDocuments({ user: userId, revokedAt: null }),
  ]);

  const createdAt = user.createdAt ? new Date(user.createdAt) : null;
  const accountAgeDays = createdAt ? Math.max(0, Math.floor((Date.now() - createdAt.getTime()) / 86_400_000)) : 0;
  const agg = postAgg[0];

  return {
    postsCount: agg?.posts ?? 0,
    totalViews: agg?.views ?? 0,
    totalLikes: agg?.likes ?? 0,
    totalComments: agg?.comments ?? 0,
    followersCount: user.followersCount ?? 0,
    achievementsCount,
    accountAgeDays,
    country: user.location?.country,
    province: user.location?.province,
    district: user.location?.district,
  };
}

export interface MonetizationEvaluation {
  eligible: boolean;
  unmet: string[];
  configSummary: {
    requireCreator: boolean;
    minAccountAgeDays: number;
    minPosts: number;
    minTotalViews: number;
    minTotalLikes: number;
    minFollowers: number;
    minAchievements: number;
    allowedCountries: string[];
    hasPeriod: boolean;
  };
}

function meets(value: number | undefined, min: number): boolean {
  return min <= 0 || (value ?? 0) >= min;
}

/** Pure eligibility evaluation against the configured factors. */
export function evaluateMonetizationEligibility(
  user: {
    isCreator?: boolean;
    emailVerified?: boolean;
    verified?: boolean;
    status?: string;
    createdAt?: Date | null;
    location?: { country?: string } | null;
  },
  metrics: CreatorMetrics,
  config: MonetizationEligibilityConfig,
  now: Date = new Date(),
): MonetizationEvaluation {
  const unmet: string[] = [];

  if (user.status !== "active") unmet.push("Account is not in good standing");
  if (config.requireCreator && !user.isCreator) unmet.push("Creator account required");
  if (config.requireEmailVerified && user.emailVerified === false) unmet.push("Email not verified");
  if (config.requirePlatformVerified && user.verified === false) unmet.push("Platform verification required");

  if (config.minAccountAgeDays > 0 && metrics.accountAgeDays < config.minAccountAgeDays) {
    unmet.push(`Account age below ${config.minAccountAgeDays} days`);
  }
  if (config.allowedCountries.length > 0) {
    const country = user.location?.country?.toUpperCase();
    if (!country || !config.allowedCountries.includes(country)) {
      unmet.push(`Monetization is not available in your country${country ? ` (${country})` : ""}`);
    }
  }
  if (config.eligiblePeriodStart || config.eligiblePeriodEnd) {
    const start = config.eligiblePeriodStart ? new Date(config.eligiblePeriodStart).getTime() : -Infinity;
    const end = config.eligiblePeriodEnd ? new Date(config.eligiblePeriodEnd).getTime() : Infinity;
    if (now.getTime() < start || now.getTime() > end) {
      unmet.push("Outside the eligible monetization period");
    }
  }

  if (!meets(metrics.postsCount, config.minPosts)) unmet.push(`Needs ${config.minPosts} published posts`);
  if (!meets(metrics.totalViews, config.minTotalViews)) unmet.push(`Needs ${config.minTotalViews.toLocaleString()} total views`);
  if (!meets(metrics.totalLikes, config.minTotalLikes)) unmet.push(`Needs ${config.minTotalLikes.toLocaleString()} total likes`);
  if (!meets(metrics.followersCount, config.minFollowers)) unmet.push(`Needs ${config.minFollowers.toLocaleString()} followers`);
  if (!meets(metrics.achievementsCount, config.minAchievements)) unmet.push(`Needs ${config.minAchievements} achievement${config.minAchievements !== 1 ? "s" : ""}`);

  return {
    eligible: unmet.length === 0,
    unmet,
    configSummary: {
      requireCreator: config.requireCreator,
      minAccountAgeDays: config.minAccountAgeDays,
      minPosts: config.minPosts,
      minTotalViews: config.minTotalViews,
      minTotalLikes: config.minTotalLikes,
      minFollowers: config.minFollowers,
      minAchievements: config.minAchievements,
      allowedCountries: config.allowedCountries,
      hasPeriod: Boolean(config.eligiblePeriodStart || config.eligiblePeriodEnd),
    },
  };
}

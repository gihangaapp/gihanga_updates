/**
 * liveEligibility.ts — Module 5
 *
 * Admin-configurable live-stream eligibility:
 *  - NORMAL LIVE: rules applied to ordinary users and creators at
 *    POST /live/start. Shipped defaults are all-zero/off, which preserves
 *    the existing behavior (any active account may go live) until an admin
 *    tightens them. Nothing is hardcoded beyond these safe defaults.
 *  - MODERATOR LIVE: a per-user permission granted by admins
 *    (ModeratorLivePermission) plus staff roles. Requirements that feed the
 *    candidate list are configurable (min posts/views/followers etc.); the
 *    DECISION itself stays with the admin — meeting metrics only makes a
 *    creator appear as a candidate.
 *
 * All evaluation is pure and server-side.
 */

import { Setting } from "../models/Setting";
import { Types } from "mongoose";

export const LIVE_NORMAL_ELIGIBILITY_KEY = "live_normal_eligibility";
export const LIVE_MODERATOR_REQUIREMENTS_KEY = "live_moderator_requirements";

export interface NormalLiveEligibilityConfig {
  /** When false, Normal Live is closed for everyone except staff hosts. */
  enabled: boolean;
  /** Minimum account age in days. */
  minAccountAgeDays: number;
  minPosts: number;
  minFollowers: number;
  /** Require a verified email to go live. */
  requireEmailVerified: boolean;
  /** Restrict Normal Live to creators only (staff unaffected). */
  requireCreator: boolean;
  /** Require the user to have earned at least one achievement. */
  minAchievements: number;
}

export interface ModeratorLiveRequirementsConfig {
  minAccountAgeDays: number;
  minPosts: number;
  minTotalViews: number;
  minFollowers: number;
  /** Suggested (display-only) — the admin decides per candidate. */
  requireVerified: boolean;
}

export const NORMAL_LIVE_DEFAULTS: NormalLiveEligibilityConfig = {
  enabled: true,
  minAccountAgeDays: 0,
  minPosts: 0,
  minFollowers: 0,
  requireEmailVerified: false,
  requireCreator: false,
  minAchievements: 0,
};

export const MODERATOR_REQUIREMENTS_DEFAULTS: ModeratorLiveRequirementsConfig = {
  minAccountAgeDays: 0,
  minPosts: 0,
  minTotalViews: 0,
  minFollowers: 0,
  requireVerified: false,
};

function numOr(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function sanitizeNormalLiveConfig(raw: unknown): NormalLiveEligibilityConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    enabled: r.enabled === undefined ? NORMAL_LIVE_DEFAULTS.enabled : Boolean(r.enabled),
    minAccountAgeDays: Math.floor(numOr(r.minAccountAgeDays, 0)),
    minPosts: Math.floor(numOr(r.minPosts, 0)),
    minFollowers: Math.floor(numOr(r.minFollowers, 0)),
    requireEmailVerified: Boolean(r.requireEmailVerified),
    requireCreator: Boolean(r.requireCreator),
    minAchievements: Math.floor(numOr(r.minAchievements, 0)),
  };
}

export function sanitizeModeratorRequirements(raw: unknown): ModeratorLiveRequirementsConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    minAccountAgeDays: Math.floor(numOr(r.minAccountAgeDays, 0)),
    minPosts: Math.floor(numOr(r.minPosts, 0)),
    minTotalViews: Math.floor(numOr(r.minTotalViews, 0)),
    minFollowers: Math.floor(numOr(r.minFollowers, 0)),
    requireVerified: Boolean(r.requireVerified),
  };
}

async function readConfig<T>(key: string, sanitize: (raw: unknown) => T): Promise<T> {
  const row = await Setting.findOne({ key }).lean();
  return sanitize(row?.value);
}

async function writeConfig(key: string, value: unknown, sanitize: (raw: unknown) => unknown, updatedBy: string): Promise<void> {
  await Setting.updateOne(
    { key },
    {
      $set: {
        key,
        value: sanitize(value),
        category: "features",
        updatedBy: Types.ObjectId.isValid(updatedBy) ? new Types.ObjectId(updatedBy) : undefined,
      },
    },
    { upsert: true },
  );
}

export const getNormalLiveEligibilityConfig = () => readConfig(LIVE_NORMAL_ELIGIBILITY_KEY, sanitizeNormalLiveConfig);
export const getModeratorRequirementsConfig = () => readConfig(LIVE_MODERATOR_REQUIREMENTS_KEY, sanitizeModeratorRequirements);

export const updateNormalLiveEligibilityConfig = (v: unknown, updatedBy: string) =>
  writeConfig(LIVE_NORMAL_ELIGIBILITY_KEY, v, sanitizeNormalLiveConfig, updatedBy);
export const updateModeratorRequirementsConfig = (v: unknown, updatedBy: string) =>
  writeConfig(LIVE_MODERATOR_REQUIREMENTS_KEY, v, sanitizeModeratorRequirements, updatedBy);

export interface LiveEligibilitySubject {
  status: string;
  role: string;
  createdAt: Date | string | null;
  postsCount?: number;
  followersCount?: number;
  emailVerified?: boolean;
  isCreator?: boolean;
  achievementsCount?: number;
}

export type EligibilityResult = { eligible: true } | { eligible: false; reasons: string[] };

/**
 * Pure evaluation of Normal Live eligibility. Staff roles always pass (they
 * use their own hosting path); banned/suspended accounts never stream.
 */
export function evaluateNormalLiveEligibility(user: LiveEligibilitySubject, config: NormalLiveEligibilityConfig, now: Date = new Date()): EligibilityResult {
  if (user.role !== "user" && user.role !== "creator") return { eligible: true };
  const reasons: string[] = [];

  if (config.enabled === false) {
    reasons.push("Live streaming is currently disabled by the platform administrators.");
  }
  if (user.status !== "active") {
    reasons.push("Your account must be in good standing to start a live stream.");
  }
  if (config.requireCreator && !user.isCreator) {
    reasons.push("Live streaming currently requires a creator account.");
  }
  if (config.requireEmailVerified && user.emailVerified === false) {
    reasons.push("Verify your email address to unlock live streaming.");
  }
  if (config.minAccountAgeDays > 0) {
    const createdAt = user.createdAt ? new Date(user.createdAt) : null;
    const ageDays = createdAt ? Math.floor((now.getTime() - createdAt.getTime()) / 86_400_000) : 0;
    if (ageDays < config.minAccountAgeDays) {
      const remaining = config.minAccountAgeDays - ageDays;
      reasons.push(`Your account needs to be at least ${config.minAccountAgeDays} day${config.minAccountAgeDays !== 1 ? "s" : ""} old (${remaining} more day${remaining !== 1 ? "s" : ""} to go).`);
    }
  }
  if (config.minPosts > 0 && (user.postsCount ?? 0) < config.minPosts) {
    reasons.push(`Publish at least ${config.minPosts} post${config.minPosts !== 1 ? "s" : ""} before going live (you have ${user.postsCount ?? 0}).`);
  }
  if (config.minFollowers > 0 && (user.followersCount ?? 0) < config.minFollowers) {
    reasons.push(`You need at least ${config.minFollowers} follower${config.minFollowers !== 1 ? "s" : ""} to go live (you have ${user.followersCount ?? 0}).`);
  }
  if (config.minAchievements > 0 && (user.achievementsCount ?? 0) < config.minAchievements) {
    reasons.push(`Earn at least ${config.minAchievements} achievement${config.minAchievements !== 1 ? "s" : ""} to unlock live streaming.`);
  }

  return reasons.length === 0 ? { eligible: true } : { eligible: false, reasons };
}

export interface ModeratorCandidateMetrics {
  createdAt: Date | string | null;
  postsCount?: number;
  followersCount?: number;
  totalViews?: number;
  verified?: boolean;
}

/** Pure check for the moderator-candidate listing (advisory — admin decides). */
export function evaluateModeratorCandidate(metrics: ModeratorCandidateMetrics, config: ModeratorLiveRequirementsConfig, now: Date = new Date()): { meetsRequirements: boolean; unmet: string[] } {
  const unmet: string[] = [];
  if (config.minAccountAgeDays > 0) {
    const createdAt = metrics.createdAt ? new Date(metrics.createdAt) : null;
    const ageDays = createdAt ? Math.floor((now.getTime() - createdAt.getTime()) / 86_400_000) : 0;
    if (ageDays < config.minAccountAgeDays) unmet.push(`Account age < ${config.minAccountAgeDays}d`);
  }
  if (config.minPosts > 0 && (metrics.postsCount ?? 0) < config.minPosts) unmet.push(`Posts < ${config.minPosts}`);
  if (config.minTotalViews > 0 && (metrics.totalViews ?? 0) < config.minTotalViews) unmet.push(`Views < ${config.minTotalViews.toLocaleString()}`);
  if (config.minFollowers > 0 && (metrics.followersCount ?? 0) < config.minFollowers) unmet.push(`Followers < ${config.minFollowers}`);
  if (config.requireVerified && metrics.verified === false) unmet.push("Not verified");
  return { meetsRequirements: unmet.length === 0, unmet };
}

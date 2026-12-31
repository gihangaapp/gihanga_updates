/**
 * storySubscriptions.ts — Module 4
 *
 * Story frame tier entitlement logic + admin-configurable pricing.
 *
 * Tiers: free < premium < premium_plus. Premium Plus includes Premium and
 * Free frames; Premium includes Free frames (the configured access policy —
 * see the module spec's "appropriate lower-tier frames").
 *
 * Pricing comes from ONE Setting row (key `story_subscription_pricing`,
 * category "features"):
 *   { premium: { priceRwf, days }, premium_plus: { priceRwf, days } }
 * Shipped defaults are null (NOT configured). Purchases are rejected with a
 * clear message until an admin sets real values — no invented prices.
 *
 * All entitlement checks are pure and server-side.
 */

import { Setting } from "../models/Setting";
import { StorySubscription, type IStorySubscription } from "../models/StorySubscription";
import { Types } from "mongoose";
import type { StoryFrameTier } from "../models/Story";

export const STORY_SUBSCRIPTION_PRICING_KEY = "story_subscription_pricing";

export interface StoryTierPricing {
  priceRwf: number | null;
  days: number | null;
}

export interface StorySubscriptionPricing {
  premium: StoryTierPricing;
  premium_plus: StoryTierPricing;
}

const TIER_ORDER: Record<StoryFrameTier, number> = { free: 0, premium: 1, premium_plus: 2 };

export const STORY_SUBSCRIPTION_DEFAULTS: StorySubscriptionPricing = {
  premium: { priceRwf: null, days: null },
  premium_plus: { priceRwf: null, days: null },
};

function sanitizeTier(raw: unknown): StoryTierPricing {
  if (!raw || typeof raw !== "object") return { priceRwf: null, days: null };
  const r = raw as Record<string, unknown>;
  const price = r.priceRwf === null || r.priceRwf === undefined || r.priceRwf === "" ? null : Number(r.priceRwf);
  const days = r.days === null || r.days === undefined || r.days === "" ? null : Number(r.days);
  return {
    priceRwf: price !== null && Number.isFinite(price) && price >= 0 ? Math.round(price) : null,
    days: days !== null && Number.isFinite(days) && days >= 1 ? Math.round(days) : null,
  };
}

export function sanitizePricing(raw: unknown): StorySubscriptionPricing {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    premium: sanitizeTier(r.premium),
    premium_plus: sanitizeTier(r.premium_plus),
  };
}

export async function getStorySubscriptionPricing(): Promise<StorySubscriptionPricing> {
  const row = await Setting.findOne({ key: STORY_SUBSCRIPTION_PRICING_KEY }).lean();
  return sanitizePricing(row?.value);
}

export async function updateStorySubscriptionPricing(pricing: unknown, updatedBy: string): Promise<StorySubscriptionPricing> {
  const sanitized = sanitizePricing(pricing);
  await Setting.updateOne(
    { key: STORY_SUBSCRIPTION_PRICING_KEY },
    {
      $set: {
        key: STORY_SUBSCRIPTION_PRICING_KEY,
        value: sanitized,
        category: "features",
        updatedBy: Types.ObjectId.isValid(updatedBy) ? new Types.ObjectId(updatedBy) : undefined,
      },
    },
    { upsert: true },
  );
  return sanitized;
}

export function tierAtLeast(tier: StoryFrameTier, required: StoryFrameTier): boolean {
  return TIER_ORDER[tier] >= TIER_ORDER[required];
}

/** Does an active subscription of `tier` unlock a `required`-tier frame? */
export function subscriptionUnlocksTier(tier: StoryFrameTier | null, required: StoryFrameTier): boolean {
  if (required === "free") return true;
  if (!tier) return false;
  return tierAtLeast(tier, required);
}

/**
 * The user's current entitlement: the newest ACTIVE subscription whose window
 * covers now. Expired rows never grant access (checked at read time, not by
 * a sweeper). Returns null when no subscription is active.
 */
export async function getActiveSubscription(userId: string): Promise<IStorySubscription | null> {
  const now = new Date();
  return StorySubscription.findOne({
    user: new Types.ObjectId(userId),
    status: "active",
    expiresAt: { $gt: now },
  })
    .sort({ expiresAt: -1 })
    .lean<IStorySubscription | null>();
}

/**
 * Marks subscriptions whose window has elapsed as "expired". Called from the
 * story sweeper; harmless to run repeatedly.
 */
export async function expireDueSubscriptions(): Promise<number> {
  const now = new Date();
  const result = await StorySubscription.updateMany({ status: "active", expiresAt: { $lte: now } }, { $set: { status: "expired" } });
  return result.modifiedCount ?? 0;
}

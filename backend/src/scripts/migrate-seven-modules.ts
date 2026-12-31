/**
 * migrate-seven-modules.ts
 *
 * Idempotent, backward-compatible migration for the seven-module upgrade:
 *   1. Seeds the default story frame catalogue (Free / Premium / Premium Plus
 *      designs — presentation data only; NO prices invented).
 *   2. Writes the default platform configuration rows (ad placements, upload
 *      pricing, story subscription pricing, monetization eligibility, live
 *      eligibility) so admins see and edit the live values in one place.
 *      Readers already fall back to these same defaults when a row is absent,
 *      so running this migration is optional but recommended.
 *
 * Existing data is never modified or deleted — every write is an upsert of a
 * DEFAULT only when the row does not exist yet.
 *
 * Usage: npm run migrate:seven-modules
 */

import mongoose from "mongoose";
import dotenv from "dotenv";
import { Setting } from "../models/Setting";
import { StoryFrame } from "../models/StoryFrame";
import { AD_PLACEMENTS_SETTING_KEY } from "../lib/adPlacements";
import { SETTING_KEYS as UPLOAD_KEYS, UPLOAD_PRICING_DEFAULTS } from "../lib/uploadPricing";
import { STORY_SUBSCRIPTION_PRICING_KEY, STORY_SUBSCRIPTION_DEFAULTS } from "../lib/storySubscriptions";
import { LIVE_NORMAL_ELIGIBILITY_KEY, LIVE_MODERATOR_REQUIREMENTS_KEY, NORMAL_LIVE_DEFAULTS, MODERATOR_REQUIREMENTS_DEFAULTS } from "../lib/liveEligibility";
import { MONETIZATION_ELIGIBILITY_KEY, MONETIZATION_DEFAULTS } from "../lib/monetization";

dotenv.config();

const DEFAULT_FRAMES = [
  // Free frames (available to everyone)
  { frameId: "classic-ring", name: "Classic Ring", tier: "free", color: "#1e5177", style: "ring", description: "The timeless Gihanga ring in ocean navy.", sortOrder: 10 },
  { frameId: "aqua-glow", name: "Aqua Glow", tier: "free", color: "#6fc2ba", style: "glow", description: "A soft aqua glow around your story.", sortOrder: 11 },
  { frameId: "sunset-line", name: "Sunset Line", tier: "free", color: "#f27a58", style: "ring", description: "A warm accent ring inspired by Rwandan sunsets.", sortOrder: 12 },
  { frameId: "simple-square", name: "Simple Square", tier: "free", color: "#3db8c1", style: "double", description: "A clean double-line square frame.", sortOrder: 13 },
  // Premium frames
  { frameId: "aurora-gradient", name: "Aurora Gradient", tier: "premium", color: "#1e5177", colorTo: "#6fc2ba", style: "gradient", description: "A flowing navy-to-aqua aurora border.", sortOrder: 20 },
  { frameId: "gold-crown", name: "Gold Crown", tier: "premium", color: "#d4a017", style: "double", description: "A regal gold double frame for premium creators.", sortOrder: 21 },
  { frameId: "neon-pulse", name: "Neon Pulse", tier: "premium", color: "#3db8c1", colorTo: "#78d0c5", style: "glow", description: "A pulsing neon glow for standout moments.", sortOrder: 22 },
  { frameId: "rose-dash", name: "Rose Dash", tier: "premium", color: "#e05780", style: "dashed", description: "A playful dashed rose border.", sortOrder: 23 },
  // Premium Plus frames
  { frameId: "royal-ember", name: "Royal Ember", tier: "premium_plus", color: "#7c3aed", colorTo: "#f27a58", style: "gradient", description: "A dramatic violet-to-ember gradient frame.", sortOrder: 30 },
  { frameId: "platinum-edge", name: "Platinum Edge", tier: "premium_plus", color: "#e5e4e2", colorTo: "#3db8c1", style: "double", description: "Platinum edges with an aqua inner line.", sortOrder: 31 },
  { frameId: "fire-ring", name: "Fire Ring", tier: "premium_plus", color: "#ff7a44", colorTo: "#d4a017", style: "glow", description: "An intense fiery glow reserved for top creators.", sortOrder: 32 },
  { frameId: "diamond-spark", name: "Diamond Spark", tier: "premium_plus", color: "#b9f2ff", style: "dashed", description: "A sparkling diamond-dash border.", sortOrder: 33 },
];

async function upsertSetting(key: string, value: unknown, category: string, description: string): Promise<void> {
  const existing = await Setting.findOne({ key }).lean();
  if (existing) return; // never overwrite admin-configured values
  if (value === null || value === undefined) return; // Setting.value is required — absent rows fall back to code defaults
  await Setting.create({ key, value, category, description, editableBy: "superadmin" });
  console.log(`  ✓ setting seeded: ${key}`);
}

async function main() {
  const uri = process.env.MONGODB_URI || "mongodb://localhost:27017/gihanga-updates";
  console.log("[migrate-seven-modules] connecting…");
  await mongoose.connect(uri);
  console.log("[migrate-seven-modules] connected");

  // 1. Story frames — add any that are missing; never modify existing rows.
  let framesAdded = 0;
  for (const frame of DEFAULT_FRAMES) {
    const exists = await StoryFrame.findOne({ frameId: frame.frameId }).lean();
    if (!exists) {
      await StoryFrame.create(frame);
      framesAdded += 1;
    }
  }
  console.log(`  ✓ story frames seeded (${framesAdded} new, ${DEFAULT_FRAMES.length} total)`);

  // 2. Default configuration rows (only when absent).
  await upsertSetting(AD_PLACEMENTS_SETTING_KEY, [], "ads", "Module 2: advertising placement catalogue (empty = code defaults apply; managed via staff dashboard)");

  await upsertSetting(UPLOAD_KEYS.enabled, UPLOAD_PRICING_DEFAULTS.enabled, "limits", "Module 3: whether video duration pricing is enforced");
  await upsertSetting(UPLOAD_KEYS.freeSeconds, UPLOAD_PRICING_DEFAULTS.freeSeconds, "limits", "Module 3: free video duration for non-monetized accounts (seconds)");
  await upsertSetting(UPLOAD_KEYS.monetizedFreeSeconds, UPLOAD_PRICING_DEFAULTS.monetizedFreeSeconds, "limits", "Module 3: free video duration for monetized accounts (0 = unlimited)");
  await upsertSetting(UPLOAD_KEYS.rules, UPLOAD_PRICING_DEFAULTS.rules, "limits", "Module 3: admin-defined pricing tiers for over-limit videos");
  await upsertSetting(UPLOAD_KEYS.maxVideoSeconds, null, "limits", "Module 3: maximum accepted video duration (null = no cap beyond size limits)");

  await upsertSetting(STORY_SUBSCRIPTION_PRICING_KEY, STORY_SUBSCRIPTION_DEFAULTS, "features", "Module 4: story frame subscription price + duration per tier (null = not configured)");

  await upsertSetting(LIVE_NORMAL_ELIGIBILITY_KEY, NORMAL_LIVE_DEFAULTS, "features", "Module 5: Normal Live eligibility requirements");
  await upsertSetting(LIVE_MODERATOR_REQUIREMENTS_KEY, MODERATOR_REQUIREMENTS_DEFAULTS, "features", "Module 5: Moderator Live candidate requirements");

  await upsertSetting(MONETIZATION_ELIGIBILITY_KEY, MONETIZATION_DEFAULTS, "monetization", "Module 6: creator monetization eligibility factors");

  console.log("[migrate-seven-modules] done");
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error("[migrate-seven-modules] failed:", error);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});

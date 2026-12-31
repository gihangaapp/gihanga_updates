/**
 * adPlacements.ts — Module 2
 *
 * Admin-managed advertising placement configuration, layered on top of the
 * existing per-minute pricing model (adConfig/adPricing — untouched behavior
 * when no per-placement override is set).
 *
 * A placement entry:
 *   { key: "feed" | "story" | "reels", label, description, enabled,
 *     rwfPerMinute: number | null (null = use global ads_rwf_per_minute),
 *     gpPerMinute: number | null (null = use global ads_gp_per_minute) }
 *
 * Stored in ONE Setting row (key `ads_placements`, category "ads") as an
 * array. Unknown keys from older deployments merge into the shipped default
 * set so the campaign workflow never breaks after migration.
 */

import { Setting } from "../models/Setting";
import { Types } from "mongoose";
import type { AdConfig } from "./adConfig";
import type { AdPlacement } from "../models/Advertisement";

export const AD_PLACEMENTS_SETTING_KEY = "ads_placements";

export type AdPlacementKey = AdPlacement; // "feed" | "story" | "reels"

export interface AdPlacementConfigEntry {
  key: AdPlacementKey;
  label: string;
  description: string;
  enabled: boolean;
  rwfPerMinute: number | null;
  gpPerMinute: number | null;
}

const DEFAULT_PLACEMENTS: AdPlacementConfigEntry[] = [
  {
    key: "feed",
    label: "Feed advertisements",
    description: "Sponsored posts shown inside the home feed between organic content.",
    enabled: true,
    rwfPerMinute: null,
    gpPerMinute: null,
  },
  {
    key: "reels",
    label: "Reels placements",
    description: "Sponsored video cards surfaced in the short-video reels experience.",
    enabled: true,
    rwfPerMinute: null,
    gpPerMinute: null,
  },
  {
    key: "story",
    label: "Story placements",
    description: "Full-screen story advertisements with tap-through links.",
    enabled: true,
    rwfPerMinute: null,
    gpPerMinute: null,
  },
];

function sanitizeEntry(raw: unknown): AdPlacementConfigEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const key = String(r.key || "").toLowerCase();
  if (!["feed", "story", "reels"].includes(key)) return null;
  const label = typeof r.label === "string" && r.label.trim() ? r.label.trim().slice(0, 80) : DEFAULT_PLACEMENTS.find((p) => p.key === key)!.label;
  const description = typeof r.description === "string" ? r.description.slice(0, 300) : DEFAULT_PLACEMENTS.find((p) => p.key === key)!.description;
  const num = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
  };
  return {
    key: key as AdPlacementKey,
    label,
    description,
    enabled: r.enabled === undefined ? true : Boolean(r.enabled),
    rwfPerMinute: num(r.rwfPerMinute),
    gpPerMinute: num(r.gpPerMinute),
  };
}

/** Merges stored config with the default set so every known placement exists. */
export function normalizePlacements(raw: unknown): AdPlacementConfigEntry[] {
  const stored = Array.isArray(raw) ? raw.map(sanitizeEntry).filter((e): e is AdPlacementConfigEntry => e !== null) : [];
  const byKey = new Map(stored.map((e) => [e.key, e] as const));
  return DEFAULT_PLACEMENTS.map((d) => {
    const s = byKey.get(d.key);
    return s ? { ...d, ...s, key: d.key } : { ...d };
  });
}

export async function getAdPlacements(): Promise<AdPlacementConfigEntry[]> {
  const row = await Setting.findOne({ key: AD_PLACEMENTS_SETTING_KEY }).lean();
  return normalizePlacements(row?.value);
}

export async function updateAdPlacements(entries: unknown, updatedBy: string): Promise<AdPlacementConfigEntry[]> {
  const normalized = normalizePlacements(entries);
  await Setting.updateOne(
    { key: AD_PLACEMENTS_SETTING_KEY },
    {
      $set: {
        key: AD_PLACEMENTS_SETTING_KEY,
        value: normalized,
        category: "ads",
        updatedBy: Types.ObjectId.isValid(updatedBy) ? new Types.ObjectId(updatedBy) : undefined,
      },
    },
    { upsert: true },
  );
  return normalized;
}

/** Effective per-minute rates for a placement (falls back to global rates). */
export function ratesForPlacement(
  placements: AdPlacementConfigEntry[],
  key: AdPlacementKey,
  config: AdConfig,
): { rwfPerMinute: number; gpPerMinute: number } {
  const entry = placements.find((p) => p.key === key);
  return {
    rwfPerMinute: entry?.rwfPerMinute ?? config.rwfPerMinute,
    gpPerMinute: entry?.gpPerMinute ?? config.gpPerMinute,
  };
}

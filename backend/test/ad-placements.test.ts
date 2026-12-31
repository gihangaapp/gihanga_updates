import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { normalizePlacements, ratesForPlacement, type AdPlacementConfigEntry } from "../src/lib/adPlacements";
import { calculateAdPrice } from "../src/lib/adPricing";
import { AD_CONFIG_DEFAULTS } from "../src/lib/adConfig";

const adsSource = readFileSync(new URL("../src/routes/v1/ads/ads.ts", import.meta.url), "utf8");
const staffAdsSource = readFileSync(new URL("../src/routes/v1/system/ads/staffAds.ts", import.meta.url), "utf8");

test("placement config ships the three existing placements enabled", () => {
  const placements = normalizePlacements(undefined);
  assert.deepEqual(placements.map((p) => p.key).sort(), ["feed", "reels", "story"]);
  for (const p of placements) {
    assert.equal(p.enabled, true);
    assert.equal(p.rwfPerMinute, null, "no per-placement rate by default — global rate applies");
  }
});

test("stored placement overrides merge with defaults; unknown keys are dropped", () => {
  const placements = normalizePlacements([
    { key: "feed", label: "Home Feed", description: "In-feed sponsored posts.", enabled: true, rwfPerMinute: 3000, gpPerMinute: null },
    { key: "banner", label: "Banner", enabled: true }, // unknown placement — ignored
    { key: "story", enabled: false },
  ]);
  const feed = placements.find((p) => p.key === "feed")!;
  assert.equal(feed.label, "Home Feed");
  assert.equal(feed.rwfPerMinute, 3000);
  const story = placements.find((p) => p.key === "story")!;
  assert.equal(story.enabled, false);
  assert.ok(!placements.some((p) => p.key === "banner"));
});

test("effective rates fall back to global config when no override is set", () => {
  const placements = normalizePlacements([{ key: "reels", rwfPerMinute: 4000, gpPerMinute: 4000 }]);
  assert.deepEqual(ratesForPlacement(placements, "feed", AD_CONFIG_DEFAULTS), { rwfPerMinute: 2000, gpPerMinute: 2000 });
  assert.deepEqual(ratesForPlacement(placements, "reels", AD_CONFIG_DEFAULTS), { rwfPerMinute: 4000, gpPerMinute: 4000 });
});

test("placement-aware price calculation uses the placement rate", () => {
  const placements = normalizePlacements([{ key: "story", rwfPerMinute: 3000, gpPerMinute: 2500 }] as Partial<AdPlacementConfigEntry>[]);
  const rates = ratesForPlacement(placements, "story", AD_CONFIG_DEFAULTS);
  const price = calculateAdPrice({ advertisingMinutes: 10, campaignDurationDays: 7, placement: "story", placementRates: rates }, AD_CONFIG_DEFAULTS);
  assert.equal(price.rwfTotal, 30_000);
  assert.equal(price.gpTotal, 25_000);
  assert.ok(price.breakdown.some((b) => b.line === "Placement" && b.value === "story"));

  const globalPrice = calculateAdPrice({ advertisingMinutes: 10, campaignDurationDays: 7 }, AD_CONFIG_DEFAULTS);
  assert.equal(globalPrice.rwfTotal, 20_000, "without placement rates the global rate applies (unchanged behavior)");
});

test("advertiser placement flow is server-priced and admin-gated", () => {
  assert.match(adsSource, /router\.get\("\/placements"/);
  assert.match(adsSource, /placementEntry\.enabled/, "disabled placements are rejected at campaign creation");
  assert.match(adsSource, /ratesForPlacement/);
  assert.doesNotMatch(adsSource, /priceRwf\s*=\s*req\.body|rwfTotal\s*=\s*Number\(req\.body/, "prices are never taken from the client");
});

test("staff placement management is permission-gated and audited", () => {
  assert.match(staffAdsSource, /router\.put\("\/placements"/);
  assert.match(staffAdsSource, /requirePermission\("ads\.placements\.manage"\)/);
  assert.match(staffAdsSource, /ads\.placements_updated/);
});

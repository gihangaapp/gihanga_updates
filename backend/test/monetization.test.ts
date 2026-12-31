import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  evaluateMonetizationEligibility,
  sanitizeMonetizationConfig,
  MONETIZATION_DEFAULTS,
} from "../src/lib/monetization";

const studioSource = readFileSync(new URL("../src/routes/v1/studio/studio.ts", import.meta.url), "utf8");
const staffMonetizationSource = readFileSync(new URL("../src/routes/v1/system/monetization/staffMonetization.ts", import.meta.url), "utf8");
const rbacSource = readFileSync(new URL("../src/middleware/rbac.ts", import.meta.url), "utf8");

const NOW = new Date("2026-06-15T00:00:00Z");
const user = (overrides: Record<string, unknown> = {}) => ({
  isCreator: true,
  emailVerified: true,
  verified: true,
  status: "active",
  createdAt: new Date("2025-06-01T00:00:00Z"),
  location: { country: "RW" },
  ...overrides,
});
const metrics = (overrides: Record<string, number> = {}) => ({
  postsCount: 30,
  totalViews: 50_000,
  totalLikes: 4_000,
  totalComments: 800,
  followersCount: 2_000,
  achievementsCount: 3,
  accountAgeDays: 300,
  country: "RW",
  ...overrides,
});

test("zero-default config: active creators in any country are eligible", () => {
  const result = evaluateMonetizationEligibility(user(), metrics(), MONETIZATION_DEFAULTS, NOW);
  assert.equal(result.eligible, true);
  assert.deepEqual(result.unmet, []);
});

test("each configured factor contributes an understandable unmet reason", () => {
  const config = sanitizeMonetizationConfig({
    minPosts: 50,
    minTotalViews: 100_000,
    minTotalLikes: 10_000,
    minFollowers: 5_000,
    minAchievements: 5,
    minAccountAgeDays: 400,
    allowedCountries: ["KE", "UG"],
    requirePlatformVerified: true,
    requireEmailVerified: true,
  });
  const result = evaluateMonetizationEligibility(
    user({ verified: false, emailVerified: false, location: { country: "RW" } }),
    metrics({ postsCount: 5, totalViews: 100, totalLikes: 3, followersCount: 10, achievementsCount: 0, accountAgeDays: 100 }),
    config,
    NOW,
  );
  assert.equal(result.eligible, false);
  assert.ok(result.unmet.some((r) => r.includes("50 published posts")));
  assert.ok(result.unmet.some((r) => r.includes("100,000 total views")));
  assert.ok(result.unmet.some((r) => r.includes("10,000 total likes")));
  assert.ok(result.unmet.some((r) => r.includes("5,000 followers")));
  assert.ok(result.unmet.some((r) => r.includes("5 achievements")));
  assert.ok(result.unmet.some((r) => r.includes("400 days")));
  assert.ok(result.unmet.some((r) => r.includes("not available in your country")));
  assert.ok(result.unmet.some((r) => r.includes("Platform verification")));
  assert.ok(result.unmet.some((r) => r.includes("Email not verified")));
});

test("country allow-list admits configured countries", () => {
  const config = sanitizeMonetizationConfig({ allowedCountries: ["RW", "KE"] });
  assert.equal(evaluateMonetizationEligibility(user(), metrics(), config, NOW).eligible, true);
  const outside = evaluateMonetizationEligibility(user({ location: { country: "FR" } }), metrics(), config, NOW);
  assert.equal(outside.eligible, false);
});

test("eligible period windows are enforced (time factor)", () => {
  const config = sanitizeMonetizationConfig({ eligiblePeriodStart: "2026-07-01", eligiblePeriodEnd: "2026-08-31" });
  const result = evaluateMonetizationEligibility(user(), metrics(), config, NOW);
  assert.equal(result.eligible, false);
  assert.ok(result.unmet.some((r) => r.includes("eligible monetization period")));
});

test("config sanitization normalizes country codes and drops junk", () => {
  const config = sanitizeMonetizationConfig({ allowedCountries: ["rw", "Kenya", "UG", 42, null] });
  assert.deepEqual(config.allowedCountries, ["RW", "UG"]);
});

test("no earnings formula is fabricated anywhere in monetization code", () => {
  assert.doesNotMatch(staffMonetizationSource, /earnings\s*[=:]|payout\s*=\s*.*rate\s*\*/i);
  assert.match(studioSource, /No earnings are\s*\n?\s*\* invented|no payout formula/i);
  assert.match(staffMonetizationSource, /NO earnings figures are produced/);
});

test("studio exposes real metrics + eligibility to the creator", () => {
  assert.match(studioSource, /computeCreatorMetrics/);
  assert.match(studioSource, /evaluateMonetizationEligibility/);
  assert.match(studioSource, /monetization: \{\s*status: user\.monetization\?\.status/);
});

test("admin monetization management is permission-gated and audited", () => {
  assert.match(staffMonetizationSource, /requirePermission\("monetization\.manage"\)/);
  assert.match(staffMonetizationSource, /monetization\.enabled/);
  assert.match(staffMonetizationSource, /monetization\.disabled/);
  assert.match(staffMonetizationSource, /monetization\.config_updated/);
  assert.match(rbacSource, /"monetization\.manage"/, "monetization.manage is a defined permission");
  assert.match(rbacSource, /"uploads\.pricing\.manage"/);
  assert.match(rbacSource, /"subscriptions\.manage"/);
  assert.match(rbacSource, /"live\.eligibility\.manage"/);
});

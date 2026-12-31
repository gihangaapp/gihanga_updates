import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  evaluateNormalLiveEligibility,
  evaluateModeratorCandidate,
  sanitizeNormalLiveConfig,
  sanitizeModeratorRequirements,
  NORMAL_LIVE_DEFAULTS,
  MODERATOR_REQUIREMENTS_DEFAULTS,
} from "../src/lib/liveEligibility";

const liveSource = readFileSync(new URL("../src/routes/v1/live/live.ts", import.meta.url), "utf8");
const staffLiveSource = readFileSync(new URL("../src/routes/v1/system/live/staffLive.ts", import.meta.url), "utf8");

const NOW = new Date("2026-01-10T00:00:00Z");
const baseUser = (overrides: Record<string, unknown> = {}) => ({
  status: "active",
  role: "user",
  createdAt: "2025-01-01T00:00:00Z",
  postsCount: 10,
  followersCount: 100,
  emailVerified: true,
  isCreator: false,
  achievementsCount: 2,
  ...overrides,
});

test("defaults preserve existing behavior: active accounts may go live", () => {
  const result = evaluateNormalLiveEligibility(baseUser(), NORMAL_LIVE_DEFAULTS, NOW);
  assert.deepEqual(result, { eligible: true });
});

test("banned/suspended accounts can never stream", () => {
  for (const status of ["banned", "suspended", "limited", "review"]) {
    const result = evaluateNormalLiveEligibility(baseUser({ status }), NORMAL_LIVE_DEFAULTS, NOW);
    assert.equal(result.eligible, false);
  }
});

test("admin-configured requirements produce understandable explanations", () => {
  const config = sanitizeNormalLiveConfig({
    minAccountAgeDays: 30,
    minPosts: 20,
    minFollowers: 500,
    requireEmailVerified: true,
    minAchievements: 3,
  });
  const result = evaluateNormalLiveEligibility(
    baseUser({
      createdAt: "2026-01-05T00:00:00Z", // 5 days old at NOW
      postsCount: 2,
      followersCount: 10,
      emailVerified: false,
      achievementsCount: 0,
    }),
    config,
    NOW,
  );
  assert.equal(result.eligible, false);
  if (!result.eligible) {
    assert.ok(result.reasons.some((r) => r.includes("30 days")));
    assert.ok(result.reasons.some((r) => r.includes("20 posts")));
    assert.ok(result.reasons.some((r) => r.includes("500 followers")));
    assert.ok(result.reasons.some((r) => r.includes("email")));
    assert.ok(result.reasons.some((r) => r.includes("achievement")));
  }
});

test("requireCreator restricts Normal Live to creator accounts", () => {
  const config = sanitizeNormalLiveConfig({ requireCreator: true });
  assert.equal(evaluateNormalLiveEligibility(baseUser({ isCreator: false }), config, NOW).eligible, false);
  assert.equal(evaluateNormalLiveEligibility(baseUser({ isCreator: true }), config, NOW).eligible, true);
});

test("staff roles bypass Normal Live eligibility", () => {
  for (const role of ["moderator", "admin", "superadmin"]) {
    const result = evaluateNormalLiveEligibility(baseUser({ role, status: "limited" }), sanitizeNormalLiveConfig({ enabled: false }), NOW);
    assert.deepEqual(result, { eligible: true });
  }
});

test("disabled Normal Live blocks non-staff users with a clear reason", () => {
  const result = evaluateNormalLiveEligibility(baseUser(), sanitizeNormalLiveConfig({ enabled: false }), NOW);
  assert.equal(result.eligible, false);
  if (!result.eligible) assert.ok(result.reasons.some((r) => r.includes("disabled")));
});

test("moderator candidate evaluation is advisory and factor-based", () => {
  const config = sanitizeModeratorRequirements({ minPosts: 10, minTotalViews: 1000, minFollowers: 100, requireVerified: true });
  const strong = evaluateModeratorCandidate(
    { createdAt: "2025-01-01T00:00:00Z", postsCount: 40, followersCount: 900, totalViews: 25_000, verified: true },
    config,
    NOW,
  );
  assert.deepEqual(strong, { meetsRequirements: true, unmet: [] });

  const weak = evaluateModeratorCandidate(
    { createdAt: "2025-01-01T00:00:00Z", postsCount: 3, followersCount: 50, totalViews: 200, verified: false },
    config,
    NOW,
  );
  assert.equal(weak.meetsRequirements, false);
  assert.equal(weak.unmet.length, 4);
});

test("zero-default moderator requirements make every creator a candidate", () => {
  const result = evaluateModeratorCandidate(
    { createdAt: "2026-01-01T00:00:00Z", postsCount: 0, followersCount: 0, totalViews: 0, verified: false },
    MODERATOR_REQUIREMENTS_DEFAULTS,
    NOW,
  );
  assert.deepEqual(result, { meetsRequirements: true, unmet: [] });
});

test("Moderator Live is enforced server-side, not by hiding buttons", () => {
  assert.match(liveSource, /ModeratorLivePermission/);
  assert.match(liveSource, /hasModeratorLivePermission/);
  assert.match(liveSource, /moderatorLiveRequired/);
  assert.match(liveSource, /requestedMode/);
});

test("admin endpoints manage permissions and record history", () => {
  assert.match(staffLiveSource, /moderator-permissions\/:userId\/activate/);
  assert.match(staffLiveSource, /moderator-permissions\/:userId\/deactivate/);
  assert.match(staffLiveSource, /live\.moderator_permission\.granted/);
  assert.match(staffLiveSource, /live\.moderator_permission\.revoked/);
  assert.match(staffLiveSource, /moderator-candidates/);
  assert.match(staffLiveSource, /normal-eligibility/);
});

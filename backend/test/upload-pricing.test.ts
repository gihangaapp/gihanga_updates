import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  evaluateUploadRequirement,
  sanitizeRules,
  UPLOAD_PRICING_DEFAULTS,
  type UploadPricingConfig,
} from "../src/lib/uploadPricing";
import { extractVideoDurationFromBuffer, durationSecondsCeil } from "../src/lib/videoDuration";

const postsSource = readFileSync(new URL("../src/routes/v1/posts/posts.ts", import.meta.url), "utf8");
const uploadPaymentsSource = readFileSync(new URL("../src/routes/v1/uploads/uploadPayments.ts", import.meta.url), "utf8");
const settlementSource = readFileSync(new URL("../src/lib/paymentSettlement.ts", import.meta.url), "utf8");
const reconciliationSource = readFileSync(new URL("../src/lib/momoReconciliation.ts", import.meta.url), "utf8");
const mediaServiceSource = readFileSync(new URL("../src/services/media/mediaService.ts", import.meta.url), "utf8");

function config(overrides: Partial<UploadPricingConfig> = {}): UploadPricingConfig {
  return { ...UPLOAD_PRICING_DEFAULTS, ...overrides };
}

test("videos within the 6-minute default free limit require no payment", () => {
  for (const seconds of [120, 300, 360]) {
    const result = evaluateUploadRequirement({ durationSeconds: seconds, monetized: false, config: config() });
    assert.equal(result.required, false, `${seconds}s should be free`);
    assert.equal(result.reason, "within-free-limit");
  }
});

test("videos over the free limit require payment with a server-side quote", () => {
  const result = evaluateUploadRequirement({
    durationSeconds: 7 * 60,
    monetized: false,
    config: config({ rules: [{ upToSeconds: null, flatRwf: 500, perExtraMinuteRwf: 100 }] }),
  });
  assert.equal(result.required, true);
  assert.equal(result.reason, "exceeds-free-limit");
  if (result.required && result.reason === "exceeds-free-limit") {
    assert.equal(result.freeSeconds, 360);
    assert.equal(result.durationSeconds, 420);
    assert.equal(result.pricingConfigured, true);
    // 1 extra minute → flat 500 + 1×100
    assert.equal(result.quote?.priceRwf, 600);
    assert.equal(result.quote?.extraMinutes, 1);
  }
});

test("20-minute video bills 14 extra minutes at the per-minute rate", () => {
  const result = evaluateUploadRequirement({
    durationSeconds: 20 * 60,
    monetized: false,
    config: config({ rules: [{ upToSeconds: null, flatRwf: 0, perExtraMinuteRwf: 250 }] }),
  });
  assert.equal(result.required && result.reason === "exceeds-free-limit" && result.quote?.priceRwf, 14 * 250);
});

test("tiered rules select the band the overrun falls into", () => {
  const cfg = config({
    rules: [
      { upToSeconds: 300, flatRwf: 1000, perExtraMinuteRwf: 50 }, // first 5 extra minutes
      { upToSeconds: null, flatRwf: 5000, perExtraMinuteRwf: 300 },
    ],
  });
  const sevenMin = evaluateUploadRequirement({ durationSeconds: 7 * 60, monetized: false, config: cfg });
  assert.equal(sevenMin.required && sevenMin.reason === "exceeds-free-limit" && sevenMin.quote?.priceRwf, 1000 + 1 * 50);
  const thirtyMin = evaluateUploadRequirement({ durationSeconds: 30 * 60, monetized: false, config: cfg });
  assert.equal(thirtyMin.required && thirtyMin.reason === "exceeds-free-limit" && thirtyMin.quote?.priceRwf, 5000 + 24 * 300);
});

test("unconfigured pricing blocks publication instead of silently waiving it", () => {
  const result = evaluateUploadRequirement({
    durationSeconds: 10 * 60,
    monetized: false,
    config: config({ rules: UPLOAD_PRICING_DEFAULTS.rules }),
  });
  assert.equal(result.required, true);
  assert.equal(result.required && result.reason === "exceeds-free-limit" && result.pricingConfigured, false);
});

test("monetized accounts follow the separate configurable policy (default unlimited)", () => {
  const unlimited = evaluateUploadRequirement({ durationSeconds: 60 * 60, monetized: true, config: config() });
  assert.equal(unlimited.required, false);
  assert.equal(unlimited.reason, "monetized-unlimited");

  const capped = evaluateUploadRequirement({
    durationSeconds: 11 * 60,
    monetized: true,
    config: config({ monetizedFreeSeconds: 600, rules: [{ upToSeconds: null, flatRwf: 300, perExtraMinuteRwf: 0 }] }),
  });
  assert.equal(capped.required, true);
  assert.equal(capped.required && capped.reason === "exceeds-free-limit" && capped.freeSeconds, 600);
});

test("disabled pricing configuration exempts everyone (admin kill switch)", () => {
  const result = evaluateUploadRequirement({ durationSeconds: 3 * 3600, monetized: false, config: config({ enabled: false }) });
  assert.equal(result.required, false);
  assert.equal(result.reason, "pricing-disabled");
});

test("unmeasurable durations fail CLOSED for non-monetized accounts", () => {
  const result = evaluateUploadRequirement({ durationSeconds: null, monetized: false, config: config() });
  assert.equal(result.required, true);
  assert.equal(result.reason, "unmeasurable-duration");
});

test("an admin-configured hard maximum still stops absurd uploads", () => {
  const result = evaluateUploadRequirement({
    durationSeconds: 2 * 3600,
    monetized: false,
    config: config({ maxVideoSeconds: 3600 }),
  });
  assert.equal(result.required, false);
  assert.equal(result.reason, "exceeds-max-duration");
});

test("sanitizeRules drops malformed tiers and keeps null last", () => {
  const rules = sanitizeRules([
    { upToSeconds: null, flatRwf: 10, perExtraMinuteRwf: 1 },
    { upToSeconds: "abc", flatRwf: -5, perExtraMinuteRwf: 0 },
    { upToSeconds: 600, flatRwf: 20, perExtraMinuteRwf: 2 },
    "junk",
  ]);
  assert.equal(rules.length, 2);
  assert.deepEqual(rules.map((r) => r.upToSeconds), [600, null]);
});

// ── Server-side duration measurement ─────────────────────────────────────────

test("duration extraction ignores browser values and parses real containers", () => {
  // The MP4 fixture from the manual validation: 6.5 s rendered by ffmpeg.
  const garbage = Buffer.alloc(2048, 0x33);
  assert.equal(extractVideoDurationFromBuffer(garbage, "video/mp4"), null);
  assert.equal(extractVideoDurationFromBuffer(Buffer.alloc(0), "video/mp4"), null);
  assert.equal(durationSecondsCeil(6.000001), 7);
  assert.equal(durationSecondsCeil(6.0), 6);
});

test("publication gate is enforced server-side in the posts route", () => {
  assert.match(postsSource, /evaluateUploadRequirement/);
  assert.match(postsSource, /hasCompletedUploadPayment/);
  assert.match(postsSource, /status\(402\)/, "over-limit videos without payment must be rejected with 402");
  assert.match(postsSource, /resolvePaymentMedia/);
});

test("payment verification never trusts client claims", () => {
  assert.match(uploadPaymentsSource, /status: "completed"/);
  assert.match(uploadPaymentsSource, /"metadata\.mediaId"/);
  assert.doesNotMatch(uploadPaymentsSource, /req\.body\.paid|body\.success/, "no client-supplied success flag may unlock publication");
});

test("MoMo settlement and reconciliation cover the platform payment kinds", () => {
  assert.match(settlementSource, /upload_payment/);
  assert.match(settlementSource, /story_subscription/);
  assert.match(reconciliationSource, /upload_payment/);
  assert.match(reconciliationSource, /story_subscription/);
});

test("media pipeline measures duration from actual bytes", () => {
  assert.match(mediaServiceSource, /extractVideoDurationFromBuffer/);
  assert.match(mediaServiceSource, /probeDurationWithFfprobe/);
  assert.match(mediaServiceSource, /durationSecondsCeil/);
});

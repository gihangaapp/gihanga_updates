import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { subscriptionUnlocksTier, sanitizePricing } from "../src/lib/storySubscriptions";
import { sanitizeUserLocation } from "../src/lib/userLocation";

const storiesSource = readFileSync(new URL("../src/routes/v1/social/stories.ts", import.meta.url), "utf8");
const staffSubscriptionsSource = readFileSync(new URL("../src/routes/v1/system/subscriptions/staffSubscriptions.ts", import.meta.url), "utf8");

test("free frames are available to everyone", () => {
  assert.equal(subscriptionUnlocksTier(null, "free"), true);
  assert.equal(subscriptionUnlocksTier("free", "free"), true);
  assert.equal(subscriptionUnlocksTier("premium", "free"), true);
  assert.equal(subscriptionUnlocksTier("premium_plus", "free"), true);
});

test("premium frames require premium or premium_plus", () => {
  assert.equal(subscriptionUnlocksTier(null, "premium"), false);
  assert.equal(subscriptionUnlocksTier("free", "premium"), false);
  assert.equal(subscriptionUnlocksTier("premium", "premium"), true);
  assert.equal(subscriptionUnlocksTier("premium_plus", "premium"), true);
});

test("premium_plus frames require premium_plus only", () => {
  assert.equal(subscriptionUnlocksTier("premium", "premium_plus"), false);
  assert.equal(subscriptionUnlocksTier("premium_plus", "premium_plus"), true);
});

test("subscription pricing rejects invented defaults (ships unconfigured)", () => {
  const pricing = sanitizePricing(undefined);
  assert.equal(pricing.premium.priceRwf, null);
  assert.equal(pricing.premium.days, null);
  assert.equal(pricing.premium_plus.priceRwf, null);
});

test("subscription pricing sanitizes admin values", () => {
  const pricing = sanitizePricing({ premium: { priceRwf: 2500.4, days: 30.0 }, premium_plus: { priceRwf: -5, days: 0 } });
  assert.equal(pricing.premium.priceRwf, 2500);
  assert.equal(pricing.premium.days, 30);
  assert.equal(pricing.premium_plus.priceRwf, null, "negative prices are not accepted");
  assert.equal(pricing.premium_plus.days, null);
});

test("frame entitlement is validated server-side at story creation", () => {
  assert.match(storiesSource, /getActiveSubscription/);
  assert.match(storiesSource, /subscriptionUnlocksTier/);
  assert.match(storiesSource, /status\(403\)/, "locked frames must be rejected server-side");
  assert.match(storiesSource, /requiredTier/, "the response explains the required tier");
});

test("subscription purchase is backend-verified (momo or atomic points debit)", () => {
  assert.match(storiesSource, /kind: "story_subscription"/);
  assert.match(storiesSource, /debitWalletAtomic/);
  assert.match(storiesSource, /requestToPay/);
  assert.match(storiesSource, /idempotencyKey/);
});

test("admins can grant, change and revoke subscriptions with an audit trail", () => {
  assert.match(staffSubscriptionsSource, /story_subscription\.granted/);
  assert.match(staffSubscriptionsSource, /story_subscription\.revoked/);
  assert.match(staffSubscriptionsSource, /logAudit/);
  assert.match(staffSubscriptionsSource, /requirePermission\("subscriptions\.manage"\)/);
});

// ── Module 1: location validation ─────────────────────────────────────────────

test("location sanitizer accepts a valid structured location", () => {
  const loc = sanitizeUserLocation({ country: "rw", province: "Kigali City", district: "Gasabo", sector: "Remera", city: "Kigali" });
  assert.equal(loc?.country, "RW");
  assert.equal(loc?.district, "Gasabo");
});

test("location sanitizer rejects missing or invalid countries", () => {
  assert.equal(sanitizeUserLocation(null), null);
  assert.equal(sanitizeUserLocation({}), null);
  assert.equal(sanitizeUserLocation({ country: "Rwanda" }), null, "only ISO-2 codes accepted");
  assert.equal(sanitizeUserLocation({ country: "RWX" }), null);
});

test("location sanitizer trims, caps and omits empty fields", () => {
  const loc = sanitizeUserLocation({ country: "RW", province: "  Kigali   City  ", district: "", sector: 42, city: undefined });
  assert.equal(loc?.province, "Kigali City");
  assert.equal(loc?.district, undefined);
  assert.equal(loc?.sector, undefined);
  assert.equal(loc?.city, undefined);
});

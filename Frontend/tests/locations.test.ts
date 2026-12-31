import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  COUNTRIES,
  RWANDA_PROVINCES,
  RWANDA_PROVINCE_NAMES,
  districtsFor,
  isStructuredCountry,
  validateLocation,
  EMPTY_LOCATION,
  countryName,
} from "../src/lib/locations";

test("Rwanda ships the complete 5-province / 30-district structure", () => {
  assert.deepEqual(RWANDA_PROVINCE_NAMES, ["Kigali City", "Eastern", "Northern", "Southern", "Western"]);
  const totalDistricts = Object.values(RWANDA_PROVINCES).reduce((sum, list) => sum + list.length, 0);
  assert.equal(totalDistricts, 30);
  // Every district belongs to exactly one province.
  const all = Object.values(RWANDA_PROVINCES).flat();
  assert.equal(new Set(all).size, 30);
});

test("dependent selectors resolve districts only for structured countries", () => {
  assert.deepEqual(districtsFor("RW", "Kigali City"), ["Gasabo", "Kicukiro", "Nyarugenge"]);
  assert.deepEqual(districtsFor("KE", "Nairobi"), []);
  assert.equal(isStructuredCountry("RW"), true);
  assert.equal(isStructuredCountry("KE"), false);
});

test("validation enforces the dependent hierarchy for Rwanda", () => {
  assert.equal(validateLocation({ ...EMPTY_LOCATION }, false), null, "empty optional location is fine");
  assert.equal(validateLocation({ country: "RW", province: "Kigali City", district: "", sector: "", city: "" }, true), "Select your district.");
  assert.equal(
    validateLocation({ country: "RW", province: "Kigali City", district: "Gasabo", sector: "", city: "Kigali" }, true),
    null,
  );
  assert.equal(
    validateLocation({ country: "RW", province: "Nowhere", district: "", sector: "", city: "" }, true),
    "Select a valid province.",
  );
  assert.equal(
    validateLocation({ country: "RW", province: "Eastern", district: "Gasabo", sector: "", city: "" }, true),
    "Select a valid district.",
  );
});

test("non-structured countries require a typed province", () => {
  assert.equal(validateLocation({ country: "KE", province: "", district: "", sector: "", city: "" }, true), "Enter your province or state.");
  assert.equal(validateLocation({ country: "KE", province: "Nairobi County", district: "", sector: "", city: "" }, true), null);
});

test("countries are unique ISO-2 codes and Rwanda comes first", () => {
  const codes = COUNTRIES.map((c) => c.code);
  assert.equal(new Set(codes).size, codes.length);
  for (const code of codes) assert.match(code, /^[A-Z]{2}$/);
  assert.equal(COUNTRIES[0]?.code, "RW");
  assert.equal(countryName("RW"), "Rwanda");
});

// ── Module 7: PWA assets & service worker safety ─────────────────────────────

const manifest = JSON.parse(readFileSync(new URL("../public/manifest.webmanifest", import.meta.url), "utf8"));
const swSource = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

test("manifest satisfies PWA installability", () => {
  assert.equal(manifest.name, "Gihanga Updates");
  assert.equal(manifest.short_name, "Gihanga");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "/?source=pwa");
  assert.equal(manifest.scope, "/");
  assert.ok(manifest.theme_color, "theme color present");
  assert.ok(manifest.background_color, "background color present");
  const purposes = manifest.icons.map((i: { purpose?: string }) => i.purpose || "any");
  assert.ok(purposes.includes("maskable"), "a maskable icon is provided");
  const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
  assert.ok(sizes.includes("192x192") && sizes.includes("512x512"));
});

test("service worker never caches authenticated or API responses", () => {
  assert.match(swSource, /authorization/i, "checks Authorization header");
  assert.match(swSource, /token\|access_token/i, "checks token query params");
  assert.match(swSource, /startsWith\("\/api\/"\)/);
  assert.match(swSource, /startsWith\("\/backend\/"\)/);
  assert.match(swSource, /startsWith\("\/socket\.io"\)/);
  assert.match(swSource, /request\.method !== "GET"/, "only GET requests are ever cached");
});

test("service worker registers push handlers for backend payloads", () => {
  assert.match(swSource, /addEventListener\("push"/);
  assert.match(swSource, /addEventListener\("notificationclick"/);
});

test("offline fallback exists and is wired for navigation failures", () => {
  const offline = readFileSync(new URL("../public/offline.html", import.meta.url), "utf8");
  assert.match(offline, /You're offline|offline/i);
  assert.match(swSource, /offline\.html/);
});

// ── Root registration ─────────────────────────────────────────────────────────

const rootSource = readFileSync(new URL("../src/routes/__root.tsx", import.meta.url), "utf8");

test("root route registers the service worker and manifest", () => {
  assert.match(rootSource, /rel: "manifest"/);
  assert.match(rootSource, /registerServiceWorker\(\)/);
  assert.match(rootSource, /theme-color/);
  assert.match(rootSource, /apple-touch-icon/);
});

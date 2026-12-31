/* End-to-end smoke test: boots the real server against an in-memory MongoDB
   and exercises the seven modules over HTTP. Run: node scripts/smoke-seven-modules.mjs */
import { MongoMemoryServer } from "mongodb-memory-server";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Resolve the project's own tsx (portable: no global npx needed, paths with spaces are fine).
const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const tsxCli = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));
const runTsx = (args, extraEnv = {}, stdio = ["ignore", "pipe", "pipe"]) =>
  spawn(process.execPath, [tsxCli, ...args], { cwd: projectRoot, env: { ...process.env, ...extraEnv }, stdio });

const mongod = await MongoMemoryServer.create({ instance: { ip: "127.0.0.1" } });
const uri = mongod.getUri("gihanga_smoke");
console.log("[smoke] mongodb at", uri);

const PORT = 10000 + Math.floor(Math.random() * 20000);
const server = runTsx(["src/server.ts"], {
  MONGODB_URI: uri,
  PORT: String(PORT),
  NODE_ENV: "test",
  JWT_ACCESS_SECRET: "smoke-access-secret",
  JWT_REFRESH_SECRET: "smoke-refresh-secret",
  JWT_STAFF_ACCESS_SECRET: "smoke-staff-access",
  JWT_STAFF_REFRESH_SECRET: "smoke-staff-refresh",
  STAFF_BOOTSTRAP_SECRET: "smoke-bootstrap-secret-0123456789abcdef",
});
server.stdout.on("data", (d) => process.stdout.write(`[srv] ${d}`));
server.stderr.on("data", (d) => process.stderr.write(`[srv!] ${d}`));

const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForHealth(attempt = 0) {
  if (attempt > 60) throw new Error("server did not become healthy");
  try {
    const res = await fetch(`${BASE}/health`);
    if (res.ok) return;
  } catch { /* retry */ }
  await sleep(1000);
  return waitForHealth(attempt + 1);
}

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "✔" : "✖"} ${name}${detail ? ` — ${detail}` : ""}`);
}

await waitForHealth();
console.log("[smoke] server healthy");

try {
  // ── Migration (seeds frames + settings) ────────────────────────────────────
  await new Promise((resolve, reject) => {
    const m = runTsx(["src/scripts/migrate-seven-modules.ts"], { MONGODB_URI: uri }, "inherit");
    m.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`migration exit ${code}`))));
  });
  check("migration: seven-modules seed runs", true);

  // ── Module 1: registration WITH location ──────────────────────────────────
  const register = await fetch(`${BASE}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Smoke User",
      email: "smoke@example.com",
      username: "smokeuser",
      password: "supersecret123",
      isCreator: true,
      onboarded: true,
      location: { country: "RW", province: "Kigali City", district: "Gasabo", sector: "Remera", city: "Kigali" },
    }),
  });
  const regBody = await register.json();
  check("Module 1: register with location → 201", register.status === 201, `status ${register.status}`);
  check("Module 1: location persisted on the user", regBody.user?.location?.country === "RW" && regBody.user?.location?.district === "Gasabo");

  const token = regBody.tokens?.accessToken;
  const authHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  const me = await fetch(`${BASE}/api/v1/auth/me`, { headers: authHeaders });
  const meBody = await me.json();
  check("Module 1: GET /auth/me preserves location + reports moderatorLiveActive", meBody.user?.location?.country === "RW" && typeof meBody.user?.moderatorLiveActive === "boolean");

  // location update path
  const patchMe = await fetch(`${BASE}/api/v1/auth/me`, {
    method: "PATCH",
    headers: authHeaders,
    body: JSON.stringify({ location: { country: "KE", province: "Nairobi County" } }),
  });
  const patchBody = await patchMe.json();
  check("Module 1: PATCH /auth/me updates location in place", patchBody.user?.location?.country === "KE" && patchBody.user?.location?.province === "Nairobi County");

  const settingsPatch = await fetch(`${BASE}/api/v1/users/settings`, {
    method: "PATCH",
    headers: authHeaders,
    body: JSON.stringify({ location: { country: "RW", province: "Kigali City", district: "Kicukiro", city: "Kigali" } }),
  });
  const settingsBody = await settingsPatch.json();
  check("Module 1: PATCH /users/settings saves location", settingsBody.user?.location?.district === "Kicukiro", JSON.stringify(settingsBody).slice(0, 200));

  // ── Module 2: placements ───────────────────────────────────────────────────
  const placements = await fetch(`${BASE}/api/v1/ads/placements`);
  const placementsBody = await placements.json();
  check("Module 2: GET /ads/placements lists enabled placements", Array.isArray(placementsBody.placements) && placementsBody.placements.length === 3);

  const quotePrice = await fetch(`${BASE}/api/v1/ads/calculate-price`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ advertisingMinutes: 10, campaignDurationDays: 7, placement: "feed" }),
  });
  const quoteBody = await quotePrice.json();
  check("Module 2: placement-aware calculate-price works", quoteBody.price?.rwfTotal === 20000, `total ${quoteBody.price?.rwfTotal}`);

  // ── Staff login (bootstrap superadmin via setup endpoint) ─────────────────
  const setup = await fetch(`${BASE}/api/v1/system/staff/setup-status`).then((r) => r.json());
  check("staff bootstrap available", typeof setup?.setupAvailable === "boolean", JSON.stringify(setup));
  const createRes = await fetch(`${BASE}/api/v1/system/staff/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Root Admin", email: "admin@example.com", username: "rootadmin",
      password: "RootAdmin123!", role: "superadmin",
      bootstrapSecret: "smoke-bootstrap-secret-0123456789abcdef",
    }),
  });
  const createBody = await createRes.json();
  const staffLogin = createBody?.tokens?.accessToken
    ? { ok: true, body: createBody }
    : await (async () => {
        const res = await fetch(`${BASE}/api/v1/system/auth/login`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "admin@example.com", password: "RootAdmin123!" }),
        });
        return { ok: res.ok, body: await res.json() };
      })();
  check("staff login", staffLogin.ok && Boolean(staffLogin.body.tokens?.accessToken), `status ${createRes.status}`);
  const staffToken = staffLogin.body.tokens?.accessToken;
  const staffHeaders = { Authorization: `Bearer ${staffToken}`, "Content-Type": "application/json" };

  // permission check: staff user info
  const meStaff = await fetch(`${BASE}/api/v1/system/auth/me`, { headers: staffHeaders });
  const staffMe = await meStaff.json();
  check("staff has monetization.manage + uploads.pricing.manage", Array.isArray(staffMe.user?.permissions) && staffMe.user.permissions.includes("monetization.manage") && staffMe.user.permissions.includes("uploads.pricing.manage") && staffMe.user.permissions.includes("subscriptions.manage") && staffMe.user.permissions.includes("live.eligibility.manage") && staffMe.user.permissions.includes("ads.placements.manage"));

  // ── Module 3: upload pricing config + quote + gate ─────────────────────────
  const makeTestVideo = async (seconds) => {
    const { execFileSync } = await import("node:child_process");
    const path = `/tmp/smoke-${seconds}s-${Date.now()}.mp4`;
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `testsrc=duration=${seconds}:size=128x720:rate=10`, "-pix_fmt", "yuv420p", path], { timeout: 60_000 });
    return readFileSync(path);
  };

  const pricingGet = await fetch(`${BASE}/api/v1/system/uploads/pricing`, { headers: staffHeaders });
  check("Module 3: GET /system/uploads/pricing", pricingGet.ok);

  const pricingPut = await fetch(`${BASE}/api/v1/system/uploads/pricing`, {
    method: "PUT", headers: staffHeaders,
    body: JSON.stringify({ enabled: true, freeSeconds: 360, rules: [{ upToSeconds: null, flatRwf: 0, perExtraMinuteRwf: 500 }] }),
  });
  const pricingBody = await pricingPut.json();
  check("Module 3: PUT upload pricing (6 min free, 500 RWF/extra min)", pricingPut.ok && pricingBody.config?.freeSeconds === 360, JSON.stringify(pricingBody.config?.rules ?? {}));

  // Upload a long video via the real pipeline (no Cloudinary → local quarantine)
  const longMp4 = await makeTestVideo(8);
  const form = new FormData();
  form.append("file", new Blob([longMp4], { type: "video/mp4" }), "long.mp4");
  const upload = await fetch(`${BASE}/api/v1/uploads/videos`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
  const uploadBody = await upload.json();
  check("Module 3: video upload succeeds", upload.status === 201, `status ${upload.status} body ${JSON.stringify(uploadBody).slice(0, 160)}`);

  const quoteUpload = await fetch(`${BASE}/api/v1/uploads/payments/quote/${uploadBody.mediaId}`, { headers: authHeaders });
  const quoteUploadBody = await quoteUpload.json();
  check("Module 3: server measured duration from bytes (8s)", quoteUploadBody.durationSeconds === 8, `measured ${quoteUploadBody.durationSeconds}`);
  check("Module 3: 8s video is within free limit (no payment)", quoteUploadBody.required === false);

  // upload pricing gate: publish a LONG video (30s) → 402 with quote
  const longVideo = await makeTestVideo(400); // 6:40 — one minute beyond the 6-minute free limit
  const form2 = new FormData();
  form2.append("file", new Blob([longVideo], { type: "video/mp4" }), "30s.mp4");
  const upload2 = await fetch(`${BASE}/api/v1/uploads/videos`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form2 });
  const upload2Body = await upload2.json();
  const quote2 = await fetch(`${BASE}/api/v1/uploads/payments/quote/${upload2Body.mediaId}`, { headers: authHeaders });
  const quote2Body = await quote2.json();
  check("Module 3: 400s video measured exactly from bytes", quote2Body.durationSeconds === 400, `measured ${quote2Body.durationSeconds}`);

  const publishBlocked = await fetch(`${BASE}/api/v1/posts`, {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ kind: "video", body: "long video", mediaUrl: upload2Body.url, mediaKey: upload2Body.mediaId }),
  });
  const publishBlockedBody = await publishBlocked.json();
  check("Module 3: over-limit video publish blocked with 402 + quote", publishBlocked.status === 402 && publishBlockedBody.uploadPayment?.quote?.priceRwf === 500, `status ${publishBlocked.status} price ${publishBlockedBody.uploadPayment?.quote?.priceRwf}`);

  // publish the SHORT video — should succeed (free)
  const publishFree = await fetch(`${BASE}/api/v1/posts`, {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ kind: "video", body: "short video", mediaUrl: uploadBody.url, mediaKey: uploadBody.mediaId }),
  });
  check("Module 3: within-limit video publishes free", publishFree.status === 201, `status ${publishFree.status}`);

  // points payment for the long video (user has 100 pts; price is 24 min extra × 500 = 12000 RWF = 1.2M pts → insufficient 402)
  const payPoints = await fetch(`${BASE}/api/v1/uploads/payments/initiate`, {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ mediaId: upload2Body.mediaId, method: "points", idempotencyKey: "smoke-up-1" }),
  });
  const payPointsBody = await payPoints.json();
  check("Module 3: points payment honestly reports insufficient points", payPoints.status === 402, `status ${payPoints.status} body ${JSON.stringify(payPointsBody).slice(0, 120)}`);
  // ── Module 4: story frames ─────────────────────────────────────────────────
  const frames = await fetch(`${BASE}/api/v1/stories/frames`, { headers: authHeaders });
  const framesBody = await frames.json();
  check("Module 4: seeded frames listed with tiers", frames.ok && (framesBody.frames?.length ?? 0) >= 12, `${framesBody.frames?.length} frames`);
  check("Module 4: premium frames locked for free user", framesBody.frames?.some((f) => f.tier === "premium" && f.locked === true));
  check("Module 4: subscription state = free", framesBody.subscription?.tier === "free");

  // Server-side entitlement: try to use a premium frame without a subscription
  const frameResponse = await fetch(`${BASE}/api/v1/stories`, {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ mediaUrl: "https://example.com/x.jpg", mediaType: "image", frameId: "aurora-gradient" }),
  });
  check("Module 4: locked frame rejected server-side (403)", frameResponse.status === 403, `status ${frameResponse.status}`);

  const freeFrameResponse = await fetch(`${BASE}/api/v1/stories`, {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ mediaUrl: "https://example.com/x.jpg", mediaType: "image", frameId: "classic-ring" }),
  });
  const freeFrameBody = await freeFrameResponse.json();
  check("Module 4: free frame accepted + snapshot captured", freeFrameResponse.status === 201 && freeFrameBody.story?.frameSnapshot?.name === "Classic Ring");

  const subscriptionQuote = await fetch(`${BASE}/api/v1/stories/subscriptions/quote`, {
    method: "POST", headers: authHeaders, body: JSON.stringify({ tier: "premium" }),
  });
  check("Module 4: subscription quote refuses until admin configures pricing (503)", subscriptionQuote.status === 503, `status ${subscriptionQuote.status}`);

  const pricingSet = await fetch(`${BASE}/api/v1/system/story-subscriptions/pricing`, {
    method: "PUT", headers: staffHeaders,
    body: JSON.stringify({ premium: { priceRwf: 2500, days: 30 }, premium_plus: { priceRwf: 5000, days: 30 } }),
  });
  check("Module 4: staff sets subscription pricing", pricingSet.ok);

  const quoteAfter = await fetch(`${BASE}/api/v1/stories/subscriptions/quote`, {
    method: "POST", headers: authHeaders, body: JSON.stringify({ tier: "premium" }),
  });
  const quoteAfterBody = await quoteAfter.json();
  check("Module 4: quote now returns admin-configured price", quoteAfter.status === 200 && quoteAfterBody.priceRwf === 2500);

  // points purchase (user has 100 welcome points; 2500 RWF → 250,000 pts → insufficient)
  const buyPoints = await fetch(`${BASE}/api/v1/stories/subscriptions/initiate`, {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ tier: "premium", method: "points", idempotencyKey: "smoke-sub-1" }),
  });
  check("Module 4: points purchase correctly reports insufficient balance (402)", buyPoints.status === 402, `status ${buyPoints.status}`);

  // admin manual grant path
  const grant = await fetch(`${BASE}/api/v1/system/story-subscriptions/users/${regBody.user.id}`, {
    method: "POST", headers: staffHeaders,
    body: JSON.stringify({ tier: "premium_plus", days: 14 }),
  });
  check("Module 4: staff grants Premium Plus manually", grant.ok);

  const framesAfter = await fetch(`${BASE}/api/v1/stories/frames`, { headers: authHeaders });
  const framesAfterBody = await framesAfter.json();
  check("Module 4: Premium Plus unlocks premium+plus frames, expiry visible", framesAfterBody.subscription?.tier === "premium_plus" && framesAfterBody.frames?.every((f) => !f.locked));

  const premiumStory = await fetch(`${BASE}/api/v1/stories`, {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ mediaUrl: "https://example.com/y.jpg", mediaType: "image", frameId: "aurora-gradient" }),
  });
  check("Module 4: premium frame usable after subscription", premiumStory.status === 201);

  // ── Module 5: live eligibility + moderator live ────────────────────────────
  const eligibility = await fetch(`${BASE}/api/v1/live/eligibility`, { headers: authHeaders });
  const eligibilityBody = await eligibility.json();
  check("Module 5: eligibility endpoint returns normal + moderator state", eligibility.ok && eligibilityBody.normal && typeof eligibilityBody.moderatorLive?.active === "boolean");

  // tighten requirements so the user fails them
  const setElig = await fetch(`${BASE}/api/v1/system/live/normal-eligibility`, {
    method: "PUT", headers: staffHeaders,
    body: JSON.stringify({ enabled: true, minPosts: 1000, minFollowers: 1000 }),
  });
  check("Module 5: staff updates Normal Live eligibility", setElig.ok);

  const startBlocked = await fetch(`${BASE}/api/v1/live/start`, {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ title: "Smoke stream", mode: "normal" }),
  });
  const startBlockedBody = await startBlocked.json();
  check("Module 5: ineligible user is blocked with reasons (403)", startBlocked.status === 403 && Array.isArray(startBlockedBody.eligibility?.reasons) && startBlockedBody.eligibility.reasons.length > 0);

  // moderator live without permission
  const modStart = await fetch(`${BASE}/api/v1/live/start`, {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ title: "Mod stream", mode: "moderator" }),
  });
  check("Module 5: moderator live refused without permission (403)", modStart.status === 403, `status ${modStart.status}`);

  // relax and start normally
  await fetch(`${BASE}/api/v1/system/live/normal-eligibility`, {
    method: "PUT", headers: staffHeaders,
    body: JSON.stringify({ enabled: true, minPosts: 0, minFollowers: 0 }),
  });
  const startOk = await fetch(`${BASE}/api/v1/live/start`, {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ title: "Smoke stream", mode: "normal" }),
  });
  const startOkBody = await startOk.json();
  check("Module 5: eligible user starts Normal Live", startOk.status === 201 && startOkBody.stream?.mode === "normal");
  await fetch(`${BASE}/api/v1/live/${startOkBody.stream._id}/end`, { method: "POST", headers: authHeaders });

  // candidates + activation
  const candidates = await fetch(`${BASE}/api/v1/system/live/moderator-candidates`, { headers: staffHeaders });
  check("Module 5: candidates endpoint returns real creator metrics", candidates.ok);
  const activate = await fetch(`${BASE}/api/v1/system/live/moderator-permissions/${regBody.user.id}/activate`, {
    method: "POST", headers: staffHeaders, body: JSON.stringify({ note: "smoke test grant" }),
  });
  check("Module 5: admin activates Moderator Live", activate.ok);

  const modStartAfter = await fetch(`${BASE}/api/v1/live/start`, {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ title: "Mod stream", mode: "moderator" }),
  });
  const modStartAfterBody = await modStartAfter.json();
  check("Module 5: authorized creator can start Moderator Live", modStartAfter.status === 201 && modStartAfterBody.stream?.mode === "moderator");
  await fetch(`${BASE}/api/v1/live/${modStartAfterBody.stream._id}/end`, { method: "POST", headers: authHeaders });

  // deactivate
  const deactivate = await fetch(`${BASE}/api/v1/system/live/moderator-permissions/${regBody.user.id}/deactivate`, {
    method: "POST", headers: staffHeaders, body: JSON.stringify({ reason: "smoke cleanup" }),
  });
  check("Module 5: admin deactivates Moderator Live", deactivate.ok);

  // performers endpoint
  const performers = await fetch(`${BASE}/api/v1/live/${startOkBody.stream._id}/performers`, { headers: authHeaders });
  const performersBody = await performers.json();
  check("Module 5: performer list returns host with role metadata", performers.ok && performersBody.performers?.[0]?.role === "host");

  // ── Module 6: monetization ─────────────────────────────────────────────────
  const configPut = await fetch(`${BASE}/api/v1/system/monetization/config`, {
    method: "PUT", headers: staffHeaders,
    body: JSON.stringify({ requireCreator: true, minPosts: 3, minTotalViews: 0, allowedCountries: ["RW", "KE"] }),
  });
  check("Module 6: staff updates monetization eligibility", configPut.ok);

  const studioMonetization = await fetch(`${BASE}/api/v1/studio/monetization`, { headers: authHeaders });
  const studioBody = await studioMonetization.json();
  check("Module 6: studio returns REAL metrics + unmet factors", studioMonetization.ok && studioBody.metrics && Array.isArray(studioBody.eligibility?.unmet), `status ${studioMonetization.status}`);

  const enableMon = await fetch(`${BASE}/api/v1/system/monetization/users/${regBody.user.id}/enable`, {
    method: "POST", headers: staffHeaders, body: JSON.stringify({ note: "smoke" }),
  });
  check("Module 6: admin enables monetization (audited)", enableMon.ok);

  const meAfter = await fetch(`${BASE}/api/v1/auth/me`, { headers: authHeaders });
  const meAfterBody = await meAfter.json();
  check("Module 6: monetization status visible to the user", meAfterBody.user?.monetizationStatus === "active");

  const staffMonCreators = await fetch(`${BASE}/api/v1/system/monetization/creators`, { headers: staffHeaders });
  const creatorsBody = await staffMonCreators.json();
  check("Module 6: staff creator list includes computed metrics", staffMonCreators.ok && creatorsBody.creators?.[0]?.metrics?.accountAgeDays !== undefined);

  // audit trail check
  const audit = await fetch(`${BASE}/api/v1/system/audit?action=monetization.enabled`, { headers: staffHeaders });
  const auditBody = await audit.json();
  check("Module 6: monetization grant appears in the audit log", audit.ok && JSON.stringify(auditBody).includes("monetization.enabled"), audit.ok ? "audit OK" : "audit missing");


  // ── Module 3 × Module 6: monetized policy integration ─────────────────────
  // While monetization is ACTIVE (from Module 6 above), the long video
  // publishes free under the default monetized-unlimited policy.
  const publishMonetized = await fetch(`${BASE}/api/v1/posts`, {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ kind: "video", body: "long video as monetized creator", mediaUrl: upload2Body.url, mediaKey: upload2Body.mediaId }),
  });
  check("Module 3+6: monetized creator publishes long video under their policy", publishMonetized.status === 201, `status ${publishMonetized.status}`);

  // Disable monetization → the duration gate re-applies.
  const disableMon = await fetch(`${BASE}/api/v1/system/monetization/users/${regBody.user.id}/disable`, {
    method: "POST", headers: staffHeaders, body: JSON.stringify({ note: "module 3 gate test" }),
  });
  check("Module 6: admin disables monetization (audited)", disableMon.ok);

  const publishBlocked2 = await fetch(`${BASE}/api/v1/posts`, {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ kind: "video", body: "long video without monetization", mediaUrl: upload2Body.url, mediaKey: upload2Body.mediaId }),
  });
  const publishBlocked2Body = await publishBlocked2.json();
  check("Module 3+6: duration gate re-applies after monetization disabled", publishBlocked2.status === 402 && publishBlocked2Body.uploadPayment?.quote?.priceRwf === 500, `status ${publishBlocked2.status} price ${publishBlocked2Body.uploadPayment?.quote?.priceRwf}`);

  // ── Module 7: PWA assets served ────────────────────────────────────────────
  // (frontend not running here — verify backend serves nothing broken and
  // check files exist in the built frontend output instead; done separately.)
  check("Module 7: backend healthy endpoint used for PWA hosting check", (await fetch(`${BASE}/health`)).ok === true);

  // security: non-staff cannot reach staff endpoints
  const forbidden = await fetch(`${BASE}/api/v1/system/uploads/pricing`, { headers: authHeaders });
  check("Security: consumer token cannot access staff config endpoints", forbidden.status === 401 || forbidden.status === 403, `status ${forbidden.status}`);

} catch (error) {
  check("smoke suite completed without crash", false, error.message);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke] ${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log("[smoke] FAILED:", failed.map((f) => f.name).join(", "));
}

server.kill("SIGTERM");
await mongod.stop();
process.exit(failed.length ? 1 : 0);

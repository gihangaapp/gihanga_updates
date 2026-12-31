# Gihanga Updates — Seven-Module Upgrade: Development Report

Date: 2026-12-31
Scope: complete upgrade of the existing Gihanga Updates platform (backend + frontend) implementing the seven requested modules, with full testing and safe, backward-compatible integration.

---

## 1. What was discovered in the original project

**Stack:** Express 4 + TypeScript + Mongoose/MongoDB + Socket.IO backend (`/api/v1`); TanStack Start (React 19, Vite 8, Tailwind 4, shadcn-style UI) frontend with a full staff dashboard (`/system/dashboard/*`). Deploy targets: Render (backend, `render.yaml`) + Vercel/nitro (frontend). `docker-compose.yml` for local Mongo/Redis.

**Existing features found and preserved** (nothing was rebuilt or replaced):
- Consumer auth (register/login/refresh/verify/reset), roles `user | moderator | admin | superadmin` with a granular permission system (`middleware/rbac.ts`, 70+ permissions; admin "ceiling + optional grants").
- Posts/Deeds/Decisions (posts, reels, stories) with a content-moderation pipeline (OpenAI + Google Vision optional, quarantine storage, checked delivery), achievements (stars/diamonds/crowns with sweeper), rewards (Kingdom/Gihanga Points), recommendations engine, notifications, support/verification/appeals, blocks.
- Wallet with **MTN MoMo** collections (deposits), disbursements (withdrawals), points conversion, idempotency keys, provider-verified settlement (`paymentSettlement.ts` with Mongo transactions) and a reconciliation sweeper.
- Advertising: campaign wizard, per-minute pricing (RWF + Gihanga Points), manual payment verification by staff, delivery engine (feed/reels/story) with frequency caps, analytics, refunds.
- Live streaming: WebRTC mesh + LiveKit SFU, co-hosts (max 3), gifts, **paid interactions (moderator-stream exclusive)**, heartbeats, 5-hour cap sweeper, chat moderation, staff force-end.
- Creator Studio analytics (real aggregations), staff dashboards (overview, users, content, moderation, payments, ads, growth, settings, audit…).
- Tests: `node:test` via `tsx --test` (static source assertions + pure-function tests + one Mongo-backed achievements suite).

**Gaps found** (these motivated the seven modules):
- No location fields on `User`; registration collected no location.
- Ad pricing was per-minute only with no per-placement admin control or rate overrides; no placements catalogue endpoint.
- No server-side video duration validation anywhere (client-declared durations only; reel cap was client-side + size proxy).
- No story frame or subscription concept at all.
- Live eligibility was a hard client check (`isCreator || staff`); no Normal/Moderator distinction, no permission management, no "performer" concept (closest existing concept: co-hosts).
- No monetization configuration; no creator monetization status; studio showed only engagement aggregates.
- No PWA artifacts whatsoever (`public/` was empty; even `favicon.ico` was referenced but missing; `src/assets/*` binary files were **missing from the ZIP** and broke the production build — recreated from the design system, see §3).

## 2. What was changed / implemented (per module)

### Module 1 — Account creation & location management
- `User.location` sub-document (ISO-2 country + province/district/sector/city; coarse geography only — **no GPS, no device permissions**).
- Registration accepts `location`, validated server-side (`lib/userLocation.ts`); location shown in `/auth/me`, editable via `PATCH /auth/me` and `PATCH /users/settings` (same user record — no duplicates).
- Frontend: dependent selectors (`lib/locations.ts` with the full Rwanda 5-province/30-district dataset, ~35 countries; free-text province for other countries), new registration step, Settings → Account location card with a privacy explanation.
- Privacy: location is own-profile + staff-only; public profiles never receive it; backend surfaces it only to authorized services (advertising targeting/reporting, monetization eligibility).

### Module 2 — Advertising management & pricing
- `ads_placements` Setting row managed by staff: enable/disable placements, edit labels/descriptions, **per-placement RWF/GP minute rates** (blank = inherit global rates).
- `POST /ads/calculate-price` and campaign creation are placement-aware; disabled placements are rejected server-side; rates still frozen on the Advertisement at payment time.
- Staff UI: new "Advertising placements" manager on *Ad Settings & Rates* (`ads.placements.manage`, audited).
- Existing advertiser workflow (manual payment verification, approvals, delivery engine, expiry by delivered quota) preserved and reused.

### Module 3 — Video upload duration restrictions & payment
- **Server-side duration measurement** from actual bytes (`lib/videoDuration.ts`): pure-TS ISO-BMFF (MP4/MOV) and EBML/Matroska (WebM) parsers (validated against ffmpeg-produced files, exact to the frame) + optional ffprobe fallback; stored on `Media.durationSeconds` during the upload pipeline.
- `lib/uploadPricing.ts`: admin-configurable free duration (default **360 s**), tiered pricing rules, hard maximum, master switch, and a **separate monetized-creator policy** (default unlimited, configurable). No currency amounts are invented — with pricing enabled but no price configured, over-limit publication is **blocked with a clear message** until an admin sets prices.
- Publication gate in `POST /posts` for `video`/`reel` kinds only (images/photos/stories untouched): 402 + quote when over limit without a completed payment; entitlement = `Transaction { kind: "upload_payment", "metadata.mediaId", status: "completed" }`.
- Payments: `POST /uploads/payments/initiate` via **MTN MoMo collection** (pending → provider-verified settlement through the existing callbacks/poller/reconciler) or **atomic Gihanga Points debit**; owner-only status polling; idempotency keys; duplicate-payment protection.
- `paymentSettlement.ts` extended for platform-collection kinds (`upload_payment`, `story_subscription`) — money goes to the platform, no wallet credit; reconciliation sweeper covers the new kinds.
- Staff UI: *Upload Pricing* page (`uploads.pricing.manage`, audited).
- Client: quote + payment dialog (MoMo/points) in Post/Reel creators; the hard client-side 120 s reel cap is replaced by the admin-configured maximum (anything longer is priced, not rejected).

### Module 4 — Story subscriptions & premium frames
- New models: `StoryFrame` (admin-managed catalogue: name, tier free/premium/premium_plus, colour(s), style, description, enabled) and `StorySubscription` (purchase/manual rows with start/expiry, source, transaction).
- `Story.frameId` + `Story.frameSnapshot` (denormalized so viewers always see the original design).
- Server-side entitlement: locked frames rejected with 403 + `requiredTier` even from tampered clients; Premium Plus includes Premium + Free frames.
- Purchase flow: quote → initiate (MoMo pending / points instant) → provider-verified settlement → subscription activation on settlement; expiry enforced at read time **and** by the story sweeper.
- Staff: frames CRUD + pricing page (`subscriptions.manage`, audited), manual grant/upgrade/downgrade/revoke per user with expiry and audit log; 12 seed frames via migration (no prices invented — subscription pricing ships unconfigured until an admin sets it).
- Client: frame picker in the story creator with locked-frame unlock flow + subscription dialog; frame ring/gradient rendering in the story viewer; subscription status in frames list and settings.

### Module 5 — Live streaming & moderator permissions
- **Normal Live**: `POST /live/start` evaluates admin-configured eligibility (account age, min posts/esteems, email verification, achievements, creators-only, master switch) with clear per-factor reasons (`GET /live/eligibility`); defaults preserve current open behaviour. Ordinary users can now qualify (spec requirement) while staff hosts bypass as before.
- **Moderator Live**: new `ModeratorLivePermission` model + `mode: "normal" | "moderator"` on streams; moderator mode requires an ACTIVE permission (or staff role), verified server-side on every start. Staff endpoints: requirements config, real-metrics candidate list, activate/deactivate with audit + notifications, permission history from the audit log.
- **Performer list**: `GET /live/:id/performers` returns the organized performer list (host / co-host performers / stream moderators) with interaction flags, built on the existing co-host system. **Documented assumption:** the client notes' "Performer List" is implemented as the existing co-host + stream-moderator roles — no unrelated privileges were invented.
- Client: Normal/Moderator mode selector in the Go Live dialog (locked until permission granted), in-dialog eligibility explanation, performer list surfaced via the new endpoint; paid-interaction, gift and moderation flows untouched.

### Module 6 — Creator monetization & performance management
- `User.monetization` (status `none|active|disabled`, enabledBy/disabledBy, note) + `monetization_eligibility` Setting (time/location/user/views/likes/achievements factors, allowed countries, optional period window).
- `lib/monetization.ts`: real metric computation (published-post aggregates, achievements, follower counters, account age, location) + pure eligibility evaluation.
- `GET /studio/monetization` gives creators their actual status, factors and unmet criteria. **No earnings are fabricated** — the existing platform has no payout formula, so none was invented; the existing revenue reporting (gifts, points, ad spend) is untouched.
- Staff: *Creator Monetization* page — eligibility config + creator list with real metrics and enable/disable actions (`monetization.manage`, fully audited).
- Integration: monetized status drives Module 3's monetized-upload policy.

### Module 7 — PWA conversion
- `manifest.webmanifest` (Gihanga Updates / Gihanga, standalone, portrait-friendly, theme `#1e5177` / background `#f5fafc` from the existing "Ocean Deep" brand, maskable icons, shortcuts), icons (192/512/maskable/apple-touch/favicon.ico) generated from the design system's brand gradient + a geometric "G" monogram.
- Service worker (`public/sw.js`): precached offline page; cache-first for hashed assets/fonts; stale-while-revalidate for public media; **network-only for `/api/**`, `/backend/**`, socket.io and any request with Authorization/token params — no private data is ever cached**; navigation fallback to cached shell → branded offline page; only GET requests are ever cached; safe cache versioning/cleanup.
- Install experience: `beforeinstallprompt` capture, top-bar Install button, one-time banner (7-day dismissal cooldown), installed-state detection, iOS Share→Add-to-Home-Screen instructions.
- Web push (7F): VAPID-gated `lib/push.ts` + `PushSubscription` model + subscribe/unsubscribe endpoints; `notify()` fans out to push with minimal non-sensitive payloads; SW push/notificationclick handlers; Settings → Notifications toggle that never claims success when the backend is unconfigured.
- Mobile optimization preserved: the app was already responsive (BottomNav, drawers); all new UI is responsive and reuses the existing components. The website remains fully functional; same backend/database/identities for installed use.

### Safety, security & audit (Part C)
- All new prices computed server-side; client-claimed payment success never trusted; atomic conditional debits; idempotency keys everywhere payments move.
- All new staff endpoints are permission-gated (`ads.placements.manage`, `uploads.pricing.manage`, `subscriptions.manage`, `live.eligibility.manage`, `monetization.manage` — added to the Admin default set within the existing hierarchy; SuperAdmin retains everything).
- Audit log entries for: pricing changes (upload pricing, subscription pricing, placements), story subscription grants/revocations, monetization enable/disable + config changes, Moderator Live activations/revocations, ad placement changes.
- Upload validation preserved (magic-byte sniffing, quarantine, checked delivery); video duration measured server-side only.

## 3. Missing assets restored

The uploaded ZIP shipped with **empty `src/assets/`** while the source imports `logo.png`, `Heropage_image.png`, `enable section.png`, and four `post-*.jpg` mock images — the frontend production build **failed at baseline** because of this. All assets were regenerated programmatically from the existing design system (oklch brand palette → navy→aqua gradient, "G" monogram) with a documented script (`scripts/generate_gihanga_assets.py` in the delivery workspace, output committed into the project). The PWA icon set derives from the same brand mark. If the client has the original brand images, they can replace the files in `Frontend/src/assets/` and `Frontend/public/` without code changes.

## 4. Database models changed

**Extended (additive only):** `User` (+location, +monetization, +2 indexes), `Story` (+frameId, +frameSnapshot), `LiveStream` (+mode), `Transaction` (+`upload_payment`/`story_subscription` kinds, +2 indexes), `Setting` (+`monetization` category).
**New:** `StoryFrame`, `StorySubscription`, `ModeratorLivePermission`, `PushSubscription`.
**Unchanged:** all other 34 models. No data is rewritten or deleted; `migrate:seven-modules` only inserts defaults when absent.

## 5. APIs added / updated

**New endpoints** (all under `/api/v1`):
- `GET /uploads/payments/config`, `GET /uploads/payments/quote/:mediaId`, `POST /uploads/payments/initiate`, `GET /uploads/payments/status/:transactionId`
- `GET /stories/frames`, `GET /stories/subscriptions/me`, `POST /stories/subscriptions/quote`, `POST /stories/subscriptions/initiate`, `GET /stories/subscriptions/status/:transactionId`
- `GET /live/eligibility`, `GET /live/:id/performers`
- `GET /studio/monetization`
- `GET /notifications/push/config`, `POST /notifications/push/subscribe`, `POST /notifications/push/unsubscribe`
- Staff: `GET|PUT /system/uploads/pricing`; `GET|PUT /system/ads/placements`; `GET|POST|PATCH|DELETE /system/story-subscriptions/frames(/:id)`, `PUT /system/story-subscriptions/pricing`, `GET|POST /system/story-subscriptions/users/:userId`; `GET|PUT /system/live/normal-eligibility`, `GET|PUT /system/live/moderator-requirements`, `GET /system/live/moderator-candidates`, `GET /system/live/moderator-permissions`, `POST /system/live/moderator-permissions/:userId/activate|deactivate`; `GET|PUT /system/monetization/config`, `GET /system/monetization/creators(/:userId)`, `POST /system/monetization/users/:userId/enable|disable`.

**Updated endpoints:** `POST /auth/register` + `PATCH /auth/me` + `GET /auth/me` (+location, +moderatorLiveActive), `PATCH /users/settings` (+location), `POST /ads/calculate-price` + `POST /ads` (+placement-aware pricing/enabled check), `GET /ads/placements` (public list), `POST /live/start` (+mode/eligibility/moderator permission), `POST /posts` (+duration-pricing gate), `POST /stories` (+frame entitlement), `GET /system/auth/me` (+new permissions).

## 6. Tests executed

| Suite | Result |
|---|---|
| Backend `npm test` via `npm run test:memory` (in-memory MongoDB, 16 test files) | **222/222 pass** |
| Backend TypeScript `tsc --noEmit` | clean |
| Frontend `npm test` (5 suites incl. new locations/PWA tests) | **49/49 pass** |
| Frontend TypeScript `tsc --noEmit` | clean (23 pre-existing type errors also fixed) |
| Frontend production build (`vite build`) | success, PWA assets emitted |
| End-to-end smoke (`backend/scripts/smoke-seven-modules.mjs`): boots the real server + migration against in-memory Mongo, then exercises registration/location, staff bootstrap, pricing config, real video uploads (8 s and 400 s ffmpeg-generated MP4s) with byte-measured durations, the 402 publication gate, insufficient-points honesty, story frames + locked-frame rejection + manual grant, subscription pricing, live eligibility/moderator permission lifecycle, monetization config + audit trail, security isolation | **53/53 checks pass** |

**Fixed pre-existing failures:** the 20 baseline test failures (Mongo-dependent achievements tests + one moderation-vision diagnostic assertion) were diagnosed and fixed — the diagnostic throttle is now resettable for tests, and unusable Vision credentials now emit the intended server-side diagnostic. `mongodb-memory-server` was added as a devDependency (`npm run test:memory`) to make the DB-backed suite runnable anywhere.

**Tests that could not be performed** (documented limitations):
- **Live MTN MoMo transactions** — requires MTN sandbox/production credentials and a reachable provider callback host; the request/settle/reconcile paths were verified by code-path tests, the shared settlement engine and the deposit-identical flow, but no real money movement was executed.
- **Real device push delivery** — requires VAPID keys + a browser/device; the full subscribe→send path is implemented and guarded, and honest about being inert until configured.
- **Install verification on physical iOS/Android devices** — manifest/SW/installability are covered by tests and build output; on-device install was not run in this environment.
- **Cloudinary / LiveKit / OpenAI / Google Vision production integrations** — no credentials in this environment; existing code paths are preserved and the local-disk/WebRTC/stub fallbacks were exercised instead.

## 7. External credentials / services still required (not supplied)

1. MTN MoMo production (or sandbox) collection + disbursement keys — `MTN_*` env vars.
2. VAPID keys for web push — `npx web-push generate-vapid-keys`.
3. Cloudinary (optional; local disk fallback works), LiveKit (optional; mesh fallback works), OpenAI/Vision keys (optional; local checks + queue fallback work).
4. The original `backend/.env` was **excluded from this ZIP** (it contained real MTN sandbox keys + callback token, per the delivery security rule). Copy your `.env` into `backend/` before starting.

## 8. Outstanding limitations & documented assumptions

- **Performer List**: implemented as the existing co-host + stream-moderator roles exposed through `GET /live/:id/performers` with interaction flags — the codebase contains no other performer concept; behaviour is configurable and no privileges were invented.
- **Default prices are not invented**: upload pricing and story subscription pricing ship *enabled but unconfigured* — over-limit uploads and subscription purchases are blocked with clear messaging until an admin sets real prices (Staff → Upload Pricing / Story Frames). This follows the "do not invent currency amounts" rule.
- **Monetization**: tracks eligibility + real performance only. Any future payout formula must be explicitly configured; nothing was invented.
- **Monetized-creator upload policy** ships as "unlimited" (preserving existing privileges) but is configurable per-module spec.
- **Mobile Go Live** dialog keeps Normal Live defaulting (mode selector exists on desktop; the backend still verifies Moderator Live server-side regardless of client).
- Story frame visuals are data-driven (colour/gradient/style tokens rendered by the client) rather than image assets, so admins can manage designs without redeploying.
- The frontend mock/demo data (`src/mock/*`, styleguide) is unchanged and only used by the styleguide/landing demo paths.

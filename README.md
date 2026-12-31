# Gihanga Updates

A premium social platform for creators — posts, reels (Deeds), stories (Decisions), live streaming, advertising, wallet with MTN MoMo payments, creator monetization and a full staff/superadmin dashboard. Installable as a **Progressive Web App**.

This repository is the complete updated project implementing the seven-module upgrade:

| # | Module | Where |
|---|--------|-------|
| 1 | Account creation with location management | Registration wizard (step 3), Settings → Account, `User.location` |
| 2 | Advertising management & pricing | Advertiser `/ads` + AdWizard, Staff → *Ad Settings & Rates* (placements, per-placement rates, durations) |
| 3 | Video upload duration restrictions & payment | Upload pipeline (server-measured duration), publish gate in posts, Staff → *Upload Pricing*, payment via MTN MoMo or Gihanga Points |
| 4 | Story frame subscriptions (Free / Premium / Premium Plus) | Story creator frame picker, Staff → *Story Frames & Subscriptions* |
| 5 | Live streaming: Normal Live + Moderator Live | `/live`, Go-live dialog eligibility, Staff → *Live Management & Safety* |
| 6 | Creator monetization & performance management | Creator Studio monetization panel, Staff → *Creator Monetization* |
| 7 | Complete PWA conversion | `Frontend/public/` (manifest, service worker, icons, offline page), install prompt |

---

## Architecture

```
backend/   Express + TypeScript + Mongoose (MongoDB) + Socket.IO
           - REST API under /api/v1 (consumer + /system staff routes)
           - MTN MoMo collections & disbursements with atomic settlement
           - Content moderation pipeline (OpenAI / Google Vision optional)
           - Video duration measured server-side from file bytes
           - LiveKit SFU or WebRTC-mesh live streaming, sweepers, paid interactions

Frontend/  TanStack Start (React 19 + Vite 8 + Tailwind 4), SSR via Nitro
           - Consumer app + staff dashboard (/system/dashboard)
           - PWA: manifest + service worker + offline fallback + install UI
```

### Database

MongoDB collections are defined in `backend/src/models/`. Existing collections are never
rebuilt — the upgrade only **adds** fields/models:

- `User.location` (country ISO-2 + province/district/sector/city), `User.monetization` (status/enabledBy/…)
- `Story.frameId` + `Story.frameSnapshot` (denormalized frame data captured at publish time)
- `LiveStream.mode` ("normal" | "moderator")
- **New models:** `StoryFrame`, `StorySubscription`, `ModeratorLivePermission`, `PushSubscription`
- `Transaction` kinds extended with `upload_payment` and `story_subscription`

### Migrations

```bash
cd backend
npm run migrate:seven-modules   # idempotent: seeds story frames + default config rows
```

Existing migrations (`migrateAds`, `migrate:post-media`, `migrate:moderation`, `seed*`) are unchanged and remain available.

---

## Installation

```bash
# backend
cd backend
npm install
cp .env.example .env        # then fill in real values
npm run migrate:seven-modules
npm run seed                # optional demo content
npm run dev                 # http://localhost:4000

# frontend
cd ../Frontend
npm install
cp .env.example .env        # then fill in real values
npm run dev                 # http://localhost:8080
```

### Production build

```bash
cd backend  && npm run build && npm start          # serves API on $PORT
cd Frontend && npm run build                       # Nitro node-server output in .output/
node .output/server/index.mjs
```

`render.yaml` (backend on Render + Vercel frontend) is preserved; `docker-compose.yml` provides local Mongo/Redis.

---

## Environment variables

See **`backend/.env.example`** (complete, documented) and **`Frontend/.env.example`**.

Key groups:
- Core: `MONGODB_URI`, `PORT`, `FRONTEND_ORIGIN`, `JWT_*_SECRET`
- MTN MoMo: `MTN_TARGET_ENVIRONMENT` (`sandbox` | `mtnrwanda`), `MTN_COLLECTION_*`, `MTN_DISBURSEMENT_*`, `MTN_CALLBACK_URL`, `MTN_SANDBOX_RWF_PER_EUR`
- Media: `CLOUDINARY_URL` (falls back to local disk storage)
- Moderation: `CONTENT_MODERATION_ENABLED`, `OPENAI_API_KEY`, `GOOGLE_APPLICATION_CREDENTIALS`, `GOOGLE_CLOUD_PROJECT_ID`
- Live: `LIVEKIT_URL/API_KEY/API_SECRET`, `LIVE_MAX_HOURS`, `LIVE_STALE_HEARTBEAT_SECONDS`
- Web push (Module 7F): `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` — generate with `npx web-push generate-vapid-keys`. Push stays inert until configured.
- Staff bootstrap: `STAFF_BOOTSTRAP_SECRET` (≥32 chars) — required to create the first Super Admin via `POST /api/v1/system/staff/create`.

> **Note:** the original project's `backend/.env` was **not** included in this delivery (it contained
> real MTN sandbox credentials). Copy your `.env` into `backend/` before running.

---

## Payment flows (Modules 2–4)

All pricing is calculated **server-side** from admin configuration (the `Setting` model). The frontend
never computes or submits prices; a client claim of payment success is never trusted.

1. **Quote** — `POST /ads/calculate-price` (placement-aware), `GET /uploads/payments/quote/:mediaId`, `POST /stories/subscriptions/quote`.
2. **Initiate** — MTN MoMo `requestToPay` (Transaction rows `upload_payment` / `story_subscription` / `deposit`, status `pending`) or an atomic Gihanga Points debit.
3. **Verify & settle** — MTN callbacks + status polling + the reconciliation sweeper settle only verified payments (`paymentSettlement.ts`, extended for platform-collection kinds).
4. **Entitlement** — video publication requires a `completed` transaction for that media; premium frames require an active subscription whose `expiresAt` is in the future.

## Video upload duration pricing (Module 3)

- Duration is measured from the **actual file bytes** (pure-TS MP4/MOV/WebM parser + optional ffprobe) — browser values are ignored.
- Free limit default **360 s (6 minutes)**, configurable in Staff → Upload Pricing (also per-minute pricing tiers, hard maximum, and a separate monetized-creator policy).
- With pricing enabled but **no price configured**, over-limit uploads are **blocked** (never silently free, never charged an invented amount).
- Image/photo/story/text workflows are untouched.

## Story frames & subscriptions (Module 4)

- Admins manage the frame catalogue (name, tier, colour(s), style, description, availability) and subscription pricing in Staff → *Story Frames & Subscriptions*.
- Admins & Super Admins can grant/change/revoke a user's tier manually (audited) from *Story Frames & Subscriptions* or *User Management*.
- Entitlement is enforced server-side at publish time and re-checked at read time; expired subscriptions lose access immediately (sweeper + read-time checks).

## Live streaming (Module 5)

- **Normal Live** — eligibility rules (account age, posts, esteems, email verification, achievements, creators-only, master switch) configured by staff; users see the exact reasons they don't qualify.
- **Moderator Live** — separate permission activated per creator by admins (candidates ranked by real metrics, activation/deactivation audited). Staff hosts keep their existing path.
- **Performers** — `GET /api/v1/live/:id/performers` returns the organized performer list (host, co-host performers, stream moderators) with interaction flags, built on the existing co-host system.

## Creator monetization (Module 6)

- Staff configures eligibility factors: time (account age/periods), location (allowed countries), user (creator/verification/status), views, likes, achievements.
- Creator Studio shows the real factors and the exact unmet criteria. **No earnings figures are fabricated** — the platform has no payout formula, and none is invented; a future formula must be explicitly configured and auditable.

## PWA (Module 7)

- `public/manifest.webmanifest` (name/short name/standalone/portrait/maskable icons/theme `#1e5177`), install prompt UI + iOS instructions, offline fallback page.
- Service worker: cache-first for hashed build assets/fonts, stale-while-revalidate for public media, **network-only for `/api/**`, `/backend/**`, socket.io and anything with auth tokens** — no private data is ever cached. Offline actions never fake success.
- Web push with the VAPID flow (permission → subscription storage → delivery), gated on backend configuration.

## Testing

```bash
cd backend
npm test                    # full suite (static + pure-function tests; Mongo-backed tests need a reachable MongoDB)
npm run test:memory         # same suite against an automatically-provisioned in-memory MongoDB
node scripts/smoke-seven-modules.mjs   # end-to-end: boots the real server + exercises all seven modules (53 checks)

cd ../Frontend
npm test                    # existing + new location/PWA test suites
npm run build               # production build
```

Test counts at delivery: backend **222/222 passing** (via `test:memory`), frontend **49/49**, smoke **53/53**.

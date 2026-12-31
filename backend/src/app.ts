import express, { Express, Request, Response, NextFunction } from "express";
import path from "path";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import rateLimit from "express-rate-limit";
import { rateKey, authKey } from "./lib/rateKey";
import consumerAuthRoutes from "./routes/v1/auth/consumerAuth";
import staffAuthRoutes from "./routes/v1/system/auth/staffAuth";
import uploadRoutes from "./routes/v1/uploads/upload";
import uploadPaymentsRoutes from "./routes/v1/uploads/uploadPayments";
import postsRoutes from "./routes/v1/posts/posts";
import followRoutes from "./routes/v1/social/follow";
import likesRoutes from "./routes/v1/social/likes";
import bookmarksRoutes from "./routes/v1/social/bookmarks";
import commentsRoutes from "./routes/v1/social/comments";
import storiesRoutes from "./routes/v1/social/stories";
import notificationsRoutes from "./routes/v1/notifications/notifications";
import searchRoutes from "./routes/v1/search/search";
import usersRoutes from "./routes/v1/users/users";
import userSettingsRoutes from "./routes/v1/users/settings";
import liveRoutes from "./routes/v1/live/live";
import staffLiveRoutes from "./routes/v1/system/live/staffLive";
import walletRoutes from "./routes/v1/wallet/wallet";
import blocksRoutes from "./routes/v1/social/blocks";
import adsRoutes from "./routes/v1/ads/ads";
import staffPaymentsRoutes from "./routes/v1/system/payments/staffPayments";
import staffRewardsRoutes from "./routes/v1/system/rewards/staffRewards";
import staffAdsRoutes from "./routes/v1/system/ads/staffAds";
import staffWalletRoutes from "./routes/v1/system/wallet/staffWallet";
import staffModerationRoutes from "./routes/v1/system/moderation/staffModeration";
import staffUsersRoutes from "./routes/v1/system/users/staffUsers";
import staffManagementRoutes from "./routes/v1/system/staff/staffManagement";
import staffAuditRoutes from "./routes/v1/system/audit/staffAudit";
import staffSettingsRoutes from "./routes/v1/system/settings/staffSettings";
import staffOverviewRoutes from "./routes/v1/system/overview/staffOverview";
import staffGrowthRoutes from "./routes/v1/system/growth/staffGrowth";
import staffNotificationsRoutes from "./routes/v1/system/notifications/staffNotifications";
import studioRoutes from "./routes/v1/studio/studio";
import recommendationRoutes from "./routes/v1/recommendations/recommendations";
import mediaRoutes from "./routes/v1/media/media";
import achievementsRoutes from "./routes/v1/achievements/achievements";
import staffAchievementsRoutes from "./routes/v1/system/achievements/staffAchievements";
import staffContentRoutes from "./routes/v1/system/content/staffContent";
import consumerModerationRoutes from "./routes/v1/moderation/consumerModeration";
import staffWorkspaceRoutes from "./routes/v1/system/workspace/staffWorkspace";
import staffSubscriptionsRoutes from "./routes/v1/system/subscriptions/staffSubscriptions";
import staffMonetizationRoutes from "./routes/v1/system/monetization/staffMonetization";
import staffUploadsRoutes from "./routes/v1/system/uploads/staffUploads";
import supportRoutes from "./routes/v1/support/support";
import verificationRoutes from "./routes/v1/verification/verification";

export function createApp(): Express {
  const app = express();

  // Trust a single reverse proxy only in production; local development connects directly.
  app.set("trust proxy", process.env.NODE_ENV === "production" ? 1 : false);

  // Security & Headers
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));

  // CORS
  // FRONTEND_ORIGIN may hold one origin or a comma-separated list for local
  // development environments that expose the frontend on more than one host.
  // Leaving FRONTEND_ORIGIN unset (local/dev) falls back to reflecting
  // whatever origin the request came from, so localhost AND a LAN IP (e.g.
  // a phone on the same network, per the dynamic API URL resolution in the
  // frontend's api-client.ts) both keep working with zero config.
  const allowedOrigins = (process.env.FRONTEND_ORIGIN || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: (origin, callback) => {
        if (allowedOrigins.length === 0) return callback(null, true);
        if (!origin) return callback(null, true); // same-origin / server-to-server / curl
        if (allowedOrigins.includes(origin)) return callback(null, true);
        const localDevOrigin = /^(https?):\/\/(localhost|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2})(?::\d+)?$/i.test(origin);
        if (localDevOrigin) return callback(null, true);
        callback(new Error(`Origin ${origin} is not allowed by CORS`));
      },
      credentials: true,
    })
  );

  // Logging: never write bearer-like credentials from query strings to logs.
  // Authenticated media currently supports a short-term query-token fallback;
  // scrub sensitive values here to prevent access logs from persisting JWTs.
  morgan.token("safe-url", (req) => {
    // Morgan types this callback as Node IncomingMessage; req.url is part
    // of that type and, at this app-level middleware, contains the full path
    // and query string needed for redaction. Avoid Express-only originalUrl.
    const rawUrl = req.url || "/";
    return rawUrl.replace(
      /([?&](?:token|access_token|refresh_token|id_token|api_key|apikey|secret|password)=)[^&]*/gi,
      "$1[REDACTED]"
    );
  });

  if (process.env.NODE_ENV !== "test") {
    app.use(morgan(":method :safe-url :status :response-time ms - :res[content-length]"));
  }

  // Body Parsing
  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: true, limit: "10mb" }));

  // Rate Limiting
  const generalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 600, // realtime polling and feeds make many small requests
    keyGenerator: rateKey,
    message: { error: "Too many requests, please try again later." },
  });

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyGenerator: authKey,
    message: { error: "Too many authentication attempts, please try again later." },
  });

  app.use("/api/v1/", generalLimiter);
  app.use("/api/v1/auth/login", authLimiter);
  app.use("/api/v1/auth/register", authLimiter);
  app.use("/api/v1/system/auth/login", authLimiter);

  // Health check
  app.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "ok", service: "Gihanga Updates API", timestamp: new Date().toISOString() });
  });

  // Uploaded media (photos, videos, reels, avatars, stories, covers)
  app.use("/uploads", express.static(path.join(__dirname, "..", "uploads")));

  // API v1 Routes
  app.use("/api/v1/auth", consumerAuthRoutes);
  app.use("/api/v1/system/auth", staffAuthRoutes);
  app.use("/api/v1/uploads", uploadRoutes);
  app.use("/api/v1/uploads/payments", uploadPaymentsRoutes);
  app.use("/api/v1/posts", postsRoutes);
  app.use("/api/v1/follow", followRoutes);
  app.use("/api/v1/likes", likesRoutes);
  app.use("/api/v1/bookmarks", bookmarksRoutes);
  app.use("/api/v1/comments", commentsRoutes);
  app.use("/api/v1/stories", storiesRoutes);
  app.use("/api/v1/notifications", notificationsRoutes);
  app.use("/api/v1/search", searchRoutes);
  app.use("/api/v1/users", usersRoutes);
  app.use("/api/v1/users/settings", userSettingsRoutes);
  app.use("/api/v1/live", liveRoutes);
  app.use("/api/v1/system/live", staffLiveRoutes);
  app.use("/api/v1/wallet", walletRoutes);
  app.use("/api/v1/blocks", blocksRoutes);
  app.use("/api/v1/ads", adsRoutes);
  app.use("/api/v1/system/payments", staffPaymentsRoutes);
  app.use("/api/v1/system/rewards", staffRewardsRoutes);
  app.use("/api/v1/system/ads", staffAdsRoutes);
  app.use("/api/v1/system/wallet", staffWalletRoutes);
  app.use("/api/v1/system/moderation", staffModerationRoutes);
  app.use("/api/v1/system/users", staffUsersRoutes);
  app.use("/api/v1/system/staff", staffManagementRoutes);
  app.use("/api/v1/system/audit", staffAuditRoutes);
  app.use("/api/v1/system/settings", staffSettingsRoutes);
  app.use("/api/v1/system/overview", staffOverviewRoutes);
  app.use("/api/v1/system/growth", staffGrowthRoutes);
  app.use("/api/v1/system/notifications", staffNotificationsRoutes);
  app.use("/api/v1/studio", studioRoutes);
  app.use("/api/v1/recommendations", recommendationRoutes);
  app.use("/api/v1/media", mediaRoutes);
  app.use("/api/v1/achievements", achievementsRoutes);
  app.use("/api/v1/system/achievements", staffAchievementsRoutes);
  app.use("/api/v1/system/content", staffContentRoutes);
  app.use("/api/v1/moderation", consumerModerationRoutes);
  app.use("/api/v1/system/workspace", staffWorkspaceRoutes);
  app.use("/api/v1/system/story-subscriptions", staffSubscriptionsRoutes);
  app.use("/api/v1/system/monetization", staffMonetizationRoutes);
  app.use("/api/v1/system/uploads", staffUploadsRoutes);
  app.use("/api/v1/support", supportRoutes);
  app.use("/api/v1/verification", verificationRoutes);

  // 404 Handler
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "Endpoint not found" });
  });

  // Global Error Handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error("[Express Error Handler]:", err);
    res.status(500).json({ error: "Internal server error", message: err.message });
  });

  return app;
}

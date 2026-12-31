import { Router, Response } from "express";
import { Types } from "mongoose";
import { Story } from "../../../models/Story";
import { StoryFrame } from "../../../models/StoryFrame";
import { StorySubscription } from "../../../models/StorySubscription";
import { Follow } from "../../../models/Follow";
import { Notification } from "../../../models/Notification";
import { Wallet } from "../../../models/Wallet";
import { Transaction } from "../../../models/Transaction";
import { authenticateConsumer, AuthenticatedRequest } from "../../../middleware/rbac";
import { moderationActive } from "../../../middleware/upload";
import { assessStory } from "../../../services/moderation/contentModerationService";
import { cancelJobsForContent } from "../../../services/moderation/moderationQueue";
import { purgeStoryMedia } from "../../../lib/storySweeper";
import { deleteCloudinaryAsset, isCloudinaryConfigured } from "../../../lib/cloudinary";
import { recordPlatformActivity } from "../../../services/platformActivity";
import {
  getActiveSubscription,
  getStorySubscriptionPricing,
  subscriptionUnlocksTier,
  expireDueSubscriptions,
} from "../../../lib/storySubscriptions";
import { requestToPay, isMomoConfigured, getRequestToPayStatus, normalizePhone, getMomoProviderQuote, getMomoCallbackUrl } from "../../../lib/momo";
import { settleMomoTransaction } from "../../../lib/paymentSettlement";
import { debitWalletAtomic } from "../../../lib/wallet";
import { getPointsToCashRate } from "../../../lib/rewards";
import { notify } from "../../../lib/notify";
import { rateLimitHits } from "../../../lib/redis";
import crypto from "node:crypto";

const router = Router();
const AUTHOR_FIELDS = "name username avatarHue avatarUrl isCreator verified";
const STORY_LIFETIME_MS = 24 * 60 * 60 * 1000;

// ── Module 4: story frames ────────────────────────────────────────────────────

// GET /api/v1/stories/frames — frames available to the current user.
// Free frames are always listed; premium/premium-plus frames are listed with
// locked:true + the required tier so the UI can offer the subscription.
router.get("/frames", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  try {
    await expireDueSubscriptions();
    const [frames, subscription] = await Promise.all([
      StoryFrame.find({ enabled: true }).sort({ sortOrder: 1, createdAt: 1 }),
      getActiveSubscription(req.user!.userId),
    ]);
    const activeTier = (subscription?.tier ?? "free") as "free" | "premium" | "premium_plus";
    const pricing = await getStorySubscriptionPricing();

    return res.json({
      frames: frames.map((f) => ({
        frameId: f.frameId,
        name: f.name,
        tier: f.tier,
        color: f.color,
        colorTo: f.colorTo ?? null,
        style: f.style,
        description: f.description ?? null,
        locked: !subscriptionUnlocksTier(activeTier, f.tier),
      })),
      subscription: subscription
        ? {
            tier: subscription.tier,
            status: subscription.status,
            startedAt: subscription.startedAt,
            expiresAt: subscription.expiresAt,
            source: subscription.source,
          }
        : { tier: "free", status: "active", startedAt: null, expiresAt: null, source: "none" },
      pricing: {
        premium: pricing.premium,
        premium_plus: pricing.premium_plus,
        configured: Boolean(pricing.premium.priceRwf !== null && pricing.premium.days) || Boolean(pricing.premium_plus.priceRwf !== null && pricing.premium_plus.days),
      },
    });
  } catch {
    return res.status(500).json({ error: "Failed to load story frames" });
  }
});

// GET /api/v1/stories/subscriptions/me — current subscription state.
router.get("/subscriptions/me", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  try {
    await expireDueSubscriptions();
    const [subscription, history, pricing] = await Promise.all([
      getActiveSubscription(req.user!.userId),
      StorySubscription.find({ user: req.user!.userId }).sort({ createdAt: -1 }).limit(20).lean(),
      getStorySubscriptionPricing(),
    ]);
    return res.json({
      subscription: subscription
        ? {
            tier: subscription.tier,
            status: subscription.status,
            startedAt: subscription.startedAt,
            expiresAt: subscription.expiresAt,
            source: subscription.source,
          }
        : null,
      history: history.map((h) => ({ tier: h.tier, status: h.status, startedAt: h.startedAt, expiresAt: h.expiresAt, source: h.source })),
      pricing,
    });
  } catch {
    return res.status(500).json({ error: "Failed to load subscription" });
  }
});

// POST /api/v1/stories/subscriptions/quote — price/duration preview for a tier.
router.post("/subscriptions/quote", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tier = req.body?.tier;
    if (tier !== "premium" && tier !== "premium_plus") {
      return res.status(400).json({ error: "tier must be 'premium' or 'premium_plus'" });
    }
    const pricing = await getStorySubscriptionPricing();
    const tierPricing: { priceRwf: number | null; days: number | null } = tier === "premium" ? pricing.premium : pricing.premium_plus;
    if (tierPricing.priceRwf === null || tierPricing.days === null) {
      return res.status(503).json({ error: "Story subscriptions are not available yet — administrators have not configured pricing." });
    }
    return res.json({
      tier,
      priceRwf: tierPricing.priceRwf,
      days: tierPricing.days,
      breakdown: [
        { line: "Subscription", value: tier === "premium" ? "Premium" : "Premium Plus" },
        { line: "Duration", value: `${tierPricing.days} day${tierPricing.days !== 1 ? "s" : ""}` },
        { line: "Total", value: `${tierPricing.priceRwf.toLocaleString()} RWF` },
      ],
    });
  } catch {
    return res.status(500).json({ error: "Failed to calculate subscription quote" });
  }
});

// POST /api/v1/stories/subscriptions/initiate
//   { tier, method: "momo" | "points", phoneNumber?, idempotencyKey }
router.post("/subscriptions/initiate", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.userId;
  try {
    const { tier, method, phoneNumber, idempotencyKey } = req.body;
    if (tier !== "premium" && tier !== "premium_plus") {
      return res.status(400).json({ error: "tier must be 'premium' or 'premium_plus'" });
    }
    if (method !== "momo" && method !== "points") {
      return res.status(400).json({ error: "method must be 'momo' or 'points'" });
    }
    const key = typeof idempotencyKey === "string" && idempotencyKey.length >= 8 && idempotencyKey.length <= 128 && /^[A-Za-z0-9._:-]+$/.test(idempotencyKey) ? idempotencyKey : null;
    if (!key) return res.status(400).json({ error: "A valid Idempotency-Key is required for payment requests" });
    if (!(await rateLimitHits("stories:subscription", userId, 8, 3600))) {
      res.set("Retry-After", "3600");
      return res.status(429).json({ error: "Too many subscription attempts. Please try again later." });
    }

    const prior = await Transaction.findOne({ user: userId, kind: "story_subscription", idempotencyKey: key });
    if (prior) {
      return res.status(202).json({ transaction: prior, message: "This subscription payment already exists.", mode: prior.momoReferenceId ? "live" : "points" });
    }

    const pricing = await getStorySubscriptionPricing();
    const tierPricing: { priceRwf: number | null; days: number | null } = tier === "premium" ? pricing.premium : pricing.premium_plus;
    if (tierPricing.priceRwf === null || tierPricing.days === null || tierPricing.priceRwf <= 0) {
      return res.status(503).json({ error: "Story subscriptions are not available yet — administrators have not configured pricing." });
    }

    const wallet = await Wallet.findOne({ user: userId }).then((w) => w ?? Wallet.create({ user: userId }));
    if (wallet.frozen) return res.status(403).json({ error: "Your wallet is frozen — contact support" });

    const priceRwf = tierPricing.priceRwf;
    const days = tierPricing.days;

    // ── Points path: atomic debit, subscription activates immediately ────────
    if (method === "points") {
      const pointsPerRwf = await getPointsToCashRate();
      const pointsCost = priceRwf * pointsPerRwf;
      const debit = await debitWalletAtomic({
        userId,
        amount: pointsCost,
        kind: "story_subscription",
        label: `Story frames ${tier === "premium" ? "Premium" : "Premium Plus"} subscription (${days}d)`,
        toBalance: "kingdomPoints",
      });
      if (!debit.ok) {
        const reason = debit.reason === "insufficient" ? "Not enough Gihanga Points. You can buy points in the wallet." : debit.reason === "frozen" ? "Your wallet is frozen — contact support." : "Wallet not found";
        return res.status(402).json({ error: reason, requiredPoints: pointsCost });
      }
      const tx = await Transaction.create({
        wallet: wallet._id,
        user: userId,
        kind: "story_subscription",
        amount: priceRwf,
        currency: "RWF",
        label: `Story frames ${tier} subscription (${days}d)`,
        status: "completed",
        settledAt: new Date(),
        metadata: { tier, days, paidWith: "points", pointsDebited: pointsCost, priceRwf },
        idempotencyKey: key,
      });
      const now = new Date();
      const subscription = await StorySubscription.create({
        user: userId,
        tier,
        status: "active",
        source: "purchase",
        startedAt: now,
        expiresAt: new Date(now.getTime() + days * 86_400_000),
        priceRwf,
        currency: "RWF",
        transaction: tx._id,
      });
      await notify({ recipient: userId, kind: "payment", text: `Your ${tier === "premium" ? "Premium" : "Premium Plus"} story frames subscription is active until ${subscription.expiresAt.toISOString().slice(0, 10)}.` });
      return res.status(201).json({ transaction: tx, subscription, paid: true, mode: "points" });
    }

    // ── MTN MoMo path: pending until provider-verified settlement ────────────
    if (!isMomoConfigured("collection")) {
      return res.status(503).json({ error: "Mobile Money is not configured. Use Gihanga Points to subscribe." });
    }
    const normalizedPhone = (() => {
      try { return normalizePhone(phoneNumber); } catch { return null; }
    })();
    if (!normalizedPhone) return res.status(400).json({ error: "Enter a valid Rwanda MTN phone number" });

    let providerQuote: ReturnType<typeof getMomoProviderQuote>;
    let providerReferenceId: string;
    let providerCallbackUrl: string | undefined;
    try {
      providerQuote = getMomoProviderQuote(priceRwf);
      providerReferenceId = crypto.randomUUID();
      providerCallbackUrl = getMomoCallbackUrl(providerReferenceId);
    } catch (quoteError) {
      return res.status(503).json({ error: quoteError instanceof Error ? quoteError.message : "MTN currency/callback configuration is incomplete" });
    }

    let tx: InstanceType<typeof Transaction>;
    try {
      tx = await Transaction.create({
        wallet: wallet._id,
        user: userId,
        kind: "story_subscription",
        amount: priceRwf,
        currency: "RWF",
        label: `Story frames ${tier} subscription (${days}d)`,
        status: "pending",
        provider: "MTN_MOMO",
        momoReferenceId: providerReferenceId,
        momoStatus: "PENDING",
        customerPhone: normalizedPhone,
        metadata: { tier, days, paidWith: "momo", priceRwf, momoProviderAmount: providerQuote.amount, momoProviderCurrency: providerQuote.currency },
        idempotencyKey: key,
      });
    } catch (error) {
      if ((error as { code?: number })?.code === 11000) {
        const existing = await Transaction.findOne({ user: userId, kind: "story_subscription", idempotencyKey: key });
        if (existing) return res.status(202).json({ transaction: existing, message: "This subscription payment already exists.", mode: "live" });
      }
      throw error;
    }

    try {
      await requestToPay({
        amount: priceRwf,
        phone: normalizedPhone,
        externalId: String(tx._id),
        payerMessage: "Gihanga Updates story frames subscription",
        referenceId: providerReferenceId,
        callbackUrl: providerCallbackUrl,
      });
      return res.status(202).json({ transaction: tx, paid: false, message: "Check your phone to approve the payment request.", mode: "live" });
    } catch (momoError) {
      const message = momoError instanceof Error ? momoError.message : "MTN request failed";
      const status = (momoError as { statusCode?: number })?.statusCode ?? 0;
      if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
        await settleMomoTransaction(String(tx._id), "FAILED", message);
        return res.status(502).json({ error: message, transaction: await Transaction.findById(tx._id) });
      }
      tx.momoStatus = "SUBMISSION_UNKNOWN";
      tx.momoReason = message;
      await tx.save();
      return res.status(202).json({ transaction: tx, paid: false, message: "MTN submission is being verified. Check the payment status shortly.", mode: "live" });
    }
  } catch (error: unknown) {
    console.error("[Stories] subscription initiate failed:", error instanceof Error ? error.message : error);
    return res.status(500).json({ error: "Subscription payment request failed" });
  }
});

// GET /api/v1/stories/subscriptions/status/:transactionId — owner polling.
// When the provider confirms SUCCESSFUL the subscription is activated here
// (idempotently: only once per transaction via metadata.subscriptionActivated).
router.get("/subscriptions/status/:transactionId", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tx = await Transaction.findOne({ _id: req.params.transactionId, user: req.user!.userId, kind: "story_subscription" });
    if (!tx) return res.status(404).json({ error: "Payment not found" });

    if (tx.status === "pending" && tx.momoReferenceId) {
      const provider = await getRequestToPayStatus(tx.momoReferenceId);
      if (provider.status === "SUCCESSFUL" || provider.status === "FAILED") {
        await settleMomoTransaction(String(tx._id), provider.status, provider.reason);
      }
    }

    const fresh = await Transaction.findById(tx._id).select("-customerPhone");
    let subscription = null as null | Record<string, unknown> | { [key: string]: unknown };

    if (fresh?.status === "completed") {
      const meta = (fresh.metadata ?? {}) as Record<string, unknown>;
      const tier = meta.tier === "premium" || meta.tier === "premium_plus" ? meta.tier : null;
      const days = Number(meta.days) || 0;
      if (tier && days > 0) {
        const existing = await StorySubscription.findOne({ transaction: fresh._id });
        if (existing) {
          subscription = existing.toObject() as unknown as Record<string, unknown>;
        } else {
          const now = new Date();
          const created = await StorySubscription.create({
            user: fresh.user,
            tier,
            status: "active",
            source: "purchase",
            startedAt: now,
            expiresAt: new Date(now.getTime() + days * 86_400_000),
            priceRwf: Number(fresh.amount) || 0,
            currency: "RWF",
            transaction: fresh._id,
          });
          await notify({ recipient: String(fresh.user), kind: "payment", text: "Your story frames subscription is active." }).catch(() => {});
          subscription = created.toObject() as unknown as Record<string, unknown>;
        }
      }
    }

    return res.json({ transaction: fresh, paid: fresh?.status === "completed", subscription });
  } catch {
    return res.status(500).json({ error: "Failed to verify subscription payment status" });
  }
});

// POST /api/v1/stories — create (auto-expires 24h from now)
//
// CONTENT SAFETY: stories are created with moderation.status "processing"
// and are invisible in the story tray until APPROVED. Video stories go
// through the async frame-sampling queue; image + caption checks run inline.
// Module 4: `frameId` must reference an enabled frame whose tier the user is
// entitled to — validated HERE on the backend, never in the frontend.
router.post("/", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { mediaUrl, mediaKey, mediaType, caption, duration, frameId } = req.body;
    if (!mediaUrl) return res.status(400).json({ error: "mediaUrl is required" });

    // ── Module 4: server-side frame entitlement check ─────────────────────────
    let frameSnapshot: { name: string; tier: "free" | "premium" | "premium_plus"; color?: string; colorTo?: string; style?: string } | undefined;
    if (frameId) {
      const frame = await StoryFrame.findOne({ frameId: String(frameId).toLowerCase(), enabled: true });
      if (!frame) {
        return res.status(400).json({ error: "Unknown story frame" });
      }
      if (frame.tier !== "free") {
        const subscription = await getActiveSubscription(req.user!.userId);
        const activeTier = subscription?.tier ?? "free";
        if (!subscriptionUnlocksTier(activeTier, frame.tier)) {
          return res.status(403).json({
            error: `This frame requires a ${frame.tier === "premium" ? "Premium" : "Premium Plus"} story subscription.`,
            frameId: frame.frameId,
            requiredTier: frame.tier,
            currentTier: activeTier,
          });
        }
      }
      frameSnapshot = { name: frame.name, tier: frame.tier, color: frame.color, colorTo: frame.colorTo, style: frame.style };
    }

    const story = await Story.create({
      author: req.user!.userId,
      mediaUrl,
      mediaKey,
      mediaType: mediaType === "video" ? "video" : "image",
      caption: caption?.trim(),
      duration: duration || 4200,
      ...(frameSnapshot ? { frameId: String(frameId).toLowerCase(), frameSnapshot } : {}),
      expiresAt: new Date(Date.now() + STORY_LIFETIME_MS),
      moderation: moderationActive() ? { status: "processing", updatedAt: new Date() } : undefined,
    });

    void recordPlatformActivity({ type: "content.story.submitted", category: "content", summary: "A story was submitted for publishing", actor: req.user!.userId, actorRole: "user", targetUser: req.user!.userId, targetId: String(story._id), visibility: "all_staff", requiredAnyPermissions: ["content.view", "moderation.content.view"], metadata: { mediaType: story.mediaType } });

    if (!moderationActive()) {
      const populated = await story.populate("author", AUTHOR_FIELDS);
      return res.status(201).json({ story: populated });
    }

    const result = await assessStory({
      storyId: String(story._id),
      authorId: req.user!.userId,
      caption: story.caption,
      mediaUrl: story.mediaUrl,
      mediaKey: story.mediaKey ? String(story.mediaKey) : undefined,
      isVideo: story.mediaType === "video",
    }).catch((err) => {
      console.error("[Moderation] assessStory failed:", err instanceof Error ? err.message : err);
      return null;
    });

    const fresh = await Story.findById(story._id).populate("author", AUTHOR_FIELDS);
    const responseStory = fresh ?? story;
    const moderationStatus = result
      ? result.decision === "APPROVED"
        ? "approved"
        : result.decision === "REJECTED"
          ? "rejected"
          : result.decision === "PENDING_REVIEW"
            ? "pending_review"
            : result.decision === "FAILED"
              ? "failed"
              : "processing"
      : "processing";

    return res.status(result?.decision === "REJECTED" ? 422 : 201).json({
      story: responseStory,
      moderation: {
        status: moderationStatus,
        userMessage: result?.userMessage,
      },
      ...(result?.decision === "PROCESSING" ? { processing: true } : {}),
    });
  } catch (error: any) {
    return res.status(500).json({ error: "Failed to create story", details: error.message });
  }
});

// GET /api/v1/stories — active stories from you + people you follow, grouped by author
// Only APPROVED (or legacy) stories are listed; the author's own pending
// stories are included so they can see the "Checking…" state.
router.get("/", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const following = await Follow.find({ follower: req.user!.userId }).select("following").lean();
    const authorIds = [...following.map((f) => f.following), new Types.ObjectId(req.user!.userId)];

    const query: any = { author: { $in: authorIds }, expiresAt: { $gt: new Date() } };
    if (moderationActive()) {
      // Own stories: any state; others': approved or legacy only.
      query.$or = [
        { author: new Types.ObjectId(req.user!.userId) },
        { "moderation.status": "approved" },
        { moderation: { $exists: false } },
      ];
    }

    const stories = await Story.find(query)
      .sort({ createdAt: 1 })
      .populate("author", AUTHOR_FIELDS);

    const grouped = new Map<string, { author: any; items: any[]; seen: boolean }>();
    for (const story of stories) {
      const isOwn = String(story.author._id) === req.user!.userId;
      const st = (story as any).moderation?.status ?? "approved";
      if (!isOwn && st !== "approved") continue; // defence in depth
      const key = String(story.author._id);
      if (!grouped.has(key)) grouped.set(key, { author: story.author, items: [], seen: true });
      const group = grouped.get(key)!;
      const viewedByMe = story.viewers.some((v) => String(v.user) === req.user!.userId);
      group.items.push({ ...story.toObject(), viewedByMe });
      if (!viewedByMe) group.seen = false;
    }

    return res.json({ stories: Array.from(grouped.values()) });
  } catch (error: any) {
    return res.status(500).json({ error: "Failed to load stories", details: error.message });
  }
});

// POST /api/v1/stories/:id/reply — comment on a story & notify the author
// Own-story comments are allowed (they are just not self-notified).
router.post("/:id/reply", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { message } = req.body;
    if (!message || !message.trim()) {
      return res.status(400).json({ error: "Reply message is required" });
    }

    // Replies are user-generated text too — moderated before delivery.
    if (moderationActive()) {
      const { moderateText } = await import("../../../services/moderation/contentModerationService");
      const result = await moderateText({ text: message, surface: "story_reply" }).catch(() => null);
      if (result?.decision === "REJECTED") {
        return res.status(422).json({ error: result.userMessage || "This reply could not be sent." });
      }
    }

    const story = await Story.findById(req.params.id).populate("author", "name username");
    if (!story) return res.status(404).json({ error: "Story not found" });

    const authorId = String(story.author._id || story.author);
    const isOwnStory = authorId === req.user!.userId;

    // Create Notification for the story author (skip self-notifications).
    if (!isOwnStory) {
      await Notification.create({
        recipient: story.author._id || story.author,
        actor: req.user!.userId,
        kind: "story_reply",
        text: `replied to your decision: "${message.trim().slice(0, 80)}"`,
        relatedPost: story._id as any,
      });
    }

    return res.status(201).json({ success: true, message: "Reply sent successfully!" });
  } catch (error: any) {
    return res.status(500).json({ error: "Failed to send story reply", details: error.message });
  }
});

// GET /api/v1/stories/:id/replies — comment thread for a story.
// Replies are stored as story_reply notifications tied to the story id
// (relatedPost), so the thread is readable by anyone who can see the story.
router.get("/:id/replies", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const story = await Story.findById(req.params.id).select("_id author");
    if (!story) return res.status(404).json({ error: "Story not found" });

    const { Notification } = await import("../../../models/Notification");
    const replies = await Notification.find({ kind: "story_reply", relatedPost: story._id })
      .sort({ createdAt: 1 })
      .limit(200)
      .populate("actor", AUTHOR_FIELDS)
      .lean();

    return res.json({
      replies: replies.map((r: any) => ({
        _id: String(r._id),
        text: r.text,
        createdAt: r.createdAt,
        user: r.actor
          ? {
              _id: String(r.actor._id ?? r.actor),
              name: r.actor.name,
              username: r.actor.username,
              avatarHue: r.actor.avatarHue,
              avatarUrl: r.actor.avatarUrl,
              verified: r.actor.verified,
              isCreator: r.actor.isCreator,
            }
          : null,
      })),
    });
  } catch (error: any) {
    return res.status(500).json({ error: "Failed to load story replies", details: error.message });
  }
});

// POST /api/v1/stories/:id/view — mark viewed by the current user
router.post("/:id/view", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const story = await Story.findById(req.params.id);
    if (!story) return res.status(404).json({ error: "Story not found" });

    const alreadyViewed = story.viewers.some((v) => String(v.user) === req.user!.userId);
    if (!alreadyViewed) {
      story.viewers.push({ user: req.user!.userId as any, viewedAt: new Date() });
      story.viewCount += 1;
      await story.save();
    }

    return res.status(204).end();
  } catch (error: any) {
    return res.status(500).json({ error: "Failed to mark story viewed", details: error.message });
  }
});

// GET /api/v1/stories/:id/viewers — who has seen this story (author only)
router.get("/:id/viewers", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const story = await Story.findById(req.params.id).populate("viewers.user", AUTHOR_FIELDS);
    if (!story) return res.status(404).json({ error: "Story not found" });
    if (String(story.author) !== req.user!.userId) {
      return res.status(403).json({ error: "Only the author can see who viewed this story" });
    }
    return res.json({ viewers: story.viewers });
  } catch (error: any) {
    return res.status(500).json({ error: "Failed to load viewers", details: error.message });
  }
});

// DELETE /api/v1/stories/:id — author only. Also purges the story's
// Cloudinary-hosted media + Media docs so deleted stories leave nothing behind.
router.delete("/:id", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const story = await Story.findById(req.params.id);
    if (!story) return res.status(404).json({ error: "Story not found" });
    if (String(story.author) !== req.user!.userId) {
      return res.status(403).json({ error: "You can only delete your own stories" });
    }
    await cancelJobsForContent("story", String(story._id)).catch(() => undefined);
    await purgeStoryMedia(
      story.mediaKey ? String(story.mediaKey) : undefined,
      story.mediaUrl,
      story.mediaType === "video" ? "video" : "image",
    ).catch(() => undefined);
    if (story.mediaKey && story.mediaKey.startsWith("gihanga/") && isCloudinaryConfigured) {
      await deleteCloudinaryAsset(story.mediaKey, story.mediaType === "video" ? "video" : "image").catch(
        () => undefined,
      );
    }
    await Story.deleteOne({ _id: story._id });
    return res.status(204).end();
  } catch (error: any) {
    return res.status(500).json({ error: "Failed to delete story", details: error.message });
  }
});

export default router;

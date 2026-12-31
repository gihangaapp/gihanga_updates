import { Router, Request, Response } from "express";
import crypto from "node:crypto";
import { Types } from "mongoose";
import { authenticateConsumer, AuthenticatedRequest } from "../../../middleware/rbac";
import { Transaction } from "../../../models/Transaction";
import { Media, type IMedia } from "../../../models/Media";
import { User } from "../../../models/User";
import { Wallet } from "../../../models/Wallet";
import {
  getUploadPricingConfig,
  evaluateUploadRequirement,
  isMonetized,
  type UploadRequirement,
} from "../../../lib/uploadPricing";
import {
  requestToPay,
  isMomoConfigured,
  getRequestToPayStatus,
  normalizePhone,
  getMomoProviderQuote,
  getMomoCallbackUrl,
} from "../../../lib/momo";
import { settleMomoTransaction } from "../../../lib/paymentSettlement";
import { debitWalletAtomic } from "../../../lib/wallet";
import { getPointsToCashRate } from "../../../lib/rewards";
import { notify } from "../../../lib/notify";
import { notifyStaff } from "../../../lib/staffNotify";
import { rateLimitHits } from "../../../lib/redis";

const router = Router();

/**
 * Module 3 — payment flow for videos longer than the admin-configured free
 * duration (non-monetized accounts).
 *
 * SECURITY RULES:
 *  - The duration is the one measured server-side from the stored Media doc
 *    (see mediaService + videoDuration). Client-supplied durations are never
 *    used.
 *  - The price is ALWAYS recalculated here from the live admin configuration.
 *  - A client claim of payment success is never trusted: publication unlocks
 *    only when a Transaction row for this media is "completed" — either set
 *    by the MTN-verified settlement path (callbacks / status polling /
 *    reconciliation) or by an atomic wallet debit for points.
 *  - An already-completed payment for the same media is reusable (no double
 *    charge); a second payment is refused while one is pending.
 */

function isValidIdempotencyKey(value: string | undefined): boolean {
  return Boolean(value && value.length >= 8 && value.length <= 128 && /^[A-Za-z0-9._:-]+$/.test(value));
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean((error as { code?: number })?.code === 11000);
}

/** Locates the platform Media doc for a video upload (own content only). */
async function findOwnVideoMedia(mediaId: unknown, userId: string): Promise<IMedia | null> {
  const id = typeof mediaId === "string" && Types.ObjectId.isValid(mediaId) ? mediaId : "";
  if (!id) return null;
  const doc = await Media.findOne({ _id: id, type: "video" });
  if (!doc) return null;
  if (doc.ownerId && String(doc.ownerId) !== userId) return null;
  return doc;
}

/** True when a verified payment exists for this media + user. */
export async function hasCompletedUploadPayment(userId: string, mediaId: string): Promise<boolean> {
  const tx = await Transaction.findOne({
    user: new Types.ObjectId(userId),
    kind: "upload_payment",
    "metadata.mediaId": mediaId,
    status: "completed",
  })
    .select("_id")
    .lean();
  return Boolean(tx);
}

function serializeRequirement(requirement: UploadRequirement) {
  if (requirement.required && requirement.reason === "exceeds-free-limit") {
    return {
      required: true,
      reason: requirement.reason,
      freeSeconds: requirement.freeSeconds,
      durationSeconds: requirement.durationSeconds,
      pricingConfigured: requirement.pricingConfigured,
      quote: requirement.quote,
    };
  }
  if (requirement.reason === "unmeasurable-duration") {
    return {
      required: true,
      reason: requirement.reason,
      freeSeconds: requirement.freeSeconds,
      durationSeconds: null,
      pricingConfigured: false,
      quote: null,
    };
  }
  if (requirement.reason === "exceeds-max-duration") {
    return { required: false, reason: requirement.reason, maxVideoSeconds: requirement.maxVideoSeconds, durationSeconds: requirement.durationSeconds };
  }
  return { required: false, reason: requirement.reason };
}

// GET /api/v1/uploads/payments/config — the rules the user is held to.
router.get("/config", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = await User.findById(req.user!.userId).select("monetization");
    const config = await getUploadPricingConfig();
    const pricingConfigured = config.rules.some((r) => r.flatRwf > 0 || r.perExtraMinuteRwf > 0);
    return res.json({
      enabled: config.enabled,
      freeSeconds: config.freeSeconds,
      monetizedFreeSeconds: config.monetizedFreeSeconds,
      maxVideoSeconds: config.maxVideoSeconds,
      pricingConfigured,
      isMonetized: isMonetized(user),
    });
  } catch {
    return res.status(500).json({ error: "Failed to load upload pricing configuration" });
  }
});

// GET /api/v1/uploads/payments/quote/:mediaId — price for one uploaded video.
router.get("/quote/:mediaId", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = await User.findById(req.user!.userId).select("monetization");
    if (!user) return res.status(401).json({ error: "Authentication required" });
    const media = await findOwnVideoMedia(req.params.mediaId, req.user!.userId);
    if (!media) return res.status(404).json({ error: "Uploaded video not found" });

    const config = await getUploadPricingConfig();
    const requirement = evaluateUploadRequirement({
      durationSeconds: media.duration ?? null,
      monetized: isMonetized(user),
      config,
    });
    const alreadyPaid = await hasCompletedUploadPayment(req.user!.userId, String(media._id));
    return res.json({ mediaId: String(media._id), durationSeconds: media.duration ?? null, ...serializeRequirement(requirement), alreadyPaid });
  } catch {
    return res.status(500).json({ error: "Failed to calculate upload quote" });
  }
});

// POST /api/v1/uploads/payments/initiate
//   { mediaId, method: "momo" | "points", phoneNumber?, idempotencyKey }
router.post("/initiate", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.userId;
  try {
    const { mediaId, method, phoneNumber, idempotencyKey } = req.body;

    if (method !== "momo" && method !== "points") {
      return res.status(400).json({ error: "method must be 'momo' or 'points'" });
    }
    if (!isValidIdempotencyKey(typeof idempotencyKey === "string" ? idempotencyKey : undefined)) {
      return res.status(400).json({ error: "A valid Idempotency-Key is required for payment requests" });
    }
    if (!(await rateLimitHits("uploads:payment", userId, 8, 3600))) {
      res.set("Retry-After", "3600");
      return res.status(429).json({ error: "Too many payment attempts. Please try again later." });
    }

    // Idempotency: return the existing transaction for the same key.
    const prior = await Transaction.findOne({ user: userId, kind: "upload_payment", idempotencyKey });
    if (prior) {
      return res.status(202).json({ transaction: prior, message: "This payment request already exists.", mode: prior.momoReferenceId ? "live" : "points" });
    }

    const user = await User.findById(userId).select("monetization");
    if (!user) return res.status(401).json({ error: "Authentication required" });
    const media = await findOwnVideoMedia(mediaId, userId);
    if (!media) return res.status(404).json({ error: "Uploaded video not found" });

    const config = await getUploadPricingConfig();
    const requirement = evaluateUploadRequirement({ durationSeconds: media.duration ?? null, monetized: isMonetized(user), config });

    if (!requirement.required) {
      return res.status(200).json({ paymentRequired: false, ...serializeRequirement(requirement), message: "This video does not require payment." });
    }
    if (requirement.reason === "unmeasurable-duration") {
      return res.status(422).json({ error: "The video duration could not be verified, so it cannot be published.", reason: "unmeasurable-duration" });
    }
    if (await hasCompletedUploadPayment(userId, String(media._id))) {
      return res.status(200).json({ paymentRequired: false, alreadyPaid: true, message: "This video has already been paid for." });
    }

    const quote = requirement.quote!;
    if (!requirement.pricingConfigured || quote.priceRwf <= 0) {
      return res.status(503).json({
        error: "Upload pricing has not been configured by the administrators yet. Please contact support or try again later.",
        reason: "pricing-not-configured",
      });
    }

    // ── Points payment: atomic wallet debit, completes immediately ──────────
    if (method === "points") {
      const wallet = await Wallet.findOne({ user: userId });
      if (!wallet) return res.status(404).json({ error: "Wallet not found" });
      const pointsPerRwf = await getPointsToCashRate(); // existing platform rate (default 100)
      const pointsCost = quote.priceRwf * pointsPerRwf;
      const debit = await debitWalletAtomic({
        userId,
        amount: pointsCost,
        kind: "upload_payment",
        label: `Video upload payment (${Math.floor((media.duration ?? 0) / 60)} min video)`,
        toBalance: "kingdomPoints",
      });
      if (!debit.ok) {
        const reason = debit.reason === "insufficient" ? "Not enough Gihanga Points for this upload. You can buy points in the wallet." : debit.reason === "frozen" ? "Your wallet is frozen — contact support." : "Wallet not found";
        return res.status(402).json({ error: reason, requiredPoints: pointsCost });
      }
      const tx = await Transaction.create({
        wallet: wallet._id,
        user: userId,
        kind: "upload_payment",
        amount: quote.priceRwf,
        currency: "RWF",
        label: `Video upload payment (${Math.floor((media.duration ?? 0) / 60)} min video)`,
        status: "completed",
        settledAt: new Date(),
        metadata: {
          mediaId: String(media._id),
          paidWith: "points",
          pointsDebited: pointsCost,
          durationSeconds: media.duration ?? null,
          freeSeconds: requirement.freeSeconds,
          priceRwf: quote.priceRwf,
        },
        idempotencyKey,
      });
      await notify({ recipient: userId, kind: "payment", text: `Your ${quote.priceRwf.toLocaleString()} RWF upload payment was completed — the video can now be published.` });
      return res.status(201).json({ transaction: tx, paid: true, mode: "points" });
    }

    // ── MTN MoMo collection: same requestToPay pipeline as wallet deposits ──
    if (!isMomoConfigured("collection")) {
      return res.status(503).json({ error: "Mobile Money is not configured. Use Gihanga Points to pay for this upload." });
    }
    const normalizedPhone = (() => {
      try { return normalizePhone(phoneNumber); } catch { return null; }
    })();
    if (!normalizedPhone) return res.status(400).json({ error: "Enter a valid Rwanda MTN phone number" });

    const wallet = await Wallet.findOne({ user: userId }).then((w) => w ?? Wallet.create({ user: userId }));
    if (wallet.frozen) return res.status(403).json({ error: "Your wallet is frozen — contact support" });

    let providerQuote: ReturnType<typeof getMomoProviderQuote>;
    let providerReferenceId: string;
    let providerCallbackUrl: string | undefined;
    try {
      providerQuote = getMomoProviderQuote(quote.priceRwf);
      providerReferenceId = crypto.randomUUID();
      providerCallbackUrl = getMomoCallbackUrl(providerReferenceId);
    } catch (quoteError: unknown) {
      return res.status(503).json({ error: quoteError instanceof Error ? quoteError.message : "MTN currency/callback configuration is incomplete" });
    }

    let tx: InstanceType<typeof Transaction>;
    try {
      tx = await Transaction.create({
        wallet: wallet._id,
        user: userId,
        kind: "upload_payment",
        amount: quote.priceRwf,
        currency: "RWF",
        label: `Video upload payment (${Math.floor((media.duration ?? 0) / 60)} min video)`,
        status: "pending",
        provider: "MTN_MOMO",
        momoReferenceId: providerReferenceId,
        momoStatus: "PENDING",
        customerPhone: normalizedPhone,
        metadata: {
          mediaId: String(media._id),
          paidWith: "momo",
          durationSeconds: media.duration ?? null,
          freeSeconds: requirement.freeSeconds,
          priceRwf: quote.priceRwf,
          ...(providerQuote.sandboxRwfPerEur ? { sandboxRwfPerEur: providerQuote.sandboxRwfPerEur } : {}),
          momoProviderAmount: providerQuote.amount,
          momoProviderCurrency: providerQuote.currency,
        },
        idempotencyKey,
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        const existing = await Transaction.findOne({ user: userId, kind: "upload_payment", idempotencyKey });
        if (existing) return res.status(202).json({ transaction: existing, message: "This payment request already exists.", mode: "live" });
      }
      throw error;
    }

    void notifyStaff("payments", `New upload payment request: ${quote.priceRwf.toLocaleString()} RWF for a ${Math.floor((media.duration ?? 0) / 60)} min video`, { transactionId: String(tx._id) }).catch(() => {});

    try {
      await requestToPay({
        amount: quote.priceRwf,
        phone: normalizedPhone,
        externalId: String(tx._id),
        payerMessage: "Gihanga Updates video upload payment",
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
      return res.status(202).json({
        transaction: tx,
        paid: false,
        message: "MTN submission is being verified. Check the payment status shortly.",
        mode: "live",
      });
    }
  } catch (error: unknown) {
    console.error("[UploadPayments] initiate failed:", error instanceof Error ? error.message : error);
    return res.status(500).json({ error: "Upload payment request failed" });
  }
});

// GET /api/v1/uploads/payments/status/:transactionId — owner-only polling.
router.get("/status/:transactionId", authenticateConsumer, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tx = await Transaction.findOne({ _id: req.params.transactionId, user: req.user!.userId, kind: "upload_payment" });
    if (!tx) return res.status(404).json({ error: "Payment not found" });

    if (tx.status === "pending" && tx.momoReferenceId) {
      const provider = await getRequestToPayStatus(tx.momoReferenceId);
      if (provider.status === "SUCCESSFUL" || provider.status === "FAILED") {
        await settleMomoTransaction(String(tx._id), provider.status, provider.reason);
      }
    }

    const fresh = await Transaction.findById(tx._id).select("-customerPhone");
    const mediaId = fresh?.metadata && typeof fresh.metadata === "object" && "mediaId" in fresh.metadata ? String((fresh.metadata as Record<string, unknown>).mediaId) : undefined;
    return res.json({ transaction: fresh, paid: fresh?.status === "completed", mediaId });
  } catch {
    return res.status(500).json({ error: "Failed to verify payment status" });
  }
});

export default router;

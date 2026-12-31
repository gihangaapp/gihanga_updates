import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";

/**
 * Module 3 — video upload duration pricing (client side).
 *
 * The client NEVER decides the price: quotes come from the backend, which
 * re-measures the video duration from the stored file. If a post is rejected
 * with HTTP 402, `uploadPayment` carries everything needed to run the
 * payment flow (mediaId, freeSeconds, quote breakdown).
 */

export interface UploadPriceQuote {
  priceRwf: number;
  rule: { upToSeconds: number | null; flatRwf: number; perExtraMinuteRwf: number } | null;
  extraMinutes: number;
  breakdown: { line: string; value: string }[];
}

export interface UploadPaymentRequirement {
  required: boolean;
  reason: "exceeds-free-limit" | "within-free-limit" | "monetized-unlimited" | "pricing-disabled" | "unmeasurable-duration" | "exceeds-max-duration";
  mediaId?: string;
  freeSeconds?: number;
  durationSeconds?: number | null;
  pricingConfigured?: boolean;
  quote?: UploadPriceQuote | null;
}

export interface UploadPaymentsConfig {
  enabled: boolean;
  freeSeconds: number;
  monetizedFreeSeconds: number;
  maxVideoSeconds: number | null;
  pricingConfigured: boolean;
  isMonetized: boolean;
}

export interface UploadPaymentTransaction {
  _id: string;
  kind: string;
  amount: number;
  currency: string;
  status: string;
  momoStatus?: string;
  metadata?: Record<string, unknown>;
}

/** The current admin-configured rules (for "free up to X min" messaging). */
export function useUploadPaymentsConfig() {
  return useQuery({
    queryKey: ["uploads", "payments", "config"],
    queryFn: () => api.get<UploadPaymentsConfig>("/uploads/payments/config"),
    staleTime: 60_000,
  });
}

/** Server quote for one uploaded video (mediaId = upload response `mediaId`). */
export function useUploadQuote(mediaId: string | null | undefined) {
  return useQuery({
    queryKey: ["uploads", "payments", "quote", mediaId],
    queryFn: () =>
      api.get<UploadPaymentRequirement & { mediaId: string; alreadyPaid?: boolean }>(
        `/uploads/payments/quote/${mediaId}`,
      ),
    enabled: Boolean(mediaId),
    staleTime: 10_000,
  });
}

export interface InitiatePaymentInput {
  mediaId: string;
  method: "momo" | "points";
  phoneNumber?: string | undefined;
  idempotencyKey: string;
}

/** Starts a payment: MoMo collection (202 pending) or instant points debit. */
export function useInitiateUploadPayment() {
  return useMutation({
    mutationFn: (input: InitiatePaymentInput) =>
      api.post<{ transaction?: UploadPaymentTransaction; paid?: boolean; mode?: string; message?: string; error?: string; paymentRequired?: boolean }>(
        "/uploads/payments/initiate",
        input,
      ),
  });
}

/** Polls a payment's backend-verified status until it completes or fails. */
export function pollUploadPaymentStatus(
  transactionId: string,
  onSettled: (paid: boolean) => void,
  attempt = 0,
): void {
  const MAX_ATTEMPTS = 120; // ~2 minutes at 1s
  if (attempt > MAX_ATTEMPTS) {
    onSettled(false);
    return;
  }
  api
    .get<{ paid: boolean; transaction: UploadPaymentTransaction | null }>(
      `/uploads/payments/status/${transactionId}`,
    )
    .then((res) => {
      if (res.paid) {
        onSettled(true);
        return;
      }
      const status = res.transaction?.status;
      if (status === "failed" || status === "cancelled" || status === "expired") {
        onSettled(false);
        return;
      }
      window.setTimeout(() => pollUploadPaymentStatus(transactionId, onSettled, attempt + 1), 1_000);
    })
    .catch(() => {
      window.setTimeout(() => pollUploadPaymentStatus(transactionId, onSettled, attempt + 1), 2_000);
    });
}

export function pollSubscriptionPaymentStatus(
  transactionId: string,
  onSettled: (paid: boolean) => void,
  attempt = 0,
): void {
  const MAX_ATTEMPTS = 120;
  if (attempt > MAX_ATTEMPTS) {
    onSettled(false);
    return;
  }
  api
    .get<{ paid: boolean }>(`/stories/subscriptions/status/${transactionId}`)
    .then((res) => {
      if (res.paid) {
        onSettled(true);
        return;
      }
      window.setTimeout(() => pollSubscriptionPaymentStatus(transactionId, onSettled, attempt + 1), 1_000);
    })
    .catch(() => {
      window.setTimeout(() => pollSubscriptionPaymentStatus(transactionId, onSettled, attempt + 1), 2_000);
    });
}

export function formatFreeLimit(seconds: number | undefined | null): string {
  if (!seconds || seconds <= 0) return "no limit";
  const minutes = Math.floor(seconds / 60);
  return `${minutes} min`;
}

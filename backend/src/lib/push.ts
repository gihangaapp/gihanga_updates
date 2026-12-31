/**
 * push.ts — Module 7F: Web Push notifications.
 *
 * Integration rules:
 *  - Uses the standard Web Push protocol via `web-push` with VAPID keys from
 *    environment variables (never hardcoded). When the keys are not
 *    configured the whole subsystem is INERT: subscribe still stores the
 *    subscription, but nothing is sent and nothing claims success.
 *  - Payloads carry ONLY the minimal, non-sensitive summary already shown
 *    in-app (kind + text). No tokens, no private message bodies, no payment
 *    data — the service-worker cache never holds user-private content.
 *  - Delivery failures of 404/410 mark the subscription expired so it is
 *    pruned on the next send.
 */

import webpush from "web-push";
import { PushSubscription } from "../models/PushSubscription";

const VAPID_PUBLIC_KEY = (process.env.VAPID_PUBLIC_KEY || process.env.WEB_PUSH_PUBLIC_KEY || "").trim();
const VAPID_PRIVATE_KEY = (process.env.VAPID_PRIVATE_KEY || process.env.WEB_PUSH_PRIVATE_KEY || "").trim();
const VAPID_SUBJECT = (process.env.VAPID_SUBJECT || "mailto:support@gihanga-updates.app").trim();

let configured = false;

/** Whether real web-push delivery is possible (VAPID keys configured). */
export function isPushConfigured(): boolean {
  return Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);
}

function ensureConfigured(): boolean {
  if (!isPushConfigured()) return false;
  if (!configured) {
    try {
      webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
      configured = true;
    } catch (error) {
      console.error("[Push] Invalid VAPID configuration — push stays disabled:", error instanceof Error ? error.message : error);
      return false;
    }
  }
  return true;
}

export function getVapidPublicKey(): string | null {
  return VAPID_PUBLIC_KEY || null;
}

export interface PushPayload {
  kind: string;
  text: string;
  /** Deep-link path inside the PWA (e.g. "/post/<id>"), when available. */
  url?: string;
}

/** Sends a payload to all of a user's stored subscriptions. Best-effort. */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<void> {
  if (!ensureConfigured()) return;
  const subs = await PushSubscription.find({ user: userId, expiredAt: { $exists: false } }).limit(20);
  if (subs.length === 0) return;

  const body = JSON.stringify(payload);
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } },
          body,
          { TTL: 60 * 60 * 24, headers: { Urgency: "normal" } },
        );
      } catch (error) {
        const statusCode = (error as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await PushSubscription.updateOne({ _id: sub._id }, { $set: { expiredAt: new Date() } }).catch(() => undefined);
        } else if (statusCode && statusCode >= 400) {
          console.error(`[Push] delivery to ${String(sub.endpoint).slice(0, 48)}… failed with ${statusCode}`);
        }
        // Network-style failures are silently retried next time.
      }
    }),
  );
}

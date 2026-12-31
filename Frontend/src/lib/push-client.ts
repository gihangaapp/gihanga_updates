/**
 * push-client.ts — Module 7F client side.
 *
 * Checks whether the backend can actually deliver web push (VAPID keys
 * configured) before asking the user for notification permission, and
 * registers/unregisters the browser PushSubscription. Also used to know
 * whether MoMo is available (so payment dialogs can hide unusable options).
 */

import { api } from "@/lib/api-client";

export interface PushConfig {
  configured: boolean;
  publicKey: string | null;
}

/** Whether MTN MoMo collections are configured on the backend (wallet /me). */
let momoConfiguredCache: boolean | null = null;

export async function isMomoConfiguredClient(): Promise<boolean> {
  if (momoConfiguredCache !== null) return momoConfiguredCache;
  try {
    const res = await api.get<{ momo?: { depositConfigured?: boolean } }>("/wallet/me");
    momoConfiguredCache = Boolean(res.momo?.depositConfigured);
  } catch {
    momoConfiguredCache = false;
  }
  return momoConfiguredCache;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

/**
 * Asks for notification permission and subscribes the service worker to web
 * push. Returns a user-facing outcome — never claims success when the
 * backend cannot deliver or the browser refused.
 */
export async function enableWebPush(): Promise<{ ok: boolean; message: string }> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    return { ok: false, message: "This browser does not support push notifications." };
  }
  const config = await api.get<PushConfig>("/notifications/push/config");
  if (!config.configured || !config.publicKey) {
    return { ok: false, message: "Push notifications are not configured on this deployment yet." };
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return { ok: false, message: "Notification permission was not granted." };
  }
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(config.publicKey),
  });
  const json = subscription.toJSON() as { endpoint?: string; keys?: Record<string, string> };
  await api.post("/notifications/push/subscribe", {
    endpoint: json.endpoint,
    keys: json.keys,
    userAgent: window.navigator.userAgent.slice(0, 300),
  });
  return { ok: true, message: "Push notifications are enabled." };
}

export async function disableWebPush(): Promise<void> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  const json = subscription.toJSON() as { endpoint?: string };
  await api.post("/notifications/push/unsubscribe", { endpoint: json.endpoint }).catch(() => undefined);
  await subscription.unsubscribe().catch(() => undefined);
}

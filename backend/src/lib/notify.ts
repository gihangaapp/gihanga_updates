import { Notification, NotificationKind } from "../models/Notification";
import { emitToUser } from "./socket";
import { sendPushToUser } from "./push";

interface NotifyInput {
  recipient: string;
  actor?: string;
  kind: NotificationKind;
  text: string;
  relatedPost?: string;
  relatedLive?: string;
}

/** Writes a notification and pushes it live to the recipient. Never notifies yourself. */
export async function notify(input: NotifyInput) {
  if (input.actor && input.actor === input.recipient) return null;

  const doc = await Notification.create({
    recipient: input.recipient,
    actor: input.actor,
    kind: input.kind,
    text: input.text,
    relatedPost: input.relatedPost,
    relatedLive: input.relatedLive,
  });

  const populated = await doc.populate("actor", "name username avatarHue avatarUrl");
  emitToUser(input.recipient, "notification:new", populated);
  // Module 7F — Web Push (inert until VAPID keys are configured; payload is
  // the same minimal, non-sensitive summary shown in-app).
  const deepLink = input.relatedPost
    ? `/post/${input.relatedPost}`
    : input.relatedLive
      ? `/live/${input.relatedLive}`
      : input.kind === "achievement"
        ? "/studio"
        : "/notifications";
  void sendPushToUser(input.recipient, { kind: input.kind, text: input.text, url: deepLink }).catch(() => undefined);
  return populated;
}

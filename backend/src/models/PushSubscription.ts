import { Schema, model, Document, Types } from "mongoose";

/**
 * Module 7F — Web Push subscription storage.
 *
 * One row per (user, endpoint). Only created after the user grants the
 * browser notification permission AND the backend has VAPID keys configured;
 * delivery is a no-op when push is not configured, and never claims success.
 */
export interface IPushSubscription extends Document {
  user: Types.ObjectId;
  /** Web Push endpoint URL (unique per browser registration). */
  endpoint: string;
  /** Keys object from PushSubscription.toJSON(): { p256dh, auth }. */
  keys: Record<string, string>;
  /** Whether it is the user's preferred device for critical notifications. */
  preferred: boolean;
  userAgent?: string;
  /** Push responses of 404/410 mark this so the sweeper can prune. */
  expiredAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PushSubscriptionSchema = new Schema<IPushSubscription>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    endpoint: { type: String, required: true, unique: true, maxlength: 1024 },
    keys: {
      type: {
        p256dh: { type: String, required: true },
        auth: { type: String, required: true },
      },
      _id: false,
    },
    preferred: { type: Boolean, default: false },
    userAgent: { type: String, maxlength: 300 },
    expiredAt: { type: Date },
  },
  { timestamps: true },
);

export const PushSubscription = model<IPushSubscription>("PushSubscription", PushSubscriptionSchema);

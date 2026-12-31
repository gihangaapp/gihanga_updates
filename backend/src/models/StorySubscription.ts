import { Schema, model, Document, Types } from "mongoose";
import type { StoryFrameTier } from "./Story";

/**
 * Module 4 — story frame subscription history.
 *
 * A purchase (or manual admin grant) appends a row; entitlement is derived
 * from the row whose window covers "now" with status "active". Expired rows
 * never grant access (checked at read time — no dependence on a sweeper).
 * Admins may grant, upgrade, downgrade and revoke; every change is audited.
 */
export type StorySubscriptionStatus = "active" | "expired" | "cancelled" | "revoked";
export type StorySubscriptionSource = "purchase" | "manual" | "grant";

export interface IStorySubscription extends Document {
  user: Types.ObjectId;
  tier: StoryFrameTier;
  status: StorySubscriptionStatus;
  source: StorySubscriptionSource;
  startedAt: Date;
  /** Inclusive access deadline. Access checks compare strictly now < expiresAt. */
  expiresAt: Date;
  priceRwf?: number;
  currency?: string;
  transaction?: Types.ObjectId;
  grantedBy?: Types.ObjectId;
  revokedBy?: Types.ObjectId;
  revokedAt?: Date;
  note?: string;
  createdAt: Date;
  updatedAt: Date;
}

const StorySubscriptionSchema = new Schema<IStorySubscription>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    tier: { type: String, enum: ["free", "premium", "premium_plus"], required: true },
    status: { type: String, enum: ["active", "expired", "cancelled", "revoked"], default: "active", index: true },
    source: { type: String, enum: ["purchase", "manual", "grant"], default: "purchase" },
    startedAt: { type: Date, required: true, default: Date.now },
    expiresAt: { type: Date, required: true },
    priceRwf: { type: Number, min: 0 },
    currency: { type: String, uppercase: true, default: "RWF" },
    transaction: { type: Schema.Types.ObjectId, ref: "Transaction" },
    grantedBy: { type: Schema.Types.ObjectId, ref: "User" },
    revokedBy: { type: Schema.Types.ObjectId, ref: "User" },
    revokedAt: { type: Date },
    note: { type: String, maxlength: 500 },
  },
  { timestamps: true },
);

StorySubscriptionSchema.index({ user: 1, status: 1, expiresAt: -1 });

export const StorySubscription = model<IStorySubscription>("StorySubscription", StorySubscriptionSchema);

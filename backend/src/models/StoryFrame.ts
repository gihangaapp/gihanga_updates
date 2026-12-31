import { Schema, model, Document } from "mongoose";
import type { StoryFrameTier } from "./Story";

/**
 * Module 4 — story frame definitions managed by Admin/SuperAdmin.
 *
 * Three availability tiers:
 *   - "free"        : available to everyone.
 *   - "premium"     : requires an active Premium (or Premium Plus) subscription.
 *   - "premium_plus": requires an active Premium Plus subscription.
 *
 * A frame is pure presentation metadata (name, colors, style, optional SVG
 * decoration). Designs are data-driven (color tokens + style key) so admins
 * configure them without redeploying assets. Prices are NOT stored here —
 * subscription pricing lives in the Setting model (story_subscriptions
 * pricing), configured by admins.
 */
export interface IStoryFrame extends Document {
  /** Stable slug id referenced by stories (e.g. "aurora-ring"). */
  frameId: string;
  name: string;
  tier: StoryFrameTier;
  /** Primary color (hex or CSS color string). */
  color: string;
  /** Optional secondary color for gradient frames. */
  colorTo?: string;
  /** Presentation style key rendered by the client. */
  style: "ring" | "gradient" | "glow" | "double" | "dashed";
  description?: string;
  enabled: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const StoryFrameSchema = new Schema<IStoryFrame>(
  {
    frameId: { type: String, required: true, unique: true, lowercase: true, trim: true, match: /^[a-z0-9_-]{2,40}$/ },
    name: { type: String, required: true, trim: true, maxlength: 64 },
    tier: { type: String, enum: ["free", "premium", "premium_plus"], required: true, index: true },
    color: { type: String, required: true, maxlength: 32 },
    colorTo: { type: String, maxlength: 32 },
    style: { type: String, enum: ["ring", "gradient", "glow", "double", "dashed"], default: "ring" },
    description: { type: String, maxlength: 300 },
    enabled: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true },
);

StoryFrameSchema.index({ tier: 1, enabled: 1, sortOrder: 1 });

export const StoryFrame = model<IStoryFrame>("StoryFrame", StoryFrameSchema);

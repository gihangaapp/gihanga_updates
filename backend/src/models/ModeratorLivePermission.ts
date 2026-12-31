import { Schema, model, Document, Types } from "mongoose";

/**
 * Module 5 — Moderator Live permission.
 *
 * One row per user (the ACTIVE permission record). The full history of
 * activations/deactivations is written to AuditLog (actions
 * "live.moderator_permission.granted" / ".revoked") and surfaced in the staff
 * dashboard via the audit trail. Starting a "moderator" mode stream requires
 * an ACTIVE row here (or a staff role), checked server-side on every start.
 */
export interface IModeratorLivePermission extends Document {
  user: Types.ObjectId;
  active: boolean;
  activatedBy?: Types.ObjectId;
  activatedAt?: Date;
  deactivatedBy?: Types.ObjectId;
  deactivatedAt?: Date;
  /** Admin note captured at activation (why this creator qualified). */
  note?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ModeratorLivePermissionSchema = new Schema<IModeratorLivePermission>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true, index: true },
    active: { type: Boolean, default: false, index: true },
    activatedBy: { type: Schema.Types.ObjectId, ref: "User" },
    activatedAt: { type: Date },
    deactivatedBy: { type: Schema.Types.ObjectId, ref: "User" },
    deactivatedAt: { type: Date },
    note: { type: String, maxlength: 500 },
  },
  { timestamps: true },
);

export const ModeratorLivePermission = model<IModeratorLivePermission>(
  "ModeratorLivePermission",
  ModeratorLivePermissionSchema,
);

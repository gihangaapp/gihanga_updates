import { Schema, model, Document, Types } from "mongoose";

export type UserRole = "user" | "moderator" | "admin" | "superadmin";
export type AccountStatus = "active" | "limited" | "suspended" | "banned" | "review";

/**
 * Structured user location (Module 1). Collected at registration and editable
 * in profile settings. Coarse administrative geography only — no GPS
 * coordinates, no device location permission, ever. Used by advertising
 * targeting/reporting and monetization eligibility; never exposed publicly on
 * profiles (own-profile and staff views only).
 */
export interface IUserLocation {
  /** ISO 3166-1 alpha-2 code, e.g. "RW" (uppercase). */
  country: string;
  /** Province / state / region label (free text; dependent selector for Rwanda). */
  province?: string;
  /** District label (dependent selector for Rwanda). */
  district?: string;
  /** Sector label (optional). */
  sector?: string;
  /** City / town, where applicable. */
  city?: string;
}

export type MonetizationStatus = "none" | "active" | "disabled";

export interface IUserMonetization {
  status: MonetizationStatus;
  enabledAt?: Date;
  enabledBy?: Types.ObjectId;
  disabledAt?: Date;
  disabledBy?: Types.ObjectId;
  note?: string;
}

export interface IUser extends Document {
  name: string;
  username: string;
  email: string;
  passwordHash: string;
  avatarHue: number;
  avatarUrl?: string;
  coverUrl?: string;
  bio: string;
  role: UserRole;
  staffPermissions?: string[];
  isCreator: boolean;
  verified: boolean;
  status: AccountStatus;
  strikes: number;
  emailVerified: boolean;
  emailVerifyToken?: string;
  emailVerifyExpiry?: Date;
  passwordResetToken?: string;
  passwordResetExpiry?: Date;
  followersCount: number;
  followingCount: number;
  postsCount: number;
  isLive: boolean;
  onboarded: boolean;
  interests: string[];
  location?: IUserLocation;
  monetization?: IUserMonetization;
  mtnMomoNumber?: string;
  referredBy?: Types.ObjectId;
  referralCode?: string;
  lastLoginRewardAt?: Date;
  refreshTokenHash?: string;
  deletedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 64 },
    username: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: /^[a-z0-9_]{3,20}$/,
    },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    avatarHue: { type: Number, default: 205 },
    avatarUrl: { type: String },
    coverUrl: { type: String },
    bio: { type: String, maxlength: 160, default: "" },

    role: {
      type: String,
      enum: ["user", "moderator", "admin", "superadmin"],
      default: "user",
    },
    staffPermissions: { type: [String], default: undefined },
    isCreator: { type: Boolean, default: false },
    verified: { type: Boolean, default: false },

    status: {
      type: String,
      enum: ["active", "limited", "suspended", "banned", "review"],
      default: "active",
    },
    strikes: { type: Number, default: 0 },

    emailVerified: { type: Boolean, default: false },
    emailVerifyToken: { type: String },
    emailVerifyExpiry: { type: Date },

    passwordResetToken: { type: String },
    passwordResetExpiry: { type: Date },

    followersCount: { type: Number, default: 0 },
    followingCount: { type: Number, default: 0 },
    postsCount: { type: Number, default: 0 },

    isLive: { type: Boolean, default: false },
    onboarded: { type: Boolean, default: false },
    interests: [{ type: String }],

    location: {
      type: {
        country: { type: String, uppercase: true, trim: true, maxlength: 2 },
        province: { type: String, trim: true, maxlength: 64 },
        district: { type: String, trim: true, maxlength: 64 },
        sector: { type: String, trim: true, maxlength: 64 },
        city: { type: String, trim: true, maxlength: 64 },
      },
      default: undefined,
    },

    monetization: {
      type: {
        status: { type: String, enum: ["none", "active", "disabled"], default: "none" },
        enabledAt: { type: Date },
        enabledBy: { type: Schema.Types.ObjectId, ref: "User" },
        disabledAt: { type: Date },
        disabledBy: { type: Schema.Types.ObjectId, ref: "User" },
        note: { type: String, maxlength: 500 },
      },
      default: undefined,
    },

    mtnMomoNumber: { type: String },
    referredBy: { type: Schema.Types.ObjectId, ref: "User" },
    referralCode: { type: String, unique: true, sparse: true },
    lastLoginRewardAt: { type: Date },

    refreshTokenHash: { type: String },
    deletedAt: { type: Date },
  },
  { timestamps: true },
);

UserSchema.index({ role: 1, status: 1 });
UserSchema.index({ createdAt: -1 });
// Module 6: monetization eligibility reviews filter by status; Module 2
// location-based reporting groups by country.
UserSchema.index({ "monetization.status": 1 });
UserSchema.index({ "location.country": 1 });

export const User = model<IUser>("User", UserSchema);

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";

/**
 * Staff hooks for the seven-module upgrade (Modules 2, 3, 4, 5, 6 admin
 * surfaces). All calls go through the staff token path (isStaff = true).
 */

// ── Module 3: upload pricing ─────────────────────────────────────────────────

export interface UploadPricingRule {
  upToSeconds: number | null;
  flatRwf: number;
  perExtraMinuteRwf: number;
}

export interface UploadPricingConfig {
  enabled: boolean;
  freeSeconds: number;
  monetizedFreeSeconds: number;
  rules: UploadPricingRule[];
  maxVideoSeconds: number | null;
}

export function useStaffUploadPricing() {
  return useQuery({
    queryKey: ["staff", "uploads", "pricing"],
    queryFn: () =>
      api.get<{ config: UploadPricingConfig; pricingConfigured: boolean }>("/system/uploads/pricing", true),
  });
}

export function useUpdateStaffUploadPricing() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (updates: Partial<UploadPricingConfig>) => api.put("/system/uploads/pricing", updates, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "uploads", "pricing"] }),
  });
}

// ── Module 2: ad placements ──────────────────────────────────────────────────

export interface AdPlacementEntry {
  key: "feed" | "story" | "reels";
  label: string;
  description: string;
  enabled: boolean;
  rwfPerMinute: number | null;
  gpPerMinute: number | null;
}

export function useStaffAdPlacements() {
  return useQuery({
    queryKey: ["staff", "ads", "placements"],
    queryFn: () => api.get<{ placements: AdPlacementEntry[] }>("/system/ads/placements", true),
  });
}

export function useUpdateStaffAdPlacements() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (placements: AdPlacementEntry[]) => api.put("/system/ads/placements", { placements }, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "ads", "placements"] }),
  });
}

// ── Module 4: story frames + subscriptions ──────────────────────────────────

export interface StaffStoryFrame {
  id: string;
  frameId: string;
  name: string;
  tier: "free" | "premium" | "premium_plus";
  color: string;
  colorTo: string | null;
  style: "ring" | "gradient" | "glow" | "double" | "dashed";
  description: string | null;
  enabled: boolean;
  sortOrder: number;
}

export interface StaffStoryPricing {
  premium: { priceRwf: number | null; days: number | null };
  premium_plus: { priceRwf: number | null; days: number | null };
}

export function useStaffStoryFrames() {
  return useQuery({
    queryKey: ["staff", "story-subscriptions", "frames"],
    queryFn: () =>
      api.get<{ frames: StaffStoryFrame[]; pricing: StaffStoryPricing }>(
        "/system/story-subscriptions/frames",
        true,
      ),
  });
}

export function useCreateStaffStoryFrame() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Omit<StaffStoryFrame, "id">) => api.post("/system/story-subscriptions/frames", input, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "story-subscriptions"] }),
  });
}

export function useUpdateStaffStoryFrame() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...updates }: { id: string } & Partial<StaffStoryFrame>) =>
      api.patch(`/system/story-subscriptions/frames/${id}`, updates, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "story-subscriptions"] }),
  });
}

export function useDeleteStaffStoryFrame() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/system/story-subscriptions/frames/${id}`, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "story-subscriptions"] }),
  });
}

export function useUpdateStaffStoryPricing() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (pricing: StaffStoryPricing) => api.put("/system/story-subscriptions/pricing", pricing, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "story-subscriptions"] }),
  });
}

export function useGrantStorySubscription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, tier, days, note }: { userId: string; tier: string; days?: number; note?: string }) =>
      api.post<{ message?: string }>(`/system/story-subscriptions/users/${userId}`, { tier, days, note }, true),
  });
}

// ── Module 5: live eligibility + moderator permissions ──────────────────────

export interface NormalLiveEligibilityConfig {
  enabled: boolean;
  minAccountAgeDays: number;
  minPosts: number;
  minFollowers: number;
  requireEmailVerified: boolean;
  requireCreator: boolean;
  minAchievements: number;
}

export interface ModeratorRequirementsConfig {
  minAccountAgeDays: number;
  minPosts: number;
  minTotalViews: number;
  minFollowers: number;
  requireVerified: boolean;
}

export function useStaffNormalLiveEligibility() {
  return useQuery({
    queryKey: ["staff", "live", "normal-eligibility"],
    queryFn: () => api.get<{ config: NormalLiveEligibilityConfig }>("/system/live/normal-eligibility", true),
  });
}

export function useUpdateStaffNormalLiveEligibility() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (config: NormalLiveEligibilityConfig) => api.put("/system/live/normal-eligibility", config, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "live", "normal-eligibility"] }),
  });
}

export function useStaffModeratorRequirements() {
  return useQuery({
    queryKey: ["staff", "live", "moderator-requirements"],
    queryFn: () => api.get<{ config: ModeratorRequirementsConfig }>("/system/live/moderator-requirements", true),
  });
}

export function useUpdateStaffModeratorRequirements() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (config: ModeratorRequirementsConfig) => api.put("/system/live/moderator-requirements", config, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "live", "moderator-requirements"] }),
  });
}

export interface ModeratorCandidate {
  id: string;
  name: string;
  username: string;
  avatarHue: number;
  avatarUrl: string | null;
  verified: boolean;
  metrics: { createdAt: string; postsCount: number; followersCount: number; totalViews: number; achievements: number; verified: boolean };
  requirements: { met: boolean; unmet: string[] };
  permission: { active: boolean; activatedAt: string | null; note: string | null } | null;
}

export function useStaffModeratorCandidates() {
  return useQuery({
    queryKey: ["staff", "live", "moderator-candidates"],
    queryFn: () =>
      api.get<{ candidates: ModeratorCandidate[] }>("/system/live/moderator-candidates", true),
  });
}

export interface ModeratorPermissionRecord {
  _id: string;
  user: { _id: string; name: string; username: string; avatarHue?: number } | null;
  active: boolean;
  activatedAt: string | null;
  note: string | null;
  activatedBy: { username?: string } | null;
}

export function useStaffModeratorPermissions() {
  return useQuery({
    queryKey: ["staff", "live", "moderator-permissions"],
    queryFn: () =>
      api.get<{ active: ModeratorPermissionRecord[]; history: { action: string; actorUsername: string | null; targetUser: string | null; createdAt: string }[] }>(
        "/system/live/moderator-permissions",
        true,
      ),
  });
}

export function useActivateModeratorLive() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, note }: { userId: string; note?: string }) =>
      api.post<{ message?: string }>(`/system/live/moderator-permissions/${userId}/activate`, { note }, true),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["staff", "live", "moderator-candidates"] });
      queryClient.invalidateQueries({ queryKey: ["staff", "live", "moderator-permissions"] });
    },
  });
}

export function useDeactivateModeratorLive() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, reason }: { userId: string; reason?: string }) =>
      api.post<{ message?: string }>(`/system/live/moderator-permissions/${userId}/deactivate`, { reason }, true),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["staff", "live", "moderator-candidates"] });
      queryClient.invalidateQueries({ queryKey: ["staff", "live", "moderator-permissions"] });
    },
  });
}

// ── Module 6: monetization management ───────────────────────────────────────

export interface MonetizationEligibilityConfig {
  requireCreator: boolean;
  requireEmailVerified: boolean;
  requirePlatformVerified: boolean;
  minAccountAgeDays: number;
  allowedCountries: string[];
  eligiblePeriodStart: string | null;
  eligiblePeriodEnd: string | null;
  minPosts: number;
  minTotalViews: number;
  minTotalLikes: number;
  minFollowers: number;
  minAchievements: number;
}

export interface CreatorMonetizationRow {
  id: string;
  name: string;
  username: string;
  verified: boolean;
  accountStatus: string;
  createdAt: string;
  monetization: { status: string; enabledAt: string | null; note: string | null };
  location: { country: string; province: string | null; district: string | null } | null;
  metrics: {
    postsCount: number;
    totalViews: number;
    totalLikes: number;
    totalComments: number;
    followersCount: number;
    achievementsCount: number;
    accountAgeDays: number;
  };
  eligibility: { eligible: boolean; unmet: string[] };
}

export function useStaffMonetizationConfig() {
  return useQuery({
    queryKey: ["staff", "monetization", "config"],
    queryFn: () => api.get<{ config: MonetizationEligibilityConfig }>("/system/monetization/config", true),
  });
}

export function useUpdateStaffMonetizationConfig() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (config: MonetizationEligibilityConfig) => api.put("/system/monetization/config", config, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "monetization"] }),
  });
}

export function useStaffMonetizationCreators(q: string = "", status: string = "") {
  return useQuery({
    queryKey: ["staff", "monetization", "creators", q, status],
    queryFn: () =>
      api.get<{ creators: CreatorMonetizationRow[] }>(
        `/system/monetization/creators?q=${encodeURIComponent(q)}${status ? `&status=${status}` : ""}`,
        true,
      ),
  });
}

export function useSetCreatorMonetization() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, action, note }: { userId: string; action: "enable" | "disable"; note?: string }) =>
      api.post(`/system/monetization/users/${userId}/${action}`, { note }, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "monetization"] }),
  });
}

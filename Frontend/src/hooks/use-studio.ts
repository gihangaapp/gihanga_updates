import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";

export interface StudioAnalytics {
  totals: {
    posts: number;
    followers: number;
    totalViews: number;
    totalLikes: number;
    newFollowers30d: number;
  };
  dailyStats: {
    date: string;
    views: number;
    likes: number;
    comments: number;
    followers: number;
    earnings: number;
  }[];
  topContent: {
    _id: string;
    kind: string;
    body: string;
    mediaUrl?: string;
    thumbnailUrl?: string;
    views: number;
    likes: number;
    comments: number;
    shares: number;
    createdAt: string;
  }[];
  revenueSplit: { label: string; value: number }[];
  adSpend30d: number;
  note: string;
}

export function useStudioAnalytics() {
  return useQuery({
    queryKey: ["studio", "analytics"],
    queryFn: () => api.get<StudioAnalytics>("/studio/analytics"),
  });
}

// ── Module 6: creator monetization ──────────────────────────────────────────

export interface MonetizationStatus {
  monetization: {
    status: "none" | "active" | "disabled";
    enabledAt: string | null;
    note: string | null;
  };
  metrics: {
    totalPosts: number;
    totalViews: number;
    totalLikes: number;
    totalComments: number;
    followers: number;
    achievements: number;
    accountAgeDays: number;
    location: { country: string; province: string | null; district: string | null } | null;
  };
  eligibility: {
    eligible: boolean;
    unmet: string[];
    configSummary: {
      requireCreator: boolean;
      minAccountAgeDays: number;
      minPosts: number;
      minTotalViews: number;
      minTotalLikes: number;
      minFollowers: number;
      minAchievements: number;
      allowedCountries: string[];
      hasPeriod: boolean;
    };
  };
  requirements: MonetizationStatus["eligibility"]["configSummary"];
}

/** The creator's REAL monetization picture (admin-controlled status + actual
 *  engagement records — no invented earnings). */
export function useStudioMonetization() {
  return useQuery({
    queryKey: ["studio", "monetization"],
    queryFn: () => api.get<MonetizationStatus>("/studio/monetization"),
  });
}

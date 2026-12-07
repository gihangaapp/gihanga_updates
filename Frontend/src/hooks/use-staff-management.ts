import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";

export interface StaffMember {
  _id: string;
  name: string;
  username: string;
  email: string;
  role: "moderator" | "admin" | "superadmin";
  status: string;
  createdAt: string;
  permissions?: string[];
  permissionsCustomized?: boolean;
}


export function useStaffSetupStatus(enabled = true) {
  return useQuery({
    queryKey: ["staff", "setup-status"],
    queryFn: () => api.get<{ setupAvailable: boolean }>("/system/staff/setup-status", true),
    enabled,
    staleTime: 30_000,
    retry: 1,
  });
}

export function useStaffList() {
  return useQuery({
    queryKey: ["staff", "list"],
    queryFn: () => api.get<{ staff: StaffMember[] }>("/system/staff", true),
  });
}

export function usePromoteStaff() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { identifier: string; role: "moderator" | "admin" }) =>
      api.post("/system/staff/promote", input, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "list"] }),
  });
}

export function useCreateStaff() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      name: string;
      username: string;
      email: string;
      password: string;
      role: "moderator" | "admin" | "superadmin";
      bootstrapSecret?: string;
    }) =>
      api.post<{
        user: import("@/lib/api-client").UserProfile;
        tokens: { accessToken: string; refreshToken: string } | null;
        bootstrap: boolean;
      }>("/system/staff/create", input, true),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["staff", "list"] });
    },
  });
}


export function useUpdateStaffPermissions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, permissions }: { id: string; permissions: string[] }) =>
      api.patch(`/system/staff/${id}/permissions`, { permissions }, true),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["staff", "list"] });
      await queryClient.invalidateQueries({ queryKey: ["staff", "overview"] });
    },
  });
}

export function useDemoteStaff() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/system/staff/${id}/demote`, undefined, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "list"] }),
  });
}

// ── Audit log ────────────────────────────────────────────────────────────────

export interface AuditEntry {
  _id: string;
  actor: { name: string; username: string; role: string } | null;
  action: string;
  targetUser?: { name: string; username: string } | null;
  targetId?: string;
  meta?: Record<string, any>;
  createdAt: string;
}

export function useAuditLog(filters: {
  action?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  page?: number | undefined;
}) {
  const query = new URLSearchParams();
  if (filters.action) query.set("action", filters.action);
  if (filters.from) query.set("from", filters.from);
  if (filters.to) query.set("to", filters.to);
  if (filters.page) query.set("page", String(filters.page));

  return useQuery({
    queryKey: ["staff", "audit", filters],
    queryFn: () =>
      api.get<{
        entries: AuditEntry[];
        page: number;
        total: number;
        hasMore: boolean;
        scope: "own" | "all";
      }>(`/system/audit?${query}`, true),
  });
}

// ── Platform settings ────────────────────────────────────────────────────────

interface StaffSettingsData {
  flags: { key: string; value: any }[];
  momoVisible: boolean;
}

export function useStaffSettings() {
  return useQuery({
    queryKey: ["staff", "settings"],
    queryFn: () =>
      api.get<{ flags: { key: string; value: any }[]; momoVisible: boolean }>(
        "/system/settings",
        true,
      ),
  });
}

export function useSetFeatureFlag() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ key, value }: { key: string; value: boolean }) =>
      api.put(`/system/settings/flags/${key}`, { value }, true),
    // Optimistic: flip the switch instantly, roll back only if the server rejects it.
    onMutate: async ({ key, value }) => {
      await queryClient.cancelQueries({ queryKey: ["staff", "settings"] });
      const previous = queryClient.getQueryData<StaffSettingsData>(["staff", "settings"]);
      queryClient.setQueryData<StaffSettingsData>(["staff", "settings"], (old) => {
        const base: StaffSettingsData = old ?? { flags: [], momoVisible: true };
        const exists = base.flags.some((f) => f.key === key);
        return {
          ...base,
          flags: exists
            ? base.flags.map((f) => (f.key === key ? { ...f, value } : f))
            : [...base.flags, { key, value }],
        };
      });
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(["staff", "settings"], ctx.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["staff", "settings"] }),
  });
}

export function useSetMomoVisibility() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (visible: boolean) =>
      api.put("/system/settings/momo-visibility", { visible }, true),
    // Optimistic: reflect the change instantly, roll back only if the server rejects it.
    onMutate: async (visible) => {
      await queryClient.cancelQueries({ queryKey: ["staff", "settings"] });
      const previous = queryClient.getQueryData<StaffSettingsData>(["staff", "settings"]);
      queryClient.setQueryData<StaffSettingsData>(["staff", "settings"], (old) => ({
        flags: old?.flags ?? [],
        momoVisible: visible,
      }));
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(["staff", "settings"], ctx.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["staff", "settings"] }),
  });
}

export interface StaffCategory {
  _id: string;
  name: string;
  slug: string;
  description?: string;
  active: boolean;
  order: number;
}

export function useStaffCategories() {
  return useQuery({
    queryKey: ["staff", "categories"],
    queryFn: () => api.get<{ categories: StaffCategory[] }>("/system/settings/categories", true),
  });
}

export function useCreateCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; description?: string }) =>
      api.post("/system/settings/categories", input, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "categories"] }),
  });
}

export function useUpdateCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...input
    }: {
      id: string;
      active?: boolean;
      name?: string;
      description?: string;
    }) => api.patch(`/system/settings/categories/${id}`, input, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "categories"] }),
  });
}

export function useDeleteCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/system/settings/categories/${id}`, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff", "categories"] }),
  });
}

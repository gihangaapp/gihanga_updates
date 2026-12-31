import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { motion } from "motion/react";
import { BadgeCheck, Gift, Loader2, Plus, Radio, ShieldAlert, ShieldCheck, StopCircle, Users, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { GoLiveDialog } from "@/routes/live";
import { formatCount } from "@/lib/format";
import { useAuth } from "@/lib/auth-context";
import { getStaffSocket } from "@/lib/socket-client";
import {
  useStaffNormalLiveEligibility,
  useUpdateStaffNormalLiveEligibility,
  useStaffModeratorRequirements,
  useUpdateStaffModeratorRequirements,
  useStaffModeratorCandidates,
  useStaffModeratorPermissions,
  useActivateModeratorLive,
  useDeactivateModeratorLive,
} from "@/hooks/use-staff-modules";
import {
  AdminPageHeader,
  AdminCard,
  AdminCardHeader,
  AdminBadge,
  AdminEmptyState,
  AdminErrorState,
  AdminSkeletonRows,
  AdminStatCard,
} from "@/components/system/AdminUI";
import {
  useStaffLiveStreams,
  useForceEndLive,
  useLiveAlerts,
  useLiveKeywords,
  useSaveLiveKeywords,
} from "@/hooks/use-live";

export const Route = createFileRoute("/system/dashboard/live")({
  component: LiveOversightPage,
});

function ForceEndButton({ id, username }: { id: string; username: string }) {
  const forceEnd = useForceEndLive();
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <Button size="sm" variant="destructive" onClick={() => setOpen(true)}>
        <StopCircle className="mr-1 size-3.5" />
        Force-End
      </Button>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <input
        autoFocus
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Reason…"
        className="h-8 w-32 rounded-lg border border-border bg-elevated px-2 text-xs text-foreground outline-none focus:border-danger/60"
      />
      <Button
        size="sm"
        variant="destructive"
        disabled={!reason.trim() || forceEnd.isPending}
        onClick={() =>
          forceEnd.mutate(
            { id, reason: reason.trim() },
            {
              onSuccess: () => toast.error(`Live stream for @${username} was force-ended.`),
              onError: (err: any) => toast.error(err.message || "Couldn't force-end this stream"),
            },
          )
        }
      >
        Confirm
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </div>
  );
}

function KeywordManager() {
  const { data } = useLiveKeywords();
  const saveKeywords = useSaveLiveKeywords();
  const [draft, setDraft] = useState("");
  const keywords = data?.keywords ?? [];

  function add() {
    const clean = draft.trim().toLowerCase();
    if (!clean || keywords.includes(clean)) return;
    saveKeywords.mutate([...keywords, clean]);
    setDraft("");
  }

  return (
    <AdminCard className="p-5">
      <AdminCardHeader
        title="Live chat keyword alerts"
        subtitle="Messages containing any of these words are flagged and pushed to moderators in real time."
      />
      <div className="mt-4 flex flex-wrap gap-2">
        {keywords.map((kw) => (
          <span
            key={kw}
            className="flex items-center gap-1.5 rounded-lg bg-muted px-2.5 py-1.5 text-xs font-semibold text-foreground"
          >
            {kw}
            <button
              type="button"
              aria-label={`Remove ${kw}`}
              onClick={() => saveKeywords.mutate(keywords.filter((k) => k !== kw))}
              className="text-muted-foreground transition-colors hover:text-danger"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        {!keywords.length && (
          <p className="text-xs text-muted-foreground">No keywords configured yet.</p>
        )}
      </div>
      <div className="mt-3.5 flex gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
          placeholder="Add a keyword…"
          className="h-10 flex-1 rounded-xl border border-border bg-elevated px-3.5 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-primary/60 focus:ring-4 focus:ring-primary/10"
        />
        <Button size="sm" variant="outline" className="h-10" onClick={add}>
          <Plus className="size-3.5" /> Add
        </Button>
      </div>
    </AdminCard>
  );
}

function LiveOversightPage() {
  const { staffUser } = useAuth();
  const { data, isLoading, isError, error, refetch } = useStaffLiveStreams();
  const { data: alertsData } = useLiveAlerts();
  const [liveViewerCounts, setLiveViewerCounts] = useState<Record<string, number>>({});
  const [goLiveOpen, setGoLiveOpen] = useState(false);
  const navigate = useNavigate();
  const streams = data?.streams ?? [];
  const myStream = streams.find((s) => s.host.username === staffUser?.username);
  const alerts = alertsData?.alerts ?? [];

  useEffect(() => {
    if (!staffUser) return;
    const socket = getStaffSocket();
    if (!socket) return;

    const onAlert = (alert: any) => {
      toast.warning(`Flagged message from @${alert.sender?.username}`, { description: alert.body });
    };
    const onViewerCount = (payload: { streamId: string; viewerCount: number }) => {
      setLiveViewerCounts((prev) => ({ ...prev, [payload.streamId]: payload.viewerCount }));
    };
    socket.on("moderation:live-alert", onAlert);
    socket.on("live:viewer-count", onViewerCount);
    return () => {
      socket.off("moderation:live-alert", onAlert);
      socket.off("live:viewer-count", onViewerCount);
    };
  }, [staffUser]);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        icon={Radio}
        title="Live Stream Oversight"
        description="Monitor active live broadcasts and enforce safety guardrails in real time."
        accent="danger"
        action={
          <Button
            variant="brand"
            onClick={() =>
              myStream
                ? navigate({ to: "/live/$streamId", params: { streamId: myStream._id } })
                : setGoLiveOpen(true)
            }
          >
            <Radio className="mr-1 size-4" /> {myStream ? "Manage my live" : "Go Live"}
          </Button>
        }
      />
      <GoLiveDialog open={goLiveOpen} onOpenChange={setGoLiveOpen} asStaff />

      {/* Live stats */}
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <AdminStatCard
          icon={Radio}
          label="Streams live now"
          value={streams.length}
          tone="danger"
          delay={0}
        />
        <AdminStatCard
          icon={Users}
          label="Combined viewers"
          value={formatCount(
            streams.reduce((acc, s) => acc + (liveViewerCounts[s._id] ?? s.viewerCount), 0),
          )}
          tone="primary"
          delay={0.06}
        />
        <AdminStatCard
          icon={Gift}
          label="Gifts sent (live)"
          value={formatCount(streams.reduce((acc, s) => acc + s.totalGifts, 0))}
          tone="warning"
          delay={0.12}
        />
        <AdminStatCard
          icon={ShieldAlert}
          label="Flagged messages"
          value={alerts.length}
          tone="accent"
          delay={0.18}
        />
      </div>

      {isError && (
        <AdminErrorState
          message={(error as any)?.message || "Couldn't load live streams."}
          onRetry={() => refetch()}
        />
      )}

      {isLoading && !isError && <AdminSkeletonRows rows={3} />}

      {!isLoading && !isError && (
        <div className="grid gap-4 sm:grid-cols-2">
          {streams.map((s, i) => {
            const liveCount = liveViewerCounts[s._id] ?? s.viewerCount;
            return (
              <motion.div
                key={s._id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: i * 0.05 }}
              >
                <AdminCard className="space-y-4 p-5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 rounded-lg border border-danger/30 bg-danger/10 px-2.5 py-1 text-xs font-bold text-danger">
                      <Radio className="size-3.5 animate-pulse" /> LIVE
                    </span>
                    <span className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground">
                      <Users className="size-3.5" /> {formatCount(liveCount)} watching
                    </span>
                  </div>

                  <div>
                    <p className="font-display text-base font-bold text-foreground">{s.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Host: <strong className="text-foreground">@{s.host.username}</strong> (
                      {s.host.name})
                    </p>
                  </div>

                  <div className="flex items-center justify-between border-t border-border pt-3.5">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                      <Gift className="size-3.5 text-warning" />
                      <strong className="text-warning tabular-nums">
                        {formatCount(s.totalGifts)} pts
                      </strong>{" "}
                      in gifts
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="outline" asChild>
                        <Link to="/live/$streamId" params={{ streamId: s._id }}>
                          {s._id === myStream?._id ? "Open" : "Watch"}
                        </Link>
                      </Button>
                      {s._id !== myStream?._id && (
                        <ForceEndButton id={s._id} username={s.host.username} />
                      )}
                    </div>
                  </div>
                </AdminCard>
              </motion.div>
            );
          })}

          {!streams.length && (
            <div className="sm:col-span-2">
              <AdminEmptyState
                icon={Radio}
                title="No live streams right now"
                description="Active broadcasts will show up here in real time."
              />
            </div>
          )}
        </div>
      )}

      {alerts.length > 0 && (
        <AdminCard className="border-warning/30 bg-warning/[0.04] p-5">
          <AdminCardHeader
            title={
              <span className="flex items-center gap-2 text-warning">
                <ShieldAlert className="size-4" /> Flagged chat messages
              </span>
            }
            subtitle="Triggered by your keyword alerts"
          />
          <ul className="mt-4 space-y-2.5">
            {alerts.map((a: any) => (
              <li
                key={a._id}
                className="rounded-xl border border-border/60 bg-card p-3.5 text-sm shadow-sm"
              >
                <span className="font-bold text-foreground">@{a.sender?.username}</span>{" "}
                <span className="text-muted-foreground">in "{a.stream?.title}":</span>{" "}
                <span className="text-foreground/90">{a.body}</span>
              </li>
            ))}
          </ul>
        </AdminCard>
      )}

      <KeywordManager />
      <LivePermissionsPanel />
    </div>
  );
}

/**
 * Module 5 — Normal Live eligibility configuration, Moderator Live
 * requirements, candidate review and permission activation/deactivation.
 * Every activation/deactivation is audited server-side.
 */
function LivePermissionsPanel() {
  const normal = useStaffNormalLiveEligibility();
  const updateNormal = useUpdateStaffNormalLiveEligibility();
  const requirements = useStaffModeratorRequirements();
  const updateRequirements = useUpdateStaffModeratorRequirements();
  const candidates = useStaffModeratorCandidates();
  const permissions = useStaffModeratorPermissions();
  const activate = useActivateModeratorLive();
  const deactivate = useDeactivateModeratorLive();

  const [normalCfg, setNormalCfg] = useState<import("@/hooks/use-staff-modules").NormalLiveEligibilityConfig | null>(null);
  const [modCfg, setModCfg] = useState<import("@/hooks/use-staff-modules").ModeratorRequirementsConfig | null>(null);

  useEffect(() => {
    if (normal.data?.config) setNormalCfg(normal.data.config);
    if (requirements.data?.config) setModCfg(requirements.data.config);
  }, [normal.data?.config, requirements.data?.config]);

  const num = (v: unknown) => Math.max(0, Math.floor(Number(v) || 0));

  return (
    <>
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Normal Live eligibility */}
        <AdminCard className="space-y-3 p-5">
          <AdminCardHeader
            title={
              <span className="flex items-center gap-2">
                <Radio className="size-4 text-primary" /> Normal Live eligibility
              </span>
            }
            subtitle="Who can start a Normal Live stream. Zeros keep today's open behavior."
          />
          {normalCfg ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                {(
                  [
                    ["minAccountAgeDays", "Min account age (days)"],
                    ["minPosts", "Min posts"],
                    ["minFollowers", "Min esteems"],
                    ["minAchievements", "Min achievements"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="block">
                    <span className="mb-1 block text-[10px] font-bold uppercase text-muted-foreground">{label}</span>
                    <input
                      type="number"
                      min={0}
                      value={normalCfg[key]}
                      onChange={(e) => setNormalCfg({ ...normalCfg, [key]: num(e.target.value) })}
                      className="h-9 w-full rounded-xl border border-border bg-elevated px-2 text-xs font-bold"
                    />
                  </label>
                ))}
              </div>
              {(
                [
                  ["requireEmailVerified", "Require verified email"],
                  ["requireCreator", "Creators only"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center justify-between rounded-xl border border-border/60 bg-muted/30 p-3 text-xs font-bold">
                  {label}
                  <input
                    type="checkbox"
                    checked={normalCfg[key]}
                    onChange={(e) => setNormalCfg({ ...normalCfg, [key]: e.target.checked })}
                    className="size-4 accent-[var(--color-primary)]"
                  />
                </label>
              ))}
              <div className="flex items-center justify-between rounded-xl border border-danger/40 bg-danger/10 p-3">
                <span className="text-xs font-bold text-danger-foreground">Disable Normal Live entirely</span>
                <input
                  type="checkbox"
                  checked={normalCfg.enabled === false}
                  onChange={(e) => setNormalCfg({ ...normalCfg, enabled: !e.target.checked })}
                  className="size-4 accent-[var(--color-danger)]"
                />
              </div>
              <Button
                variant="brand"
                size="sm"
                disabled={updateNormal.isPending}
                onClick={() =>
                  updateNormal.mutate(normalCfg, {
                    onSuccess: () => toast.success("Normal Live eligibility saved."),
                    onError: (err: Error) => toast.error(err.message || "Failed to save"),
                  })
                }
              >
                {updateNormal.isPending ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null} Save eligibility
              </Button>
            </>
          ) : (
            <div className="h-32 animate-pulse rounded-xl bg-muted/50" />
          )}
        </AdminCard>

        {/* Moderator Live requirements */}
        <AdminCard className="space-y-3 p-5">
          <AdminCardHeader
            title={
              <span className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-aqua-foreground" /> Moderator Live requirements
              </span>
            }
            subtitle="Advisory metrics that mark a creator as a candidate — activation stays a manual decision."
          />
          {modCfg ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                {(
                  [
                    ["minAccountAgeDays", "Min account age (days)"],
                    ["minPosts", "Min posts"],
                    ["minTotalViews", "Min total views"],
                    ["minFollowers", "Min esteems"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="block">
                    <span className="mb-1 block text-[10px] font-bold uppercase text-muted-foreground">{label}</span>
                    <input
                      type="number"
                      min={0}
                      value={modCfg[key]}
                      onChange={(e) => setModCfg({ ...modCfg, [key]: num(e.target.value) })}
                      className="h-9 w-full rounded-xl border border-border bg-elevated px-2 text-xs font-bold"
                    />
                  </label>
                ))}
              </div>
              <label className="flex items-center justify-between rounded-xl border border-border/60 bg-muted/30 p-3 text-xs font-bold">
                Suggest verified creators only
                <input
                  type="checkbox"
                  checked={modCfg.requireVerified}
                  onChange={(e) => setModCfg({ ...modCfg, requireVerified: e.target.checked })}
                  className="size-4 accent-[var(--color-primary)]"
                />
              </label>
              <Button
                variant="brand"
                size="sm"
                disabled={updateRequirements.isPending}
                onClick={() =>
                  updateRequirements.mutate(modCfg, {
                    onSuccess: () => toast.success("Moderator Live requirements saved."),
                    onError: (err: Error) => toast.error(err.message || "Failed to save"),
                  })
                }
              >
                {updateRequirements.isPending ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null} Save requirements
              </Button>
            </>
          ) : (
            <div className="h-32 animate-pulse rounded-xl bg-muted/50" />
          )}
        </AdminCard>
      </div>

      {/* Candidates + active permissions */}
      <div className="grid gap-5 lg:grid-cols-2">
        <AdminCard className="space-y-3 p-5">
          <AdminCardHeader title="Moderator Live candidates" subtitle="Creators evaluated against the configured requirements, using real platform data." />
          {candidates.isLoading ? (
            <div className="h-40 animate-pulse rounded-xl bg-muted/50" />
          ) : (candidates.data?.candidates ?? []).length === 0 ? (
            <AdminEmptyState icon={Users} title="No candidates yet" description="Creator accounts appear here once they exist." />
          ) : (
            <div className="max-h-96 space-y-2.5 overflow-y-auto pr-1">
              {(candidates.data?.candidates ?? []).map((candidate) => (
                <div key={candidate.id} className="flex items-center gap-3 rounded-xl border border-border/60 bg-muted/20 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-xs font-bold">
                      {candidate.name} · @{candidate.username}
                      {candidate.permission?.active && <AdminBadge tone="success">ACTIVE</AdminBadge>}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {formatCount(candidate.metrics.followersCount)} esteems · {formatCount(candidate.metrics.totalViews)} views ·{" "}
                      {candidate.metrics.postsCount} posts · {candidate.metrics.achievements} achievements
                    </p>
                    {!candidate.requirements.met && (
                      <p className="text-[10px] text-warning">Below suggestions: {candidate.requirements.unmet.join(", ")}</p>
                    )}
                  </div>
                  {candidate.permission?.active ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-danger/40 text-danger"
                      disabled={deactivate.isPending}
                      onClick={() => {
                        const reason = window.prompt(`Reason for deactivating Moderator Live for @${candidate.username}?`) || "";
                        if (!reason.trim()) return;
                        deactivate.mutate(
                          { userId: candidate.id, reason: reason.trim() },
                          { onSuccess: (res) => toast.success(res.message || "Moderator Live deactivated.") },
                        );
                      }}
                    >
                      Revoke
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="brand"
                      disabled={activate.isPending}
                      onClick={() => {
                        if (window.confirm(`Activate Moderator Live for @${candidate.username}? This is recorded in the audit log.`)) {
                          activate.mutate(
                            { userId: candidate.id },
                            { onSuccess: (res) => toast.success(res.message || "Moderator Live activated.") },
                          );
                        }
                      }}
                    >
                      Activate
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </AdminCard>

        <AdminCard className="space-y-3 p-5">
          <AdminCardHeader title="Active Moderator Live permissions" subtitle="Who currently holds the permission, with the recent permission history below." />
          {permissions.isLoading ? (
            <div className="h-40 animate-pulse rounded-xl bg-muted/50" />
          ) : (permissions.data?.active ?? []).length === 0 ? (
            <AdminEmptyState icon={BadgeCheck} title="No active permissions" description="Activate candidates to grant Moderator Live." />
          ) : (
            <div className="space-y-2">
              {(permissions.data?.active ?? []).map((record) => (
                <div key={record._id} className="flex items-center justify-between rounded-xl border border-border/60 bg-muted/20 p-3 text-xs">
                  <span className="font-bold">@{record.user?.username ?? "unknown"}</span>
                  <span className="text-muted-foreground">
                    since {record.activatedAt ? new Date(record.activatedAt).toISOString().slice(0, 10) : "—"}
                    {record.activatedBy?.username ? ` · by ${record.activatedBy.username}` : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
          {(permissions.data?.history ?? []).length > 0 && (
            <div className="border-t border-border/60 pt-3">
              <p className="mb-1.5 text-[10px] font-extrabold uppercase text-muted-foreground">Permission history (audit)</p>
              <ul className="max-h-40 space-y-1 overflow-y-auto text-[11px] text-muted-foreground">
                {(permissions.data?.history ?? []).slice(0, 20).map((entry, i) => (
                  <li key={i}>
                    {new Date(entry.createdAt).toISOString().slice(0, 16).replace("T", " ")} — {entry.action.replace("live.moderator_permission.", "")}{" "}
                    {entry.actorUsername ? `by ${entry.actorUsername}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </AdminCard>
      </div>
    </>
  );
}

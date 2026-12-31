import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { BadgeCheck, Coins, Loader2, MapPin, Save, Search, ShieldCheck, ToggleLeft } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AdminPageHeader,
  AdminCard,
  AdminCardHeader,
  AdminToggle,
} from "@/components/system/AdminUI";
import {
  useStaffMonetizationConfig,
  useUpdateStaffMonetizationConfig,
  useStaffMonetizationCreators,
  useSetCreatorMonetization,
  type MonetizationEligibilityConfig,
} from "@/hooks/use-staff-modules";
import { formatCount } from "@/lib/format";

export const Route = createFileRoute("/system/dashboard/monetization")({
  component: MonetizationPage,
});

/**
 * Module 6 — creator monetization management: configure the eligibility
 * factors (time, location, user, views, achievements, likes) and enable /
 * disable monetization per creator. Every status change is written to the
 * audit log by the backend. NO earnings formula is configured or invented
 * here — status and real performance factors only.
 */

function NumField({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  hint?: string;
}) {
  return (
    <div>
      <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{label}</label>
      <Input type="number" min={0} value={value} onChange={(e) => onChange(Math.max(0, Math.floor(Number(e.target.value) || 0)))} className="h-10" />
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function MonetizationPage() {
  const { data: configData, isLoading: configLoading } = useStaffMonetizationConfig();
  const updateConfig = useUpdateStaffMonetizationConfig();
  const [config, setConfig] = useState<MonetizationEligibilityConfig | null>(null);
  const [countriesInput, setCountriesInput] = useState("");

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const creators = useStaffMonetizationCreators(query, statusFilter);
  const setStatus = useSetCreatorMonetization();

  useEffect(() => {
    if (configData?.config) {
      setConfig(configData.config);
      setCountriesInput((configData.config.allowedCountries ?? []).join(", "));
    }
  }, [configData?.config]);

  function save() {
    if (!config) return;
    const allowedCountries = countriesInput
      .split(",")
      .map((c) => c.trim().toUpperCase())
      .filter((c) => /^[A-Z]{2}$/.test(c));
    updateConfig.mutate(
      { ...config, allowedCountries },
      {
        onSuccess: () => toast.success("Monetization eligibility saved."),
        onError: (err: Error) => toast.error(err.message || "Failed to save configuration"),
      },
    );
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        icon={Coins}
        title="Creator Monetization"
        description="Configure eligibility across time, location, user status, views, achievements and likes. Review real creator performance and enable or disable monetization — every change is audited."
        accent="primary"
        action={
          <Button variant="brand" size="lg" disabled={updateConfig.isPending || !config} onClick={save}>
            {updateConfig.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}
            Save eligibility
          </Button>
        }
      />

      {configLoading || !config ? (
        <div className="h-64 animate-pulse rounded-2xl bg-muted/50" />
      ) : (
        <AdminCard className="space-y-4 p-5">
          <AdminCardHeader
            title={
              <span className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-primary" /> Eligibility requirements
              </span>
            }
            subtitle="A creator must satisfy every enabled factor before they can be monetized. Zeros mean 'no minimum'."
          />
          <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
            <NumField label="Min account age (days)" value={config.minAccountAgeDays} onChange={(v) => setConfig({ ...config, minAccountAgeDays: v })} hint="Time factor" />
            <NumField label="Min posts" value={config.minPosts} onChange={(v) => setConfig({ ...config, minPosts: v })} />
            <NumField label="Min total views" value={config.minTotalViews} onChange={(v) => setConfig({ ...config, minTotalViews: v })} />
            <NumField label="Min total likes" value={config.minTotalLikes} onChange={(v) => setConfig({ ...config, minTotalLikes: v })} />
            <NumField label="Min esteems (followers)" value={config.minFollowers} onChange={(v) => setConfig({ ...config, minFollowers: v })} />
            <NumField label="Min achievements" value={config.minAchievements} onChange={(v) => setConfig({ ...config, minAchievements: v })} />
            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                <MapPin className="mr-1 inline size-3" /> Allowed countries (ISO-2, blank = all)
              </label>
              <Input value={countriesInput} onChange={(e) => setCountriesInput(e.target.value)} placeholder="RW, KE, UG" className="h-10" />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { key: "requireCreator" as const, label: "Creator accounts only", desc: "Monetization requires isCreator" },
              { key: "requireEmailVerified" as const, label: "Require verified email", desc: "User factor" },
              { key: "requirePlatformVerified" as const, label: "Require platform verification", desc: "Verification badge" },
            ].map((row) => (
              <div key={row.key} className="flex items-center justify-between rounded-xl border border-border/60 bg-muted/30 p-3">
                <div className="min-w-0 pr-3">
                  <span className="block text-xs font-bold">{row.label}</span>
                  <span className="text-[10px] text-muted-foreground">{row.desc}</span>
                </div>
                <AdminToggle checked={config[row.key]} onChange={() => setConfig({ ...config, [row.key]: !config[row.key] })} />
              </div>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Enabling/disabling a creator below writes an <strong>audit log entry</strong> (actor, target, timestamp). No
            earnings formula is configured here — the platform does not invent payout amounts.
          </p>
        </AdminCard>
      )}

      <AdminCard className="space-y-4 p-5">
        <AdminCardHeader title="Creators" subtitle="Real performance from platform records, with each creator's monetization status." />
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search @username or name" className="h-10 pl-9" />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-10 rounded-xl border border-border bg-elevated px-3 text-xs font-bold"
          >
            <option value="">All statuses</option>
            <option value="active">Monetized</option>
            <option value="none">Not monetized</option>
            <option value="disabled">Disabled</option>
          </select>
        </div>

        {creators.isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
        ) : (creators.data?.creators ?? []).length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">No creators match this filter.</p>
        ) : (
          <div className="space-y-3">
            {(creators.data?.creators ?? []).map((creator) => (
              <div key={creator.id} className="rounded-xl border border-border/60 bg-muted/20 p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-sm font-bold">
                      {creator.name} · @{creator.username}
                      {creator.verified && <BadgeCheck className="size-3.5 text-primary" />}
                      <span
                        className={
                          creator.monetization.status === "active"
                            ? "rounded-full bg-success/15 px-2 py-0.5 text-[10px] font-extrabold uppercase text-success-foreground"
                            : creator.monetization.status === "disabled"
                              ? "rounded-full bg-danger/15 px-2 py-0.5 text-[10px] font-extrabold uppercase text-danger-foreground"
                              : "rounded-full bg-muted px-2 py-0.5 text-[10px] font-extrabold uppercase text-muted-foreground"
                        }
                      >
                        {creator.monetization.status === "active" ? "monetized" : creator.monetization.status}
                      </span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {formatCount(creator.metrics.followersCount)} esteems · {formatCount(creator.metrics.totalViews)} views ·{" "}
                      {formatCount(creator.metrics.totalLikes)} likes · {creator.metrics.postsCount} posts ·{" "}
                      {creator.metrics.achievementsCount} achievements
                      {creator.location?.country ? ` · ${creator.location.country}${creator.location.district ? `/${creator.location.district}` : ""}` : " · no location"}
                      {" · "}{creator.metrics.accountAgeDays}d old
                    </p>
                    {creator.eligibility.unmet.length > 0 && (
                      <p className="mt-1 text-[11px] text-warning">Unmet: {creator.eligibility.unmet.join(" · ")}</p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {creator.monetization.status !== "active" ? (
                      <Button
                        size="sm"
                        variant="brand"
                        disabled={setStatus.isPending}
                        onClick={() => {
                          if (window.confirm(`Enable monetization for @${creator.username}? This is recorded in the audit log.`)) {
                            setStatus.mutate(
                              { userId: creator.id, action: "enable" },
                              { onSuccess: () => toast.success(`Monetization enabled for @${creator.username}.`) },
                            );
                          }
                        }}
                      >
                        <ToggleLeft className="mr-1.5 size-4" /> Enable
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-danger/40 text-danger"
                        disabled={setStatus.isPending}
                        onClick={() => {
                          const note = window.prompt(`Reason for disabling monetization for @${creator.username}? (recorded in the audit log)`) || "";
                          if (!note.trim()) return;
                          setStatus.mutate(
                            { userId: creator.id, action: "disable", note: note.trim() },
                            { onSuccess: () => toast.success(`Monetization disabled for @${creator.username}.`) },
                          );
                        }}
                      >
                        <ToggleLeft className="mr-1.5 size-4" /> Disable
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </AdminCard>
    </div>
  );
}

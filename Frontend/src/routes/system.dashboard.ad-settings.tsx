import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { motion } from "motion/react";
import {
  Coins,
  Wallet,
  Clock,
  Video,
  ShieldCheck,
  Save,
  Loader2,
  Sparkles,
  Calculator,
  Layers,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSuperadminAdSettings, useUpdateSuperadminAdSettings, AdConfig } from "@/hooks/use-ads";
import { useStaffAdPlacements, useUpdateStaffAdPlacements, type AdPlacementEntry } from "@/hooks/use-staff-modules";
import { formatCount } from "@/lib/format";
import {
  AdminPageHeader,
  AdminCard,
  AdminCardHeader,
  AdminToggle,
} from "@/components/system/AdminUI";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/system/dashboard/ad-settings")({
  component: SuperadminAdSettingsPage,
});

function rwf(n: number) {
  return `${n.toLocaleString()} RWF`;
}

function SettingRow({
  title,
  description,
  checked,
  onToggle,
  tone = "primary",
}: {
  title: string;
  description: string;
  checked: boolean | undefined;
  onToggle: () => void;
  tone?: "primary" | "warning";
}) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-border/60 bg-muted/30 p-4">
      <div className="min-w-0 pr-4">
        <span className="block text-sm font-bold text-foreground">{title}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
          {description}
        </span>
      </div>
      <AdminToggle checked={Boolean(checked)} onChange={onToggle} />
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  hint,
  icon: Icon,
  iconTone = "text-primary",
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  hint?: string;
  icon?: React.ComponentType<{ className?: string }>;
  iconTone?: string;
}) {
  return (
    <div>
      <label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold tracking-wide text-muted-foreground uppercase">
        {Icon && <Icon className={cn("size-3", iconTone)} />}
        {label}
      </label>
      <Input
        type="number"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-11 border-border bg-elevated text-foreground focus-visible:ring-primary/20"
      />
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * Module 2 — advertising placement (location) management: enable/disable
 * placements, edit labels/descriptions and set per-placement minute rates
 * (blank = inherit the global rate).
 */
function PlacementsManager({ globalRwf, globalGp }: { globalRwf: number; globalGp: number }) {
  const { data, isLoading } = useStaffAdPlacements();
  const updatePlacements = useUpdateStaffAdPlacements();
  const [draft, setDraft] = useState<AdPlacementEntry[]>([]);

  useEffect(() => {
    if (data?.placements) setDraft(data.placements);
  }, [data?.placements]);

  const update = (key: string, patch: Partial<AdPlacementEntry>) =>
    setDraft((prev) => prev.map((p) => (p.key === key ? { ...p, ...patch } : p)));

  function save() {
    updatePlacements.mutate(draft, {
      onSuccess: () => toast.success("Advertising placements saved — advertisers see the new catalogue immediately."),
      onError: (err: Error) => toast.error(err.message || "Failed to save placements"),
    });
  }

  return (
    <AdminCard className="space-y-4 p-5 lg:col-span-2">
      <AdminCardHeader
        title={
          <span className="flex items-center gap-2">
            <Layers className="size-4 text-primary" /> Advertising placements
          </span>
        }
        subtitle="Where ads can run, what each placement is for, and its price per minute. Blank rates use the global rates above."
        action={
          <Button variant="brand" size="sm" disabled={updatePlacements.isPending || draft.length === 0} onClick={save}>
            {updatePlacements.isPending ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Save className="mr-1.5 size-3.5" />} Save placements
          </Button>
        }
      />
      {isLoading ? (
        <div className="h-40 animate-pulse rounded-xl bg-muted/50" />
      ) : (
        <div className="space-y-3">
          {draft.map((placement) => (
            <div key={placement.key} className="rounded-xl border border-border/60 bg-muted/20 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="rounded-lg bg-primary/10 px-2.5 py-1 text-xs font-extrabold uppercase text-primary">{placement.key}</span>
                <Input
                  value={placement.label}
                  onChange={(e) => update(placement.key, { label: e.target.value })}
                  className="h-9 min-w-44 flex-1"
                  aria-label={`${placement.key} label`}
                />
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-bold text-muted-foreground">Enabled</span>
                  <AdminToggle checked={placement.enabled} onChange={() => update(placement.key, { enabled: !placement.enabled })} />
                </div>
              </div>
              <Input
                value={placement.description}
                onChange={(e) => update(placement.key, { description: e.target.value })}
                className="mt-2 h-9 text-xs"
                placeholder="Shown to advertisers when they pick this placement"
                aria-label={`${placement.key} description`}
              />
              <div className="mt-2 grid grid-cols-2 gap-3">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 text-[10px] font-bold uppercase text-muted-foreground">RWF / min</span>
                  <Input
                    type="number"
                    min={0}
                    placeholder={String(globalRwf)}
                    value={placement.rwfPerMinute ?? ""}
                    onChange={(e) => update(placement.key, { rwfPerMinute: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })}
                    className="h-9"
                    aria-label={`${placement.key} RWF per minute (blank = global rate)`}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <span className="shrink-0 text-[10px] font-bold uppercase text-muted-foreground">GP / min</span>
                  <Input
                    type="number"
                    min={0}
                    placeholder={String(globalGp)}
                    value={placement.gpPerMinute ?? ""}
                    onChange={(e) => update(placement.key, { gpPerMinute: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })}
                    className="h-9"
                    aria-label={`${placement.key} GP per minute (blank = global rate)`}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </AdminCard>
  );
}

function SuperadminAdSettingsPage() {
  const { data: config, isLoading } = useSuperadminAdSettings();
  const updateSettings = useUpdateSuperadminAdSettings();

  const [form, setForm] = useState<Partial<AdConfig>>({});

  useEffect(() => {
    if (config) {
      setForm(config);
    }
  }, [config]);

  function handleChange(key: keyof AdConfig, value: any) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function handleSave() {
    updateSettings.mutate(form, {
      onSuccess: () => toast.success("Advertising configuration saved successfully!"),
      onError: (err: any) => toast.error(err.message || "Failed to update advertising settings"),
    });
  }

  const currentGpPerMin = Number(form.gpPerMinute) || 2000;
  const currentRwfPerMin = Number(form.rwfPerMinute) || 2000;

  return (
    <div className="space-y-6">
      <AdminPageHeader
        icon={Sparkles}
        title="Ad Settings & Rates"
        description="Superadmin privileges required — configure pricing per advertising minute, Gihanga Points conversion rates, video duration caps, and platform limits."
        accent="warning"
        action={
          <Button variant="brand" size="lg" disabled={updateSettings.isPending} onClick={handleSave}>
            {updateSettings.isPending ? (
              <Loader2 className="mr-2 size-4 animate-spin" />
            ) : (
              <Save className="mr-2 size-4" />
            )}
            Save all changes
          </Button>
        }
      />

      {isLoading ? (
        <div className="space-y-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-44 animate-pulse rounded-2xl bg-muted/50" />
          ))}
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* General Platform Controls */}
          <AdminCard className="space-y-4 p-5">
            <AdminCardHeader
              title={
                <span className="flex items-center gap-2">
                  <ShieldCheck className="size-4 text-primary" /> General platform controls
                </span>
              }
              subtitle="Master switches for the advertising engine"
            />

            <SettingRow
              title="Enable advertising platform"
              description="Master toggle for creating and running ad campaigns platform-wide."
              checked={form.enabled}
              onToggle={() => handleChange("enabled", !form.enabled)}
            />

            <SettingRow
              title="Enable Gihanga Points payment method"
              description="Allows users and creators to pay for ads using their Gihanga Points balance."
              checked={form.pointsEnabled}
              onToggle={() => handleChange("pointsEnabled", !form.pointsEnabled)}
              tone="warning"
            />
          </AdminCard>

          {/* Pricing Engine Config */}
          <AdminCard className="space-y-4 p-5">
            <AdminCardHeader
              title={
                <span className="flex items-center gap-2">
                  <Coins className="size-4 text-warning" /> Advertising pricing per minute
                </span>
              }
              subtitle="What advertisers pay for each minute of exposure"
            />

            <div className="grid grid-cols-2 gap-3.5">
              <NumberField
                label="Points / ad minute"
                icon={Coins}
                iconTone="text-warning"
                value={form.gpPerMinute ?? 2000}
                onChange={(v) => handleChange("gpPerMinute", v)}
                hint={`1 minute = ${formatCount(currentGpPerMin)} GP`}
              />
              <NumberField
                label="RWF / ad minute"
                icon={Wallet}
                value={form.rwfPerMinute ?? 2000}
                onChange={(v) => handleChange("rwfPerMinute", v)}
                hint={`1 minute = ${rwf(currentRwfPerMin)}`}
              />
            </div>

            {/* Live Package Preview */}
            <div className="rounded-xl border border-primary/20 bg-primary-soft/30 p-4">
              <p className="flex items-center gap-1.5 text-xs font-bold text-primary">
                <Calculator className="size-3.5" /> Dynamic package calculation preview
              </p>
              <div className="mt-3 grid grid-cols-3 gap-2.5 text-center text-xs">
                {[10, 30, 60].map((mins) => (
                  <motion.div
                    key={mins}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="rounded-lg border border-border/60 bg-card p-3 shadow-sm"
                  >
                    <span className="block font-bold text-muted-foreground">{mins} minutes</span>
                    <span className="mt-1 block font-bold text-warning tabular-nums">
                      {formatCount(mins * currentGpPerMin)} GP
                    </span>
                    <span className="mt-0.5 block font-bold text-primary tabular-nums">
                      {rwf(mins * currentRwfPerMin)}
                    </span>
                  </motion.div>
                ))}
              </div>
            </div>
          </AdminCard>

          {/* Limits & Video Caps */}
          <AdminCard className="space-y-4 p-5">
            <AdminCardHeader
              title={
                <span className="flex items-center gap-2">
                  <Video className="size-4 text-accent" /> Video & quota limits
                </span>
              }
              subtitle="Upload guardrails for ad creatives"
            />

            <NumberField
              label="Max video ad duration (seconds)"
              icon={Video}
              iconTone="text-accent"
              value={form.maxVideoDurationSeconds ?? 120}
              onChange={(v) => handleChange("maxVideoDurationSeconds", v)}
              hint="Videos longer than this limit will be rejected at upload."
            />

            <div className="grid grid-cols-2 gap-3.5">
              <NumberField
                label="Min quota minutes"
                value={form.minMinutes ?? 1}
                onChange={(v) => handleChange("minMinutes", v)}
              />
              <NumberField
                label="Max quota minutes"
                value={form.maxMinutes ?? 180}
                onChange={(v) => handleChange("maxMinutes", v)}
              />
            </div>
          </AdminCard>

          {/* Campaign Calendar Limits */}
          <AdminCard className="space-y-4 p-5">
            <AdminCardHeader
              title={
                <span className="flex items-center gap-2">
                  <Clock className="size-4 text-info" /> Campaign calendar limits
                </span>
              }
              subtitle="How long campaigns can run and how often they're shown"
            />

            <div className="grid grid-cols-2 gap-3.5">
              <NumberField
                label="Min campaign days"
                value={form.minCampaignDays ?? 1}
                onChange={(v) => handleChange("minCampaignDays", v)}
              />
              <NumberField
                label="Max campaign days"
                value={form.maxCampaignDays ?? 30}
                onChange={(v) => handleChange("maxCampaignDays", v)}
              />
            </div>

            <NumberField
              label="Frequency cap per user (per hour)"
              icon={Clock}
              iconTone="text-info"
              value={form.frequencyCapPerHour ?? 2}
              onChange={(v) => handleChange("frequencyCapPerHour", v)}
              hint="Maximum times the same user sees one ad per hour."
            />
          </AdminCard>

          {/* Module 2 — placement catalogue manager */}
          <PlacementsManager globalRwf={currentRwfPerMin} globalGp={currentGpPerMin} />
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Ban, Coins, Hourglass, Save, Loader2, Video, ShieldCheck } from "lucide-react";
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
  useStaffUploadPricing,
  useUpdateStaffUploadPricing,
  type UploadPricingRule,
} from "@/hooks/use-staff-modules";

export const Route = createFileRoute("/system/dashboard/upload-pricing")({
  component: UploadPricingPage,
});

/**
 * Module 3 — admin configuration for video-upload duration pricing.
 * Defaults ship without currency amounts: admins set the real prices here.
 * The backend always re-derives both the duration and the price — this form
 * only manages the rules.
 */

function minutes(seconds: number) {
  return Math.round(seconds / 60);
}

function UploadPricingPage() {
  const { data, isLoading } = useStaffUploadPricing();
  const updatePricing = useUpdateStaffUploadPricing();
  const [enabled, setEnabled] = useState(true);
  const [freeMinutes, setFreeMinutes] = useState(6);
  const [monetizedUnlimited, setMonetizedUnlimited] = useState(true);
  const [monetizedMinutes, setMonetizedMinutes] = useState(6);
  const [maxMinutes, setMaxMinutes] = useState<number | "">("");
  const [flatRwf, setFlatRwf] = useState(0);
  const [perMinuteRwf, setPerMinuteRwf] = useState(0);

  useEffect(() => {
    if (data?.config) {
      setEnabled(data.config.enabled);
      setFreeMinutes(minutes(data.config.freeSeconds));
      const unlimited = data.config.monetizedFreeSeconds === 0;
      setMonetizedUnlimited(unlimited);
      if (!unlimited) setMonetizedMinutes(minutes(data.config.monetizedFreeSeconds));
      setMaxMinutes(data.config.maxVideoSeconds === null ? "" : minutes(data.config.maxVideoSeconds));
      const first = data.config.rules[0];
      if (first) {
        setFlatRwf(first.flatRwf);
        setPerMinuteRwf(first.perExtraMinuteRwf);
      }
    }
  }, [data?.config]);

  function save() {
    if (freeMinutes < 1) {
      toast.error("The free duration must be at least 1 minute.");
      return;
    }
    const rules: UploadPricingRule[] = [
      { upToSeconds: null, flatRwf: Math.max(0, Math.round(flatRwf)), perExtraMinuteRwf: Math.max(0, Math.round(perMinuteRwf)) },
    ];
    updatePricing.mutate(
      {
        enabled,
        freeSeconds: freeMinutes * 60,
        monetizedFreeSeconds: monetizedUnlimited ? 0 : monetizedMinutes * 60,
        maxVideoSeconds: maxMinutes === "" ? null : Math.max(1, Number(maxMinutes)) * 60,
        rules,
      },
      {
        onSuccess: () => toast.success("Upload pricing saved — changes apply to new uploads immediately."),
        onError: (err: Error) => toast.error(err.message || "Failed to save upload pricing"),
      },
    );
  }

  const pricingConfigured = flatRwf > 0 || perMinuteRwf > 0;

  return (
    <div className="space-y-6">
      <AdminPageHeader
        icon={Video}
        title="Upload Pricing"
        description="Configure the free video duration and pricing for longer uploads. Non-monetized accounts can publish videos up to the free limit; longer videos require a verified payment."
        accent="aqua"
        action={
          <Button variant="brand" size="lg" disabled={updatePricing.isPending} onClick={save}>
            {updatePricing.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}
            Save changes
          </Button>
        }
      />

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-2xl bg-muted/50" />
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          <AdminCard className="space-y-4 p-5">
            <AdminCardHeader
              title={
                <span className="flex items-center gap-2">
                  <ShieldCheck className="size-4 text-aqua-foreground" /> Rule enforcement
                </span>
              }
              subtitle="Whether the free-duration rule applies to video publications"
            />
            <div className="flex items-center justify-between rounded-xl border border-border/60 bg-muted/30 p-4">
              <div className="min-w-0 pr-4">
                <span className="block text-sm font-bold">Enable upload pricing</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  When disabled, videos of any length publish without payment.
                </span>
              </div>
              <AdminToggle checked={enabled} onChange={() => setEnabled((v) => !v)} />
            </div>

            <div className="grid grid-cols-2 gap-3.5">
              <div>
                <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-muted-foreground">
                  Free duration (minutes)
                </label>
                <Input type="number" min={1} value={freeMinutes} onChange={(e) => setFreeMinutes(Number(e.target.value))} className="h-11" />
                <p className="mt-1 text-[11px] text-muted-foreground">Default: 6 minutes (360 s) — fully configurable here.</p>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-muted-foreground">
                  <Hourglass className="mr-1 inline size-3" /> Hard maximum (minutes, optional)
                </label>
                <Input
                  type="number"
                  min={1}
                  placeholder="No cap"
                  value={maxMinutes}
                  onChange={(e) => setMaxMinutes(e.target.value === "" ? "" : Number(e.target.value))}
                  className="h-11"
                />
                <p className="mt-1 text-[11px] text-muted-foreground">Videos beyond this are rejected outright.</p>
              </div>
            </div>
          </AdminCard>

          <AdminCard className="space-y-4 p-5">
            <AdminCardHeader
              title={
                <span className="flex items-center gap-2">
                  <Coins className="size-4 text-warning" /> Pricing for videos beyond the free limit
                </span>
              }
              subtitle="Prices are real currency amounts that YOU set — none are invented by the platform"
            />

            <div className="grid grid-cols-2 gap-3.5">
              <div>
                <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-muted-foreground">Flat fee (RWF)</label>
                <Input type="number" min={0} value={flatRwf} onChange={(e) => setFlatRwf(Number(e.target.value))} className="h-11" />
                <p className="mt-1 text-[11px] text-muted-foreground">Charged once when the video exceeds the limit.</p>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-muted-foreground">Per extra minute (RWF)</label>
                <Input type="number" min={0} value={perMinuteRwf} onChange={(e) => setPerMinuteRwf(Number(e.target.value))} className="h-11" />
                <p className="mt-1 text-[11px] text-muted-foreground">Charged per started minute beyond the free limit.</p>
              </div>
            </div>

            {!pricingConfigured && enabled && (
              <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs text-warning-foreground">
                <Ban className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  Pricing is not configured yet: over-limit uploads are <strong>blocked</strong> (not charged) until you set a
                  real price. Users see a clear explanation.
                </span>
              </div>
            )}

            <div className="rounded-xl border border-primary/20 bg-primary-soft/30 p-4 text-xs">
              <p className="font-bold text-primary">Preview</p>
              <p className="mt-1.5 text-muted-foreground">
                A {freeMinutes + 7}-minute video on a non-monetized account costs{" "}
                <strong className="text-foreground">
                  {(Math.round(flatRwf) + 7 * Math.round(perMinuteRwf)).toLocaleString()} RWF
                </strong>{" "}
                (flat {Math.round(flatRwf).toLocaleString()} + 7 extra minutes × {Math.round(perMinuteRwf).toLocaleString()}).
              </p>
            </div>
          </AdminCard>

          <AdminCard className="space-y-4 p-5 lg:col-span-2">
            <AdminCardHeader
              title="Monetized creators policy"
              subtitle="A separate configurable policy — monetized accounts are NOT assumed unlimited unless you say so"
            />
            <div className="flex items-center justify-between rounded-xl border border-border/60 bg-muted/30 p-4">
              <div className="min-w-0 pr-4">
                <span className="block text-sm font-bold">Monetized creators upload without payment</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  Unchecking this reveals a separate free limit for monetized accounts.
                </span>
              </div>
              <AdminToggle checked={monetizedUnlimited} onChange={() => setMonetizedUnlimited((v) => !v)} />
            </div>
            {!monetizedUnlimited && (
              <div className="max-w-xs">
                <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-muted-foreground">
                  Free duration for monetized creators (minutes)
                </label>
                <Input type="number" min={1} value={monetizedMinutes} onChange={(e) => setMonetizedMinutes(Number(e.target.value))} className="h-11" />
              </div>
            )}
          </AdminCard>
        </div>
      )}
    </div>
  );
}

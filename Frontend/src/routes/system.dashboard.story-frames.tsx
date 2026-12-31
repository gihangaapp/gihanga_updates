import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Crown, Frame as FrameIcon, Gem, Plus, Save, Loader2, Trash2, Pencil } from "lucide-react";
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
  useStaffStoryFrames,
  useCreateStaffStoryFrame,
  useUpdateStaffStoryFrame,
  useDeleteStaffStoryFrame,
  useUpdateStaffStoryPricing,
  type StaffStoryFrame,
} from "@/hooks/use-staff-modules";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/system/dashboard/story-frames")({
  component: StoryFramesPage,
});

/**
 * Module 4 — admin management of the three story frame tiers:
 * Free, Premium and Premium Plus, plus subscription pricing/duration.
 */

const TIER_META = {
  free: { label: "Free", icon: FrameIcon, tone: "text-foreground" },
  premium: { label: "Premium", icon: Crown, tone: "text-primary" },
  premium_plus: { label: "Premium Plus", icon: Gem, tone: "text-aqua-foreground" },
} as const;

function FrameEditor({
  frame,
  onSave,
  onCancel,
  saving,
}: {
  frame: Partial<StaffStoryFrame>;
  onSave: (frame: Partial<StaffStoryFrame>) => void;
  onCancel: () => void;
  saving: boolean;
}) {
  const [draft, setDraft] = useState<Partial<StaffStoryFrame>>(frame);
  return (
    <div className="space-y-3 rounded-xl border border-primary/30 bg-primary-soft/20 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[10px] font-bold uppercase text-muted-foreground">Name</label>
          <Input value={draft.name ?? ""} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="h-9" />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-bold uppercase text-muted-foreground">Frame id (slug)</label>
          <Input
            value={draft.frameId ?? ""}
            disabled={Boolean(draft.id)}
            onChange={(e) => setDraft({ ...draft, frameId: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "") })}
            className="h-9 font-mono text-xs"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-bold uppercase text-muted-foreground">Tier</label>
          <select
            value={draft.tier ?? "free"}
            onChange={(e) => setDraft({ ...draft, tier: e.target.value as StaffStoryFrame["tier"] })}
            className="h-9 w-full rounded-xl border border-border bg-elevated px-2 text-xs font-bold"
          >
            <option value="free">Free</option>
            <option value="premium">Premium</option>
            <option value="premium_plus">Premium Plus</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-bold uppercase text-muted-foreground">Style</label>
          <select
            value={draft.style ?? "ring"}
            onChange={(e) => setDraft({ ...draft, style: e.target.value as StaffStoryFrame["style"] })}
            className="h-9 w-full rounded-xl border border-border bg-elevated px-2 text-xs font-bold"
          >
            <option value="ring">Ring</option>
            <option value="gradient">Gradient</option>
            <option value="glow">Glow</option>
            <option value="double">Double</option>
            <option value="dashed">Dashed</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-bold uppercase text-muted-foreground">Colour</label>
          <div className="flex gap-2">
            <Input value={draft.color ?? ""} onChange={(e) => setDraft({ ...draft, color: e.target.value })} className="h-9" placeholder="#1e5177" />
            <input
              type="color"
              value={/^#[0-9a-fA-F]{6}$/.test(draft.color ?? "") ? draft.color! : "#1e5177"}
              onChange={(e) => setDraft({ ...draft, color: e.target.value })}
              className="size-9 rounded-lg border border-border"
              aria-label="Pick frame colour"
            />
          </div>
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-bold uppercase text-muted-foreground">Second colour (gradients)</label>
          <Input value={draft.colorTo ?? ""} onChange={(e) => setDraft({ ...draft, colorTo: e.target.value })} className="h-9" placeholder="#6fc2ba" />
        </div>
      </div>
      <div>
        <label className="mb-1 block text-[10px] font-bold uppercase text-muted-foreground">Description</label>
        <Input value={draft.description ?? ""} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className="h-9" />
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
        <Button variant="brand" size="sm" disabled={saving} onClick={() => onSave(draft)}>
          {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save frame
        </Button>
      </div>
    </div>
  );
}

function StoryFramesPage() {
  const { data, isLoading } = useStaffStoryFrames();
  const createFrame = useCreateStaffStoryFrame();
  const updateFrame = useUpdateStaffStoryFrame();
  const deleteFrame = useDeleteStaffStoryFrame();
  const updatePricing = useUpdateStaffStoryPricing();

  const [editing, setEditing] = useState<Partial<StaffStoryFrame> | null>(null);
  const [premiumPrice, setPremiumPrice] = useState<number | "">("");
  const [premiumDays, setPremiumDays] = useState<number | "">("");
  const [plusPrice, setPlusPrice] = useState<number | "">("");
  const [plusDays, setPlusDays] = useState<number | "">("");

  useEffect(() => {
    if (data?.pricing) {
      setPremiumPrice(data.pricing.premium.priceRwf ?? "");
      setPremiumDays(data.pricing.premium.days ?? "");
      setPlusPrice(data.pricing.premium_plus.priceRwf ?? "");
      setPlusDays(data.pricing.premium_plus.days ?? "");
    }
  }, [data?.pricing]);

  function savePricing() {
    updatePricing.mutate(
      {
        premium: {
          priceRwf: premiumPrice === "" ? null : Math.max(0, Math.round(premiumPrice)),
          days: premiumDays === "" ? null : Math.max(1, Math.round(premiumDays)),
        },
        premium_plus: {
          priceRwf: plusPrice === "" ? null : Math.max(0, Math.round(plusPrice)),
          days: plusDays === "" ? null : Math.max(1, Math.round(plusDays)),
        },
      },
      {
        onSuccess: () => toast.success("Story subscription pricing saved."),
        onError: (err: Error) => toast.error(err.message || "Failed to save pricing"),
      },
    );
  }

  const frames = data?.frames ?? [];

  return (
    <div className="space-y-6">
      <AdminPageHeader
        icon={FrameIcon}
        title="Story Frames & Subscriptions"
        description="Manage the three-tier story frame catalogue (Free, Premium, Premium Plus) and configure subscription price and duration. Admins and Super Admins can also grant subscriptions manually from User Management."
        accent="primary"
        action={
          <Button variant="brand" size="lg" onClick={() => setEditing({ tier: "free", style: "ring", color: "#1e5177", enabled: true, sortOrder: 0 })}>
            <Plus className="mr-2 size-4" /> New frame
          </Button>
        }
      />

      {editing && (
        <AdminCard className="p-5">
          <AdminCardHeader title={editing.id ? `Edit “${editing.name}”` : "New story frame"} subtitle="Frames are presentation data — colours, style and tier." />
          <div className="mt-3">
            <FrameEditor
              frame={editing}
              saving={createFrame.isPending || updateFrame.isPending}
              onCancel={() => setEditing(null)}
              onSave={(draft) => {
                if (draft.id) {
                  updateFrame.mutate(
                    { id: draft.id, ...(draft.name ? { name: draft.name } : {}), ...(draft.tier ? { tier: draft.tier } : {}), ...(draft.color ? { color: draft.color } : {}), ...(draft.colorTo ? { colorTo: draft.colorTo } : {}), ...(draft.style ? { style: draft.style } : {}), ...(draft.description ? { description: draft.description } : {}) },
                    { onSuccess: () => { setEditing(null); toast.success("Frame updated."); } },
                  );
                } else {
                  createFrame.mutate(
                    { frameId: draft.frameId || "", name: draft.name || "", tier: draft.tier || "free", color: draft.color || "#1e5177", colorTo: draft.colorTo || null, style: draft.style || "ring", description: draft.description || null, enabled: draft.enabled ?? true, sortOrder: draft.sortOrder ?? 0 },
                    { onSuccess: () => { setEditing(null); toast.success("Frame created."); } },
                  );
                }
              }}
            />
          </div>
        </AdminCard>
      )}

      <AdminCard className="space-y-4 p-5">
        <AdminCardHeader title="Subscription pricing" subtitle="Leave blank to keep subscriptions unavailable — no default price is invented." />
        <div className="grid gap-4 sm:grid-cols-2">
          {[
            { tier: "premium" as const, label: "Premium", price: premiumPrice, setPrice: setPremiumPrice, days: premiumDays, setDays: setPremiumDays },
            { tier: "premium_plus" as const, label: "Premium Plus", price: plusPrice, setPrice: setPlusPrice, days: plusDays, setDays: setPlusDays },
          ].map((entry) => (
            <div key={entry.tier} className="rounded-xl border border-border/60 bg-muted/30 p-4">
              <p className={cn("mb-2 flex items-center gap-1.5 text-sm font-bold", TIER_META[entry.tier].tone)}>
                {TIER_META[entry.tier] && (() => { const I = TIER_META[entry.tier].icon; return <I className="size-4" />; })()}
                {entry.label}
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase text-muted-foreground">Price (RWF)</label>
                  <Input type="number" min={0} placeholder="Not configured" value={entry.price} onChange={(e) => entry.setPrice(e.target.value === "" ? "" : Number(e.target.value))} className="h-9" />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase text-muted-foreground">Duration (days)</label>
                  <Input type="number" min={1} placeholder="Not configured" value={entry.days} onChange={(e) => entry.setDays(e.target.value === "" ? "" : Number(e.target.value))} className="h-9" />
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="flex justify-end">
          <Button variant="brand" disabled={updatePricing.isPending} onClick={savePricing}>
            {updatePricing.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />} Save pricing
          </Button>
        </div>
      </AdminCard>

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-2xl bg-muted/50" />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {frames.map((frame) => {
            const Icon = TIER_META[frame.tier].icon;
            return (
              <div key={frame.id} className="rounded-2xl border border-border bg-card p-4">
                <div className="flex items-center gap-3">
                  <span
                    className="grid size-10 shrink-0 place-items-center rounded-xl"
                    style={
                      frame.style === "gradient"
                        ? { background: `linear-gradient(135deg, ${frame.color}, ${frame.colorTo || frame.color})` }
                        : { border: `3px ${frame.style === "dashed" ? "dashed" : "solid"} ${frame.color}` }
                    }
                  >
                    <span className="size-4 rounded-full bg-black/25" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold">{frame.name}</p>
                    <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Icon className="size-3" /> {TIER_META[frame.tier].label} · {frame.frameId}
                    </p>
                  </div>
                  <AdminToggle
                    checked={frame.enabled}
                    onChange={() =>
                      updateFrame.mutate({ id: frame.id, enabled: !frame.enabled })
                    }
                  />
                </div>
                {frame.description && <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{frame.description}</p>}
                <div className="mt-3 flex justify-end gap-1.5">
                  <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setEditing(frame)}>
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-danger"
                    onClick={() => {
                      if (window.confirm(`Delete the frame “${frame.name}”? Stories already published keep their snapshot.`)) {
                        deleteFrame.mutate(frame.id, { onSuccess: () => toast.success("Frame deleted.") });
                      }
                    }}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

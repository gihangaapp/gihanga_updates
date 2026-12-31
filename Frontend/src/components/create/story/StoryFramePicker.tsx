import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, Crown, Gem, Lock, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStoryFrames, useStorySubscriptionQuote, useInitiateStorySubscription, type StoryFrameOption, type StoryFrameTier } from "@/hooks/use-stories";
import { useStorySubscription } from "@/hooks/use-stories";
import { PlatformPaymentDialog } from "@/components/payments/PlatformPaymentDialog";
import { pollSubscriptionPaymentStatus } from "@/hooks/use-upload-payments";
import { cn } from "@/lib/utils";
import { isMomoConfiguredClient } from "@/lib/push-client";

/**
 * Module 4 — story frame picker with the three-tier subscription system.
 *
 * - Free frames are selectable by everyone.
 * - Locked Premium / Premium Plus frames show their required tier and open
 *   the subscription purchase dialog (backend-priced; MoMo or points).
 * - Entitlement is enforced by the backend at publish time — a tampered
 *   client cannot use a locked frame.
 */

const TIER_LABELS: Record<StoryFrameTier, string> = {
  free: "Free",
  premium: "Premium",
  premium_plus: "Premium Plus",
};

/** Preview swatch reproducing the frame styles the viewer renders. */
function FrameSwatch({ frame, selected }: { frame: StoryFrameOption; selected: boolean }) {
  const style: React.CSSProperties =
    frame.style === "gradient"
      ? { background: `linear-gradient(135deg, ${frame.color}, ${frame.colorTo || frame.color})` }
      : { borderColor: frame.color };
  return (
    <div
      className={cn(
        "grid size-14 place-items-center rounded-2xl transition-transform",
        frame.style === "ring" && "border-[3px]",
        frame.style === "double" && "border-[3px] ring-2 ring-inset ring-offset-2",
        frame.style === "dashed" && "border-[3px] border-dashed",
        frame.style === "glow" && "border-[3px] shadow-[0_0_12px_2px]",
        selected && "scale-105",
      )}
      style={{ ...style, ...(frame.style === "glow" ? { boxShadow: `0 0 12px 2px ${frame.color}88` } : {}), ...(frame.style === "double" ? { "--tw-ring-color": `${frame.color}66` } as React.CSSProperties : {}) }}
    >
      <span className="size-6 rounded-full bg-black/20 backdrop-blur-sm" />
    </div>
  );
}

interface SubscriptionDialogState {
  open: boolean;
  tier: "premium" | "premium_plus";
}

export function StoryFramePicker({
  selectedFrameId,
  onSelect,
  onClose,
}: {
  selectedFrameId: string | null;
  onSelect: (frameId: string | null) => void;
  onClose: () => void;
}) {
  const framesQuery = useStoryFrames();
  const subscriptionQuery = useStorySubscription();
  const quoteMutation = useStorySubscriptionQuote();
  const initiateSubscription = useInitiateStorySubscription();
  const [subscriptionDialog, setSubscriptionDialog] = useState<SubscriptionDialogState | null>(null);
  const [quoteLines, setQuoteLines] = useState<{ title: string; priceRwf: number; breakdown: { line: string; value: string }[] } | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);

  const frames = framesQuery.data?.frames ?? [];
  const activeSubscription = subscriptionQuery.data?.subscription ?? null;
  const [momoConfigured, setMomoConfigured] = useState(false);
  useEffect(() => {
    void isMomoConfiguredClient().then(setMomoConfigured);
  }, []);

  const grouped = useMemo(() => {
    const byTier: Record<StoryFrameTier, StoryFrameOption[]> = { free: [], premium: [], premium_plus: [] };
    for (const frame of frames) byTier[frame.tier].push(frame);
    return byTier;
  }, [frames]);

  const openSubscription = async (tier: "premium" | "premium_plus") => {
    setSubscriptionDialog({ open: true, tier });
    setQuoteLoading(true);
    try {
      const quote = await quoteMutation.mutateAsync(tier);
      setQuoteLines({
        title: tier === "premium" ? "Premium story frames" : "Premium Plus story frames",
        priceRwf: quote.priceRwf,
        breakdown: quote.breakdown,
      });
    } catch (error) {
      setSubscriptionDialog(null);
      toast.error(error instanceof Error ? error.message : "Subscriptions are not available yet.");
    } finally {
      setQuoteLoading(false);
    }
  };

  const LockedFrameButton = ({ frame }: { frame: StoryFrameOption }) => (
    <button
      type="button"
      onClick={() => openSubscription(frame.tier === "premium_plus" ? "premium_plus" : "premium")}
      className="group relative flex flex-col items-center gap-1.5 opacity-90"
      title={`${TIER_LABELS[frame.tier]} frame — tap to unlock`}
    >
      <div className="relative">
        <FrameSwatch frame={frame} selected={false} />
        <div className="absolute inset-0 grid place-items-center rounded-2xl bg-black/45">
          <Lock className="size-4 text-white" />
        </div>
      </div>
      <span className="text-[10px] font-bold text-muted-foreground">{frame.name}</span>
      <span className={cn("rounded-full px-1.5 py-0.5 text-[9px] font-extrabold uppercase", frame.tier === "premium" ? "bg-primary/15 text-primary" : "bg-aqua/15 text-aqua-foreground")}>
        {TIER_LABELS[frame.tier]}
      </span>
    </button>
  );

  return (
    <div className="max-h-[70vh] overflow-y-auto rounded-3xl border border-border bg-card p-4 shadow-float">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-xs font-extrabold uppercase tracking-wide text-muted-foreground">Story frames</p>
        <div className="flex items-center gap-2 text-[10px] font-bold">
          {activeSubscription && activeSubscription.tier !== "free" ? (
            <span className="rounded-full bg-primary/15 px-2 py-0.5 text-primary">
              {activeSubscription.tier === "premium" ? "Premium" : "Premium Plus"} · until{" "}
              {activeSubscription.expiresAt ? new Date(activeSubscription.expiresAt).toISOString().slice(0, 10) : "—"}
            </span>
          ) : (
            <span className="text-muted-foreground">Free plan</span>
          )}
          <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" onClick={() => framesQuery.refetch()}>
            Refresh
          </Button>
        </div>
      </div>

      {framesQuery.isLoading && (
        <div className="flex items-center justify-center py-8 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </div>
      )}

      {framesQuery.data && frames.length === 0 && (
        <p className="py-6 text-center text-xs text-muted-foreground">
          No frames yet — administrators can add frame designs in the staff dashboard.
        </p>
      )}

      {(["free", "premium", "premium_plus"] as StoryFrameTier[]).map((tier) =>
        grouped[tier].length > 0 ? (
          <div key={tier} className="mb-4">
            <div className="mb-2 flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wide text-muted-foreground">
              {tier === "premium" && <Crown className="size-3 text-primary" />}
              {tier === "premium_plus" && <Gem className="size-3 text-aqua-foreground" />}
              {TIER_LABELS[tier]}
              {tier !== "free" && <span className="lowercase normal-case">(subscription)</span>}
            </div>
            <div className="flex gap-3 overflow-x-auto pb-1">
              {grouped[tier].map((frame) =>
                frame.locked ? (
                  <LockedFrameButton key={frame.frameId} frame={frame} />
                ) : (
                  <button
                    key={frame.frameId}
                    type="button"
                    onClick={() => onSelect(selectedFrameId === frame.frameId ? null : frame.frameId)}
                    className="flex flex-col items-center gap-1.5"
                    title={frame.description || frame.name}
                  >
                    <div className="relative">
                      <FrameSwatch frame={frame} selected={selectedFrameId === frame.frameId} />
                      {selectedFrameId === frame.frameId && (
                        <div className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">
                          <Check className="size-3" />
                        </div>
                      )}
                    </div>
                    <span className={cn("text-[10px] font-bold", selectedFrameId === frame.frameId ? "text-primary" : "text-muted-foreground")}>
                      {frame.name}
                    </span>
                  </button>
                ),
              )}
            </div>
          </div>
        ) : null,
      )}

      {subscriptionDialog && (
        <PlatformPaymentDialog
          open={subscriptionDialog.open}
          onOpenChange={(open) => setSubscriptionDialog(open ? subscriptionDialog : null)}
          quote={quoteLines}
          momoConfigured={momoConfigured}
          onInitiate={async (method, phoneNumber) => {
            const result = (await initiateSubscription.mutateAsync({
              tier: subscriptionDialog.tier,
              method,
              phoneNumber,
              idempotencyKey: `sub_${subscriptionDialog.tier}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
            })) as { transaction?: { _id: string; status: string }; paid?: boolean; message?: string };
            const transactionId = result.transaction?._id;
            if (result.paid) {
              return { instantPaid: true, ...(result.message ? { message: result.message } : {}) };
            }
            if (!transactionId) {
              throw new Error(result.message || "The subscription payment could not be started.");
            }
            return { transactionId, ...(result.message ? { message: result.message } : {}) };
          }}
          onPollStatus={pollSubscriptionPaymentStatus}
          onCompleted={() => {
            toast.success("Story frames subscription is active!", {
              description: "Premium frames are unlocked for the subscription period.",
            });
            void framesQuery.refetch();
            void subscriptionQuery.refetch();
            setSubscriptionDialog(null);
          }}
        />
      )}

      {quoteLoading && subscriptionDialog && (
        <div className="mt-3 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading the current subscription price…
        </div>
      )}

      <Button variant="outline" className="mt-2 w-full" onClick={onClose}>
        Done
      </Button>
    </div>
  );
}

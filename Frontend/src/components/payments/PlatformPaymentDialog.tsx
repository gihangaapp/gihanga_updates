import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  CheckCircle2,
  Clock,
  Coins,
  CreditCard,
  Loader2,
  ShieldCheck,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { pollSubscriptionPaymentStatus, pollUploadPaymentStatus } from "@/hooks/use-upload-payments";
import { RwandaPhoneInput } from "@/components/ui/rwanda-phone-input";
import { cn } from "@/lib/utils";

/**
 * Module 3/4 — shared backend-priced payment dialog (MTN MoMo or Gihanga
 * Points). The caller supplies the quote lines (ALREADY calculated by the
 * backend) and two initiate callbacks; this dialog handles the flow, status
 * polling and honest failure states. A payment is only reported successful
 * after the backend confirms it — never from a client-side claim.
 */

export interface PaymentQuoteLines {
  title: string;
  priceRwf: number;
  breakdown: { line: string; value: string }[];
}

type PaymentPhase = "select" | "pending" | "completed" | "failed";

interface PlatformPaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  quote: PaymentQuoteLines | null;
  momoConfigured?: boolean;
  /** Returns the pending transaction id (momo) or completes instantly (points). */
  onInitiate: (method: "momo" | "points", phoneNumber?: string) => Promise<{ transactionId?: string; instantPaid?: boolean; message?: string }>;
  onPollStatus?: (transactionId: string, onSettled: (paid: boolean) => void) => void;
  onCompleted: () => void;
}

export function PlatformPaymentDialog({
  open,
  onOpenChange,
  quote,
  momoConfigured = true,
  onInitiate,
  onPollStatus,
  onCompleted,
}: PlatformPaymentDialogProps) {
  const [method, setMethod] = useState<"momo" | "points">("momo");
  const [phone, setPhone] = useState("");
  const [phase, setPhase] = useState<PaymentPhase>("select");
  const [busy, setBusy] = useState(false);
  const [pendingMessage, setPendingMessage] = useState("");
  const settledRef = useRef(false);

  useEffect(() => {
    if (open) {
      setPhase("select");
      setBusy(false);
      settledRef.current = false;
      setPendingMessage("");
    }
  }, [open]);

  const pointsEquivalent = useMemo(() => (quote ? quote.priceRwf * 100 : 0), [quote]);

  if (!quote) return null;

  const start = async () => {
    if (method === "momo" && !phone.trim()) {
      toast.error("Enter the MTN phone number to charge.");
      return;
    }
    setBusy(true);
    try {
      const result = await onInitiate(method, method === "momo" ? phone.trim() : undefined);
      if (result.instantPaid) {
        setPhase("completed");
        onCompleted();
        return;
      }
      if (result.transactionId) {
        setPhase("pending");
        setPendingMessage(result.message || "Check your phone to approve the payment request.");
        const poll = onPollStatus ?? pollUploadPaymentStatus;
        poll(result.transactionId, (paid) => {
          if (settledRef.current) return;
          settledRef.current = true;
          setPhase(paid ? "completed" : "failed");
          if (paid) onCompleted();
        });
      } else {
        // Definitive backend rejection message (e.g. pricing not configured).
        setPhase("select");
        toast.error(result.message || "The payment could not be started.");
      }
    } catch (error) {
      setBusy(false);
      toast.error(error instanceof Error ? error.message : "Payment request failed.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (phase !== "pending") onOpenChange(next); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-primary" /> {quote.title}
          </DialogTitle>
          <DialogDescription>
            All prices are calculated by the platform — this screen cannot change them.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-2xl border border-border bg-elevated p-4">
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Total</span>
              <span className="text-lg font-extrabold text-primary">{quote.priceRwf.toLocaleString()} RWF</span>
            </div>
            <dl className="mt-3 space-y-1.5">
              {quote.breakdown.map((row) => (
                <div key={row.line} className="flex justify-between text-xs">
                  <dt className="text-muted-foreground">{row.line}</dt>
                  <dd className="font-semibold">{row.value}</dd>
                </div>
              ))}
            </dl>
          </div>

          {phase === "select" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setMethod("momo")}
                  disabled={!momoConfigured}
                  className={cn(
                    "flex flex-col items-center gap-2 rounded-2xl border p-4 text-xs font-bold transition-colors",
                    method === "momo" ? "border-primary bg-primary-soft text-primary" : "border-border text-muted-foreground",
                    !momoConfigured && "cursor-not-allowed opacity-40",
                  )}
                  title={momoConfigured ? undefined : "MTN MoMo is not configured on this deployment"}
                >
                  <CreditCard className="size-5" />
                  MTN MoMo
                  {!momoConfigured && <span className="text-[10px] font-medium">unavailable</span>}
                </button>
                <button
                  type="button"
                  onClick={() => setMethod("points")}
                  className={cn(
                    "flex flex-col items-center gap-2 rounded-2xl border p-4 text-xs font-bold transition-colors",
                    method === "points" ? "border-aqua bg-aqua/10 text-aqua-foreground" : "border-border text-muted-foreground",
                  )}
                >
                  <Coins className="size-5" />
                  Gihanga Points
                  <span className="text-[10px] font-medium">{pointsEquivalent.toLocaleString()} pts</span>
                </button>
              </div>

              {method === "momo" && (
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold">MTN phone number</Label>
                  <RwandaPhoneInput value={phone} onValueChange={setPhone} disabled={busy} />
                </div>
              )}

              <Button onClick={start} disabled={busy} className="w-full gradient-brand text-primary-foreground">
                {busy ? <Loader2 className="size-4 animate-spin" /> : `Pay ${quote.priceRwf.toLocaleString()} RWF`}
              </Button>
              <p className="text-center text-[11px] text-muted-foreground">
                Publication unlocks only after the platform verifies your payment.
              </p>
            </>
          )}

          {phase === "pending" && (
            <div className="space-y-3 rounded-2xl border border-warning/40 bg-warning/10 p-4 text-center">
              <Clock className="mx-auto size-6 animate-pulse text-warning" />
              <p className="text-sm font-semibold">{pendingMessage}</p>
              <p className="text-[11px] text-muted-foreground">
                You can close this dialog — the platform verifies every payment on its own before publishing.
              </p>
              <Button variant="outline" className="w-full" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            </div>
          )}

          {phase === "completed" && (
            <div className="space-y-3 rounded-2xl border border-success/40 bg-success/10 p-4 text-center">
              <CheckCircle2 className="mx-auto size-6 text-success" />
              <p className="text-sm font-bold">Payment verified</p>
              <Button className="w-full" onClick={() => onOpenChange(false)}>
                Continue
              </Button>
            </div>
          )}

          {phase === "failed" && (
            <div className="space-y-3 rounded-2xl border border-danger/40 bg-danger/10 p-4 text-center">
              <XCircle className="mx-auto size-6 text-danger" />
              <p className="text-sm font-bold">The payment was not completed</p>
              <p className="text-xs text-muted-foreground">
                Nothing was unlocked. You can try again — no content was published without payment.
              </p>
              <Button variant="outline" className="w-full" onClick={() => setPhase("select")}>
                Try again
              </Button>
            </div>
          )}

          {phase !== "pending" && method === "points" && phase === "select" && (
            <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <TriangleAlert className="size-3.5 text-warning" />
              Points are debited from your wallet atomically and complete instantly.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Convenience wrapper for the story-subscription poller. */
export { pollSubscriptionPaymentStatus as subscriptionPoller, pollUploadPaymentStatus as uploadPoller };

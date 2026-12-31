import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Download, Share2, Smartphone, X } from "lucide-react";

/**
 * Module 7C — PWA install experience.
 *
 * - Detects installability (beforeinstallprompt) and shows an unobtrusive
 *   install button (top bar) + in-app prompt.
 * - Detects when the app already runs installed (display-mode standalone)
 *   and hides all install UI.
 * - For iOS Safari (no beforeinstallprompt), explains the Share → Add to
 *   Home Screen steps.
 * - Purely client-side; install state is persisted in localStorage.
 */

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "gihanga-install-dismissed-at";
const DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // don't nag for a week after dismissal

function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: minimal-ui)").matches ||
    // iOS Safari reports standalone via navigator
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function isIos(): boolean {
  if (typeof window === "undefined") return false;
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent) && !/crios|fxios/i.test(window.navigator.userAgent);
}

export function registerServiceWorker(): void {
  if (typeof window === "undefined") return;
  if (!("serviceWorker" in navigator)) return;
  if (!/^https?:$/.test(window.location.protocol)) return; // no SW on file:// etc.
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((error) => {
      console.warn("[PWA] Service worker registration failed:", error instanceof Error ? error.message : error);
    });
  });
}

/** Top-bar install button (hidden when installed / recently dismissed). */
export function InstallButton({ className }: { className?: string }) {
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isStandalone);
  const [iosHintOpen, setIosHintOpen] = useState(false);
  const [recentlyDismissed, setRecentlyDismissed] = useState(false);

  useEffect(() => {
    const handler = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    const installedHandler = () => setInstalled(true);
    window.addEventListener("appinstalled", installedHandler);

    const dismissedAt = Number(window.localStorage.getItem(DISMISS_KEY) || 0);
    setRecentlyDismissed(Date.now() - dismissedAt < DISMISS_COOLDOWN_MS);
    return () => {
      window.removeEventListener("beforeinstallprompt", handler);
      window.removeEventListener("appinstalled", installedHandler);
    };
  }, []);

  const install = useCallback(async () => {
    if (installEvent) {
      await installEvent.prompt();
      const choice = await installEvent.userChoice;
      if (choice.outcome === "accepted") setInstalled(true);
      setInstallEvent(null);
      return;
    }
    // No prompt available (e.g. iOS) — show platform instructions.
    setIosHintOpen(true);
  }, [installEvent]);

  if (installed) return null;
  if (!installEvent && !isIos()) return null; // browsers without install support stay silent
  if (!installEvent && isIos() && recentlyDismissed) return null;

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className={className}
        onClick={install}
        aria-label="Install Gihanga Updates as an app"
        title="Install Gihanga Updates as an app"
      >
        <Download className="size-4" />
        <span className="hidden sm:inline">Install app</span>
      </Button>

      <Dialog open={iosHintOpen} onOpenChange={setIosHintOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Smartphone className="size-4 text-primary" /> Install Gihanga Updates
            </DialogTitle>
            <DialogDescription asChild>
              <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
                <li>
                  Tap the <Share2 className="inline size-3.5" /> <strong>Share</strong> button in Safari's toolbar.
                </li>
                <li>
                  Scroll and choose <strong>Add to Home Screen</strong>.
                </li>
                <li>
                  Tap <strong>Add</strong> — Gihanga opens full-screen like an app.
                </li>
              </ol>
            </DialogDescription>
          </DialogHeader>
          <Button
            variant="outline"
            className="w-full"
            onClick={() => {
              window.localStorage.setItem(DISMISS_KEY, String(Date.now()));
              setRecentlyDismissed(true);
              setIosHintOpen(false);
            }}
          >
            <X className="size-4" /> Got it
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Lightweight one-time banner after first visits (skippable, dismissable). */
export function InstallBanner() {
  const [visible, setVisible] = useState(false);
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    if (isStandalone()) return;
    const dismissedAt = Number(window.localStorage.getItem(DISMISS_KEY) || 0);
    if (Date.now() - dismissedAt < DISMISS_COOLDOWN_MS) return;

    const handler = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as BeforeInstallPromptEvent);
      setVisible(true);
    };
    window.addEventListener("beforeinstallprompt", handler);
    const installedHandler = () => setVisible(false);
    window.addEventListener("appinstalled", installedHandler);
    return () => {
      window.removeEventListener("beforeinstallprompt", handler);
      window.removeEventListener("appinstalled", installedHandler);
    };
  }, []);

  if (!visible || !installEvent) return null;

  const dismiss = () => {
    window.localStorage.setItem(DISMISS_KEY, String(Date.now()));
    setVisible(false);
  };

  return (
    <div className="fixed inset-x-3 bottom-20 z-50 lg:bottom-4 lg:left-4 lg:right-auto lg:w-96">
      <div className="flex items-center gap-3 rounded-2xl border border-border bg-card/95 p-4 shadow-float backdrop-blur">
        <img src="/icon-192.png" alt="" className="size-10 rounded-xl" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold">Install Gihanga Updates</p>
          <p className="text-xs text-muted-foreground">Full-screen app experience, faster launches.</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="ghost" size="sm" onClick={dismiss} aria-label="Dismiss install suggestion">
            <X className="size-4" />
          </Button>
          <Button
            size="sm"
            className="gradient-brand text-primary-foreground"
            onClick={async () => {
              await installEvent.prompt();
              const choice = await installEvent.userChoice;
              if (choice.outcome === "accepted" || choice.outcome === "dismissed") setVisible(false);
            }}
          >
            <Download className="size-4" /> Install
          </Button>
        </div>
      </div>
    </div>
  );
}

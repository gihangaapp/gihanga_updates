import { useState, useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Eye, Film, Video, X, Camera } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { GAvatar } from "@/components/common/GAvatar";
import { MediaPicker, type MediaFile } from "../MediaPicker";
import { CaptionEditor } from "../CaptionEditor";
import { AudienceSelector, type AudienceOption } from "../AudienceSelector";
import { LocationInput } from "../LocationInput";
import { TagPeopleInput } from "../TagPeopleInput";
import { VideoTrimmer } from "./VideoTrimmer";
import { CoverSelector } from "./CoverSelector";
import { ReelPreview } from "./ReelPreview";
import { UploadProgress, type UploadStage } from "../UploadProgress";
import { UnsavedChangesGuard } from "../UnsavedChangesGuard";
import { saveDraft } from "../DraftManager";
import { useSessionUser } from "@/components/auth/AccountMenu";
import { uploadFile } from "@/lib/api-client";
import { useCreatePost } from "@/hooks/use-posts";
import { api } from "@/lib/api-client";
import { PlatformPaymentDialog } from "@/components/payments/PlatformPaymentDialog";
import { pollUploadPaymentStatus, useUploadPaymentsConfig, formatFreeLimit, type UploadPaymentRequirement } from "@/hooks/use-upload-payments";
import { isMomoConfiguredClient } from "@/lib/push-client";

interface ReelCreatorProps {
  onClose: () => void;
}

type ReelStep = "select" | "editor" | "preview";

export function ReelCreator({ onClose }: ReelCreatorProps) {
  const navigate = useNavigate();
  const { user } = useSessionUser();

  const [videoFile, setVideoFile] = useState<MediaFile | null>(null);
  const [caption, setCaption] = useState("");
  const [location, setLocation] = useState("");
  const [audience, setAudience] = useState<AudienceOption>("public");
  const [commentsEnabled, setCommentsEnabled] = useState(true);
  const [taggedPeople, setTaggedPeople] = useState<string[]>([]);
  const [step, setStep] = useState<ReelStep>("select");

  // Video Editor state
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(120);
  const [coverTimestamp, setCoverTimestamp] = useState(0);

  // Upload & Guard state
  const [showUnsavedGuard, setShowUnsavedGuard] = useState(false);
  const [uploadStage, setUploadStage] = useState<UploadStage | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | undefined>();

  const createPost = useCreatePost();
  const uploadPricingConfig = useUploadPaymentsConfig();
  // Module 3 — reels longer than the free duration need a backend-verified payment.
  const [paymentRequirement, setPaymentRequirement] = useState<UploadPaymentRequirement | null>(null);
  const [momoConfigured, setMomoConfigured] = useState(false);
  useEffect(() => {
    void isMomoConfiguredClient().then(setMomoConfigured);
  }, []);

  const handleVideoSelect = (files: MediaFile[]) => {
    if (files.length > 0) {
      const selected = files[0];
      if (selected) {
        setVideoFile(selected);
        setTrimStart(0);
        setTrimEnd(selected.duration || 120);
      }
      setCoverTimestamp(0);
      setStep("editor");
    }
  };

  const handleSaveDraft = () => {
    if (!videoFile) return;
    saveDraft({
      type: "reel",
      caption,
      location,
      audience,
      commentsEnabled,
      media: [
        {
          fileName: videoFile.file.name,
          mimeType: videoFile.file.type,
          isVideo: true,
        },
      ],
      trimStart,
      trimEnd,
      coverTimestamp,
      tags: Array.from(caption.matchAll(/#(\w+)/g))
        .map((m) => m[1])
        .filter((t): t is string => t !== undefined),
      taggedPeople,
    });
    toast.success("Deed saved to drafts");
    onClose();
  };

  const handlePublish = async () => {
    if (!user || !videoFile) return;
    setUploadStage("preparing");
    setUploadProgress(0);
    setUploadError(undefined);

    try {
      setUploadStage("uploading");
      const uploaded = await uploadFile("reels", videoFile.file, (pct) => setUploadProgress(pct));

      setUploadStage("processing");
      await new Promise((r) => setTimeout(r, 600)); // Processing simulation

      setUploadStage("publishing");
      const tags = Array.from(caption.matchAll(/#(\w+)/g))
        .map((m) => m[1])
        .filter((t): t is string => t !== undefined);

      // ── Module 3: server-measured duration decides whether payment is due ──
      const reelMediaId = uploaded.mediaId ?? uploaded.key ?? null;
      if (reelMediaId) {
        try {
          const quote = await api.get<UploadPaymentRequirement & { alreadyPaid?: boolean }>(
            `/uploads/payments/quote/${reelMediaId}`,
          );
          if (quote.required && quote.reason === "exceeds-free-limit" && !quote.alreadyPaid) {
            if (quote.pricingConfigured && quote.quote && quote.quote.priceRwf > 0) {
              setUploadStage(null);
              setPaymentRequirement({ ...quote, mediaId: reelMediaId });
              return;
            }
            setUploadStage("failed");
            setUploadError(
              `This deed (${Math.floor((quote.durationSeconds ?? 0) / 60)} min) exceeds the free ${formatFreeLimit(quote.freeSeconds)} limit, and upload pricing has not been configured by the administrators yet.`,
            );
            return;
          }
        } catch {
          // Quote unavailable — the publish attempt below re-checks server-side.
        }
      }

      const result = await createPost.mutateAsync({
        kind: "reel",
        body: caption.trim(),
        mediaUrl: uploaded.url,
        mediaKey: uploaded.key,
        location: location.trim() || undefined,
        tags,
        audience,
      });

      if (result?.moderation?.status === "failed") {
        setUploadStage("failed");
        setUploadError(result.moderation.userMessage || "Your deed is saved, but its safety check needs another attempt. We'll retry it automatically.");
        return;
      }
      setUploadStage("completed");
      toast.success(result?.moderation?.status === "processing"
        ? "Your deed is saved and will appear once its safety check is complete."
        : "Deed published successfully!");
      setTimeout(() => {
        onClose();
        navigate({ to: "/reels" });
      }, 1000);
    } catch (err: any) {
      setUploadStage("failed");
      setUploadError(err?.message || "Failed to upload deed.");
    }
  };

  if (!user) return null;

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 p-3 sm:gap-5 sm:p-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-border pb-3 sm:pb-4">
        <div className="flex min-w-0 items-center gap-2">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/20 text-accent">
            <Video className="size-5" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate font-display text-lg font-extrabold tracking-tight">Create Deed</h2>
            <p className="hidden truncate text-xs text-muted-foreground sm:block">Share videos — up to {formatFreeLimit(uploadPricingConfig.data?.isMonetized ? null : uploadPricingConfig.data?.freeSeconds)} free</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {videoFile && (
            <Button variant="ghost" size="sm" onClick={handleSaveDraft}>
              Save Draft
            </Button>
          )}
          <button
            type="button"
            onClick={() => {
              if (videoFile && !uploadStage) setShowUnsavedGuard(true);
              else onClose();
            }}
            className="press grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-muted"
          >
            <X className="size-5" />
          </button>
        </div>
      </div>

      {step === "preview" && videoFile ? (
        <ReelPreview
          user={user}
          videoUrl={videoFile.previewUrl}
          caption={caption}
          onEdit={() => setStep("editor")}
          onPublish={handlePublish}
          isPublishing={uploadStage !== null}
        />
      ) : !videoFile ? (
        /* Video Entry Options */
        <div className="flex flex-col gap-6 py-8 items-center text-center">
          <div className="grid size-20 place-items-center rounded-full bg-accent/15 text-accent animate-pulse">
            <Film className="size-10" />
          </div>
          <div>
            <h3 className="text-base font-bold">Select a video for your Deed</h3>
            <p className="text-xs text-muted-foreground mt-1 max-w-sm">
              Deeds work best with portrait (9:16) videos. Longer videos show their price before publishing.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 w-full max-w-md">
            <MediaPicker
              accept="videos"
              maxDurationSeconds={uploadPricingConfig.data?.maxVideoSeconds ?? undefined}
              files={[]}
              onChange={handleVideoSelect}
              className="flex-1 h-32"
            />
          </div>
        </div>
      ) : (
        /* Video Editor & Composer Workspace */
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left Column: Trimmer & Cover */}
          <div className="flex flex-col gap-4 lg:col-span-6">
            <VideoTrimmer
              videoUrl={videoFile.previewUrl}
              duration={videoFile.duration || 120}
              trimStart={trimStart}
              trimEnd={trimEnd}
              onTrimChange={(start, end) => {
                setTrimStart(start);
                setTrimEnd(end);
              }}
            />
            <CoverSelector
              videoUrl={videoFile.previewUrl}
              duration={videoFile.duration || 120}
              selectedTimestamp={coverTimestamp}
              onSelectTimestamp={setCoverTimestamp}
            />
          </div>

          {/* Right Column: Details & Publish */}
          <div className="flex flex-col gap-4 lg:col-span-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <GAvatar user={user} size="xs" />
                <span className="text-xs font-bold">{user.name}</span>
              </div>
              <AudienceSelector value={audience} onChange={setAudience} compact />
            </div>

            <CaptionEditor
              value={caption}
              onChange={setCaption}
              placeholder="Describe your deed. Use #tags to reach more people…"
              className="rounded-2xl border border-border p-3 bg-surface"
            />

            <LocationInput value={location} onChange={setLocation} />
            <TagPeopleInput taggedUsers={taggedPeople} onChange={setTaggedPeople} />

            <div className="flex items-center justify-between rounded-xl border border-border/60 p-3 bg-surface">
              <span className="text-xs font-semibold">Allow comments</span>
              <Switch checked={commentsEnabled} onCheckedChange={setCommentsEnabled} />
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-border mt-auto">
              <Button variant="outline" onClick={() => setStep("preview")} className="gap-1.5">
                <Eye className="size-4" />
                Preview Deed
              </Button>
              <Button variant="brand" onClick={handlePublish}>
                Publish Deed
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Upload Progress Overlay */}
      {uploadStage && (
        <UploadProgress
          stage={uploadStage}
          progress={uploadProgress}
          error={uploadError}
          onRetry={handlePublish}
          onCancel={() => setUploadStage(null)}
          onDone={() => {
            setUploadStage(null);
            onClose();
          }}
        />
      )}

      {/* Guard */}
      <UnsavedChangesGuard
        open={showUnsavedGuard}
        onSaveDraft={handleSaveDraft}
        onDiscard={() => {
          setShowUnsavedGuard(false);
          onClose();
        }}
        onContinue={() => setShowUnsavedGuard(false)}
      />
      {/* Module 3 — upload payment (backend-priced, MoMo or points) */}
      <PlatformPaymentDialog
        open={Boolean(paymentRequirement)}
        onOpenChange={(open) => {
          if (!open) setPaymentRequirement(null);
        }}
        quote={
          paymentRequirement?.quote
            ? {
                title: "Long video upload",
                priceRwf: paymentRequirement.quote.priceRwf,
                breakdown: paymentRequirement.quote.breakdown,
              }
            : null
        }
        momoConfigured={momoConfigured}
        onInitiate={async (method, phoneNumber) => {
          if (!paymentRequirement?.mediaId) throw new Error("Missing media reference.");
          const result = await api.post<{ transaction?: { _id: string }; paid?: boolean; message?: string }>(
            "/uploads/payments/initiate",
            {
              mediaId: paymentRequirement.mediaId,
              method,
              phoneNumber,
              idempotencyKey: `upload_${paymentRequirement.mediaId}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
            },
          );
          const transactionId = result.transaction?._id;
          if (result.paid) return { instantPaid: true, ...(result.message ? { message: result.message } : {}) };
          if (!transactionId) throw new Error(result.message || "The payment could not be started.");
          return { transactionId, ...(result.message ? { message: result.message } : {}) };
        }}
        onPollStatus={pollUploadPaymentStatus}
        onCompleted={() => {
          toast.success("Payment verified — publishing your deed.");
          setPaymentRequirement(null);
          void handlePublish();
        }}
      />
    </div>
  );
}

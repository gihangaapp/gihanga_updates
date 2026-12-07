/**
 * Achievement Badge Row — renders ALL configured badges (locked + unlocked)
 * in two visually distinct groups separated by a thin divider:
 *
 *   [★ Red  ★ Gold  ★ Blue]  │  [◆ Red  ◆ Green  ◆ Blue]  │  [♛ Gihanga]
 *        Stars (esteems)            Diamonds (views)
 *
 * Each badge is a button that opens a Radix Popover with the detail panel.
 * Locked badges are outlined silhouettes; unlocked badges are filled — but
 * the earned/locked state is NEVER communicated by color alone (each badge
 * also carries an accessible label and the popover states it explicitly).
 *
 * Placement: directly below the profile bio/stats, before the action buttons
 * (matches the supplied wireframe). Responsive: wraps on small screens, never
 * overflows horizontally. All groups stay on ONE horizontal line (no wrapping) at every width; badges scale down on narrow screens.
 */
import { useState } from "react";
import { BadgeState, BadgeProgress } from "@/lib/api-client";
import { BadgeIconSvg, resolveBadgeColor } from "./badge-icons";
import { AchievementBadgeDetail } from "./AchievementBadgeDetail";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { formatCount } from "@/lib/format";

interface AchievementBadgeRowProps {
  /** All configured badges for this profile (locked + unlocked). */
  badges: BadgeState[];
  /** When the viewer is the profile owner, the detailed progress (current/remaining/%). */
  progress?: BadgeProgress[] | undefined;
  /** Whether to show skeleton placeholders while loading. */
  isLoading?: boolean | undefined;
}

function BadgeButton({
  badge,
  progress,
}: {
  badge: BadgeState;
  progress?: BadgeProgress[] | undefined;
}) {
  const [open, setOpen] = useState(false);
  const { value: colorValue } = resolveBadgeColor(badge.color);

  const detailed = progress?.find((p) => p.achievementId === badge.achievementId);
  const thresholdLabel =
    badge.threshold >= 1_000_000
      ? `${badge.threshold / 1_000_000}M`
      : badge.threshold >= 1_000
        ? `${badge.threshold / 1_000}K`
        : String(badge.threshold);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${badge.name} — ${badge.earned ? "earned" : "locked"}: ${thresholdLabel} ${badge.metric}`}
          className={cn(
            "press group flex min-w-0 shrink flex-col items-center gap-1 rounded-xl px-0.5 py-1.5 outline-none sm:gap-1.5 sm:px-2",
            "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            "transition-transform hover:-translate-y-0.5",
          )}
        >
          <span
            className={cn(
              "grid place-items-center rounded-full p-0.5 transition-all",
              badge.earned && "drop-shadow-sm",
            )}
            style={
              badge.earned
                ? {
                    filter: `drop-shadow(0 2px 6px color-mix(in srgb, ${colorValue} 25%, transparent))`,
                  }
                : undefined
            }
          >
            <BadgeIconSvg
              icon={badge.icon}
              color={badge.color}
              filled={badge.earned}
              size={38}
              className="size-[clamp(22px,7.2vw,38px)]"
            />
          </span>
          <span className="flex flex-col items-center leading-none">
            <span
              className={cn(
                "whitespace-nowrap text-[clamp(8.5px,2.7vw,11px)] font-extrabold tabular-nums",
                badge.earned ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {thresholdLabel}
            </span>
            <span className="whitespace-nowrap text-[clamp(6px,2vw,9px)] uppercase tracking-normal text-muted-foreground sm:tracking-wide">
              {badge.metric === "followers" ? "esteems" : "views"}
            </span>
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="center"
        sideOffset={8}
        className="w-auto border-border bg-popover p-3 text-popover-foreground shadow-float"
      >
        <AchievementBadgeDetail badge={badge} progress={detailed} />
      </PopoverContent>
    </Popover>
  );
}

function BadgeSkeleton() {
  return (
    <div className="flex flex-col items-center gap-1.5 px-0.5 py-1.5 sm:px-2">
      <div className="size-[clamp(22px,7.2vw,38px)] animate-pulse rounded-full bg-muted" />
      <div className="h-2.5 w-6 animate-pulse rounded bg-muted" />
    </div>
  );
}

export function AchievementBadgeRow({ badges, progress, isLoading }: AchievementBadgeRowProps) {
  if (isLoading) {
    return (
      <div
        className="flex w-full flex-nowrap items-center justify-between gap-0.5 sm:justify-start sm:gap-2"
        aria-busy="true"
        aria-label="Loading achievements"
      >
        <BadgeSkeleton />
        <BadgeSkeleton />
        <BadgeSkeleton />
        <span className="mx-1 h-8 w-px bg-border" aria-hidden />
        <BadgeSkeleton />
        <BadgeSkeleton />
        <BadgeSkeleton />
        <span className="mx-0.5 h-8 w-px bg-border" aria-hidden />
        <BadgeSkeleton />
      </div>
    );
  }

  if (!badges || badges.length === 0) return null;

  const stars = badges.filter((b) => b.category === "stars");
  const diamonds = badges.filter((b) => b.category === "diamonds");
  const crowns = badges.filter((b) => b.category === "crowns");

  return (
    <section
      aria-label="Achievement badges"
      className="flex w-full max-w-full flex-nowrap items-start justify-between gap-0.5 sm:justify-start sm:gap-1.5"
    >
      {stars.length > 0 && (
        <div
          className="flex min-w-0 flex-nowrap items-center gap-0 sm:gap-0.5"
          role="group"
          aria-label="Gihanga Stars — esteem milestones"
        >
          {stars.map((b) => (
            <BadgeButton key={b.achievementId} badge={b} progress={progress} />
          ))}
        </div>
      )}
      {stars.length > 0 && diamonds.length > 0 && (
        <span className="mx-0.5 h-10 w-px shrink-0 self-center bg-border sm:mx-1" aria-hidden />
      )}
      {diamonds.length > 0 && (
        <div
          className="flex min-w-0 flex-nowrap items-center gap-0 sm:gap-0.5"
          role="group"
          aria-label="Gihanga Diamonds — view milestones"
        >
          {diamonds.map((b) => (
            <BadgeButton key={b.achievementId} badge={b} progress={progress} />
          ))}
        </div>
      )}
      {crowns.length > 0 && (
        <>
          <span className="mx-0.5 h-10 w-px shrink-0 self-center bg-border sm:mx-1" aria-hidden />
          <div
            className="flex min-w-0 flex-nowrap items-center rounded-2xl bg-gradient-to-b from-[oklch(0.58_0.23_300/0.14)] to-transparent ring-1 ring-[oklch(0.58_0.23_300/0.35)]"
            role="group"
            aria-label="Gihanga Crown — top esteem milestone"
          >
            {crowns.map((b) => (
              <BadgeButton key={b.achievementId} badge={b} progress={progress} />
            ))}
          </div>
        </>
      )}
      {badges.some((b) => b.earned) && (
        <p className="sr-only">
          Earned:{" "}
          {badges
            .filter((b) => b.earned)
            .map((b) => b.name)
            .join(", ")}
          . Locked:{" "}
          {badges
            .filter((b) => !b.earned)
            .map((b) => `${b.name} (${formatCount(b.threshold)} ${b.metric})`)
            .join(", ")}
          .
        </p>
      )}
    </section>
  );
}

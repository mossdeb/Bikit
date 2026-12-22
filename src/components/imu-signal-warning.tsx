"use client";

import { TriangleAlert } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useProDict } from "@/components/pro-locale";
import { cn } from "@/lib/utils";

/**
 * The warning beside a suspension sensor whose reading never left the end of
 * its range (by request, 2026-12-22; the rule is `suspensionStuckAtEnd`).
 * The trace is still drawn: this says not to trust it, and what to check.
 * A popover and not a tooltip, so a finger can open it.
 */
export function ImuSignalWarning({
  label,
  compact = false,
  className,
}: {
  /** The series' name, "Garfo". */
  label: string;
  /** The icon alone, where the line under the name already says it. */
  compact?: boolean;
  className?: string;
}) {
  const t = useProDict().analysis.noSignal;
  return (
    <Popover>
      <PopoverTrigger
        aria-label={t.about(label)}
        className={cn(
          "flex shrink-0 cursor-pointer items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap text-amber-700 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 dark:text-amber-400",
          compact
            ? "size-6 rounded-full hover:bg-amber-500/15"
            : "h-6 rounded-[6px] bg-amber-500/15 px-2 hover:bg-amber-500/25",
          className,
        )}
      >
        <TriangleAlert className="size-3.5" aria-hidden />
        {!compact && t.short}
      </PopoverTrigger>
      <PopoverContent align="start" className="p-4">
        <p className="text-sm font-semibold">{t.title(label)}</p>
        <p className="mt-1.5 text-sm text-muted-foreground">{t.text}</p>
      </PopoverContent>
    </Popover>
  );
}

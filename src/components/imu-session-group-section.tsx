"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ChevronUp, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Collapsible } from "@/components/collapsible";
import { ConfirmActionButton } from "@/components/delete-confirm-button";
import { useProDict } from "@/components/pro-locale";
import { deleteImuSessionGroup } from "@/lib/actions/imu";

/**
 * Whether a group is folded, remembered in this browser. Read through
 * `useSyncExternalStore` and not in an effect: the server renders every
 * group open, the first client render must agree with it, and the stored
 * answer takes over on the client without a second render's flash.
 * Absent, unreadable, or a private window → the group's default: since
 * 2026-12-18 (by request) only the first group opens, the rest folded.
 */
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
function readOpen(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v !== "0";
  } catch {
    return fallback;
  }
}
function writeOpen(key: string, open: boolean) {
  try {
    localStorage.setItem(key, open ? "1" : "0");
  } catch {
    // Nothing to remember in; the section still toggles for this render.
  }
  for (const listener of listeners) listener();
}

/** A folder — supplied art (2026-12-15), in `currentColor`. The stroke is
 * 8 in the 104-wide box, not the file's 4: drawn at 22px that paints about
 * 1.7px, the weight of the semibold title beside it, where 4 left a
 * hairline. `overflow-visible` keeps the half of the stroke that falls
 * outside the box. */
function FolderIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 104 91"
      fill="none"
      className={cn("overflow-visible", className)}
      aria-hidden="true"
    >
      <path
        d="M56.8149 11.4888C56.8149 6.24827 52.5666 2 47.3261 2H11.4887C6.24825 2 2 6.24825 2 11.4887V78.7325C2 83.973 6.24825 88.2212 11.4887 88.2212H92.5113C97.7517 88.2212 102 83.973 102 78.7325V29.6706C102 24.4301 97.7517 20.1819 92.5113 20.1819H65.508C60.7069 20.1819 56.8149 16.2898 56.8149 11.4888Z"
        stroke="currentColor"
        strokeWidth="8"
        strokeMiterlimit="10"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * One group of the sessions list: a header that names the outing — "Group ·
 * Fonte Ferrea · 9/6/26" — with the cards folded under it. The fold is the
 * whole point: a list of forty recordings across eight outings is eight
 * lines, and the one you came for opens.
 *
 * An EMPTY group shows a trash can instead of a fold: groups are never swept
 * when their last session goes, so the rider closes the day by hand.
 */
export function ImuSessionGroupSection({
  storageKey,
  title,
  day,
  count,
  deletableGroup,
  defaultOpen = false,
  children,
}: {
  /** Open until the rider folds it: the list's first group only. */
  defaultOpen?: boolean;
  /** Stable per group; the fold state is remembered under it. */
  storageKey: string;
  title: string;
  /** The group's day, already formatted — after the name in the regular
   * weight (by request, 2026-12-15). */
  day?: string;
  count: number;
  /** Set for a real, empty group: the trash can deletes it. */
  deletableGroup?: { id: string; name: string };
  children: ReactNode;
}) {
  const key = `bikit_imu_group_open:${storageKey}`;
  const open = useSyncExternalStore(
    subscribe,
    () => readOpen(key, defaultOpen),
    () => defaultOpen,
  );
  const router = useRouter();
  const t = useProDict();
  const [error, setError] = useState<string | null>(null);

  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => writeOpen(key, !open)}
          aria-expanded={open}
          disabled={count === 0}
          className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 py-2 text-left disabled:cursor-default"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {/* A real group's mark, in place of the word "Group" (by
                request, 2026-12-15); "No group" has none. */}
            {deletableGroup && (
              <FolderIcon className="h-[19px] w-[22px] shrink-0" />
            )}
            <span className="truncate font-display text-xl font-semibold">
              {title}
              {day && <span className="font-normal"> · {day}</span>}
            </span>
          </span>
          {count > 0 && (
            <span className="flex shrink-0 items-center gap-3">
              {/* How many are folded under this line — the one fact a
                  closed group would otherwise hide. Muted, tabular, and
                  in the mockup's brackets. */}
              <span className="text-base font-normal text-muted-foreground tabular-nums">
                ({count})
              </span>
              <ChevronUp
                className={cn(
                  "size-5 text-foreground transition-transform duration-300 motion-reduce:transition-none",
                  !open && "rotate-180",
                )}
                aria-hidden
              />
            </span>
          )}
        </button>
        {deletableGroup && count === 0 && (
          <ConfirmActionButton
            title={t.sessions.group.deleteTitle}
            description={t.sessions.group.deleteDescription(
              deletableGroup.name,
            )}
            confirmLabel={t.common.delete}
            cancelLabel={t.common.cancel}
            triggerAriaLabel={t.sessions.group.deleteAria(deletableGroup.name)}
            triggerClassName="flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            triggerContent={<Trash2 className="size-4" />}
            action={async () => {
              const result = await deleteImuSessionGroup(deletableGroup.id);
              if (result.status === "error") setError(result.message);
              else router.refresh();
            }}
          />
        )}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {count === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-5 py-6 text-center text-sm text-muted-foreground">
          {t.sessions.group.empty}
        </p>
      ) : (
        <Collapsible show={open}>
          <div className="space-y-[22px] pt-2 pb-2">{children}</div>
        </Collapsible>
      )}
    </section>
  );
}

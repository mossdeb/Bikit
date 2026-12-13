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
 * Absent, unreadable, or a private window → open.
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
function readOpen(key: string): boolean {
  try {
    return localStorage.getItem(key) !== "0";
  } catch {
    return true;
  }
}
function writeOpen(key: string, open: boolean) {
  try {
    if (open) localStorage.removeItem(key);
    else localStorage.setItem(key, "0");
  } catch {
    // Nothing to remember in; the section still toggles for this render.
  }
  for (const listener of listeners) listener();
}

/**
 * One group of the sessions list: a header that names the outing — "Group ·
 * Fonte Ferrea · 9/6/26" — with the cards folded under it. The fold is the
 * whole point: a list of forty recordings across eight outings is eight
 * lines, and the one you came for opens.
 *
 * A real group carries a trash can beside its fold: groups are never swept
 * when their last session goes, so the rider closes the day by hand — and
 * since 2026-12-13 a group with sessions can go with them, after a
 * confirmation that says how many.
 */
export function ImuSessionGroupSection({
  storageKey,
  title,
  count,
  deletableGroup,
  children,
}: {
  /** Stable per group; the fold state is remembered under it. */
  storageKey: string;
  title: string;
  count: number;
  /** Set for a real group: the trash can deletes it, sessions included. */
  deletableGroup?: { id: string; name: string };
  children: ReactNode;
}) {
  const key = `bikit_imu_group_open:${storageKey}`;
  const open = useSyncExternalStore(
    subscribe,
    () => readOpen(key),
    () => true,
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
          <span className="truncate font-display text-xl font-semibold">
            {title}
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
        {deletableGroup && (
          <ConfirmActionButton
            title={t.sessions.group.deleteTitle}
            description={
              count === 0
                ? t.sessions.group.deleteDescription(deletableGroup.name)
                : t.sessions.group.deleteWithSessionsDescription(
                    deletableGroup.name,
                    count,
                  )
            }
            confirmLabel={t.common.delete}
            cancelLabel={t.common.cancel}
            triggerAriaLabel={t.sessions.group.deleteAria(deletableGroup.name)}
            triggerClassName="flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            triggerContent={<Trash2 className="size-4" />}
            action={async () => {
              const result = await deleteImuSessionGroup(deletableGroup.id, {
                withSessions: count > 0,
              });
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

"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ChevronUp, Pencil, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Collapsible } from "@/components/collapsible";
import { ConfirmActionButton } from "@/components/delete-confirm-button";
import { SessionsDownloadButton } from "@/components/imu-sessions-download";
import { useProDict } from "@/components/pro-locale";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  deleteImuSessionGroup,
  renameImuSessionGroup,
} from "@/lib/actions/imu";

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

/** The pencil beside a group's date, and the dialog it opens: the name and
 * nothing else (by request, 2026-12-24). It shows with the pointer on the
 * line (by request, 2026-12-27) or the keyboard on it; a touch screen, which
 * has no hover, always shows it. */
function RenameGroup({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const t = useProDict();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unchanged = !draft.trim() || draft.trim() === name;

  async function save() {
    if (busy || unchanged) return;
    setBusy(true);
    setError(null);
    const result = await renameImuSessionGroup({ groupId: id, name: draft });
    setBusy(false);
    if (result.status === "error") {
      setError(result.message);
      return;
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setDraft(name);
          setError(null);
        }
      }}
    >
      <DialogTrigger
        aria-label={t.sessions.group.renameAria(name)}
        className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/head:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100"
      >
        <Pencil className="size-4" aria-hidden />
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.sessions.group.renameTitle}</DialogTitle>
          <DialogDescription className="mt-1">
            {t.sessions.group.renameDescription}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={`group-rename-${id}`}>
              {t.sessions.group.renameLabel}
            </Label>
            <Input
              id={`group-rename-${id}`}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button
            type="submit"
            className="w-full"
            variant="inverted"
            disabled={busy || unchanged}
          >
            {busy ? t.common.saving : t.common.save}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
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
  sessionIds,
  group,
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
  /** The group's sessions, in the list's order. */
  sessionIds: string[];
  /** Set for a real group, not "No group": the pencil renames it and, once
   * empty, the trash can deletes it. */
  group?: { id: string; name: string };
  children: ReactNode;
}) {
  const count = sessionIds.length;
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
      <div className="group/head flex items-center">
        <button
          type="button"
          onClick={() => writeOpen(key, !open)}
          aria-expanded={open}
          disabled={count === 0}
          className="flex min-w-0 cursor-pointer items-center py-2 text-left disabled:cursor-default"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {/* A real group's mark, in place of the word "Group" (by
                request, 2026-12-15); "No group" has none. */}
            {group && <FolderIcon className="h-[19px] w-[22px] shrink-0" />}
            <span className="truncate font-display text-xl font-semibold">
              {title}
              {day && <span className="font-normal"> · {day}</span>}
            </span>
          </span>
          {count > 0 && <span className="sr-only"> ({count})</span>}
        </button>
        {group && (
          <span className="ml-1 flex shrink-0">
            <RenameGroup id={group.id} name={group.name} />
          </span>
        )}
        {/* The rest of the line folds the group too: the pencil stands
            between the two halves, and a button cannot hold another. The
            first half is the one the keyboard and screen readers get. */}
        <button
          type="button"
          onClick={() => writeOpen(key, !open)}
          disabled={count === 0}
          tabIndex={-1}
          aria-hidden
          className="flex min-w-3 flex-1 cursor-pointer items-center justify-end self-stretch py-2 pl-3 disabled:cursor-default"
        >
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
        {group && count > 0 && (
          <span className="ml-3 flex shrink-0 empty:hidden">
            <SessionsDownloadButton
              sessionIds={sessionIds}
              zipName={day ? `${title} ${day}` : title}
              iconOnly
              label={t.sessions.download.group(title)}
              onError={setError}
            />
          </span>
        )}
        {group && count === 0 && (
          <ConfirmActionButton
            title={t.sessions.group.deleteTitle}
            description={t.sessions.group.deleteDescription(group.name)}
            confirmLabel={t.common.delete}
            cancelLabel={t.common.cancel}
            triggerAriaLabel={t.sessions.group.deleteAria(group.name)}
            triggerClassName="flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            triggerContent={<Trash2 className="size-4" />}
            action={async () => {
              const result = await deleteImuSessionGroup(group.id);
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

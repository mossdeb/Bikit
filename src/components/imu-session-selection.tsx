"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, FolderInput, ListChecks, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { ConfirmActionButton } from "@/components/delete-confirm-button";
import { SessionsDownloadButton } from "@/components/imu-sessions-download";
import { useAdminUi } from "@/components/admin-ui";
import { useProDict, useProLocale } from "@/components/pro-locale";
import { deleteImuSessions, moveImuSessionsToGroup } from "@/lib/actions/imu";
import {
  NEW_GROUP,
  groupFormValid,
  groupLabel,
  groupRefFromForm,
  localDay,
  type ImuGroupOption,
} from "@/lib/imu/groups";

/**
 * The sessions list's multi-select (by request, 2026-12-15): a switch in the
 * page's header turns it on, every card then answers a click by joining or
 * leaving the selection instead of opening, and a bar at the foot offers
 * what can be done to the chosen ones — change their group, or delete them.
 * The list itself stays a server component; only these pieces are client.
 */
interface Selection {
  selecting: boolean;
  selected: ReadonlySet<string>;
  setSelecting: (on: boolean) => void;
  toggle: (id: string) => void;
}

const SelectionContext = createContext<Selection | null>(null);

function useSelection(): Selection {
  const value = useContext(SelectionContext);
  if (!value) throw new Error("Session selection used outside its provider.");
  return value;
}

export function SessionSelectionProvider({
  allIds,
  groups,
  children,
}: {
  /** Every session on the page, in the list's order: "select all". */
  allIds: string[];
  /** The account's groups, newest first, for "change group". */
  groups: ImuGroupOption[];
  children: ReactNode;
}) {
  const [selecting, setSelectingState] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const setSelecting = (on: boolean) => {
    setSelectingState(on);
    if (!on) setSelected(new Set());
  };
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <SelectionContext.Provider
      value={{ selecting, selected, setSelecting, toggle }}
    >
      {/* `group/select` lets the server-rendered list react to the mode
          without becoming client code: the cards' trash cans step aside
          and the list leaves room at its foot for the bar. */}
      <div className="group/select" data-selecting={selecting || undefined}>
        {children}
      </div>
      {selecting && (
        <SelectionBar
          allIds={allIds}
          groups={groups}
          selected={selected}
          onSelect={setSelected}
          onDone={() => setSelecting(false)}
        />
      )}
    </SelectionContext.Provider>
  );
}

/** The header's switch: a round icon beside "Import session". */
export function SessionSelectToggle() {
  const t = useProDict().sessions.select;
  const { selecting, setSelecting } = useSelection();
  const label = selecting ? t.stop : t.start;
  return (
    <button
      type="button"
      onClick={() => setSelecting(!selecting)}
      aria-pressed={selecting}
      aria-label={label}
      title={label}
      className={cn(
        "flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors",
        // Bare until hovered (by request, 2026-12-15); lime while on.
        selecting
          ? "bg-primary text-primary-foreground"
          : "text-foreground hover:bg-card",
      )}
    >
      {selecting ? <X className="size-5" /> : <ListChecks className="size-5" />}
    </button>
  );
}

/**
 * Laid over a card while selecting: the whole card becomes the box's
 * button, above the link that would open it and the trash can, and the
 * box sits where the trash can was.
 */
export function SessionSelectOverlay({
  sessionId,
  name,
}: {
  sessionId: string;
  name: string;
}) {
  const t = useProDict().sessions.select;
  const { selecting, selected, toggle } = useSelection();
  if (!selecting) return null;
  const on = selected.has(sessionId);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={t.toggle(name)}
      onClick={() => toggle(sessionId)}
      className={cn(
        "absolute inset-0 z-20 cursor-pointer rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring",
        // Inside the card's edge: the group's fold clips anything drawn
        // outside it, which left the ring on the top and foot only.
        on && "bg-primary/10 ring-1 ring-primary ring-inset",
      )}
    >
      <span
        className={cn(
          "absolute top-4 right-4 flex size-6 items-center justify-center rounded-md border-2 transition-colors",
          on
            ? "border-primary bg-primary text-primary-foreground"
            : "border-muted-foreground/60 bg-card",
        )}
      >
        {on && <Check className="size-4" strokeWidth={3} />}
      </span>
    </button>
  );
}

function SelectionBar({
  allIds,
  groups,
  selected,
  onSelect,
  onDone,
}: {
  allIds: string[];
  groups: ImuGroupOption[];
  selected: ReadonlySet<string>;
  onSelect: (next: ReadonlySet<string>) => void;
  onDone: () => void;
}) {
  const dict = useProDict();
  const t = dict.sessions.select;
  const router = useRouter();
  const [moveOpen, setMoveOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = selected.size;
  const ids = [...selected];
  // Dev info adds a third button, and the bar the room for it.
  const admin = useAdminUi();
  const everything = n > 0 && n === allIds.length;

  return (
    // Above the phone's bottom navigation, the toasts' own offset; at the
    // window's foot from `sm`, where that navigation is a side rail.
    <div
      className={cn(
        "fixed inset-x-4 bottom-24 z-40 mx-auto rounded-2xl bg-card p-3 shadow-[0_0_24px_rgba(0,0,0,0.12)] sm:bottom-6",
        admin ? "max-w-[860px]" : "max-w-2xl",
      )}
    >
      {error && <p className="px-2 pb-2 text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {/* Close: the same as the header's switch, at the bar's own
            start (by request, 2026-12-15). */}
        <button
          type="button"
          onClick={onDone}
          aria-label={t.stop}
          title={t.stop}
          className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted"
        >
          <X className="size-5" />
        </button>
        <span className="pr-2 text-sm font-medium tabular-nums">
          {t.count(n)}
        </span>
        <button
          type="button"
          onClick={() => onSelect(new Set(everything ? [] : allIds))}
          className="cursor-pointer rounded-full px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          {everything ? t.none : t.all}
        </button>
        <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <SessionsDownloadButton
            sessionIds={allIds.filter((id) => selected.has(id))}
            zipName={`Bikit ${localDay()}`}
            label={dict.sessions.download.selected}
            onError={setError}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={n === 0}
            onClick={() => {
              setError(null);
              setMoveOpen(true);
            }}
          >
            <FolderInput className="size-4" />
            {t.moveGroup}
          </Button>
          {n === 0 ? (
            <Button type="button" variant="destructive" disabled>
              <Trash2 className="size-4" />
              {t.delete}
            </Button>
          ) : (
            <ConfirmActionButton
              title={t.deleteTitle(n)}
              description={t.deleteDescription(n)}
              confirmLabel={dict.common.delete}
              cancelLabel={dict.common.cancel}
              variant="destructive"
              triggerContent={
                <>
                  <Trash2 className="size-4" />
                  {t.delete}
                </>
              }
              action={async () => {
                setError(null);
                let result: Awaited<ReturnType<typeof deleteImuSessions>>;
                try {
                  result = await deleteImuSessions(ids);
                } catch {
                  setError(dict.report.setup.errors.requestFailed);
                  return;
                }
                if (result.status === "error") setError(result.message);
                else onDone();
                router.refresh();
              }}
            />
          )}
        </span>
      </div>
      {moveOpen && (
        <MoveDialog
          ids={ids}
          groups={groups}
          onOpenChange={setMoveOpen}
          onMoved={() => {
            setMoveOpen(false);
            onDone();
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

/** The select's value before anything is chosen: "No group" is a real
 * answer (it takes the sessions out of their groups), so it is not the
 * default a stray Save would send. */
const PICK = "__pick__";

function MoveDialog({
  ids,
  groups,
  onOpenChange,
  onMoved,
}: {
  ids: string[];
  groups: ImuGroupOption[];
  onOpenChange: (open: boolean) => void;
  onMoved: () => void;
}) {
  const dict = useProDict();
  const t = dict.sessions.select;
  const fields = dict.importing.fields;
  const locale = useProLocale();
  const [groupId, setGroupId] = useState(PICK);
  const [newGroupName, setNewGroupName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = groupId !== PICK && groupFormValid(groupId, newGroupName);

  async function save() {
    setBusy(true);
    setError(null);
    let result: Awaited<ReturnType<typeof moveImuSessionsToGroup>>;
    try {
      result = await moveImuSessionsToGroup({
        sessionIds: ids,
        group: groupRefFromForm(groupId, newGroupName),
      });
    } catch {
      setBusy(false);
      setError(dict.report.setup.errors.requestFailed);
      return;
    }
    setBusy(false);
    if (result.status === "error") {
      setError(result.message);
      return;
    }
    onMoved();
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.moveTitle}</DialogTitle>
          <DialogDescription className="mt-1">
            {t.moveDescription(ids.length)}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="bulk-group">{fields.group}</Label>
            <NativeSelect
              id="bulk-group"
              value={groupId}
              onChange={(event) => setGroupId(event.target.value)}
            >
              <option value={PICK} disabled>
                {t.pickGroup}
              </option>
              <option value="">{fields.noGroup}</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {groupLabel(group, locale)}
                </option>
              ))}
              <option value={NEW_GROUP}>{fields.newGroup}</option>
            </NativeSelect>
            {groupId === NEW_GROUP && (
              <Input
                aria-label={fields.newGroupName}
                value={newGroupName}
                onChange={(event) => setNewGroupName(event.target.value)}
                placeholder="Fonte Ferrea"
                autoFocus
              />
            )}
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button
            type="submit"
            className="w-full"
            variant="inverted"
            disabled={busy || !valid}
          >
            {busy ? dict.common.saving : dict.common.save}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

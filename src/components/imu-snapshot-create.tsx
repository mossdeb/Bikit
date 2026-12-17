"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, CirclePlay, X } from "lucide-react";
import { ImuSnapshotGlyph } from "@/components/imu-snapshot-glyph";
import {
  ImuSnapshotView,
  type ImuSnapshotCandidate,
  type ImuSnapshotRow,
  type ImuSnapshotSessionLoader,
} from "@/components/imu-snapshot-view";
import { cn } from "@/lib/utils";
import { CLICKABLE_CARD_HOVER, DARK_CARD_HAIRLINE } from "@/lib/card-styles";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useProDict, useProLocale } from "@/components/pro-locale";
import {
  createImuSnapshot,
  listImuSnapshotCandidates,
} from "@/lib/actions/imu-snapshots";
import type { ImuEvent } from "@/lib/imu/format";
import { formatSessionTime } from "@/lib/imu/derive";
import {
  createSnapshot,
  findSnapshotTwins,
  SNAPSHOT_GATE_OFFSET_M,
  snapshotKindLabel,
  snapshotKindOf,
  type SnapshotDefinition,
  type SnapshotSession,
} from "@/lib/imu/snapshot";

/** A Snapshot the account already has, as much of it as the dialog needs
 * to say "this one already stands here, made from that session". */
export interface ImuSnapshotTwin {
  id: string;
  name: string;
  definition: SnapshotDefinition;
  referenceSessionName: string | null;
}

/**
 * "Comparar" on an event's card (2026-09-20; it was "Snapshot", and saved
 * before it showed anything): opens the comparison of this stretch of
 * trail over the analysis — every pass through it, in this session and in
 * the others — and only at its foot offers to KEEP it, as a Snapshot. The
 * order the gesture asks for: see first, save if it was worth seeing.
 *
 * The gates are worked out here, from the session already in hand, and
 * nothing is written until "Snapshot" is pressed: the comparison is the
 * Snapshot page's own view in its draft mode, fed by the same choice of
 * sessions (listImuSnapshotCandidates). The files it reads are kept by the
 * caller's loader for the next corner — the candidates barely change from
 * one corner of a trail to the next, and a megabyte each is the whole cost
 * of opening this.
 *
 * A Snapshot already standing on the same gates (findSnapshotTwins) turns
 * the foot into "open it", with "save another" a click away — two
 * Snapshots of one corner with different references are a legitimate
 * thing to want. Saving stays here: the reader came to look at a corner
 * and keeps their place in the analysis; the saved page is a link away.
 *
 * Errors are written into the dialog — the garage rule.
 */
export function ImuSnapshotCreate({
  prepared,
  event,
  sessionId,
  existing,
  loadSession,
}: {
  prepared: SnapshotSession;
  event: ImuEvent;
  sessionId: string;
  /** The account's Snapshots, definitions and names. */
  existing: readonly ImuSnapshotTwin[];
  /** Reads a candidate's recording — the caller's, which remembers. */
  loadSession: ImuSnapshotSessionLoader;
}) {
  const router = useRouter();
  const t = useProDict();
  const locale = useProLocale();
  const [open, setOpen] = useState(false);
  // Opened by "Ver simulação" (by request, 2026-11-25): the same dialog,
  // scrolled to the simulation once the passes are read and it is drawn.
  const [toSimulation, setToSimulation] = useState(false);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The reader saw the twin and asked for another anyway. */
  const [another, setAnother] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<ImuSnapshotCandidate[] | null>(
    null,
  );

  const kind = snapshotKindOf(event);
  // Made once per event, not per keystroke: the gates walk the track.
  const made = useMemo(
    () => (open ? createSnapshot(prepared, event) : null),
    [open, prepared, event],
  );
  const twins = useMemo(
    () => (made ? findSnapshotTwins(made.definition, existing) : []),
    [made, existing],
  );
  // The suggested name is in the reader's language: it is what gets saved
  // when the field is left blank, and a name is the reader's own text.
  const suggested =
    kind && made
      ? `${snapshotKindLabel(kind, locale)} · ${formatSessionTime(made.reference.entryMs)}`
      : "";
  // The row the view reads, for gates that have no row: stable while the
  // gates are, because the view re-reads every file when it changes.
  const draftRow = useMemo<ImuSnapshotRow | null>(
    () =>
      made
        ? {
            id: "",
            name: suggested,
            definition: made.definition,
            referenceSessionId: sessionId,
            referenceEntryMs: made.reference.entryMs,
            referenceExitMs: made.reference.exitMs,
            createdAt: "",
          }
        : null,
    [made, suggested, sessionId],
  );

  // Who to compare with, asked once the gates exist.
  useEffect(() => {
    if (!made) return;
    let cancelled = false;
    (async () => {
      const result = await listImuSnapshotCandidates({
        definition: made.definition,
        sessionId,
      });
      if (cancelled) return;
      if (result.status === "error") setError(result.message);
      else setCandidates(result.candidates);
    })();
    return () => {
      cancelled = true;
    };
  }, [made, sessionId]);

  // The simulation comes after every file is read, seconds in: watched
  // for, then scrolled to — once, so the reader's own scroll is theirs.
  useEffect(() => {
    if (!open || !toSimulation) return;
    let tries = 0;
    const timer = setInterval(() => {
      const title = scrollerRef.current?.querySelector(
        "#snapshot-simulation-title",
      );
      if (title || ++tries > 150) {
        clearInterval(timer);
        setToSimulation(false);
        title
          ?.closest("section")
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 200);
    return () => clearInterval(timer);
  }, [open, toSimulation]);

  async function save() {
    if (busy || !made) return;
    setBusy(true);
    setError(null);
    const result = await createImuSnapshot({
      name: name || suggested,
      definition: made.definition,
      referenceSessionId: sessionId,
      referenceEntryMs: made.reference.entryMs,
      referenceExitMs: made.reference.exitMs,
    });
    setBusy(false);
    if (result.status === "error") {
      setError(result.message);
      return;
    }
    setSavedId(result.id);
    // The analysis's list of the account's Snapshots, so the next
    // "Comparar" on this corner finds this one.
    router.refresh();
  }

  if (!kind) return null;
  const twin = twins[0] ?? null;
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (next) {
      setName("");
      setBusy(false);
      setError(null);
      setAnother(false);
      setSavedId(null);
      setCandidates(null);
      setToSimulation(false);
    }
  };
  // The report door's pill, on the event's card: outlined, the mark and
  // the word (the supplied layout, 2026-09-10) — a control, not a figure,
  // so it wears the page's outline and not a tile's rules.
  const pill = cn(
    "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2.5 rounded-[14px] whitespace-nowrap border border-border bg-card px-5 py-3 font-semibold text-foreground",
    CLICKABLE_CARD_HOVER,
  );
  // The simulation solid, the comparison outlined (the event card's
  // layout, 2026-12-17): the one most reached for stands out. The app's
  // two buttons exactly — the session head's outline and the report's
  // solid "Comparar Setups".
  const solidPill =
    "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2.5 rounded-[14px] whitespace-nowrap border border-transparent bg-foreground px-5 py-3 font-semibold text-background transition-opacity hover:opacity-90";
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      {/* Two doors to the one dialog (by request, 2026-11-25): the
          simulation had been found only past the whole table. Side by
          side, as wide as each other — in the card's foot too. */}
      <div className="grid auto-cols-fr grid-flow-col gap-2">
        <DialogTrigger title={t.snapshots.create.compareTitle} className={pill}>
          <ArrowLeftRight
            className="size-[18px] shrink-0"
            strokeWidth={1.75}
            aria-hidden
          />
          {t.snapshots.create.compare}
        </DialogTrigger>
        {(kind === "curve" || kind === "jump") && (
          <button
            type="button"
            title={t.snapshots.create.simulateTitle}
            className={solidPill}
            onClick={() => {
              changeOpen(true);
              setToSimulation(true);
            }}
          >
            <CirclePlay
              className="size-[18px] shrink-0"
              strokeWidth={1.75}
              aria-hidden
            />
            {t.snapshots.create.simulate}
          </button>
        )}
      </div>
      <DialogContent
        // Nearly the whole window (by request, 2026-09-20): the comparison
        // is a page's worth — the passes want ~1030 px to stand in two
        // columns. On the lab's ground, not a popover's white: the view is
        // made of cards. One scroller, the save at its end.
        // The whole screen on a phone (by request, 2026-09-20): a margin
        // round a sheet this full only costs it 32 px of passes each way.
        // Rises 48 px into place, no zoom, and sinks back — the large
        // popups' entrance (2026-09-27); the backdrop leaves with it.
        showClose={false}
        overlayClassName="data-closed:duration-250"
        className="h-dvh max-h-none w-screen max-w-none grid-rows-[minmax(0,1fr)] gap-0 overflow-hidden rounded-none bg-background p-0 ring-0 duration-400 ease-[cubic-bezier(0.22,1,0.36,1)] data-open:slide-in-from-bottom-[48px] data-open:zoom-in-100! data-closed:duration-250 data-closed:slide-out-to-bottom-[48px] data-closed:zoom-out-100! sm:h-[calc(100dvh-2rem)] sm:max-h-[calc(100dvh-2rem)] sm:w-[calc(100%-2rem)] lg:h-[calc(100dvh-4rem)] lg:max-h-[calc(100dvh-4rem)] lg:w-[calc(100%-4rem)] sm:max-w-none sm:rounded-lg sm:ring-1"
      >
        <div
          ref={scrollerRef}
          className="min-h-0 overflow-y-auto overscroll-contain px-[15px] pt-12 pb-6 sm:px-6"
        >
          <DialogTitle className="sr-only">
            {t.snapshots.create.dialogTitle}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t.snapshots.create.dialogDescription}
          </DialogDescription>
          {!made ? (
            <p className="mx-auto max-w-md pt-10 text-center text-sm text-destructive">
              {t.snapshots.create.cannotCompare(SNAPSHOT_GATE_OFFSET_M)}
            </p>
          ) : draftRow && candidates ? (
            <ImuSnapshotView
              draft
              closeSlot={
                // In the head's corner, over the reference's time (by
                // request, 2026-10-29, from a sketch): a white disc,
                // outlined.
                <DialogClose
                  aria-label={t.common.close}
                  className="flex size-10 items-center justify-center rounded-full border border-border bg-card text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <X className="size-[18px]" strokeWidth={1.75} aria-hidden />
                </DialogClose>
              }
              snapshot={draftRow}
              candidates={candidates}
              fromSessionId={sessionId}
              loadSession={loadSession}
              // The one saved here, by name (2026-11-06) — or the one just
              // saved from this popup.
              savedName={twin?.name ?? (savedId ? name || suggested : null)}
            />
          ) : (
            !error && (
              <p
                className="pt-10 text-center text-sm text-muted-foreground"
                aria-live="polite"
              >
                {t.snapshots.create.searching}
              </p>
            )
          )}
          {/* The foot, at the END of the scroll and not pinned under it (by
              request, 2026-09-20): keep it — or open the one already kept.
              The last card of the comparison, read after the passes. */}
          {made && (
            <div
              className={cn(
                "mt-7 rounded-lg bg-card px-5 py-5 sm:p-8",
                DARK_CARD_HAIRLINE,
              )}
            >
              {error && (
                <p role="alert" className="mb-2 text-sm text-destructive">
                  {error}
                </p>
              )}
              {savedId ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm">{t.snapshots.create.saved}</p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      router.push(
                        `/pro/sessoes/${sessionId}/snapshots/${savedId}`,
                      )
                    }
                  >
                    {t.snapshots.create.openSnapshot}
                  </Button>
                </div>
              ) : twin && !another ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="min-w-0 text-sm">
                    {t.snapshots.create.alreadySaved}{" "}
                    <span className="font-medium">{twin.name}</span>
                    {twin.referenceSessionName && (
                      <span className="text-muted-foreground">
                        {" "}
                        ·{" "}
                        {t.snapshots.create.madeFrom(twin.referenceSessionName)}
                      </span>
                    )}
                    {twins.length > 1 && (
                      <span className="text-muted-foreground">
                        {" "}
                        · {t.snapshots.create.andMore(twins.length - 1)}
                      </span>
                    )}
                  </p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setAnother(true)}
                    >
                      {t.snapshots.create.saveAnother}
                    </Button>
                    <Button
                      type="button"
                      variant="inverted"
                      onClick={() =>
                        router.push(
                          `/pro/sessoes/${sessionId}/snapshots/${twin.id}`,
                        )
                      }
                    >
                      {t.snapshots.create.open}
                    </Button>
                  </div>
                </div>
              ) : (
                <form
                  className="flex flex-wrap items-end gap-3 sm:justify-center"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void save();
                  }}
                >
                  <div className="min-w-[200px] flex-1 space-y-1 sm:w-[300px] sm:min-w-0 sm:flex-none">
                    <Label htmlFor="snapshot-name" className="text-xs">
                      {t.snapshots.create.saveAsSnapshot}
                    </Label>
                    <Input
                      id="snapshot-name"
                      value={name}
                      placeholder={suggested}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                  <Button type="submit" variant="inverted" disabled={busy}>
                    <ImuSnapshotGlyph className="size-4" sizePx={16} />
                    {busy ? t.common.saving : t.common.save}
                  </Button>
                </form>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

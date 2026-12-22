"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check,
  Pencil,
  Plus,
  ArrowUpRight,
  Timer,
  Trash2,
  Trophy,
  XIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { useProDict, useProLocale } from "@/components/pro-locale";
import type { ImuSessionData } from "@/lib/imu/format";
import { formatSessionTime } from "@/lib/imu/derive";
import { formatDate } from "@/lib/format";
import { buildTrackIndex, prepareSnapshotSession } from "@/lib/imu/snapshot";
import { setImuSessionWholeIndex } from "@/lib/actions/imu";
import { parseSessionTime, type ImuSessionTrim } from "@/lib/imu/trim";
import { loadWholeImuSession } from "@/lib/imu/use-imu-session";
import { lookupPlaceName, readCachedPlace } from "@/lib/imu/place-name";
import { saveImuSessionTrim } from "@/components/imu-session-trim";
import { ImuLapsTable, ImuTrackSectors } from "@/components/imu-laps-table";
import { sectorBoundaries } from "@/lib/imu/perfect-run";
import {
  createTimedTrack,
  findSameTrack,
  createLapTrack,
  findTimedRuns,
  headlineRunMs,
  isLapTrack,
  formatRunGap,
  formatRunTime,
  runPath,
  ownTrackTrim,
  runTrimOf,
  type TimedRun,
} from "@/lib/imu/timed-track";
import {
  candidateTrackId,
  type ImuTimedTrack,
  type ImuTrackCandidate,
} from "@/lib/imu/track-candidates";
import {
  PerfectRunLine,
  PerfectRunView,
  type PerfectRunState,
} from "@/components/imu-perfect-run";
import {
  createImuTrack,
  deleteImuTrack,
  setImuSessionTrack,
  updateImuTrack,
} from "@/lib/actions/imu-tracks";
import { AdminOnly } from "@/components/admin-ui";

/**
 * Start and finish (by request, 2026-10-24): the button beside the
 * scissors and its dialog. The button carries this run's time on the
 * first track it passes; the dialog lists every run on that track, timed
 * between the same two lines, and draws, redraws, renames or deletes the
 * lines. Everything is read on the WHOLE recording, never the trimmed one
 * — the lines are the stopwatch, the trim only tidies the page.
 */
/** The run's trim from the account's tracks, newest first (runTrimOf). */
function trackTrimOf(
  prepared: Prepared,
  tracks: ImuTimedTrack[],
): ImuSessionTrim | null {
  return runTrimOf(
    prepared,
    tracks.map((track) => track.definition),
  );
}

/** Within a millisecond of each other: the trim is stored rounded. */
function sameTrim(a: ImuSessionTrim | null, b: ImuSessionTrim): boolean {
  return (
    a != null &&
    Math.abs(a.startMs - b.startMs) <= 1 &&
    Math.abs(a.endMs - b.endMs) <= 1
  );
}

/** The rider asked for the whole recording (by request, 2026-11-07): a
 * trim by hand from the first sample to the last. A track's lines can never
 * sit there — they keep clear of the stops at either end — so this is the
 * one hand trim the lines leave alone on a run that passes a track. */
export function keepsWhole(
  trim: ImuSessionTrim | null,
  trimByTrack: boolean,
  fullMs: number,
): boolean {
  return (
    trim != null &&
    !trimByTrack &&
    trim.startMs <= 0 &&
    trim.endMs >= fullMs - 1
  );
}

/** The run read for timing once, for the flag and the ranking alike: the
 * session prepared for the gates, and the tracks it passes — newest track
 * first, each with its runs. */
export function useTimedRuns(
  whole: ImuSessionData | null,
  tracks: ImuTimedTrack[],
): TimedRuns | null {
  return useMemo(() => {
    if (!whole) return null;
    const prepared = prepareSnapshotSession(whole);
    const passed = tracks
      .map((track) => ({
        track,
        runs: findTimedRuns(prepared, track.definition),
      }))
      .filter((m) => m.runs.length > 0);
    return { prepared, passed };
  }, [whole, tracks]);
}

export type TimedRuns = { prepared: Prepared; passed: Passed };

export function ImuSessionTrackButton({
  sessionId,
  whole,
  trim,
  trimByTrack,
  visibleMs,
  tracks,
  candidates,
  timed,
  editorPage = false,
}: {
  /** The flag opens the track editor's page instead of the popup (the
   * owner's account, 2026-11-09). */
  editorPage?: boolean;
  sessionId: string;
  /** The recording before the trim, aligned. */
  whole: ImuSessionData;
  trim: ImuSessionTrim | null;
  /** The trim came from a track's lines, not the scissors. */
  trimByTrack: boolean;
  /** The plot's window on the WHOLE recording's clock. */
  visibleMs: [number, number];
  tracks: ImuTimedTrack[];
  candidates: ImuTrackCandidate[];
  /** useTimedRuns, read once by the page for this button and the ranking. */
  timed: TimedRuns;
}) {
  const t = useProDict().tracks;
  const [open, setOpen] = useState(false);
  const { prepared, passed } = timed;
  const first = passed[0];
  const time = first
    ? formatRunTime(headlineRunMs(first.track.definition, first.runs))
    : null;

  // This run trimmed to the lines, once, when its trim is anything else —
  // a track drawn, redrawn or deleted since, or a trim set by hand before.
  // And back to the whole recording when it passes no track any more but
  // its trim came from one (by request, 2026-10-24); a trim set by hand,
  // on a run no track passes, stays.
  const router = useRouter();
  const synced = useRef<string | null>(null);
  const target = useMemo(
    () => trackTrimOf(prepared, tracks),
    [prepared, tracks],
  );
  useEffect(() => {
    let next: ImuSessionTrim | null;
    if (target) {
      if (sameTrim(trim, target) && trimByTrack) return;
      if (keepsWhole(trim, trimByTrack, whole.durationMs)) return;
      next = target;
    } else {
      if (!trim || !trimByTrack) return;
      next = null;
    }
    const key = next ? `${next.startMs}-${next.endMs}` : "whole";
    if (synced.current === key) return;
    synced.current = key;
    void saveImuSessionTrim(sessionId, whole, next, next != null).then(
      (result) => {
        if (result.status === "ok") router.refresh();
        else
          console.warn("Trim to the start and finish lines:", result.message);
      },
    );
  }, [target, trim, trimByTrack, sessionId, whole, router]);
  const label = time ? t.buttonWithTime(time) : t.button;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (!editorPage) {
            setOpen(true);
            return;
          }
          router.push(
            `/pro/sessoes/${sessionId}/pista${first ? `?pista=${first.track.id}` : ""}`,
          );
        }}
        aria-label={label}
        title={label}
        className={cn(
          "relative ml-3 flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border bg-card transition-colors hover:bg-muted",
          // With the name it gives way in a narrow row, the name cut
          // (2026-12-21); the bare flag keeps its circle.
          time ? "min-w-0 px-3" : "w-8 shrink-0",
        )}
      >
        <FinishFlag className="size-3.5 shrink-0" />
        {/* The track's name, not the time (by request, 2026-12-21): the
            time stands in the session's card. Long names are cut. */}
        {time && first && (
          <span className="max-w-48 min-w-0 truncate text-xs font-semibold">
            {first.track.name}
          </span>
        )}
        {/* The lines are in force on this run (by request, 2026-10-24): a
          mint disc with a tick on the pill's corner, the brand's green. */}
        {time && (
          <span
            aria-hidden
            className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-[#D9FF00] text-[#101014] ring-2 ring-background"
          >
            <Check className="size-2.5" strokeWidth={3.5} />
          </span>
        )}
      </button>
      {open && (
        <ImuTrackDialog
          open={open}
          onOpenChange={setOpen}
          sessionId={sessionId}
          whole={whole}
          prepared={prepared}
          trim={trim}
          visibleMs={visibleMs}
          passed={passed}
          tracks={tracks}
          candidates={candidates}
        />
      )}
    </>
  );
}

export type Prepared = ReturnType<typeof prepareSnapshotSession>;
export type Passed = { track: ImuTimedTrack; runs: TimedRun[] }[];
/** The track popup's tabs: the times, a circuit's laps and sectors
 * (2026-11-12), the Perfect Run. */
export type TrackDialogTab = "times" | "laps" | "perfect";

function ImuTrackDialog({
  open,
  onOpenChange,
  sessionId,
  whole,
  prepared,
  trim,
  visibleMs,
  passed,
  tracks,
  candidates,
  readOnly = false,
  perfect = null,
  initialTab = "times",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
  /** The Perfect Run of the first track this run passes (the owner's
   * account only): a tab beside the times, on that track. */
  perfect?: PerfectRunState | null;
  initialTab?: TrackDialogTab;
  /** The times only, without drawing, redrawing or deleting (the ranking's
   * popup, 2026-10-26). */
  readOnly?: boolean;
  whole: ImuSessionData;
  prepared: Prepared;
  trim: ImuSessionTrim | null;
  visibleMs: [number, number];
  passed: Passed;
  tracks: ImuTimedTrack[];
  candidates: ImuTrackCandidate[];
}) {
  const common = useProDict().common;
  const t = useProDict().tracks;
  // The laps tab opens on the circuit this run passes, the rest on the
  // first track.
  const [trackId, setTrackId] = useState<string | null>(
    (initialTab === "laps"
      ? passed.find((m) => isLapTrack(m.track.definition))
      : undefined
    )?.track.id ??
      passed[0]?.track.id ??
      null,
  );
  const current = passed.find((m) => m.track.id === trackId) ?? null;
  // Without a track this run passes, the dialog opens on the form that
  // draws one.
  // The flag opens on the track's own form (by request, 2026-10-26): the
  // times have their own door, the ranking under the duration, which opens
  // read-only on the list. Without a track this run passes, on the form
  // that draws one.
  const [mode, setMode] = useState<"view" | "create" | "edit">(
    readOnly ? "view" : current ? "edit" : "create",
  );
  const [tab, setTab] = useState<TrackDialogTab>(initialTab);
  const locale = useProLocale();
  const perfectHere =
    perfect && current && perfect.trackId === current.track.id ? perfect : null;
  const showPerfect = mode === "view" && perfectHere != null;
  // A circuit's laps and sectors (by request, 2026-11-12): each lap cut at
  // the track's sector lines, as the laps card does.
  const lapsHere =
    mode === "view" && current && isLapTrack(current.track.definition)
      ? current
      : null;
  // A start-to-finish track with sector lines (by request, 2026-11-12):
  // every run on it, from every session, cut at them.
  const pointHere =
    mode === "view" &&
    current &&
    !isLapTrack(current.track.definition) &&
    (current.track.definition.splits?.length ?? 0) > 0
      ? current
      : null;
  const showLaps = lapsHere != null || pointHere != null;
  const lapSectors = useMemo(() => {
    const splits = lapsHere?.track.definition.splits;
    if (!lapsHere || !splits || splits.length === 0) return null;
    return lapsHere.runs.map((lap) => sectorBoundaries(prepared, splits, lap));
  }, [lapsHere, prepared]);
  const showTabs = showPerfect || showLaps;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Wider with the Perfect Run's tab (by request, 2026-11-09), on every
          tab, so switching does not jump; wider still with the laps table. */}
      <DialogContent
        // Its own outlined close, in the header (by request, 2026-11-12);
        // the title at 24 px, as the import popup's (by request, 2026-11-12).
        showClose={false}
        className={
          // 850 px at most with the laps or sectors table (by request,
          // 2026-11-12), on a circuit and on a start-to-finish track.
          showLaps
            ? "sm:max-w-[850px]"
            : showPerfect
              ? "sm:max-w-2xl"
              : "sm:max-w-lg"
        }
      >
        {/* The header from the mockup (by request, 2026-11-12): the flag
            large on its own, the outlined close beside it, then the track's
            name large with the tabs on its right — under it on a phone. */}
        {/* A rule under it from edge to edge of the popup (by request,
            2026-11-12): out through the popup's 24 px padding. */}
        <DialogHeader className="-mx-6 gap-4 border-b border-border px-6 pb-6">
          <div className="flex items-start justify-between">
            <FinishFlag className="size-9" />
            <DialogClose
              aria-label={common.close}
              className="flex size-12 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <XIcon className="size-5" strokeWidth={1.75} />
            </DialogClose>
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              {mode === "view" && current && (
                <p className="text-xs text-muted-foreground">
                  {isLapTrack(current.track.definition)
                    ? t.circuitKicker
                    : t.trackKicker}
                </p>
              )}
              <DialogTitle className="min-w-0 font-display text-[24px] leading-tight font-bold">
                {mode === "view" && current ? current.track.name : t.title}
              </DialogTitle>
            </div>
            {/* The import dialog's pill tabs (by request, 2026-11-10). */}
            {showTabs && (
              <Tabs
                value={tab}
                onValueChange={(value) => setTab(value as TrackDialogTab)}
                className="w-full shrink-0 gap-0 sm:w-[460px]"
              >
                <TabsList
                  variant="pill"
                  className="w-full border border-border"
                >
                  {/* Taller, each with its icon (by request, 2026-11-12). */}
                  <TabsTrigger
                    value="times"
                    className="flex-1 gap-2 px-3 py-3.5 text-sm"
                  >
                    <PodiumGlyph className="size-4" />
                    {t.perfect.tabTimes}
                  </TabsTrigger>
                  {showLaps && (
                    <TabsTrigger
                      value="laps"
                      className="flex-1 gap-2 px-3 py-3.5 text-sm"
                    >
                      <Timer aria-hidden className="size-4" />
                      {lapsHere ? t.perfect.tabLaps : t.perfect.tabSectors}
                    </TabsTrigger>
                  )}
                  {showPerfect && (
                    // Inactive while there is no Perfect Run to show (by
                    // request, 2026-11-12): reading, or too few runs.
                    <TabsTrigger
                      value="perfect"
                      disabled={perfectHere.status !== "ready"}
                      className="flex-1 gap-2 px-3 py-3.5 text-sm"
                    >
                      <Trophy aria-hidden className="size-4" />
                      {t.perfect.tab}
                    </TabsTrigger>
                  )}
                </TabsList>
              </Tabs>
            )}
          </div>
        </DialogHeader>

        {showLaps && tab === "laps" ? (
          lapsHere ? (
            <ImuLapsTable laps={lapsHere.runs} sectors={lapSectors} />
          ) : (
            pointHere && (
              <ImuTrackSectors
                sessionId={sessionId}
                track={pointHere.track}
                runs={pointHere.runs}
                prepared={prepared}
                candidates={candidates}
                tracks={tracks}
              />
            )
          )
        ) : showPerfect && tab === "perfect" ? (
          // Each tab's content 48 px under the rule (by request,
          // 2026-11-12): the popup's 16 px gap and 32 more here; the tables
          // reach the same with their header's own padding.
          <div className="pt-8">
            <PerfectRunView
              state={perfectHere}
              sessionId={sessionId}
              locale={locale}
            />
          </div>
        ) : mode === "view" && current ? (
          <div className="pt-8">
            <TrackView
              key={current.track.id}
              sessionId={sessionId}
              current={current}
              others={passed.filter((m) => m !== current)}
              tracks={tracks}
              candidates={candidates}
              onPick={setTrackId}
              readOnly={readOnly}
              onEdit={() => setMode("edit")}
              onNew={() => setMode("create")}
              onDeleted={() => onOpenChange(false)}
            />
          </div>
        ) : (
          <>
            <TrackForm
              key={mode}
              sessionId={sessionId}
              whole={whole}
              prepared={prepared}
              trim={trim}
              visibleMs={visibleMs}
              editing={mode === "edit" ? current : null}
              tracks={tracks}
              // From a new track back to the one being edited; from the
              // edit itself, out.
              onCancel={
                mode === "create" && current
                  ? () => setMode("edit")
                  : () => onOpenChange(false)
              }
              onSaved={(id) => {
                setTrackId(id);
                onOpenChange(false);
              }}
            />
            {mode === "edit" && current && (
              <TrackEditActions
                trackId={current.track.id}
                onNew={() => setMode("create")}
                onDeleted={() => onOpenChange(false)}
              />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

type RunRow =
  | {
      status: "ok";
      sessionId: string;
      name: string;
      riderName: string | null;
      createdAt: string | null;
      run: TimedRun;
      /** Its number among the session's laps, on a circuit. */
      lap?: number;
    }
  | { status: "loading" | "error"; sessionId: string; name: string };

/** One session's runs down a track — each its own row. */
function rowsOf(
  candidate: {
    id: string;
    name: string;
    riderName: string | null;
    createdAt: string | null;
  },
  runs: TimedRun[],
  laps = false,
): RunRow[] {
  return runs.map((run, index) => ({
    status: "ok",
    sessionId: candidate.id,
    name: candidate.name,
    riderName: candidate.riderName,
    createdAt: candidate.createdAt,
    run,
    ...(laps && { lap: index + 1 }),
  }));
}

function TrackView({
  sessionId,
  current,
  others,
  tracks,
  candidates,
  onPick,
  readOnly,
  onEdit,
  onNew,
  onDeleted,
  card = false,
  onMore,
}: {
  /** In the card: the top five only, and a "See more" that opens the
   * track's popup on its times (by request, 2026-12-20). */
  onMore?: () => void;
  /** Drawn as a card of the session's tabs (2026-12-20): their KPI tile,
   * their headings, rows without a frame and the Perfect Run's pills. */
  card?: boolean;
  sessionId: string;
  readOnly: boolean;
  current: Passed[number];
  others: Passed;
  /** Every track of the account, newest first — which one trims a run. */
  tracks: ImuTimedTrack[];
  candidates: ImuTrackCandidate[];
  onPick: (trackId: string) => void;
  onEdit: () => void;
  onNew: () => void;
  onDeleted: () => void;
}) {
  const t = useProDict().tracks;
  const common = useProDict().common;
  const locale = useProLocale();
  const router = useRouter();
  const { track } = current;
  const self = candidates.find((c) => c.id === sessionId);
  const selfRows = rowsOf(
    {
      id: sessionId,
      name: self?.name ?? "",
      riderName: self?.riderName ?? null,
      createdAt: self?.createdAt ?? null,
    },
    current.runs,
    isLapTrack(current.track.definition),
  );
  const toRead = useMemo(
    () =>
      candidates.filter(
        (c) => c.id !== sessionId && track.candidateIds.includes(c.id),
      ),
    [candidates, sessionId, track.candidateIds],
  );
  const [rows, setRows] = useState<Map<string, RunRow[]>>(
    () =>
      new Map(
        toRead.map((c) => [
          c.id,
          [{ status: "loading", sessionId: c.id, name: c.name }],
        ]),
      ),
  );
  // The files already read while the dialog is open, by session — a
  // redraw or a switch of track reads them again from here, not the net.
  const cache = useRef(new Map<string, Promise<Prepared | null>>());
  const synced = useRef(new Set<string>());
  const trackSynced = useRef(new Set<string>());
  const wholeIndexed = useRef(new Set<string>());

  useEffect(() => {
    let live = true;
    for (const c of toRead) {
      let loading = cache.current.get(c.id);
      if (!loading) {
        loading = loadWholeImuSession(
          c.storagePath,
          c.mountOrientation,
          locale,
        ).then((r) => (r.data ? prepareSnapshotSession(r.data) : null));
        cache.current.set(c.id, loading);
      }
      void loading.then((p) => {
        // Its one track (2026-11-15): it is listed on that track only.
        const own = p ? candidateTrackId(p, c, tracks) : null;
        // The other runs are trimmed to the lines as they are read, like
        // this one on its own page — once each, while the dialog is open.
        // To their OWN track's lines (2026-12-22), never the open one's.
        const target = p && ownTrackTrim(p, tracks, own);
        if (
          p &&
          target &&
          !(sameTrim(c.trim, target) && c.trimByTrack) &&
          !keepsWhole(c.trim, c.trimByTrack, p.session.durationMs) &&
          !synced.current.has(c.id)
        ) {
          synced.current.add(c.id);
          void saveImuSessionTrim(c.id, p.session, target, true);
        }
        // A run trimmed before the whole recording's index was kept
        // (2026-12-21) gets it now its file is read, once.
        if (p && !c.indexIsWhole && !wholeIndexed.current.has(c.id)) {
          wholeIndexed.current.add(c.id);
          const full = buildTrackIndex(p.session.gps);
          if (full) void setImuSessionWholeIndex({ sessionId: c.id, full });
        }
        // The dialog fills its track in for the runs no page has opened yet.
        if (p && !c.trackByHand && !trackSynced.current.has(c.id)) {
          if (own !== c.trackId) {
            trackSynced.current.add(c.id);
            void setImuSessionTrack({
              sessionId: c.id,
              trackId: own,
              byHand: false,
            });
          }
        }
        if (!live) return;
        setRows((prev) =>
          new Map(prev).set(
            c.id,
            p
              ? rowsOf(
                  c,
                  own === track.id ? findTimedRuns(p, track.definition) : [],
                  isLapTrack(track.definition),
                )
              : [{ status: "error", sessionId: c.id, name: c.name }],
          ),
        );
      });
    }
    return () => {
      live = false;
    };
  }, [toRead, track.id, track.definition, tracks, locale]);

  const all = [...selfRows, ...[...rows.values()].flat()];
  const timed = all
    .filter((r): r is Extract<RunRow, { status: "ok" }> => r.status === "ok")
    .sort((a, b) => a.run.durationMs - b.run.durationMs);
  const pending = all.filter((r) => r.status !== "ok");
  // The card's five rows, never more (by request, 2026-12-22): the best
  // five, and this run in the fifth's place when it is further down, with
  // its own position. On a circuit, its best lap alone.
  const TOP = 5;
  const mineAt = timed.findIndex((r) => r.sessionId === sessionId);
  const shown = !card
    ? timed
    : mineAt >= TOP
      ? [...timed.slice(0, TOP - 1), timed[mineAt]]
      : timed.slice(0, TOP);
  const bestMs = timed[0]?.run.durationMs ?? null;
  const isCircuit = isLapTrack(current.track.definition);
  const mineMs = headlineRunMs(current.track.definition, current.runs);
  const myGap = bestMs != null ? formatRunGap(mineMs, bestMs, locale) : null;

  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    const result = await deleteImuTrack(track.id);
    setBusy(false);
    if (result.status === "error") {
      setError(result.message);
      return;
    }
    onDeleted();
    router.refresh();
  }

  return (
    <div className={cn("space-y-5", card && "flex shrink-0 grow flex-col")}>
      {/* Off in the card for now (by request, 2026-12-21): the list marks
          this run already. Its card styles are kept to bring it back. */}
      {!card && (
        <div
          className={
            card
              ? "flex items-end justify-between gap-4 rounded-[16px] bg-muted p-4 sm:p-5"
              : "flex items-end justify-between gap-4 rounded-md bg-muted px-4 py-3"
          }
        >
          <div>
            <p
              className={
                card
                  ? "text-sm text-muted-foreground"
                  : "text-xs font-medium text-muted-foreground"
              }
            >
              {isCircuit ? t.bestLap : t.thisRun}
            </p>
            <p
              className={
                card
                  ? "mt-2 font-display text-2xl leading-[1.1] font-semibold tabular-nums"
                  : "font-display text-3xl font-semibold tabular-nums"
              }
            >
              {formatRunTime(mineMs)}
            </p>
            {isCircuit && (
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t.lapsTitle(current.runs.length)}
              </p>
            )}
          </div>
          {bestMs != null &&
            (myGap ? (
              <span
                className={
                  card
                    ? "rounded-full bg-[#E5484D]/12 px-2 py-0.5 text-xs font-semibold text-[#E5484D] tabular-nums"
                    : "rounded-full border border-foreground px-2.5 py-0.5 text-xs font-semibold tabular-nums"
                }
              >
                {myGap}
              </span>
            ) : (
              <span
                className={
                  card
                    ? "rounded-full bg-[#C8F500] px-2 py-0.5 text-xs font-semibold text-[#101014]"
                    : "rounded-full bg-foreground px-2.5 py-0.5 text-xs font-semibold text-background"
                }
              >
                {t.best}
              </span>
            ))}
        </div>
      )}

      <div className={cn("@container", card && "flex grow flex-col")}>
        {/* In the card the heading says it (by request, 2026-12-21). */}
        {!card && <p className="mb-2 text-sm font-semibold">{t.runsTitle}</p>}
        <ol
          // Outlined in the card too, as the dialog's list (by request,
          // 2026-12-21); clipped, so the tinted row keeps the corners.
          className="divide-y divide-border overflow-hidden rounded-md border border-border"
        >
          {shown.map((r) => {
            const i = timed.indexOf(r);
            const gap = formatRunGap(r.run.durationMs, bestMs!, locale);
            const isSelf = r.sessionId === sessionId;
            const body = (
              <>
                <span className="w-5 shrink-0 text-sm text-muted-foreground tabular-nums">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  {/* The laps table's sizes (by request, 2026-11-12): 18 px
                      for the run, 16 px for its time. This session's rows
                      keep their tint to stand out. */}
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-lg font-semibold">
                      {r.lap != null && `${t.lap(r.lap)} · `}
                      {r.name}
                    </span>
                    {/* The reference run — the session open on the page
                        (by request, 2026-11-12); beside the name in the
                        card too, as the dialog's list (by request,
                        2026-12-21). */}
                    {isSelf && <ThisRunPill label={t.thisRun} />}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[
                      r.riderName,
                      r.createdAt && formatDate(r.createdAt, locale),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {/* In a narrow card the gap goes under the time, so the name
                    keeps room beside "This run" (2026-12-22). */}
                <span
                  className={cn(
                    "flex shrink-0 items-center gap-3",
                    card &&
                      "@max-[28rem]:flex-col @max-[28rem]:items-end @max-[28rem]:gap-1",
                  )}
                >
                  <span
                    className={cn(
                      "font-semibold tabular-nums",
                      card ? "text-lg" : "text-base",
                    )}
                  >
                    {formatRunTime(r.run.durationMs)}
                  </span>
                  {card ? (
                    // A gap in the red of time to recover; the best in plain
                    // text (by request, 2026-12-22), so the lime is this
                    // run's alone.
                    <span className="flex w-24 shrink-0 justify-end">
                      <span
                        className={cn(
                          "py-0.5 text-xs font-semibold tabular-nums",
                          gap
                            ? "rounded-full bg-[#E5484D]/12 px-2 text-[#E5484D]"
                            : i !== 0 &&
                                "rounded-full bg-muted px-2 text-muted-foreground",
                        )}
                      >
                        {gap ?? (i === 0 ? t.best : t.tied)}
                      </span>
                    </span>
                  ) : (
                    <span className="w-20 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                      {gap ?? (i === 0 ? t.best : t.tied)}
                    </span>
                  )}
                </span>
              </>
            );
            const key = `${r.sessionId}-${r.run.entryMs}`;
            return (
              <li key={key}>
                {isSelf ? (
                  // Tinted, in the card as in the dialog (by request,
                  // 2026-12-21).
                  <div className="flex min-h-[92px] items-center gap-3 bg-muted/60 px-3 py-2">
                    {body}
                  </div>
                ) : (
                  <Link
                    href={`/pro/sessoes/${r.sessionId}`}
                    className="flex min-h-[92px] items-center gap-3 px-3 py-2 transition-colors hover:bg-muted"
                  >
                    {body}
                  </Link>
                )}
              </li>
            );
          })}
          {(card && timed.length >= TOP ? [] : pending).map((r) => (
            <li
              key={`${r.sessionId}-${r.status}`}
              className="flex min-h-[92px] items-center gap-3 px-3 py-2 text-sm text-muted-foreground"
            >
              <span className="w-5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="text-xs">
                {r.status === "loading" ? t.loadingRuns : t.runFailed}
              </span>
            </li>
          ))}
        </ol>
        {timed.length <= 1 && pending.length === 0 && (
          <p className="mt-2 text-sm text-muted-foreground">{t.noOtherRuns}</p>
        )}
        {/* How fine the lines measure: Dev info (2026-11-23). */}
        <AdminOnly>
          <p className="mt-2 text-xs text-muted-foreground">{t.tie}</p>
        </AdminOnly>
        {/* In the card's bottom right corner, as the loss card's button
            beside it (by request, 2026-12-22). */}
        {card && onMore && timed.length > TOP && (
          <div className="mt-auto flex justify-end pt-4">
            <button
              type="button"
              onClick={onMore}
              className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-border px-3.5 text-sm font-medium transition-colors hover:border-foreground hover:bg-foreground hover:text-background"
            >
              {t.seeAllRuns(timed.length)}
              <ArrowUpRight aria-hidden className="size-4" strokeWidth={2.2} />
            </button>
          </div>
        )}
      </div>

      {others.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-medium text-muted-foreground">
            {t.otherTracks}
          </p>
          <div className="flex flex-wrap gap-2">
            {others.map((m) => (
              <Chip key={m.track.id} onClick={() => onPick(m.track.id)}>
                <FinishFlag className="size-3.5" />
                {m.track.name} ·{" "}
                {formatRunTime(headlineRunMs(m.track.definition, m.runs))}
              </Chip>
            ))}
          </div>
        </div>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}

      {readOnly ? null : confirming ? (
        <div className="space-y-3 rounded-md border border-destructive/40 p-3">
          <p className="text-sm">{t.deleteConfirm}</p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="destructive"
              className="rounded-full"
              disabled={busy}
              onClick={() => void remove()}
            >
              {busy ? common.saving : t.delete}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="rounded-full"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              {t.cancel}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Chip onClick={onEdit}>
            <Pencil className="size-3.5" />
            {t.redefine}
          </Chip>
          <Chip onClick={onNew}>
            <Plus className="size-3.5" />
            {t.newTrack}
          </Chip>
          <Chip
            onClick={() => setConfirming(true)}
            className="text-destructive"
          >
            <Trash2 className="size-3.5" />
            {t.delete}
          </Chip>
        </div>
      )}
    </div>
  );
}

/**
 * The popup's "Tempos" tab as a card of the overview (by request,
 * 2026-12-20): this run's time and every run on its track. Read-only — the
 * track is edited from the popup. Like the popup it reads the other runs'
 * files to time them, now when the overview opens.
 */
export function ImuTrackTimesCard({
  sessionId,
  timed,
  tracks,
  candidates,
  className,
  onMore,
}: {
  onMore?: () => void;
  sessionId: string;
  timed: TimedRuns;
  tracks: ImuTimedTrack[];
  candidates: ImuTrackCandidate[];
  className?: string;
}) {
  const t = useProDict().tracks;
  const current = timed.passed[0];
  if (!current) return null;
  return (
    // The tabs' card (the Sectores' Perfect Run, by request, 2026-12-20):
    // their padding and a heading with its icon, no rule under it.
    <section
      className={cn(
        "flex-col p-5 sm:px-8 sm:py-7 min-[100rem]:px-10 min-[100rem]:py-9",
        className,
      )}
    >
      <h2 className="mb-5 flex min-w-0 items-center gap-2 font-display text-xl font-semibold">
        <PodiumGlyph className="size-5 shrink-0" />
        {/* "Runs on this track" in place of "Times", and no sub-heading
            over the list (by request, 2026-12-21). */}
        <span className="shrink-0">{t.runsTitle}</span>
        <span className="truncate font-normal text-muted-foreground">
          {current.track.name}
        </span>
      </h2>
      {/* Two px each side for the rows' hover, which reaches past the
          text: inside a scroller it made a horizontal scrollbar. */}
      <div className="-mx-2 flex grow flex-col px-2 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
        <TrackView
          card
          onMore={onMore}
          key={current.track.id}
          sessionId={sessionId}
          current={current}
          others={[]}
          tracks={tracks}
          candidates={candidates}
          onPick={() => {}}
          readOnly
          onEdit={() => {}}
          onNew={() => {}}
          onDeleted={() => {}}
        />
      </div>
    </section>
  );
}

export type TrackDraftOptions = {
  sessionId: string;
  whole: ImuSessionData;
  prepared: Prepared;
  trim: ImuSessionTrim | null;
  visibleMs: [number, number];
  /** The track being renamed or redrawn, with this run's pass of it;
   * null to draw a new one. */
  editing: Passed[number] | null;
  /** The account's tracks, to number a new one past them. */
  tracks: ImuTimedTrack[];
  onSaved: (trackId: string) => void;
};

/**
 * A track's lines and name as they are being drawn, and the save — the
 * popup's form and the track editor's page (2026-11-09) share it, so both
 * draw and save a track by the same rules.
 */
export function useTrackDraft({
  sessionId,
  whole,
  prepared,
  trim,
  visibleMs,
  editing,
  tracks,
  onSaved,
}: TrackDraftOptions) {
  const t = useProDict().tracks;
  const router = useRouter();
  const fullMs = whole.durationMs;
  // A redraw opens on where this run crosses the lines now; a new track
  // on the trim, where a rider has already marked the run, or else on the
  // window the plot shows. A run kept whole opens on the whole recording,
  // as it was asked for.
  const initial: [number, number] = keepsWhole(trim, false, fullMs)
    ? [0, fullMs]
    : editing
      ? [editing.runs[0].entryMs, editing.runs[0].exitMs]
      : trim
        ? [trim.startMs, trim.endMs]
        : [visibleMs[0], Math.min(visibleMs[1], fullMs)];
  // A new track comes named (by request, 2026-10-27): the place the map
  // names, then "Nova pista 03" — the account's next number, past any name
  // already taken. Editable like any name; the place is filled in when the
  // lookup answers, unless the rider has typed by then.
  const locale = useProLocale();
  const suggestName = (place: string | null) => {
    const taken = new Set(tracks.map((tr) => tr.name.trim()));
    let n = tracks.length + 1;
    while (taken.has(t.newTrackName(place, n))) n++;
    return t.newTrackName(place, n);
  };
  const [name, setName] = useState(
    () =>
      editing?.track.name ??
      suggestName(whole.gps ? readCachedPlace(whole.gps, locale) : null),
  );
  const nameTouched = useRef(false);
  useEffect(() => {
    if (editing || !whole.gps) return;
    const ctrl = new AbortController();
    void lookupPlaceName(whole.gps, locale, ctrl.signal).then((place) => {
      if (place && !nameTouched.current) setName(suggestName(place));
    });
    return () => ctrl.abort();
    // Once per form: the suggestion is a starting point, not a binding.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const wasCircuit = editing != null && isLapTrack(editing.track.definition);
  const [circuit, setCircuit] = useState(wasCircuit);
  const [startText, setStartText] = useState(
    formatSessionTime(initial[0], true),
  );
  const [finishText, setFinishText] = useState(
    formatSessionTime(initial[1], true),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** An existing track on the same stretch, found when a new one was about
   * to be created (2026-11-09) — the form asks before duplicating it. */
  const [sameTrack, setSameTrack] = useState<ReturnType<
    typeof findSameTrack<ImuTimedTrack>
  > | null>(null);

  const startMs = parseSessionTime(startText);
  const finishMs = parseSessionTime(finishText);
  const timesValid = circuit
    ? startMs != null && startMs >= 0
    : startMs != null && finishMs != null && startMs >= 0 && finishMs > startMs;
  // Times left where this run crosses the lines: only the name changes.
  const linesUnchanged =
    editing != null &&
    circuit === wasCircuit &&
    startText === formatSessionTime(initial[0], true) &&
    (circuit || finishText === formatSessionTime(initial[1], true));

  function setWindow([a, b]: [number, number]) {
    setStartText(formatSessionTime(a, true));
    setFinishText(formatSessionTime(Math.min(b, fullMs), true));
    setError(null);
    setSameTrack(null);
  }

  async function submit(createAnyway = false) {
    if (busy || !timesValid) return;
    if (!name.trim()) {
      setError(t.errors.nameRequired);
      return;
    }
    let redraw = null;
    if (!linesUnchanged) {
      if (!whole.gps) {
        setError(t.noGps);
        return;
      }
      const made = circuit
        ? createLapTrack(prepared, startMs!)
        : createTimedTrack(prepared, startMs!, Math.min(finishMs!, fullMs));
      if (!made) {
        setError(circuit ? t.noLaps : t.noLines);
        return;
      }
      redraw = { definition: made.definition, referenceSessionId: sessionId };
      // A new track on a stretch an existing one already times: ask first.
      if (!editing && !createAnyway) {
        const found = findSameTrack(
          made.definition,
          tracks,
          runPath(prepared, made.reference.entryMs, made.reference.exitMs),
        );
        if (found) {
          setSameTrack(found);
          return;
        }
      }
    }
    setBusy(true);
    setError(null);
    // "Whole recording" keeps the session whole, though the lines sit
    // clear of the stops inside it; any other window hands the trim back
    // to the lines, which the button then sets. Before the track is saved,
    // so the refresh that saving brings already finds the trim it keeps.
    const wantsWhole = !circuit && startMs! <= 0 && finishMs! >= fullMs - 1;
    const wasWhole = keepsWhole(trim, false, fullMs);
    if (wantsWhole !== wasWhole && !linesUnchanged) {
      const saved = await saveImuSessionTrim(
        sessionId,
        whole,
        wantsWhole ? { startMs: 0, endMs: Math.round(fullMs) } : null,
        false,
      );
      if (saved.status === "error") {
        setBusy(false);
        setError(saved.message);
        return;
      }
    }
    const result = editing
      ? await updateImuTrack({
          trackId: editing.track.id,
          name,
          ...(redraw && { redraw }),
        })
      : await createImuTrack({ name, ...redraw! });
    setBusy(false);
    if (result.status === "error") {
      setError(result.message);
      return;
    }
    // A track drawn from this run is its track, chosen by hand (2026-11-15).
    if (!editing)
      await setImuSessionTrack({
        sessionId,
        trackId: result.id,
        byHand: true,
      });
    router.refresh();
    onSaved(result.id);
  }

  return {
    fullMs,
    name,
    setName: (value: string) => {
      nameTouched.current = true;
      setName(value);
    },
    circuit,
    setCircuit: (value: boolean) => {
      setCircuit(value);
      setError(null);
      setSameTrack(null);
    },
    startText,
    setStartText: (value: string) => {
      setStartText(value);
      setError(null);
      setSameTrack(null);
    },
    finishText,
    setFinishText: (value: string) => {
      setFinishText(value);
      setError(null);
      setSameTrack(null);
    },
    startMs,
    finishMs,
    timesValid,
    setWindow,
    busy,
    error,
    sameTrack,
    submit,
  };
}

function TrackForm({
  onCancel,
  ...options
}: TrackDraftOptions & { onCancel?: () => void }) {
  const t = useProDict().tracks;
  const common = useProDict().common;
  const { trim, visibleMs, editing, onSaved } = options;
  const {
    fullMs,
    name,
    setName,
    circuit,
    setCircuit,
    startText,
    setStartText,
    finishText,
    setFinishText,
    startMs,
    finishMs,
    timesValid,
    setWindow,
    busy,
    error,
    sameTrack,
    submit,
  } = useTrackDraft(options);

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="track-name">{t.name}</Label>
        <Input
          id="track-name"
          value={name}
          placeholder={t.namePlaceholder}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={circuit}
          onChange={(e) => setCircuit(e.target.checked)}
          className="size-4 accent-foreground"
        />
        {t.circuit}
      </label>
      <div className={cn("grid gap-3", !circuit && "grid-cols-2")}>
        <div className="space-y-1.5">
          <Label htmlFor="track-start">
            {circuit ? t.finishLine : t.start}
          </Label>
          <Input
            id="track-start"
            inputMode="numeric"
            placeholder="mm:ss"
            value={startText}
            onChange={(e) => setStartText(e.target.value)}
            aria-invalid={startMs == null || undefined}
            className="font-mono tabular-nums"
          />
        </div>
        {!circuit && (
          <div className="space-y-1.5">
            <Label htmlFor="track-finish">{t.finish}</Label>
            <Input
              id="track-finish"
              inputMode="numeric"
              placeholder="mm:ss"
              value={finishText}
              onChange={(e) => setFinishText(e.target.value)}
              aria-invalid={finishMs == null || undefined}
              className="font-mono tabular-nums"
            />
          </div>
        )}
      </div>
      {!circuit && (
        <div className="flex flex-wrap gap-2">
          {trim && (
            <Chip onClick={() => setWindow([trim.startMs, trim.endMs])}>
              {t.trimWindow}
            </Chip>
          )}
          <Chip onClick={() => setWindow(visibleMs)}>{t.visibleWindow}</Chip>
          <Chip onClick={() => setWindow([0, fullMs])}>{t.wholeRecording}</Chip>
        </div>
      )}
      {/* Only when the times do not read — the long hint went by request,
          2026-10-24. */}
      {!timesValid && (
        <p className="text-sm text-muted-foreground">{t.hintFormat}</p>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {sameTrack ? (
        <div className="space-y-3 rounded-[16px] border border-border bg-muted p-4">
          <p className="text-sm">
            {t.sameTrack(
              sameTrack.track.name,
              Math.round(sameTrack.startM),
              Math.round(sameTrack.finishM),
            )}
          </p>
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <Button
              type="button"
              variant="inverted"
              className="rounded-full sm:flex-1"
              disabled={busy}
              onClick={() => onSaved(sameTrack.track.id)}
            >
              {t.useSameTrack(sameTrack.track.name)}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="rounded-full"
              disabled={busy}
              onClick={() => void submit(true)}
            >
              {busy ? common.saving : t.createAnyway}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row-reverse">
          <Button
            type="submit"
            variant="inverted"
            className="rounded-full sm:flex-1"
            disabled={busy || !timesValid}
          >
            {busy ? common.saving : editing ? t.save : t.create}
          </Button>
          {onCancel && (
            <Button
              type="button"
              variant="outline"
              className="rounded-full"
              disabled={busy}
              onClick={onCancel}
            >
              {t.cancel}
            </Button>
          )}
        </div>
      )}
    </form>
  );
}

/** Under the track's form: draw another track from this run, or delete
 * this one — with its own confirmation (2026-10-26). */
export function TrackEditActions({
  trackId,
  onNew,
  onDeleted,
  inline = false,
  hideNew = false,
}: {
  /** Beside the track's name on the editor's page (2026-11-10): no rule
   * above, the buttons to the right. */
  inline?: boolean;
  /** No "New track" chip: the editor's dropdown offers it (2026-11-15). */
  hideNew?: boolean;
  trackId: string;
  onNew: () => void;
  onDeleted: () => void;
}) {
  const t = useProDict().tracks;
  const common = useProDict().common;
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    const result = await deleteImuTrack(trackId);
    setBusy(false);
    if (result.status === "error") {
      setError(result.message);
      return;
    }
    onDeleted();
    router.refresh();
  }

  return (
    <div
      className={inline ? "space-y-3" : "space-y-3 border-t border-border pt-4"}
    >
      {error && <p className="text-sm text-destructive">{error}</p>}
      {confirming ? (
        <div className="space-y-3 rounded-md border border-destructive/40 p-3">
          <p className="text-sm">{t.deleteConfirm}</p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="destructive"
              className="rounded-full"
              disabled={busy}
              onClick={() => void remove()}
            >
              {busy ? common.saving : t.delete}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="rounded-full"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              {t.cancel}
            </Button>
          </div>
        </div>
      ) : (
        <div
          className={cn(
            "flex flex-wrap gap-2",
            inline ? "justify-end" : "justify-center",
          )}
        >
          {!hideNew && (
            <Chip onClick={onNew}>
              <Plus className="size-3.5" />
              {t.newTrack}
            </Chip>
          )}
          <Chip
            onClick={() => setConfirming(true)}
            className="text-destructive"
          >
            <Trash2 className="size-3.5" />
            {t.delete}
          </Chip>
        </div>
      )}
    </div>
  );
}

/**
 * Where this run stands on its track (by request, 2026-10-26, from a
 * mockup): "2.ª melhor run nesta pista" under the duration, opening the
 * track's times without the drawing controls. The rank is read off the
 * other runs' trims — each run on a track is trimmed to its lines, so its
 * trim IS its time — and needs no file; the popup reads the files and is
 * the exact word. A run whose trim did not come from the lines is not
 * counted. Nothing when the run passes no track.
 */
export function ImuTrackRanking({
  sessionId,
  whole,
  trim,
  visibleMs,
  tracks,
  candidates,
  timed,
  perfect = null,
  open: openProp,
  onOpenChange,
}: {
  sessionId: string;
  whole: ImuSessionData;
  trim: ImuSessionTrim | null;
  visibleMs: [number, number];
  tracks: ImuTimedTrack[];
  candidates: ImuTrackCandidate[];
  timed: TimedRuns;
  /** usePerfectRun's reading, on the owner's account; null elsewhere. */
  perfect?: PerfectRunState | null;
  /** The popup's state held by the page, so the laps card's "View larger"
   * opens it too (2026-11-12); left out, the ranking keeps its own. */
  open?: false | TrackDialogTab;
  onOpenChange?: (open: false | TrackDialogTab) => void;
}) {
  const t = useProDict().tracks;
  const [openOwn, setOpenOwn] = useState<false | TrackDialogTab>(false);
  const open = openProp ?? openOwn;
  const setOpen = onOpenChange ?? setOpenOwn;
  const first = timed.passed[0];
  if (!first) return null;
  const circuit = isLapTrack(first.track.definition);
  const mine = headlineRunMs(first.track.definition, first.runs);
  let rank = 1;
  for (const c of candidates) {
    if (c.id === sessionId || !c.trimByTrack || !c.trim) continue;
    if (!first.track.candidateIds.includes(c.id)) continue;
    // Only the runs kept on this track, as the list (2026-12-22): one with
    // no track counted here, and R0030 — cut by lines it no longer passes —
    // put R0072 6th while the list had it 5th.
    if (c.trackId !== first.track.id) continue;
    if (c.trim.endMs - c.trim.startMs < mine) rank++;
  }
  return (
    // One column for the ranking and the Perfect Run's line, as wide as the
    // wider of them (by request, 2026-11-09): the two buttons match.
    <div className="grid gap-2">
      {perfect && <PerfectRunLine state={perfect} />}
      <button
        type="button"
        onClick={() => setOpen("times")}
        className="inline-flex cursor-pointer items-center gap-2 rounded-[10px] border border-border bg-card px-3 py-1.5 text-sm transition-colors hover:bg-muted lg:justify-center"
      >
        <PodiumGlyph className="size-4" />
        <span>
          {circuit ? (
            <span className="font-semibold">
              {t.lapsSummary(first.runs.length, formatRunTime(mine))}
            </span>
          ) : (
            <>
              <span className="font-semibold">{t.rank(rank)}</span> {t.onTrack}
            </>
          )}
        </span>
      </button>
      {open && (
        <ImuTrackDialog
          open
          onOpenChange={(next) => setOpen(next ? open : false)}
          sessionId={sessionId}
          whole={whole}
          prepared={timed.prepared}
          trim={trim}
          visibleMs={visibleMs}
          passed={timed.passed}
          tracks={tracks}
          candidates={candidates}
          readOnly
          perfect={perfect}
          initialTab={open}
        />
      )}
    </div>
  );
}

/** A podium — the ranking's mark: three steps, the winner's tallest, with
 * a head on it. */
function PodiumGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <circle cx={8} cy={2.6} r={1.9} />
      <rect x={5.5} y={6} width={5} height={10} rx={0.6} />
      <rect x={0.5} y={9.5} width={4.5} height={6.5} rx={0.6} />
      <rect x={11} y={11.5} width={4.5} height={4.5} rx={0.6} />
    </svg>
  );
}

export function Chip({
  onClick,
  className,
  children,
}: {
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium transition-colors hover:bg-muted",
        className,
      )}
    >
      {children}
    </button>
  );
}

/**
 * The start and finish mark: a checkered flag (supplied art,
 * icons/bandeira.svg, 2026-10-24) in place of Lucide's plain one, drawn in
 * the ink around it.
 */
export function FinishFlag({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 38 40"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M0.00900656 21.3756C0.00900656 15.8337 0.0170637 10.2919 1.63562e-05 4.75006C-0.00244218 3.95094 0.272139 3.38778 0.905719 2.91496C5.00031 -0.140654 9.48637 -0.73551 14.2248 0.856294C16.8762 1.74699 19.4358 2.9231 22.0375 3.96866C23.8171 4.68389 25.6156 5.32272 27.5348 5.53818C30.3285 5.85183 32.8124 5.04005 35.0653 3.39858C35.6995 2.9365 36.3286 2.56433 37.1094 2.96725C37.9076 3.37914 37.9979 4.12514 37.9967 4.94506C37.9855 12.7272 37.9832 20.5094 38 28.2916C38.0018 29.13 37.7149 29.7151 37.0509 30.209C33.0661 33.1724 28.6973 33.8173 24.0602 32.3211C21.6189 31.5334 19.2562 30.4857 16.8739 29.5148C14.9299 28.7227 12.9924 27.9276 10.9049 27.6108C8.18971 27.1987 5.70347 27.8216 3.42874 29.3567C3.28332 29.4548 3.18862 29.7387 3.18751 29.9368C3.17202 32.7161 3.17988 35.4954 3.17512 38.2748C3.17361 39.1518 2.67797 39.7967 1.90211 39.9654C0.953559 40.1717 0.0444365 39.4305 0.0138721 38.4053C-0.00569316 37.749 0.00906798 37.0916 0.00905411 36.4346C0.00895109 31.415 0.00900656 26.3953 0.00900656 21.3756ZM13.4584 14.0125C13.3945 13.997 13.33 13.9836 13.2668 13.9656C9.91343 13.0148 6.66042 13.141 3.54453 14.8779C3.24977 15.0422 3.16922 15.2199 3.17032 15.5426C3.18136 18.776 3.17703 22.0094 3.17703 25.2429C3.17703 25.3892 3.17703 25.5356 3.17703 25.7634C6.50711 24.0414 9.9206 23.9041 13.4458 24.8485C13.4458 21.201 13.4458 17.6 13.4465 13.9999C13.7284 14.0924 14.0169 14.1681 14.2912 14.28C16.6735 15.2514 19.0497 16.2387 21.4356 17.201C22.4372 17.6049 23.4576 17.9601 24.5358 18.3622C24.5358 14.9884 24.5386 11.7401 24.5241 8.49182C24.5236 8.37993 24.3709 8.21264 24.2531 8.16572C21.8799 7.22036 19.5016 6.2886 17.124 5.35471C15.931 4.88612 14.7376 4.41873 13.4584 3.91706L13.4584 14.0125ZM24.5568 29.1243C28.0371 30.3007 31.3379 30.1174 34.4563 28.0888C34.7231 27.9152 34.8319 27.7419 34.8305 27.4098C34.8164 24.1924 34.8223 20.9749 34.8209 17.7574C34.8209 17.6166 34.8046 17.4757 34.7917 17.2682C31.5098 19.2131 28.0992 19.3816 24.5568 18.3282V29.1243Z" />
    </svg>
  );
}

/** "This run": the session open on the page, marked in the track popup's
 * lists (by request, 2026-11-12). */
export function ThisRunPill({ label }: { label: string }) {
  return (
    <span className="shrink-0 rounded-full bg-[#D9FF00] px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-[#101014]">
      {label}
    </span>
  );
}

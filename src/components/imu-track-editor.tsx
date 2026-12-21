"use client";

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useProDict, useProLocale } from "@/components/pro-locale";
import type { ImuMountOrientation, ImuSessionData } from "@/lib/imu/format";
import type { ImuSessionTrim } from "@/lib/imu/trim";
import { formatSessionTime } from "@/lib/imu/derive";
import {
  buildTrackIndex,
  createLineAt,
  distanceAt,
  lineCrossings,
  prepareSnapshotSession,
  timeAtDistance,
  type SnapshotGate,
  type SnapshotSession,
} from "@/lib/imu/snapshot";
import { loadWholeImuSession, useImuSession } from "@/lib/imu/use-imu-session";
import {
  createLapTrack,
  createTimedTrack,
  findTimedRuns,
  LINE_HEADING_SPAN_M,
  whyNotPassed,
  type NotPassedReason,
  type TimedRun,
} from "@/lib/imu/timed-track";
import { PERFECT_RUN_SECTORS, sectorBoundaries } from "@/lib/imu/perfect-run";
import {
  candidateTrackId,
  type ImuTimedTrack,
  type ImuTrackCandidate,
} from "@/lib/imu/track-candidates";
import {
  setImuSessionTrack,
  setImuTrackSplits,
} from "@/lib/actions/imu-tracks";
import { setImuSessionWholeIndex } from "@/lib/actions/imu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ImuSessionMap, type ImuMapLine } from "@/components/imu-session-map";
import { ImuTrackBar } from "@/components/imu-track-bar";
import {
  Chip,
  FinishFlag,
  TrackEditActions,
  useTimedRuns,
  useTrackDraft,
  type Passed,
  type Prepared,
} from "@/components/imu-session-track";
import { useAdminUi } from "@/components/admin-ui";

/**
 * The track editor (by request, 2026-11-09): the start and finish drawn on
 * a page of their own — the map large, and under it a bar with the
 * recording's altitude and speed, where the lines are needles to drag. The
 * form beside them is the popup's, through the same useTrackDraft, so a
 * track drawn here is drawn and saved by the popup's rules. Every Pro
 * account since 2026-11-12 (hasPerfectRun), the sector lines' next home.
 */
/** The dropdown's value for a new track (2026-11-15). */
const NEW_TRACK = "nova";

/** Sector lines a track may have, as sectors: from two to twelve. */
const MIN_SECTORS = 2;
const MAX_SECTORS = 12;
/** A sector line keeps this far from its neighbours and the start and
 * finish, m — the bar's own gap. */
const SECTOR_GAP_M = 30;

/** `count` sectors of equal length between two distances: the lines. */
function evenSectors(fromM: number, toM: number, count: number): number[] {
  const out: number[] = [];
  for (let k = 1; k < count; k++) out.push(fromM + ((toM - fromM) * k) / count);
  return out;
}

/** A recording that may pass the track, with its runs on the track as it
 * is saved (possibly none). */
type TrackRuns = {
  name: string;
  prepared: SnapshotSession;
  runs: TimedRun[];
}[];

/** The account's other recordings near a track (its candidates), read
 * once, each with its runs on the track as saved — what the sector lines
 * are counted against, and what a redraw is checked against. Every
 * rider's: the lines are the track's, and each rider's Perfect Run is cut
 * by them. Null while they download. */
function useTrackRuns({
  track,
  sessionId,
  candidates,
  tracks,
}: {
  track: ImuTimedTrack | null;
  sessionId: string;
  candidates: ImuTrackCandidate[];
  /** All the account's tracks: each run read is given its one track among
   * them (2026-12-21), so a track drawn or redrawn here takes the runs it
   * now times without each run's page being opened first. */
  tracks: ImuTimedTrack[];
}): TrackRuns | null {
  const tracksNow = useRef(tracks);
  useEffect(() => {
    tracksNow.current = tracks;
  }, [tracks]);
  const locale = useProLocale();
  const [state, setState] = useState<{ id: string; runs: TrackRuns } | null>(
    null,
  );
  const trackId = track?.id ?? null;
  useEffect(() => {
    if (!track) return;
    let live = true;
    const others = candidates.filter(
      (c) => c.id !== sessionId && track.candidateIds.includes(c.id),
    );
    void (async () => {
      const loaded = await Promise.all(
        others.map(async (c) => {
          const r = await loadWholeImuSession(
            c.storagePath,
            c.mountOrientation,
            locale,
          );
          if (!r.data) return null;
          const prepared = prepareSnapshotSession(r.data);
          // The run's one track among the account's, written when the row
          // says otherwise — a run the rider placed by hand stays put.
          if (!c.trackByHand) {
            const own = candidateTrackId(prepared, c, tracksNow.current);
            if (own !== c.trackId)
              void setImuSessionTrack({
                sessionId: c.id,
                trackId: own,
                byHand: false,
              });
          }
          // …and its index completed, for the runs trimmed before the whole
          // recording's was kept.
          if (!c.indexIsWhole) {
            const full = buildTrackIndex(r.data.gps);
            if (full) void setImuSessionWholeIndex({ sessionId: c.id, full });
          }
          // Kept with no run too: the lines being drawn may bring it back.
          return {
            name: c.name,
            prepared,
            runs: findTimedRuns(prepared, track.definition),
          };
        }),
      );
      if (live)
        setState({
          id: track.id,
          runs: loaded.filter((x): x is TrackRuns[number] => x != null),
        });
    })();
    return () => {
      live = false;
    };
    // Read through the track's id: a refresh hands a new object for the
    // same track, and every file must not be read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackId, sessionId, candidates, locale]);
  if (!track) return [];
  return state?.id === track.id ? state.runs : null;
}

/** How many of the runs cross a line once inside their run. */
function crossingCount(
  gate: SnapshotGate,
  reads: { prepared: SnapshotSession; run: TimedRun }[],
): number {
  let n = 0;
  for (const { prepared, run } of reads) {
    const crossed = lineCrossings(prepared, gate).filter(
      (t) => t > run.entryMs && t < run.exitMs,
    );
    if (crossed.length === 1) n++;
  }
  return n;
}

export function ImuTrackEditor({
  sessionId,
  storagePath,
  mountOrientation,
  trim,
  tracks,
  trackId,
  storedTrackId = null,
  candidates,
}: {
  sessionId: string;
  storagePath: string;
  mountOrientation: ImuMountOrientation | null;
  trim: ImuSessionTrim | null;
  tracks: ImuTimedTrack[];
  /** The track to edit; null draws a new one. */
  trackId: string | null;
  /** The run's one track as its row keeps it (migration 00059). */
  storedTrackId?: string | null;
  candidates: ImuTrackCandidate[];
}) {
  const t = useProDict().tracks;
  const { whole, error } = useImuSession(storagePath, mountOrientation);
  const timed = useTimedRuns(whole, tracks);

  if (error) return <p className="pt-8 text-sm text-destructive">{error}</p>;
  if (!whole || !timed)
    return (
      <p className="pt-8 text-sm text-muted-foreground">{t.editor.loading}</p>
    );
  const editing = trackId
    ? (timed.passed.find((m) => m.track.id === trackId) ?? null)
    : null;
  // The tracks near this run that it does not count on, and why — listed
  // under the dropdown, which offers only those it does (2026-11-15).
  const excluded = tracks.flatMap((track) => {
    if (!track.candidateIds.includes(sessionId)) return [];
    if (timed.passed.some((m) => m.track.id === track.id)) return [];
    const reason = whyNotPassed(timed.prepared, track.definition);
    return reason ? [{ track, reason }] : [];
  });
  return (
    <Editor
      key={editing?.track.id ?? "new"}
      sessionId={sessionId}
      whole={whole}
      prepared={timed.prepared}
      passed={timed.passed}
      trim={trim}
      tracks={tracks}
      editing={editing}
      storedTrackId={storedTrackId}
      excluded={excluded}
      candidates={candidates}
    />
  );
}

function Editor({
  sessionId,
  whole,
  prepared,
  passed,
  trim,
  tracks,
  editing,
  storedTrackId,
  excluded,
  candidates,
}: {
  sessionId: string;
  whole: ImuSessionData;
  prepared: Prepared;
  passed: Passed;
  trim: ImuSessionTrim | null;
  tracks: ImuTimedTrack[];
  editing: Passed[number] | null;
  storedTrackId: string | null;
  excluded: { track: ImuTimedTrack; reason: NotPassedReason }[];
  candidates: ImuTrackCandidate[];
}) {
  const t = useProDict().tracks;
  const common = useProDict().common;
  const adminUi = useAdminUi();
  const router = useRouter();
  const sessionHref = `/pro/sessoes/${sessionId}`;
  const route = prepared.track;
  const [splitsError, setSplitsError] = useState<string | null>(null);
  const [savingSplits, setSavingSplits] = useState(false);
  // The sector lines to keep, set below once they are known and read when
  // the track has saved.
  const gatesRef = useRef<SnapshotGate[]>([]);
  const draft = useTrackDraft({
    sessionId,
    whole,
    prepared,
    trim,
    visibleMs: trim ? [trim.startMs, trim.endMs] : [0, whole.durationMs],
    editing,
    tracks,
    onSaved: (id) => {
      const splits = gatesRef.current;
      // A circuit, or no line could be drawn: no sectors to keep.
      if (splits.length === 0) {
        router.push(sessionHref);
        return;
      }
      setSavingSplits(true);
      void setImuTrackSplits({ trackId: id, splits }).then((result) => {
        setSavingSplits(false);
        if (result.status === "error") {
          setSplitsError(t.editor.sectorsNotSaved(result.message));
          return;
        }
        router.push(sessionHref);
      });
    },
  });
  const {
    fullMs,
    circuit,
    startMs,
    finishMs,
    busy,
    error,
    sameTrack,
    timesValid,
  } = draft;
  const [hoverMs, setHoverMs] = useState<number | null>(null);
  const [cursorMs, setCursorMs] = useState<number | null>(null);

  // The sector lines (by request, 2026-11-09), as distances along this
  // recording: the track's own where this run crosses them, or else six
  // equal sectors between the start and the finish.
  // The track as the lines stand now, and this run on it: on a circuit,
  // the first lap from the line — the one lap the bar shows and the
  // sectors are drawn on (by request, 2026-11-10).
  const drawn = useMemo(() => {
    if (startMs == null) return null;
    if (circuit) return createLapTrack(prepared, startMs);
    if (finishMs == null) return null;
    return createTimedTrack(prepared, startMs, finishMs);
  }, [prepared, startMs, finishMs, circuit]);
  const lap = circuit ? (drawn?.reference ?? null) : null;
  // The stretch the sectors cut: the start to the finish, or the lap.
  const startM = !route
    ? null
    : circuit
      ? lap
        ? distanceAt(route, lap.entryMs)
        : null
      : startMs != null
        ? distanceAt(route, startMs)
        : null;
  const finishM = !route
    ? null
    : circuit
      ? lap
        ? distanceAt(route, lap.exitMs)
        : null
      : finishMs != null && finishMs > (startMs ?? 0)
        ? distanceAt(route, finishMs)
        : null;
  const storedSplits = editing?.track.definition.splits ?? null;
  // The positions, and on a circuit the lap they were placed on.
  const [sectorState, setSectorState] = useState<{
    m: number[];
    lapEntryMs: number | null;
  }>(() => {
    const none = { m: [], lapEntryMs: null };
    if (!route || startM == null || finishM == null) return none;
    const run = editing?.runs[0];
    if (storedSplits && storedSplits.length > 0 && run) {
      const bounds = sectorBoundaries(prepared, storedSplits, run);
      if (bounds)
        return {
          m: bounds.slice(1, -1).map((ms) => distanceAt(route, ms)),
          lapEntryMs: circuit ? run.entryMs : null,
        };
    }
    return {
      m: evenSectors(startM, finishM, PERFECT_RUN_SECTORS),
      lapEntryMs: lap?.entryMs ?? null,
    };
  });
  // On a circuit whose line has moved, the lap is another stretch of the
  // recording; each sector line is found again in it where the bike
  // crossed that same place (by request, 2026-11-10), not left at a
  // distance that now means somewhere else.
  const sectorM = useMemo(() => {
    const { m, lapEntryMs } = sectorState;
    if (!route || !lap || lapEntryMs == null || lapEntryMs === lap.entryMs)
      return m;
    return m
      .map((at) => {
        const gate = createLineAt(
          prepared,
          timeAtDistance(route, at),
          LINE_HEADING_SPAN_M,
        );
        const crossing = gate
          ? lineCrossings(prepared, gate).find(
              (t) => t > lap.entryMs && t < lap.exitMs,
            )
          : undefined;
        return crossing != null ? distanceAt(route, crossing) : null;
      })
      .filter((at): at is number => at != null)
      .sort((a, b) => a - b);
  }, [sectorState, route, lap, prepared]);
  // Until a line is moved or the count changed, the track's own lines are
  // kept as they were stored — redrawn from this run they would land a
  // metre or two off, and move every sector's time for nothing.
  const [touched, setTouched] = useState(false);
  const setSectorM = (next: number[]) => {
    setTouched(true);
    setSectorState({ m: next, lapEntryMs: lap?.entryMs ?? null });
  };
  // The lines between the start and the finish as they stand now: one
  // that a moved start or finish has passed is left out.
  // With none left there (a circuit switched on, the lap elsewhere), six
  // equal sectors of the stretch as it stands.
  const inside = useMemo(() => {
    if (startM == null || finishM == null) return [];
    const kept = sectorM.filter(
      (m) => m >= startM + SECTOR_GAP_M && m <= finishM - SECTOR_GAP_M,
    );
    return kept.length > 0
      ? kept
      : evenSectors(startM, finishM, PERFECT_RUN_SECTORS);
  }, [sectorM, startM, finishM]);
  const sectorsOn = route != null && startM != null && finishM != null;
  const setCount = (count: number) => {
    if (startM == null || finishM == null) return;
    const n = Math.min(MAX_SECTORS, Math.max(MIN_SECTORS, count));
    setSectorM(evenSectors(startM, finishM, n));
  };

  // Each line as it would be drawn.
  const sectorGates = useMemo(
    () =>
      route
        ? inside.map((m) =>
            createLineAt(
              prepared,
              timeAtDistance(route, m),
              LINE_HEADING_SPAN_M,
            ),
          )
        : [],
    [prepared, route, inside],
  );
  const keepStored =
    !touched &&
    storedSplits != null &&
    storedSplits.length > 0 &&
    inside.length === sectorM.length;
  useEffect(() => {
    gatesRef.current = !sectorsOn
      ? []
      : keepStored
        ? storedSplits!
        : sectorGates.filter((g): g is SnapshotGate => g != null);
  }, [sectorGates, sectorsOn, keepStored, storedSplits]);

  // The account's other recordings near the track, as it is saved.
  const trackRuns = useTrackRuns({
    track: editing?.track ?? null,
    sessionId,
    candidates,
    tracks,
  });
  const selfRun = drawn?.reference ?? null;
  // The others timed between the lines as they stand now — deferred, so a
  // drag stays smooth while the reading catches up. Where the lines are
  // the saved ones, their saved runs.
  const deferredDrawn = useDeferredValue(drawn);
  const othersNow = useMemo(() => {
    if (trackRuns == null) return null;
    if (!deferredDrawn) return trackRuns;
    return trackRuns.map((r) => ({
      ...r,
      runs: findTimedRuns(r.prepared, deferredDrawn.definition),
    }));
  }, [trackRuns, deferredDrawn]);
  // A redraw that takes recordings off the track, or brings some back (by
  // request, 2026-11-09: the Cabeço lost three runs to a finish moved
  // past where they ended, and nothing said so).
  const lost = (othersNow ?? [])
    .filter((r, i) => trackRuns![i].runs.length > 0 && r.runs.length === 0)
    .map((r) => r.name);
  const gained = (othersNow ?? [])
    .filter((r, i) => trackRuns![i].runs.length === 0 && r.runs.length > 0)
    .map((r) => r.name);

  // How many of the track's runs cross each sector line: this run and the
  // others, between the lines as they stand now.
  const deferredGates = useDeferredValue(sectorGates);
  const labels = useMemo(() => {
    if (!sectorsOn || othersNow == null) return deferredGates.map(() => null);
    const reads = [
      ...(selfRun ? [{ prepared, run: selfRun }] : []),
      ...othersNow.flatMap((r) =>
        r.runs.map((run) => ({ prepared: r.prepared, run })),
      ),
    ];
    if (reads.length === 0) return deferredGates.map(() => null);
    return deferredGates.map((gate) => {
      if (!gate)
        return { text: t.editor.crossing(0, reads.length), warn: true };
      const n = crossingCount(gate, reads);
      return {
        text: t.editor.crossing(n, reads.length),
        warn: n < reads.length,
      };
    });
  }, [deferredGates, othersNow, selfRun, prepared, sectorsOn, t.editor]);

  // The lines where they would be drawn now, for the map: the start (or a
  // circuit's one line), the sector lines and the finish.
  const lines = useMemo(() => {
    const out: ImuMapLine[] = [];
    const add = (ms: number | null, kind: ImuMapLine["kind"]) => {
      if (ms == null) return;
      const gate = createLineAt(prepared, ms, LINE_HEADING_SPAN_M);
      if (gate) out.push({ ...gate, kind });
    };
    if (circuit) add(startMs, "finish");
    else {
      add(startMs, "start");
      add(finishMs, "finish");
    }
    for (const gate of sectorGates)
      if (gate) out.push({ ...gate, kind: "sector" });
    return out;
  }, [prepared, circuit, startMs, finishMs, sectorGates]);

  const windowMs: [number, number] = lap
    ? [lap.entryMs, lap.exitMs]
    : !circuit && startMs != null && finishMs != null && finishMs > startMs
      ? [startMs, finishMs]
      : [0, fullMs];
  const gps = whole.gps;
  const [choosing, setChoosing] = useState(false);
  // The dropdown's choice: an existing track is this run's from now on,
  // chosen by hand; "new" draws one, which becomes its track on saving.
  async function chooseTrack(value: string) {
    if (value === NEW_TRACK) {
      router.push(`/pro/sessoes/${sessionId}/pista?pista=nova`);
      return;
    }
    setChoosing(true);
    await setImuSessionTrack({ sessionId, trackId: value, byHand: true });
    setChoosing(false);
    router.push(`/pro/sessoes/${sessionId}/pista?pista=${value}`);
    router.refresh();
  }
  const pickerItems = [
    ...passed.map((m) => ({
      value: m.track.id,
      label:
        m.track.id === storedTrackId
          ? `${m.track.name} · ${t.picker.thisRun}`
          : m.track.name,
    })),
    { value: NEW_TRACK, label: t.picker.newOption },
  ];

  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-4 pt-4 pb-10 sm:pt-8">
      {/* One card (by request, 2026-11-10): the name, the map and the bar,
          then the form, parted by a hairline — always one under the other,
          at every width (by request, 2026-11-10). */}
      <div className="overflow-hidden rounded-lg bg-card">
        <div className="min-w-0">
          {/* The name, the map and the bar, one card (by request,
              2026-11-09). */}
          <div>
            {/* The name, with New track and Delete track to its right (by
                request, 2026-11-10). */}
            {/* The label over the row, so the buttons centre on the field
                itself (by request, 2026-11-10). */}
            <div className="space-y-1.5 p-5">
              {/* The title at the top of the card (by request,
                  2026-11-10). */}
              <h1 className="mb-4 flex items-center gap-2.5 font-display text-2xl font-semibold">
                <FinishFlag className="size-6" />
                {editing ? t.editor.editTitle : t.editor.newTitle}
              </h1>
              {/* The run's one track (by request, 2026-11-15): the tracks
                  it counts on, and a new one — in place of the name with
                  "New track" beside it and the other tracks' chips. */}
              {/* The track and its name on one line (by request,
                  2026-11-15). */}
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-48 flex-1 space-y-1.5">
                  <Label htmlFor="track-picker">{t.picker.label}</Label>
                  <Select
                    items={pickerItems}
                    value={editing?.track.id ?? NEW_TRACK}
                    onValueChange={(value) => {
                      if (typeof value === "string") void chooseTrack(value);
                    }}
                    disabled={choosing}
                  >
                    <SelectTrigger
                      id="track-picker"
                      // The name field's height and corners, as the form's
                      // other field (by request, 2026-11-15). `data-[size]`
                      // because the trigger's own h-8 is set that way.
                      className="w-full rounded-sm px-4 text-base data-[size=default]:h-[48px]"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-[16px] p-1">
                      {pickerItems.map((item) => (
                        <SelectItem
                          key={item.value}
                          value={item.value}
                          className="rounded-[12px] py-2.5 pr-9 pl-3 text-base"
                        >
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="min-w-48 flex-1 space-y-1.5">
                  <Label htmlFor="track-name">{t.name}</Label>
                  <Input
                    id="track-name"
                    value={draft.name}
                    placeholder={t.namePlaceholder}
                    onChange={(e) => draft.setName(e.target.value)}
                  />
                </div>
              </div>
              {/* Under them: the tracks near the run that it does not count
                  on, and "Delete track" at the line's end (by request,
                  2026-11-15). */}
              {((excluded.length > 0 && adminUi) || editing) && (
                <div className="flex flex-wrap items-start justify-between gap-3 pt-1">
                  {/* The tracks near the run it does not count on: Dev
                      info (2026-11-23). Without them a spacer keeps
                      "Delete track" at the line's end. */}
                  {excluded.length > 0 && adminUi ? (
                    <div className="min-w-0 flex-1 space-y-1 text-sm text-muted-foreground">
                      <p>{t.picker.excludedTitle}</p>
                      <ul className="space-y-0.5">
                        {excluded.map(({ track, reason }) => (
                          <li key={track.id}>
                            <span className="text-foreground">
                              {track.name}
                            </span>
                            {" — "}
                            {t.picker.reasons[reason]}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <span />
                  )}
                  {editing && (
                    <TrackEditActions
                      inline
                      hideNew
                      trackId={editing.track.id}
                      onNew={() =>
                        router.push(
                          `/pro/sessoes/${sessionId}/pista?pista=nova`,
                        )
                      }
                      onDeleted={() => router.push(sessionHref)}
                    />
                  )}
                </div>
              )}
            </div>
            {gps ? (
              <ImuSessionMap
                gps={gps}
                trackName={editing?.track.name ?? null}
                events={[]}
                windowMs={windowMs}
                speedOn={false}
                cursorMs={hoverMs ?? cursorMs}
                onSeek={setCursorMs}
                lines={lines}
                endMarkPx={10}
                fadeEnds
                className="h-[min(58vh,640px)]"
              />
            ) : (
              <p className="px-5 pb-5 text-sm text-muted-foreground">
                {t.noGps}
              </p>
            )}
            {gps && prepared.track && (
              <div className="px-5 pt-6 pb-4 sm:px-6">
                <ImuTrackBar
                  track={prepared.track}
                  gps={gps}
                  // A circuit's bar is one lap, its two ends the one line
                  // (by request, 2026-11-10): the line moves by its time.
                  startMs={lap ? lap.entryMs : startMs}
                  finishMs={lap ? lap.exitMs : circuit ? null : finishMs}
                  windowM={
                    lap && startM != null && finishM != null
                      ? [startM, finishM]
                      : null
                  }
                  circuit={circuit}
                  onStart={(ms) =>
                    draft.setStartText(formatSessionTime(ms, true))
                  }
                  onFinish={(ms) =>
                    draft.setFinishText(formatSessionTime(ms, true))
                  }
                  cursorMs={cursorMs}
                  onHover={setHoverMs}
                  sectors={
                    sectorsOn
                      ? {
                          positionsM: inside,
                          labels,
                          onChange: (i, m) =>
                            setSectorM(inside.map((x, k) => (k === i ? m : x))),
                        }
                      : null
                  }
                />
                {/* The sectors' controls, and the circuit switch at the
                    row's right (moved here by request, 2026-11-10) — the
                    row stays for it when a circuit hides the sectors. */}
                <div className="mt-8 flex flex-wrap items-center gap-3">
                  {sectorsOn && (
                    <>
                      <span className="text-sm font-semibold">
                        {t.editor.sectors}
                      </span>
                      <div className="flex items-center rounded-full border border-border">
                        <button
                          type="button"
                          aria-label={t.editor.fewerSectors}
                          disabled={inside.length + 1 <= MIN_SECTORS}
                          onClick={() => setCount(inside.length)}
                          className="flex size-8 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-muted disabled:cursor-default disabled:opacity-40"
                        >
                          <Minus className="size-3.5" />
                        </button>
                        <span className="w-6 text-center text-sm font-semibold tabular-nums">
                          {inside.length + 1}
                        </span>
                        <button
                          type="button"
                          aria-label={t.editor.moreSectors}
                          disabled={inside.length + 1 >= MAX_SECTORS}
                          onClick={() => setCount(inside.length + 2)}
                          className="flex size-8 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-muted disabled:cursor-default disabled:opacity-40"
                        >
                          <Plus className="size-3.5" />
                        </button>
                      </div>
                      <Chip onClick={() => setCount(inside.length + 1)}>
                        {t.editor.evenOut}
                      </Chip>
                      {trackRuns == null && (
                        <span className="text-xs text-muted-foreground">
                          {t.editor.counting}
                        </span>
                      )}
                    </>
                  )}
                  {/* A switch, as the app's other on/off choices (by request,
                      2026-11-15; a checkbox before). */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={circuit}
                    onClick={() => draft.setCircuit(!circuit)}
                    className="ml-auto flex cursor-pointer items-center gap-2.5 text-sm"
                  >
                    {t.circuit}
                    <span
                      aria-hidden
                      className={cn(
                        "relative h-5 w-9 shrink-0 rounded-full transition-colors",
                        circuit ? "bg-foreground" : "bg-muted-foreground/30",
                      )}
                    >
                      <span
                        className={cn(
                          "absolute top-0.5 left-0.5 size-4 rounded-full bg-background transition-transform",
                          circuit && "translate-x-4",
                        )}
                      />
                    </span>
                  </button>
                </div>
                {lost.length > 0 && (
                  <p className="mt-4 rounded-[14px] border border-orange-300 bg-orange-50 px-4 py-3 text-sm text-orange-900 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-200">
                    {t.editor.runsLost(lost)}
                  </p>
                )}
                {gained.length > 0 && (
                  <p className="mt-4 rounded-[14px] bg-muted px-4 py-3 text-sm">
                    {t.editor.runsGained(gained)}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        <form
          className="space-y-4 border-t border-border p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void draft.submit();
          }}
        >
          <div className={cn("grid gap-3", !circuit && "grid-cols-2")}>
            <div className="space-y-1.5">
              <Label htmlFor="track-start">
                {circuit ? t.finishLine : t.start}
              </Label>
              <Input
                id="track-start"
                inputMode="numeric"
                placeholder="mm:ss"
                value={draft.startText}
                onChange={(e) => draft.setStartText(e.target.value)}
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
                  value={draft.finishText}
                  onChange={(e) => draft.setFinishText(e.target.value)}
                  aria-invalid={finishMs == null || undefined}
                  className="font-mono tabular-nums"
                />
              </div>
            )}
          </div>
          {!circuit && (
            <div className="flex flex-wrap gap-2">
              {/* "Trim" hidden by request (2026-11-10): the bar's needles
                  are the way to the run here. */}
              <Chip onClick={() => draft.setWindow([0, fullMs])}>
                {t.wholeRecording}
              </Chip>
            </div>
          )}
          {!timesValid && (
            <p className="text-sm text-muted-foreground">{t.hintFormat}</p>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          {splitsError && (
            <p className="text-sm text-destructive">{splitsError}</p>
          )}
          {sameTrack && (
            <div className="space-y-3 rounded-[16px] border border-border bg-muted p-4">
              <p className="text-sm">
                {t.sameTrack(
                  sameTrack.track.name,
                  Math.round(sameTrack.startM),
                  Math.round(sameTrack.finishM),
                )}
              </p>
              <div className="flex flex-col gap-2">
                <Button
                  type="button"
                  variant="inverted"
                  className="rounded-full"
                  disabled={busy}
                  onClick={() =>
                    // The run's track, by hand, where it counts on it.
                    passed.some((m) => m.track.id === sameTrack.track.id)
                      ? void chooseTrack(sameTrack.track.id)
                      : router.push(sessionHref)
                  }
                >
                  {t.useSameTrack(sameTrack.track.name)}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-full"
                  disabled={busy}
                  onClick={() => void draft.submit(true)}
                >
                  {busy ? common.saving : t.createAnyway}
                </Button>
              </div>
            </div>
          )}
          {/* Save and cancel at the card's foot (by request, 2026-11-09),
              the popup's pair: cancel beside, save the wider. */}
          <div className="flex gap-2 border-t border-border pt-4">
            <Button
              variant="outline"
              className="rounded-full px-5"
              disabled={busy}
              render={<Link href={sessionHref} />}
              nativeButton={false}
            >
              {t.cancel}
            </Button>
            <Button
              type="submit"
              variant="inverted"
              className="flex-1 rounded-full"
              disabled={
                busy || savingSplits || !timesValid || sameTrack != null
              }
            >
              {busy || savingSplits
                ? common.saving
                : editing
                  ? t.save
                  : t.create}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

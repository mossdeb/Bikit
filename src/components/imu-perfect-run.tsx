"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useProDict } from "@/components/pro-locale";
import type { Locale } from "@/lib/i18n";
import {
  prepareSnapshotSession,
  type SnapshotGate,
  type SnapshotSession,
} from "@/lib/imu/snapshot";
import { loadWholeImuSession } from "@/lib/imu/use-imu-session";
import {
  findTimedRuns,
  formatRunTime,
  formatSeconds,
  isLapTrack,
  RUN_TIE_MS,
  type TimedRun,
} from "@/lib/imu/timed-track";
import {
  createSplits,
  perfectRun,
  readSectorRun,
  sectorBoundaries,
  type PerfectRun,
  type SectorRun,
} from "@/lib/imu/perfect-run";
import {
  candidateTrackId,
  type ImuTimedTrack,
  type ImuTrackCandidate,
} from "@/lib/imu/track-candidates";
import { setImuTrackSplits } from "@/lib/actions/imu-tracks";
import { ImuRoutePlate } from "@/components/imu-route-plate";

/**
 * Perfect Run in the Pro (2026-11-09, phase 2): every Pro account since
 * 2026-11-12 (hasPerfectRun). The page reads it once, for the first track this run
 * passes — the one the ranking names — from this rider's runs on the same
 * kind of vehicle, and hands it to the ranking's line and to the track
 * dialog's tab. The other runs' files are read here, in the browser, as the
 * track dialog reads them; only those of the same rider and vehicle are
 * downloaded at all.
 *
 * A track never split is split on the first reading — on the fastest run,
 * with the lines placed where the most of the others cross them
 * (createSplits) — and the lines are kept on the track, so the sectors stay
 * the same from one opening to the next.
 */

export type RunLabel = {
  sessionId: string;
  name: string;
  createdAt: string | null;
  /** On a circuit, which of the session's laps (from 1) — several runs
   * share a recording there, and their colours tell laps apart (by
   * request, 2026-11-12). */
  lap?: number;
};

export type PerfectRunState =
  | { status: "loading"; trackId: string }
  | {
      status: "unavailable";
      trackId: string;
      reason: "circuit" | "needsTwo" | "noSectors";
    }
  | {
      status: "ready";
      trackId: string;
      result: PerfectRun;
      labels: Record<string, RunLabel>;
      /** Runs of the pool that miss a sector line. */
      missed: number;
      /** The best actual run's ground, sector by sector, [lat, lon] — the
       * map's lines. */
      paths: [number, number][][];
      riderName: string | null;
      motorbike: boolean;
      /** Every run read into sectors, the session tab's comparisons
       * (2026-12-16): their times, where each crossed the lines on its own
       * recording's clock, and the recording itself — already loaded here,
       * kept so a sector's speed can be drawn against this one's. */
      runs: SectorRun[];
      bounds: Record<string, number[]>;
      sessions: Record<string, SnapshotSession>;
    };

function riderKey(name: string | null): string {
  return (name ?? "").trim().toLocaleLowerCase();
}

type Read = {
  id: string;
  label: RunLabel;
  prepared: SnapshotSession;
  run: TimedRun;
};

export function usePerfectRun({
  enabled,
  sessionId,
  riderName,
  motorbike,
  prepared,
  track,
  runs,
  candidates,
  tracks = null,
  locale,
}: {
  /** All the account's tracks: another run counts on this one only when
   * it is that run's own track (2026-11-15). */
  tracks?: ImuTimedTrack[] | null;
  enabled: boolean;
  sessionId: string;
  riderName: string | null;
  motorbike: boolean;
  /** This recording, whole, prepared for the gates. */
  prepared: SnapshotSession | null;
  /** The first track it passes, and its runs on it. */
  track: ImuTimedTrack | null;
  runs: TimedRun[];
  candidates: ImuTrackCandidate[];
  locale: Locale;
}): PerfectRunState | null {
  const [state, setState] = useState<PerfectRunState | null>(null);
  const trackId = track?.id ?? null;
  const definition = track?.definition ?? null;

  useEffect(() => {
    if (!enabled || !track || !definition || !prepared) return;
    let live = true;
    const done = (next: PerfectRunState) => {
      if (live) setState(next);
    };
    // A circuit's laps are its runs, each cut by the same lines (since
    // 2026-11-10).
    const self = candidates.find((c) => c.id === sessionId);
    const selfLabel: RunLabel = {
      sessionId,
      name: self?.name ?? "",
      createdAt: self?.createdAt ?? null,
    };
    const key = riderKey(riderName);
    const others = candidates.filter(
      (c) =>
        c.id !== sessionId &&
        track.candidateIds.includes(c.id) &&
        riderKey(c.riderName) === key &&
        c.motorbike === motorbike,
    );

    const circuit = isLapTrack(definition);
    void (async () => {
      const reads: Read[] = runs.map((run, k) => ({
        id: `${sessionId}:${k}`,
        label: circuit ? { ...selfLabel, lap: k + 1 } : selfLabel,
        prepared,
        run,
      }));
      const loaded = await Promise.all(
        others.map(async (c) => {
          const r = await loadWholeImuSession(
            c.storagePath,
            c.mountOrientation,
            locale,
          );
          return r.data ? { c, p: prepareSnapshotSession(r.data) } : null;
        }),
      );
      for (const item of loaded) {
        if (!item) continue;
        // A run on another track of its own is not this track's.
        if (tracks && candidateTrackId(item.p, item.c, tracks) !== trackId)
          continue;
        findTimedRuns(item.p, definition).forEach((run, k) =>
          reads.push({
            id: `${item.c.id}:${k}`,
            label: {
              sessionId: item.c.id,
              name: item.c.name,
              createdAt: item.c.createdAt,
              ...(circuit && { lap: k + 1 }),
            },
            prepared: item.p,
            run,
          }),
        );
      }
      if (reads.length < 2) {
        done({ status: "unavailable", trackId: track.id, reason: "needsTwo" });
        return;
      }

      let splits: SnapshotGate[] | null = definition.splits ?? null;
      if (!splits || splits.length === 0) {
        const fastest = reads.reduce((a, b) =>
          b.run.durationMs < a.run.durationMs ? b : a,
        );
        splits = createSplits(
          fastest.prepared,
          definition,
          fastest.run,
          undefined,
          reads
            .filter((r) => r !== fastest)
            .map((r) => ({ prepared: r.prepared, run: r.run })),
        );
        if (splits) {
          const saved = await setImuTrackSplits({ trackId: track.id, splits });
          if (saved.status === "error")
            console.warn("Perfect Run sectors not kept:", saved.message);
        }
      }
      if (!splits) {
        done({ status: "unavailable", trackId: track.id, reason: "noSectors" });
        return;
      }

      const split = { ...definition, splits };
      const sectorRuns: SectorRun[] = [];
      const labels: Record<string, RunLabel> = {};
      const boundsOf: Record<string, number[]> = {};
      const sessionsOf: Record<string, SnapshotSession> = {};
      for (const r of reads) {
        const read = readSectorRun(r.prepared, split, r.run, {
          id: r.id,
          sessionId: r.label.sessionId,
          riderName,
          motorbike,
        });
        if (!read) continue;
        sectorRuns.push(read);
        labels[r.id] = r.label;
        const b = sectorBoundaries(r.prepared, splits, r.run);
        if (b) boundsOf[r.id] = b;
        sessionsOf[r.id] = r.prepared;
      }
      const result = perfectRun(sectorRuns);
      if (!result) {
        done({ status: "unavailable", trackId: track.id, reason: "needsTwo" });
        return;
      }
      const bestRead = reads.find((r) => r.id === result.bestActual.id);
      done({
        status: "ready",
        trackId: track.id,
        result,
        labels,
        missed: reads.length - sectorRuns.length,
        paths: bestRead ? sectorPaths(bestRead, splits) : [],
        riderName,
        motorbike,
        runs: sectorRuns,
        bounds: boundsOf,
        sessions: sessionsOf,
      });
    })();
    return () => {
      live = false;
    };
    // `track` is read through its id and definition; a new object for the
    // same track (a page refresh) must not read every file again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    enabled,
    trackId,
    definition,
    prepared,
    runs,
    candidates,
    tracks,
    sessionId,
    riderName,
    motorbike,
    locale,
  ]);

  if (!enabled || !trackId || !prepared) return null;
  if (!state || state.trackId !== trackId)
    return { status: "loading", trackId };
  return state;
}

/** A run's fixes cut at its sector lines, [lat, lon]. Each piece starts
 * with the last fix before its line, so the pieces meet on the map. */
function sectorPaths(read: Read, splits: SnapshotGate[]): [number, number][][] {
  const track = read.prepared.track;
  const bounds = sectorBoundaries(read.prepared, splits, read.run);
  if (!track || !bounds) return [];
  const out: [number, number][][] = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const piece: [number, number][] = [];
    for (let k = 0; k < track.tMs.length; k++) {
      const t = track.tMs[k];
      const next = track.tMs[k + 1] ?? Infinity;
      if (next < bounds[i] || t > bounds[i + 1]) continue;
      piece.push([track.latDeg[k], track.lonDeg[k]]);
    }
    out.push(piece);
  }
  return out;
}

/** Seconds to the hundredth in the language's own decimals (2026-11-12). */
function seconds(ms: number, locale: Locale = "en"): string {
  return formatSeconds(ms, 2, locale);
}

/** The runs' marks (by request, 2026-11-09: sectors from the same run
 * share its colour), in the order the sectors first name them. Identity
 * only: each sector's run is also written beside its dot. */
const RUN_COLORS = [
  "#6A9BE6",
  "#A38FDB",
  "#5DBE9C",
  "#E2AE55",
  "#E5866B",
  "#D886B4",
];

/** Under the session's time: the Perfect Run's, as a plain note — no
 * longer a button to the dialog (by request, 2026-12-18: the Sectores tab
 * now carries the Perfect Run's whole view). */
export function PerfectRunLine({ state }: { state: PerfectRunState }) {
  const t = useProDict().tracks.perfect;
  if (state.status !== "ready") return null;
  return (
    // Close under the time (by request, 2026-12-18): the column's gap
    // above it is 8 px (20 px from lg), pulled 4 px into the time's line
    // box, whose own leading still clears the digits; 24 px down to the
    // ranking's button.
    <p className="-mt-3 mb-4 text-sm text-foreground tabular-nums lg:-mt-6 lg:text-center">
      {/* In ink, the time in bold (by request, 2026-12-18). */}
      {t.perfectRun}{" "}
      <span className="font-semibold">
        {formatRunTime(state.result.perfectMs)}
      </span>
    </p>
  );
}

/** The track dialog's Perfect Run tab — the mockup of 2026-11-09. */
export function PerfectRunView({
  state,
  sessionId,
  locale,
  upright = false,
}: {
  state: PerfectRunState;
  sessionId: string;
  locale: Locale;
  /** The map turned to stand start-over-finish and stretched to the
   * sectors' list, where the two sit side by side (the Sectores tab, by
   * request 2026-12-18); the track dialog keeps north up. */
  upright?: boolean;
}) {
  const tracksT = useProDict().tracks;
  const t = tracksT.perfect;
  // The bar's segment under the mouse or focus, lighting its row in the
  // list (by request, 2026-11-12).
  const [lit, setLit] = useState<number | null>(null);
  if (state.status === "loading")
    return <p className="text-sm text-muted-foreground">{t.loading}</p>;
  if (state.status === "unavailable")
    return (
      <p className="text-sm text-muted-foreground">
        {state.reason === "circuit"
          ? t.circuit
          : state.reason === "noSectors"
            ? t.noSectors
            : t.needsTwo}
      </p>
    );

  const { result, labels } = state;
  const best = result.bestActual;
  const bestLabel = labels[best.id];
  const total = result.sectors.reduce((s, x) => s + x.bestMs, 0);
  const gains = result.gainMs > RUN_TIE_MS;
  const runOrder = [...new Set(result.sectors.map((s) => s.bestRunId))];
  // This session's runs in the app's lime (by request, 2026-12-18), the
  // others from the palette in order. On a circuit that is every lap of
  // this session (by request, the same day): the pills and the names tell
  // its laps apart.
  const isOwn = (id: string) => labels[id]?.sessionId === sessionId;
  const otherRuns = runOrder.filter((id) => !isOwn(id));
  const colorOf = (id: string) =>
    isOwn(id)
      ? "#C8F500"
      : RUN_COLORS[otherRuns.indexOf(id) % RUN_COLORS.length];
  // The recording's name, and on a circuit the lap: "R0037 · Lap #4".
  const shortName = (id: string) => {
    const label = labels[id];
    if (!label) return "";
    return label.lap != null
      ? `${label.name} · ${tracksT.lapNumbered(label.lap)}`
      : label.name;
  };
  // The list's second line: the recording and its date — the lap goes up
  // beside the sector's name (by request, 2026-11-12).
  // The run's whole name beside the sector's (by request, 2026-12-18);
  // the line under it with the name and date came off.
  const runTitle = (id: string) => labels[id]?.name || null;

  return (
    <div className="space-y-5 @container">
      {/* Three cards (by request, 2026-11-12): the best actual run, the
          Perfect Run, and what lies between them; on a phone the summary
          goes under the two. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-md bg-muted px-4 py-3">
          <p className="text-xs font-medium text-muted-foreground">
            {t.bestActual}
          </p>
          <p className="font-display text-2xl font-semibold tabular-nums sm:text-3xl">
            {formatRunTime(best.durationMs)}
          </p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {bestLabel ? shortName(best.id) : null}
          </p>
        </div>
        <div className="rounded-md bg-muted px-4 py-3">
          <p className="text-xs font-medium text-muted-foreground">
            {t.perfectRun}
          </p>
          <p className="font-display text-2xl font-semibold tabular-nums sm:text-3xl">
            {formatRunTime(result.perfectMs)}
          </p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {t.runs(result.runCount)}
          </p>
        </div>
        {/* Lime, the text in ink (by request, 2026-11-12): the gain is
            what the tab is for. */}
        <div className="col-span-2 flex flex-col items-center justify-center rounded-md bg-[#D9FF00] text-center px-4 py-3 text-[#101014] sm:col-span-1">
          <p className="text-xs font-medium text-[#101014]/70">{t.gainTitle}</p>
          {gains ? (
            <p className="flex items-center gap-1.5 font-display text-2xl font-semibold tabular-nums sm:text-3xl">
              <ArrowDown className="size-5 shrink-0" strokeWidth={2.5} />
              {seconds(result.gainMs, locale)} s
            </p>
          ) : (
            <p className="py-1 text-sm">{t.noGain}</p>
          )}
          {/* The "± x s from the lines" margin is hidden (by request,
              2026-11-12); result.uncertaintyMs is still computed. */}
        </div>
      </div>

      {/* The map and the sectors side by side where the view is wide (the
          Sectores tab, by request 2026-12-18), the map a narrow 360 px on the
          right; one column in the track dialog. */}
      <div className="grid gap-5 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,360px)] @3xl:gap-8">
        {state.paths.length > 1 && (
          <div
            className={upright ? "@3xl:order-2 @3xl:h-full" : "@3xl:order-2"}
          >
            {/* Taller with the summary moved up into the cards (by request,
              2026-11-12). */}
            <ImuRoutePlate
              section={state.paths.flat()}
              segments={state.paths.map((points, i) => ({
                points,
                color: colorOf(result.sectors[i]?.bestRunId ?? ""),
                opacity: 1,
                label: `S${i + 1}`,
              }))}
              upright={upright}
              // A little zoomed out (by request, 2026-12-18).
              pad={44}
              className={cn(
                "h-64 w-full",
                upright && "@3xl:h-full @3xl:min-h-96",
              )}
            />
            {/* No "most to gain" line under it (removed by request,
              2026-11-12): each sector's own row says what it loses. */}
          </div>
        )}

        <div className="pt-2 @3xl:pt-0">
          <p className="mb-4 text-lg font-semibold">{t.sectorsTitle}</p>
          {/* 20 px tall (by request, 2026-11-12). */}
          <div className="mb-3 flex h-5 gap-0.5">
            {result.sectors.map((s, i) => {
              // On hover, the run the sector came from (by request,
              // 2026-11-09) — the bar's own words, so it reads without the
              // list below.
              const tip = `${t.sector(i + 1)} · ${shortName(s.bestRunId)} · ${seconds(s.bestMs, locale)} s`;
              return (
                <span
                  key={i}
                  tabIndex={0}
                  aria-label={tip}
                  onPointerEnter={() => setLit(i)}
                  onPointerLeave={() => setLit(null)}
                  onFocus={() => setLit(i)}
                  onBlur={() => setLit(null)}
                  className="group relative h-full outline-none first:rounded-l-[6px] last:rounded-r-[6px] focus-visible:ring-2 focus-visible:ring-ring"
                  style={{
                    width: `${(s.bestMs / total) * 100}%`,
                    backgroundColor: colorOf(s.bestRunId),
                  }}
                >
                  {/* A wider target than the bar. */}
                  <span aria-hidden className="absolute -inset-y-2 inset-x-0" />
                  <span
                    role="tooltip"
                    className={cn(
                      "pointer-events-none invisible absolute bottom-full z-10 mb-2 rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap text-popover-foreground opacity-0 shadow-md transition-opacity group-hover:visible group-hover:opacity-100 group-focus-visible:visible group-focus-visible:opacity-100",
                      // The end sectors' tips keep inside the dialog.
                      i === 0
                        ? "left-0"
                        : i === result.sectors.length - 1
                          ? "right-0"
                          : "left-1/2 -translate-x-1/2",
                    )}
                  >
                    <span className="font-semibold">{t.sector(i + 1)}</span>
                    {" · "}
                    {shortName(s.bestRunId)}
                    {" · "}
                    <span className="tabular-nums">
                      {seconds(s.bestMs, locale)} s
                    </span>
                  </span>
                </span>
              );
            })}
          </div>
          <ol className="divide-y divide-border">
            {result.sectors.map((s, i) => {
              const label = labels[s.bestRunId];
              const fromBest = s.bestRunId === best.id;
              const lose =
                s.potentialMs != null && s.potentialMs > RUN_TIE_MS
                  ? t.potential(seconds(s.potentialMs, locale))
                  : null;
              const body = (
                <>
                  <span
                    aria-hidden
                    className="size-3 shrink-0 rounded-full"
                    style={{ backgroundColor: colorOf(s.bestRunId) }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-lg font-semibold">
                      {t.sector(i + 1)}
                      {/* The run in regular weight (2026-12-18). */}
                      {(() => {
                        const rest = [
                          runTitle(s.bestRunId),
                          label?.lap != null
                            ? tracksT.lapNumbered(label.lap)
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" - ");
                        return rest ? (
                          <span className="font-normal">{` - ${rest}`}</span>
                        ) : null;
                      })()}
                    </span>
                    {/* Under the name only the pills, for this session's run
                        and the best one (by request, 2026-12-18): the
                        run's code went up beside the sector's name and the
                        line with its name and date came off. */}
                    {(label?.sessionId === sessionId ||
                      fromBest ||
                      (label && label.sessionId !== sessionId)) && (
                      <span className="mt-1 flex items-center gap-1.5 text-xs">
                        {/* Another recording's sector: say the row opens it
                            (by request, 2026-12-18). The row itself is the
                            link, so this is drawn as one, not a second. */}
                        {label && label.sessionId !== sessionId && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 font-semibold text-foreground transition-colors group-hover:bg-foreground group-hover:text-background">
                            {t.goToRun}
                            <ArrowRight className="size-3" />
                          </span>
                        )}
                        {label?.sessionId === sessionId && (
                          <span className="inline-flex shrink-0 items-center rounded-full bg-foreground px-2 py-0.5 font-semibold text-background">
                            {t.thisRunPill}
                          </span>
                        )}
                        {fromBest && (
                          <span className="inline-flex shrink-0 items-center rounded-full bg-[#C8F500] px-2 py-0.5 font-semibold text-[#101014]">
                            {t.bestRunPill}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                  <span className="text-right">
                    <span className="block text-lg font-semibold tabular-nums">
                      {seconds(s.bestMs, locale)} s
                    </span>
                    {lose && (
                      // In a pill (by request, 2026-12-18), in the red the
                      // app gives time to recover.
                      <span className="mt-1 inline-flex items-center rounded-full bg-[#E5484D]/12 px-2 py-0.5 text-xs font-semibold text-[#E5484D] tabular-nums">
                        {lose}
                      </span>
                    )}
                  </span>
                </>
              );
              return (
                <li key={i}>
                  {label && label.sessionId !== sessionId ? (
                    <Link
                      href={`/pro/sessoes/${label.sessionId}`}
                      className={cn(
                        "group -mx-2 flex min-h-[92px] items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-muted",
                        lit === i && "bg-muted",
                      )}
                    >
                      {body}
                    </Link>
                  ) : (
                    // As tall as the laps table's rows (by request, 2026-11-12),
                    // lit when its segment of the bar has the mouse.
                    <div
                      className={cn(
                        "-mx-2 flex min-h-[92px] items-center gap-3 rounded-md px-2 py-2 transition-colors",
                        lit === i && "bg-muted",
                      )}
                    >
                      {body}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      <div className="space-y-1 text-xs text-muted-foreground">
        {result.excluded.length > 0 && (
          <p>{t.excluded(result.excluded.length)}</p>
        )}
        {state.missed > 0 && <p>{t.missed(state.missed)}</p>}
      </div>
    </div>
  );
}

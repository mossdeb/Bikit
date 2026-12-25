/**
 * What a session offers to be shared (2026-12-23): the figures and the
 * traces the share overlays draw, read from the same places the page and
 * the report read them, so a shared number is the number on screen.
 *
 * A figure the recording cannot give is absent, never zero: without GPS
 * there is no speed, and a suspension sensor with no valid signal, no
 * calibration or no known travel has no use to show. A count of nothing
 * (no jumps) is left out too — true, but not worth sharing.
 */

import type { Locale } from "@/lib/i18n";
import { proNumber, proPercent } from "@/lib/i18n/pro";
import {
  formatDurationMillis,
  gForceOf,
  sessionSummary,
  suspensionSeries,
  suspensionStuckAtEnd,
} from "./derive";
import type { ImuSessionData, ImuSuspensionTrace } from "./format";
import type { PerfectRun, SectorRun } from "./perfect-run";
import { buildSessionReport } from "./report";
import { formatRunTime, formatSeconds, RUN_TIE_MS } from "./timed-track";

/** The main IMU's ceiling as the file's G column carries it: the
 * LSM6DS3 reads ±16 g and the column stops at 16.00 (R0173), so a peak
 * there is the limit, not the hit. A hair under 16 for float noise. */
const LSM_CEILING_G = 15.995;

/** The session's hardest G as the page prints it: the high-g sensor's
 * peak when it caught a harder hit than the main IMU reads (null without
 * one: firmware before V15, or no shock past its trigger); otherwise the
 * main IMU's, "≥ 16" at its ceiling. */
export function sessionPeakGText(
  session: Pick<ImuSessionData, "highG">,
  maxG: number,
  locale: Locale,
): string {
  let highG = 0;
  for (const e of session.highG ?? []) if (e.peakG > highG) highG = e.peakG;
  if (highG > maxG) return proNumber(highG, locale, 0);
  return maxG >= LSM_CEILING_G ? "≥ 16" : proNumber(maxG, locale, 2);
}

export type ShareFigureKey =
  | "maxSpeed"
  | "distance"
  | "duration"
  | "elevation"
  | "maxG"
  | "airtime"
  | "jumps"
  | "impacts"
  | "harshness"
  | "chassisMovement"
  | "chatter"
  | "forkUse"
  | "shockUse";

export interface ShareFigure {
  key: ShareFigureKey;
  value: string;
  unit?: string;
}

/** A curve thinned to a fixed number of points, evenly spaced in time. */
export interface ShareTrace {
  values: number[];
  min: number;
  max: number;
}

export interface ShareRoute {
  /** Metres from the first fix, y downwards as on a canvas, north up. No
   * coordinates leave this file. */
  points: { x: number; y: number }[];
}

export interface ShareData {
  figures: Partial<Record<ShareFigureKey, ShareFigure>>;
  traces: {
    speed: ShareTrace | null;
    altitude: ShareTrace | null;
    gForce: ShareTrace | null;
  };
  route: ShareRoute | null;
}

export interface ShareOptions {
  locale: Locale;
  /** The run's time when a track's lines set the trim — the page's own
   * rule; the recording's length otherwise. */
  runMs?: number | null;
  /** The run's ground and drop as the page's track card reads them, when
   * the session is one pass of its track. */
  trackLengthM?: number | null;
  trackDropM?: number | null;
  /** The travels the setup states, mm: the fork's, and the shock's stroke. */
  forkTravelMm?: number | null;
  shockStrokeMm?: number | null;
}

/** Points in a thinned curve: more than a phone can tell apart. */
const TRACE_POINTS = 220;
/** Fixes in the drawn route. */
const ROUTE_POINTS = 600;
/** A route that never leaves this many metres is a parked bike's jitter. */
const ROUTE_MIN_SPAN_M = 30;

/**
 * A channel in `points` equal slices of time, each its highest reading
 * ("max", so the curve's top is the figure beside it) or its mean. A slice
 * with no reading repeats the one before.
 */
export function thinTrace(
  tMs: ArrayLike<number>,
  values: ArrayLike<number>,
  pick: "max" | "mean",
  points = TRACE_POINTS,
): ShareTrace | null {
  const n = Math.min(tMs.length, values.length);
  if (n < 2) return null;
  const t0 = tMs[0];
  const span = tMs[n - 1] - t0;
  if (!(span > 0)) return null;
  const slices = Math.min(points, n);
  const best = new Array<number>(slices).fill(NaN);
  const counts = new Array<number>(slices).fill(0);
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    const k = Math.min(slices - 1, Math.floor(((tMs[i] - t0) / span) * slices));
    if (counts[k] === 0) best[k] = v;
    else if (pick === "max") best[k] = Math.max(best[k], v);
    else best[k] += v;
    counts[k]++;
  }
  const out: number[] = [];
  for (let k = 0; k < slices; k++) {
    if (counts[k] > 0)
      out.push(pick === "mean" ? best[k] / counts[k] : best[k]);
    else if (out.length > 0) out.push(out[out.length - 1]);
  }
  if (out.length < 2) return null;
  return { values: out, min: Math.min(...out), max: Math.max(...out) };
}

const RAD = Math.PI / 180;
const EARTH_R = 6_371_000;

/** The ride's shape in metres, north up. Null when it goes nowhere. */
export function shareRoute(
  latDeg: ArrayLike<number>,
  lonDeg: ArrayLike<number>,
): ShareRoute | null {
  const step = Math.max(1, latDeg.length / ROUTE_POINTS);
  const points: { x: number; y: number }[] = [];
  let origin: [number, number] | null = null;
  for (let k = 0; k < latDeg.length; k += step) {
    const i = Math.floor(k);
    const lat = latDeg[i];
    const lon = lonDeg[i];
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    origin ??= [lat, lon];
    points.push({
      x: (lon - origin[1]) * RAD * EARTH_R * Math.cos(origin[0] * RAD),
      y: -(lat - origin[0]) * RAD * EARTH_R,
    });
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const span = Math.max(
    Math.max(...xs) - Math.min(...xs),
    Math.max(...ys) - Math.min(...ys),
  );
  return points.length > 1 && span >= ROUTE_MIN_SPAN_M ? { points } : null;
}

/** The track's Perfect Run beside this session's run (by request,
 * 2026-12-25). */
export interface SharePerfect {
  /** The best sectors added up, "01:32.410". */
  time: string;
  /** What it is set against: this session's run, its fastest lap when it
   * has several, or the rider's best run when this one misses a line. */
  run: { kind: "thisRun" | "bestLap" | "bestRun"; time: string };
  /** What the run gave away, "+1,70"; null within the lines' error. */
  gap: string | null;
  /** Each sector's best time, its share of the whole, and whether it was
   * ridden in this session. */
  sectors: { time: string; share: number; own: boolean }[];
  route: ShareRoute | null;
  /** The point of the route each sector starts at. */
  cuts: number[];
}

export function sharePerfect(
  state: {
    result: PerfectRun;
    runs: SectorRun[];
    /** The track sector by sector, [lat, lon]. */
    paths: [number, number][][];
  },
  sessionId: string,
  locale: Locale,
): SharePerfect {
  const { result, runs } = state;
  const sessionOf = new Map(runs.map((r) => [r.id, r.sessionId]));
  const own = runs.filter((r) => r.sessionId === sessionId);
  const run = own.length
    ? own.reduce((a, b) => (b.durationMs < a.durationMs ? b : a))
    : result.bestActual;
  const gapMs = run.durationMs - result.perfectMs;

  const pieces = state.paths.map((piece) =>
    piece.filter((p) => p.every(Number.isFinite)),
  );
  const fixes = pieces.flat();
  const route = shareRoute(
    fixes.map((p) => p[0]),
    fixes.map((p) => p[1]),
  );
  // The route keeps one fix in `step`: the cuts follow it.
  const step = Math.max(1, fixes.length / ROUTE_POINTS);
  let before = 0;
  const cuts = pieces.map((piece) => {
    const at = Math.ceil(before / step);
    before += piece.length;
    return at;
  });

  return {
    time: formatRunTime(result.perfectMs),
    run: {
      kind:
        own.length === 0 ? "bestRun" : own.length > 1 ? "bestLap" : "thisRun",
      time: formatRunTime(run.durationMs),
    },
    gap: gapMs > RUN_TIE_MS ? `+${formatSeconds(gapMs, 2, locale)}` : null,
    sectors: result.sectors.map((s) => ({
      time: formatSeconds(s.bestMs, 2, locale),
      share: s.bestMs / result.perfectMs,
      own: sessionOf.get(s.bestRunId) === sessionId,
    })),
    route: cuts.length === result.sectors.length ? route : null,
    cuts,
  };
}

/**
 * How much of its travel a side used at its deepest, as a share, 0–1. Only
 * when it is travel: a valid signal, the logger's zero (LCA1), the sensor's
 * own scale and the travel the setup states. Past the whole travel, one of
 * those four is wrong, and there is no figure.
 */
export function suspensionUse(
  tMs: Float64Array,
  trace: ImuSuspensionTrace | undefined,
  travelMm: number | null | undefined,
): number | null {
  if (!trace || !travelMm || travelMm <= 0) return null;
  // The infrared fork reads a distance, not a rod (sharp-median.ts).
  if (trace.sensor?.infrared || suspensionStuckAtEnd(trace)) return null;
  const series = suspensionSeries(tMs, trace);
  if (!series.travel || series.unit !== "mm") return null;
  let peak = 0;
  for (let i = 0; i < series.values.length; i++)
    if (series.values[i] > peak) peak = series.values[i];
  const share = peak / travelMm;
  return share > 0 && share <= 1 ? share : null;
}

export function buildShareData(
  session: ImuSessionData,
  {
    locale,
    runMs,
    trackLengthM,
    trackDropM,
    forkTravelMm,
    shockStrokeMm,
  }: ShareOptions,
): ShareData {
  const summary = sessionSummary(session);
  const report = buildSessionReport(session, locale);
  const { tMs } = session.channels;
  const gps = session.gps && session.gps.tMs.length > 1 ? session.gps : null;

  const figures: ShareData["figures"] = {};
  const put = (key: ShareFigureKey, value: string, unit?: string) => {
    figures[key] = { key, value, unit };
  };

  if (summary.maxSpeedKmh != null && summary.maxSpeedKmh > 0)
    put("maxSpeed", proNumber(summary.maxSpeedKmh, locale, 1), "km/h");
  const durationMs = runMs ?? summary.durationMs;
  if (durationMs > 0) put("duration", formatDurationMillis(durationMs));
  if (summary.maxG > 0)
    put("maxG", sessionPeakGText(session, summary.maxG, locale), "G");
  if (summary.airtimeMs > 0)
    put("airtime", proNumber(summary.airtimeMs / 1000, locale, 1), "s");
  if (summary.jumpCount > 0) put("jumps", String(summary.jumpCount));
  if (summary.impactCount > 0) put("impacts", String(summary.impactCount));

  // The report's own figures, as it writes them.
  for (const metric of [...report.bike.metrics, ...report.trail.metrics])
    switch (metric.key) {
      case "harshness":
      case "chassisMovement":
      case "chatter":
        put(metric.key, metric.value, metric.unit);
        break;
      case "elevation":
        // "−0 m": the start and the finish at one height say nothing.
        if (/[1-9]/.test(metric.value))
          put("elevation", metric.value, metric.unit);
    }

  // Metres under a kilometre, as the track's card writes them.
  const distanceM = trackLengthM || summary.distanceM;
  if (distanceM != null && distanceM >= 1000)
    put("distance", proNumber(distanceM / 1000, locale, 2), "km");
  else if (distanceM != null && Math.round(distanceM) > 0)
    put("distance", proNumber(distanceM, locale, 0), "m");
  if (trackDropM != null && Number.isFinite(trackDropM)) {
    const drop = Math.round(trackDropM);
    delete figures.elevation;
    if (drop !== 0)
      put(
        "elevation",
        `${drop > 0 ? "−" : "+"}${proNumber(Math.abs(drop), locale, 0)}`,
        "m",
      );
  }

  const { fork, shock } = session.suspension ?? {};
  const forkUse = suspensionUse(tMs, fork, forkTravelMm);
  if (forkUse != null) put("forkUse", proPercent(100 * forkUse, locale));
  const shockUse = suspensionUse(tMs, shock, shockStrokeMm);
  if (shockUse != null) put("shockUse", proPercent(100 * shockUse, locale));

  const speed =
    gps && figures.maxSpeed ? thinTrace(gps.tMs, gps.speedMps, "max") : null;
  return {
    figures,
    traces: {
      speed,
      altitude: gps ? thinTrace(gps.tMs, gps.altitudeM, "mean") : null,
      gForce: thinTrace(tMs, gForceOf(session), "max"),
    },
    route: gps ? shareRoute(gps.latDeg, gps.lonDeg) : null,
  };
}

/**
 * What a linear sensor says of a fork or a shock over a run (2026-12-24, the
 * session's Suspensão tab): where in the travel it lived, how fast it moved,
 * how it came back between hits, and how all that sits against what the
 * frame's accelerometer felt.
 *
 * Every threshold below was chosen on one run (R0213, one lap, one setup)
 * and none is validated: they pick the moments worth a look, they do not
 * grade the suspension. The 0.5 m/s between "low" and "high" speed only
 * classifies the readings — it is not where a damper's circuits part.
 */
import {
  bandpassSeries,
  CHATTER_BAND_HZ,
  lowpassSeries,
  suspensionStuckAtEnd,
} from "./derive";
import { infraredTravel, openInFlight } from "./infrared-travel";
import type {
  GpsChannels,
  ImuChannels,
  ImuEvent,
  ImuSuspensionSensor,
  ImuSuspensionTrace,
} from "./format";

export type SuspensionSide = "fork" | "shock";

/** The mm and m/s thresholds, per end: the shock's shaft moves about 0.4 of
 * what a fork does over the same ground. */
export const LIMITS = {
  fork: { swing: 10, rise: 3, still: 8, stroke: 3, motion: 0.03, bin: 10 },
  shock: { swing: 4, rise: 1.2, still: 3, stroke: 1.2, motion: 0.012, bin: 5 },
} as const;

const GRID_MS = 2;
/** Peaks no further apart than this are one run of hits, ms. */
export const SEQUENCE_GAP_MS = 500;
export const SEQUENCE_MIN_PEAKS = 3;
/** Two peaks further apart than this are not one recovery, ms. */
const PAIR_GAP_MS = 1500;
/** From here up the hits are "fast", per second. */
export const FAST_HITS_PER_S = 5;
/** A compression of this share of the travel or more is a large hit, %. */
export const LARGE_HIT_PCT = 25;
/** Fewer hits of a size than this do not make a return time. */
const MIN_RETURNS = 10;
/** Slower than this counts as standing still, m/s. */
const MOVING_MPS = 1.5;
export const IMPACT_G = 2;
const IMPACT_MERGE_MS = 300;
/** Chatter from here up with the suspension barely moving is worth a look. */
export const HIGH_CHATTER_G = 0.3;
/** From this share of the travel up it is at the bottom, %, and it has to come
 * back under the second before it can touch it again. */
export const BOTTOM_PCT = 95;
const BOTTOM_LEFT_PCT = 85;
/** A bounce: back out of a hit this fast, ms, past where it settles, and in
 * again with the frame feeling no new hit, G. Coming out past it alone says
 * nothing — on R0213, a slow fork, half of the hits did. */
const BOUNCE_RETURN_MS = 250;
const BOUNCE_QUIET_G = 1.5;
/** The classes of shaft speed, m/s; the last has no top. */
export const SPEED_EDGES = [0.05, 0.2, 0.5, 1, 1.5] as const;
/** What the classes call low speed ends here, m/s. */
export const LOW_SPEED_MPS = 0.5;
/** The zero's correction, mm: under the first the calibration stands, over
 * the second it is not to be trusted. */
export const ZERO_VALID_MM = 2;
export const ZERO_INVALID_MM = 10;

/** "estimated": an infrared sensor's, read from the ride itself. */
export type ZeroState = "valid" | "corrected" | "estimated" | "invalid";

export interface Correlated<P> {
  /** Spearman's rank correlation, −1…1; null with too few points. */
  r: number | null;
  points: P[];
}

export interface SuspensionAnalysis {
  side: SuspensionSide;
  travelMm: number | null;
  zero: {
    state: ZeroState;
    correctionMm: number;
    /** The jumps a linear sensor's zero was read from; absent when there
     * were too few, and its furthest opening stands in. */
    flights?: number;
    /** An infrared sensor's: the distance taken as full extension, and the
     * jumps it was read from (0: too few, the furthest readings instead). */
    infrared?: { distanceMm: number; flights: number };
  };
  maxMm: number;
  /** Deepest point as a share of the travel, %; null without the travel. */
  usedPct: number | null;
  /** The moments an infrared sensor lost it, deeper than it measures:
   * `maxMm` and `usedPct` are then the least it used, and the touches of
   * the bottom are not to be counted. Absent when there were none. */
  beyond?: { fromMs: number; toMs: number }[];
  medianMm: number;
  peakCompression: { mps: number; atMs: number };
  peakRebound: { mps: number; atMs: number };
  /** Time in each zone of the travel, %, `binMm` wide from 0. */
  binMm: number;
  zones: number[];
  /** Moving time in each class of SPEED_EDGES, %. */
  compressionSpeeds: number[];
  reboundSpeeds: number[];
  largest: { atMs: number; mm: number; mps: number }[];
  sequences: {
    count: number;
    recoveries: number;
    recoveryPct: number;
    recoveryMs: number;
    residualMm: number;
    packing: number;
  } | null;
  /** The run of hits with the deepest compression, for the chart. */
  shown: ShownSequence | null;
  impacts: Correlated<{ atMs: number; g: number; mm: number }> & {
    still: number;
    stillLimitMm: number;
  };
  chatter: Correlated<{ atMs: number; chatterG: number; mps: number }> & {
    /** Seconds of high chatter with the suspension barely moving. */
    still: number;
    motionLimitMps: number;
  };
  harshness: Correlated<{ atMs: number; ratio: number; mps: number }>;
  rhythm: Correlated<{ atMs: number; perSecond: number; pct: number }> & {
    slowPct: number | null;
    fastPct: number | null;
    fast: number;
  };
  /** How long it takes to give back half of a hit, the middle one of each
   * size, ms (2026-12-26). A time and not a share given back by the next
   * hit: with less time between hits that share drops by itself. Null with
   * too few hits, or when most were cut short by the next. */
  returns: Record<"small" | "large", { n: number; ms: number | null }>;
  /** Every time it reached the bottom of its travel, and how fast it was
   * going in; null without the travel. */
  bottoms: { atMs: number; mps: number }[] | null;
  /** Hits it came back out of quickly, and those it bounced after. */
  bounces: { count: number; of: number };
  /** How much deeper it sat under each braking than in the second before. */
  dives: { atMs: number; mm: number }[];
  /** The chatter and the harshness read with the bike's speed taken out:
   * only with a GPS track. */
  speedControlled: boolean;
}

export interface ShownSequence {
  fromMs: number;
  toMs: number;
  line: { ms: number; mm: number }[];
  peaks: { ms: number; mm: number }[];
  valleys: { ms: number; mm: number }[];
  /** The residual's climb, when it climbs. */
  climb: { fromMm: number; toMm: number; endMm: number } | null;
}

export type SuspensionAnalysisResult =
  | { status: "ok"; analysis: SuspensionAnalysis }
  | {
      status: "none";
      /** Why there is nothing to read. */
      reason:
        "no-signal" | "infrared" | "no-scale" | "no-calibration" | "short";
    };

const none = (
  reason: Extract<SuspensionAnalysisResult, { status: "none" }>["reason"],
): SuspensionAnalysisResult => ({ status: "none", reason });

function quantile(values: ArrayLike<number>, p: number): number {
  const s = Float64Array.from(values).sort();
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN;
}

function ranks(x: number[]): number[] {
  const order = x.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const out: number[] = new Array(x.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j < order.length && order[j][0] === order[i][0]) j++;
    for (let k = i; k < j; k++) out[order[k][1]] = (i + j - 1) / 2;
    i = j;
  }
  return out;
}

/** Spearman's rank correlation; null under 8 points or with no spread. */
export function spearman(x: number[], y: number[]): number | null {
  if (x.length < 8) return null;
  const a = ranks(x);
  const b = ranks(y);
  const mean = (x.length - 1) / 2;
  let xy = 0;
  let xx = 0;
  let yy = 0;
  for (let i = 0; i < a.length; i++) {
    xy += (a[i] - mean) * (b[i] - mean);
    xx += (a[i] - mean) ** 2;
    yy += (b[i] - mean) ** 2;
  }
  return xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : null;
}

/** The same with a third quantity's share taken out of both. */
export function partialSpearman(
  x: number[],
  y: number[],
  z: number[],
): number | null {
  const xy = spearman(x, y);
  const xz = spearman(x, z);
  const yz = spearman(y, z);
  if (xy == null) return null;
  if (xz == null || yz == null) return xy;
  const d = Math.sqrt((1 - xz * xz) * (1 - yz * yz));
  return d > 1e-9 ? (xy - xz * yz) / d : null;
}

export type Strength = "weak" | "medium" | "strong";
export function strengthOf(r: number): Strength {
  const a = Math.abs(r);
  return a >= 0.6 ? "strong" : a >= 0.35 ? "medium" : "weak";
}

function interpolate(
  at: ArrayLike<number>,
  tMs: ArrayLike<number>,
  values: ArrayLike<number>,
): Float64Array {
  const out = new Float64Array(at.length);
  const n = tMs.length;
  if (n === 0) return out;
  let j = 0;
  for (let i = 0; i < at.length; i++) {
    while (j < n - 2 && tMs[j + 1] < at[i]) j++;
    const k = Math.min(j + 1, n - 1);
    const span = tMs[k] - tMs[j];
    const f = span > 0 ? Math.min(1, Math.max(0, (at[i] - tMs[j]) / span)) : 0;
    out[i] = values[j] + f * (values[k] - values[j]);
  }
  return out;
}

interface Turn {
  i: number;
  peak: boolean;
}

/** Where the position turns back by `swing` or more, peaks and valleys
 * taking turns. */
export function turningPoints(x: ArrayLike<number>, swing: number): Turn[] {
  const out: Turn[] = [];
  if (x.length === 0) return out;
  let hi = 0;
  let lo = 0;
  let dir = 0;
  for (let i = 1; i < x.length; i++) {
    if (x[i] > x[hi]) hi = i;
    if (x[i] < x[lo]) lo = i;
    if (dir >= 0 && x[hi] - x[i] >= swing) {
      out.push({ i: hi, peak: true });
      dir = -1;
      lo = i;
    } else if (dir <= 0 && x[i] - x[lo] >= swing) {
      out.push({ i: lo, peak: false });
      dir = 1;
      hi = i;
    }
  }
  return out;
}

/** The furthest the sensor was really extended, as travel from the file's
 * zero: negative when it opened past it. A median of five readings, so one
 * stray sample does not move the zero. */
function furthestExtension(mm: Float64Array): number {
  let least = Infinity;
  const five = new Float64Array(5);
  for (let i = 2; i < mm.length - 2; i++) {
    // Only a reading already past the least can bring a new one.
    if (mm[i] >= least && mm[i - 1] >= least && mm[i + 1] >= least) continue;
    for (let k = 0; k < 5; k++) five[k] = mm[i - 2 + k];
    five.sort();
    if (five[2] < least) least = five[2];
  }
  return least;
}

/** More of the readings than this past the flights' zero, and the flights
 * never opened it fully: nothing on the ground opens it past its stop. */
const PAST_FLIGHTS_SHARE = 0.01;

/** Full extension as travel from the file's zero, read in the air (by
 * request, 2026-12-26): a zero taken with the bike on its wheels leaves the
 * fork a few mm in, and the single furthest reading of a run overstates by
 * how much (R0227: 11.3 mm for 0.1 s, about 8 in every jump). Null with too
 * few flights, or when they fell short of the stop. */
function extensionInFlight(
  tMs: Float64Array,
  mm: Float64Array,
  channels: Parameters<typeof openInFlight>[2],
): { mm: number; flights: number } | null {
  const air = openInFlight(
    tMs,
    mm.map((v) => -v),
    channels,
  );
  if (!air) return null;
  const zero = -air.open;
  let past = 0;
  for (const v of mm) if (v < zero - ZERO_VALID_MM) past++;
  return past > mm.length * PAST_FLIGHTS_SHARE
    ? null
    : { mm: zero, flights: air.flights };
}

export function analyseSuspension(input: {
  side: SuspensionSide;
  trace: ImuSuspensionTrace;
  /** The travel (a shock's stroke) from the setup, mm. */
  travelMm: number | null;
  /** The bike setup's SAG, mm: a residual has to end past it to pack. */
  sagMm: number | null;
  channels: Pick<ImuChannels, "tMs" | "ax" | "ay" | "az">;
  gps: Pick<GpsChannels, "tMs" | "speedMps"> | null;
  /** The session's events, for its brakings. */
  events?: ImuEvent[];
  /** The scale for a file that writes none (SHOCK_ASSUMED_SCALE). */
  assumed?: ImuSuspensionSensor;
  /** When the recording began, for the infrared sensor's table. */
  startedAtMs?: number;
}): SuspensionAnalysisResult {
  const { trace, travelMm, channels } = input;
  if (suspensionStuckAtEnd(trace)) return none("no-signal");
  const nRaw = trace.tMs.length;
  const short = nRaw < 100 || trace.tMs[nRaw - 1] - trace.tMs[0] < 5000;
  if (trace.sensor?.infrared) {
    if (short) return none("short");
    const ir = infraredTravel(trace, channels, input.startedAtMs);
    if (!ir) return none("infrared");
    // Deeper than the travel by this much, the distance is not the shaft's.
    const invalid =
      travelMm != null &&
      ir.mm.reduce((a, b) => Math.max(a, b), 0) > travelMm + ZERO_INVALID_MM;
    const result = analysePosition(
      input,
      ir.tMs,
      ir.mm,
      {
        state: invalid ? "invalid" : "estimated",
        correctionMm: 0,
        infrared: { distanceMm: ir.zeroMm, flights: ir.flights },
      },
      ir.beyond,
    );
    // Seen at the bottom, there was nothing left to miss.
    if (
      result.status === "ok" &&
      ir.beyond.length > 0 &&
      (result.analysis.usedPct ?? 0) < BOTTOM_PCT
    )
      result.analysis.beyond = ir.beyond;
    return result;
  }
  const sensor = trace.sensor?.strokeMm ? trace.sensor : input.assumed;
  const counts = sensor ? sensor.rawMax - sensor.rawMin : 0;
  if (!sensor?.strokeMm || counts <= 0) return none("no-scale");
  const cal = trace.calibration;
  if (!cal) return none("no-calibration");
  if (short) return none("short");

  // ---- Position, from a zero that holds ----
  const perCount = (sensor.strokeMm / counts) * cal.compressionDirection;
  const rawMm = Float64Array.from(
    trace.medianRaw,
    (raw) => (raw - cal.zeroRaw) * perCount,
  );
  const air = extensionInFlight(trace.tMs, rawMm, channels);
  const correctionMm = Math.max(0, -(air?.mm ?? furthestExtension(rawMm)));
  const state: ZeroState =
    correctionMm <= ZERO_VALID_MM
      ? "valid"
      : correctionMm <= ZERO_INVALID_MM
        ? "corrected"
        : "invalid";
  for (let i = 0; i < nRaw; i++)
    rawMm[i] = Math.max(0, rawMm[i] + correctionMm);
  return analysePosition(input, trace.tMs, rawMm, {
    state,
    correctionMm,
    ...(air && { flights: air.flights }),
  });
}

/** The reading of a position, whichever sensor it came from. */
function analysePosition(
  input: Parameters<typeof analyseSuspension>[0],
  tMs: Float64Array,
  mm: Float64Array,
  zero: SuspensionAnalysis["zero"],
  /** When the sensor lost it: those hits have no peak to time from. */
  lost: { fromMs: number; toMs: number }[] = [],
): SuspensionAnalysisResult {
  const { side, travelMm, channels, gps } = input;
  const limit = LIMITS[side];
  const start = tMs[0];
  const m = Math.floor((tMs[tMs.length - 1] - start) / GRID_MS) + 1;
  const grid = Float64Array.from({ length: m }, (_, i) => start + i * GRID_MS);
  const x = interpolate(grid, tMs, mm);

  // ---- Shaft speed, m/s (mm per ms), over a 7-sample mean ----
  const smooth = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    let sum = 0;
    let c = 0;
    for (let q = Math.max(0, i - 3); q <= Math.min(m - 1, i + 3); q++) {
      sum += x[q];
      c++;
    }
    smooth[i] = sum / c;
  }
  const v = new Float64Array(m);
  for (let i = 3; i < m - 3; i++)
    v[i] = (smooth[i + 3] - smooth[i - 3]) / (6 * GRID_MS);

  let deepest = 0;
  let fastest = 0;
  let fastestBack = 0;
  const compressing = new Array<number>(SPEED_EDGES.length).fill(0);
  const rebounding = new Array<number>(SPEED_EDGES.length).fill(0);
  for (let i = 0; i < m; i++) {
    if (x[i] > x[deepest]) deepest = i;
    if (v[i] > v[fastest]) fastest = i;
    if (v[i] < v[fastestBack]) fastestBack = i;
    const speed = Math.abs(v[i]);
    if (speed <= SPEED_EDGES[0]) continue;
    let k = SPEED_EDGES.length - 1;
    while (speed <= SPEED_EDGES[k]) k--;
    (v[i] > 0 ? compressing : rebounding)[k]++;
  }
  const maxMm = x[deepest];
  const shares = (list: number[]) => {
    const total = list.reduce((a, b) => a + b, 0);
    return list.map((c) => (total > 0 ? (c * 100) / total : 0));
  };
  const bins = Math.max(
    1,
    Math.ceil(Math.max(travelMm ?? 0, maxMm) / limit.bin),
  );
  const zones = new Array<number>(bins).fill(0);
  for (let i = 0; i < m; i++)
    zones[Math.min(bins - 1, Math.floor(x[i] / limit.bin))]++;

  // ---- The largest compressions, each a second from the next ----
  const strokes: SuspensionAnalysis["largest"] = [];
  const small = turningPoints(smooth, limit.stroke);
  for (let k = 0; k < small.length; k++) {
    if (!small[k].peak) continue;
    const to = small[k].i;
    const from = small[k - 1]?.i ?? 0;
    let mps = 0;
    for (let i = from; i <= to; i++) mps = Math.max(mps, v[i]);
    let mm = 0;
    for (let i = Math.max(0, to - 3); i <= Math.min(m - 1, to + 3); i++)
      mm = Math.max(mm, x[i]);
    strokes.push({ atMs: grid[to], mm, mps });
  }
  strokes.sort((a, b) => b.mm - a.mm);
  const largest: SuspensionAnalysis["largest"] = [];
  for (const s of strokes) {
    if (largest.length === 6) break;
    if (largest.every((o) => Math.abs(o.atMs - s.atMs) > 1000)) largest.push(s);
  }

  // ---- Touches of the bottom ----
  let bottoms: SuspensionAnalysis["bottoms"] = null;
  if (travelMm) {
    bottoms = [];
    let touching = false;
    for (let i = 0; i < m; i++) {
      const share = (x[i] * 100) / travelMm;
      if (touching) touching = share > BOTTOM_LEFT_PCT;
      else if (share >= BOTTOM_PCT) {
        touching = true;
        let mps = 0;
        for (let k = Math.max(0, i - 100 / GRID_MS); k <= i; k++)
          mps = Math.max(mps, v[k]);
        bottoms.push({ atMs: grid[i], mps });
      }
    }
  }

  // ---- How much deeper it sat under braking ----
  const dives: SuspensionAnalysis["dives"] = [];
  for (const e of input.events ?? []) {
    if (e.kind !== "braking") continue;
    const from = Math.round((e.startMs - start) / GRID_MS);
    const to = Math.min(m, Math.round((e.endMs - start) / GRID_MS));
    const lead = 1000 / GRID_MS;
    if (from < lead || to - from < 200 / GRID_MS) continue;
    dives.push({
      atMs: e.startMs,
      mm:
        quantile(x.subarray(from, to), 0.5) -
        quantile(x.subarray(from - lead, from), 0.5),
    });
  }

  // ---- Runs of hits, and how each one was recovered from ----
  const turns = turningPoints(x, limit.swing);
  const peaks = turns.flatMap((t, k) =>
    t.peak ? [{ i: t.i, before: turns[k - 1], after: turns[k + 1] }] : [],
  );
  type Peak = (typeof peaks)[number];
  const runs: Peak[][] = [];
  let run: Peak[] = [];
  for (const p of peaks) {
    const last = run[run.length - 1];
    if (last && (p.i - last.i) * GRID_MS > SEQUENCE_GAP_MS) {
      if (run.length >= SEQUENCE_MIN_PEAKS) runs.push(run);
      run = [];
    }
    run.push(p);
  }
  if (run.length >= SEQUENCE_MIN_PEAKS) runs.push(run);

  const recoveries = runs.flatMap((r) =>
    r.slice(0, -1).flatMap((p) =>
      p.after
        ? [
            {
              pct: ((x[p.i] - x[p.after.i]) * 100) / x[p.i],
              ms: (p.after.i - p.i) * GRID_MS,
              residual: x[p.after.i],
            },
          ]
        : [],
    ),
  );
  /** The run's longest climb of the residual, three valleys or more, ending
   * past the SAG. */
  const climbOf = (r: Peak[]) => {
    const valleys = [r[0].before, ...r.map((p) => p.after)].flatMap((t) =>
      t ? [t.i] : [],
    );
    let best: { from: number; to: number } | null = null;
    let from = 0;
    for (let k = 1; k <= valleys.length; k++) {
      if (k < valleys.length && x[valleys[k]] > x[valleys[k - 1]] + limit.rise)
        continue;
      if (
        k - from >= 3 &&
        x[valleys[k - 1]] > (input.sagMm ?? 0) &&
        (!best || k - 1 - from > best.to - best.from)
      )
        best = { from, to: k - 1 };
      from = k;
    }
    return best && { from: valleys[best.from], to: valleys[best.to] };
  };
  const median = (list: number[]) => quantile(list, 0.5);
  const sequences = recoveries.length
    ? {
        count: runs.length,
        recoveries: recoveries.length,
        recoveryPct: median(recoveries.map((r) => r.pct)),
        recoveryMs: median(recoveries.map((r) => r.ms)),
        residualMm: median(recoveries.map((r) => r.residual)),
        packing: runs.filter((r) => climbOf(r) != null).length,
      }
    : null;

  // ---- How long half of each hit takes to come back ----
  const large = ((travelMm ?? maxMm) * LARGE_HIT_PCT) / 100;
  const timed: Record<"small" | "large", number[]> = { small: [], large: [] };
  for (const { i, before, after } of peaks) {
    if (!before || !after) continue;
    const [from, to] = [grid[before.i], grid[after.i]];
    if (lost.some((l) => l.toMs >= from && l.fromMs <= to)) continue;
    const size = x[i] - x[before.i];
    let k = i;
    while (k < after.i && x[k] > x[i] - size / 2) k++;
    // The next hit came first: longer than any that made it.
    const ms = x[k] <= x[i] - size / 2 ? (k - i) * GRID_MS : Infinity;
    timed[size >= large ? "large" : "small"].push(ms);
  }
  const returnOf = (list: number[]) => {
    const ms = list.length >= MIN_RETURNS ? quantile(list, 0.5) : Infinity;
    return { n: list.length, ms: Number.isFinite(ms) ? ms : null };
  };
  const returns = {
    small: returnOf(timed.small),
    large: returnOf(timed.large),
  };

  // ---- The run of hits the chart shows: 1.2 s at most ----
  let shown: ShownSequence | null = null;
  const top = (r: Peak[]) => Math.max(...r.map((p) => x[p.i]));
  const chosen = runs.length
    ? runs.reduce((a, b) => (top(b) > top(a) ? b : a))
    : null;
  if (chosen) {
    const peakI = chosen.reduce((a, b) => (x[b.i] > x[a.i] ? b : a)).i;
    const half = 600 / GRID_MS;
    const lead = 40 / GRID_MS;
    const climb = climbOf(chosen);
    const turnsBack = [chosen[0].before, ...chosen.map((p) => p.after)].flatMap(
      (t) => (t ? [t.i] : []),
    );
    // From where the residual starts to climb towards the deepest hit, when
    // it does, to a little past the last valley in reach.
    const from = Math.max(
      0,
      peakI - half,
      (climb && climb.from < peakI && climb.to >= peakI - half
        ? climb.from
        : turnsBack[0]) - lead,
    );
    const last = turnsBack.filter((i) => i <= peakI + half).pop() ?? peakI;
    const to = Math.min(m - 1, peakI + half, Math.max(last, peakI) + 3 * lead);
    const inside = (i: number) => i >= from && i <= to;
    const point = (i: number) => ({ ms: grid[i], mm: x[i] });
    const valleys = turnsBack.filter(inside);
    shown = {
      fromMs: grid[from],
      toMs: grid[to],
      line: Array.from({ length: to - from + 1 }, (_, k) => point(from + k)),
      peaks: chosen
        .map((p) => p.i)
        .filter(inside)
        .map(point),
      valleys: valleys.map(point),
      climb:
        climb && inside(climb.to)
          ? {
              fromMm: x[climb.from],
              toMm: x[climb.to],
              endMm: x[valleys[valleys.length - 1]],
            }
          : null,
    };
  }

  // ---- Recovery against how fast the hits come ----
  const rhythm: SuspensionAnalysis["rhythm"]["points"] = [];
  for (let k = 0; k + 1 < peaks.length; k++) {
    const gap = (peaks[k + 1].i - peaks[k].i) * GRID_MS;
    const valley = peaks[k].after;
    if (!valley || gap > PAIR_GAP_MS) continue;
    const peak = x[peaks[k].i];
    rhythm.push({
      atMs: grid[peaks[k].i],
      perSecond: 1000 / gap,
      pct: ((peak - x[valley.i]) * 100) / peak,
    });
  }
  const fast = rhythm.filter((p) => p.perSecond >= FAST_HITS_PER_S);
  const slow = rhythm.filter((p) => p.perSecond < FAST_HITS_PER_S);

  // ---- Against the frame's accelerometer, on its own timeline ----
  const T = channels.tMs;
  const n = T.length;
  const dynamic = new Float64Array(n);
  for (let i = 0; i < n; i++)
    dynamic[i] = Math.hypot(channels.ax[i], channels.ay[i], channels.az[i]) - 1;
  const pos = interpolate(T, grid, x);
  const low = lowpassSeries(T, pos, CHATTER_BAND_HZ[1]);
  const vel = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) {
    const dt = T[i + 1] - T[i - 1];
    vel[i] = dt > 0 ? (low[i + 1] - low[i - 1]) / dt : 0;
  }
  const at = (ms: number) => {
    let a = 0;
    let b = n;
    while (a < b) {
      const mid = (a + b) >> 1;
      if (T[mid] < ms) a = mid + 1;
      else b = mid;
    }
    return a;
  };
  // ---- Out past where it settles and in again, with no hit to do it ----
  const bounces = { count: 0, of: 0 };
  const finer = turningPoints(x, limit.swing / 2);
  for (let k = 1; k + 2 < finer.length; k++) {
    if (!finer[k].peak) continue;
    const [b, p, w, next] = finer.slice(k - 1, k + 3).map((t) => t.i);
    if (x[p] - x[b] < 2 * limit.swing) continue;
    if ((w - p) * GRID_MS > BOUNCE_RETURN_MS) continue;
    const settled = x.subarray(w + 150 / GRID_MS, w + 650 / GRID_MS);
    if (settled.length < 500 / GRID_MS) continue;
    bounces.of++;
    const rest = quantile(settled, 0.5);
    if (x[w] > rest - limit.swing || x[next] < rest + limit.swing) continue;
    let felt = 0;
    for (let i = at(grid[w] - 20); i < at(grid[next]); i++)
      felt = Math.max(felt, Math.abs(dynamic[i]));
    if (felt < BOUNCE_QUIET_G) bounces.count++;
  }

  const impacts: SuspensionAnalysis["impacts"]["points"] = [];
  for (let i = 0; i < n;) {
    if (Math.abs(dynamic[i]) < IMPACT_G) {
      i++;
      continue;
    }
    let best = i;
    let j = i;
    while (j < n && T[j] - T[i] <= IMPACT_MERGE_MS) {
      if (Math.abs(dynamic[j]) > Math.abs(dynamic[best])) best = j;
      j++;
    }
    i = j;
    const t = T[best];
    // The whole reading has to be inside the suspension's own recording.
    if (t - 150 < start || t + 150 > grid[m - 1]) continue;
    const before = median(Array.from(pos.subarray(at(t - 150), at(t - 60))));
    let most = -Infinity;
    for (let k = at(t - 80); k < at(t + 150); k++)
      most = Math.max(most, pos[k]);
    if (Number.isFinite(before) && most > -Infinity)
      impacts.push({
        atMs: t,
        g: Math.abs(dynamic[best]),
        mm: Math.max(0, most - before),
      });
  }

  const chatterBand = bandpassSeries(T, dynamic, ...CHATTER_BAND_HZ);
  const motionBand = bandpassSeries(T, vel, ...CHATTER_BAND_HZ);
  const speed =
    gps && gps.tMs.length > 1 ? interpolate(T, gps.tMs, gps.speedMps) : null;
  const rms = (s: ArrayLike<number>, a: number, b: number) => {
    let sum = 0;
    for (let i = a; i < b; i++) sum += s[i] * s[i];
    return Math.sqrt(sum / (b - a));
  };
  const seconds: {
    atMs: number;
    speed: number;
    chatterG: number;
    motion: number;
    ratio: number;
    mps: number;
  }[] = [];
  const rate = n > 1 ? ((n - 1) * 1000) / (T[n - 1] - T[0]) : 0;
  for (
    let t = Math.max(T[0], start);
    t + 1000 < Math.min(T[n - 1], grid[m - 1]);
    t += 1000
  ) {
    const a = at(t);
    const b = at(t + 1000);
    if (b - a < 0.8 * rate) continue;
    let mean = 0;
    if (speed) {
      for (let i = a; i < b; i++) mean += speed[i];
      mean /= b - a;
      if (!(mean >= MOVING_MPS)) continue;
    }
    const whole = rms(dynamic, a, b);
    seconds.push({
      atMs: t,
      speed: mean,
      chatterG: rms(chatterBand, a, b),
      motion: rms(motionBand, a, b),
      ratio:
        whole > 0
          ? quantile(dynamic.slice(a, b).map(Math.abs), 0.99) / whole
          : 0,
      mps: quantile(vel.subarray(a, b), 0.99),
    });
  }
  const relate = (a: (s: (typeof seconds)[number]) => number, b: typeof a) =>
    speed
      ? partialSpearman(
          seconds.map(a),
          seconds.map(b),
          seconds.map((s) => s.speed),
        )
      : spearman(seconds.map(a), seconds.map(b));

  return {
    status: "ok",
    analysis: {
      side,
      travelMm,
      zero,
      maxMm,
      usedPct: travelMm ? Math.min(100, (maxMm * 100) / travelMm) : null,
      medianMm: quantile(x, 0.5),
      peakCompression: { mps: v[fastest], atMs: grid[fastest] },
      peakRebound: { mps: -v[fastestBack], atMs: grid[fastestBack] },
      binMm: limit.bin,
      zones: zones.map((c) => (c * 100) / m),
      compressionSpeeds: shares(compressing),
      reboundSpeeds: shares(rebounding),
      largest,
      sequences,
      shown,
      impacts: {
        r: spearman(
          impacts.map((p) => p.g),
          impacts.map((p) => p.mm),
        ),
        points: impacts,
        still: impacts.filter((p) => p.mm < limit.still).length,
        stillLimitMm: limit.still,
      },
      chatter: {
        r: relate(
          (s) => s.chatterG,
          (s) => s.motion,
        ),
        points: seconds.map((s) => ({
          atMs: s.atMs,
          chatterG: s.chatterG,
          mps: s.motion,
        })),
        still: seconds.filter(
          (s) => s.chatterG >= HIGH_CHATTER_G && s.motion < limit.motion,
        ).length,
        motionLimitMps: limit.motion,
      },
      harshness: {
        r: relate(
          (s) => s.ratio,
          (s) => s.mps,
        ),
        points: seconds.map(({ atMs, ratio, mps }) => ({ atMs, ratio, mps })),
      },
      rhythm: {
        r: spearman(
          rhythm.map((p) => p.perSecond),
          rhythm.map((p) => p.pct),
        ),
        points: rhythm,
        slowPct: slow.length ? median(slow.map((p) => p.pct)) : null,
        fastPct: fast.length ? median(fast.map((p) => p.pct)) : null,
        fast: fast.length,
      },
      returns,
      bottoms,
      bounces,
      dives,
      speedControlled: speed != null,
    },
  };
}

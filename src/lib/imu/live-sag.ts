/**
 * The live SAG's "steady" rule (firmware V19.0.038, 2026-11-22): the logger
 * streams each end's compression at ~20 Hz, and a reading is worth saving
 * only once the rider has held still in the riding position for a while.
 *
 * Electrical noise is not what this waits out — at rest both sensors jitter
 * by about 0.05 mm (R0058, bench) — but the rider settling: breathing,
 * balance and weight shifts move the suspension by millimetres. So the
 * spreads below are a rider's, to be tuned on the bike.
 *
 * That holds for the linear sensors. The infrared one (Sharp, firmware
 * V22_SHARP_LIVE_SAG) reads a distance by light and jumps by millimetres
 * standing still: the logger's median covers 5 samples at 500 Hz, 10 ms,
 * too short to calm it. Its end goes through a trimmed mean here, on the
 * screen and in the steady rule (2026-12-25). Its limits are a first guess:
 * no recording of the sensor at rest was at hand to measure its noise.
 */

export interface LiveSagSample {
  /** When it arrived, ms (any monotonic clock, the same for `nowMs`). */
  atMs: number;
  forkMm: number | null;
  shockMm: number | null;
}

/** How long the rider must hold still, ms. */
export const LIVE_SAG_WINDOW_MS = 2000;
/** Fewer readings than this in the window is a link dropping updates: 20 Hz
 * would bring 40. */
export const LIVE_SAG_MIN_SAMPLES = 30;
/** No reading for this long and the stream counts as stalled, ms. */
export const LIVE_SAG_STALE_MS = 1000;
/** The most each end may move inside the window and still be steady, mm. */
export const LIVE_SAG_MAX_SPREAD_MM = { fork: 2, shock: 1 } as const;
/** What the screen averages an infrared end over, ms: long enough to calm
 * the figure, short enough to follow the rider settling. */
export const INFRARED_DISPLAY_MS = 1000;
/** How often an infrared end's figure changes on the screen, ms. */
export const INFRARED_REFRESH_MS = 200;
/** The most an infrared end's readings may scatter (P10 to P90) and still
 * be steady, mm: the firmware's own limit when it calibrates the sensor. */
export const INFRARED_MAX_SCATTER_MM = 10;
/** The share of an infrared end's readings that must be there: it drops
 * one now and then, at the edge of the sensor's range. */
const INFRARED_MIN_VALID = 0.8;

/** What each end carries: true for the infrared sensor. */
export interface LiveSagInfrared {
  fork: boolean;
  shock: boolean;
}
const NO_INFRARED: LiveSagInfrared = { fork: false, shock: false };

/** What to keep of the stream, ms: the window and a margin. */
const KEEP_MS = LIVE_SAG_WINDOW_MS + 1000;

/** The samples worth keeping at `nowMs`, oldest first. */
export function keepRecent(
  samples: LiveSagSample[],
  nowMs: number,
): LiveSagSample[] {
  const from = samples.findIndex((s) => s.atMs >= nowMs - KEEP_MS);
  return from <= 0 ? (from === 0 ? samples : []) : samples.slice(from);
}

/** The stream has gone quiet. */
export function isStale(samples: LiveSagSample[], nowMs: number): boolean {
  const last = samples[samples.length - 1];
  return !last || nowMs - last.atMs > LIVE_SAG_STALE_MS;
}

/** The mean of the middle half of the values: spikes on either side are
 * left out, and what remains is averaged finer than one reading. */
export function trimmedMean(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const cut = Math.floor(sorted.length / 4);
  const middle = sorted.slice(cut, sorted.length - cut);
  return middle.reduce((a, b) => a + b, 0) / middle.length;
}

const present = (values: (number | null)[]) =>
  values.filter((v): v is number => v != null);

/**
 * What the screen shows at the newest reading: a linear end as it came, an
 * infrared one as the trimmed mean of the last INFRARED_DISPLAY_MS — null
 * once most of those readings are missing, so a lost target still shows.
 * While steady, an infrared end shows the steady mean: calmer still, and
 * the very figure "save" would keep.
 */
export function displaySag(
  samples: LiveSagSample[],
  infrared: LiveSagInfrared,
): { forkMm: number | null; shockMm: number | null } | null {
  const last = samples[samples.length - 1];
  if (!last) return null;
  const recent = samples.filter((s) => s.atMs > last.atMs - INFRARED_DISPLAY_MS);
  const steady =
    infrared.fork || infrared.shock
      ? steadySag(samples, last.atMs, infrared)
      : null;
  const end = (key: "forkMm" | "shockMm", filtered: boolean) => {
    if (!filtered) return last[key];
    const nums = present(recent.map((s) => s[key]));
    if (nums.length * 2 > recent.length && steady?.[key] != null)
      return steady[key];
    return nums.length * 2 > recent.length ? trimmedMean(nums) : null;
  };
  return {
    forkMm: end("forkMm", infrared.fork),
    shockMm: end("shockMm", infrared.shock),
  };
}

/**
 * The reading to save, or null while not steady: the mean of each end over
 * the last LIVE_SAG_WINDOW_MS, rounded to a tenth.
 *
 * An end counts when the latest reading has it; a counted end must have a
 * value in every reading of the window and stay within its spread. An end
 * the logger sends as NA throughout (off, or not calibrated) is left out,
 * null, and does not hold the other back. At least one end must count.
 *
 * An infrared end is judged by where it stands, not by each reading: the
 * trimmed means of the window's two halves must agree within the end's
 * spread, the readings' scatter stay under INFRARED_MAX_SCATTER_MM, and a
 * few missing readings are let through. It saves the trimmed mean.
 */
export function steadySag(
  samples: LiveSagSample[],
  nowMs: number,
  infrared: LiveSagInfrared = NO_INFRARED,
): { forkMm: number | null; shockMm: number | null } | null {
  if (samples.length === 0 || isStale(samples, nowMs)) return null;
  // The stream must cover the whole window, not just have started in it.
  if (samples[0].atMs > nowMs - LIVE_SAG_WINDOW_MS) return null;
  const window = samples.filter((s) => s.atMs >= nowMs - LIVE_SAG_WINDOW_MS);
  if (window.length < LIVE_SAG_MIN_SAMPLES) return null;
  const last = window[window.length - 1];

  const end = (key: "forkMm" | "shockMm", spread: number) => {
    if (last[key] == null) return { counted: false, mean: null };
    const values = window.map((s) => s[key]);
    if (values.some((v) => v == null)) return null;
    const nums = values as number[];
    if (Math.max(...nums) - Math.min(...nums) > spread) return null;
    const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
    return { counted: true, mean: Math.round(mean * 10) / 10 };
  };
  const infraredEnd = (key: "forkMm" | "shockMm", spread: number) => {
    const nums = present(window.map((s) => s[key]));
    if (nums.length === 0) return { counted: false, mean: null };
    if (nums.length < window.length * INFRARED_MIN_VALID) return null;
    const sorted = [...nums].sort((a, b) => a - b);
    const at = (p: number) => sorted[Math.round(p * (sorted.length - 1))];
    if (at(0.9) - at(0.1) > INFRARED_MAX_SCATTER_MM) return null;
    const half = Math.floor(nums.length / 2);
    const before = trimmedMean(nums.slice(0, half));
    const after = trimmedMean(nums.slice(half));
    if (before == null || after == null || Math.abs(after - before) > spread)
      return null;
    return { counted: true, mean: Math.round(trimmedMean(nums)! * 10) / 10 };
  };
  const fork = (infrared.fork ? infraredEnd : end)(
    "forkMm",
    LIVE_SAG_MAX_SPREAD_MM.fork,
  );
  const shock = (infrared.shock ? infraredEnd : end)(
    "shockMm",
    LIVE_SAG_MAX_SPREAD_MM.shock,
  );
  if (!fork || !shock || (!fork.counted && !shock.counted)) return null;
  return { forkMm: fork.mean, shockMm: shock.mean };
}

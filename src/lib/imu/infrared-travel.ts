/**
 * Travel from the infrared sensor (2026-12-25). It reads the distance to a
 * target, which closes as the suspension does: travel is how much nearer
 * the target is than with the suspension fully extended.
 *
 * The file does not carry that zero (the logger keeps it in its SCA1
 * record, for the live SAG alone), so it is taken from the ride: in the air
 * nothing loads the suspension and it opens to its stop. On R0218, the
 * first run with it, four separate flights ended within 5 counts of each
 * other (RAW 2454–2459, about 97 mm). The furthest reading will not do: the
 * same run strayed to 116 mm once, on the ground.
 *
 * Assumes the target moves as the shaft does, one to one. An estimate: a
 * file that brings its own zero should win over it.
 */
import { lowpassSeries } from "./derive";
import type { ImuChannels, ImuSuspensionTrace } from "./format";
import {
  SHARP_MEDIAN_DEFAULT,
  sharpMedianRaw,
  sharpRawToMm,
  sharpTableFor,
} from "./sharp-median";

/** The median takes the one-reading spikes; this takes the jitter left
 * (by request, 2026-12-25). On R0218, one run, what the sensor said above
 * 10 Hz while riding was no more than its noise standing still. It costs
 * the peaks 2–3 mm, 5 at the worst of seven, and lowers the speeds. */
export const INFRARED_LOWPASS_HZ = 20;

/** The frame feels less than this in the air, G, averaged over… */
const AIR_G = 0.5;
/** …this long, ms: the engine and the chatter ring on in flight. */
const AIR_MEAN_MS = 40;
/** Shorter than this and the suspension has no time to open, ms. */
const AIR_MIN_MS = 80;
/** Fewer flights than this do not make a zero. */
const AIR_MIN_FLIGHTS = 3;
/** How far a flight opened it: the distance this share of it passes. */
const FLIGHT_SHARE = 0.8;
/** Without them: the distance only this share of the readings passes. */
const FAR_SHARE = 0.99;
/** Closer than the table goes, twice within this, is one moment, ms. */
const BEYOND_JOIN_MS = 100;
/** More readings than this outside the table and there is no travel. */
const MAX_OUTSIDE = 0.2;

export interface InfraredTravel {
  /** The readings inside the table, on the session's timeline. */
  tMs: Float64Array;
  /** Travel, mm, compression positive, never under zero. */
  mm: Float64Array;
  /** The distance taken as full extension, mm. */
  zeroMm: number;
  /** The flights it was read from; 0 when there were too few. */
  flights: number;
  /** When the target came closer than the table measures (2026-12-26): the
   * suspension was past the deepest travel it can show. */
  beyond: { fromMs: number; toMs: number }[];
}

/** When the bike was in the air: [from, to] in ms. */
function flightsOf(
  c: Pick<ImuChannels, "tMs" | "ax" | "ay" | "az">,
): [number, number][] {
  const out: [number, number][] = [];
  const n = c.tMs.length;
  const g = (i: number) => Math.hypot(c.ax[i], c.ay[i], c.az[i]);
  let sum = 0;
  let a = 0;
  let b = 0;
  let from: number | null = null;
  const close = (to: number) => {
    if (from != null && to - from >= AIR_MIN_MS) out.push([from, to]);
    from = null;
  };
  for (let i = 0; i < n; i++) {
    const t = c.tMs[i];
    while (b < n && c.tMs[b] <= t + AIR_MEAN_MS / 2) sum += g(b++);
    while (c.tMs[a] < t - AIR_MEAN_MS / 2) sum -= g(a++);
    if (sum / (b - a) < AIR_G) from ??= t;
    else close(t);
  }
  if (n > 0) close(c.tMs[n - 1]);
  return out;
}

const at = (sorted: ArrayLike<number>, p: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];

/** How far the suspension opened in the air, on any scale that grows as it
 * opens, and the flights that say so; null with too few of them. The fork's
 * linear sensor takes its zero from here too (by request, 2026-12-26). */
export function openInFlight(
  tMs: Float64Array,
  opening: Float64Array,
  channels: Pick<ImuChannels, "tMs" | "ax" | "ay" | "az">,
): { open: number; flights: number } | null {
  const ends: number[] = [];
  let k = 0;
  for (const [from, to] of flightsOf(channels)) {
    while (k < tMs.length && tMs[k] < from) k++;
    const first = k;
    while (k < tMs.length && tMs[k] <= to) k++;
    // Where it held, not its single furthest reading: the noise's.
    if (k > first) ends.push(at(opening.slice(first, k).sort(), FLIGHT_SHARE));
  }
  if (ends.length < AIR_MIN_FLIGHTS) return null;
  ends.sort((a, b) => a - b);
  // A short flight may land before the suspension is fully open, and none
  // opens past the stop: high among them, but not the highest.
  return {
    open: ends[Math.floor((3 * (ends.length - 1)) / 4)],
    flights: ends.length,
  };
}

/** The low-pass, with half a second held at either end: the filter starts
 * from nothing, and would open the recording with a plunge to 0 mm. */
function calm(tMs: Float64Array, mm: number[]): Float64Array {
  const n = mm.length;
  if (n < 2) return Float64Array.from(mm);
  const dt = (tMs[n - 1] - tMs[0]) / (n - 1);
  const pad = Math.ceil(500 / dt);
  const held = (i: number) => mm[Math.min(n - 1, Math.max(0, i - pad))];
  const t = Float64Array.from({ length: n + 2 * pad }, (_, i) => i * dt);
  const x = Float64Array.from(t, (_, i) => held(i));
  return lowpassSeries(t, x, INFRARED_LOWPASS_HZ).slice(pad, pad + n);
}

/** The trace as travel, or null when too much of it is outside the
 * sensor's table. */
export function infraredTravel(
  trace: Pick<ImuSuspensionTrace, "tMs" | "raw">,
  channels: Pick<ImuChannels, "tMs" | "ax" | "ay" | "az">,
  startedAtMs?: number,
): InfraredTravel | null {
  const n = trace.raw.length;
  const table = sharpTableFor(startedAtMs);
  const median = sharpMedianRaw(trace, SHARP_MEDIAN_DEFAULT);
  const distance = Float64Array.from(median, (raw) => sharpRawToMm(raw, table));
  const inside: number[] = [];
  for (let i = 0; i < n; i++) if (Number.isFinite(distance[i])) inside.push(i);
  if (inside.length === 0 || inside.length < n * (1 - MAX_OUTSIDE)) return null;
  const beyond: InfraredTravel["beyond"] = [];
  for (let i = 0; i < n; i++) {
    // The reading grows as the target comes closer.
    if (!(median[i] > table[0].raw)) continue;
    const ms = trace.tMs[i];
    const last = beyond[beyond.length - 1];
    if (last && ms - last.toMs < BEYOND_JOIN_MS) last.toMs = ms;
    else beyond.push({ fromMs: ms, toMs: ms });
  }
  const tMs = Float64Array.from(inside, (i) => trace.tMs[i]);
  const mm = calm(
    tMs,
    inside.map((i) => distance[i]),
  );

  const air = openInFlight(tMs, mm, channels);
  const zeroMm = air?.open ?? at(Float64Array.from(mm).sort(), FAR_SHARE);
  for (let i = 0; i < mm.length; i++) mm[i] = Math.max(0, zeroMm - mm[i]);
  return { tMs, mm, zeroMm, flights: air?.flights ?? 0, beyond };
}

/**
 * The Sharp IR fork sensor's experimental median (2026-11-25, from the spec
 * "Sharp IR · Median 11", BIKIT telemetry engineering): a centred moving
 * median over the ADC's RAW readings, before any conversion, run on each
 * stretch of contiguous samples so it never reaches across a hole.
 *
 * Temporary and for the owner only: the analysis draws it behind a Dev info
 * control, and only on a side whose LIN1 says infrared. Nothing here touches
 * the file, the timestamps or the linear sensors' path.
 *
 * The tables to millimetres are here too: the distance to the target, not
 * travel — that is infrared-travel.ts (2026-12-25).
 */

import type { ImuSuspensionTrace } from "./format";

/** Bumped with any change to the filter or its segmentation. */
export const SHARP_MEDIAN_VERSION = 1;

/** The LIN1 flags bit the firmware sets for a Sharp (infrared) sensor:
 * proposed by the spec as bit 2, and what R0073/R0074 carry (0x06) while
 * every linear file seen carries 0x03. */
export const LIN_FLAG_INFRARED = 0x04;

/** The windows the spec asks to offer; 0 is off. */
export const SHARP_MEDIAN_WINDOWS = [0, 3, 5, 7, 9, 11, 15, 21] as const;
export type SharpMedianWindow = (typeof SHARP_MEDIAN_WINDOWS)[number];
export const SHARP_MEDIAN_DEFAULT: SharpMedianWindow = 11;

/** A step longer than this between two samples starts a new segment. */
export const SHARP_SEGMENT_GAP_MS = 10;

/**
 * Centred moving median over `samples`, `windowSize` odd. The ends use the
 * part of the window that exists; a non-finite sample stays NaN and is left
 * out of its neighbours' windows. As the spec's reference code.
 */
export function medianFilter(
  samples: ArrayLike<number>,
  windowSize = 11,
): Float64Array {
  if (!Number.isInteger(windowSize) || windowSize < 1 || windowSize % 2 === 0)
    throw new Error("Window must be a positive odd integer");
  const output = new Float64Array(samples.length);
  const half = Math.floor(windowSize / 2);
  const values: number[] = [];
  for (let i = 0; i < samples.length; i++) {
    if (!Number.isFinite(samples[i])) {
      output[i] = NaN;
      continue;
    }
    values.length = 0;
    const to = Math.min(samples.length - 1, i + half);
    for (let j = Math.max(0, i - half); j <= to; j++)
      if (Number.isFinite(samples[j])) values.push(samples[j]);
    values.sort((a, b) => a - b);
    const m = Math.floor(values.length / 2);
    output[i] = values.length % 2 ? values[m] : (values[m - 1] + values[m]) / 2;
  }
  return output;
}

/** [start, end) index ranges of contiguous samples: split where the clock
 * stands still or goes back, or steps more than SHARP_SEGMENT_GAP_MS. */
export function contiguousSegments(tMs: ArrayLike<number>): [number, number][] {
  const out: [number, number][] = [];
  let start = 0;
  for (let i = 1; i < tMs.length; i++) {
    const dt = tMs[i] - tMs[i - 1];
    if (!(dt > 0) || dt > SHARP_SEGMENT_GAP_MS) {
      out.push([start, i]);
      start = i;
    }
  }
  if (tMs.length > 0) out.push([start, tMs.length]);
  return out;
}

/** Distance to the target, mm, against the RAW reading, falling. */
export type SharpTable = readonly { mm: number; raw: number }[];

/** The GP2Y0E02A's table, "LUT V1", 40–310 mm: the owner's bench test of
 * 2026-12-11, 12 bits at 3.3 V, the same the firmware V22 carries. Still
 * provisional: it depends on the target, the mounting and the light. */
const GP2Y0E02A_LUT_V1: SharpTable = [
  { mm: 40, raw: 2717 },
  { mm: 50, raw: 2654 },
  { mm: 60, raw: 2628 },
  { mm: 70, raw: 2587 },
  { mm: 80, raw: 2536 },
  { mm: 90, raw: 2471 },
  { mm: 100, raw: 2450 },
  { mm: 120, raw: 2372 },
  { mm: 140, raw: 2264 },
  { mm: 160, raw: 2169 },
  { mm: 180, raw: 2148 },
  { mm: 200, raw: 1986 },
  { mm: 220, raw: 1881 },
  { mm: 240, raw: 1787 },
  { mm: 260, raw: 1741 },
  { mm: 280, raw: 1650 },
  { mm: 290, raw: 1622 },
  { mm: 300, raw: 1580 },
  { mm: 310, raw: 1504 },
];

/** The table before it (the spec's section 06, November 2026), for the
 * recordings made until then: another curve altogether. */
const SHARP_LUT_3V3: SharpTable = [
  { mm: 40, raw: 3701 },
  { mm: 50, raw: 3136 },
  { mm: 60, raw: 2695 },
  { mm: 80, raw: 2060 },
  { mm: 100, raw: 1633 },
  { mm: 120, raw: 1373 },
  { mm: 140, raw: 1173 },
  { mm: 160, raw: 999 },
  { mm: 180, raw: 872 },
  { mm: 200, raw: 774 },
  { mm: 220, raw: 697 },
  { mm: 240, raw: 617 },
  { mm: 260, raw: 556 },
  { mm: 280, raw: 523 },
  { mm: 300, raw: 466 },
];

/** The day of the GP2Y0E02A's bench test: from here on its table holds. */
const GP2Y0E02A_SINCE_MS = Date.UTC(2026, 11, 11);

/** The table for a recording, by when it was made; the current one when the
 * file does not say. */
export function sharpTableFor(startedAtMs?: number): SharpTable {
  return startedAtMs != null && startedAtMs < GP2Y0E02A_SINCE_MS
    ? SHARP_LUT_3V3
    : GP2Y0E02A_LUT_V1;
}

/** Distance to the target, mm, by straight lines between the table's
 * points. Outside the table it is NaN: no extrapolation and no clamping, as
 * the spec says. */
export function sharpRawToMm(
  raw: number,
  table: SharpTable = GP2Y0E02A_LUT_V1,
): number {
  if (!Number.isFinite(raw)) return NaN;
  for (let i = 0; i < table.length - 1; i++) {
    const a = table[i];
    const b = table[i + 1];
    if (raw <= a.raw && raw >= b.raw)
      return a.mm + ((a.raw - raw) / (a.raw - b.raw)) * (b.mm - a.mm);
  }
  return NaN;
}

/** The trace's RAW through the median, segment by segment, index for index
 * with `trace.tMs`. */
export function sharpMedianRaw(
  trace: Pick<ImuSuspensionTrace, "tMs" | "raw">,
  windowSize: number,
): Float64Array {
  const out = new Float64Array(trace.raw.length);
  for (const [a, b] of contiguousSegments(trace.tMs))
    out.set(medianFilter(trace.raw.subarray(a, b), windowSize), a);
  return out;
}

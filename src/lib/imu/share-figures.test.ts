import { describe, expect, it } from "vitest";
import type { ImuSessionData, ImuSuspensionTrace } from "./format";
import {
  buildShareData,
  sessionPeakGText,
  sharePerfect,
  shareRoute,
  suspensionUse,
  thinTrace,
} from "./share-figures";
import { perfectRun, type SectorRun } from "./perfect-run";
import {
  coverPhoto,
  performanceCells,
  sectorColumns,
  turnToFit,
} from "./share-overlay";

/** 40 s at 100 Hz, and 8 m/s heading north with a fix a second. */
function ride(over: Partial<ImuSessionData> = {}): ImuSessionData {
  const n = 4000;
  const tMs = Float64Array.from({ length: n }, (_, i) => i * 10);
  const flat = () => new Float32Array(n);
  const az = Float32Array.from({ length: n }, (_, i) => 1 + 0.5 * Math.sin(i));
  az[2000] = 6;
  const m = 40;
  return {
    format: "test",
    sessionId: null,
    durationMs: 40_000,
    sampleRateHz: 100,
    sampleCount: n,
    channels: {
      tMs,
      ax: flat(),
      ay: flat(),
      az,
      gx: flat(),
      gy: flat(),
      gz: flat(),
      gForce: null,
    },
    gps: {
      tMs: Float64Array.from({ length: m }, (_, s) => s * 1000),
      latDeg: Float64Array.from({ length: m }, (_, s) => 37 + s * 7.2e-5),
      lonDeg: new Float64Array(m).fill(-7),
      altitudeM: Float32Array.from({ length: m }, (_, s) => 300 - s),
      speedMps: new Float32Array(m).fill(8),
      headingDeg: new Float32Array(m),
      distanceM: new Float32Array(m).fill(NaN),
      hAccM: new Float32Array(m).fill(NaN),
    },
    events: [],
    ...over,
  } as ImuSessionData;
}

function trace(
  mm: (i: number) => number,
  over: Partial<ImuSuspensionTrace> = {},
): ImuSuspensionTrace {
  const n = 4000;
  // A 200 mm sensor over 0–4000 counts, its zero at 400: 20 counts a mm.
  const raw = Uint16Array.from({ length: n }, (_, i) => 400 + 20 * mm(i));
  return {
    channel: 0,
    tMs: Float64Array.from({ length: n }, (_, i) => i * 10),
    raw,
    medianRaw: raw,
    sensor: { nominalRateHz: 900, strokeMm: 200, rawMin: 0, rawMax: 4000 },
    calibration: {
      calibrationCount: 1,
      zeroRaw: 400,
      sagRaw: 1000,
      compressionDirection: 1,
    },
    presence: "confirmed",
    ...over,
  };
}
const riding = (i: number) => 40 + (i === 2000 ? 80 : 0);

describe("buildShareData", () => {
  it("gives the ride's figures as the page writes them", () => {
    const { figures } = buildShareData(ride(), { locale: "pt" });
    expect(figures.maxSpeed).toMatchObject({ value: "28,8", unit: "km/h" });
    expect(figures.distance).toMatchObject({ value: "312", unit: "m" });
    expect(figures.duration?.value).toBe("00:40.000");
    expect(figures.elevation).toMatchObject({ value: "−35", unit: "m" });
    expect(figures.maxG).toMatchObject({ value: "6,00", unit: "G" });
  });

  it("leaves out what the recording cannot say, and counts of nothing", () => {
    const { figures, traces, route } = buildShareData(ride({ gps: null }), {
      locale: "en",
    });
    for (const key of [
      "maxSpeed",
      "distance",
      "elevation",
      "jumps",
      "airtime",
      "impacts",
      "forkUse",
      "shockUse",
    ] as const)
      expect(figures[key]).toBeUndefined();
    expect(traces.speed).toBeNull();
    expect(traces.altitude).toBeNull();
    expect(route).toBeNull();
    expect(traces.gForce?.max).toBeCloseTo(6);
  });

  it("takes the track card's ground, drop and time over its own", () => {
    const { figures } = buildShareData(ride(), {
      locale: "en",
      runMs: 39_500,
      trackLengthM: 1234,
      trackDropM: -4.6,
    });
    expect(figures.duration?.value).toBe("00:39.500");
    expect(figures.distance).toMatchObject({ value: "1.23", unit: "km" });
    expect(figures.elevation).toMatchObject({ value: "+5", unit: "m" });
  });
});

describe("sessionPeakGText", () => {
  it("prefers a harder high-g hit, and says ≥ 16 at the ceiling", () => {
    expect(sessionPeakGText({}, 9.547, "pt")).toBe("9,55");
    expect(sessionPeakGText({}, 16, "en")).toBe("≥ 16");
    const highG = [{ peakG: 72.8 }] as unknown as ImuSessionData["highG"];
    expect(sessionPeakGText({ highG }, 16, "en")).toBe("73");
  });
});

describe("suspensionUse", () => {
  const { tMs } = ride().channels;
  it("is the deepest travel over the setup's", () => {
    expect(suspensionUse(tMs, trace(riding), 160)).toBeCloseTo(0.75);
  });
  it("is absent without a valid signal, a zero, a scale or a travel", () => {
    // R0203's fork: a sensor sat on the end of its range.
    const stuck = trace(() => 0, {
      medianRaw: new Uint16Array(4000).fill(20),
    });
    expect(suspensionUse(tMs, stuck, 160)).toBeNull();
    expect(
      suspensionUse(tMs, trace(riding, { calibration: null }), 160),
    ).toBeNull();
    expect(suspensionUse(tMs, trace(riding, { sensor: null }), 160)).toBeNull();
    expect(suspensionUse(tMs, trace(riding), null)).toBeNull();
    expect(suspensionUse(tMs, undefined, 160)).toBeNull();
  });
  it("is absent past the whole travel: one of its inputs is wrong", () => {
    expect(suspensionUse(tMs, trace(riding), 100)).toBeNull();
  });
});

describe("thinTrace", () => {
  it("keeps the peak, whatever slice it falls in", () => {
    const t = Array.from({ length: 1000 }, (_, i) => i);
    const v = t.map((i) => (i === 517 ? 9 : 1));
    const out = thinTrace(t, v, "max", 50)!;
    expect(out.values).toHaveLength(50);
    expect(out.max).toBe(9);
  });
  it("skips readings that are not numbers", () => {
    const out = thinTrace([0, 1, 2, 3], [1, NaN, 3, 3], "mean", 4)!;
    expect(out.values).toEqual([1, 1, 3, 3]);
  });
});

describe("the route", () => {
  it("is null for a bike that stood still", () => {
    expect(shareRoute([37, 37.00001], [-7, -7])).toBeNull();
  });
  it("is turned to fill a tall box, the start on top", () => {
    const east = [0, 50, 100].map((x) => ({ x, y: 0 }));
    const turned = turnToFit(east, { w: 100, h: 400 });
    expect(turned[2].y - turned[0].y).toBeGreaterThan(95);
  });
});

describe("sharePerfect", () => {
  const run = (sessionId: string, k: number, sectorsMs: number[]) =>
    ({
      id: `${sessionId}:${k}`,
      sessionId,
      riderName: null,
      motorbike: false,
      durationMs: sectorsMs.reduce((a, b) => a + b, 0),
      sectorsMs,
      distancesM: sectorsMs.map(() => 100),
      fixGapsMs: sectorsMs.map(() => 100),
      stoppedMs: sectorsMs.map(() => 0),
    }) satisfies SectorRun;
  /** Two sectors of `n` fixes each, heading north. */
  const paths = (n: number) =>
    [0, 1].map((s) =>
      Array.from({ length: n }, (_, i): [number, number] => [
        37 + (s * n + i) * 1e-5,
        -7,
      ]),
    );
  const read = (runs: SectorRun[], sessionId: string, n = 50) =>
    sharePerfect(
      { result: perfectRun(runs)!, runs, paths: paths(n) },
      sessionId,
      "pt",
    );

  it("sets this session's run against the sum, its own sectors marked", () => {
    const p = read(
      [run("a", 0, [10_000, 21_700]), run("b", 0, [11_000, 20_000])],
      "a",
    );
    expect(p.time).toBe("00:30.000");
    expect(p.run).toEqual({ kind: "thisRun", time: "00:31.700" });
    expect(p.gap).toBe("+1,70");
    expect(p.sectors.map((s) => s.own)).toEqual([true, false]);
    expect(p.sectors[1].time).toBe("20,00");
    expect(p.sectors[0].share + p.sectors[1].share).toBeCloseTo(1);
  });
  it("takes the fastest of the session's laps, and no gap under the lines' error", () => {
    const p = read(
      [
        run("a", 0, [12_000, 22_000]),
        run("a", 1, [10_000, 20_100]),
        run("b", 0, [11_000, 20_000]),
      ],
      "a",
    );
    expect(p.run).toEqual({ kind: "bestLap", time: "00:30.100" });
    expect(p.gap).toBeNull();
  });
  it("falls back to the best run when this one misses a line", () => {
    const p = read(
      [run("b", 0, [10_000, 20_000]), run("c", 0, [11_000, 21_000])],
      "a",
    );
    expect(p.run.kind).toBe("bestRun");
    expect(p.sectors.some((s) => s.own)).toBe(false);
  });
  it("keeps the cuts on a thinned route", () => {
    const p = read(
      [run("a", 0, [10_000, 20_000]), run("b", 0, [11_000, 21_000])],
      "a",
      900,
    );
    expect(p.cuts).toEqual([0, 300]);
    expect(p.route!.points.length).toBe(600);
  });
  it("never needs more than three rows", () => {
    for (let n = 2; n <= 12; n++)
      expect(Math.ceil(n / sectorColumns(n))).toBeLessThanOrEqual(3);
  });
});

describe("coverPhoto", () => {
  const frame = { width: 100, height: 200 };
  it("fills the frame and cuts a wide photo at the sides", () => {
    const at = coverPhoto({ width: 400, height: 200, x: 0.5, y: 0.5 }, frame);
    expect(at).toMatchObject({ left: -150, width: 400, height: 200 });
    expect(at.overY).toBe(0);
  });
  it("shows the end it is moved to", () => {
    const at = coverPhoto({ width: 100, height: 400, x: 0, y: 1 }, frame);
    expect(at.top).toBe(-200);
    expect(at.top + at.height).toBe(frame.height);
  });
});

describe("performanceCells", () => {
  it("closes the last row with the ride's own figures", () => {
    const { figures, ...rest } = buildShareData(ride(), { locale: "en" });
    const cells = performanceCells({ figures, ...rest }, "maxSpeed");
    expect(cells.length % 3).toBe(0);
    expect(cells.map((c) => c.key)).not.toContain("maxSpeed");
  });
});

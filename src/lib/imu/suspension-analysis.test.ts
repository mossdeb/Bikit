import { describe, expect, it } from "vitest";
import type { ImuSuspensionTrace } from "./format";
import {
  behaviourAdvice,
  forecastOf,
  sagAfter,
  setupPlans,
  setupWithChange,
  turnDial,
} from "./suspension-advice";
import {
  analyseSuspension,
  partialSpearman,
  spearman,
  strengthOf,
  turningPoints,
  type SuspensionAnalysis,
} from "./suspension-analysis";

const SENSOR = { nominalRateHz: 1000, strokeMm: 200, rawMin: 0, rawMax: 4000 };
/** 20 counts to the mm, the reading falling as it compresses. */
function traceOf(
  mm: (ms: number) => number,
  {
    seconds = 20,
    zeroOffMm = 0,
    ...rest
  }: Partial<ImuSuspensionTrace> & {
    seconds?: number;
    zeroOffMm?: number;
  } = {},
): ImuSuspensionTrace {
  const n = seconds * 1000;
  const raw = Uint16Array.from({ length: n }, (_, i) =>
    Math.round(3900 - mm(i) * 20),
  );
  return {
    channel: 0,
    tMs: Float64Array.from({ length: n }, (_, i) => i),
    raw,
    medianRaw: raw,
    sensor: SENSOR,
    calibration: {
      calibrationCount: 1,
      zeroRaw: 3900 - zeroOffMm * 20,
      sagRaw: 3300,
      compressionDirection: -1,
    },
    presence: "confirmed",
    ...rest,
  };
}

function channelsOf(g: (ms: number) => number, seconds = 20) {
  const n = seconds * 400;
  const tMs = Float64Array.from({ length: n }, (_, i) => i * 2.5);
  return {
    tMs,
    ax: new Float32Array(n),
    ay: new Float32Array(n),
    az: Float32Array.from(tMs, (t) => 1 + g(t)),
  };
}

const read = (
  trace: ImuSuspensionTrace,
  g: (ms: number) => number = () => 0,
  sagMm: number | null = 30,
) =>
  analyseSuspension({
    side: "fork",
    trace,
    travelMm: 180,
    sagMm,
    channels: channelsOf(g),
    gps: null,
  });
const ok = (...args: Parameters<typeof read>): SuspensionAnalysis => {
  const r = read(...args);
  if (r.status !== "ok") throw new Error(r.reason);
  return r.analysis;
};

/** A half-sine bump `mm` deep over `base`, `at`…`at + ms`. */
const bump = (t: number, at: number, ms: number, mm: number) =>
  t >= at && t <= at + ms ? mm * Math.sin((Math.PI * (t - at)) / ms) : 0;

describe("analyseSuspension", () => {
  it("reads the position, the zones and the travel used", () => {
    const a = ok(traceOf((t) => (t < 200 ? 0 : 35) + bump(t, 9000, 400, 55)));
    expect(a.medianMm).toBeCloseTo(35, 1);
    expect(a.maxMm).toBeCloseTo(90, 0);
    expect(a.usedPct).toBeCloseTo(50, 0);
    expect(a.zones).toHaveLength(18);
    expect(a.zones.indexOf(Math.max(...a.zones))).toBe(3);
    expect(a.zones.reduce((x, y) => x + y)).toBeCloseTo(100, 5);
    expect(a.largest[0].atMs).toBeCloseTo(9200, -1);
  });

  it("tells a zero that holds from one the suspension opened past", () => {
    const mm = (t: number) => 20 + 20 * Math.sin(t / 300);
    expect(ok(traceOf(mm)).zero.state).toBe("valid");
    const off = ok(traceOf(mm, { zeroOffMm: 7 }));
    expect(off.zero.state).toBe("corrected");
    expect(off.zero.correctionMm).toBeCloseTo(7, 1);
    expect(off.maxMm).toBeCloseTo(40, 0);
    expect(ok(traceOf(mm, { zeroOffMm: 15 })).zero.state).toBe("invalid");
  });

  it("does not move the zero for one stray reading", () => {
    const trace = traceOf((t) => 30 + 10 * Math.sin(t / 300));
    trace.medianRaw[5000] = 4000;
    expect(ok(trace).zero.correctionMm).toBe(0);
  });

  it("measures the shaft's speed in m/s, both ways", () => {
    // 60 mm down in 60 ms and back in 120: 1 m/s and 0.5 m/s.
    const a = ok(
      traceOf((t) => {
        const p = t % 1000;
        return p < 60 ? p : p < 180 ? 60 - (p - 60) / 2 : 0;
      }),
    );
    expect(a.peakCompression.mps).toBeCloseTo(1, 1);
    expect(a.peakRebound.mps).toBeCloseTo(0.5, 1);
    expect(a.compressionSpeeds.reduce((x, y) => x + y)).toBeCloseTo(100, 5);
  });

  it("finds a run of hits whose residual climbs", () => {
    const valleys = [10, 25, 40, 55, 10];
    const a = ok(
      traceOf((t) => {
        const k = Math.floor((t - 5000) / 100);
        if (k < 0 || k >= 4) return 10;
        const f = (t - 5000 - k * 100) / 100;
        return (
          valleys[k] +
          (valleys[k + 1] - valleys[k]) * f +
          40 * Math.sin(Math.PI * f)
        );
      }),
    );
    expect(a.sequences?.count).toBe(1);
    expect(a.sequences?.recoveries).toBe(3);
    expect(a.sequences?.packing).toBe(1);
    expect(a.shown?.peaks).toHaveLength(4);
    expect(a.shown?.climb).not.toBeNull();
    expect(a.shown!.climb!.toMm).toBeGreaterThan(a.shown!.climb!.fromMm);
    expect(a.rhythm.fast).toBeGreaterThan(0);
  });

  it("counts the impacts the suspension barely moved for", () => {
    const at = [3000, 6000, 9000, 12000];
    const a = ok(
      traceOf((t) => 30 + bump(t, 2950, 200, 40) + bump(t, 5950, 200, 40)),
      (t) => at.reduce((s, h) => s + bump(t, h - 10, 20, 4), 0),
    );
    expect(a.impacts.points).toHaveLength(4);
    expect(a.impacts.still).toBe(2);
    expect(a.impacts.r).toBeNull();
  });

  it("says why there is nothing to read", () => {
    const mm = (t: number) => 30 + 10 * Math.sin(t / 300);
    const reason = (t: ImuSuspensionTrace) => {
      const r = read(t);
      return r.status === "none" ? r.reason : null;
    };
    expect(reason(traceOf(mm, { calibration: null }))).toBe("no-calibration");
    expect(reason(traceOf(mm, { sensor: null }))).toBe("no-scale");
    expect(reason(traceOf(mm, { sensor: { ...SENSOR, infrared: true } }))).toBe(
      "infrared",
    );
    expect(reason(traceOf(mm, { seconds: 2 }))).toBe("short");
    expect(reason(traceOf(() => 194))).toBe("no-signal");
  });
});

describe("correlations", () => {
  const x = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  it("reads rank order, not size", () => {
    expect(
      spearman(
        x,
        x.map((v) => v ** 3),
      ),
    ).toBeCloseTo(1);
    expect(
      spearman(
        x,
        x.map((v) => -v),
      ),
    ).toBeCloseTo(-1);
    expect(spearman(x.slice(0, 5), x.slice(0, 5))).toBeNull();
    expect(
      spearman(
        x,
        x.map(() => 1),
      ),
    ).toBeNull();
  });
  it("takes a common cause out", () => {
    const z = Array.from({ length: 200 }, (_, i) => i);
    const a = z.map((v) => v + 30 * Math.sin(v * 7.3));
    const b = z.map((v) => v + 30 * Math.sin(v * 3.1 + 1));
    expect(spearman(a, b)!).toBeGreaterThan(0.7);
    expect(Math.abs(partialSpearman(a, b, z)!)).toBeLessThan(0.25);
  });
  it("words them", () => {
    expect([0.69, 0.42, -0.28].map(strengthOf)).toEqual([
      "strong",
      "medium",
      "weak",
    ]);
  });
});

describe("turningPoints", () => {
  it("takes turns between peaks and valleys past the swing", () => {
    expect(turningPoints([0, 20, 5, 6, 4, 30, 28, 10], 10)).toEqual([
      { i: 0, peak: false },
      { i: 1, peak: true },
      { i: 4, peak: false },
      { i: 5, peak: true },
    ]);
  });
});

describe("suspension advice", () => {
  const damper = {
    pressurePsi: 95,
    travelMm: 180,
    sagMm: 31.7,
    compressionLow: 10,
    compressionHigh: 5,
    reboundLow: 10,
    reboundHigh: 5,
  };
  const base = ok(traceOf((t) => 30 + 30 * Math.sin(t / 300)));
  const like = (over: Partial<SuspensionAnalysis>): SuspensionAnalysis => ({
    ...base,
    ...over,
  });
  const r0213 = like({
    usedPct: 63,
    impacts: {
      ...base.impacts,
      points: Array.from({ length: 48 }, () => ({ atMs: 0, g: 3, mm: 4 })),
      still: 25,
    },
    chatter: { ...base.chatter, still: 5 },
    rhythm: { ...base.rhythm, slowPct: 77, fastPct: 49, fast: 14 },
  });

  it("puts the pressure first and the clicks after", () => {
    const b = behaviourAdvice(r0213, damper);
    expect(b.first).toBe("impacts");
    expect(b.impacts).toEqual({ knob: "pressurePsi", from: 95, to: 90 });
    expect(b.vibrations?.to).toBe(12);
    expect(b.recovery?.to).toBe(11);
    expect(sagAfter(damper, b.impacts!)?.mm).toBeCloseTo(33.5, 1);
  });

  it("makes one priority change per plan", () => {
    const p = setupPlans(r0213, damper);
    expect(p.comfortable?.first.to).toBe(90);
    expect(p.comfortable?.optional.map((o) => o.change.to)).toEqual([
      11, 12, 6,
    ]);
    expect(p.aggressive?.first).toEqual({
      knob: "compressionLow",
      from: 10,
      to: 8,
    });
    expect(p.aggressive?.optional.map((o) => o.change.to)).toEqual([
      11, 100, 4,
    ]);
  });

  it("only adds pressure first with the travel nearly all used", () => {
    const p = setupPlans(like({ usedPct: 95 }), damper);
    expect(p.aggressive?.first.to).toBe(100);
    expect(p.comfortable?.first.knob).toBe("compressionLow");
  });

  it("suggests nothing on a calibration that cannot be trusted", () => {
    const bad = like({ zero: { state: "invalid", correctionMm: 14 } });
    expect(setupPlans(bad, damper)).toEqual({
      comfortable: null,
      aggressive: null,
    });
    expect(
      behaviourAdvice({ ...r0213, zero: bad.zero }, damper).first,
    ).toBeNull();
  });

  it("forecasts a direction only where the tuning rules give one", () => {
    expect(forecastOf({ knob: "pressurePsi", from: 95, to: 90 })).toEqual({
      absorption: "more",
      control: null,
      support: "less",
      recovery: null,
    });
    expect(forecastOf({ knob: "compressionLow", from: 10, to: 8 })).toEqual({
      absorption: "less",
      control: "more",
      support: "more",
      recovery: null,
    });
    expect(
      Object.values(forecastOf({ knob: "reboundLow", from: 10, to: 11 })),
    ).toEqual([null, null, null, null]);
  });

  it("turns only the dials the damper has", () => {
    expect(turnDial({ springRateLbs: 450 }, "pressure", -1)).toBeNull();
    expect(
      turnDial({ compressionMode: "simple", compression: 6 }, "hsc", 1),
    ).toBeNull();
    expect(
      turnDial({ compressionMode: "simple", compression: 6 }, "lsc", 2)?.knob,
    ).toBe("compression");
    expect(turnDial({ compressionLow: 1 }, "lsc", -2)).toBeNull();
    expect(turnDial({ pressurePsi: 200 }, "pressure", -1)?.to).toBe(190);
    expect(turnDial(undefined, "lsc", 2)).toBeNull();
  });

  it("drops the SAG measured on the old pressure when saving", () => {
    const saved = setupWithChange(
      { fork: damper, rider: { weightKg: 80 } },
      "fork",
      {
        knob: "pressurePsi",
        from: 95,
        to: 90,
      },
    );
    expect(saved.fork).toMatchObject({ pressurePsi: 90, compressionLow: 10 });
    expect(saved.fork?.sagMm).toBeUndefined();
    expect(saved.rider?.weightKg).toBe(80);
    expect(damper.sagMm).toBe(31.7);
  });
});

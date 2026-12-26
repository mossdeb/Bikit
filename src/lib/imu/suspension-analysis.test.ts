import { describe, expect, it } from "vitest";
import type { ImuEvent, ImuSuspensionTrace } from "./format";
import {
  behaviourAdvice,
  bouncesBack,
  forecastOf,
  lacksSupport,
  sagAfter,
  setupPlans,
  setupWithChange,
  turnDial,
  usualDive,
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
  events: ImuEvent[] = [],
) =>
  analyseSuspension({
    side: "fork",
    trace,
    travelMm: 180,
    sagMm,
    channels: channelsOf(g),
    gps: null,
    events,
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

  // In the air for 300 ms every four seconds.
  const airborne = (ms: number) => ms % 4000 >= 2000 && ms % 4000 < 2300;
  const jumps = (ms: number) => (airborne(ms) ? -1 : 0);

  it("reads the zero in the air, not from the furthest opening", () => {
    // 8 mm past the zero in every jump, 12 for a tenth of a second.
    const mm = (ms: number) =>
      ms >= 9000 && ms < 9100 ? 0 : airborne(ms) ? 4 : 40;
    const r = ok(traceOf(mm, { zeroOffMm: 12 }), jumps);
    expect(r.zero.flights).toBe(5);
    expect(r.zero.state).toBe("corrected");
    expect(r.zero.correctionMm).toBeCloseTo(8, 0);
    // The same ride without the jumps keeps the old rule.
    const still = ok(traceOf(mm, { zeroOffMm: 12 })).zero;
    expect(still.flights).toBeUndefined();
    expect(still.state).toBe("invalid");
  });

  it("does not trust jumps that never opened it fully", () => {
    // Open for a second on the ground, further than in any jump.
    const mm = (ms: number) =>
      ms >= 9000 && ms < 10000 ? 0 : airborne(ms) ? 10 : 40;
    const zero = ok(traceOf(mm, { zeroOffMm: 12 }), jumps).zero;
    expect(zero.flights).toBeUndefined();
    expect(zero.correctionMm).toBeCloseTo(12, 0);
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

  it("counts each touch of the bottom once, with its speed", () => {
    const at = [4000, 9000, 14000];
    const a = ok(
      traceOf((t) => 30 + at.reduce((d, s) => d + bump(t, s, 400, 145), 0)),
    );
    expect(a.bottoms?.map((b) => Math.round(b.atMs / 1000))).toEqual([
      4, 9, 14,
    ]);
    // A half sine of 145 mm in 400 ms goes in at 1.14 m/s.
    expect(a.bottoms![0].mps).toBeGreaterThan(0.8);
    expect(a.bottoms![0].mps).toBeLessThan(1.3);
    expect(ok(traceOf((t) => 30 + bump(t, 4000, 400, 120))).bottoms).toEqual(
      [],
    );
  });

  it("times half of the return, apart for small and large hits", () => {
    // A small and a large hit, 0.7 s apart: up in 100 ms, back in 200 and
    // in 400, so half of each is back 100 and 200 ms after its peak.
    const hit = (t: number, size: number, back: number) =>
      t < 0 || t > 100 + back
        ? 0
        : size * (t < 100 ? t / 100 : 1 - (t - 100) / back);
    const { returns } = ok(
      traceOf(
        (t) => 20 + hit(t % 1400, 25, 200) + hit((t % 1400) - 700, 80, 400),
      ),
    );
    expect(returns.small.n).toBeGreaterThan(10);
    expect(returns.large.n).toBeGreaterThan(10);
    if (returns.small.ms == null || returns.large.ms == null)
      throw new Error("too few hits");
    expect(Math.abs(returns.small.ms - 100)).toBeLessThan(8);
    expect(Math.abs(returns.large.ms - 200)).toBeLessThan(8);
  });

  it("tells a bounce from a hit that follows and from a clean return", () => {
    // In 50 mm, out to 18 mm under where it settles, and in again.
    const bouncing = (t: number) =>
      40 +
      bump(t, 5000, 200, 50) -
      bump(t, 5200, 160, 18) +
      bump(t, 5360, 200, 18);
    expect(ok(traceOf(bouncing)).bounces).toEqual({ count: 1, of: 1 });
    expect(
      ok(traceOf(bouncing), (t) => bump(t, 5360, 20, 4)).bounces.count,
    ).toBe(0);
    expect(
      ok(traceOf((t) => 40 + bump(t, 5000, 200, 50) + bump(t, 8000, 200, 50)))
        .bounces.count,
    ).toBe(0);
  });

  it("measures the dive of each braking against the second before", () => {
    const braking = (startMs: number, endMs: number) =>
      ({ kind: "braking", startMs, endMs }) as ImuEvent;
    const a = ok(
      traceOf((t) => (t >= 8000 && t < 9000 ? 60 : 35) + bump(t, 500, 300, 20)),
      undefined,
      undefined,
      // The first has no second before it to compare with.
      [braking(300, 900), braking(8000, 9000)],
    );
    expect(a.dives).toHaveLength(1);
    expect(a.dives[0].mm).toBeCloseTo(25, 0);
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
  const packed = (packing: number, count: number) =>
    ({ count, recoveries: 3 * count, packing }) as NonNullable<
      SuspensionAnalysis["sequences"]
    >;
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
    sequences: packed(14, 27),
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

  const touches = (n: number) =>
    Array.from({ length: n }, () => ({ atMs: 0, mps: 1 }));
  const dives = (...mm: number[]) => mm.map((v) => ({ atMs: 0, mm: v }));

  it("raises the pressure for the third touch of the bottom, not the second", () => {
    const two = like({ ...r0213, bottoms: touches(2) });
    expect(behaviourAdvice(two, damper).support).toBeNull();
    const three = behaviourAdvice(
      like({ ...r0213, bottoms: touches(3) }),
      damper,
    );
    expect(three.support?.to).toBe(100);
    expect(three.first).toBe("support");
  });

  it("never asks for more and less pressure at once", () => {
    const low = like({ ...r0213, medianMm: 60 });
    expect(lacksSupport(low, damper)).toBe("low");
    const b = behaviourAdvice(low, damper);
    expect(b.support?.to).toBe(100);
    expect(b.impacts).toBeNull();
    const p = setupPlans(low, damper);
    expect(p.aggressive?.first.to).toBe(100);
    expect(p.comfortable?.first.knob).toBe("compressionLow");
  });

  it("does not call it low without a SAG to compare with", () => {
    const low = like({ medianMm: 60 });
    expect(lacksSupport(low, { ...damper, sagMm: undefined })).toBeNull();
  });

  it("closes the rebound for bounces, but not over packing", () => {
    const quick = { bounces: { count: 6, of: 15 }, sequences: null };
    expect(behaviourAdvice(like(quick), damper).recovery?.to).toBe(9);
    for (const bounces of [
      { count: 4, of: 8 },
      { count: 6, of: 39 },
    ])
      expect(bouncesBack(like({ ...quick, bounces }))).toBe(false);
    // Two runs that packed neither make a pattern nor leave room to close.
    const packing = like({ ...quick, sequences: packed(2, 3) });
    expect(behaviourAdvice(packing, damper).recovery).toBeNull();
  });

  it("opens the rebound for packing, not for hits that come fast", () => {
    const calm = { bounces: { count: 0, of: 10 } };
    const fast = like({
      ...calm,
      sequences: packed(0, 6),
      rhythm: { ...base.rhythm, slowPct: 77, fastPct: 49, fast: 14 },
    });
    expect(behaviourAdvice(fast, damper).recovery).toBeNull();
    expect(
      behaviourAdvice(like({ ...calm, sequences: packed(3, 13) }), damper)
        .recovery,
    ).toBeNull();
    const knob = (small: number | null, large: number | null) =>
      behaviourAdvice(
        like({
          ...calm,
          sequences: packed(14, 27),
          returns: { small: { n: 90, ms: small }, large: { n: 90, ms: large } },
        }),
        damper,
      ).recovery;
    expect(knob(36, 72)).toEqual({ knob: "reboundLow", from: 10, to: 11 });
    expect(knob(36, 120)).toEqual({ knob: "reboundHigh", from: 5, to: 6 });
    expect(knob(36, null)?.knob).toBe("reboundLow");
  });

  it("closes the low-speed compression only for three deep dives", () => {
    const calm = { chatter: { ...base.chatter, still: 0 } };
    const deep = like({ ...calm, dives: dives(26, 40, 30) });
    expect(usualDive(deep)).toBe(30);
    expect(behaviourAdvice(deep, damper).braking?.to).toBe(8);
    const few = like({ ...calm, dives: dives(30, 40) });
    expect(behaviourAdvice(few, damper).braking).toBeNull();
    const shallow = like({ ...calm, dives: dives(10, 12, 40) });
    expect(behaviourAdvice(shallow, damper).braking).toBeNull();
    const shock = like({ ...deep, side: "shock" });
    expect(behaviourAdvice(shock, damper).braking).toBeNull();
  });

  it("never opens and closes the same compression", () => {
    const both = like({
      chatter: { ...base.chatter, still: 5 },
      dives: dives(30, 40, 35),
    });
    const b = behaviourAdvice(both, damper);
    expect(b.vibrations?.to).toBe(12);
    expect(b.braking).toBeNull();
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

describe("a sensor that lost the end of the travel", () => {
  it("is no reason to let air out", () => {
    const damper = { pressurePsi: 95, travelMm: 180, sagMm: 31.7 };
    const seen = {
      ...ok(traceOf((t) => 30 + 30 * Math.sin(t / 300))),
      usedPct: 63,
    };
    expect(setupPlans(seen, damper).comfortable?.first.to).toBe(90);
    expect(
      setupPlans({ ...seen, beyond: [{ fromMs: 0, toMs: 50 }] }, damper)
        .comfortable,
    ).toBeNull();
  });
});

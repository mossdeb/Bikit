import { describe, expect, it } from "vitest";
import type { ImuSuspensionTrace } from "./format";
import { infraredTravel } from "./infrared-travel";
import { analyseSuspension } from "./suspension-analysis";

/** RAW for a distance between 100 and 60 mm, on the V1 table. */
function rawAt(mm: number) {
  const t = [
    [60, 2628],
    [70, 2587],
    [80, 2536],
    [90, 2471],
    [100, 2450],
    [120, 2372],
  ];
  const k = t.findIndex(([d]) => d >= mm);
  const [b, a] = [t[Math.max(1, k)], t[Math.max(1, k) - 1]];
  return Math.round(a[1] + ((mm - a[0]) / (b[0] - a[0])) * (b[1] - a[1]));
}

/** 20 s ridden 20 mm into the travel from a zero at 98 mm, with a flight of
 * 300 ms at each of `jumps`, where the suspension opens. */
function ride(jumps: number[], raw = (mm: number) => rawAt(mm)) {
  const inAir = (t: number, late = 0) =>
    jumps.some((j) => t >= j + late && t < j + 300);
  const n = 10_000;
  const tMs = Float64Array.from({ length: n }, (_, i) => i * 2);
  const readings = Uint16Array.from(tMs, (t) => raw(inAir(t, 100) ? 98 : 78));
  const trace: ImuSuspensionTrace = {
    channel: 1,
    tMs,
    raw: readings,
    medianRaw: readings,
    sensor: {
      nominalRateHz: 500,
      infrared: true,
      strokeMm: null,
      rawMin: 0,
      rawMax: 4095,
    },
    calibration: null,
    presence: "unknown",
  };
  const m = 8000;
  const T = Float64Array.from({ length: m }, (_, i) => i * 2.5);
  const channels = {
    tMs: T,
    ax: new Float32Array(m),
    ay: new Float32Array(m),
    az: Float32Array.from(T, (t) => (inAir(t) ? 0.1 : 1)),
  };
  return { trace, channels };
}

describe("infraredTravel", () => {
  it("takes full extension from the jumps, and travel from there", () => {
    const { trace, channels } = ride([3000, 8000, 13_000, 17_000]);
    // One stray stretch on the ground, further than the stop.
    for (let i = 5000; i < 5100; i++) trace.raw[i] = 2380;
    const t = infraredTravel(trace, channels)!;
    expect(t.flights).toBe(4);
    expect(Math.abs(t.zeroMm - 98)).toBeLessThan(1);
    expect(Math.abs(t.mm[100] - 20)).toBeLessThan(1);
    expect(t.mm[5050]).toBe(0);
  });

  it("calms the jitter and keeps the slow movement", () => {
    const { trace, channels } = ride([]);
    // 60 Hz of noise, ±10 counts, over a 2 Hz movement of ±5 mm.
    for (let i = 0; i < trace.raw.length; i++) {
      const s = trace.tMs[i] / 1000;
      trace.raw[i] =
        rawAt(80 + 5 * Math.sin(2 * Math.PI * 2 * s)) +
        Math.round(10 * Math.sin(2 * Math.PI * 60 * s));
    }
    const { mm } = infraredTravel(trace, channels)!;
    const middle = mm.slice(1000, 9000);
    const swing = Math.max(...middle) - Math.min(...middle);
    expect(swing).toBeGreaterThan(8.5);
    expect(swing).toBeLessThan(11);
    let step = 0;
    for (let i = 1; i < middle.length; i++)
      step = Math.max(step, Math.abs(middle[i] - middle[i - 1]));
    // 5 mm at 2 Hz moves 0.13 mm between two readings.
    expect(step).toBeLessThan(0.25);
  });

  it("does not plunge at either end of the recording", () => {
    const { trace, channels } = ride([3000, 8000, 13_000]);
    const { mm } = infraredTravel(trace, channels)!;
    expect(Math.abs(mm[0] - 20)).toBeLessThan(1);
    expect(Math.abs(mm[mm.length - 1] - 20)).toBeLessThan(1);
  });

  it("falls back on the furthest readings without enough jumps", () => {
    const { trace, channels } = ride([3000]);
    expect(infraredTravel(trace, channels)!.flights).toBe(0);
  });

  it("drops readings outside the table, and gives up when they are many", () => {
    const { trace, channels } = ride([3000, 8000, 13_000]);
    trace.raw.fill(2800, 0, 1000);
    const t = infraredTravel(trace, channels)!;
    expect(t.tMs[0]).toBeGreaterThan(1900);
    expect(t.beyond).toHaveLength(1);
    expect(t.beyond[0].fromMs).toBe(0);
    trace.raw.fill(2800, 0, 3000);
    expect(infraredTravel(trace, channels)).toBeNull();
  });
});

describe("the analysis of an infrared shock", () => {
  const read = (travelMm: number, fill?: number) => {
    const { trace, channels } = ride([3000, 8000, 13_000]);
    if (fill) trace.raw.fill(fill, 0, 1000);
    return analyseSuspension({
      side: "shock",
      trace,
      travelMm,
      sagMm: null,
      channels,
      gps: null,
    });
  };

  it("reads it, saying the zero is an estimate", () => {
    const r = read(60);
    if (r.status !== "ok") throw new Error(r.reason);
    expect(r.analysis.zero.state).toBe("estimated");
    expect(r.analysis.zero.infrared!.flights).toBe(3);
    expect(Math.abs(r.analysis.medianMm - 20)).toBeLessThan(1);
  });

  it("says when the shock went deeper than the sensor measures", () => {
    const at = (travelMm: number, fill?: number) => {
      const r = read(travelMm, fill);
      if (r.status !== "ok") throw new Error(r.reason);
      return r.analysis;
    };
    // 40 mm is as close as the table goes; 2800 is closer still.
    expect(at(65, 2800).beyond).toHaveLength(1);
    expect(at(65).beyond).toBeUndefined();
    // Too far is out of the table as well, and not deep.
    expect(at(65, 1400).beyond).toBeUndefined();
  });

  it("does not trust a travel deeper than the shock has", () => {
    // 41 mm away: 57 mm in, on a 40 mm shock.
    const r = read(40, 2711);
    if (r.status !== "ok") throw new Error(r.reason);
    expect(r.analysis.zero.state).toBe("invalid");
  });
});

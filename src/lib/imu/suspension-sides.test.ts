import { describe, expect, it } from "vitest";
import type { ImuSuspensionTrace } from "./format";
import { storedSuspensionSides, suspensionSidesRead } from "./suspension-sides";

const n = 12_000;
const tMs = Float64Array.from({ length: n }, (_, i) => i);
const channels = {
  tMs,
  ax: new Float32Array(n),
  ay: new Float32Array(n),
  az: new Float32Array(n).fill(1),
} as unknown as Parameters<typeof suspensionSidesRead>[0]["channels"];
const trace = (
  raw: (i: number) => number,
  infrared = false,
): ImuSuspensionTrace => {
  const values = Uint16Array.from({ length: n }, (_, i) => raw(i));
  return {
    channel: 0,
    tMs,
    raw: values,
    medianRaw: values,
    sensor: {
      nominalRateHz: 1000,
      strokeMm: 200,
      rawMin: 0,
      rawMax: 4095,
      ...(infrared && { infrared: true as const }),
    },
    calibration: null,
    presence: null,
  };
};
const moving = (i: number) => 2400 + Math.round(100 * Math.sin(i / 200));
const startedAtMs = Date.UTC(2026, 11, 20);

describe("suspensionSidesRead", () => {
  it("names the ends that gave readings, calibrated or not", () => {
    const fork = trace(moving);
    const shock = trace(moving, true);
    const of = (suspension?: object) =>
      suspensionSidesRead({ suspension, channels, startedAtMs });
    expect(of({ fork, shock })).toEqual(["fork", "shock"]);
    expect(of({ shock })).toEqual(["shock"]);
    expect(of()).toEqual([]);
  });

  it("leaves out a sensor that read nothing", () => {
    expect(
      suspensionSidesRead({
        suspension: { fork: trace(() => 4095), shock: trace(() => 5, true) },
        channels,
        startedAtMs,
      }),
    ).toEqual([]);
  });

  it("reads the row's column back, and nothing else", () => {
    expect(storedSuspensionSides(["shock", "fork", "x"])).toEqual([
      "fork",
      "shock",
    ]);
    expect(storedSuspensionSides(null)).toEqual([]);
  });
});

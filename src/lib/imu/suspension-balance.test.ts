import { describe, expect, it } from "vitest";
import type { SuspensionAnalysis, ZeroState } from "./suspension-analysis";
import { suspensionBalance } from "./suspension-balance";

const end = (
  travelMm: number | null,
  medianMm: number,
  maxMm: number,
  state: ZeroState = "valid",
) =>
  ({
    travelMm,
    medianMm,
    usedPct: travelMm ? (maxMm * 100) / travelMm : null,
    zero: { state, correctionMm: 0 },
  }) as SuspensionAnalysis;
const setup = (forkSag?: number, shockSag?: number) => ({
  fork: { travelMm: 180, sagMm: forkSag },
  shock: { travelMm: 60, sagMm: shockSag },
});

describe("suspensionBalance", () => {
  it("compares the ends as shares of their travel, past their SAG", () => {
    // 20 % on a SAG of 20 in front, 50 % on a SAG of 30 behind.
    const b = suspensionBalance(
      { fork: end(180, 36, 90), shock: end(60, 30, 54) },
      setup(36, 18),
    )!;
    expect(b.gapPct).toBeCloseTo(30);
    expect(b.pastSagPct).toBeCloseTo(20);
    expect(b.deeper).toBe("shock");
    expect(b.fork.usedPct).toBeCloseTo(50);
    expect(b.reliable && b.unsure.length === 0).toBe(true);
  });

  it("calls it even when the SAGs explain the gap, and the fork when not", () => {
    const at = (forkMm: number, shockMm: number) =>
      suspensionBalance(
        { fork: end(180, forkMm, 90), shock: end(60, shockMm, 54) },
        setup(36, 18),
      )!.deeper;
    expect(at(36, 18)).toBe("even");
    expect(at(72, 18)).toBe("fork");
  });

  it("changes the end furthest from its own SAG, either way", () => {
    const at = (forkMm: number, shockMm: number, shockSag = 18) =>
      suspensionBalance(
        { fork: end(180, forkMm, 90), shock: end(60, shockMm, 54) },
        setup(36, shockSag),
      )!.step;
    // The shock 20 points under its SAG of 30 %.
    expect(at(36, 30)).toEqual({
      side: "shock",
      firmer: true,
      coil: false,
      sagPct: 30,
      sagOff: null,
    });
    // The fork reads as deeper only because the shock stood over its SAG.
    expect(at(36, 6)).toMatchObject({ side: "shock", firmer: false });
    expect(at(36, 30, 9)).toMatchObject({ sagPct: 15, sagOff: "low" });
    expect(at(36, 18)).toBeNull();
  });

  it("reads the head angle where the ends sat and at their SAG", () => {
    const frame = { wheelbaseMm: 1288, headAngleDeg: 63.9, rearTravelMm: 175 };
    const at = (forkMm: number, shockMm: number) =>
      suspensionBalance(
        { fork: end(180, forkMm, 140), shock: end(65, shockMm, 57) },
        {
          fork: { travelMm: 180, sagMm: 31.7 },
          shock: { travelMm: 65, sagMm: 10.2 },
          frame,
        },
      )!.headAngle!;
    // 37.8 mm × sin 63.9° = 33.9 in front, 26.65 × 175 / 65 = 71.8 behind:
    // 37.8 mm over the wheelbase, 1.7° slacker.
    expect(at(37.8, 26.65).rideDeg).toBeCloseTo(62.2, 1);
    expect(at(37.8, 26.65).sagDeg).toBeCloseTo(63.9, 1);
    // The fork deep and the shock not: steeper.
    expect(at(90, 10.2).rideDeg).toBeGreaterThan(63.9);
    // No geometry, no angle.
    expect(
      suspensionBalance(
        { fork: end(180, 36, 90), shock: end(60, 30, 54) },
        setup(36, 18),
      )!.headAngle,
    ).toBeNull();
  });

  it("does not judge without both SAGs", () => {
    const b = suspensionBalance(
      { fork: end(180, 36, 90), shock: end(60, 30, 54) },
      setup(36),
    )!;
    expect(b.deeper).toBeNull();
    expect(b.gapPct).toBeCloseTo(30);
  });

  it("says which zeros are in doubt, and when one spoils the reading", () => {
    const b = suspensionBalance(
      {
        fork: end(180, 36, 90, "invalid"),
        shock: end(60, 30, 54, "estimated"),
      },
      setup(36, 18),
    )!;
    expect(b.unsure).toEqual(["fork", "shock"]);
    expect(b.reliable).toBe(false);
    expect(b.step).toBeNull();
  });

  it("needs both ends and both travels", () => {
    const fork = end(180, 36, 90);
    expect(suspensionBalance({ fork, shock: null }, setup())).toBeNull();
    expect(
      suspensionBalance({ fork, shock: end(null, 30, 54) }, setup()),
    ).toBeNull();
  });
});

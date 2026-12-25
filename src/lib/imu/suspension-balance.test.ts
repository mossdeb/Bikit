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
  });

  it("needs both ends and both travels", () => {
    const fork = end(180, 36, 90);
    expect(suspensionBalance({ fork, shock: null }, setup())).toBeNull();
    expect(
      suspensionBalance({ fork, shock: end(null, 30, 54) }, setup()),
    ).toBeNull();
  });
});

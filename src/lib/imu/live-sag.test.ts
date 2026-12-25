import { describe, expect, it } from "vitest";
import {
  displaySag,
  isStale,
  keepRecent,
  steadySag,
  type LiveSagSample,
} from "./live-sag";

/** `seconds` of readings at 20 Hz ending at t = 10 000 ms. */
function stream(
  seconds: number,
  fork: (i: number) => number | null,
  shock: (i: number) => number | null,
): LiveSagSample[] {
  const n = Math.round(seconds * 20);
  return Array.from({ length: n }, (_, i) => ({
    atMs: 10_000 - (n - 1 - i) * 50,
    forkMm: fork(i),
    shockMm: shock(i),
  }));
}
const NOW = 10_000;

describe("steadySag", () => {
  it("saves the window's mean once both ends have held still for 2 s", () => {
    const s = stream(
      3,
      (i) => 45.4 + (i % 2 ? 0.1 : -0.1),
      (i) => 21.2 + (i % 3 ? 0.05 : 0),
    );
    expect(steadySag(s, NOW)).toEqual({ forkMm: 45.4, shockMm: 21.2 });
  });

  it("waits while the rider is still moving", () => {
    // The fork sways ±1.5 mm: 3 mm of spread, over the 2 mm allowed.
    const s = stream(3, (i) => 45 + 1.5 * Math.sin(i), () => 21);
    expect(steadySag(s, NOW)).toBeNull();
    // The shock is held to 1 mm.
    const t = stream(3, () => 45, (i) => 21 + 0.6 * Math.sin(i));
    expect(steadySag(t, NOW)).toBeNull();
  });

  it("waits until the stream covers the whole window", () => {
    expect(steadySag(stream(1.5, () => 45, () => 21), NOW)).toBeNull();
  });

  it("waits when too many readings are missing", () => {
    // Every other reading lost: 20 in the window, under the 30 asked.
    const s = stream(3, () => 45, () => 21).filter((_, i) => i % 2 === 0);
    expect(steadySag(s, NOW)).toBeNull();
  });

  it("leaves out an end the logger sends as NA throughout", () => {
    const s = stream(3, () => 45.4, () => null);
    expect(steadySag(s, NOW)).toEqual({ forkMm: 45.4, shockMm: null });
  });

  it("waits when a counted end drops out inside the window", () => {
    const s = stream(3, (i) => (i === 50 ? null : 45), () => 21);
    expect(steadySag(s, NOW)).toBeNull();
  });

  it("has nothing with both ends NA, or a stalled stream", () => {
    expect(steadySag(stream(3, () => null, () => null), NOW)).toBeNull();
    expect(steadySag(stream(3, () => 45, () => 21), NOW + 1500)).toBeNull();
  });
});

describe("an infrared end", () => {
  const IR = { fork: false, shock: true };
  /** Millimetres of repeatable noise, with a 9 mm spike every 13 readings. */
  const noisy = (mm: number) => (i: number) =>
    mm + 2 * Math.sin(i * 2.4) + (i % 13 === 0 ? 9 : 0);

  it("is calm on the screen, and the linear end untouched", () => {
    const s = stream(3, (i) => 45 + (i % 2), noisy(21));
    const shown = Array.from({ length: 30 }, (_, k) =>
      displaySag(s.slice(0, 30 + k), IR),
    );
    const shock = shown.map((r) => r!.shockMm!);
    expect(Math.max(...shock) - Math.min(...shock)).toBeLessThan(1);
    expect(Math.abs(shock[0] - 21)).toBeLessThan(1);
    expect(shown[1]!.forkMm! - shown[0]!.forkMm!).not.toBe(0);
  });

  it("follows a real move within a second", () => {
    const s = stream(4, () => null, (i) => noisy(i < 40 ? 5 : 21)(i));
    expect(Math.abs(displaySag(s.slice(0, 61), IR)!.shockMm! - 21)).toBeLessThan(1);
  });

  it("shows nothing once the target is lost, not at one missing reading", () => {
    const one = stream(3, () => 45, (i) => (i === 59 ? null : 21));
    expect(displaySag(one, IR)!.shockMm).toBeCloseTo(21);
    const lost = stream(3, () => 45, (i) => (i > 45 ? null : 21));
    expect(displaySag(lost, IR)!.shockMm).toBeNull();
    expect(displaySag([], IR)).toBeNull();
  });

  it("is steady through its noise and a dropped reading, unlike a linear one", () => {
    const s = stream(3, () => 45.4, (i) => (i === 50 ? null : noisy(21)(i)));
    expect(steadySag(s, NOW)).toBeNull();
    const steady = steadySag(s, NOW, IR)!;
    expect(steady.forkMm).toBe(45.4);
    expect(Math.abs(steady.shockMm! - 21)).toBeLessThan(0.6);
  });

  it("shows what it would save, once steady", () => {
    const s = stream(3, () => 45, noisy(21));
    expect(displaySag(s, IR)!.shockMm).toBe(steadySag(s, NOW, IR)!.shockMm);
  });

  it("waits while it drifts, scatters too much or misses too many", () => {
    const drift = stream(3, () => 45, (i) => noisy(15 + i * 0.1)(i));
    expect(steadySag(drift, NOW, IR)).toBeNull();
    const wild = stream(3, () => 45, (i) => 21 + 8 * Math.sin(i * 2.4));
    expect(steadySag(wild, NOW, IR)).toBeNull();
    const holes = stream(3, () => 45, (i) => (i % 3 ? 21 : null));
    expect(steadySag(holes, NOW, IR)).toBeNull();
  });
});

describe("isStale and keepRecent", () => {
  it("reads a quiet stream as stale", () => {
    const s = stream(1, () => 45, () => 21);
    expect(isStale(s, NOW + 500)).toBe(false);
    expect(isStale(s, NOW + 1500)).toBe(true);
    expect(isStale([], NOW)).toBe(true);
  });

  it("keeps the last 3 s", () => {
    const s = stream(10, () => 45, () => 21);
    const kept = keepRecent(s, NOW);
    expect(kept[0].atMs).toBeGreaterThanOrEqual(NOW - 3000);
    expect(kept[kept.length - 1].atMs).toBe(NOW);
    expect(keepRecent(s, NOW + 60_000)).toEqual([]);
  });
});

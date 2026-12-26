/**
 * What to try first on a fork or a shock after a run (2026-12-24, the
 * Suspensão tab): one priority change, the rest optional and one at a time.
 * A starting point, never a tune — it comes from a single session and the
 * readings show what happened together, not what caused it.
 *
 * The rules, as agreed with the rider: a high shaft speed alone never moves
 * the high-speed compression; pressure only goes up when the travel is
 * nearly all used or the suspension lacks support, and never down then; no
 * dial is asked to turn both ways at once; nothing is suggested on a calibration that cannot be
 * trusted. Clicks count from closed, so opening adds.
 */
import {
  circuitMode,
  damperSpring,
  sagPercent,
  type ImuDamperSetup,
  type ImuSetupValues,
} from "./setup";
import { SAG_RANGE } from "./setup-balance";
import type { DynamicsAxisKey } from "./setup-dynamics";
import type { SuspensionAnalysis, SuspensionSide } from "./suspension-analysis";

export type SuspensionKnob =
  | "pressurePsi"
  | "compression"
  | "compressionLow"
  | "compressionHigh"
  | "rebound"
  | "reboundLow"
  | "reboundHigh";

export interface KnobChange {
  knob: SuspensionKnob;
  from: number;
  to: number;
}

/** From this share of the travel up, %, it is nearly all used. */
export const NEAR_FULL_TRAVEL_PCT = 90;
/** From this share of the impacts up, barely moving is a pattern. */
const STILL_SHARE = 0.35;
const MIN_IMPACTS = 10;
export const MIN_STILL_SECONDS = 3;
/** Packing in this many runs of hits, and in this share of them, is a
 * pattern. First guesses: only R0227 packed (14 of 27 and 21 of 29); R0218
 * did in 2 of 13. */
export const MIN_PACKED_RUNS = 3;
const PACKED_SHARE = 1 / 3;
/** The large hits taking this many times as long as the small ones to come
 * back point at the high-speed circuit. A first guess too. */
const LARGE_SLOWER = 2.5;

type Dial = "pressure" | "lsc" | "hsc" | "rebound" | "hsr";

/** A dial turned by so much, on the knob the damper really has; null when it
 * has none, its setting was not filled in, or it would pass closed. */
export function turnDial(
  damper: ImuDamperSetup | undefined,
  dial: Dial,
  steps: number,
): KnobChange | null {
  if (!damper) return null;
  let knob: SuspensionKnob;
  let delta = steps;
  if (dial === "pressure") {
    if (damperSpring(damper) !== "air" || damper.pressurePsi == null)
      return null;
    knob = "pressurePsi";
    // 5 % of the pressure, to the nearest 5 psi: 5 on a fork, ~10 on a shock.
    delta =
      steps * Math.max(5, Math.round((damper.pressurePsi * 0.05) / 5) * 5);
  } else if (dial === "rebound" || dial === "hsr") {
    // One dial does both jobs.
    knob =
      circuitMode(damper, "rebound") === "simple"
        ? "rebound"
        : dial === "hsr"
          ? "reboundHigh"
          : "reboundLow";
  } else if (circuitMode(damper, "compression") === "simple") {
    // One dial is the low-speed one's job; there is no high-speed to turn.
    if (dial === "hsc") return null;
    knob = "compression";
  } else knob = dial === "lsc" ? "compressionLow" : "compressionHigh";
  const from = damper[knob];
  if (from == null) return null;
  const to = from + delta;
  if (to < 0 || (dial === "pressure" && to <= 0)) return null;
  return { knob, from, to };
}

/** What the SAG becomes on another pressure, mm — taking the spring as
 * linear round the SAG, which is close enough for one step. */
export function sagAfter(
  damper: ImuDamperSetup | undefined,
  change: KnobChange,
): { mm: number; pct: number | null } | null {
  if (change.knob !== "pressurePsi" || damper?.sagMm == null) return null;
  const mm = (damper.sagMm * change.from) / change.to;
  return { mm, pct: sagPercent({ ...damper, sagMm: mm }) };
}

const nearFull = (a: SuspensionAnalysis) =>
  a.usedPct != null && a.usedPct >= NEAR_FULL_TRAVEL_PCT;

export const barelyMoves = (a: SuspensionAnalysis) =>
  a.impacts.points.length >= MIN_IMPACTS &&
  a.impacts.still >= STILL_SHARE * a.impacts.points.length;

/** It does not come back in time for the next hit, run after run. Until
 * 2026-12-26 this was the share given back dropping when the hits came fast,
 * which it does by itself: on R0227 the spaced hits had given back 45 % by
 * the time the fast ones, cut short, had 56. */
export const returnsLate = (a: SuspensionAnalysis) =>
  a.sequences != null &&
  a.sequences.packing >= MIN_PACKED_RUNS &&
  a.sequences.packing >= PACKED_SHARE * a.sequences.count;

/** The large hits are the slow ones. */
export const largeReturnSlow = ({ returns }: SuspensionAnalysis) =>
  returns.small.ms != null &&
  returns.large.ms != null &&
  returns.large.ms >= LARGE_SLOWER * returns.small.ms;

/** A click more of rebound, on the circuit the return times point at. */
const fasterRebound = (
  a: SuspensionAnalysis,
  damper: ImuDamperSetup | undefined,
) =>
  (largeReturnSlow(a) ? turnDial(damper, "hsr", 1) : null) ??
  turnDial(damper, "rebound", 1);

/** This much deeper in the travel than the SAG, points of %, and it sits
 * low. Like every limit of the support, the bounce and the dive: a first
 * guess, no run has tested them (R0213 used 62 % of the travel). */
export const LOW_RIDE_PCT = 10;
/** A touch or two of the bottom in a run is what the travel is for. */
export const MANY_BOTTOMS = 3;
const MIN_BOUNCES = 5;
const BOUNCE_SHARE = 0.3;
export const MIN_BRAKINGS = 3;
/** A dive from this share of the travel up is deep, %. */
export const DEEP_DIVE_PCT = 15;

/** Where it usually sat and the setup's SAG, as shares of the travel, %. */
export function rideHeight(
  a: SuspensionAnalysis,
  damper: ImuDamperSetup | undefined,
): { usualPct: number | null; sagPct: number | null } {
  return {
    usualPct: a.travelMm ? (a.medianMm * 100) / a.travelMm : null,
    sagPct: sagPercent(damper),
  };
}

/** Why it needs more support, the plainest sign first; null when it does
 * not. */
export function lacksSupport(
  a: SuspensionAnalysis,
  damper: ImuDamperSetup | undefined,
): "bottoms" | "low" | null {
  if ((a.bottoms?.length ?? 0) >= MANY_BOTTOMS) return "bottoms";
  const { usualPct, sagPct } = rideHeight(a, damper);
  return usualPct != null && sagPct != null && usualPct - sagPct >= LOW_RIDE_PCT
    ? "low"
    : null;
}

/** Coming back too fast. Packing asks for the opposite, and it is the surer
 * reading. */
export const bouncesBack = (a: SuspensionAnalysis) =>
  a.bounces.count >= MIN_BOUNCES &&
  a.bounces.count >= BOUNCE_SHARE * a.bounces.of &&
  !a.sequences?.packing;

/** The middle dive under braking, mm; null without one. */
export function usualDive(a: SuspensionAnalysis): number | null {
  const s = a.dives.map((d) => d.mm).sort((p, q) => p - q);
  const half = s.length >> 1;
  return s.length === 0
    ? null
    : s.length % 2
      ? s[half]
      : (s[half - 1] + s[half]) / 2;
}

export const divesDeep = (a: SuspensionAnalysis) =>
  a.side === "fork" &&
  a.dives.length >= MIN_BRAKINGS &&
  a.travelMm != null &&
  (usualDive(a)! * 100) / a.travelMm >= DEEP_DIVE_PCT;

/** More air, unless it takes the SAG under its range. */
function firmerSpring(
  a: SuspensionAnalysis,
  damper: ImuDamperSetup | undefined,
): KnobChange | null {
  const change = turnDial(damper, "pressure", 1);
  if (!change) return null;
  const pct = sagAfter(damper, change)?.pct;
  return pct != null && pct < SAG_RANGE[a.side][0] ? null : change;
}

/** Room to let air out: travel left over for sure (not past what the sensor
 * measures), and a SAG that stays in range. */
function softer(
  a: SuspensionAnalysis,
  damper: ImuDamperSetup | undefined,
): KnobChange | null {
  if (a.usedPct == null || a.beyond || nearFull(a) || lacksSupport(a, damper))
    return null;
  const change = turnDial(damper, "pressure", -1);
  if (!change) return null;
  const pct = sagAfter(damper, change)?.pct;
  return pct != null && pct > SAG_RANGE[a.side][1] ? null : change;
}

export type BehaviourKey =
  "support" | "impacts" | "vibrations" | "recovery" | "braking";

/** Which change to try before which. */
export const BEHAVIOUR_ORDER: readonly BehaviourKey[] = [
  "support",
  "impacts",
  "vibrations",
  "recovery",
  "braking",
];

export interface BehaviourAdvice {
  support: KnobChange | null;
  impacts: KnobChange | null;
  vibrations: KnobChange | null;
  recovery: KnobChange | null;
  braking: KnobChange | null;
  /** The one to try before the others. */
  first: BehaviourKey | null;
}

export function behaviourAdvice(
  a: SuspensionAnalysis,
  damper: ImuDamperSetup | undefined,
): BehaviourAdvice {
  const usable = a.zero.state !== "invalid";
  const lacking = usable ? lacksSupport(a, damper) : null;
  // No more air to give: the bottom is then the high-speed circuit's to hold.
  const support = lacking
    ? (firmerSpring(a, damper) ??
      (lacking === "bottoms" ? turnDial(damper, "hsc", -1) : null))
    : null;
  const impacts = usable && barelyMoves(a) ? softer(a, damper) : null;
  const vibrations =
    usable && a.chatter.still >= MIN_STILL_SECONDS
      ? turnDial(damper, "lsc", 2)
      : null;
  const recovery = !usable
    ? null
    : returnsLate(a)
      ? fasterRebound(a, damper)
      : bouncesBack(a)
        ? turnDial(damper, "rebound", -1)
        : null;
  // The same dial as the vibrations', the other way: never both.
  const braking =
    usable && !vibrations && divesDeep(a) ? turnDial(damper, "lsc", -2) : null;
  const all = { support, impacts, vibrations, recovery, braking };
  return { ...all, first: BEHAVIOUR_ORDER.find((key) => all[key]) ?? null };
}

/** Which way an axis is expected to go: more, less, or not known. */
export type AxisForecast = "more" | "less" | null;

/**
 * What a change should do to the four axes of the setup comparison, by the
 * same tuning rules that page states (`compare.axes`): a direction, never an
 * amount, and null where the rule depends on where the setting already is.
 * It covers the dials a plan opens with, the spring and the low-speed
 * compression. Neither says where the recovery goes, and the spring's rule
 * says nothing of the control, so those stay unknown.
 */
export function forecastOf(
  change: KnobChange,
): Record<DynamicsAxisKey, AxisForecast> {
  const up = change.to > change.from;
  const spring = change.knob === "pressurePsi";
  const compression =
    change.knob === "compression" || change.knob === "compressionLow";
  // Clicks count from closed: fewer is firmer.
  const firmer = spring ? up : !up;
  const known = spring || compression;
  return {
    absorption: known ? (firmer ? "less" : "more") : null,
    control: compression ? (firmer ? "more" : "less") : null,
    support: known ? (firmer ? "more" : "less") : null,
    recovery: null,
  };
}

/** When an optional change is worth trying. */
export type OptionalWhen =
  "packing" | "vibration" | "harsh-hits" | "full-travel" | "near-bottom";

export interface SetupPlan {
  first: KnobChange;
  optional: { change: KnobChange; when: OptionalWhen }[];
}

export function setupPlans(
  a: SuspensionAnalysis,
  damper: ImuDamperSetup | undefined,
): { comfortable: SetupPlan | null; aggressive: SetupPlan | null } {
  if (a.zero.state === "invalid")
    return { comfortable: null, aggressive: null };
  const plan = (
    firsts: (KnobChange | null)[],
    optional: [KnobChange | null, OptionalWhen][],
  ): SetupPlan | null => {
    const first = firsts.find((c) => c != null);
    return first
      ? {
          first,
          optional: optional.flatMap(([change, when]) =>
            change && change.knob !== first.knob ? [{ change, when }] : [],
          ),
        }
      : null;
  };
  const open = turnDial(damper, "lsc", 2);
  const close = turnDial(damper, "lsc", -2);
  // Not faster still when it already bounces back.
  const rebound = bouncesBack(a) ? null : fasterRebound(a, damper);
  const firmer = turnDial(damper, "pressure", 1);
  return {
    comfortable: plan(
      [softer(a, damper), open],
      [
        [rebound, "packing"],
        [open, "vibration"],
        [turnDial(damper, "hsc", 1), "harsh-hits"],
      ],
    ),
    aggressive: plan(
      nearFull(a)
        ? [firmer, close]
        : lacksSupport(a, damper)
          ? [firmerSpring(a, damper), close]
          : [close],
      [
        [rebound, "packing"],
        [firmer, "full-travel"],
        [turnDial(damper, "hsc", -1), "near-bottom"],
      ],
    ),
  };
}

/** The setup with one change made, for saving as a setup of its own. The SAG
 * and the rider-sag reading were measured on the old pressure, so a change
 * of pressure leaves them out, to be measured again. */
export function setupWithChange(
  values: ImuSetupValues,
  side: SuspensionSide,
  change: KnobChange,
): ImuSetupValues {
  const damper: ImuDamperSetup = { ...values[side], [change.knob]: change.to };
  const next: ImuSetupValues = { ...values, [side]: damper };
  if (change.knob === "pressurePsi") {
    delete damper.sagMm;
    delete next.riderSag;
  }
  return next;
}

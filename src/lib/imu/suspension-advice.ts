/**
 * What to try first on a fork or a shock after a run (2026-12-24, the
 * Suspensão tab): one priority change, the rest optional and one at a time.
 * A starting point, never a tune — it comes from a single session and the
 * readings show what happened together, not what caused it.
 *
 * The rules, as agreed with the rider: a high shaft speed alone never moves
 * the high-speed compression; pressure only goes up when the travel is
 * nearly all used; nothing is suggested on a calibration that cannot be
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
const MIN_STILL_SECONDS = 3;
const MIN_FAST_HITS = 5;
/** Recovering this much less when the hits come fast, points of %. */
const RECOVERY_DROP_PCT = 15;

type Dial = "pressure" | "lsc" | "hsc" | "rebound";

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
  } else if (dial === "rebound") {
    knob =
      circuitMode(damper, "rebound") === "simple" ? "rebound" : "reboundLow";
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

export const recoversLessWhenFast = (a: SuspensionAnalysis) =>
  a.rhythm.fast >= MIN_FAST_HITS &&
  a.rhythm.slowPct != null &&
  a.rhythm.fastPct != null &&
  a.rhythm.slowPct - a.rhythm.fastPct >= RECOVERY_DROP_PCT;

/** Room to let air out: travel left over, and a SAG that stays in range. */
function softer(
  a: SuspensionAnalysis,
  damper: ImuDamperSetup | undefined,
): KnobChange | null {
  if (a.usedPct == null || nearFull(a)) return null;
  const change = turnDial(damper, "pressure", -1);
  if (!change) return null;
  const pct = sagAfter(damper, change)?.pct;
  return pct != null && pct > SAG_RANGE[a.side][1] ? null : change;
}

export interface BehaviourAdvice {
  impacts: KnobChange | null;
  vibrations: KnobChange | null;
  recovery: KnobChange | null;
  /** The one to try before the others. */
  first: "impacts" | "vibrations" | "recovery" | null;
}

export function behaviourAdvice(
  a: SuspensionAnalysis,
  damper: ImuDamperSetup | undefined,
): BehaviourAdvice {
  const usable = a.zero.state !== "invalid";
  const impacts = usable && barelyMoves(a) ? softer(a, damper) : null;
  const vibrations =
    usable && a.chatter.still >= MIN_STILL_SECONDS
      ? turnDial(damper, "lsc", 2)
      : null;
  const recovery =
    usable && recoversLessWhenFast(a) ? turnDial(damper, "rebound", 1) : null;
  return {
    impacts,
    vibrations,
    recovery,
    first: impacts
      ? "impacts"
      : vibrations
        ? "vibrations"
        : recovery
          ? "recovery"
          : null,
  };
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
  const rebound = turnDial(damper, "rebound", 1);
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
    aggressive: plan(nearFull(a) ? [firmer, close] : [close], [
      [rebound, "packing"],
      [firmer, "full-travel"],
      [turnDial(damper, "hsc", -1), "near-bottom"],
    ]),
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

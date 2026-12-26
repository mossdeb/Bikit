/**
 * The fork against the shock over one run (by request, 2026-12-25): how deep
 * each usually sat and how much of its travel it used, as shares of the
 * travel, so that 180 mm in front and 65 mm of stroke behind compare.
 *
 * A shock is set deeper than a fork, so the two shares are not meant to be
 * equal: each end is read against its own SAG, and the balance is the
 * difference between how far each rode past it. A lead, not a verdict on
 * the setup: the limit is the advice's own, chosen and not validated, and
 * everything rests on the two zeros. The speeds stay out: the two sensors
 * do not measure them alike.
 */
import { damperSpring, type ImuSetupValues } from "./setup";
import { SAG_RANGE } from "./setup-balance";
import { LOW_RIDE_PCT, rideHeight } from "./suspension-advice";
import type {
  SuspensionAnalysis,
  SuspensionSide,
  ZeroState,
} from "./suspension-analysis";

/** Under this many points of the travel apart, the ends rode alike. */
export const BALANCE_TIE_PCT = LOW_RIDE_PCT;

export interface BalanceEnd {
  usualPct: number;
  usedPct: number;
  /** The sensor lost it deeper than that: the least it used. */
  usedAtLeast: boolean;
  sagPct: number | null;
  zero: ZeroState;
}

/** What to try first when the ends rode apart. */
export interface BalanceStep {
  /** The end to change: the one furthest from its own SAG. */
  side: SuspensionSide;
  /** Firmer when it rode under its SAG, softer when it stood over it. */
  firmer: boolean;
  coil: boolean;
  /** That end's SAG, and whether it is outside what is usual: a mistyped
   * SAG makes the difference up by itself. */
  sagPct: number;
  sagOff: "low" | "high" | null;
}

export interface SuspensionBalance {
  fork: BalanceEnd;
  shock: BalanceEnd;
  /** How much deeper than the fork the shock usually sat, points of the
   * travel; negative when it was the fork. */
  gapPct: number;
  /** The same with each end's SAG taken out; null without both SAGs. */
  pastSagPct: number | null;
  /** The end that rode deeper than the SAGs explain; null without them. */
  deeper: SuspensionSide | "even" | null;
  /** Null while even, or not to be judged. */
  step: BalanceStep | null;
  /** The ends whose zero is not to be taken as it is. */
  unsure: SuspensionSide[];
  /** False when a zero is off by too much to say anything. */
  reliable: boolean;
}

/** Null unless both ends were read and both travels are known. */
export function suspensionBalance(
  analyses: Record<SuspensionSide, SuspensionAnalysis | null>,
  setup: ImuSetupValues,
): SuspensionBalance | null {
  const endOf = (side: SuspensionSide): BalanceEnd | null => {
    const a = analyses[side];
    if (!a || a.usedPct == null) return null;
    const { usualPct, sagPct } = rideHeight(a, setup[side]);
    return usualPct == null
      ? null
      : {
          usualPct,
          usedPct: a.usedPct,
          usedAtLeast: a.beyond != null,
          sagPct,
          zero: a.zero.state,
        };
  };
  const fork = endOf("fork");
  const shock = endOf("shock");
  if (!fork || !shock) return null;
  const gapPct = shock.usualPct - fork.usualPct;
  const pastSagPct =
    fork.sagPct != null && shock.sagPct != null
      ? gapPct - (shock.sagPct - fork.sagPct)
      : null;
  const ends = { fork, shock };
  const reliable = fork.zero !== "invalid" && shock.zero !== "invalid";
  let step: BalanceStep | null = null;
  if (
    reliable &&
    pastSagPct != null &&
    Math.abs(pastSagPct) >= BALANCE_TIE_PCT
  ) {
    const past = (s: SuspensionSide) => ends[s].usualPct - ends[s].sagPct!;
    const side =
      Math.abs(past("shock")) >= Math.abs(past("fork")) ? "shock" : "fork";
    const sagPct = ends[side].sagPct!;
    const [low, high] = SAG_RANGE[side];
    step = {
      side,
      firmer: past(side) > 0,
      coil: damperSpring(setup[side]) === "coil",
      sagPct,
      sagOff: sagPct < low ? "low" : sagPct > high ? "high" : null,
    };
  }
  return {
    fork,
    shock,
    gapPct,
    pastSagPct,
    deeper:
      pastSagPct == null
        ? null
        : Math.abs(pastSagPct) < BALANCE_TIE_PCT
          ? "even"
          : pastSagPct > 0
            ? "shock"
            : "fork",
    step,
    unsure: (["fork", "shock"] as const).filter(
      (s) => ends[s].zero !== "valid",
    ),
    reliable,
  };
}

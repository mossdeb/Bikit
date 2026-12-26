/**
 * Which ends of the bike a recording has suspension readings of (by request,
 * 2026-12-26), kept on the session's row (migration 00060) so the list can
 * say it without opening the file.
 *
 * A block in the file is not a reading yet: a sensor that sat on one end of
 * its range, or an infrared one that saw no target, is left out. A missing
 * calibration is not: there the readings exist, in the RAW tab.
 */
import { suspensionStuckAtEnd } from "./derive";
import type { ImuSessionData, ImuSuspensionTrace } from "./format";
import { infraredTravel } from "./infrared-travel";
import type { SuspensionSide } from "./suspension-analysis";

export const SUSPENSION_SIDES: SuspensionSide[] = ["fork", "shock"];

/** Each end's colour, wherever the two are told apart. */
export const SIDE_COLOR: Record<SuspensionSide, string> = {
  fork: "#DC2626",
  shock: "#4F46E5",
};

export function suspensionSidesRead(
  session: Pick<ImuSessionData, "suspension" | "channels" | "startedAtMs">,
): SuspensionSide[] {
  const reads = (trace: ImuSuspensionTrace | undefined) =>
    trace != null &&
    trace.tMs.length > 0 &&
    !suspensionStuckAtEnd(trace) &&
    (!trace.sensor?.infrared ||
      infraredTravel(trace, session.channels, session.startedAtMs) != null);
  return SUSPENSION_SIDES.filter((side) => reads(session.suspension?.[side]));
}

/** The ends named in a row's column, in order; whatever else is dropped. */
export function storedSuspensionSides(value: unknown): SuspensionSide[] {
  return Array.isArray(value)
    ? SUSPENSION_SIDES.filter((side) => value.includes(side))
    : [];
}

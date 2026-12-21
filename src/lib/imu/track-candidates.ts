import type { createClient } from "@/lib/supabase/server";
import type { ImuMountOrientation } from "@/lib/imu/format";
import { trimOf, type ImuSessionTrim } from "@/lib/imu/trim";
import {
  isTrackIndex,
  trackIndexIsWhole,
  trackIndexMayPass,
  trackIndexNearGate,
} from "@/lib/imu/snapshot";
import {
  findTimedRuns,
  isTimedTrackDefinition,
  pickTrack,
  withTrackPath,
  type TimedRun,
  type TimedTrackDefinition,
} from "@/lib/imu/timed-track";
import type { SnapshotSession } from "@/lib/imu/snapshot";

/** A timed track as the session page hands it to the browser. */
export interface ImuTimedTrack {
  id: string;
  name: string;
  definition: TimedTrackDefinition;
  /** The sessions worth reading for it: the account's recordings whose
   * track index comes near both lines, and the run the lines were drawn
   * from — which passes by definition. */
  candidateIds: string[];
}

/** A recording the dialog may read for a track's runs. */
export interface ImuTrackCandidate {
  id: string;
  name: string;
  riderName: string | null;
  createdAt: string;
  storagePath: string;
  mountOrientation: ImuMountOrientation | null;
  /** Its trim — set to its run between the lines when it differs. */
  trim: ImuSessionTrim | null;
  /** …and whether it came from a track's lines. */
  trimByTrack: boolean;
  /** Ridden on a motorbike (the engine filter, the one signal of it): a
   * Perfect Run never mixes the two. */
  motorbike: boolean;
  /** Its one track as the row keeps it (migration 00059), and whether the
   * rider chose it. */
  trackId: string | null;
  trackByHand: boolean;
  /** Its track index answers for the whole recording (2026-12-21): when
   * not, the first read of its file completes it. */
  indexIsWhole: boolean;
}

/**
 * The account's timed tracks and the recordings each might be passed in
 * (2026-10-24). Runs on the server with the caller's own client; the files
 * themselves are read in the browser, and only when the dialog asks. Not a
 * "use server" module: every export of one is an endpoint.
 */
export async function loadTimedTracks(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  options: {
    /** A track being edited (the track editor, 2026-11-09): its candidates
     * are the recordings near EITHER line, not both — a finish moved past
     * where the others ended has them miss it, and the editor must still
     * read them to say a redraw lost them, or brings them back. */
    nearEitherGateOf?: string | null;
  } = {},
): Promise<{ tracks: ImuTimedTrack[]; candidates: ImuTrackCandidate[] }> {
  const { data: trackRows } = await supabase
    .from("imu_tracks")
    .select("id, name, definition, reference_session_id")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  const rows = (trackRows ?? []).filter((row) =>
    isTimedTrackDefinition(row.definition),
  );
  if (rows.length === 0) return { tracks: [], candidates: [] };

  const { data: sessions } = await supabase
    .from("imu_sessions")
    .select(
      "id, name, rider_name, created_at, storage_path, mount_orientation, track_index, trim_start_ms, trim_end_ms, trim_by_track, engine_filter, track_id, track_by_hand",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  const used = new Set<string>();
  const outlineOf = new Map(
    (sessions ?? []).flatMap((s) =>
      isTrackIndex(s.track_index)
        ? [[s.id, s.track_index.outline] as const]
        : [],
    ),
  );
  const tracks = rows.map((row) => {
    // With its way between the lines, from the run it was drawn from
    // (2026-11-14): a run counts on it only along the same way.
    const { definition } = withTrackPath(
      { definition: row.definition as unknown as TimedTrackDefinition },
      row.reference_session_id ? outlineOf.get(row.reference_session_id) : null,
    );
    const wide = row.id === options.nearEitherGateOf;
    const candidateIds = (sessions ?? [])
      .filter(
        (s) =>
          s.id === row.reference_session_id ||
          (isTrackIndex(s.track_index) &&
            (wide
              ? trackIndexNearGate(s.track_index, definition.entry) ||
                trackIndexNearGate(s.track_index, definition.exit)
              : trackIndexMayPass(s.track_index, definition))),
      )
      .map((s) => s.id);
    for (const id of candidateIds) used.add(id);
    return { id: row.id, name: row.name, definition, candidateIds };
  });
  const candidates = (sessions ?? [])
    .filter((s) => used.has(s.id))
    .map((s) => ({
      id: s.id,
      name: s.name,
      riderName: s.rider_name,
      createdAt: s.created_at,
      storagePath: s.storage_path,
      mountOrientation:
        s.mount_orientation as unknown as ImuMountOrientation | null,
      trim: trimOf(s.trim_start_ms, s.trim_end_ms),
      trimByTrack: s.trim_by_track,
      motorbike: s.engine_filter,
      trackId: s.track_id,
      trackByHand: s.track_by_hand,
      indexIsWhole: trackIndexIsWhole(
        s.track_index,
        s.trim_start_ms != null || s.trim_end_ms != null,
      ),
    }));
  return { tracks, candidates };
}

/**
 * The one track a run counts on (2026-11-15): the one the rider chose, when
 * it still passes it, else the one pickTrack gives among the tracks it
 * passes — the same answer the session page writes to the row. Every list
 * of runs reads it, so a run sits in one track's times only.
 */
export function runTrackId(
  passed: { track: { id: string; name: string }; runs: TimedRun[] }[],
  run: { name: string; trackId: string | null; trackByHand: boolean },
): string | null {
  const timed = passed.filter((p) => p.runs.length > 0);
  if (
    run.trackByHand &&
    run.trackId &&
    timed.some((p) => p.track.id === run.trackId)
  )
    return run.trackId;
  return pickTrack(timed, run.name)?.id ?? null;
}

/** …for another recording, read in the browser: its one track among the
 * tracks it is a candidate of. */
export function candidateTrackId(
  prepared: SnapshotSession,
  candidate: ImuTrackCandidate,
  tracks: ImuTimedTrack[],
): string | null {
  return runTrackId(
    tracks
      .filter((t) => t.candidateIds.includes(candidate.id))
      .map((t) => ({ track: t, runs: findTimedRuns(prepared, t.definition) })),
    candidate,
  );
}

"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { hasLabAccess } from "@/lib/lab-access";
import { localeFromMetadata } from "@/lib/i18n";
import { getProDictionary, type ProDictionary } from "@/lib/i18n/pro";
import type { ImuSessionGroupRef } from "@/lib/imu/groups";
import type { ImuSessionBikeRef } from "@/lib/imu/bike-ref";
import { getUserSubscription } from "@/lib/subscription";
import { PLAN_LIMITS } from "@/lib/plans";
import type { ImuMountOrientation } from "@/lib/imu/format";
import { isTrackIndex, type SnapshotTrackIndex } from "@/lib/imu/snapshot";
import { isStoredRiderSag, type StoredRiderSag } from "@/lib/imu/rider-sag";
import { recordingStartMs } from "@/lib/imu/bkt";
import { storedSuspensionSides } from "@/lib/imu/suspension-sides";
import type { SuspensionSide } from "@/lib/imu/suspension-analysis";
import type { Json } from "@/types/database.types";

export type ImuActionResult =
  { status: "ok" } | { status: "error"; message: string };

/**
 * Who is calling, and in which language: every action starts here. The
 * claims carry user_metadata (it rides in the JWT), so the account's
 * language and its name cost no extra query. The dictionary is picked
 * BEFORE the gate, so whoever is refused is refused in their own words.
 * A refusal is returned in the shape the actions answer with, so a caller
 * hands it straight back.
 */
async function labCaller(): Promise<
  | {
      status: "ok";
      supabase: Awaited<ReturnType<typeof createClient>>;
      userId: string;
      email: string | undefined;
      /** The account's own name, trimmed — what a blank rider becomes. */
      fullName: string | undefined;
      t: ProDictionary;
    }
  | { status: "error"; message: string }
> {
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getClaims();
  const claims = userData?.claims;
  const t = getProDictionary(localeFromMetadata(claims?.user_metadata));
  const userId = claims?.sub as string | undefined;
  const email = claims?.email as string | undefined;
  if (!userId || !hasLabAccess(email))
    return { status: "error", message: t.common.noAccess };
  const metadata = claims?.user_metadata as { full_name?: string } | undefined;
  return {
    status: "ok",
    supabase,
    userId,
    email,
    fullName: metadata?.full_name?.trim() || undefined,
    t,
  };
}

export interface CreateImuSessionInput {
  name: string;
  /** Who rode it. Blank falls back to the account's own name — see below. */
  riderName: string | null;
  /** The bike it rode on: one of the account's, a new one by name, or
   * none. See resolveBike. */
  bike: ImuSessionBikeRef;
  /** The group it lands in: an existing one, a new one by name and local
   * day, or none. See resolveGroup. */
  group: ImuSessionGroupRef;
  /** Where the browser already uploaded the file: {user_id}/{uuid}.json. */
  storagePath: string;
  format: string;
  durationMs: number;
  sampleRateHz: number;
  sampleCount: number;
  maxG: number | null;
  eventCount: number;
  curveCount: number;
  jumpCount: number;
  impactCount: number;
  airtimeMs: number;
  /** The track's outline and box (buildTrackIndex), for Snapshots to know
   * which sessions to fetch. Null for a recording without GPS. */
  trackIndex: SnapshotTrackIndex | null;
  /** The trim the session arrives with, found at import (2026-10-24): the
   * run between a timed track's start and finish lines, or else the moving
   * stretch suggestTrim reads off the GPS. The figures above are the
   * trimmed run's. Omitted for none. */
  trim?: { startMs: number; endMs: number } | null;
  /** The trim is a track's lines — lifted again once the run passes no
   * track (setImuSessionTrim's byTrack). */
  trimByTrack?: boolean;
  /** The file's rider-sag reading (firmware V18's SAG1), for the setup's
   * history. Omitted for none. */
  riderSag?: StoredRiderSag | null;
  /** Start with the engine-noise filter on (2026-11-08): the file says it
   * was recorded on a motorbike. Never set for a bicycle's — those stay as
   * they always were. Omitted: off. */
  engineFilter?: boolean;
  /** The ends whose linear sensors gave readings (migration 00060). */
  suspensionSides: SuspensionSide[];
  /** When the recording began, Unix ms, from the file's header. Becomes the
   * row's created_at — the date every page shows and orders by. Omitted
   * when the file has none: then it is the import's. */
  startedAtMs?: number | null;
}

/**
 * Registers an imported IMU session. The file itself never passes through
 * here — a session runs to several MB, past the server-action body limit, so
 * the browser uploads straight to Storage (RLS-guarded) and this action only
 * writes the summary row. Upload first, row second: a failed upload leaves no
 * row, and the inverse failure (orphan file, no row) is harmless.
 */
export async function createImuSession(
  input: CreateImuSessionInput,
): Promise<
  { status: "ok"; id: string } | { status: "error"; message: string }
> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;
  const { supabase, userId, t } = caller;

  // The row must point inside the caller's own folder — the folder the
  // storage policies scope every read and write to.
  if (!input.storagePath.startsWith(`${userId}/`)) {
    return { status: "error", message: t.sessions.actions.invalidPath };
  }
  const name = input.name.trim();
  if (!name)
    return { status: "error", message: t.sessions.actions.sessionNeedsName };

  // Left blank, the rider is whoever is importing: the overwhelmingly common
  // case is the account's owner recording their own ride, and a blank field
  // should not cost a recording its provenance. Decided here and not in the
  // form because this is the side that actually knows the account — and a
  // form field can always be cleared on the way out. The name comes with
  // the claims (labCaller), so this costs no extra query.
  const riderName =
    input.riderName?.trim() || caller.fullName || caller.email || null;
  if (
    !Number.isFinite(input.durationMs) ||
    !Number.isFinite(input.sampleRateHz) ||
    !Number.isInteger(input.sampleCount) ||
    input.sampleCount <= 0
  ) {
    return { status: "error", message: t.sessions.actions.invalidMetadata };
  }
  // A malformed index is refused, not dropped: a session registered without
  // one would silently never show up in any Snapshot.
  if (input.trackIndex != null && !isTrackIndex(input.trackIndex)) {
    return { status: "error", message: t.sessions.actions.invalidTrackIndex };
  }
  const trim = input.trim ?? null;
  if (
    trim &&
    (!Number.isFinite(trim.startMs) ||
      !Number.isFinite(trim.endMs) ||
      trim.startMs < 0 ||
      trim.endMs <= trim.startMs)
  )
    return { status: "error", message: t.sessions.actions.invalidTrimWindow };
  // A malformed reading is dropped, not refused: it is a history line, and
  // the file still has the record.
  const riderSag = isStoredRiderSag(input.riderSag) ? input.riderSag : null;
  // Checked again here, as the parser does, and dropped rather than refused:
  // a bad date only costs the session its ride's day, not the import.
  const startedAtMs =
    input.startedAtMs != null ? recordingStartMs(input.startedAtMs) : null;

  const bike = await resolveBike(supabase, userId, input.bike, t);
  if (bike.status === "error") return bike;
  const bikeId = bike.id;

  const group = await resolveGroup(supabase, userId, input.group, t);
  if (group.status === "error") return group;

  // The bike's latest setup rides along: five descents on one setup are
  // five sessions pointing at one row, and only a change makes a new one
  // (see src/lib/imu/setup.ts). Nothing to inherit, nothing linked.
  let setupId: string | null = null;
  if (bikeId) {
    const { data: latest } = await supabase
      .from("imu_setups")
      .select("id")
      .eq("user_id", userId)
      .eq("bike_id", bikeId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    setupId = latest?.id ?? null;
  }

  const { data: created, error } = await supabase
    .from("imu_sessions")
    .insert({
      user_id: userId,
      bike_id: bikeId,
      group_id: group.id,
      setup_id: setupId,
      name,
      rider_name: riderName,
      storage_path: input.storagePath,
      format: input.format,
      duration_ms: Math.round(input.durationMs),
      sample_rate_hz: input.sampleRateHz,
      sample_count: input.sampleCount,
      max_g: input.maxG,
      event_count: input.eventCount,
      curve_count: input.curveCount,
      jump_count: input.jumpCount,
      impact_count: input.impactCount,
      airtime_ms: Math.round(input.airtimeMs),
      // Checked for shape above; the generated Json type has no index
      // signature for an interface to satisfy.
      track_index: input.trackIndex as unknown as Json,
      trim_start_ms: trim ? Math.round(trim.startMs) : null,
      trim_end_ms: trim ? Math.round(trim.endMs) : null,
      trim_by_track: trim != null && input.trimByTrack === true,
      rider_sag: riderSag as unknown as Json,
      suspension_sides: storedSuspensionSides(input.suspensionSides),
      ...(input.engineFilter === true && { engine_filter: true }),
      ...(startedAtMs != null && {
        created_at: new Date(startedAtMs).toISOString(),
      }),
    })
    .select("id")
    .single();
  if (error || !created)
    return {
      status: "error",
      message: error?.message ?? t.tracks.errors.noResponse,
    };

  revalidatePath("/pro");
  // The id, for a track drawn from this run at import (2026-10-27).
  return { status: "ok", id: created.id };
}

/**
 * Which bike a session rode on. An id is checked to be the caller's; a
 * name makes a new bike with that name alone (by request, 2026-09-24: a
 * bike the rider has not registered can be named at import) — under the
 * plan's bike limit, the same rule the app's own form applies, and never
 * twice: a bike of the caller's that already has the name is the one
 * meant. Type, brand and year are for the bike's page in the app.
 */
async function resolveBike(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  ref: ImuSessionBikeRef,
  t: ProDictionary,
): Promise<
  { status: "ok"; id: string | null } | { status: "error"; message: string }
> {
  if (!ref) return { status: "ok", id: null };

  if ("id" in ref) {
    const { data } = await supabase
      .from("bikes")
      .select("id")
      .eq("id", ref.id)
      .eq("user_id", userId)
      .maybeSingle();
    if (!data)
      return { status: "error", message: t.sessions.actions.bikeNotFound };
    return { status: "ok", id: data.id };
  }

  const name = ref.name.trim();
  if (!name)
    return { status: "error", message: t.sessions.actions.bikeNeedsName };

  const { data: existing } = await supabase
    .from("bikes")
    .select("id")
    .eq("user_id", userId)
    .ilike("name", name)
    .maybeSingle();
  if (existing) return { status: "ok", id: existing.id };

  const { plan } = await getUserSubscription(userId);
  const maxBikes = PLAN_LIMITS[plan].maxBikes;
  if (maxBikes !== null) {
    const { count } = await supabase
      .from("bikes")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId);
    if ((count ?? 0) >= maxBikes)
      return {
        status: "error",
        message: t.sessions.actions.planBikeLimit(plan, maxBikes),
      };
  }

  const { data: created, error } = await supabase
    .from("bikes")
    .insert({ user_id: userId, name })
    .select("id")
    .single();
  if (error || !created)
    return {
      status: "error",
      message: error?.message ?? t.sessions.actions.createBikeFailed,
    };
  return { status: "ok", id: created.id };
}

/**
 * Which group a new session joins. An id is checked to be the caller's; a
 * name and day either find the group that already has them (the unique key,
 * so two imports typing the same name on the same day meet in one group) or
 * create it. The day comes from the browser and is only checked for shape —
 * the server's clock does not know what day it is where the rider stands.
 */
async function resolveGroup(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  ref: ImuSessionGroupRef,
  t: ProDictionary,
): Promise<
  { status: "ok"; id: string | null } | { status: "error"; message: string }
> {
  if (!ref) return { status: "ok", id: null };

  if ("id" in ref) {
    const { data } = await supabase
      .from("imu_session_groups")
      .select("id")
      .eq("id", ref.id)
      .eq("user_id", userId)
      .maybeSingle();
    if (!data)
      return { status: "error", message: t.sessions.actions.groupNotFound };
    return { status: "ok", id: data.id };
  }

  const name = ref.name.trim();
  if (!name)
    return { status: "error", message: t.sessions.actions.groupNeedsName };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ref.day))
    return { status: "error", message: t.sessions.actions.invalidGroupDay };

  const { data: existing } = await supabase
    .from("imu_session_groups")
    .select("id")
    .eq("user_id", userId)
    .eq("name", name)
    .eq("day", ref.day)
    .maybeSingle();
  if (existing) return { status: "ok", id: existing.id };

  const { data: created, error } = await supabase
    .from("imu_session_groups")
    .insert({ user_id: userId, name, day: ref.day })
    .select("id")
    .single();
  if (error || !created)
    return {
      status: "error",
      message: error?.message ?? t.sessions.actions.createGroupFailed,
    };
  return { status: "ok", id: created.id };
}

/**
 * Renames a group (by request, 2026-12-24). Only the name: the day is the
 * outing's and stays. Name and day are unique per rider, so a name another
 * group of that day already has is refused rather than merging the two.
 */
export async function renameImuSessionGroup(input: {
  groupId: string;
  name: string;
}): Promise<ImuActionResult> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;
  const { t } = caller;
  const name = input.name.trim();
  if (!name)
    return { status: "error", message: t.sessions.actions.groupNeedsName };

  // Scoped to the owner as well as the id: an update that matched nothing
  // would otherwise report success.
  const { data, error } = await caller.supabase
    .from("imu_session_groups")
    .update({ name })
    .eq("id", input.groupId)
    .eq("user_id", caller.userId)
    .select("id")
    .maybeSingle();
  // 23505: the unique key (user, name, day).
  if (error)
    return {
      status: "error",
      message:
        error.code === "23505"
          ? t.sessions.actions.groupNameTaken
          : error.message,
    };
  if (!data)
    return { status: "error", message: t.sessions.actions.groupNotFound };

  revalidatePath("/pro");
  return { status: "ok" };
}

/**
 * Deletes an EMPTY group. Groups are never swept when their last session
 * goes — the rider decides — and a group with sessions refuses: the
 * sessions would be orphaned silently, and "move them first" is the honest
 * answer.
 */
export async function deleteImuSessionGroup(
  groupId: string,
): Promise<ImuActionResult> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;

  const { count } = await caller.supabase
    .from("imu_sessions")
    .select("id", { count: "exact", head: true })
    .eq("group_id", groupId)
    .eq("user_id", caller.userId);
  if (count && count > 0)
    return {
      status: "error",
      message: caller.t.sessions.actions.groupHasSessions,
    };

  const { error } = await caller.supabase
    .from("imu_session_groups")
    .delete()
    .eq("id", groupId)
    .eq("user_id", caller.userId);
  if (error) return { status: "error", message: error.message };

  revalidatePath("/pro");
  return { status: "ok" };
}

/**
 * Removes a rider from the Paddock (by request, 2026-11-15): a rider is the
 * name written on the sessions, not a record of its own, so their sessions
 * lose the name — as typed in any case or spacing — and stay, with all
 * their figures. The caller's own sessions only.
 */
export async function clearImuRiderName(
  riderName: string,
): Promise<ImuActionResult> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;
  const key = riderName.trim().toLocaleLowerCase();
  if (!key) return { status: "ok" };
  const { data: rows, error: readError } = await caller.supabase
    .from("imu_sessions")
    .select("id, rider_name")
    .eq("user_id", caller.userId)
    .not("rider_name", "is", null);
  if (readError) return { status: "error", message: readError.message };
  const ids = (rows ?? [])
    .filter((r) => r.rider_name?.trim().toLocaleLowerCase() === key)
    .map((r) => r.id);
  if (ids.length === 0) return { status: "ok" };
  const { error } = await caller.supabase
    .from("imu_sessions")
    .update({ rider_name: null })
    .in("id", ids)
    .eq("user_id", caller.userId);
  if (error) return { status: "error", message: error.message };
  revalidatePath("/pro/bicicletas");
  revalidatePath("/pro");
  return { status: "ok" };
}

/**
 * Deletes a session: the row first, then the file. Both writes have their
 * error read — the Supabase client returns {data, error} without throwing,
 * and an unread error is a silent partial failure.
 */
export async function deleteImuSession(
  sessionId: string,
): Promise<ImuActionResult> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;
  const { supabase, userId, t } = caller;

  const { data: session } = await supabase
    .from("imu_sessions")
    .select("id, user_id, storage_path")
    .eq("id", sessionId)
    .eq("user_id", userId)
    .single();
  if (!session)
    return { status: "error", message: t.sessions.actions.sessionNotFound };

  const { error: rowError } = await supabase
    .from("imu_sessions")
    .delete()
    .eq("id", session.id)
    .eq("user_id", userId);
  if (rowError) return { status: "error", message: rowError.message };

  const { error: fileError } = await supabase.storage
    .from("imu-sessions")
    .remove([session.storage_path]);
  // The row is gone either way; an undeleted file is an orphan, not a leak —
  // but it is reported rather than swallowed.
  if (fileError) {
    revalidatePath("/pro");
    return {
      status: "error",
      message: t.sessions.actions.deletedButFileStayed(fileError.message),
    };
  }

  revalidatePath("/pro");
  return { status: "ok" };
}

/** At most this many sessions in one multi-select action: a list's worth,
 * and a bound on what one request can be asked to do. */
const BULK_LIMIT = 500;

/** The caller's own sessions among `ids`, with their files. Ids that are
 * not the caller's are left out, never touched. */
async function ownSessions(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  ids: string[],
) {
  const unique = [...new Set(ids)].slice(0, BULK_LIMIT);
  if (unique.length === 0) return { data: [], error: null };
  return supabase
    .from("imu_sessions")
    .select("id, storage_path")
    .in("id", unique)
    .eq("user_id", userId);
}

/**
 * Moves the selected sessions into a group — an existing one, a new one, or
 * none (the list's multi-select, 2026-12-15). Only the caller's own
 * sessions move. Groups left empty stay, as they do when a session is moved
 * one at a time: the rider closes the day by hand.
 */
export async function moveImuSessionsToGroup(input: {
  sessionIds: string[];
  group: ImuSessionGroupRef;
}): Promise<ImuActionResult> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;
  const { supabase, userId, t } = caller;

  const { data: sessions, error: readError } = await ownSessions(
    supabase,
    userId,
    input.sessionIds,
  );
  if (readError) return { status: "error", message: readError.message };
  if (!sessions || sessions.length === 0)
    return { status: "error", message: t.sessions.actions.sessionNotFound };

  const group = await resolveGroup(supabase, userId, input.group, t);
  if (group.status === "error") return group;

  const { error } = await supabase
    .from("imu_sessions")
    .update({ group_id: group.id })
    .in(
      "id",
      sessions.map((s) => s.id),
    )
    .eq("user_id", userId);
  if (error) return { status: "error", message: error.message };

  revalidatePath("/pro");
  return { status: "ok" };
}

/**
 * Deletes the selected sessions (the list's multi-select, 2026-12-15) the
 * way `deleteImuSession` takes one: the rows first, then the files, each
 * write's error read. Only the caller's own sessions go.
 */
export async function deleteImuSessions(
  sessionIds: string[],
): Promise<ImuActionResult> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;
  const { supabase, userId, t } = caller;

  const { data: sessions, error: readError } = await ownSessions(
    supabase,
    userId,
    sessionIds,
  );
  if (readError) return { status: "error", message: readError.message };
  if (!sessions || sessions.length === 0)
    return { status: "error", message: t.sessions.actions.sessionNotFound };

  const { error: rowError } = await supabase
    .from("imu_sessions")
    .delete()
    .in(
      "id",
      sessions.map((s) => s.id),
    )
    .eq("user_id", userId);
  if (rowError) return { status: "error", message: rowError.message };

  const { error: fileError } = await supabase.storage
    .from("imu-sessions")
    .remove(sessions.map((s) => s.storage_path));
  revalidatePath("/pro");
  if (fileError)
    return {
      status: "error",
      message: t.sessions.actions.deletedButFileStayed(fileError.message),
    };
  return { status: "ok" };
}

/**
 * Renames a session, or changes whose ride it was and which bike carried
 * the sensor — the three facts the import dialog asked for, editable after
 * the fact. Nothing about the recording itself moves: the file, the
 * summary figures and the storage path are what they were. The rider
 * falls back the way the import does (blank → the account's own name),
 * so clearing the field never costs a session its rider.
 */
export async function updateImuSession(input: {
  sessionId: string;
  name: string;
  riderName: string | null;
  /** Same shape as at import: one of the account's bikes, a new one by
   * name, or none. */
  bike: ImuSessionBikeRef;
  /** Same shape as at import: an existing group, a new one, or none. */
  group: ImuSessionGroupRef;
  /** The engine noise filter, on only by the rider's own choice. */
  engineFilter: boolean;
}): Promise<ImuActionResult> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;
  const { supabase, userId, t } = caller;

  const name = input.name.trim();
  if (!name)
    return { status: "error", message: t.sessions.actions.sessionNeedsName };
  const riderName =
    input.riderName?.trim() || caller.fullName || caller.email || null;

  const bike = await resolveBike(supabase, userId, input.bike, t);
  if (bike.status === "error") return bike;

  const group = await resolveGroup(supabase, userId, input.group, t);
  if (group.status === "error") return group;

  // Scoped to the owner as well as the id: RLS would refuse anyway, but an
  // update that matched nothing would otherwise report success.
  const { data, error } = await supabase
    .from("imu_sessions")
    .update({
      name,
      rider_name: riderName,
      bike_id: bike.id,
      group_id: group.id,
      engine_filter: input.engineFilter,
    })
    .eq("id", input.sessionId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (error) return { status: "error", message: error.message };
  if (!data)
    return { status: "error", message: t.sessions.actions.sessionNotFound };

  revalidatePath("/pro");
  revalidatePath(`/pro/sessoes/${input.sessionId}`);
  return { status: "ok" };
}

/**
 * Sets, or lifts, a session's trim (src/lib/imu/trim.ts): the stretch of
 * the recording that is the run. Two instants on the file's own timeline;
 * the file is untouched, and every reader crops on load. The summary the
 * list and the comparisons read (duration, counts, the track's index) is
 * recomputed by the browser from the cropped session and written here, the
 * way the import writes it — the browser is the side that has the parsed
 * file. Null lifts the trim, and the summary handed over is then the whole
 * recording's.
 *
 * The session's Snapshots keep their place: their gates are saved on the
 * session's (trimmed) timeline, so a change of start moves them by the
 * difference. A gate the new window would leave out refuses the trim by
 * name — a Snapshot pointing outside its own recording is a broken one,
 * and the honest answer is to widen the window or delete the Snapshot.
 */
/**
 * Keeps a session's rider-sag reading for the setup's history, when the
 * session was imported before the column existed (migration 00052) — the
 * page reads the file anyway and hands the reading over once. Only fills
 * a blank: what the import stored is the file's own and is not rewritten.
 * Never revalidates; nothing on the page reads the column.
 */
export async function recordImuSessionRiderSag(input: {
  sessionId: string;
  riderSag: StoredRiderSag;
}): Promise<ImuActionResult> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;
  const { supabase, userId, t } = caller;
  if (!isStoredRiderSag(input.riderSag))
    return { status: "error", message: t.sessions.actions.invalidMetadata };
  const { error } = await supabase
    .from("imu_sessions")
    .update({ rider_sag: input.riderSag as unknown as Json })
    .eq("id", input.sessionId)
    .eq("user_id", userId)
    .is("rider_sag", null);
  if (error) return { status: "error", message: error.message };
  return { status: "ok" };
}

export async function setImuSessionTrim(input: {
  sessionId: string;
  trim: { startMs: number; endMs: number } | null;
  durationMs: number;
  sampleCount: number;
  maxG: number | null;
  eventCount: number;
  curveCount: number;
  jumpCount: number;
  impactCount: number;
  airtimeMs: number;
  trackIndex: SnapshotTrackIndex | null;
  /** The trim is a timed track's lines, not the scissors' — so it is
   * lifted again once the run passes no track (2026-10-24). */
  byTrack?: boolean;
}): Promise<ImuActionResult> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;
  const { supabase, userId, t } = caller;

  const trim = input.trim;
  if (
    trim &&
    (!Number.isFinite(trim.startMs) ||
      !Number.isFinite(trim.endMs) ||
      trim.startMs < 0 ||
      trim.endMs <= trim.startMs)
  )
    return { status: "error", message: t.sessions.actions.invalidTrimWindow };
  if (
    !Number.isFinite(input.durationMs) ||
    !Number.isInteger(input.sampleCount) ||
    input.sampleCount <= 0
  )
    return { status: "error", message: t.sessions.actions.invalidSummary };
  if (input.trackIndex != null && !isTrackIndex(input.trackIndex))
    return { status: "error", message: t.sessions.actions.invalidTrackIndex };

  const { data: session } = await supabase
    .from("imu_sessions")
    .select("id, trim_start_ms, trim_end_ms")
    .eq("id", input.sessionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!session)
    return { status: "error", message: t.sessions.actions.sessionNotFound };

  // The Snapshots' gates move with the start of the window.
  const oldStart = session.trim_start_ms ?? 0;
  const newStart = trim ? Math.round(trim.startMs) : 0;
  const shift = oldStart - newStart;
  const { data: snapshots, error: snapshotsError } = await supabase
    .from("imu_snapshots")
    .select("id, name, reference_entry_ms, reference_exit_ms")
    .eq("reference_session_id", session.id)
    .eq("user_id", userId);
  if (snapshotsError)
    return { status: "error", message: snapshotsError.message };
  const moved = (snapshots ?? []).map((s) => ({
    id: s.id,
    name: s.name,
    entry: s.reference_entry_ms + shift,
    exit: s.reference_exit_ms + shift,
  }));
  const outside = moved.filter(
    (s) => s.entry < 0 || s.exit > Math.round(input.durationMs),
  );
  if (outside.length > 0)
    return {
      status: "error",
      message: t.sessions.actions.trimLeavesOutSnapshots(
        outside.map((s) => s.name),
      ),
    };

  const { error } = await supabase
    .from("imu_sessions")
    .update({
      trim_start_ms: trim ? Math.round(trim.startMs) : null,
      trim_end_ms: trim ? Math.round(trim.endMs) : null,
      trim_by_track: trim != null && input.byTrack === true,
      duration_ms: Math.round(input.durationMs),
      sample_count: input.sampleCount,
      max_g: input.maxG,
      event_count: input.eventCount,
      curve_count: input.curveCount,
      jump_count: input.jumpCount,
      impact_count: input.impactCount,
      airtime_ms: Math.round(input.airtimeMs),
      track_index: input.trackIndex as unknown as Json,
    })
    .eq("id", session.id)
    .eq("user_id", userId);
  if (error) return { status: "error", message: error.message };

  // One update per Snapshot — there are a handful per session at most, and
  // each carries its own pair. A failure here is reported: the session is
  // already trimmed, and a gate left in the old timeline is worth knowing.
  if (shift !== 0) {
    for (const s of moved) {
      const { error: moveError } = await supabase
        .from("imu_snapshots")
        .update({ reference_entry_ms: s.entry, reference_exit_ms: s.exit })
        .eq("id", s.id)
        .eq("user_id", userId);
      if (moveError)
        return {
          status: "error",
          message: t.sessions.actions.snapshotDidNotFollow(
            s.name,
            moveError.message,
          ),
        };
    }
  }

  revalidatePath("/pro");
  revalidatePath(`/pro/sessoes/${session.id}`);
  revalidatePath(`/pro/sessoes/${session.id}/relatorio`);
  revalidatePath(`/pro/sessoes/${session.id}/afinacoes`);
  return { status: "ok" };
}

export type ImuOrientationShareResult =
  { status: "ok"; updated: number } | { status: "error"; message: string };

/**
 * Copies one session's mounting orientation (the logger's two-step
 * calibration) onto every session of a group. For recordings made before
 * the calibration existed, with the sensor in the same place on the bike:
 * the rider knows that, the files cannot. Stored per session, so a group
 * can later mix; a file that carries its own ORI1 always wins on read. The
 * values are checked for shape and for being a frame — three unit vectors,
 * near-orthogonal — because everything on the page will rotate by them.
 */
export async function setGroupMountOrientation(input: {
  groupId: string;
  orientation: ImuMountOrientation;
  /** The session the orientation came from, kept as provenance. */
  sourceName: string;
}): Promise<ImuOrientationShareResult> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;
  const { t } = caller;

  const o = input.orientation;
  const vec = (v: unknown): v is [number, number, number] =>
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((x) => typeof x === "number" && Number.isFinite(x)) &&
    Math.abs(Math.hypot(v[0], v[1], v[2]) - 1) < 0.01;
  const dot = (a: number[], b: number[]) =>
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (
    !vec(o.up) ||
    !vec(o.front) ||
    !vec(o.left) ||
    Math.abs(dot(o.up, o.front)) > 0.02 ||
    Math.abs(dot(o.up, o.left)) > 0.02 ||
    Math.abs(dot(o.front, o.left)) > 0.02 ||
    !(o.confidence >= 0 && o.confidence <= 1)
  )
    return { status: "error", message: t.sessions.actions.invalidOrientation };

  const { data: group } = await caller.supabase
    .from("imu_session_groups")
    .select("id")
    .eq("id", input.groupId)
    .eq("user_id", caller.userId)
    .maybeSingle();
  if (!group)
    return { status: "error", message: t.sessions.actions.groupNotFound };

  const stored = {
    up: o.up,
    front: o.front,
    left: o.left,
    confidence: o.confidence,
    voteCount: Math.round(o.voteCount),
    calibrationCount: Math.round(o.calibrationCount),
    inheritedFrom: input.sourceName.trim().slice(0, 120),
  };
  const { data, error } = await caller.supabase
    .from("imu_sessions")
    .update({ mount_orientation: stored })
    .eq("group_id", input.groupId)
    .eq("user_id", caller.userId)
    .select("id");
  if (error) return { status: "error", message: error.message };

  revalidatePath("/pro");
  return { status: "ok", updated: data?.length ?? 0 };
}

/**
 * The BLE PIN of a BIKIT logger, kept with the account so the laptop and the
 * phone both open the same device without retyping it. The device asks on
 * every connection; this only saves the typing. Row per (user, device name),
 * RLS-scoped — see migration 00042.
 */
export async function getImuDevicePin(
  deviceName: string,
): Promise<string | null> {
  const caller = await labCaller();
  if (caller.status === "error" || !deviceName.trim()) return null;
  const { data } = await caller.supabase
    .from("imu_device_pins")
    .select("pin")
    .eq("user_id", caller.userId)
    .eq("device_name", deviceName.trim())
    .maybeSingle();
  return data?.pin ?? null;
}

export async function saveImuDevicePin(
  deviceName: string,
  pin: string,
): Promise<ImuActionResult> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;
  const name = deviceName.trim();
  const value = pin.trim();
  if (!name || !value)
    return { status: "error", message: caller.t.sessions.actions.emptyPin };
  const { error } = await caller.supabase.from("imu_device_pins").upsert(
    {
      user_id: caller.userId,
      device_name: name,
      pin: value,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,device_name" },
  );
  if (error) return { status: "error", message: error.message };
  return { status: "ok" };
}

export async function forgetImuDevicePin(
  deviceName: string,
): Promise<ImuActionResult> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;
  const { error } = await caller.supabase
    .from("imu_device_pins")
    .delete()
    .eq("user_id", caller.userId)
    .eq("device_name", deviceName.trim());
  if (error) return { status: "error", message: error.message };
  return { status: "ok" };
}

/**
 * The whole recording's index, added beside a trimmed run's (2026-12-21):
 * rows written before it was kept get it the first time their file is
 * read, so a track drawn above or below the trim can find the run. Only
 * the `full` half changes; the trimmed run's own index stays as it is.
 */
export async function setImuSessionWholeIndex(input: {
  sessionId: string;
  full: SnapshotTrackIndex;
}): Promise<ImuActionResult> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;
  const { supabase, userId, t } = caller;
  const full = { bounds: input.full.bounds, outline: input.full.outline };
  if (!isTrackIndex(full))
    return { status: "error", message: t.sessions.actions.invalidTrackIndex };
  const { data: session } = await supabase
    .from("imu_sessions")
    .select("id, track_index")
    .eq("id", input.sessionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!session)
    return { status: "error", message: t.sessions.actions.sessionNotFound };
  const stored: unknown = session.track_index;
  if (!isTrackIndex(stored)) return { status: "ok" };
  const { error } = await supabase
    .from("imu_sessions")
    .update({
      track_index: { ...stored, full } as unknown as Json,
    })
    .eq("id", session.id)
    .eq("user_id", userId);
  if (error) return { status: "error", message: error.message };
  return { status: "ok" };
}

/**
 * Which ends have suspension readings, for a row written before it was kept
 * (migration 00060): said once, the first time its file is read.
 */
export async function setImuSessionSuspensionSides(input: {
  sessionId: string;
  sides: SuspensionSide[];
}): Promise<ImuActionResult> {
  const caller = await labCaller();
  if (caller.status === "error") return caller;
  const { error } = await caller.supabase
    .from("imu_sessions")
    .update({ suspension_sides: storedSuspensionSides(input.sides) })
    .eq("id", input.sessionId)
    .eq("user_id", caller.userId)
    .is("suspension_sides", null);
  if (error) return { status: "error", message: error.message };
  return { status: "ok" };
}

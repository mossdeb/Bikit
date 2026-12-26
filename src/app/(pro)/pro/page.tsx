import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hasLabAccess } from "@/lib/lab-access";
import { localeFromMetadata } from "@/lib/i18n";
import { getProDictionary, proNumber } from "@/lib/i18n/pro";
import { formatDate } from "@/lib/format";
import { formatDurationMillis } from "@/lib/imu/derive";
import { StatStopwatchIcon } from "@/components/imu-stat-icons";
import { formatGroupDay } from "@/lib/imu/groups";
import { CLICKABLE_CARD_HOVER, DARK_CARD_HAIRLINE } from "@/lib/card-styles";
import { cn } from "@/lib/utils";
import {
  BIKE_ICON_FALLBACK,
  BIKE_TYPE_ICON,
  MotorbikeIcon,
} from "@/components/bike-type-icon";
import type { BikeType } from "@/lib/constants";
import { ImuSessionImport } from "@/components/imu-session-import";
import { ImuSessionDeleteButton } from "@/components/imu-session-delete-button";
import { ImuSessionGroupSection } from "@/components/imu-session-group-section";
import { ImuSessionThumb } from "@/components/imu-session-thumb";
import { isTrackIndex } from "@/lib/imu/snapshot";
import { SIDE_COLOR, storedSuspensionSides } from "@/lib/imu/suspension-sides";
import { AdminOnly } from "@/components/admin-ui";
import { FinishFlag } from "@/components/imu-session-track";
import {
  SessionSelectOverlay,
  SessionSelectToggle,
  SessionSelectionProvider,
} from "@/components/imu-session-selection";

/**
 * Lab: IMU session analysis. Not linked from anywhere; `notFound` for anyone
 * but the owner, the same call the sensor lab makes — to an account that may
 * not see this, the route does not exist. The words come from Pro's own
 * dictionary (`sessions.list`, since 2026-09-24), read in the language the
 * account's settings name.
 */
/** The riders the sessions were ridden by, newest first, each once. */
function riderNames(sessions: { rider_name: string | null }[]): string[] {
  return [
    ...new Set(sessions.map((s) => s.rider_name?.trim() ?? "").filter(Boolean)),
  ];
}

/** Points a card's route thumbnail keeps. */
const THUMB_POINTS = 100;

export default async function ImuLabPage() {
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getClaims();
  const email = userData?.claims?.email as string | undefined;
  const userId = userData?.claims?.sub as string | undefined;
  if (!userId || !hasLabAccess(email)) notFound();
  // The name the app knows this account by, offered as the rider in the
  // import dialog. The server action falls back to the same value, so the
  // two agree whether or not anyone types in the field.
  const metadata = userData?.claims?.user_metadata as
    { full_name?: string } | undefined;
  const riderDefault = metadata?.full_name?.trim() || email || "";
  const locale = localeFromMetadata(userData?.claims?.user_metadata);
  const t = getProDictionary(locale);

  const [
    { data: sessions },
    { data: bikes },
    { data: groups },
    { data: tracks },
  ] = await Promise.all([
    supabase
      .from("imu_sessions")
      .select(
        // No counts: the card stopped printing them, and a column selected
        // for nobody is a query that grows without a reader.
        "id, name, rider_name, bike_id, group_id, created_at, duration_ms, sample_rate_hz, sample_count, trim_start_ms, trim_end_ms, trim_by_track, track_index, engine_filter, track_id, suspension_sides",
      )
      .eq("user_id", userId)
      .order("created_at", { ascending: false }),
    supabase
      .from("bikes")
      .select("id, name, type")
      .eq("user_id", userId)
      .order("name"),
    // Newest outing first — the order the list shows them in and the order
    // the import dialog offers them, so "today's" is the first match.
    supabase
      .from("imu_session_groups")
      .select("id, name, day, created_at")
      .eq("user_id", userId)
      .order("day", { ascending: false })
      .order("created_at", { ascending: false }),
    // The tracks' names, for the card of a run that has one (2026-11-28).
    supabase.from("imu_tracks").select("id, name").eq("user_id", userId),
  ]);

  const bikeById = new Map((bikes ?? []).map((bike) => [bike.id, bike]));
  const trackNameById = new Map(
    (tracks ?? []).map((track) => [track.id, track.name]),
  );
  type SessionRow = NonNullable<typeof sessions>[number];

  // Sessions under their group, in the groups' order; the rest — imported
  // before groups existed, or deliberately left out — fold under "No group"
  // at the end. With no groups at all the list is flat, as it always was: a
  // lone "No group" header over everything would be a label for nothing.
  const groupIds = new Set((groups ?? []).map((g) => g.id));
  const byGroup = new Map<string, SessionRow[]>();
  const ungrouped: SessionRow[] = [];
  for (const session of sessions ?? []) {
    if (session.group_id && groupIds.has(session.group_id)) {
      const list = byGroup.get(session.group_id) ?? [];
      list.push(session);
      byGroup.set(session.group_id, list);
    } else {
      ungrouped.push(session);
    }
  }

  /** The route for a card's thumbnail (2026-10-26): the stored outline
   * (up to 600 points) thinned to about a hundred — plenty at 156px, and
   * a sixth of what every card would otherwise carry to the browser. */
  function thumbOutline(trackIndex: unknown): [number, number][] | null {
    if (!isTrackIndex(trackIndex)) return null;
    const o = trackIndex.outline;
    const step = Math.max(1, Math.ceil(o.length / THUMB_POINTS));
    const out = o.filter((_, i) => i % step === 0);
    if (out[out.length - 1] !== o[o.length - 1]) out.push(o[o.length - 1]);
    return out;
  }

  function SessionCard({ session }: { session: SessionRow }) {
    const outline = thumbOutline(session.track_index);
    const sides = storedSuspensionSides(session.suspension_sides);
    const bike = session.bike_id ? bikeById.get(session.bike_id) : undefined;
    const trackName = session.track_id
      ? trackNameById.get(session.track_id)
      : undefined;
    // A session ridden on a motorbike (engine filter on) draws the dirt
    // bike, whatever its bike's type (2026-11-09).
    const BikeGlyph = !bike
      ? undefined
      : session.engine_filter
        ? MotorbikeIcon
        : (BIKE_TYPE_ICON[bike.type as BikeType] ?? BIKE_ICON_FALLBACK);
    return (
      <div
        className={cn(
          "relative flex min-h-[160px] gap-5 rounded-lg bg-card p-5",
          DARK_CARD_HAIRLINE,
          CLICKABLE_CARD_HOVER,
        )}
      >
        <Link
          href={`/pro/sessoes/${session.id}`}
          className="absolute inset-0 rounded-lg outline-none"
          aria-label={session.name}
        />
        {/* The words, with the trash can in their top-right corner — the
            thumbnail takes the card's. */}
        {/* `pointer-events-none` on the words and the thumbnail: both are
            positioned, so they stacked above the covering link and a click
            on them opened nothing (2026-10-26). The trash can takes the
            pointer back. */}
        <div className="pointer-events-none relative flex min-w-0 flex-1 flex-col">
          {/* The name first, then its provenance (by request,
              2026-10-27). */}
          <p className="pr-8 font-display text-xl leading-tight font-bold">
            {session.name}
          </p>
          {/* One line of provenance (by request, 2026-10-27): the bike,
              the rider and the day in the ink, the file's rate and count
              stepping back. Who rode it sits beside what carried the
              sensor — the list is where sessions are told apart. */}
          <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm text-muted-foreground">
            {BikeGlyph && (
              <BikeGlyph
                className="mr-0.5 h-5 w-7 shrink-0 text-foreground"
                aria-hidden
              />
            )}
            <span className="text-foreground">
              {bike?.name ?? t.sessions.list.noBike}
            </span>
            {session.rider_name && (
              <>
                <span>·</span>
                <span className="text-foreground">{session.rider_name}</span>
              </>
            )}
            <span>·</span>
            <span className="text-foreground">
              {formatDate(session.created_at, locale)}
            </span>
            {/* The run's track, when it has one (by request, 2026-11-28):
                the one the session page settled on, with its flag. */}
            {trackName && (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-1 text-foreground">
                  <FinishFlag className="size-3.5 shrink-0" />
                  {trackName}
                </span>
              </>
            )}
            {/* The file's rate and count: Dev info (2026-11-23). */}
            <AdminOnly>
              <span>
                · {Math.round(session.sample_rate_hz)} Hz ·{" "}
                <span className="tabular-nums">
                  {proNumber(session.sample_count, locale)}
                </span>{" "}
                {t.common.units.samples}
              </span>
            </AdminOnly>
          </p>
          {/* The duration to the thousandth with the header's stopwatch (by
              request, 2026-10-24) — trimmed to a track's lines, the run's
              time, read off the lines as the session page reads it. In the
              ink and bold; on the left, since the thumbnail took the card's
              right-hand side (2026-10-26), and at the card's foot, level
              with the thumbnail's (2026-10-27). */}
          <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 pt-3">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground tabular-nums">
              <StatStopwatchIcon className="size-4" />
              {formatDurationMillis(
                session.trim_by_track &&
                  session.trim_start_ms != null &&
                  session.trim_end_ms != null
                  ? session.trim_end_ms - session.trim_start_ms
                  : session.duration_ms,
              )}
            </p>
            {/* The ends with suspension readings (by request, 2026-12-26), in
              the Suspensão tab's colours. */}
            {sides.length > 0 && (
              <ul className="flex flex-wrap gap-1.5">
                {sides.map((side) => (
                  <li
                    key={side}
                    className="flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-[13px] font-medium"
                  >
                    <span
                      aria-hidden
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: SIDE_COLOR[side] }}
                    />
                    {t.suspension.sides[side]}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {/* Above the covering link, so the trash can is clickable. */}
          <div className="pointer-events-auto absolute -top-2 -right-2 z-10 group-data-[selecting]/select:hidden">
            <ImuSessionDeleteButton
              sessionId={session.id}
              name={session.name}
            />
          </div>
        </div>
        {/* The route, as the Snapshots' list shows theirs (by request,
            2026-10-26), at half the card's padding from its top, foot and right
            edge (2026-10-27). From `sm`: a phone's card has no room beside the
            words. Not without GPS. */}
        {/* While selecting, a click on the card joins or leaves the
            selection instead of opening it (2026-12-15). */}
        <SessionSelectOverlay sessionId={session.id} name={session.name} />
        {outline && (
          <ImuSessionThumb
            outline={outline}
            className="pointer-events-none -my-2.5 -mr-2.5 hidden h-[140px] w-[207px] shrink-0 self-center sm:block"
          />
        )}
      </div>
    );
  }

  const hasGroups = (groups ?? []).length > 0;
  const groupOptions = (groups ?? []).map(({ id, name, day }) => ({
    id,
    name,
    day,
  }));
  // The list's order, for "select all": the groups' sessions, then the rest.
  const listedIds = hasGroups
    ? [
        ...(groups ?? []).flatMap((g) =>
          (byGroup.get(g.id) ?? []).map((s) => s.id),
        ),
        ...ungrouped.map((s) => s.id),
      ]
    : ungrouped.map((s) => s.id);

  return (
    // 15px of side margin on a phone, the same exception the session page
    // makes: the two are one screen to whoever is using the lab, and a list
    // that stepped in 5px from the page it opens would read as a seam.
    <SessionSelectionProvider allIds={listedIds} groups={groupOptions}>
      <div className="-mx-5 px-[15px] pt-4 sm:mx-0 sm:px-0 sm:pt-8">
        {/* The lab's dot grid on the page background, for as long as this
          page is mounted. Renders nothing of its own. */}
        <div className="flex items-center justify-between gap-3">
          <div>
            {/* "Sessions" and not "IMU sessions": the lockup above it already
              says which lab this is, and the page was naming itself twice. */}
            <h1 className="font-display text-[32px] leading-tight font-bold">
              {t.sessions.list.title}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t.sessions.list.subtitle}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {(sessions ?? []).length > 0 && <SessionSelectToggle />}
            <ImuSessionImport
              userId={userId}
              bikes={(bikes ?? []).map(({ id, name }) => ({ id, name }))}
              groups={groupOptions}
              riderDefault={riderDefault}
              riders={riderNames(sessions ?? [])}
            />
          </div>
        </div>

        <div
          className={cn(
            "mt-6 pb-10 group-data-[selecting]/select:pb-36",
            hasGroups ? "space-y-6" : "space-y-[22px]",
          )}
        >
          {(sessions ?? []).length === 0 && !hasGroups && (
            <p className="rounded-xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">
              {t.sessions.list.empty}
            </p>
          )}

          {hasGroups
            ? (groups ?? []).map((group, gi) => {
                const list = byGroup.get(group.id) ?? [];
                return (
                  <ImuSessionGroupSection
                    key={group.id}
                    storageKey={group.id}
                    title={group.name}
                    day={formatGroupDay(group.day, locale)}
                    sessionIds={list.map((s) => s.id)}
                    group={{ id: group.id, name: group.name }}
                    defaultOpen={gi === 0}
                  >
                    {list.map((session) => (
                      <SessionCard key={session.id} session={session} />
                    ))}
                  </ImuSessionGroupSection>
                );
              })
            : ungrouped.map((session) => (
                <SessionCard key={session.id} session={session} />
              ))}

          {hasGroups && ungrouped.length > 0 && (
            <ImuSessionGroupSection
              storageKey="ungrouped"
              title={t.sessions.list.ungrouped}
              sessionIds={ungrouped.map((s) => s.id)}
            >
              {ungrouped.map((session) => (
                <SessionCard key={session.id} session={session} />
              ))}
            </ImuSessionGroupSection>
          )}
        </div>
      </div>
    </SessionSelectionProvider>
  );
}

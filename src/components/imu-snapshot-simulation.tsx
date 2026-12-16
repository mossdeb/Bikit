"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Check, ChevronDown, Pause, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Locale } from "@/lib/i18n";
import { proNumber } from "@/lib/i18n/pro";
import { useProDict, useProLocale } from "@/components/pro-locale";
import { DARK_CARD_HAIRLINE } from "@/lib/card-styles";
import { formatRunTime } from "@/lib/imu/timed-track";
import { smoothPolyline } from "@/lib/imu/track-spline";
import { topoContours } from "@/lib/topo-contours";
import type {
  SnapshotKind,
  SnapshotPassFlight,
  SnapshotPassTrace,
} from "@/lib/imu/snapshot";
import { ImuSnapshotJumpProfile } from "@/components/imu-snapshot-jump-profile";
import { StatStopwatchIcon } from "@/components/imu-stat-icons";
import {
  flightPositionAt,
  flightShape,
  gapToReferenceAt,
  isSimulationLayout,
  layoutTrace,
  layoutWidensTrail,
  SIMULATION_LAYOUTS,
  widenedStretch,
  type WidenedStretch,
  traceSampleAt,
  type SimulationLayout,
  traceValueAt,
} from "@/lib/imu/snapshot-simulation";
import { AdminOnly } from "@/components/admin-ui";
import type { GpsChannels } from "@/lib/imu/format";
import { FinishFlag } from "@/components/imu-session-track";
import { lookupPlaceName, readCachedPlace } from "@/lib/imu/place-name";
import { SimulationJump3D } from "@/components/imu-simulation-jump-3d";
import { SimulationMap3D } from "@/components/imu-simulation-3d";

/**
 * The comparison's simulation (by request, 2026-10-28, from sketches):
 * under the passes, every one of them replayed through the stretch from
 * the entry gate on one clock — a dot each on the trail, a slider and a
 * play button to move the clock, and under the map how far each is ahead
 * of or behind the reference as they go (src/lib/imu/snapshot-simulation).
 * The list on the left follows one pass: its gap, speed and G at the
 * cursor.
 *
 * Drawn from the files the comparison has already read; nothing is
 * fetched. The plate is plain SVG like the route plates, light in a light
 * page, fitted to the passes.
 */

export interface SimulationPass {
  key: string;
  name: string;
  /** Who rode it, null when the session does not say. */
  rider: string | null;
  /** …and on which bike, null when the session does not say. */
  bike: string | null;
  /** Ridden on a motorbike (engine filter on): the jump's side view draws
   * the dirt bike for it (2026-11-09). */
  motorbike?: boolean;
  isReference: boolean;
  trace: SnapshotPassTrace;
  /** Its first flight, for a jump's side view. */
  flight?: SnapshotPassFlight | null;
}

/** The passes' colours (by request, 2026-10-28, the lab's palette for
 * lines and charts), ordered so neighbours differ most: the orange and the
 * yellow, a pair hard to tell apart, are never side by side, and the two
 * violets are apart. The reference is the brand's mint. The list holds
 * every pass, the first few ticked, any of the rest a tick away
 * (2026-11-24): each ticked one gets a colour no other ticked one has —
 * past the lab's five, four more, then round again. */
const SERIES = [
  "text-[#5911F5]",
  "text-[#E02D5A]",
  "text-[#F5AC58]",
  "text-[#4902BD]",
  "text-[#F0DC6C]",
  "text-[#2EC4B6]",
  "text-[#FF6FB5]",
  "text-[#3A86FF]",
  "text-[#B8BCC6]",
];
/** The passes ticked when the simulation opens, beside the reference. */
const TICKED_AT_FIRST = 2;
const REFERENCE_INK = "text-primary";

/** A gap under this is the gates' own scatter (SNAPSHOT_TIE_MS). */
const TIE_MS = 200;
const MAP_PAD = 40;
/** Half a gate's mark across the trail, px — a tick, not its real width. */
const GATE_TICK_PX = 12;
/** Pills under the map at most, the followed pass's among them; the rest
 * wait behind a "…". */
const READOUT_PILLS = 3;
/** A jump's clock starts this long before the first take-off — about what
 * the drawn run-in takes to ride — and ends this long after the last
 * landing, ms. */
const JUMP_LEAD_MS = 300;
/** A jump's playback speed, a share of real time. */
const JUMP_PLAY_RATE = 0.5;
const JUMP_TAIL_MS = 500;
/** The passes' lines fade in over this many pieces, from this opacity at
 * the entry to full at the dot. */
const FADE_PIECES = 24;
/** The corners' map in 3D (2026-11-23); false brings the 2D map back. */
const MAP_3D: boolean = true;
/** The jumps in 3D (2026-11-23); false brings the side view back. */
const JUMP_3D: boolean = true;
const FADE_FROM = 0.05;
/** The plate's grey made solid — bg-muted/60 over the card. */
const PLATE_GREY = "color-mix(in srgb, var(--muted) 60%, var(--card))";
/** The trail drawn about this wide, m — a singletrack's tread — within
 * bounds in px, so a long stretch keeps a line and a short one no road. */
const TRAIL_WIDTH_M = 2.5;
const TRAIL_MIN_PX = 12;
const TRAIL_MAX_PX = 40;
/** The widened trail's edges are smoothed over this much of the line, m. */
const WIDEN_EDGE_SMOOTH_M = 6;
/** Room for the gap chart's scale inside the timeline's frame, px. */
const SCRUB_LABEL_PX = 44;
/** The ghosts' trail is this much wider than a trail. */
const GHOST_TRAIL_FACTOR = 1.5;
const R = 6_371_000;
const RAD = Math.PI / 180;

/** Where the viewer's chosen drawing is kept between visits — a
 * convenience of theirs, so a failed read is the default. */
const LAYOUT_STORAGE_KEY = "bikit.simulation.layout";

/** The drawings tried on 2026-11-05 stay behind a picker that is hidden
 * for now (by request: the simulation may need aligning again); true shows
 * it above the map with all of SIMULATION_LAYOUTS. */
const SHOW_LAYOUT_PICKER = false;
/** The two views the map offers, as buttons in its corner (by request,
 * 2026-11-05) — the first the default: the ghosts, by request. */
const MAP_VIEWS = [
  "ghost",
  "alignedTrail",
] as const satisfies readonly SimulationLayout[];

function readStoredLayout(): SimulationLayout {
  const offered = (l: unknown): l is SimulationLayout =>
    isSimulationLayout(l) &&
    (SHOW_LAYOUT_PICKER || (MAP_VIEWS as readonly string[]).includes(l));
  try {
    const stored = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    return offered(stored) ? stored : MAP_VIEWS[0];
  } catch {
    return MAP_VIEWS[0];
  }
}

/** "00:07.131", the header's stopwatch. */
const stopwatch = (ms: number) => formatRunTime(ms).padStart(9, "0");

const signedSeconds = (ms: number, locale: Locale) =>
  `${ms > 0 ? "+" : ms < 0 ? "−" : ""}${proNumber(Math.abs(ms) / 1000, locale, 3)} s`;

/** An element's width, kept as it changes. A callback ref, so it follows
 * the element when a component swaps the one it measures. */
function useBoxWidth<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!el) return;
    const read = () => setWidth(Math.round(el.getBoundingClientRect().width));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [setEl, width, el] as const;
}

export function ImuSnapshotSimulation({
  passes: passesAsRecorded,
  surroundings,
  notShown,
  kind,
  trackName = null,
  placeGps = null,
}: {
  /** The reference first, then the others in the list's order. */
  passes: SimulationPass[];
  /** The reference session's trail around the stretch, [lat, lon]. */
  surroundings: [number, number][];
  /** Passes on show but left out of the replay. */
  notShown: number;
  /** The Snapshot's kind: a jump is drawn from the side, not on a map. */
  kind: SnapshotKind;
  /** The reference's track, as the account names it. */
  trackName?: string | null;
  /** The reference session's GPS, named by OpenStreetMap as the session's
   * map names it. */
  placeGps?: GpsChannels | null;
}) {
  const t = useProDict();
  const locale = useProLocale();
  // Where it was ridden, in the 3D plate's corner (by request, 2026-11-24):
  // the track over the place, as the session's map shows them.
  const [placeName, setPlaceName] = useState<string | null>(() =>
    placeGps ? readCachedPlace(placeGps, locale) : null,
  );
  useEffect(() => {
    if (!placeGps) return;
    const ctrl = new AbortController();
    void lookupPlaceName(placeGps, locale, ctrl.signal).then((label) => {
      if (label) setPlaceName(label);
    });
    return () => ctrl.abort();
  }, [placeGps, locale]);
  const caption =
    trackName || placeName ? (
      <p className="flex flex-col items-end text-right font-display">
        {trackName && (
          // With the track's checkered flag before it (by request,
          // 2026-11-24), as the track's own marks carry it.
          <span className="flex max-w-full items-center gap-1.5 text-base leading-tight font-semibold">
            <FinishFlag className="size-3.5 shrink-0" />
            <span className="truncate">{trackName}</span>
          </span>
        )}
        {placeName && (
          <span
            className={cn(
              "block max-w-full truncate",
              trackName
                ? "text-xs font-medium text-muted-foreground"
                : "text-sm font-semibold",
            )}
          >
            {placeName}
          </span>
        )}
      </p>
    ) : null;
  const words = t.snapshots.simulation;
  const reference =
    passesAsRecorded.find((p) => p.isReference) ?? passesAsRecorded[0];
  // How the map lays the passes out (by request, 2026-11-05: the ways
  // tried on 2026-10-28, to compare). Corners only — a jump is drawn from
  // the side. The simulation only ever renders in the browser, once the
  // files are read, so the stored choice is read straight away.
  const [layout, setLayout] = useState<SimulationLayout>(readStoredLayout);
  // The corners' map in 3D for everyone (by request, 2026-11-23; Dev info
  // only before that). The 2D map stays in the code, one switch away.
  const view3d = MAP_3D;
  // The jumps in 3D for everyone (by request, 2026-11-23; Dev info only
  // the hour before). The side view stays in the code, one switch away.
  const jump3d = JUMP_3D;
  const chooseLayout = (next: SimulationLayout) => {
    setLayout(next);
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, next);
    } catch {
      // Not kept; the choice still holds for this visit.
    }
  };
  const drawn: SimulationLayout = kind === "jump" ? "gps" : layout;
  // Each pass as the drawing lays it (layoutTrace). Once per set of passes
  // and drawing, not per frame.
  const passes = useMemo(
    () =>
      passesAsRecorded.map((p) =>
        p === reference
          ? p
          : {
              ...p,
              trace: layoutTrace(
                drawn,
                p.trace,
                reference.trace,
                TRAIL_WIDTH_M / 2,
              ),
            },
      ),
    [passesAsRecorded, reference, drawn],
  );
  const others = passes.filter((p) => p !== reference);
  // The passes ticked in the list, each with its colour's place in SERIES
  // (by request, 2026-11-24): the list's first three rows to start with —
  // the reference and the two after it — and as many more as wanted. Afresh when the passes on show change (the page's filters).
  const firstTicked = () =>
    new Map(others.slice(0, TICKED_AT_FIRST).map((p, i) => [p.key, i]));
  const othersSig = others.map((p) => p.key).join("|");
  const [tickedSig, setTickedSig] = useState(othersSig);
  const [colourOf, setColourOf] =
    useState<ReadonlyMap<string, number>>(firstTicked);
  const [referenceOff, setReferenceOff] = useState(false);
  if (tickedSig !== othersSig) {
    setTickedSig(othersSig);
    setColourOf(firstTicked());
  }
  const inkOf = (p: SimulationPass) =>
    p === reference
      ? REFERENCE_INK
      : colourOf.has(p.key)
        ? SERIES[colourOf.get(p.key)!]
        : "text-muted-foreground";

  const totalMs = Math.max(...passes.map((p) => p.trace.durationMs));
  // The map's views, small in its corner, in 2D and in 3D alike.
  const viewButtonClass = (on: boolean) =>
    cn(
      "h-7 rounded-[8px] px-3 font-semibold transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
      on
        ? "bg-foreground text-background"
        : "text-muted-foreground hover:text-foreground",
    );
  const viewButtons = (
    <div
      role="radiogroup"
      aria-label={words.layout.views.label}
      className="flex h-9 items-center gap-0.5 rounded-[12px] bg-card p-1 text-sm"
    >
      {MAP_VIEWS.map((v) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={layout === v}
          onClick={() => chooseLayout(v)}
          className={viewButtonClass(layout === v)}
        >
          {words.layout.views[v]}
        </button>
      ))}
    </div>
  );
  // A jump's clock trimmed to the flights (by request, 2026-10-29): the
  // gates stand 20 m either side of the event, so the first two seconds
  // were the run-in, the dots waiting at the plate's edge. From a moment
  // before the first take-off to a moment after the last landing.
  const flown =
    kind === "jump" ? passes.flatMap((p) => (p.flight ? [p.flight] : [])) : [];
  // A jump's passes leave the lip together by default (by request,
  // 2026-11-06): the side view compares flights, not the race to the lip.
  // Each pass's clock is then shifted by how much later than the
  // reference it took off; the cursor stays the reference's clock. The
  // other way, every pass from the entry gate as it rode, a switch away.
  const [syncAt, setSyncAt] = useState<"takeoff" | "entry">("takeoff");
  const refTakeoff = reference.flight?.takeoffMs ?? null;
  const aligned = kind === "jump" && syncAt === "takeoff" && refTakeoff != null;
  const shiftOf = (p: SimulationPass) =>
    aligned && p.flight ? p.flight.takeoffMs - refTakeoff! : 0;
  /** A pass's own time at the cursor. */
  const localMs = (p: SimulationPass, at: number) => at + shiftOf(p);
  const windowFor = (mode: "takeoff" | "entry"): [number, number] => {
    if (!flown.length) return [0, totalMs];
    if (mode === "takeoff" && refTakeoff != null) {
      const longest = Math.max(...flown.map((f) => f.airtimeMs));
      return [
        Math.max(0, refTakeoff - JUMP_LEAD_MS),
        Math.min(totalMs, refTakeoff + longest + JUMP_TAIL_MS),
      ];
    }
    return [
      Math.max(0, Math.min(...flown.map((f) => f.takeoffMs)) - JUMP_LEAD_MS),
      Math.min(
        totalMs,
        Math.max(...flown.map((f) => f.takeoffMs + f.airtimeMs)) + JUMP_TAIL_MS,
      ),
    ];
  };
  const [clipFrom, clipTo] = windowFor(aligned ? "takeoff" : "entry");
  const [cursorMs, setCursorMs] = useState(clipFrom);
  const [playing, setPlaying] = useState(false);
  const [followKey, setFollowKey] = useState<string | null>(null);
  // The passes taken off the map and the chart by their box in the list
  // (by request, 2026-10-28). The list keeps them all.
  const hidden = useMemo<ReadonlySet<string>>(
    () =>
      new Set(
        passes
          .filter((p) => (p === reference ? referenceOff : !colourOf.has(p.key)))
          .map((p) => p.key),
      ),
    [passes, reference, referenceOff, colourOf],
  );
  const toggleShown = (key: string) => {
    if (key === reference.key) {
      setReferenceOff((off) => !off);
      return;
    }
    setColourOf((prev) => {
      const next = new Map(prev);
      if (next.has(key)) next.delete(key);
      else {
        // The first colour no ticked pass has; all taken, round again.
        const used = new Set(next.values());
        const free = SERIES.findIndex((_, i) => !used.has(i));
        next.set(key, free >= 0 ? free : next.size % SERIES.length);
      }
      return next;
    });
  };
  const followed =
    passes.find((p) => p.key === followKey) ?? others[0] ?? reference;
  // The trail opened out to hold the lines on the map (2026-11-05), from
  // the passes on show — read whole, so it does not move as they play.
  const widened = useMemo(
    () =>
      kind !== "jump" && layoutWidensTrail(layout)
        ? widenedStretch(
            // Along the whole trail drawn, not only the stretch (by
            // request, 2026-11-05): one shape, so it joins the trail
            // either side of the gates without a seam. Outside the gates
            // no line asks for more, and it is a trail's width again.
            surroundings.length >= 2
              ? (() => {
                  const line = smoothPolyline(surroundings);
                  return {
                    latDeg: line.map((p) => p[0]),
                    lonDeg: line.map((p) => p[1]),
                  };
                })()
              : reference.trace,
            passes.filter((p) => !hidden.has(p.key)).map((p) => p.trace),
          )
        : null,
    [kind, layout, passes, reference, hidden, surroundings],
  );

  // A jump plays slower than real time (by request, 2026-11-06): its
  // flight is a third of a second; corners stay at real time.
  const playRate = kind === "jump" ? JUMP_PLAY_RATE : 1;
  // Real time, from where the cursor stands — from the start again when
  // it stands at the end.
  const cursorRef = useRef(cursorMs);
  useEffect(() => {
    cursorRef.current = cursorMs;
  }, [cursorMs]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const next = Math.min(
        clipTo,
        cursorRef.current + (now - last) * playRate,
      );
      last = now;
      cursorRef.current = next;
      setCursorMs(next);
      if (next >= clipTo) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, clipTo, playRate]);

  const gapOf = (p: SimulationPass) =>
    p === reference ? 0 : gapToReferenceAt(p.trace, reference.trace, cursorMs);
  // The readout's passes: the followed one, then the others — only those
  // on the map; a pass taken off by its box loses its pill too.
  const readoutPasses = [
    followed,
    ...passes.filter((p) => p !== followed),
  ].filter((p) => !hidden.has(p.key));
  // Under the map on the card for a corner (by request, 2026-11-05), so
  // the pills are grey there; on a jump's plate they stay white.
  const pillBg = "bg-muted";
  const readoutPill = (p: SimulationPass) => {
    const gap = gapOf(p);
    const at = localMs(p, cursorMs);
    const speed = speedAt(p.trace, at);
    return (
      <div
        key={p.key}
        aria-label={`${words.atCursor}: ${p.name}`}
        className={cn(
          "flex h-9 items-center divide-x divide-border rounded-[12px] pr-1 pl-3 text-sm whitespace-nowrap tabular-nums",
          pillBg,
        )}
      >
        <span className="flex items-center gap-2 pr-3">
          <span
            aria-hidden
            className={cn(
              "size-2.5 shrink-0 rounded-full bg-current",
              inkOf(p),
            )}
          />
          {/* Lined up at the lip, a gap since the entry gate would say
              nothing of the flight: the colour alone names the pass. */}
          {(p === reference || !aligned) && (
            <span className="font-semibold">
              {p === reference
                ? words.reference
                : gap == null
                  ? "—"
                  : signedSeconds(gap, locale)}
            </span>
          )}
        </span>
        <span className="px-3">
          <span className="font-semibold">
            {speed == null ? "—" : proNumber(speed, locale, 1)}
          </span>{" "}
          <span className="text-muted-foreground">{words.speed}</span>
        </span>
        <span className="px-3">
          <span className="font-semibold">
            {proNumber(traceValueAt(p.trace, p.trace.gForce, at), locale, 1)}
          </span>{" "}
          <span className="text-muted-foreground">G</span>
        </span>
        {/* A jump's flight beside what is read at the cursor (by request,
            2026-11-06), and read at it too: nothing before the lip, then
            the time in the air, the ground covered and the height over the
            lip as the bar moves — where the bike stands on its arc — and
            the whole flight once landed, the height its apex again. */}
        {kind === "jump" &&
          p.flight &&
          (() => {
            const f = flightShape(p.flight.airtimeMs, p.flight.takeoffKmh);
            const num = (v: number, d = 1) => proNumber(v, locale, d);
            const tS = Math.max(0, (at - p.flight.takeoffMs) / 1000);
            const landed = !f || tS >= f.airtimeS;
            const pos = f && !landed ? flightPositionAt(f, tS) : null;
            const airS = landed ? p.flight.airtimeMs / 1000 : tS;
            return (
              <>
                <span className="px-3">
                  <span className="text-muted-foreground">
                    {words.jump.airtime}
                  </span>{" "}
                  <span className="font-semibold">{num(airS, 2)} s</span>
                </span>
                {f && (
                  <>
                    <span className="px-3">
                      <span className="text-muted-foreground">
                        {words.jump.distance}
                      </span>{" "}
                      <span className="font-semibold">
                        ≈ {num(pos ? Math.max(0, pos.x) : f.distanceM)} m
                      </span>
                    </span>
                    {/* No height here (by request, 2026-11-06): it reads
                        ≈ 0.1 m through nearly every jump; the list and the
                        side view keep it. */}
                  </>
                )}
              </>
            );
          })()}
      </div>
    );
  };

  const readout = (
    // The passes at the cursor, in white pills in the plate's
    // corner (by request, 2026-10-28/29): the followed one first,
    // then the others on the map up to
    // READOUT_PILLS in all; the rest behind a "…" that opens beside
    // it on hover, on its own row of the wrap.
    <div className="flex flex-wrap items-end gap-2">
      {readoutPasses.slice(0, READOUT_PILLS).map((p) => readoutPill(p))}
      {readoutPasses.length > READOUT_PILLS && (
        <div
          tabIndex={0}
          aria-label={words.morePasses(readoutPasses.length - READOUT_PILLS)}
          className="group relative rounded-[12px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <div
            className={cn(
              "flex h-9 items-center rounded-[12px] px-3 text-sm font-semibold",
              pillBg,
            )}
          >
            …
          </div>
          {/* Opening up and leftwards from the "…" (2026-11-23): to its
              right it ran past the plate — the jumps' pills are wider —
              and, hidden or not, scrolled the dialog sideways. */}
          <div className="invisible absolute right-0 bottom-full flex flex-col items-end gap-2 pb-2 opacity-0 transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100">
            {readoutPasses.slice(READOUT_PILLS).map((p) => readoutPill(p))}
          </div>
        </div>
      )}
    </div>
  );

  // The time at the cursor on the plate, large (by request, 2026-11-05),
  // as the session page shows its duration — on a corner's map and on a
  // jump's side view alike.
  const clock = (
    <p
      className="flex items-center gap-2 font-display text-3xl leading-none font-semibold tabular-nums"
      aria-label={`${words.timeline} ${stopwatch(cursorMs)}`}
    >
      <StatStopwatchIcon className="size-7 text-foreground [&_path]:[stroke-width:1.4]" />
      <span aria-hidden="true">{stopwatch(cursorMs)}</span>
    </p>
  );

  // The jumps' switch between the two clocks, in the plate's corner.
  const syncSwitch = (
    <div
      role="radiogroup"
      aria-label={words.sync.label}
      className="flex h-9 items-center gap-0.5 rounded-[12px] bg-card p-1 text-sm"
    >
      {(["takeoff", "entry"] as const).map((mode) => (
        <button
          key={mode}
          type="button"
          role="radio"
          aria-checked={syncAt === mode}
          onClick={() => {
            if (mode === syncAt) return;
            setSyncAt(mode);
            setPlaying(false);
            const [from] = windowFor(mode);
            cursorRef.current = from;
            setCursorMs(from);
          }}
          className={cn(
            "h-7 rounded-[8px] px-3 font-semibold transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            syncAt === mode
              ? "bg-foreground text-background"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {words.sync[mode]}
        </button>
      ))}
    </div>
  );
  return (
    <section
      aria-labelledby="snapshot-simulation-title"
      className={cn(
        "grid gap-8 rounded-lg bg-card px-5 py-6 sm:p-8 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]",
        DARK_CARD_HAIRLINE,
      )}
    >
      <div className="min-w-0">
        <h2
          id="snapshot-simulation-title"
          className="font-display text-2xl leading-7 font-bold tracking-[-0.4px]"
        >
          {words.title}
        </h2>
        <p className="mt-3 text-sm text-muted-foreground">{words.intro}</p>

        {/* Every pass on show, scrolled past a few (2026-11-24). */}
        <ul className="mt-7 max-h-[640px] space-y-1 overflow-y-auto overscroll-contain">
          {passes.map((p) => {
            const diff = p.trace.durationMs - reference.trace.durationMs;
            const tone =
              p === reference
                ? null
                : Math.abs(diff) <= TIE_MS
                  ? "tie"
                  : diff < 0
                    ? "better"
                    : "worse";
            return (
              <li
                key={p.key}
                className={cn(
                  "flex items-start gap-1 rounded-[12px] transition-colors hover:bg-muted/60",
                  p === followed && "bg-muted",
                )}
              >
                {/* The pass's colour as its box: filled while it is on
                    the map, an outline when taken off. */}
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={!hidden.has(p.key)}
                  aria-label={words.showOnMap(p.name)}
                  onClick={() => toggleShown(p.key)}
                  className={cn(
                    "mt-3 ml-3 flex size-4 shrink-0 items-center justify-center rounded-[4px] border-[1.5px] border-current",
                    inkOf(p),
                    !hidden.has(p.key) && "bg-current",
                  )}
                >
                  {!hidden.has(p.key) && (
                    <Check
                      className="size-3 text-card"
                      strokeWidth={3}
                      aria-hidden
                    />
                  )}
                </button>
                <button
                  type="button"
                  aria-pressed={p === followed}
                  aria-label={words.select(p.name)}
                  onClick={() => {
                    // Following a pass not on the map ticks it too
                    // (2026-11-24): there would be nothing to follow.
                    if (hidden.has(p.key)) toggleShown(p.key);
                    setFollowKey(p.key);
                  }}
                  className={cn(
                    // Wraps so a jump's figures take a line of their own,
                    // the whole width (2026-11-06).
                    "flex min-w-0 flex-1 flex-wrap items-start gap-x-3 pt-3 pb-7 pr-3 pl-2 text-left",
                    hidden.has(p.key) && "opacity-50",
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{p.name}</span>
                    {(p.rider || p.bike) && (
                      // As the passes' own lines say it: "Rider · Bike".
                      <span className="block truncate text-sm text-muted-foreground">
                        {[p.rider, p.bike].filter(Boolean).join(" · ")}
                      </span>
                    )}
                    {!(kind === "jump" && p.flight) && (
                      <span className="mt-0.5 block text-xl font-semibold tabular-nums">
                        {stopwatch(p.trace.durationMs)}
                      </span>
                    )}
                  </span>
                  {tone == null ? (
                    <span className="mt-1 rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
                      {words.reference}
                    </span>
                  ) : (
                    <span className="mt-1 flex flex-col items-end gap-0.5">
                      <GapPill
                        tone={tone}
                        title={tone === "tie" ? words.tie : undefined}
                      >
                        {tone === "tie" ? "≈" : signedSeconds(diff, locale)}
                      </GapPill>
                      <span className="text-[11px] text-muted-foreground">
                        {words.vsReference}
                      </span>
                    </span>
                  )}
                  {/* A jump's flight under its time (by request,
                      2026-11-06): the airtime, measured, and the
                      distance it makes — the two that tell one pass's
                      jump from another, given weight beside the time.
                      The height, ≈ 0.1 m on nearly every jump, stays
                      in the side view. */}
                  {kind === "jump" &&
                    p.flight &&
                    (() => {
                      const shape = flightShape(
                        p.flight.airtimeMs,
                        p.flight.takeoffKmh,
                      );
                      const num = (v: number, d = 1) => proNumber(v, locale, d);
                      return (
                        <span className="mt-2 grid basis-full grid-cols-[1.4fr_1fr_1fr_1fr] gap-1.5 whitespace-nowrap tabular-nums">
                          {/* The time between the gates first, as one of
                              the three (by request, 2026-11-06). */}
                          <span className="block rounded-[10px] px-2 py-1 text-center ring-1 ring-foreground/10">
                            <span className="block text-xs text-muted-foreground">
                              {words.timelineAxis}
                            </span>
                            <span className="block text-sm font-semibold">
                              {stopwatch(p.trace.durationMs)}
                            </span>
                          </span>
                          <span className="block rounded-[10px] px-2 py-1 text-center ring-1 ring-foreground/10">
                            <span className="block text-xs text-muted-foreground">
                              {words.jump.airtime}
                            </span>
                            <span className="block text-sm font-semibold">
                              {num(p.flight.airtimeMs / 1000, 2)} s
                            </span>
                          </span>
                          {shape && (
                            <span className="block rounded-[10px] px-2 py-1 text-center ring-1 ring-foreground/10">
                              <span className="block text-xs text-muted-foreground">
                                {words.jump.distance}
                              </span>
                              <span className="block text-sm font-semibold">
                                ≈ {num(shape.distanceM)} m
                              </span>
                            </span>
                          )}
                          {shape && (
                            <span className="block rounded-[10px] px-2 py-1 text-center ring-1 ring-foreground/10">
                              <span className="block text-xs text-muted-foreground">
                                {words.jump.height}
                              </span>
                              <span className="block text-sm font-semibold">
                                ≈ {num(shape.apexM)} m
                              </span>
                            </span>
                          )}
                        </span>
                      );
                    })()}
                </button>
              </li>
            );
          })}
        </ul>
        {/* The passes left out of the replay: Dev info (2026-11-23). */}
        {notShown > 0 && (
          <AdminOnly>
            <p className="mt-3 px-3 text-xs text-muted-foreground">
              {words.notShown(notShown)}
            </p>
          </AdminOnly>
        )}
      </div>

      <div className="min-w-0">
        {kind === "jump" && jump3d ? (
          <SimulationJump3D
            passes={passes.filter((p) => !hidden.has(p.key))}
            framed={passes}
            reference={reference}
            followed={followed}
            inkOf={inkOf}
            cursorMs={cursorMs}
            timeOf={(p) => localMs(p, cursorMs)}
            readout={clock}
            corner={syncSwitch}
            topLabel={words.layout.front}
            caption={caption}
            namesLabel={words.layout.labels}
          />
        ) : kind === "jump" ? (
          <ImuSnapshotJumpProfile
            passes={passes.filter((p) => !hidden.has(p.key))}
            framed={passes}
            reference={reference}
            followed={followed}
            inkOf={inkOf}
            cursorMs={cursorMs}
            timeOf={(p) => localMs(p, cursorMs)}
            readout={clock}
            words={words.jump}
            locale={locale}
            corner={syncSwitch}
          />
        ) : (
          <>
            {SHOW_LAYOUT_PICKER && (
              <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <label className="relative inline-flex h-10 max-w-full items-center rounded-full bg-muted pl-4 text-sm focus-within:ring-3 focus-within:ring-ring/50">
                  <span className="shrink-0 text-muted-foreground">
                    {words.layout.label}:
                  </span>
                  <select
                    value={layout}
                    onChange={(e) => {
                      if (isSimulationLayout(e.target.value))
                        chooseLayout(e.target.value);
                    }}
                    className="h-full max-w-64 min-w-0 cursor-pointer appearance-none truncate bg-transparent pr-10 pl-1 font-semibold text-foreground outline-none [field-sizing:content]"
                  >
                    {SIMULATION_LAYOUTS.map((l) => (
                      <option key={l} value={l}>
                        {words.layout.names[l]}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2"
                    aria-hidden
                  />
                </label>
                <p className="min-w-0 flex-1 basis-64 text-xs text-muted-foreground">
                  {words.layout.hints[layout]}
                </p>
              </div>
            )}
            {view3d ? (
              <SimulationMap3D
                passes={passes
                  .filter((p) => !hidden.has(p.key))
                  .map((p) => ({
                    key: p.key,
                    trace: p.trace,
                    ink: inkOf(p),
                    name: p.name,
                    rider: p.rider,
                  }))}
                reference={{
                  key: reference.key,
                  trace: reference.trace,
                  ink: inkOf(reference),
                }}
                followedKey={followed.key}
                lines={layout !== "ghost"}
                surroundings={surroundings}
                cursorMs={cursorMs}
                // Taller than the 2D plate (by request, 2026-11-23): the
                // hills want room above the trail; a little taller again
                // on 2026-11-24.
                height={640}
                clock={clock}
                views={viewButtons}
                topLabel={words.layout.top}
                caption={caption}
                namesLabel={words.layout.labels}
              />
            ) : (
            <SimulationMap
              ghost={layout === "ghost"}
              widened={widened}
              passes={passes.filter((p) => !hidden.has(p.key))}
              framed={passes}
              reference={reference}
              followed={followed}
              inkOf={inkOf}
              surroundings={surroundings}
              cursorMs={cursorMs}
              clock={clock}
              views={viewButtons}
            />
            )}
            {/* The passes at the cursor, under the map (by request,
                2026-11-05). */}
            <div className="mt-3">{readout}</div>
          </>
        )}
        {kind === "jump" && (
          <>
            {/* The estimate note under the drawing, hidden by request
                (2026-11-06); the string stays in the dictionary. */}
            {/* The passes at the cursor, under the drawing as on a
                corner (2026-11-05). */}
            <div className="mt-3">{readout}</div>
          </>
        )}

        {(() => {
          const playButton = (
            <button
              type="button"
              onClick={() => {
                if (!playing && cursorMs >= clipTo) {
                  cursorRef.current = clipFrom;
                  setCursorMs(clipFrom);
                }
                setPlaying(!playing);
              }}
              aria-label={playing ? words.pause : words.play}
              className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-card transition-colors hover:bg-muted"
            >
              {playing ? (
                <Pause className="size-4 fill-current" aria-hidden />
              ) : (
                <Play
                  className="size-4 translate-x-px fill-current"
                  aria-hidden
                />
              )}
            </button>
          );
          const chart = (scrubber: boolean) => (
            <DeltaChart
              scrubber={scrubber}
              passes={others.filter((p) => !hidden.has(p.key))}
              reference={reference}
              inkOf={inkOf}
              totalMs={totalMs}
              // The jump's own window, as its side view (2026-11-06).
              fromMs={clipFrom}
              toMs={clipTo}
              cursorMs={cursorMs}
              onCursor={(ms) => {
                setPlaying(false);
                setCursorMs(Math.min(clipTo, Math.max(clipFrom, ms)));
              }}
              axisLabel={words.deltaAxis}
              description={words.deltaChart}
              timelineLabel={words.timeline}
              locale={locale}
            />
          );
          // Corners and jumps alike (2026-11-05).
          if (kind === "curve" || kind === "jump")
            // A corner's timeline is the gap chart itself (by request,
            // 2026-11-05, from a design): what has played shaded, the
            // cursor a bar to drag, the play button beside it and the
            // whole time after it.
            return (
              // The chart runs the card's whole height between its two
              // sides (2026-11-05, second design), the whole time set off
              // by a rule.
              <div className="mt-4 flex h-[106px] items-stretch rounded-[16px] border border-border">
                <div className="flex shrink-0 flex-col items-center justify-center gap-2 px-4 sm:px-6">
                  <span className="hidden text-base font-medium whitespace-nowrap sm:block">
                    {words.timelineAxis}
                  </span>
                  {playButton}
                </div>
                <div className="min-w-0 flex-1">{chart(true)}</div>
                <span className="hidden shrink-0 items-center border-l border-border px-6 text-base font-semibold tabular-nums sm:flex">
                  {stopwatch(clipTo)}
                </span>
              </div>
            );
          return (
            <>
              {/* The clock. */}
              <div className="mt-4 flex items-center gap-3 sm:gap-4">
                {playButton}
                <input
                  type="range"
                  min={clipFrom}
                  max={clipTo}
                  step={10}
                  value={cursorMs}
                  aria-label={words.timeline}
                  onChange={(e) => {
                    setPlaying(false);
                    setCursorMs(Number(e.target.value));
                  }}
                  // Drawn by hand, without the browser's outlined track (by
                  // request, 2026-10-28): a plain bar, ink up to the cursor, and no
                  // knob — the thumb is still there to drag, unseen.
                  className="h-1.5 min-w-0 flex-1 cursor-pointer appearance-none rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-transparent [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-transparent"
                  style={{
                    background: `linear-gradient(to right, var(--foreground) ${(100 * (cursorMs - clipFrom)) / Math.max(1, clipTo - clipFrom)}%, color-mix(in srgb, var(--foreground) 12%, transparent) 0)`,
                  }}
                />
                <span className="hidden w-[86px] shrink-0 text-right text-sm text-muted-foreground tabular-nums sm:block">
                  {stopwatch(clipTo)}
                </span>
              </div>

              {chart(false)}
            </>
          );
        })()}
      </div>
    </section>
  );
}

function speedAt(trace: SnapshotPassTrace, ms: number): number | null {
  const { k, f } = traceSampleAt(trace, ms);
  const a = trace.speedKmh[k];
  const b = trace.speedKmh[Math.min(k + 1, trace.speedKmh.length - 1)];
  if (a == null || b == null) return null;
  return a + f * (b - a);
}

function GapPill({
  tone,
  title,
  children,
}: {
  tone: "better" | "worse" | "tie";
  title?: string;
  children: React.ReactNode;
}) {
  // The passes' own pills (SnapshotPassLine's), so a gap reads the same
  // in the list above and here.
  return (
    <span
      title={title}
      className={cn(
        "rounded-full border border-foreground px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap tabular-nums",
        tone === "better" &&
          "bg-foreground text-primary dark:border-[#34373d] dark:bg-[#34373d]",
        tone === "worse" &&
          "bg-foreground text-[#FF5A39] dark:border-[#34373d] dark:bg-[#34373d]",
        tone === "tie" && "bg-transparent text-foreground",
      )}
    >
      {children}
    </span>
  );
}

function SimulationMap({
  clock,
  views,
  ghost,
  widened,
  passes,
  framed,
  reference,
  followed,
  inkOf,
  surroundings,
  cursorMs,
  readout,
}: {
  /** The time at the cursor, in the plate's bottom-left corner. */
  clock?: React.ReactNode;
  /** The view buttons, in the plate's top-left corner (2026-11-05). */
  views?: React.ReactNode;
  /** Ghosts: the others are dots on the reference's line, without lines
   * of their own, which would only lie on top of it. */
  ghost: boolean;
  /** The stretch's trail opened out to hold the lines, or null for the
   * trail as wide as a trail everywhere. */
  widened: WidenedStretch | null;
  passes: SimulationPass[];
  /** All the passes, shown or not, which the map is fitted to. */
  framed: SimulationPass[];
  reference: SimulationPass;
  followed: SimulationPass;
  inkOf: (p: SimulationPass) => string;
  surroundings: [number, number][];
  cursorMs: number;
  readout?: React.ReactNode;
}) {
  const [ref, W, boxEl] = useBoxWidth<HTMLDivElement>();
  // The pass under the mouse and where the mouse is, for its pill.
  const [hover, setHover] = useState<{
    key: string;
    x: number;
    y: number;
  } | null>(null);
  const readHover = (key: string, e: ReactPointerEvent<SVGPathElement>) => {
    const box = boxEl?.getBoundingClientRect();
    if (box) setHover({ key, x: e.clientX - box.left, y: e.clientY - box.top });
  };
  const hovered = hover && passes.find((p) => p.key === hover.key);
  const H = W < 500 ? 320 : 460;

  // Metres east and north of the reference's entry, fitted with one scale
  // on both axes, north up, on the passes — the trail around runs out of
  // the frame.
  const lat0 = reference.trace.latDeg[0];
  const lon0 = reference.trace.lonDeg[0];
  const cos = Math.cos(lat0 * RAD);
  const toXY = (lat: number, lon: number): [number, number] => [
    (lon - lon0) * RAD * R * cos,
    (lat - lat0) * RAD * R,
  ];
  // Framed on every pass, shown or not: the trail stays put while passes
  // go on and off, and with all of them off it is still drawn.
  const all = framed.flatMap((p) =>
    p.trace.latDeg.map((lat, k) => toXY(lat, p.trace.lonDeg[k])),
  );
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const scale =
    W > 0
      ? Math.min(
          (W - 2 * MAP_PAD) / Math.max(1, maxX - minX),
          (H - 2 * MAP_PAD) / Math.max(1, maxY - minY),
        )
      : 1;
  const offX = (W - (maxX - minX) * scale) / 2;
  const offY = (H - (maxY - minY) * scale) / 2;
  const place = (lat: number, lon: number): [number, number] => {
    const [x, y] = toXY(lat, lon);
    return [offX + (x - minX) * scale, H - (offY + (y - minY) * scale)];
  };
  const line = (pts: [number, number][]) =>
    pts.length
      ? `M${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" L")}`
      : "";
  const tracePoints = (trace: SnapshotPassTrace, upToMs = Infinity) => {
    const { k, f } = traceSampleAt(trace, upToMs);
    const pts: [number, number][] = [];
    for (let i = 0; i <= k; i++)
      pts.push(place(trace.latDeg[i], trace.lonDeg[i]));
    if (f > 0) pts.push(dotOf(trace, upToMs));
    return pts;
  };
  const traceLine = (trace: SnapshotPassTrace, upToMs = Infinity) =>
    line(tracePoints(trace, upToMs));
  // A pass's line fading in from where it entered to its dot (by request,
  // 2026-10-28): cut into pieces that share their ends, each a shade
  // stronger than the last. Flat ends, so the pieces meet without the
  // overlap a round cap would darken.
  const fadingLine = (trace: SnapshotPassTrace, upToMs: number) => {
    const pts = tracePoints(trace, upToMs);
    const n = Math.min(FADE_PIECES, pts.length - 1);
    return Array.from({ length: Math.max(0, n) }, (_, j) => {
      const from = Math.floor((j * (pts.length - 1)) / n);
      const to = Math.floor(((j + 1) * (pts.length - 1)) / n);
      return {
        d: line(pts.slice(from, to + 1)),
        opacity: FADE_FROM + ((1 - FADE_FROM) * (j + 1)) / n,
      };
    });
  };
  const dotOf = (trace: SnapshotPassTrace, ms: number): [number, number] =>
    place(
      traceValueAt(trace, trace.latDeg, ms),
      traceValueAt(trace, trace.lonDeg, ms),
    );
  // A gate's mark where the stretch drawn ends, square across its last
  // stretch of line (by request, 2026-10-28) — not at the gate's own
  // centre and heading, which a curve and the GPS left off the drawn line,
  // so the trail's flat end and the mark are one edge.
  const stretch = (() => {
    const t = reference.trace;
    return t.latDeg.map((lat, k) => place(lat, t.lonDeg[k]));
  })();
  const gateTick = (end: "entry" | "exit") => {
    const n = stretch.length;
    // Across the widened trail where it is wider: its own two edges there,
    // a little past each.
    if (widenedEdges) {
      const k = end === "entry" ? widenedEdges.entryK : widenedEdges.exitK;
      const [lx, ly] = widenedEdges.left[k];
      const [rx, ry] = widenedEdges.right[k];
      const len = Math.hypot(lx - rx, ly - ry) || 1;
      const ux = (lx - rx) / len;
      const uy = (ly - ry) / len;
      return {
        x1: rx - ux * 6,
        y1: ry - uy * 6,
        x2: lx + ux * 6,
        y2: ly + uy * 6,
      };
    }
    const at = end === "entry" ? stretch[0] : stretch[n - 1];
    // The nearest point a pixel or more away, along the line.
    let other = at;
    for (let k = 1; k < n; k++) {
      const p = end === "entry" ? stretch[k] : stretch[n - 1 - k];
      if (Math.hypot(p[0] - at[0], p[1] - at[1]) >= 1) {
        other = p;
        break;
      }
    }
    const len = Math.hypot(other[0] - at[0], other[1] - at[1]) || 1;
    const half = Math.max(GATE_TICK_PX, trailPx / 2 + 6);
    // Across the line: its direction turned a quarter.
    const dx = (-(other[1] - at[1]) / len) * half;
    const dy = ((other[0] - at[0]) / len) * half;
    return {
      x1: at[0] - dx,
      y1: at[1] - dy,
      x2: at[0] + dx,
      y2: at[1] + dy,
    };
  };

  // The trail as wide as a trail (by request, 2026-10-28): the passes'
  // lines read as places within it, not as roads of their own.
  // Ghosts ride a wider trail (by request, 2026-11-05): with one line on
  // it, the dots have room either side.
  const trailPx =
    Math.min(TRAIL_MAX_PX, Math.max(TRAIL_MIN_PX, TRAIL_WIDTH_M * scale)) *
    (ghost ? GHOST_TRAIL_FACTOR : 1);
  const trailPath = line(
    smoothPolyline(surroundings).map(([lat, lon]) => place(lat, lon)),
  );
  const stretchPath = traceLine(reference.trace);
  // The widened stretch as a shape: its left edge out, its right edge back.
  const widenedEdges = widened
    ? (() => {
        const half = trailPx / 2;
        const left: [number, number][] = [];
        const right: [number, number][] = [];
        widened.latDeg.forEach((lat, k) => {
          const [x, y] = place(lat, widened.lonDeg[k]);
          const wl = Math.max(half, widened.leftM[k] * scale);
          const wr = Math.max(half, widened.rightM[k] * scale);
          // North is up the screen: y grows down.
          left.push([x + widened.nx[k] * wl, y - widened.ny[k] * wl]);
          right.push([x - widened.nx[k] * wr, y + widened.ny[k] * wr]);
        });
        // Each edge smoothed along the line over WIDEN_EDGE_SMOOTH_M, its
        // ends kept on the gates: where the width changes faster than the
        // line bends, an offset edge folds into a notch (2026-11-05).
        const smoothEdge = (pts: [number, number][]) =>
          pts.map((pt, k): [number, number] => {
            const s = widened.alongM[k];
            const last = widened.alongM[pts.length - 1];
            const reach = Math.min(WIDEN_EDGE_SMOOTH_M / 2, s, last - s);
            let x = 0;
            let y = 0;
            let count = 0;
            for (let j = 0; j < pts.length; j++)
              if (Math.abs(widened.alongM[j] - s) <= reach) {
                x += pts[j][0];
                y += pts[j][1];
                count++;
              }
            return count > 0 ? [x / count, y / count] : pt;
          });
        // Where the gates stand on that line: the samples nearest the
        // reference's two ends.
        const nearest = (pt: [number, number]) => {
          let best = 0;
          let bestD = Infinity;
          widened.latDeg.forEach((lat, k) => {
            const [x, y] = place(lat, widened.lonDeg[k]);
            const d = Math.hypot(x - pt[0], y - pt[1]);
            if (d < bestD) {
              bestD = d;
              best = k;
            }
          });
          return best;
        };
        const entryK = nearest(stretch[0]);
        const exitK = Math.max(entryK, nearest(stretch[stretch.length - 1]));
        return {
          left: smoothEdge(left),
          right: smoothEdge(right),
          entryK,
          exitK,
        };
      })()
    : null;
  const shapeOf = (from: number, to: number) =>
    widenedEdges
      ? `${line([
          ...widenedEdges.left.slice(from, to + 1),
          ...widenedEdges.right.slice(from, to + 1).reverse(),
        ])} Z`
      : null;
  // The whole trail, and the stretch within it — the same two edges, so the
  // two greys meet on the gates without a seam.
  const widenedShape = widenedEdges
    ? shapeOf(0, widenedEdges.left.length - 1)
    : null;
  const widenedStretchShape = widenedEdges
    ? shapeOf(widenedEdges.entryK, widenedEdges.exitK)
    : null;
  // Cut once per size, not per frame of the replay.
  const contours = useMemo(() => topoContours(W, H), [W, H]);
  // The followed pass on top, when it is on the map at all.
  const order = [
    ...passes.filter((p) => p !== followed),
    ...passes.filter((p) => p === followed),
  ];

  return (
    <div
      ref={ref}
      className="relative w-full overflow-hidden rounded-[16px] bg-muted/60"
      style={{ height: H }}
    >
      {W > 0 && (
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          className="block"
          aria-hidden
        >
          {/* The plate: a topographic map's contour lines (by request,
              2026-10-28), made up — see topo-contours.ts. */}
          <g
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            className="text-foreground/[0.08]"
          >
            <path d={contours.lines} strokeWidth={1} />
            <path d={contours.index} strokeWidth={1.6} />
          </g>
          {/* The trail, in three layers (by request, 2026-10-28): a thin
              outline a shade darker than it, then the plate's own grey,
              solid, so the plate's lines stop at its edge instead of
              showing through, then the grey of the trail — fainter
              outside the stretch, so the ground compared stands out. In
              the dark the stretch is darker than the plate, not lighter (by
              request, 2026-10-28); the trail either side stays as it was. */}
          {(widenedShape ? [] : [trailPath, stretchPath]).map((d, i) => (
            <path
              key={`edge-${i}`}
              d={d}
              fill="none"
              stroke="currentColor"
              strokeWidth={trailPx + 2}
              strokeLinecap="butt"
              strokeLinejoin="round"
              className="text-foreground/[0.13]"
            />
          ))}
          {(widenedShape ? [] : [trailPath, stretchPath]).map((d, i) => (
            <path
              key={`ground-${i}`}
              d={d}
              fill="none"
              style={{ stroke: PLATE_GREY }}
              strokeWidth={trailPx}
              strokeLinecap="butt"
              strokeLinejoin="round"
            />
          ))}
          {/* Widened, the trail either side is drawn by its approaches
              alone: the plain trail under the stretch would show past the
              shape's edge wherever it strays from the reference's line. */}
          {!widenedShape && (
            <path
              d={trailPath}
              fill="none"
              stroke="currentColor"
              strokeWidth={trailPx}
              strokeLinecap="butt"
              strokeLinejoin="round"
              className="text-foreground/[0.04]"
            />
          )}
          {widenedShape ? (
            <>
              {/* The widened stretch, in the same three layers: its
                  outline, the plate's grey, the stretch's grey. */}
              <path
                d={widenedShape}
                style={{ fill: PLATE_GREY }}
                stroke="currentColor"
                strokeWidth={2}
                strokeLinejoin="round"
                className="text-foreground/[0.13]"
              />
              <path
                d={widenedShape}
                fill="currentColor"
                className="text-foreground/[0.04]"
              />
              {widenedStretchShape && (
                <path
                  d={widenedStretchShape}
                  fill="currentColor"
                  className="text-foreground/[0.07] dark:text-black/35"
                />
              )}
            </>
          ) : (
            <path
              d={stretchPath}
              fill="none"
              stroke="currentColor"
              strokeWidth={trailPx}
              strokeLinecap="butt"
              strokeLinejoin="round"
              className="text-foreground/[0.07] dark:text-black/35"
            />
          )}
          {(["entry", "exit"] as const).map((end) => (
            <line
              key={end}
              {...gateTick(end)}
              stroke="currentColor"
              strokeWidth={2}
              // Dashed dark grey (by request, 2026-10-28): a line on the
              // ground, not one more pass.
              strokeDasharray="4 3"
              className="text-foreground/55"
            />
          ))}
          {/* Each pass: the ground it has covered, then its dot. */}
          {order.map((p) => (
            <g key={p.key} className={inkOf(p)}>
              {(ghost && p !== reference
                ? []
                : fadingLine(p.trace, cursorMs)
              ).map((piece, j) => (
                <path
                  key={j}
                  d={piece.d}
                  fill="none"
                  stroke="currentColor"
                  strokeOpacity={piece.opacity}
                  strokeWidth={
                    // The ghosts' one line bolder (by request, 2026-11-05).
                    ghost ? 5 : p === followed ? 4 : 3
                  }
                  strokeLinecap="butt"
                  strokeLinejoin="round"
                  // The ghosts' one line in ink, its dot still the
                  // reference's mint (by request, 2026-11-05).
                  className={
                    ghost && p === reference ? "text-foreground" : undefined
                  }
                />
              ))}
              {(() => {
                const [x, y] = dotOf(p.trace, cursorMs);
                return (
                  <circle
                    cx={x}
                    cy={y}
                    // Small and without a ring (by request, 2026-10-28).
                    // Bigger as ghosts, the dots being all there is.
                    r={
                      ghost
                        ? p === followed
                          ? 8
                          : 7
                        : p === followed
                          ? 5.5
                          : 4.5
                    }
                    fill="currentColor"
                  />
                );
              })()}
              {/* Wider than the line and unseen, so the mouse finds it. */}
              <path
                d={traceLine(p.trace, cursorMs)}
                fill="none"
                stroke="transparent"
                strokeWidth={12}
                strokeLinecap="round"
                strokeLinejoin="round"
                pointerEvents="stroke"
                className="cursor-default"
                onPointerMove={(e) => readHover(p.key, e)}
                onPointerLeave={() => setHover(null)}
              />
            </g>
          ))}
        </svg>
      )}
      {readout != null && (
        <div className="absolute bottom-3 left-3 max-w-[calc(100%-1.5rem)]">
          {readout}
        </div>
      )}
      {clock && <div className="absolute bottom-4 left-4">{clock}</div>}
      {views && <div className="absolute top-3 left-3">{views}</div>}
      {/* A soft outline round the plate (by request, 2026-10-28) — over
          the drawing, which would cover a ring of the box itself. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[16px] ring-1 ring-foreground/10 ring-inset"
      />
      {/* North, top right: on the plate's own grey, outlined (by request,
          2026-10-28). */}
      <span
        aria-hidden
        className="absolute top-3 right-3 flex size-10 flex-col items-center justify-center rounded-full border border-foreground/15 bg-[color-mix(in_srgb,var(--muted)_60%,var(--card))] text-[9px] leading-none font-bold"
      >
        <svg viewBox="0 0 10 10" className="size-3" fill="currentColor">
          <path d="M5 0 L9 9 L5 7 L1 9 Z" />
        </svg>
        N
      </span>
      {/* The run and its rider over the line the mouse is on (by request,
          2026-10-28). */}
      {hover && hovered && (
        <div
          className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-full items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-sm whitespace-nowrap shadow-sm"
          style={{
            left: Math.min(W - 80, Math.max(80, hover.x)),
            top: hover.y - 10,
          }}
        >
          <span
            aria-hidden
            className={cn(
              "size-2.5 shrink-0 rounded-full bg-current",
              inkOf(hovered),
            )}
          />
          <span className="font-medium">{hovered.name}</span>
          {hovered.rider && (
            <span className="text-muted-foreground">{hovered.rider}</span>
          )}
        </div>
      )}
    </div>
  );
}

function DeltaChart({
  scrubber = false,
  timelineLabel,
  passes,
  reference,
  inkOf,
  totalMs,
  fromMs = 0,
  toMs = totalMs,
  cursorMs,
  onCursor,
  axisLabel,
  description,
  locale,
}: {
  /** The timeline's own look (2026-11-05): framed, what has played
   * shaded, the cursor a bar to drag, no dots. */
  scrubber?: boolean;
  timelineLabel?: string;
  passes: SimulationPass[];
  reference: SimulationPass;
  inkOf: (p: SimulationPass) => string;
  totalMs: number;
  /** The span drawn, when it is not the whole clock: a jump's flights
   * (2026-11-06, so the bar runs with the side view and does not start
   * halfway along). */
  fromMs?: number;
  toMs?: number;
  cursorMs: number;
  onCursor: (ms: number) => void;
  axisLabel: string;
  description: string;
  locale: Locale;
}) {
  const [ref, W] = useBoxWidth<HTMLDivElement>();
  const clipId = useId();
  // The scrubber fills its card inside the 1 px border (h-[106px]).
  const H = scrubber ? 104 : 110;
  const PAD_Y = 10;
  const step = reference.trace.stepMs;
  const steps = Math.floor(reference.trace.durationMs / step);
  const series = passes.map((p) => {
    const gaps: [number, number][] = [];
    for (let k = 0; k <= steps; k++) {
      const ms = k * step;
      const gap = gapToReferenceAt(p.trace, reference.trace, ms);
      if (gap != null) gaps.push([ms, gap]);
    }
    // After the reference's exit the gap stands at the final difference.
    gaps.push([totalMs, p.trace.durationMs - reference.trace.durationMs]);
    return { pass: p, gaps };
  });
  const span = Math.max(1, toMs - fromMs);
  // The scale from what is in the window, not the run-in outside it.
  const most = Math.max(
    200,
    ...series.flatMap((s) =>
      s.gaps
        .filter(([ms]) => ms >= fromMs && ms <= toMs)
        .map(([, g]) => Math.abs(g)),
    ),
  );
  // A round bound above the largest gap, in seconds.
  const bound =
    [0.25, 0.5, 1, 2, 5, 10, 20, 30, 60].find((s) => s * 1000 >= most) ??
    Math.ceil(most / 1000);
  const x0 = scrubber ? SCRUB_LABEL_PX : 0;
  const x = (ms: number) => x0 + ((W - x0) * (ms - fromMs)) / span;
  const y = (gapMs: number) =>
    H / 2 - ((H / 2 - PAD_Y) * gapMs) / (bound * 1000);

  // The cursor moves only while held (by request, 2026-11-05): from the
  // press to the release, captured so it keeps following past the frame.
  const dragging = useRef(false);
  function read(event: ReactPointerEvent<SVGSVGElement>) {
    if (event.type === "pointerdown") {
      dragging.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    } else if (!dragging.current) return;
    const box = event.currentTarget.getBoundingClientRect();
    const f = Math.min(
      1,
      Math.max(0, (event.clientX - box.left - x0) / (box.width - x0)),
    );
    onCursor(Math.round(fromMs + f * span));
  }

  const boundText = proNumber(bound, locale, bound < 1 ? 2 : 0);
  if (scrubber) {
    const cx = x(cursorMs);
    return (
      <div className="relative">
        <div ref={ref} className="relative">
          {W > 0 && (
            <svg
              width={W}
              height={H}
              viewBox={`0 0 ${W} ${H}`}
              className="block cursor-ew-resize touch-none outline-none select-none"
              role="slider"
              aria-label={timelineLabel ?? description}
              aria-valuemin={Math.round(fromMs)}
              aria-valuemax={Math.round(toMs)}
              aria-valuenow={Math.round(cursorMs)}
              tabIndex={0}
              onKeyDown={(e) => {
                // Arrows step a tenth of a second, shift a second.
                const step = e.shiftKey ? 1000 : 100;
                if (e.key === "ArrowRight") onCursor(cursorMs + step);
                else if (e.key === "ArrowLeft") onCursor(cursorMs - step);
                else return;
                e.preventDefault();
              }}
              onPointerDown={read}
              onPointerMove={read}
              onPointerUp={() => (dragging.current = false)}
              onPointerCancel={() => (dragging.current = false)}
            >
              {/* What has played, shaded. */}
              <rect
                x={0}
                y={0}
                width={Math.max(0, cx)}
                height={H}
                fill="currentColor"
                className="text-foreground/[0.07]"
              />
              {[PAD_Y, H / 2, H - PAD_Y].map((gy) => (
                <line
                  key={gy}
                  x1={SCRUB_LABEL_PX}
                  x2={W}
                  y1={gy}
                  y2={gy}
                  stroke="currentColor"
                  strokeWidth={1}
                  className="text-foreground/[0.08]"
                />
              ))}
              {[
                [PAD_Y, `+${boundText}`],
                [H / 2, "0"],
                [H - PAD_Y, `−${boundText}`],
              ].map(([gy, label]) => (
                <text
                  key={String(gy)}
                  x={SCRUB_LABEL_PX - 8}
                  y={Number(gy)}
                  textAnchor="end"
                  dominantBaseline="central"
                  fill="currentColor"
                  className="text-[11px] text-muted-foreground tabular-nums"
                >
                  {label}
                </text>
              ))}
              {/* The lines held to the window: past it is the run-in. */}
              <clipPath id={clipId}>
                <rect x={x0} y={0} width={Math.max(0, W - x0)} height={H} />
              </clipPath>
              <g clipPath={`url(#${clipId})`}>
                <line
                  x1={x(0)}
                  x2={x(reference.trace.durationMs)}
                  y1={H / 2}
                  y2={H / 2}
                  stroke="currentColor"
                  strokeWidth={2}
                  className={inkOf(reference)}
                />
                {series.map(({ pass, gaps }) => (
                  <path
                    key={pass.key}
                    d={`M${gaps.map(([ms, g]) => `${x(ms).toFixed(1)},${y(g).toFixed(1)}`).join(" L")}`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinejoin="round"
                    className={inkOf(pass)}
                  />
                ))}
              </g>
            </svg>
          )}
        </div>
        {/* The cursor: a bar past the frame, to grab. */}
        {W > 0 && (
          <div
            aria-hidden
            className="pointer-events-none absolute -top-2 -bottom-2 w-[3px] -translate-x-1/2 rounded-full bg-foreground"
            style={{ left: cx }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="mt-5 flex items-center gap-2">
      <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">
        {axisLabel}
      </span>
      <div
        className="flex w-9 shrink-0 flex-col justify-between self-stretch text-right text-[11px] text-muted-foreground tabular-nums"
        style={{ paddingBlock: PAD_Y - 7 }}
      >
        <span>+{proNumber(bound, locale, bound < 1 ? 2 : 0)}</span>
        <span>0</span>
        <span>−{proNumber(bound, locale, bound < 1 ? 2 : 0)}</span>
      </div>
      <div ref={ref} className="min-w-0 flex-1">
        {W > 0 && (
          <svg
            width={W}
            height={H}
            viewBox={`0 0 ${W} ${H}`}
            className="block cursor-ew-resize touch-none"
            role="img"
            aria-label={description}
            onPointerDown={read}
            onPointerMove={read}
            onPointerUp={() => (dragging.current = false)}
            onPointerCancel={() => (dragging.current = false)}
          >
            {[PAD_Y, H / 2, H - PAD_Y].map((gy) => (
              <line
                key={gy}
                x1={0}
                x2={W}
                y1={gy}
                y2={gy}
                stroke="currentColor"
                strokeWidth={1}
                className={
                  gy === H / 2 ? "text-foreground/25" : "text-foreground/[0.08]"
                }
              />
            ))}
            {/* The reference is the zero line itself. */}
            <line
              x1={0}
              x2={x(reference.trace.durationMs)}
              y1={H / 2}
              y2={H / 2}
              stroke="currentColor"
              strokeWidth={2}
              className={inkOf(reference)}
            />
            {series.map(({ pass, gaps }) => (
              <path
                key={pass.key}
                d={`M${gaps.map(([ms, g]) => `${x(ms).toFixed(1)},${y(g).toFixed(1)}`).join(" L")}`}
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinejoin="round"
                className={inkOf(pass)}
              />
            ))}
            <line
              x1={x(cursorMs)}
              x2={x(cursorMs)}
              y1={0}
              y2={H}
              stroke="currentColor"
              strokeDasharray="3 3"
              className="text-foreground/60"
            />
            {series.map(({ pass }) => {
              const gap = gapToReferenceAt(
                pass.trace,
                reference.trace,
                cursorMs,
              );
              if (gap == null) return null;
              return (
                <circle
                  key={pass.key}
                  cx={x(cursorMs)}
                  cy={y(gap)}
                  r={3.5}
                  fill="currentColor"
                  className={inkOf(pass)}
                />
              );
            })}
          </svg>
        )}
      </div>
    </div>
  );
}

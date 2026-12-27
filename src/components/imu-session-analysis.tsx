"use client";

import { AnimatedNumber } from "@/components/animated-number";
import {
  SessionDataContext,
  SessionPerfectRunContext,
  SessionTrackFiguresContext,
} from "@/components/imu-session-data";
import {
  recordImuSessionRiderSag,
  setImuSessionSuspensionSides,
  setImuSessionWholeIndex,
} from "@/lib/actions/imu";
import { riderAttitude, storedRiderSag } from "@/lib/imu/rider-sag";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Ellipsis,
  Flag,
  Gauge,
  ArrowUpRight,
  GripVertical,
  Info,
  Lock,
  Minus,
  Plus,
  RotateCcw,
  Scissors,
  ShieldCheck,
  Split,
  TrendingDown,
  Undo2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ImuSignalWarning } from "@/components/imu-signal-warning";
import { ImuTrackSectors } from "@/components/imu-laps-table";
import {
  CLICKABLE_CARD_HOVER,
  DARK_CARD_HAIRLINE,
  DARK_CARD_HAIRLINE_SM,
} from "@/lib/card-styles";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  BrakingIcon,
  CurveLeftIcon,
  CrashIcon,
  CurveRightIcon,
  DropIcon,
  ImpactIcon,
  EnduroBikeIcon,
  ImuClockIcon,
  JumpIcon,
  RoughSectionIcon,
} from "@/components/imu-event-icons";
import { loadImuSession, useImuSession } from "@/lib/imu/use-imu-session";
import type { ImuSessionTrim } from "@/lib/imu/trim";
import { lowerBoundIndex, upperBoundIndex } from "@/lib/imu/downsample";
import { sessionPeakGText } from "@/lib/imu/share-figures";
import { ImuSessionLaps } from "@/components/imu-session-laps";
import { ImuSessionTrimDialog } from "@/components/imu-session-trim";
import { isLapTrack, lapMarks, type TimedRun } from "@/lib/imu/timed-track";
import { runTrackId } from "@/lib/imu/track-candidates";
import { setImuSessionTrack } from "@/lib/actions/imu-tracks";
import { sectorBoundaries } from "@/lib/imu/perfect-run";
import { usePerfectRun } from "@/components/imu-perfect-run";
import Link from "next/link";
import { flushSync } from "react-dom";
import {
  FinishFlag,
  ImuSessionTrackButton,
  ImuTrackRanking,
  ImuTrackTimesCard,
  useTimedRuns,
  type TrackDialogTab,
} from "@/components/imu-session-track";
import type {
  ImuTimedTrack,
  ImuTrackCandidate,
} from "@/lib/imu/track-candidates";
import {
  buildTrackIndex,
  firstWheelAt,
  prepareSnapshotSession,
  trackOf,
  type SnapshotTrack,
  snapshotKindOf,
} from "@/lib/imu/snapshot";
import {
  ImuSnapshotCreate,
  type ImuSnapshotTwin,
} from "@/components/imu-snapshot-create";
import type { ImuSnapshotSessionLoader } from "@/components/imu-snapshot-view";
import type {
  GpsChannels,
  ImuEvent,
  ImuHighGEvent,
  ImuMountOrientation,
  ImuSessionData,
} from "@/lib/imu/format";
import { HIGHG_LINK_MS, highGNear, highGWidthMs } from "@/lib/imu/highg";
import {
  altitudeMSeries,
  suspensionSeries,
  suspensionStuckAtEnd,
  SHOCK_ASSUMED_SCALE,
  centredMeanSeries,
  corneringGSeries,
  EVENT_REACH_MS,
  INSTANT_WINDOW_MS,
  eventsNear,
  formatSessionTime,
  gForceOf,
  gpsDistance,
  gpsMeanSpeed,
  gpsPeakSpeed,
  gpsSpeedAt,
  impactEnergy,
  impactSeverityIndex,
  jerkSeries,
  leanSeries,
  nearestSampleIndex,
  pitchSeries,
  VIBRATION_LIMIT_G,
  VIBRATION_WARNING_SHARE,
  vibrationSeries,
  vibrationShare,
  roughnessSeries,
  sessionSummary,
  curveMomentum,
  fusedSpeedKmhSeries,
  windowMean,
  windowMeanAbs,
  windowPeak,
  windowRange,
  windowRms,
  formatDurationMillis,
} from "@/lib/imu/derive";
import { splinePositionAt } from "@/lib/imu/track-spline";
import { infraredTravel } from "@/lib/imu/infrared-travel";
import {
  SHARP_MEDIAN_DEFAULT,
  SHARP_MEDIAN_WINDOWS,
  type SharpMedianWindow,
  sharpMedianRaw,
  sharpRawToMm,
  sharpTableFor,
} from "@/lib/imu/sharp-median";

/** The Sharp's dev choices in this browser — a dev's way of looking, like
 * the Dev info switch itself (admin-ui.tsx): the median's window (11 until
 * changed) and whether the fork reads in mm through the table (on). */
const SHARP_MEDIAN_KEY = "bikit.sharpMedian";
const SHARP_MM_KEY = "bikit.sharpMm";
const SHARP_PREF_EVENT = "bikit-sharp-pref";

function readStoredPref(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // Blocked storage: the defaults.
  }
}

function readSharpMedian(): SharpMedianWindow {
  const stored = readStoredPref(SHARP_MEDIAN_KEY);
  return (
    (stored != null &&
      SHARP_MEDIAN_WINDOWS.find((w) => w === Number(stored))) ||
    (stored === "0" ? 0 : SHARP_MEDIAN_DEFAULT)
  );
}

function readSharpMm(): boolean {
  return readStoredPref(SHARP_MM_KEY) !== "0";
}

function subscribeSharpPref(onChange: () => void) {
  window.addEventListener(SHARP_PREF_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(SHARP_PREF_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function storeSharpPref(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Blocked storage: the choice stays at the default. Dev only.
  }
  window.dispatchEvent(new Event(SHARP_PREF_EVENT));
}

function useSharpPrefs() {
  const window_ = useSyncExternalStore(
    subscribeSharpPref,
    readSharpMedian,
    () => SHARP_MEDIAN_DEFAULT,
  );
  const mm = useSyncExternalStore(subscribeSharpPref, readSharpMm, () => true);
  return {
    window: window_,
    mm,
    setWindow: (w: SharpMedianWindow) =>
      storeSharpPref(SHARP_MEDIAN_KEY, String(w)),
    setMm: (on: boolean) => storeSharpPref(SHARP_MM_KEY, on ? "1" : "0"),
  };
}
import { ImuChart, type ImuChartSeries } from "@/components/imu-chart";
import { ImuSessionDashboard } from "@/components/imu-session-dashboard";
import {
  ImuSessionMap,
  mapBearingDeg,
  type ImuMapLine,
} from "@/components/imu-session-map";
import { ImuChartGlyph } from "@/components/imu-pro-logo";
import {
  EventDistribution,
  EventTotals,
  StackedTelemetry,
  TabCard,
  PlotZoomBar,
  type DistributionLane,
  type PlotZoom,
  type TabSector,
} from "@/components/imu-session-tabs";
import {
  LapSectors,
  PointSectors,
  SectorLossCard,
} from "@/components/imu-session-sectors";
import { SuspensionIcon } from "@/components/menu-icons";
import { suspensionSidesRead } from "@/lib/imu/suspension-sides";
import {
  SuspensionTab,
  type SuspensionCards,
  type SuspensionSetup,
} from "@/components/imu-session-suspension";
import { useProDict, useProLocale } from "@/components/pro-locale";
import { proNumber, type ProDictionary } from "@/lib/i18n/pro";
import { useAdminUi } from "@/components/admin-ui";
import type { Locale } from "@/lib/i18n";
import {
  StatImpactIcon,
  StatJumpIcon,
  StatLeanAngleIcon,
  StatMetricIcon,
  StatRadiusIcon,
  StatStopwatchIcon,
  StatTurnIcon,
} from "@/components/imu-stat-icons";

/**
 * Series the chart can draw. A future metric (roughness, lateral G, …) is one
 * more entry here plus a `values` provider below — the raw channels are never
 * touched. Colors are a lab palette, fixed in both themes, deliberately not
 * the health nor the Ride Load vocabularies.
 *
 * The words — the pill's name, the two-word summary under it and the
 * sentence behind the (i) — are not here: they live in the Pro dictionary
 * under `analysis.series`, keyed by the same id, and the component joins
 * them on at render (LabelledSeriesDef) in the reader's language.
 */
const SERIES_DEFS = [
  /** The suspension's linear sensors (firmware V19/V20, .BKT blocks 4 and
   * 5), only when the file carries them — see suspensionSeries for the
   * unit, which the file decides (mm, or the raw ADC count).
   * First of the list (by request, 2026-12-26): where they were recorded
   * they are what the plots open on. */
  { id: "fork", unit: "mm", color: "#DC2626" },
  { id: "shock", unit: "mm", color: "#4F46E5" },
  { id: "gforce", unit: "G", color: "#2563EB" },
  { id: "ax", unit: "g", color: "#0D9488" },
  { id: "ay", unit: "g", color: "#16A34A" },
  { id: "az", unit: "g", color: "#0891B2" },
  { id: "gx", unit: "°/s", color: "#9333EA" },
  { id: "gy", unit: "°/s", color: "#C026D3" },
  { id: "gz", unit: "°/s", color: "#EA580C" },
  { id: "roughness", unit: "G RMS", color: "#D97706" },
  { id: "jerk", unit: "G/s", color: "#DB2777" },
  { id: "lean", unit: "°", color: "#475569" },
  /** The estimated pitch (pitchSeries), in the empty bike's frame (ORI1);
   * the rider-sag line and the "from the sag" reading dress it (2026-10-27). */
  { id: "pitch", unit: "°", color: "#7C3AED" },
  /** Only offered when the file carries a GPS track — the recorded speed,
   * with the forward accelerometer drawing the shape between fixes once the
   * bike's forward is known (fusedSpeedKmhSeries); a straight line between
   * fixes until then. */
  { id: "speed", unit: "km/h", color: "#65A30D" },
  /** GPS-only as well: the receiver's own altitude, resampled. */
  { id: "altitude", unit: "m", color: "#92400E" },
] as const;

type SeriesId = (typeof SERIES_DEFS)[number]["id"];

/** A series definition with its words joined on from the dictionary — what
 * every consumer below reads, so a label is never looked up twice. The unit
 * is widened: the suspension's comes from the file. */
type LabelledSeriesDef = Omit<(typeof SERIES_DEFS)[number], "unit"> & {
  unit: string;
  label: string;
  summary: string;
  description: string;
  /** A suspension sensor stuck at the end of its range — see
   * suspensionStuckAtEnd. */
  noSignal?: boolean;
};

/** The series computed from the raw channels rather than recorded by the
 * sensor — listed apart in the details panel, never under "Dados brutos". */
const DERIVED_IDS = new Set<SeriesId>(["roughness", "jerk", "lean", "pitch"]);

/** The series that cannot go below zero — magnitudes, an RMS, a ground
 * speed, an altitude above sea level. Their gauge starts at the left of the
 * positive half; every other channel is signed and gets a gauge with zero
 * in the middle, because for those the sign is the direction and a bar that
 * hid it would say the wrong thing. */
const UNSIGNED_IDS = new Set<SeriesId>([
  "gforce",
  "roughness",
  "speed",
  "altitude",
  "fork",
  "shock",
]);

/** The series that exist only when the file carries the suspension's
 * blocks. Unlike the GPS ones they are left out, not disabled, without
 * them: almost no recording has the sensors, and a disabled pill on every
 * one of those would promise something they cannot have. */
const SUSPENSION_SERIES_IDS = new Set<SeriesId>(["fork", "shock"]);

/** Decimals in the metric cards: two, as the rest of the page — none for a
 * raw ADC count, which is a whole number from the converter. */
const seriesDecimals = (unit: string) => (unit === "ADC" ? 0 : 2);

/** The series that only exist when the file carries a GPS track. Without
 * one they stay listed but disabled — the promise the Velocidade pill has
 * made since before speed existed. */
const GPS_SERIES_IDS = new Set<SeriesId>(["speed", "altitude"]);

/** The event kinds with a switch on the events menu. Their names come from
 * the dictionary (`analysis.kinds`, keyed by the kind) at render. */
const EVENT_KIND_DEFS = [
  { kind: "curve", Icon: CurveRightIcon },
  { kind: "jump", Icon: JumpIcon },
  // No "Drops" entry: the detector calls every flight a jump (the pre-load
  // heuristic mislabelled real jumps on 2026-09-09), and a file that
  // brings its own drops still draws them — they just have no switch.
  { kind: "impact", Icon: ImpactIcon },
  { kind: "rough_section", Icon: RoughSectionIcon },
  { kind: "braking", Icon: BrakingIcon },
  // Lucide's warning triangle until there is art of its own (2026-09-26).
  { kind: "crash", Icon: CrashIcon },
] as const;

/** The high-g sensor's shocks (firmware V15) as a kind of their own on the
 * events menu — listed only on a file that has the sensor. Not an ImuEvent:
 * the app detects those from the main IMU's trace, and these are the other
 * sensor's own record of a hit, often of the same one. */
/** How many other sessions the comparison keeps read, at ~5 MB each. */
const SNAPSHOT_CACHE_MAX = 12;

/** The scissors on the zoom row, hidden for now (by request, 2026-10-24):
 * the start and finish lines time the runs, and a trim already set still
 * applies. Back with true. */
const SHOW_TRIM = false;

const HIGHG_KIND = "highg";
const HIGHG_KIND_DEF = {
  kind: HIGHG_KIND,
  Icon: Activity,
} as const;

/** Which event owns the headline when several cover the same instant — the
 * pointiest wins (an impact inside a rough section reads as the impact). */
const EVENT_PRIORITY: Record<ImuEvent["kind"], number> = {
  // A crash owns every instant it covers: the impacts and corners inside a
  // fall are the fall.
  crash: -1,
  jump: 0,
  drop: 0,
  impact: 1,
  curve: 2,
  braking: 3,
  rough_section: 4,
};

/** A crash's deceleration ends here: under this the bike is practically
 * stopped, and what is left is the receiver settling. */
const CRASH_STOPPED_KMH = 5;

/** How much room the speedometer keeps above the session's own top speed,
 * km/h.
 *
 * The dial used to end at a fixed 60 — chosen so a needle position meant the
 * same thing on every ride — and now ends at this session's fastest plus
 * this. The trade is deliberate: readings are no longer comparable between
 * recordings, but a ride that never passes 20 km/h stops living in the first
 * third of the dial. The headroom is what keeps the fastest instant off the
 * end stop, so the needle still reads as having somewhere left to go. */
const DASH_SPEED_HEADROOM_KMH = 20;

/** The desktop split between the chart and the map: the map column's width,
 * in px, adjustable by the handle on their shared edge. Per session, not
 * stored — a framing choice, like the zoom window. */
// Also every tab's map until the rider sets its width (by request,
// 2026-12-18: the maps start the same size everywhere).
const MAP_DEFAULT_W = 300;
const MAP_MIN_W = 220;
/** The map card's height below `lg`, where it is stacked under the plot and
 * the edge that moves is its bottom. 280 is the card as it has been; 160
 * still shows a track; 640 is a phone screen's worth. */
const MAP_DEFAULT_H = 280;
const MAP_MIN_H = 160;
const MAP_MAX_H = 640;
/** What the chart may never be squeezed below — the plot is the one thing
 * this page exists to show, so the map is the side that gives. */
const CHART_MIN_W = 420;
/** The Rider column's width and the channel between columns, exactly as the
 * grid templates below spell them. Repeated here as numbers because Tailwind
 * only generates classes it can read literally, so those templates cannot be
 * built from these — the two have to be changed together, and this note is
 * the only thing linking them. */
const DASH_COL_W = 300;
const COL_GAP = 22;

/** The narrowest either half of the reading may be dragged to, px — and, by
 * the same number, the narrowest a card in it is allowed to be laid out at.
 * One constant for the two because they are the same fact: below this the
 * figure and its gauge stop sharing a line, so it is both the floor of the
 * split and the `auto-fill` threshold that decides one sub-column or two.
 * The threshold is spelled again in the grid classes below — Tailwind only
 * generates what it can read literally, so the two have to move together. */
const READ_MIN_W = 320;
/** Below this the ride's vote on "forward" is shown but not applied: a
 * rotation by a guess would move the braking figure onto the wrong axis
 * with more authority than the guess deserves. */

/** How narrow a half may be dragged while it holds nothing but its outline,
 * px. A half with cards keeps a card's width; one with nothing to show has
 * no reason to, and giving it back is the whole point of turning a side off.
 *
 * Not zero: the outline still has to read as a box with a sentence in it,
 * and the handle needs something left to grab. */
const READ_MIN_W_EMPTY = 200;

/** One labelled figure in an event's card. */
interface EventMetric {
  label: string;
  value: string;
  /** Unit set apart from the figure, the way the app's totals read. */
  unit?: string;
  /**
   * The figure's mark, for the ones that HAVE supplied art — set here and
   * not guessed from the label in the card, so a renamed metric cannot end
   * up wearing someone else's glyph.
   *
   * Only the plain figures use it (the box at the card's foot); a metric
   * carrying an "agora" comparison is drawn big, where a mark would compete
   * with the number. And the box shows marks only when EVERY figure in it
   * has one — one lonely glyph in a row of three reads as two of them
   * having lost theirs.
   */
  Icon?: ComponentType<{ className?: string }>;
  /**
   * The same quantity at the cursor's instant, when it has one — printed
   * beside the event's figure as "agora …", so the two can be compared at a
   * glance. A card's headline numbers describe the whole event and so do not
   * move while the cursor travels inside it; without this comparison that
   * stillness reads as a stuck number rather than as a peak. Signed, unlike
   * the peak, because the sign is the direction. Carries its own unit.
   */
  now?: string;
  /** A line under the figure, in full ink — "em 2,4 s" under a crash's
   * "31 → 0 km/h" (by request, 2026-09-26). Only the modules draw it. */
  detail?: string;
  /**
   * Where the instant sits against the event's own peak, 0..1 — the bar
   * under the figures. Clamped: a rolling window can momentarily read above
   * the whole-window figure it is compared against, and a bar past its own
   * track would be a rendering bug rather than a fact.
   */
  progress?: number;
  /** A mark at the box's right: an arrow and two short lines — the jump's
   * "↓ Frente desceu" beside its rotation (the layout, 2026-09-28). */
  side?: { arrow: "up" | "down"; text: string };
  /** The words behind the (i) beside the label — what the figure is and
   * how to read it (the lip's first, 2026-09-27). */
  info?: MetricInfoWords;
  /** A pace drawn beside the figure — the corner's entry → min → exit
   * (2026-11-25): the module goes first, the card's width. */
  profile?: SpeedProfile;
}

interface SpeedProfile {
  fromMs: number;
  toMs: number;
  /** [ms, km/h] along the window. */
  points: [number, number][];
  /** The instants the figure names, in order. */
  marks: { ms: number; kmh: number }[];
  /** The cursor's instant, while it is inside the window. */
  nowMs: number | null;
  /** Moves the cursor from the chart, where the card can. */
  seek?: CursorSeek;
  /** The speed at the cursor, km/h — the module's figure (by request,
   * 2026-11-25): the three instants are the chart's. */
  nowKmh: number | null;
  /** The corner itself — the telemetry's hatched span. The entry and exit
   * are the peaks either side of it, so they stand outside it. */
  curveFromMs: number;
  curveToMs: number;
  /** Shown in the dark block, not as boxes of their own (the layout,
   * 2026-12-17): the corner's length under the big figure, and its
   * retention beside the minimum and the exit. */
  duration?: string;
  retention?: string;
  /** The corner's line on the ground, entry to exit (by request,
   * 2026-12-18): metres east and north of the entry, at the instants in
   * `tMs`. Drawn as a plan beside the chart (CornerShape). */
  shape?: {
    pts: [number, number][];
    tMs: number[];
    /** The compass direction to draw at the top: the session map's, so
     * the corner turns the way it does on the map (2026-12-18). */
    bearingDeg: number;
  };
}

interface MetricInfoWords {
  intro: string;
  points?: readonly { lead: string; text: string }[];
}

/** A metric's (i): a popover and not a tooltip, as the reading's — this is
 * read on a phone, and a finger does not hover. */
function MetricInfo({
  label,
  info,
  className,
}: {
  label: string;
  info: MetricInfoWords;
  /** The trigger's colours, where it stands on the dark block. */
  className?: string;
}) {
  const t = useProDict().analysis.reading;
  return (
    <Popover>
      <PopoverTrigger
        aria-label={t.whatIs(label)}
        className={cn(
          "inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full align-[-3px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
          className,
        )}
      >
        <Info className="size-4" />
      </PopoverTrigger>
      <PopoverContent align="start" className="max-w-80 p-4">
        <p className="text-sm font-semibold">{label}</p>
        <p className="mt-1.5 text-sm text-muted-foreground">{info.intro}</p>
        {info.points && (
          <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
            {info.points.map((point) => (
              <li key={point.lead}>
                <span className="font-semibold text-foreground">
                  {point.lead}
                </span>{" "}
                {point.text}
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Everything the card's figures are computed from: the raw channels, the
 * derived series, and where the cursor is. One object rather than seven
 * positional arguments — the list was growing with each new metric. */
/** The session's cursor, for a chart that moves it as the events'
 * timeline does (2026-12-18): the pointer drags it, a press lets a pinned
 * one go, a double click pins it. */
interface CursorSeek {
  locked: boolean;
  onCursor: (ms: number) => void;
  onLock: (locked: boolean) => void;
}
interface EventContext {
  seek?: CursorSeek;
  tMs: Float64Array;
  ax: ArrayLike<number>;
  ay: ArrayLike<number>;
  /** Roll and pitch rates, °/s — a crash's rotation reads all three. */
  gx: ArrayLike<number>;
  gy: ArrayLike<number>;
  /** Yaw rate, °/s — the curve radius and the theoretical lean read it. */
  gz: ArrayLike<number>;
  g: ArrayLike<number>;
  lean: ArrayLike<number>;
  roughness: ArrayLike<number>;
  /** The corner's lateral force, G, right positive (corneringGSeries) —
   * null without a speed or a frame whose up is known. */
  cornerG: ArrayLike<number> | null;
  /** The forward axis averaged over INSTANT_WINDOW_MS — the braking card's
   * deceleration, flattened of the trail's chatter. */
  axMean: ArrayLike<number>;
  /** The GPS track when the file carries one — the fusion figures (jump
   * length, curve radius, braking distance, retained speed) exist only
   * with it, and every card degrades to its IMU-only self without. */
  gps: GpsChannels | null;
  /** The speed series the chart draws, km/h on the IMU timeline — the
   * momentum figures read it, so card and plot agree to the sample. */
  speed: ArrayLike<number> | null;
  /** The session's curves in time order: a corner's momentum window is
   * bounded by its neighbours, so the card needs to know them. */
  curves: readonly Extract<ImuEvent, { kind: "curve" }>[];
  /** The high-g sensor's shocks (firmware V15), when the file has them:
   * an impact's and a landing's real peak, beside the main IMU's own. */
  highG?: readonly ImuHighGEvent[];
  /** Whether the bike's forward axis is known (the mounting yaw applied)
   * — a jump's pitch, and so its rotation and first wheel, need it. */
  forwardKnown: boolean;
  cursorIndex: number;
}

/** How long after a jump's landing its exit speed is read — past the
 * landing's own shock, where the speed says what the jump gave back. */
const JUMP_EXIT_MS = 1500;
/**
 * A jump's pitch: the rotation in the air (takeoff to landing, degrees,
 * nose down positive) and the wheel that met the ground first — read off
 * the first pitch swing past FIRST_WHEEL_DPS after touchdown. The nose
 * snapping up means the front was down and the rear fell onto it; the
 * nose slapping down, the other way round; no swing, both at once.
 */
function jumpPitch(
  tMs: Float64Array,
  gy: ArrayLike<number>,
  event: { takeoffMs: number; landingMs: number },
): { rotationDeg: number; firstWheel: "front" | "rear" | "both" } | null {
  const n = tMs.length;
  if (n < 2 || event.landingMs <= event.takeoffMs) return null;
  const i0 = nearestSampleIndex(tMs, event.takeoffMs);
  const i1 = nearestSampleIndex(tMs, event.landingMs);
  let rotationDeg = 0;
  for (let i = i0 + 1; i <= i1; i++)
    rotationDeg += (gy[i] * (tMs[i] - tMs[i - 1])) / 1000;
  // The first swing past the threshold — the reader the Snapshot's
  // landing shares (2026-11-06).
  const firstWheel = firstWheelAt(tMs, gy, i1, event.landingMs);
  return { rotationDeg, firstWheel };
}

interface EventDescription {
  title: string;
  Icon: ComponentType<{ className?: string }>;
  metrics: EventMetric[];
}

/**
 * Title, mark and labelled figures for an event, every number computed from
 * the raw channels over the event's own window — peak lateral G through a
 * curve, landing G in the 300 ms after touchdown, RMS vibration across a
 * rough section, impact severity from integrated dynamicG² energy.
 *
 * Figures come apart from their labels rather than joined into a sentence:
 * "0.79 G lateral máx · ~34° lean (est.) · 3.0 s" reads as one long string,
 * where a labelled column says what each number IS before it says how big.
 *
 * The curve's lean is the balance-angle estimate (leanSeries), and its
 * label — not its value — carries the (est.), so the number stays readable
 * while the caveat stays attached.
 *
 * The words come from the dictionary and the figures are written the way
 * the reader's language writes them — "0,79" in Portuguese, "0.79" in
 * English — which is why the two ride in as arguments: this runs outside
 * render, where no hook can be asked.
 */
function describeEvent(
  event: ImuEvent,
  ctx: EventContext,
  t: ProDictionary["analysis"],
  locale: Locale,
): EventDescription {
  const { tMs, gz, g, lean, roughness, gps, cursorIndex } = ctx;
  /** A figure with a fixed number of decimals, in the reader's language. */
  const num = (n: number, digits: number) => proNumber(n, locale, digits);
  const seconds = (fromMs: number, toMs: number) => ({
    label: t.event.duration,
    value: num((toMs - fromMs) / 1000, 1),
    unit: "s",
    Icon: StatStopwatchIcon,
  });
  /**
   * The instant's own reading of a channel — the printed value, signed and
   * with its unit (degrees ride against the figure, word-like units keep
   * their space), plus where it sits against the event's peak.
   */
  const nowOf = (
    values: ArrayLike<number>,
    unit: string,
    peak: number,
    digits = 2,
  ): Pick<EventMetric, "now" | "progress"> => {
    if (cursorIndex < 0) return {};
    const v = values[cursorIndex];
    return {
      now: `${num(v, digits)}${/^[°/]/.test(unit) ? "" : " "}${unit}`,
      progress: peak > 0 ? Math.min(1, Math.abs(v) / peak) : 0,
    };
  };
  /**
   * The speed at an instant, m/s — off the chart's own series when there is
   * one (the fused speed, which dips inside a corner the way the bike did),
   * and off the receiver's straight line between fixes otherwise. Every
   * speed a card prints goes through here, so the cards, the plot and the
   * dashboard never disagree about how fast the bike was going.
   */
  const speedAt = (ms: number): number | null => {
    if (ctx.speed) return ctx.speed[nearestSampleIndex(tMs, ms)] / 3.6;
    return gps ? gpsSpeedAt(gps, ms) : null;
  };

  switch (event.kind) {
    case "curve": {
      const metrics: EventMetric[] = [];
      // The corner's force, v·ω/g over INSTANT_WINDOW_MS, peak and now
      // alike — not the frame's lateral axis, which a leaning bike holds
      // near zero and a stone spikes to 5 G (corneringGSeries, by request,
      // 2026-09-11). Without a speed or a frame whose up is known there is
      // no such force to read, and no figure.
      const cornerG = ctx.cornerG;
      const lat = cornerG
        ? windowPeak(tMs, cornerG, event.startMs, event.endMs)
        : null;
      if (cornerG && lat != null && lat > 0) {
        const now = cursorIndex >= 0 ? Math.abs(cornerG[cursorIndex]) : null;
        metrics.push({
          label: t.event.lateralGMax,
          value: num(lat, 2),
          unit: "G",
          ...(now != null && {
            now: `${num(now, 2)} G`,
            progress: Math.min(1, now / lat),
          }),
        });
      }
      const maxLean = windowPeak(tMs, lean, event.startMs, event.endMs);
      if (maxLean != null)
        metrics.push({
          label: t.event.leanMax,
          value: `~${Math.round(maxLean)}`,
          unit: "°",
          ...nowOf(lean, "°", maxLean, 0),
        });
      // IMU+GPS fusion: the mean speed through the curve against the mean
      // yaw rate it held. Radius = v/ω; theoretical lean = atan(v·ω/g) —
      // the balance angle physics asks for at that speed and rate. The
      // lean series above is the same physics instant by instant, so the
      // two differ as a peak differs from a mean: what the corner spiked
      // against what it held. Means and not peaks here: the radius comes
      // from what the curve held, not what it spiked. Skipped below 1 °/s,
      // where a "curve" is a straight and the division makes up kilometres.
      if (gps) {
        // The pace through the corner, in the same module the two G-figures
        // wear: the fastest the curve was carried, with the reading under the
        // cursor beside it and a bar past it.
        //
        // Off the chart's speed series when there is one, like everything
        // else on the card (by request, 2026-09-10: read off the receiver's
        // 1 Hz line, the "agora" sat still through a one-second corner
        // while the plot's own line dipped and the momentum box said 17).
        //
        // The bar runs from the corner's SLOWEST to its fastest, not from
        // zero (by request, 2026-09-10): a bike never nears 0 km/h in a
        // corner, so a bar from zero sat near full whatever the cursor did
        // — 15 of 17 read as 89 %. Between 13 and 17 the same instant is
        // half way, which is where it is. The G and lean bars keep their
        // zero: a corner does pass through 0 G lateral and 0° at its ends.
        //
        // The two ends are printed in the order the corner reached them
        // (by request, 2026-09-11): "26–19" for a corner entered fast and
        // left slow, "19–26" for one that opened out. The bar does NOT
        // follow that order: empty is the corner's slowest, full its
        // fastest, always (by request, same day — a bar running from 25
        // down to 17 read 24 km/h as nearly empty, which looked broken).
        const gpsMax = gpsPeakSpeed(gps, event.startMs, event.endMs);
        const range = ctx.speed
          ? windowRange(tMs, ctx.speed, event.startMs, event.endMs)
          : gpsMax != null
            ? { min: gpsMax * 3.6, max: gpsMax * 3.6, minMs: 0, maxMs: 0 }
            : null;
        const vNow = cursorIndex >= 0 ? speedAt(tMs[cursorIndex]) : null;
        if (range) {
          const span = range.max - range.min;
          const [first, last] =
            range.maxMs < range.minMs
              ? [range.max, range.min]
              : [range.min, range.max];
          metrics.push({
            label: t.event.curveSpeed,
            value:
              span >= 0.5
                ? `${Math.round(first)}–${Math.round(last)}`
                : Math.round(range.max).toString(),
            unit: "km/h",
            ...(vNow != null && {
              now: `${Math.round(vNow * 3.6)} km/h`,
              progress:
                span > 0
                  ? Math.min(1, Math.max(0, (vNow * 3.6 - range.min) / span))
                  : 1,
            }),
          });
        }
        const vMean = gpsMeanSpeed(gps, event.startMs, event.endMs);
        const omegaDeg = windowMeanAbs(tMs, gz, event.startMs, event.endMs);
        if (vMean != null && omegaDeg != null && omegaDeg > 1) {
          const omega = (omegaDeg * Math.PI) / 180;
          metrics.push({
            label: t.event.radius,
            value: `~${Math.round(vMean / omega)}`,
            unit: "m",
            Icon: StatRadiusIcon,
          });
          metrics.push({
            label: t.event.theoreticalLean,
            value: `~${Math.round(
              (Math.atan((vMean * omega) / 9.81) * 180) / Math.PI,
            )}`,
            unit: "°",
            Icon: StatLeanAngleIcon,
          });
        }
        // What the corner did to the pace — momentum retention (by request,
        // 2026-09-10): the peak carried in, the trough at the apex, the peak
        // carried out, and exit over entry as a percentage. "31 → 19 → 29"
        // and "31 → 12 → 24" are the same corner ridden very differently,
        // and no power meter is needed to say which was the better line.
        // Read off the chart's own speed series, bounded by the neighbouring
        // corners (curveMomentum), so what the card says is what the plot
        // shows.
        //
        // Plain facts and not modules like the peak above: an "agora" rides
        // beside a PEAK, and entry→min→exit is not one — it is three
        // instants of the same pass, and there is no instant for the cursor
        // to sit at inside it. So they go in the box at the foot.
        const momentum = ctx.speed
          ? curveMomentum(
              tMs,
              ctx.speed,
              ctx.curves,
              ctx.curves.indexOf(event),
              gps,
            )
          : null;
        if (momentum && ctx.speed) {
          // First and the card's width, with the pace drawn through the
          // three instants (by request, 2026-11-25): the speed line from a
          // little before the entry's peak to a little after the exit's,
          // each of the three marked with its figure, the cursor's instant
          // on it while it is inside.
          const speed = ctx.speed;
          const pad = 0.15 * (momentum.exitMs - momentum.entryMs);
          const fromMs = momentum.entryMs - pad;
          const toMs = momentum.exitMs + pad;
          const i0 = lowerBoundIndex(tMs, fromMs);
          const i1 = Math.min(tMs.length - 1, upperBoundIndex(tMs, toMs));
          const stride = Math.max(1, Math.floor((i1 - i0) / 80));
          const points: [number, number][] = [];
          for (let i = i0; i <= i1; i += stride)
            points.push([tMs[i], speed[i]]);
          // "Velocidade na curva" goes where this one stands (by request,
          // 2026-11-25): its "agora" is this box's figure, its range the
          // chart's — kept only where there is no chart to say it.
          const curveSpeedAt = metrics.findIndex(
            (m) => m.label === t.event.curveSpeed,
          );
          if (curveSpeedAt >= 0) metrics.splice(curveSpeedAt, 1);
          const cursorMs = cursorIndex >= 0 ? tMs[cursorIndex] : null;
          const inside =
            cursorMs != null && cursorMs >= fromMs && cursorMs <= toMs;
          metrics.push({
            label: t.event.entryMinExit,
            info: t.event.entryMinExitInfo,
            value: `${Math.round(momentum.entryKmh)} → ${Math.round(momentum.minKmh)} → ${Math.round(momentum.exitKmh)}`,
            unit: "km/h",
            Icon: StatGaugeIcon,
            ...(inside && { now: `${Math.round(speed[cursorIndex])} km/h` }),
            profile: {
              fromMs,
              toMs,
              points,
              marks: [
                { ms: momentum.entryMs, kmh: momentum.entryKmh },
                { ms: momentum.minMs, kmh: momentum.minKmh },
                { ms: momentum.exitMs, kmh: momentum.exitKmh },
              ],
              nowMs: inside ? cursorMs : null,
              seek: ctx.seek,
              nowKmh: cursorIndex >= 0 ? speed[cursorIndex] : null,
              curveFromMs: event.startMs,
              curveToMs: event.endMs,
              shape: gps
                ? cornerShape(gps, momentum.entryMs, momentum.exitMs)
                : undefined,
            },
          });
          // The corrected figure when the track allows it — the hill's free
          // speed taken out, so a downhill corner is not credited with the
          // gravity — and the raw exit/entry otherwise. The drop it was
          // corrected by stands beside it, so the reader can see how much
          // of the raw ratio was the hill: a "−4 m" next to "88 %" says the
          // corner was ridden well on a descent, not coasted.
          // Into the dark block, beside the minimum and the exit (the
          // layout, 2026-12-17), not a box of its own.
          const paceProfile = metrics[metrics.length - 1].profile;
          if (paceProfile)
            paceProfile.retention = `${Math.round(
              100 * (momentum.retentionCorrected ?? momentum.retention),
            )} %`;
          if (momentum.dropM != null && Math.abs(momentum.dropM) >= 0.5)
            metrics.push({
              label: t.event.elevationDrop,
              value: `${momentum.dropM > 0 ? "−" : "+"}${num(Math.abs(momentum.dropM), 1)}`,
              unit: "m",
              Icon: StatDropIcon,
            });
        }
      }
      // The length under the pace's big figure when there is a pace block
      // (the layout, 2026-12-17); a box of its own otherwise.
      const duration = seconds(event.startMs, event.endMs);
      const pace = metrics.find((m) => m.profile)?.profile;
      if (pace) pace.duration = `${duration.value} ${duration.unit}`;
      else metrics.push(duration);
      return {
        title:
          event.direction === "left" ? t.event.curveLeft : t.event.curveRight,
        Icon: event.direction === "left" ? CurveLeftIcon : CurveRightIcon,
        metrics,
      };
    }
    // A drop and a jump look identical to an IMU — airborne, then a landing
    // — so they share every figure and differ only in name and mark.
    case "jump":
    case "drop": {
      const metrics: EventMetric[] = [
        {
          label: t.event.airtime,
          value: num(event.airtimeMs / 1000, 2),
          unit: "s",
        },
      ];
      // Fusion: takeoff speed × airtime — how far the bike flew. The
      // ballistic horizontal estimate, not track distance: in the air the
      // receiver's own distance barely accumulates.
      if (gps) {
        const v = speedAt(event.takeoffMs);
        if (v != null)
          metrics.push({
            label: t.event.distance,
            value: `~${num((v * event.airtimeMs) / 1000, 1)}`,
            unit: "m",
          });
      }
      // The jump read from the pitch (2026-09-27, by request, from
      // R0050's 0:26; rules checked on 191 jumps). The bike's frame is
      // X forward, Y left, Z up, so a positive pitch rate is the nose
      // going DOWN. Only with the forward axis known.
      const pitch = ctx.forwardKnown ? jumpPitch(tMs, ctx.gy, event) : null;
      if (pitch) {
        // How far the bike turned in the air. It mostly follows the arc —
        // a median 3° under 0.2 s, 18° over 0.35 — and across the long
        // jumps more of it went with SOFTER landings (r ≈ −0.45), the
        // bike matched to a landing that falls away.
        metrics.push({
          label: t.event.airRotation,
          value: String(Math.round(Math.abs(pitch.rotationDeg))),
          unit: "°",
          info: t.event.airRotationInfo,
          side:
            pitch.rotationDeg >= 0
              ? { arrow: "down", text: t.event.noseDown }
              : { arrow: "up", text: t.event.noseUp },
        });
      }
      // The lip: the hardest compression in the half second before the
      // wheels left — how hard the jump was loaded, and what the rear had
      // stored to kick back with.
      const lip = windowPeak(tMs, g, event.takeoffMs - 500, event.takeoffMs);
      if (lip != null)
        metrics.push({
          label: t.event.lip,
          value: num(lip, 1),
          unit: "G",
          info: t.event.lipInfo,
        });
      const landing = windowPeak(
        tMs,
        g,
        event.landingMs,
        event.landingMs + 300,
      );
      if (landing != null) {
        // With the reading at the cursor and a bar, as an impact's peak,
        // and under it the wheel that met the ground first.
        const nowPeak =
          cursorIndex >= 0
            ? windowPeak(
                tMs,
                g,
                tMs[cursorIndex] - INSTANT_WINDOW_MS / 2,
                tMs[cursorIndex] + INSTANT_WINDOW_MS / 2,
              )
            : null;
        metrics.push({
          label: t.event.landing,
          value: num(landing, 1),
          unit: "G",
          info: t.event.landingInfo,
          ...(pitch && {
            detail:
              pitch.firstWheel === "front"
                ? t.event.frontFirst
                : pitch.firstWheel === "rear"
                  ? t.event.rearFirst
                  : t.event.bothWheels,
          }),
          ...(nowPeak != null && {
            now: `${num(nowPeak, 1)} G`,
            progress: landing > 0 ? Math.min(1, nowPeak / landing) : 0,
          }),
        });
      }
      // What the jump did to the speed: takeoff to 1.5 s after landing,
      // with the cursor's reading and a bar from the stretch's slowest
      // (empty) to its fastest (full), as the curve's and the braking's.
      if (gps) {
        const exitMs = event.landingMs + JUMP_EXIT_MS;
        const v0 = speedAt(event.takeoffMs);
        const v1 = speedAt(exitMs);
        const range = ctx.speed
          ? windowRange(tMs, ctx.speed, event.takeoffMs, exitMs)
          : null;
        const vNow = cursorIndex >= 0 ? speedAt(tMs[cursorIndex]) : null;
        if (v0 != null && v1 != null) {
          const span = range ? range.max - range.min : 0;
          metrics.push({
            label: t.event.speed,
            value: `${Math.round(v0 * 3.6)} → ${Math.round(v1 * 3.6)}`,
            unit: "km/h",
            ...(range &&
              vNow != null && {
                now: `${Math.round(vNow * 3.6)} km/h`,
                progress:
                  span > 0
                    ? Math.min(1, Math.max(0, (vNow * 3.6 - range.min) / span))
                    : 1,
              }),
          });
        }
      }
      // The same landing as the high-g sensor caught it, over the same
      // 300 ms — its own figure, not the one above corrected: see highg.ts.
      const landingShock = highGNear(ctx.highG, event.landingMs + 100, 200);
      if (landingShock)
        metrics.push({
          label: t.event.landingHighG,
          value: num(landingShock.peakG, 1),
          unit: "G",
        });
      const energy = impactEnergy(
        tMs,
        g,
        event.landingMs,
        event.landingMs + 300,
      );
      if (energy != null)
        metrics.push({
          label: t.event.severity,
          value: String(impactSeverityIndex(energy)),
          unit: "/100",
          info: t.event.severityInfo,
        });
      return event.kind === "drop"
        ? { title: t.event.dropTitle, Icon: DropIcon, metrics }
        : { title: t.event.jumpTitle, Icon: JumpIcon, metrics };
    }
    case "impact": {
      const metrics: EventMetric[] = [];
      const peak = windowPeak(tMs, g, event.timeMs - 150, event.timeMs + 150);
      // An impact IS a spike, so its figure stays the raw peak; the "now"
      // is the highest reading within INSTANT_WINDOW_MS of the cursor
      // rather than one sample — steady as it scrubs, full on the hit
      // itself (2026-09-11).
      if (peak != null) {
        const nowPeak =
          cursorIndex >= 0
            ? windowPeak(
                tMs,
                g,
                tMs[cursorIndex] - INSTANT_WINDOW_MS / 2,
                tMs[cursorIndex] + INSTANT_WINDOW_MS / 2,
              )
            : null;
        metrics.push({
          label: t.event.peak,
          value: num(peak, 2),
          unit: "G",
          ...(nowPeak != null && {
            now: `${num(nowPeak, 2)} G`,
            progress: peak > 0 ? Math.min(1, nowPeak / peak) : 0,
          }),
        });
      }
      // What the high-g sensor read of the same hit, when it caught it:
      // 800 Hz and ±200 g against 416 Hz and ±16 g, so higher on any sharp
      // hit and the only true figure on a clipped one. Beside "Pico" and
      // not in its place — sessions without the sensor have no such number.
      const shock = highGNear(ctx.highG, event.timeMs);
      if (shock)
        metrics.push({
          label: t.event.peakHighG,
          value: num(shock.peakG, 1),
          unit: "G",
        });
      const energy = impactEnergy(
        tMs,
        g,
        event.timeMs - 150,
        event.timeMs + 150,
      );
      if (energy != null)
        metrics.push({
          label: t.event.severity,
          value: String(impactSeverityIndex(energy)),
          unit: "/100",
        });
      // The file's own word for the severity when the dictionary knows it,
      // the raw value when it does not — a new grade would still be shown.
      const severity = event.severity
        ? (t.severity[event.severity as keyof typeof t.severity] ??
          event.severity)
        : null;
      return {
        title: t.event.impactTitle(severity),
        Icon: ImpactIcon,
        metrics,
      };
    }
    case "braking": {
      const metrics: EventMetric[] = [];
      // The deceleration over INSTANT_WINDOW_MS, peak and now alike: the
      // raw forward axis peaked on the trail's hits — of either sign, as
      // windowPeak reads |ax| — and a braking is a sustained pull, not a
      // spike (2026-09-11). The bar fills with the pull; accelerating
      // leaves it empty.
      const axRange = windowRange(tMs, ctx.axMean, event.startMs, event.endMs);
      const decel = axRange ? -axRange.min : null;
      // The average pull over the whole braking (2026-09-27, by request,
      // from R0050's 2:10). Read off the accelerometer and not off the
      // speed, which is what makes it the slope-free figure: an
      // accelerometer does not feel gravity along a slope it rolls down
      // (a bike coasting downhill reads zero forward), so its forward axis
      // is the brakes' and the drag's pull alone, where Δv/Δt is that pull
      // less what the descent gave back. Signed mean, so the moments the
      // wheel skipped and the pull let go count against it.
      const meanAx = windowMean(tMs, ctx.ax, event.startMs, event.endMs);
      const meanDecel = meanAx != null ? Math.max(0, -meanAx) : null;
      if (decel != null && decel > 0) {
        const now = cursorIndex >= 0 ? ctx.axMean[cursorIndex] : null;
        metrics.push({
          label: t.event.brakingMax,
          value: num(decel, 2),
          unit: "G",
          ...(now != null && {
            now: `${num(now, 2)} G`,
            progress: Math.min(1, Math.max(0, -now) / decel),
          }),
        });
      }
      // Fusion: what the braking actually did — the speed it entered and
      // left with, and the ground it took to do it. Read off the speed
      // series rather than the file's own event fields, so a braking WE
      // detect one day carries the same figures.
      if (gps) {
        const v0 = speedAt(event.startMs);
        const v1 = speedAt(event.endMs);
        // With the speed at the cursor and a bar, as the curve's module
        // (by request, 2026-09-27): empty at the braking's slowest, full at
        // its fastest, so it drains as the bike slows through it.
        const range = ctx.speed
          ? windowRange(tMs, ctx.speed, event.startMs, event.endMs)
          : null;
        const vNow = cursorIndex >= 0 ? speedAt(tMs[cursorIndex]) : null;
        if (v0 != null && v1 != null) {
          const span = range ? range.max - range.min : 0;
          metrics.push({
            label: t.event.speed,
            value: `${Math.round(v0 * 3.6)} → ${Math.round(v1 * 3.6)}`,
            unit: "km/h",
            ...(range &&
              vNow != null && {
                now: `${Math.round(vNow * 3.6)} km/h`,
                progress:
                  span > 0
                    ? Math.min(1, Math.max(0, (vNow * 3.6 - range.min) / span))
                    : 1,
              }),
          });
        }
        const dist = gpsDistance(gps, event.startMs, event.endMs);
        if (dist != null)
          metrics.push({
            label: t.event.distance,
            value: String(Math.round(dist)),
            unit: "m",
          });
      }
      metrics.push(seconds(event.startMs, event.endMs));
      // Last of the plain figures, after the duration it is averaged over.
      if (meanDecel != null && meanDecel > 0)
        metrics.push({
          label: t.event.brakingMean,
          value: num(meanDecel, 2),
          unit: "G",
        });
      // Consistency: how much of its peak the braking held on average —
      // R0050's brakings sit at 53–62 %, a final stop that eased into it
      // near 80. A plain figure and not a bar (by request, 2026-09-27): it
      // is the event's own and never moves with the cursor, and a bar on
      // this card reads as the live instant.
      if (decel != null && decel > 0 && meanDecel != null)
        metrics.push({
          label: t.event.brakingConsistency,
          value: String(Math.round(Math.min(1, meanDecel / decel) * 100)),
          unit: "%",
        });
      return { title: t.event.brakingTitle, Icon: BrakingIcon, metrics };
    }
    case "rough_section": {
      const metrics: EventMetric[] = [];
      const rms = windowRms(tMs, g, event.startMs, event.endMs, 1);
      if (rms != null)
        metrics.push({
          label: t.event.vibration,
          value: num(rms, 2),
          unit: "G RMS",
          // The rolling roughness at this instant — the same quantity over a
          // 0.5 s window, so it compares with the section's whole-window RMS.
          ...nowOf(roughness, "G", rms),
        });
      // Fusion: how much pace the ground cost — mean speed inside the
      // section against the stretch of equal length just before it. The
      // first honest cut of a flow figure; the composite Smoothness/Flow
      // scores still wait for real recordings. Skipped when there is less
      // than half a second of "before" to compare against, or when the
      // before-speed is walking pace and the ratio would be noise.
      if (gps) {
        const durMs = event.endMs - event.startMs;
        const beforeFrom = Math.max(tMs[0], event.startMs - durMs);
        if (event.startMs - beforeFrom >= 500) {
          const inside = gpsMeanSpeed(gps, event.startMs, event.endMs);
          const before = gpsMeanSpeed(gps, beforeFrom, event.startMs);
          if (inside != null && before != null && before > 0.5) {
            metrics.push({
              label: t.event.retainedSpeed,
              value: String(Math.round((inside / before) * 100)),
              unit: "%",
            });
          }
        }
      }
      // The speed it was entered and left at (by request, 2026-09-27),
      // with the cursor's reading and a bar from the section's slowest
      // (empty) to its fastest (full), as the braking's and the curve's.
      if (gps) {
        const v0 = speedAt(event.startMs);
        const v1 = speedAt(event.endMs);
        const range = ctx.speed
          ? windowRange(tMs, ctx.speed, event.startMs, event.endMs)
          : null;
        const vNow = cursorIndex >= 0 ? speedAt(tMs[cursorIndex]) : null;
        if (v0 != null && v1 != null) {
          const span = range ? range.max - range.min : 0;
          metrics.push({
            label: t.event.speed,
            value: `${Math.round(v0 * 3.6)} → ${Math.round(v1 * 3.6)}`,
            unit: "km/h",
            ...(range &&
              vNow != null && {
                now: `${Math.round(vNow * 3.6)} km/h`,
                progress:
                  span > 0
                    ? Math.min(1, Math.max(0, (vNow * 3.6 - range.min) / span))
                    : 1,
              }),
          });
        }
      }
      metrics.push(seconds(event.startMs, event.endMs));
      return {
        title: t.event.roughTitle,
        Icon: RoughSectionIcon,
        metrics,
      };
    }
    case "crash": {
      const metrics: EventMetric[] = [];
      // Two modules with a bar (by request, 2026-09-26), so the cursor can
      // be followed through the fall:
      //
      // The DECELERATION, as speed: the speed it was ridden into, a second
      // before the bike began to turn over (the detector's own reading), to
      // the speed when it came to rest; the "agora" is the speed under the
      // cursor, and the bar fills with how much of the entry speed is gone.
      const vIn = speedAt(event.startMs - 1000);
      // The lowest speed over the whole fall, not the one at the instant it
      // came to rest: the receiver lags, and at that instant R0173 still
      // read 13 km/h, a second before 0.
      const range = ctx.speed
        ? windowRange(tMs, ctx.speed, event.startMs, event.endMs)
        : null;
      const vOut = range ? range.min / 3.6 : speedAt(event.endMs);
      if (vIn != null && vOut != null) {
        const vNow = cursorIndex >= 0 ? speedAt(tMs[cursorIndex]) : null;
        // How long it took (by request, 2026-09-26): from the entry reading
        // to the speed first under CRASH_STOPPED_KMH — practically stopped;
        // the last km/h to a true 0 is the receiver settling, and on R0173
        // added a second to a 2.4 s fall.
        let tookMs: number | null = null;
        if (ctx.speed)
          for (
            let i = nearestSampleIndex(tMs, event.startMs - 1000);
            i < tMs.length && tMs[i] <= event.endMs;
            i++
          )
            if (ctx.speed[i] <= CRASH_STOPPED_KMH) {
              tookMs = tMs[i] - (event.startMs - 1000);
              break;
            }
        metrics.push({
          label: t.event.deceleration,
          value: `${Math.round(vIn * 3.6)} → ${Math.round(vOut * 3.6)}`,
          unit: "km/h",
          ...(tookMs != null && {
            detail: t.event.inSeconds(num(tookMs / 1000, 1)),
          }),
          ...(vNow != null && {
            now: `${Math.round(vNow * 3.6)} km/h`,
            progress:
              vIn > 0 ? Math.min(1, Math.max(0, (vIn - vNow) / vIn)) : 0,
          }),
        });
      }
      // The G FORCE: the hardest hit from the tumble to the bike coming to
      // rest — at the main IMU's ±16 G often clipped, and then it says so,
      // "≥ 16" — and the "agora" as an impact's is, the highest reading
      // within INSTANT_WINDOW_MS of the cursor.
      const peak = windowPeak(tMs, g, event.startMs, event.downMs);
      if (peak != null) {
        const nowPeak =
          cursorIndex >= 0
            ? windowPeak(
                tMs,
                g,
                tMs[cursorIndex] - INSTANT_WINDOW_MS / 2,
                tMs[cursorIndex] + INSTANT_WINDOW_MS / 2,
              )
            : null;
        metrics.push({
          label: t.event.impactPeak,
          value: peak >= 15.9 ? `≥ ${num(16, 0)}` : num(peak, 1),
          unit: "G",
          ...(nowPeak != null && {
            now: `${num(nowPeak, 1)} G`,
            progress: peak > 0 ? Math.min(1, nowPeak / peak) : 0,
          }),
        });
      }
      const shock = highGNear(
        ctx.highG,
        (event.startMs + event.downMs) / 2,
        (event.downMs - event.startMs) / 2 + 200,
      );
      if (shock)
        metrics.push({
          label: t.event.peakHighG,
          value: num(shock.peakG, 1),
          unit: "G",
        });
      // How fast the bike turned over: the gyro's norm, peak.
      let rotation = 0;
      for (let i = 0; i < tMs.length; i++) {
        if (tMs[i] < event.startMs) continue;
        if (tMs[i] > event.downMs) break;
        const dps = Math.hypot(ctx.gx[i], ctx.gy[i], gz[i]);
        if (dps > rotation) rotation = dps;
      }
      if (rotation > 0)
        metrics.push({
          label: t.event.rotationMax,
          value: String(Math.round(rotation)),
          unit: "°/s",
        });
      metrics.push({
        label: t.event.timeDown,
        value: num((event.endMs - event.downMs) / 1000, 1),
        unit: "s",
        Icon: StatStopwatchIcon,
      });
      return { title: t.event.crashTitle, Icon: CrashIcon, metrics };
    }
  }
}

/**
 * The analysis screen. Downloads the raw file from Storage (authenticated,
 * RLS-guarded — the browser is the only reader), normalizes it, and holds
 * the interaction state: which series are drawn, the zoom window, and the
 * cursor. Every readout comes from the raw samples via nearestSampleIndex;
 * downsampling only ever touches what is drawn.
 */
/** When an event happened, start to end: a point event is an instant. */
function eventSpanMs(event: ImuEvent): [number, number] {
  switch (event.kind) {
    case "jump":
    case "drop":
      return [event.takeoffMs, event.landingMs];
    case "impact":
      return [event.timeMs, event.timeMs];
    case "crash":
      return [event.startMs, event.downMs ?? event.endMs];
    default:
      return "startMs" in event ? [event.startMs, event.endMs] : [0, 0];
  }
}

/** An event in a line: the pace at the cursor for a corner, as its card's big
 * figure, or else its first figure; then how long it lasted — how far it
 * flew, for a jump, whose first figure is its time. */
function eventSummary(
  metrics: readonly EventMetric[],
  t: ProDictionary["analysis"],
): string {
  const written = (m: EventMetric) =>
    `${m.value}${!m.unit || /^[°/]/.test(m.unit) ? "" : " "}${m.unit ?? ""}`;
  const pace = metrics.find((m) => m.profile)?.profile;
  if (pace && pace.nowKmh != null)
    return [`${Math.round(pace.nowKmh)} km/h`, pace.duration]
      .filter(Boolean)
      .join(" · ");
  const [first, ...rest] = metrics;
  if (!first) return "";
  const second =
    rest.find((m) => m.label === t.event.duration) ??
    (first.label === t.event.airtime
      ? rest.find((m) => m.label === t.event.distance)
      : undefined);
  return [first, second]
    .filter((m) => m != null)
    .map(written)
    .join(" · ");
}

/**
 * The event under the overview's cursor, in place of its card (by request,
 * 2026-12-22): its mark, its name, one line of figures. Beside the cursor it
 * only reads while the cursor follows the hand; pinned, it holds still and
 * the whole of it opens the event on the Events tab, the arrow showing the
 * hover. On touch it is a strip under the plot, a button always.
 */
function EventCallout({
  Icon,
  title,
  summary,
  more,
  onOpen,
  locked = false,
  strip = false,
  className,
}: {
  Icon: ComponentType<{ className?: string }>;
  title: string;
  summary: string;
  /** Events at the same instant besides this one. */
  more: number;
  onOpen: () => void;
  locked?: boolean;
  strip?: boolean;
  className?: string;
}) {
  const t = useProDict().analysis.menus;
  const body = (
    <>
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-[#18191C] text-[#C8F500] dark:bg-white/[0.06]"
      >
        <Icon className="h-4 w-auto max-w-5" />
      </span>
      <span className={cn("min-w-0 text-left", strip && "flex-1")}>
        <span className="flex items-center gap-2">
          <span className="truncate text-base leading-5 font-semibold">
            {title}
          </span>
          {more > 0 && (
            <span className="shrink-0 rounded-full bg-muted px-1.5 text-xs leading-[18px] font-semibold tabular-nums">
              +{more}
            </span>
          )}
        </span>
        <span className="block truncate text-sm leading-[18px] text-muted-foreground tabular-nums">
          {summary}
        </span>
      </span>
    </>
  );
  const box = cn(
    "flex h-14 items-center gap-3 rounded-[18px] border border-border bg-card pl-2.5",
    strip ? "w-full" : "shadow-[0_8px_24px_rgba(16,16,20,0.14)]",
    className,
  );
  if (!strip && !locked) return <div className={cn(box, "pr-4")}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t.openEvent(title)}
      title={strip ? undefined : t.openEvent(title)}
      className={cn(
        box,
        "group/callout pointer-events-auto cursor-pointer pr-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
      )}
    >
      {body}
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border transition-colors group-hover/callout:border-foreground group-hover/callout:bg-foreground group-hover/callout:text-background"
      >
        <ArrowUpRight className="size-4" strokeWidth={2.2} />
      </span>
    </button>
  );
}

/** A stable "no runs" for usePerfectRun, so an empty list is not a new
 * dependency on every render. */
const NO_RUNS: TimedRun[] = [];

const NO_SETUP: SuspensionSetup = {
  values: {},
  label: null,
  bikeId: null,
  bikeType: null,
  motorbike: false,
  open: null,
};

export function ImuSessionAnalysis({
  sessionId,
  storagePath,
  riderName,
  header,
  existingSnapshots,
  mountOrientation = null,
  trim = null,
  trimByTrack = false,
  riderSagStored = true,
  engineFilter = false,
  timedTracks = [],
  trackCandidates = [],
  perfectRun = false,
  layoutEditable = false,
  sessionName = "",
  storedTrack = { id: null, byHand: false },
  indexIsWhole = true,
  suspensionSidesStored = true,
  setup = NO_SETUP,
}: {
  /** The run's bike setup, for the Suspensão tab (2026-12-24). */
  setup?: SuspensionSetup;
  /** The run's name, which names its track when it can (pickTrack). */
  sessionName?: string;
  /** The one track the row keeps for this run (migration 00059), and
   * whether the rider chose it. */
  storedTrack?: { id: string | null; byHand: boolean };
  /** The row's track index already answers for the whole recording
   * (trackIndexIsWhole); when not, it is completed once the file is read. */
  indexIsWhole?: boolean;
  /** The row already says which ends have suspension readings (migration
   * 00060); when not, it is told once the file is read. */
  suspensionSidesStored?: boolean;
  /** The Perfect Run is shown (hasPerfectRun: every Pro account since
   * 2026-11-12). */
  perfectRun?: boolean;
  /** The test copy at /ui2 (by request, 2026-11-12): the cards' order can
   * be changed by dragging, and is kept in this browser. Off on the page. */
  layoutEditable?: boolean;
  /** The row already keeps the file's rider-sag reading (migration
   * 00052); when it does not and the file has one, the page hands it over
   * once, for the setup's history. */
  riderSagStored?: boolean;
  /** The rider's choice in the session's settings: the engine noise filter. */
  engineFilter?: boolean;
  /** The row's id — what a Snapshot made from this recording points at. */
  sessionId: string;
  /** The account's Snapshots, so the dialog on an event's card can say
   * when one already stands on the same stretch instead of making a twin. */
  existingSnapshots: ImuSnapshotTwin[];
  storagePath: string;
  /** An orientation copied from another session (setGroupMountOrientation),
   * used when the file carries none of its own. */
  mountOrientation?: ImuMountOrientation | null;
  /** The session's trim (src/lib/imu/trim.ts), null for the whole
   * recording. The plot shows the trimmed run from 00:00; the scissors on
   * the zoom row open the dialog that sets it. */
  trim?: ImuSessionTrim | null;
  /** The trim came from a timed track's lines, not the scissors. */
  trimByTrack?: boolean;
  /** The account's timed tracks and the recordings each may be passed in
   * (src/lib/imu/track-candidates.ts): the flag beside the scissors. */
  timedTracks?: ImuTimedTrack[];
  trackCandidates?: ImuTrackCandidate[];
  /** Who rode this recording, as recorded on import. It titles the
   * dashboard — the instruments are that person's ride, not a panel with a
   * generic name. Null on sessions imported before the field existed, and
   * then the panel falls back to its old title. */
  riderName: string | null;
  /** The session's identity block, rendered on the server and handed over as
   * a node. It shares a card with the résumé, and the résumé's figures are
   * computed from the file this component parses — so the cards are drawn
   * here, where both halves are in hand. */
  header: ReactNode;
}) {
  // The reader's language: every word on the page comes from the Pro
  // dictionary, and the figures are written the way that language writes
  // them (proNumber) — read once here and handed to whatever runs outside
  // render, describeEvent above all.
  const t = useProDict().analysis;
  const tracksT = useProDict().tracks;
  const locale = useProLocale();
  // The file, downloaded, parsed and read in the bike's frame — the same
  // hook the report page uses, so the two pages never disagree.
  const {
    data,
    whole,
    error: loadError,
  } = useImuSession(storagePath, mountOrientation, trim, engineFilter);
  // The run read against the account's tracks once, for the flag on the
  // zoom row and the ranking in the header.
  const allTimed = useTimedRuns(whole, timedTracks);
  // The run's one track (2026-11-15): the rider's choice, else the one
  // runTrackId picks among those it passes. Everything below reads the run
  // on that track alone — the ranking, the dialog, the Perfect Run, the
  // laps card and the trim — so a run sits in one track's times only.
  const runTrack = allTimed
    ? runTrackId(allTimed.passed, {
        name: sessionName,
        trackId: storedTrack.id,
        trackByHand: storedTrack.byHand,
      })
    : null;
  const timed = useMemo(
    () =>
      allTimed && {
        ...allTimed,
        passed: allTimed.passed.filter((m) => m.track.id === runTrack),
      },
    [allTimed, runTrack],
  );
  // The run's own track first: the trim follows the first track it passes.
  const ownTracksFirst = useMemo(
    () =>
      runTrack
        ? [
            ...timedTracks.filter((t) => t.id === runTrack),
            ...timedTracks.filter((t) => t.id !== runTrack),
          ]
        : timedTracks,
    [timedTracks, runTrack],
  );
  // …kept with the run, written when it differs from the row's — once a run
  // is read, as the trim follows the lines. A track the rider chose stays.
  const trackSynced = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!allTimed || storedTrack.byHand) return;
    if (runTrack === storedTrack.id || trackSynced.current === runTrack) return;
    trackSynced.current = runTrack;
    void setImuSessionTrack({ sessionId, trackId: runTrack, byHand: false });
  }, [allTimed, runTrack, storedTrack.id, storedTrack.byHand, sessionId]);
  // A trimmed run written before the whole recording's index was kept
  // (2026-12-21) gets it here, once: what lets a track drawn later above
  // or below this trim find the run.
  const indexCompleted = useRef(false);
  useEffect(() => {
    if (indexIsWhole || !whole || indexCompleted.current) return;
    const full = buildTrackIndex(whole.gps);
    if (!full) return;
    indexCompleted.current = true;
    void setImuSessionWholeIndex({ sessionId, full });
  }, [indexIsWhole, whole, sessionId]);
  // The same for the ends with suspension readings, for the list's card.
  const sidesTold = useRef(false);
  useEffect(() => {
    if (suspensionSidesStored || !whole || sidesTold.current) return;
    sidesTold.current = true;
    void setImuSessionSuspensionSides({
      sessionId,
      sides: suspensionSidesRead(whole),
    });
  }, [suspensionSidesStored, whole, sessionId]);
  // The Perfect Run of the first track it passes, for the ranking's line
  // and the track dialog's tab — read once, here.
  const perfect = usePerfectRun({
    enabled: perfectRun,
    sessionId,
    riderName,
    motorbike: engineFilter,
    prepared: timed?.prepared ?? null,
    track: timed?.passed[0]?.track ?? null,
    runs: timed?.passed[0]?.runs ?? NO_RUNS,
    tracks: timedTracks,
    candidates: trackCandidates,
    locale,
  });
  const [trimOpen, setTrimOpen] = useState(false);
  // The first track's sector lines where this run crossed them, on the plot
  // and on the map. Each run's (each lap's) crossings, on the whole
  // recording's clock. Shown with the sectors' card — the panel switch
  // "Sectores" ("Voltas" on a circuit) — since 2026-11-23; they had a
  // "Linhas" switch of their own beside "Valores" (2026-11-10).
  const splitTrack = timed?.passed[0] ?? null;
  const splitGates = perfectRun
    ? (splitTrack?.track.definition.splits ?? null)
    : null;
  const splitCrossings = useMemo(() => {
    if (!timed || !splitTrack || !splitGates || splitGates.length === 0)
      return [];
    return splitTrack.runs.flatMap((run) => {
      // The start, each split, the finish: the sectors' edges.
      const bounds = sectorBoundaries(timed.prepared, splitGates, run);
      return bounds ? [bounds] : [];
    });
  }, [timed, splitTrack, splitGates]);
  const splitLines = useMemo<ImuMapLine[]>(
    () => (splitGates ?? []).map((gate) => ({ ...gate, kind: "sector" })),
    [splitGates],
  );

  // The plot opens on the speed (by request, 2026-12-16; it opened on the
  // G force before) — where there is one: a recording without GPS has none,
  // and opens on the G force as ever. `null` until the reader picks, so the
  // default can wait for the file to say whether it has a fix.
  // With readings of the fork or the shock it opens on those instead (by
  // request, 2026-12-26), and the RAW tab adds them to its own six: the ends
  // the list's card names, so a sensor that read nothing opens on nothing.
  const suspensionRead = useMemo<SeriesId[]>(
    () => (whole ? suspensionSidesRead(whole) : []),
    [whole],
  );
  const [seriesChoice, setActiveSeries] = useState<Set<SeriesId> | null>(null);
  const activeSeries: Set<SeriesId> =
    seriesChoice ??
    new Set<SeriesId>(
      suspensionRead.length > 0
        ? suspensionRead
        : [data?.gps ? "speed" : "gforce"],
    );
  // The Telemetria tab keeps its own pick (by request, 2026-12-16): its
  // lanes stack, so it opens on six where the overview opens on one.
  const [telSeriesChoice, setTelSeries] = useState<Set<SeriesId> | null>(null);
  const telSeries: Set<SeriesId> =
    telSeriesChoice ?? new Set<SeriesId>([...suspensionRead, ...TEL_PILL_IDS]);
  /** The optional panels beside the plot — the dashboard and the map, each
   * behind its own switch on the Telemetria heading row. Per session, like
   * the filters: which panels are up is a way of looking, not a setting. */
  // On by default everywhere (by request, 2026-12-16: every panel stands
  // until the rider hides it in "Editar disposição"). Null until chosen.
  const [dashChoice, setDashChoice] = useState<boolean | null>(null);
  const circuitRuns = timed?.passed.find((m) =>
    isLapTrack(m.track.definition),
  )?.runs;
  // Each lap's sector edges (start, each split, finish), for the laps
  // card's accordion (by request, 2026-11-12): the circuit's own lines,
  // null for a lap that misses one. Gated with the Perfect Run.
  const circuitSplits = perfectRun
    ? timed?.passed.find((m) => isLapTrack(m.track.definition))?.track
        .definition.splits
    : undefined;
  const lapSectors = useMemo(() => {
    if (!timed || !circuitRuns || !circuitSplits || circuitSplits.length === 0)
      return null;
    return circuitRuns.map((lap) =>
      sectorBoundaries(timed.prepared, circuitSplits, lap),
    );
  }, [timed, circuitRuns, circuitSplits]);
  // A start-to-finish track's sectors, for the laps card's twin on bike
  // runs (by request, 2026-11-12, "only as splits"): the first track's
  // runs, each cut at its sector lines, and the rider's best in each
  // sector from the Perfect Run. Gated with it, through splitGates.
  const pointRuns =
    !circuitRuns &&
    splitTrack &&
    !isLapTrack(splitTrack.track.definition) &&
    splitGates &&
    splitGates.length > 0
      ? splitTrack.runs
      : null;
  const pointSectors = useMemo(() => {
    if (!timed || !pointRuns || !splitGates) return null;
    return pointRuns.map((run) =>
      sectorBoundaries(timed.prepared, splitGates, run),
    );
  }, [timed, pointRuns, splitGates]);
  // The track popup under the ranking, held here so the laps card's "View
  // larger" opens it on the laps tab (by request, 2026-11-12).
  const [trackPopup, setTrackPopup] = useState<false | TrackDialogTab>(false);
  // The test copy's card order and its edit mode (2026-11-12). Read from
  // and written to this browser; the page itself never reads it.
  const layout = useCardLayout(layoutEditable, OVERVIEW_LAYOUT);
  const overviewSideLayout = useCardLayout(
    layoutEditable,
    OVERVIEW_SIDE_LAYOUT,
  );
  // Each tab's own rows (2026-12-16), kept and reset apart.
  const eventsLayout = useCardLayout(layoutEditable, EVENTS_LAYOUT);
  // The Eventos' map beside all their rows, as the Sectores' (2026-12-18).
  const eventsSideLayout = useCardLayout(layoutEditable, EVENTS_SIDE_LAYOUT);
  const telemetryLayout = useCardLayout(layoutEditable, TELEMETRY_LAYOUT);
  const suspensionLayout = useCardLayout(layoutEditable, SUSPENSION_LAYOUT);
  const pointSectorsLayout = useCardLayout(
    layoutEditable,
    POINT_SECTORS_LAYOUT,
  );
  const lapSectorsLayout = useCardLayout(layoutEditable, LAP_SECTORS_LAYOUT);
  // The Sectores' map beside all their rows, a card of an outer row as
  // the Telemetria's map is (by request, 2026-12-18): moved and sized the
  // same way, edited with the tab's own rows.
  const sectorsSideLayout = useCardLayout(layoutEditable, SECTORS_SIDE_LAYOUT);
  const lapSectorsSideLayout = useCardLayout(
    layoutEditable,
    LAP_SECTORS_SIDE_LAYOUT,
  );
  // The telemetry's lanes, each its own height (2026-12-16), kept beside
  // the tab's rows and put back by its reset.
  const laneHeightsRaw = useSyncExternalStore(
    subscribeOrder,
    () => (layoutEditable ? readStored(LANE_HEIGHTS_KEY) : ""),
    () => "",
  );
  const laneHeights = useMemo(
    () => parseLaneHeights(laneHeightsRaw),
    [laneHeightsRaw],
  );
  const dashOn = dashChoice ?? true;
  const [mapOn, setMapOn] = useState(true);
  // The laps card, or on a start-to-finish track its sectors card, on by
  // default like the other panels (by request, 2026-12-16), on the row
  // under the plot. Null until the rider chooses.
  const [lapsChoice, setLapsChoice] = useState<boolean | null>(null);
  const lapsOn = lapsChoice ?? true;
  const splitsOn = lapsOn;
  // The sectors drawn on the plot — the lines, their numbers and the times
  // above — shown or hidden from the plot's own foot (by request,
  // 2026-12-20). Off by default (by request, the same day).
  const [plotSectorsOn, setPlotSectorsOn] = useState(false);
  const setLapsOn = (next: (on: boolean) => boolean) =>
    setLapsChoice(next(lapsOn));
  /** The event kinds drawn on the plot and read in the panel. "Mostrar
   * eventos" is not a switch of its own but this set's emptiness: unticking
   * it clears the filters, ticking it fills them, and ticking one kind with
   * the set empty shows events again with just that kind (by request — a
   * filter must be reachable directly, not through the master first).
   *
   * Opens on the curves alone (by request, 2026-09-10): with every kind on,
   * a downhill run's plot is a wall of eighty tabs and five colours before
   * the trace has been looked at, and the curves are the events the
   * momentum work is about. The others are one tick away. */
  // …and the high-g shocks: three marks on a run are not the wall the
  // app's own events are, and they are the reason the second sensor is on
  // the bike. The kind is in the set from the start — the file is still
  // loading when this state is born — and counts for nothing on a file
  // without the sensor (kindsOn), where it has no switch either.
  // Crashes on from the start too (2026-09-26): rare, and the first thing
  // a rider who fell wants to find.
  // Since 2026-12-17 (by request) the page opens on curves, jumps and
  // braking instead — the three the events view is read for; crashes and
  // the high-g shocks are one tick away like the rest.
  // The Events tab keeps a choice of its own (by request, 2026-12-18):
  // picking kinds there leaves the overview's plot as it was, and back.
  // Since 2026-12-18 (by request) the overview and the telemetry open with
  // no events at all, a tick in the menu away; the Events tab keeps its
  // three. Since 2026-12-22 (by request) the two open on the curves again.
  const [overviewKinds, setOverviewKinds] = useState<Set<string>>(
    () => new Set(["curve"]),
  );
  const [eventsTabKinds, setEventsTabKinds] = useState<Set<string>>(
    () => new Set(["curve", "jump", "braking"]),
  );
  const [windowMs, setWindowMs] = useState<[number, number] | null>(null);
  // Where the rider put the cursor; until then it stands at the start of
  // what the plot shows (below), so the page opens with a reading.
  const [pickedCursorMs, setCursorMs] = useState<number | null>(null);
  /** Whether the chart has the cursor pinned (its double-click lock). The
   * chart owns the lock; this is a copy for the map's seek to consult. */
  const [cursorLocked, setCursorLocked] = useState(false);
  /** The section on screen (2026-12-16): the overview, or one of the views
   * built so far. */
  const [tab, setTab] = useState<SessionTabId>("overview");
  /** The sector the Sectores tab shows (2026-12-22: held here, so the
   * overview's "where I lost time" can open the tab on one). */
  const [pickedSector, setPickedSector] = useState(0);
  const openSector = (sector: number) => {
    setPickedSector(sector);
    setTab("sectors");
    // Two frames: the tab's cards are drawn by then.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        document
          .querySelector("[data-sector-table]")
          ?.scrollIntoView({ behavior: "smooth", block: "start" }),
      ),
    );
  };
  // Every switch, card and mark reads the choice of the tab on screen —
  // one tab shows at a time, so the two never meet on the page.
  const activeKinds = tab === "events" ? eventsTabKinds : overviewKinds;
  const setActiveKinds =
    tab === "events" ? setEventsTabKinds : setOverviewKinds;
  const hasHighG = data?.highG != null;
  const kindsOn = (kinds: ReadonlySet<string>) =>
    [...kinds].some((kind) => kind !== HIGHG_KIND || hasHighG);
  const eventsOn = kindsOn(activeKinds);
  /** The value pills on the plot, by the cursor's hand. Off by default (by
   * request): the reading panel already answers the cursor, and the pills
   * are the opt-in extra for tracing one line closely. */
  const [valuesOn, setValuesOn] = useState(false);
  /** The Telemetria tab's own (by request, 2026-12-22). On by default: a
   * window under 1500 px has no reading panel beside the lanes, and the
   * pills are then the only answer to the cursor. */
  const [telValuesOn, setTelValuesOn] = useState(true);
  /** The Events tab's reading card, scrolled to when an event is picked on
   * the distribution (by request, 2026-12-18), as an anchor would. */
  const readingRef = useRef<HTMLDivElement | null>(null);
  /** The event last picked on the distribution: the page scrolls to ITS
   * card, which keeps its place in the list (by request, 2026-12-18: a
   * braking picked inside a corner stays under the corner's card, and the
   * scroll goes down to it). */
  const [pickedEvent, setPickedEvent] = useState<object | null>(null);
  /** The picked event's stretch, for the Events tab's map to frame. */
  const [mapFocus, setMapFocus] = useState<{
    fromMs: number;
    toMs: number;
  } | null>(null);
  const pickEvent = (
    ms: number,
    event: object | null = null,
    span: [number, number] = [ms, ms],
  ) => {
    setPickedEvent(event);
    setMapFocus({ fromMs: span[0], toMs: span[1] });
    setCursorMs(ms);
    // Two frames: the cards for the new instant are drawn by then.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const root = readingRef.current;
        const target =
          root?.querySelector<HTMLElement>("[data-picked-event]") ?? root;
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
      }),
    );
  };

  /** The Events tab on the event under the cursor: its kind, and those of
   * the others at that instant, switched on there, its card scrolled to and its stretch framed on the map. A shock
   * has no event of its own, only its kind. */
  const openEvent = (
    ms: number,
    kinds: readonly string[],
    event: ImuEvent | null,
  ) => {
    setEventsTabKinds((prev) =>
      kinds.every((kind) => prev.has(kind))
        ? prev
        : new Set([...prev, ...kinds]),
    );
    setTab("events");
    pickEvent(ms, event, event ? eventSpanMs(event) : undefined);
  };

  /** The map column's width on desktop — dragged by the handle on the
   * chart/map edge. The value rides a custom property because the grid only
   * exists from `lg` up, and an inline style cannot carry a breakpoint. */
  const [mapWidth, setMapWidth] = useState(MAP_DEFAULT_W);
  /** The map card's height on a phone — dragged by the grip under the map.
   * Same custom-property route as the width: the height applies below
   * `lg` only, where the map is stacked, and from `lg` it fills the row. */
  const [mapHeight, setMapHeight] = useState(MAP_DEFAULT_H);
  const [heightActive, setHeightActive] = useState(false);
  const heightDragRef = useRef<{
    pointerId: number;
    startY: number;
    startH: number;
  } | null>(null);
  /** Held true through a drag, so the handle stays in its grabbed colour
   * while the pointer wanders off it — a drag keeps the pointer captured,
   * and the bar going grey mid-gesture would say the grip had been lost. */
  const [splitActive, setSplitActive] = useState(false);
  /** A mouse is over the handle. State and not `group-hover:`, because
   * `hover:` in this build is NOT wrapped in `@media (hover: hover)` —
   * measured in the generated CSS on 2026-08-25 — so a touch would leave
   * the bar stuck black. Gating on `pointerType` is the hand-written
   * version of the media query the utility does not carry. */
  const [splitHover, setSplitHover] = useState(false);
  const splitRef = useRef<HTMLDivElement>(null);
  // The test copy measures the row of cards to share its line out.
  const [cardRowEl, setCardRowEl] = useState<HTMLDivElement | null>(null);
  const cardRowRef = useCallback((el: HTMLDivElement | null) => {
    splitRef.current = el;
    setCardRowEl(el);
  }, []);
  const cardLineW = useLineWidth(cardRowEl, layoutEditable);
  const splitDragRef = useRef<{
    pointerId: number;
    startX: number;
    startW: number;
    maxW: number;
  } | null>(null);

  /**
   * The reading's own split: how much of it the channels take, leaving the
   * rest to the events. `null` is the rest state and means "halves" — the
   * property is then written as `1fr`, so the untouched panel is the 50/50 it
   * always was and a double click can put it back there exactly.
   *
   * It matters more than a preference: each half lays its cards out with
   * `auto-fill`, so the width given here is what decides whether that half
   * runs in one column or two. The split is the control for the density.
   */
  const [readWidth, setReadWidth] = useState<number | null>(null);
  const [readActive, setReadActive] = useState(false);
  const [readHover, setReadHover] = useState(false);
  const readGridRef = useRef<HTMLDivElement>(null);
  const readLeftRef = useRef<HTMLDivElement>(null);
  const readDragRef = useRef<{
    pointerId: number;
    startX: number;
    startW: number;
    maxW: number;
  } | null>(null);

  const summary = useMemo(() => (data ? sessionSummary(data) : null), [data]);
  // Trimmed to a track's lines, the duration is the run's time — the lines'
  // interval, as the flag shows it.
  // Time spent in rough sections, the header's "Acidentado".
  const roughMs = useMemo(
    () =>
      (data?.events ?? []).reduce(
        (sum, e) =>
          e.kind === "rough_section" ? sum + (e.endMs - e.startMs) : sum,
        0,
      ),
    [data],
  );
  const durationText = summary
    ? formatDurationMillis(
        trimByTrack && trim ? trim.endMs - trim.startMs : summary.durationMs,
      )
    : "";
  /** The events column's high-water mark, px: the tallest its cards have
   * stood since the session opened or the column last changed width. The
   * column never goes shorter, so the page does not jump as cards of
   * different heights come and go (2026-09-28). */
  const [eventsInner, setEventsInner] = useState<HTMLDivElement | null>(null);
  const [eventsMinH, setEventsMinH] = useState(0);
  useEffect(() => {
    if (!eventsInner) return;
    let width = eventsInner.offsetWidth;
    let max = 0;
    const observer = new ResizeObserver(() => {
      const w = eventsInner.offsetWidth;
      const h = eventsInner.offsetHeight;
      // A new width reflows every card, so the mark starts again from what
      // stands now; otherwise it only ever rises.
      if (Math.abs(w - width) > 1) {
        width = w;
        max = h;
      } else if (h > max) {
        max = h;
      } else return;
      setEventsMinH(max);
    });
    observer.observe(eventsInner);
    return () => observer.disconnect();
  }, [eventsInner, sessionId]);

  const gForce = useMemo(() => (data ? gForceOf(data) : null), [data]);
  // The session as a Snapshot reads it — its track and the speed the
  // figures come from — made once, for the "Snapshot" button on an event's
  // card to turn that event into gates without rereading the file.
  const snapshotSession = useMemo(
    () => (data?.gps ? prepareSnapshotSession(data) : null),
    [data],
  );
  // The whole recording's path with its ground covered, for the track's
  // length (2026-12-21).
  const wholeTrack = useMemo(
    () => (whole?.gps ? trackOf(whole.gps) : null),
    [whole],
  );
  // The other sessions a comparison has read, kept while this page stands
  // (2026-09-20): from one corner of a trail to the next the candidates
  // barely change, and their download — a megabyte each, measured; reading
  // one takes ~30 ms — is the whole cost of opening "Comparar". So the
  // first corner pays it and the rest open at once. This session is never
  // downloaded at all: it is already in hand. Promises and not results, so
  // two openings share one download; a failure is forgotten, to be tried
  // again; and the oldest goes past SNAPSHOT_CACHE_MAX, at ~5 MB a session.
  const [snapshotCache] = useState(
    () => new Map<string, ReturnType<ImuSnapshotSessionLoader>>(),
  );
  const loadSnapshotSession = useCallback<ImuSnapshotSessionLoader>(
    (candidate) => {
      if (candidate.id === sessionId && snapshotSession)
        return Promise.resolve({ data: snapshotSession });
      const key = JSON.stringify([
        candidate.storagePath,
        candidate.trim,
        candidate.mountOrientation,
      ]);
      const hit = snapshotCache.get(key);
      if (hit) return hit;
      const loading = loadImuSession(
        candidate.storagePath,
        candidate.mountOrientation,
        candidate.trim,
        locale,
      ).then((result) =>
        result.data === null
          ? { data: null, error: result.error }
          : { data: prepareSnapshotSession(result.data) },
      );
      snapshotCache.set(key, loading);
      void loading.then((result) => {
        if (result.data === null) snapshotCache.delete(key);
      });
      while (snapshotCache.size > SNAPSHOT_CACHE_MAX)
        snapshotCache.delete(snapshotCache.keys().next().value!);
      return loading;
    },
    [sessionId, snapshotSession, snapshotCache, locale],
  );

  /** The fork and the shock on the IMU timeline, each with the unit its
   * file allows — apart from seriesValues because the unit travels too. */
  // The Sharp IR fork's experimental median (2026-11-25): Dev info only, and
  // only on a fork whose LIN1 says infrared. Off, the fork is the firmware's
  // median as before; on, the RAW through Median N (sharp-median.ts).
  // With "mm" on, the readings then go through the 3.3 V table to the
  // distance to the target; outside the table they are holes in the line.
  const adminUi = useAdminUi();
  const sharp = useSharpPrefs();
  const forkInfrared = data?.suspension?.fork?.sensor?.infrared === true;
  const sharpOn = adminUi && forkInfrared;
  const sharpWindow = sharpOn ? sharp.window : 0;
  const sharpMm = sharpOn && sharp.mm;
  const suspension = useMemo(() => {
    const s = data?.suspension;
    if (!data || !s) return null;
    const tMs = data.channels.tMs;
    let forkReadings: ArrayLike<number> | undefined =
      s.fork && sharpWindow > 0
        ? sharpMedianRaw(s.fork, sharpWindow)
        : undefined;
    if (s.fork && sharpMm) {
      const table = sharpTableFor(data.startedAtMs);
      forkReadings = Float64Array.from(
        forkReadings ?? s.fork.medianRaw,
        (raw) => sharpRawToMm(raw, table),
      );
    }
    // An infrared shock as travel (2026-12-25), as the Suspensão tab reads
    // it; its raw reading when that cannot be told — never on the linear
    // sensor's assumed scale.
    const shockTravel = s.shock?.sensor?.infrared
      ? infraredTravel(s.shock, data.channels, data.startedAtMs)
      : null;
    return {
      fork: s.fork
        ? suspensionSeries(tMs, s.fork, undefined, forkReadings, sharpMm)
        : null,
      shock: s.shock
        ? shockTravel
          ? {
              ...suspensionSeries(
                tMs,
                { ...s.shock, tMs: shockTravel.tMs },
                undefined,
                shockTravel.mm,
                true,
              ),
              travel: true,
            }
          : suspensionSeries(
              tMs,
              s.shock,
              s.shock.sensor?.infrared ? undefined : SHOCK_ASSUMED_SCALE,
            )
        : null,
    };
  }, [data, sharpWindow, sharpMm]);

  /** Which suspension sensors gave no usable signal, for the warning by
   * their names (by request, 2026-12-22). */
  const noSignal = useMemo(() => {
    const s = data?.suspension;
    return {
      fork: s?.fork ? suspensionStuckAtEnd(s.fork) : false,
      shock: s?.shock ? suspensionStuckAtEnd(s.shock) : false,
    };
  }, [data]);

  const seriesValues = useMemo(() => {
    if (!data || !gForce) return null;
    const { tMs, ax, ay, az, gx, gy, gz } = data.channels;
    // Derived series computed once per file, on read — the raw channels are
    // inputs, never rewritten. Speed exists only when the file carries a GPS
    // track; every consumer below goes through availableSeriesDefs, which is
    // what keeps a missing entry from ever being read.
    // The forward axis is only forward once the mounting yaw is applied;
    // until then the speed is the GPS's own straight line between fixes.
    const speed = data.gps
      ? fusedSpeedKmhSeries(tMs, data.mounting?.applied ? ax : null, data.gps)
      : null;
    const values: Partial<Record<SeriesId, ArrayLike<number>>> = {
      gforce: gForce,
      ax,
      ay,
      az,
      gx,
      gy,
      gz,
      roughness: roughnessSeries(tMs, gForce),
      jerk: jerkSeries(tMs, gForce),
      // The lean needs the roll about the bike's FORWARD and the yaw about
      // its UP, which gx and gz only are once the frame is aligned;
      // unaligned, or without a track, it falls back to the accelerometer's
      // tilt.
      lean: leanSeries(
        tMs,
        ay,
        az,
        data.aligned ? gx : null,
        data.aligned ? gz : null,
        speed,
      ),
      pitch: pitchSeries(tMs, ax, ay, az),
    };
    if (data.gps && speed) {
      values.speed = speed;
      values.altitude = altitudeMSeries(tMs, data.gps);
    }
    if (suspension?.fork) values.fork = suspension.fork.values;
    if (suspension?.shock) values.shock = suspension.shock.values;
    return values as Record<SeriesId, ArrayLike<number>>;
  }, [data, gForce, suspension]);

  /** The estimated pitch, the dashboard's second attitude — not a chart
   * series, so it lives beside seriesValues rather than inside it. */
  /** The cards' readings of an instant, over INSTANT_WINDOW_MS: the
   * corner's force and the flattened forward axis. Not chart series, so
   * beside seriesValues rather than inside it. */
  const instantSeries = useMemo(() => {
    if (!data || !seriesValues) return null;
    const { tMs, ax, gz } = data.channels;
    const speed = seriesValues.speed ?? null;
    return {
      // The yaw is about the bike's up only once the frame is aligned —
      // the lean's own condition.
      cornerG: data.aligned && speed ? corneringGSeries(tMs, speed, gz) : null,
      axMean: centredMeanSeries(tMs, ax, INSTANT_WINDOW_MS),
    };
  }, [data, seriesValues]);

  /** The corners in time order — each one's momentum window is bounded by
   * its neighbours, so the cards read the list rather than the event. */
  const sessionCurves = useMemo(
    () =>
      data
        ? data.events.filter(
            (e): e is Extract<ImuEvent, { kind: "curve" }> =>
              e.kind === "curve",
          )
        : [],
    [data],
  );

  /**
   * How far each event's card reaches past the event itself, in session ms
   * (by request, 2026-09-10 — scrubbing along an event, the card vanished
   * the instant the thumb overshot an edge, and the panel flickered between
   * a card and a blank).
   *
   * Every kind gets EVENT_REACH_MS each side and nothing more — a curve's
   * momentum window was tried as its reach and carried the card over the
   * straight after the corner, which is not what a margin is for. Past the
   * reach the panel blanks, as it always did. When several events are
   * within reach the nearest wins, and one the instant is inside wins
   * outright (see cursorHits).
   */
  const eventReaches = useMemo(() => {
    const reaches = new Map<ImuEvent, readonly [number, number]>();
    if (!data) return reaches;
    for (const event of data.events) {
      switch (event.kind) {
        case "jump":
        case "drop":
          reaches.set(event, [
            event.takeoffMs - EVENT_REACH_MS,
            event.landingMs + EVENT_REACH_MS,
          ]);
          break;
        case "impact":
          reaches.set(event, [
            event.timeMs - EVENT_REACH_MS,
            event.timeMs + EVENT_REACH_MS,
          ]);
          break;
        default:
          reaches.set(event, [
            event.startMs - EVENT_REACH_MS,
            event.endMs + EVENT_REACH_MS,
          ]);
      }
    }
    return reaches;
  }, [data]);

  const pitchValues = useMemo(() => {
    if (!data) return null;
    const { tMs, ax, ay, az } = data.channels;
    return pitchSeries(tMs, ax, ay, az);
  }, [data]);

  const vibrationValues = useMemo(() => {
    if (!data) return null;
    if (data.unfilteredVibrationG) return data.unfilteredVibrationG;
    const { tMs, ax, ay, az } = data.channels;
    return vibrationSeries(tMs, ax, ay, az);
  }, [data]);

  /**
   * The rider-sag step's pitch (firmware V18, SAG1), in the frame the page
   * reads everything in — ORI1, the empty bike — so it lands on the pitch
   * series' own scale. A reference for looking only (by request,
   * 2026-10-27): no figure, event or metric reads it, and the pitch the
   * dashboard and the report use stays the empty bike's.
   */
  const sagPitchDeg = useMemo(
    () =>
      data
        ? (riderAttitude(data.riderSag, data.orientation)?.pitchDeg ?? null)
        : null,
    [data],
  );
  /** The pitch drawn against the rider-sag attitude instead of the empty
   * bike's: 0 is the bike as it stands with the rider on. Off by default. */
  const [pitchFromSag, setPitchFromSag] = useState(false);
  /** The rider-sag attitude as a dashed line across the pitch trace. */
  const [sagLineOn, setSagLineOn] = useState(true);
  /** The series as shown — the pitch shifted when it is read from the
   * sag; every other series, and the dashboard's pitch, as computed. */
  const shownValues = useMemo(() => {
    if (!seriesValues) return null;
    if (!pitchFromSag || sagPitchDeg == null) return seriesValues;
    const pitch = seriesValues.pitch;
    const shifted = new Float32Array(pitch.length);
    for (let i = 0; i < pitch.length; i++) shifted[i] = pitch[i] - sagPitchDeg;
    return { ...seriesValues, pitch: shifted };
  }, [seriesValues, pitchFromSag, sagPitchDeg]);

  // A session imported before its row kept the reading: hand it over once,
  // for the setup's history. Fire and forget — a failure costs a line in
  // the history and nothing on this page.
  const sagRecorded = useRef(false);
  useEffect(() => {
    if (riderSagStored || sagRecorded.current || !data) return;
    const riderSag = storedRiderSag(data.riderSag, data.orientation);
    if (!riderSag) return;
    sagRecorded.current = true;
    void recordImuSessionRiderSag({ sessionId, riderSag });
  }, [data, riderSagStored, sessionId]);

  /**
   * What each channel did across this session: its extremes, its mean, and
   * the biggest magnitude it reached — the last being the full end of that
   * channel's gauge.
   *
   * Per channel and not one number for all of them: a gyro reads in hundreds
   * of °/s where an accelerometer reads in single g, and a shared scale would
   * flatten every accelerometer row to nothing. Per session and not global,
   * for the reason the G force gauge already carries: two recordings are not
   * on the same scale.
   *
   * The WHOLE session and not the chart's visible window, decided with the
   * owner: the gauge beside these numbers is anchored to the session's peak,
   * so a min/max that moved with the zoom would have the card describing two
   * different populations at once. The cost is stated and accepted — zoomed
   * into a stretch, the three figures still speak for the whole recording.
   *
   * One pass for the four: they read the same array, and a channel is up to
   * hundreds of thousands of samples long.
   */
  const seriesStats = useMemo(() => {
    if (!shownValues) return null;
    const stats = {} as Record<
      SeriesId,
      { min: number; max: number; avg: number; peak: number }
    >;
    for (const def of SERIES_DEFS) {
      const values = shownValues[def.id];
      if (!values) continue; // speed, in a file without GPS
      let min = Infinity;
      let max = -Infinity;
      let sum = 0;
      let peak = 0;
      for (let i = 0; i < values.length; i++) {
        const v = values[i];
        if (v < min) min = v;
        if (v > max) max = v;
        sum += v;
        const magnitude = Math.abs(v);
        if (magnitude > peak) peak = magnitude;
      }
      // An empty channel would leave the sentinels in place, and ±Infinity
      // printed in a card is worse than a zero.
      stats[def.id] = values.length
        ? { min, max, avg: sum / values.length, peak }
        : { min: 0, max: 0, avg: 0, peak: 0 };
    }
    // The top speed is the receiver's, the "Vel. máx" tile's figure
    // (2026-12-22): between two fixes the plotted curve is the
    // accelerometer's estimate and can overshoot both — R0103 drew 58.7
    // between fixes of 40.8 and 46.2, its fastest fix being 48.2. The gauge
    // keeps the curve's own peak, so its needle never leaves the scale.
    if (stats.speed && summary?.maxSpeedKmh != null)
      stats.speed.max = summary.maxSpeedKmh;
    return stats;
  }, [shownValues, summary]);

  if (loadError) {
    // Written on screen with the whole message — the garage rule.
    return (
      <SessionCards header={header}>
        <p className="px-5 py-5 text-sm text-destructive sm:px-6">
          {loadError}
        </p>
      </SessionCards>
    );
  }
  if (
    !data ||
    !summary ||
    !seriesValues ||
    !shownValues ||
    !seriesStats ||
    !gForce ||
    !pitchValues
  ) {
    return (
      <SessionCards header={header}>
        <p className="py-10 text-center text-sm text-muted-foreground">
          {t.loading}
        </p>
      </SessionCards>
    );
  }

  const tMs = data.channels.tMs;
  const sampleRateHz = data.sampleRateHz;
  const full: [number, number] = [tMs[0], data.durationMs];
  const win = windowMs ?? full;
  // The needle on the plot from the first visit (by request, 2026-11-12):
  // at the start of the visible window until the rider moves it, so the
  // reading cards stand from the first look instead of a prompt.
  const cursorMs = pickedCursorMs ?? win[0];
  // A circuit's laps across the top of the plot.
  const lapBand = circuitRuns
    ? lapMarks(circuitRuns, trim?.startMs ?? 0, win).map((mark) => ({
        key: String(mark.lap),
        label: tracksT.lap(mark.lap),
        // A stopwatch's hundredths: the band is read at a glance.
        time: formatDurationMillis(mark.durationMs).slice(0, -1),
        from: mark.from,
        to: mark.to,
        center: mark.center,
        startsInView: mark.startsInView,
      }))
    : undefined;
  const zoomed = win[0] > full[0] || win[1] < full[1];
  // The sector lines on the plot's x, numbered as the editor numbers them.
  const splitMarks =
    splitsOn && plotSectorsOn && splitCrossings.length > 0
      ? splitCrossings.flatMap((bounds, r) =>
          bounds
            .slice(1, -1)
            .map((ms, i) => ({
              key: `${r}-${i}`,
              label: String(i + 1),
              x: (ms - (trim?.startMs ?? 0) - win[0]) / (win[1] - win[0]),
            }))
            .filter((mark) => mark.x >= 0 && mark.x <= 1),
        )
      : undefined;
  // Each sector's time above the plot, and how far it is off the rider's
  // best there — the Perfect Run's best sectors (by request, 2026-11-10).
  const bestSectors =
    perfect?.status === "ready" ? perfect.result.sectors : null;
  const sectorBand =
    splitsOn && plotSectorsOn && splitCrossings.length > 0
      ? splitCrossings.flatMap((bounds, r) => {
          const span = win[1] - win[0];
          const shift = trim?.startMs ?? 0;
          return bounds.slice(0, -1).flatMap((from, i) => {
            const to = bounds[i + 1];
            const a = from - shift;
            const b = to - shift;
            if (b <= win[0] || a >= win[1]) return [];
            const ms = to - from;
            const best =
              bestSectors && bestSectors.length === bounds.length - 1
                ? bestSectors[i].bestMs
                : null;
            const delta = best != null ? ms - best : null;
            return [
              {
                key: `${r}-${i}`,
                label: `S${i + 1}`,
                time: `${(ms / 1000).toFixed(2)} s`,
                // Within a millisecond, or faster (a reading the Perfect
                // Run left out): this run holds the sector's best.
                best: delta != null && delta < 1,
                delta:
                  delta != null && delta >= 1
                    ? `+${(delta / 1000).toFixed(2)} s`
                    : null,
                from: (Math.max(a, win[0]) - win[0]) / span,
                to: (Math.min(b, win[1]) - win[0]) / span,
                center: ((a + b) / 2 - win[0]) / span,
                startsInView: a > win[0],
              },
            ];
          });
        })
      : undefined;

  // The series with their words joined on, in the reader's language — the
  // list every consumer below reads.
  const seriesDefs: LabelledSeriesDef[] = SERIES_DEFS.filter(
    (def) => !SUSPENSION_SERIES_IDS.has(def.id) || seriesValues[def.id],
  ).map((def) => {
    if (def.id !== "fork" && def.id !== "shock")
      return { ...def, ...t.series[def.id] };
    const side = suspension?.[def.id];
    const words = t.series[def.id];
    return {
      ...def,
      label: words.label,
      description: words.description,
      unit: side?.unit ?? def.unit,
      noSignal: noSignal[def.id],
      // Travel from the mounted zero reads differently from the rod's
      // position along the sensor; the summary says which it is.
      // Dev info's Sharp distance: not the rod's position, so said apart.
      summary: noSignal[def.id]
        ? t.noSignal.summary
        : def.id === "fork" && sharpMm
          ? "Distância ao alvo · LUT 3,3 V"
          : side?.travel
            ? words.summaryTravel
            : side?.unit === "ADC"
              ? words.summaryRaw
              : side?.scaleAssumed
                ? words.summaryAssumed
                : words.summary,
    };
  });
  // The GPS series are real pills only when this file recorded a track;
  // without one they stay the disabled pills they always were, with their
  // "no data" hint.
  const hasGps = data.gps != null;
  const availableSeriesDefs = seriesDefs.filter(
    (def) => !GPS_SERIES_IDS.has(def.id) || hasGps,
  );
  const activeSeriesDefs = availableSeriesDefs.filter((def) =>
    activeSeries.has(def.id),
  );
  const kindDefs = data.highG
    ? [...EVENT_KIND_DEFS, HIGHG_KIND_DEF]
    : EVENT_KIND_DEFS;
  const activeKindDefs = kindDefs.filter((def) => activeKinds.has(def.kind));
  // JSX will not take an indexed expression as a component name, so the sole
  // active kind is hoisted to a capitalised binding.
  const soleKind = activeKindDefs.length === 1 ? activeKindDefs[0] : null;

  const chartSeries: ImuChartSeries[] = activeSeriesDefs.map((def) => ({
    id: def.id,
    label: def.label,
    color: def.color,
    values: shownValues[def.id],
    unit: def.unit,
    decimals: seriesDecimals(def.unit),
    // The fork and the shock on one axis when both read in the same unit,
    // so the shock's shorter sensor reads shorter (by request, 2026-11-22).
    ...(SUSPENSION_SERIES_IDS.has(def.id) && {
      scaleGroup: `suspension-${def.unit}`,
    }),
    // The rider-sag attitude across the pitch: at its own angle, or at 0
    // when the pitch is read from it.
    ...(def.id === "pitch" &&
      sagLineOn &&
      sagPitchDeg != null && {
        reference: {
          value: pitchFromSag ? 0 : sagPitchDeg,
          label: t.sag.line,
        },
      }),
  }));
  const pitchOn = activeSeries.has("pitch") && sagPitchDeg != null;

  const cursorIndex = cursorMs != null ? nearestSampleIndex(tMs, cursorMs) : -1;
  // The filters hold here too, not just on the plot: a kind switched off is
  // off everywhere, and a card describing an event the chart is not drawing
  // was the one place the switch did not mean what it says.
  //
  // Within REACH and not only inside: a card stands a little before and
  // after its event (eventReaches), so a thumb overshooting a corner's edge
  // does not blank the panel. Events the instant is inside come first, by
  // kind; the ones it is merely near follow, nearest first.
  const cursorHits = (
    cursorIndex >= 0
      ? eventsNear(
          data.events,
          tMs[cursorIndex],
          (event) => eventReaches.get(event) ?? [0, -1],
        )
      : []
  )
    .filter(({ event }) => eventsOn && activeKinds.has(event.kind))
    .sort((a, b) =>
      a.offsetMs === 0 && b.offsetMs === 0
        ? EVENT_PRIORITY[a.event.kind] - EVENT_PRIORITY[b.event.kind]
        : Math.abs(a.offsetMs) - Math.abs(b.offsetMs),
    );
  const cursorEvents = cursorHits.map((hit) => hit.event);
  const primaryEvent = cursorEvents[0] ?? null;
  const primaryOffsetMs = cursorHits[0]?.offsetMs ?? 0;
  const eventContext: EventContext = {
    tMs,
    ax: data.channels.ax,
    ay: data.channels.ay,
    gx: data.channels.gx,
    gy: data.channels.gy,
    gz: data.channels.gz,
    g: gForce,
    lean: seriesValues.lean,
    roughness: seriesValues.roughness,
    cornerG: instantSeries?.cornerG ?? null,
    axMean: instantSeries?.axMean ?? data.channels.ax,
    gps: data.gps,
    speed: seriesValues.speed ?? null,
    curves: sessionCurves,
    highG: data.highG,
    forwardKnown: data.mounting?.applied ?? false,
    cursorIndex,
    seek: {
      locked: cursorLocked,
      onCursor: setCursorMs,
      onLock: setCursorLocked,
    },
  };
  const primaryDesc = primaryEvent
    ? describeEvent(primaryEvent, eventContext, t, locale)
    : null;
  // The shock within reach of the cursor, for a card of its own under the
  // app's events: the same hit is often an impact above and a shock here,
  // and the two say different things — one read off the continuous trace,
  // the other the second sensor's own 40 ms of it.
  const shocksOn = eventsOn && activeKinds.has(HIGHG_KIND);
  const cursorShock =
    shocksOn && cursorIndex >= 0
      ? highGNear(data.highG, tMs[cursorIndex], EVENT_REACH_MS)
      : null;

  // The overview's callout (by request, 2026-12-22): the event the cursor is
  // IN, in one line, with the door to its card on the Events tab. Not the
  // ones it is merely near, which the cards allow for — but an impact and a
  // shock are instants, so for those their reach is the event.
  const insideHits = cursorHits.filter(
    ({ event, offsetMs }) => offsetMs === 0 || event.kind === "impact",
  );
  const calloutEvent = insideHits[0]?.event ?? null;
  const calloutDesc = calloutEvent
    ? describeEvent(calloutEvent, eventContext, t, locale)
    : null;
  const calloutCount = insideHits.length + (cursorShock ? 1 : 0);
  const eventCallout =
    layoutEditable && calloutCount > 0
      ? {
          Icon: calloutDesc?.Icon ?? Activity,
          title: calloutDesc?.title ?? t.event.shockTitle,
          summary: calloutDesc
            ? eventSummary(calloutDesc.metrics, t)
            : `${proNumber(cursorShock!.peakG, locale, 1)} G`,
          more: calloutCount - 1,
        }
      : null;
  const openCallout = () =>
    openEvent(
      tMs[cursorIndex],
      // Every kind the "+2" counts, so each has its card there.
      [
        ...insideHits.map(({ event }) => event.kind),
        ...(cursorShock ? [HIGHG_KIND] : []),
      ],
      calloutEvent,
    );

  // The dashboard reads the same instant as the cards; before the first
  // scrub it parks at the recording's start, so the instruments open on the
  // ride's first breath instead of on a dead panel.
  //
  // The ring is a speedometer whose dial ends at THIS session's top speed
  // plus a fixed headroom — the per-session rule the rest of the lab's
  // gauges already follow, adopted here in place of the old fixed 60 km/h.
  // What it costs is comparability between rides; what it buys is a needle
  // that uses the whole dial on a slow one. The full end comes from the same
  // `summary.maxSpeedKmh` the "Vel. máx" tile prints, so the two can never
  // disagree, and it is the whole recording's maximum rather than the
  // visible window's — a dial that rescaled while zooming would move the
  // needle without the ride changing.
  //
  // Without GPS there is no speed, and the ring falls back to the clock —
  // how far into the recording the cursor sits.
  const dashIndex = cursorIndex >= 0 ? cursorIndex : 0;
  const dashSpeedKmh = data.gps
    ? (seriesValues.speed[dashIndex] as number)
    : null;
  const dashSpeedFullKmh = (summary.maxSpeedKmh ?? 0) + DASH_SPEED_HEADROOM_KMH;
  const dashProgress =
    dashSpeedKmh != null
      ? dashSpeedKmh / dashSpeedFullKmh
      : data.durationMs > 0
        ? tMs[dashIndex] / data.durationMs
        : 0;

  /**
   * Re-fit the dragged split to the floors that are ABOUT to apply.
   *
   * A half that holds only its outline may be dragged down to 200px; one that
   * holds cards may not go under 320. So a split left at 200 while the
   * metrics were off is illegal the moment they come back — and the card
   * inside, which cannot be laid out under 320, would spill out of the panel.
   * Turning a side back on therefore has to bring the edge with it.
   *
   * Called from the switches and not from an effect on their state: a
   * `setState` in an effect body is an ESLint error in this project, and the
   * switch is where the fact actually changes — the same shape `toggleDash`
   * uses for the map's width.
   *
   * Nothing to do at rest: `null` means halves, and halves are legal at any
   * width the row can be.
   */
  function refitRead(nextMetricsEmpty: boolean, nextEventsOn: boolean) {
    const grid = readGridRef.current;
    if (!grid || readWidth == null) return;
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
    const minLeft = nextMetricsEmpty ? READ_MIN_W_EMPTY : READ_MIN_W;
    const minRight = nextEventsOn ? READ_MIN_W : READ_MIN_W_EMPTY;
    const maxLeft = Math.max(
      minLeft,
      grid.getBoundingClientRect().width - gap - minRight,
    );
    setReadWidth(Math.min(maxLeft, Math.max(minLeft, readWidth)));
  }

  function toggleSeries(id: SeriesId) {
    const next = new Set(activeSeries);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    // Read through the SAME filter the panel does: a series that is on but
    // not available in this recording (speed without GPS) leaves the half as
    // empty as no series at all.
    refitRead(
      availableSeriesDefs.every((def) => !next.has(def.id)),
      eventsOn,
    );
    setActiveSeries(next);
  }

  function toggleEvents() {
    const next = eventsOn
      ? new Set<string>()
      : new Set<string>(kindDefs.map((d) => d.kind));
    refitRead(activeSeriesDefs.length === 0, kindsOn(next));
    setActiveKinds(next);
  }

  function toggleKind(kind: string) {
    const next = new Set(activeKinds);
    if (next.has(kind)) next.delete(kind);
    else next.add(kind);
    // The last kind off, or the first one on, is the events half of the
    // reading panel going away or coming back: the same refit the master
    // does.
    if (kindsOn(next) !== eventsOn)
      refitRead(activeSeriesDefs.length === 0, kindsOn(next));
    setActiveKinds(next);
  }

  /**
   * How wide the map may grow right now — everything the row does not owe
   * the other columns, measured at gesture time rather than kept in sync
   * with resizes.
   *
   * It used to subtract the chart's floor and nothing else, which was wrong
   * by a whole column: the Rider panel's 300px and BOTH channels were never
   * counted. Reproduced with the handle's arrow keys — the map grew to
   * 713px and the plot was squeezed to 84, against the 420 it declares as
   * its minimum. What the row owes is the chart's floor plus the channel it
   * shares with the map, and, while the Rider stands, that column plus its
   * own channel.
   */
  function maxMapWidth(withDash: boolean = dashOn): number {
    const container = splitRef.current;
    if (!container) return MAP_MIN_W;
    const owed = CHART_MIN_W + COL_GAP + (withDash ? DASH_COL_W + COL_GAP : 0);
    return Math.max(MAP_MIN_W, container.getBoundingClientRect().width - owed);
  }

  /**
   * The Rider switch, which is also where the map gets pulled back under
   * its ceiling.
   *
   * Fixing the arithmetic above closes one door and leaves the next one
   * open: drag the map wide with the panel off, switch the panel back on,
   * and its 300px plus a channel come out of the plot — the grid hands them
   * over silently, because `minmax(0,1fr)` lets the chart go to nothing.
   * Clamped here and not in an effect on `dashOn`: a `setState` in an
   * effect body is an ESLint error in this project, and the switch is where
   * the fact actually changes.
   */
  function toggleDash() {
    const next = !dashOn;
    if (next) setMapWidth((w) => Math.min(w, maxMapWidth(true)));
    setDashChoice(next);
  }

  function startMapResize(event: React.PointerEvent<HTMLElement>) {
    // Only a deliberate primary press opens a drag — the preview pane has a
    // history of synthesizing stray pointer traffic while it settles, and a
    // resize that can start without a button held is a chart that shrinks
    // on its own.
    if (
      !event.isPrimary ||
      (event.pointerType === "mouse" && event.button !== 0)
    )
      return;
    event.preventDefault();
    splitDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startW: mapWidth,
      maxW: maxMapWidth(),
    };
    setSplitActive(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // No capture: moves still arrive while over the handle.
    }
  }

  function moveMapResize(event: React.PointerEvent<HTMLElement>) {
    const drag = splitDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    // A move with no button held means the release was missed (capture torn
    // down, pointer swapped) — end the drag instead of trailing the hover.
    if (event.pointerType === "mouse" && event.buttons === 0) {
      splitDragRef.current = null;
      setSplitActive(false);
      return;
    }
    // The handle rides the columns' shared edge, so dragging left grows the
    // map by exactly what the pointer travelled.
    const next = drag.startW + (drag.startX - event.clientX);
    setMapWidth(Math.min(drag.maxW, Math.max(MAP_MIN_W, next)));
  }

  function endMapResize(event: React.PointerEvent<HTMLElement>) {
    if (splitDragRef.current?.pointerId === event.pointerId) {
      splitDragRef.current = null;
      setSplitActive(false);
    }
  }

  // The phone's grip, under the map: the same drag contract as the split
  // handle — a deliberate primary press, pointer capture, a missed release
  // ends the drag — with the travel read vertically. Dragging down grows
  // the map by what the thumb travelled.
  function startMapHeightResize(event: React.PointerEvent<HTMLElement>) {
    if (
      !event.isPrimary ||
      (event.pointerType === "mouse" && event.button !== 0)
    )
      return;
    event.preventDefault();
    heightDragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startH: mapHeight,
    };
    setHeightActive(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // No capture: moves still arrive while over the grip.
    }
  }

  function moveMapHeightResize(event: React.PointerEvent<HTMLElement>) {
    const drag = heightDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.pointerType === "mouse" && event.buttons === 0) {
      heightDragRef.current = null;
      setHeightActive(false);
      return;
    }
    const next = drag.startH + (event.clientY - drag.startY);
    setMapHeight(Math.min(MAP_MAX_H, Math.max(MAP_MIN_H, next)));
  }

  function endMapHeightResize(event: React.PointerEvent<HTMLElement>) {
    if (heightDragRef.current?.pointerId === event.pointerId) {
      heightDragRef.current = null;
      setHeightActive(false);
    }
  }

  /** How narrow the channels' half may be dragged: a card's worth while it
   * holds cards, the outline's width while it holds only the outline — which
   * is what lets the events take the rest when the metrics are all off. The
   * events' own floor never moves: that half always holds a card. */
  const readMinLeft =
    activeSeriesDefs.length === 0 ? READ_MIN_W_EMPTY : READ_MIN_W;
  /** The same rule on the other side: with the events hidden that half holds
   * only its outline, so it stops reserving a card's width and the channels
   * can take the rest. */
  const readMinRight = eventsOn ? READ_MIN_W : READ_MIN_W_EMPTY;

  /** The far end the channels' half may be dragged to: everything the row
   * has, less the channel between the halves and the floor the events keep.
   * Read from the DOM rather than tracked, for the reason the map's twin
   * carries — the row's width is the window's, and nothing here is told when
   * that changes. */
  function maxReadWidth(): number {
    const grid = readGridRef.current;
    if (!grid) return READ_MIN_W;
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
    return Math.max(
      readMinLeft,
      grid.getBoundingClientRect().width - gap - readMinRight,
    );
  }

  /** Where the edge stands right now — the stored width, or, at rest, the
   * half the browser is already drawing. Measured and not assumed: `null`
   * means `1fr`, and a drag has to start from what is on screen. */
  function currentReadWidth(): number {
    if (readWidth != null) return readWidth;
    const left = readLeftRef.current?.getBoundingClientRect().width;
    return left && left > 0 ? left : readMinLeft;
  }

  function startReadResize(event: React.PointerEvent<HTMLElement>) {
    if (
      !event.isPrimary ||
      (event.pointerType === "mouse" && event.button !== 0)
    )
      return;
    event.preventDefault();
    readDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startW: currentReadWidth(),
      maxW: maxReadWidth(),
    };
    setReadActive(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // No capture: moves still arrive while over the handle.
    }
  }

  function moveReadResize(event: React.PointerEvent<HTMLElement>) {
    const drag = readDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.pointerType === "mouse" && event.buttons === 0) {
      readDragRef.current = null;
      setReadActive(false);
      return;
    }
    // The handle rides the halves' shared edge, and the channels are on the
    // left: dragging right gives them exactly what the pointer travelled.
    const next = drag.startW + (event.clientX - drag.startX);
    setReadWidth(Math.min(drag.maxW, Math.max(readMinLeft, next)));
  }

  function endReadResize(event: React.PointerEvent<HTMLElement>) {
    if (readDragRef.current?.pointerId === event.pointerId) {
      readDragRef.current = null;
      setReadActive(false);
    }
  }

  /** Slides the chart's window, its width kept, until [from, to] stands
   * inside it with a margin — centred on it when it was out of view, left
   * alone when it already showed. Wider than the window, it widens. */
  function revealSpan(from: number, to: number) {
    if (!windowMs) return;
    const [w0, w1] = windowMs;
    const margin = (w1 - w0) * 0.1;
    if (from >= w0 + margin && to <= w1 - margin) return;
    const width = Math.max(w1 - w0, (to - from) * 1.5);
    const centre = (from + to) / 2;
    let start = centre - width / 2;
    start = Math.max(full[0], Math.min(full[1] - width, start));
    const end = Math.min(full[1], start + width);
    setWindowMs(end - start >= full[1] - full[0] ? null : [start, end]);
  }

  /** The RAW tab on one compression (2026-12-24): four seconds round it,
   * the cursor on it and that end's trace switched on. */
  function openRaw(ms: number, side: "fork" | "shock") {
    const from = Math.max(full[0], ms - 2000);
    const to = Math.min(full[1], ms + 2000);
    if (!telSeries.has(side)) setTelSeries(new Set([...telSeries, side]));
    setWindowMs([from, to]);
    setCursorMs(ms);
    setCursorLocked(false);
    setTab("telemetry");
    // Two frames: the lanes are drawn by then, and that end's is the one the
    // rider asked for.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        document
          .querySelector(`[data-lane="${side}"]`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" }),
      ),
    );
  }

  function zoomAround(factor: number) {
    const center =
      cursorMs != null && cursorMs >= win[0] && cursorMs <= win[1]
        ? cursorMs
        : (win[0] + win[1]) / 2;
    const half = ((win[1] - win[0]) * factor) / 2;
    const from = Math.max(full[0], center - half);
    const to = Math.min(full[1], center + half);
    // Never narrower than 20 samples' worth of time.
    if (to - from < (20 / Math.max(1, sampleRateHz)) * 1000) return;
    setWindowMs(to - from >= full[1] - full[0] ? null : [from, to]);
  }

  // The two filter menus, built once and placed twice — at the head of the
  // telemetry card on a phone, and on the Telemetria heading row from `sm`
  // up. They used to be the phone's answer only, with desktop keeping a
  // wall of pills; two controls for one job meant every metric added had to
  // be added in both places, and the pills spent a full band of the page on
  // decisions that are taken rarely. The menu says what is on — a name and
  // its mark when one is picked, a count when several are.
  // Two picks share the one menu: the overview's and the Telemetria
  // tab's, each item toggling its own set.
  const toggleTelSeries = (id: SeriesId) => {
    const next = new Set(telSeries);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setTelSeries(next);
  };
  const pageSeriesItems = availableSeriesDefs.map((def) => ({
    key: def.id,
    label: def.label,
    sublabel: def.summary,
    color: def.color,
    checked: activeSeries.has(def.id),
    onToggle: () => toggleSeries(def.id),
  }));
  const telSeriesItems = availableSeriesDefs.map((def) => ({
    key: def.id,
    label: def.label,
    sublabel: def.summary,
    color: def.color,
    checked: telSeries.has(def.id),
    onToggle: () => toggleTelSeries(def.id),
  }));
  const metricsMenuFor = (
    activeSeriesDefs: typeof availableSeriesDefs,
    seriesItems: typeof pageSeriesItems,
  ) => (
    <ImuFilterMenu
      summary={
        // Two readings of the same control, because two things sit beside
        // it. On a phone the menu is alone and has to say what is on. From
        // `sm` the legend on the plot's head says it, in the series' own
        // colours, so the trigger goes back to naming what it opens —
        // otherwise "G force" would be printed twice, a chip apart.
        <>
          <span className="truncate sm:hidden">
            {activeSeriesDefs.length === 1 ? (
              <>
                <span
                  aria-hidden
                  className="mr-1.5 inline-block size-2 shrink-0 rounded-full align-middle"
                  style={{ backgroundColor: activeSeriesDefs[0].color }}
                />
                {activeSeriesDefs[0].label}
              </>
            ) : activeSeriesDefs.length === 0 ? (
              t.menus.metrics
            ) : (
              t.menus.metricsCount(activeSeriesDefs.length)
            )}
          </span>
          <span className="hidden truncate sm:inline">{t.menus.metrics}</span>
        </>
      }
      items={[
        ...seriesItems,
        ...(hasGps
          ? []
          : [t.series.speed.label, t.series.altitude.label].map((label) => ({
              key: label,
              label,
              checked: false,
              disabled: true,
              hint: t.menus.noData,
              onToggle: () => {},
            }))),
      ]}
    />
  );
  const metricsMenu = metricsMenuFor(activeSeriesDefs, pageSeriesItems);
  const telSeriesDefs = availableSeriesDefs.filter((def) =>
    telSeries.has(def.id),
  );
  const telMetricsMenu = metricsMenuFor(telSeriesDefs, telSeriesItems);
  // Dev info, on a Sharp fork only: the median's window, Off to compare.
  const sharpMenu = sharpOn && (
    <ImuFilterMenu
      summary={
        <>
          <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            {sharp.window > 0 ? `Median ${sharp.window}` : "Median Off"}
            {sharp.mm && " · mm"}
          </span>
        </>
      }
      items={[
        {
          key: "sharp-mm",
          label: "Distância em mm",
          sublabel: "LUT 3,3 V · 40–300 mm",
          checked: sharp.mm,
          onToggle: () => sharp.setMm(!sharp.mm),
        },
        ...SHARP_MEDIAN_WINDOWS.map((w) => ({
          key: `sharp-${w}`,
          label: w > 0 ? `Median ${w}` : "Off",
          sublabel:
            w > 0
              ? `${w * 2 - 2} ms${w === SHARP_MEDIAN_DEFAULT ? " · spec" : ""}`
              : "firmware (mediana de 3)",
          checked: sharp.window === w,
          onToggle: () => sharp.setWindow(w),
        })),
      ]}
    />
  );
  const eventsMenu = (
    <ImuFilterMenu
      summary={
        !eventsOn ? (
          <span className="truncate text-muted-foreground">
            {t.menus.eventsHidden}
          </span>
        ) : soleKind ? (
          <>
            <soleKind.Icon className="size-4 shrink-0" />
            <span className="truncate">{t.kinds[soleKind.kind]}</span>
          </>
        ) : (
          <span className="truncate">
            {activeKindDefs.length === kindDefs.length
              ? t.menus.events
              : t.menus.eventsOf(activeKindDefs.length, kindDefs.length)}
          </span>
        )
      }
      items={[
        {
          key: "events-master",
          label: t.menus.showEvents,
          checked: eventsOn,
          onToggle: toggleEvents,
        },
        ...kindDefs.map((def) => ({
          key: def.kind,
          label: t.kinds[def.kind],
          Icon: def.Icon,
          checked: activeKinds.has(def.kind),
          onToggle: () => toggleKind(def.kind),
        })),
      ]}
    />
  );

  // The panel switches, built once and placed twice like the menus above:
  // on the heading row from `sm`, and down in the filter grid on a phone,
  // where the heading has no room for them beside the title. They matter on
  // a phone too — there the panels do not stand beside the plot, they stack
  // under it, so switching one off is scrolling saved.
  // The laps card, or on a start-to-finish track its sectors card: the same
  // column and the same switch, named for what it shows.
  // A circuit's laps, or a start-to-finish track's times (2026-12-20).
  const lapsShown =
    (circuitRuns != null || (pointRuns != null && timed != null)) && lapsOn;
  // Each card of the row, as is on the page; in the test copy, inside a
  // draggable place that gives it its width, its row and its order.
  // The reading's two cards stand only once the cursor is on the plot.
  const shownCards = new Set<CardId>(["chart"]);
  if (lapsShown) shownCards.add("laps");
  // Where the run lost time to the Perfect Run (2026-12-22), once there is
  // one to be read against: a start-to-finish track with sector lines.
  const lossBounds = pointSectors?.[0] ?? null;
  const lossPerfect =
    layoutEditable && perfect && perfect.status !== "unavailable"
      ? perfect
      : null;
  // The track goes under it, in the same column (by request, 2026-12-22);
  // its own card stands only where there is no such column.
  const trackUnderLost = !!(lossBounds && lossPerfect);
  if (trackUnderLost) shownCards.add("lost");
  if (dashOn) shownCards.add("rider");
  const cardWidths = layoutEditable
    ? cardRowWidths(
        layout.rows,
        shownCards,
        cardLineW.width,
        cardLineW.gap,
        { laps: dashOn ? 240 : 300, rider: 300 },
        // Beside rows of widths set before it came, it would be left with the
        // least a card can have.
        (id) =>
          layout.widthOf(id) ?? (id === "lost" ? LOST_DEFAULT_W : undefined),
        layout.draftIds,
      )
    : {};
  // The run's track, a card of its own beside the highlights (by request,
  // 2026-12-21: first the last of them, then out of the group): its name,
  // and a small arrow to the track editor, as the flag opens. With GPS
  // only, as a track needs one.
  const ownTrack = timed?.passed[0] ?? null;
  // Its length (by request, 2026-12-21): the ground this run covered from
  // the start line to the finish, its first pass — on a circuit, one lap.
  // The passes are times on the whole recording, so it is read there.
  const ownPass = ownTrack?.runs[0];
  const trackLengthM =
    ownPass && wholeTrack
      ? groundAt(wholeTrack, ownPass.exitMs) -
        groundAt(wholeTrack, ownPass.entryMs)
      : null;
  // …and its drop (by request, 2026-12-21): the height lost from the
  // start line to the finish, the receiver's altitude averaged over a
  // second either side of each, as it wanders a metre from fix to fix.
  // Negative on a climb.
  const trackDropM =
    ownPass && whole?.gps
      ? altitudeAround(whole.gps, ownPass.entryMs) -
        altitudeAround(whole.gps, ownPass.exitMs)
      : null;
  // The session is that one pass: the trim follows the track's lines.
  const isOwnPass =
    ownPass != null &&
    trim != null &&
    Math.abs(ownPass.entryMs - trim.startMs) < 50 &&
    Math.abs(ownPass.exitMs - trim.endMs) < 50;
  const trackFigures: { value: string; unit: string; label: string }[] = [];
  if (trackLengthM != null && trackLengthM > 0)
    trackFigures.push(
      trackLengthM >= 1000
        ? {
            value: proNumber(trackLengthM / 1000, locale, 2),
            unit: "km",
            label: t.resume.trackLength,
          }
        : {
            value: proNumber(trackLengthM, locale, 0),
            unit: "m",
            label: t.resume.trackLength,
          },
    );
  if (trackDropM != null && Number.isFinite(trackDropM))
    trackFigures.push({
      value: proNumber(Math.round(trackDropM), locale, 0),
      unit: "m",
      label: t.resume.trackDrop,
    });
  // The track editor on this run, where the account has it.
  const trackHref = perfectRun
    ? `/pro/sessoes/${sessionId}/pista${ownTrack ? `?pista=${ownTrack.track.id}` : ""}`
    : undefined;
  const trackCard = hasGps && (
    <TrackHighlightCard
      label={t.resume.track}
      figures={trackFigures}
      name={ownTrack ? ownTrack.track.name : t.resume.noTrack}
      none={!ownTrack}
      editLabel={t.resume.editTrack}
      href={trackHref}
    />
  );
  // The overview's highlights, the numbers the recording boils down to.
  const highlightCards = (
    <>
      {/* "High G" (by request, 2026-10-26): the high-g sensor's peak
              when it caught a harder hit than the main IMU reads. Without
              one, the main IMU's peak, "≥ 16" at its ceiling. */}
      <HighlightCard
        Icon={StatMetricIcon}
        label={t.resume.maxG}
        value={sessionPeakGText(data, summary.maxG, locale)}
        unit="G"
      />
      {/* Top speed only with a GPS track: the same figure the Rider
              dial ends at, so the two never disagree. */}
      {summary.maxSpeedKmh != null && (
        <HighlightCard
          Icon={StatGaugeIcon}
          label={t.resume.maxSpeed}
          value={proNumber(summary.maxSpeedKmh, locale, 1)}
          unit="km/h"
        />
      )}
      <HighlightCard
        Icon={StatImpactIcon}
        label={t.resume.impacts}
        value={String(summary.impactCount)}
      />
      <HighlightCard
        Icon={StatTurnIcon}
        label={t.resume.curves}
        value={String(summary.curveCount)}
      />
      <HighlightCard
        Icon={StatJumpIcon}
        label={t.resume.jumps}
        value={String(summary.jumpCount)}
      />
      <HighlightCard
        Icon={StatStopwatchIcon}
        label={t.resume.airtime}
        value={proNumber(summary.airtimeMs / 1000, locale, 1)}
        unit="s"
      />
      <HighlightCard
        Icon={StatImpactIcon}
        label={t.resume.rough}
        value={formatSessionTime(roughMs)}
      />
    </>
  );
  // How many highlights stand: six always, top speed with GPS.
  const highlightCount = 6 + (summary.maxSpeedKmh != null ? 1 : 0);
  const slot = (id: CardId, node: React.ReactNode) =>
    layoutEditable ? (
      <LayoutSlot
        key={id}
        id={id}
        layout={layout}
        width={cardWidths[id]}
        hidden={!shownCards.has(id)}
        // The laps' list scrolls. Where the row has a height
        // set by hand it asks it for none of its own (`h-0`) and stretch
        // to the row as it stands — the set height, or taller where another
        // card's content is — scrolling inside it (by request, 2026-11-13).
        // Without one they grow with their content like every card.
        className={
          id === "laps" && layout.heightOf(id) != null
            ? "lg:[&>:first-child]:h-0 lg:[&>:first-child]:min-h-0 lg:[&>:first-child]:basis-0"
            : undefined
        }
      >
        {node}
      </LayoutSlot>
    ) : (
      node
    );
  const panelToggles = (
    <>
      <PanelToggle label={t.panels.rider} on={dashOn} onToggle={toggleDash} />
      {/* Laps only: the sectors' switch came off (by request, 2026-12-20)
          — the plot's foot has its own for the lines, and the times card
          stays. */}
      {circuitRuns && (
        <PanelToggle
          label={t.panels.laps}
          on={lapsOn}
          onToggle={() => setLapsOn((v) => !v)}
        />
      )}
      {hasGps && (
        <PanelToggle
          label={t.panels.map}
          on={mapOn}
          onToggle={() => setMapOn((v) => !v)}
        />
      )}
    </>
  );

  // The reading cards for the cursor's instant — the overview's reading
  // panel and the events tab show the same ones.
  /** The cards for the cursor's instant. `generic`: the plain "time and
   * G" card where no event covers the instant — off on the Events tab (by
   * request, 2026-12-20), where only events have a card. */
  const renderEventCards = (generic = true) => (
    <>
      {/* The instant's own card only when it is not a
                            high-g shock's (by request, 2026-09-28): on a
                            shock the plain "time and G" card said nothing the
                            shock's card below does not. */}
      {(primaryDesc || (generic && !cursorShock)) && (
        <EventCard
          title={primaryDesc ? primaryDesc.title : null}
          picked={primaryEvent != null && primaryEvent === pickedEvent}
          Icon={primaryDesc ? primaryDesc.Icon : EnduroBikeIcon}
          timeMs={tMs[cursorIndex]}
          outsideMs={primaryOffsetMs}
          confidence={primaryEvent?.confidence ?? null}
          // "Snapshot" on an event the cursor is INSIDE, when
          // the recording has a track to put gates on. Not on
          // the ghost card outside the event — that one is a
          // neighbour's, and a Snapshot made from it would be
          // of a corner the cursor is not in.
          action={
            // Passed outside the event too: the card keeps its
            // place, invisible and inert (EventCard), so the head
            // holds its height as the cursor crosses the edge.
            snapshotSession && primaryEvent && snapshotKindOf(primaryEvent) ? (
              <ImuSnapshotCreate
                prepared={snapshotSession}
                event={primaryEvent}
                sessionId={sessionId}
                existing={existingSnapshots}
                loadSession={loadSnapshotSession}
              />
            ) : undefined
          }
          metrics={
            primaryDesc
              ? primaryDesc.metrics
              : [
                  {
                    label: t.event.gforce,
                    value: proNumber(gForce[cursorIndex], locale, 2),
                    unit: "G",
                  },
                ]
          }
        />
      )}

      {/* Anything else COVERING the same instant — a rough section
                      under an impact, say — gets the same card, one rung
                      quieter. Covering, not merely within reach: the reach
                      is what keeps the headline card standing past its
                      event's edges, and with two seconds of it a panel that
                      listed every neighbour showed four corners at once. */}
      {cursorHits
        .slice(1)
        .filter(({ offsetMs }) => offsetMs === 0)
        .map(({ event, offsetMs }, i) => {
          const desc = describeEvent(event, eventContext, t, locale);
          return (
            <EventCard
              key={i}
              picked={event === pickedEvent}
              // Phone rhythm only — at `lg` these are grid items and
              // the gap is the grid's.
              className="mt-2 lg:mt-0"
              title={desc.title}
              Icon={desc.Icon}
              outsideMs={offsetMs}
              confidence={event.confidence}
              // "Comparar" here too (by request, 2026-09-20):
              // a brake inside a corner is never the headline
              // card, and was the one event with gates of its
              // own that could not be compared. These cards
              // only stand while the cursor is inside their
              // event, which is the headline's own rule.
              action={
                snapshotSession && snapshotKindOf(event) ? (
                  <ImuSnapshotCreate
                    prepared={snapshotSession}
                    event={event}
                    sessionId={sessionId}
                    existing={existingSnapshots}
                    loadSession={loadSnapshotSession}
                  />
                ) : undefined
              }
              metrics={desc.metrics}
            />
          );
        })}
      {cursorShock && (
        <EventCard
          className="mt-2 lg:mt-0"
          title={t.event.shockTitle}
          Icon={Activity}
          timeMs={cursorShock.timeMs}
          confidence={null}
          action={<ShockWindow hit={cursorShock} />}
          metrics={[
            {
              label: t.event.peak,
              value: proNumber(cursorShock.peakG, locale, 1),
              unit: "G",
            },
            {
              label: t.event.width,
              value: proNumber(highGWidthMs(cursorShock), locale, 1),
              unit: "ms",
            },
            // What the main IMU read of the same hit — the
            // figure every other card and the plot go by.
            ...(() => {
              const peak = windowPeak(
                tMs,
                gForce,
                cursorShock.timeMs - HIGHG_LINK_MS,
                cursorShock.timeMs + HIGHG_LINK_MS,
              );
              return peak != null
                ? [
                    {
                      label: t.event.mainImu,
                      value: proNumber(peak, locale, 1),
                      unit: "G",
                    },
                  ]
                : [];
            })(),
          ]}
        />
      )}
    </>
  );

  // ---- The Telemetria and Eventos tabs (2026-12-16) ----
  // Both read the whole recording (or its trim): zooming is the overview's.
  // On a motorbike's circuit the strip over the tabs' plots names the laps,
  // not the first lap's sectors (by request, 2026-12-16): the laps are what
  // a motocross session is read by, and six sectors of one lap crowd into
  // its first sixth.
  const tabSectors: TabSector[] =
    engineFilter && circuitRuns && circuitRuns.length > 0
      ? circuitRuns.map((run, k) => ({
          key: `lap-${k}`,
          label: tracksT.lap(k + 1),
          time: formatDurationMillis(run.durationMs).slice(0, -1),
          fromMs: run.entryMs - (trim?.startMs ?? 0),
        }))
      : // A bike's sectors whatever the overview's switch says (by
        // request, 2026-12-16): the tabs' strip is how a run is told apart.
        splitCrossings.length > 0
        ? splitCrossings[0].slice(0, -1).map((from, i) => ({
            key: String(i),
            label: `S${i + 1}`,
            time: `${proNumber((splitCrossings[0][i + 1] - from) / 1000, locale, 2)} s`,
            fromMs: from - (trim?.startMs ?? 0),
          }))
        : [];
  const kindOn = (kind: string) => eventsOn && activeKinds.has(kind);
  // The tabs' plots zoom the page's window, as the overview's plot does.
  const plotZoom: PlotZoom = {
    fullMs: full,
    minSpan: Math.max(50, (20 / Math.max(1, sampleRateHz)) * 1000),
    onWindowChange: setWindowMs,
    words: t.zoom,
  };
  const telemetryCard = (
    <TabCard
      title={t.telemetry}
      Icon={ImuChartGlyph}
      className="@container"
      legend={
        <div className="flex flex-wrap items-center gap-1.5 @3xl:hidden">
          {telSeriesDefs.map((def) => (
            <span
              key={def.id}
              className="flex h-7 items-center gap-1.5 rounded-full bg-muted px-2.5 text-xs font-medium"
            >
              <span
                aria-hidden
                className="size-1.5 rounded-full"
                style={{ background: def.color }}
              />
              {def.label}
            </span>
          ))}
        </div>
      }
      controls={
        <>
          <div className="@3xl:hidden">{telMetricsMenu}</div>
          <FilterPills
            className="hidden @3xl:flex"
            moreLabel={t.menus.more}
            max={TEL_PILL_IDS.length + suspensionRead.length}
            items={[
              // The ones the tab opens on keep the pills, so a pill never
              // moves as another is switched; the rest wait under "⋯".
              ...[...suspensionRead, ...TEL_PILL_IDS].flatMap((id) =>
                availableSeriesDefs.filter((def) => def.id === id),
              ),
              ...availableSeriesDefs.filter(
                (def) =>
                  !TEL_PILL_IDS.includes(def.id) &&
                  !suspensionRead.includes(def.id),
              ),
            ].map((def) => ({
              key: def.id,
              label: def.label,
              dotColor: def.color,
              menuColor: def.color,
              on: telSeries.has(def.id),
              onToggle: () => toggleTelSeries(def.id),
            }))}
          />
          {/* Its own width: the menu fills whatever holds it, and beside
              the pills that was the pills' room. */}
          <div className="shrink-0">{eventsMenu}</div>
        </>
      }
    >
      <StackedTelemetry
        tMs={tMs}
        lanes={telSeriesDefs.map((def) => ({
          id: def.id,
          label: def.label,
          summary: def.summary,
          unit: def.unit,
          color: def.color,
          decimals: seriesDecimals(def.unit),
          values: shownValues[def.id],
          noSignal: def.noSignal,
        }))}
        windowMs={win}
        sectors={tabSectors}
        bands={
          kindOn("curve")
            ? data.events.flatMap((event) =>
                event.kind === "curve"
                  ? [[event.startMs, event.endMs] as [number, number]]
                  : [],
              )
            : []
        }
        cursorMs={cursorMs}
        onCursorChange={setCursorMs}
        locked={cursorLocked}
        words={t.tabs.stats}
        zoom={plotZoom}
        onLockChange={setCursorLocked}
        showValues={telValuesOn}
        laneHeights={laneHeights}
        laneResize={
          telemetryLayout.editing
            ? {
                label: t.panels.resizeRow,
                onChange: (id, h) => {
                  const next = { ...laneHeights };
                  if (h == null) delete next[id];
                  else next[id] = h;
                  saveLaneHeights(next);
                },
                begin: telemetryLayout.beginResize,
                end: telemetryLayout.endResize,
              }
            : undefined
        }
      />
      <PlotZoomBar zoom={plotZoom} windowMs={win} cursorMs={cursorMs}>
        <SmallSwitch
          label={t.zoom.values}
          checked={telValuesOn}
          onToggle={() => setTelValuesOn((on) => !on)}
        />
      </PlotZoomBar>
    </TabCard>
  );
  // The route beside the lanes (by request, 2026-12-17): the overview's
  // map, its colour by the same rule — the speed gradient while the
  // Velocidade lane is on — and a switch to keep the cursor in view.
  const telemetryMap = data.gps ? (
    <FloatingMapColumn>
      <ImuSessionMap
        gps={data.gps}
        trackName={timed?.passed[0]?.track.name ?? null}
        lines={splitsOn ? splitLines : undefined}
        events={
          eventsOn
            ? data.events.filter((event) => activeKinds.has(event.kind))
            : []
        }
        windowMs={win}
        speedOn={telSeries.has("speed")}
        cursorMs={cursorMs}
        onSeek={(ms) => {
          if (!cursorLocked) setCursorMs(ms);
        }}
        onEventPick={(event) => setCursorMs(eventSpanMs(event)[0])}
        followable
        title={t.map.title}
        className={cn(FLOATING_MAP_CLASS, DARK_CARD_HAIRLINE_SM)}
      />
    </FloatingMapColumn>
  ) : null;
  // The overview's rows with the same map beside them (by request,
  // 2026-12-22): it follows the plot's own metrics, and an event's mark
  // brings the plot to it. The highlights stand over both, the whole width
  // theirs, and the map starts under them (by request, 2026-12-22).
  const besideMap = (rows: React.ReactNode) =>
    layoutEditable ? (
      <TabCards
        layout={{ ...overviewSideLayout, editing: layout.editing }}
        ownW={{ map: MAP_DEFAULT_W, track: 300 }}
        cards={[
          // Columns by the card's own width. Seven do not share out evenly,
          // so the last ones widen and every line is full: four over three
          // from 704 px (158 px a card, the least "Acidentado" fits in), one
          // line from 1152. Every step in `@min-[…]`: the named ones come
          // after those in the sheet, and would win over them.
          {
            id: "kpis",
            node: (
              <div className="@container h-full">
                <div
                  className={cn(
                    "grid h-full auto-rows-fr grid-cols-1 gap-3 sm:gap-6 @min-[24rem]:grid-cols-2 @min-[32rem]:grid-cols-3",
                    highlightCount === 7
                      ? "@min-[24rem]:[&>:last-child]:col-span-full @min-[44rem]:grid-cols-12 @min-[44rem]:[&>:nth-child(n)]:col-span-3 @min-[44rem]:[&>:nth-child(n+5)]:col-span-4 @min-[72rem]:grid-cols-7 @min-[72rem]:[&>:nth-child(n)]:col-span-1 @min-[72rem]:[&>:nth-child(n+5)]:col-span-1"
                      : "@min-[64rem]:grid-cols-6",
                  )}
                >
                  {highlightCards}
                </div>
              </div>
            ),
          },
          // The run's track, a card on its own (by request, 2026-12-21),
          // beside the highlights where it has no place under "lost".
          {
            id: "track",
            shown: hasGps && !trackUnderLost,
            node: hasGps && !trackUnderLost && (
              <div className="flex h-full flex-col [&>*]:flex-1">
                {trackCard}
              </div>
            ),
          },
          { id: "cards", rowResize: false, bare: true, node: rows },
          {
            id: "map",
            shown: data.gps != null && mapOn,
            node: data.gps && mapOn && (
              <FloatingMapColumn>
                <ImuSessionMap
                  gps={data.gps}
                  trackName={timed?.passed[0]?.track.name ?? null}
                  lines={splitsOn ? splitLines : undefined}
                  events={
                    eventsOn
                      ? data.events.filter((event) =>
                          activeKinds.has(event.kind),
                        )
                      : []
                  }
                  windowMs={win}
                  // Always the speed's colours (by request, 2026-12-26): the
                  // plot may open on the suspension instead.
                  speedOn
                  cursorMs={cursorMs}
                  onSeek={(ms) => {
                    if (!cursorLocked) setCursorMs(ms);
                  }}
                  onEventPick={(event) => {
                    const [from, to] = eventSpanMs(event);
                    setCursorMs(from);
                    revealSpan(from, to);
                  }}
                  title={t.map.title}
                  className={cn(FLOATING_MAP_CLASS, DARK_CARD_HAIRLINE_SM)}
                />
              </FloatingMapColumn>
            ),
          },
        ]}
      />
    ) : (
      rows
    );
  const telemetryView = layoutEditable ? (
    <TabCards
      layout={telemetryLayout}
      ownW={{ map: MAP_DEFAULT_W }}
      cards={[
        { id: "telemetry", node: telemetryCard, rowResize: false },
        {
          id: "map",
          node: telemetryMap,
          shown: telemetryMap != null,
        },
      ]}
    />
  ) : (
    telemetryCard
  );
  const markClass: Record<string, string> = {
    // The text colour too: the mark under the needle draws its outline
    // in it (by request, 2026-12-17).
    curve: "bg-[#8A8D93] text-[#8A8D93] dark:bg-[#6B6E75] dark:text-[#6B6E75]",
    jump: "bg-[#C8F500] text-[#C8F500]",
    impact: "bg-[#F5533D] text-[#F5533D]",
    rough_section:
      "bg-[#5B5E66] text-[#5B5E66] dark:bg-[#B0B3B8] dark:text-[#B0B3B8]",
    braking: "bg-[#FFD466] text-[#FFD466]",
    crash: "bg-[#E5484D] text-[#E5484D]",
    [HIGHG_KIND]: "bg-foreground text-foreground",
  };
  const distributionLanes: DistributionLane[] = activeKindDefs
    .filter((def) => kindOn(def.kind))
    .map((def) => {
      if (def.kind === HIGHG_KIND) {
        const shocks = data.highG ?? [];
        const peak = shocks.reduce((m, s) => Math.max(m, s.peakG), 0);
        return {
          kind: def.kind,
          label: t.kinds[def.kind],
          note:
            shocks.length > 0
              ? `${t.tabs.inRun(shocks.length)} · ${proNumber(peak, locale, 0)} G`
              : t.tabs.inRun(0),
          Icon: def.Icon,
          markClass: markClass[def.kind],
          spans: shocks.map((shock) => ({
            from: shock.timeMs,
            to: shock.timeMs,
            pick: () => pickEvent(shock.timeMs),
          })),
        };
      }
      // A drop is a jump on this page, as on the events menu.
      const events = data.events.filter(
        (event) =>
          event.kind === def.kind ||
          (def.kind === "jump" && event.kind === "drop"),
      );
      return {
        kind: def.kind,
        label: t.kinds[def.kind],
        note:
          def.kind === "rough_section" && events.length > 0
            ? `${t.tabs.inRun(events.length)} · ${formatSessionTime(roughMs)}`
            : t.tabs.inRun(events.length),
        Icon: def.Icon,
        markClass: markClass[def.kind],
        spans: events.map((event) => {
          const [from, to] = eventSpanMs(event);
          return { from, to, pick: () => pickEvent(from, event, [from, to]) };
        }),
      };
    });
  const countOf = (kind: string) =>
    data.events.filter(
      (event) =>
        event.kind === kind || (kind === "jump" && event.kind === "drop"),
    ).length;
  // The event kinds as pills under the distribution's title, where the card
  // has the room (by request, 2026-12-16); a narrow card keeps the menu.
  const kindCount = (kind: string) =>
    kind === HIGHG_KIND ? (data.highG?.length ?? 0) : countOf(kind);
  const eventPills = (
    <FilterPills
      className="hidden @3xl:flex"
      moreLabel={t.menus.more}
      items={kindDefs.map((def) => ({
        key: def.kind,
        label: t.kinds[def.kind],
        count: kindCount(def.kind),
        // High-G's mark is the text colour: on the solid pill it takes the
        // pill's text colour instead.
        dotClass:
          def.kind === HIGHG_KIND ? "bg-background" : markClass[def.kind],
        menuColor: undefined,
        on: activeKinds.has(def.kind),
        onToggle: () => toggleKind(def.kind),
      }))}
    />
  );
  const eventsBlocks = {
    distribution: (
      <TabCard
        title={t.tabs.distribution}
        className="@container"
        controls={
          <>
            <div className="@3xl:hidden">{eventsMenu}</div>
            {eventPills}
          </>
        }
      >
        <EventDistribution
          lanes={distributionLanes}
          windowMs={win}
          sectors={tabSectors}
          cursorMs={cursorMs}
          onCursorChange={setCursorMs}
          locked={cursorLocked}
          zoom={plotZoom}
          onLockChange={setCursorLocked}
        />
        <PlotZoomBar zoom={plotZoom} windowMs={win} cursorMs={cursorMs} />
      </TabCard>
    ),
    reading: (
      // Scrolls inside its card's corners where its height is set by hand
      // (TabCards' `scroll`); the event card's foot sticks to its bottom.
      <div
        ref={readingRef}
        className="flex min-w-0 scroll-mt-6 flex-col gap-2.5 lg:overflow-y-auto lg:rounded-[22px]"
      >
        {eventsOn ? (
          renderEventCards(false)
        ) : (
          <ReadingPlaceholder>{t.menus.eventsHidden}</ReadingPlaceholder>
        )}
      </div>
    ),
    // Floating beside all the tab's rows, as the Telemetria's and the
    // Sectores' maps do (by request, 2026-12-18).
    map: data.gps ? (
      <FloatingMapColumn>
        <ImuSessionMap
          gps={data.gps}
          trackName={timed?.passed[0]?.track.name ?? null}
          lines={splitsOn ? splitLines : undefined}
          events={
            eventsOn
              ? data.events.filter((event) => activeKinds.has(event.kind))
              : []
          }
          windowMs={win}
          // Zoomed to the event picked on the distribution.
          focus={mapFocus}
          // Always the lime line here (by request, 2026-12-18): the
          // events' colours are the marks, not the speed's gradient.
          speedOn={false}
          cursorMs={cursorMs}
          onSeek={(ms) => {
            if (!cursorLocked) setCursorMs(ms);
          }}
          onEventPick={(event) => setCursorMs(eventSpanMs(event)[0])}
          title={t.map.title}
          className={cn(FLOATING_MAP_CLASS, DARK_CARD_HAIRLINE_SM)}
        />
      </FloatingMapColumn>
    ) : null,
    totals: (
      <TabCard title={t.tabs.totals}>
        <EventTotals
          items={[
            {
              key: "curve",
              label: t.kinds.curve,
              value: String(countOf("curve")),
              dotClass: markClass.curve,
            },
            {
              key: "jump",
              label: t.kinds.jump,
              value: String(countOf("jump")),
              dotClass: markClass.jump,
            },
            {
              key: "impact",
              label: t.kinds.impact,
              value: String(countOf("impact")),
              dotClass: markClass.impact,
            },
            {
              key: "braking",
              label: t.kinds.braking,
              value: String(countOf("braking")),
              dotClass: markClass.braking,
            },
            {
              key: "rough",
              label: t.resume.rough,
              value: formatSessionTime(roughMs),
              dotClass: markClass.rough_section,
            },
            ...(data.highG
              ? [
                  {
                    key: "highg",
                    label: t.kinds.highg,
                    value: `${proNumber(
                      data.highG.reduce((m, s) => Math.max(m, s.peakG), 0),
                      locale,
                      0,
                    )} G`,
                    dotClass: markClass[HIGHG_KIND],
                  },
                ]
              : []),
          ]}
        />
      </TabCard>
    ),
  };
  const eventsView = layoutEditable ? (
    <TabCards
      layout={{ ...eventsSideLayout, editing: eventsLayout.editing }}
      ownW={{ map: MAP_DEFAULT_W }}
      cards={[
        {
          id: "cards",
          rowResize: false,
          bare: true,
          node: (
            <TabCards
              layout={eventsLayout}
              cards={[
                { id: "distribution", node: eventsBlocks.distribution },
                { id: "reading", node: eventsBlocks.reading, scroll: true },
                { id: "totals", node: eventsBlocks.totals },
              ]}
            />
          ),
        },
        { id: "map", node: eventsBlocks.map, shown: eventsBlocks.map != null },
      ]}
    />
  ) : (
    <>
      {eventsBlocks.distribution}
      <div className="grid gap-[18px] sm:gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,429px)]">
        {eventsBlocks.reading}
        {eventsBlocks.map}
      </div>
      {eventsBlocks.totals}
    </>
  );

  // ---- The Sectores tab (2026-12-16) ----
  // On the whole recording's clock, like the crossings; the map and the
  // cursor read the trimmed one.
  const sectorShift = trim?.startMs ?? 0;
  // Floating in its column as the Telemetria's (by request, 2026-12-18).
  const renderSectorMap = (
    from: number,
    to: number,
    needleMs: number | null = null,
  ) =>
    data.gps ? (
      <FloatingMapColumn>
        <ImuSessionMap
          gps={data.gps}
          trackName={timed?.passed[0]?.track.name ?? null}
          lines={splitLines}
          events={[]}
          windowMs={[from - sectorShift, to - sectorShift]}
          speedOn={false}
          // The speed chart's needle, on the ground (by request,
          // 2026-12-18).
          cursorMs={needleMs != null ? needleMs - sectorShift : null}
          onSeek={() => {}}
          title={t.map.title}
          className={cn(FLOATING_MAP_CLASS, DARK_CARD_HAIRLINE_SM)}
        />
      </FloatingMapColumn>
    ) : null;
  const sectorsAreLaps = !!(
    timed &&
    circuitRuns &&
    lapSectors &&
    lapSectors.some(Boolean)
  );
  const sectorsView =
    timed && circuitRuns && lapSectors && sectorsAreLaps ? (
      <LapSectors
        laps={lapSectors}
        prepared={timed.prepared}
        renderMap={renderSectorMap}
        perfect={perfect}
        sessionId={sessionId}
        arrange={
          layoutEditable
            ? (blocks) => (
                // The map floating down the whole right side, as on a
                // bicycle's sectors (by request, 2026-12-18).
                <TabCards
                  layout={{
                    ...lapSectorsSideLayout,
                    editing: lapSectorsLayout.editing,
                  }}
                  ownW={{ map: MAP_DEFAULT_W }}
                  cards={[
                    {
                      id: "cards",
                      rowResize: false,
                      bare: true,
                      node: (
                        <TabCards
                          layout={lapSectorsLayout}
                          cards={LAP_SECTORS_LAYOUT.ids.map((id) => ({
                            id,
                            node: blocks[id],
                            // The Perfect Lap only once there is one.
                            shown: blocks[id] != null,
                          }))}
                        />
                      ),
                    },
                    { id: "map", node: blocks.map },
                  ]}
                />
              )
            : undefined
        }
      />
    ) : timed && pointSectors?.[0] ? (
      <PointSectors
        bounds={pointSectors[0]}
        prepared={timed.prepared}
        perfect={perfect}
        currentId={`${sessionId}:0`}
        picked={pickedSector}
        onPickedChange={setPickedSector}
        renderMap={renderSectorMap}
        runsTable={
          timed.passed[0] ? (
            <ImuTrackSectors
              sessionId={sessionId}
              track={timed.passed[0].track}
              runs={timed.passed[0].runs}
              prepared={timed.prepared}
              candidates={trackCandidates}
              tracks={timedTracks}
            />
          ) : undefined
        }
        arrange={
          layoutEditable
            ? (blocks) => (
                <TabCards
                  layout={{
                    ...sectorsSideLayout,
                    editing: pointSectorsLayout.editing,
                  }}
                  ownW={{ map: MAP_DEFAULT_W }}
                  cards={[
                    {
                      id: "cards",
                      rowResize: false,
                      bare: true,
                      node: (
                        <TabCards
                          layout={pointSectorsLayout}
                          // The time cards in a narrow column on the left,
                          // the table taking what is left (by request,
                          // 2026-12-18); 261 px since, the width the owner
                          // set by hand and asked to keep as the default.
                          ownW={{ kpis: 261 }}
                          cards={POINT_SECTORS_LAYOUT.ids.map((id) => ({
                            id,
                            node: blocks[id],
                          }))}
                        />
                      ),
                    },
                    { id: "map", node: blocks.map },
                  ]}
                />
              )
            : undefined
        }
      />
    ) : null;

  return (
    <SessionDataContext.Provider value={data}>
      <SessionCards
        header={
          <SessionTrackFiguresContext.Provider
            value={
              isOwnPass ? { lengthM: trackLengthM, dropM: trackDropM } : null
            }
          >
            <SessionPerfectRunContext.Provider value={perfect}>
              {header}
            </SessionPerfectRunContext.Provider>
          </SessionTrackFiguresContext.Provider>
        }
        corner={
          // The run's time, big, with the stopwatch (by request,
          // 2026-10-26, from a mockup): with the trim set by a track's
          // lines it is the figure a rider looks for first — and under it,
          // where the run stands on its track, opening the track's times.
          <div className="flex flex-col items-start gap-2 lg:items-center lg:gap-5">
            <p
              className="flex items-center gap-2 font-display text-4xl leading-tight font-semibold tabular-nums"
              aria-label={`${t.resume.duration} ${durationText}`}
            >
              <StatStopwatchIcon className="size-8 text-foreground [&_path]:[stroke-width:1.4]" />
              {/* The label above reads it; the columns hold every digit. */}
              <span aria-hidden="true">
                <AnimatedNumber value={durationText} rollOnEnter />
              </span>
            </p>
            {whole && timed && (
              <ImuTrackRanking
                sessionId={sessionId}
                whole={whole}
                trim={trim}
                visibleMs={[
                  trim?.startMs ?? 0,
                  trim?.endMs ?? whole.durationMs,
                ]}
                tracks={ownTracksFirst}
                candidates={trackCandidates}
                timed={timed}
                perfect={perfect}
                open={trackPopup}
                onOpenChange={setTrackPopup}
              />
            )}
          </div>
        }
        tabs={
          <SessionTabs
            active={tab}
            onChange={setTab}
            sectorsReady={sectorsView != null}
            hasTrack={ownTrack != null}
            trackHref={hasGps ? trackHref : undefined}
            suspension={data.suspension != null}
            motorbike={engineFilter}
            trailing={
              layoutEditable && (
                <LayoutEditButtons
                  onReset={
                    tab === "telemetry"
                      ? () => saveLaneHeights({})
                      : tab === "events"
                        ? () => eventsSideLayout.reset()
                        : tab === "sectors"
                          ? sectorsAreLaps
                            ? () => lapSectorsSideLayout.reset()
                            : () => sectorsSideLayout.reset()
                          : tab === "suspension"
                            ? undefined
                            : () => overviewSideLayout.reset()
                  }
                  layout={
                    tab === "events"
                      ? eventsLayout
                      : tab === "telemetry"
                        ? telemetryLayout
                        : tab === "suspension"
                          ? suspensionLayout
                          : tab === "sectors" && sectorsView
                            ? sectorsAreLaps
                              ? lapSectorsLayout
                              : pointSectorsLayout
                            : layout
                  }
                />
              )
            }
          />
        }
        /* Session résumé: the numbers the whole recording boils down to,
         since 2026-12-16 (from the Figma redesign) one card each in a row
         of their own under the section tabs — the overview's highlights —
         and no longer a ruled box inside the identity's card. */
        overview={tab === "overview"}
        resume={
          // In the editable layout the highlights are a card of its rows
          // (by request, 2026-12-20); this is the page's own copy.
          tab === "overview" &&
          !layoutEditable && (
            // One row from `xl` (seven with a GPS track, six without); four
            // across on a tablet, two on a phone.
            <div
              className={cn(
                "grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-6",
                highlightCount + (hasGps ? 1 : 0) === 8
                  ? "xl:grid-cols-8"
                  : highlightCount + (hasGps ? 1 : 0) === 7
                    ? "xl:grid-cols-7"
                    : "xl:grid-cols-6",
              )}
            >
              {highlightCards}
              {trackCard}
            </div>
          )
        }
      >
        {tab === "suspension" && data.suspension ? (
          <SuspensionTab data={data} setup={setup} onOpenRaw={openRaw}>
            {(cards) => (
              <TabCards
                layout={suspensionLayout}
                cards={SUSPENSION_LAYOUT.ids.map((id) => ({
                  id,
                  node: cards[id as keyof SuspensionCards],
                  ...SUSPENSION_CARD_PROPS[id as keyof SuspensionCards],
                }))}
              />
            )}
          </SuspensionTab>
        ) : tab === "telemetry" ? (
          telemetryView
        ) : tab === "sectors" && sectorsView ? (
          sectorsView
        ) : tab === "events" ? (
          eventsView
        ) : (
          <>
            {/* The filters, at the head of the telemetry card on a phone. From
          `sm` up the very same two menus move to the Telemetria heading row
          — see below — and this copy stands down. "Velocidade" and
          "Altitude" stay listed but disabled without a GPS track, because a
          line invented from acceleration would lie. */}
            {/* No panel switches in this copy: on a phone the Rider panel is not
          shown at all and the map is a thumbnail that costs nothing to
          leave standing, so both switches would govern something the reader
          cannot see the point of. Two menus, one row. */}
            <div className="grid grid-cols-2 gap-1.5 px-5 pt-[22px] pb-5 sm:hidden">
              {metricsMenu}
              {eventsMenu}
            </div>

            {/* Only the panel switches stand on the page now. The two menus went
          down onto the plot's own head, where the thing they configure is:
          they never governed the Rider panel or the map, and a heading over
          all three cards said they did. What is left up here is the pair
          that decides which cards exist at all, which is nobody's card. */}
            {/* Which panels stand is part of the layout: the switches show
          only while it is edited (by request, 2026-12-16). */}
            {(!layoutEditable || layout.editing) && (
              <PanelSwitchRow>{panelToggles}</PanelSwitchRow>
            )}

            {/* The plot and the route: one card each from `sm` up, side by side
          from `lg`. The plot runs to its card's edges — on a 375px phone
          the padding was over a tenth of it, and on desktop the card has no
          side padding for it to cancel; only the axis labels and the zoom
          row keep an inset. Without a GPS track the grid never engages and
          the chart keeps the whole width, as before. */}
            {besideMap(
              <div
                ref={cardRowRef}
                style={
                  { "--imu-map-w": `${mapWidth}px` } as React.CSSProperties
                }
                // The proximity tracking that used to live here is gone with the
                // fade: the handle is a bar that stands in the channel at all times,
                // so nothing has to measure the pointer against the boundary on
                // every move to decide whether to show it.
                //
                // The grid's shape follows the switches: chart alone, chart with one
                // panel, or all three. Spelled out as whole literal classes because
                // Tailwind only generates what it can read in the source.
                //
                // `flex flex-col` below `lg` so `order` has a formatting context to
                // work in: stacked, this was a plain block and `order` is inert
                // there. No `gap` with it — the children keep their own `mt-4`, and
                // since the phone's first item carries none while the rest do, the
                // spacing lands the same as when they stacked in source order.
                className={cn(
                  "flex flex-col",
                  // The test copy: a wrapping row instead of the grid, each card
                  // keeping its width and taking its place from the saved order.
                  layoutEditable
                    ? // Stacked, the column's gap spaces the cards: in the rider's
                      // order the cards' own top margins no longer line up.
                      "sm:gap-y-[22px] lg:relative lg:flex-row lg:flex-wrap lg:gap-x-[22px] lg:gap-y-[22px] min-[100rem]:gap-x-9 min-[100rem]:gap-y-9"
                    : lapsShown && dashOn
                      ? data.gps && mapOn
                        ? "lg:grid lg:grid-cols-[240px_300px_minmax(0,1fr)_var(--imu-map-w)] lg:gap-x-[22px]"
                        : "lg:grid lg:grid-cols-[240px_300px_minmax(0,1fr)] lg:gap-x-[22px]"
                      : lapsShown || dashOn
                        ? data.gps && mapOn
                          ? "lg:grid lg:grid-cols-[300px_minmax(0,1fr)_var(--imu-map-w)] lg:gap-x-[22px]"
                          : "lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-x-[22px]"
                        : data.gps && mapOn
                          ? "lg:grid lg:grid-cols-[minmax(0,1fr)_var(--imu-map-w)] lg:gap-x-[22px]"
                          : undefined,
                )}
              >
                {/* The four blocks are placed by `order` and not by moving them in
            the source. The chart comes first on either layout — it is the
            thing you drag, and everything else only says what the cursor
            found. Phone: chart, map, reading, Rider. Desktop: Rider, chart,
            map, then the reading across the foot. */}
                {/* The plot's column: one card from `sm` up, its head inside it with
            the title and the menus over the plot (by request, 2026-11-12) —
            it had stood on the page above the card. */}
                {/* While a card is dragged: the zone for a row of its own. Placed
            by its `order`, at the foot of the cards. */}
                {layoutEditable && <NewRowZone layout={layout} />}
                {layoutEditable && <RowGapZones layout={layout} />}
                {slot(
                  "chart",
                  <div
                    className={cn(
                      "order-1 flex min-w-0 flex-col lg:order-2 sm:overflow-hidden sm:rounded-lg sm:bg-card",
                      DARK_CARD_HAIRLINE_SM,
                    )}
                  >
                    <ChartCardHeading
                      legend={<MetricLegend defs={activeSeriesDefs} />}
                      controls={
                        <>
                          {sharpMenu}
                          {metricsMenu}
                          {eventsMenu}
                        </>
                      }
                    />
                    <div
                      className={cn(
                        // `flex-1` so the card takes what the head leaves: at `lg` the
                        // grid row is as tall as the tallest column, and without it
                        // the card would stop at its content and leave the map and the
                        // Rider standing past its foot.
                        "min-w-0 flex-1 sm:pt-4 sm:pb-5",
                        // The test copy: a column, so the plot can fill a row made
                        // taller by hand.
                        layoutEditable && "lg:flex lg:flex-col",
                      )}
                    >
                      <ImuChart
                        fill={layoutEditable}
                        tMs={tMs}
                        series={chartSeries}
                        events={eventsOn ? data.events : []}
                        eventKinds={activeKinds}
                        shocks={shocksOn ? data.highG : undefined}
                        windowMs={win}
                        fullMs={full}
                        cursorMs={cursorMs}
                        onCursorChange={setCursorMs}
                        onLockChange={setCursorLocked}
                        // A pinch that grows back to the whole recording IS "reset zoom".
                        onWindowChange={([from, to]) =>
                          setWindowMs(
                            from <= full[0] && to >= full[1]
                              ? null
                              : [from, to],
                          )
                        }
                        showValues={valuesOn}
                        lapBand={lapBand}
                        splitMarks={splitMarks}
                        sectorBand={sectorBand}
                        bestLabel={tracksT.best}
                        callout={
                          eventCallout && (
                            <EventCallout
                              {...eventCallout}
                              onOpen={openCallout}
                              locked={cursorLocked}
                              className="max-sm:hidden pointer-coarse:hidden"
                            />
                          )
                        }
                      />
                      {/* A finger would cover the callout, and never locks the
                          cursor: there it is a strip under the plot, always
                          standing while events show, so the page holds still
                          as the finger crosses them. */}
                      {layoutEditable && eventsOn && (
                        <div className="mt-3 hidden px-5 max-sm:block sm:px-6 pointer-coarse:block">
                          {eventCallout ? (
                            <EventCallout
                              {...eventCallout}
                              onOpen={openCallout}
                              strip
                            />
                          ) : (
                            <p className="flex h-14 items-center justify-center rounded-[18px] border border-dashed border-border text-sm text-muted-foreground">
                              {t.menus.noEventHere}
                            </p>
                          )}
                        </div>
                      )}
                      {/* min-w-0: the row never runs past the card; the flag's
                        track name gives way first (2026-12-21). */}
                      <div className="mt-2 flex min-w-0 items-center gap-1.5 px-5 max-sm:pb-5 sm:px-6">
                        <ZoomButton
                          label={t.zoom.in}
                          onClick={() => zoomAround(0.5)}
                        >
                          <Plus className="size-3.5" />
                        </ZoomButton>
                        <ZoomButton
                          label={t.zoom.out}
                          onClick={() => zoomAround(2)}
                          disabled={!zoomed}
                        >
                          <Minus className="size-3.5" />
                        </ZoomButton>
                        {zoomed && (
                          <button
                            type="button"
                            onClick={() => setWindowMs(null)}
                            className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium transition-colors hover:bg-muted"
                          >
                            <Undo2 className="size-3.5" />
                            {t.zoom.reset}
                          </button>
                        )}
                        {whole && trimOpen && (
                          <ImuSessionTrimDialog
                            open={trimOpen}
                            onOpenChange={setTrimOpen}
                            sessionId={sessionId}
                            whole={whole}
                            trim={trim}
                            // The plot's window is on the trimmed clock; the dialog
                            // speaks the whole recording's, so the trim's start is
                            // added back.
                            // The first sample sits a millisecond or two after zero;
                            // an unzoomed left edge is "from the start", not 00:00.001.
                            visibleMs={[
                              (zoomed ? Math.round(win[0]) : 0) +
                                (trim?.startMs ?? 0),
                              Math.round(win[1]) + (trim?.startMs ?? 0),
                            ]}
                          />
                        )}
                        {/* The value pills' control, on the zoom row because both
                  shape what the plot shows of the cursor. A small switch, by
                  request — the panel toggles' track-and-thumb at two thirds
                  the size, since it shares a row with 32px buttons rather
                  than 40px menus. Same inks as theirs: `bg-foreground` track
                  when on, `bg-background` thumb (NOT white — the on-track is
                  light in the dark theme, and a white thumb would sink). */}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={valuesOn}
                          onClick={() => setValuesOn((on) => !on)}
                          // At the row's far end, apart from the zoom cluster it shares a line
                          // with: the three buttons act on the window, this one only dresses
                          // the cursor's reading.
                          // The word in the quiet ink: the switch beside it is the part
                          // that says on/off, and a foreground label pulled this to the
                          // same weight as the axis figures around it.
                          className="ml-auto flex h-8 cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground"
                        >
                          {t.zoom.values}
                          <span
                            aria-hidden
                            className={cn(
                              "relative h-4 w-7 shrink-0 rounded-full transition-colors",
                              valuesOn
                                ? "bg-foreground"
                                : "bg-muted-foreground/30",
                            )}
                          >
                            <span
                              className={cn(
                                "absolute top-0.5 left-0.5 size-3 rounded-full bg-background transition-transform",
                                valuesOn && "translate-x-3",
                              )}
                            />
                          </span>
                        </button>
                        {/* The sectors on the plot, on or off (by request,
                          2026-12-20): only where the run has them. */}
                        {splitsOn && splitCrossings.length > 0 && (
                          <span className="ml-3 flex">
                            <SmallSwitch
                              label={t.panels.sectors}
                              checked={plotSectorsOn}
                              onToggle={() => setPlotSectorsOn((on) => !on)}
                            />
                          </span>
                        )}
                        {/* The rider-sag reference, only while the pitch is drawn and
                  the file has the step (2026-10-27): its line, and the pitch
                  read from it rather than from the empty bike. Looking
                  only — nothing measured changes. */}
                        {pitchOn && (
                          <>
                            <SmallSwitch
                              label={t.sag.lineToggle}
                              checked={sagLineOn}
                              onToggle={() => setSagLineOn((on) => !on)}
                            />
                            <SmallSwitch
                              label={t.sag.relativeToggle}
                              checked={pitchFromSag}
                              onToggle={() => setPitchFromSag((on) => !on)}
                            />
                          </>
                        )}
                        {/* The scissors: trim the session to the window shown. On the
                  zoom row because that is the gesture — zoom onto the run,
                  cut — and flush right, an icon in a circle like the zoom
                  pair, and dressed like them whether or not a trim is in
                  force (by request, 2026-09-13) — the label and the dialog
                  say which. */}
                        {SHOW_TRIM && whole && (
                          <button
                            type="button"
                            onClick={() => setTrimOpen(true)}
                            aria-label={trim ? t.zoom.trimSet : t.zoom.trim}
                            title={trim ? t.zoom.trimSet : t.zoom.trim}
                            className="ml-3 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card transition-colors hover:bg-muted"
                          >
                            <Scissors className="size-3.5" />
                          </button>
                        )}
                        {/* Start and finish (2026-10-24): beside the scissors, which
                  only tidy the page — these lines time the run, on the whole
                  recording's clock like the trim dialog's. */}
                        {whole && timed && (
                          <ImuSessionTrackButton
                            sessionId={sessionId}
                            whole={whole}
                            trim={trim}
                            trimByTrack={trimByTrack}
                            visibleMs={[
                              (zoomed ? Math.round(win[0]) : 0) +
                                (trim?.startMs ?? 0),
                              Math.round(win[1]) + (trim?.startMs ?? 0),
                            ]}
                            tracks={ownTracksFirst}
                            candidates={trackCandidates}
                            timed={timed}
                            editorPage={perfectRun}
                          />
                        )}
                      </div>
                    </div>
                  </div>,
                )}

                {/* A circuit's laps: the row's first column, before the Rider's. */}
                {circuitRuns &&
                  lapsOn &&
                  slot(
                    "laps",
                    <ImuSessionLaps
                      laps={circuitRuns}
                      sectors={lapSectors}
                      onExpand={() => setTrackPopup("laps")}
                      trimStartMs={trim?.startMs ?? 0}
                      onPick={setWindowMs}
                      className={cn(
                        "order-3 mt-4 flex min-w-0 sm:rounded-lg sm:bg-card lg:order-1 lg:mt-0",
                        DARK_CARD_HAIRLINE_SM,
                      )}
                    />,
                  )}
                {/* A start-to-finish track: its times, the popup's "Tempos"
                  tab, where its sectors were (by request, 2026-12-20; the
                  sectors live on the Sectores tab). */}
                {pointRuns &&
                  timed &&
                  lapsOn &&
                  slot(
                    "laps",
                    <ImuTrackTimesCard
                      sessionId={sessionId}
                      timed={timed}
                      tracks={timedTracks}
                      candidates={trackCandidates}
                      onMore={() => setTrackPopup("times")}
                      className={cn(
                        "order-3 mt-4 flex min-w-0 sm:rounded-lg sm:bg-card lg:order-1 lg:mt-0",
                        DARK_CARD_HAIRLINE_SM,
                      )}
                    />,
                  )}

                {/* Where the run lost time, beside the times (by request,
                  2026-12-22, from the Figma proposal). */}
                {lossBounds &&
                  lossPerfect &&
                  slot(
                    "lost",
                    <div className="order-3 mt-4 flex min-w-0 flex-col gap-4 sm:gap-[22px] lg:order-1 lg:mt-0 min-[100rem]:gap-9">
                      <SectorLossCard
                        bounds={lossBounds}
                        perfect={lossPerfect}
                        onOpen={openSector}
                        className={cn(
                          "flex min-w-0 flex-1 sm:rounded-lg sm:bg-card",
                          DARK_CARD_HAIRLINE_SM,
                        )}
                      />
                      {trackCard}
                    </div>,
                  )}

                {/* The instant dashboard — the same cursor, read as instruments. A
            card of its own beside the chart on desktop, a stacked section
            on a phone. */}
                {dashOn &&
                  slot(
                    "rider",
                    <ImuSessionDashboard
                      riderName={riderName}
                      motorbike={engineFilter}
                      progress={dashProgress}
                      headline={
                        dashSpeedKmh != null
                          ? proNumber(dashSpeedKmh, locale, 1)
                          : formatSessionTime(tMs[dashIndex])
                      }
                      headlineUnit={dashSpeedKmh != null ? "km/h" : undefined}
                      gForce={gForce[dashIndex]}
                      ax={data.channels.ax[dashIndex]}
                      axPeak={seriesStats.ax.peak}
                      ay={data.channels.ay[dashIndex]}
                      leanDeg={seriesValues.lean[dashIndex] as number}
                      pitchDeg={pitchValues[dashIndex]}
                      pitchUnreliable={
                        vibrationValues != null &&
                        vibrationValues[dashIndex] > VIBRATION_LIMIT_G
                      }
                      // No padding on the card itself: its sections are told apart by
                      // rules that have to reach both edges, and a padded card would
                      // hold every one of them off by 15px. Each section pads itself
                      // instead.
                      //
                      // Off the phone entirely. It is the one block that says nothing
                      // the plot and the reading have not already said — a dial and
                      // two attitudes of the instant under a cursor you are holding
                      // with the same thumb — and on a screen you scroll it was a
                      // whole panel between the reader and the end of the page. Hidden
                      // and not unmounted: the same instance is back at `sm` with no
                      // state to rebuild.
                      //
                      // `order-4` is still live where it IS shown and stacked — the
                      // `sm`-to-`lg` band — and puts it under the reading there for
                      // the same reason. From `lg` it is the first column again.
                      className={cn(
                        "order-4 mt-4 hidden min-w-0 sm:flex sm:rounded-lg sm:bg-card lg:order-1 lg:mt-0",
                        DARK_CARD_HAIRLINE_SM,
                      )}
                    />,
                  )}

                {/* The route, cursor-synchronized both ways. On a phone it takes a
              band of its own under the chart; from `sm` it becomes a card of
              its own, and from `lg` that card stands beside the plot at its
              full height — the mockup's shape. Its card is the app's fixed
              dark surface: the imagery is dark-treated, so a white card
              around it would be a bright frame on a dark picture. The filter
              switches govern its marks too — the rule that a kind switched
              off is off everywhere. */}
                {data.gps &&
                  mapOn &&
                  !layoutEditable &&
                  slot(
                    "map",
                    // `isolate` fences the map in. Leaflet gives its panes z-indexes
                    // from 200 to 1000, and with no stacking context around them those
                    // numbers competed with the whole page — the filter menus opened
                    // from the heading row and the map painted straight over them,
                    // because a popover sits at z-40 and a Leaflet control at 800.
                    // Raising the popover was the wrong lever: it is a shared primitive
                    // and above 1000 it would also cover dialogs (z-50) and toasts.
                    // Isolating turns the map into one opaque layer that stacks by
                    // document order, so its internals stop bidding against the app.
                    // The resize handle is inside this same fence, which is why its
                    // z-[1100] still clears the panes.
                    //
                    // `//` and not `{/* */}`: this div is the whole of a `&&`
                    // expression, and a JSX comment there is a second child where only
                    // one is allowed. That trap has now bitten seven times.
                    // A card at every width, under the plot on a phone and beside it
                    // from `lg`. It was a 104px thumbnail on the phone for a week
                    // (2026-08-26 to 09-05), inert and lifted over the plot's corner,
                    // on the argument that the map made itself the subject of a
                    // screen about numbers. The first rides on a real bike said the
                    // opposite: a map you cannot read or touch is a picture, and the
                    // rider wanted to see where the curve was. So it is a map again —
                    // 280px tall, interactive, credited — and the reading follows it.
                    <div
                      className="relative isolate order-2 mt-4 min-w-0 lg:order-3 lg:mt-0"
                      style={
                        {
                          "--imu-map-h": `${mapHeight}px`,
                        } as React.CSSProperties
                      }
                    >
                      <ImuSessionMap
                        gps={data.gps}
                        trackName={timed?.passed[0]?.track.name ?? null}
                        lines={splitsOn ? splitLines : undefined}
                        events={
                          eventsOn
                            ? data.events.filter((event) =>
                                activeKinds.has(event.kind),
                              )
                            : []
                        }
                        windowMs={win}
                        // Always the speed's colours (by request, 2026-12-26): the
                        // plot may open on the suspension instead.
                        speedOn
                        cursorMs={cursorMs}
                        // A pinned cursor stays pinned: only the plot locks and
                        // unlocks (by request, 2026-09-10), so a tap on the map while
                        // it holds is not a seek.
                        onSeek={(ms) => {
                          if (!cursorLocked) setCursorMs(ms);
                        }}
                        // An event's mark brings the chart to it (by request,
                        // 2026-11-06): the window slides, keeping its width, until
                        // the event stands in it, and the cursor goes to the event.
                        onEventPick={(event) => {
                          const [from, to] = eventSpanMs(event);
                          setCursorMs(from);
                          revealSpan(from, to);
                        }}
                        title={t.map.title}
                        // The hairline reaches the map too. Its surface is `--sidebar`
                        // rather than `--card` — a fixed dark panel in both themes — so
                        // in the light theme it is already a dark card on a light page
                        // and needs no help; in the dark one it is #1c1c1c against
                        // #17181b, the same vanishing edge every other card had.
                        className={cn(
                          // A card with the card radius at every width — as tall as
                          // the grip under it says, 280px until dragged; from `lg` it
                          // fills the column beside the plot.
                          "h-[var(--imu-map-h)] rounded-lg lg:h-full",
                          DARK_CARD_HAIRLINE_SM,
                        )}
                      />
                      {/* The resize handle, straddling the edge the two columns
                  share — the split is what it adjusts, so it stands on the
                  split. A separator by role, with the separator's keyboard
                  contract; the arrows move the edge the way they point, and
                  a double click restores the default framing. Desktop only:
                  below `lg` the two are stacked and there is no split. */}
                      <button
                        type="button"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={t.map.resizeWidth}
                        aria-valuenow={Math.round(mapWidth)}
                        aria-valuemin={MAP_MIN_W}
                        onPointerDown={startMapResize}
                        onPointerMove={moveMapResize}
                        onPointerUp={endMapResize}
                        onPointerCancel={endMapResize}
                        onPointerEnter={(event) => {
                          if (event.pointerType === "mouse")
                            setSplitHover(true);
                        }}
                        onPointerLeave={() => setSplitHover(false)}
                        onBlur={() => setSplitHover(false)}
                        onDoubleClick={() => setMapWidth(MAP_DEFAULT_W)}
                        onKeyDown={(event) => {
                          if (event.key === "ArrowLeft")
                            setMapWidth((w) => Math.min(maxMapWidth(), w + 24));
                          else if (event.key === "ArrowRight")
                            setMapWidth((w) => Math.max(MAP_MIN_W, w - 24));
                          else return;
                          event.preventDefault();
                        }}
                        // z above 1000: the Leaflet panes inside the sibling map div
                        // carry z-indexes up to 1000 (controls) in this same stacking
                        // context, and at z-20 the map painted over the handle.
                        //
                        // The button is a 32px-wide grab area and the bar inside it is
                        // 4px of it. A 4px target is a target you miss; a 32px one
                        // that LOOKS 4px is the grip every split view uses. Centred on
                        // the channel between the cards — half the gap left of the
                        // map's edge — where it reads against the page instead of
                        // against the dark map it would otherwise sit on.
                        className={cn(
                          "absolute top-1/2 left-0 z-[1100] hidden h-24 w-8 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize touch-none items-center justify-center outline-none focus-visible:[&>span]:bg-foreground lg:-ml-[11px]",
                          // Not in the test copy: there the card's own edge, in
                          // edit mode, sets every width (by request, 2026-11-12).
                          !layoutEditable && "lg:flex",
                        )}
                      >
                        {/* Always there, and grey until the hand is on it. The disc it
                  replaces only appeared within 48px of the boundary, which
                  meant the split existed but nothing said so — you had to
                  already know to go looking. A rule standing in the channel
                  says "this edge moves" without asking for the page's
                  attention.
                  `--border` on the page is a hair too faint to read as a
                  grip, so it takes the `--muted-foreground` at 40%, and goes
                  to full `--foreground` under the hand or through a drag. */}
                        <span
                          aria-hidden
                          className={cn(
                            "h-full w-1 rounded-full transition-colors",
                            splitActive || splitHover
                              ? "bg-foreground"
                              : "bg-muted-foreground/40",
                          )}
                        />
                      </button>
                      {/* The phone's grip: under the map, where its bottom edge is
                the one that moves. Full width so a thumb finds it, 32px
                tall, and the same 4px bar as the split handle — a short one,
                lying down. A separator by role with the arrows moving the
                edge the way they point and a double tap restoring 280px.
                `lg:hidden`, the mirror of the split handle's `lg:flex`. */}
                      <button
                        type="button"
                        role="separator"
                        aria-orientation="horizontal"
                        aria-label={t.map.resizeHeight}
                        aria-valuenow={Math.round(mapHeight)}
                        aria-valuemin={MAP_MIN_H}
                        aria-valuemax={MAP_MAX_H}
                        onPointerDown={startMapHeightResize}
                        onPointerMove={moveMapHeightResize}
                        onPointerUp={endMapHeightResize}
                        onPointerCancel={endMapHeightResize}
                        onDoubleClick={() => setMapHeight(MAP_DEFAULT_H)}
                        onKeyDown={(event) => {
                          if (event.key === "ArrowDown")
                            setMapHeight((h) => Math.min(MAP_MAX_H, h + 24));
                          else if (event.key === "ArrowUp")
                            setMapHeight((h) => Math.max(MAP_MIN_H, h - 24));
                          else return;
                          event.preventDefault();
                        }}
                        className="flex h-8 w-full cursor-ns-resize touch-none items-center justify-center outline-none focus-visible:[&>span]:bg-foreground lg:hidden"
                      >
                        <span
                          aria-hidden
                          className={cn(
                            "h-1 w-12 rounded-full transition-colors",
                            heightActive
                              ? "bg-foreground"
                              : "bg-muted-foreground/40",
                          )}
                        />
                      </button>
                    </div>,
                  )}

                {/* Details of the instant under the cursor — the headline is the main
            event (or "Andamento normal"), its figures computed from the raw
            channels over the event's window, and the raw sample itself sits
            underneath, all channels, whatever the chart is drawing.

            The floor exists because this card is read WHILE scrubbing, and its
            content changes size under the cursor: an instant no event covers
            carries one figure, a curve carries five over two rows. Left to its
            natural height the page grew and shrank with every event the cursor
            crossed, which moves everything on screen. 248px is the tallest
            single-card reading measured (a curve, at 200px of card inside 48px
            of padding) — enough that entering or leaving an event moves
            nothing. Two events at the same instant — an impact inside a rough
            section — still stack two cards and still grow past it. */}
                {/* Only on the page's own copy (by request, 2026-12-22): in the
                    editable layout the callout says the event, and the
                    Telemetria tab every metric at the cursor. */}
                {!layoutEditable && (
                  <div
                    className={cn(
                      "min-h-[248px] border-t border-border px-5 pt-5 pb-6 sm:border-0 sm:p-0",
                      // It lives inside the columns block now, which is what lets the
                      // Rider panel fall past it on a phone — `order` can only shuffle
                      // siblings, and these two were in different parents.
                      //
                      // `order-3` on a phone: third of four, straight after the map,
                      // still flush against it with its own top rule. `lg:order-4`
                      // plus `col-span-full` puts it across the foot of the grid,
                      // where it stood as the block's last sibling before.
                      //
                      // The 22px above it is a margin at every width from `sm`, and
                      // the grid's gap was narrowed to `gap-x` so nothing adds to it.
                      // The block used to get that space from the parent's `space-y`,
                      // which stops reaching it a level down. Leaving it to a row gap
                      // instead does not cover the case where both panels are off:
                      // there the grid never engages, the container stays a flex
                      // column, and there is no row gap to give — measured, the card
                      // came up flush against the plot. One rule owns the distance in
                      // every combination. Zero only on a phone, where the top rule is
                      // the divider and a gap would leave it floating.
                      "order-3 sm:mt-[22px] lg:order-4 lg:col-span-full",
                      // No card of its own from `sm` (by request, 2026-09-28): the
                      // channel cards and the event cards stand straight on the page,
                      // each a card, instead of boxes inside a translucent one.
                    )}
                  >
                    {cursorIndex < 0 ? (
                      <p
                        className={cn(
                          "text-sm text-muted-foreground",
                          layoutEditable && "sm:order-last sm:basis-full",
                        )}
                      >
                        {t.reading.prompt}
                      </p>
                    ) : (
                      // Desktop reads the two side by side — the channels on the left, the
                      // event on the right — because they answer the same instant from two
                      // directions and stacking them puts a scroll between the question and
                      // its answer. The phone keeps them stacked, channels first.
                      <div
                        ref={readGridRef}
                        // The split rides a custom property for the reason the map's
                        // does: the grid only exists from `lg` up, and an inline style
                        // cannot carry a breakpoint. `1fr` at rest, so an untouched
                        // panel is the halves it always was.
                        style={
                          {
                            // `minmax(0,1fr)` at rest and not a bare `1fr`: a plain
                            // `1fr` is `minmax(auto,1fr)`, so the track refuses to go
                            // below its content's minimum and the halves come out
                            // uneven the moment the channels hold two cards side by
                            // side — measured, 776/507 where 646/646 was meant.
                            "--imu-read-w":
                              readWidth != null
                                ? `${readWidth}px`
                                : "minmax(0,1fr)",
                          } as React.CSSProperties
                        }
                        className={cn(
                          // 22px, the lab's channel between cards — the same one the
                          // chart, the Rider and the map already stand apart by, so the
                          // reading below them reads as the same page and not as a
                          // block with a rhythm of its own.
                          "lg:items-start lg:gap-[22px] lg:grid",
                          // The events' half always stands, empty or not — an outline
                          // where the cards would be, because it carries the handle.
                          // The channels' half does not (by request, 2026-09-11): with
                          // no metric on it folds away, the split and its handle go
                          // with it, and the events take the whole row. An outline
                          // saying "no metrics" beside a full-width card was a column
                          // reserved for nothing.
                          activeSeriesDefs.length > 0
                            ? "lg:grid-cols-[var(--imu-read-w)_minmax(0,1fr)]"
                            : "lg:grid-cols-1",
                          // `lg:contents` too: `lg:grid` above comes later in the
                          // stylesheet and would otherwise win from `lg` up, putting
                          // the metrics and events back in two equal halves.
                          layoutEditable && "sm:contents lg:contents",
                        )}
                      >
                        {/* Only what the chart is drawing — toggling a pill toggles its
                  reading here too. Each channel is a row of its own, ruled off
                  from the next. The recorded ones carry no heading; the computed
                  ones keep theirs, because "Derivadas (calculadas)" is the label
                  that says where roughness/jerk/lean come from.

                  The card is a desktop affair: on a phone these rows already
                  have the section to themselves, and a card each inside the
                  reading's own card would draw a second frame a few pixels
                  from the first — the rule the Rider panel already carries.
                  Below `lg` they stay plain rows told apart by a rule. */}
                        {/* Gone entirely while no metric is on — not an outline, at
                  any width: stacked it was 128px of nothing to scroll past
                  (2026-09-10), side by side it was a column held open for
                  nothing (2026-09-11). The ref stays on it for the drag,
                  which cannot start while it is hidden. */}
                        {slot(
                          "metrics",
                          <div
                            ref={readLeftRef}
                            className={cn(
                              "min-w-0",
                              activeSeriesDefs.length === 0 && "hidden",
                              // The test copy: the metrics as one white card around
                              // their outlined cards (2026-11-12).
                              layoutEditable &&
                                "sm:rounded-lg sm:bg-card sm:p-[22px] sm:px-8 sm:py-7 min-[100rem]:px-10 min-[100rem]:py-9 lg:overflow-y-auto",
                              layoutEditable && DARK_CARD_HAIRLINE_SM,
                            )}
                          >
                            {[
                              {
                                key: "raw",
                                heading: null,
                                defs: activeSeriesDefs.filter(
                                  (def) => !DERIVED_IDS.has(def.id),
                                ),
                              },
                              {
                                key: "derived",
                                heading: t.reading.derived,
                                defs: activeSeriesDefs.filter((def) =>
                                  DERIVED_IDS.has(def.id),
                                ),
                              },
                            ]
                              .filter((group) => group.defs.length > 0)
                              .map((group, gi) => (
                                <div
                                  key={group.key}
                                  // Two sub-columns where the half is wide enough for
                                  // them, one where it is not — and never three. The
                                  // edge the reader drags is what chooses, since this
                                  // column's width is not the window's and no breakpoint
                                  // could see it.
                                  //
                                  // The ceiling of two is the `max()` inside the track's
                                  // minimum: half the row, less one channel, is a floor
                                  // no third column can squeeze past, and on a narrow
                                  // half the 320px floor wins instead and leaves one.
                                  // The 11 in it IS the gap below — the two are one
                                  // number written twice, because a track function
                                  // cannot read the gap it is laid out with. Half the
                                  // 22px between the halves: cards of one group are one
                                  // subject, and the wider channel is what tells the two
                                  // subjects apart.
                                  //
                                  // `auto-fit` and not `auto-fill`: with one card the
                                  // second track collapses instead of standing there
                                  // empty, so a lone channel takes the half it was given
                                  // rather than half of it.
                                  className={cn(
                                    "lg:grid lg:gap-[11px]",
                                    // The test copy's card can stand narrower than
                                    // 320px: there a channel never goes wider than it.
                                    layoutEditable
                                      ? "lg:grid-cols-[repeat(auto-fit,minmax(min(100%,max(320px,(100%_-_11px)/2)),1fr))]"
                                      : "lg:grid-cols-[repeat(auto-fit,minmax(max(320px,(100%_-_11px)/2),1fr))]",
                                  )}
                                >
                                  {group.heading && (
                                    <p
                                      className={cn(
                                        "text-xs font-medium text-muted-foreground lg:col-span-full",
                                        // The rule under it is a phone affair: at `lg` the
                                        // channels are separate cards, and a line drawn
                                        // across the gap between them would belong to
                                        // neither.
                                        gi > 0 &&
                                          "mt-5 border-t border-border pt-5 lg:border-t-0 lg:pt-0",
                                      )}
                                    >
                                      {group.heading}
                                    </p>
                                  )}
                                  {group.defs.map((def, i) => (
                                    <div
                                      key={def.id}
                                      className={cn(
                                        // A card of its own from `lg`. Below that, the rule
                                        // separates one channel from the next, and the
                                        // first of a group never carries one: above it
                                        // there is either the group's heading or the top of
                                        // the panel, both of which already close the space.
                                        // The margins are the phone's rhythm only: at `lg`
                                        // the cards are grid items and the gap between
                                        // them is the grid's, so a margin here would add
                                        // to it instead of replacing it.
                                        "lg:mt-0 lg:rounded-[22px] lg:bg-card lg:p-[22px] lg:px-8 lg:py-7 min-[100rem]:px-10 min-[100rem]:py-9 lg:dark:ring-1 lg:dark:ring-inset lg:dark:ring-border/60",
                                        // The test copy: inside the metrics' own white
                                        // card, an outline each instead (2026-11-12).
                                        layoutEditable &&
                                          "lg:bg-transparent lg:ring-1 lg:ring-inset lg:ring-border",
                                        i > 0
                                          ? "mt-5 border-t border-border pt-5"
                                          : group.heading
                                            ? "mt-3"
                                            : gi > 0 && "mt-5",
                                      )}
                                    >
                                      {/* The head: what the channel IS on the left, what it
                              did across the whole recording on the right.
                              The two lines on the left are `leading-tight` and
                              carry no margin between them: at this size the gap
                              that shows is half-leading, not margin, so
                              tightening the boxes is what halves it — the bike
                              header's totals again. */}
                                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-3">
                                        {/* 160 px at least for the name and its line
                                  (2026-11-12): with two cards side by side the
                                  min/max/mean box, which never shrinks, ate the
                                  name down to "Forç…" or to nothing; now the
                                  box wraps under the name instead. */}
                                        <div className="min-w-[160px] flex-1">
                                          <span className="flex items-center gap-1.5 text-base leading-tight font-semibold">
                                            <span
                                              aria-hidden
                                              className="size-2 shrink-0 rounded-full"
                                              style={{
                                                backgroundColor: def.color,
                                              }}
                                            />
                                            {/* The name is the only part allowed to give:
                                    if a longer one ever arrives it ellipsizes
                                    rather than pushing the figures out of the
                                    card. */}
                                            <span className="truncate">
                                              {def.label}
                                            </span>
                                            {/* The full sentence lives behind the (i) so
                                  the line under the name can be a two-word
                                  summary. A popover and not a tooltip: this is
                                  read on a phone, and hover is not a thing a
                                  finger does. */}
                                            <Popover>
                                              <PopoverTrigger
                                                aria-label={t.reading.whatIs(
                                                  def.label,
                                                )}
                                                className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                                              >
                                                <Info className="size-3.5" />
                                              </PopoverTrigger>
                                              <PopoverContent
                                                align="start"
                                                className="p-4"
                                              >
                                                <p className="text-sm font-semibold">
                                                  {def.label}
                                                </p>
                                                <p className="mt-1.5 text-sm text-muted-foreground">
                                                  {def.description}
                                                </p>
                                              </PopoverContent>
                                            </Popover>
                                          </span>
                                          <p className="pl-3.5 text-sm leading-tight text-muted-foreground">
                                            {def.summary}
                                          </p>
                                        </div>
                                        <SessionStatLine
                                          stats={seriesStats[def.id]}
                                          unit={def.unit}
                                          locale={locale}
                                          fit={layoutEditable}
                                          decimals={seriesDecimals(def.unit)}
                                        />
                                      </div>

                                      {/* The instant itself, and its gauge. The gauge's
                              full end is that channel's own peak in this
                              session — for the G force, the same 7.41 printed
                              up in the stats. Nothing global: two recordings
                              are not on the same scale, and saying so would
                              invent a comparison the data does not support.

                              The figure sits in a cell of its own width so the
                              gauge lands at the same x in every card and stays
                              there: without it a sign appearing or an integer
                              digit arriving shoved every ramp sideways while
                              the cursor moved. */}
                                      <div className="mt-4 flex items-center justify-between gap-3">
                                        {/* 22px and not the scale's 24: two points down,
                                asked for after seeing it beside the stat box.
                                Written as a value because the scale has no
                                rung there — `text-xl` is 20. */}
                                        <span className="min-w-[132px] text-[22px] leading-none font-semibold tabular-nums whitespace-nowrap sm:min-w-[164px]">
                                          {/* Two decimals, as the rest of the page
                                    (2026-11-12): four were finer than the
                                    sensor reads. */}
                                          {proNumber(
                                            shownValues[def.id][cursorIndex],
                                            locale,
                                            seriesDecimals(def.unit),
                                          )}{" "}
                                          <span className="text-sm font-normal text-muted-foreground">
                                            {def.unit}
                                          </span>
                                        </span>
                                        <MetricGauge
                                          value={
                                            shownValues[def.id][cursorIndex]
                                          }
                                          peak={seriesStats[def.id].peak}
                                          signed={!UNSIGNED_IDS.has(def.id)}
                                        />
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              ))}
                          </div>,
                        )}

                        {/* The instant's headline event as a card of its own: mark, name,
                  confidence, then its figures as labelled columns.

                  "Andamento normal" is the card for an instant no event covers.
                  Turning the events off leaves the channels alone and puts an
                  outline here instead — the half stays, because it carries the
                  handle that splits the two. */}
                        {/* Only on the page's own copy: in the editable layout the
                  callout beside the cursor says it, and the Events tab the
                  rest (by request, 2026-12-22). */}
                        {!layoutEditable &&
                          slot(
                            "events",
                            <div
                              className={cn(
                                // No top margin stacked when there is nothing above to
                                // stand apart from — the metrics half is gone.
                                activeSeriesDefs.length > 0 && "mt-5",
                                "lg:relative lg:mt-0",
                                // The same `auto-fit` the channels use, against the same
                                // floor: a half wide enough for two event cards side by
                                // side gets them, and the cards themselves never had to
                                // know about it.
                                //
                                // Only while there ARE cards. That floor is 320px — a
                                // card's width — and a track cannot go under it, so with
                                // the events hidden the outline was held at 320 inside a
                                // half the handle had taken down to 200 and spilled 120px
                                // out of the card. Nothing to lay out, no layout: the
                                // outline is then the half's only child and simply fills
                                // it.
                                // The events' high-water mark (by request, 2026-09-28):
                                // an outline the height of the tallest the cards have been
                                // this session, never less, so a shorter card leaves room
                                // in it instead of shortening the page — which pulled the
                                // page up under the reader whenever it shrank near the
                                // bottom. Dashed (by request, the same day): a place for
                                // cards, not a card. `isolate` keeps the outline, drawn behind the
                                // cards, inside this box rather than behind the page.
                                // The test copy: a filled card instead, whatever height
                                // its row gives it (by request, 2026-11-12).
                                layoutEditable
                                  ? cn(
                                      "sm:rounded-[22px] sm:bg-card lg:overflow-y-auto",
                                      DARK_CARD_HAIRLINE_SM,
                                    )
                                  : "lg:isolate lg:before:absolute lg:before:inset-0 lg:before:-z-10 lg:before:rounded-[22px] lg:before:border lg:before:border-dashed lg:before:border-foreground/15 lg:before:content-['']",
                              )}
                              // The high-water mark only while the row has no height set
                              // by hand: there the set height is a ceiling, and a floor
                              // above it would push the card past it.
                              style={
                                eventsMinH && layout.heightOf("events") == null
                                  ? { minHeight: eventsMinH }
                                  : undefined
                              }
                            >
                              {/* The cards' own height, measured for the mark above. One
                      column: each event a full card, 18px apart. */}
                              <div
                                ref={setEventsInner}
                                className={cn(
                                  eventsOn &&
                                    "lg:flex lg:flex-col lg:gap-[18px]",
                                )}
                              >
                                {!eventsOn && (
                                  <ReadingPlaceholder>
                                    {t.menus.eventsHidden}
                                  </ReadingPlaceholder>
                                )}
                                {eventsOn &&
                                  // A fragment because the switch guards two things — the
                                  // headline card and whatever else covers the same instant.
                                  renderEventCards()}
                              </div>

                              {/* The handle on the halves' shared edge — the chart/map
                      split's twin, and deliberately the same object: one
                      grip idiom on this page, not two. Standing in the
                      channel it always says the edge moves, instead of
                      waiting to be discovered. Arrows move it the way they
                      point; a double click puts the halves back. */}
                              <button
                                type="button"
                                role="separator"
                                aria-orientation="vertical"
                                aria-label={t.reading.split}
                                // Only once the reader has moved it: at rest the split is
                                // `1fr` and its width lives in the DOM, and reading a ref
                                // during render is exactly what this project's lint rule
                                // forbids. No value beats a value measured at the wrong
                                // moment.
                                aria-valuenow={
                                  readWidth != null
                                    ? Math.round(readWidth)
                                    : undefined
                                }
                                aria-valuemin={readMinLeft}
                                onPointerDown={startReadResize}
                                onPointerMove={moveReadResize}
                                onPointerUp={endReadResize}
                                onPointerCancel={endReadResize}
                                onPointerEnter={(event) => {
                                  if (event.pointerType === "mouse")
                                    setReadHover(true);
                                }}
                                onPointerLeave={() => setReadHover(false)}
                                onBlur={() => setReadHover(false)}
                                onDoubleClick={() => setReadWidth(null)}
                                onKeyDown={(event) => {
                                  if (event.key === "ArrowRight")
                                    setReadWidth(
                                      Math.min(
                                        maxReadWidth(),
                                        currentReadWidth() + 24,
                                      ),
                                    );
                                  else if (event.key === "ArrowLeft")
                                    setReadWidth(
                                      Math.max(
                                        readMinLeft,
                                        currentReadWidth() - 24,
                                      ),
                                    );
                                  else return;
                                  event.preventDefault();
                                }}
                                // A 32px grab area showing 4px of bar: a 4px target is a
                                // target you miss. Centred on the channel — half the gap
                                // left of this column's edge. It is a grid item like the
                                // cards, so it is taken out of the flow with `absolute`;
                                // otherwise it would claim a cell of its own and push one
                                // card off the row. Near the top and not centred (by
                                // request, 2026-09-28): the column is as tall as its
                                // tallest card, and centred the grip slid out of reach
                                // below the fold.
                                className={cn(
                                  "absolute top-6 left-0 z-20 hidden h-24 w-8 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center outline-none focus-visible:[&>span]:bg-foreground lg:-ml-[11px]",
                                  // No split to move while the channels' half is gone.
                                  activeSeriesDefs.length > 0 && "lg:flex",
                                  // Nor in the test copy, where the halves are cards.
                                  layoutEditable && "lg:hidden",
                                )}
                              >
                                <span
                                  aria-hidden
                                  className={cn(
                                    "h-full w-1 rounded-full transition-colors",
                                    readActive || readHover
                                      ? "bg-foreground"
                                      : "bg-muted-foreground/40",
                                  )}
                                />
                              </button>
                            </div>,
                          )}
                      </div>
                    )}
                  </div>
                )}
              </div>,
            )}
          </>
        )}
      </SessionCards>
    </SessionDataContext.Provider>
  );
}

/**
 * The wave glyph beside "Telemetria" — the phone's card head and the
 * desktop twin wear the same one, so it is written once.
 *
 * The stroke is 2.25 and not 1.5 because what gets painted is
 * `width × (size on screen ÷ viewBox)`: the art is drawn in a 30-wide box
 * and rendered at 20px, so 1.5 ÷ (20/30) is what lands on the page's
 * 1.5px. Changing the size means changing both numbers.
 */
const TELEMETRY_GLYPH_CLASS =
  "h-auto w-[20px] shrink-0 text-foreground [&_path]:[stroke-width:2.25]";

/**
 * The page's shell.
 *
 * **A phone keeps two cards** — what the recording IS, and the reading of
 * it: the two are a scroll apart there, and a rule between them would be a
 * hairline asking to be noticed where a gap says the same thing unread.
 *
 * **A wide screen breaks the second card apart**, one card per subject:
 * identity beside its figures, the two filter sets, then the plot, the map
 * and the readout. The single continuous card was one object holding five
 * unrelated things, and at this width that reads as a wall; separate cards
 * let the eye find the one it wants. The sections carry their own
 * `sm:rounded-lg sm:bg-card`, so this wrapper simply stops being a card
 * from `sm` up.
 *
 * The identity card is rendered whatever the file does — while it downloads,
 * and if it fails — so the page never opens on a spinner alone.
 */
function SessionCards({
  header,
  resume,
  corner,
  tabs,
  overview = true,
  children,
}: {
  header: ReactNode;
  /** False on the other tabs: their blocks are cards of their own at every
   * width, so the phone's single card and its "Telemetria" head stand down. */
  overview?: boolean;
  /** The résumé figures, once the file has been parsed: since 2026-12-16
   * a row of cards of their own under the section tabs, no longer inside
   * the identity's card. */
  resume?: ReactNode;
  /** The session's section tabs, between the identity and the figures. */
  tabs?: ReactNode;
  /** The duration and the track's buttons: from `lg` a column of their
   * own on the card's right, behind a rule; on a phone, between the
   * identity and the figures. */
  corner?: ReactNode;
  children: ReactNode;
}) {
  const t = useProDict().analysis;
  return (
    // 24 between the page's rows from `sm`, as the Figma (2026-12-16): the
    // header, the tabs, the figures and every card row below them.
    <div className="space-y-[18px] sm:space-y-6">
      {/* Identity and its figures: stacked while there is no room, side by
          side from `2xl`, which is where nine tiles still read beside the
          name. At `xl` they were 81px wide and "36.0 km/h" broke in two —
          measured, not guessed. Stacked, the figures take the full width and
          go back to one comfortable row from `lg`. */}
      <div
        className={cn(
          // Opaque white again. It spent a while at 40%, letting the lab's
          // dot texture through, and the light outline that went with it has
          // gone too — that ring existed only because the translucent fill
          // landed on #f5f5f5 against a #efefef page and stopped drawing its
          // own edge. White on the page reads on its own, which is the rule
          // the rest of the app keeps.
          // `relative`: the header's settings button is absolutely placed,
          // and from `2xl` — where the header is a column beside the tiles —
          // it measures its corner from this card, not from the column.
          // From `2xl` the tiles sit in the card's bottom-right corner (by
          // request, 2026-09-27), 24px in from both edges: down there they
          // are clear of that button, which keeps the top-right, so they no
          // longer need the lane they kept for it when centred.
          // From `lg` (by request, 2026-11-09, from a mockup): two columns —
          // the identity over its figures on the left, and on the right,
          // behind a rule, the duration and the track's buttons, centred
          // top to bottom. On a phone the corner stands between the
          // identity and the figures, as before.
          "relative rounded-lg bg-card lg:grid lg:grid-cols-[minmax(0,1fr)_auto]",
          DARK_CARD_HAIRLINE,
        )}
      >
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">{header}</div>
        {corner && (
          <div className="px-5 pb-5 sm:px-6 lg:col-start-2 lg:row-start-1 lg:flex lg:items-center lg:justify-center lg:border-l lg:border-border lg:px-14 lg:py-6">
            {corner}
          </div>
        )}
      </div>
      {tabs}
      {resume}
      {!overview && (
        <div className="mt-5 space-y-[18px] sm:space-y-6">{children}</div>
      )}
      {overview && (
        <>
          {/* `mt-5` — 20px above this block, half the 40 it carried. The 40 was
          there to make the recording's identity and its reading read as two
          chapters rather than two cards in a list, and it no longer has to
          do that work alone: the block below now opens on the page with its
          own switch row and the plot's head, which separate the two on their
          own.

          Written as a margin on this side and not as a bigger `space-y`
          above, which would have stretched every gap on the page. And it has
          to be LARGER than the 18px the `space-y` puts under the card above:
          adjacent sibling margins collapse to the greater of the two rather
          than adding up, so anything up to 18 here would change nothing —
          which is also the floor this value cannot go under. */}
          <div
            className={cn(
              "mt-5 rounded-lg bg-card sm:space-y-6 sm:rounded-none sm:bg-transparent",
              // A card only on a phone: the ring goes with the background.
              DARK_CARD_HAIRLINE,
              "sm:dark:ring-0",
            )}
          >
            {/* The reading's title. On a phone it is the head of the one card
            that follows; on desktop it stands on the page between the
            filters and the plot they configure — see the twin below. */}
            <div className="flex items-center gap-2.5 px-5 pt-5 sm:hidden">
              <ImuChartGlyph className={TELEMETRY_GLYPH_CLASS} />
              <h2 className="font-display text-xl font-semibold">
                {t.telemetry}
              </h2>
            </div>
            {children}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * In what frame the reading is: the sensor's, or the bike's. One quiet line
 * beside the panel switches, because it changes what every lean, pitch and
 * braking figure on the page means.
 *
 * Three states, in the words the rider needs: "Sensor" when the file has
 * no calibration; "Bicicleta" when gravity is on +Z; and, when the ride
 * could also say where forward is, the angle the sensor sits at and how
 * sure the vote was. A ride without GPS, or without enough accelerating
 * and braking to vote, says so instead of pretending. An inverted lateral
 * check is a warning, not a badge: it means the axes do not behave as a
 * right-handed sensor's should, and nothing on the page should be trusted
 * until the firmware says why.
 */
/**
 * Says when the file arrived with its frames rotated and the reader had to
 * put the words back (realign.ts). A warning colour on purpose: the numbers
 * on the page are now believed, not read, and the firmware still has the
 * fault. Nothing when the file was clean.
 */

/**
 * How the file was read — the realignment warning and the mounting line —
 * under the session's provenance line in the header (by request,
 * 2026-09-27; they stood beside the panel switches, where they read as a
 * control's label). Nothing until the recording is loaded.
 */
/** The zoom row's small switch — "Valores"'s track and thumb, for the
 * rider-sag reference's two. */
/**
 * Holds its child still on the screen from the first scroll (the telemetry
 * map, by request, 2026-12-17: "fixo ao browser"). A sticky whose `top` is
 * where the child already stands with the page at its head, so the page
 * moves and it does not — kept short of the window's foot, and let go
 * where its row of cards ends, so it never sits over what follows. From
 * `lg`; below it the child stays in the flow.
 */
/** A tab's map that keeps in view as the page scrolls past a tall row
 * (the Telemetria's and the Sectores', 2026-12-18): as tall as the
 * overview's map at its default — 629 px beside the plot there — within
 * the window, and the column it rides in dotted where it is not, so the
 * empty height under it reads as its lane. */
const FLOATING_MAP_CLASS =
  "h-[360px] rounded-lg lg:h-[min(629px,calc(100dvh-48px))]";
function FloatingMapColumn({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-full rounded-lg lg:bg-[radial-gradient(circle,rgb(16_16_20/0.16)_1px,transparent_1.5px)] lg:bg-size-[14px_14px] lg:dark:bg-[radial-gradient(circle,rgb(255_255_255/0.14)_1px,transparent_1.5px)]">
      <PinnedInView>{children}</PinnedInView>
    </div>
  );
}

function PinnedInView({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    const slot = el?.parentElement;
    if (!el || !slot) return;
    const measure = () => {
      // The slot is not sticky: its place on the page is the child's
      // place at scroll 0.
      const atHead = slot.getBoundingClientRect().top + window.scrollY;
      setTop(
        Math.max(
          24,
          Math.min(atHead, window.innerHeight - el.offsetHeight - 24),
        ),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    observer.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return (
    <div
      ref={ref}
      className="min-w-0 lg:sticky lg:flex-none!"
      style={{ top: top ?? 24 }}
    >
      {children}
    </div>
  );
}

function SmallSwitch({
  label,
  checked,
  onToggle,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className="flex h-8 cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground"
    >
      {label}
      <span
        aria-hidden
        className={cn(
          "relative h-4 w-7 shrink-0 rounded-full transition-colors",
          checked ? "bg-foreground" : "bg-muted-foreground/30",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 left-0.5 size-3 rounded-full bg-background transition-transform",
            checked && "translate-x-3",
          )}
        />
      </span>
    </button>
  );
}

/** The mounting line under the session's name, off for now (2026-11-12). */
const SHOW_MOUNTING_BADGE = false;

export function SessionFileBadges() {
  const session = useContext(SessionDataContext);
  // How the IMU's words were put back is the analysis's business: Dev info
  // (2026-11-23). The vibration warning joined it on 2026-12-16, by
  // request: both are the owner's reading of the file, not the rider's.
  const adminUi = useAdminUi();
  if (!session || !adminUi) return null;
  return (
    <p className="mt-1 flex flex-wrap items-baseline gap-x-2.5">
      <RealignmentBadge session={session} />
      {/* "Bicycle · forward by the logger (57%)" hidden for now (by
          request, 2026-11-12); kept to come back. */}
      {SHOW_MOUNTING_BADGE && <MountingBadge session={session} />}
      <VibrationBadge session={session} />
    </p>
  );
}

/** Said when the sensor spent a real part of the ride shaken past reading
 * (VIBRATION_LIMIT_G), which a motorbike's engine does and a bicycle does not:
 * the pitch is hidden at those instants, and the other figures are in doubt. */
function VibrationBadge({ session }: { session: ImuSessionData }) {
  const t = useProDict().analysis.vibration;
  const share = useMemo(() => {
    if (session.unfilteredVibrationG)
      return vibrationShare(session.unfilteredVibrationG);
    const { tMs, ax, ay, az } = session.channels;
    return vibrationShare(vibrationSeries(tMs, ax, ay, az));
  }, [session]);
  if (share < VIBRATION_WARNING_SHARE) return null;
  return (
    <span className="text-xs text-destructive tabular-nums" title={t.title}>
      {t.text(Math.round(share * 100))}
    </span>
  );
}

/** Doubtful time under this share, %, is hard riding more often than a
 * fault, and is not worth a warning. */
const REALIGN_DOUBT_PCT = 5;

/** Shown when words were really put back, or when enough of the time still
 * does not read as a sensor on a bike — each with its own words, so a file
 * nothing was corrected in never says it was. */
function RealignmentBadge({ session }: { session: ImuSessionData }) {
  const t = useProDict().analysis.realignment;
  const r = session.realignment;
  if (!r) return null;
  const lost = Math.round((r.unresolvedMs / r.totalMs) * 100);
  const doubtful = lost >= REALIGN_DOUBT_PCT;
  const rotated = r.rotatedMs > 0;
  if (!rotated && !doubtful) return null;
  let text: string;
  let title: string;
  if (rotated) {
    const pct = Math.round((r.rotatedMs / r.totalMs) * 100);
    const stretches = r.segments.filter((s) => s.k !== 0).length;
    text = t.text(pct < 1 ? "<1" : `${pct}`);
    title = t.title(stretches, Math.round(r.windowMs / 100) / 10);
    if (doubtful) {
      text += t.lost(lost);
      title += t.lostTitle(lost);
    }
  } else {
    text = t.doubtful(lost);
    title = t.doubtfulTitle(lost);
  }
  return (
    <span className="text-xs text-destructive tabular-nums" title={title}>
      {text}
    </span>
  );
}

function MountingBadge({ session }: { session: ImuSessionData }) {
  const t = useProDict().analysis.mounting;
  const { aligned, mounting } = session;
  if (!aligned) {
    return (
      <span className="text-xs text-muted-foreground" title={t.sensorTitle}>
        {t.sensor}
      </span>
    );
  }
  const pct = mounting ? Math.round(mounting.confidence * 100) : 0;
  const yaw = mounting ? Math.round(mounting.yawDeg) : 0;
  let text: string;
  let title: string;
  let warn = false;
  if (!mounting) {
    text = t.frontUndefined;
    title = t.frontUndefinedTitle;
  } else if (mounting.source === "logger") {
    const from = session.orientation?.inheritedFrom;
    text = from ? t.orientationFrom(from, pct) : t.frontByLogger(pct);
    title = t.loggerTitle(mounting.intervals, pct, yaw);
    if (from) title += t.inheritedTitle(from);
  } else if (mounting.applied) {
    text = t.frontAt(yaw, pct);
    title = t.gpsTitle(mounting.intervals, pct);
  } else {
    text = t.frontUncertain(pct);
    title = t.uncertainTitle(yaw, pct, mounting.intervals);
  }
  if (mounting && mounting.headingCheck === "inverted") {
    warn = true;
    text += t.invertedAxes;
    title += t.invertedTitle;
  }
  return (
    <span
      className={cn(
        "text-xs tabular-nums",
        warn ? "text-destructive" : "text-muted-foreground",
      )}
      title={title}
    >
      {text}
    </span>
  );
}

/**
 * The panel switches, alone on the page above the cards they govern.
 *
 * They are the only controls left outside a card, and that is the point:
 * the metric and event menus decide what is drawn INSIDE the plot and now
 * ride on its own head, while these two decide which cards stand at all.
 * A control that adds and removes cards does not belong to any one of them.
 *
 * Right-aligned on an otherwise empty row, so the eye meets the three cards
 * first and finds the switches only when it looks for them.
 */
function PanelSwitchRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="hidden items-center justify-end gap-2 px-1 pt-1 sm:flex">
      {children}
    </div>
  );
}

/** How many metrics the legend names before it starts counting. Four is what
 * fits beside the title in the narrowest desktop column measured; past that
 * the names would start eating the menus. */
const LEGEND_MAX = 4;

/**
 * What the plot is drawing, said in its own head.
 *
 * A legend and not a control: the menu beside it is the single place a
 * metric is switched, and putting a second set of toggles here would bring
 * back exactly the two-controls-for-one-job the pill wall was removed for.
 * What it buys back is the state at a glance that a closed menu cannot give
 * — and it costs nothing to keep true, since it reads the same list the
 * plot does.
 *
 * The mark is the series' own colour, so the chip and the line it names are
 * the same object. Past four it counts the rest, because the row has a menu
 * and a title to house as well.
 */
function MetricLegend({
  defs,
}: {
  defs: { id: string; label: string; color: string; noSignal?: boolean }[];
}) {
  if (defs.length === 0) return null;
  const shown = defs.slice(0, LEGEND_MAX);
  const rest = defs.length - shown.length;
  return (
    // Nothing here shrinks. Four names plus the title plus two menus ask for
    // more than the middle column has at 1400, and the first version let the
    // names truncate to keep one line — which produced "● F.", a chip that
    // names nothing. A legend that cannot be read is not a legend, so the
    // row wraps instead (see the head) and the head grows a line on the one
    // case that causes it: many metrics on at once.
    // The names are decoration, the plot says them; the warning is not, so
    // the hiding from a screen reader is on each name and not on the row.
    <div className="flex items-center gap-1.5">
      {shown.map((def) => (
        <span
          key={def.id}
          aria-hidden
          // White, where the menus beside it are the page's own colour. On
          // the background `--muted` is #f1f1f1 against #efefef — two levels,
          // a chip you cannot see. Making it white instead of outlining it
          // like the menus is also the tell: an outlined pill next to an
          // outlined menu invites a click, and this one does nothing.
          // `rounded-[6px]`, not a token: the app's scale starts at 11px
          // (`rounded-sm`) and a 24px-tall chip at 11 is most of the way to
          // a capsule, which is the shape the controls use. A small radius
          // is the second thing, after the fill, that keeps a legend from
          // reading as something you press.
          className="flex h-6 shrink-0 items-center gap-1.5 rounded-[6px] border border-border bg-card px-2 text-xs font-medium"
        >
          <span
            className="size-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: def.color }}
          />
          {def.label}
        </span>
      ))}
      {rest > 0 && (
        <span className="flex h-6 shrink-0 items-center rounded-[6px] bg-card px-2 text-xs font-medium text-muted-foreground">
          +{rest}
        </span>
      )}
      {defs
        .filter((def) => def.noSignal)
        .map((def) => (
          <ImuSignalWarning key={def.id} label={def.label} />
        ))}
    </div>
  );
}

/**
 * The plot's head: the mark, the name, what is being drawn, and the two
 * menus that decide it.
 *
 * On the page background and not on the card, which is the whole point of
 * where it sits. It used to stand above all THREE cards, which said it
 * governed all three — it never did; the Rider panel and the map take
 * nothing from these menus but the event filter. Now it stands above one,
 * in that column, on the page: a section title over the section it names,
 * with the picture in a card beneath. Put inside the card it read as a
 * strip of chrome bolted to the plot.
 *
 * No side padding: it lines up with the card's edges rather than with the
 * axis times inside it. Standing on the page it belongs to the column, not
 * to the plot's inner grid, and an inset would have read as a margin nobody
 * else on this page keeps.
 */
function ChartCardHeading({
  legend,
  controls,
}: {
  legend?: React.ReactNode;
  controls?: React.ReactNode;
}) {
  const t = useProDict().analysis;
  return (
    // `flex-wrap` and a row gap: the legend never shortens a name, so when
    // the title, four chips and two menus do not fit — the middle column is
    // 617px at 1400 and four chips alone want ~290 — the menus drop to a
    // second line rather than everything being crushed on one. Costs 36px of
    // head, and only while many metrics are on.
    // Inside the plot's card since 2026-11-12: the card's 20 px padding
    // around it, a rule under it from edge to edge (by request, the same
    // day), and the plot 16 px below.
    <div className="hidden flex-wrap items-center gap-x-2.5 gap-y-2 border-b border-border px-5 pt-5 pb-5 sm:flex sm:px-8 sm:py-7 min-[100rem]:px-10 min-[100rem]:py-9">
      <ImuChartGlyph className={TELEMETRY_GLYPH_CLASS} />
      <h2 className="font-display text-xl font-semibold whitespace-nowrap">
        {t.telemetry}
      </h2>
      {legend}
      {controls && (
        // Pushed to the far end by `ml-auto` rather than by making the row
        // `justify-between`: the glyph and the title are one group with a
        // gap of their own, and space-between would have prised them apart.
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {controls}
        </div>
      )}
    </div>
  );
}

/** The gauge's box, in the units the wedge is drawn in. */
const GAUGE_HALF = 56;
const GAUGE_H = 20;
/**
 * The box the reading gets, whatever its shape: it takes the space the name
 * and the number leave and no more.
 *
 * Fluid rather than fixed because a fixed one had to be sized for the widest
 * window and then crushed the row in a narrow one — at 700px it ate the names
 * down to an ellipsis. The name and the number are the parts that must not
 * move; the ramp is the part that can breathe.
 */
const GAUGE_BOX = "h-5 min-w-10 max-w-56 flex-1";

/**
 * The outline that stands where a half's cards would be when it has none.
 *
 * It exists for the layout as much as for the reader: the two halves share a
 * draggable edge, and a half that disappeared when it emptied would take the
 * handle with it — turning the events off would cost the split too.
 *
 * Dashed and not a card: the app's own empty-state line (`border-input`, the
 * optional-fields blocks), which says "nothing here yet" without pretending
 * to be a surface. It carries a word, because an unexplained empty box makes
 * the reader wonder what broke; what it says is what the menu that emptied it
 * says, so the two agree.
 */
function ReadingPlaceholder({
  children,
  className,
}: {
  children: React.ReactNode;
  /** Extra classes — the metrics half hides its outline below `lg`. Placed
   * after the base so a `hidden lg:flex` wins over the `flex`. */
  className?: string;
}) {
  return (
    // Fills its half, whatever the reader has left it — the width is not
    // this box's to decide. It was pinned at 200 for a while, and the pin was
    // what made an empty half look like a hole: with the handle able to take
    // that half down to 200px (READ_MIN_W_EMPTY), the outline can simply
    // follow it and the same 200 stops being written in two places to mean
    // two different things.
    <div
      className={cn(
        "flex min-h-[128px] w-full items-center justify-center rounded-[12px] border border-dashed border-input px-5 text-center text-sm text-muted-foreground",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * What a channel did across the WHOLE recording — its two extremes and its
 * mean — as one line in the head of its card.
 *
 * Two decimals and not the four the instant carries: three figures at four
 * decimals is a line nobody reads, and these are here to give the instant a
 * scale, not to be transcribed. The number worth reading to the digit is the
 * one printed big underneath.
 *
 * The whole session and not the chart's window, so these never move while the
 * plot is zoomed — the same population the gauge below is anchored to.
 */
function SessionStatLine({
  stats,
  unit,
  locale,
  fit = false,
  decimals = 2,
}: {
  stats: { min: number; max: number; avg: number };
  unit: string;
  /** Two, as the rest of the page; none for a raw ADC count. */
  decimals?: number;
  /** The reader's language, for the decimal separator. */
  locale: Locale;
  /** Never wider than its card: a line of its own when it does not fit
   * beside the name, scrolling sideways when not even that — the test copy,
   * whose cards can be made narrow. */
  fit?: boolean;
}) {
  const t = useProDict().analysis.reading;
  const figures = [
    { label: t.min, value: stats.min },
    { label: t.max, value: stats.max },
    { label: t.avg, value: stats.avg },
  ];
  return (
    // Three cells in an outlined box, told apart by rules rather than by the
    // dots that used to sit between them: a rule needs no space of its own,
    // and it says "another figure" at a glance where a `·` had to be read.
    // The box takes the card's own 12px radius — one number for the two, not
    // a second one to keep in step.
    //
    // A line of its own on a phone and beside the name from `sm`. Squeezed in
    // next to the name at 375px it took enough width to break "Acelerar e
    // travar" over two lines and still wrapped itself; a full line costs the
    // height of one box and neither happens.
    <span
      className={cn(
        "scrollbar-none flex w-full divide-x divide-border overflow-x-auto rounded-[12px] border border-border text-xs leading-tight text-muted-foreground sm:w-auto",
        fit ? "max-w-full" : "sm:overflow-visible",
      )}
    >
      {figures.map((figure) => (
        <span
          key={figure.label}
          // One line each, always: a figure broken from its own label reads as
          // two things. The padding is `px-2.5` for it — at `px-3` the three
          // cells came to 316px against the 305 a 375px phone gives them.
          //
          // What cannot be promised is that they always FIT: a gyro reads in
          // hundreds of °/s and three of those overflow any phone. The box
          // scrolls sideways on its own in that case (`overflow-x-auto`, and
          // no scrollbar drawn) — the page never has to.
          className="flex-1 px-2.5 py-2 text-center whitespace-nowrap"
        >
          {figure.label}{" "}
          <span className="font-medium text-foreground tabular-nums">
            {proNumber(figure.value, locale, decimals)}
            {unit}
          </span>
        </span>
      ))}
    </span>
  );
}

/**
 * Where the instant sits against the biggest reading its own channel produced
 * in this session.
 *
 * **Zero is at the middle of the box in every row**, whatever the shape, so a
 * column of these reads as one scale: nothing is ever painted left of the
 * middle unless the reading is actually negative.
 *
 * Two shapes, because two kinds of quantity:
 *
 * - **Unsigned** (the G force, the roughness) get a wedge in the right half.
 *   A ramp and not a bar because the quantity is not a proportion of anything
 *   the reader chose — it is "how big is this next to the biggest" — and the
 *   widening ramp says *more* in a way a uniform bar does not. The fill is a
 *   smaller similar triangle, so its area grows quadratically: half the peak
 *   paints a quarter of the ink, which is honest about how far the top is.
 * - **Signed** channels get a bar that grows out of the middle, left for
 *   negative and right for positive, with a tick standing at zero. For these
 *   the sign IS the direction — braking against accelerating, leaning left
 *   against right — and a ramp that folded both into one length would throw
 *   away the half of the reading that says which way.
 *
 * `aria-hidden`: the exact number sits right beside it.
 */
function MetricGauge({
  value,
  peak,
  signed,
  className,
}: {
  value: number;
  /** The channel's biggest magnitude this session — the gauge's full end. */
  peak: number;
  signed: boolean;
  className?: string;
}) {
  const W = GAUGE_HALF * 2;
  const H = GAUGE_H;
  // A flat channel divides into NaN, and a rolling reading can momentarily
  // sit above the whole-session peak it is scaled against.
  const raw = peak > 0 && Number.isFinite(value) ? value / peak : 0;
  const f = Math.min(Math.max(raw, -1), 1);

  // The bar is CSS and not SVG for one reason: the gauge changes width with
  // the breakpoint, and an SVG stretched to fit drags its round caps out into
  // ellipses. A CSS radius is measured in pixels at paint time, so the caps
  // stay caps at every width. The wedge can stay SVG — a triangle has no
  // curve to distort, only a slope.
  if (signed) {
    const positive = f >= 0;
    return (
      <span
        aria-hidden
        className={cn("relative flex items-center", GAUGE_BOX, className)}
      >
        <span className="h-2 w-full rounded-full bg-muted" />
        {f !== 0 && (
          <span
            // Square where it meets zero, round at the reading: a rounded
            // corner against the tick made the fill look as if it started a
            // hair away from the origin, the one place that has to be exact.
            className={cn(
              "absolute h-2 bg-foreground",
              positive ? "rounded-r-full" : "rounded-l-full",
            )}
            style={{
              left: `${positive ? 50 : 50 + f * 50}%`,
              width: `${Math.abs(f) * 50}%`,
            }}
          />
        )}
        {/* Zero, standing taller than the bar so it still reads as the origin
            when the fill starts right at it. */}
        <span className="absolute left-1/2 h-5 w-[1.5px] -translate-x-1/2 bg-foreground" />
      </span>
    );
  }

  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className={cn(GAUGE_BOX, className)}
    >
      <polygon
        points={`${GAUGE_HALF},${H} ${W},0 ${W},${H}`}
        className="fill-muted"
      />
      {f > 0 && (
        <polygon
          points={`${GAUGE_HALF},${H} ${GAUGE_HALF + f * GAUGE_HALF},${H - f * H} ${GAUGE_HALF + f * GAUGE_HALF},${H}`}
          className="fill-foreground"
        />
      )}
    </svg>
  );
}

/**
 * One event at the cursor: its mark on a fixed dark tile, its name, and its
 * figures as labelled columns.
 *
 * The tile is `bg-sidebar` — the app's fixed dark surface — rather than
 * `bg-foreground`, because the curve marks carry a fixed mint arrow: on a
 * tile that inverts with the theme, that mint would land on white in dark
 * mode and disappear. Fixed dark keeps one contrast in both themes.
 */
/** The shock's own window drawn small: |a| over its 40 ms, scaled to its
 * peak, with a tick where the trigger fell — enough to see whether the hit
 * was one sharp sample or a pulse with a body. */
function ShockWindow({ hit }: { hit: ImuHighGEvent }) {
  const t = useProDict().analysis;
  const n = hit.x.length;
  if (n < 2 || !(hit.peakG > 0)) return null;
  const width = 96;
  const height = 36;
  const points = Array.from({ length: n }, (_, k) => {
    const g = Math.hypot(hit.x[k], hit.y[k], hit.z[k]);
    return `${((k / (n - 1)) * width).toFixed(1)},${(height - 2 - (g / hit.peakG) * (height - 4)).toFixed(1)}`;
  }).join(" ");
  const triggerX = (hit.preTriggerSamples / (n - 1)) * width;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-9 w-24 shrink-0 text-foreground"
      role="img"
      aria-label={t.shockWindow(
        ((n * 1000) / hit.sampleRateHz).toFixed(0),
        hit.sampleRateHz,
      )}
    >
      <line
        x1={triggerX}
        x2={triggerX}
        y1={0}
        y2={height}
        className="stroke-foreground/25"
        strokeWidth={1}
      />
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function EventCard({
  title,
  Icon,
  timeMs,
  outsideMs = 0,
  confidence,
  metrics,
  className,
  action,
  picked = false,
}: {
  /** The event just picked on the distribution: marked so the page can
   * scroll to this card. */
  picked?: boolean;
  /** Null for an instant no event covers: the card drops the headline and
   * promotes the time into its place. */
  title: string | null;
  Icon: ComponentType<{ className?: string }>;
  timeMs?: number;
  /** How far the instant is outside the event's own span, ms — negative
   * before it, positive after, 0 inside. Outside, the card stands (it is
   * within the event's reach) but says so, and its live modules dim: the
   * facts are the event's and hold; the "agora" readings are the instant's
   * and the instant is not in the event. */
  outsideMs?: number;
  confidence: number | null;
  metrics: EventMetric[];
  className?: string;
  /** A control that acts on the event — the Snapshot button — placed at
   * the head's far end, before the confidence. */
  action?: ReactNode;
}) {
  const t = useProDict().analysis.card;
  const locale = useProLocale();
  // The confidence is the detector's, for tuning it: Admin only
  // (2026-11-23).
  const adminUi = useAdminUi();
  const shownConfidence = adminUi ? confidence : null;
  const featured = metrics.filter((m) => m.profile);
  const compared = metrics.filter(
    (m) => !m.profile && (m.now != null || m.progress != null),
  );
  const plain = metrics.filter(
    (m) => !m.profile && m.now == null && m.progress == null,
  );
  const outside = title != null && outsideMs !== 0;
  /**
   * The titleless card's single figure, printed in its head. Guarded on the
   * count and not just on the title: the card is built with exactly one
   * metric today, and if a second ever arrives the body should take them
   * rather than the head quietly dropping it.
   */
  const soleFigure = title == null && metrics.length === 1 ? metrics[0] : null;
  const hasBody = metrics.length > 0 && soleFigure == null;
  /**
   * Under 600 px wide the action leaves the head for a foot of its own,
   * pinned to the card's bottom under a rule like the head's (by request,
   * 2026-11-23): in a narrow card the head wrapped it onto a line of its
   * own, and a tall card scrolled it away. Measured, not a container query,
   * so the button is drawn in one place only — it opens a dialog.
   */
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setNarrow(entry.contentRect.width < EVENT_CARD_FOOT_BELOW_PX),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const actionInFoot = action != null && narrow;
  const actionNode = action && (
    // Outside the event the button keeps its place but is hidden and inert
    // (by request, 2026-09-28): the card wraps the same way inside and out,
    // so it never changes height as the cursor crosses the event's edge —
    // and a Snapshot is not made from a neighbour's event.
    <div className={cn(outside && "invisible")} inert={outside || undefined}>
      {action}
    </div>
  );
  const words = useProDict().analysis;
  /** The unit after a figure: no space before "°" or "/…". */
  const unitGap = (unit: string) => (/^[°/]/.test(unit) ? "" : " ");
  // The plain boxes wear marks only when every one of them has one: a
  // lonely glyph in a row reads as the others having lost theirs.
  const plainIcons = plain.length > 0 && plain.every((m) => m.Icon);
  return (
    // A card of its own on the page. Redrawn 2026-12-17 from a supplied
    // layout, for a clearer order of reading: the event's name big, then
    // its headline figure in a dark block, then the facts in grey boxes
    // and the peaks with their bars. Outside the event — within its reach
    // but not inside it — the whole card dims to a ghost of the event the
    // cursor just left.
    // `overflow-clip`, not `hidden`: it still trims the corners, but it is
    // not a scroll box, so the foot can stick to the bottom of the one that
    // scrolls around the card.
    <div
      ref={cardRef}
      data-picked-event={picked || undefined}
      className={cn(
        "@container scroll-mt-6 overflow-clip rounded-[22px] bg-card",
        DARK_CARD_HAIRLINE,
        // No longer dimmed outside the event (by request, 2026-12-18):
        // the head's "before / after" says it, and a ghost read as a fault.
        className,
      )}
    >
      {/* The TabCard's insets (2026-12-17): its head's top, so this
          card's title stands level with its neighbour's, and its body's
          sides and bottom. */}
      <div
        className={cn(
          "px-5 pt-4 sm:px-8 sm:pt-6 min-[100rem]:px-10 min-[100rem]:pt-7",
          // A head alone (no event under the cursor) as much under as over.
          hasBody
            ? "pb-5 sm:pb-7 min-[100rem]:pb-9"
            : "pb-4 sm:pb-6 min-[100rem]:pb-7",
        )}
      >
        {/* The head: the mark, the name big, and under it the time and the
            confidence on one quiet line; the actions on the right.
            `min-h-14` holds its height when the actions are not there
            (outside the event), so the card does not jump. */}
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-[#18191C] text-[#C8F500] dark:bg-white/[0.06]">
              <Icon className="h-5 w-auto max-w-6" />
            </span>
            <div className="min-w-0">
              {title && (
                <p className="font-display text-xl leading-tight font-semibold">
                  {title}
                </p>
              )}
              {timeMs != null && (
                <p
                  className={cn(
                    "mt-0.5 flex items-center gap-1.5 tabular-nums",
                    title
                      ? "text-xs text-muted-foreground"
                      : "leading-tight font-semibold",
                  )}
                >
                  <ImuClockIcon
                    className={cn("shrink-0", title ? "size-3" : "size-4")}
                  />
                  <span className="truncate">
                    {formatSessionTime(timeMs, true)}
                    {outside &&
                      ` · ${(outsideMs < 0 ? t.before : t.after)(
                        // Rounded UP to the tenth: 20 ms outside is "0,1 s",
                        // never "0,0 s antes", which contradicts itself.
                        proNumber(
                          Math.ceil(Math.abs(outsideMs) / 100) / 10,
                          locale,
                          1,
                        ),
                      )}`}
                    {shownConfidence != null &&
                      ` · ${t.confidence} ${Math.round(shownConfidence * 100)}%`}
                  </span>
                </p>
              )}
            </div>
          </div>
          {action && !actionInFoot && (
            <div className="ml-auto shrink-0">{actionNode}</div>
          )}
          {/* The titleless card's figure rides the head's far end: an
              instant no event covers carries one number, and a box around a
              single cell is a container drawn for nothing. */}
          {title == null && soleFigure && (
            <p className="shrink-0 leading-tight font-semibold tabular-nums">
              {soleFigure.value}
              {soleFigure.unit && (
                <span className="text-sm font-normal text-muted-foreground">
                  {unitGap(soleFigure.unit)}
                  {soleFigure.unit}
                </span>
              )}
            </p>
          )}
        </div>

        {hasBody && (
          <div className="mt-5 space-y-3 border-t border-border pt-5 sm:mt-6 sm:space-y-4 sm:pt-6">
            {/* The headline: the corner's pace in a dark block, the speed at
                the cursor big in the brand's lime, the chart beside it, and
                under a rule the three figures the chart names. */}
            {featured.map((metric) => {
              const profile = metric.profile;
              if (!profile) return null;
              const stats = [
                {
                  label: t.minSpeed,
                  value: `${Math.round(profile.marks[1]?.kmh ?? NaN)} km/h`,
                },
                {
                  label: t.exitSpeed,
                  value: `${Math.round(profile.marks[2]?.kmh ?? NaN)} km/h`,
                },
                ...(profile.retention
                  ? [{ label: words.event.retention, value: profile.retention }]
                  : []),
              ];
              return (
                // The corner's outline in a column of its own on the right,
                // the figures, the chart and the three stats on the left
                // (the Figma, 2026-12-18); the outline under them once the
                // card is narrow.
                <div
                  key={metric.label}
                  className="flex flex-col overflow-hidden rounded-[16px] bg-[#18191C] text-white @3xl:flex-row dark:bg-white/[0.04] dark:ring-1 dark:ring-white/10 dark:ring-inset"
                >
                  <div className="min-w-0 flex-1 p-4 sm:p-5">
                    <div className="flex items-center gap-2.5">
                      {metric.Icon && (
                        <metric.Icon className="size-4 shrink-0 text-[#C8F500]" />
                      )}
                      <p className="min-w-0 flex-1 truncate text-sm">
                        {t.speedNow}
                      </p>
                      {metric.info && (
                        <MetricInfo
                          label={metric.label}
                          info={metric.info}
                          className="text-white/50 hover:text-white"
                        />
                      )}
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-x-10 gap-y-5 @3xl:gap-x-24">
                      {/* As wide as three digits and the unit take, so the
                          chart beside it holds still as the figure grows a
                          digit (2026-12-18). */}
                      <div className="min-w-[148px] shrink-0">
                        <p className="font-display text-[48px] leading-none font-semibold whitespace-nowrap text-[#C8F500] tabular-nums">
                          {profile.nowKmh != null
                            ? Math.round(profile.nowKmh)
                            : "–"}
                          <span className="ml-1.5 text-base font-normal">
                            km/h
                          </span>
                        </p>
                        {profile.duration && (
                          <p className="mt-2 text-sm text-white/60 tabular-nums">
                            {words.event.duration} · {profile.duration}
                          </p>
                        )}
                      </div>
                      <SpeedProfileChart profile={profile} />
                    </div>
                    <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-white/10 pt-5 @lg:grid-cols-3">
                      {stats.map((stat) => (
                        <div key={stat.label} className="min-w-0">
                          <p className="truncate text-xs text-white/60">
                            {stat.label}
                          </p>
                          <p className="mt-1 text-xl leading-7 font-semibold whitespace-nowrap tabular-nums">
                            {stat.value}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                  {profile.shape && (
                    // Dotted ground, as the columns the floating maps ride in
                    // (by request, 2026-12-18), in white on the dark block.
                    <div className="flex items-center justify-center border-t border-white/10 bg-[radial-gradient(circle,rgb(255_255_255/0.08)_1px,transparent_1.5px)] bg-size-[10px_10px] p-5 @3xl:w-[232px] @3xl:shrink-0 @3xl:border-t-0 @3xl:border-l">
                      <CornerShape
                        shape={profile.shape}
                        nowMs={profile.nowMs}
                      />
                    </div>
                  )}
                </div>
              );
            })}
            {/* The facts, in grey boxes of equal share that wrap when the
                card is narrow; a box whose figure is wider than its share
                grows. */}
            {plain.length > 0 && (
              <div className="flex flex-wrap gap-3 sm:gap-4">
                {plain.map((metric) => (
                  <div
                    key={metric.label}
                    className="flex grow basis-[140px] items-end justify-between gap-3 rounded-[16px] bg-muted p-4 sm:p-5"
                  >
                    <div className="min-w-0">
                      {plainIcons && metric.Icon && (
                        <metric.Icon className="mb-3 size-5 text-muted-foreground" />
                      )}
                      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        {metric.label}
                        {metric.info && (
                          <MetricInfo label={metric.label} info={metric.info} />
                        )}
                      </p>
                      {/* The figure never wraps, so "24 → 16 → 24 km/h"
                          keeps its unit on the line and its box grows. */}
                      <p className="mt-2 text-2xl leading-8 font-semibold whitespace-nowrap tabular-nums">
                        {metric.value}
                        {metric.unit && (
                          <span className="text-sm font-normal text-muted-foreground">
                            {unitGap(metric.unit)}
                            {metric.unit}
                          </span>
                        )}
                      </p>
                    </div>
                    {metric.side && (
                      <div className="flex shrink-0 flex-col items-center text-center text-xs leading-3">
                        {metric.side.arrow === "down" ? (
                          <ArrowDown className="size-5" strokeWidth={1.5} />
                        ) : (
                          <ArrowUp className="size-5" strokeWidth={1.5} />
                        )}
                        <span className="mt-0.5 whitespace-pre-line">
                          {metric.side.text}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            {/* The peaks: the event's figure big, "Máximo" beside it where
                it is one, the bar of where the instant sits, and the
                instant's reading under it. */}
            {compared.length > 0 && (
              <div className="flex flex-wrap gap-3 sm:gap-4">
                {compared.map((metric) => (
                  <div
                    key={metric.label}
                    className="min-w-0 grow basis-[240px] rounded-[16px] bg-muted p-4 sm:p-5"
                  >
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      {metric.Icon && (
                        <metric.Icon className="size-4 shrink-0" />
                      )}
                      <span className="min-w-0 truncate">{metric.label}</span>
                      {metric.info && (
                        <MetricInfo label={metric.label} info={metric.info} />
                      )}
                    </p>
                    <div className="mt-2 flex items-end justify-between gap-3">
                      <p className="text-2xl leading-8 font-semibold whitespace-nowrap tabular-nums">
                        {metric.value}
                        {metric.unit && (
                          <span className="text-sm font-normal text-muted-foreground">
                            {unitGap(metric.unit)}
                            {metric.unit}
                          </span>
                        )}
                      </p>
                      {/* "Máximo" only over a single figure: a range
                          ("19–26") or a change ("31 → 0") is not one. */}
                      {metric.progress != null &&
                        !/[–→]/.test(metric.value) && (
                          <span className="pb-0.5 text-xs text-muted-foreground">
                            {t.peak}
                          </span>
                        )}
                    </div>
                    {metric.detail && (
                      <p className="mt-1 text-xs tabular-nums">
                        {metric.detail}
                      </p>
                    )}
                    {/* Where the instant sits between the event's own floor
                        and its peak — nothing global. */}
                    {metric.progress != null && (
                      <span
                        aria-hidden
                        className="mt-3 block h-1.5 w-full overflow-hidden rounded-full bg-foreground/10"
                      >
                        <span
                          className="block h-full rounded-full bg-foreground transition-[width] duration-100"
                          style={{ width: `${metric.progress * 100}%` }}
                        />
                      </span>
                    )}
                    {metric.now && (
                      <p className="mt-2 flex items-baseline justify-between gap-3 text-xs">
                        <span className="text-muted-foreground">
                          {t.current}
                        </span>
                        <span className="font-semibold whitespace-nowrap tabular-nums">
                          {metric.now}
                        </span>
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {/* The narrow card's foot: the action, the card's width, held at the
          bottom of the box that scrolls around it, under a rule. */}
      {actionInFoot && (
        <div className="sticky bottom-0 z-10 border-t border-border bg-card p-5 sm:px-8 sm:py-6 min-[100rem]:px-10 min-[100rem]:py-7 [&_button]:w-full [&_button]:justify-center">
          {actionNode}
        </div>
      )}
    </div>
  );
}

/**
 * The corner's pace beside its "entry → min → exit" (by request,
 * 2026-11-25, after a supplied reference): the speed line through the
 * window in the brand's ink, no fill under it, the three instants as dots
 * with their figures in small tags above and a dashed drop to the floor,
 * the cursor as a hairline while it is inside. The line is stretched to the
 * box; the dots and tags are laid over it, so they keep their shape.
 */
/** The corner's line from the GPS, entry to exit: sixty points on the
 * spline the map draws, in metres from the entry (x east, y north). None
 * where the receiver gave too little to bend a line through. */
function cornerShape(
  gps: GpsChannels,
  fromMs: number,
  toMs: number,
): SpeedProfile["shape"] {
  if (!(toMs > fromMs)) return undefined;
  const N = 60;
  const pts: [number, number][] = [];
  const tMs: number[] = [];
  let lat0 = NaN;
  let lon0 = NaN;
  let kx = 0;
  for (let k = 0; k <= N; k++) {
    const ms = fromMs + ((toMs - fromMs) * k) / N;
    const pos = splinePositionAt(gps, ms);
    if (!pos) return undefined;
    if (k === 0) {
      lat0 = pos.latDeg;
      lon0 = pos.lonDeg;
      kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
    }
    pts.push([(pos.lonDeg - lon0) * kx, (pos.latDeg - lat0) * 110_540]);
    tMs.push(ms);
  }
  const [ex, ey] = pts[N];
  // Under two metres from entry to exit: a stop, or a fix that stood still.
  return Math.hypot(ex, ey) < 2
    ? undefined
    : { pts, tMs, bearingDeg: mapBearingDeg(gps) };
}

/**
 * The corner seen from above (by request, 2026-12-18, after a sketch): the
 * line the bike took, turned so the entry always heads right — a right
 * turn bends down the box, a left one up — between dotted edges, ringed
 * dots at the entry and the exit, the stretch already ridden in lime and an
 * arrowhead where the cursor is while it is inside the corner.
 */
function CornerShape({
  shape,
  nowMs,
}: {
  shape: NonNullable<SpeedProfile["shape"]>;
  nowMs: number | null;
}) {
  // In a column of its own at the block's right (the Figma, 2026-12-18),
  // as large as the column takes.
  const BOX = 200;
  const PAD = 20;
  const EDGE = 14;
  const { pts, tMs, bearingDeg } = shape;
  // Turned as the session map is (by request, 2026-12-18): its bearing
  // points up, so the corner bends the way it does on the map beside it.
  // It had been turned to set off rightwards, whatever the map showed.
  // East and north to screen right and down.
  const b = (bearingDeg * Math.PI) / 180;
  const cos = Math.cos(b);
  const sin = Math.sin(b);
  // The plugin turns the map's pane clockwise BY the bearing (its CSS is
  // rotate(+bearing)), so a heading θ lands at θ + bearing on screen —
  // not θ − bearing, which drew the corner mirrored about (2026-12-18).
  const turned = pts.map(
    ([e, n]) => [e * cos + n * sin, e * sin - n * cos] as [number, number],
  );
  const xs = turned.map((p) => p[0]);
  const ys = turned.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;
  const scale = (BOX - 2 * PAD) / Math.max(spanX, spanY, 1e-6);
  const offX = (BOX - spanX * scale) / 2;
  const offY = (BOX - spanY * scale) / 2;
  const screen = turned.map(
    ([x, y]) =>
      [offX + (x - minX) * scale, offY + (y - minY) * scale] as [
        number,
        number,
      ],
  );
  // The edges: the line moved sideways along its own normal.
  const side = (d: number) =>
    screen.map(([x, y], i) => {
      const [ax, ay] = screen[Math.max(0, i - 1)];
      const [bx, by] = screen[Math.min(screen.length - 1, i + 1)];
      const len = Math.hypot(bx - ax, by - ay) || 1;
      return [x - ((by - ay) / len) * d, y + ((bx - ax) / len) * d] as [
        number,
        number,
      ];
    });
  const line = (list: [number, number][]) =>
    list
      .map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`)
      .join("");
  // Where the cursor stands, between two of the sixty instants.
  let now: { x: number; y: number; deg: number; i: number } | null = null;
  if (nowMs != null && nowMs >= tMs[0] && nowMs <= tMs[tMs.length - 1]) {
    let i = 0;
    while (i < tMs.length - 2 && tMs[i + 1] < nowMs) i++;
    const f = (nowMs - tMs[i]) / (tMs[i + 1] - tMs[i] || 1);
    const [ax, ay] = screen[i];
    const [bx, by] = screen[i + 1];
    now = {
      x: ax + (bx - ax) * f,
      y: ay + (by - ay) * f,
      deg: (Math.atan2(by - ay, bx - ax) * 180) / Math.PI,
      i,
    };
  }
  const ridden = now
    ? [...screen.slice(0, now.i + 1), [now.x, now.y] as [number, number]]
    : [];
  const ahead = now
    ? [[now.x, now.y] as [number, number], ...screen.slice(now.i + 1)]
    : screen;
  const [sx, sy] = screen[0];
  const [fx, fy] = screen[screen.length - 1];
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${BOX} ${BOX}`}
      // The outline alone on the block's ground, no box of its own.
      className="size-[160px] shrink-0 overflow-visible @3xl:size-[190px]"
    >
      {[-EDGE, EDGE].map((d) => (
        <path
          key={d}
          d={line(side(d))}
          fill="none"
          stroke="rgb(255 255 255 / 0.25)"
          strokeWidth={1.5}
          strokeDasharray="1.5 4"
          strokeLinecap="round"
        />
      ))}
      <path
        d={line(ahead)}
        fill="none"
        stroke="rgb(255 255 255 / 0.85)"
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {ridden.length > 1 && (
        <path
          d={line(ridden)}
          fill="none"
          stroke="#C8F500"
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {[
        [sx, sy],
        [fx, fy],
      ].map(([x, y], i) => (
        // Solid white ends (the Figma, 2026-12-18).
        <circle key={i} cx={x} cy={y} r={6} fill="white" />
      ))}
      {now && (
        <path
          d="M5 0L-4 -4.5L-2 0L-4 4.5Z"
          // In the ridden line's lime (by request, 2026-12-18).
          fill="#C8F500"
          stroke="#18191C"
          strokeWidth={1}
          strokeLinejoin="round"
          // Twice the size it was drawn (by request, 2026-12-18).
          transform={`translate(${now.x.toFixed(1)} ${now.y.toFixed(1)}) rotate(${now.deg.toFixed(1)}) scale(2)`}
        />
      )}
    </svg>
  );
}

/**
 * Where the chart being scrubbed stood on the screen just before the cursor
 * moved (2026-12-21). Moving the cursor changes which cards stand: a jump
 * inside a corner comes in ABOVE the corner's card (the jump goes first),
 * pushing the chart away from under the pointer — which then read another
 * instant, and the page jumped back and forth. The card is drawn anew when
 * that happens, so this is kept outside it and read by the chart that
 * follows, which puts itself back where the pointer left it.
 */
let scrubAnchor: { key: string; top: number; at: number } | null = null;

/** The element that scrolls `el` — an inner card with a set height, or
 * the page. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if ((y === "auto" || y === "scroll") && p.scrollHeight > p.clientHeight)
      return p;
  }
  return null;
}

function SpeedProfileChart({ profile }: { profile: SpeedProfile }) {
  const {
    fromMs,
    toMs,
    points: raw,
    marks,
    nowMs,
    curveFromMs,
    curveToMs,
    seek,
  } = profile;
  const words = useProDict().analysis.card;
  /** The chart's box, to hold it in place while it is scrubbed. */
  const boxRef = useRef<HTMLDivElement>(null);
  const anchorKey = `${curveFromMs}-${curveToMs}`;
  /** Moves the cursor, noting first where the chart stands. */
  const scrubTo = (ms: number) => {
    const box = boxRef.current;
    if (box)
      scrubAnchor = {
        key: anchorKey,
        top: box.getBoundingClientRect().top,
        at: performance.now(),
      };
    seek?.onCursor(ms);
  };
  // After every draw: if this corner's chart was being scrubbed a moment
  // ago and the cards around it have moved it, scroll it back under the
  // pointer before the frame is painted.
  useLayoutEffect(() => {
    const a = scrubAnchor;
    const box = boxRef.current;
    if (!a || !box || a.key !== anchorKey) return;
    scrubAnchor = null;
    if (performance.now() - a.at > 500) return;
    const d = box.getBoundingClientRect().top - a.top;
    if (Math.abs(d) < 1) return;
    const scroller = scrollerOf(box);
    if (scroller) scroller.scrollTop += d;
    else window.scrollBy({ top: d, behavior: "instant" });
  });
  /** The instant under the pointer, held to the corner's own span (by
   * request, 2026-12-18): the chart's margins either side reach past the
   * event, and a cursor taken there swapped the card for a neighbour's
   * or for none, from under the pointer. */
  const msAt = (e: { clientX: number; currentTarget: HTMLElement }) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const ms = fromMs + f * (toMs - fromMs);
    // A few ms in from each edge, so the nearest sample is still inside.
    const pad = Math.min(10, (curveToMs - curveFromMs) / 4);
    return Math.min(curveToMs - pad, Math.max(curveFromMs + pad, ms));
  };
  /** Room under the plot for each instant's name. */
  const CAPTION = 24;
  const H = 132;
  /** Room over the line for the span's name and the tags. */
  const TOP = 50;
  const PLOT = 66;
  // Smoothed for the drawing: the speed series carries the wheel's jitter,
  // which at this size is noise. The dots sit on the smoothed line; their
  // tags keep the figures as measured.
  const points = raw.map(([ms], i): [number, number] => {
    const a = Math.max(0, i - 4);
    const b = Math.min(raw.length - 1, i + 4);
    let sum = 0;
    for (let k = a; k <= b; k++) sum += raw[k][1];
    return [ms, sum / (b - a + 1)];
  });
  const onLine = (ms: number) => {
    const j = points.findIndex((p) => p[0] >= ms);
    if (j <= 0) return points[Math.max(0, j)]?.[1] ?? 0;
    const [m0, v0] = points[j - 1];
    const [m1, v1] = points[j];
    return v0 + ((v1 - v0) * (ms - m0)) / Math.max(1e-9, m1 - m0);
  };
  const values = points.map((p) => p[1]);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = Math.max(1, hi - lo);
  const xPct = (ms: number) => ((ms - fromMs) / (toMs - fromMs)) * 100;
  const yPx = (kmh: number) => TOP + (1 - (kmh - lo) / span) * PLOT;
  // Two instants at one place (an entry that was already the slowest) are
  // drawn once; near ones both stay — the names join.
  const shown = marks.filter(
    (m, i) =>
      marks.findIndex((n) => Math.abs(xPct(n.ms) - xPct(m.ms)) < 0.5) === i,
  );
  const joined = shown.map(
    (m, i) => i > 0 && Math.abs(xPct(m.ms) - xPct(shown[i - 1].ms)) < 12,
  );
  // The exit's tag climbs over the minimum's when the two are near, rather
  // than cover it.
  const tagged = shown.filter((m) => marks.indexOf(m) > 0);
  const lifted = (m: { ms: number }) => {
    const i = tagged.indexOf(m as (typeof tagged)[number]);
    return i > 0 && Math.abs(xPct(m.ms) - xPct(tagged[i - 1].ms)) < 20;
  };
  const W = 1000;
  const line = points
    .map(([ms, v], i) => `${i ? "L" : "M"}${(xPct(ms) / 100) * W},${yPx(v)}`)
    .join(" ");
  const floor = H;
  const spanLeft = Math.max(0, xPct(curveFromMs));
  const spanRight = Math.max(0, 100 - xPct(curveToMs));
  return (
    // On the dark block (the layout, 2026-12-17; grey tried and dropped): the line in the brand's
    // lime over three faint rules, the corner's own span tinted and named,
    // the instants as dots with their figures in dark tags — the minimum
    // and the exit, the two the block's figures name. Three fifths of the
    // block on its right; a row of its own once the block is too narrow.
    <div
      ref={boxRef}
      className="relative w-full min-w-0 flex-1 basis-[320px]"
      style={{ height: H + CAPTION }}
    >
      {/* The rules: three across the plot and the floor. */}
      {[0, 0.5, 1].map((f) => (
        <div
          key={f}
          aria-hidden
          className="absolute inset-x-0 h-px bg-white/[0.08]"
          style={{ top: TOP - 8 + f * (PLOT + 8) }}
        />
      ))}
      <div
        aria-hidden
        className="absolute inset-x-0 h-px bg-white/15"
        style={{ top: floor }}
      />
      {/* The corner's own span: the entry's and exit's peaks were read
          either side of it, and without it they read as its ends. */}
      <div
        aria-hidden
        className="absolute bg-[#C8F500]/[0.08]"
        style={{
          left: `${spanLeft}%`,
          right: `${spanRight}%`,
          top: TOP - 24,
          height: floor - (TOP - 24),
          // The hatch it wore before (by request, 2026-12-17).
          backgroundImage:
            "repeating-linear-gradient(135deg, rgb(255 255 255 / 0.09) 0 1px, transparent 1px 7px)",
        }}
      />
      <span
        className="absolute -translate-x-1/2 text-xs leading-4 whitespace-nowrap text-white/60"
        style={{
          left: `${(spanLeft + (100 - spanRight)) / 2}%`,
          top: TOP - 44,
        }}
      >
        {words.curveSpan}
      </span>
      <svg
        aria-hidden
        className="absolute inset-x-0 top-0 z-[1] w-full overflow-visible"
        style={{ height: H }}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
      >
        <path
          d={line}
          fill="none"
          stroke="#C8F500"
          strokeWidth={3}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {shown.map((m, i) => (
        <div
          key={i}
          aria-hidden
          className="absolute border-l border-dashed border-white/30"
          style={{
            left: `${xPct(m.ms)}%`,
            top: yPx(onLine(m.ms)),
            height: Math.max(0, floor - yPx(onLine(m.ms))),
          }}
        />
      ))}
      {/* Each instant named under the floor. */}
      {shown.map((m, i) => {
        if (joined[i]) return null;
        const k = marks.indexOf(m);
        const next = joined[i + 1] ? shown[i + 1] : null;
        const at = next ? (xPct(m.ms) + xPct(next.ms)) / 2 : xPct(m.ms);
        return (
          <span
            key={`name-${k}`}
            className="absolute -translate-x-1/2 text-xs leading-4 whitespace-nowrap text-white/60"
            style={{ left: `${at}%`, top: floor + 6 }}
          >
            {words.profileMarks[k]}
            {next && ` · ${words.profileMarks[marks.indexOf(next)]}`}
          </span>
        );
      })}
      {nowMs != null && (
        <div
          aria-hidden
          className="pointer-events-none absolute z-[5] w-px bg-white/60"
          style={{
            left: `${xPct(nowMs)}%`,
            top: TOP - 24,
            height: floor - (TOP - 24),
          }}
        >
          {/* The padlock rides the needle while it is pinned, as on the
              events' timeline (by request, 2026-12-18). */}
          {seek?.locked && (
            <span className="pointer-events-none absolute top-0 left-0 flex h-7 w-5 -translate-x-1/2 items-center justify-center rounded-full bg-white text-[#18191C]">
              <Lock className="size-3" />
            </span>
          )}
        </div>
      )}
      {/* The needle under the pointer, as on the events' timeline: it
          follows the mouse, a press lets a pinned one go, a double click
          pins it; a finger moves it while down. */}
      {seek && (
        <div
          aria-hidden
          className="absolute inset-x-0 top-0 z-[4] cursor-crosshair touch-none"
          style={{ height: H }}
          onPointerDown={(e) => {
            if (e.pointerType === "mouse" && e.button !== 0) return;
            if (seek.locked) seek.onLock(false);
            scrubTo(msAt(e));
            if (e.pointerType !== "mouse") {
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Without capture the finger still moves it over the chart.
              }
            }
          }}
          onPointerMove={(e) => {
            if (e.pointerType !== "mouse" && e.buttons === 0) return;
            if (!seek.locked) scrubTo(msAt(e));
          }}
          onDoubleClick={(e) => {
            scrubTo(msAt(e));
            seek.onLock(true);
          }}
        />
      )}
      {shown.map((m, i) => {
        const k = marks.indexOf(m);
        const x = xPct(m.ms);
        return (
          <div
            key={`dot-${i}`}
            className="absolute z-[3]"
            style={{ left: `${x}%`, top: yPx(onLine(m.ms)) }}
          >
            <span className="absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#18191C] bg-[#C8F500]" />
            {/* The minimum's and the exit's figures; the entry's dot alone
                (the layout). Held by an edge near the chart's ends. */}
            {k > 0 && (
              <span
                style={{
                  marginBottom: lifted(m) ? 26 : 0,
                  transform: `translateX(${x > 82 ? "calc(-100% + 10px)" : x < 18 ? "-10px" : "-50%"})`,
                }}
                className="absolute bottom-[10px] rounded-[6px] bg-[#2A2B2F] px-1.5 py-0.5 text-xs leading-4 font-semibold whitespace-nowrap text-white tabular-nums"
              >
                {Math.round(m.kmh)} km/h
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Narrower than this, px, the event card's action moves to its foot. */
const EVENT_CARD_FOOT_BELOW_PX = 600;

/** One row of a filter menu. */
/** The Telemetria tab's six: what it opens on, and its pills. */
const TEL_PILL_IDS: SeriesId[] = [
  "gforce",
  "ax",
  "roughness",
  "lean",
  "speed",
  "altitude",
];

/** No more pills than this on a card's title row (by request, 2026-12-16);
 * the rest wait in the "⋯" menu after them. */
const MAX_PILLS = 6;

interface FilterPill {
  key: string;
  label: string;
  count?: number;
  /** The dot when on: a class (an event's mark) or a colour (a series). */
  dotClass?: string;
  dotColor?: string;
  /** The dot in the "⋯" menu. */
  menuColor?: string;
  on: boolean;
  onToggle: () => void;
}

/** A filter as pills: on reads as the active tab does, the solid pill; off
 * is an outline with a "+". Past MAX_PILLS the rest go under "⋯", which
 * counts how many of them are on. */
function FilterPills({
  items,
  moreLabel,
  className,
  max = MAX_PILLS,
}: {
  items: readonly FilterPill[];
  moreLabel: string;
  /** How many stand as pills; the rest wait under "⋯". */
  max?: number;
  className?: string;
}) {
  const shown = items.slice(0, max);
  const rest = items.slice(max);
  const restOn = rest.filter((item) => item.on).length;
  return (
    <div className={cn("flex-wrap justify-end gap-2", className)}>
      {shown.map((item) => (
        <button
          key={item.key}
          type="button"
          aria-pressed={item.on}
          onClick={item.onToggle}
          className={cn(
            "flex h-8 cursor-pointer items-center gap-2 rounded-full border px-3 text-[13px] font-medium whitespace-nowrap transition-colors",
            item.on
              ? "border-transparent bg-foreground text-background"
              : "border-border text-muted-foreground hover:bg-muted/60",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full",
              item.on ? item.dotClass : "bg-muted-foreground/40",
            )}
            style={
              item.on && item.dotColor
                ? { backgroundColor: item.dotColor }
                : undefined
            }
          />
          {item.label}
          {item.count != null && (
            <span
              className={cn(
                "tabular-nums",
                item.on ? "text-background/60" : "text-muted-foreground",
              )}
            >
              {item.count}
            </span>
          )}
          {!item.on && <Plus aria-hidden className="size-3.5" />}
        </button>
      ))}
      {rest.length > 0 && (
        <ImuFilterMenu
          compact
          label={moreLabel}
          summary={
            <>
              <Ellipsis aria-hidden className="size-4 shrink-0" />
              {restOn > 0 && <span className="tabular-nums">{restOn}</span>}
            </>
          }
          items={rest.map((item) => ({
            key: item.key,
            label:
              item.count != null ? `${item.label} · ${item.count}` : item.label,
            color: item.menuColor,
            checked: item.on,
            onToggle: item.onToggle,
          }))}
        />
      )}
    </div>
  );
}

interface FilterMenuItem {
  key: string;
  label: string;
  /** What the channel is, in two or three words, under its name — the same
   * summary the details panel prints. The phone's menu is where these are
   * chosen without the panel in view, so the name alone is thin: "Acel Y"
   * says nothing that "Curvas e movimento lateral" does not say better. */
  sublabel?: string;
  /** The series' colour, drawn as a dot — metrics have one, events a mark. */
  color?: string;
  Icon?: ComponentType<{ className?: string }>;
  checked: boolean;
  disabled?: boolean;
  hint?: string;
  onToggle: () => void;
}

/**
 * A filter as a dropdown with checkboxes — the phone's answer to the pill
 * rows.
 *
 * Seventeen pills wrap into four lines on a 375px screen, and those four
 * lines push the chart itself below the fold, which is the one thing this
 * page exists to show. Two menus take one line. Desktop keeps the pills:
 * there the whole set is visible at a glance and one tap toggles any of
 * them, which a menu cannot beat.
 */
function ImuFilterMenu({
  summary,
  items,
  compact = false,
  label,
}: {
  summary: React.ReactNode;
  items: FilterMenuItem[];
  /** The pills' "⋯": pill-sized, no chevron, the menu under its right end. */
  compact?: boolean;
  label?: string;
}) {
  return (
    <Popover>
      {/* White, and back to lifting to `--muted` on hover. It briefly took
          the page's own colour, from when both menus and both panel switches
          shared one row over the background and a white pill there read as a
          small card floating beside the title. The menus have since moved
          down onto the plot's head, where they are the only controls in the
          column and want to be found; white is what separates them from the
          page they stand on. */}
      <PopoverTrigger
        aria-label={label}
        title={label}
        className={cn(
          "flex cursor-pointer items-center rounded-full border border-border bg-card font-medium transition-colors hover:bg-muted",
          compact
            ? "h-8 gap-1.5 px-3 text-[13px]"
            : "h-10 w-full justify-between gap-2 px-3.5 text-sm",
        )}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          {summary}
        </span>
        {!compact && (
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        )}
      </PopoverTrigger>
      {/* Bounded by the room the anchor actually leaves — Base UI publishes it
          as `--available-height` and `--available-width` on the positioner.
          Height: the popup does not scroll on its own, and without a ceiling
          the last metrics fell off the bottom of a phone with no way to reach
          them. Width: at the shared 280px four of the names lost their tail
          to the ellipsis, so it grows to 320 where there is room. */}
      <PopoverContent
        align={compact ? "end" : "start"}
        className="max-h-[var(--available-height)] w-[min(20rem,var(--available-width))] overflow-y-auto overscroll-contain p-1.5"
      >
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            role="checkbox"
            aria-checked={item.checked}
            disabled={item.disabled}
            onClick={item.onToggle}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
          >
            {/* Drawn, not interactive. The app's Checkbox is a real control,
                and nesting one inside this button split the click between the
                two: the tick swallowed it and toggled nothing. The row is the
                single target — better for a thumb, too. */}
            <span
              aria-hidden
              className={cn(
                "flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors",
                item.checked
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-input bg-transparent dark:bg-input/30",
              )}
            >
              {item.checked && <Check className="size-3" />}
            </span>
            {item.color && (
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: item.color }}
              />
            )}
            {item.Icon && <item.Icon className="size-4 shrink-0" />}
            <span className="min-w-0 flex-1 truncate">
              {item.label}
              {item.sublabel && (
                <span className="text-muted-foreground">
                  {" · "}
                  {item.sublabel}
                </span>
              )}
            </span>
            {item.hint && (
              <span className="shrink-0 text-xs text-muted-foreground">
                {item.hint}
              </span>
            )}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/** Lucide stand-ins for the two GPS résumé figures, thinned to the 1.5px
 * the supplied stat art paints — until that set gains its own glyphs. */
function StatGaugeIcon({ className }: { className?: string }) {
  return <Gauge strokeWidth={1.5} className={className} />;
}

/** The height the corner's stretch lost — what the retention was corrected
 * by. */
function StatDropIcon({ className }: { className?: string }) {
  return <TrendingDown strokeWidth={1.5} className={className} />;
}

/**
 * The session's sections (2026-12-16, from the Figma redesign): a pill of
 * tabs centred under the identity, and on its right what arranges the
 * cards. Order agreed on the design: the overview, the two readings already
 * interpreted (sectors, events), then the raw signal. Sectors is not built
 * yet — it stands disabled and says "coming soon", so the bar keeps its
 * shape while it is made.
 */
type SessionTabId =
  "overview" | "sectors" | "events" | "suspension" | "telemetry";

function SessionTabs({
  active,
  onChange,
  sectorsReady,
  hasTrack,
  trackHref,
  suspension,
  motorbike,
  trailing,
}: {
  /** Whether the file carries the suspension's sensors. Without them the
   * tab is left out, not disabled, as their lanes are: almost no recording
   * has any. */
  suspension: boolean;
  active: SessionTabId;
  onChange: (tab: SessionTabId) => void;
  /** Whether this recording has sectors to show: a track with lines. */
  sectorsReady: boolean;
  /** Whether the run is on a track at all: without sectors, the hint asks
   * for a track, or for lines on the one it has. */
  hasTrack: boolean;
  /** The track editor, for the hint's link; absent without GPS or access. */
  trackHref?: string;
  /** A motorbike's recording: its sectors are laps' too, and the tab says
   * so (by request, 2026-12-16 — motorbikes only). */
  motorbike: boolean;
  trailing?: ReactNode;
}) {
  const t = useProDict().analysis;
  const tabs: {
    id: SessionTabId;
    label: string;
    Icon: ComponentType<{ className?: string }>;
    ready: boolean;
  }[] = [
    { id: "overview", label: t.tabs.overview, Icon: Gauge, ready: true },
    {
      id: "sectors",
      label: motorbike ? t.tabs.lapsSectors : t.tabs.sectors,
      Icon: Flag,
      ready: sectorsReady,
    },
    { id: "events", label: t.tabs.events, Icon: Split, ready: true },
    ...(suspension
      ? [
          {
            id: "suspension" as const,
            label: t.tabs.suspension,
            Icon: SuspensionIcon,
            ready: true,
          },
        ]
      : []),
    {
      id: "telemetry",
      label: t.tabs.telemetry,
      Icon: ImuChartGlyph,
      ready: true,
    },
  ];
  return (
    <div className="flex items-center gap-3 sm:grid sm:grid-cols-[1fr_auto_1fr]">
      {/* Scrolls sideways on a phone rather than wrapping. */}
      <div className="-mx-[15px] min-w-0 overflow-x-auto px-[15px] [scrollbar-width:none] sm:col-start-2 sm:mx-0 sm:px-0">
        <div
          role="tablist"
          aria-label={t.tabs.label}
          className={cn(
            "flex w-max items-center gap-1 rounded-full bg-card p-1",
            DARK_CARD_HAIRLINE,
          )}
        >
          {tabs.map(({ id, label, Icon, ready }) => {
            const on = id === active;
            const className = cn(
              "flex h-[42px] items-center gap-2 rounded-full px-5 text-base font-medium whitespace-nowrap transition-colors",
              on
                ? "bg-foreground text-background"
                : ready
                  ? "cursor-pointer text-muted-foreground hover:text-foreground"
                  : "cursor-help text-muted-foreground/60",
            );
            // Not ready: the tab says what is missing and links to it (by
            // request, 2026-12-27). A popover and not a tooltip: it opens on
            // hover, but also on a tap, and its link can be reached.
            if (!ready)
              return (
                <Popover key={id}>
                  <PopoverTrigger
                    openOnHover
                    delay={150}
                    closeDelay={150}
                    role="tab"
                    aria-selected={false}
                    aria-disabled
                    aria-label={label}
                    className={className}
                  >
                    <Icon className="size-4 shrink-0" />
                    {label}
                  </PopoverTrigger>
                  <PopoverContent
                    align="center"
                    className="flex w-max max-w-[calc(100vw-30px)] flex-wrap items-center gap-x-2 px-3.5 py-2.5 text-sm"
                  >
                    <span>{hasTrack ? t.tabs.needsLines : t.tabs.needsTrack}</span>
                    {trackHref && (
                      <Link
                        href={trackHref}
                        className="font-semibold underline underline-offset-4"
                      >
                        {hasTrack ? t.tabs.editTrack : t.tabs.assignTrack}
                      </Link>
                    )}
                  </PopoverContent>
                </Popover>
              );
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={on}
                aria-label={label}
                onClick={() => onChange(id)}
                className={className}
              >
                <Icon className="size-4 shrink-0" />
                {label}
              </button>
            );
          })}
        </div>
      </div>
      {trailing && (
        <div className="hidden justify-end sm:col-start-3 sm:flex">
          {trailing}
        </div>
      )}
    </div>
  );
}

/**
 * One of the overview's highlights (2026-12-16, from the Figma redesign):
 * a card of its own, the mark and its name in the muted ink, the figure
 * big under them with its unit small beside it.
 */
function HighlightCard({
  Icon,
  label,
  value,
  unit,
}: {
  Icon: ComponentType<{ className?: string }>;
  label: string;
  value: string;
  unit?: string;
}) {
  return (
    <div
      className={cn(
        // 16px a side from `xl` to 100rem: seven across, "40,5 km/h" needs
        // the room; the design's 24 comes back on the wide screen.
        "flex min-w-0 flex-col gap-2.5 rounded-lg bg-card px-5 py-4 sm:px-6 sm:py-5 xl:px-4 min-[100rem]:px-6",
        DARK_CARD_HAIRLINE,
      )}
    >
      {/* The Sectores' KPI label (by request, 2026-12-20): the ink, medium,
          16 px from `sm` with a 20 px icon. */}
      <p className="flex min-w-0 items-center gap-2 text-sm leading-5 font-medium sm:text-base sm:leading-5">
        <Icon className="size-4 shrink-0 sm:size-5" />
        <span className="truncate">{label}</span>
      </p>
      <p className="flex items-baseline gap-1 font-display leading-none tabular-nums">
        <span className="text-3xl font-semibold min-[100rem]:text-[32px]">
          {value}
        </span>
        {unit && (
          <span className="text-sm font-medium text-muted-foreground">
            {unit}
          </span>
        )}
      </p>
    </div>
  );
}

/** The run's track as a highlight (2026-12-21): "Track" over its name, in
 * the tiles' figure style, and a small round arrow in the corner to the
 * track editor — the whole tile is the link. Without a track, "No track",
 * muted. */
/** Ground covered by `ms`, m, between the two fixes around it. */
function groundAt(track: SnapshotTrack, ms: number): number {
  const { tMs, distM } = track;
  if (tMs.length === 0) return 0;
  if (ms <= tMs[0]) return distM[0];
  const last = tMs.length - 1;
  if (ms >= tMs[last]) return distM[last];
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (tMs[mid] <= ms) lo = mid;
    else hi = mid;
  }
  const span = tMs[hi] - tMs[lo];
  const f = span > 0 ? (ms - tMs[lo]) / span : 0;
  return distM[lo] + f * (distM[hi] - distM[lo]);
}

/** The receiver's altitude around `ms`, m: the mean of the fixes within a
 * second either side, else the nearest fix. NaN without one. */
function altitudeAround(gps: GpsChannels, ms: number): number {
  const { tMs, altitudeM } = gps;
  let sum = 0;
  let n = 0;
  let nearest = NaN;
  let nearestGap = Infinity;
  for (let i = 0; i < tMs.length; i++) {
    const gap = Math.abs(tMs[i] - ms);
    const a = altitudeM[i];
    if (!Number.isFinite(a)) continue;
    if (gap <= 1000) {
      sum += a;
      n++;
    }
    if (gap < nearestGap) {
      nearestGap = gap;
      nearest = a;
    }
  }
  return n > 0 ? sum / n : nearest;
}

function TrackHighlightCard({
  label,
  figures,
  name,
  none,
  editLabel,
  href,
}: {
  label: string;
  /** The track's figures — its length, its drop — each with a caption. */
  figures: { value: string; unit: string; label: string }[];
  name: string;
  none: boolean;
  editLabel: string;
  href?: string;
}) {
  const body = (
    <>
      <p className="flex min-w-0 items-center gap-2 text-sm leading-5 font-medium sm:text-base sm:leading-5">
        <FinishFlag className="size-4 shrink-0 sm:size-5" />
        <span className="truncate">{label}</span>
      </p>
      {/* The name right under the label, the figures at the foot with
          the arrow beside them (by request, 2026-12-21: the order turned
          over). The name may take two lines up here. */}
      <p
        title={name}
        className={cn(
          "line-clamp-2 min-w-0 font-display text-xl leading-tight font-semibold",
          none && "text-muted-foreground",
        )}
      >
        {name}
      </p>
      <div className="mt-auto flex min-w-0 items-end gap-2">
        {/* Its length and drop in the highlights' figure style, a caption
            under each (2026-12-21). */}
        <div className="flex min-w-0 flex-1 flex-wrap gap-x-6 gap-y-3">
          {figures.map((f) => (
            <div key={f.label} className="flex flex-col gap-0.5">
              <p className="flex items-baseline gap-1 font-display leading-none tabular-nums">
                <span className="text-3xl leading-none font-semibold min-[100rem]:text-[32px]">
                  {f.value}
                </span>
                <span className="text-sm leading-none font-medium text-muted-foreground">
                  {f.unit}
                </span>
              </p>
              <p className="text-xs text-muted-foreground">{f.label}</p>
            </div>
          ))}
        </div>
        {href && (
          <span
            aria-hidden
            className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border transition-colors group-hover:bg-foreground group-hover:text-background"
          >
            <ArrowUpRight className="size-4" strokeWidth={2.2} />
          </span>
        )}
      </div>
    </>
  );
  const className = cn(
    "group flex min-w-0 flex-col gap-2.5 rounded-lg bg-card px-5 py-4 sm:px-6 sm:py-5 xl:px-4 min-[100rem]:px-6",
    DARK_CARD_HAIRLINE,
  );
  return href ? (
    <Link
      href={href}
      aria-label={`${editLabel}: ${name}`}
      className={cn(className, CLICKABLE_CARD_HOVER)}
    >
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

/** One panel switch: an iOS-style track and thumb over its label, the
 * whole tile the target. Hand-rolled — the app has no Switch primitive,
 * and a checkbox styled as one would fight Base UI for nothing. */
function PanelToggle({
  label,
  on,
  onToggle,
}: {
  label: string;
  on: boolean;
  onToggle: () => void;
}) {
  const t = useProDict().analysis;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={t.panels.show(label)}
      onClick={onToggle}
      // A pill on the heading row now, name first and the switch at its
      // end — read left to right as "this panel: on". 40px and not the
      // app's 44: it shares the row with the two filter menus, whose
      // trigger is 40, and that trigger is the phone's control too — so
      // the height that gives is this one, which exists only here.
      // `justify-between` for the phone, where this sits in a grid cell and
      // stretches to it — the switch belongs at the pill's far end, the way
      // the filter menu's chevron does. On the heading row the pill is sized
      // by its content, so there is no free space and the rule is inert.
      // `px-3.5` to match the filter menu's trigger exactly: on a phone the
      // two sit in the same grid, one above the other, and 16px here against
      // its 14 left the switch and the chevron on two different columns.
      // A filled pill with no outline, which is the whole difference between
      // these and the two menus: the menus are white with a border because
      // they open something, and these only flip. `--muted` is two levels
      // off the page in the light theme, and that is enough here where a
      // hairline was not — the fill is opaque, so what actually says "pill"
      // is the dot texture stopping at its edge rather than a colour step.
      //
      // The hover lifts in both themes: to white in light (+14 levels), and
      // to `--emphasis` in dark, which is the one token above `--muted`
      // there (+7). `--card` would have gone DOWN in dark.
      className="flex h-10 cursor-pointer items-center justify-between gap-2.5 rounded-full bg-muted px-3.5 transition-colors hover:bg-card dark:hover:bg-emphasis"
    >
      <span className="text-sm font-medium whitespace-nowrap">{label}</span>
      <span
        aria-hidden
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full transition-colors",
          on ? "bg-foreground" : "bg-muted-foreground/30",
        )}
      >
        <span
          className={cn(
            // bg-background and not white: the on-track is bg-foreground,
            // which is LIGHT in dark theme — a white thumb would sink
            // into it there.
            "absolute top-0.5 left-0.5 size-4 rounded-full bg-background transition-transform",
            on && "translate-x-4",
          )}
        />
      </span>
    </button>
  );
}

function ZoomButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="flex size-8 cursor-pointer items-center justify-center rounded-full border border-border bg-card transition-colors hover:bg-muted disabled:cursor-default disabled:opacity-40"
    >
      {children}
    </button>
  );
}

/** The cards of the session's row that the test copy can reorder. */
type CardId =
  "laps" | "lost" | "rider" | "chart" | "map" | "metrics" | "events";
const CARD_IDS: CardId[] = ["laps", "lost", "rider", "chart"];
/** The page's own rows on desktop, the owner's arrangement made the default
 * (by request, 2026-12-22): the times beside where the time went, the Rider
 * and the plot under them — the event's card gave way to the callout beside
 * the cursor and the metrics' card to the Telemetria tab the same day. The highlights and the track stand over these rows, and the map floats beside
 * them all, in OVERVIEW_SIDE_LAYOUT. */
const DEFAULT_CARD_ROWS: CardId[][] = [
  ["laps", "lost"],
  ["rider", "chart"],
];
/** The "where I lost time" card's width, px, until set by hand. */
const LOST_DEFAULT_W = 500;
/** …with the times as wide as where they were lost; the row scales the pair
 * alike. The Rider keeps its width and the plot, with none here, takes the rest of the line. */
const DEFAULT_CARD_WIDTHS: Partial<Record<CardId, number>> = {
  laps: 500,
  rider: 265,
};
/** The rows, each a list of cards left to right (2026-11-12: it had been
 * one order the browser wrapped as it could, so a card could not be put
 * on the line wanted). */
const CARD_ROWS_KEY = "bikit.ui2.cardRows";
/** Each card's width in px, where one was set by dragging its edge. */
const CARD_WIDTHS_KEY = "bikit.ui2.cardWidths";
/** No card narrower than this, px, while the row has room for it. */
const CARD_MIN_W = 200;
/** Each card's row height in px, where one was set by dragging a bottom
 * edge — every card of the row carries it, so it moves with them. */
const CARD_HEIGHTS_KEY = "bikit.ui2.cardHeights";
/** A row set by hand is no shorter and no taller than these, px. A row's
 * content can still stand taller than its set height — never cut. */
const ROW_MIN_H = 300;
const ROW_MAX_H = 1000;

type CardLayout = ReturnType<typeof useCardLayout>;

/** A card's id in an editable row: the overview's CardId, or a tab's. */
type LayoutId = string;

/** What one editable set of rows is made of and where it is kept: the
 * overview's, and since 2026-12-16 each tab's (by request — one per tab,
 * reset on its own). */
interface LayoutConfig {
  ids: readonly LayoutId[];
  defaultRows: LayoutId[][];
  rowsKey: string;
  widthsKey: string;
  heightsKey: string;
  /** Widths, px, until the rider sets any. */
  defaultWidths?: Partial<Record<LayoutId, number>>;
}
const OVERVIEW_LAYOUT: LayoutConfig = {
  ids: CARD_IDS,
  defaultRows: DEFAULT_CARD_ROWS,
  defaultWidths: DEFAULT_CARD_WIDTHS,
  rowsKey: CARD_ROWS_KEY,
  widthsKey: CARD_WIDTHS_KEY,
  heightsKey: CARD_HEIGHTS_KEY,
};
const tabLayout = (tab: string, defaultRows: LayoutId[][]): LayoutConfig => ({
  ids: defaultRows.flat(),
  defaultRows,
  rowsKey: `bikit.tab.${tab}.cardRows`,
  widthsKey: `bikit.tab.${tab}.cardWidths`,
  heightsKey: `bikit.tab.${tab}.cardHeights`,
});
// The overview's rows as one card, the map floating beside them, as on the
// other tabs (by request, 2026-12-22).
// The highlights over both, the whole width (by request, 2026-12-22), with
// the track at 770 : 212 where it stands beside them (2026-12-21).
const OVERVIEW_SIDE_LAYOUT: LayoutConfig = {
  ...tabLayout("overviewSide", [
    ["kpis", "track"],
    ["cards", "map"],
  ]),
  defaultWidths: { kpis: 770, track: 212 },
};
// The distribution, the event's card under it, the totals last; the map
// beside all of them, floating (by request, 2026-12-18).
const EVENTS_LAYOUT = tabLayout("events", [
  ["distribution"],
  ["reading"],
  ["totals"],
]);
const EVENTS_SIDE_LAYOUT = tabLayout("eventsSide", [["cards", "map"]]);
// The route in a column on the right (by request, 2026-12-17), in the
// overview's own map style.
const TELEMETRY_LAYOUT = tabLayout("telemetry", [["telemetry", "map"]]);
// The Suspensão tab (2026-12-24): the figures, what they say, then the
// details, a heading of their own over them, and the setup last.
const SUSPENSION_LAYOUT: LayoutConfig = {
  ...tabLayout("suspension", [
    ["kpis"],
    ["behaviour"],
    ["details"],
    ["zones", "speeds"],
    ["sequence", "largest"],
    ["frame"],
    ["setup"],
  ]),
  defaultWidths: { sequence: 1172, largest: 592 },
};
/** Stacked, the reading comes first and the figures open the details, under
 * a heading of their own; the row's heading is the wide page's. */
const SUSPENSION_CARD_PROPS: Partial<
  Record<
    keyof SuspensionCards,
    { className?: string; rowResize?: boolean; bare?: boolean }
  >
> = {
  kpis: { rowResize: false },
  behaviour: { className: "max-lg:order-first!" },
  details: { className: "max-lg:hidden", rowResize: false, bare: true },
};
// The time cards and the table side by side (by request, 2026-12-18), the
// sector's detail under them, the Perfect Run's view last; the map stands
// apart, a column of its own beside all of them.
const POINT_SECTORS_LAYOUT = tabLayout("sectors", [
  ["kpis", "table"],
  ["detail"],
  ["perfect"],
]);
// The Sectores' rows as one card, the map beside them (2026-12-18).
const SECTORS_SIDE_LAYOUT = tabLayout("sectorsSide", [["cards", "map"]]);
// A motorbike's laps and sectors are other blocks, so they keep their own.
const LAP_SECTORS_LAYOUT = tabLayout("laps", [
  ["kpis"],
  ["table"],
  ["trend", "potential"],
  ["detail"],
  ["perfect"],
]);
// Their map floats beside all of them, as on a bicycle's (2026-12-18).
const LAP_SECTORS_SIDE_LAYOUT = tabLayout("lapsSide", [["cards", "map"]]);

/**
 * The test copy's rows, remembered in this browser — read through
 * `useSyncExternalStore` like the sessions list's folds: the server renders
 * the default rows, the first client render agrees with them, and the
 * stored ones take over without a flash. Unreadable storage (a private
 * window) keeps them for the visit only.
 */
const orderListeners = new Set<() => void>();
function subscribeOrder(listener: () => void) {
  orderListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    orderListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
function readStored(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
function parseWidths(
  raw: string,
  ids: readonly LayoutId[],
  min = CARD_MIN_W,
): Partial<Record<LayoutId, number>> {
  try {
    const saved = raw ? (JSON.parse(raw) as unknown) : null;
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      const out: Partial<Record<LayoutId, number>> = {};
      for (const id of ids) {
        const w = (saved as Record<string, unknown>)[id];
        if (typeof w === "number" && Number.isFinite(w) && w >= min)
          out[id] = Math.round(w);
      }
      return out;
    }
  } catch {
    // A broken value: no widths set.
  }
  return {};
}
/** The saved rows when every card is in exactly one of them, else the
 * default. */
function parseRows(raw: string, config: LayoutConfig): LayoutId[][] {
  try {
    const stored = raw ? (JSON.parse(raw) as unknown) : null;
    // A card that left the rows (the overview's map, floating beside them
    // since 2026-12-22) is dropped from saved ones, and the rest kept.
    const saved =
      Array.isArray(stored) && stored.every((row) => Array.isArray(row))
        ? (stored as unknown[][])
            .map((row) =>
              row.filter((id) => config.ids.includes(id as LayoutId)),
            )
            .filter((row) => row.length > 0)
        : null;
    if (saved && saved.length > 0) {
      const flat = saved.flat();
      if (
        flat.length === config.ids.length &&
        config.ids.every((id) => flat.includes(id))
      )
        return saved as LayoutId[][];
      // Rows saved before a card was added (the overview's highlights,
      // 2026-12-20): kept, with the new cards on a row of their own on top,
      // rather than thrown away for the default rows.
      const missing = config.ids.filter((id) => !flat.includes(id));
      if (
        missing.length > 0 &&
        flat.length + missing.length === config.ids.length &&
        flat.every((id) => config.ids.includes(id as LayoutId))
      ) {
        // A new card whose default row holds a card already placed joins
        // that card's row, right after it (the track beside the
        // highlights, 2026-12-21); the rest go on a row of their own.
        const rows = (saved as LayoutId[][]).map((row) => [...row]);
        const alone: LayoutId[] = [];
        for (const id of missing) {
          const home = config.defaultRows.find((row) => row.includes(id));
          const before = home?.[home.indexOf(id) - 1];
          const row =
            before != null ? rows.find((r) => r.includes(before)) : undefined;
          if (row && before != null) row.splice(row.indexOf(before) + 1, 0, id);
          else alone.push(id);
        }
        return alone.length ? [alone, ...rows] : rows;
      }
    }
  } catch {
    // A broken value: the default rows.
  }
  return config.defaultRows;
}

/**
 * Each shown card's width in px, row by row, so that a row fills the line
 * exactly — and so the browser, wrapping, breaks where the rows break.
 *
 * In a row, a card with a width set by its edge keeps it; the laps, Rider
 * and map keep their own (240/300, 300, the map's); the plot, metrics and
 * events share what is left. A row with none of those three gives the rest
 * to the cards on their own widths, and a row of set widths only scales
 * them — all but the edge being dragged, which stays as dragged. Switching
 * a card off takes it out of its row and the others fill its place.
 */
function cardRowWidths(
  rows: LayoutId[][],
  shown: ReadonlySet<LayoutId>,
  lineW: number,
  gap: number,
  ownW: Partial<Record<LayoutId, number>>,
  setW: (id: LayoutId) => number | undefined,
  dragging: readonly LayoutId[],
): Partial<Record<LayoutId, number>> {
  const out: Partial<Record<LayoutId, number>> = {};
  if (lineW <= 0) return out;
  for (const row of rows) {
    const ids = row.filter((id) => shown.has(id));
    if (ids.length === 0) continue;
    const avail = lineW - gap * (ids.length - 1);
    const min = Math.min(CARD_MIN_W, avail / ids.length);
    const w: Partial<Record<LayoutId, number>> = {};
    const set = ids.filter((id) => setW(id) != null);
    const own = ids.filter((id) => setW(id) == null && ownW[id] != null);
    const fluid = ids.filter((id) => setW(id) == null && ownW[id] == null);
    for (const id of set) w[id] = setW(id);
    for (const id of own) w[id] = ownW[id];
    const setGive = set.filter((id) => !dragging.includes(id));
    // Who takes up the slack.
    const give = fluid.length
      ? fluid
      : own.length
        ? own
        : setGive.length
          ? setGive
          : set;
    const fixed = ids.filter((id) => !give.includes(id));
    const sum = (list: LayoutId[]) =>
      list.reduce((total, id) => total + (w[id] ?? 0), 0);
    // The fixed ones leave the others their minimum.
    const room = avail - give.length * min;
    const fixedSum = sum(fixed);
    if (fixedSum > room && fixedSum > 0)
      for (const id of fixed)
        w[id] = Math.max(min, ((w[id] ?? 0) * room) / fixedSum);
    const rest = avail - sum(fixed);
    if (give === fluid) for (const id of give) w[id] = rest / give.length;
    else {
      const giveSum = sum(give);
      for (const id of give)
        w[id] =
          giveSum > 0 ? ((w[id] ?? 0) * rest) / giveSum : rest / give.length;
    }
    // Rounded down, so a row never comes to more than the line.
    for (const id of ids) out[id] = Math.floor(w[id] ?? min);
  }
  return out;
}

/** A gap between two rows of cards: dropping a card in it gives the card a
 * new row there, before the row at `at`. Px from the top of the cards. */
type RowGap = { at: number; top: number; height: number };

/** The row of cards a card stands in — past the reading's wrappers, which
 * take no box of their own (`contents`) and so measure 0 wide. */
/** The card shown right after this one on its row, or none at the row's
 * end: the nearest slot to its right on the same line of the page. */
function nextOnRow(slot: HTMLElement): HTMLElement | null {
  const line = cardLineOf(slot);
  if (!line) return null;
  const box = slot.getBoundingClientRect();
  let best: HTMLElement | null = null;
  let bestLeft = Infinity;
  for (const other of line.querySelectorAll<HTMLElement>(
    "[data-layout-slot]",
  )) {
    if (other === slot) continue;
    const b = other.getBoundingClientRect();
    if (b.width === 0 || Math.abs(b.top - box.top) > 2) continue;
    if (b.left >= box.right - 1 && b.left < bestLeft) {
      best = other;
      bestLeft = b.left;
    }
  }
  return best;
}

function cardLineOf(slot: HTMLElement): HTMLElement | null {
  let line = slot.parentElement;
  while (line && getComputedStyle(line).display === "contents")
    line = line.parentElement;
  return line;
}

/** The gaps between the rows as they stand, and the margin over the first,
 * rows with no card shown skipped. */
function measureRowGaps(line: HTMLElement, rows: LayoutId[][]): RowGap[] {
  const base = line.getBoundingClientRect().top;
  const boxes: { at: number; top: number; bottom: number }[] = [];
  rows.forEach((row, at) => {
    let top = Infinity;
    let bottom = -Infinity;
    for (const id of row) {
      const el = line.querySelector(`[data-card-id="${id}"]`);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      top = Math.min(top, rect.top - base);
      bottom = Math.max(bottom, rect.bottom - base);
    }
    if (top < Infinity) boxes.push({ at, top, bottom });
  });
  if (boxes.length === 0) return [];
  // Above the first row too, in the margin over the cards — as tall as a
  // gap between rows.
  const between = boxes.slice(1).map((box, k) => ({
    at: box.at,
    top: boxes[k].bottom,
    height: Math.max(0, box.top - boxes[k].bottom),
  }));
  const height = between[0]?.height || 24;
  return [{ at: boxes[0].at, top: boxes[0].top - height, height }, ...between];
}

/** The test copy's rows and edit mode (by request, 2026-11-12). */
function useCardLayout(enabled: boolean, config: LayoutConfig) {
  const raw = useSyncExternalStore(
    subscribeOrder,
    () => (enabled ? readStored(config.rowsKey) : ""),
    () => "",
  );
  const widthsRaw = useSyncExternalStore(
    subscribeOrder,
    () => (enabled ? readStored(config.widthsKey) : ""),
    () => "",
  );
  const heightsRaw = useSyncExternalStore(
    subscribeOrder,
    () => (enabled ? readStored(config.heightsKey) : ""),
    () => "",
  );
  // What this visit set, when storage would not keep it.
  const [local, setLocal] = useState<LayoutId[][] | null>(null);
  const [localHeights, setLocalHeights] = useState<Partial<
    Record<LayoutId, number>
  > | null>(null);
  const heights = useMemo(
    () => localHeights ?? parseWidths(heightsRaw, config.ids, ROW_MIN_H),
    [localHeights, heightsRaw, config.ids],
  );
  // The row height while a bottom edge is dragged.
  const [draftRow, setDraftRow] = useState<{ row: number; h: number } | null>(
    null,
  );
  const [localWidths, setLocalWidths] = useState<Partial<
    Record<LayoutId, number>
  > | null>(null);
  const rows = useMemo(
    () => local ?? parseRows(raw, config),
    [local, raw, config],
  );
  const order = useMemo(() => rows.flat(), [rows]);
  const widths = useMemo(
    () =>
      localWidths ??
      (widthsRaw === "" && config.defaultWidths
        ? config.defaultWidths
        : parseWidths(widthsRaw, config.ids)),
    [localWidths, widthsRaw, config.ids, config.defaultWidths],
  );
  // The widths while a gap is being dragged — the two cards beside it,
  // drawn live, saved on release.
  const [draft, setDraft] = useState<Partial<Record<LayoutId, number>> | null>(
    null,
  );
  // Set while an edge is held, so the card itself does not start to drag.
  const resizing = useRef(false);
  const [editing, setEditing] = useState(false);
  const [dragId, setDragId] = useState<LayoutId | null>(null);
  const [over, setOver] = useState<{
    id: LayoutId;
    side: "before" | "after";
  } | null>(null);
  // Where the gaps between the rows stand, measured as a drag starts.
  const [gaps, setGaps] = useState<RowGap[]>([]);
  const save = (next: LayoutId[][]) => {
    try {
      localStorage.setItem(config.rowsKey, JSON.stringify(next));
      setLocal(null);
    } catch {
      setLocal(next);
    }
    for (const listener of orderListeners) listener();
  };
  const saveWidths = (next: Partial<Record<LayoutId, number>>) => {
    try {
      localStorage.setItem(config.widthsKey, JSON.stringify(next));
      setLocalWidths(null);
    } catch {
      setLocalWidths(next);
    }
    for (const listener of orderListeners) listener();
  };
  const saveHeights = (next: Partial<Record<LayoutId, number>>) => {
    try {
      localStorage.setItem(config.heightsKey, JSON.stringify(next));
      setLocalHeights(null);
    } catch {
      setLocalHeights(next);
    }
    for (const listener of orderListeners) listener();
  };
  /** A moved card leaves its row's height behind and takes the new one's. */
  const dropHeight = (id: LayoutId) => {
    if (heights[id] == null) return;
    const next = { ...heights };
    delete next[id];
    saveHeights(next);
  };
  const rowHeightOf = (row: number): number | undefined => {
    if (draftRow?.row === row) return draftRow.h;
    const set = (rows[row] ?? [])
      .map((id) => heights[id])
      .filter((h): h is number => h != null);
    return set.length ? Math.max(...set) : undefined;
  };
  /** The rows without the given card, empty rows dropped. */
  const without = (id: LayoutId) =>
    rows
      .map((row) => row.filter((other) => other !== id))
      .filter((row) => row.length > 0);
  return {
    rows,
    order,
    editing,
    setEditing,
    dragId,
    setDragId,
    over,
    setOver,
    /** Puts the dragged card beside the target, on its row. */
    move: (from: LayoutId, to: LayoutId, side: "before" | "after") => {
      if (from === to) return;
      const next = without(from);
      const row = next.find((r) => r.includes(to));
      if (!row) return;
      row.splice(row.indexOf(to) + (side === "after" ? 1 : 0), 0, from);
      save(next);
      dropHeight(from);
    },
    gaps,
    setGaps,
    /** Gives the dragged card a row of its own — before the row at `at`,
     * or at the foot. */
    moveToNewRow: (from: LayoutId, at = rows.length) => {
      const next = rows.map((row) => row.filter((other) => other !== from));
      next.splice(at, 0, [from]);
      save(next.filter((row) => row.length > 0));
      dropHeight(from);
    },
    /** The height of the row a card stands in, px, where one was set. */
    heightOf: (id: LayoutId) =>
      rowHeightOf(rows.findIndex((r) => r.includes(id))),
    setDraftRow,
    /** Sets a row's height on every card of it. */
    setRowHeight: (row: number, h: number) => {
      const next = { ...heights };
      for (const id of rows[row] ?? []) next[id] = h;
      saveHeights(next);
    },
    clearRowHeight: (row: number) => {
      const next = { ...heights };
      for (const id of rows[row] ?? []) delete next[id];
      saveHeights(next);
    },
    /** A card's width set by its edge, px: the one being dragged, else the
     * saved one. */
    widthOf: (id: LayoutId): number | undefined => draft?.[id] ?? widths[id],
    draftIds: draft ? (Object.keys(draft) as LayoutId[]) : [],
    setDraft,
    /** Whether an edge is held — the card must not start to drag then. */
    isResizing: () => resizing.current,
    beginResize: () => {
      resizing.current = true;
    },
    endResize: () => {
      resizing.current = false;
    },
    /** Sets the widths of the cards either side of a gap. */
    setWidths: (set: Partial<Record<LayoutId, number>>) =>
      saveWidths({ ...widths, ...set }),
    clearWidths: (ids: LayoutId[]) => {
      const next = { ...widths };
      for (const id of ids) delete next[id];
      saveWidths(next);
    },
    reset: () => {
      save(config.defaultRows);
      saveWidths(config.defaultWidths ?? {});
      saveHeights({});
    },
  };
}

/** The test copy's line, px: the row of cards' content width and the gap
 * between its cards — read from the CSS, which widens it on a wide screen —
 * measured as they change. Zero until measured, and off the test copy. */
function useLineWidth(el: HTMLElement | null, enabled: boolean) {
  const [line, setLine] = useState({ width: 0, gap: 0 });
  // Measured once before the first paint, then on every change: the
  // observer alone answers after a paint, and a tab switch remounts the
  // row — one frame of cards at full width, then the reflow, the jolt
  // between Overview and Sectors (by request, 2026-12-21).
  useLayoutEffect(() => {
    if (!enabled || !el) return;
    const measure = (contentWidth: number) => {
      const width = Math.floor(contentWidth);
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
      setLine((prev) =>
        prev.width === width && prev.gap === gap ? prev : { width, gap },
      );
    };
    const style = getComputedStyle(el);
    measure(
      el.clientWidth -
        (parseFloat(style.paddingLeft) || 0) -
        (parseFloat(style.paddingRight) || 0),
    );
    // The observer answers after layout and before paint; flushSync
    // renders its answer in that same frame. A row inside another (the
    // Sectors' cards) is measured before its parent takes its width, and
    // without it showed one frame at the old width.
    const observer = new ResizeObserver(([entry]) =>
      flushSync(() => measure(entry.contentRect.width)),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [el, enabled]);
  return line;
}

/** While a card is dragged: the drop zone that gives it a row of its own,
 * at the foot of the cards. */
function NewRowZone({ layout }: { layout: CardLayout }) {
  const t = useProDict().analysis;
  const [over, setOver] = useState(false);
  if (!layout.editing || !layout.dragId) return null;
  return (
    <div
      style={{ order: 9998 }}
      onDragOver={(event) => {
        event.preventDefault();
        if (!over) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        if (layout.dragId) layout.moveToNewRow(layout.dragId);
        layout.setDragId(null);
        layout.setOver(null);
      }}
      className={cn(
        "hidden h-24 basis-full items-center justify-center rounded-lg border-2 border-dashed border-[#D9FF00] text-sm dark:border font-medium transition-colors lg:flex",
        over ? "bg-[#D9FF00]/20 text-foreground" : "text-muted-foreground",
      )}
    >
      {t.panels.newRow}
    </div>
  );
}

/** While a card is dragged: a drop zone in each gap between two rows,
 * for a new row there (by request, 2026-11-12). Laid over the gap, a little
 * taller than it so it is not a hairline to aim at. */
function RowGapZones({ layout }: { layout: CardLayout }) {
  const t = useProDict().analysis;
  const [overAt, setOverAt] = useState<number | null>(null);
  if (!layout.editing || !layout.dragId) return null;
  return layout.gaps.map((gap) => (
    <div
      key={gap.at}
      style={{ top: gap.top - 10, height: gap.height + 20 }}
      onDragOver={(event) => {
        event.preventDefault();
        if (overAt !== gap.at) setOverAt(gap.at);
        if (layout.over) layout.setOver(null);
      }}
      onDragLeave={() => setOverAt(null)}
      onDrop={(event) => {
        event.preventDefault();
        setOverAt(null);
        if (layout.dragId) layout.moveToNewRow(layout.dragId, gap.at);
        layout.setDragId(null);
        layout.setOver(null);
      }}
      className="absolute inset-x-0 z-[1300] hidden items-center justify-center lg:flex"
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-x-0 top-1/2 -translate-y-1/2 rounded-full transition-all",
          overAt === gap.at
            ? "h-1.5 bg-foreground"
            : "h-0 border-t-2 border-dashed border-[#D9FF00] dark:border-t",
        )}
      />
      {overAt === gap.at && (
        <span className="relative rounded-full bg-foreground px-3 py-1 text-xs font-medium text-background">
          {t.panels.newRowHere}
        </span>
      )}
    </div>
  ));
}

/** One card's place in the test copy's row: its width and its order, and
 * while editing a dashed frame with the grip that drags it. */
function LayoutSlot({
  id,
  layout,
  width,
  hidden,
  className,
  rowResize = true,
  bare = false,
  children,
}: {
  id: LayoutId;
  /** A card of cards: not dragged itself, nor covered while editing. */
  bare?: boolean;
  className?: string;
  /** The bottom edge's handle for the row's height; off where the card
   * sizes its own parts (the telemetry's lanes, 2026-12-16). */
  rowResize?: boolean;
  layout: CardLayout;
  /** Its width on the row, px; unset until the line is measured. */
  width: number | undefined;
  /** Switched off, or with nothing to show: out of its row. */
  hidden?: boolean;
  children: React.ReactNode;
}) {
  const t = useProDict().analysis;
  const { editing, dragId, over } = layout;
  const overSide = over?.id === id && dragId !== id ? over.side : null;
  // One width handle per gap between two cards of a row (2026-11-15),
  // centred in it and carried by the card on its left: dragging it moves
  // the border between the two, one gaining what the other gives. The card
  // at the end of its row has none. Measured, since which card stands next
  // depends on the row's widths and on what is switched off.
  const slotRef = useRef<HTMLDivElement>(null);
  const [gapRight, setGapRight] = useState<number | null>(null);
  useEffect(() => {
    const slot = slotRef.current;
    const line = slot && cardLineOf(slot);
    if (!editing || !slot || !line) return;
    const measure = () => {
      const next = nextOnRow(slot);
      setGapRight(
        next
          ? next.getBoundingClientRect().left -
              slot.getBoundingClientRect().right
          : null,
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(slot);
    observer.observe(line);
    return () => observer.disconnect();
  }, [editing]);
  /** Which half of the card the pointer is over: the dragged card goes
   * before or after it. */
  const sideAt = (event: React.DragEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientX < rect.left + rect.width / 2
      ? ("before" as const)
      : ("after" as const);
  };
  return (
    <div
      ref={slotRef}
      data-layout-slot
      data-card-id={id}
      draggable={editing && !bare}
      // A press on the card itself — the edges stop theirs from reaching
      // here — means no edge is held, whatever a lost release left behind.
      onPointerDown={() => {
        if (layout.isResizing()) layout.endResize();
      }}
      onDragStart={(event) => {
        // A card dragged inside it is its own rows' business.
        if (bare) return;
        // An edge being resized is not a card being moved.
        if (layout.isResizing()) {
          event.preventDefault();
          return;
        }
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", id);
        const line = cardLineOf(event.currentTarget);
        layout.setGaps(line ? measureRowGaps(line, layout.rows) : []);
        layout.setDragId(id);
      }}
      onDragOver={(event) => {
        if (!dragId) return;
        event.preventDefault();
        const side = sideAt(event);
        if (over?.id !== id || over.side !== side) layout.setOver({ id, side });
      }}
      onDragLeave={(event) => {
        // Only on leaving the card, not on crossing into its own children.
        if (event.currentTarget.contains(event.relatedTarget as Node | null))
          return;
        if (over?.id === id) layout.setOver(null);
      }}
      onDrop={(event) => {
        event.preventDefault();
        if (dragId) layout.move(dragId, id, sideAt(event));
        layout.setDragId(null);
        layout.setOver(null);
      }}
      onDragEnd={() => {
        layout.setDragId(null);
        layout.setOver(null);
      }}
      style={
        {
          order: layout.order.indexOf(id),
          // The width its row gives it — on desktop only, through the
          // variable: stacked on a phone, a flex basis would be a height.
          ...(width != null && { "--card-flex": `0 0 ${width}px` }),
          // The row's height, where one was set; the map, which has no
          // height of its own, keeps 520px alone on a row.
          ...((layout.heightOf(id) ?? (id === "map" ? 520 : null)) != null && {
            "--card-h": `${layout.heightOf(id) ?? 520}px`,
          }),
        } as React.CSSProperties
      }
      className={cn(
        // The card fills its place; the row's gap, not the cards' own
        // margins, sets the space between them.
        "relative flex min-w-0 flex-col lg:min-h-[var(--card-h)] lg:[flex:var(--card-flex)] sm:[&>*]:mt-0 [&>*]:flex-1",
        className,
        hidden && "hidden",
        dragId === id && "opacity-40",
      )}
    >
      {children}
      {editing && (
        // Over the card while editing: its own controls (the map, the plot)
        // would otherwise take the pointer. Above the map's panes (1000).
        <div
          className={cn(
            bare
              ? "pointer-events-none absolute inset-0 z-[1200] [&>button]:pointer-events-auto"
              : cn(
                  "absolute inset-0 z-[1200] flex cursor-grab items-start justify-end rounded-lg border-2 border-dashed border-[#D9FF00] p-3 dark:border transition-colors active:cursor-grabbing",
                  overSide ? "bg-[#D9FF00]/20" : "bg-background/30",
                ),
          )}
        >
          {/* Where the dragged card would land: a bar on that side. */}
          {overSide && (
            <span
              aria-hidden
              className={cn(
                "absolute top-0 bottom-0 w-1.5 rounded-full bg-foreground",
                overSide === "before" ? "-left-[14px]" : "-right-[14px]",
              )}
            />
          )}
          {!bare && (
            <span
              aria-label={t.panels.dragCard}
              title={t.panels.dragCard}
              className="flex size-9 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-sm"
            >
              <GripVertical aria-hidden className="size-4" />
            </span>
          )}
          {/* The gap on the right, between this card and the next: drag to
              move the border, double-click to give both their own widths. */}
          {gapRight != null && (
            <button
              type="button"
              draggable={false}
              aria-label={t.panels.resizeCard}
              title={t.panels.resizeCard}
              onPointerDown={(event) => {
                event.stopPropagation();
                const slot =
                  event.currentTarget.closest<HTMLElement>(
                    "[data-layout-slot]",
                  );
                const next = slot && nextOnRow(slot);
                const nextId = next?.dataset.cardId as LayoutId | undefined;
                if (!slot || !next || !nextId) return;
                layout.beginResize();
                try {
                  event.currentTarget.setPointerCapture(event.pointerId);
                } catch {
                  // A pointer the browser no longer tracks: no capture.
                }
                const startX = event.clientX;
                const startW = slot.getBoundingClientRect().width;
                const pair = startW + next.getBoundingClientRect().width;
                const target = event.currentTarget;
                // Each keeps at least its minimum, where the two have room.
                const min = Math.min(CARD_MIN_W, pair / 2);
                const clamp = (w: number) =>
                  Math.round(Math.min(pair - min, Math.max(min, w)));
                let last = startW;
                const onMove = (e: PointerEvent) => {
                  last = clamp(startW + e.clientX - startX);
                  layout.setDraft({ [id]: last, [nextId]: pair - last });
                };
                // Ended by any release, anywhere, or by the pointer being
                // lost (a native drag taking over, a capture refused): left to
                // the handle's own pointerup, a release that never reached it
                // kept the card from ever being dragged again.
                let done = false;
                const onUp = () => {
                  if (done) return;
                  done = true;
                  window.removeEventListener("pointermove", onMove);
                  window.removeEventListener("pointerup", onUp);
                  window.removeEventListener("pointercancel", onUp);
                  window.removeEventListener("blur", onUp);
                  target.removeEventListener("lostpointercapture", onUp);
                  layout.endResize();
                  layout.setDraft(null);
                  // A click, not a drag: the card keeps the width it had.
                  if (Math.abs(last - startW) >= 1)
                    layout.setWidths({ [id]: last, [nextId]: pair - last });
                };
                window.addEventListener("pointermove", onMove);
                window.addEventListener("pointerup", onUp);
                window.addEventListener("pointercancel", onUp);
                window.addEventListener("blur", onUp);
                target.addEventListener("lostpointercapture", onUp);
              }}
              onDoubleClick={(event) => {
                const slot =
                  event.currentTarget.closest<HTMLElement>(
                    "[data-layout-slot]",
                  );
                const nextId = slot && nextOnRow(slot)?.dataset.cardId;
                layout.clearWidths(nextId ? [id, nextId as LayoutId] : [id]);
              }}
              // Its middle on the gap's middle (the button is 24px wide).
              style={{ right: -(gapRight / 2) - 12 }}
              className="absolute top-1/2 z-10 flex h-20 w-6 -translate-y-1/2 cursor-ew-resize touch-none items-center justify-center"
            >
              <span
                aria-hidden
                className="h-full w-1.5 rounded-full bg-foreground/70 transition-colors hover:bg-foreground"
              />
            </button>
          )}
          {/* The bottom edge: drag to set the whole row's height, between
              ROW_MIN_H and ROW_MAX_H; double-click for its own. */}
          {rowResize && (
            <button
              type="button"
              draggable={false}
              aria-label={t.panels.resizeRow}
              title={t.panels.resizeRow}
              onPointerDown={(event) => {
                event.stopPropagation();
                const slot =
                  event.currentTarget.closest<HTMLElement>(
                    "[data-layout-slot]",
                  );
                const row = layout.rows.findIndex((r) => r.includes(id));
                if (!slot || row < 0) return;
                layout.beginResize();
                try {
                  event.currentTarget.setPointerCapture(event.pointerId);
                } catch {
                  // A pointer the browser no longer tracks: no capture.
                }
                const startY = event.clientY;
                const startH = slot.getBoundingClientRect().height;
                const target = event.currentTarget;
                const clamp = (h: number) =>
                  Math.round(Math.min(ROW_MAX_H, Math.max(ROW_MIN_H, h)));
                let last = clamp(startH);
                let moved = false;
                const onMove = (e: PointerEvent) => {
                  moved = true;
                  last = clamp(startH + e.clientY - startY);
                  layout.setDraftRow({ row, h: last });
                };
                // Ended by any release, anywhere, or by the pointer being
                // lost (a native drag taking over, a capture refused): left to
                // the handle's own pointerup, a release that never reached it
                // kept the card from ever being dragged again.
                let done = false;
                const onUp = () => {
                  if (done) return;
                  done = true;
                  window.removeEventListener("pointermove", onMove);
                  window.removeEventListener("pointerup", onUp);
                  window.removeEventListener("pointercancel", onUp);
                  window.removeEventListener("blur", onUp);
                  target.removeEventListener("lostpointercapture", onUp);
                  layout.endResize();
                  layout.setDraftRow(null);
                  if (moved) layout.setRowHeight(row, last);
                };
                window.addEventListener("pointermove", onMove);
                window.addEventListener("pointerup", onUp);
                window.addEventListener("pointercancel", onUp);
                window.addEventListener("blur", onUp);
                target.addEventListener("lostpointercapture", onUp);
              }}
              onDoubleClick={() =>
                layout.clearRowHeight(
                  layout.rows.findIndex((r) => r.includes(id)),
                )
              }
              className="absolute -bottom-[13px] left-1/2 z-10 flex h-6 w-20 -translate-x-1/2 cursor-ns-resize touch-none items-center justify-center"
            >
              <span
                aria-hidden
                className="h-1.5 w-full rounded-full bg-foreground/70 transition-colors hover:bg-foreground"
              />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const LANE_HEIGHTS_KEY = "bikit.tab.telemetry.laneHeights";
function parseLaneHeights(raw: string): Partial<Record<string, number>> {
  try {
    const saved = raw ? (JSON.parse(raw) as unknown) : null;
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      const out: Partial<Record<string, number>> = {};
      for (const [id, h] of Object.entries(saved))
        if (typeof h === "number" && Number.isFinite(h)) out[id] = h;
      return out;
    }
  } catch {
    // A broken value: no heights set.
  }
  return {};
}
function saveLaneHeights(next: Partial<Record<string, number>>) {
  try {
    if (Object.keys(next).length === 0)
      localStorage.removeItem(LANE_HEIGHTS_KEY);
    else localStorage.setItem(LANE_HEIGHTS_KEY, JSON.stringify(next));
  } catch {
    // Storage refused (a private window): the lanes keep their own.
  }
  for (const listener of orderListeners) listener();
}

/** A tab's blocks as cards on editable rows (2026-12-16): the overview's
 * machinery — drag between rows, the width between two cards, a row's
 * height — on the tab's own saved rows. A block with `shown: false` leaves
 * its row, as a switched-off card does on the overview. */
function TabCards({
  layout,
  cards,
  ownW = {},
}: {
  layout: CardLayout;
  cards: readonly {
    id: LayoutId;
    node: React.ReactNode;
    shown?: boolean;
    rowResize?: boolean;
    /** With a height set by hand, asks the row for none of its own and
     * scrolls inside it, as the overview's reading cards (2026-12-17). */
    scroll?: boolean;
    /** Holds editable cards of its own: nothing laid over it while
     * editing but the width handle, so those stay in reach (2026-12-18). */
    bare?: boolean;
    className?: string;
  }[];
  /** The widths a card keeps of its own, px; the rest share the row. */
  ownW?: Partial<Record<LayoutId, number>>;
}) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const line = useLineWidth(el, true);
  const shown = new Set(
    cards.filter((card) => card.shown !== false).map((card) => card.id),
  );
  const widths = cardRowWidths(
    layout.rows,
    shown,
    line.width,
    line.gap,
    ownW,
    layout.widthOf,
    layout.draftIds,
  );
  return (
    <div
      ref={setEl}
      className="flex flex-col gap-y-[18px] sm:gap-y-6 lg:relative lg:flex-row lg:flex-wrap lg:gap-x-6"
    >
      <NewRowZone layout={layout} />
      <RowGapZones layout={layout} />
      {cards.map((card) => (
        <LayoutSlot
          key={card.id}
          id={card.id}
          layout={layout}
          width={widths[card.id]}
          hidden={!shown.has(card.id)}
          rowResize={card.rowResize}
          bare={card.bare}
          className={cn(
            card.scroll &&
              layout.heightOf(card.id) != null &&
              "lg:[&>:first-child]:h-0 lg:[&>:first-child]:min-h-0 lg:[&>:first-child]:basis-0",
            // Stacked, the map comes first whatever the rows say (by
            // request, 2026-12-20): the cards below it scroll to their
            // event, and the map above is where it is drawn.
            card.id === "map" && "max-lg:order-first!",
            card.className,
          )}
        >
          {card.node}
        </LayoutSlot>
      ))}
    </div>
  );
}

/** "Edit layout" / "Done", and "Reset" while editing — the test copy's
 * switches, at the head of the panel switches. */
function LayoutEditButtons({
  layout,
  onReset,
}: {
  layout: CardLayout;
  /** What else the tab's reset puts back (the telemetry's lanes). */
  onReset?: () => void;
}) {
  const t = useProDict().analysis;
  return (
    // Apart from the panel switches by a little more than their own gap:
    // these arrange the cards, the switches decide which exist.
    <div className="ml-2 flex items-center gap-2">
      {layout.editing && (
        <button
          type="button"
          onClick={() => {
            layout.reset();
            onReset?.();
          }}
          className="flex h-10 cursor-pointer items-center gap-2 rounded-full bg-muted px-3.5 text-sm font-medium transition-colors hover:bg-card dark:hover:bg-emphasis"
        >
          <RotateCcw aria-hidden className="size-4" />
          {t.panels.resetLayout}
        </button>
      )}
      <button
        type="button"
        aria-pressed={layout.editing}
        onClick={() => layout.setEditing(!layout.editing)}
        className={cn(
          "flex h-10 cursor-pointer items-center gap-2 rounded-full px-3.5 text-sm font-medium whitespace-nowrap transition-colors",
          layout.editing
            ? "bg-foreground text-background"
            : "bg-muted hover:bg-card dark:hover:bg-emphasis",
        )}
      >
        <GripVertical aria-hidden className="size-4" />
        {layout.editing ? t.panels.doneLayout : t.panels.editLayout}
      </button>
    </div>
  );
}

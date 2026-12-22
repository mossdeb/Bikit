"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ImuEvent } from "@/lib/imu/format";
import { formatSessionTime, nearestSampleIndex } from "@/lib/imu/derive";
import {
  lowerBoundIndex,
  minMaxEnvelope,
  upperBoundIndex,
} from "@/lib/imu/downsample";
import { ImuClockIcon } from "@/components/imu-event-icons";
import { useProDict, useProLocale } from "@/components/pro-locale";
import {
  PRO_NUMBER_LOCALE,
  proNumber,
  type ProDictionary,
} from "@/lib/i18n/pro";

/** The plot's own words — the slider's name, the resolution note and what
 * the event tabs say — in the reader's language. Handed down to the tab
 * layout, which runs outside render and cannot ask a hook. */
type ChartLabels = ProDictionary["analysis"]["chart"];

/** The plot's drawing box. Stretched to the container (preserveAspectRatio
 * "none"), so every position is a ratio of these — the trend chart's idiom. */
const W = 800;
const H = 260;
const PAD_Y = 14;

/** Paint order of the events, in the plot's bands and in the lane alike:
 * the longest context first, the sharpest last, so an impact tick sits on
 * top of the rough section it happened in — and a brake, which is a second
 * or two inside a corner more often than not, on top of the curve. The
 * bands are opaque (see below), so what is on top is what shows. */
const PAINT_ORDER: Record<ImuEvent["kind"], number> = {
  rough_section: 0,
  curve: 1,
  braking: 2,
  jump: 3,
  drop: 3,
  impact: 4,
  // A crash over everything: the ride's one moment to find at a glance.
  crash: 5,
};

/** The bands' colours, each mixed OPAQUE into the card's own surface.
 *
 * They used to be translucent tints, and where a brake lay inside a curve
 * the two hatches drew over each other into a moiré (by request,
 * 2026-09-10). Opaque, the band on top covers the one beneath — colour and
 * hatch — and the paint order decides what shows. The mix is the same
 * tint the translucent version produced over the card, so nothing moved
 * visually except the overlap. The mixes live in globals.css beside the
 * hatch (`.imu-band-*`), against `--card` so each theme mixes into its own
 * surface — Tailwind's arbitrary `bg-[color-mix(…)]` does not compile to
 * a background-color, which is how the first cut shipped transparent. */
/** The bands' hatch only from this window down, ms (by request,
 * 2026-12-16): over a whole run the stripes of a hundred curves added up to
 * noise; plain colour says where, and the texture comes back once a band is
 * wide enough to read as a surface. */
export const HATCH_MAX_SPAN_MS = 60_000;

const BAND_BG: Record<Exclude<ImuEvent["kind"], "impact">, string> = {
  jump: "imu-band-jump",
  drop: "imu-band-jump",
  braking: "imu-band-braking",
  curve: "imu-band-grey",
  rough_section: "imu-band-grey",
  crash: "imu-band-crash",
};

/** How tall the event-name tabs are, px.
 *
 * One number for two things that must agree: the tabs are pinned to it, and
 * the impact arrows start just under it. Left to itself the tab measured
 * 16.5px — `py-0.5` around 10px/tight text — and the arrows sat at 2px,
 * which put them straight through any tab they shared an instant with. */
const EVENT_TAB_H = 17;

/** The gap between the plot's top edge and the tabs, px. They used to hang
 * from that edge — square on top, rounded below; now they float clear of it,
 * rounded on the four corners. Everything that has to clear a tab measures
 * from `EVENT_TAB_TOP + EVENT_TAB_H`, never from the height alone. */
const EVENT_TAB_TOP = 4;

/** Envelope buckets across the visible window. ~2 points per bucket keeps the
 * polyline near 800 points whatever the recording length; below ~2 samples
 * per bucket the raw samples are drawn as they are. */
const BUCKETS = 400;

/** The pan scrollbar under the chart — built 2026-08-27 to test panning a
 * zoomed window by hand, then shelved BY REQUEST once the real bug turned out
 * to be the per-window y scale (fixed in seriesRanges): kept off, not deleted,
 * in case it earns its place later. Flip to true and the whole thing is back —
 * everything it owns is gated on this one constant. */
const PAN_BAR_ENABLED = false;

export interface ImuChartShock {
  timeMs: number;
  peakG: number;
}

/** A mouse this close to an impact's mark, px, puts the cursor on it. */
const IMPACT_SNAP_PX = 10;

/** Two shock pills closer than this on screen merge into one, px. */
const SHOCK_PILL_MIN_GAP = 48;
/** The shock pills hang under the event tabs and the impacts' arrows. */
const SHOCK_PILL_TOP = EVENT_TAB_TOP + EVENT_TAB_H + 14;

export interface ImuChartSeries {
  id: string;
  label: string;
  /** Stroke color, fixed in both themes — lab palette, not design system. */
  color: string;
  values: ArrayLike<number>;
  /** A level drawn across the plot on this series' own scale, dashed in
   * its colour — the rider-sag attitude on the pitch (2026-10-27). The
   * scale stretches to keep it in view. */
  reference?: { value: number; label: string };
  /** Series with the same group share one y scale instead of each its
   * own — for quantities in the same unit whose sizes should compare. */
  scaleGroup?: string;
  /** The unit and the decimals of the value pill at the cursor ("21,69
   * km/h", as in Telemetria); without them the bare number. */
  unit?: string;
  decimals?: number;
}

/**
 * The interactive session plot.
 *
 * Fully controlled: the window (zoom) and cursor live in the parent, this
 * component turns them into pixels and gestures back into times. Each series
 * is normalized to its own min/max over the WHOLE recording — G forces and
 * °/s share one plot only as shapes, and the details panel is where exact
 * numbers live. Session-wide and not the visible window's, so panning and
 * zooming never re-stretch a trace (see seriesRanges).
 *
 * Gestures: hover or touch-drag scrubs the cursor (touch-action is pan-y, so
 * a thumb can still scroll past the chart — the browser sends pointercancel
 * when it takes the gesture, same as the Ride Load trend). A mouse drag
 * paints a selection and zooms into it on release; a drag under the click
 * threshold is a click, which just places the cursor. Two fingers pinch:
 * pan-y permits vertical panning only, so the browser has no claim on a
 * spreading gesture and both pointers keep streaming — the time under the
 * fingers' midpoint stays anchored while the window stretches around it,
 * which also makes moving both fingers together a pan.
 */
export function ImuChart({
  tMs,
  series,
  events,
  eventKinds,
  shocks,
  windowMs,
  fullMs,
  cursorMs,
  onCursorChange,
  onWindowChange,
  onLockChange,
  showValues = true,
  fill = false,
  lapBand,
  splitMarks,
  sectorBand,
  bestLabel = "Best",
  callout,
}: {
  /** What stands beside the cursor's rule, over the plot — the event it is
   * in, on the overview (by request, 2026-12-22). */
  callout?: ReactNode;
  /** Each sector's time above the plot, with how far it is off the
   * rider's best there (2026-11-10), on the plot's own x. */
  sectorBand?: {
    key: string;
    label: string;
    time: string;
    best: boolean;
    delta: string | null;
    from: number;
    to: number;
    center: number;
    startsInView: boolean;
  }[];
  /** The word for a sector this run holds the best of. */
  bestLabel?: string;
  /** A track's sector lines where this run crossed them (the Perfect Run's
   * splits, by request, 2026-11-10): numbered, on the plot's own x as a
   * share of the window, 0 to 1. */
  splitMarks?: { key: string; label: string; x: number }[];
  tMs: Float64Array;
  series: ImuChartSeries[];
  events: ImuEvent[];
  eventKinds: ReadonlySet<string>;
  /** The high-g sensor's shocks to mark (firmware V15), already filtered
   * by the parent's switch. Marked at the top of the plot with their own
   * figure and NOT drawn on a trace's scale: a 175 g hit on the axis would
   * press the main IMU's line flat against the floor. */
  shocks?: readonly ImuChartShock[];
  windowMs: [number, number];
  /** The whole recording — what a pinch out may grow the window back to. */
  fullMs: [number, number];
  cursorMs: number | null;
  onCursorChange: (ms: number) => void;
  onWindowChange: (windowMs: [number, number]) => void;
  /** Told whenever the cursor is pinned or released, so the parent can
   * keep other seeks (the map's) from moving a pinned cursor. */
  onLockChange?: (locked: boolean) => void;
  /** Value pills where the cursor crosses each trace — toggleable, because
   * with several series on they cost real plot. */
  showValues?: boolean;
  /** On desktop, the plot grows past its 350px to fill a taller parent (a
   * flex column) — the session's test copy, where a row's height is set by
   * hand (2026-11-12). */
  fill?: boolean;
  /** A circuit's laps, across the top of the plot, on the plot's own x. */
  lapBand?: {
    key: string;
    label: string;
    time: string;
    from: number;
    to: number;
    center: number;
    startsInView: boolean;
  }[];
}) {
  const t = useProDict().analysis.chart;
  const locale = useProLocale();
  const plotRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<[number, number] | null>(null);
  /**
   * The cursor pinned where it was left, so the details panel can be read
   * without the mouse having to stay perfectly still over the plot — a double
   * click locks, the next click on the plot lets it follow again.
   *
   * A double click and not a single one, because a single click already means
   * "read this instant" and scrubbing produces them by the dozen; pinning is
   * the deliberate act and deserves the deliberate gesture.
   *
   * Mouse-only, and by construction rather than by breakpoint: locking is
   * answering a problem that only hover has. A finger already leaves the
   * cursor where it lifted, so on touch this state is never entered.
   */
  const [locked, setLocked] = useState(false);
  /** What kind of pointer opened the last gesture — a `dblclick` carries no
   * pointerType of its own, and a double tap must not lock. */
  const lastPointerTypeRef = useRef<string>("mouse");
  const dragRef = useRef<{
    pointerId: number;
    startMs: number;
    isMouse: boolean;
    moved: boolean;
  } | null>(null);
  /** Every pointer currently down on the plot, by id — the pinch is read
   * from the first two. */
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{
    startDist: number;
    startSpan: number;
    anchorMs: number;
  } | null>(null);
  /** The pan scrollbar's drag — shelved with the bar, see PAN_BAR_ENABLED. */
  const panBarDragRef = useRef<{
    pointerId: number;
    startX: number;
    startFrom: number;
    trackWidth: number;
  } | null>(null);
  const [panBarActive, setPanBarActive] = useState(false);

  const [w0, w1] = windowMs;
  const span = Math.max(1, w1 - w0);
  const fullSpan = Math.max(1, fullMs[1] - fullMs[0]);
  // Never narrower than ~20 samples' worth of time, whatever the rate.
  const minSpan = Math.max(
    50,
    ((tMs[tMs.length - 1] - tMs[0]) / Math.max(1, tMs.length - 1)) * 20,
  );

  /**
   * Trackpad support. A macOS trackpad pinch arrives as a wheel event with
   * ctrlKey set (Chrome/Edge/Firefox; Safari's gesture events are not
   * handled) — zoom anchored at the pointer. A mostly-horizontal two-finger
   * swipe pans a zoomed window. A plain vertical wheel is left alone so the
   * page keeps scrolling. Attached natively with passive: false, because
   * preventDefault on a pinch-wheel is what stops the browser zooming the
   * whole page.
   */
  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0) return;
      if (event.ctrlKey) {
        event.preventDefault();
        const frac = Math.min(
          1,
          Math.max(0, (event.clientX - rect.left) / rect.width),
        );
        const anchorMs = w0 + frac * span;
        // deltaY < 0 (fingers apart) shrinks the window. exp keeps the zoom
        // rate proportional, so slow and fast pinches both feel right.
        const newSpan = Math.min(
          fullSpan,
          Math.max(minSpan, span * Math.exp(event.deltaY * 0.01)),
        );
        let from = anchorMs - frac * newSpan;
        from = Math.min(Math.max(from, fullMs[0]), fullMs[1] - newSpan);
        onWindowChange([from, from + newSpan]);
      } else if (
        Math.abs(event.deltaX) > Math.abs(event.deltaY) &&
        span < fullSpan
      ) {
        event.preventDefault();
        const shift = (event.deltaX / rect.width) * span;
        const from = Math.min(
          Math.max(w0 + shift, fullMs[0]),
          fullMs[1] - span,
        );
        onWindowChange([from, from + span]);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [w0, w1, span, fullSpan, minSpan, fullMs, onWindowChange]);

  /**
   * Only the plot locks and unlocks (by request, 2026-09-10). A press
   * anywhere else on the page used to release the cursor too — captured on
   * the document — and a click on the map, which is a seek, undid the lock
   * the reader had just set. Now the lock holds until the plot itself is
   * pressed; the parent is told, so a seek from the map can be refused
   * while it holds.
   */
  useEffect(() => {
    onLockChange?.(locked);
  }, [locked, onLockChange]);

  /**
   * Each series' range over the WHOLE recording — the y scale every window
   * is drawn against.
   *
   * It used to be the visible window's own min/max, and that is what made
   * the curves change shape while the window moved: the scale was re-derived
   * from whatever the window happened to contain, so panning past a peak
   * re-stretched the entire trace the instant the peak crossed the edge —
   * with the wheel drift, with the pan bar, with anything. Anchored to the
   * session, the trace is one fixed drawing seen through a moving window.
   * The price is stated: zoomed into a quiet stretch, small ripples stay
   * small instead of being amplified to fill the plot.
   */
  const seriesRanges = useMemo(
    () =>
      series
        .map((s) => {
          let min = Infinity;
          let max = -Infinity;
          for (let i = 0; i < s.values.length; i++) {
            const v = s.values[i];
            if (!Number.isFinite(v)) continue;
            if (v < min) min = v;
            if (v > max) max = v;
          }
          const ref = s.reference?.value;
          if (ref != null && Number.isFinite(ref) && min <= max) {
            min = Math.min(min, ref);
            max = Math.max(max, ref);
          }
          return min <= max ? { min, max } : { min: 0, max: 0 };
        })
        .map((range, si, ranges) => {
          // Series in one scale group share the group's widest range, so
          // their heights compare: the fork's 202 mm and the shock's 78 mm on
          // one axis (by request, 2026-11-22).
          const group = series[si].scaleGroup;
          if (!group) return range;
          let { min, max } = range;
          series.forEach((other, oi) => {
            if (other.scaleGroup !== group) return;
            min = Math.min(min, ranges[oi].min);
            max = Math.max(max, ranges[oi].max);
          });
          return { min, max };
        }),
    [series],
  );

  const paths = useMemo(() => {
    const i0 = Math.max(0, lowerBoundIndex(tMs, w0) - 1);
    const i1 = Math.min(tMs.length - 1, upperBoundIndex(tMs, w1) + 1);
    return series.map((s, si) => {
      const { min, max } = seriesRanges[si];
      const points = minMaxEnvelope(tMs, s.values, i0, i1, BUCKETS);
      if (points.length === 0)
        return { id: s.id, color: s.color, d: "", raw: false, min, max };
      const range = max - min || 1;
      let d = "";
      // A non-finite value is a hole (the Sharp's readings outside its
      // table): the line lifts there and starts again after it.
      let penDown = false;
      for (let i = 0; i < points.length; i++) {
        if (!Number.isFinite(points[i].value)) {
          penDown = false;
          continue;
        }
        const x = ((points[i].tMs - w0) / span) * W;
        const y =
          H - PAD_Y - ((points[i].value - min) / range) * (H - PAD_Y * 2);
        d += `${penDown ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`;
        penDown = true;
      }
      // Raw when the window has fewer samples than two per bucket — the
      // envelope returns them untouched and the label below says so.
      const rawCount = i1 - i0 + 1;
      return {
        id: s.id,
        color: s.color,
        d,
        raw: rawCount <= BUCKETS * 2,
        min,
        max,
      };
    });
  }, [tMs, series, seriesRanges, w0, w1, span]);

  /** The series' reference levels, placed on their own scales. */
  const references = useMemo(
    () =>
      series.flatMap((s, si) => {
        const ref = s.reference;
        if (!ref || !Number.isFinite(ref.value)) return [];
        const { min, max } = seriesRanges[si];
        const range = max - min || 1;
        const y = H - PAD_Y - ((ref.value - min) / range) * (H - PAD_Y * 2);
        return [{ id: s.id, color: s.color, label: ref.label, y }];
      }),
    [series, seriesRanges],
  );

  const visibleEvents = useMemo(
    () =>
      events.filter((event) => {
        if (!eventKinds.has(event.kind)) return false;
        const [from, to] = eventSpan(event);
        return to >= w0 && from <= w1;
      }),
    [events, eventKinds, w0, w1],
  );

  /** The plot's width on screen, px — what decides whether two event tabs
   * would overlap. Read by an observer, so a resize re-clusters; null until
   * the first measurement, when the drawing box's width stands in. */
  const [plotWidth, setPlotWidth] = useState<number | null>(null);
  // And its height, px: 350 but where `fill` lets it grow.
  const [plotHeight, setPlotHeight] = useState(350);
  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      setPlotWidth(entries[0].contentRect.width);
      setPlotHeight(el.offsetHeight || 350);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  /** The shocks in the window as marks: neighbours whose pills would run
   * into each other stand as one, at their middle, saying how many and
   * the hardest of them — a run of hits reads "5× · 9,8 g" zoomed out and
   * comes apart as the window narrows. */
  const shockMarks = useMemo(() => {
    const visible = (shocks ?? [])
      .filter((shock) => shock.timeMs >= w0 && shock.timeMs <= w1)
      .sort((a, b) => a.timeMs - b.timeMs);
    const width = plotWidth ?? W;
    const marks: {
      fromMs: number;
      toMs: number;
      count: number;
      peakG: number;
    }[] = [];
    for (const shock of visible) {
      const last = marks[marks.length - 1];
      if (
        last &&
        ((shock.timeMs - last.toMs) / span) * width < SHOCK_PILL_MIN_GAP
      ) {
        last.toMs = shock.timeMs;
        last.count++;
        last.peakG = Math.max(last.peakG, shock.peakG);
      } else
        marks.push({
          fromMs: shock.timeMs,
          toMs: shock.timeMs,
          count: 1,
          peakG: shock.peakG,
        });
    }
    return marks;
  }, [shocks, w0, w1, span, plotWidth]);

  /** The event tabs, with the ones that would overlap folded into one.
   *
   * At six minutes and seventy curves the tabs sat on top of each other and
   * read as "C C ( ( Cu Cu" (by request, 2026-09-09). Now they are laid out
   * left to right and any tab that would run into the one before it joins
   * it: the tab then says "3× Curves", or "3× Curves +2" when kinds mix.
   * Zooming in spreads them out and the tabs come apart on their own.
   * Impacts are not tabs (they are arrows below) and are left out. */
  const eventTabs = useMemo(
    () =>
      clusterEventTabs(
        visibleEvents.filter((event) => event.kind !== "impact"),
        w0,
        w1,
        plotWidth ?? W,
        t,
      ),
    [visibleEvents, w0, w1, plotWidth, t],
  );

  /**
   * The hand's height over the plot, as a fraction — where the value pills
   * anchor. They used to sit on each trace's intersection, which meant the
   * whole stack jumped vertically with every sample the cursor crossed;
   * pinned to the pointer instead, they move only when the hand does, and
   * whoever is scrubbing is already looking exactly there. Kept after the
   * gesture ends (a lock, a lifted finger), so the reading stays where it
   * was left.
   */
  const [pointerYFrac, setPointerYFrac] = useState(0.5);

  function captureYFrac(clientY: number) {
    const el = plotRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.height === 0) return;
    setPointerYFrac(
      Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)),
    );
  }

  function msFromClientX(clientX: number): number | null {
    const el = plotRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0) return null;
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return w0 + frac * span;
  }

  /**
   * A mouse near an impact lands ON it (by request, 2026-09-27): an impact
   * is an instant, a one-pixel line, and hitting its exact sample by hand
   * — for its peak in the card's "agora", or to pin the cursor there — was
   * a hunt. Within IMPACT_SNAP_PX of a drawn impact's mark the time is the
   * impact's own; the nearest mark wins. Mouse only: a finger scrubbing
   * already crosses every sample, and a jump under it would read as a
   * glitch.
   */
  function snapToImpact(ms: number): number {
    const el = plotRef.current;
    if (!el) return ms;
    const width = el.getBoundingClientRect().width;
    if (width === 0 || span <= 0) return ms;
    let best = ms;
    let bestPx = IMPACT_SNAP_PX;
    for (const event of visibleEvents) {
      if (event.kind !== "impact") continue;
      const px = (Math.abs(event.timeMs - ms) / span) * width;
      if (px <= bestPx) {
        bestPx = px;
        best = event.timeMs;
      }
    }
    return best;
  }

  function endDrag(clientX: number) {
    const drag = dragRef.current;
    dragRef.current = null;
    setSelection(null);
    if (!drag) return;
    const ms = msFromClientX(clientX);
    if (ms == null) return;
    if (drag.isMouse && drag.moved) {
      const from = Math.min(drag.startMs, ms);
      const to = Math.max(drag.startMs, ms);
      // A selection narrower than ~1% of the window is a shaky click.
      if (to - from > span * 0.01) {
        onWindowChange([from, to]);
        return;
      }
    }
    onCursorChange(drag.isMouse ? snapToImpact(ms) : ms);
  }

  // The rule and its time pill snap to the nearest sample — the pointer's
  // continuous position read 24251.x ms while the details panel read the
  // sample at 24250, and two clocks for one cursor is a bug report waiting.
  const cursorIndex =
    cursorMs != null ? nearestSampleIndex(tMs, cursorMs) : null;
  const snappedCursorMs = cursorIndex != null ? tMs[cursorIndex] : null;
  const cursorPercent =
    snappedCursorMs != null && snappedCursorMs >= w0 && snappedCursorMs <= w1
      ? ((snappedCursorMs - w0) / span) * 100
      : null;
  const primary = paths[0];
  const rawResolution = paths.length > 0 && paths.every((p) => p.raw);

  return (
    // The chart reaches its container's edges — the full-bleed against the
    // card's padding now lives on the wrapper in the analysis page, which
    // breaks out and then splits the width with the map on desktop. The plot
    // and the event lane share one x scale, so they fill together; only the
    // axis labels keep an inset, so text does not kiss the edge.
    //
    // Relative so the cursor's badge could hang off the plot's top edge: the
    // plot itself is overflow-hidden (the event bands need clipping).
    <div className={cn("relative", fill && "lg:flex lg:flex-1 lg:flex-col")}>
      {/* The laps, on the plot's own scale (by request, 2026-10-31). Pulled up
          over the card's padding to its top edge from `sm`, where it has one. */}
      {lapBand && lapBand.length > 0 && (
        <div className="relative mb-1 h-7 overflow-hidden border-b border-border bg-card text-xs text-muted-foreground sm:-mt-5">
          {lapBand.map((lap) => (
            <div
              key={lap.key}
              title={`${lap.label} · ${lap.time}`}
              className={cn(
                "absolute inset-y-0 overflow-hidden whitespace-nowrap",
                lap.startsInView && "border-l border-border",
              )}
              style={{
                left: `${lap.from * 100}%`,
                width: `${(lap.to - lap.from) * 100}%`,
              }}
            >
              {/* At the lap's own middle, which a zoom can move out of view:
                  the label stays put on the lap (by request, 2026-10-31). */}
              <span
                className="absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2"
                style={{
                  left: `${((lap.center - lap.from) / (lap.to - lap.from)) * 100}%`,
                }}
              >
                <span className="font-medium">{lap.label}</span>
                <span className="tabular-nums">{lap.time}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      {/* The sectors' times (2026-11-10), the lap band's idiom: the time,
          and under it the gap to the rider's best — green where this run
          holds it. A sector too narrow for its words keeps its number and
          says the rest on hover. */}
      {sectorBand && sectorBand.length > 0 && (
        <div
          className={cn(
            "relative mb-1 h-10 overflow-hidden border-b border-border bg-card text-[13px] text-muted-foreground",
            // Up over the card's padding to its top edge, as the laps' band
            // is — unless that band is above it.
            !(lapBand && lapBand.length > 0) && "sm:-mt-5",
          )}
        >
          {sectorBand.map((sector) => (
            <div
              key={sector.key}
              title={`${sector.label} · ${sector.time}${sector.best ? ` · ${bestLabel}` : sector.delta ? ` · ${sector.delta}` : ""}`}
              className={cn(
                "absolute inset-y-0 overflow-hidden whitespace-nowrap",
                sector.startsInView && "border-l border-dashed border-border",
              )}
              style={{
                left: `${sector.from * 100}%`,
                width: `${(sector.to - sector.from) * 100}%`,
              }}
            >
              <span
                className="absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-baseline gap-2"
                style={{
                  left: `${((sector.center - sector.from) / (sector.to - sector.from)) * 100}%`,
                }}
              >
                {/* Quiet, as the Eventos tab's strip (by request,
                    2026-12-16): the number in the text colour, the rest
                    grey. */}
                <span>
                  <span className="font-semibold text-foreground">
                    {sector.label}
                  </span>{" "}
                  <span className="tabular-nums">{sector.time}</span>
                </span>
                {sector.best ? (
                  <span className="font-medium text-emerald-600 dark:text-emerald-400">
                    {bestLabel}
                  </span>
                ) : (
                  sector.delta && (
                    <span className="tabular-nums">{sector.delta}</span>
                  )
                )}
              </span>
            </div>
          ))}
        </div>
      )}
      {/* The plot and, beside its cursor, the callout: a sibling and not a
          child, as a slider's children are hidden from a screen reader and a
          press on it would release the lock. */}
      <div className={cn("relative", fill && "lg:flex lg:flex-1 lg:flex-col")}>
        <div
          ref={plotRef}
          role="slider"
          aria-label={t.cursor}
          aria-valuemin={w0}
          aria-valuemax={w1}
          aria-valuenow={cursorMs ?? w0}
          aria-valuetext={
            cursorMs != null ? formatSessionTime(cursorMs, true) : undefined
          }
          tabIndex={0}
          // The card around this plot carries a hairline in the dark theme, but
          // an inset ring paints UNDER its children — and this plot is a
          // full-width child with a `bg-card` of its own, so along its 350px it
          // covered the card's sides up. It closes its own box instead.
          //
          // A shadow and not `border-x`: a border is two more pixels of width,
          // and the plot and the event strip below share an x scale that has to
          // stay aligned to the pixel. A shadow and not a `ring`, because `ring`
          // here already belongs to the focus state.
          //
          // Only the bottom rule survives — it is the seam against the event
          // strip. The top one was the edge the event tabs hung from, and since
          // they float clear of it nothing needs it any more.
          className={cn(
            "relative h-[350px] w-full cursor-crosshair touch-pan-y overflow-hidden border-b border-border bg-card outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50 dark:shadow-[inset_1px_0_0_var(--border),inset_-1px_0_0_var(--border)]",
            fill && "lg:h-auto lg:min-h-[350px] lg:flex-1",
          )}
          onPointerDown={(event) => {
            pointersRef.current.set(event.pointerId, {
              x: event.clientX,
              y: event.clientY,
            });
            try {
              event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              // No capture: moves still arrive while over the plot.
            }
            // A second finger turns the gesture into a pinch: the scrub (and
            // any selection) is abandoned, and the time under the fingers'
            // midpoint becomes the anchor the window stretches around.
            if (
              event.pointerType !== "mouse" &&
              pointersRef.current.size === 2
            ) {
              const [a, b] = [...pointersRef.current.values()];
              const anchorMs = msFromClientX((a.x + b.x) / 2);
              if (anchorMs == null) return;
              pinchRef.current = {
                startDist: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)),
                startSpan: span,
                anchorMs,
              };
              dragRef.current = null;
              setSelection(null);
              return;
            }
            const ms = msFromClientX(event.clientX);
            if (ms == null) return;
            dragRef.current = {
              pointerId: event.pointerId,
              startMs: ms,
              isMouse: event.pointerType === "mouse",
              moved: false,
            };
            lastPointerTypeRef.current = event.pointerType;
            // Pressing the plot releases a locked cursor. The two presses of
            // a double click release it and then the dblclick that follows
            // them pins it again, at the new spot.
            setLocked(false);
            captureYFrac(event.clientY);
            onCursorChange(
              event.pointerType === "mouse" ? snapToImpact(ms) : ms,
            );
          }}
          onPointerMove={(event) => {
            const tracked = pointersRef.current.get(event.pointerId);
            if (tracked) {
              tracked.x = event.clientX;
              tracked.y = event.clientY;
            }
            const pinch = pinchRef.current;
            if (pinch && pointersRef.current.size >= 2) {
              const el = plotRef.current;
              if (!el) return;
              const rect = el.getBoundingClientRect();
              if (rect.width === 0) return;
              const [a, b] = [...pointersRef.current.values()];
              const dist = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y));
              // Fingers apart → smaller window. Clamped between ~20 samples
              // and the whole recording.
              const newSpan = Math.min(
                fullSpan,
                Math.max(minSpan, pinch.startSpan * (pinch.startDist / dist)),
              );
              const midFrac = Math.min(
                1,
                Math.max(0, ((a.x + b.x) / 2 - rect.left) / rect.width),
              );
              let from = pinch.anchorMs - midFrac * newSpan;
              from = Math.min(Math.max(from, fullMs[0]), fullMs[1] - newSpan);
              onWindowChange([from, from + newSpan]);
              return;
            }
            const drag = dragRef.current;
            if (drag && drag.pointerId === event.pointerId) {
              const ms = msFromClientX(event.clientX);
              if (ms == null) return;
              drag.moved = true;
              if (drag.isMouse) {
                setSelection([
                  Math.min(drag.startMs, ms),
                  Math.max(drag.startMs, ms),
                ]);
              } else {
                captureYFrac(event.clientY);
                onCursorChange(ms);
              }
              return;
            }
            // A mouse just passing over reads the chart without pressing —
            // unless the cursor is locked, which is the whole point of locking.
            if (event.pointerType === "mouse" && !locked) {
              const ms = msFromClientX(event.clientX);
              if (ms != null) {
                captureYFrac(event.clientY);
                onCursorChange(snapToImpact(ms));
              }
            }
          }}
          onPointerUp={(event) => {
            pointersRef.current.delete(event.pointerId);
            if (pinchRef.current) {
              // Under two fingers the pinch is over, and the survivor does NOT
              // fall back into a scrub — the cursor jumping to wherever that
              // finger happens to rest would undo the framing just chosen.
              if (pointersRef.current.size < 2) pinchRef.current = null;
            } else {
              endDrag(event.clientX);
            }
            try {
              event.currentTarget.releasePointerCapture(event.pointerId);
            } catch {
              // Nothing was captured.
            }
          }}
          onDoubleClick={() => {
            if (lastPointerTypeRef.current !== "mouse") return;
            setLocked(true);
          }}
          onPointerCancel={(event) => {
            // The browser took the gesture (vertical scroll) — drop everything.
            pointersRef.current.delete(event.pointerId);
            if (pointersRef.current.size < 2) pinchRef.current = null;
            dragRef.current = null;
            setSelection(null);
          }}
          onKeyDown={(event) => {
            if (cursorMs == null) return;
            const idx = Math.min(
              tMs.length - 1,
              Math.max(0, lowerBoundIndex(tMs, cursorMs)),
            );
            if (event.key === "ArrowLeft" && idx > 0)
              onCursorChange(tMs[idx - 1]);
            else if (event.key === "ArrowRight" && idx < tMs.length - 1)
              onCursorChange(tMs[idx + 1]);
            else return;
            event.preventDefault();
          }}
        >
          {/* No horizontal gridlines. They were three rules at a quarter, a
            half and three quarters of the plot — and they measured nothing:
            every series here is normalised to its own min/max over the
            visible window, so a line at "half height" is half of a different
            number for each one. The exact figures are read from the cursor's
            panel, which is where the y axis actually lives. Removed on
            request; the vertical marks (events, the cursor's rule) stay,
            because those do line up with something real. */}
          {/* The event stretches, shaded behind the signal. They say where the
            signal is happening; the lane below says what and how long. What
            they no longer carry is their old label — at this width the text
            was truncated to "Acident" and "S", and naming the event is now
            the badge's job and the card's. */}
          {[...visibleEvents]
            .sort((a, b) => PAINT_ORDER[a.kind] - PAINT_ORDER[b.kind])
            .map((event, i) => {
              // Impacts are instants, so they mark the plot as a red rule
              // rather than a stretch — several close together read as one
              // red zone, which is exactly what a run of hits is.
              if (event.kind === "impact") {
                return (
                  <div
                    key={i}
                    aria-hidden
                    className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-[#F5533D]/30"
                    style={{ left: `${((event.timeMs - w0) / span) * 100}%` }}
                  />
                );
              }
              const [from, to] = eventSpan(event);
              const left = (Math.max(0, from - w0) / span) * 100;
              const width =
                ((Math.min(w1, to) - Math.max(w0, from)) / span) * 100;
              return (
                <div
                  key={i}
                  aria-hidden
                  className={cn(
                    // `imu-event-band` is the hatch, in globals.css: the tint
                    // says where by being another colour, the surface says it
                    // by being another material. The class carries no colour,
                    // so the kinds keep their own and share the texture; the
                    // colour is opaque, so the hatch of a band underneath does
                    // not show through this one's.
                    "absolute inset-y-0",
                    span <= HATCH_MAX_SPAN_MS && "imu-event-band",
                    BAND_BG[event.kind],
                  )}
                  style={{ left: `${left}%`, width: `${width}%` }}
                />
              );
            })}

          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="relative h-full w-full"
            preserveAspectRatio="none"
            aria-hidden
          >
            {paths.map((p) => (
              <path
                key={p.id}
                d={p.d}
                fill="none"
                stroke={p.color}
                strokeWidth={1.5}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {references.map((r) => (
              <line
                key={r.id}
                x1={0}
                x2={W}
                y1={r.y}
                y2={r.y}
                stroke={r.color}
                strokeWidth={1}
                strokeDasharray="6 4"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          {references.map((r) => (
            <span
              key={r.id}
              aria-hidden
              className="pointer-events-none absolute left-1.5 -translate-y-full rounded-[4px] bg-card/90 px-1 text-[10px] leading-tight font-medium tabular-nums"
              style={{ top: `${(r.y / H) * 100}%`, color: r.color }}
            >
              {r.label}
            </span>
          ))}

          {/* The y extremes of the first active series, over the whole
            recording — the scale the plot is drawn against, so they hold
            still while the window moves. One pair of numbers is honest where
            eight would be noise. */}
          {primary && primary.d && (
            <>
              <span className="absolute top-0.5 right-1.5 text-[10px] text-muted-foreground tabular-nums">
                {primary.max.toFixed(2)}
              </span>
              <span className="absolute bottom-0.5 right-1.5 text-[10px] text-muted-foreground tabular-nums">
                {primary.min.toFixed(2)}
              </span>
            </>
          )}

          {selection && (
            <div
              aria-hidden
              className="absolute inset-y-0 bg-foreground/10"
              style={{
                left: `${((selection[0] - w0) / span) * 100}%`,
                width: `${((selection[1] - selection[0]) / span) * 100}%`,
              }}
            />
          )}

          {/* Event names, drawn after the signal so they sit on top of it.
            Pills rather than bare text: at this size a word laid straight on
            a busy trace is unreadable, and the plate gives it a floor. They
            are allowed to spill past their own band — a jump is 600 ms wide
            and its name is not — and the plot's overflow-hidden trims
            whatever reaches the edge. */}
          {visibleEvents.map((event, i) => {
            if (event.kind !== "impact") return null;
            return (
              <span
                key={i}
                aria-hidden
                // Below the tab strip, not inside it: an impact falling within
                // a rough patch put its arrow straight through the word
                // "Acidentado" — three of them, in the demo. The arrows start
                // where the tabs end, gap included.
                className="pointer-events-none absolute -translate-x-1/2 text-[9px] leading-none font-semibold text-[#F5533D]"
                style={{
                  left: `${((event.timeMs - w0) / span) * 100}%`,
                  top: EVENT_TAB_TOP + EVENT_TAB_H + 2,
                }}
              >
                ▼
              </span>
            );
          })}
          {eventTabs.map((tab, i) => (
            <span
              key={i}
              aria-hidden
              // A chip clear of the plot's top edge: 5px on the four corners
              // and a gap above it, so it reads as laid over the trace rather
              // than hung from the frame. Kept inside the plot at its ends.
              className={cn(
                "pointer-events-none absolute flex items-center rounded-[5px] bg-foreground px-1.5 text-[10px] leading-tight font-medium whitespace-nowrap text-background",
                edgeShift(((tab.midMs - w0) / span) * 100),
              )}
              style={{
                left: `${((tab.midMs - w0) / span) * 100}%`,
                top: EVENT_TAB_TOP,
                height: EVENT_TAB_H,
              }}
            >
              {tab.label}
            </span>
          ))}

          {/* The high-g shocks: a hairline at the instant and the sensor's
            own figure in a pill under the tabs. Outlined where the tabs are
            solid, so the two read as different things on one strip. */}
          {shockMarks.map((mark, i) => {
            const pct = (((mark.fromMs + mark.toMs) / 2 - w0) / span) * 100;
            const left = `${pct}%`;
            return (
              <span key={`shock-${i}`} aria-hidden>
                <span
                  className="pointer-events-none absolute bottom-0 w-px -translate-x-1/2 bg-foreground/25"
                  style={{ left, top: SHOCK_PILL_TOP }}
                />
                <span
                  // Inside the plot at its ends (2026-11-12): centred on the
                  // instant, a pill near an edge hung half out of it.
                  className={cn(
                    "pointer-events-none absolute flex items-center gap-1 rounded-full border border-foreground bg-card px-1.5 text-[10px] leading-[15px] font-semibold whitespace-nowrap text-foreground tabular-nums",
                    edgeShift(pct),
                  )}
                  style={{ left, top: SHOCK_PILL_TOP }}
                >
                  {mark.count > 1 && (
                    <span className="font-normal">{mark.count}×</span>
                  )}
                  {mark.peakG.toLocaleString(PRO_NUMBER_LOCALE[locale], {
                    maximumFractionDigits: mark.peakG >= 20 ? 0 : 1,
                  })}{" "}
                  {/* "G" as everywhere else on the page (2026-11-12). */}G
                </span>
              </span>
            );
          })}

          {/* The track's sector lines (2026-11-10): dashed, each with its
            number in a disc at the foot, the editor's. */}
          {splitMarks?.map((mark) => (
            <div
              key={mark.key}
              aria-hidden
              className="pointer-events-none absolute inset-y-0"
              style={{ left: `${mark.x * 100}%` }}
            >
              {/* Quiet, as the Eventos tab's lines (by request, 2026-12-16):
                one hairline in the border colour, the number on a pale
                disc. */}
              <span className="absolute inset-y-0 border-l border-dashed border-foreground/20" />
              <span className="absolute bottom-1.5 flex size-5 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-card text-[10px] font-semibold text-muted-foreground tabular-nums">
                {mark.label}
              </span>
            </div>
          ))}

          {cursorPercent != null && locked && (
            // The padlock rides the line rather than sitting in a corner: it is
            // this line that is pinned, and at the top it clears the signal.
            <div
              aria-hidden
              className="pointer-events-none absolute top-2 z-10 flex h-7 w-5 -translate-x-1/2 items-center justify-center rounded-full bg-foreground text-background"
              style={{ left: `${cursorPercent}%` }}
            >
              <Lock className="size-3" />
            </div>
          )}

          {cursorPercent != null && (
            <div
              aria-hidden
              // Black and 2px: the red belongs to the impacts, and now that
              // those sit at 30% the live cursor does not need a colour of its
              // own to stand out — weight is enough, and it keeps the plot to
              // one red meaning one thing.
              className="pointer-events-none absolute inset-y-0 w-0.5 bg-foreground/70"
              style={{ left: `${cursorPercent}%` }}
            />
          )}

          {/* The cursor's reading on the plot: one pill per active series —
            its dot and the sample's value, the time pill's idiom. Behind a
            toggle (the "Values" switch by the zoom buttons): with several
            series they cost real plot, and the exact figures also live in
            the panel below — `aria-hidden` for that same reason.

            The stack rides the HAND's height, not each trace's: pinned to
            the intersections it jumped with every sample the cursor crossed,
            and the eye it is for is already at the pointer. The y is only
            captured while scrubbing, so a lock or a lifted finger leaves the
            reading where it was. Near the right edge the stack steps to the
            rule's other side — the time pill's trick.

            And only the series the hand is NEAR (Grafana's manner, asked
            for): a pill answers the line under the pointer, not every line
            on the plot — hold the hand on the trace you are reading and the
            others stay quiet. The reach is generous — 48px, raised from 32
            after trying it — because a scrub follows the time axis, not the
            wiggle of the line, so the hand is rarely ON the trace. */}
          {showValues &&
            cursorPercent != null &&
            cursorIndex != null &&
            (() => {
              // The plot's height on screen (350px by class, more with
              // `fill`), so a px reach converts to the fraction space the
              // pointer is tracked in.
              const near = paths.flatMap((p, i) => {
                const value = series[i].values[cursorIndex];
                if (!Number.isFinite(value) || !p.d) return [];
                const range = p.max - p.min || 1;
                const traceFrac =
                  (H - PAD_Y - ((value - p.min) / range) * (H - PAD_Y * 2)) / H;
                if (Math.abs(traceFrac - pointerYFrac) * plotHeight > 48)
                  return [];
                const s = series[i];
                const text = `${proNumber(value, locale, s.decimals ?? 2)}${s.unit ? ` ${s.unit}` : ""}`;
                return [{ id: p.id, color: p.color, text }];
              });
              if (near.length === 0) return null;
              return (
                <div
                  aria-hidden
                  className="pointer-events-none absolute z-10 flex flex-col items-start gap-1"
                  style={{
                    left: `calc(${cursorPercent}% + ${cursorPercent > 80 ? -8 : 8}px)`,
                    // Clamped so the stack never hangs off the plot's edge.
                    top: `${Math.min(92, Math.max(8, pointerYFrac * 100))}%`,
                    transform: `translateY(-50%)${cursorPercent > 80 ? " translateX(-100%)" : ""}`,
                  }}
                >
                  {near.map((p) => (
                    <span
                      key={p.id}
                      className="flex items-center gap-1.5 rounded-full bg-foreground py-0.5 pr-2.5 pl-2 text-[11px] font-semibold whitespace-nowrap text-background tabular-nums"
                    >
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: p.color }}
                      />
                      {p.text}
                    </span>
                  ))}
                </div>
              );
            })()}
        </div>
        {callout && cursorPercent != null && (
          <CursorCallout percent={cursorPercent}>{callout}</CursorCallout>
        )}
      </div>

      {/* The event lane.

          Events used to be painted inside the plot as translucent bands with
          a label on the top edge; at six minutes and twenty events those
          bands overlapped into mush and every label was truncated to two
          letters. Here they get their own strip, sharing the plot's exact x
          scale, so vertical alignment still tells you which spike belongs to
          which event while the plot goes back to being about the signal.

          Almost monochrome on purpose. The app already carries three colour
          vocabularies that must not blend (health, Ride Load bands, the lab's
          series palette); a fourth — one hue per event kind — would be a
          legend to memorise. Greys carry intensity instead, and only three
          kinds earn a colour: what is airborne, what hit hard, and — since
          2026-09-10, by request — braking, in a straw that keeps it apart
          from the curves it so often shares a stretch with. Which event it
          is comes from the badge on the rule and the card below. */}
      {events.some((event) => eventKinds.has(event.kind)) && (
        <div
          aria-hidden
          // Gated on the SESSION's events, not the window's: while panning, a
          // stretch with nothing in it used to unmount the lane, and its 4px
          // collapsing mid-drag walked the axis row and everything under it
          // up the page. The lane stands whenever the session has events to
          // show; an empty window just shows it empty.
          //
          // Square ends: the lane runs the card's full width now, and a
          // stadium track would leave two pale nicks against the card edges.
          // Flush against the plot's bottom border — the two share an x axis,
          // and a gap made them read as two pictures instead of one.
          className="relative h-1 w-full overflow-hidden bg-muted"
        >
          {[...visibleEvents]
            // Painted widest-context first so a point event lands on top of
            // the stretch that contains it — the plot's order exactly.
            .sort((a, b) => PAINT_ORDER[a.kind] - PAINT_ORDER[b.kind])
            .map((event, i) => {
              if (event.kind === "impact") {
                return (
                  <span
                    key={i}
                    className="absolute inset-y-0 w-[3px] -translate-x-1/2 rounded-full bg-[#F5533D]"
                    style={{ left: `${((event.timeMs - w0) / span) * 100}%` }}
                  />
                );
              }
              const [from, to] = eventSpan(event);
              const left = (Math.max(0, from - w0) / span) * 100;
              const width =
                ((Math.min(w1, to) - Math.max(w0, from)) / span) * 100;
              return (
                <span
                  key={i}
                  className={cn(
                    "absolute inset-y-0 rounded-full",
                    event.kind === "jump" || event.kind === "drop"
                      ? "bg-primary"
                      : event.kind === "braking"
                        ? // The plot band's straw, a shade deeper so it
                          // holds against the lane's own light grey track.
                          "bg-[#F7E4AA]"
                        : event.kind === "rough_section"
                          ? "bg-foreground/45"
                          : event.kind === "crash"
                            ? "bg-[#FF5A39]"
                            : "bg-foreground/25",
                  )}
                  style={{
                    left: `${left}%`,
                    width: `${Math.max(width, 0.4)}%`,
                  }}
                />
              );
            })}

          {/* The cursor crosses the lane too — without it the strip and the
              plot would be two pictures instead of one. */}
          {cursorPercent != null && (
            <span
              className="absolute inset-y-0 w-px bg-background/70"
              style={{ left: `${cursorPercent}%` }}
            />
          )}
        </div>
      )}

      {/* The axis row is padded, but the cursor's pill is positioned against
          the full-bleed plot — so the pill hangs off this wrapper, not off
          the padded row, or it would drift from the rule by the padding. */}
      <div className="relative mt-1.5">
        <div className="flex justify-between px-5 text-[10px] text-muted-foreground tabular-nums sm:px-6">
          <span>{formatSessionTime(w0)}</span>
          <span>
            {rawResolution
              ? t.rawData
              : t.envelope(Math.max(1, Math.round(span / BUCKETS)))}
          </span>
          <span>{formatSessionTime(w1)}</span>
        </div>

        {/* The instant, hung under the rule that marks it. Near the edges it
            stops centring and tucks against the side it is nearest — the
            trend chart's label trick. */}
        {cursorPercent != null && snappedCursorMs != null && (
          <span
            aria-hidden
            className="pointer-events-none absolute -top-0.5 flex items-center gap-1 rounded-full bg-foreground px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap text-background tabular-nums"
            style={{
              left: `${cursorPercent}%`,
              transform:
                cursorPercent > 85
                  ? "translateX(-100%)"
                  : cursorPercent < 15
                    ? "none"
                    : "translateX(-50%)",
            }}
          >
            <ImuClockIcon className="size-2.5 shrink-0" />
            {formatSessionTime(snappedCursorMs, true)}
          </span>
        )}
      </div>

      {/* The pan scrollbar — shelved, see PAN_BAR_ENABLED. Only while
          zoomed, like any scrollbar: at full width there is nowhere to pan.
          The track is the WHOLE recording, the thumb is the visible window —
          dragging it pans, pressing outside it jumps the window there and
          keeps dragging. */}
      {PAN_BAR_ENABLED && span < fullSpan - 1 && (
        <div
          className="relative mx-5 mt-2 h-4 cursor-pointer touch-none sm:mx-6"
          onPointerDown={(event) => {
            if (
              !event.isPrimary ||
              (event.pointerType === "mouse" && event.button !== 0)
            )
              return;
            const rect = event.currentTarget.getBoundingClientRect();
            if (rect.width === 0) return;
            event.preventDefault();
            const frac = Math.min(
              1,
              Math.max(0, (event.clientX - rect.left) / rect.width),
            );
            const pressedMs = fullMs[0] + frac * fullSpan;
            let startFrom = w0;
            if (pressedMs < w0 || pressedMs > w1) {
              // Pressed the track, not the thumb: centre the window there,
              // then the drag continues from that new footing.
              startFrom = Math.min(
                Math.max(pressedMs - span / 2, fullMs[0]),
                fullMs[1] - span,
              );
              onWindowChange([startFrom, startFrom + span]);
            }
            panBarDragRef.current = {
              pointerId: event.pointerId,
              startX: event.clientX,
              startFrom,
              trackWidth: rect.width,
            };
            setPanBarActive(true);
            try {
              event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              // No capture: moves still arrive while over the bar.
            }
          }}
          onPointerMove={(event) => {
            const drag = panBarDragRef.current;
            if (!drag || drag.pointerId !== event.pointerId) return;
            // A move with no button held means the release was missed — end
            // the drag instead of trailing the hover (the preview pane's
            // spurious-pointer rule).
            if (event.pointerType === "mouse" && event.buttons === 0) {
              panBarDragRef.current = null;
              setPanBarActive(false);
              return;
            }
            const shift =
              ((event.clientX - drag.startX) / drag.trackWidth) * fullSpan;
            const from = Math.min(
              Math.max(drag.startFrom + shift, fullMs[0]),
              fullMs[1] - span,
            );
            onWindowChange([from, from + span]);
          }}
          onPointerUp={(event) => {
            if (panBarDragRef.current?.pointerId === event.pointerId) {
              panBarDragRef.current = null;
              setPanBarActive(false);
            }
          }}
          onPointerCancel={(event) => {
            if (panBarDragRef.current?.pointerId === event.pointerId) {
              panBarDragRef.current = null;
              setPanBarActive(false);
            }
          }}
        >
          <span
            aria-hidden
            className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-muted"
          />
          <span
            aria-hidden
            className={cn(
              "absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full transition-colors",
              panBarActive ? "bg-foreground" : "bg-muted-foreground/50",
            )}
            style={{
              left: `${((w0 - fullMs[0]) / fullSpan) * 100}%`,
              // A floor so a deep zoom still leaves something to grab.
              width: `${Math.max((span / fullSpan) * 100, 3)}%`,
            }}
          />
        </div>
      )}
    </div>
  );
}

/** A lone event's tab, in the reader's language. The plural for several of
 * one kind ("3× Curves") is `labels.plural`, keyed by the kind. */
function eventShortLabel(event: ImuEvent, labels: ChartLabels): string {
  switch (event.kind) {
    case "curve":
      return event.direction === "left"
        ? labels.short.curveLeft
        : labels.short.curveRight;
    case "jump":
      return labels.short.jump;
    case "drop":
      return labels.short.drop;
    case "rough_section":
      return labels.short.rough_section;
    case "braking":
      return labels.short.braking;
    case "impact":
      return labels.short.impact;
    case "crash":
      return labels.short.crash;
  }
}

/** How wide a tab is for its text, px: `px-1.5` on both sides and about
 * 5.6px a character at 10px medium. An estimate — measuring seventy spans
 * on every pan is not worth the exactness, and a tab that is a few pixels
 * off its neighbour still reads. */
const TAB_PAD_PX = 12;
const TAB_CHAR_PX = 5.6;
/** Daylight between two tabs before they count as apart. */
const TAB_GAP_PX = 4;

function tabWidthPx(label: string) {
  return TAB_PAD_PX + label.length * TAB_CHAR_PX;
}

interface EventTab {
  midMs: number;
  label: string;
}

/**
 * Lay the event tabs left to right and fold every one that would run into
 * the tab before it into that tab.
 *
 * Greedy and single-pass: a tab is placed at the middle of its event's
 * visible stretch; when the next one's left edge would land inside the last
 * tab (plus a gap) the two become one, centred between their extremes, and
 * that tab is what the one after is checked against. The label's width is
 * what keeps this from swallowing the whole ride: a tab is named by its
 * commonest kind and a "+N" for the rest, never by every kind it holds —
 * the first cut listed them all, grew past 300px and folded a three-minute
 * run into two tabs. With the label bounded, a cluster's edge stops
 * advancing once its stretch is wider than its name, and the next event
 * gets a tab of its own.
 */
function clusterEventTabs(
  events: ImuEvent[],
  w0: number,
  w1: number,
  widthPx: number,
  labels: ChartLabels,
): EventTab[] {
  const span = Math.max(1, w1 - w0);
  const pxPerMs = widthPx / span;
  const singles = events
    .map((event) => {
      const [from, to] = eventSpan(event);
      return { event, midMs: (Math.max(w0, from) + Math.min(w1, to)) / 2 };
    })
    .sort((a, b) => a.midMs - b.midMs);

  const clusters: { members: ImuEvent[]; minMs: number; maxMs: number }[] = [];
  for (const single of singles) {
    const last = clusters[clusters.length - 1];
    if (last) {
      const lastLabel = clusterLabel(last.members, labels);
      const lastMid = (last.minMs + last.maxMs) / 2;
      const lastRight = lastMid * pxPerMs + tabWidthPx(lastLabel) / 2;
      const left =
        single.midMs * pxPerMs -
        tabWidthPx(eventShortLabel(single.event, labels)) / 2;
      if (left < lastRight + TAB_GAP_PX) {
        last.members.push(single.event);
        last.maxMs = single.midMs;
        continue;
      }
    }
    clusters.push({
      members: [single.event],
      minMs: single.midMs,
      maxMs: single.midMs,
    });
  }
  return clusters.map((cluster) => ({
    midMs: (cluster.minMs + cluster.maxMs) / 2,
    label: clusterLabel(cluster.members, labels),
  }));
}

/** A tab's name: the event's own for one; "3× Curves" for several of a
 * kind; the commonest kind and "+N" for a mix ("3× Curves +2"). Ties go to
 * the kind seen first. Curves keep their arrow only while every curve in
 * the tab turns the same way. */
function clusterLabel(members: ImuEvent[], labels: ChartLabels): string {
  if (members.length === 1) return eventShortLabel(members[0], labels);
  const counts = new Map<Exclude<ImuEvent["kind"], "impact">, number>();
  for (const event of members) {
    if (event.kind === "impact") continue;
    counts.set(event.kind, (counts.get(event.kind) ?? 0) + 1);
  }
  let topKind: Exclude<ImuEvent["kind"], "impact"> | null = null;
  let topCount = 0;
  for (const [kind, count] of counts)
    if (count > topCount) {
      topKind = kind;
      topCount = count;
    }
  // A crash names its tab whatever it shares it with (2026-09-26): among
  // the corners of R0173's fall it read "8× Curvas +1", the one event the
  // rider was looking for folded into the "+1".
  const crashes = counts.get("crash");
  if (crashes) {
    topKind = "crash";
    topCount = crashes;
  }
  if (topKind == null) return "";
  let label: string;
  if (topCount === 1) {
    label = eventShortLabel(
      members.find((e) => e.kind === topKind)!,
      labels,
    );
  } else {
    label = `${topCount}× ${labels.plural[topKind]}`;
    if (topKind === "curve") {
      const dirs = new Set(
        members
          .filter(
            (e): e is Extract<ImuEvent, { kind: "curve" }> =>
              e.kind === "curve",
          )
          .map((e) => e.direction),
      );
      if (dirs.size === 1) label += dirs.has("left") ? " ←" : " →";
    }
  }
  const rest = members.length - topCount;
  return rest > 0 ? `${label} +${rest}` : label;
}

function eventSpan(event: ImuEvent): [number, number] {
  switch (event.kind) {
    case "impact":
      return [event.timeMs, event.timeMs];
    case "jump":
    case "drop":
      return [event.takeoffMs, event.landingMs];
    default:
      return [event.startMs, event.endMs];
  }
}

/** Clear of the rule and its padlock, px. */
const CALLOUT_GAP = 18;
/** Clear of the plot's sides, px. */
const CALLOUT_INSET = 8;

/**
 * The callout's place: right of the cursor's rule, left of it where the
 * right has no room, and held inside the plot where neither side has.
 * Placed before paint on every render, as its width goes with its words and
 * the plot's with the page — the chart renders again when either changes.
 */
function CursorCallout({
  percent,
  children,
}: {
  percent: number;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const plot = el?.parentElement;
    if (!el || !plot) return;
    const max = plot.clientWidth - el.offsetWidth - CALLOUT_INSET;
    const x = (percent / 100) * plot.clientWidth;
    const right = x + CALLOUT_GAP;
    const left = x - CALLOUT_GAP - el.offsetWidth;
    const at = right <= max ? right : left >= CALLOUT_INSET ? left : max;
    el.style.transform = `translateX(${Math.round(Math.max(CALLOUT_INSET, at))}px)`;
  });
  return (
    <div
      ref={ref}
      // Under the event tabs and the shocks' pills.
      className="pointer-events-none absolute left-0 z-20 w-max max-w-full"
      style={{ top: SHOCK_PILL_TOP + 8 }}
    >
      {children}
    </div>
  );
}

/** How a label centred on an instant shifts at the plot's ends: from the
 * edge inwards within 4 % of it, centred elsewhere (2026-11-12). */
function edgeShift(pct: number): string {
  if (pct < 4) return "translate-x-0";
  if (pct > 96) return "-translate-x-full";
  return "-translate-x-1/2";
}

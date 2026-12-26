"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import {
  Crosshair,
  LocateFixed,
  Maximize2,
  Minus,
  Plus,
  X,
} from "lucide-react";
import { ImuMapNorthBadge } from "@/components/imu-map-north-badge";
import { useProDict, useProLocale } from "@/components/pro-locale";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  CircleMarker,
  LatLngBounds,
  LayerGroup,
  Map as LeafletMap,
  Marker,
  Path,
} from "leaflet";
import { cn } from "@/lib/utils";
import type { GpsChannels, ImuEvent } from "@/lib/imu/format";
import { lookupPlaceName, readCachedPlace } from "@/lib/imu/place-name";
import {
  smoothPiece,
  smoothPolyline,
  splinePositionAt,
} from "@/lib/imu/track-spline";

/** A line across the trail drawn over the map — a track's start, finish or
 * a sector line, in the track editor (2026-11-09). */
export interface ImuMapLine {
  latDeg: number;
  lonDeg: number;
  /** Direction of travel through it, degrees true. */
  headingDeg: number;
  halfWidthM: number;
  kind: "start" | "finish" | "sector";
}

const MAP_LINE_COLOR: Record<ImuMapLine["kind"], string> = {
  // The start and finish in the brand's green, the sector lines white (by
  // request, 2026-11-10).
  start: "#D9FF00",
  finish: "#D9FF00",
  sector: "#ffffff",
};

/** The line's two ends, [lat, lon]: across the heading, half a width each
 * side of the centre. */
function mapLineEnds(line: ImuMapLine): [number, number][] {
  const h = (line.headingDeg * Math.PI) / 180;
  // Across the heading: east = cos h, north = −sin h.
  const east = Math.cos(h) * line.halfWidthM;
  const north = -Math.sin(h) * line.halfWidthM;
  const mPerDegLat = 111_320;
  const mPerDegLon = mPerDegLat * Math.cos((line.latDeg * Math.PI) / 180);
  return [
    [line.latDeg + north / mPerDegLat, line.lonDeg + east / mPerDegLon],
    [line.latDeg - north / mPerDegLat, line.lonDeg - east / mPerDegLon],
  ];
}

/**
 * The compass bearing of the ride's overall direction — first fix to last,
 * degrees clockwise from north. Equirectangular: at track scale the
 * projection error is noise.
 */
function trackBearingDeg(gps: GpsChannels): number {
  const m = gps.tMs.length;
  const midLat = (((gps.latDeg[0] + gps.latDeg[m - 1]) / 2) * Math.PI) / 180;
  const dx = (gps.lonDeg[m - 1] - gps.lonDeg[0]) * Math.cos(midLat);
  const dy = gps.latDeg[m - 1] - gps.latDeg[0];
  return (Math.atan2(dx, dy) * (180 / Math.PI) + 360) % 360;
}

/** The bearing the session map is turned by (the plugin rotates the pane
 * clockwise by it). Shared with the corner's plan on the event card, so
 * the two read the same way round. */
export function mapBearingDeg(gps: GpsChannels): number {
  return (trackBearingDeg(gps) + 180) % 360;
}

/** A stretch of track: positions plus each point's ground speed, so the
 * painter can colour by pace when asked to. */
interface TrackPts {
  pts: [number, number][];
  speeds: number[];
}

/** The whole recording as track points. */
function fullTrack(gps: GpsChannels): TrackPts {
  const pts: [number, number][] = [];
  const speeds: number[] = [];
  for (let i = 0; i < gps.tMs.length; i++) {
    pts.push([gps.latDeg[i], gps.lonDeg[i]]);
    speeds.push(gps.speedMps[i]);
  }
  return { pts, speeds };
}

/**
 * The stretch of track inside [fromMs, toMs], with both ends interpolated
 * to the exact instants — the full-strength slice the map paints over the
 * dimmed whole, mirroring the chart's visible window. The interpolated
 * ends borrow the boundary fix's speed: at 10 Hz the difference is not a
 * paintable colour.
 */
function trackSlice(gps: GpsChannels, fromMs: number, toMs: number): TrackPts {
  const pts: [number, number][] = [];
  const speeds: number[] = [];
  const start = splinePositionAt(gps, fromMs);
  if (start) {
    pts.push([start.latDeg, start.lonDeg]);
    speeds.push(gps.speedMps[nearestFixIndex(gps, fromMs)]);
  }
  for (let i = 0; i < gps.tMs.length; i++) {
    if (gps.tMs[i] > fromMs && gps.tMs[i] < toMs) {
      pts.push([gps.latDeg[i], gps.lonDeg[i]]);
      speeds.push(gps.speedMps[i]);
    }
  }
  const end = splinePositionAt(gps, toMs);
  if (end) {
    pts.push([end.latDeg, end.lonDeg]);
    speeds.push(gps.speedMps[nearestFixIndex(gps, toMs)]);
  }
  return { pts, speeds };
}

/** Index of the fix nearest an instant — linear scan; 300 fixes need no
 * index, and this only runs at slice edges. */
function nearestFixIndex(gps: GpsChannels, ms: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < gps.tMs.length; i++) {
    const d = Math.abs(gps.tMs[i] - ms);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** The session's pace distribution: every fix's speed, sorted. Per
 * session, like every gauge in the lab: two recordings are not on the same
 * scale. */
function speedDistribution(gps: GpsChannels): number[] {
  return [...gps.speedMps].sort((a, b) => a - b);
}

/** Where a speed sits in the session's own distribution, 0..1 — its
 * percentile, by binary search over the sorted speeds. */
function paceT(sorted: number[], v: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= v) lo = mid + 1;
    else hi = mid;
  }
  return sorted.length > 0 ? lo / sorted.length : 0.5;
}

/**
 * Draws a stretch of track into a layer group. Plain mint when `pace` is
 * null; with the distribution, one short polyline per pair of fixes,
 * coloured red for the session's slowest through to green for its fastest.
 * A Leaflet polyline cannot carry a gradient along itself, so the gradient
 * is the segments; round caps close the joints.
 *
 * Coloured by PERCENTILE, not by a linear min→max map: a ride spends most
 * of its time near cruising speed, so the linear map squeezed almost every
 * segment into the green end and the track read as one colour. Rank
 * spreads the whole palette over the time actually ridden — every colour
 * appears, and section boundaries pop. The trade, accepted: the colour
 * says "faster or slower than the rest of this ride", not how many m/s
 * apart two stretches are — which is the honest reading for a per-session
 * scale anyway.
 *
 * The scale is its own vocabulary, deliberately not the health palette:
 * hsl hue 0→130 runs red through amber to green, which is what "slow to
 * fast" reads as without a legend.
 */
function paintTrack(
  L: typeof import("leaflet"),
  layer: LayerGroup,
  track: TrackPts,
  pace: number[] | null,
  opacity: number,
  weight: number,
  /** Rides on every segment so a stylesheet can reach the track and nothing
   * else: the markers are `<path>` too, and a blanket rule would thin the
   * event dots' rings along with the line. Used to take 2px off both tracks
   * on the phone's thumbnail — see globals.css. */
  className: string,
) {
  layer.clearLayers();
  const { pts, speeds } = track;
  if (pts.length < 2) return;
  if (!pace) {
    // A curve through the fixes, not chords between them (2026-10-26):
    // zoomed in, every fix showed as a corner. See track-spline.ts.
    L.polyline(smoothPolyline(pts), {
      color: "#D9FF00",
      weight,
      opacity,
      className,
      interactive: false,
    }).addTo(layer);
    return;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const t = paceT(pace, (speeds[i] + speeds[i + 1]) / 2);
    L.polyline(smoothPiece(pts, i), {
      color: `hsl(${Math.round(t * 130)} 80% 45%)`,
      weight,
      opacity,
      className,
      lineCap: "round",
      interactive: false,
    }).addTo(layer);
  }
}

/** The finish marker: a checkered disc in a white ring, drawn as inline SVG
 * for a divIcon — the start is a plain mint dot and the needle a black one,
 * so the finish is the only mark that needs to say "finish" by itself. */
const FINISH_ICON_SIZE = 18;
/** How much of the recording's own end marks shows when the track's lines
 * carry copies of them (`fadeEnds`). */
const FADED_END_OPACITY = 0.35;

/** Breathing room around the fitted route, in pixels a side.
 *
 * Proportional and not the flat 24 it used to be: on the phone's thumbnail
 * the box is ~104px, and 24 a side spent nearly half of it on margin — the
 * ride came out a squiggle in the middle. A twelfth of the shorter side
 * keeps the same look at every size, capped at the 24 the big map was
 * drawn with and floored at 6 so the finish disc never touches the edge. */
function fitPadding(el: HTMLElement | null): [number, number] {
  const side = el ? Math.min(el.clientWidth, el.clientHeight) : 0;
  const pad = side ? Math.min(24, Math.max(6, Math.round(side / 12))) : 24;
  return [pad, pad];
}
function finishIconSvg(S: number): string {
  const cell = S / 4;
  // The ring is centred on the radius, so pulling the radius in by half the
  // stroke keeps the whole mark inside the box.
  const ring = S < 14 ? 1 : 1.5;
  const r = (S - ring) / 2;
  let cells = "";
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      if ((i + j) % 2 === 0)
        cells += `<rect x="${i * cell}" y="${j * cell}" width="${cell}" height="${cell}" fill="#1c1c1c"/>`;
    }
  }
  // The clip path is referenced by id, so the id has to differ between the
  // two sizes — two SVGs in one document sharing `imu-finish-clip` would
  // both resolve to whichever landed first, and the small disc would be
  // clipped to the big circle.
  const id = `imu-finish-clip-${Math.round(S)}`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">` +
    `<defs><clipPath id="${id}"><circle cx="${S / 2}" cy="${S / 2}" r="${r}"/></clipPath></defs>` +
    `<g clip-path="url(#${id})"><rect width="${S}" height="${S}" fill="#ffffff"/>${cells}</g>` +
    `<circle cx="${S / 2}" cy="${S / 2}" r="${r}" fill="none" stroke="#ffffff" stroke-width="${ring}"/></svg>`
  );
}

/** A crash's mark (by request, 2026-09-27): the filter's warning triangle,
 * white on a plain red disc (its white ring taken off by request, the
 * same day) — bigger than an impact's dot and a
 * shape of its own, so a fall never reads as one more hit. A divIcon, so
 * it stands upright on the turned map like the finish disc. */
const CRASH_ICON_SIZE = 20;
function crashIconSvg(S: number): string {
  // Lucide's triangle-alert, drawn in its 24-unit box and scaled into the
  // disc's middle 55 %.
  const k = (S * 0.55) / 24;
  const o = (S - 24 * k) / 2;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">` +
    `<circle cx="${S / 2}" cy="${S / 2}" r="${S / 2}" fill="#F5533D"/>` +
    `<g transform="translate(${o} ${o - 0.4 * k}) scale(${k})" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/>` +
    `<path d="M12 9v4"/><path d="M12 17h.01"/></g></svg>`
  );
}

/**
 * How big the marks are drawn, as a factor of the sizes the full map uses.
 *
 * Measured off the box and not off a media query, because these are SVG
 * geometry: Leaflet bakes a circleMarker's radius straight into the path's
 * arc, and no stylesheet can resize a circle drawn as a path. The track's
 * width could go to CSS; a radius cannot.
 *
 * At 104px the marks were the picture — a 5px dot is a twentieth of the tile
 * against a two-hundredth of the full map, and three impacts in a row read
 * as one blob sitting on the ride.
 */
/**
 * The cursor's mark, in the radii the full-size map is drawn with.
 *
 * Three circles and not one: a plain black dot was the same weight as an
 * event point and got lost on a dark satellite among them, when it is the
 * one mark that answers "where am I reading". The mint halo is the app's
 * own idiom — the maintenance timeline draws its dots the same way, a ring
 * at a quarter opacity around a solid core — and the pupil is what makes
 * the disc read as a sight rather than a blob.
 */
const NEEDLE_HALO_R = 14;
const NEEDLE_DISC_R = 7;
const NEEDLE_PUPIL_R = 2.25;

const COMPACT_BOX_PX = 200;
const COMPACT_MARK_SCALE = 0.5;
function markScale(el: HTMLElement | null): number {
  if (!el) return 1;
  const side = Math.min(el.clientWidth, el.clientHeight);
  return side > 0 && side < COMPACT_BOX_PX ? COMPACT_MARK_SCALE : 1;
}

/**
 * The session's route on a satellite map, synchronized with the chart's
 * cursor in both directions: the needle rides the track as the cursor
 * scrubs, and a press on the map seeks the cursor to the nearest fix.
 *
 * Leaflet plus leaflet-rotate, loaded dynamically inside the effect — the
 * libraries only ever run in the browser, and only on the lab route that
 * renders this, so the rest of the app does not carry a byte of them. Esri
 * World Imagery tiles: satellite, no key, attribution required.
 *
 * **The map is turned so the ride reads top to bottom** — start at the top,
 * finish at the bottom, whatever compass direction the ride ran. North goes
 * wherever that puts it, so a badge shows where it went: its arrow's angle
 * is measured off the rotated map by projecting a due-north step, which
 * holds whatever sign convention the plugin uses.
 *
 * The route is drawn in the lab's mint — the colour the chart already gives
 * to airtime. Three fixed marks: a small mint dot at the start, a checkered
 * disc at the finish, and a black dot as the cursor's needle. Point events
 * mark the track (impacts red, airtime mint, the chart's lane colours);
 * so does a crash, at the moment the bike began to tumble, and a brake,
 * where it began (a straw dot); other
 * ranged events stay in the chart, where duration has an axis to be read
 * against.
 */
/** A silence between fixes longer than this is a lost signal, not a
 * missed sample — the receiver writes about one fix a second. */
const NO_FIX_GAP_MS = 5000;

/** The cursor stands where the receiver had no fix: before the first,
 * after the last, or inside a silence longer than NO_FIX_GAP_MS. */
function withoutFix(gps: { tMs: ArrayLike<number> }, atMs: number): boolean {
  const t = gps.tMs;
  const n = t.length;
  if (n === 0) return true;
  if (atMs < t[0] || atMs > t[n - 1]) return true;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= atMs) lo = mid;
    else hi = mid;
  }
  return t[hi] - t[lo] > NO_FIX_GAP_MS;
}

export function ImuSessionMap({
  gps,
  events,
  windowMs,
  speedOn,
  cursorMs,
  onSeek,
  onEventPick,
  title,
  trackName = null,
  className,
  lines,
  endMarkPx,
  fadeEnds = false,
  followable = false,
  focus = null,
  expandable = title != null,
  inPopup = false,
}: {
  /** Offers a button that opens the same map in a large popup (by request,
   * 2026-12-26): the session page's maps, which are the titled ones — not
   * the track editor's, already large and with its bar under it. */
  expandable?: boolean;
  /** This is the popup's copy: the north badge leaves the corner to the
   * close button. */
  inPopup?: boolean;
  /** A stretch to zoom to and centre on: the event picked on the Events
   * tab's distribution (by request, 2026-12-18). A new object each pick,
   * so picking the same event twice frames it again. */
  focus?: { fromMs: number; toMs: number } | null;
  /** Offers a switch that keeps the cursor's mark in the middle of the
   * map as it moves (the telemetry tab, by request, 2026-12-17). */
  followable?: boolean;
  /** The recording's own start dot and finish disc faded, with a copy of
   * each drawn at the end of the track's start and finish lines (the
   * track editor, by request, 2026-11-10). */
  fadeEnds?: boolean;
  /** The start dot and the finish disc at one diameter, px (the track
   * editor, 2026-11-10); unset keeps the session page's 12 and 18. */
  endMarkPx?: number;
  /** Lines across the trail to draw over the track (the track editor). */
  lines?: ImuMapLine[];
  gps: GpsChannels;
  /** Already filtered by the page's event switches — the filter rule holds
   * everywhere, the map included. */
  events: ImuEvent[];
  /** The chart's visible window. The track inside it paints at full
   * strength; the rest stays dimmed context, so the map always says which
   * stretch of ground the chart is showing. */
  windowMs: [number, number];
  /** The track trades its mint for the speed gradient, slowest red to
   * fastest green: always on the overview, with the Velocidade series on
   * the RAW tab. */
  speedOn: boolean;
  cursorMs: number | null;
  onSeek: (ms: number) => void;
  /** A press on an event's mark (2026-11-06): the event itself, for the
   * page to bring the chart to it. The press is not also a seek. */
  onEventPick?: (event: ImuEvent) => void;
  /** Names the map over its own corner, when the layout wants it named —
   * overlaid rather than given a header row, so it costs the picture no
   * height. */
  title?: string;
  /** The run's track, named over the place in the corner (by request,
   * 2026-11-15); none, and the place stands alone. */
  trackName?: string | null;
  className?: string;
}) {
  // The reader's language: the controls' names, the credit line's word,
  // and the language the ground's name is asked for in.
  const dict = useProDict();
  const t = dict.analysis.map;
  const [expanded, setExpanded] = useState(false);
  const locale = useProLocale();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  /** The cursor's mark: three circles that move as one. */
  const needleRef = useRef<LayerGroup | null>(null);
  /** Its parts, held so a change of scale can re-radius each one. */
  const needlePartsRef = useRef<CircleMarker[]>([]);
  const eventLayerRef = useRef<LayerGroup | null>(null);
  /** The lines across the trail (the `lines` prop), redrawn as they move. */
  const linesLayerRef = useRef<LayerGroup | null>(null);
  /** The dimmed whole-track context, repainted when the colour mode flips. */
  const baseTrackRef = useRef<LayerGroup | null>(null);
  /** The full-strength stretch mirroring the chart's window — repainted as
   * the zoom moves and when the colour mode flips. */
  const sliceTrackRef = useRef<LayerGroup | null>(null);
  /** The start dot — ref'd only so restacking can raise it. */
  const startRef = useRef<CircleMarker | null>(null);
  /** True while the view is still the fitted whole route, false once the
   * reader has zoomed, stepped or dragged it somewhere of their own. It is
   * what tells a resize whether it may re-frame — see the observer. The
   * crosshair sets it back, since re-framing is exactly what it does. */
  const framedRef = useRef(true);
  /** The finish disc, ref'd so a change of scale can re-issue its icon —
   * a divIcon's size is baked into the html it was given. */
  const finishRef = useRef<Marker | null>(null);
  /** Mirrors `markScale` for the current box, so the effects that draw marks
   * re-run when the map crosses between thumbnail and card. */
  const [markS, setMarkS] = useState(1);
  /** The follow switch (`followable`): off until the reader turns it on. */
  const [follow, setFollow] = useState(false);
  /** The whole route's bounds — what the crosshair reframes to. */
  const boundsRef = useRef<LatLngBounds | null>(null);
  /** Cancels the vignette's per-frame follow — held so teardown can stop a
   * loop that would otherwise outlive the map it reads from. */
  const stopVignetteFollowRef = useRef<(() => void) | null>(null);

  /**
   * Re-imposes the paint order after any repaint. Every vector shares one
   * SVG, where order is insertion order — so a repainted slice lands on
   * top of the marks that were drawn before it, and the dots read as run
   * over by the line. Raising each tier in back-to-front sequence puts the
   * world back: slice above the dimmed track, marks above the slice, the
   * needle above everything. (The finish disc lives in the marker pane, a
   * level above all vectors, and needs no help.)
   */
  const restack = () => {
    const raise = (l: unknown) => (l as Path).bringToFront?.();
    sliceTrackRef.current?.eachLayer(raise);
    eventLayerRef.current?.eachLayer(raise);
    linesLayerRef.current?.eachLayer(raise);
    if (startRef.current) raise(startRef.current);
    const map = mapRef.current;
    const needle = needleRef.current;
    // `eachLayer` and not `raise` on the group: a LayerGroup has no
    // `bringToFront`, so raising it did nothing the moment the needle grew
    // from one circle into three. In insertion order — halo, disc, pupil —
    // which is the order they have to end up in.
    if (map && needle && map.hasLayer(needle)) needle.eachLayer(raise);
  };
  /** The latest seek callback, read at click time — the map is built once
   * and must not be torn down because a parent render remade the closure. */
  const onSeekRef = useRef(onSeek);
  useEffect(() => {
    onSeekRef.current = onSeek;
  }, [onSeek]);
  const onEventPickRef = useRef(onEventPick);
  useEffect(() => {
    onEventPickRef.current = onEventPick;
  }, [onEventPick]);
  /** Counts the maps built so far — the needle, mark and track effects run
   * on mount, before the map exists, and need a reason to run again once
   * it does. A counter and not a boolean on purpose: when the track changes
   * under a live map (a trim), the teardown and the next build land in one
   * batch, and a boolean that went false-then-true in the same batch never
   * changed — so nothing repainted and the map came up bare until a reload.
   * Zero is "no map yet". */
  const [ready, setReady] = useState(0);
  /** Where north points on the rotated map, degrees clockwise from screen-up
   * — the badge arrow's rotation. Null until the map exists. */
  const [northDeg, setNorthDeg] = useState<number | null>(null);
  /** Where the ride happened, in words — OpenStreetMap's name for the
   * ground under the track. Null until it resolves, and it may never: the
   * label falls back to the given title. */
  const [placeName, setPlaceName] = useState<string | null>(() =>
    readCachedPlace(gps, locale),
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;
    let observer: ResizeObserver | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const openTimers: ReturnType<typeof setTimeout>[] = [];
    let removeWheel: (() => void) | null = null;

    (async () => {
      const L = await import("leaflet");
      // Patches Leaflet in place with rotation support; must land before
      // the map is constructed.
      await import("leaflet-rotate");
      if (cancelled || !containerRef.current) return;

      const map = L.map(containerRef.current, {
        // The page keeps its scroll wheel; the map zooms by control,
        // double click and pinch — including the trackpad pinch, handled
        // below the way the chart handles it.
        scrollWheelZoom: false,
        // Fractional zoom, so the trackpad pinch glides instead of
        // snapping a whole level per tick. The +/− capsule still steps.
        zoomSnap: 0,
        // Kept, and kept legible: the imagery and the place names are both
        // served on the condition that they are credited. What comes off is
        // only what nobody requires — see the prefix below.
        attributionControl: true,
        // Leaflet's own control is off — the capsule overlaid in the JSX
        // below replaces it, drawn in the app's vocabulary instead of the
        // library's stylesheet.
        zoomControl: false,
        // Turned so the ride runs down the screen: the bearing is the
        // compass direction that points up, and pointing the ride's
        // reverse up is what puts the start at the top. Fixed framing —
        // the user gestures that would re-rotate it stay off.
        rotate: true,
        bearing: mapBearingDeg(gps),
        touchRotate: false,
        shiftKeyRotate: false,
        rotateControl: false,
      });
      // "Leaflet" with its flag is the library's own courtesy line, not a
      // term of use — it is the half of the credit nobody is owed, and the
      // half that made this wrap onto a second line. The data credits stay.
      map.attributionControl?.setPrefix(false);
      L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        {
          // Esri's imagery stops at 19. One level past it upscales those
          // tiles (maxNativeZoom) — soft, but still ground you can read.
          // It was 22 for a while and that was a mistake worth recording:
          // three levels of upscaling stretched a 256px tile to 2552px,
          // and the map stopped being a map. A ceiling the imagery cannot
          // honour is not more zoom, it is a blank screen with a scale.
          maxZoom: 20,
          maxNativeZoom: 19,
          attribution: "&copy; Esri &mdash; Maxar, Earthstar Geographics",
        },
      ).addTo(map);

      // The imagery in a dark treatment — dimmed and desaturated, so the
      // map reads as a dark surface and the track's mint, the gradient and
      // the marks carry all the colour. On the tile pane and not the
      // container: everything drawn over it keeps full strength. The same
      // in both app themes, like every mark on the satellite. Set here
      // rather than as a Tailwind arbitrary variant, which the build
      // failed to generate for a Leaflet-owned class.
      map.getPane("tilePane")!.style.filter = "brightness(0.62) saturate(0.65)";

      const track: [number, number][] = [];
      for (let i = 0; i < gps.tMs.length; i++) {
        track.push([gps.latDeg[i], gps.lonDeg[i]]);
      }
      // The track is two layer groups: the dimmed whole as permanent
      // context, and the chart's visible window painted over it at full
      // strength. Both are filled by the paint effects below, which also
      // own the colour mode — mint, or the speed gradient.
      baseTrackRef.current = L.layerGroup().addTo(map);
      sliceTrackRef.current = L.layerGroup().addTo(map);
      // Seed a view before fitting: on a rotated map, fitBounds projects
      // through the current view, and without one leaflet-rotate throws
      // "Set map center and zoom first".
      map.setView(track[Math.floor(track.length / 2)], 15);
      boundsRef.current = L.latLngBounds(track);
      map.fitBounds(boundsRef.current, {
        padding: fitPadding(containerRef.current),
      });

      // Read here and not from state: the marks are drawn in this pass and
      // a `setMarkS` would only land on the next one, so a thumbnail would
      // paint full-size marks first and shrink them a frame later.
      const s0 = markScale(containerRef.current);
      setMarkS(s0);

      // Start and finish, fixed for the session: a small mint dot where the
      // recording began, the checkered disc where it ended. Not interactive
      // — a press on either is a press on the map, which is a seek.
      startRef.current = L.circleMarker(track[0], {
        radius: (endMarkPx != null ? endMarkPx / 2 : 6) * s0,
        stroke: false,
        fillColor: "#D9FF00",
        fillOpacity: fadeEnds ? FADED_END_OPACITY : 1,
        interactive: false,
      }).addTo(map);
      const finishSize = (endMarkPx ?? FINISH_ICON_SIZE) * s0;
      finishRef.current = L.marker(track[track.length - 1], {
        icon: L.divIcon({
          html: finishIconSvg(finishSize),
          className: "",
          iconSize: [finishSize, finishSize],
          iconAnchor: [finishSize / 2, finishSize / 2],
        }),
        opacity: fadeEnds ? FADED_END_OPACITY : 1,
        interactive: false,
        keyboard: false,
      }).addTo(map);

      // Marker layers live in a group of their own so the filter effect can
      // rebuild them without touching the route or the needle.
      eventLayerRef.current = L.layerGroup().addTo(map);
      linesLayerRef.current = L.layerGroup().addTo(map);

      // The needle: halo, disc, pupil, built back to front so insertion
      // order is already the paint order. Added last of everything so it
      // sits above the event marks.
      const needleCircle = (radius: number, color: string, opacity: number) =>
        L.circleMarker(track[0], {
          radius: radius * s0,
          stroke: false,
          fillColor: color,
          fillOpacity: opacity,
          interactive: false,
        });
      needlePartsRef.current = [
        needleCircle(NEEDLE_HALO_R, "#D9FF00", 0.25),
        needleCircle(NEEDLE_DISC_R, "#1c1c1c", 1),
        needleCircle(NEEDLE_PUPIL_R, "#D9FF00", 1),
      ];
      needleRef.current = L.layerGroup(needlePartsRef.current);

      // Where north landed after the turn, measured rather than assumed:
      // project a due-north step and read its screen angle. Whatever sign
      // convention the plugin uses, the arrow follows the map it drew.
      const p0 = map.latLngToContainerPoint(track[0]);
      const p1 = map.latLngToContainerPoint([track[0][0] + 0.001, track[0][1]]);
      setNorthDeg((Math.atan2(p1.x - p0.x, p0.y - p1.y) * 180) / Math.PI);

      // A press anywhere on the map is a seek: the nearest fix to the press
      // becomes the cursor's instant. Equirectangular distance — at track
      // scale the projection error is centimetres, and 300 fixes need no
      // spatial index.
      map.on("click", (event) => {
        const { lat, lng } = event.latlng;
        const cosLat = Math.cos((lat * Math.PI) / 180);
        let best = 0;
        let bestD = Infinity;
        for (let i = 0; i < gps.tMs.length; i++) {
          const dLat = gps.latDeg[i] - lat;
          const dLon = (gps.lonDeg[i] - lng) * cosLat;
          const d = dLat * dLat + dLon * dLon;
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
        onSeekRef.current(gps.tMs[best]);
      });

      /**
       * The vignette: the imagery melts into the card's own dark at the
       * edges instead of stopping at a hard rectangle.
       *
       * **It has to live inside the map's pane hierarchy.** `.leaflet-map-
       * pane` and `.leaflet-rotate-pane` both carry a transform, so each
       * opens a stacking context — from outside, tiles and route are one
       * atomic block and nothing can be slipped between them. Inside the
       * rotate pane, z-index 300 lands exactly where it must: above the
       * tile pane (200) and below the overlay pane (400), so the fade dims
       * the ground and leaves the track, the marks and the needle at full
       * strength.
       *
       * The price of being in there is that it pans and rotates with the
       * map, and this one must stay glued to the card. So it is given the
       * inverse of its ancestors' combined matrix, which cancels them
       * exactly — rotation included, without the bearing ever being named
       * here. `transform-origin: 0 0` on all three (the panes are 0×0
       * boxes, so theirs already is) is what keeps that inverse honest.
       *
       * The inverse is re-taken **every frame while the map is moving**,
       * not on Leaflet's events alone. Leaflet zooms with a CSS transition
       * on those same ancestors, so between `zoomstart` and `zoomend` the
       * map slides under a vignette that sampled the matrix once. Turning
       * the zoom animation off did hold it still — and made the trackpad
       * pinch rebuild every tile on every wheel tick, which read as the
       * map flickering. Reading per frame keeps both.
       */
      const vignette = L.DomUtil.create("div");
      vignette.setAttribute("aria-hidden", "true");
      vignette.style.cssText =
        "position:absolute;left:0;top:0;z-index:300;pointer-events:none;transform-origin:0 0;" +
        "background:radial-gradient(95% 75% at 50% 50%," +
        "rgba(28,28,28,0) 30%,rgba(28,28,28,0.55) 62%," +
        "rgba(28,28,28,0.92) 85%,rgb(28,28,28) 100%)";
      const paneHost =
        containerRef.current.querySelector<HTMLElement>(
          ".leaflet-rotate-pane",
        ) ?? map.getPane("mapPane");
      paneHost?.appendChild(vignette);

      const matrixOf = (el: Element) => {
        const t = getComputedStyle(el).transform;
        return t && t !== "none" ? new DOMMatrix(t) : new DOMMatrix();
      };
      const syncVignette = () => {
        const host = vignette.parentElement;
        const box = containerRef.current;
        if (!host || !box) return;
        vignette.style.width = `${box.clientWidth}px`;
        vignette.style.height = `${box.clientHeight}px`;
        // Screen = mapPane × rotatePane × self, so self = (…)⁻¹ is identity.
        let m = new DOMMatrix();
        for (
          let el: HTMLElement | null = host;
          el && el !== box;
          el = el.parentElement
        ) {
          m = matrixOf(el).multiply(m);
        }
        vignette.style.transform = m.inverse().toString();
      };
      syncVignette();
      map.on("move zoom viewreset resize", syncVignette);
      // The per-frame follow, armed only while something is actually
      // moving so the page can idle the rest of the time.
      let raf = 0;
      const follow = () => {
        syncVignette();
        raf = requestAnimationFrame(follow);
      };
      const startFollow = () => {
        if (!raf) follow();
      };
      const stopFollow = () => {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        syncVignette();
      };
      map.on("movestart zoomstart", startFollow);
      map.on("moveend zoomend", stopFollow);
      stopVignetteFollowRef.current = stopFollow;

      // Trackpad pinch, the chart's arrangement: it arrives as a wheel
      // event with ctrlKey set (Chrome/Edge/Firefox; Safari's gesture
      // events are not handled), zooming around the pointer. A plain
      // vertical wheel is left alone so the page keeps scrolling — that is
      // why scrollWheelZoom is off. Attached natively with passive: false,
      // because preventDefault on a pinch-wheel is what stops the browser
      // zooming the whole page. mouseEventToLatLng goes through the
      // plugin's rotation-aware conversion, so the anchor holds on the
      // turned map.
      const onWheel = (event: WheelEvent) => {
        if (!event.ctrlKey) return;
        event.preventDefault();
        // exp-shaped like the chart's, tuned by feel on the owner's
        // trackpad in three rounds: 0.01/ln2 matched the chart tick for
        // tick and read as barely moving, 0.02 and 0.04 were still shy —
        // a map ranges over far more scale than a 30 s window. 0.055
        // landed right.
        const zoom = Math.min(
          map.getMaxZoom(),
          Math.max(
            map.getMinZoom(),
            map.getZoom() - event.deltaY * (0.055 / Math.LN2),
          ),
        );
        framedRef.current = false;
        map.setZoomAround(map.mouseEventToLatLng(event), zoom);
      };
      container.addEventListener("wheel", onWheel, { passive: false });
      removeWheel = () => container.removeEventListener("wheel", onWheel);

      // The reader taking the view over. Listed one by one rather than hung
      // off `zoomstart`, which our own `fitBounds` fires too and which would
      // therefore disarm the re-framing the first time it ran. `dragstart`
      // covers a two-finger pinch as well, since a pinch drags.
      map.on("dragstart", () => {
        framedRef.current = false;
      });
      map.on("dblclick", () => {
        framedRef.current = false;
      });

      // The container changes size with the breakpoint (a 104px thumbnail on
      // a phone, stretched to the chart's row on desktop) — Leaflet only
      // measures itself on init, so every resize must be reported.
      //
      // And re-framed, while the framing is still the one WE chose. A zoom
      // level fitted to a 104px square shows several times the ground in a
      // 300×455 card, which is what a phone turning to landscape does: it
      // crosses `sm`, the thumbnail becomes a card, and the route arrives as
      // a squiggle in the middle of it. `invalidateSize` alone cannot know
      // that — it keeps the zoom and hands you more map.
      //
      // Guarded by `framed`, because re-fitting a view the reader chose
      // would be worse than the problem: dragging the desktop separator
      // resizes this box continuously, and someone zoomed into a corner
      // would be thrown back to the whole ride mid-drag.
      // Our framing again, fitted to the box as it stands now — only while
      // the reader has not taken the view over.
      const refit = () => {
        if (cancelled || !framedRef.current || !boundsRef.current) return;
        map.invalidateSize({ animate: false });
        map.stop();
        map.fitBounds(boundsRef.current, {
          padding: fitPadding(containerRef.current),
          animate: false,
        });
      };
      observer = new ResizeObserver(() => {
        map.invalidateSize({ animate: false });
        // Only on a change of value, or this would set state on every frame
        // of a separator drag.
        setMarkS((prev) => {
          const next = markScale(containerRef.current);
          return next === prev ? prev : next;
        });
        // Stopped and not animated (2026-11-13): the session's cards settle
        // in a few quick sizes as the page opens (natural, then the row's
        // width, then a row height set by hand), and Leaflet ignores a new
        // view while a zoom animation is running — so the last fit was
        // dropped and the map kept the zoom of a narrower card, the route a
        // speck in the middle. Measured: 166×140 px in a 1293 px card.
        refit();
        // And once more when the sizes settle: a fit landing on a size
        // Leaflet had not taken in yet still left the route a speck
        // (2026-11-13), and a resize nudge always cured it.
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = setTimeout(refit, 250);
      });
      observer.observe(container);
      // After opening too, for the same reason: the cards finish sizing
      // themselves (the row's width, a height set by hand) around now.
      openTimers.push(setTimeout(refit, 300), setTimeout(refit, 1200));

      mapRef.current = map;
      setReady((n) => n + 1);
    })();

    return () => {
      cancelled = true;
      if (settleTimer) clearTimeout(settleTimer);
      for (const timer of openTimers) clearTimeout(timer);
      observer?.disconnect();
      removeWheel?.();
      stopVignetteFollowRef.current?.();
      stopVignetteFollowRef.current = null;
      needleRef.current = null;
      needlePartsRef.current = [];
      eventLayerRef.current = null;
      linesLayerRef.current = null;
      baseTrackRef.current = null;
      sliceTrackRef.current = null;
      startRef.current = null;
      finishRef.current = null;
      boundsRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // Built once per track: `endMarkPx` is only the first size here, and
    // the rescale effect below follows it after.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gps]);

  // The lines across the trail, redrawn whenever one moves.
  useEffect(() => {
    const layer = linesLayerRef.current;
    if (!layer) return;
    let cancelled = false;
    (async () => {
      const L = await import("leaflet");
      if (cancelled || !linesLayerRef.current) return;
      layer.clearLayers();
      for (const line of lines ?? []) {
        const ends = mapLineEnds(line);
        const sector = line.kind === "sector";
        // No dark casing (removed by request, 2026-11-10): the bare stroke.
        L.polyline(ends, {
          color: MAP_LINE_COLOR[line.kind],
          weight: (sector ? 2.5 : 4) * markS,
          opacity: 1,
          lineCap: "round",
          interactive: false,
        }).addTo(layer);
        // The recording's start dot or finish disc, where the line crosses
        // the trail (by request, 2026-11-10).
        const centre: [number, number] = [line.latDeg, line.lonDeg];
        if (fadeEnds && !sector) {
          const px = (endMarkPx ?? FINISH_ICON_SIZE) * markS;
          if (line.kind === "start")
            L.circleMarker(centre, {
              radius: px / 2,
              stroke: false,
              fillColor: "#D9FF00",
              fillOpacity: 1,
              interactive: false,
            }).addTo(layer);
          else
            L.marker(centre, {
              icon: L.divIcon({
                html: finishIconSvg(px),
                className: "",
                iconSize: [px, px],
                iconAnchor: [px / 2, px / 2],
              }),
              interactive: false,
              keyboard: false,
            }).addTo(layer);
        }
      }
      layer.eachLayer((l) => (l as Path).bringToFront?.());
    })();
    return () => {
      cancelled = true;
    };
  }, [lines, markS, ready, fadeEnds, endMarkPx]);

  // The point events' marks, rebuilt when a filter flips. Ranged events are
  // not marked: a stretch of track says nothing about when it happened, and
  // the chart is where duration reads.
  useEffect(() => {
    const layer = eventLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;
    let cancelled = false;
    (async () => {
      const L = await import("leaflet");
      if (cancelled || !eventLayerRef.current) return;
      layer.clearLayers();
      for (const event of events) {
        // A crash is ranged, but where it happened is the point: marked
        // where the tumble began.
        if (event.kind === "crash") {
          const pos = splinePositionAt(gps, event.startMs);
          if (!pos) continue;
          const size = CRASH_ICON_SIZE * markS;
          L.marker([pos.latDeg, pos.lonDeg], {
            icon: L.divIcon({
              html: crashIconSvg(size),
              className: "",
              iconSize: [size, size],
              iconAnchor: [size / 2, size / 2],
            }),
            keyboard: false,
            bubblingMouseEvents: false,
          })
            .on("click", () => onEventPickRef.current?.(event))
            .addTo(layer);
          continue;
        }
        // A brake is ranged too, but where it began is the braking point
        // a rider looks for on the trail (by request, 2026-09-27): a dot
        // there, in a straw that keeps it apart from the red and the mint
        // — the chart's own braking straw, deepened to read on satellite.
        const timeMs =
          event.kind === "impact"
            ? event.timeMs
            : event.kind === "jump" || event.kind === "drop"
              ? event.takeoffMs
              : event.kind === "braking"
                ? event.startMs
                : null;
        if (timeMs == null) continue;
        const pos = splinePositionAt(gps, timeMs);
        if (!pos) continue;
        L.circleMarker([pos.latDeg, pos.lonDeg], {
          radius: 5 * markS,
          // No outline (by request, 2026-09-28): the dot's own colour.
          stroke: false,
          fillColor:
            event.kind === "impact"
              ? "#F5533D"
              : event.kind === "braking"
                ? "#FFD466"
                : "#D9FF00",
          fillOpacity: 1,
          // Its own press, not the map's seek under it.
          bubblingMouseEvents: false,
        })
          .on("click", () => onEventPickRef.current?.(event))
          .addTo(layer);
      }
      restack();
    })();
    return () => {
      cancelled = true;
    };
  }, [events, gps, ready, markS]);

  /* The three marks that are made once at init follow the box when it
   * crosses between thumbnail and card. The two dots take a new radius in
   * place; the finish disc has to be handed a whole new icon, because a
   * divIcon's size lives in the html it was given. */
  useEffect(() => {
    if (!ready) return;
    startRef.current?.setRadius(
      (endMarkPx != null ? endMarkPx / 2 : 6) * markS,
    );
    const [halo, disc, pupil] = needlePartsRef.current;
    halo?.setRadius(NEEDLE_HALO_R * markS);
    disc?.setRadius(NEEDLE_DISC_R * markS);
    pupil?.setRadius(NEEDLE_PUPIL_R * markS);
    const size = (endMarkPx ?? FINISH_ICON_SIZE) * markS;
    let cancelled = false;
    (async () => {
      const L = await import("leaflet");
      if (cancelled || !finishRef.current) return;
      finishRef.current.setIcon(
        L.divIcon({
          html: finishIconSvg(size),
          className: "",
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        }),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [markS, ready, endMarkPx]);

  /**
   * The ride's place name, reverse-geocoded from OpenStreetMap's Nominatim
   * — "Foupana, Olhão" instead of "Mapa". A name is decoration: every
   * failure path simply leaves the given title standing.
   *
   * The middle of the track and not its start: it names where the ride IS,
   * and a start can sit just outside the place it belongs to. The result is
   * cached per ~100 m of ground (three decimals) for the tab's lifetime —
   * Nominatim's terms ask that results be cached and not re-requested, and
   * two sessions on the same trail should cost one lookup.
   */
  useEffect(() => {
    const ctrl = new AbortController();
    void lookupPlaceName(gps, locale, ctrl.signal).then((label) => {
      if (label) setPlaceName(label);
    });
    return () => ctrl.abort();
  }, [gps, locale]);

  /** How tall Leaflet's credit line is right now, so the place name can sit
   * on top of the corner it owns without landing on it. Measured and not
   * assumed: the credits wrap to a second line on a narrow map, and the
   * label would cover the very attribution the tiles are served under. */
  const [attributionH, setAttributionH] = useState(0);
  useEffect(() => {
    const el = mapRef.current?.attributionControl?.getContainer();
    if (!el) return;
    setAttributionH(el.offsetHeight);
    const observer = new ResizeObserver(() => setAttributionH(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ready, placeName]);

  /** Naming the ground is using OpenStreetMap's data, so it is credited
   * beside Esri's — and only while a name is actually shown. */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !placeName) return;
    const credit = t.namesCredit;
    map.attributionControl?.addAttribution(credit);
    return () => {
      map.attributionControl?.removeAttribution(credit);
    };
  }, [placeName, ready, t.namesCredit]);

  // The dimmed whole track — repainted only when the colour mode flips.
  useEffect(() => {
    const layer = baseTrackRef.current;
    if (!layer) return;
    let cancelled = false;
    (async () => {
      const L = await import("leaflet");
      if (cancelled || !baseTrackRef.current) return;
      paintTrack(
        L,
        layer,
        fullTrack(gps),
        speedOn ? speedDistribution(gps) : null,
        0.3,
        3,
        "imu-track-base",
      );
      restack();
    })();
    return () => {
      cancelled = true;
    };
  }, [speedOn, gps, ready]);

  // The slice follows the chart's zoom: repaint the highlight with the
  // window's stretch. On the whole recording the slice covers the dimmed
  // route entirely, which reads — correctly — as everything being visible.
  useEffect(() => {
    const layer = sliceTrackRef.current;
    if (!layer) return;
    let cancelled = false;
    (async () => {
      const L = await import("leaflet");
      if (cancelled || !sliceTrackRef.current) return;
      // Two points heavier than the dimmed context underneath: opacity
      // separates the two, and the extra width is what still separates
      // them where the slice runs exactly on top of its own dimmed line.
      paintTrack(
        L,
        layer,
        trackSlice(gps, windowMs[0], windowMs[1]),
        speedOn ? speedDistribution(gps) : null,
        1,
        5,
        "imu-track-slice",
      );
      restack();
    })();
    return () => {
      cancelled = true;
    };
  }, [windowMs, speedOn, gps, ready]);

  // The picked event framed: its stretch of track, with room round it,
  // and never closer than a level that still shows the ground about it.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focus || !ready) return;
    void (async () => {
      const L = (await import("leaflet")).default;
      const { pts } = trackSlice(gps, focus.fromMs, focus.toMs);
      if (pts.length === 0) return;
      framedRef.current = false;
      map.flyToBounds(L.latLngBounds(pts), {
        padding: [48, 48],
        maxZoom: 18,
        duration: 0.6,
      });
    })();
  }, [focus, gps, ready]);

  // Where the receiver had no fix (by request, 2026-11-07, after R0174's
  // first 78 s): before its first fix, after its last, or inside a silence
  // longer than a few missed seconds. The needle would only sit parked on
  // the nearest fix there, so it is lifted and the map says why.
  const noFix = cursorMs != null && withoutFix(gps, cursorMs);

  // The needle follows the cursor — interpolated between fixes, so at 100
  // IMU samples per 10 fixes it glides rather than steps.
  useEffect(() => {
    const map = mapRef.current;
    const needle = needleRef.current;
    if (!map || !needle) return;
    if (cursorMs == null || withoutFix(gps, cursorMs)) {
      needle.remove();
      return;
    }
    const pos = splinePositionAt(gps, cursorMs);
    if (!pos) return;
    for (const part of needlePartsRef.current)
      part.setLatLng([pos.latDeg, pos.lonDeg]);
    if (!map.hasLayer(needle)) needle.addTo(map);
    // Following: the map moves under the mark, at the reader's zoom.
    if (follow) {
      framedRef.current = false;
      map.panTo([pos.latDeg, pos.lonDeg], { animate: false });
    }
  }, [cursorMs, gps, ready, follow]);

  return (
    // The app's fixed dark surface while the tiles arrive: this box IS the
    // map's card, and the imagery that lands on it is dark-treated, so a
    // light placeholder would flash bright and then go dark. overflow-hidden
    // is what makes the tiles take the card's rounded corners — a Leaflet
    // pane happily paints straight over a radius it was not told about. The
    // wrapper owns the box; the map fills it, and the title, the controls
    // and the north badge float over it, unrotated.
    // `imu-map` is the hook the credits' styling hangs off (globals.css):
    // a Leaflet-owned class cannot be reached from a Tailwind variant here.
    <div
      // `isolate`: Leaflet's panes and controls (z 400–1000) stay inside
      // the map, so a menu opened over it — the track editor's Pista picker,
      // portaled at z-50 — is not drawn under it (2026-12-21).
      className={cn(
        "imu-map relative isolate overflow-hidden bg-sidebar",
        className,
      )}
    >
      <div
        ref={containerRef}
        aria-label={t.route}
        // Interactive at every width — drag, pinch, tap-to-seek. It was deaf
        // to the pointer on a phone while it was a 104px thumbnail
        // (2026-08-26 to 09-05); a full card is a map you work, and a finger
        // that wants the page scrolls from outside it.
        className="absolute inset-0"
      />
      {/* The map's own controls, in the app's vocabulary instead of the
          library's stylesheet: a white capsule that steps the zoom, and a
          crosshair disc that reframes the whole route — the map's "Repor
          zoom". Fixed colours, like every mark on the satellite. */}
      {ready && (
        <div className="absolute top-2 left-2 z-[1100] flex flex-col items-start gap-1.5">
          <div className="flex flex-col overflow-hidden rounded-full bg-white/90 py-0.5 shadow-sm">
            <button
              type="button"
              aria-label={t.zoomIn}
              onClick={() => {
                framedRef.current = false;
                mapRef.current?.zoomIn();
              }}
              className="flex h-8 w-8 cursor-pointer items-center justify-center text-[#1c1c1c] transition-colors hover:bg-black/5"
            >
              <Plus className="size-4" />
            </button>
            <button
              type="button"
              aria-label={t.zoomOut}
              onClick={() => {
                framedRef.current = false;
                mapRef.current?.zoomOut();
              }}
              className="flex h-8 w-8 cursor-pointer items-center justify-center text-[#1c1c1c] transition-colors hover:bg-black/5"
            >
              <Minus className="size-4" />
            </button>
          </div>
          <button
            type="button"
            aria-label={t.frame}
            onClick={() => {
              const map = mapRef.current;
              const bounds = boundsRef.current;
              if (!map || !bounds) return;
              map.fitBounds(bounds, {
                padding: fitPadding(containerRef.current),
              });
              // Back to our framing, so a later resize may keep it fitted.
              framedRef.current = true;
            }}
            className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-white/90 text-[#1c1c1c] shadow-sm transition-colors hover:bg-white"
          >
            <Crosshair className="size-4" />
          </button>
          {followable && (
            <button
              type="button"
              role="switch"
              aria-checked={follow}
              aria-label={t.follow}
              title={t.follow}
              onClick={() => setFollow((on) => !on)}
              className={cn(
                "flex size-8 cursor-pointer items-center justify-center rounded-full shadow-sm transition-colors",
                follow
                  ? "bg-[#C8F500] text-[#1c1c1c]"
                  : "bg-white/90 text-[#1c1c1c] hover:bg-white",
              )}
            >
              <LocateFixed className="size-4" />
            </button>
          )}
          {expandable && (
            <button
              type="button"
              aria-label={t.expand}
              title={t.expand}
              aria-haspopup="dialog"
              onClick={() => setExpanded(true)}
              className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-white/90 text-[#1c1c1c] shadow-sm transition-colors hover:bg-white"
            >
              <Maximize2 className="size-4" />
            </button>
          )}
        </div>
      )}

      {ready && noFix && (
        <span className="pointer-events-none absolute top-3 left-1/2 z-[1100] -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-xs font-semibold whitespace-nowrap text-white">
          {t.noGps}
        </span>
      )}

      {/* Which way north went, since the map no longer promises north-up.
          Above Leaflet's panes (z 1100), like the map's other controls. */}
      {northDeg != null && (
        <ImuMapNorthBadge
          northDeg={northDeg}
          className={cn("z-[1100]", inPopup && "right-14")}
        />
      )}

      {/* The place name, in the bottom-right corner. It rides just above
          Leaflet's credit line — measured, because those credits wrap to a
          second line on a narrow map and this label must never be the
          thing covering the attribution the tiles are served under. */}
      {ready && (trackName || placeName || title) && (
        <span
          // Capped and clipped: a place name is written by whoever mapped
          // it and can run long, and the north badge owns the corner above.
          className={cn(
            "pointer-events-none absolute right-2 z-[1100] flex max-w-64 flex-col items-end px-1.5 text-right font-display text-white",
            inPopup && "max-w-[calc(100%-1rem)]",
          )}
          // A shadow and not a plate: the imagery is dark-treated, so the
          // word only needs enough separation to survive a pale patch of
          // ground. Inline because the offset is computed and the shadow is
          // a one-off not worth an arbitrary class.
          style={{
            bottom: attributionH + 4,
            textShadow: "0 1px 4px rgba(0,0,0,0.75)",
          }}
        >
          {/* The track over the place (2026-11-15): what the run was, then
              where. */}
          {trackName && (
            <span className="block max-w-full truncate text-base leading-tight font-semibold">
              {trackName}
            </span>
          )}
          {(placeName ?? title) && (
            <span
              className={cn(
                "block max-w-full truncate",
                trackName
                  ? "text-xs font-medium text-white/85"
                  : "text-sm font-semibold",
              )}
            >
              {placeName ?? title}
            </span>
          )}
        </span>
      )}

      {expandable && (
        <Dialog open={expanded} onOpenChange={setExpanded}>
          <DialogContent
            showClose={false}
            // The large popups' entrance and margins (the setup's), and
            // nothing but the map in it.
            overlayClassName="bg-black/50 data-closed:duration-250"
            className="block max-w-[calc(100%-1.5rem)] overflow-hidden p-0 duration-400 ease-[cubic-bezier(0.22,1,0.36,1)] data-open:slide-in-from-bottom-[48px] data-open:zoom-in-100! data-closed:duration-250 data-closed:slide-out-to-bottom-[48px] data-closed:zoom-out-100! sm:max-w-[calc(100%-2rem)] lg:max-w-[calc(100%-4rem)]"
          >
            <DialogTitle className="sr-only">{title ?? t.title}</DialogTitle>
            {/* The same map, fed by the same cursor and window: what is
                picked here is picked on the page behind. Opens on the whole
                route, whatever the card was zoomed to. */}
            <ImuSessionMap
              gps={gps}
              events={events}
              windowMs={windowMs}
              speedOn={speedOn}
              cursorMs={cursorMs}
              onSeek={onSeek}
              onEventPick={onEventPick}
              title={title}
              trackName={trackName}
              lines={lines}
              endMarkPx={endMarkPx}
              fadeEnds={fadeEnds}
              followable={followable}
              expandable={false}
              inPopup
              className="h-[calc(100dvh-2rem)] lg:h-[calc(100dvh-4rem)]"
            />
            <DialogClose
              aria-label={dict.common.close}
              className="absolute top-2 right-2 z-10 flex size-8 cursor-pointer items-center justify-center rounded-full bg-white/90 text-[#1c1c1c] shadow-sm outline-none transition-colors hover:bg-white focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <X className="size-4" />
            </DialogClose>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

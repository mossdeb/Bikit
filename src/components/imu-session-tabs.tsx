"use client";

/**
 * The session's Telemetria and Eventos tabs (2026-12-16, from the Figma
 * redesign): two read-only views over the same recording the overview
 * draws, sharing its cursor.
 *
 * - StackedTelemetry: each active metric in a lane of its own, its name and
 *   its window's min / max / mean beside it, one time axis and one cursor
 *   across all of them — the overview overlays the traces as shapes, this
 *   view gives every one its own scale.
 * - EventDistribution: one lane per event kind, every event a mark at its
 *   time; a click picks the nearest one, which the page then describes.
 *
 * Both draw the page's window, and zoom it as the overview's plot does
 * (by request, 2026-12-16): a trackpad pinch around the pointer, a sideways
 * swipe to pan, a mouse drag to zoom into the stretch it paints, two
 * fingers on a touch screen, and the + / − / reset buttons under the clock.
 * The window is the page's, so a zoom carries from tab to tab.
 */
import { HATCH_MAX_SPAN_MS } from "@/components/imu-chart";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Lock, Minus, Plus, Undo2 } from "lucide-react";
import type { ComponentType } from "react";
import { cn } from "@/lib/utils";
import { ImuSignalWarning } from "@/components/imu-signal-warning";
import { DARK_CARD_HAIRLINE } from "@/lib/card-styles";
import { lowerBoundIndex, upperBoundIndex } from "@/lib/imu/downsample";
import { formatSessionTime } from "@/lib/imu/derive";
import { useProLocale } from "@/components/pro-locale";
import { proNumber } from "@/lib/i18n/pro";

/** A sector of the run, on the recording's own clock. */
export interface TabSector {
  key: string;
  label: string;
  time: string;
  fromMs: number;
}

/** The plot column's width, measured: the paths are drawn at one bin per
 * pixel, so they need it. */
function useWidth<T extends HTMLElement>() {
  // A callback ref, not an object one: the plot leaves the page when every
  // lane is off and a new element comes back with the first lane on. An
  // effect run once kept watching the old one, whose last report was 0, and
  // the lanes drew nothing (2026-12-16).
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.round(entry.contentRect.width)),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [setEl, width] as const;
}

/** Five evenly spaced times under the plot, the ends included — three on a
 * phone, where five run into each other. */
function TimeAxis({ windowMs }: { windowMs: [number, number] }) {
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  return (
    <div className="relative h-8 text-xs text-muted-foreground tabular-nums">
      {ticks.map((f) => (
        <span
          key={f}
          className={cn(
            "absolute top-2",
            f === 0 ? "" : f === 1 ? "-translate-x-full" : "-translate-x-1/2",
            (f === 0.25 || f === 0.75) && "hidden sm:inline",
          )}
          style={{ left: `${f * 100}%` }}
        >
          {formatSessionTime(windowMs[0] + f * (windowMs[1] - windowMs[0]))}
        </span>
      ))}
    </div>
  );
}

/** The sectors' names and times over the plot, each where it starts. */
function SectorStrip({
  sectors,
  windowMs,
}: {
  sectors: readonly TabSector[];
  windowMs: [number, number];
}) {
  const span = Math.max(1, windowMs[1] - windowMs[0]);
  // Under a zoom: the ones that start in view where they start, and the one
  // already running at the window's left edge pinned there, so the strip
  // always says which lap (or sector) the reader is in.
  const running = sectors.filter((s) => s.fromMs <= windowMs[0]).at(-1);
  const shown = sectors.filter(
    (s) => s === running || (s.fromMs > windowMs[0] && s.fromMs < windowMs[1]),
  );
  return (
    <div className="relative h-8 overflow-hidden text-xs whitespace-nowrap">
      {shown.map((s) => (
        <span
          key={s.key}
          className="absolute top-2 pl-1.5"
          style={{
            left: `${Math.max(0, ((s.fromMs - windowMs[0]) / span) * 100)}%`,
          }}
        >
          <span className="font-semibold">{s.label}</span>{" "}
          <span className="text-muted-foreground">{s.time}</span>
        </span>
      ))}
    </div>
  );
}

/** The dashed lines where each sector after the first begins. */
function SectorLines({
  sectors,
  windowMs,
}: {
  sectors: readonly TabSector[];
  windowMs: [number, number];
}) {
  const span = Math.max(1, windowMs[1] - windowMs[0]);
  return (
    <>
      {sectors
        .slice(1)
        .filter((s) => s.fromMs > windowMs[0] && s.fromMs < windowMs[1])
        .map((s) => (
          <span
            key={s.key}
            aria-hidden
            className="pointer-events-none absolute inset-y-0 border-l border-dashed border-border"
            style={{ left: `${((s.fromMs - windowMs[0]) / span) * 100}%` }}
          />
        ))}
    </>
  );
}

/** How the tabs' plots zoom: the page's window and what changes it. */
export interface PlotZoom {
  /** The whole recording (or its trim) — what the window may grow back to. */
  fullMs: [number, number];
  /** The narrowest window, ms. */
  minSpan: number;
  onWindowChange: (windowMs: [number, number] | null) => void;
  words: { in: string; out: string; reset: string };
}

/**
 * The cursor and the zoom over one plot, the overview's gestures: a hover
 * moves the cursor (a pinned one stays), a press places it, a mouse drag
 * paints a stretch and zooms into it, a trackpad pinch (a wheel with ctrlKey)
 * zooms around the pointer, a sideways swipe pans a zoomed window, and two
 * fingers pinch on a touch screen. A double click pins the cursor (mouse
 * only, as on the overview: a finger already leaves it where it lifted), and
 * the next press on the plot lets it go. `wasDrag` tells a click that ends a
 * drag from a real one, so a lane's pick does not fire under a zoom.
 */
function usePlotZoom(
  windowMs: [number, number],
  zoom: PlotZoom | undefined,
  onCursorChange: (ms: number) => void,
  locked: boolean,
  onLockChange?: (locked: boolean) => void,
) {
  const [w0, w1] = windowMs;
  const span = Math.max(1, w1 - w0);
  const fullSpan = zoom ? zoom.fullMs[1] - zoom.fullMs[0] : span;
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [selection, setSelection] = useState<[number, number] | null>(null);
  const dragRef = useRef<{
    id: number;
    startMs: number;
    startX: number;
    moved: boolean;
  } | null>(null);
  const draggedRef = useRef(false);
  /** A dblclick carries no pointer type: a double tap must not pin. */
  const lastPointerRef = useRef("mouse");
  const pointersRef = useRef(new Map<number, number>());
  const pinchRef = useRef<{
    startDist: number;
    startSpan: number;
    anchorMs: number;
    midFrac: number;
  } | null>(null);

  const frac = (clientX: number) => {
    const rect = el?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };
  const toMs = (clientX: number) => w0 + frac(clientX) * span;
  const setWindow = (from: number, to: number) => {
    if (!zoom) return;
    const [f0, f1] = zoom.fullMs;
    const width = Math.min(f1 - f0, Math.max(zoom.minSpan, to - from));
    const start = Math.min(Math.max(from, f0), f1 - width);
    zoom.onWindowChange(width >= f1 - f0 - 1 ? null : [start, start + width]);
  };

  // The trackpad: attached by hand, passive: false, because preventDefault
  // on a pinch-wheel is what keeps the browser from zooming the page.
  useEffect(() => {
    if (!el || !zoom) return;
    const onWheel = (event: WheelEvent) => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0) return;
      const f = Math.min(
        1,
        Math.max(0, (event.clientX - rect.left) / rect.width),
      );
      if (event.ctrlKey) {
        event.preventDefault();
        const anchor = w0 + f * span;
        const next = Math.min(
          fullSpan,
          Math.max(zoom.minSpan, span * Math.exp(event.deltaY * 0.01)),
        );
        const from = anchor - f * next;
        const [f0, f1] = zoom.fullMs;
        const start = Math.min(Math.max(from, f0), f1 - next);
        zoom.onWindowChange(next >= f1 - f0 - 1 ? null : [start, start + next]);
      } else if (
        Math.abs(event.deltaX) > Math.abs(event.deltaY) &&
        span < fullSpan - 1
      ) {
        event.preventDefault();
        const shift = (event.deltaX / rect.width) * span;
        const [f0, f1] = zoom.fullMs;
        const start = Math.min(Math.max(w0 + shift, f0), f1 - span);
        zoom.onWindowChange([start, start + span]);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [el, zoom, w0, span, fullSpan]);

  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      draggedRef.current = false;
      lastPointerRef.current = e.pointerType;
      if (e.pointerType !== "mouse") {
        pointersRef.current.set(e.pointerId, e.clientX);
        if (zoom && pointersRef.current.size === 2) {
          const [a, b] = [...pointersRef.current.values()];
          const mid = (a + b) / 2;
          pinchRef.current = {
            startDist: Math.max(8, Math.abs(a - b)),
            startSpan: span,
            anchorMs: toMs(mid),
            midFrac: frac(mid),
          };
          draggedRef.current = true;
          return;
        }
        if (!locked) onCursorChange(toMs(e.clientX));
        return;
      }
      if (e.button !== 0) return;
      // A press on the plot lets a pinned cursor go; the two presses of a
      // double click let it go, and the dblclick after them pins it again.
      if (locked) onLockChange?.(false);
      dragRef.current = {
        id: e.pointerId,
        startMs: toMs(e.clientX),
        startX: e.clientX,
        moved: false,
      };
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "mouse") {
        if (!pointersRef.current.has(e.pointerId)) return;
        pointersRef.current.set(e.pointerId, e.clientX);
        const pinch = pinchRef.current;
        if (pinch && zoom && pointersRef.current.size >= 2) {
          const [a, b] = [...pointersRef.current.values()];
          const dist = Math.max(8, Math.abs(a - b));
          const next = pinch.startSpan * (pinch.startDist / dist);
          const mid = frac((a + b) / 2);
          setWindow(
            pinch.anchorMs - mid * next,
            pinch.anchorMs - mid * next + next,
          );
        }
        return;
      }
      const drag = dragRef.current;
      if (drag && drag.id === e.pointerId) {
        if (e.buttons === 0) {
          dragRef.current = null;
          setSelection(null);
        } else if (
          zoom &&
          (drag.moved || Math.abs(e.clientX - drag.startX) > 4)
        ) {
          if (!drag.moved) {
            drag.moved = true;
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // Without capture the drag still reads moves over the plot.
            }
          }
          const ms = toMs(e.clientX);
          setSelection([
            Math.min(drag.startMs, ms),
            Math.max(drag.startMs, ms),
          ]);
          return;
        }
      }
      if (!locked) onCursorChange(toMs(e.clientX));
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "mouse") {
        pointersRef.current.delete(e.pointerId);
        if (pointersRef.current.size < 2) pinchRef.current = null;
        return;
      }
      const drag = dragRef.current;
      dragRef.current = null;
      setSelection(null);
      if (!drag || drag.id !== e.pointerId) return;
      if (drag.moved) {
        const ms = toMs(e.clientX);
        const from = Math.min(drag.startMs, ms);
        const to = Math.max(drag.startMs, ms);
        draggedRef.current = true;
        // Narrower than 1% of the window is a shaky click.
        if (to - from > span * 0.01) {
          setWindow(from, to);
          return;
        }
      }
      // A click places the cursor, pinned or not: the press let it go.
      onCursorChange(toMs(e.clientX));
    },
    onDoubleClick: () => {
      if (lastPointerRef.current === "mouse") onLockChange?.(true);
    },
    onPointerCancel: (e: React.PointerEvent<HTMLElement>) => {
      pointersRef.current.delete(e.pointerId);
      if (pointersRef.current.size < 2) pinchRef.current = null;
      dragRef.current = null;
      setSelection(null);
    },
  };

  return {
    attach: setEl,
    toMs,
    handlers,
    selection,
    /** True once, right after a drag or a pinch: the click it ends is not one. */
    wasDrag: () => {
      const was = draggedRef.current;
      draggedRef.current = false;
      return was;
    },
  };
}

/** The stretch a mouse drag paints, before it zooms. */
function SelectionBand({
  selection,
  windowMs,
}: {
  selection: [number, number] | null;
  windowMs: [number, number];
}) {
  if (!selection) return null;
  const span = Math.max(1, windowMs[1] - windowMs[0]);
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-y-0 z-20 border-x border-foreground/40 bg-foreground/10"
      style={{
        left: `${((selection[0] - windowMs[0]) / span) * 100}%`,
        width: `${((selection[1] - selection[0]) / span) * 100}%`,
      }}
    />
  );
}

/** Zoom in and out around the cursor (the window's middle without one in
 * it), and back to the whole run — the overview's three buttons. */
export function PlotZoomBar({
  zoom,
  windowMs,
  cursorMs,
  children,
}: {
  zoom: PlotZoom;
  windowMs: [number, number];
  cursorMs: number | null;
  /** Switches at the row's far end, apart from the zoom's buttons. */
  children?: ReactNode;
}) {
  const [f0, f1] = zoom.fullMs;
  const zoomed = windowMs[1] - windowMs[0] < f1 - f0 - 1;
  const around = (factor: number) => {
    const centre =
      cursorMs != null && cursorMs >= windowMs[0] && cursorMs <= windowMs[1]
        ? cursorMs
        : (windowMs[0] + windowMs[1]) / 2;
    const half = ((windowMs[1] - windowMs[0]) * factor) / 2;
    const width = Math.min(f1 - f0, Math.max(zoom.minSpan, half * 2));
    const start = Math.min(Math.max(centre - width / 2, f0), f1 - width);
    zoom.onWindowChange(width >= f1 - f0 - 1 ? null : [start, start + width]);
  };
  const button =
    "flex size-8 cursor-pointer items-center justify-center rounded-full border border-border bg-card transition-colors hover:bg-muted disabled:cursor-default disabled:opacity-40 disabled:hover:bg-card";
  return (
    <div className="flex items-center gap-1.5 px-5 pb-5 sm:px-8 sm:pb-7 min-[100rem]:px-10 min-[100rem]:pb-9">
      <button
        type="button"
        aria-label={zoom.words.in}
        title={zoom.words.in}
        onClick={() => around(0.5)}
        className={button}
      >
        <Plus className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label={zoom.words.out}
        title={zoom.words.out}
        onClick={() => around(2)}
        disabled={!zoomed}
        className={button}
      >
        <Minus className="size-3.5" />
      </button>
      {zoomed && (
        <button
          type="button"
          onClick={() => zoom.onWindowChange(null)}
          className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium transition-colors hover:bg-muted"
        >
          <Undo2 className="size-3.5" />
          {zoom.words.reset}
        </button>
      )}
      {children && (
        <div className="ml-auto flex items-center gap-3">{children}</div>
      )}
    </div>
  );
}

function CursorLine({
  cursorMs,
  windowMs,
  pill,
  locked,
}: {
  cursorMs: number | null;
  windowMs: [number, number];
  pill?: boolean;
  locked?: boolean;
}) {
  if (cursorMs == null) return null;
  const f = (cursorMs - windowMs[0]) / Math.max(1, windowMs[1] - windowMs[0]);
  if (f < 0 || f > 1) return null;
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-y-0 z-10 w-px bg-foreground"
      style={{ left: `${f * 100}%` }}
    >
      {locked && (
        // The padlock rides the line, as on the overview: it is this line
        // that is pinned.
        <span className="absolute top-1 left-0 flex h-7 w-5 -translate-x-1/2 items-center justify-center rounded-full bg-foreground text-background">
          <Lock className="size-3" />
        </span>
      )}
      {pill && (
        <span className="absolute bottom-0 left-0 -translate-x-1/2 translate-y-1/2 rounded-full bg-foreground px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-background tabular-nums">
          {formatSessionTime(cursorMs, true)}
        </span>
      )}
    </span>
  );
}

/** Behind the head: the card every tab's block sits in. */
export function TabCard({
  title,
  Icon,
  legend,
  controls,
  children,
  className,
}: {
  title: string;
  Icon?: ComponentType<{ className?: string }>;
  legend?: ReactNode;
  controls?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "min-w-0 rounded-lg bg-card",
        DARK_CARD_HAIRLINE,
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-3 px-5 pt-4 pb-6 sm:px-8 sm:pt-6 min-[100rem]:px-10 min-[100rem]:pt-7">
        {Icon && <Icon className="size-5 shrink-0" />}
        <h2 className="font-display text-xl font-semibold">{title}</h2>
        {legend}
        {controls && (
          <div className="ml-auto flex max-w-full min-w-0 items-center justify-end gap-2">
            {controls}
          </div>
        )}
      </div>
      {children}
    </section>
  );
}

export interface StackedLane {
  id: string;
  label: string;
  /** The short line under the name ("Aceleração", "Velocidade GPS"). */
  summary: string;
  unit: string;
  color: string;
  decimals: number;
  values: ArrayLike<number>;
  /** The sensor gave no usable signal: a warning beside the name. */
  noSignal?: boolean;
}

/** Every metric in a lane of its own, on one clock. */
export function StackedTelemetry({
  tMs,
  lanes,
  windowMs,
  sectors,
  bands,
  cursorMs,
  onCursorChange,
  locked,
  words,
  zoom,
  onLockChange,
  laneHeights,
  laneResize,
  showValues = true,
}: {
  tMs: Float64Array;
  lanes: readonly StackedLane[];
  windowMs: [number, number];
  sectors: readonly TabSector[];
  /** Spans shaded behind every lane — the corners, as on the overview. */
  bands: readonly [number, number][];
  cursorMs: number | null;
  onCursorChange: (ms: number) => void;
  locked: boolean;
  words: { min: string; max: string; mean: string; empty: string };
  zoom?: PlotZoom;
  onLockChange?: (locked: boolean) => void;
  /** The value pills beside the cursor's line. */
  showValues?: boolean;
  /** Each lane's height set by hand, px (2026-12-16). */
  laneHeights?: Partial<Record<string, number>>;
  /** While the layout is edited: a handle under each lane sets its own
   * height (by request — the card's one handle moved every lane). */
  laneResize?: {
    label: string;
    onChange: (id: string, h: number | null) => void;
    begin: () => void;
    end: () => void;
  };
}) {
  const locale = useProLocale();
  const [plotRef, width] = useWidth<HTMLDivElement>();
  // The height of the lane being dragged, drawn live and saved on release.
  const [laneDraft, setLaneDraft] = useState<{ id: string; h: number } | null>(
    null,
  );
  const laneH = (id: string) =>
    laneDraft?.id === id ? laneDraft.h : laneHeights?.[id];
  const laneStyle = (id: string) => {
    const h = laneH(id);
    return h != null ? { height: h } : undefined;
  };
  const {
    attach: attachPlot,
    handlers: plotHandlers,
    selection,
  } = usePlotZoom(windowMs, zoom, onCursorChange, locked, onLockChange);
  const span = Math.max(1, windowMs[1] - windowMs[0]);
  const i0 = lowerBoundIndex(tMs, windowMs[0]);
  const i1 = Math.min(tMs.length - 1, upperBoundIndex(tMs, windowMs[1]));

  // One column of min and max per pixel, and the window's figures, per lane.
  const drawn = useMemo(
    () =>
      lanes.map((lane) => {
        let min = Infinity;
        let max = -Infinity;
        let sum = 0;
        let n = 0;
        for (let i = i0; i <= i1; i++) {
          const v = lane.values[i];
          if (!Number.isFinite(v)) continue;
          if (v < min) min = v;
          if (v > max) max = v;
          sum += v;
          n++;
        }
        if (n === 0 || width <= 0)
          return { lane, path: "", area: "", min, max, mean: NaN };
        const lo = new Float64Array(width).fill(Infinity);
        const hi = new Float64Array(width).fill(-Infinity);
        const acc = new Float64Array(width);
        const cnt = new Uint32Array(width);
        for (let i = i0; i <= i1; i++) {
          const v = lane.values[i];
          if (!Number.isFinite(v)) continue;
          const px = Math.min(
            width - 1,
            Math.max(0, Math.floor(((tMs[i] - windowMs[0]) / span) * width)),
          );
          if (v < lo[px]) lo[px] = v;
          if (v > hi[px]) hi[px] = v;
          acc[px] += v;
          cnt[px]++;
        }
        const pad = (max - min) * 0.08 || 1;
        const y = (v: number) =>
          100 - ((v - (min - pad)) / (max - min + 2 * pad)) * 100;
        // Far out, where many samples share a pixel (by request,
        // 2026-12-17, chosen over a smoothed line after both were tried
        // side by side): the per-pixel mean as the line, over the min–max
        // envelope as a faint fill, so the trend reads and the peaks stay.
        // A plain smoothing was dropped — on a signal that swings about
        // zero (Acel X) the swings cancel and leave a flat line. Close in
        // (≤ 2 samples a pixel) the plain trace, min to max per column.
        if (n / width <= 2) {
          let path = "";
          for (let px = 0; px < width; px++) {
            if (lo[px] === Infinity) continue;
            path += `${path ? "L" : "M"}${px} ${y(hi[px]).toFixed(2)}L${px} ${y(lo[px]).toFixed(2)}`;
          }
          return { lane, path, area: "", min, max, mean: sum / n };
        }
        const cols: number[] = [];
        for (let px = 0; px < width; px++) if (cnt[px] > 0) cols.push(px);
        const path = cols
          .map(
            (px, k) =>
              `${k ? "L" : "M"}${px} ${y(acc[px] / cnt[px]).toFixed(2)}`,
          )
          .join("");
        const area =
          cols
            .map((px, k) => `${k ? "L" : "M"}${px} ${y(hi[px]).toFixed(2)}`)
            .join("") +
          cols
            .map((px) => `L${px} ${y(lo[px]).toFixed(2)}`)
            .reverse()
            .join("") +
          "Z";
        return { lane, path, area, min, max, mean: sum / n };
      }),
    [lanes, i0, i1, width, tMs, windowMs, span],
  );

  // The value at the cursor, beside the line in each lane, as the
  // overview's plot shows it (by request, 2026-12-16): the cursor's
  // fraction of the window, and the sample it sits on.
  const cursorF = cursorMs != null ? (cursorMs - windowMs[0]) / span : null;
  const cursorI =
    cursorF != null && cursorF >= 0 && cursorF <= 1
      ? Math.min(tMs.length - 1, lowerBoundIndex(tMs, cursorMs as number))
      : -1;

  const figure = (v: number, lane: StackedLane) =>
    Number.isFinite(v)
      ? `${proNumber(v, locale, lane.decimals)} ${lane.unit}`
      : "—";

  if (lanes.length === 0)
    return (
      <p className="px-6 py-10 text-center text-sm text-muted-foreground">
        {words.empty}
      </p>
    );

  return (
    <div className="grid grid-cols-[112px_minmax(0,1fr)] pr-5 sm:grid-cols-[200px_minmax(0,1fr)] sm:pr-8 min-[100rem]:pr-10 min-[1500px]:@3xl:grid-cols-[200px_minmax(0,1fr)_220px]">
      {/* The names and the figures, one cell per lane. Each lane 285 px
          tall from `sm` until the rider sets its own (by request,
          2026-12-18: the height a dragged lane had read best at). */}
      <div>
        <div className="h-8" />
        {drawn.map(({ lane, min, max, mean }) => (
          <div
            key={lane.id}
            data-lane={lane.id}
            style={laneStyle(lane.id)}
            className="flex h-[150px] flex-col justify-center gap-3 overflow-hidden border-t border-border pl-5 sm:h-[285px] sm:pl-8 min-[100rem]:pl-10"
          >
            <div>
              <p className="flex items-center gap-2 text-base font-semibold">
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: lane.color }}
                />
                <span className="truncate">{lane.label}</span>
                {lane.noSignal && (
                  <ImuSignalWarning label={lane.label} compact />
                )}
              </p>
              <p className="truncate pl-4 text-sm text-muted-foreground">
                {lane.summary}
              </p>
            </div>
            {/* Only while the panel on the right, which says the same, is
                not there (by request, 2026-12-22): same condition. */}
            <dl className="hidden grid-cols-[auto_1fr] gap-x-3 gap-y-1 pl-4 text-sm tabular-nums sm:grid min-[1500px]:@3xl:hidden">
              <dt className="text-muted-foreground">{words.min}</dt>
              <dd>{figure(min, lane)}</dd>
              <dt className="text-muted-foreground">{words.max}</dt>
              <dd>{figure(max, lane)}</dd>
              <dt className="text-muted-foreground">{words.mean}</dt>
              <dd>{figure(mean, lane)}</dd>
            </dl>
          </div>
        ))}
        <div className="h-8 border-t border-border" />
      </div>

      {/* The plot: the sectors, the lanes, the clock; one cursor over all. */}
      <div ref={plotRef} className="relative min-w-0">
        <SectorStrip sectors={sectors} windowMs={windowMs} />
        <div
          ref={attachPlot}
          className="relative cursor-crosshair touch-pan-y select-none"
          {...plotHandlers}
        >
          {bands.map(([a, b], i) => {
            const l = ((Math.max(a, windowMs[0]) - windowMs[0]) / span) * 100;
            const r = ((Math.min(b, windowMs[1]) - windowMs[0]) / span) * 100;
            if (r <= 0 || l >= 100) return null;
            return (
              <span
                key={i}
                aria-hidden
                className="pointer-events-none absolute inset-y-0 bg-muted"
                style={{ left: `${l}%`, width: `${Math.max(0.1, r - l)}%` }}
              />
            );
          })}
          <SectorLines sectors={sectors} windowMs={windowMs} />
          {drawn.map(({ lane, path, area, min, max }) => (
            <div
              key={lane.id}
              style={laneStyle(lane.id)}
              className="relative h-[150px] border-t border-border py-3 sm:h-[285px]"
            >
              {laneResize && (
                <LaneHandle
                  label={laneResize.label}
                  onDraft={(h) =>
                    setLaneDraft(h == null ? null : { id: lane.id, h })
                  }
                  onDone={(h) => laneResize.onChange(lane.id, h)}
                  begin={laneResize.begin}
                  end={laneResize.end}
                />
              )}
              {showValues &&
                cursorI >= 0 &&
                Number.isFinite(lane.values[cursorI]) &&
                (() => {
                  const v = lane.values[cursorI];
                  const pad = (max - min) * 0.08 || 1;
                  const y = 1 - (v - (min - pad)) / (max - min + 2 * pad);
                  const flip = (cursorF as number) > 0.8;
                  return (
                    <span
                      aria-hidden
                      className="pointer-events-none absolute z-20 flex items-center gap-1.5 rounded-full bg-foreground py-0.5 pr-2.5 pl-2 text-[11px] font-semibold whitespace-nowrap text-background tabular-nums"
                      style={{
                        left: `calc(${(cursorF as number) * 100}% + ${flip ? -8 : 8}px)`,
                        // Inside the lane's padding, kept off its edges.
                        top: `calc(12px + (100% - 24px) * ${Math.min(0.92, Math.max(0.08, y))})`,
                        transform: `translateY(-50%)${flip ? " translateX(-100%)" : ""}`,
                      }}
                    >
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: lane.color }}
                      />
                      {figure(v, lane)}
                    </span>
                  );
                })()}
              <svg
                className="h-full w-full overflow-visible"
                viewBox={`0 0 ${Math.max(1, width)} 100`}
                preserveAspectRatio="none"
                aria-label={lane.label}
              >
                {area && <path d={area} fill={lane.color} fillOpacity={0.15} />}
                <path
                  d={path}
                  fill="none"
                  stroke={lane.color}
                  strokeWidth={1.25}
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          ))}
          <SelectionBand selection={selection} windowMs={windowMs} />
          <CursorLine
            cursorMs={cursorMs}
            windowMs={windowMs}
            pill
            locked={locked}
          />
        </div>
        <div className="border-t border-border">
          <TimeAxis windowMs={windowMs} />
        </div>
      </div>

      {/* The value at the cursor against the window's range, one cell per
          lane (by request, 2026-12-22), on a window from
          1500 px and a card with the room. */}
      <div className="relative hidden min-[1500px]:@3xl:block">
        <span
          aria-hidden
          className="absolute inset-y-0 left-5 w-px bg-border"
        />
        <div className="h-8" />
        {drawn.map(({ lane, min, max, mean }) => (
          <div
            key={lane.id}
            style={laneStyle(lane.id)}
            className="flex h-[285px] flex-col justify-center overflow-hidden border-t border-border pl-10"
          >
            <LaneReading
              lane={lane}
              value={cursorI >= 0 ? lane.values[cursorI] : NaN}
              min={min}
              max={max}
              mean={mean}
              words={words}
              figure={figure}
              short={(laneH(lane.id) ?? Infinity) < LANE_READING_H}
            />
          </div>
        ))}
        <div className="h-8 border-t border-border" />
      </div>
    </div>
  );
}

/** A lane shorter than this keeps only the value and its bar, px. */
const LANE_READING_H = 140;

/** One lane's value at the cursor: the figure, and where it sits between
 * the window's lowest and highest, the mean as a tick. */
function LaneReading({
  lane,
  value,
  min,
  max,
  mean,
  words,
  figure,
  short,
}: {
  lane: StackedLane;
  value: number;
  min: number;
  max: number;
  mean: number;
  words: { min: string; max: string; mean: string };
  figure: (v: number, lane: StackedLane) => string;
  short: boolean;
}) {
  const locale = useProLocale();
  const known = Number.isFinite(value);
  /** Where a value sits on the bar, %; a flat lane sits at its start. */
  const at = (v: number) =>
    max > min ? Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100)) : 0;
  return (
    <div className="tabular-nums">
      <p className="flex items-baseline gap-1.5 whitespace-nowrap">
        <span className="font-display text-3xl leading-none font-bold">
          {known ? proNumber(value, locale, lane.decimals) : "—"}
        </span>
        {known && (
          <span className="text-sm text-muted-foreground">{lane.unit}</span>
        )}
      </p>
      {!short && (
        <p className="mt-4 text-xs text-muted-foreground">
          {words.mean} {figure(mean, lane)}
        </p>
      )}
      <div
        aria-hidden
        className="relative my-3 h-1.5 rounded-full bg-foreground/[0.07]"
      >
        {known && (
          <span
            className="absolute inset-y-0 left-0 min-w-1.5 rounded-full"
            style={{ width: `${at(value)}%`, background: lane.color }}
          />
        )}
        {Number.isFinite(mean) && (
          <span
            className="absolute -inset-y-1.5 w-0.5 -translate-x-1/2 bg-foreground"
            style={{ left: `${at(mean)}%` }}
          />
        )}
      </div>
      {!short && (
        <p className="flex flex-wrap justify-between gap-x-2 text-xs text-muted-foreground">
          <span>
            {words.min} {figure(min, lane)}
          </span>
          <span>
            {words.max} {figure(max, lane)}
          </span>
        </p>
      )}
    </div>
  );
}

/** Lanes set by hand are no shorter and no taller than these, px. */
const LANE_MIN_H = 80;
const LANE_MAX_H = 480;

/** The bottom edge of one telemetry lane while the layout is edited: drag
 * to set its height, double-click for its own again. Above the layout's
 * editing veil (z 1200), which would otherwise take the pointer. */
function LaneHandle({
  label,
  onDraft,
  onDone,
  begin,
  end,
}: {
  label: string;
  onDraft: (h: number | null) => void;
  onDone: (h: number | null) => void;
  begin: () => void;
  end: () => void;
}) {
  return (
    <button
      type="button"
      draggable={false}
      aria-label={label}
      title={label}
      onPointerDown={(event) => {
        event.stopPropagation();
        const lane = event.currentTarget.parentElement;
        if (!lane) return;
        begin();
        const target = event.currentTarget;
        try {
          target.setPointerCapture(event.pointerId);
        } catch {
          // A pointer the browser no longer tracks: no capture.
        }
        const startY = event.clientY;
        const startH = lane.getBoundingClientRect().height;
        const clamp = (h: number) =>
          Math.round(Math.min(LANE_MAX_H, Math.max(LANE_MIN_H, h)));
        let last = clamp(startH);
        let moved = false;
        const onMove = (e: PointerEvent) => {
          moved = true;
          last = clamp(startH + e.clientY - startY);
          onDraft(last);
        };
        let done = false;
        const onUp = () => {
          if (done) return;
          done = true;
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          window.removeEventListener("blur", onUp);
          target.removeEventListener("lostpointercapture", onUp);
          end();
          onDraft(null);
          if (moved) onDone(last);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        window.addEventListener("blur", onUp);
        target.addEventListener("lostpointercapture", onUp);
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => {
        event.stopPropagation();
        onDone(null);
      }}
      className="absolute -bottom-3 left-1/2 z-[1300] flex h-6 w-20 -translate-x-1/2 cursor-ns-resize touch-none items-center justify-center"
    >
      <span
        aria-hidden
        className="h-1.5 w-full rounded-full bg-foreground/70 transition-colors hover:bg-foreground"
      />
    </button>
  );
}

/** How long a click waits to be sure it is not the first of a double
 * click, ms — about the shortest double-click interval systems default to. */
const DOUBLE_CLICK_MS = 250;

/** One event kind's lane. */
export interface DistributionLane {
  kind: string;
  label: string;
  /** "68 na run", "10 zonas · 36 s". */
  note: string;
  Icon: ComponentType<{ className?: string }>;
  /** The mark's fill: a class, so it can follow the theme. */
  markClass: string;
  /** Each event's span on the recording's clock; an instant has from = to. */
  spans: readonly { from: number; to: number; pick: () => void }[];
}

/** One lane per event kind, every event a mark at its time. */
export function EventDistribution({
  lanes,
  windowMs,
  sectors,
  cursorMs,
  onCursorChange,
  locked,
  zoom,
  onLockChange,
}: {
  lanes: readonly DistributionLane[];
  windowMs: [number, number];
  sectors: readonly TabSector[];
  cursorMs: number | null;
  onCursorChange: (ms: number) => void;
  locked: boolean;
  zoom?: PlotZoom;
  onLockChange?: (locked: boolean) => void;
}) {
  const {
    attach: attachPlot,
    handlers: plotHandlers,
    selection,
    toMs: plotMs,
    wasDrag,
  } = usePlotZoom(windowMs, zoom, onCursorChange, locked, onLockChange);
  const span = Math.max(1, windowMs[1] - windowMs[0]);
  const pickTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (pickTimer.current != null) window.clearTimeout(pickTimer.current);
    },
    [],
  );
  /** A click on a lane picks the event nearest to it, within 2% of the run. */
  const pickNear = (lane: DistributionLane, ms: number) => {
    let best: DistributionLane["spans"][number] | null = null;
    let bestD = span * 0.02;
    for (const s of lane.spans) {
      const d = ms < s.from ? s.from - ms : ms > s.to ? ms - s.to : 0;
      if (d <= bestD) {
        best = s;
        bestD = d;
      }
    }
    best?.pick();
  };
  return (
    <div className="grid grid-cols-[132px_minmax(0,1fr)] pr-5 sm:grid-cols-[200px_minmax(0,1fr)] sm:pr-8 min-[100rem]:pr-10">
      <div>
        <div className="h-8" />
        {lanes.map((lane) => (
          <div
            key={lane.kind}
            className="flex h-[88px] items-center gap-2.5 border-t border-border pl-5 sm:pl-8 min-[100rem]:pl-10"
          >
            <lane.Icon className="size-5 shrink-0" />
            <div className="min-w-0">
              <p className="truncate text-base leading-tight font-semibold">
                {lane.label}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {lane.note}
              </p>
            </div>
          </div>
        ))}
        <div className="h-8 border-t border-border" />
      </div>
      <div className="relative min-w-0">
        <SectorStrip sectors={sectors} windowMs={windowMs} />
        <div
          ref={attachPlot}
          className="relative cursor-pointer touch-pan-y select-none"
          {...plotHandlers}
        >
          <SectorLines sectors={sectors} windowMs={windowMs} />
          {lanes.map((lane) => (
            <div
              key={lane.kind}
              className="flex h-[88px] items-center border-t border-border"
            >
              <button
                type="button"
                aria-label={lane.label}
                onClick={(e) => {
                  if (wasDrag()) return;
                  // One click picks the event; two lock the cursor where
                  // they land (by request, 2026-12-16), so the pick waits
                  // out a double-click before it moves the cursor.
                  if (pickTimer.current != null)
                    window.clearTimeout(pickTimer.current);
                  pickTimer.current = null;
                  if (e.detail > 1) return;
                  const ms = plotMs(e.clientX);
                  pickTimer.current = window.setTimeout(() => {
                    pickTimer.current = null;
                    pickNear(lane, ms);
                  }, DOUBLE_CLICK_MS);
                }}
                onDoubleClick={() => {
                  if (pickTimer.current != null)
                    window.clearTimeout(pickTimer.current);
                  pickTimer.current = null;
                }}
                className="relative h-10 w-full cursor-pointer overflow-hidden rounded-[6px] bg-muted"
              >
                {lane.spans.map((s, i) => {
                  const l = ((s.from - windowMs[0]) / span) * 100;
                  const w = ((s.to - s.from) / span) * 100;
                  if (l > 100 || l + w < 0) return null;
                  // Under the needle (by request, 2026-12-16): the mark
                  // grows to the lane's height, deepens its colour and takes
                  // an outline in its own colour (the lane's text class),
                  // over the hatch, so
                  // the event the cursor reads stands out. An instant is
                  // 2px wide, so it counts within a hair of the window.
                  const reach = span * 0.004;
                  const under =
                    cursorMs != null &&
                    cursorMs >= s.from - reach &&
                    cursorMs <= s.to + reach;
                  return (
                    <span
                      key={i}
                      aria-hidden
                      className={cn(
                        "absolute rounded-[2px] transition-[top,bottom,filter,box-shadow] duration-150",
                        under
                          ? "inset-y-0 z-10 shadow-[inset_0_0_0_2px_currentColor] brightness-90 saturate-150"
                          : "inset-y-0.5",
                        // The overview's hatch, from the same zoom on.
                        span <= HATCH_MAX_SPAN_MS && "imu-mark-hatch",
                        lane.markClass,
                      )}
                      style={{
                        left: `${l}%`,
                        width: w > 0.25 ? `${w}%` : "2px",
                      }}
                    />
                  );
                })}
              </button>
            </div>
          ))}
          <SelectionBand selection={selection} windowMs={windowMs} />
          <CursorLine
            cursorMs={cursorMs}
            windowMs={windowMs}
            pill
            locked={locked}
          />
        </div>
        <div className="border-t border-border">
          <TimeAxis windowMs={windowMs} />
        </div>
      </div>
    </div>
  );
}

/** The run's totals per kind, at the foot of the events tab. */
export function EventTotals({
  items,
}: {
  items: readonly {
    key: string;
    label: string;
    value: string;
    dotClass: string;
  }[];
}) {
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-5 px-5 pt-1 pb-5 sm:grid-cols-3 sm:px-8 sm:pb-7 min-[100rem]:px-10 min-[100rem]:pb-9 lg:grid-cols-6">
      {items.map((item) => (
        <div key={item.key} className="min-w-0">
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <span
              aria-hidden
              className={cn("size-2 shrink-0 rounded-full", item.dotClass)}
            />
            <span className="truncate">{item.label}</span>
          </p>
          <p className="mt-1 font-display text-[28px] leading-tight font-semibold tabular-nums">
            {item.value}
          </p>
        </div>
      ))}
    </div>
  );
}

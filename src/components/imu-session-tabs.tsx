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
 * Both draw the whole recording (or its trim): they are where you look at
 * the run as a whole. Zooming stays on the overview's plot.
 */
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ComponentType } from "react";
import { cn } from "@/lib/utils";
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
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.round(entry.contentRect.width)),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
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
  return (
    <div className="relative h-8 overflow-hidden text-xs whitespace-nowrap">
      {sectors.map((s) => (
        <span
          key={s.key}
          className="absolute top-2 pl-1.5"
          style={{ left: `${((s.fromMs - windowMs[0]) / span) * 100}%` }}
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
      {sectors.slice(1).map((s) => (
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

/**
 * The cursor across every lane, with its time in a pill at the foot, and
 * the hover that moves it. A pinned cursor (the overview's double click)
 * stays where it is.
 */
function useCursor(
  windowMs: [number, number],
  onCursorChange: (ms: number) => void,
  locked: boolean,
) {
  const span = Math.max(1, windowMs[1] - windowMs[0]);
  const toMs = (el: HTMLElement, clientX: number) => {
    const rect = el.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return windowMs[0] + f * span;
  };
  return {
    toMs,
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (locked || e.pointerType === "touch") return;
      onCursorChange(toMs(e.currentTarget, e.clientX));
    },
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (locked) return;
      onCursorChange(toMs(e.currentTarget, e.clientX));
    },
  };
}

function CursorLine({
  cursorMs,
  windowMs,
  pill,
}: {
  cursorMs: number | null;
  windowMs: [number, number];
  pill?: boolean;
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
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-4 sm:px-6">
        {Icon && <Icon className="size-5 shrink-0" />}
        <h2 className="font-display text-xl font-semibold">{title}</h2>
        {legend}
        {controls && (
          <div className="ml-auto flex items-center gap-2">{controls}</div>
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
}) {
  const locale = useProLocale();
  const [plotRef, width] = useWidth<HTMLDivElement>();
  const cursor = useCursor(windowMs, onCursorChange, locked);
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
          return { lane, path: "", min, max, mean: NaN };
        const lo = new Float64Array(width).fill(Infinity);
        const hi = new Float64Array(width).fill(-Infinity);
        for (let i = i0; i <= i1; i++) {
          const v = lane.values[i];
          if (!Number.isFinite(v)) continue;
          const px = Math.min(
            width - 1,
            Math.max(0, Math.floor(((tMs[i] - windowMs[0]) / span) * width)),
          );
          if (v < lo[px]) lo[px] = v;
          if (v > hi[px]) hi[px] = v;
        }
        const pad = (max - min) * 0.08 || 1;
        const y = (v: number) =>
          100 - ((v - (min - pad)) / (max - min + 2 * pad)) * 100;
        let path = "";
        for (let px = 0; px < width; px++) {
          if (lo[px] === Infinity) continue;
          path += `${path ? "L" : "M"}${px} ${y(hi[px]).toFixed(2)}L${px} ${y(lo[px]).toFixed(2)}`;
        }
        return { lane, path, min, max, mean: sum / n };
      }),
    [lanes, i0, i1, width, tMs, windowMs, span],
  );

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
    <div className="grid grid-cols-[112px_minmax(0,1fr)] pr-5 sm:grid-cols-[200px_minmax(0,1fr)] sm:pr-6">
      {/* The names and the figures, one cell per lane. */}
      <div>
        <div className="h-8" />
        {drawn.map(({ lane, min, max, mean }) => (
          <div
            key={lane.id}
            className="flex h-[150px] flex-col justify-center gap-3 border-t border-border pl-5 sm:h-[180px] sm:pl-6"
          >
            <div>
              <p className="flex items-center gap-2 text-base font-semibold">
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: lane.color }}
                />
                <span className="truncate">{lane.label}</span>
              </p>
              <p className="truncate pl-4 text-sm text-muted-foreground">
                {lane.summary}
              </p>
            </div>
            <dl className="hidden grid-cols-[auto_1fr] gap-x-3 gap-y-1 pl-4 text-sm tabular-nums sm:grid">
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
          className="relative cursor-crosshair touch-pan-y"
          onPointerMove={cursor.onPointerMove}
          onPointerDown={cursor.onPointerDown}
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
          {drawn.map(({ lane, path }) => (
            <div
              key={lane.id}
              className="relative h-[150px] border-t border-border py-3 sm:h-[180px]"
            >
              <svg
                className="h-full w-full overflow-visible"
                viewBox={`0 0 ${Math.max(1, width)} 100`}
                preserveAspectRatio="none"
                aria-label={lane.label}
              >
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
          <CursorLine cursorMs={cursorMs} windowMs={windowMs} pill />
        </div>
        <div className="border-t border-border">
          <TimeAxis windowMs={windowMs} />
        </div>
      </div>
    </div>
  );
}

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
}: {
  lanes: readonly DistributionLane[];
  windowMs: [number, number];
  sectors: readonly TabSector[];
  cursorMs: number | null;
  onCursorChange: (ms: number) => void;
  locked: boolean;
}) {
  const cursor = useCursor(windowMs, onCursorChange, locked);
  const span = Math.max(1, windowMs[1] - windowMs[0]);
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
    <div className="grid grid-cols-[132px_minmax(0,1fr)] pr-5 sm:grid-cols-[200px_minmax(0,1fr)] sm:pr-6">
      <div>
        <div className="h-8" />
        {lanes.map((lane) => (
          <div
            key={lane.kind}
            className="flex h-14 items-center gap-2.5 border-t border-border pl-5 sm:pl-6"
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
          className="relative cursor-pointer touch-pan-y"
          onPointerMove={cursor.onPointerMove}
        >
          <SectorLines sectors={sectors} windowMs={windowMs} />
          {lanes.map((lane) => (
            <div
              key={lane.kind}
              className="flex h-14 items-center border-t border-border"
            >
              <button
                type="button"
                aria-label={lane.label}
                onClick={(e) =>
                  pickNear(lane, cursor.toMs(e.currentTarget, e.clientX))
                }
                className="relative h-6 w-full cursor-pointer overflow-hidden rounded-md bg-muted"
              >
                {lane.spans.map((s, i) => {
                  const l = ((s.from - windowMs[0]) / span) * 100;
                  const w = ((s.to - s.from) / span) * 100;
                  if (l > 100 || l + w < 0) return null;
                  return (
                    <span
                      key={i}
                      aria-hidden
                      className={cn(
                        "absolute inset-y-0.5 rounded-[2px]",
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
          <CursorLine cursorMs={cursorMs} windowMs={windowMs} pill />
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
    <div className="grid grid-cols-2 gap-x-6 gap-y-5 px-5 py-5 sm:grid-cols-3 sm:px-6 lg:grid-cols-6">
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

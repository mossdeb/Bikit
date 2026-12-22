"use client";

/**
 * The session's Sectores tab (2026-12-16, from the Figma redesign), in its
 * two shapes:
 *
 * - **PointSectors** — a start-to-finish track (a bicycle's run): this run's
 *   sectors against a reference the rider picks (the Perfect Run, the best
 *   run, the previous one, or any other), the map on the picked sector, and
 *   the sector's speed against the reference's.
 * - **LapSectors** — a circuit (a motorbike's laps): every lap's sectors in
 *   one table, the Perfect Lap made of their bests, how the laps went, and
 *   one cell's speed against the best lap's in the same sector.
 *
 * Every time comes from the track's own lines (sectorBoundaries), the same
 * the overview's sector band and the Perfect Run read.
 */
import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  TrendingUp,
  ChartLine,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Flag,
  GitCompareArrows,
  Table2,
  Timer,
  Trophy,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DARK_CARD_HAIRLINE } from "@/lib/card-styles";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  distanceAt,
  timeAtDistance,
  type SnapshotSession,
} from "@/lib/imu/snapshot";
import { formatDurationMillis, nearestSampleIndex } from "@/lib/imu/derive";
import { sectorLosses, type SectorRun } from "@/lib/imu/perfect-run";
import {
  PerfectRunView,
  type PerfectRunState,
  type RunLabel,
} from "@/components/imu-perfect-run";
import { useProDict, useProLocale } from "@/components/pro-locale";
import { proNumber } from "@/lib/i18n/pro";

type Words = ReturnType<typeof useProDict>["analysis"]["sectorsTab"];

/** A lap's colour, for the Perfect Lap's "which lap" dots. */
const LAP_COLOURS = [
  "#2563EB",
  "#16A34A",
  "#9333EA",
  "#EA580C",
  "#0891B2",
  "#DB2777",
  "#65A30D",
  "#D97706",
];

const card = (className?: string) =>
  cn("min-w-0 rounded-lg bg-card", DARK_CARD_HAIRLINE, className);

/* ------------------------------------------------------------------ */
/* Pieces shared by both shapes                                        */
/* ------------------------------------------------------------------ */

function Kpi({
  Icon,
  label,
  value,
  note,
  accent,
}: {
  Icon: LucideIcon;
  label: string;
  value: string;
  note?: ReactNode;
  accent?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col rounded-lg p-5 sm:px-8 sm:py-7 min-[100rem]:px-10 min-[100rem]:py-9",
        accent ? "bg-[#C8F500] text-[#101014]" : card(),
      )}
    >
      <p className="flex min-w-0 items-center gap-2 text-sm leading-5 font-medium sm:text-base sm:leading-5">
        <Icon className="size-4 shrink-0 sm:size-5" />
        <span className="truncate">{label}</span>
      </p>
      <p className="mt-3 font-display text-3xl leading-none font-semibold tabular-nums min-[100rem]:text-[32px]">
        {value}
      </p>
      {note != null && (
        <div
          className={cn(
            "mt-2 truncate text-sm",
            accent ? "text-[#101014]/70" : "text-muted-foreground",
          )}
        >
          {note}
        </div>
      )}
    </div>
  );
}

function Tile({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "loss";
}) {
  return (
    <div className="min-w-0 rounded-[16px] bg-muted p-4 sm:p-5">
      <p className="truncate text-sm text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-2 font-display text-2xl leading-[1.1] font-semibold whitespace-nowrap tabular-nums sm:text-[28px]",
          tone === "loss" && "text-[#E5484D]",
        )}
      >
        {value}
      </p>
    </div>
  );
}

function BestPill({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full bg-[#C8F500] px-2 py-0.5 text-xs font-semibold text-[#101014]">
      {children}
    </span>
  );
}

/** A sector's number in a square, black when it is the one picked. */
function SectorBadge({ n, on }: { n: string; on: boolean }) {
  return (
    <span
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-[12px] text-base font-medium",
        on ? "bg-foreground text-background" : "bg-muted",
      )}
    >
      {n}
    </span>
  );
}

/**
 * A stretch's speed sampled at even steps of ground, km/h — so two runs of
 * the same sector line up metre for metre, whatever their pace.
 */
export function speedAlong(
  prepared: SnapshotSession,
  fromMs: number,
  toMs: number,
  steps = 160,
): { lengthM: number; kmh: number[]; tMs: number[] } | null {
  const track = prepared.track;
  if (!track || track.tMs.length < 2) return null;
  const d0 = distanceAt(track, fromMs);
  const d1 = distanceAt(track, toMs);
  if (!(d1 > d0)) return null;
  const tImu = prepared.session.channels.tMs;
  const kmh: number[] = [];
  // Each step's instant on the recording's clock, for the needle to put
  // the map's mark on (2026-12-18).
  const tMs: number[] = [];
  for (let k = 0; k <= steps; k++) {
    const t = timeAtDistance(track, d0 + ((d1 - d0) * k) / steps);
    tMs.push(t);
    if (prepared.speedKmh) {
      kmh.push(prepared.speedKmh[nearestSampleIndex(tImu, t)]);
    } else {
      // The receiver's own pace around that instant.
      const a = timeAtDistance(
        track,
        Math.max(d0, d0 + ((d1 - d0) * (k - 1)) / steps),
      );
      const b = timeAtDistance(
        track,
        Math.min(d1, d0 + ((d1 - d0) * (k + 1)) / steps),
      );
      const dd =
        ((d1 - d0) * (Math.min(steps, k + 1) - Math.max(0, k - 1))) / steps;
      kmh.push(b > a ? (dd / ((b - a) / 1000)) * 3.6 : 0);
    }
  }
  return { lengthM: d1 - d0, kmh, tMs };
}

/** Where along the sector the run lost the most to the reference: the
 * quarter of the ground with the biggest average speed deficit. */
function worstZone(cur: number[], ref: number[]): [number, number] | null {
  const n = Math.min(cur.length, ref.length);
  const w = Math.max(2, Math.round(n / 4));
  let best = 0;
  let at = -1;
  for (let i = 0; i + w <= n; i++) {
    let s = 0;
    for (let k = i; k < i + w; k++) s += ref[k] - cur[k];
    if (s > best) {
      best = s;
      at = i;
    }
  }
  return at < 0 ? null : [at / (n - 1), (at + w - 1) / (n - 1)];
}

/** This run's speed through a sector against the reference's, over the
 * ground — this run in black, the reference in green, the worst quarter
 * shaded. */
function SpeedCompare({
  current,
  reference,
  words,
  currentLabel,
  referenceLabel,
  caption,
  onNeedle,
}: {
  /** Where the needle stands, 0–1 along the sector, or null when it goes:
   * the page puts the map's mark there (by request, 2026-12-18). */
  onNeedle?: (along: number | null) => void;
  current: { lengthM: number; kmh: number[] } | null;
  reference: { lengthM: number; kmh: number[] } | null;
  words: Words;
  currentLabel: string;
  referenceLabel: string;
  caption?: string;
}) {
  const locale = useProLocale();
  // The needle: where along the sector the pointer is, 0–1, or none.
  const [needle, setNeedle] = useState<number | null>(null);
  if (!current)
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        {words.noSpeed}
      </p>
    );
  const all = [...current.kmh, ...(reference?.kmh ?? [])].filter(
    Number.isFinite,
  );
  const top = Math.max(20, Math.ceil(Math.max(...all) / 20) * 20);
  const W = 1000;
  const H = 200;
  const path = (v: number[]) =>
    v
      .map(
        (s, i) =>
          `${i ? "L" : "M"}${((i / (v.length - 1)) * W).toFixed(1)} ${(H - (Math.max(0, s) / top) * H).toFixed(1)}`,
      )
      .join("");
  const zone = reference ? worstZone(current.kmh, reference.kmh) : null;
  const gridSteps = [0, 0.25, 0.5, 0.75, 1];
  // Each line's value under the needle, by its own nearest sample.
  const at = (v: number[], f: number) => v[Math.round(f * (v.length - 1))];
  const curAt = needle != null ? at(current.kmh, needle) : null;
  const refAt = needle != null && reference ? at(reference.kmh, needle) : null;
  const kmh = (v: number) => `${proNumber(v, locale, 1)} km/h`;
  const along = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-base font-semibold">{words.speedCompare}</h3>
        {caption && (
          <span className="text-sm text-muted-foreground">{caption}</span>
        )}
        <span className="ml-auto flex items-center gap-5 text-sm">
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 bg-foreground" />
            {currentLabel}
          </span>
          {reference && (
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <span className="h-0.5 w-4 bg-[#9BBF00]" />
              {referenceLabel}
            </span>
          )}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-[44px_minmax(0,1fr)] gap-2">
        <div className="relative h-[200px] text-xs text-muted-foreground tabular-nums sm:h-[240px]">
          {gridSteps.map((f) => (
            <span
              key={f}
              className="absolute right-0 -translate-y-1/2"
              style={{ top: `${(1 - f) * 100}%` }}
            >
              {Math.round(top * f)}
            </span>
          ))}
        </div>
        <div className="relative h-[200px] sm:h-[240px]">
          {gridSteps.map((f) => (
            <span
              key={f}
              className="absolute inset-x-0 border-t border-border"
              style={{ top: `${(1 - f) * 100}%` }}
            />
          ))}
          {zone && (
            <div
              className="absolute inset-y-0 bg-[#E5484D]/10"
              style={{
                left: `${zone[0] * 100}%`,
                width: `${(zone[1] - zone[0]) * 100}%`,
              }}
            >
              <span className="absolute top-1.5 left-2 text-xs font-semibold text-[#E5484D]">
                {words.worstZone}
              </span>
            </div>
          )}
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full overflow-visible"
            aria-hidden
          >
            {reference && (
              <path
                d={path(reference.kmh)}
                fill="none"
                stroke="#9BBF00"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            )}
            <path
              d={path(current.kmh)}
              fill="none"
              className="stroke-foreground"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {/* The needle (by request, 2026-12-18): a line under the pointer,
              a dot on each run and their speeds, the distance and the gap. */}
          {needle != null && curAt != null && (
            <>
              <span
                aria-hidden
                className="pointer-events-none absolute inset-y-0 w-px bg-foreground/60"
                style={{ left: `${needle * 100}%` }}
              />
              {refAt != null && Number.isFinite(refAt) && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-[#9BBF00]"
                  style={{
                    left: `${needle * 100}%`,
                    top: `${(1 - Math.max(0, refAt) / top) * 100}%`,
                  }}
                />
              )}
              {Number.isFinite(curAt) && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-foreground"
                  style={{
                    left: `${needle * 100}%`,
                    top: `${(1 - Math.max(0, curAt) / top) * 100}%`,
                  }}
                />
              )}
              <div
                className={cn(
                  "pointer-events-none absolute top-2 z-10 rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap text-popover-foreground tabular-nums shadow-md",
                  needle > 0.6 ? "-ml-2 -translate-x-full" : "ml-2",
                )}
                style={{ left: `${needle * 100}%` }}
              >
                <p className="font-semibold">
                  {proNumber(needle * current.lengthM, locale, 0)} m
                </p>
                <p className="mt-1 flex items-center gap-1.5">
                  <span className="h-0.5 w-3 bg-foreground" />
                  {kmh(curAt)}
                </p>
                {refAt != null && (
                  <>
                    <p className="flex items-center gap-1.5">
                      <span className="h-0.5 w-3 bg-[#9BBF00]" />
                      {kmh(refAt)}
                    </p>
                    <p
                      className={cn(
                        "mt-1 font-semibold",
                        curAt < refAt - 0.05 && "text-[#E5484D]",
                      )}
                    >
                      {curAt - refAt > 0 ? "+" : ""}
                      {kmh(curAt - refAt)}
                    </p>
                  </>
                )}
              </div>
            </>
          )}
          {/* The needle's target: the whole plot, mouse or finger. */}
          <div
            className="absolute inset-0 cursor-crosshair touch-none"
            onPointerMove={(e) => {
              setNeedle(along(e));
              onNeedle?.(along(e));
            }}
            onPointerDown={(e) => {
              setNeedle(along(e));
              onNeedle?.(along(e));
            }}
            onPointerLeave={() => {
              setNeedle(null);
              onNeedle?.(null);
            }}
          />
        </div>
        <div />
        <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
          <span>0 m</span>
          <span>{proNumber(current.lengthM / 2, locale, 0)} m</span>
          <span>{proNumber(current.lengthM, locale, 0)} m</span>
        </div>
      </div>
    </div>
  );
}

/** A round arrow button, outlined. */
function StepButton({
  Icon,
  label,
  disabled,
  onClick,
}: {
  Icon: LucideIcon;
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-9 cursor-pointer items-center justify-center rounded-full border border-border transition-colors hover:bg-muted disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent"
    >
      <Icon className="size-4" />
    </button>
  );
}

const seconds = (ms: number, locale: string, sign = false) =>
  `${sign && ms > 0 ? "+" : ""}${proNumber(ms / 1000, locale as never, 2)} s`;

/* ------------------------------------------------------------------ */
/* A start-to-finish track                                             */
/* ------------------------------------------------------------------ */

type RefChoice =
  | { kind: "perfect" }
  | { kind: "best" }
  | { kind: "previous" }
  | { kind: "run"; id: string };

export function PointSectors({
  bounds,
  prepared,
  perfect,
  currentId,
  renderMap,
  arrange,
  runsTable,
  picked,
  onPickedChange: setPicked,
}: {
  /** The sector on screen, held by the page: the overview's "where I lost
   * time" card opens the tab on one (2026-12-22). */
  picked: number;
  onPickedChange: (sector: number) => void;
  /** This run's crossings: the start, each split, the finish (whole
   * recording's clock). */
  bounds: number[];
  prepared: SnapshotSession;
  perfect: PerfectRunState | null;
  /** This run's id in the Perfect Run's pool. */
  currentId: string;
  renderMap: (
    fromMs: number,
    toMs: number,
    cursorMs?: number | null,
  ) => ReactNode;
  /** When given, the blocks are handed to it to place (the tab's editable
   * rows, 2026-12-16) instead of standing in this component's own column. */
  arrange?: (blocks: Record<string, ReactNode>) => ReactNode;
  /** Every run's time in each sector (the track dialog's Sectores table):
   * when given, a switch at the card's head shows it in place of the
   * comparison (by request, 2026-12-20). */
  runsTable?: ReactNode;
}) {
  const w = useProDict().analysis.sectorsTab;
  const [view, setView] = useState<"compare" | "runs">("compare");
  const compareView = view === "compare" || runsTable == null;
  const locale = useProLocale();
  const [choice, setChoice] = useState<RefChoice>({ kind: "perfect" });
  const [menuOpen, setMenuOpen] = useState(false);

  const n = bounds.length - 1;
  const sel = Math.min(picked, n - 1);
  const currentMs = bounds.slice(0, -1).map((from, i) => bounds[i + 1] - from);
  const totalMs = bounds[n] - bounds[0];
  const ready =
    perfect?.status === "ready" && perfect.result.sectors.length === n
      ? perfect
      : null;

  // The runs on offer, newest first, without this one.
  const others = useMemo(() => {
    if (!ready) return [];
    return ready.runs
      .filter((r) => r.id !== currentId)
      .sort((a, b) =>
        (ready.labels[b.id]?.createdAt ?? "").localeCompare(
          ready.labels[a.id]?.createdAt ?? "",
        ),
      );
  }, [ready, currentId]);
  const myCreated = ready?.labels[currentId]?.createdAt ?? null;
  const previous =
    myCreated != null
      ? (others.find(
          (r) => (ready?.labels[r.id]?.createdAt ?? "") < myCreated,
        ) ?? null)
      : null;

  /** The reference's time in each sector and the run each came from. */
  const reference = useMemo((): {
    label: string;
    sectorsMs: number[];
    runIds: string[];
    totalMs: number;
  } | null => {
    if (!ready) return null;
    const res = ready.result;
    const runRef = (r: SectorRun, label: string) => ({
      label,
      sectorsMs: r.sectorsMs,
      runIds: r.sectorsMs.map(() => r.id),
      totalMs: r.durationMs,
    });
    if (choice.kind === "perfect")
      return {
        label: w.perfectRun,
        sectorsMs: res.sectors.map((s) => s.bestMs),
        runIds: res.sectors.map((s) => s.bestRunId),
        totalMs: res.perfectMs,
      };
    if (choice.kind === "best") return runRef(res.bestActual, w.bestRun);
    if (choice.kind === "previous")
      return previous ? runRef(previous, w.previousRun) : null;
    const r = ready.runs.find((x) => x.id === choice.id);
    return r ? runRef(r, runName(ready.labels[r.id], locale)) : null;
  }, [ready, choice, previous, w, locale]);

  const deltas = reference
    ? currentMs.map((ms, i) => ms - reference.sectorsMs[i])
    : null;
  const maxLoss = deltas ? Math.max(1, ...deltas) : 1;

  // The picked sector's speed against the reference's.
  const curSpeed = useMemo(
    () => speedAlong(prepared, bounds[sel], bounds[sel + 1]),
    [prepared, bounds, sel],
  );

  // The speed chart's needle as an instant of this run, for the map.
  const [needleMs, setNeedleMs] = useState<number | null>(null);
  const onNeedle = (f: number | null) =>
    setNeedleMs(
      f == null || !curSpeed
        ? null
        : curSpeed.tMs[Math.round(f * (curSpeed.tMs.length - 1))],
    );
  const refRunId = reference?.runIds[sel] ?? null;
  const refSpeed = useMemo(() => {
    if (!ready || !refRunId) return null;
    const b = ready.bounds[refRunId];
    const p = ready.sessions[refRunId];
    return b && p ? speedAlong(p, b[sel], b[sel + 1]) : null;
  }, [ready, refRunId, sel]);
  const refRunName =
    ready && refRunId ? runName(ready.labels[refRunId], locale) : null;

  const distanceM = curSpeed?.lengthM ?? null;
  const loss = deltas ? deltas[sel] : null;

  const blocks: Record<string, ReactNode> = {
    kpis: (
      // Columns follow the panel's own width, not the window's: in a narrow
      // column of the editable layout the four cards stack.
      <div className="@container h-full">
        <div className="grid h-full auto-rows-fr grid-cols-1 gap-3 sm:gap-6 @sm:grid-cols-2 @3xl:grid-cols-4">
          <Kpi
            Icon={Timer}
            label={w.currentRun}
            value={formatDurationMillis(totalMs)}
          />
          <Kpi
            Icon={Flag}
            label={w.bestRun}
            value={
              ready
                ? formatDurationMillis(ready.result.bestActual.durationMs)
                : "—"
            }
            note={
              ready && ready.result.bestActual.id === currentId ? (
                <BestPill>{w.thisRun}</BestPill>
              ) : ready ? (
                w.thisRunOff(
                  seconds(
                    totalMs - ready.result.bestActual.durationMs,
                    locale,
                    true,
                  ),
                )
              ) : undefined
            }
          />
          <Kpi
            Icon={Trophy}
            label={w.perfectRun}
            value={ready ? formatDurationMillis(ready.result.perfectMs) : "—"}
            note={w.perfectNote}
          />
          <Kpi
            accent
            Icon={TrendingUp}
            label={w.potential}
            value={
              ready
                ? `↓ ${seconds(Math.max(0, totalMs - ready.result.perfectMs), locale)}`
                : "—"
            }
            note={w.potentialNote}
          />
        </div>
      </div>
    ),
    table: (
      <section
        data-sector-table
        className={card(
          "scroll-mt-24 p-5 sm:px-8 sm:py-7 min-[100rem]:px-10 min-[100rem]:py-9",
        )}
      >
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-display text-xl font-semibold">{w.byS}</h2>
          {runsTable != null && (
            // The track dialog's pill tabs, smaller.
            <Tabs
              value={view}
              onValueChange={(v) => setView(v as "compare" | "runs")}
              className="w-full shrink-0 gap-0 sm:ml-auto sm:w-auto"
            >
              <TabsList variant="pill" className="w-full border border-border">
                <TabsTrigger
                  value="compare"
                  className="flex-1 gap-2 px-4 py-2.5 text-sm"
                >
                  <GitCompareArrows aria-hidden className="size-4" />
                  {w.viewCompare}
                </TabsTrigger>
                <TabsTrigger
                  value="runs"
                  className="flex-1 gap-2 px-4 py-2.5 text-sm"
                >
                  <Table2 aria-hidden className="size-4" />
                  {w.viewRuns}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}
        </div>

        {compareView ? (
          <>
            {/* The sector picker. */}
            {/* Every pill the same width (by request, 2026-12-18). They had been
            as wide as the run took in each sector (the Figma, 2026-12-16),
            and a run that stopped in one blew it up; by the sectors' length
            in metres would be the better proportion, if it comes back. */}
            <div
              className="mt-5 grid gap-2 sm:mt-6"
              style={{
                gridTemplateColumns: `repeat(${currentMs.length}, minmax(44px, 1fr))`,
              }}
            >
              {currentMs.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setPicked(i)}
                  aria-pressed={i === sel}
                  className={cn(
                    "h-11 min-w-0 cursor-pointer rounded-[12px] px-3 text-left text-sm font-medium transition-colors sm:px-4 sm:text-base",
                    i === sel
                      ? "bg-foreground text-background"
                      : "bg-muted hover:bg-muted/70",
                  )}
                >
                  S{i + 1}
                </button>
              ))}
            </div>

            <div className="mt-5 overflow-x-auto sm:mt-6">
              <table className="w-full text-sm tabular-nums sm:text-base">
                <thead>
                  {/* Ink, medium, as the time cards' labels (by request, 2026-12-20). */}
                  <tr className="border-b border-border text-left text-sm font-medium text-foreground [&>th]:font-medium">
                    <th className="pb-3 pl-4 font-normal">{w.sector}</th>
                    <th className="pb-3 text-right font-normal">{w.current}</th>
                    <th className="pb-3 text-right font-normal">
                      {/* The column's title picks what it holds (by request, 2026-12-20):
      the "Comparar com" menu, moved here. */}
                      {ready ? (
                        <>
                          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
                            <PopoverTrigger
                              aria-label={w.compareWith}
                              className="ml-auto inline-flex h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card pr-2.5 pl-3 font-medium transition-colors hover:bg-muted"
                            >
                              <span className="truncate">
                                {reference?.label ?? w.perfectRun}
                              </span>
                              <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                            </PopoverTrigger>
                            <PopoverContent
                              align="end"
                              className="max-h-[var(--available-height)] w-[min(20rem,var(--available-width))] overflow-y-auto p-1.5"
                            >
                              {(
                                [
                                  {
                                    c: { kind: "perfect" },
                                    title: w.perfectRun,
                                    sub: w.perfectNote,
                                  },
                                  {
                                    c: { kind: "best" },
                                    title: w.bestRun,
                                    sub: formatDurationMillis(
                                      ready.result.bestActual.durationMs,
                                    ),
                                  },
                                  ...(previous
                                    ? [
                                        {
                                          c: { kind: "previous" },
                                          title: w.previousRun,
                                          sub: formatDurationMillis(
                                            previous.durationMs,
                                          ),
                                        },
                                      ]
                                    : []),
                                ] as {
                                  c: RefChoice;
                                  title: string;
                                  sub: string;
                                }[]
                              ).map((o) => (
                                <MenuRow
                                  key={o.c.kind}
                                  on={choice.kind === o.c.kind}
                                  title={o.title}
                                  sub={o.sub}
                                  onClick={() => {
                                    setChoice(o.c);
                                    setMenuOpen(false);
                                  }}
                                />
                              ))}
                              {others.length > 0 && (
                                <p className="px-2.5 pt-2.5 pb-1 text-xs font-medium text-muted-foreground">
                                  {w.otherRun}
                                </p>
                              )}
                              {others.map((r) => (
                                <MenuRow
                                  key={r.id}
                                  on={
                                    choice.kind === "run" && choice.id === r.id
                                  }
                                  title={runName(ready.labels[r.id], locale)}
                                  sub={formatDurationMillis(r.durationMs)}
                                  onClick={() => {
                                    setChoice({ kind: "run", id: r.id });
                                    setMenuOpen(false);
                                  }}
                                />
                              ))}
                            </PopoverContent>
                          </Popover>
                        </>
                      ) : (
                        w.perfectRun
                      )}
                    </th>
                    <th className="pb-3 text-right font-normal sm:w-[160px]">
                      {w.potentialCol} ↓
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {currentMs.map((ms, i) => {
                    const d = deltas?.[i] ?? null;
                    return (
                      <tr
                        key={i}
                        onClick={() => setPicked(i)}
                        className="cursor-pointer border-b border-border transition-colors hover:bg-muted/50"
                      >
                        <td className="relative py-3 pl-4 sm:py-5">
                          {/* The lime mark at the head of a best sector, as
                          the overview's sector list has (by request,
                          2026-12-20). */}
                          {d != null && d <= 0 && (
                            <span
                              aria-hidden
                              className="absolute inset-y-0 left-0 w-1 bg-[#C8F500]"
                            />
                          )}
                          <span className="flex items-center gap-4 font-medium">
                            <SectorBadge n={String(i + 1)} on={i === sel} />
                            <span className="hidden sm:inline">
                              {w.sectorN(i + 1)}
                            </span>
                          </span>
                        </td>
                        <td className="py-3 text-right font-medium sm:py-5">
                          {seconds(ms, locale)}
                        </td>
                        <td className="py-3 text-right font-medium sm:py-5">
                          {reference
                            ? seconds(reference.sectorsMs[i], locale)
                            : "—"}
                        </td>
                        <td className="py-3 text-right sm:py-5">
                          {d == null ? (
                            "—"
                          ) : d <= 0 ? (
                            <BestPill>{w.best}</BestPill>
                          ) : (
                            <div className="ml-auto flex w-[72px] flex-col items-end gap-1 sm:w-[140px]">
                              <span className="font-semibold text-[#E5484D]">
                                {seconds(d, locale)}
                              </span>
                              <span className="h-1.5 w-full rounded-full bg-muted">
                                <span
                                  className="block h-full rounded-full bg-[#E5484D]"
                                  style={{
                                    width: `${(d / maxLoss) * 100}%`,
                                  }}
                                />
                              </span>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="font-semibold">
                    <td className="pt-4">{w.total}</td>
                    <td className="pt-4 text-right">
                      {formatDurationMillis(totalMs)}
                    </td>
                    <td className="pt-4 text-right">
                      {reference
                        ? formatDurationMillis(reference.totalMs)
                        : "—"}
                    </td>
                    <td className="pt-4 text-right">
                      {/* The total to gain, as a lime pill — the same
                          number, in the same lime, as the "Potencial de
                          melhoria" card beside the table (by request,
                          2026-12-21). */}
                      {reference ? (
                        <span className="inline-flex items-center rounded-full bg-[#C8F500] px-2.5 py-0.5 text-sm text-[#101014]">
                          {seconds(
                            Math.max(0, totalMs - reference.totalMs),
                            locale,
                          )}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            {!ready && (
              <p className="mt-4 text-sm text-muted-foreground">
                {perfect?.status === "loading" ? w.loading : w.needsTwo}
              </p>
            )}
          </>
        ) : (
          <div className="mt-5 sm:mt-6">{runsTable}</div>
        )}
      </section>
    ),
    map: (
      <div className="h-[360px] lg:h-auto lg:min-h-[420px]">
        {renderMap(bounds[sel], bounds[sel + 1], needleMs)}
      </div>
    ),
    detail: (
      <section
        className={card(
          "p-5 sm:px-8 sm:py-7 min-[100rem]:px-10 min-[100rem]:py-9",
        )}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 sm:gap-x-6">
          <SectorBadge n={String(sel + 1)} on />
          <div className="min-w-0">
            <h2 className="font-display text-xl font-semibold">
              {w.sectorAnalysis(sel + 1)}
            </h2>
            <p className="text-sm text-muted-foreground tabular-nums">
              {distanceM != null && `${proNumber(distanceM, locale, 0)} m · `}
              {formatDurationMillis(bounds[sel] - bounds[0])} →{" "}
              {formatDurationMillis(bounds[sel + 1] - bounds[0])}
            </p>
          </div>
          {/* Step through the sectors from here (by request, 2026-12-18:
              in place of the link to the telemetry). */}
          <div className="ml-auto flex items-center gap-2">
            <StepButton
              Icon={ChevronLeft}
              label={w.prevSector}
              disabled={sel === 0}
              onClick={() => setPicked(sel - 1)}
            />
            <StepButton
              Icon={ChevronRight}
              label={w.nextSector}
              disabled={sel === n - 1}
              onClick={() => setPicked(sel + 1)}
            />
          </div>
        </div>
        <div className="mt-6 grid grid-cols-2 gap-3 sm:mt-8 sm:gap-4 lg:grid-cols-4">
          <Tile label={w.currentTime} value={seconds(currentMs[sel], locale)} />
          <Tile
            label={reference?.label ?? w.reference}
            value={reference ? seconds(reference.sectorsMs[sel], locale) : "—"}
          />
          <Tile
            label={w.toRecover}
            value={loss != null ? seconds(Math.max(0, loss), locale) : "—"}
            tone={loss != null && loss > 0 ? "loss" : undefined}
          />
          <Tile
            label={w.avgSpeed}
            value={
              distanceM != null
                ? `${proNumber((distanceM / (currentMs[sel] / 1000)) * 3.6, locale, 1)} km/h`
                : "—"
            }
          />
        </div>
        <div className="mt-6 sm:mt-8">
          <SpeedCompare
            onNeedle={onNeedle}
            current={curSpeed}
            reference={refSpeed}
            words={w}
            currentLabel={w.currentRun}
            referenceLabel={reference?.label ?? w.reference}
            caption={refRunName ? w.referenceFrom(refRunName) : undefined}
          />
        </div>
        {/* The "main chance" note under the chart came off (by request,
            2026-12-18). */}
      </section>
    ),
    // The Perfect Run's whole view, once only in the track dialog (by
    // request, 2026-12-18: the header's button to it became a note).
    perfect: (
      <section
        className={card(
          "p-5 sm:px-8 sm:py-7 min-[100rem]:px-10 min-[100rem]:py-9",
        )}
      >
        <h2 className="mb-5 flex items-center gap-2 font-display text-xl font-semibold">
          <Trophy className="size-5 shrink-0" />
          {w.perfectRun}
        </h2>
        {perfect ? (
          <PerfectRunView
            state={perfect}
            sessionId={currentId.split(":")[0]}
            locale={locale}
            upright
          />
        ) : null}
      </section>
    ),
  };
  if (arrange) return arrange(blocks);
  return (
    <div className="space-y-4 sm:space-y-6">
      {blocks.kpis}
      <div className="grid gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,429px)]">
        {blocks.table}
        {blocks.map}
      </div>
      {blocks.detail}
      {blocks.perfect}
    </div>
  );
}

/**
 * The overview's "where I lost time" (2026-12-22, from the Figma proposal):
 * this run against the Perfect Run, the sector that cost the most in big and
 * every sector's loss as a bar. The bars only read (by request, 2026-12-22):
 * the button at the foot opens the Sectores tab on the worst one.
 */
export function SectorLossCard({
  bounds,
  perfect,
  onOpen,
  className,
}: {
  bounds: number[];
  perfect: PerfectRunState;
  onOpen: (sector: number) => void;
  className?: string;
}) {
  const w = useProDict().analysis.sectorsTab;
  const locale = useProLocale();
  const losses =
    perfect.status === "ready" ? sectorLosses(bounds, perfect.result) : null;
  const worst = losses?.worst ?? null;
  const most = losses ? Math.max(1, ...losses.lossMs) : 1;
  return (
    <section
      className={cn(
        "flex-col p-5 sm:px-8 sm:py-7 min-[100rem]:px-10 min-[100rem]:py-9",
        className,
      )}
    >
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="font-display text-xl font-semibold">{w.whereLost}</h2>
        <span className="text-sm text-muted-foreground">{w.vsPerfect}</span>
      </div>
      {!losses ? (
        <p className="text-sm text-muted-foreground">
          {perfect.status === "loading" ? w.loading : w.needsTwo}
        </p>
      ) : (
        <>
          {worst != null ? (
            <div>
              <p className="text-sm text-muted-foreground">
                {w.sectorN(worst + 1)}
              </p>
              <p className="mt-1.5 font-display text-4xl leading-none font-semibold tabular-nums">
                {seconds(losses.lossMs[worst], locale)}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                {w.shareNote(Math.round(losses.worstShare * 100))}
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{w.nothingLost}</p>
          )}
          <ul className="-mx-2 mt-4">
            {losses.lossMs.map((ms, i) => (
              <li
                key={i}
                className="flex h-11 items-center gap-3 px-2 text-sm tabular-nums"
              >
                <span className="w-6 shrink-0 text-left font-medium">
                  S{i + 1}
                </span>
                <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-foreground/[0.06]">
                  <span
                    className={cn(
                      "block h-full rounded-full",
                      i === worst ? "bg-[#E5484D]" : "bg-muted-foreground",
                    )}
                    style={{ width: `${(ms / most) * 100}%` }}
                  />
                </span>
                <span
                  className={cn(
                    "w-14 shrink-0 text-right",
                    i === worst && "font-semibold text-[#E5484D]",
                  )}
                >
                  {seconds(ms, locale)}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-4 text-sm font-medium">
            <span className="tabular-nums">
              {w.total} {seconds(losses.totalMs, locale)}
            </span>
            {worst != null && (
              <button
                type="button"
                onClick={() => onOpen(worst)}
                className="ml-auto inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-border px-3.5 transition-colors hover:border-foreground hover:bg-foreground hover:text-background"
              >
                {w.openSector(worst + 1)}
                <ArrowUpRight
                  aria-hidden
                  className="size-4"
                  strokeWidth={2.2}
                />
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function MenuRow({
  on,
  title,
  sub,
  onClick,
}: {
  on: boolean;
  title: string;
  sub: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full cursor-pointer items-start gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-colors hover:bg-muted"
    >
      <Check
        className={cn(
          "mt-0.5 size-4 shrink-0",
          on ? "opacity-100" : "opacity-0",
        )}
      />
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">{title}</span>
        <span className="block truncate text-xs text-muted-foreground tabular-nums">
          {sub}
        </span>
      </span>
    </button>
  );
}

/** A run's name in the menu: its recording, and on a circuit its lap. */
function runName(label: RunLabel | undefined, locale: string): string {
  if (!label) return "—";
  const date = label.createdAt
    ? new Date(label.createdAt).toLocaleDateString(locale, {
        day: "numeric",
        month: "short",
      })
    : null;
  return [label.name, label.lap ? `V${label.lap}` : null, date]
    .filter(Boolean)
    .join(" · ");
}

/* ------------------------------------------------------------------ */
/* A circuit                                                           */
/* ------------------------------------------------------------------ */

export function LapSectors({
  laps,
  prepared,
  renderMap,
  perfect = null,
  sessionId,
  arrange,
}: {
  /** The track's Perfect Lap — every rider's laps on it, the best of each
   * sector combined — shown under the laps as on a bicycle's sectors (by
   * request, 2026-12-18). */
  perfect?: PerfectRunState | null;
  sessionId: string;
  /** Each lap's crossings (start, splits, finish), or null for a lap that
   * misses a line; whole recording's clock. */
  laps: (number[] | null)[];
  prepared: SnapshotSession;
  renderMap: (
    fromMs: number,
    toMs: number,
    cursorMs?: number | null,
  ) => ReactNode;
  /** When given, the blocks are handed to it to place (the tab's editable
   * rows, 2026-12-16) instead of standing in this component's own column. */
  arrange?: (blocks: Record<string, ReactNode>) => ReactNode;
}) {
  const w = useProDict().analysis.sectorsTab;
  const locale = useProLocale();

  const { rows, n, bestLapRow, bestOf, perfectMs, spreadMs } = useMemo(() => {
    const rows = laps.flatMap((b, k) =>
      b
        ? [
            {
              lap: k + 1,
              bounds: b,
              totalMs: b[b.length - 1] - b[0],
              sectorsMs: b.slice(0, -1).map((from, i) => b[i + 1] - from),
            },
          ]
        : [],
    );
    const n = rows[0]?.sectorsMs.length ?? 0;
    const bestLapRow = rows.reduce<(typeof rows)[number] | null>(
      (a, r) => (a == null || r.totalMs < a.totalMs ? r : a),
      null,
    );
    // The Perfect Lap: each sector's best, and the lap it came from.
    const bestOf = Array.from({ length: n }, (_, i) =>
      rows.reduce((a, r) => (r.sectorsMs[i] < a.sectorsMs[i] ? r : a), rows[0]),
    );
    const perfectMs = bestOf.reduce((s, r, i) => s + r.sectorsMs[i], 0);
    const mean =
      rows.reduce((s, r) => s + r.totalMs, 0) / Math.max(1, rows.length);
    const spreadMs = Math.sqrt(
      rows.reduce((s, r) => s + (r.totalMs - mean) ** 2, 0) /
        Math.max(1, rows.length),
    );
    return { rows, n, bestLapRow, bestOf, perfectMs, spreadMs };
  }, [laps]);

  const [pick, setPick] = useState<{ lap: number; sector: number } | null>(
    null,
  );
  // Until a cell is picked: where the best lap lost the most.
  const fallback = useMemo(() => {
    if (!bestLapRow || n === 0) return { lap: 1, sector: 0 };
    let at = 0;
    let most = -1;
    for (let i = 0; i < n; i++) {
      const lossMs = bestLapRow.sectorsMs[i] - bestOf[i].sectorsMs[i];
      if (lossMs > most) {
        most = lossMs;
        at = i;
      }
    }
    return { lap: bestLapRow.lap, sector: at };
  }, [bestLapRow, bestOf, n]);
  const sel = pick ?? fallback;
  const selRow = rows.find((r) => r.lap === sel.lap) ?? rows[0];
  const refRow = n > 0 ? bestOf[sel.sector] : null;
  // The picked cell as one count along every lap's sectors, for the arrows.
  const stepAt = Math.max(0, rows.indexOf(selRow)) * n + sel.sector;
  const stepTo = (k: number) => {
    const row = rows[Math.floor(k / n)];
    if (row) setPick({ lap: row.lap, sector: k % n });
  };

  const curSpeed = useMemo(
    () =>
      selRow
        ? speedAlong(
            prepared,
            selRow.bounds[sel.sector],
            selRow.bounds[sel.sector + 1],
          )
        : null,
    [prepared, selRow, sel.sector],
  );

  // The speed chart's needle as an instant of this run, for the map.
  const [needleMs, setNeedleMs] = useState<number | null>(null);
  const onNeedle = (f: number | null) =>
    setNeedleMs(
      f == null || !curSpeed
        ? null
        : curSpeed.tMs[Math.round(f * (curSpeed.tMs.length - 1))],
    );
  const refSpeed = useMemo(
    () =>
      refRow && refRow !== selRow
        ? speedAlong(
            prepared,
            refRow.bounds[sel.sector],
            refRow.bounds[sel.sector + 1],
          )
        : null,
    [prepared, refRow, selRow, sel.sector],
  );

  if (rows.length === 0 || !bestLapRow || !selRow)
    return (
      <p
        className={card("px-6 py-10 text-center text-sm text-muted-foreground")}
      >
        {w.noLaps}
      </p>
    );

  const lapColour = (lap: number) =>
    LAP_COLOURS[(lap - 1) % LAP_COLOURS.length];
  const combined = new Set(bestOf.map((r) => r.lap)).size;
  const diff =
    selRow.sectorsMs[sel.sector] - (refRow?.sectorsMs[sel.sector] ?? 0);

  // The laps' times over the laps, and where the Perfect Lap stands.
  const tMin = Math.min(perfectMs, ...rows.map((r) => r.totalMs));
  const tMax = Math.max(...rows.map((r) => r.totalMs));
  const pad = Math.max(500, (tMax - tMin) * 0.15);
  const yOf = (ms: number) =>
    100 - ((ms - (tMin - pad)) / (tMax - tMin + 2 * pad)) * 100;
  const xOf = (k: number) =>
    rows.length === 1 ? 50 : 6 + (k / (rows.length - 1)) * 88;

  const blocks: Record<string, ReactNode> = {
    kpis: (
      // Columns follow the panel's own width, not the window's: in a narrow
      // column of the editable layout the four cards stack.
      <div className="@container h-full">
        <div className="grid h-full auto-rows-fr grid-cols-1 gap-3 sm:gap-6 @sm:grid-cols-2 @3xl:grid-cols-4">
          <Kpi
            Icon={Timer}
            label={w.bestLap}
            value={formatDurationMillis(bestLapRow.totalMs)}
            note={w.lapN(bestLapRow.lap)}
          />
          <Kpi
            Icon={Trophy}
            label={w.perfectLap}
            value={formatDurationMillis(perfectMs)}
            note={w.lapsCombined(combined)}
          />
          <Kpi
            accent
            Icon={TrendingUp}
            label={w.potential}
            value={`↓ ${seconds(bestLapRow.totalMs - perfectMs, locale)}`}
            note={w.vsBestLap}
          />
          <Kpi
            Icon={ChartLine}
            label={w.consistency}
            value={seconds(spreadMs, locale)}
            note={w.spreadNote(rows.length)}
          />
        </div>
      </div>
    ),
    table: (
      <section
        className={card(
          "p-5 sm:px-8 sm:py-7 min-[100rem]:px-10 min-[100rem]:py-9",
        )}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Flag className="size-5 shrink-0" />
          <h2 className="font-display text-xl font-semibold">
            {w.lapsAndSectors}
          </h2>
          <span className="text-sm text-muted-foreground">
            {w.lapsSectorsCount(rows.length, n)}
          </span>
        </div>
        <div className="mt-5 overflow-x-auto sm:mt-6">
          <table className="w-full min-w-[600px] border-separate border-spacing-x-2 border-spacing-y-2 text-base sm:border-spacing-x-3 sm:border-spacing-y-4 tabular-nums">
            <thead>
              <tr className="text-sm text-muted-foreground">
                <th className="sticky left-0 z-10 w-px bg-card whitespace-nowrap py-1 text-left font-normal">
                  {w.lap}
                </th>
                {Array.from({ length: n }, (_, i) => (
                  <th key={i} className="py-1 font-normal">
                    S{i + 1}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const isBest = r === bestLapRow;
                return (
                  <tr key={r.lap}>
                    <td className="sticky left-0 z-10 w-px bg-card whitespace-nowrap pr-3">
                      <span className="flex items-center gap-3">
                        <span
                          className={cn(
                            "flex size-9 shrink-0 items-center justify-center rounded-[10px] text-base font-medium",
                            isBest
                              ? "bg-[#C8F500] text-[#101014]"
                              : "bg-foreground text-background",
                          )}
                        >
                          {r.lap}
                        </span>
                        <span>
                          <span className="block font-medium">
                            {formatDurationMillis(r.totalMs)}
                          </span>
                          <span className="block text-sm text-muted-foreground">
                            {isBest
                              ? w.bestLap
                              : `+${proNumber((r.totalMs - bestLapRow.totalMs) / 1000, locale, 3)} s`}
                          </span>
                        </span>
                      </span>
                    </td>
                    {r.sectorsMs.map((ms, i) => {
                      const best = bestOf[i] === r;
                      const on = sel.lap === r.lap && sel.sector === i;
                      return (
                        <td key={i} className="p-0">
                          <button
                            type="button"
                            onClick={() => setPick({ lap: r.lap, sector: i })}
                            aria-pressed={on}
                            className={cn(
                              "flex h-[76px] w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-[12px] transition-colors",
                              best
                                ? "bg-[#C8F500] text-[#101014]"
                                : isBest
                                  ? "bg-muted"
                                  : "hover:bg-muted/60",
                              on && "ring-2 ring-foreground ring-inset",
                            )}
                          >
                            <span className="font-medium">
                              {proNumber(ms / 1000, locale, 2)}
                            </span>
                            <span
                              className={cn(
                                "text-sm",
                                best
                                  ? "font-semibold"
                                  : "text-muted-foreground",
                              )}
                            >
                              {best
                                ? w.best
                                : `+${proNumber((ms - bestOf[i].sectorsMs[i]) / 1000, locale, 2)}`}
                            </span>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              <tr>
                <td className="sticky left-0 z-10 w-px bg-card whitespace-nowrap pr-3">
                  <span className="flex h-[76px] flex-col justify-center gap-1.5 rounded-[12px] bg-[#101014] px-4 text-white sm:w-[216px] dark:ring-1 dark:ring-white/15">
                    <span className="flex items-center gap-2 text-sm font-medium text-[#C8F500]">
                      <Trophy className="size-4 shrink-0" />
                      {w.perfectLap}
                    </span>
                    <span className="block font-semibold">
                      {formatDurationMillis(perfectMs)}
                    </span>
                  </span>
                </td>
                {bestOf.map((r, i) => (
                  <td key={i} className="p-0">
                    <span className="flex h-[76px] flex-col items-center justify-center gap-1 rounded-[12px] bg-muted">
                      <span className="font-medium">
                        {proNumber(r.sectorsMs[i] / 1000, locale, 2)}
                      </span>
                      <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                        <span
                          className="size-1.5 rounded-full"
                          style={{ background: lapColour(r.lap) }}
                        />
                        V{r.lap}
                      </span>
                    </span>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    ),
    map: (
      <div className="h-[360px] lg:h-auto lg:min-h-[420px]">
        {renderMap(
          selRow.bounds[sel.sector],
          selRow.bounds[sel.sector + 1],
          needleMs,
        )}
      </div>
    ),
    trend: (
      <section
        className={card(
          "p-5 sm:px-8 sm:py-7 min-[100rem]:px-10 min-[100rem]:py-9",
        )}
      >
        <h2 className="font-display text-xl font-semibold">{w.lapTrend}</h2>
        <div className="relative mt-6 h-[240px] sm:mt-8 sm:h-[280px]">
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full overflow-visible"
            aria-hidden
          >
            <line
              x1={0}
              x2={100}
              y1={yOf(perfectMs)}
              y2={yOf(perfectMs)}
              stroke="#9BBF00"
              // Solid, no longer dashed (by request, 2026-12-18).
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
            />
            <polyline
              points={rows
                .map((r, k) => `${xOf(k)},${yOf(r.totalMs)}`)
                .join(" ")}
              fill="none"
              className="stroke-foreground"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {rows.map((r, k) => (
            <span
              key={r.lap}
              className="absolute -translate-x-1/2 -translate-y-1/2"
              style={{ left: `${xOf(k)}%`, top: `${yOf(r.totalMs)}%` }}
            >
              <span
                className={cn(
                  // No outlines round the dots (by request, 2026-12-18).
                  "block size-2.5 rounded-full",
                  r === bestLapRow ? "bg-[#C8F500]" : "bg-foreground",
                )}
              />
              <span className="absolute bottom-4 left-1/2 -translate-x-1/2 text-sm font-semibold whitespace-nowrap tabular-nums">
                {formatDurationMillis(r.totalMs)}
              </span>
              <span className="absolute top-5 left-1/2 -translate-x-1/2 text-xs text-muted-foreground">
                V{r.lap}
              </span>
            </span>
          ))}
          <span
            className="absolute right-0 -translate-y-full pb-1 text-sm font-medium text-[#7A9400] dark:text-[#C8F500]"
            style={{ top: `${yOf(perfectMs)}%` }}
          >
            {w.perfectLap} · {formatDurationMillis(perfectMs)}
          </span>
        </div>
      </section>
    ),
    potential: (
      <section
        className={card(
          "p-5 sm:px-8 sm:py-7 min-[100rem]:px-10 min-[100rem]:py-9",
        )}
      >
        <h2 className="font-display text-xl font-semibold">{w.potential}</h2>
        <p className="text-sm text-muted-foreground">{w.bestLapVsPerfect}</p>
        <div className="mt-6 space-y-5 sm:mt-8">
          {Array.from({ length: n }, (_, i) => {
            const lossMs = bestLapRow.sectorsMs[i] - bestOf[i].sectorsMs[i];
            const most = Math.max(
              1,
              ...Array.from(
                { length: n },
                (_, j) => bestLapRow.sectorsMs[j] - bestOf[j].sectorsMs[j],
              ),
            );
            const top = lossMs === most && lossMs > 0;
            return (
              <div
                key={i}
                className="grid grid-cols-[28px_minmax(0,1fr)_64px] items-center gap-3 text-sm tabular-nums sm:grid-cols-[42px_minmax(0,1fr)_72px] sm:text-base"
              >
                <span className="font-medium">S{i + 1}</span>
                <span className="h-2.5 rounded-full bg-muted">
                  <span
                    className={cn(
                      "block h-full rounded-full",
                      top ? "bg-[#E5484D]" : "bg-[#A3A6AD]",
                    )}
                    style={{ width: `${(lossMs / most) * 100}%` }}
                  />
                </span>
                <span
                  className={cn(
                    "text-right",
                    top && "font-semibold text-[#E5484D]",
                  )}
                >
                  {seconds(lossMs, locale)}
                </span>
              </div>
            );
          })}
        </div>
      </section>
    ),
    detail: (
      <section
        className={card(
          "p-5 sm:px-8 sm:py-7 min-[100rem]:px-10 min-[100rem]:py-9",
        )}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 sm:gap-x-6">
          <SectorBadge n={`S${sel.sector + 1}`} on />
          <div className="min-w-0">
            <h2 className="font-display text-xl font-semibold">
              {w.cellTitle(sel.sector + 1, selRow.lap)}
            </h2>
            {refRow && refRow !== selRow && (
              <p className="text-sm text-muted-foreground">
                {w.comparedWithLap(refRow.lap)}
              </p>
            )}
          </div>
          {/* A step back and forward through the sectors (by request,
              2026-12-18), on into the next lap past a lap's last one; the
              link to the telemetry came off. */}
          <div className="ml-auto flex items-center gap-2">
            <StepButton
              Icon={ChevronLeft}
              label={w.prevSector}
              disabled={stepAt <= 0}
              onClick={() => stepTo(stepAt - 1)}
            />
            <StepButton
              Icon={ChevronRight}
              label={w.nextSector}
              disabled={stepAt >= rows.length * n - 1}
              onClick={() => stepTo(stepAt + 1)}
            />
          </div>
        </div>
        <div className="mt-6 grid grid-cols-1 gap-3 sm:mt-8 sm:grid-cols-3 sm:gap-4">
          <Tile
            label={w.selectedLap}
            value={seconds(selRow.sectorsMs[sel.sector], locale)}
          />
          <Tile
            label={w.bestSector}
            value={refRow ? seconds(refRow.sectorsMs[sel.sector], locale) : "—"}
          />
          <Tile
            label={w.difference}
            value={seconds(diff, locale, true)}
            tone={diff > 0 ? "loss" : undefined}
          />
        </div>
        <div className="mt-6 sm:mt-8">
          <SpeedCompare
            onNeedle={onNeedle}
            current={curSpeed}
            reference={refSpeed}
            words={w}
            currentLabel={w.lapN(selRow.lap)}
            referenceLabel={refRow ? w.lapN(refRow.lap) : w.reference}
          />
        </div>
      </section>
    ),
    perfect: perfect ? (
      <section
        className={card(
          "p-5 sm:px-8 sm:py-7 min-[100rem]:px-10 min-[100rem]:py-9",
        )}
      >
        <h2 className="mb-5 flex items-center gap-2 font-display text-xl font-semibold">
          <Trophy className="size-5 shrink-0" />
          {w.perfectLap}
        </h2>
        <PerfectRunView
          state={perfect}
          sessionId={sessionId}
          locale={locale}
          upright
        />
      </section>
    ) : null,
  };
  if (arrange) return arrange(blocks);
  return (
    <div className="space-y-4 sm:space-y-6">
      {blocks.kpis}
      <div className="grid gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,429px)]">
        {blocks.table}
        {blocks.map}
      </div>
      <div className="grid gap-4 sm:gap-6 lg:grid-cols-2">
        {blocks.trend}
        {blocks.potential}
      </div>
      {blocks.detail}
      {blocks.perfect}
    </div>
  );
}

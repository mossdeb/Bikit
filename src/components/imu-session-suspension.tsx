"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronRight,
  Gauge,
  Ruler,
  TriangleAlert,
  Waves,
  Zap,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useAdminUi } from "@/components/admin-ui";
import { BikeBalanceArt, SAG_LINE_COLOUR } from "@/components/bike-balance-art";
import {
  BIKE_ICON_FALLBACK,
  BIKE_TYPE_ICON,
  MotorbikeIcon,
} from "@/components/bike-type-icon";
import { Collapsible } from "@/components/collapsible";
import { AxisMark } from "@/components/imu-setup-dynamics";
import {
  BEHAVIOUR_ICONS,
  ImuSuspensionDocs,
} from "@/components/imu-suspension-docs";
import { useProDict, useProLocale } from "@/components/pro-locale";
import { createImuBikeSetup } from "@/lib/actions/imu-setups";
import { DARK_CARD_HAIRLINE } from "@/lib/card-styles";
import type { BikeType } from "@/lib/constants";
import type { Locale } from "@/lib/i18n";
import { proNumber, type ProDictionary } from "@/lib/i18n/pro";
import { formatSessionTime, SHOCK_ASSUMED_SCALE } from "@/lib/imu/derive";
import type { ImuSessionData } from "@/lib/imu/format";
import {
  circuitMode,
  damperSpring,
  sagPercent,
  type ImuDamperSetup,
  type ImuSetupValues,
} from "@/lib/imu/setup";
import {
  barelyMoves,
  BEHAVIOUR_ORDER,
  behaviourAdvice,
  bouncesBack,
  divesDeep,
  forecastOf,
  lacksSupport,
  MANY_BOTTOMS,
  MIN_BRAKINGS,
  NEAR_FULL_TRAVEL_PCT,
  largeReturnSlow,
  returnsLate,
  rideHeight,
  sagAfter,
  setupPlans,
  setupWithChange,
  usualDive,
  type BehaviourKey,
  type KnobChange,
  type AxisForecast,
  type SetupPlan,
  type SuspensionKnob,
} from "@/lib/imu/suspension-advice";
import { DYNAMICS_AXES, type DynamicsAxisKey } from "@/lib/imu/setup-dynamics";
import {
  analyseSuspension,
  type ZeroState,
  FAST_HITS_PER_S,
  HIGH_CHATTER_G,
  LOW_SPEED_MPS,
  SPEED_EDGES,
  strengthOf,
  type SuspensionAnalysis,
  type SuspensionSide,
} from "@/lib/imu/suspension-analysis";
import {
  BALANCE_TIE_PCT,
  suspensionBalance,
  type SuspensionBalance,
} from "@/lib/imu/suspension-balance";
import {
  SIDE_COLOR,
  SUSPENSION_SIDES as SIDES,
} from "@/lib/imu/suspension-sides";
import { cn } from "@/lib/utils";

/**
 * The session's Suspensão tab (2026-12-24, from the Figma design): what the
 * fork's or the shock's linear sensor says of the run. The figures come from
 * lib/imu/suspension-analysis, the suggestions from suspension-advice; this
 * file only draws them.
 *
 * The lime marks what deserves a look, never a series of its own but the
 * rebound's; the ink is everything else.
 */

type Dict = ProDictionary["suspension"];

/** What the analysis page lays out in its editable rows. */
export interface SuspensionCards {
  kpis: ReactNode;
  behaviour: ReactNode;
  details: ReactNode;
  zones: ReactNode;
  speeds: ReactNode;
  sequence: ReactNode;
  largest: ReactNode;
  frame: ReactNode;
  setup: ReactNode;
}

/** The session's setup, as the tab reads it. */
export interface SuspensionSetup {
  values: ImuSetupValues;
  /** "Setup D · V4", when it is one of the bike's. */
  label: string | null;
  /** Null without a bike: there is nowhere to save another setup. */
  bikeId: string | null;
  /** Which bike the balance's figure draws. */
  bikeType: BikeType | null;
  motorbike: boolean;
  /** The door to the setup's dialog. */
  open: ReactNode;
}

const pct = (n: number, locale: Locale) => `${proNumber(n, locale, 0)}%`;

/** "00:21,6": the page's clock with one decimal. */
function clock(ms: number, locale: Locale): string {
  const tenths = Math.max(0, Math.round(ms / 100));
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(Math.floor(tenths / 600))}:${two(Math.floor(tenths / 10) % 60)}${locale === "pt" ? "," : "."}${tenths % 10}`;
}

/** "88%", or "88% ou mais" when the sensor lost it past there. */
const usedText = (a: SuspensionAnalysis, t: Dict, locale: Locale) =>
  [pct(a.usedPct ?? 0, locale), a.beyond && t.beyond.orMore]
    .filter(Boolean)
    .join(" ");

/** A box's width in px, so a chart is drawn at its real size and its words
 * keep theirs. */
function useWidth(): [(el: HTMLElement | null) => void, number] {
  const [width, setWidth] = useState(0);
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.floor(entry.contentRect.width)),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Round steps up to at least `max`, four of them or so. */
function ticksTo(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / count;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const step =
    ([1, 2, 2.5, 3, 4, 5, 10].find((s) => s * mag >= rough - 1e-9) ?? 10) * mag;
  return Array.from(
    { length: Math.ceil(max / step - 1e-9) + 1 },
    (_, i) => i * step,
  );
}
const tickText = (v: number, locale: Locale) =>
  proNumber(Number(v.toFixed(3)), locale);

const CARD = cn(
  "flex min-w-0 flex-col rounded-lg bg-card px-5 py-5 sm:px-7 sm:py-6",
  DARK_CARD_HAIRLINE,
);
const WARN_PILL =
  "bg-[#fef0da] text-[#b45309] dark:bg-warning/15 dark:text-warning";
const AXIS = "fill-muted-foreground text-xs tabular-nums";

function CardHead({
  title,
  subtitle,
  trailing,
}: {
  title: string;
  subtitle: string;
  trailing?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h2 className="font-display text-xl leading-tight font-semibold">
          {title}
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>
      </div>
      {trailing}
    </div>
  );
}

function Pill({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full bg-muted px-3 py-1 text-[13px] font-medium",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** A setup row's mark: a gauge for the pressure, a ruler for the SAG, and
 * for the damper an arrow onto the ground line (compression) or off it
 * (rebound), with one head for the low-speed circuit and two for the high. */
function KnobIcon({ knob }: { knob: SuspensionKnob | "sag" }) {
  const cls = "size-[18px] shrink-0";
  if (knob === "pressurePsi")
    return <Gauge aria-hidden strokeWidth={1.75} className={cls} />;
  if (knob === "sag")
    return <Ruler aria-hidden strokeWidth={1.75} className={cls} />;
  const heads =
    knob === "compressionHigh" || knob === "reboundHigh" ? [0, 5] : [0];
  const down = knob.startsWith("compression");
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cls}
      aria-hidden
    >
      <path d="M4 21h16M12 3v14" />
      {heads.map((d) => (
        <path
          key={d}
          d={down ? `M7 ${12 - d}l5 5 5-5` : `M7 ${8 + d}l5-5 5 5`}
        />
      ))}
    </svg>
  );
}

/** "+2" in the lime (or quiet) pill beside the value it leads to. */
function Change({
  change,
  quiet = false,
  className,
}: {
  change: KnobChange;
  quiet?: boolean;
  className?: string;
}) {
  const t = useProDict().suspension;
  const locale = useProLocale();
  const delta = change.to - change.from;
  return (
    <span className="flex shrink-0 items-center gap-2">
      <span
        className={cn(
          "rounded-full px-2.5 py-0.5 text-[13px] font-semibold tabular-nums",
          quiet ? "bg-muted" : "bg-primary text-primary-foreground",
        )}
      >
        {delta > 0 ? "+" : "−"}
        {proNumber(Math.abs(delta), locale)}
      </span>
      <span className={cn("font-semibold tabular-nums", className)}>
        {t.value(change.knob, proNumber(change.to, locale))}
      </span>
    </span>
  );
}

/** A small set of choices on one line: the phone's way through what the
 * desktop shows side by side. */
function Picker<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("flex rounded-full bg-muted p-1", className)}
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={o.id === value}
          onClick={() => onChange(o.id)}
          className={cn(
            "h-9 min-w-0 flex-auto cursor-pointer truncate rounded-full px-2 text-[13px] font-medium transition-colors",
            o.id === value
              ? "bg-foreground text-background"
              : "text-muted-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---- The indicators ----

function Kpi({
  label,
  value,
  unit,
  note,
  badge,
  bar,
  hint,
  className,
}: {
  label: string;
  value: string;
  unit?: string;
  note: string;
  badge?: ReactNode;
  /** A share, %, drawn under the figure. */
  bar?: number;
  hint?: string;
  className?: string;
}) {
  return (
    <div
      title={hint}
      className={cn(
        "flex min-w-0 flex-col rounded-lg bg-card px-4 py-3.5 sm:px-6 sm:py-4",
        DARK_CARD_HAIRLINE,
        className,
      )}
    >
      <div className="flex min-h-6 items-center justify-between gap-2">
        <p className="min-w-0 text-sm font-medium text-muted-foreground">
          {label}
        </p>
        {badge}
      </div>
      <p className="mt-1 flex items-baseline gap-1.5 font-display leading-tight tabular-nums">
        <span className="text-3xl font-bold sm:text-[34px]">{value}</span>
        {unit && (
          <span className="text-base font-medium text-muted-foreground">
            {unit}
          </span>
        )}
      </p>
      {bar != null && <Bar share={bar} attention className="mt-1.5" />}
      <p className="mt-auto pt-2 text-sm text-muted-foreground">{note}</p>
    </div>
  );
}

function Bar({
  share,
  attention = false,
  warn = false,
  className,
}: {
  share: number;
  attention?: boolean;
  /** The warnings' orange, where the lime read as "fine" (the balance's end
   * to look at; by request, 2026-12-27). */
  warn?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "block h-2 overflow-hidden rounded-full bg-[#ececee] dark:bg-emphasis",
        className,
      )}
    >
      <span
        className={cn(
          "block h-full rounded-full",
          warn
            ? "bg-[#b45309] dark:bg-warning"
            : attention
              ? "bg-primary"
              : "bg-foreground",
        )}
        style={{ width: `${Math.min(100, Math.max(0, share))}%` }}
      />
    </span>
  );
}

/** The moments the sensor lost it (by request, 2026-12-26): each opens the
 * RAW tab there. */
function Beyond({
  a,
  onOpen,
  t,
  locale,
}: {
  a: SuspensionAnalysis;
  onOpen: (ms: number) => void;
  t: Dict;
  locale: Locale;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const w = t.beyond;
  if (!a.beyond) return null;
  return (
    <section
      className={cn(
        "mt-3 rounded-lg bg-card px-4 py-3.5 @min-[900px]:mt-6 sm:px-6 sm:py-4",
        DARK_CARD_HAIRLINE,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-72 items-start gap-3">
          <TriangleAlert
            aria-hidden
            className="mt-0.5 size-5 shrink-0 text-[#b45309] dark:text-warning"
          />
          <p className="text-[15px]">
            <span className="font-semibold">{w.title(a.beyond.length)}</span>{" "}
            <span className="text-muted-foreground">
              {w.text(a.side, proNumber(a.maxMm, locale, 0))}
            </span>
          </p>
        </div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md py-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          {open ? w.hide : w.show}
          <ChevronDown
            aria-hidden
            className={cn(
              "size-4 transition-transform motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        </button>
      </div>
      <Collapsible show={open}>
        <ul id={id} className="flex flex-wrap gap-2 px-0.5 pt-3 pb-0.5">
          {a.beyond.map(({ fromMs }) => (
            <li key={fromMs}>
              <button
                type="button"
                aria-label={w.open(clock(fromMs, locale))}
                onClick={() => onOpen(fromMs)}
                className="cursor-pointer rounded-full bg-muted px-3 py-1.5 text-sm font-medium tabular-nums transition-colors hover:bg-foreground hover:text-background"
              >
                {clock(fromMs, locale)}
              </button>
            </li>
          ))}
        </ul>
      </Collapsible>
    </section>
  );
}

function Kpis({
  a,
  damper,
  onOpen,
  t,
  locale,
}: {
  a: SuspensionAnalysis;
  damper: ImuDamperSetup | undefined;
  onOpen: (ms: number) => void;
  t: Dict;
  locale: Locale;
}) {
  const mm = (n: number, d = 0) => proNumber(n, locale, d);
  const sag = sagPercent(damper);
  const k = t.kpi;
  return (
    <div className="@container">
      {/* On the phone the reading comes first and these open the details. */}
      <h2 className="mb-3 font-display text-xl font-semibold lg:hidden">
        {t.details}
      </h2>
      <div className="grid grid-cols-2 gap-3 @min-[900px]:grid-cols-5 @min-[900px]:gap-6">
        <Kpi
          label={k.used}
          value={a.usedPct != null ? pct(a.usedPct, locale) : mm(a.maxMm)}
          unit={
            [a.usedPct == null && "mm", a.beyond && t.beyond.orMore]
              .filter(Boolean)
              .join(" ") || undefined
          }
          bar={a.usedPct ?? undefined}
          note={
            a.travelMm != null
              ? k.usedOf(mm(a.maxMm), mm(a.travelMm))
              : k.noTravel
          }
        />
        <Kpi
          label={k.common}
          hint={k.commonHint}
          value={mm(a.medianMm)}
          unit="mm"
          note={[
            a.travelMm != null &&
              (sag != null
                ? pct((a.medianMm * 100) / a.travelMm, locale)
                : k.commonPct(pct((a.medianMm * 100) / a.travelMm, locale))),
            sag != null && k.setupSag(pct(sag, locale)),
          ]
            .filter(Boolean)
            .join(" · ")}
        />
        <Kpi
          label={k.compression}
          value={mm(a.peakCompression.mps, 1)}
          unit="m/s"
          note={k.at(clock(a.peakCompression.atMs, locale))}
        />
        <Kpi
          label={k.rebound}
          value={mm(a.peakRebound.mps, 1)}
          unit="m/s"
          note={k.at(clock(a.peakRebound.atMs, locale))}
        />
        <Kpi
          className="max-lg:order-first @max-[899px]:col-span-2"
          label={k.calibration}
          value={mm(a.zero.infrared?.distanceMm ?? a.zero.correctionMm, 1)}
          unit="mm"
          badge={
            // Five narrow cards leave no room for the pill beside the label:
            // there it is a dot, and the note under the figure says the rest.
            <>
              <Pill
                className={cn(
                  "font-semibold @min-[900px]:@max-[1199px]:hidden",
                  UNSURE_ZERO.has(a.zero.state) && WARN_PILL,
                  a.zero.state === "invalid" &&
                    "bg-destructive/10 text-destructive",
                )}
              >
                {k.states[a.zero.state]}
              </Pill>
              <span
                role="img"
                aria-label={k.states[a.zero.state]}
                title={k.states[a.zero.state]}
                className={cn(
                  "hidden size-2.5 shrink-0 rounded-full bg-muted-foreground @min-[900px]:@max-[1199px]:block",
                  UNSURE_ZERO.has(a.zero.state) && "bg-amber-500",
                  a.zero.state === "invalid" && "bg-destructive",
                )}
              />
            </>
          }
          note={[
            !a.zero.infrared &&
              a.travelMm != null &&
              k.ofTravel(`${mm((a.zero.correctionMm * 100) / a.travelMm, 1)}%`),
            a.zero.infrared && a.zero.state === "estimated"
              ? k.zeroFrom(a.zero.infrared.flights)
              : a.zero.state === "corrected" && a.zero.flights
                ? k.zeroJumps(a.zero.flights)
                : k.zero[a.zero.state],
          ]
            .filter(Boolean)
            .join(" · ")}
        />
      </div>
      <Beyond a={a} onOpen={onOpen} t={t} locale={locale} />
    </div>
  );
}

/** The zeros to read with a grain of salt. */
const UNSURE_ZERO: ReadonlySet<ZeroState> = new Set(["corrected", "estimated"]);

// ---- "Como se comportou o garfo?" ----

function Reading({
  Icon,
  title,
  children,
  note,
  advice,
}: {
  Icon: ComponentType<{ className?: string }>;
  title: string;
  children: ReactNode;
  note: string;
  advice: ReactNode;
}) {
  return (
    <section className="flex w-full min-w-0 flex-col rounded-[16px] border border-border p-5">
      <div className="mb-3.5 flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-muted">
          <Icon className="size-5" />
        </span>
        <h3 className="min-w-0 text-[17px] leading-tight font-semibold">
          {title}
        </h3>
      </div>
      {children}
      <p className="mt-3 mb-4 text-sm text-muted-foreground">{note}</p>
      <div className="mt-auto">{advice}</div>
    </section>
  );
}

/** Cards side by side, with a bar under them that never hides: the system's
 * own fades away on a Mac and on phones, and the cards past the edge with it.
 * The keyboard scrolls the row itself, so the bar is only for the pointer. */
function CardRow({ label, children }: { label: string; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  /** Where on the thumb it was taken, px; null while it is not. */
  const held = useRef<number | null>(null);

  const place = useCallback(() => {
    const [r, b, h] = [row.current, track.current, thumb.current];
    if (!r || !b || !h) return;
    const fits = r.scrollWidth <= r.clientWidth + 1;
    b.style.visibility = fits ? "hidden" : "visible";
    h.style.width = `${(r.clientWidth * 100) / r.scrollWidth}%`;
    h.style.left = `${(r.scrollLeft * 100) / r.scrollWidth}%`;
  }, []);
  useEffect(() => {
    const r = row.current;
    if (!r) return;
    const seen = new ResizeObserver(place);
    seen.observe(r);
    place();
    return () => seen.disconnect();
  }, [place]);

  const drag = (e: PointerEvent) => {
    const [r, b] = [row.current, track.current];
    if (!r || !b || held.current == null) return;
    const box = b.getBoundingClientRect();
    r.scrollLeft =
      ((e.clientX - box.left - held.current) * r.scrollWidth) / box.width;
  };
  return (
    <>
      {/* The padding keeps the cards' borders and focus rings uncut. */}
      <div
        ref={row}
        role="region"
        aria-label={label}
        tabIndex={0}
        onScroll={place}
        className="scrollbar-none -mx-1 mt-4 flex gap-3 overflow-x-auto overscroll-x-contain rounded-[4px] p-1 outline-none focus-visible:ring-2 focus-visible:ring-ring @min-[820px]:gap-5"
      >
        {children}
      </div>
      <div
        ref={track}
        aria-hidden
        className="mt-2 flex h-5 cursor-pointer touch-none items-center"
        onPointerDown={(e) => {
          const box = thumb.current?.getBoundingClientRect();
          if (!box || e.button !== 0) return;
          const on = e.clientX >= box.left && e.clientX <= box.right;
          held.current = on ? e.clientX - box.left : box.width / 2;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag(e);
        }}
        onPointerMove={drag}
        onLostPointerCapture={() => {
          held.current = null;
        }}
      >
        <div className="relative h-1.5 w-full rounded-full bg-muted">
          <div
            ref={thumb}
            className="absolute inset-y-0 rounded-full bg-muted-foreground/60"
          />
        </div>
      </div>
    </>
  );
}

function BigCount({ value, unit }: { value: string; unit: string }) {
  return (
    <p className="flex items-baseline gap-2 font-display leading-tight tabular-nums">
      <span className="text-4xl font-bold">{value}</span>
      <span className="text-[15px] text-muted-foreground">{unit}</span>
    </p>
  );
}

function Behaviour({
  a,
  damper,
  t,
  locale,
}: {
  a: SuspensionAnalysis;
  damper: ImuDamperSetup | undefined;
  t: Dict;
  locale: Locale;
}) {
  const b = t.behaviour;
  const advice = behaviourAdvice(a, damper);
  const impacts = a.impacts.points.length;
  const still = barelyMoves(a);
  const share = impacts > 0 ? a.impacts.still / impacts : 0;
  const late = returnsLate(a);
  const slowLarge = largeReturnSlow(a);
  // A tenth of a second fills the bar, unless one takes longer.
  const slowest = Math.max(
    100,
    a.returns.small.ms ?? 0,
    a.returns.large.ms ?? 0,
  );
  const runs = a.sequences;
  // "2 de 3" alone, so the row holds one line (by request, 2026-12-25);
  // the Pancadas seguidas card says of what.
  const packing = runs ? b.bouncesOf(runs.packing, runs.count) : null;
  const bounce = bouncesBack(a);
  const lacking = lacksSupport(a, damper);
  const ride = rideHeight(a, damper);
  const near = a.usedPct != null && a.usedPct >= NEAR_FULL_TRAVEL_PCT;
  const bottoms = a.bottoms?.length ?? 0;
  const hardest = proNumber(
    Math.max(0, ...(a.bottoms ?? []).map((p) => p.mps)),
    locale,
    1,
  );
  const dive = usualDive(a);
  const deep = divesDeep(a);
  const fork = a.side === "fork";
  // A pattern found with no change to go with it has a reason of its own.
  const box = (key: BehaviourKey, found: boolean) => {
    const change = advice[key];
    return (
      <div className="rounded-[12px] bg-muted px-3.5 py-3">
        {change ? (
          <>
            <p className="text-xs font-semibold text-muted-foreground">
              {advice.first === key ? b.first : b.then}
            </p>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <p className="text-[15px] font-semibold">
                {/* The knob alone on a phone, where the verb takes a line. */}
                <span className="@min-[820px]:hidden">
                  {t.knobs[change.knob]}
                </span>
                <span className="@max-[819px]:hidden">
                  {t.turn(change.knob, change.to > change.from)}
                </span>
              </p>
              <Change change={change} />
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {found && a.zero.state === "invalid"
              ? b.nothingInvalid
              : found && !damper
                ? b.nothingSetup
                : b.nothing}
          </p>
        )}
      </div>
    );
  };
  const cards: Record<BehaviourKey, ReactNode> = {
    support: (
      <Reading
        Icon={BEHAVIOUR_ICONS.support}
        title={b.support}
        note={
          a.bottoms == null
            ? b.supportNoTravel
            : lacking === "bottoms"
              ? b.supportBottoms(a.side, hardest)
              : lacking === "low"
                ? b.supportLow(a.side)
                : a.beyond
                  ? t.beyond.support
                  : bottoms > 0
                    ? b.supportFew(hardest)
                    : near
                      ? b.supportNear
                      : ride.sagPct == null
                        ? b.supportNoSag
                        : b.supportFine(a.side)
        }
        advice={box("support", lacking != null)}
      >
        <BigCount
          // Touches it could not see are not zero touches.
          value={a.bottoms && !a.beyond ? proNumber(bottoms, locale) : "–"}
          unit={a.beyond ? t.beyond.touches : b.touches(bottoms)}
        />
        <p className="mt-1 mb-1 flex justify-between gap-3 text-sm font-medium">
          <span>{b.used}</span>
          <span className="font-semibold tabular-nums">
            {a.usedPct != null ? usedText(a, t, locale) : "–"}
          </span>
        </p>
        <Bar share={a.usedPct ?? 0} attention={bottoms >= MANY_BOTTOMS} />
        {ride.usualPct != null && (
          <p className="mt-3 flex flex-wrap justify-between gap-x-3 border-t border-border pt-2.5 text-sm font-medium">
            <span>{b.usual}</span>
            <span className="font-semibold tabular-nums">
              {b.usualSag(
                pct(ride.usualPct, locale),
                ride.sagPct != null ? pct(ride.sagPct, locale) : null,
              )}
            </span>
          </p>
        )}
      </Reading>
    ),
    impacts: (
      <Reading
        Icon={BEHAVIOUR_ICONS.impacts}
        title={b.impacts}
        note={
          still
            ? b.impactsStill(a.side, share)
            : impacts < 10
              ? b.impactsFew
              : b.impactsFine(a.side)
        }
        advice={box("impacts", still)}
      >
        <BigCount
          value={proNumber(a.impacts.still, locale)}
          unit={b.of(proNumber(impacts, locale))}
        />
        <p className="mt-1 mb-2.5 text-sm font-medium">
          {b.impactsLabel(proNumber(a.impacts.stillLimitMm, locale))}
        </p>
        <Bar share={share * 100} attention={still} />
      </Reading>
    ),
    vibrations: (
      <Reading
        Icon={BEHAVIOUR_ICONS.vibrations}
        title={b.vibrations}
        note={
          a.chatter.still > 0
            ? b.vibrationsStill
            : a.chatter.points.some((p) => p.chatterG >= HIGH_CHATTER_G)
              ? b.vibrationsFine(a.side)
              : b.vibrationsNone
        }
        advice={box("vibrations", a.chatter.still >= 3)}
      >
        <BigCount
          value={proNumber(a.chatter.still, locale)}
          unit={b.seconds(a.chatter.still)}
        />
        <p className="mt-1 text-sm font-medium">{b.vibrationsLabel(a.side)}</p>
      </Reading>
    ),
    recovery: (
      <Reading
        Icon={BEHAVIOUR_ICONS.recovery}
        title={b.recovery}
        note={
          late
            ? slowLarge
              ? b.recoveryLateLarge
              : b.recoveryLate
            : bounce
              ? b.recoveryBounces
              : a.returns.small.ms == null && a.returns.large.ms == null
                ? b.recoveryFew
                : b.recoveryFine
        }
        advice={box("recovery", late || bounce)}
      >
        <p className="mb-2 text-sm text-muted-foreground">{b.halfBack}</p>
        {(["small", "large"] as const).map((size) => {
          const { ms } = a.returns[size];
          return (
            <div key={size} className="mb-3">
              <p className="mb-1 flex justify-between gap-3 text-sm font-medium">
                <span>{b.hits[size]}</span>
                <span className="font-semibold tabular-nums">
                  {ms != null ? `${proNumber(ms, locale, 0)} ms` : "–"}
                </span>
              </p>
              <Bar
                share={((ms ?? 0) * 100) / slowest}
                attention={size === "large" && late && slowLarge}
              />
            </div>
          );
        })}
        {packing && (
          <p className="flex flex-wrap justify-between gap-x-3 border-t border-border pt-2.5 text-sm font-medium">
            <span>{t.sequence.packing}</span>
            <span className="font-semibold tabular-nums">{packing}</span>
          </p>
        )}
        {a.bounces.of > 0 && (
          <p className="mt-2 flex flex-wrap justify-between gap-x-3 text-sm font-medium">
            <span>{b.bounces}</span>
            <span className="font-semibold tabular-nums">
              {b.bouncesOf(a.bounces.count, a.bounces.of)}
            </span>
          </p>
        )}
      </Reading>
    ),
    braking: (
      <Reading
        Icon={BEHAVIOUR_ICONS.braking}
        title={b.braking}
        note={
          dive == null
            ? b.diveNone
            : a.dives.length < MIN_BRAKINGS
              ? b.diveFew(a.dives.length)
              : deep
                ? advice.vibrations
                  ? b.diveClash
                  : b.diveDeep(a.side)
                : b.diveFine(a.side)
        }
        advice={box("braking", deep)}
      >
        <BigCount
          value={
            dive != null
              ? `${dive < 0 ? "−" : ""}${proNumber(Math.abs(dive), locale, 0)}`
              : "–"
          }
          unit={b.diveUnit}
        />
        {dive != null && (
          <p className="mt-1 text-sm font-medium">
            {b.diveIn(
              a.dives.length,
              a.travelMm && dive > 0
                ? pct((dive * 100) / a.travelMm, locale)
                : null,
            )}
          </p>
        )}
      </Reading>
    ),
  };
  // In the order to act on: what to try first, what comes after, then the
  // cards with nothing to change. The advice ranks its changes in this same
  // order, so the first change is the one it puts first.
  const shown = BEHAVIOUR_ORDER.filter((key) => fork || key !== "braking");
  const order = [
    ...shown.filter((key) => advice[key]),
    ...shown.filter((key) => !advice[key]),
  ];
  return (
    <section className={cn(CARD, "@container")}>
      <CardHead
        title={b.title(a.side)}
        subtitle={advice.first ? b.byPriority : b.subtitle(a.side)}
        trailing={
          <div className="flex flex-wrap gap-2">
            <Pill
              className={cn(
                "font-semibold",
                UNSURE_ZERO.has(a.zero.state) && WARN_PILL,
                a.zero.state === "invalid" &&
                  "bg-destructive/10 text-destructive",
              )}
            >
              {b.calibration[a.zero.state]}
            </Pill>
            <Pill className="text-muted-foreground">{b.oneSession}</Pill>
          </div>
        }
      />
      <CardRow key={a.side} label={b.title(a.side)}>
        {order.map((key) => (
          <div
            key={key}
            className="flex w-[84%] shrink-0 @min-[560px]:w-[calc((100%-1.5rem)/2.2)] @min-[820px]:w-[calc((100%-3.75rem)/3.2)]"
          >
            {cards[key]}
          </div>
        ))}
      </CardRow>
    </section>
  );
}

// ---- Charts ----

/** A bar's outline: rounded at its data end only. */
function barPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** The horizontal rules and their labels. */
function Rules({
  ticks,
  y,
  left,
  right,
  text,
}: {
  ticks: number[];
  y: (v: number) => number;
  left: number;
  right: number;
  text: (v: number) => string;
}) {
  return ticks.map((v) => (
    <g key={v}>
      <line
        x1={left}
        x2={right}
        y1={y(v)}
        y2={y(v)}
        className="stroke-border"
      />
      <text x={left - 8} y={y(v) + 4} textAnchor="end" className={AXIS}>
        {text(v)}
      </text>
    </g>
  ));
}

const NEEDLE_PILL =
  "pointer-events-none absolute -translate-x-1/2 rounded-full bg-foreground px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-background tabular-nums";

/** Where the needle stands on a chart, px from its box's left: it follows
 * the pointer, and stays where a finger left it. The props go on the box. */
function useNeedle() {
  const [px, setPx] = useState<number | null>(null);
  const point = (e: PointerEvent<HTMLDivElement>) =>
    setPx(e.clientX - e.currentTarget.getBoundingClientRect().left);
  return {
    px,
    box: {
      className: "relative mt-4 cursor-crosshair touch-pan-y select-none",
      onPointerDown: point,
      onPointerMove: point,
      onPointerLeave: (e: PointerEvent<HTMLDivElement>) => {
        if (e.pointerType === "mouse") setPx(null);
      },
    },
  };
}

/** The needle's two readings, over and under the plot. */
function NeedlePills({
  x,
  width,
  over,
  under,
  room = 32,
}: {
  x: number;
  width: number;
  over: ReactNode;
  under: ReactNode;
  /** Half the upper pill, px: they stay inside the card at both ends. The
   * lower one never needs more than 48. */
  room?: number;
}) {
  const within = (half: number) => Math.min(width - half, Math.max(half, x));
  return (
    <>
      <span
        className={cn(NEEDLE_PILL, "-top-3.5")}
        style={{ left: within(room) }}
      >
        {over}
      </span>
      <span
        className={cn(NEEDLE_PILL, "bottom-0")}
        style={{ left: within(Math.min(room, 48)) }}
      >
        {under}
      </span>
    </>
  );
}

/** The needle on a bar chart: on the middle of the bar it reads, never
 * between two, since a class has one figure. Edged in the card's colour, so
 * it shows across a bar of its own ink. It starts under the plot's titles. */
function BarNeedle({
  x,
  top,
  bottom,
}: {
  x: number;
  top: number;
  bottom: number;
}) {
  return (
    <g className="pointer-events-none">
      <line
        x1={x}
        x2={x}
        y1={top}
        y2={bottom}
        strokeWidth={5}
        className="stroke-card"
      />
      <line
        x1={x}
        x2={x}
        y1={top}
        y2={bottom}
        strokeWidth={1.5}
        className="stroke-foreground"
      />
    </g>
  );
}
/** The bars the needle is not reading. */
const BAR_DIMMED = "opacity-40";

function Zones({
  a,
  sagMm,
  t,
  locale,
}: {
  a: SuspensionAnalysis;
  sagMm: number | null;
  t: Dict;
  locale: Locale;
}) {
  const [ref, width] = useWidth();
  const z = t.zones;
  const mm = (n: number, d = 0) => proNumber(n, locale, d);
  const height = width < 480 ? 240 : 310;
  const left = 40;
  const top = 34;
  const bottom = height - 24;
  const span = a.zones.length * a.binMm;
  // The travel ends the axis when it is known; the bins may run past it.
  const end = Math.max(a.travelMm ?? 0, span);
  const x = (v: number) => left + (v / end) * (width - left - 1);
  const most = Math.max(...a.zones);
  const ticks = ticksTo(most);
  const y = (v: number) =>
    bottom - (v / ticks[ticks.length - 1]) * (bottom - top);
  const mode = a.zones.indexOf(most);
  const every = end / (width < 480 ? 3 : width < 620 ? 6 : 9);
  const step = Math.max(a.binMm, Math.round(every / a.binMm) * a.binMm);
  const xTicks = Array.from(
    { length: Math.floor(end / step) + 1 },
    (_, i) => i * step,
  );
  const unused = a.travelMm != null ? a.travelMm - a.maxMm : 0;
  const near = a.usedPct != null && a.usedPct >= NEAR_FULL_TRAVEL_PCT;
  // The two marks' words part ways when they would touch.
  const close = sagMm != null && Math.abs(x(a.maxMm) - x(sagMm)) < 120;
  const needle = useNeedle();
  const at =
    needle.px == null || width === 0
      ? null
      : Math.min(
          a.zones.length - 1,
          Math.max(
            0,
            Math.floor(
              (((needle.px - left) / (width - left - 1)) * end) / a.binMm,
            ),
          ),
        );
  return (
    <section className={CARD}>
      <CardHead title={z.title} subtitle={z.subtitle} />
      <div ref={ref} {...needle.box}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={z.title}
            className="block overflow-visible"
          >
            {unused > 0 && (
              <rect
                x={x(a.maxMm)}
                y={top}
                width={x(a.travelMm!) - x(a.maxMm)}
                height={bottom - top}
                className="fill-muted"
              />
            )}
            <Rules
              ticks={ticks}
              y={y}
              left={left}
              right={width}
              text={(v) => `${tickText(v, locale)}%`}
            />
            {a.zones.map((share, i) => {
              const from = i * a.binMm;
              const x0 = x(from) + 1;
              const w = Math.max(1, x(from + a.binMm) - x(from) - 2);
              return (
                share > 0 && (
                  <path
                    key={from}
                    d={barPath(x0, y(share), w, bottom - y(share))}
                    className={cn(
                      i === mode ? "fill-primary" : "fill-foreground",
                      at != null && at !== i && BAR_DIMMED,
                    )}
                  />
                )
              );
            })}
            <text
              x={x((mode + 1) * a.binMm) + 5}
              y={y(most) + 11}
              className="fill-foreground text-sm font-semibold"
            >
              {pct(most, locale)}
            </text>
            {(
              [
                sagMm != null && [sagMm, z.sag(mm(sagMm, 1)), close],
                [a.maxMm, z.max(mm(a.maxMm)), false],
              ] as (false | [number, string, boolean])[]
            ).map(
              (mark) =>
                mark && (
                  <g key={mark[1]}>
                    <line
                      x1={x(mark[0])}
                      x2={x(mark[0])}
                      y1={top - 8}
                      y2={bottom}
                      strokeDasharray="4 4"
                      className="stroke-muted-foreground"
                    />
                    <text
                      x={Math.min(
                        width - 45,
                        Math.max(left + 40, x(mark[0])) + (mark[2] ? 6 : 0),
                      )}
                      y={top - 16}
                      textAnchor={mark[2] ? "end" : "middle"}
                      className="fill-foreground text-sm font-medium"
                    >
                      {mark[1]}
                    </text>
                  </g>
                ),
            )}
            {unused > 0 && x(a.travelMm!) - x(a.maxMm) > 110 && (
              <text
                x={(x(a.maxMm) + x(a.travelMm!)) / 2}
                y={(top + bottom) / 2}
                textAnchor="middle"
                className="fill-muted-foreground text-sm font-medium"
              >
                {a.beyond ? t.beyond.unread : z.left(mm(unused))}
              </text>
            )}
            {xTicks.map((v, i) => (
              <text
                key={v}
                x={x(v)}
                y={height - 6}
                textAnchor={i === xTicks.length - 1 ? "end" : "middle"}
                className={AXIS}
              >
                {mm(v)}
                {i === xTicks.length - 1 && " mm"}
              </text>
            ))}
            {at != null && (
              <BarNeedle
                x={x((at + 0.5) * a.binMm)}
                top={top - 8}
                bottom={bottom}
              />
            )}
          </svg>
        )}
        {at != null && (
          <NeedlePills
            x={x((at + 0.5) * a.binMm)}
            width={width}
            room={48}
            over={`${mm(a.zones[at], 1)}%`}
            under={`${mm(at * a.binMm)}–${mm((at + 1) * a.binMm)} mm`}
          />
        )}
      </div>
      {a.usedPct != null && (
        <p className="mt-3 text-sm font-semibold">
          {near ? z.nearBottom : a.beyond ? t.beyond.zones : z.notBottomed}
        </p>
      )}
    </section>
  );
}

function Speeds({
  a,
  t,
  locale,
}: {
  a: SuspensionAnalysis;
  t: Dict;
  locale: Locale;
}) {
  const [ref, width] = useWidth();
  const s = t.speeds;
  const narrow = width < 520;
  const height = narrow ? 260 : 310;
  const left = 40;
  const top = 34;
  const bottom = height - 24;
  const series = [
    {
      name: s.compression,
      values: a.compressionSpeeds,
      fill: "fill-foreground",
    },
    { name: s.rebound, values: a.reboundSpeeds, fill: "fill-primary" },
  ];
  const ticks = ticksTo(Math.max(1, ...series.flatMap((q) => q.values)));
  const y = (v: number) =>
    bottom - (v / ticks[ticks.length - 1]) * (bottom - top);
  const n = SPEED_EDGES.length;
  const col = (width - left) / n;
  const barW = Math.min(26, col * 0.32);
  const num = (v: number) => proNumber(v, locale);
  const label = (i: number) =>
    i === n - 1
      ? narrow
        ? `> ${num(SPEED_EDGES[i])}`
        : s.over(num(SPEED_EDGES[i]))
      : `${num(SPEED_EDGES[i])}–${num(SPEED_EDGES[i + 1])}`;
  const lowClasses = (SPEED_EDGES as readonly number[]).indexOf(LOW_SPEED_MPS);
  const lowShare = (values: number[]) =>
    values.slice(0, lowClasses).reduce((x, v) => x + v, 0);
  const [lowC, lowR] = series.map((q) => Math.round(lowShare(q.values)));
  const split = left + col * lowClasses;
  const needle = useNeedle();
  const at =
    needle.px == null || width === 0
      ? null
      : Math.min(n - 1, Math.max(0, Math.floor((needle.px - left) / col)));
  return (
    <section className={CARD}>
      <CardHead
        title={s.title}
        subtitle={s.subtitle}
        trailing={
          <div className="flex gap-5 pt-1 text-sm font-medium">
            {series.map((q, i) => (
              <span key={q.name} className="flex items-center gap-2">
                <span
                  aria-hidden
                  className={cn(
                    "size-2.5 rounded-[3px]",
                    i === 0 ? "bg-foreground" : "bg-primary",
                  )}
                />
                {q.name}
              </span>
            ))}
          </div>
        }
      />
      <div ref={ref} {...needle.box}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={s.title}
            className="block overflow-visible"
          >
            <rect
              x={split}
              y={top}
              width={width - split}
              height={bottom - top}
              className="fill-muted"
            />
            <Rules
              ticks={ticks}
              y={y}
              left={left}
              right={width}
              text={(v) => `${tickText(v, locale)}%`}
            />
            <line
              x1={split}
              x2={split}
              y1={top - 8}
              y2={bottom}
              strokeDasharray="4 4"
              className="stroke-muted-foreground"
            />
            {(
              [
                [
                  (left + split) / 2,
                  (narrow ? s.lowShort : s.low)(
                    pct(lowC, locale),
                    pct(lowR, locale),
                  ),
                ],
                [
                  (split + width) / 2,
                  (narrow ? s.highShort : s.high)(
                    pct(100 - lowC, locale),
                    pct(100 - lowR, locale),
                  ),
                ],
              ] as const
            ).map(([at, text]) => (
              <text
                key={text}
                x={at}
                y={top - 14}
                textAnchor="middle"
                className={cn(
                  "fill-foreground font-medium",
                  narrow ? "text-xs" : "text-sm",
                )}
              >
                {text}
              </text>
            ))}
            {SPEED_EDGES.map((edge, i) => {
              const middle = left + col * (i + 0.5);
              return (
                <g key={edge}>
                  {series.map((q, k) => {
                    const v = q.values[i];
                    const x0 = k === 0 ? middle - barW - 1 : middle + 1;
                    return (
                      <g key={q.name}>
                        {v > 0 && (
                          <path
                            d={barPath(x0, y(v), barW, bottom - y(v))}
                            className={cn(
                              q.fill,
                              at != null && at !== i && BAR_DIMMED,
                            )}
                          />
                        )}
                        <text
                          x={
                            k === 0
                              ? middle - Math.max(barW / 2, 12) - 1
                              : middle + Math.max(barW / 2, 12) + 1
                          }
                          y={y(v) - 6}
                          textAnchor="middle"
                          className="fill-foreground text-[11px] font-medium tabular-nums sm:text-xs"
                        >
                          {pct(v, locale)}
                        </text>
                      </g>
                    );
                  })}
                  <text
                    x={middle}
                    y={height - 6}
                    textAnchor="middle"
                    className={cn(AXIS, narrow && "text-[11px]")}
                  >
                    {label(i)}
                  </text>
                </g>
              );
            })}
            {at != null && (
              <BarNeedle
                x={left + col * (at + 0.5)}
                top={top - 8}
                bottom={bottom}
              />
            )}
          </svg>
        )}
        {at != null && (
          <NeedlePills
            x={left + col * (at + 0.5)}
            width={width}
            room={112}
            over={series
              .map((q) => `${q.name} ${proNumber(q.values[at], locale, 1)}%`)
              .join(" · ")}
            under={`${label(at)} m/s`}
          />
        )}
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{s.note(a.side)}</p>
    </section>
  );
}

function SequenceChart({
  shown,
  color,
  label,
  locale,
}: {
  shown: NonNullable<SuspensionAnalysis["shown"]>;
  color: string;
  label: string;
  locale: Locale;
}) {
  const [ref, width] = useWidth();
  const pointer = useNeedle();
  const height = width < 480 ? 250 : 300;
  const left = 36;
  const top = 22;
  const bottom = height - 26;
  const ticks = ticksTo(Math.max(...shown.line.map((p) => p.mm)), 3);
  const { fromMs, toMs } = shown;
  const x = (ms: number) =>
    left + ((ms - fromMs) / (toMs - fromMs)) * (width - left - 4);
  const y = (mm: number) =>
    bottom - (mm / ticks[ticks.length - 1]) * (bottom - top);
  const line = shown.line
    .map((p) => `${x(p.ms).toFixed(1)},${y(p.mm).toFixed(1)}`)
    .join("L");
  // Whole fifths of a second, so the labels do not repeat.
  const every = toMs - fromMs > 900 || width < 480 ? 200 : 100;
  const first = Math.ceil(fromMs / every) * every;
  const times = Array.from(
    { length: Math.floor((toMs - first) / every) + 1 },
    (_, i) => first + i * every,
  ).filter((ms) => x(ms) > left + 24 && x(ms) < width - 24);
  // The three deepest peaks carry a number, and every valley: the valleys
  // are what the card is about.
  const top3 = [...shown.peaks].sort((a, b) => b.mm - a.mm).slice(0, 3);
  const num = (v: number) => proNumber(v, locale, 0);
  const needleMs =
    pointer.px == null
      ? null
      : fromMs +
        Math.min(1, Math.max(0, (pointer.px - left) / (width - left - 4))) *
          (toMs - fromMs);
  const needle =
    needleMs == null
      ? null
      : shown.line.reduce((best, p) =>
          Math.abs(p.ms - needleMs) < Math.abs(best.ms - needleMs) ? p : best,
        );
  return (
    <div ref={ref} {...pointer.box}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={label}
          className="block overflow-visible"
        >
          <Rules
            ticks={ticks}
            y={y}
            left={left}
            right={width}
            text={(v) => tickText(v, locale)}
          />
          <path
            d={`M${line}L${x(toMs)},${bottom}L${x(fromMs)},${bottom}Z`}
            fill={color}
            fillOpacity={0.1}
          />
          <path
            d={`M${line}`}
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinejoin="round"
          />
          {[
            ...top3.map((p) => ({ ...p, peak: true })),
            ...shown.valleys.map((p) => ({ ...p, peak: false })),
          ].map((p) => (
            <g key={p.ms}>
              <circle
                cx={x(p.ms)}
                cy={y(p.mm)}
                r={4.5}
                fill={p.peak ? undefined : color}
                strokeWidth={2}
                className={cn("stroke-card", p.peak && "fill-foreground")}
              />
              <text
                x={x(p.ms)}
                y={
                  p.peak
                    ? y(p.mm) - 11
                    : // No room under a valley at the floor: beside it.
                      Math.min(y(p.mm) + 19, bottom - 4)
                }
                dx={!p.peak && y(p.mm) + 19 > bottom - 1 ? 14 : 0}
                textAnchor="middle"
                className="fill-foreground text-sm font-semibold tabular-nums"
              >
                {num(p.mm)}
              </text>
            </g>
          ))}
          {times.map((ms) => (
            <text
              key={ms}
              x={x(ms)}
              y={height - 6}
              textAnchor="middle"
              className={AXIS}
            >
              {clock(ms, locale)}
            </text>
          ))}
          {needle && (
            <g className="pointer-events-none">
              <line
                x1={x(needle.ms)}
                x2={x(needle.ms)}
                y1={8}
                y2={bottom}
                className="stroke-foreground"
              />
              <circle
                cx={x(needle.ms)}
                cy={y(needle.mm)}
                r={5}
                fill={color}
                strokeWidth={2}
                className="stroke-foreground"
              />
            </g>
          )}
        </svg>
      )}
      {width > 0 && needle && (
        // Over and under the plot, clear of the numbers on the line.
        <NeedlePills
          x={x(needle.ms)}
          width={width}
          over={`${num(needle.mm)} mm`}
          under={formatSessionTime(needle.ms, true)}
        />
      )}
    </div>
  );
}

function Sequence({
  a,
  t,
  locale,
}: {
  a: SuspensionAnalysis;
  t: Dict;
  locale: Locale;
}) {
  const s = t.sequence;
  const { shown, sequences } = a;
  const num = (v: number) => proNumber(v, locale, 0);
  if (!shown || !sequences)
    return (
      <section className={CARD}>
        <CardHead title={s.title} subtitle={s.empty} />
      </section>
    );
  const { climb } = shown;
  const tiles = [
    [s.recovery, pct(sequences.recoveryPct, locale), s.recoveryNote],
    [s.time, `${num(sequences.recoveryMs)} ms`, s.timeNote],
    [
      s.residual,
      `${num(sequences.residualMm)} mm`,
      a.travelMm != null
        ? s.residualNote(pct((sequences.residualMm * 100) / a.travelMm, locale))
        : s.residualNoteNoTravel,
    ],
    [s.packing, s.packingOf(sequences.packing, sequences.count), s.packingNote],
  ];
  const subtitle = s.subtitle(
    a.side,
    clock(shown.fromMs, locale),
    clock(shown.toMs, locale),
  );
  return (
    <section className={cn(CARD, "@container")}>
      <CardHead title={s.title} subtitle={subtitle} />
      <SequenceChart
        shown={shown}
        color={SIDE_COLOR[a.side]}
        label={subtitle}
        locale={locale}
      />
      <p className="mt-3 text-sm font-medium">
        {climb
          ? s.climb(
              num(climb.fromMm),
              num(climb.toMm),
              climb.endMm < climb.toMm - 3 ? num(climb.endMm) : null,
            )
          : s.flat}
      </p>
      <p className="mt-3.5 mb-2.5 text-sm font-semibold">
        {s.whole} · {s.counts(sequences.count, sequences.recoveries)}
      </p>
      <div className="grid grid-cols-2 gap-2 @min-[820px]:grid-cols-4 @min-[820px]:gap-3">
        {tiles.map(([label, value, note]) => (
          <div key={label} className="rounded-[12px] bg-muted px-3 py-2.5">
            <p className="text-[13px] text-muted-foreground">{label}</p>
            <p className="font-display text-xl leading-snug font-semibold tabular-nums">
              {value}
            </p>
            <p className="text-xs text-muted-foreground">{note}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function Largest({
  a,
  t,
  locale,
  onOpen,
}: {
  a: SuspensionAnalysis;
  t: Dict;
  locale: Locale;
  onOpen: (ms: number) => void;
}) {
  const scale = a.travelMm ?? a.maxMm;
  return (
    <section className={CARD}>
      <CardHead title={t.largest.title} subtitle={t.largest.subtitle} />
      <ul className="mt-4 flex flex-1 flex-col">
        {a.largest.map((row) => {
          const time = clock(row.atMs, locale);
          return (
            <li
              key={row.atMs}
              className="flex min-h-12 flex-1 border-t border-border"
            >
              <button
                type="button"
                aria-label={t.largest.open(time)}
                onClick={() => onOpen(row.atMs)}
                className="flex w-full cursor-pointer items-center gap-3 text-left tabular-nums transition-colors hover:bg-muted/60 sm:gap-4"
              >
                <span className="w-[64px] shrink-0 font-semibold">{time}</span>
                <Bar
                  share={(row.mm * 100) / scale}
                  className="min-w-8 flex-1"
                />
                <span className="w-[62px] shrink-0 text-right font-semibold">
                  {proNumber(row.mm, locale, 0)} mm
                </span>
                <span className="w-[56px] shrink-0 text-right text-sm text-muted-foreground">
                  {proNumber(row.mps, locale, 1)} m/s
                </span>
                <ChevronRight
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---- "Quadro e garfo" ----

interface ScatterPoint {
  atMs: number;
  x: number;
  y: number;
  attention?: boolean;
}

function Scatter({
  title,
  relation,
  xLabel,
  yLabel,
  points,
  from = 0,
  xMax,
  yMax,
  zone,
  notes = [],
  levels = [],
  note,
  locale,
}: {
  title: string;
  relation: string;
  xLabel: string;
  yLabel: string;
  points: ScatterPoint[];
  /** Where the horizontal axis starts. */
  from?: number;
  xMax?: number;
  yMax?: number;
  /** The lime ground of the cases worth a look, in the data's units; an
   * open edge runs to the plot's. */
  zone?: { x0?: number; x1?: number; y1?: number };
  /** Words inside the plot: at a corner. */
  notes?: { text: string; at: "tl" | "tr" | "bl" | "br" }[];
  /** A median across part of the plot. */
  levels?: { x0?: number; x1?: number; y: number; text: string }[];
  note: string;
  locale: Locale;
}) {
  const [ref, width] = useWidth();
  const height = 230;
  const left = 36;
  const top = 8;
  const bottom = height - 38;
  const yTicks = ticksTo(yMax ?? Math.max(...points.map((p) => p.y), 0));
  const xTicks = ticksTo(
    (xMax ?? Math.max(...points.map((p) => p.x), 0)) - from,
  ).map((v) => v + from);
  const xEnd = xTicks[xTicks.length - 1];
  const yEnd = yTicks[yTicks.length - 1];
  const right = width - 4;
  const x = (v: number) => left + ((v - from) / (xEnd - from)) * (right - left);
  const y = (v: number) => bottom - (v / yEnd) * (bottom - top);
  const num = (v: number) => proNumber(v, locale, 2);
  return (
    <div className="min-w-0">
      <h3 className="text-base leading-tight font-semibold">{title}</h3>
      <Pill className="mt-1.5 py-0.5 text-xs font-semibold">{relation}</Pill>
      <p className="mt-2.5 mb-1 text-xs text-muted-foreground">{yLabel}</p>
      <div ref={ref}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`${title}: ${note}`}
            className="block overflow-visible"
          >
            {zone && (
              <rect
                x={x(zone.x0 ?? from)}
                y={y(zone.y1 ?? yEnd)}
                width={Math.max(0, x(zone.x1 ?? xEnd) - x(zone.x0 ?? from))}
                height={bottom - y(zone.y1 ?? yEnd)}
                className="fill-primary/25 dark:fill-primary/12"
              />
            )}
            <Rules
              ticks={yTicks}
              y={y}
              left={left}
              right={right}
              text={(v) => tickText(v, locale)}
            />
            {points.map((p, i) => (
              <circle
                key={i}
                cx={x(p.x)}
                cy={y(p.y)}
                r={4}
                className={
                  p.attention
                    ? "fill-primary stroke-foreground dark:stroke-background"
                    : "fill-foreground/35"
                }
              >
                <title>{`${clock(p.atMs, locale)} · ${xLabel}: ${num(p.x)} · ${yLabel}: ${num(p.y)}`}</title>
              </circle>
            ))}
            {levels.map((l) => (
              <g key={l.text + l.y}>
                <line
                  x1={x(l.x0 ?? from)}
                  x2={x(l.x1 ?? xEnd)}
                  y1={y(l.y)}
                  y2={y(l.y)}
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  className="stroke-foreground"
                />
                <text
                  x={x(l.x1 ?? xEnd) - 4}
                  y={y(l.y) - 6}
                  textAnchor="end"
                  strokeWidth={3}
                  paintOrder="stroke"
                  className="fill-foreground stroke-card text-[13px] font-semibold"
                >
                  {l.text}
                </text>
              </g>
            ))}
            {notes.map((n) => (
              <text
                key={n.text}
                x={n.at.endsWith("l") ? left + 6 : right - 6}
                y={
                  n.at.startsWith("t")
                    ? top + 16
                    : zone?.y1 != null
                      ? Math.min(bottom - 6, y(zone.y1) - 5)
                      : bottom - 7
                }
                textAnchor={n.at.endsWith("l") ? "start" : "end"}
                strokeWidth={3}
                paintOrder="stroke"
                className="fill-foreground stroke-card text-xs font-semibold"
              >
                {n.text}
              </text>
            ))}
            {xTicks.map((v) => (
              <text
                key={v}
                x={x(v)}
                y={bottom + 15}
                textAnchor="middle"
                className={AXIS}
              >
                {tickText(v, locale)}
              </text>
            ))}
            <text
              x={(left + right) / 2}
              y={height - 4}
              textAnchor="middle"
              className="fill-muted-foreground text-xs"
            >
              {xLabel}
            </text>
          </svg>
        )}
      </div>
      <p className="mt-2.5 text-sm font-medium">{note}</p>
    </div>
  );
}

/** The top of a scale: the largest value, or the 97th percentile and a bit
 * when the largest stands far over it; never under `least`, which keeps the
 * lime zone in the picture. */
function scaleTop(values: number[], least: number): number {
  if (values.length === 0) return least;
  const sorted = [...values].sort((a, b) => a - b);
  const most = sorted[sorted.length - 1];
  const usual = sorted[Math.floor(0.97 * (sorted.length - 1))] * 1.15;
  return Math.max(least, most > usual * 1.4 ? usual : most);
}

type FrameChart = "impacts" | "chatter" | "harshness" | "recovery";

function Frame({
  a,
  t,
  locale,
}: {
  a: SuspensionAnalysis;
  t: Dict;
  locale: Locale;
}) {
  const [picked, setPicked] = useState<FrameChart>("impacts");
  const f = t.frame;
  const relation = (r: number | null) =>
    r == null
      ? f.noRelation
      : f.relation(strengthOf(r), proNumber(r, locale, 2).replace("-", "−"));
  const { impacts, chatter, harshness, rhythm } = a;
  // A second or two far over the rest would press the others into a corner:
  // the scale stops short of them, and the note says how many it left out.
  const chatterX = scaleTop(
    chatter.points.map((p) => p.chatterG),
    HIGH_CHATTER_G + 0.1,
  );
  const chatterY = scaleTop(
    chatter.points.map((p) => p.mps),
    chatter.motionLimitMps * 2,
  );
  const inScale = chatter.points.filter(
    (p) => p.chatterG <= chatterX && p.mps <= chatterY,
  );
  const charts: [FrameChart, ReactNode][] = [
    [
      "impacts",
      <Scatter
        key="impacts"
        title={f.impacts.title}
        relation={relation(impacts.r)}
        xLabel={f.impacts.x}
        yLabel={f.impacts.y}
        points={impacts.points.map((p) => ({
          atMs: p.atMs,
          x: p.g,
          y: p.mm,
          attention: p.mm < impacts.stillLimitMm,
        }))}
        zone={{ y1: impacts.stillLimitMm }}
        notes={[
          { text: f.impacts.moved(a.side), at: "tr" },
          { text: f.impacts.still(a.side), at: "br" },
        ]}
        note={f.impacts.note(
          a.side,
          impacts.still,
          impacts.points.length,
          proNumber(impacts.stillLimitMm, locale),
        )}
        locale={locale}
      />,
    ],
    [
      "chatter",
      <Scatter
        key="chatter"
        title={f.chatter.title(a.side)}
        relation={relation(chatter.r)}
        xLabel={f.chatter.x}
        yLabel={f.chatter.y}
        points={inScale.map((p) => ({
          atMs: p.atMs,
          x: p.chatterG,
          y: p.mps,
          attention:
            p.chatterG >= HIGH_CHATTER_G && p.mps < chatter.motionLimitMps,
        }))}
        zone={{ x0: HIGH_CHATTER_G, y1: chatter.motionLimitMps }}
        notes={[
          { text: f.chatter.moved(a.side), at: "tl" },
          { text: f.chatter.still, at: "br" },
        ]}
        xMax={chatterX}
        yMax={chatterY}
        note={
          f.chatter.note(a.side, chatter.still) +
          f.chatter.outside(chatter.points.length - inScale.length)
        }
        locale={locale}
      />,
    ],
    [
      "harshness",
      <Scatter
        key="harshness"
        title={f.harshness.title}
        relation={relation(harshness.r)}
        xLabel={f.harshness.x}
        yLabel={f.harshness.y}
        from={
          harshness.points.length
            ? Math.floor(Math.min(...harshness.points.map((p) => p.ratio)))
            : 0
        }
        points={harshness.points.map((p) => ({
          atMs: p.atMs,
          x: p.ratio,
          y: Math.max(0, p.mps),
        }))}
        notes={[
          { text: f.harshness.fast, at: "tr" },
          { text: f.harshness.slow, at: "br" },
        ]}
        note={
          harshness.r != null && strengthOf(harshness.r) !== "weak"
            ? f.harshness.clear(a.side)
            : f.harshness.weak(a.side)
        }
        locale={locale}
      />,
    ],
    [
      "recovery",
      <Scatter
        key="recovery"
        title={f.recovery.title}
        relation={relation(rhythm.r)}
        xLabel={f.recovery.x}
        yLabel={f.recovery.y}
        yMax={100}
        xMax={Math.max(8, ...rhythm.points.map((p) => p.perSecond))}
        points={rhythm.points.map((p) => ({
          atMs: p.atMs,
          x: p.perSecond,
          y: p.pct,
          attention: p.perSecond >= FAST_HITS_PER_S,
        }))}
        zone={{ x0: FAST_HITS_PER_S }}
        notes={[
          { text: f.recovery.slow, at: "bl" },
          { text: f.recovery.fast, at: "br" },
        ]}
        levels={[
          ...(rhythm.slowPct != null
            ? [
                {
                  x1: FAST_HITS_PER_S,
                  y: rhythm.slowPct,
                  text: pct(rhythm.slowPct, locale),
                },
              ]
            : []),
          ...(rhythm.fastPct != null
            ? [
                {
                  x0: FAST_HITS_PER_S,
                  y: rhythm.fastPct,
                  text: pct(rhythm.fastPct, locale),
                },
              ]
            : []),
        ]}
        note={
          rhythm.slowPct != null && rhythm.fastPct != null
            ? f.recovery.note(
                pct(rhythm.slowPct, locale),
                pct(rhythm.fastPct, locale),
              )
            : f.recovery.few
        }
        locale={locale}
      />,
    ],
  ];
  return (
    <section className={cn(CARD, "@container")}>
      <CardHead
        title={f.title(a.side)}
        subtitle={f.subtitle(a.side)}
        trailing={
          <span className="flex items-center gap-2 pt-1 text-sm font-medium">
            <span
              aria-hidden
              className="size-2.5 rounded-full border border-foreground bg-primary"
            />
            {f.attention}
          </span>
        }
      />
      <Picker
        label={f.pick}
        className="mt-4 @min-[640px]:hidden"
        options={charts.map(([id]) => ({ id, label: f.tabs[id] }))}
        value={picked}
        onChange={setPicked}
      />
      <div className="mt-5 grid gap-x-7 gap-y-8 @min-[640px]:grid-cols-2 @min-[1200px]:grid-cols-4">
        {charts.map(([id, chart]) => (
          <div
            key={id}
            className={cn("min-w-0", id !== picked && "@max-[639px]:hidden")}
          >
            {chart}
          </div>
        ))}
      </div>
      <p className="mt-5 text-[13px] text-muted-foreground">
        {f.foot(a.speedControlled)}
      </p>
    </section>
  );
}

// ---- "Setup e sugestões" ----

/** The knobs this damper really has, in the form's order. */
function knobsOf(damper: ImuDamperSetup): SuspensionKnob[] {
  return [
    ...(damperSpring(damper) === "air" ? (["pressurePsi"] as const) : []),
    ...(circuitMode(damper, "compression") === "simple"
      ? (["compression"] as const)
      : (["compressionLow", "compressionHigh"] as const)),
    ...(circuitMode(damper, "rebound") === "simple"
      ? (["rebound"] as const)
      : (["reboundLow", "reboundHigh"] as const)),
  ];
}

type SetupColumn = "comfortable" | "current" | "aggressive";

/** One axis of the comparison and the way the change should take it, under
 * the axis's own mark, which plays while the mouse is over the tile
 * (`axis-card`, globals.css). The marks have arrows of their own, so the way
 * is told beside its word, in the violet, up or down alike: neither is good
 * on its own. */
function ForecastTile({
  axis,
  name,
  way,
}: {
  axis: DynamicsAxisKey;
  name: string;
  way: AxisForecast;
}) {
  const t = useProDict().suspension.setup;
  const Icon =
    way === "more" ? ArrowUpRight : way === "less" ? ArrowDownRight : null;
  return (
    <li className="axis-card flex min-w-0 items-center gap-3 rounded-[12px] border border-border px-3 py-1.5 @min-[320px]/forecast:py-2.5">
      <span className="flex h-9 w-[34px] shrink-0 items-center justify-center">
        <AxisMark axisKey={axis} />
      </span>
      {/* On one line where two tiles would cut the names short. */}
      <span className="flex min-w-0 flex-1 items-center justify-between gap-2 @min-[320px]/forecast:block">
        <span className="block text-sm leading-tight font-semibold">
          {name}
        </span>
        <span className="flex items-center gap-1 text-[13px] text-muted-foreground">
          {Icon && <Icon aria-hidden className="size-4 text-chart-2" />}
          {t.forecastWay[way ?? "unknown"]}
        </span>
      </span>
    </li>
  );
}

/** A setup to try (redrawn 2026-12-24 from a supplied layout): the one
 * change to make first, large, what it should do to the comparison's four
 * axes, why, and the optional changes folded away. */
function PlanCard({
  a,
  plan,
  comfortable,
  damper,
  onPreview,
  t,
  locale,
}: {
  a: SuspensionAnalysis;
  plan: SetupPlan | null;
  comfortable: boolean;
  damper: ImuDamperSetup | undefined;
  /** Absent without a bike to save to. */
  onPreview?: (change: KnobChange) => void;
  t: Dict;
  locale: Locale;
}) {
  const s = t.setup;
  const { axes } = useProDict().compare;
  const Icon = comfortable ? Waves : Zap;
  const head = (
    <div className="flex items-center gap-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-muted">
        <Icon aria-hidden className="size-5" />
      </span>
      <div className="min-w-0">
        <h3 className="text-lg leading-tight font-semibold">
          {comfortable ? s.comfortable : s.aggressive}
        </h3>
        <p className="mt-0.5 text-sm leading-snug text-muted-foreground">
          {comfortable ? s.comfortableNote : s.aggressiveNote}
        </p>
      </div>
    </div>
  );
  const shell =
    "flex h-full min-w-0 flex-col rounded-[18px] border border-border p-4 @min-[1100px]:p-5";
  if (!plan)
    return (
      <section className={shell}>
        {head}
        <p className="mt-4 text-sm text-muted-foreground">{s.none}</p>
      </section>
    );
  const { first } = plan;
  const value = (knob: SuspensionKnob, n: number) =>
    t.value(knob, proNumber(n, locale));
  const pressure = first.knob === "pressurePsi";
  const sag = sagAfter(damper, first);
  // Not "only 88 %" of a travel the sensor could not follow to its end.
  const used =
    a.usedPct != null && (!a.beyond || pressure)
      ? usedText(a, t, locale)
      : null;
  // "90 psi" with the figure large and its unit small.
  const [figure, unit] = value(first.knob, first.to).split(" ");
  const note = sag
    ? s.sagBecomes(
        proNumber(sag.mm, locale, 1),
        sag.pct != null ? pct(sag.pct, locale) : null,
      )
    : !comfortable && !pressure && damper?.pressurePsi != null
      ? s.pressureStays(value("pressurePsi", damper.pressurePsi))
      : null;
  const forecast = forecastOf(first);
  return (
    <section className={shell}>
      {head}
      <div className="mt-4 rounded-[14px] bg-muted px-4 py-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <p className="text-[15px] font-semibold">{t.knobs[first.knob]}</p>
          <p className="text-[13px] text-muted-foreground">{s.first}</p>
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p className="flex items-center gap-2.5 font-display tabular-nums">
            <span className="text-xl font-semibold text-muted-foreground">
              {proNumber(first.from, locale)}
            </span>
            <ArrowRight
              aria-hidden
              className="size-[18px] text-muted-foreground"
            />
            <span className="flex items-baseline gap-1.5">
              <span className="text-4xl leading-tight font-bold">{figure}</span>
              <span className="text-[17px] font-semibold">{unit}</span>
            </span>
          </p>
          <span className="rounded-full bg-primary px-3 py-1 text-sm leading-tight font-semibold text-primary-foreground tabular-nums">
            {first.to > first.from ? "+" : "−"}
            {value(first.knob, Math.abs(first.to - first.from))}
          </span>
        </div>
        {note && (
          <p className="mt-1 text-[13px] text-muted-foreground">{note}</p>
        )}
      </div>
      <h4 className="mt-4 mb-2.5 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
        <ChartNoAxesColumn aria-hidden className="size-[18px]" />
        {s.forecast}
      </h4>
      <div className="@container/forecast">
        <ul className="grid gap-1.5 @min-[320px]/forecast:grid-cols-2 @min-[320px]/forecast:gap-2.5">
          {DYNAMICS_AXES.map(({ key }) => (
            <ForecastTile
              key={key}
              axis={key}
              name={axes[key].name}
              way={forecast[key]}
            />
          ))}
        </ul>
      </div>
      <p className="mt-4 mb-4 text-sm text-muted-foreground">
        <span className="font-semibold text-foreground">{s.why}</span>{" "}
        {comfortable
          ? s.whyComfortable(
              a.side,
              pressure && a.travelMm != null
                ? proNumber(a.travelMm - a.maxMm, locale, 0)
                : null,
            )
          : s.whyAggressive(used, pressure, lacksSupport(a, damper))}
      </p>
      <div className="mt-auto">
        {plan.optional.length > 0 && (
          <details className="group -mx-4 border-t border-border px-4 @min-[1100px]:-mx-5 @min-[1100px]:px-5">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-3.5 text-[15px] font-semibold [&::-webkit-details-marker]:hidden">
              {s.optional}
              <ChevronDown
                aria-hidden
                className="size-[18px] text-muted-foreground transition-transform group-open:rotate-180"
              />
            </summary>
            <p className="-mt-1.5 mb-2.5 text-[13px] text-muted-foreground">
              {s.optionalNote}
            </p>
            <ul className="pb-3">
              {plan.optional.map((o) => (
                <li
                  key={o.change.knob}
                  className="flex items-center justify-between gap-3 border-t border-border py-1.5"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">
                      {t.knobs[o.change.knob]}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {s.when[o.when]}
                    </span>
                  </span>
                  <Change change={o.change} quiet className="text-sm" />
                </li>
              ))}
            </ul>
          </details>
        )}
        {onPreview && (
          <button
            type="button"
            onClick={() => onPreview(first)}
            className="flex h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-[12px] bg-foreground px-4 text-[15px] font-semibold text-background transition-opacity hover:opacity-90"
          >
            {s.save}
            <ArrowRight aria-hidden className="size-[18px]" />
          </button>
        )}
      </div>
    </section>
  );
}

function SetupCard({
  a,
  setup,
  missing,
  t,
  locale,
}: {
  a: SuspensionAnalysis;
  setup: SuspensionSetup;
  /** The end the session did not record. */
  missing: SuspensionSide | null;
  t: Dict;
  locale: Locale;
}) {
  const s = t.setup;
  const damper = setup.values[a.side];
  const [column, setColumn] = useState<SetupColumn>("comfortable");
  const [saving, setSaving] = useState<{
    change: KnobChange;
    comfortable: boolean;
  } | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const plans = setupPlans(a, damper);
  const value = (knob: SuspensionKnob, n: number) =>
    t.value(knob, proNumber(n, locale));
  const sag = sagPercent(damper);
  const rows: [string, string, SuspensionKnob | "sag"][] = damper
    ? knobsOf(damper).flatMap((knob) => {
        const v = damper[knob];
        return v != null
          ? [[t.knobs[knob], value(knob, v), knob] as (typeof rows)[number]]
          : [];
      })
    : [];
  if (damper?.sagMm != null)
    rows.splice(damper.pressurePsi != null ? 1 : 0, 0, [
      s.sag,
      `${proNumber(damper.sagMm, locale)} mm${sag != null ? ` (${pct(sag, locale)})` : ""}`,
      "sag",
    ]);
  const ask = (comfortable: boolean) => (change: KnobChange) => {
    setSaving({ change, comfortable });
    setResult(null);
    setOpen(true);
  };
  async function save() {
    if (!saving || !setup.bikeId || busy) return;
    setBusy(true);
    setResult(null);
    try {
      const saved = await createImuBikeSetup({
        bikeId: setup.bikeId,
        values: setupWithChange(setup.values, a.side, saving.change),
        name: s.name(a.side, saving.comfortable),
      });
      if (saved.status === "ok") {
        setResult({ ok: true, text: s.saved });
        setOpen(false);
      } else setResult({ ok: false, text: saved.message });
    } catch {
      setResult({ ok: false, text: s.failed });
    }
    setBusy(false);
  }
  const plan = (comfortable: boolean) => (
    <PlanCard
      a={a}
      plan={comfortable ? plans.comfortable : plans.aggressive}
      comfortable={comfortable}
      damper={damper}
      onPreview={setup.bikeId ? ask(comfortable) : undefined}
      t={t}
      locale={locale}
    />
  );
  const columns: [SetupColumn, ReactNode][] = [
    ["comfortable", plan(true)],
    [
      "current",
      <section
        key="current"
        className="flex h-full min-w-0 flex-col rounded-[18px] bg-muted p-4 sm:p-6"
      >
        <h3 className="text-lg leading-tight font-semibold">{s.current}</h3>
        {setup.label && (
          <p className="mt-0.5 text-sm text-muted-foreground">{setup.label}</p>
        )}
        <dl className="mt-4">
          {rows.map(([label, v, knob]) => (
            <div
              key={label}
              className="flex items-center justify-between gap-3 border-t border-border py-2"
            >
              <dt className="flex min-w-0 items-center gap-2.5 text-sm text-muted-foreground">
                <KnobIcon knob={knob} />
                {label}
              </dt>
              <dd className="shrink-0 whitespace-nowrap text-[15px] font-semibold tabular-nums">
                {v}
              </dd>
            </div>
          ))}
        </dl>
        {a.usedPct != null && (
          <>
            <p className="mt-2 text-sm font-semibold">{s.seen}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {a.beyond
                ? t.beyond.seen(usedText(a, t, locale))
                : s.seenUsed(
                    pct(a.usedPct, locale),
                    a.usedPct >= NEAR_FULL_TRAVEL_PCT,
                  )}
              {a.sequences &&
                s.seenPacking(a.sequences.packing, a.sequences.count)}
            </p>
          </>
        )}
      </section>,
    ],
    ["aggressive", plan(false)],
  ];
  const invalid = a.zero.state === "invalid";
  return (
    <section className={cn(CARD, "@container")}>
      <CardHead
        title={s.title}
        subtitle={s.subtitle(a.side, missing)}
        trailing={
          <div className="flex flex-wrap items-center gap-3">
            {!invalid && rows.length > 0 && (
              <Pill className={WARN_PILL}>
                {s.confidence}
                {UNSURE_ZERO.has(a.zero.state) && ` · ${s.zero}`}
              </Pill>
            )}
            <div>{setup.open}</div>
          </div>
        }
      />
      {invalid || rows.length === 0 ? (
        <p className="mt-5 rounded-[14px] bg-muted px-4 py-3.5 text-sm">
          {invalid ? s.invalid : s.empty}
        </p>
      ) : (
        <>
          <Picker
            label={s.pick}
            className="mt-4 @min-[820px]:hidden"
            options={columns.map(([id]) => ({ id, label: s.tabs[id] }))}
            value={column}
            onChange={setColumn}
          />
          <div className="mt-4 grid gap-4 @min-[820px]:mt-6 @min-[820px]:grid-cols-3">
            {columns.map(([id, node]) => (
              <div
                key={id}
                className={cn(
                  "min-w-0",
                  id !== column && "@max-[819px]:hidden",
                )}
              >
                {node}
              </div>
            ))}
          </div>
          {result?.ok && (
            <p role="status" className="mt-4 text-sm font-semibold">
              {result.text}
            </p>
          )}
          <p className="mt-5 text-sm text-muted-foreground">{s.foot}</p>
        </>
      )}
      <AlertDialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{s.saveTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {saving &&
                s.saveBody(
                  `${t.knobs[saving.change.knob]}, ${value(saving.change.knob, saving.change.from)} → ${value(saving.change.knob, saving.change.to)}`,
                )}
              {saving?.change.knob === "pressurePsi" &&
                damper?.sagMm != null &&
                s.saveSag}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {/* The whole setup as it will be, the change picked out. */}
          {saving && damper && (
            <dl className="rounded-[14px] bg-muted px-4 py-1">
              {knobsOf(damper).flatMap((knob) => {
                const v = damper[knob];
                if (v == null) return [];
                const changed = knob === saving.change.knob;
                return (
                  <div
                    key={knob}
                    className="flex items-center justify-between gap-3 border-b border-border py-2 last:border-b-0"
                  >
                    <dt className="flex min-w-0 items-center gap-2.5 text-sm text-muted-foreground">
                      <KnobIcon knob={knob} />
                      {t.knobs[knob]}
                    </dt>
                    <dd className="shrink-0 whitespace-nowrap text-[15px] font-semibold">
                      {changed ? (
                        <Change change={saving.change} />
                      ) : (
                        <span className="tabular-nums">{value(knob, v)}</span>
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
          {result && !result.ok && (
            <p role="alert" className="text-sm text-destructive">
              {result.text}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{s.cancel}</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={save}>
              {busy ? s.saving : s.saveConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

// ---- The two ends together ----

/** Degrees the figure's line takes per point of the travel; the art widens
 * it again and bounds it. A drawing, not a pitch: ten points show, and some
 * twenty-four fill the bound. */
const BALANCE_DEG_PER_POINT = 0.2;
/** Under this many points from its SAG an end is said to be near it. */
const NEAR_SAG_PCT = 5;

/** The SAG on a bar of the travel. */
function SagMark({ pct }: { pct: number }) {
  return (
    <span
      aria-hidden
      className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-muted-foreground ring-2 ring-card"
      style={{ left: `${Math.min(100, pct)}%` }}
    />
  );
}

/** The scale's reach either way, points of the travel past the SAGs: more
 * than this stands at its end. */
const BALANCE_SCALE_PCT = 40;

/** The two ends on one bar (by request, 2026-12-27): even in the middle, its
 * band as wide as the tie, and a dot drawn towards the end that rode deeper
 * — the rear on the left and the front on the right, as the bike above it
 * stands. What it says is in the answer's words, so it is hidden from
 * screen readers. */
function BalanceScale({
  pastSagPct,
  warn,
  label,
  words,
}: {
  /** Positive when the rear rode deeper. */
  pastSagPct: number;
  warn: boolean;
  label: string;
  words: { shock: string; even: string; fork: string };
}) {
  const reach = Math.max(-1, Math.min(1, pastSagPct / BALANCE_SCALE_PCT));
  // The dot keeps inside the bar's round ends.
  const at = 50 - reach * 48.5;
  // Lime only when even, the band with it (by request, 2026-12-27); out of
  // it, the band is grey and the dot the warnings' orange.
  const colour = warn ? "bg-[#b45309] dark:bg-warning" : "bg-primary";
  const tie = (BALANCE_TIE_PCT / BALANCE_SCALE_PCT) * 48.5;
  // Out of the band, the stretch starts at its edge and leaves it whole.
  const from = warn ? 50 - Math.sign(reach) * tie : 50;
  return (
    <div aria-hidden className="mt-6">
      <div className="relative h-6">
        <span
          className={cn(
            "absolute bottom-1.5 -translate-x-1/2 text-[15px] leading-none font-semibold tabular-nums",
            warn && "text-[#b45309] dark:text-warning",
          )}
          style={{ left: `clamp(20px, ${at}%, calc(100% - 20px))` }}
        >
          {label}
        </span>
      </div>
      <div className="relative h-2 rounded-full bg-[#ececee] dark:bg-emphasis">
        <span
          className={cn(
            "absolute inset-y-0",
            warn ? "bg-foreground/15" : "bg-primary/35",
          )}
          // Off the band, its half on the dot's side is the pale orange's.
          style={{
            left: `${warn && reach > 0 ? 50 : 50 - tie}%`,
            right: `${warn && reach < 0 ? 50 : 50 - tie}%`,
          }}
        />
        {/* The band's half on the dot's side, in a pale orange up to the middle
            (by request, 2026-12-27). */}
        {warn && (
          <span
            className="absolute inset-y-0 bg-[#b45309]/25 dark:bg-warning/45"
            style={{
              left: `${Math.min(from, 50)}%`,
              right: `${100 - Math.max(from, 50)}%`,
            }}
          />
        )}
        <span
          className={cn("absolute inset-y-0", colour)}
          style={{
            left: `${Math.min(from, at)}%`,
            right: `${100 - Math.max(from, at)}%`,
          }}
        />
        <span className="absolute -inset-y-1 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-muted-foreground ring-2 ring-card" />
        <span
          className={cn(
            "absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full ring-[3px] ring-card",
            colour,
          )}
          style={{ left: `${at}%` }}
        />
      </div>
      <div className="mt-2.5 grid grid-cols-[1fr_auto_1fr] gap-2 text-xs text-muted-foreground @min-[640px]:text-[13px]">
        <span>{words.shock}</span>
        <span>{words.even}</span>
        <span className="text-right">{words.fork}</span>
      </div>
    </div>
  );
}

/** "Equilíbrio" (by request, 2026-12-25): over the fork/shock pill, since it
 * speaks of both. Redrawn the day after, when it read as cluttered: the
 * answer first with the comparison of setups' bike beside it (its line down
 * at the end that rode deeper), one bar for the two (2026-12-27; it was one
 * per end), what a missing reading waits for, and each end's figures behind "Ver detalhes". */
function Balance({
  b,
  setup,
  t,
  locale,
}: {
  b: SuspensionBalance;
  setup: SuspensionSetup;
  t: Dict;
  locale: Locale;
}) {
  const w = t.balance;
  const adminUi = useAdminUi();
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const points = (n: number) => proNumber(Math.abs(n), locale, 0);
  const past = (s: SuspensionSide) =>
    b[s].sagPct == null ? null : b[s].usualPct - b[s].sagPct;
  const badZero = SIDES.find((s) => b[s].zero === "invalid");
  const { step } = b;
  // To the tenth shown, so the three figures add up on screen.
  const tenth = (n: number) => Math.round(n * 10) / 10;
  const deg = (n: number) => `${proNumber(n, locale, 1)}°`;
  const angle = b.headAngle && {
    ride: tenth(b.headAngle.rideDeg),
    sag: tenth(b.headAngle.sagDeg),
    by: tenth(tenth(b.headAngle.sagDeg) - tenth(b.headAngle.rideDeg)),
  };
  const judged = b.reliable && b.pastSagPct != null;
  const [before, figure, after] =
    b.deeper === "fork" || b.deeper === "shock"
      ? w.deeper(b.deeper, points(b.pastSagPct!))
      : [];
  const answer: { title: string; text: ReactNode } = !b.reliable
    ? { title: w.unreliable, text: w.unreliableText }
    : b.deeper == null || b.pastSagPct == null
      ? {
          title: w.noSag,
          text: w.noSagText(b.gapPct >= 0 ? "shock" : "fork", points(b.gapPct)),
        }
      : b.deeper === "even" || !step
        ? { title: w.even, text: w.evenText }
        : {
            title: w.answer[step.side][step.firmer ? "low" : "high"],
            text: (
              <>
                {before}
                {/* The figure the answer stands on (by request,
                    2026-12-27). */}
                <strong className="text-[17px] font-semibold text-foreground">
                  {figure}
                </strong>
                {after} {w.feel[b.deeper]}
              </>
            ),
          };
  // What a reading waits for is for everyone; the SAG to measure again only
  // for the Admin view (by request, 2026-12-27) — the details still say "if
  // the SAG holds" to all.
  const todo = badZero
    ? { title: w.calibrate(badZero), text: w.calibrateText }
    : !judged
      ? { title: w.fillSag, text: w.fillSagText }
      : step && adminUi
        ? {
            title: w.measure(step.side),
            text: w.measureWhy(step.sagOff, pct(step.sagPct, locale)),
          }
        : null;
  const BikeMark = setup.motorbike
    ? MotorbikeIcon
    : (setup.bikeType && BIKE_TYPE_ICON[setup.bikeType]) || BIKE_ICON_FALLBACK;
  const notes = b.unsure.map((s) => w.zero(s, b[s].zero)).filter(Boolean);
  return (
    <section className={cn(CARD, "@container")}>
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-[15px] font-medium text-muted-foreground">
          {w.title}
        </h2>
        {b.unsure.length > 0 && (
          <span
            className={cn(
              "flex items-center gap-1.5 text-[13px] font-medium",
              b.reliable
                ? "text-[#b45309] dark:text-warning"
                : "text-destructive",
            )}
          >
            <TriangleAlert aria-hidden className="size-4 shrink-0" />
            {b.reliable ? w.estimate : w.notReliable}
          </span>
        )}
      </div>

      <div
        className={cn(
          "mt-3 grid items-center gap-x-10",
          judged &&
            "@min-[640px]:grid-cols-[minmax(0,1fr)_300px] @min-[760px]:grid-cols-[minmax(0,1fr)_390px]",
        )}
      >
        <div>
          <p className="font-display text-[28px] leading-tight font-semibold">
            {answer.title}
          </p>
          <p className="mt-1.5 max-w-prose text-[15px] text-muted-foreground">
            {answer.text}
          </p>
          {/* As wide as this column (by request, 2026-12-27). */}
          {judged && (
            <BalanceScale
              pastSagPct={b.pastSagPct!}
              warn={step != null}
              label={pct(Math.abs(b.pastSagPct!), locale)}
              words={{ ...w.scale, even: w.even }}
            />
          )}
        </div>
        {judged && (
          <div className="mx-auto w-full max-w-[300px] @min-[640px]:-mt-6 @min-[760px]:max-w-[390px]">
            {/* The head angle on the pill (by request, 2026-12-27: a share
                of the travel said nothing), and what it means under it.
                Without the frame's geometry, the share it had. */}
            <BikeBalanceArt
              // Drawn in fixed pixels, so it grows whole (by request,
              // 2026-12-27) where the card has the room.
              className="[--bike-line:2.2px] @min-[760px]:[zoom:1.3]"
              BikeMark={BikeMark}
              lines={[
                {
                  key: "balance",
                  pitchDeg: b.pastSagPct! * BALANCE_DEG_PER_POINT,
                  colour: SAG_LINE_COLOUR,
                  label: angle
                    ? deg(angle.ride)
                    : w.points(points(b.pastSagPct!)),
                },
              ]}
            />
            <p className="text-center text-[13px] text-muted-foreground @min-[760px]:text-[15px]">
              {angle ? (
                <>
                  <span className="block font-medium text-foreground">
                    {w.headAngle}: {deg(angle.ride)}
                  </span>
                  {w.headAngleText(
                    angle.by === 0 ? null : deg(Math.abs(angle.by)),
                    angle.by > 0,
                    deg(angle.sag),
                  )}
                </>
              ) : (
                w.noHeadAngle
              )}
            </p>
          </div>
        )}
      </div>

      {todo && (
        <div className="mt-6 flex items-start gap-3 rounded-[14px] bg-muted px-4 py-3.5 text-[15px]">
          <Ruler aria-hidden className="mt-0.5 size-5 shrink-0" />
          <p>
            <span className="font-semibold">{todo.title}</span>{" "}
            <span className="text-muted-foreground">{todo.text}</span>
          </p>
        </div>
      )}

      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => setOpen(!open)}
        className="mt-3 -mb-1 flex cursor-pointer items-center gap-1.5 self-start rounded-md py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        {open ? w.hideDetails : w.details}
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4 transition-transform motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </button>
      <Collapsible show={open}>
        <div id={detailsId} className="pt-3 text-sm">
          {/* Bars and not a table (by request, 2026-12-26), a card each
              (2026-12-27). */}
          <div className="grid gap-3 @min-[640px]:grid-cols-2">
            {(
              [
                ["usualPct", w.usual],
                ["usedPct", w.used],
              ] as const
            ).map(([key, label]) => (
              <div
                key={key}
                className="min-w-0 rounded-[14px] border border-border p-4 @min-[640px]:p-5"
              >
                <h3 className="font-medium text-muted-foreground">{label}</h3>
                <dl className="mt-3 space-y-4">
                  {SIDES.map((s) => {
                    const sag = key === "usualPct" ? b[s].sagPct : null;
                    const off = sag == null ? null : past(s);
                    const out = off != null && step?.side === s;
                    return (
                      <div key={s}>
                        <div className="flex items-baseline justify-between gap-3">
                          <dt className="flex min-w-0 items-center gap-2 text-[15px] font-medium">
                            <span
                              aria-hidden
                              className="size-2 shrink-0 rounded-full"
                              style={{ backgroundColor: SIDE_COLOR[s] }}
                            />
                            <span className="truncate">{t.sides[s]}</span>
                          </dt>
                          <dd className="flex shrink-0 items-baseline gap-2 tabular-nums">
                            {sag != null && (
                              <span className="text-[13px] text-muted-foreground">
                                SAG {pct(sag, locale)}
                              </span>
                            )}
                            <span className="font-display text-xl font-bold">
                              {pct(b[s][key], locale)}
                            </span>
                            {key === "usedPct" && b[s].usedAtLeast && (
                              <span className="text-[13px] text-muted-foreground">
                                {t.beyond.orMore}
                              </span>
                            )}
                          </dd>
                        </div>
                        <div className="relative mt-1.5">
                          <Bar share={b[s][key]} warn={out} />
                          {sag != null && <SagMark pct={sag} />}
                        </div>
                        {off != null && b.reliable && (
                          <p
                            className={cn(
                              "mt-2 text-[13px] tabular-nums",
                              out ? "font-semibold" : "text-muted-foreground",
                            )}
                          >
                            {Math.abs(off) < NEAR_SAG_PCT
                              ? w.nearSag
                              : w.offSag(off > 0, points(off))}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </dl>
              </div>
            ))}
          </div>
          <div className="mt-5 max-w-prose space-y-2 text-muted-foreground">
            <p>{w.howTo}</p>
            {step && <p>{w.then(step, pct(step.sagPct, locale))}</p>}
            {notes.length > 0 && <p>{notes.join(" ")}</p>}
          </div>
        </div>
      </Collapsible>
    </section>
  );
}

// ---- The tab ----

function useAnalysis(
  data: ImuSessionData,
  side: SuspensionSide,
  damper: ImuDamperSetup | undefined,
) {
  const travelMm = damper?.travelMm ?? null;
  const sagMm = damper?.sagMm ?? null;
  return useMemo(() => {
    const trace = data.suspension?.[side];
    return trace
      ? analyseSuspension({
          side,
          trace,
          travelMm,
          sagMm,
          channels: data.channels,
          gps: data.gps,
          events: data.events,
          assumed: side === "shock" ? SHOCK_ASSUMED_SCALE : undefined,
          startedAtMs: data.startedAtMs,
        })
      : null;
  }, [data, side, travelMm, sagMm]);
}

export function SuspensionTab({
  data,
  setup,
  onOpenRaw,
  children,
}: {
  data: ImuSessionData;
  setup: SuspensionSetup;
  /** Opens the RAW tab at an instant, on this end's trace. */
  onOpenRaw: (ms: number, side: SuspensionSide) => void;
  /** Lays the cards out, on the page's own editable rows. */
  children: (cards: SuspensionCards) => ReactNode;
}) {
  const t = useProDict().suspension;
  const locale = useProLocale();
  const recorded = data.suspension;
  const [picked, setPicked] = useState<SuspensionSide | null>(null);
  const side: SuspensionSide = picked ?? (recorded?.fork ? "fork" : "shock");
  const hint = useId();
  const sagMm = setup.values[side]?.sagMm ?? null;
  // Both ends, whichever is picked: the balance reads the two.
  const fork = useAnalysis(data, "fork", setup.values.fork);
  const shock = useAnalysis(data, "shock", setup.values.shock);
  const result = side === "fork" ? fork : shock;
  const balance = suspensionBalance(
    {
      fork: fork?.status === "ok" ? fork.analysis : null,
      shock: shock?.status === "ok" ? shock.analysis : null,
    },
    setup.values,
  );
  if (!recorded || !result) return null;
  const missing = SIDES.find((s) => !recorded[s]) ?? null;
  const damper = setup.values[side];
  const common = { t, locale };
  return (
    <div className="flex flex-col gap-[18px] sm:gap-6">
      {balance && <Balance b={balance} setup={setup} {...common} />}
      {/* The documentation at the row's end; under the pill on a phone. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label={t.pickSide}
          className={cn(
            "flex w-fit max-w-full rounded-full bg-card p-1",
            DARK_CARD_HAIRLINE,
          )}
        >
          {SIDES.map((s) => {
            const has = recorded[s] != null;
            const on = s === side;
            return (
              <button
                key={s}
                type="button"
                aria-pressed={on}
                disabled={!has}
                onClick={() => setPicked(s)}
                className={cn(
                  "flex h-9 min-w-0 items-center gap-2 rounded-full px-4 text-[15px] font-medium transition-colors",
                  on
                    ? "bg-foreground text-background"
                    : "text-muted-foreground enabled:cursor-pointer enabled:hover:text-foreground",
                )}
              >
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: SIDE_COLOR[s] }}
                />
                <span className="truncate">
                  {t.sides[s]}
                  {!has && ` · ${t.notRecorded}`}
                </span>
              </button>
            );
          })}
        </div>
        <ImuSuspensionDocs side={side} />
      </div>
      {result.status === "none" ? (
        <section className={CARD} aria-describedby={hint}>
          <h2 className="font-display text-xl font-semibold">
            {t.none.title(side)}
          </h2>
          <p
            id={hint}
            className="mt-1 max-w-prose text-sm text-muted-foreground"
          >
            {t.none.reasons[result.reason]}
          </p>
        </section>
      ) : (
        children({
          kpis: (
            <Kpis
              a={result.analysis}
              damper={damper}
              onOpen={(ms) => onOpenRaw(ms, side)}
              {...common}
            />
          ),
          behaviour: (
            <Behaviour a={result.analysis} damper={damper} {...common} />
          ),
          details: (
            <h2 className="pt-2 font-display text-xl font-semibold">
              {t.details}
            </h2>
          ),
          zones: <Zones a={result.analysis} sagMm={sagMm} {...common} />,
          speeds: <Speeds a={result.analysis} {...common} />,
          sequence: <Sequence a={result.analysis} {...common} />,
          largest: (
            <Largest
              a={result.analysis}
              onOpen={(ms) => onOpenRaw(ms, side)}
              {...common}
            />
          ),
          frame: <Frame a={result.analysis} {...common} />,
          setup: (
            <SetupCard
              // Another end is another set of plans: no save left half asked.
              key={side}
              a={result.analysis}
              setup={setup}
              missing={missing}
              {...common}
            />
          ),
        })
      )}
    </div>
  );
}

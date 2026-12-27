"use client";

import type { StoredRiderSag } from "@/lib/imu/rider-sag";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Ellipsis,
  Timer,
  Trash2,
} from "lucide-react";
import { SnapshotKindMark } from "@/components/imu-event-icons";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import { proNumber, type ProDictionary } from "@/lib/i18n/pro";
import { useProDict, useProLocale } from "@/components/pro-locale";
import { DARK_CARD_HAIRLINE } from "@/lib/card-styles";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ImuSetupDetails } from "@/components/imu-setup-compare-view";
import { ConfirmActionButton } from "@/components/delete-confirm-button";
import {
  deleteImuSnapshot,
  renameImuSnapshot,
} from "@/lib/actions/imu-snapshots";
import type { ImuMountOrientation } from "@/lib/imu/format";
import { formatSessionTime } from "@/lib/imu/derive";
import { loadImuSession } from "@/lib/imu/use-imu-session";
import type { ImuSessionTrim } from "@/lib/imu/trim";
import { formatRunTime } from "@/lib/imu/timed-track";
import {
  findSnapshotPasses,
  SNAPSHOT_GATE_OFFSET_M,
  passWithinGates,
  prepareSnapshotSession,
  snapshotKindLabel,
  snapshotPassMetrics,
  snapshotPassPath,
  snapshotPassFlight,
  snapshotPassSurroundings,
  snapshotPassTrace,
  type GatePair,
  type SnapshotDefinition,
  type SnapshotKind,
  type SnapshotPass,
  type SnapshotPassMetrics,
  type SnapshotSession,
} from "@/lib/imu/snapshot";
import { ImuSnapshotMiniMap } from "@/components/imu-snapshot-mini-map";
import {
  ImuSnapshotSimulation,
  type SimulationPass,
} from "@/components/imu-snapshot-simulation";
import {
  formatSetupChange,
  setupDiff,
  setupKey,
  setupSummary,
  type ImuSetupValues,
} from "@/lib/imu/setup";
import { AdminOnly, useAdminUi } from "@/components/admin-ui";

/**
 * A Snapshot's page: the reference pass pinned at the top, and under it
 * every pass through the same gates — in this session and in every other
 * that comes near them — each with its figures and the difference to the
 * reference. The files are read here, in the browser, one session at a
 * time as they arrive; nothing measured is stored, so a better algorithm
 * or a new session shows up on the next visit.
 *
 * A difference is coloured only where "better" has one direction — less
 * time, more speed kept. A harder landing or a stronger brake is neither.
 * And a difference in time under the gates' own precision (~0.2 s per
 * pass, measured 2026-09-10) is printed as a tie, not as a win.
 */

export interface ImuSnapshotCandidate {
  id: string;
  name: string;
  riderName: string | null;
  bikeId: string | null;
  bikeName: string | null;
  groupLabel: string | null;
  createdAt: string;
  storagePath: string;
  mountOrientation: ImuMountOrientation | null;
  /** The bike's setup on this run (src/lib/imu/setup.ts), null when none
   * was recorded — so two passes of one corner can say what changed
   * between them (phase 2 of the setups, 2026-09-11). */
  setup: ImuSetupValues | null;
  setupNote: string | null;
  /** The session's trim (src/lib/imu/trim.ts), null for the whole
   * recording — every loader crops by it, so a pass is found on the same
   * timeline the analysis shows. */
  trim: ImuSessionTrim | null;
  /** The run's rider-sag reading as its row keeps it (migration 00052),
   * for the setup comparison's Balance (2026-10-28). Absent or null
   * without one. */
  riderSag?: StoredRiderSag | null;
  /** The timed tracks the recording comes near (src/lib/imu/timed-track),
   * for the track filter (2026-10-28). Absent where nobody filters. */
  tracks?: { id: string; name: string; definition: GatePair }[];
  /** Ridden on a motorbike — the engine filter on (2026-11-09): the jump's
   * side view draws its pass as the dirt bike. Absent elsewhere. */
  motorbike?: boolean;
}

export interface ImuSnapshotRow {
  id: string;
  name: string;
  definition: SnapshotDefinition;
  referenceSessionId: string | null;
  referenceEntryMs: number;
  referenceExitMs: number;
  createdAt: string;
  /** How many of the account's sessions come near both gates (the
   * reference included) — the report's "Sessions compared". Only the
   * report fills it. */
  sessionCount?: number;
}

/** One session's passes, once its file has been read. */
type Loaded =
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "done";
      /** Kept for the map: the reference's track and the ground between
       * its gates are drawn from it. */
      prepared: SnapshotSession;
      passes: {
        pass: SnapshotPass;
        metrics: SnapshotPassMetrics;
        trackIds: string[];
      }[];
    };

export interface SnapshotPassRow {
  session: ImuSnapshotCandidate;
  /** Which pass of the session's, 1-based, and how many it made. */
  index: number;
  count: number;
  pass: SnapshotPass;
  metrics: SnapshotPassMetrics;
  isReference: boolean;
  /** The timed tracks the pass was ridden on — tracks share stretches. */
  trackIds?: string[];
}

/** A pass found again in the reference session within this of the entry
 * time the row recorded is the reference — the same file read the same way
 * lands on the same crossing, and a second is well clear of the next lap. */
export const REFERENCE_MATCH_MS = 1000;

/** Under this, a difference in time between two passes is the gates'
 * own scatter, not the rider's (2026-09-10: ~110 ms median per gate). */
export const SNAPSHOT_TIE_MS = 200;
const TIE_KMH = 1;
const TIE_RETENTION = 0.02;

/** A difference with its sign, in the reader's decimal mark. */
const signed = (value: number, digits: number, locale: Locale) =>
  `${value > 0 ? "+" : value < 0 ? "−" : ""}${proNumber(Math.abs(value), locale, digits)}`;

type Tone = "better" | "worse" | "neutral" | "tie";

/** The figures' labels live in the dictionary (`snapshots.columns`),
 * keyed like the columns; a column names its label by that key. */
type ColumnLabelKey = keyof ProDictionary["snapshots"]["columns"];

export interface Column {
  key: string;
  label: ColumnLabelKey;
  unit?: string;
  /** Needs a speed, and so is only compared between passes whose speed
   * was read the same way. */
  speed?: boolean;
  value: (m: SnapshotPassMetrics) => number | null;
  digits: number;
  /** A word under the figure, when the column has one (the landing's
   * first wheel, 2026-11-06). */
  note?: (m: SnapshotPassMetrics) => "front" | "rear" | "both" | null;
  /** Which way is better, when there is one. */
  better?: "lower" | "higher";
  tie: number;
}

const TIME: Column = {
  key: "time",
  label: "time",
  unit: "s",
  value: (m) => m.durationMs / 1000,
  digits: 1,
  better: "lower",
  tie: SNAPSHOT_TIE_MS / 1000,
};
const ENTRY: Column = {
  key: "entry",
  label: "entry",
  unit: "km/h",
  speed: true,
  value: (m) => m.entryKmh,
  digits: 0,
  tie: TIE_KMH,
};
const MIN: Column = {
  key: "min",
  label: "min",
  unit: "km/h",
  speed: true,
  value: (m) => m.minKmh,
  digits: 0,
  better: "higher",
  tie: TIE_KMH,
};
const EXIT: Column = {
  key: "exit",
  label: "exit",
  unit: "km/h",
  speed: true,
  value: (m) => m.exitKmh,
  digits: 0,
  tie: TIE_KMH,
};
const RETENTION: Column = {
  key: "retention",
  label: "retention",
  unit: "%",
  speed: true,
  value: (m) => (m.retention == null ? null : 100 * m.retention),
  digits: 0,
  better: "higher",
  tie: 100 * TIE_RETENTION,
};
const RETENTION_CORRECTED: Column = {
  key: "retentionCorrected",
  label: "retentionCorrected",
  unit: "%",
  speed: true,
  value: (m) =>
    m.retentionCorrected == null ? null : 100 * m.retentionCorrected,
  digits: 0,
  better: "higher",
  tie: 100 * TIE_RETENTION,
};
/** The hardest slowing, in G like the analysis page's braking card (by
 * request, 2026-09-14: one unit for one thing across the lab). */
const DECEL: Column = {
  key: "decel",
  label: "decel",
  unit: "G",
  speed: true,
  value: (m) => (m.maxDecelMps2 == null ? null : m.maxDecelMps2 / 9.81),
  digits: 2,
  tie: 0.03,
};
/** What a brake took off: the entry speed less the exit speed. */
const SPEED_LOST: Column = {
  key: "speedLost",
  label: "speedLost",
  unit: "km/h",
  speed: true,
  value: (m) =>
    m.entryKmh == null || m.exitKmh == null ? null : m.entryKmh - m.exitKmh,
  digits: 0,
  tie: TIE_KMH,
};
/** The speed off the lip — what a jump carried into the air. */
const TAKEOFF: Column = {
  key: "takeoff",
  label: "takeoff",
  unit: "km/h",
  speed: true,
  value: (m) => m.takeoffKmh,
  digits: 0,
  tie: TIE_KMH,
};
const IMPACTS: Column = {
  key: "impacts",
  label: "impacts",
  value: (m) => m.impacts,
  digits: 0,
  tie: 0,
};
const PEAK_G: Column = {
  key: "peakG",
  label: "peakG",
  unit: "G",
  value: (m) => m.peakG,
  digits: 1,
  tie: 0.3,
};
/** The landing's impact, as the side view's Landing reads it (by request,
 * 2026-11-06): a jump's column, where Peak G took the hardest hit
 * anywhere between the gates. */
const LANDING_G: Column = {
  key: "landingG",
  label: "landingG",
  unit: "G",
  value: (m) => m.landingG,
  note: (m) => m.firstWheel,
  digits: 1,
  tie: 0.3,
};
/** The compression on the lip, in the half second before the wheels left
 * (by request, 2026-11-06) — the jump card's Lip. */
const LIP_G: Column = {
  key: "lipG",
  label: "lipG",
  unit: "G",
  value: (m) => m.lipG,
  digits: 1,
  tie: 0.3,
};
const AIRTIME: Column = {
  key: "airtime",
  label: "airtime",
  unit: "s",
  value: (m) => m.airtimeMs / 1000,
  digits: 2,
  tie: 0.05,
};

export const SNAPSHOT_COLUMNS: Record<SnapshotKind, Column[]> = {
  curve: [
    TIME,
    ENTRY,
    MIN,
    EXIT,
    RETENTION,
    RETENTION_CORRECTED,
    DECEL,
    IMPACTS,
  ],
  // Each kind its own figures (by request, 2026-09-14: the content fits the
  // event). A curve is read by its speeds in, at the apex and out; a jump
  // by what it took off with, how long it flew and how hard it landed; a
  // brake by the speed before and after and what it took off; a rough
  // stretch by the speed through it and how hard it hit.
  jump: [TIME, TAKEOFF, LIP_G, AIRTIME, LANDING_G, IMPACTS],
  rough_section: [TIME, ENTRY, EXIT, PEAK_G, IMPACTS],
  braking: [TIME, ENTRY, EXIT, SPEED_LOST, DECEL, IMPACTS],
};

function toneOf(column: Column, diff: number): Tone {
  if (Math.abs(diff) <= column.tie) return "tie";
  if (!column.better) return "neutral";
  const good = column.better === "lower" ? diff < 0 : diff > 0;
  return good ? "better" : "worse";
}

/** How the view gets a candidate's recording: by default it downloads
 * and reads the file; the comparison opened from an event's card hands in
 * its own, which keeps what it has read for the next corner. */
export type ImuSnapshotSessionLoader = (
  candidate: ImuSnapshotCandidate,
) => Promise<
  { data: SnapshotSession; error?: undefined } | { data: null; error: string }
>;

async function downloadSnapshotSession(
  c: ImuSnapshotCandidate,
  locale: Locale,
): ReturnType<ImuSnapshotSessionLoader> {
  const result = await loadImuSession(
    c.storagePath,
    c.mountOrientation,
    c.trim,
    locale,
  );
  return result.data === null
    ? { data: null, error: result.error }
    : { data: prepareSnapshotSession(result.data) };
}

/** A draft's title: the event's kind, and after it the name of the Snapshot
 * already saved here. A name that already starts with the kind — the one
 * suggested on saving, "Jump · 02:39" — stands alone, not "Jump · Jump". */
function draftTitle(kind: string, savedName?: string | null): string {
  const name = savedName?.trim();
  if (!name) return kind;
  return name.toLocaleLowerCase().startsWith(kind.toLocaleLowerCase())
    ? name
    : `${kind} · ${name}`;
}

export function ImuSnapshotView({
  snapshot,
  candidates,
  fromSessionId,
  draft = false,
  loadSession,
  closeSlot,
  savedName,
}: {
  snapshot: ImuSnapshotRow;
  candidates: ImuSnapshotCandidate[];
  /** The session whose report this page was reached from — where back
   * goes, and where a deleted Snapshot leaves the reader. */
  fromSessionId: string;
  /** Not saved yet: the comparison "Comparar" opens over the analysis
   * (2026-09-20). The same view, without what only a saved Snapshot has —
   * a name of its own, a date, the menu that renames and deletes. */
  draft?: boolean;
  loadSession?: ImuSnapshotSessionLoader;
  /** The popup's close, drawn in the head's corner (2026-10-29). */
  closeSlot?: React.ReactNode;
  /** In a draft, the name of a Snapshot already saved on these gates —
   * shown after the event's kind, "Jump · Salto da Árvore" (2026-11-06). */
  savedName?: string | null;
}) {
  const t = useProDict();
  const adminUi = useAdminUi();
  const locale = useProLocale();
  // Without a loader of its own (the analysis page lends its cache), the
  // view downloads each session itself, with the errors in the reader's
  // language.
  const load = useMemo<ImuSnapshotSessionLoader>(
    () => loadSession ?? ((c) => downloadSnapshotSession(c, locale)),
    [loadSession, locale],
  );
  const [loaded, setLoaded] = useState<Map<string, Loaded>>(
    () => new Map(candidates.map((c) => [c.id, { status: "loading" }])),
  );
  // Several values each (by request, 2026-11-09); empty is "All".
  const [trackFilter, setTrackFilter] = useState<string[]>([]);
  const [groupFilter, setGroupFilter] = useState<string[]>([]);
  const [bikeFilter, setBikeFilter] = useState<string[]>([]);
  const [riderFilter, setRiderFilter] = useState<string[]>([]);
  const [setupFilter, setSetupFilter] = useState<string[]>([]);
  const [sort, setSort] = useState<"date" | "time" | "setup">("date");
  /** How many passes besides the reference (by request, 2026-11-09): the
   * first 10 in the list's order by default, then 20, or all. */
  const [limit, setLimit] = useState<"10" | "20" | "all">("10");

  /** The column the mouse is over, for the hover isolation (by request,
   * 2026-09-14): that column across every pass gets a tinted band and
   * every other figure fades. Mouse only — a finger has no hover. Each
   * pass draws its stretch of the band inside its own figures column (see
   * SnapshotPassLine), the stretches meeting into one across the list; it
   * is only drawn when the column lines up across the passes and sits on
   * one line of cells. When it does not (the cells wrapped), the matching
   * cells are tinted one by one instead. Read by delegation on the list,
   * and cleared only when the mouse leaves it, so crossing from one cell
   * to the next never flickers. */
  const listRef = useRef<HTMLDivElement>(null);
  const focusKeyRef = useRef<string | null>(null);
  const [focus, setFocus] = useState<{
    key: string;
    aligned: boolean;
  } | null>(null);
  const [band, setBand] = useState<{ left: number; width: number } | null>(
    null,
  );
  function readFocus(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse") return;
    const cell = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-stat-col]",
    );
    const key = cell?.dataset.statCol ?? null;
    if (key === focusKeyRef.current) return;
    focusKeyRef.current = key;
    const list = listRef.current;
    if (!key || !cell || !list) {
      setFocus(null);
      return;
    }
    const at = cell.getBoundingClientRect();
    const near = (a: number, b: number) => Math.abs(a - b) < 2;
    const oneLine = [...(cell.parentElement?.children ?? [])].every((c) =>
      near(c.getBoundingClientRect().top, at.top),
    );
    const lined = [...list.querySelectorAll<HTMLElement>("[data-stat-col]")]
      .filter((c) => c.dataset.statCol === key)
      .every((c) => {
        const r = c.getBoundingClientRect();
        return near(r.left, at.left) && near(r.width, at.width);
      });
    const aligned = oneLine && lined;
    // Against the figures column the band is drawn in, and a pixel wider:
    // the cell's box starts on its own left rule and ends where the next
    // cell's rule begins, so a pixel more puts the band's right edge on
    // that rule instead of beside it.
    const figures = cell.closest<HTMLElement>("[data-pass-figures]");
    if (aligned && figures)
      setBand({
        left: at.left - figures.getBoundingClientRect().left,
        width: at.width + 1,
      });
    setFocus({ key, aligned });
  }
  function clearFocus() {
    focusKeyRef.current = null;
    setFocus(null);
  }

  // Every candidate's file, in parallel, each landing as it arrives.
  useEffect(() => {
    let cancelled = false;
    for (const c of candidates) {
      (async () => {
        const result = await load(c);
        if (cancelled) return;
        let next: Loaded;
        if (result.data === null)
          next = { status: "error", message: result.error };
        else {
          const prepared = result.data;
          next = {
            status: "done",
            prepared,
            passes: findSnapshotPasses(prepared, snapshot.definition).map(
              (pass) => ({
                pass,
                metrics: snapshotPassMetrics(prepared, pass),
                trackIds: (c.tracks ?? [])
                  .filter((track) =>
                    passWithinGates(prepared, pass, track.definition),
                  )
                  .map((track) => track.id),
              }),
            ),
          };
        }
        setLoaded((prev) => new Map(prev).set(c.id, next));
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [candidates, snapshot.definition, load]);

  const pending = [...loaded.values()].filter(
    (l) => l.status === "loading",
  ).length;
  const failed = candidates.filter((c) => loaded.get(c.id)?.status === "error");

  const rows = useMemo(() => {
    const all: SnapshotPassRow[] = [];
    for (const session of candidates) {
      const state = loaded.get(session.id);
      if (!state || state.status !== "done") continue;
      state.passes.forEach(({ pass, metrics, trackIds }, i) => {
        // The reference is the pass the Snapshot was made from: the one
        // in its session that crossed the entry gate when the row says.
        const isReference =
          session.id === snapshot.referenceSessionId &&
          Math.abs(pass.entryMs - snapshot.referenceEntryMs) <=
            REFERENCE_MATCH_MS;
        all.push({
          session,
          index: i + 1,
          count: state.passes.length,
          pass,
          metrics,
          isReference,
          trackIds,
        });
      });
    }
    return all;
  }, [candidates, loaded, snapshot]);

  // With the reference session gone (deleted), the oldest pass stands in.
  const reference =
    rows.find((r) => r.isReference) ??
    rows.toSorted(
      (a, b) =>
        a.session.createdAt.localeCompare(b.session.createdAt) ||
        a.index - b.index,
    )[0] ??
    null;
  const referenceLost = reference != null && !reference.isReference;

  // Only the tracks a pass was found on, named as the account names them.
  const tracks = uniqueBy(
    candidates.flatMap((c) => c.tracks ?? []),
    (track) => track.id,
  ).filter((track) => rows.some((r) => r.trackIds?.includes(track.id)));
  const groups = [
    ...new Set(candidates.map((c) => c.groupLabel).filter(Boolean)),
  ] as string[];
  const bikes = uniqueBy(
    candidates.filter((c) => c.bikeId && c.bikeName),
    (c) => c.bikeId!,
  );
  const riders = [
    ...new Set(candidates.map((c) => c.riderName).filter(Boolean)),
  ] as string[];

  // The distinct setups among the passes, lettered A, B, C… — the
  // reference's first, then by the session's date, so a letter does not
  // move when a newer session arrives. Two sessions on the same numbers
  // share a letter whatever row they point at. A pass without a setup has
  // no letter.
  const setupLetters = useMemo(() => {
    const letters = new Map<string, string>();
    const ordered = [...rows].sort(
      (a, b) =>
        Number(b.isReference) - Number(a.isReference) ||
        a.session.createdAt.localeCompare(b.session.createdAt),
    );
    for (const r of ordered) {
      if (!r.session.setup) continue;
      const key = setupKey(r.session.setup);
      if (!letters.has(key))
        letters.set(key, String.fromCharCode(65 + letters.size));
    }
    return letters;
  }, [rows]);
  const letterOf = (r: SnapshotPassRow) =>
    r.session.setup
      ? (setupLetters.get(setupKey(r.session.setup)) ?? null)
      : null;
  const setupGroups = [...setupLetters.entries()].map(([key, letter]) => ({
    key,
    letter,
    summary: setupSummary(
      rows.find((r) => r.session.setup && setupKey(r.session.setup) === key)!
        .session.setup!,
      {},
      locale,
    ),
  }));
  const unsetCount = rows.filter((r) => !r.session.setup).length;

  // The filters, as one test, so the reference answers to them too (by
  // request, 2026-11-09): on show only when it passes, and then first.
  const passesFilters = (r: SnapshotPassRow) =>
    (trackFilter.length === 0 ||
      (r.trackIds ?? []).some((id) => trackFilter.includes(id))) &&
    (groupFilter.length === 0 ||
      groupFilter.includes(r.session.groupLabel ?? "")) &&
    (bikeFilter.length === 0 || bikeFilter.includes(r.session.bikeId ?? "")) &&
    (riderFilter.length === 0 ||
      riderFilter.includes(r.session.riderName ?? "")) &&
    (setupFilter.length === 0 ||
      setupFilter.includes(r.session.setup ? (letterOf(r) ?? "") : "none"));
  const referenceShown = reference != null && passesFilters(reference);
  const matching = rows
    .filter((r) => r !== reference && passesFilters(r))
    .toSorted((a, b) => {
      if (sort === "time") return a.metrics.durationMs - b.metrics.durationMs;
      const byDate =
        b.session.createdAt.localeCompare(a.session.createdAt) ||
        a.index - b.index;
      if (sort !== "setup") return byDate;
      // Grouped: the reference's setup first, then B, C…, the passes
      // without one at the end; newest first within a group.
      const la = letterOf(a) ?? "~";
      const lb = letterOf(b) ?? "~";
      return la.localeCompare(lb) || byDate;
    });
  // Top N counts the reference as the first of the N when it is on show.
  const others =
    limit === "all"
      ? matching
      : matching.slice(0, Number(limit) - (referenceShown ? 1 : 0));

  const f = t.snapshots.view.filters;
  // Only when there are more than the default to cut — or a wider choice
  // was made and should stay visible to be undone.
  const showLimit =
    matching.length + (referenceShown ? 1 : 0) > 10 || limit !== "10";
  const showSetup = !draft && setupGroups.length + (unsetCount > 0 ? 1 : 0) > 1;
  const showOrder = !draft && rows.length > 2;
  const anyFilter =
    tracks.length > 0 ||
    groups.length > 0 ||
    riders.length > 0 ||
    bikes.length > 0 ||
    showSetup ||
    showOrder ||
    showLimit;

  const columns = SNAPSHOT_COLUMNS[snapshot.definition.kind];

  // One width per column across the passes (by request, 2026-10-29: the
  // table's rules ran crooked). Each cell grows from nothing by the same
  // share, so the rows line up as long as no cell is held wider by its
  // own figures: every cell of a column is held as wide as the column's
  // widest content. Measured after each render — the figures change with
  // the filters and the files as they arrive.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const cells = [...list.querySelectorAll<HTMLElement>("[data-stat-col]")];
    for (const cell of cells) cell.style.minWidth = "";
    const widest = new Map<string, number>();
    for (const cell of cells) {
      const content = cell.firstElementChild as HTMLElement | null;
      if (!content) continue;
      const style = getComputedStyle(cell);
      const width =
        content.getBoundingClientRect().width +
        parseFloat(style.paddingLeft) +
        parseFloat(style.paddingRight) +
        parseFloat(style.borderLeftWidth);
      const key = cell.dataset.statCol!;
      widest.set(key, Math.max(widest.get(key) ?? 0, Math.ceil(width)));
    }
    for (const cell of cells)
      cell.style.minWidth = `${widest.get(cell.dataset.statCol!)}px`;
  });
  const referenceSession = candidates.find(
    (c) => c.id === snapshot.referenceSessionId,
  );

  // The picture of where the Snapshot is: the reference pass's ground and
  // its session's whole track, from the file already read for the rows.
  // Left to the compiler to keep between renders: by hand (useMemo) it
  // could not prove the reference row untouched further down.
  const mapData = (() => {
    if (!reference) return null;
    const state = loaded.get(reference.session.id);
    if (!state || state.status !== "done" || !state.prepared.track) return null;
    const t = state.prepared.track;
    const track: [number, number][] = t.latDeg.map((lat, k) => [
      lat,
      t.lonDeg[k],
    ]);
    return {
      track,
      section: snapshotPassPath(state.prepared, reference.pass),
      // The trail either side of the stretch, for the simulation.
      surroundings: snapshotPassSurroundings(
        state.prepared,
        reference.pass,
        SIMULATION_SURROUNDINGS_M,
      ),
    };
  })();

  // Every pass replayed for the simulation, once per file read.
  const traces = useMemo(() => {
    const out = new Map<
      string,
      NonNullable<ReturnType<typeof snapshotPassTrace>>
    >();
    for (const r of rows) {
      const state = loaded.get(r.session.id);
      if (state?.status !== "done") continue;
      const trace = snapshotPassTrace(state.prepared, r.pass);
      if (trace) out.set(rowKey(r.session.id, r.index), trace);
    }
    return out;
  }, [rows, loaded]);
  // …and each pass's first flight, for a jump's side view.
  const flights = useMemo(() => {
    const out = new Map<string, ReturnType<typeof snapshotPassFlight>>();
    for (const r of rows) {
      const state = loaded.get(r.session.id);
      if (state?.status !== "done") continue;
      out.set(
        rowKey(r.session.id, r.index),
        snapshotPassFlight(state.prepared, r.pass),
      );
    }
    return out;
  }, [rows, loaded]);
  // The reference and every pass on show, in the list's order — the
  // simulation's list holds them all and replays the first few, the rest
  // a tick away (by request, 2026-11-24: a rider past the fifth was out).
  const simulatedOthers = others.filter((r) =>
    traces.has(rowKey(r.session.id, r.index)),
  );
  const referenceTrace = reference
    ? traces.get(rowKey(reference.session.id, reference.index))
    : undefined;
  const simulated: SimulationPass[] =
    reference && referenceTrace
      ? [
          {
            key: rowKey(reference.session.id, reference.index),
            name: reference.session.name,
            rider: reference.session.riderName,
            bike: reference.session.bikeName,
            motorbike: reference.session.motorbike === true,
            isReference: true,
            trace: referenceTrace,
            flight: flights.get(rowKey(reference.session.id, reference.index)),
          },
          ...simulatedOthers.map((r) => ({
            key: rowKey(r.session.id, r.index),
            name: r.session.name,
            rider: r.session.riderName,
            bike: r.session.bikeName,
            motorbike: r.session.motorbike === true,
            isReference: false,
            trace: traces.get(rowKey(r.session.id, r.index))!,
            flight: flights.get(rowKey(r.session.id, r.index)),
          })),
        ]
      : [];
  const notSimulated = others.length - simulatedOthers.length;
  // Where the reference was ridden, for the simulation's corner
  // (2026-11-24): its track, as the account names it, over the place.
  const referenceState = reference ? loaded.get(reference.session.id) : undefined;
  const referenceGps =
    referenceState?.status === "done" ? referenceState.prepared.session.gps : null;
  const referenceTrackName =
    tracks.find((track) => reference?.trackIds?.includes(track.id))?.name ?? null;

  // The head's corner: the popup's close disc, or a saved Snapshot's menu.
  const headAction = draft ? (
    closeSlot
  ) : (
    <SnapshotSettings
      id={snapshot.id}
      name={snapshot.name}
      // The report is the Admin view's for now (2026-12-27).
      afterDeleteHref={`/pro/sessoes/${fromSessionId}${adminUi ? "/relatorio" : ""}`}
    />
  );

  return (
    // The pages' rhythm (2026-09-25, the setups page's): 28 px between
    // the cards, 32 under the heading's.
    <div className="space-y-7">
      <div
        className={cn(
          "relative mb-8 bg-card",
          // In the comparison popup (2026-09-27, from a sketch) the head is
          // not a card but a white band across the popup's full width and
          // flush with its top — it bleeds out through the scroller's
          // padding (px-[15px] sm:px-6, pt-12), and the popup's own corners
          // round it. On the Snapshot's page it stays a card.
          draft
            ? "-mx-[15px] -mt-12 sm:-mx-6"
            : cn("rounded-lg", DARK_CARD_HAIRLINE),
        )}
      >
        {/* The head as the sketch has it (by request, 2026-10-29): the
            kind's mark top left and the words at the bottom, tight; on the
            right the close disc (the menu, on a saved Snapshot's page) over
            the reference's time, and the map in the band's corner, 15 px
            in. Below `lg` the map goes under the words: beside them it squeezed the title into three lines. */}
        <div
          className={cn(
            "flex flex-col gap-5 p-5 lg:flex-row lg:items-stretch lg:gap-8 lg:py-[15px] lg:pr-[15px]",
            draft ? "lg:pl-10" : "lg:pl-8",
          )}
        >
          <div className="flex min-w-0 flex-1 flex-col justify-between gap-6 lg:py-[15px]">
            <div className="flex items-start justify-between gap-4">
              <SnapshotKindMark kind={snapshot.definition.kind} />
              <div className="lg:hidden">{headAction}</div>
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">
                {draft ? t.snapshots.view.comparison : "Snapshot"}
              </p>
              <h1 className="font-display text-[32px] leading-9 font-bold tracking-[-0.6px]">
                {draft
                  ? draftTitle(
                      snapshotKindLabel(snapshot.definition.kind, locale),
                      savedName,
                    )
                  : snapshot.name}
              </h1>
              <p className="text-sm text-muted-foreground">
                {referenceSession ? (
                  <>
                    {t.snapshots.view.referenceLabel}{" "}
                    <Link
                      href={`/pro/sessoes/${referenceSession.id}`}
                      className="underline-offset-2 hover:text-foreground hover:underline"
                    >
                      {referenceSession.name}
                    </Link>{" "}
                    {t.snapshots.view.atTime(
                      formatSessionTime(snapshot.referenceEntryMs),
                    )}
                  </>
                ) : (
                  t.snapshots.view.referenceDeleted
                )}
                {/* Where the gates sit: Dev info (2026-11-23), its "·"
                    with it so none is left dangling. */}
                <AdminOnly>
                  {" · "}
                  {t.snapshots.view.gatesFromEvent(SNAPSHOT_GATE_OFFSET_M)}
                </AdminOnly>
              </p>
            </div>
          </div>
          <div className="flex flex-col items-start justify-between gap-4 lg:items-end lg:py-[15px]">
            <div className="hidden lg:block">{headAction}</div>
            {reference && (
              <div className="lg:text-right">
                <p className="text-sm font-medium text-foreground">
                  {t.snapshots.view.referenceTime}
                </p>
                <p className="mt-1 flex items-center gap-2.5 font-display text-[32px] leading-9 font-semibold tracking-[-0.6px] tabular-nums">
                  <Timer
                    className="size-7 shrink-0"
                    strokeWidth={1.75}
                    aria-hidden
                  />
                  {stopwatch(reference.metrics.durationMs)}
                </p>
              </div>
            )}
          </div>
          {/* A fixed picture of the stretch (by request, 2026-09-10) — a
              dark tile like the session's map, so the two read as one
              surface. Held at its size while the file loads, so the band
              does not jump when the picture arrives. */}
          <div className="h-[160px] w-full shrink-0 overflow-hidden rounded-[8px] bg-sidebar lg:w-[240px]">
            {mapData && (
              <ImuSnapshotMiniMap
                track={mapData.track}
                section={mapData.section}
                className="h-full w-full"
              />
            )}
          </div>
        </div>
      </div>

      {/* The filters, as pills centred under the head (by request,
          2026-10-28, from a sketch; centred since 2026-11-09) — in the comparison opened from an
          event's card too, which went without them since 2026-09-20. Each
          only when it has something to choose; the saved Snapshot's page
          keeps its setup and its order besides. */}
      {anyFilter && (
        <div className="flex flex-wrap justify-center gap-2">
          {tracks.length > 0 && (
            <MultiFilterPill
              label={f.track}
              allLabel={f.allTracks}
              selectedLabel={f.selected}
              value={trackFilter}
              onChange={setTrackFilter}
              options={tracks.map((track) => ({
                value: track.id,
                label: track.name,
              }))}
            />
          )}
          {groups.length > 0 && (
            <MultiFilterPill
              label={f.group}
              allLabel={f.allGroups}
              selectedLabel={f.selected}
              value={groupFilter}
              onChange={setGroupFilter}
              options={groups.map((g) => ({ value: g, label: g }))}
            />
          )}
          {riders.length > 0 && (
            <MultiFilterPill
              label={f.rider}
              allLabel={f.allRiders}
              selectedLabel={f.selected}
              value={riderFilter}
              onChange={setRiderFilter}
              options={riders.map((r) => ({ value: r, label: r }))}
            />
          )}
          {bikes.length > 0 && (
            <MultiFilterPill
              label={f.bike}
              allLabel={f.allBikes}
              selectedLabel={f.selected}
              value={bikeFilter}
              onChange={setBikeFilter}
              options={bikes.map((b) => ({
                value: b.bikeId!,
                label: b.bikeName!,
              }))}
            />
          )}
          {showSetup && (
            <MultiFilterPill
              label={f.setup}
              allLabel={f.allSetups}
              selectedLabel={f.selected}
              value={setupFilter}
              onChange={setSetupFilter}
              options={[
                ...setupGroups.map((g) => ({
                  value: g.letter,
                  label: t.snapshots.view.setupLetter(g.letter),
                  detail: g.summary || undefined,
                })),
                ...(unsetCount > 0 ? [{ value: "none", label: f.noSetup }] : []),
              ]}
            />
          )}
          {showLimit && (
            <FilterPill
              label={f.show}
              value={limit}
              onChange={(v) => setLimit(v as "10" | "20" | "all")}
            >
              <option value="10">{f.top(10)}</option>
              <option value="20">{f.top(20)}</option>
              <option value="all">{f.showAll}</option>
            </FilterPill>
          )}
          {showOrder && (
            <FilterPill
              label={f.order}
              value={sort}
              onChange={(v) => setSort(v as "date" | "time" | "setup")}
            >
              <option value="date">{f.newestFirst}</option>
              <option value="time">{f.fastestFirst}</option>
              {setupGroups.length > 0 && (
                <option value="setup">{f.groupedBySetup}</option>
              )}
            </FilterPill>
          )}
        </div>
      )}

      {pending > 0 && (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {t.snapshots.view.reading(
            candidates.length - pending + 1,
            candidates.length,
          )}
        </p>
      )}
      {failed.map((c) => (
        <p key={c.id} role="alert" className="text-sm text-destructive">
          {c.name}: {(loaded.get(c.id) as { message: string }).message}
        </p>
      ))}
      {referenceLost && (
        <p className="text-sm text-muted-foreground">
          {t.snapshots.view.referenceLost}
        </p>
      )}

      <div
        ref={listRef}
        onPointerMove={readFocus}
        onPointerLeave={clearFocus}
        className={cn(
          "relative isolate overflow-hidden rounded-lg bg-card",
          DARK_CARD_HAIRLINE,
        )}
      >
        {referenceShown && (
          <SnapshotPassLine
            row={reference}
            reference={null}
            columns={columns}
            setupLetter={letterOf(reference)}
            pinned
            focusKey={focus?.key ?? null}
            focusTinted={focus != null && !focus.aligned}
            focusBand={band}
            focusBandOn={focus?.aligned ?? false}
          />
        )}
        {others.map((row) => (
          <SnapshotPassLine
            key={`${row.session.id}:${row.index}`}
            row={row}
            reference={reference}
            columns={columns}
            setupLetter={letterOf(row)}
            focusKey={focus?.key ?? null}
            focusTinted={focus != null && !focus.aligned}
            focusBand={band}
            focusBandOn={focus?.aligned ?? false}
          />
        ))}
        {pending === 0 && rows.length === 0 && (
          <p className="px-5 py-6 text-sm text-muted-foreground sm:p-8">
            {t.snapshots.view.noSessions}
          </p>
        )}
        {pending === 0 && rows.length > 0 && others.length === 0 && (
          <p className="border-t border-border px-5 py-5 text-sm text-muted-foreground sm:px-8">
            {rows.length === 1
              ? t.snapshots.view.onlyReference
              : t.snapshots.view.noOtherWithFilters}
          </p>
        )}
      </div>

      {/* The replay of the passes on show (by request, 2026-10-28) — the
          reference's alone too, when no other pass is there (2026-11-06):
          a run is worth seeing replayed on its own. */}
      {pending === 0 &&
        mapData &&
        simulated.length > 0 &&
        SIMULATED_KINDS.has(snapshot.definition.kind) && (
          <ImuSnapshotSimulation
            passes={simulated}
            surroundings={mapData.surroundings}
            notShown={notSimulated}
            kind={snapshot.definition.kind}
            trackName={referenceTrackName}
            placeGps={referenceGps}
          />
        )}
    </div>
  );
}

/** A time as a stopwatch reads it, "00:30.000" (2026-10-28). */
function stopwatch(ms: number): string {
  return formatRunTime(ms).padStart(9, "0");
}

/** A filter as a pill, "Rider: All" (by request, 2026-10-28): the label
 * outside the list, the chosen option beside it, our chevron at the end. */
function FilterPill({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="relative inline-flex h-12 max-w-full items-center rounded-full bg-card pl-5 text-sm focus-within:ring-3 focus-within:ring-ring/50">
      <span className="shrink-0 text-muted-foreground">{label}:</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        // As wide as the chosen option, not the longest (field-sizing,
        // where the browser has it; elsewhere the longest, capped).
        className="h-full max-w-56 min-w-0 cursor-pointer appearance-none truncate bg-transparent pr-12 pl-1 text-foreground outline-none [field-sizing:content]"
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute top-1/2 right-5 size-4 -translate-y-1/2"
        aria-hidden
      />
    </label>
  );
}

/**
 * A filter pill that takes several values (by request, 2026-11-09): the same
 * pill as FilterPill — "Rider: All" — opening a list of checkboxes instead
 * of a native select, which can only hold one. Nothing ticked is "All", and
 * "All" in the list clears the ticks. The pill names the one value ticked,
 * or how many.
 */
function MultiFilterPill({
  label,
  allLabel,
  selectedLabel,
  value,
  onChange,
  options,
}: {
  label: string;
  allLabel: string;
  selectedLabel: (n: number) => string;
  value: string[];
  onChange: (value: string[]) => void;
  options: { value: string; label: string; detail?: string }[];
}) {
  // A value no longer on offer (its pass went away) does not count.
  const chosen = value.filter((v) => options.some((o) => o.value === v));
  const shown =
    chosen.length === 0
      ? allLabel
      : chosen.length === 1
        ? options.find((o) => o.value === chosen[0])!.label
        : selectedLabel(chosen.length);
  const toggle = (v: string) =>
    onChange(chosen.includes(v) ? chosen.filter((x) => x !== v) : [...chosen, v]);
  return (
    <Popover>
      <PopoverTrigger
        className="relative inline-flex h-12 max-w-full cursor-pointer items-center rounded-full bg-card pr-12 pl-5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="shrink-0 text-muted-foreground">{label}:</span>
        <span className="ml-1 max-w-56 min-w-0 truncate text-foreground">
          {shown}
        </span>
        <ChevronDown
          className="pointer-events-none absolute top-1/2 right-5 size-4 -translate-y-1/2"
          aria-hidden
        />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto max-w-80 min-w-56 p-2">
        <div role="group" aria-label={label} className="flex flex-col">
          <MultiFilterOption
            checked={chosen.length === 0}
            label={allLabel}
            onToggle={() => onChange([])}
          />
          <div className="my-1 h-px bg-border" />
          {options.map((o) => (
            <MultiFilterOption
              key={o.value}
              checked={chosen.includes(o.value)}
              label={o.label}
              detail={o.detail}
              onToggle={() => toggle(o.value)}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function MultiFilterOption({
  checked,
  label,
  detail,
  onToggle,
}: {
  checked: boolean;
  label: string;
  detail?: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onToggle}
      className="flex w-full cursor-pointer items-start gap-3 rounded-[10px] px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
    >
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-[5px] border transition-colors",
          checked
            ? "border-foreground bg-foreground text-background"
            : "border-input",
        )}
      >
        {checked && <Check className="size-3" strokeWidth={3} />}
      </span>
      <span className="min-w-0">
        <span className="block truncate">{label}</span>
        {detail && (
          <span className="block truncate text-xs text-muted-foreground">
            {detail}
          </span>
        )}
      </span>
    </button>
  );
}

/** The kinds the simulation is shown for — corners on a map, jumps from
 * the side (2026-10-29); not brakings or rough sections, for now. */
const SIMULATED_KINDS = new Set<SnapshotKind>(["curve", "jump"]);

/** How much trail the simulation draws either side of the stretch, m. */
const SIMULATION_SURROUNDINGS_M = 60;

const rowKey = (sessionId: string, index: number) => `${sessionId}:${index}`;

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** A Snapshot page has no bike at hand to name the dampers after; the
 * setup's popover says "Fork" and "Shock" and nothing more. */
const NO_DAMPER_NAMES = { fork: null, shock: null };

/** The speeds that read as one movement — in, the slowest, out — and so
 * share a cell, with arrows between them. The other figures stand alone. */
const SPEED_FLOW = new Set(["entry", "min", "exit"]);

function statCells(columns: Column[]): (Column | Column[])[] {
  const cells: (Column | Column[])[] = [];
  for (const column of columns) {
    const last = cells[cells.length - 1];
    if (SPEED_FLOW.has(column.key) && Array.isArray(last)) last.push(column);
    else cells.push(SPEED_FLOW.has(column.key) ? [column] : column);
  }
  return cells;
}

/**
 * One pass through the gates, as the supplied layout draws it
 * (2026-09-14): a section ruled off from the next on a phone (no rule on
 * a desktop, by request the same day), with no card of its own, in two
 * columns — on the left the name, when in the recording, the
 * pills (the reference's, a stop, the setup's letter with the whole setup
 * on a click, the knobs that moved against the reference) and when and by
 * whom it was ridden; on the right the figures, in a box of cells, each
 * with its difference to the reference in a black pill.
 *
 * Two container queries, each on the room it is about: the section's for
 * the columns (side by side from 1030px, stacked below), and the right
 * column's own for the box (one line of cells from 720px, wrapped below).
 * 720 is what a curve's six cells need at the figures' and pills' size
 * (~712px, measured 2026-09-14 with 12px pills); 1030 is that plus the
 * left column and the gap.
 * So the box never has to guess how wide the left column is.
 */
/** How many setup changes a pass shows before the "…". */
const SETUP_CHANGES_SHOWN = 2;
const SETUP_CHANGE_PILL =
  "rounded-full border border-foreground bg-card px-2 py-0.5 font-medium text-foreground tabular-nums";

export function SnapshotPassLine({
  row,
  reference,
  columns,
  setupLetter = null,
  pinned = false,
  focusKey = null,
  focusTinted = false,
  focusBand = null,
  focusBandOn = false,
}: {
  row: SnapshotPassRow;
  /** What the figures are compared with; null on the reference itself. */
  reference: SnapshotPassRow | null;
  columns: Column[];
  /** The letter of this pass's setup among the Snapshot's (A, B, C…);
   * null when it has none, or when the caller does not letter them. */
  setupLetter?: string | null;
  pinned?: boolean;
  /** The column the mouse is over on the page, null for none — see the
   * hover isolation in ImuSnapshotView. */
  focusKey?: string | null;
  /** Tint the hovered column's cells here, because the page could not
   * draw one band across the passes (the columns do not line up). */
  focusTinted?: boolean;
  /** Where the hovered column's band sits in this pass's figures column,
   * px — the last place it stood, so it can fade out there. */
  focusBand?: { left: number; width: number } | null;
  /** Whether the band is showing. */
  focusBandOn?: boolean;
}) {
  const t = useProDict();
  const locale = useProLocale();
  const { session, metrics } = row;
  const sameSpeed =
    reference != null && reference.metrics.speedSource === metrics.speedSource;
  // Against a reference that has a setup, the knobs that moved, each in
  // its own chip. Same numbers as the reference is said in words, so a
  // silent row never means "unknown".
  const setupChanges =
    reference?.session.setup && session.setup
      ? setupDiff(reference.session.setup, session.setup, locale)
      : [];
  const setupTitle = t.snapshots.view.setupLetter(setupLetter);
  // A figure cell's part in the hover isolation: faded when another
  // column has the mouse, tinted when it has it and there is no band.
  const focusClass = (colKey: string) =>
    cn(
      "transition-[opacity,background-color] duration-150",
      focusKey != null && focusKey !== colKey && "opacity-50",
      focusTinted && focusKey === colKey && "bg-background/60",
    );
  return (
    <div
      className={cn(
        "@container/pass flex min-h-[180px] flex-col px-5 py-5 sm:p-8",
        // Ruled off from the pass above at every width: on a desktop the
        // passes are a table's rows (by request, 2026-10-29, from a sketch).
        !pinned && "border-t border-border",
      )}
    >
      <div className="flex flex-1 flex-col gap-4 @min-[1030px]/pass:flex-row @min-[1030px]/pass:items-stretch @min-[1030px]/pass:gap-6">
        <div className="min-w-0 @min-[1030px]/pass:w-[280px] @min-[1030px]/pass:shrink-0">
          <Link
            href={`/pro/sessoes/${session.id}`}
            className="text-lg font-semibold underline-offset-2 hover:underline"
          >
            {session.name}
          </Link>
          {/* Where the pass sits in its recording: the two gates' instants
              on the session's clock (trimmed, when it is), so it can be found
              on the analysis plot — by request, 2026-09-14. */}
          <p
            className="text-sm text-muted-foreground tabular-nums"
            title={t.snapshots.view.dayAndGatesTitle}
          >
            {formatDate(session.createdAt, locale)} ·{" "}
            {row.count > 1 &&
              `${t.snapshots.view.passOf(row.index, row.count)} · `}
            {t.snapshots.view.between(
              formatSessionTime(row.pass.entryMs),
              formatSessionTime(row.pass.exitMs),
            )}
          </p>
          {/* Who rode it and on what, right under the day and the gates'
              times — the group was dropped (by request, 2026-09-14). */}
          {[session.riderName, session.bikeName].some(Boolean) && (
            <p className="text-sm text-muted-foreground">
              {[session.riderName, session.bikeName]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            {pinned && (
              <span className="rounded-full border border-foreground bg-foreground px-2 py-0.5 font-medium text-background">
                {t.snapshots.view.referencePill}
              </span>
            )}
            {metrics.stopped && (
              <span className="rounded-full border border-transparent bg-[#FFEEBE] px-2 py-0.5 font-medium text-[#5b4a00] dark:bg-[#FFEEBE]/15 dark:text-[#F7E4AA]">
                {t.snapshots.view.stopped}
              </span>
            )}
            {session.setup ? (
              // The whole setup on a click — the list the compare page's
              // popover shows — so the numbers stay one tap away instead of
              // taking a line of their own. A popover and not a tooltip:
              // this is read on a phone too.
              <Popover>
                <PopoverTrigger
                  aria-label={t.snapshots.view.setupFull(setupTitle)}
                  className="cursor-pointer rounded-full border border-foreground bg-foreground px-2 py-0.5 font-medium text-background outline-none transition-opacity hover:opacity-85 focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  {setupTitle}
                </PopoverTrigger>
                <PopoverContent align="start" className="w-72 p-4">
                  <ImuSetupDetails
                    title={setupTitle}
                    setup={session.setup}
                    note={session.setupNote}
                    labels={NO_DAMPER_NAMES}
                  />
                </PopoverContent>
              </Popover>
            ) : (
              <span className="text-muted-foreground">
                {t.snapshots.view.noSetupRecorded}
              </span>
            )}
            {/* Two changes on the line and the rest behind a "…" (by
                request, 2026-10-28): a setup that moved every knob took
                four lines of pills over the figures. */}
            {setupChanges.slice(0, SETUP_CHANGES_SHOWN).map((change) => (
              <span key={change.label} className={SETUP_CHANGE_PILL}>
                {formatSetupChange(change, locale)}
              </span>
            ))}
            {setupChanges.length > SETUP_CHANGES_SHOWN && (
              <Popover>
                <PopoverTrigger
                  aria-label={t.snapshots.view.moreChanges(
                    setupChanges.length - SETUP_CHANGES_SHOWN,
                  )}
                  className={cn(
                    SETUP_CHANGE_PILL,
                    "cursor-pointer outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50",
                  )}
                >
                  …
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  className="flex w-auto max-w-80 flex-wrap gap-1.5 p-3 text-xs"
                >
                  {setupChanges.slice(SETUP_CHANGES_SHOWN).map((change) => (
                    <span key={change.label} className={SETUP_CHANGE_PILL}>
                      {formatSetupChange(change, locale)}
                    </span>
                  ))}
                </PopoverContent>
              </Popover>
            )}
            {reference?.session.setup &&
              session.setup &&
              setupChanges.length === 0 && (
                <span className="text-muted-foreground">
                  {t.snapshots.view.sameAsReference}
                </span>
              )}
          </div>
        </div>

        <div
          data-pass-figures
          // Side by side, the figures reach the row's top, bottom and right
          // edges — through the pass's 32 px padding — so their rules run
          // the row's full height, as a table's (2026-10-29).
          className="@container relative flex min-w-0 flex-1 flex-col @min-[1030px]/pass:-my-8 @min-[1030px]/pass:-mr-8"
        >
          {/* This pass's stretch of the hovered column's band: the column's
              width plus its right rule, the figures' height and 20–22 px
              more at each end, into the pass's padding but short of its
              edge, so each pass's stretch stands on its own. Drawn here and not once over the list, because each pass
              and each figures column is a container, and a container paints
              as one piece — only inside it can the band go over the boxes'
              lines (it is opaque, and covers them) and under the figures
              (lifted above it with z-10). A light rule on each side, the
              boxes' own, so its edges read as drawn. Rounded, 12 px like the
              setups table's band, on all four corners (by request,
              2026-09-27). Kept mounted and faded, so it leaves where it stood instead of jumping. */}
          <div
            aria-hidden
            className={cn(
              "imu-focus-band pointer-events-none absolute rounded-[12px] -inset-y-5 border-x border-border transition-[left,width,opacity] duration-150 sm:-inset-y-[22px] @min-[1030px]/pass:inset-y-0 @min-[1030px]/pass:rounded-none",
              focusBandOn ? "opacity-100" : "opacity-0",
            )}
            style={focusBand ?? undefined}
          />
          {/* The figures, in a box of cells ruled apart. With 720px of this
              column's room or more they all stand on one line and share it,
              the speeds' cell half again as wide as the others. Narrower,
              the cells keep a width and wrap onto more rows, growing to fill
              each. The rules are each cell's own top and left edge, the
              first row's and column's tucked under the box's clipped rim, so
              a wrapped row is ruled like the first. Beside the left column
              the box stretches to the pass's full height, pills or none
              (by request, 2026-09-14), the figures centred in it. */}
          {/* Side by side, no box: the cells' own left rules divide the
              columns, and the row's rules close them (2026-10-29). */}
          <div className="flex w-fit max-w-full flex-1 flex-col overflow-hidden rounded-[14px] border border-border @min-[720px]:w-full @min-[1030px]/pass:rounded-none @min-[1030px]/pass:border-0">
            <div className="-mt-px -ml-px flex flex-1 flex-wrap @min-[720px]:flex-nowrap @min-[1030px]/pass:mt-0 @min-[1030px]/pass:ml-0 @min-[1030px]/pass:[&>*]:border-t-0 @min-[1030px]/pass:[&>*:first-child]:border-l-0">
              {statCells(columns).map((cell) =>
                Array.isArray(cell) ? (
                  <div
                    key={cell.map((c) => c.key).join("-")}
                    data-stat-col={cell.map((c) => c.key).join("-")}
                    className={cn(
                      "flex w-[300px] grow items-center justify-center border-t border-l border-border px-3 py-3.5 @min-[720px]:w-auto @min-[720px]:flex-[1.5] @min-[720px]:px-6",
                      focusClass(cell.map((c) => c.key).join("-")),
                    )}
                  >
                    <div className="flex items-start gap-2 sm:gap-3">
                      {cell.map((column, i) => (
                        <Fragment key={column.key}>
                          {i > 0 && <FlowArrow />}
                          <PassStat
                            column={column}
                            row={row}
                            reference={reference}
                            sameSpeed={sameSpeed}
                          />
                        </Fragment>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div
                    key={cell.key}
                    data-stat-col={cell.key}
                    className={cn(
                      "flex w-[140px] grow items-center justify-center border-t border-l border-border px-4 py-3.5 @min-[720px]:w-auto @min-[720px]:flex-1 @min-[720px]:px-3",
                      focusClass(cell.key),
                    )}
                  >
                    <PassStat
                      column={cell}
                      row={row}
                      reference={reference}
                      sameSpeed={sameSpeed}
                    />
                  </div>
                ),
              )}
            </div>
          </div>
          {reference != null && !sameSpeed && (
            <p className="relative z-10 mt-2 text-xs text-muted-foreground">
              {t.snapshots.view.speedOtherWay(
                metrics.speedSource === "gps"
                  ? t.snapshots.view.speedSourceGps
                  : t.snapshots.view.speedSourceFused,
              )}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * One figure of a pass: its label, the value with its unit, and — against
 * the reference — the difference in a pill whose colours carry the
 * verdict: a black pill with the brand green where better, a black pill
 * with the lab's red where worse, and a clear pill with a black outline
 * where the metric has no better direction or the gap is inside the tie
 * ("≈") — by request, 2026-09-14. The black pills carry the same outline
 * in their own colour, so both kinds are the same size.
 */
function PassStat({
  column,
  row,
  reference,
  sameSpeed,
}: {
  column: Column;
  row: SnapshotPassRow;
  reference: SnapshotPassRow | null;
  sameSpeed: boolean;
}) {
  const t = useProDict();
  const locale = useProLocale();
  const value = column.value(row.metrics);
  const refValue = reference ? column.value(reference.metrics) : null;
  const comparable =
    reference != null &&
    value != null &&
    refValue != null &&
    (!column.speed || sameSpeed);
  const diff = comparable ? value! - refValue! : null;
  const tone = diff != null ? toneOf(column, diff) : null;
  return (
    <div className="relative z-10 flex min-w-0 flex-col items-center text-center">
      <p className="text-xs leading-tight whitespace-nowrap text-foreground">
        {t.snapshots.columns[column.label]}
      </p>
      <p className="text-base leading-tight font-semibold whitespace-nowrap tabular-nums">
        {value == null ? "—" : proNumber(value, locale, column.digits)}
        {value != null && column.unit && (
          <span className="ml-1 text-sm font-normal text-foreground">
            {column.unit}
          </span>
        )}
      </p>
      {column.note?.(row.metrics) && (
        <p className="mt-0.5 text-xs leading-tight whitespace-nowrap text-muted-foreground">
          {t.snapshots.view.firstWheel[column.note(row.metrics)!]}
        </p>
      )}
      {diff != null && tone && (
        <span
          title={tone === "tie" ? t.snapshots.view.tieTitle : undefined}
          className={cn(
            "mt-1.5 rounded-full border border-foreground px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap tabular-nums",
            tone === "better" &&
              "bg-foreground text-primary dark:border-[#34373d] dark:bg-[#34373d]",
            tone === "worse" &&
              "bg-foreground text-[#FF5A39] dark:border-[#34373d] dark:bg-[#34373d]",
            (tone === "neutral" || tone === "tie") &&
              "bg-transparent text-foreground",
          )}
        >
          {tone === "tie" ? "≈" : signed(diff, column.digits, locale)}
        </span>
      )}
    </div>
  );
}

/** The arrow between two speeds of the flow: the label row left blank,
 * the arrow on the figures' own line. */
function FlowArrow() {
  return (
    <span aria-hidden className="relative z-10 flex flex-col items-center">
      <span className="invisible text-xs leading-tight">·</span>
      <span className="flex h-[1.25em] items-center text-base">
        <ArrowRight className="size-3.5 text-foreground" strokeWidth={2.5} />
      </span>
    </span>
  );
}

/** Rename and delete, behind the three dots in the header's corner. */
function SnapshotSettings({
  id,
  name,
  afterDeleteHref,
}: {
  id: string;
  name: string;
  /** Where a deleted Snapshot leaves the reader: the report it came from. */
  afterDeleteHref: string;
}) {
  const router = useRouter();
  const t = useProDict();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (busy || !draft.trim() || draft.trim() === name) return;
    setBusy(true);
    setError(null);
    const result = await renameImuSnapshot({ snapshotId: id, name: draft });
    if (result.status === "error") {
      setBusy(false);
      setError(result.message);
      return;
    }
    setOpen(false);
    setBusy(false);
    router.refresh();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setDraft(name);
          setBusy(false);
          setError(null);
        }
      }}
    >
      <DialogTrigger
        aria-label={t.snapshots.view.settings.title}
        className="flex size-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <Ellipsis className="size-5" />
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.snapshots.view.settings.title}</DialogTitle>
          <DialogDescription className="mt-1">
            {t.snapshots.view.settings.description}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="snapshot-rename">
              {t.snapshots.view.settings.name}
            </Label>
            <Input
              id="snapshot-rename"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button
            type="submit"
            className="w-full"
            variant="inverted"
            disabled={busy || !draft.trim() || draft.trim() === name}
          >
            {busy ? t.common.saving : t.common.save}
          </Button>
        </form>
        <div className="border-t border-border pt-4">
          <ConfirmActionButton
            action={async () => {
              const result = await deleteImuSnapshot(id);
              if (result.status === "error") {
                setError(result.message);
                return;
              }
              router.push(afterDeleteHref);
            }}
            title={t.snapshots.view.settings.deleteTitle}
            description={t.snapshots.view.settings.deleteDescription}
            confirmLabel={t.common.delete}
            cancelLabel={t.common.cancel}
            triggerContent={
              <>
                <Trash2 className="size-4" />
                {t.snapshots.view.settings.deleteSnapshot}
              </>
            }
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

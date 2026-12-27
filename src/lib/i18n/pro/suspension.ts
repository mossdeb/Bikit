import type {
  SuspensionAnalysisResult,
  SuspensionSide,
  Strength,
  ZeroState,
} from "@/lib/imu/suspension-analysis";
import type { OptionalWhen, SuspensionKnob } from "@/lib/imu/suspension-advice";
import type { BalanceStep } from "@/lib/imu/suspension-balance";

type NoneReason = Extract<
  SuspensionAnalysisResult,
  { status: "none" }
>["reason"];

/** The limits the documentation states, written in the reader's numbers. */
export type SuspensionDocLimits = Record<
  | "bottomPct"
  | "manyBottoms"
  | "lowRidePct"
  | "impactG"
  | "stillMm"
  | "chatterG"
  | "stillSeconds"
  | "largeHitPct"
  | "packedRuns"
  | "minBrakings"
  | "deepDivePct"
  | "zeroValidMm"
  | "zeroInvalidMm"
  | "lowSpeed"
  | "minPeaks"
  | "gapS",
  string
>;

/** The session's Suspensão tab (2026-12-24). The end's name is a parameter
 * wherever a sentence speaks of it: the same card reads a fork or a shock. */
const en = {
  sides: { fork: "Fork", shock: "Shock" } as Record<SuspensionSide, string>,
  pickSide: "Fork or shock",
  notRecorded: "not recorded",
  none: {
    title: (s: SuspensionSide): string =>
      s === "fork" ? "The fork cannot be read" : "The shock cannot be read",
    reasons: {
      "no-signal":
        "The sensor sat on one end of its range for the whole session. Check the cable and how the rod is attached.",
      infrared:
        "Too many of the infrared sensor's readings fell outside the distances it can measure (40 to 310 mm). Check how the sensor and its target are mounted.",
      "no-scale": "The file does not say how long the sensor is.",
      "no-calibration":
        "The logger was not calibrated for this sensor, so there is no zero to measure the travel from. Calibrate it before the next ride.",
      short: "The recording is too short to analyse.",
    } as Record<NoneReason, string>,
  },
  details: "Details",
  /** The card on both ends (2026-12-25). */
  /** The answer first; the figures wait behind "details". */
  balance: {
    title: "Balance",
    estimate: "Estimate",
    notReliable: "Not reliable",
    /** By the end furthest from its own SAG. */
    answer: {
      fork: { low: "Front sitting low", high: "Front riding high" },
      shock: { low: "Rear sitting low", high: "Rear riding high" },
    },
    even: "Balanced",
    evenText: "The front and the rear sat alike, against each one's SAG.",
    /** In three parts: the middle one is set apart. */
    deeper: (s: SuspensionSide, points: string): [string, string, string] =>
      s === "shock"
        ? ["The rear rode ", `${points}% of travel deeper`, " than the front."]
        : ["The front rode ", `${points}% of travel deeper`, " than the rear."],
    feel: {
      shock: "It usually feels like a light front in the turns.",
      fork: "It usually feels like nervous steering and a loose rear under braking.",
    },
    noSag: "SAG missing",
    noSagText: (s: SuspensionSide, points: string): string =>
      `The ${s} sat ${points}% of travel deeper, but without both SAGs there is no telling whether that is expected.`,
    unreliable: "No reliable reading",
    unreliableText: "The balance cannot be judged in this session.",
    points: (n: string): string => `${n}% of travel`,
    headAngle: "Head angle while riding",
    /** `by` null when it is the SAG's own. */
    headAngleText: (
      by: string | null,
      slacker: boolean,
      sag: string,
    ): string =>
      by == null
        ? `The same as at SAG (${sag}).`
        : `${by} ${slacker ? "slacker" : "steeper"} than at SAG (${sag}).`,
    noHeadAngle:
      "Fill in the frame's geometry in the Bike setup to see the head angle.",
    scale: { fork: "Front deeper", shock: "Rear deeper" },
    nearSag: "Near its SAG",
    offSag: (deeper: boolean, points: string): string =>
      `${deeper ? "+" : "−"}${points}% of travel from its SAG`,
    /** Measure before changing, since a wrong SAG makes up a difference by
     * itself. Admin view only. */
    measure: (s: SuspensionSide): string => `Measure the ${s}'s SAG again.`,
    measureWhy: (off: BalanceStep["sagOff"], sag: string): string =>
      off
        ? `${sag} is ${off} and may be making up the difference.`
        : `Confirm the ${sag} before changing the setup.`,
    /** What a reading waits for. */
    fillSag: "Fill in both SAGs.",
    fillSagText: "They are in the Bike setup.",
    calibrate: (s: SuspensionSide): string => `Calibrate the ${s}.`,
    calibrateText: "Then ride again.",
    details: "See details",
    hideDetails: "Hide details",
    usual: "Usual position",
    used: "Travel used",
    howTo: "Shares of each one's travel. The mark on each bar is its SAG.",
    then: (s: BalanceStep, sag: string): string =>
      `If the ${sag} SAG holds, try ${
        s.coil
          ? `a ${s.firmer ? "stiffer" : "softer"} spring`
          : `${s.firmer ? "more" : "less"} pressure`
      } at the ${s.side === "fork" ? "front" : "rear"}.`,
    zero: (s: SuspensionSide, state: ZeroState): string =>
      ({
        valid: "",
        corrected: `The ${s}'s zero was corrected and is still to confirm.`,
        estimated: `The ${s}'s zero is an estimate.`,
        invalid: `The ${s}'s zero is not reliable: calibrate it and ride again.`,
      })[state],
  },
  /** An infrared sensor that lost the suspension past its table. */
  beyond: {
    orMore: "or more",
    title: (n: number): string =>
      `The sensor went out of range ${n === 1 ? "once" : `${n} times`}.`,
    text: (s: SuspensionSide, mm: string): string =>
      `It does not measure past ${mm} mm here: the ${s} may have bottomed out.`,
    show: "See the moments",
    hide: "Hide the moments",
    open: (time: string): string => `Open RAW at ${time}`,
    touches: "touches of the bottom, not measured",
    support:
      "The sensor went out of range, so there is no telling whether it bottomed out.",
    unread: "not measured",
    zones: "The sensor does not reach the end of the travel",
    seen: (used: string): string =>
      `It used ${used} of the travel; the sensor could not see the rest.`,
  },
  kpi: {
    used: "Travel used",
    usedOf: (mm: string, travel: string) => `${mm} of ${travel} mm`,
    noTravel: "Fill in the travel in the Bike setup",
    common: "Most common position",
    commonHint: "Half of the time it was above this position, half below",
    commonPct: (pct: string) => `${pct} of the travel`,
    setupSag: (pct: string) => `Setup SAG ${pct}`,
    compression: "Peak compression",
    rebound: "Peak rebound",
    at: (time: string) => `at ${time}`,
    calibration: "Calibration",
    states: {
      valid: "Valid",
      corrected: "Corrected",
      estimated: "Estimated",
      invalid: "Invalid",
    },
    ofTravel: (pct: string) => `${pct} of the travel`,
    zero: {
      valid: "no offset detected",
      corrected: "zero still to confirm",
      estimated: "zero still to confirm",
      invalid: "calibrate again",
    },
    /** A linear sensor's zero, corrected by what the jumps showed. */
    zeroJumps: (flights: number): string => `read from ${flights} jumps`,
    /** An infrared sensor's zero: where it came from. */
    zeroFrom: (flights: number): string =>
      flights > 0
        ? `to the target when extended, read from ${flights} jumps`
        : "to the target when extended, from the furthest readings",
  },
  /** The tab's "Documentação" (by request, 2026-12-25): what each card
   * reads and how. The limits come from the code that applies them. */
  docs: {
    button: "Documentation",
    title: "Suspension documentation",
    subtitle: "What each reading means and how the app gets to it",
    signals: {
      title: "How it behaved",
      subtitle: "What the cards look for, and what they suggest",
    },
    support: (s: SuspensionSide, l: SuspensionDocLimits) => [
      `Whether the ${s} holds the bike up without sinking too far. It counts how many times it reached the bottom, from ${l.bottomPct}% of the travel up, and compares its usual position with the SAG.`,
      `A touch or two of the bottom in a session is normal. From ${l.manyBottoms} touches, or when it usually sits ${l.lowRidePct} points of the travel below the SAG, the app suggests more support.`,
    ],
    impacts: (s: SuspensionSide, l: SuspensionDocLimits) => [
      `How many of the hits above ${l.impactG} G the ${s} absorbed. A hit with under ${l.stillMm} mm of compression counts as one it barely moved in.`,
      `The accelerometer sits on the frame, so some of those hits may come from the ${s === "fork" ? "rear" : "front"} wheel.`,
    ],
    vibrations: (s: SuspensionSide, l: SuspensionDocLimits) => [
      `The seconds with high Chatter, from ${l.chatterG} G, in which the ${s} hardly moved. It may be friction, or too much low-speed compression.`,
      `From ${l.stillSeconds} seconds the app suggests opening the low-speed compression (LSC).`,
    ],
    recovery: (s: SuspensionSide, l: SuspensionDocLimits) => [
      `How long the ${s} takes to give back half of each hit. The large ones compress it by ${l.largeHitPct}% of the travel or more. The ground counts too: compare the times with other runs of the same track.`,
      `Packing: over several hits in a row it does not extend in time and stays more and more compressed, with less travel left for the next one. In ${l.packedRuns} sequences or more, and a third of them, the app suggests a faster rebound: the high-speed one (HSR) when the large hits take much longer than the small ones, the low-speed one (LSR) otherwise.`,
      `Bounce: it comes back past its position and compresses again with no new hit. It points to a rebound that is too fast.`,
    ],
    braking: (l: SuspensionDocLimits) => [
      "How much further the fork sinks during each braking than in the second before. The slope of the ground counts too.",
      `The app only suggests a change from ${l.minBrakings} brakings, with a dive of ${l.deepDivePct}% of the travel or more.`,
    ],
    numbers: {
      title: "The figures at the top",
      subtitle: "The whole session in five readings",
      entries: (s: SuspensionSide, l: SuspensionDocLimits) => [
        {
          title: "Travel used",
          text: `The deepest the ${s} went, against the travel in the Bike setup.`,
        },
        {
          title: "Most common position",
          text: "The position with half of the time above and half below. Moving, it should not be far from the SAG.",
        },
        {
          title: "Maximum compression and rebound",
          text: `The highest speeds the ${s} closed and opened at. High speed alone is not a reason to change the setup.`,
        },
        {
          title: "Calibration",
          text: `How far the zero is from full extension, read from the jumps when there are at least three. Up to ${l.zeroValidMm} mm it is valid; up to ${l.zeroInvalidMm} mm the app corrects it; past that there are no suggestions. The infrared sensor has no zero in the file: it is estimated from the jumps, and its speeds are approximate.`,
        },
      ],
    },
    charts: {
      title: "The charts",
      subtitle: "For looking into the detail",
      entries: (s: SuspensionSide, l: SuspensionDocLimits) => [
        {
          title: "Balance",
          text: `Each end's usual position and deepest point, as a share of its travel. A shock usually runs deeper than a fork, so each is read against its own SAG. Less than ${l.lowRidePct}% of travel apart, they rode alike. It needs both zeros to be right.`,
        },
        {
          title: "Travel zones",
          text: `The share of the time the ${s} spent in each part of the travel.`,
        },
        {
          title: "Speeds",
          text: `How the time in movement splits by speed. The line at ${l.lowSpeed} m/s only sorts the data: it does not separate the low- and high-speed circuits.`,
        },
        {
          title: "Hits in a row",
          text: `${l.minPeaks} or more compressions with under ${l.gapS} s between them. The points at the bottom show whether it extended before the next hit.`,
        },
        {
          title: `Frame and ${s}`,
          text: `Sets what the accelerometer felt against what the ${s} did. A strong relation shows the two happened together, not that one caused the other.`,
        },
      ],
    },
    advice: {
      title: "The suggestions",
      subtitle: "A starting point, not a final tune",
      paragraphs: [
        "Change one thing at a time and ride the same track again. The card marked “Try first” comes first; the others only matter if the problem continues.",
        "Clicks count from closed: opening adds clicks, closing takes them away.",
        "The limits on this page are provisional: they were set with few sessions and still have to be confirmed with more riding.",
      ],
    },
  },
  behaviour: {
    title: (s: SuspensionSide) => `How did the ${s} behave?`,
    subtitle: (s: SuspensionSide): string =>
      s === "fork"
        ? "Support, impacts, vibration, recovery and braking"
        : "Support, impacts, vibration and recovery",
    byPriority: "In the order to act on: what to try first comes first",
    support: "Support in the travel",
    touches: (n: number): string =>
      n === 1 ? "touch of the bottom" : "touches of the bottom",
    used: "Travel used",
    usual: "Usual position",
    usualSag: (usual: string, sag: string | null) =>
      sag ? `${usual} · SAG ${sag}` : usual,
    supportBottoms: (s: SuspensionSide, mps: string) =>
      `The ${s} reached the bottom several times, at up to ${mps} m/s: it lacks support.`,
    supportLow: (s: SuspensionSide) =>
      `The ${s} spent the run much deeper than the SAG: it may lack support.`,
    supportFew: (mps: string) =>
      `A touch or two in a session is normal. The fastest came in at ${mps} m/s.`,
    supportNear:
      "It used nearly all of the travel without reaching the bottom.",
    supportFine: (s: SuspensionSide) =>
      `The ${s} did not reach the bottom and sat close to the SAG. No sign of too little support.`,
    supportNoSag:
      "It did not reach the bottom. Fill in the SAG in the Bike setup to compare the position.",
    supportNoTravel:
      "Fill in the travel in the Bike setup to read the support.",
    braking: "Dive under braking",
    diveUnit: "mm deeper",
    diveIn: (n: number, pct: string | null) =>
      `Median of ${n} ${n === 1 ? "braking" : "brakings"}${pct ? ` · ${pct} of the travel` : ""}`,
    diveNone: "The app found no braking it could read in this session.",
    diveFew: (n: number) =>
      `${n === 1 ? "One braking is" : `${n} brakings are`} too few to conclude. The slope counts too.`,
    diveDeep: (s: SuspensionSide) =>
      `The ${s} sinks a lot under braking. The slope counts too.`,
    diveClash:
      "It sinks a lot under braking, but firming up the compression would make the vibration worse. Sort that out first.",
    diveFine: (s: SuspensionSide) => `The ${s} held up well under braking.`,
    calibration: {
      valid: "Calibration valid",
      corrected: "Calibration corrected",
      estimated: "Calibration estimated",
      invalid: "Calibration invalid",
    },
    oneSession: "1 session",
    impacts: "Response to impacts",
    of: (n: string) => `of ${n}`,
    impactsLabel: (mm: string) => `Impacts with under ${mm} mm of compression`,
    impactsStill: (s: SuspensionSide, share: number) =>
      `The ${s} barely moved in ${
        share >= 0.65
          ? "most of the"
          : share >= 0.4
            ? "about half of the"
            : "over a third of the"
      } impacts. Some of them may come from the ${s === "fork" ? "rear" : "front"} wheel.`,
    impactsFine: (s: SuspensionSide) =>
      `The ${s} moved in most of the impacts.`,
    impactsFew: "Too few impacts to see a pattern.",
    vibrations: "Response to vibration",
    seconds: (n: number): string => (n === 1 ? "second" : "seconds"),
    vibrationsLabel: (s: SuspensionSide) =>
      `High vibration with the ${s} barely moving`,
    vibrationsStill:
      "It may be little sensitivity early in the travel. The cause is not confirmed yet.",
    vibrationsFine: (s: SuspensionSide) =>
      `When there was vibration, the ${s} moved with it.`,
    vibrationsNone: "There was hardly any strong vibration in this session.",
    recovery: "Recovery between impacts",
    halfBack: "Time to give back half of the compression",
    hits: { small: "Small hits", large: "Large hits" },
    /** Short (by request, 2026-12-25): the rows above it already give the
     * figures, the packing's too. */
    recoveryLate:
      "It often does not come back in time for the next hit: the rebound may be slow.",
    recoveryLateLarge:
      "It often does not come back in time for the next hit, and the large ones take the longest.",
    recoveryFine: "No sign of a rebound that is too slow or too fast.",
    bounces: "Bounce after the hit",
    bouncesOf: (n: number, of: number) => `${n} of ${of}`,
    recoveryBounces: "It bounces after the hit: the rebound may be too fast.",
    recoveryFew: "Too few hits to measure.",
    first: "Try first",
    then: "Then, if it continues",
    nothing: "No change suggested",
    nothingInvalid: "No suggestion: the calibration is invalid",
    nothingSetup: "Fill in the Bike setup to see a suggestion",
  },
  knobs: {
    pressurePsi: "Pressure",
    compression: "Compression",
    compressionLow: "Low-speed compression (LSC)",
    compressionHigh: "High-speed compression (HSC)",
    rebound: "Rebound",
    reboundLow: "Low-speed rebound (LSR)",
    reboundHigh: "High-speed rebound (HSR)",
  } as Record<SuspensionKnob, string>,
  turn: (knob: SuspensionKnob, up: boolean) =>
    ({
      pressurePsi: up ? "Raise the pressure" : "Lower the pressure",
      compression: up ? "Open the compression" : "Close the compression",
      compressionLow: up
        ? "Open the low-speed compression (LSC)"
        : "Close the low-speed compression (LSC)",
      compressionHigh: up
        ? "Open the high-speed compression (HSC)"
        : "Close the high-speed compression (HSC)",
      rebound: up ? "Open the rebound" : "Close the rebound",
      reboundLow: up
        ? "Open the low-speed rebound (LSR)"
        : "Close the low-speed rebound (LSR)",
      reboundHigh: up
        ? "Open the high-speed rebound (HSR)"
        : "Close the high-speed rebound (HSR)",
    })[knob],
  value: (knob: SuspensionKnob, n: string) =>
    knob === "pressurePsi" ? `${n} psi` : n === "1" ? "1 click" : `${n} clicks`,
  zones: {
    title: "Travel zones",
    subtitle: "Time spent in each zone of the travel, in %",
    sag: (mm: string) => `SAG ${mm} mm`,
    max: (mm: string) => `Max. ${mm} mm`,
    left: (mm: string) => `${mm} mm unused`,
    notBottomed: "It did not bottom out",
    nearBottom: "It used nearly all of the travel",
  },
  speeds: {
    title: "Speeds",
    subtitle: "Moving time by speed, in % (m/s)",
    compression: "Compression",
    rebound: "Rebound",
    low: (c: string, r: string) => `Low speed · ${c} and ${r}`,
    high: (c: string, r: string) => `High speed · ${c} and ${r}`,
    lowShort: (c: string, r: string) => `Low · ${c} and ${r}`,
    highShort: (c: string, r: string) => `High · ${c} and ${r}`,
    over: (v: string) => `over ${v}`,
    note: (s: SuspensionSide) =>
      `The 0.5 m/s only classifies the data. It does not separate the ${s}'s LSC and HSC circuits.`,
  },
  sequence: {
    title: "Hits in a row",
    subtitle: (s: SuspensionSide, from: string, to: string) =>
      `The ${s}'s position from ${from} to ${to}, in mm`,
    empty: "There were no hits in a row in this session.",
    climb: (from: string, to: string, end: string | null) =>
      end == null
        ? `In this sequence the residual compression climbs from ${from} to ${to} mm.`
        : `In this sequence the residual compression climbs from ${from} to ${to} mm up to the largest hits, and only then drops to ${end} mm.`,
    flat: "In this sequence the residual compression does not keep climbing.",
    whole: "In the whole session",
    counts: (n: number, r: number) =>
      `${n} ${n === 1 ? "sequence" : "sequences"}, ${r} ${r === 1 ? "recovery" : "recoveries"}`,
    recovery: "Recovery between impacts",
    recoveryNote: "of the compressed travel",
    time: "Recovery time",
    timeNote: "median from peak to extension",
    residual: "Residual compression",
    residualNote: (pct: string) => `${pct} of the travel, before the next hit`,
    residualNoteNoTravel: "before the next hit",
    packing: "Signs of packing",
    packingOf: (n: number, of: number) =>
      `${n} of ${of} ${of === 1 ? "sequence" : "sequences"}`,
    packingNote: "the residual compression kept climbing",
  },
  largest: {
    title: "Largest compressions",
    subtitle: "Tap one to open it in the RAW tab",
    open: (time: string) => `Open ${time} in RAW`,
  },
  frame: {
    title: (s: SuspensionSide) => `Frame and ${s}`,
    subtitle: (s: SuspensionSide) =>
      `What the accelerometer felt against what the ${s} did`,
    attention: "Cases worth a look",
    pick: "Which comparison",
    tabs: {
      impacts: "Impacts",
      chatter: "Chatter",
      harshness: "Harshness",
      recovery: "Recovery",
    },
    relation: (strength: Strength, r: string) =>
      `${{ weak: "Weak", medium: "Medium", strong: "Strong" }[strength]} relation · ${r}`,
    noRelation: "Too little data",
    impacts: {
      title: "Impacts and compression",
      x: "Impact force (G)",
      y: "Compression (mm)",
      moved: (s: SuspensionSide) => `The ${s} absorbed it`,
      still: (s: SuspensionSide) => `The ${s} barely moved`,
      note: (s: SuspensionSide, n: number, of: number, mm: string) =>
        `${n} of ${of} impacts compressed the ${s} less than ${mm} mm. It may be the ${s === "fork" ? "rear" : "front"} wheel or friction.`,
    },
    chatter: {
      title: (s: SuspensionSide) => `Chatter and ${s} movement`,
      x: "Chatter (G)",
      y: "Fast movement (m/s)",
      moved: (s: SuspensionSide) => `The ${s} followed`,
      still: "Barely moved",
      note: (s: SuspensionSide, n: number) =>
        n === 0
          ? `There was no second with a lot of chatter and the ${s} nearly still.`
          : `In ${n} ${n === 1 ? "second" : "seconds"} there was a lot of chatter and the ${s} barely moved.`,
      outside: (n: number): string =>
        n === 0
          ? ""
          : ` ${n} ${n === 1 ? "second is" : "seconds are"} off the scale.`,
    },
    harshness: {
      title: "Harshness and compression",
      x: "Harshness (×)",
      y: "Compression speed (m/s)",
      fast: "Fast compression",
      slow: "Slow compression",
      weak: (s: SuspensionSide) =>
        `No clear pattern: Harshness alone does not say how fast the ${s} compressed.`,
      clear: (s: SuspensionSide) =>
        `Harshness and the ${s}'s compression speed tended to change together.`,
    },
    recovery: {
      title: "Recovery and rhythm of the impacts",
      x: "Impacts per second",
      y: "Recovery (%)",
      slow: "Spaced",
      fast: "Fast",
      note: (slow: string, fast: string) =>
        `It recovers ${slow} between spaced hits and ${fast} over 5 per second. With less time between hits, recovering less is normal.`,
      few: "Too few cases to compare the two rhythms.",
    },
    foot: (controlled: boolean) =>
      `0 is no relation and 1 is total.${controlled ? " In Chatter and Harshness, with the effect of the bike's speed already taken out." : ""} A relation does not prove the cause.`,
  },
  setup: {
    title: "Setup and suggestions",
    subtitle: (s: SuspensionSide, missing: SuspensionSide | null) =>
      `${s === "fork" ? "Fork" : "Shock"} · based on this session.${missing ? ` No suggestions for the ${missing}, which was not recorded.` : ""}`,
    confidence: "Low confidence · 1 session",
    zero: "zero to confirm",
    open: "Open Bike setup",
    pick: "Which setup",
    tabs: {
      comfortable: "Comfort",
      current: "Current",
      aggressive: "Aggressive",
    },
    comfortable: "More comfortable",
    comfortableNote: "Sensitivity over small bumps",
    aggressive: "More aggressive",
    aggressiveNote: "Support under braking and on hard hits",
    current: "Current",
    first: "Change first",
    sagBecomes: (mm: string, pct: string | null) =>
      `Estimated SAG ≈ ${mm} mm${pct ? ` (${pct})` : ""}`,
    pressureStays: (value: string) => `The pressure stays at ${value}`,
    optional: "Optional changes",
    optionalNote: "One at a time, and only after the first change.",
    forecast: "Expected behaviour",
    forecastWay: {
      more: "Higher",
      less: "Lower",
      unknown: "No forecast",
    } as Record<"more" | "less" | "unknown", string>,
    when: {
      packing: "if the packing continues",
      vibration: "if a lot of vibration still gets through",
      "harsh-hits": "if hard hits feel harsh",
      "full-travel": "if it uses over 90% of the travel",
      "near-bottom": "if it gets close to bottoming out",
    } as Record<OptionalWhen, string>,
    why: "Why?",
    whyComfortable: (s: SuspensionSide, left: string | null) =>
      left == null
        ? `It lets the ${s} move more easily over small bumps, without touching the pressure.`
        : `This session left ${left} mm of travel unused. Try a lower pressure to judge the sensitivity.`,
    whyAggressive: (
      used: string | null,
      pressure: boolean,
      lacking: "bottoms" | "low" | null,
    ) =>
      pressure && lacking === "bottoms"
        ? "It reached the bottom several times: it needs more support."
        : pressure && lacking === "low"
          ? "It sat much deeper than the SAG: more pressure brings it back up."
          : pressure
            ? `It used ${used} of the travel: it needs more support before it bottoms out.`
            : `More support under braking, without touching the pressure${used && !lacking ? `: it only used ${used} of the travel, so there is no reason to firm it up further` : ""}.`,
    seen: "What was seen",
    seenUsed: (pct: string, near: boolean) =>
      near
        ? `It used ${pct} of the travel, nearly all of it.`
        : `It used ${pct} of the travel and did not bottom out.`,
    seenPacking: (n: number, of: number) =>
      n === 0
        ? " No signs of packing."
        : ` In ${n} of ${of} ${of === 1 ? "sequence" : "sequences"} there were signs of packing.`,
    sag: "SAG",
    empty: "This session has no setup filled in for this end.",
    none: "No suggestion with the values in the Bike setup.",
    invalid:
      "No setup suggestions: the zero is off by more than 10 mm. Calibrate the sensor and ride again.",
    foot: "A starting point to test, not a final tune. Make the priority change first and ride the same track; only then try an optional one. Clicks counted from closed. SAG estimated from the pressure.",
    save: "Preview setup",
    saveTitle: "Create a new setup for the bike?",
    saveBody: (change: string) =>
      `It is a copy of this session's setup with one change: ${change}. This session keeps the setup it was ridden with, and the bike's next import starts from the new one.`,
    saveSag:
      " The SAG is left blank, to be measured again with the new pressure.",
    saveConfirm: "Create setup",
    saving: "Saving…",
    cancel: "Cancel",
    saved: "New setup created for the bike.",
    failed: "It could not be saved. Try again.",
    name: (s: SuspensionSide, comfortable: boolean) =>
      `${s === "fork" ? "Fork" : "Shock"} ${comfortable ? "more comfortable" : "more aggressive"}`,
  },
};

const pt: typeof en = {
  sides: { fork: "Garfo", shock: "Amortecedor" },
  pickSide: "Garfo ou amortecedor",
  notRecorded: "não gravado",
  none: {
    title: (s) =>
      s === "fork"
        ? "Não é possível ler o garfo"
        : "Não é possível ler o amortecedor",
    reasons: {
      "no-signal":
        "O sensor ficou encostado a um dos extremos durante toda a sessão. Confirma o cabo e a fixação da haste.",
      infrared:
        "Demasiadas leituras do sensor de infravermelhos ficaram fora das distâncias que ele mede (40 a 310 mm). Confirma a montagem do sensor e do alvo.",
      "no-scale": "O ficheiro não diz qual é o comprimento do sensor.",
      "no-calibration":
        "O logger não foi calibrado para este sensor, por isso não há um zero a partir do qual medir o curso. Calibra-o antes da próxima volta.",
      short: "A gravação é demasiado curta para analisar.",
    },
  },
  details: "Detalhes",
  balance: {
    title: "Equilíbrio",
    estimate: "Estimativa",
    notReliable: "Pouco fiável",
    answer: {
      fork: { low: "Frente afundada", high: "Frente alta" },
      shock: { low: "Traseira afundada", high: "Traseira alta" },
    },
    even: "Equilibrada",
    evenText: "A frente e a traseira andaram iguais, face ao SAG de cada uma.",
    deeper: (s, points) =>
      s === "shock"
        ? [
            "A traseira andou ",
            `${points}% do curso mais funda`,
            " do que a frente.",
          ]
        : [
            "A frente andou ",
            `${points}% do curso mais funda`,
            " do que a traseira.",
          ],
    feel: {
      shock: "Costuma sentir-se como uma frente leve nas curvas.",
      fork: "Costuma sentir-se como uma direção nervosa e uma traseira solta nas travagens.",
    },
    noSag: "Falta o SAG",
    noSagText: (s, points) =>
      `O ${s === "fork" ? "garfo" : "amortecedor"} andou ${points}% do curso mais fundo, mas sem os dois SAG não dá para saber se é o esperado.`,
    unreliable: "Sem leitura fiável",
    unreliableText: "Nesta sessão não dá para avaliar o equilíbrio.",
    points: (n) => `${n}% do curso`,
    headAngle: "Ângulo de direção a andar",
    headAngleText: (by, slacker, sag) =>
      by == null
        ? `Igual ao do SAG (${sag}).`
        : `${by} mais ${slacker ? "aberto" : "fechado"} do que no SAG (${sag}).`,
    noHeadAngle:
      "Preenche a geometria do quadro no Bike setup para ver o ângulo de direção.",
    scale: { fork: "Frente mais funda", shock: "Traseira mais funda" },
    nearSag: "Perto do SAG",
    offSag: (deeper, points) =>
      `${deeper ? "+" : "−"}${points}% do curso face ao SAG`,
    measure: (s) =>
      `Mede de novo o SAG do ${s === "fork" ? "garfo" : "amortecedor"}.`,
    measureWhy: (off, sag) =>
      off
        ? `${sag} é ${off === "low" ? "baixo" : "alto"} e pode exagerar a diferença.`
        : `Confirma os ${sag} antes de mexer no setup.`,
    fillSag: "Preenche os dois SAG.",
    fillSagText: "Estão no Bike setup.",
    calibrate: (s) => `Calibra o ${s === "fork" ? "garfo" : "amortecedor"}.`,
    calibrateText: "Depois volta a andar.",
    details: "Ver detalhes",
    hideDetails: "Esconder detalhes",
    usual: "Posição habitual",
    used: "Curso utilizado",
    howTo: "Percentagens do curso de cada um. A marca em cada barra é o SAG.",
    then: (s, sag) =>
      `Se o SAG de ${sag} se confirmar, experimenta ${
        s.coil
          ? `uma mola mais ${s.firmer ? "dura" : "macia"}`
          : `${s.firmer ? "mais" : "menos"} pressão`
      } ${s.side === "fork" ? "à frente" : "atrás"}.`,
    zero: (s, state) => {
      const end = s === "fork" ? "garfo" : "amortecedor";
      return {
        valid: "",
        corrected: `O zero do ${end} foi corrigido e falta confirmá-lo.`,
        estimated: `O zero do ${end} é uma estimativa.`,
        invalid: `O zero do ${end} não é fiável: calibra-o e volta a andar.`,
      }[state];
    },
  },
  beyond: {
    orMore: "ou mais",
    title: (n) =>
      `O sensor saiu do alcance ${n === 1 ? "uma vez" : `${n} vezes`}.`,
    text: (s, mm) =>
      `Aqui não mede além dos ${mm} mm: o ${s === "fork" ? "garfo" : "amortecedor"} pode ter chegado ao fundo.`,
    show: "Ver os momentos",
    hide: "Esconder os momentos",
    open: (time) => `Abrir o RAW aos ${time}`,
    touches: "toques no fundo, por medir",
    support:
      "O sensor saiu do alcance, por isso não dá para saber se chegou ao fundo.",
    unread: "por medir",
    zones: "O sensor não alcança o fim do curso",
    seen: (used) => `Usou ${used} do curso; o resto o sensor não viu.`,
  },
  kpi: {
    used: "Curso utilizado",
    usedOf: (mm, travel) => `${mm} de ${travel} mm`,
    noTravel: "Preenche o curso no Bike setup",
    common: "Posição mais comum",
    commonHint: "Metade do tempo esteve acima desta posição e metade abaixo",
    commonPct: (pct) => `${pct} do curso`,
    setupSag: (pct) => `SAG do setup ${pct}`,
    compression: "Compressão máxima",
    rebound: "Rebound máximo",
    at: (time) => `aos ${time}`,
    calibration: "Calibração",
    states: {
      valid: "Válida",
      corrected: "Corrigida",
      estimated: "Estimada",
      invalid: "Inválida",
    },
    ofTravel: (pct) => `${pct} do curso`,
    zero: {
      valid: "sem desvio detetado",
      corrected: "falta confirmar o zero",
      estimated: "falta confirmar o zero",
      invalid: "calibra de novo",
    },
    zeroJumps: (flights) => `lida em ${flights} saltos`,
    zeroFrom: (flights) =>
      flights > 0
        ? `até ao alvo com a suspensão estendida, lida em ${flights} saltos`
        : "até ao alvo com a suspensão estendida, pelas leituras mais longas",
  },
  docs: {
    button: "Documentação",
    title: "Documentação da suspensão",
    subtitle: "O que significa cada leitura e como a app lá chega",
    signals: {
      title: "Como se comportou",
      subtitle: "O que os cartões procuram e o que sugerem",
    },
    support: (s, l) => [
      `Se o ${s === "fork" ? "garfo" : "amortecedor"} segura a bicicleta sem afundar demais. Conta as vezes que chegou ao fundo, a partir de ${l.bottomPct}% do curso, e compara a posição habitual com o SAG.`,
      `Um ou dois toques no fundo numa sessão são normais. A partir de ${l.manyBottoms} toques, ou quando anda ${l.lowRidePct} pontos do curso abaixo do SAG, a app sugere mais apoio.`,
    ],
    impacts: (s, l) => [
      `Quantos dos impactos acima de ${l.impactG} G o ${s === "fork" ? "garfo" : "amortecedor"} absorveu. Um impacto com menos de ${l.stillMm} mm de compressão conta como um em que quase não mexeu.`,
      `O acelerómetro está no quadro, por isso parte desses impactos pode vir da roda ${s === "fork" ? "de trás" : "da frente"}.`,
    ],
    vibrations: (s, l) => [
      `Os segundos com Chatter alto, a partir de ${l.chatterG} G, em que o ${s === "fork" ? "garfo" : "amortecedor"} quase não mexeu. Pode ser atrito ou compressão de baixa velocidade a mais.`,
      `A partir de ${l.stillSeconds} segundos, a app sugere abrir a compressão de baixa velocidade (LSC).`,
    ],
    recovery: (s, l) => [
      `Quanto tempo o ${s === "fork" ? "garfo" : "amortecedor"} demora a recuperar metade de cada pancada. As grandes são as que o comprimem ${l.largeHitPct}% do curso ou mais. O terreno também conta: compara os tempos com outras voltas à mesma pista.`,
      `Packing: em várias pancadas seguidas não chega a estender a tempo e vai ficando mais comprimido, com menos curso para a próxima. A partir de ${l.packedRuns} sequências, e de um terço delas, a app sugere um rebound mais rápido: o de alta velocidade (HSR) quando as pancadas grandes demoram muito mais do que as pequenas, o de baixa (LSR) nos outros casos.`,
      "Ressalto: volta além da sua posição e torna a comprimir sem nova pancada. Aponta para um rebound demasiado rápido.",
    ],
    braking: (l) => [
      "Quanto o garfo afunda em cada travagem, face ao segundo anterior. A inclinação do terreno também conta.",
      `A app só sugere uma alteração a partir de ${l.minBrakings} travagens, com um mergulho de ${l.deepDivePct}% do curso ou mais.`,
    ],
    numbers: {
      title: "Os números do topo",
      subtitle: "A sessão inteira em cinco leituras",
      entries: (s, l) => [
        {
          title: "Curso utilizado",
          text: `O mais fundo que o ${s === "fork" ? "garfo" : "amortecedor"} foi, face ao curso indicado no Bike setup.`,
        },
        {
          title: "Posição mais comum",
          text: "A posição que tem metade do tempo acima e metade abaixo. Em andamento, não deve ficar longe do SAG.",
        },
        {
          title: "Compressão e rebound máximos",
          text: `As velocidades mais altas a que o ${s === "fork" ? "garfo" : "amortecedor"} fechou e abriu. Uma velocidade alta, só por si, não é razão para mudar o setup.`,
        },
        {
          title: "Calibração",
          text: `A que distância o zero está da extensão total, lida nos saltos quando há pelo menos três. Até ${l.zeroValidMm} mm é válida; até ${l.zeroInvalidMm} mm a app corrige-a; acima disso não há sugestões. Com o sensor de infravermelhos, o ficheiro não traz o zero: é estimado pelos saltos, e as velocidades são aproximadas.`,
        },
      ],
    },
    charts: {
      title: "Os gráficos",
      subtitle: "Para ver ao detalhe",
      entries: (s, l) => [
        {
          title: "Equilíbrio",
          text: `A posição habitual e o ponto mais fundo de cada lado, em percentagem do curso. O amortecedor costuma andar mais fundo do que o garfo, por isso cada um é comparado com o seu SAG. Com menos de ${l.lowRidePct}% do curso de diferença, andaram equilibrados. Só é fiável com os dois zeros certos.`,
        },
        {
          title: "Zonas do curso",
          text: `A parte do tempo que o ${s === "fork" ? "garfo" : "amortecedor"} passou em cada zona do curso.`,
        },
        {
          title: "Velocidades",
          text: `Como o tempo em movimento se divide por velocidade. A linha dos ${l.lowSpeed} m/s só classifica os dados: não separa os circuitos de baixa e de alta velocidade.`,
        },
        {
          title: "Pancadas seguidas",
          text: `${l.minPeaks} ou mais compressões com menos de ${l.gapS} s entre elas. Os pontos de baixo mostram se estendeu antes da pancada seguinte.`,
        },
        {
          title: `Quadro e ${s === "fork" ? "garfo" : "amortecedor"}`,
          text: `Cruza o que o acelerómetro sentiu com o que o ${s === "fork" ? "garfo" : "amortecedor"} fez. Uma relação forte mostra que aconteceram juntos, não que um causou o outro.`,
        },
      ],
    },
    advice: {
      title: "As sugestões",
      subtitle: "Um ponto de partida, não uma afinação final",
      paragraphs: [
        "Muda uma coisa de cada vez e volta a andar na mesma pista. O cartão “Experimenta primeiro” vem à frente; os outros só interessam se o problema continuar.",
        "Os cliques contam-se a partir de fechado: abrir soma cliques, fechar tira.",
        "Os limites desta página são provisórios: foram definidos com poucas sessões e falta confirmá-los com mais voltas.",
      ],
    },
  },
  behaviour: {
    title: (s) =>
      `Como se comportou o ${s === "fork" ? "garfo" : "amortecedor"}?`,
    subtitle: (s) =>
      s === "fork"
        ? "Apoio, impactos, vibrações, recuperação e travagem"
        : "Apoio, impactos, vibrações e recuperação",
    byPriority: "Por ordem de intervenção: primeiro o que deves experimentar",
    support: "Apoio no curso",
    touches: (n) => (n === 1 ? "toque no fundo" : "toques no fundo"),
    used: "Curso usado",
    usual: "Posição habitual",
    usualSag: (usual, sag) => (sag ? `${usual} · SAG ${sag}` : usual),
    supportBottoms: (s, mps) =>
      `O ${s === "fork" ? "garfo" : "amortecedor"} chegou ao fundo várias vezes, até ${mps} m/s: falta-lhe apoio.`,
    supportLow: (s) =>
      `O ${s === "fork" ? "garfo" : "amortecedor"} andou muito mais fundo do que o SAG: pode faltar-lhe apoio.`,
    supportFew: (mps) =>
      `Um ou dois toques numa sessão são normais. O mais rápido chegou a ${mps} m/s.`,
    supportNear: "Usou quase todo o curso, sem chegar ao fundo.",
    supportFine: (s) =>
      `O ${s === "fork" ? "garfo" : "amortecedor"} não chegou ao fundo e andou perto do SAG. Não há sinais de falta de apoio.`,
    supportNoSag:
      "Não chegou ao fundo. Preenche o SAG no Bike setup para comparar a posição.",
    supportNoTravel: "Preenche o curso no Bike setup para ler o apoio.",
    braking: "Mergulho a travar",
    diveUnit: "mm mais fundo",
    diveIn: (n, pct) =>
      `Mediana de ${n} ${n === 1 ? "travagem" : "travagens"}${pct ? ` · ${pct} do curso` : ""}`,
    diveNone: "A app não encontrou travagens que pudesse ler nesta sessão.",
    diveFew: (n) =>
      `${n === 1 ? "Uma travagem é pouco" : `${n} travagens são poucas`} para tirar conclusões. A inclinação também conta.`,
    diveDeep: (s) =>
      `O ${s === "fork" ? "garfo" : "amortecedor"} afunda muito a travar. A inclinação também conta.`,
    diveClash:
      "Afunda muito a travar, mas fechar a compressão piorava as vibrações. Resolve primeiro essas.",
    diveFine: (s) =>
      `O ${s === "fork" ? "garfo" : "amortecedor"} aguentou-se bem a travar.`,
    calibration: {
      valid: "Calibração válida",
      corrected: "Calibração corrigida",
      estimated: "Calibração estimada",
      invalid: "Calibração inválida",
    },
    oneSession: "1 sessão",
    impacts: "Resposta aos impactos",
    of: (n) => `de ${n}`,
    impactsLabel: (mm) => `Impactos com menos de ${mm} mm de compressão`,
    impactsStill: (s, share) =>
      `O ${s === "fork" ? "garfo" : "amortecedor"} mexeu pouco ${
        share >= 0.65
          ? "na maior parte dos"
          : share >= 0.4
            ? "em cerca de metade dos"
            : "em mais de um terço dos"
      } impactos. Parte deles pode vir da roda ${s === "fork" ? "de trás" : "da frente"}.`,
    impactsFine: (s) =>
      `O ${s === "fork" ? "garfo" : "amortecedor"} mexeu na maioria dos impactos.`,
    impactsFew: "Há poucos impactos para ver um padrão.",
    vibrations: "Resposta às vibrações",
    seconds: (n) => (n === 1 ? "segundo" : "segundos"),
    vibrationsLabel: (s) =>
      `Vibração alta com o ${s === "fork" ? "garfo" : "amortecedor"} quase parado`,
    vibrationsStill:
      "Pode ser pouca sensibilidade no início do curso. A causa ainda não está confirmada.",
    vibrationsFine: (s) =>
      `Quando houve vibração, o ${s === "fork" ? "garfo" : "amortecedor"} acompanhou-a.`,
    vibrationsNone: "Quase não houve vibração alta nesta sessão.",
    recovery: "Recuperação entre impactos",
    halfBack: "Tempo até recuperar metade da compressão",
    hits: { small: "Pancadas pequenas", large: "Pancadas grandes" },
    recoveryLate:
      "Muitas vezes não volta a tempo da pancada seguinte: o rebound pode estar lento.",
    recoveryLateLarge:
      "Muitas vezes não volta a tempo da pancada seguinte, e demora mais nas grandes.",
    recoveryFine: "Não há sinais de rebound lento nem rápido demais.",
    bounces: "Ressalto após a pancada",
    bouncesOf: (n, of) => `${n} de ${of}`,
    recoveryBounces:
      "Ressalta depois da pancada: o rebound pode estar demasiado rápido.",
    recoveryFew: "Há poucas pancadas para medir.",
    first: "Experimenta primeiro",
    then: "Depois, se continuar",
    nothing: "Sem alteração sugerida",
    nothingInvalid: "Sem sugestão: a calibração é inválida",
    nothingSetup: "Preenche o Bike setup para veres uma sugestão",
  },
  knobs: {
    pressurePsi: "Pressão",
    compression: "Compressão",
    compressionLow: "Compressão de baixa velocidade (LSC)",
    compressionHigh: "Compressão de alta velocidade (HSC)",
    rebound: "Rebound",
    reboundLow: "Rebound de baixa velocidade (LSR)",
    reboundHigh: "Rebound de alta velocidade (HSR)",
  },
  turn: (knob, up) =>
    ({
      pressurePsi: up ? "Subir a pressão" : "Baixar a pressão",
      compression: up ? "Abrir a compressão" : "Fechar a compressão",
      compressionLow: up
        ? "Abrir a compressão de baixa velocidade (LSC)"
        : "Fechar a compressão de baixa velocidade (LSC)",
      compressionHigh: up
        ? "Abrir a compressão de alta velocidade (HSC)"
        : "Fechar a compressão de alta velocidade (HSC)",
      rebound: up ? "Abrir o rebound" : "Fechar o rebound",
      reboundLow: up
        ? "Abrir o rebound de baixa velocidade (LSR)"
        : "Fechar o rebound de baixa velocidade (LSR)",
      reboundHigh: up
        ? "Abrir o rebound de alta velocidade (HSR)"
        : "Fechar o rebound de alta velocidade (HSR)",
    })[knob],
  value: (knob, n) =>
    knob === "pressurePsi"
      ? `${n} psi`
      : n === "1"
        ? "1 clique"
        : `${n} cliques`,
  zones: {
    title: "Zonas do curso",
    subtitle: "Tempo passado em cada zona do curso, em %",
    sag: (mm) => `SAG ${mm} mm`,
    max: (mm) => `Máx. ${mm} mm`,
    left: (mm) => `${mm} mm por usar`,
    notBottomed: "Não chegou ao fundo",
    nearBottom: "Usou quase todo o curso",
  },
  speeds: {
    title: "Velocidades",
    subtitle: "Tempo em movimento por velocidade, em % (m/s)",
    compression: "Compressão",
    rebound: "Rebound",
    low: (c, r) => `Baixa velocidade · ${c} e ${r}`,
    high: (c, r) => `Alta velocidade · ${c} e ${r}`,
    lowShort: (c, r) => `Baixa · ${c} e ${r}`,
    highShort: (c, r) => `Alta · ${c} e ${r}`,
    over: (v) => `mais de ${v}`,
    note: (s) =>
      `Os 0,5 m/s só classificam os dados. Não separam os circuitos LSC e HSC do ${s === "fork" ? "garfo" : "amortecedor"}.`,
  },
  sequence: {
    title: "Pancadas seguidas",
    subtitle: (s, from, to) =>
      `Posição do ${s === "fork" ? "garfo" : "amortecedor"} entre ${from} e ${to}, em mm`,
    empty: "Não houve pancadas seguidas nesta sessão.",
    climb: (from, to, end) =>
      end == null
        ? `Nesta sequência, a compressão residual sobe de ${from} para ${to} mm.`
        : `Nesta sequência, a compressão residual sobe de ${from} para ${to} mm até às maiores pancadas e só depois desce até ${end} mm.`,
    flat: "Nesta sequência, a compressão residual não vai subindo.",
    whole: "Em toda a sessão",
    counts: (n, r) =>
      `${n} ${n === 1 ? "sequência" : "sequências"}, ${r} ${r === 1 ? "recuperação" : "recuperações"}`,
    recovery: "Recuperação entre impactos",
    recoveryNote: "do curso comprimido",
    time: "Tempo de recuperação",
    timeNote: "mediana entre o pico e a extensão",
    residual: "Compressão residual",
    residualNote: (pct) => `${pct} do curso, antes do impacto seguinte`,
    residualNoteNoTravel: "antes do impacto seguinte",
    packing: "Indícios de packing",
    packingOf: (n, of) =>
      `${n} de ${of} ${of === 1 ? "sequência" : "sequências"}`,
    packingNote: "a compressão residual foi subindo",
  },
  largest: {
    title: "Maiores compressões",
    subtitle: "Toca numa para a abrir no separador RAW",
    open: (time) => `Abrir ${time} no RAW`,
  },
  frame: {
    title: (s) => `Quadro e ${s === "fork" ? "garfo" : "amortecedor"}`,
    subtitle: (s) =>
      `O que o acelerómetro sentiu contra o que o ${s === "fork" ? "garfo" : "amortecedor"} fez`,
    attention: "Casos a ver com atenção",
    pick: "Que comparação",
    tabs: {
      impacts: "Impactos",
      chatter: "Chatter",
      harshness: "Harshness",
      recovery: "Recuperação",
    },
    relation: (strength, r) =>
      `Relação ${{ weak: "fraca", medium: "média", strong: "forte" }[strength]} · ${r}`,
    noRelation: "Poucos dados",
    impacts: {
      title: "Impactos e compressão",
      x: "Força do impacto (G)",
      y: "Compressão (mm)",
      moved: (s) => `O ${s === "fork" ? "garfo" : "amortecedor"} absorveu`,
      still: (s) =>
        `O ${s === "fork" ? "garfo" : "amortecedor"} quase não mexeu`,
      note: (s, n, of, mm) =>
        `${n} de ${of} impactos comprimiram o ${s === "fork" ? "garfo" : "amortecedor"} menos de ${mm} mm. Pode ser a roda ${s === "fork" ? "de trás" : "da frente"} ou atrito.`,
    },
    chatter: {
      title: (s) =>
        `Chatter e movimento do ${s === "fork" ? "garfo" : "amortecedor"}`,
      x: "Chatter (G)",
      y: "Movimento rápido (m/s)",
      moved: (s) => `O ${s === "fork" ? "garfo" : "amortecedor"} acompanhou`,
      still: "Quase não mexeu",
      note: (s, n) =>
        n === 0
          ? `Não houve segundos com muito chatter e o ${s === "fork" ? "garfo" : "amortecedor"} quase parado.`
          : `Em ${n} ${n === 1 ? "segundo" : "segundos"} houve muito chatter e o ${s === "fork" ? "garfo" : "amortecedor"} quase não mexeu.`,
      outside: (n) =>
        n === 0
          ? ""
          : ` ${n} ${n === 1 ? "segundo fica" : "segundos ficam"} fora da escala.`,
    },
    harshness: {
      title: "Harshness e compressão",
      x: "Harshness (×)",
      y: "Velocidade de compressão (m/s)",
      fast: "Compressão rápida",
      slow: "Compressão lenta",
      weak: (s) =>
        `Sem padrão claro: a Harshness sozinha não diz a que velocidade o ${s === "fork" ? "garfo" : "amortecedor"} comprimiu.`,
      clear: (s) =>
        `A Harshness e a velocidade de compressão do ${s === "fork" ? "garfo" : "amortecedor"} tenderam a mudar juntas.`,
    },
    recovery: {
      title: "Recuperação e ritmo dos impactos",
      x: "Impactos por segundo",
      y: "Recuperação (%)",
      slow: "Espaçadas",
      fast: "Rápidas",
      note: (slow, fast) =>
        `Recupera ${slow} entre pancadas espaçadas e ${fast} acima de 5 por segundo. Com menos tempo entre pancadas, é normal recuperar menos.`,
      few: "Há poucos casos para comparar os dois ritmos.",
    },
    foot: (controlled) =>
      `0 é nenhuma relação e 1 é total.${controlled ? " No Chatter e na Harshness já sem o efeito da velocidade da bicicleta." : ""} Uma relação não prova a causa.`,
  },
  setup: {
    title: "Setup e sugestões",
    subtitle: (s, missing) =>
      `${s === "fork" ? "Garfo" : "Amortecedor"} · com base nesta sessão.${missing ? ` Sem sugestões para o ${missing === "fork" ? "garfo" : "amortecedor"}, porque não foi gravado.` : ""}`,
    confidence: "Confiança baixa · 1 sessão",
    zero: "zero por confirmar",
    open: "Abrir Bike setup",
    pick: "Que setup",
    tabs: {
      comfortable: "Confortável",
      current: "Atual",
      aggressive: "Agressivo",
    },
    comfortable: "Mais confortável",
    comfortableNote: "Sensibilidade nas pequenas irregularidades",
    aggressive: "Mais agressivo",
    aggressiveNote: "Apoio a travar e nas pancadas fortes",
    current: "Atual",
    first: "Muda primeiro",
    sagBecomes: (mm, pct) => `SAG estimado ≈ ${mm} mm${pct ? ` (${pct})` : ""}`,
    pressureStays: (value) => `A pressão fica nos ${value}`,
    optional: "Ajustes opcionais",
    optionalNote: "Um de cada vez, e só depois da primeira alteração.",
    forecast: "Comportamento previsto",
    forecastWay: {
      more: "Maior",
      less: "Menor",
      unknown: "Sem previsão",
    },
    when: {
      packing: "se o packing continuar",
      vibration: "se ainda passar muita vibração",
      "harsh-hits": "se as pancadas fortes forem secas",
      "full-travel": "se usar mais de 90% do curso",
      "near-bottom": "se chegar perto do fundo",
    },
    why: "Porquê?",
    whyComfortable: (s, left) =>
      left == null
        ? `Deixa o ${s === "fork" ? "garfo" : "amortecedor"} mexer com mais facilidade nas irregularidades pequenas, sem mexer na pressão.`
        : `Nesta sessão sobraram ${left} mm de curso. Experimenta uma pressão menor para avaliar a sensibilidade.`,
    whyAggressive: (used, pressure, lacking) =>
      pressure && lacking === "bottoms"
        ? "Chegou ao fundo várias vezes: precisa de mais apoio."
        : pressure && lacking === "low"
          ? "Andou muito mais fundo do que o SAG: mais pressão volta a levantá-lo."
          : pressure
            ? `Usou ${used} do curso: precisa de mais apoio antes de chegar ao fundo.`
            : `Mais apoio a travar, sem mexer na pressão${used && !lacking ? `: só usou ${used} do curso, por isso não há razão para endurecer mais` : ""}.`,
    seen: "O que se viu",
    seenUsed: (pct, near) =>
      near
        ? `Usou ${pct} do curso, quase todo.`
        : `Usou ${pct} do curso e não chegou ao fundo.`,
    seenPacking: (n, of) =>
      n === 0
        ? " Não houve indícios de packing."
        : ` Em ${n} de ${of} ${of === 1 ? "sequência" : "sequências"} houve indícios de packing.`,
    sag: "SAG",
    empty: "Esta sessão não tem o setup preenchido para esta ponta.",
    none: "Sem sugestão com os valores que estão no Bike setup.",
    invalid:
      "Sem sugestões de setup: o zero está desviado mais de 10 mm. Calibra o sensor e volta a andar.",
    foot: "Ponto de partida para testar, não uma afinação final. Muda primeiro a alteração prioritária e anda na mesma pista; só depois experimenta um ajuste opcional. Cliques contados a partir de fechado. SAG estimado pela pressão.",
    save: "Pré-visualizar setup",
    saveTitle: "Criar um setup novo na bicicleta?",
    saveBody: (change) =>
      `É uma cópia do setup desta sessão com uma alteração: ${change}. Esta sessão fica com o setup com que foi feita, e a próxima importação desta bicicleta parte do novo.`,
    saveSag:
      " O SAG fica por preencher, para o medires de novo com a pressão nova.",
    saveConfirm: "Criar setup",
    saving: "A guardar…",
    cancel: "Cancelar",
    saved: "Setup novo criado na bicicleta.",
    failed: "Não foi possível guardar. Tenta de novo.",
    name: (s, comfortable) =>
      `${s === "fork" ? "Garfo" : "Amortecedor"} mais ${comfortable ? "confortável" : "agressivo"}`,
  },
};

export const suspension = { en, pt };

/**
 * Pro dictionary, namespace `analysis` (2026-09-24): the session's analysis
 * screen — imu-session-analysis.tsx, imu-chart.tsx and imu-session-map.tsx.
 * Grouped by what reads it: the series' names and explanations, the event
 * kinds, the event cards' titles and figure labels, the two filter menus,
 * the résumé tiles, the zoom row, the map, the reading panel, the frame
 * badges and the plot's own labels.
 *
 * Technical words stay as they are in both languages (Roll, Pitch, Yaw,
 * Roughness, Jerk, Lean, Rider, High-G, Drop, IMU): they are the lab's
 * vocabulary, not prose.
 */
const en = {
  loading: "Loading the session…",
  telemetry: "Telemetry",

  /** What the chart can draw: the pill's name, the two-word summary under
   * it, and the full sentence behind the (i). Keyed by the series id. */
  series: {
    gforce: {
      label: "G force",
      summary: "Acceleration",
      description: "Total acceleration magnitude — √(x²+y²+z²)",
    },
    ax: {
      label: "Accel X",
      summary: "Accelerating and braking",
      description: "Longitudinal acceleration — accelerating and braking",
    },
    ay: {
      label: "Accel Y",
      summary: "Corners and lateral movement",
      description: "Lateral acceleration — mostly corners and lateral movement",
    },
    az: {
      label: "Accel Z",
      summary: "Impacts and landings",
      description:
        "Vertical acceleration — impacts, terrain, jumps and landings",
    },
    gx: {
      label: "Roll (X)",
      summary: "Leaning the bike",
      description: "Rotation about the longitudinal axis — leaning the bike",
    },
    gy: {
      label: "Pitch (Y)",
      summary: "Pitching up and diving",
      description: "Rotation about the lateral axis — pitching up and diving",
    },
    gz: {
      label: "Yaw (Z)",
      summary: "Changing direction",
      description: "Rotation about the vertical axis — changing direction",
    },
    roughness: {
      label: "Roughness",
      summary: "Terrain chatter",
      description: "Terrain chatter — RMS of the dynamic G over a 0.5 s window",
    },
    jerk: {
      label: "Jerk",
      summary: "Abrupt movements",
      description:
        "Rate of change of acceleration — transitions and abrupt movements",
    },
    lean: {
      label: "Lean (est.)",
      summary: "Estimated lean",
      description:
        "Estimated lean — roll gyroscope, anchored to the corner's balance angle atan(v·ω/g) from the GPS speed and the yaw; without GPS, the accelerometer's mean tilt",
    },
    pitch: {
      label: "Pitch (est.)",
      summary: "Estimated pitch",
      description:
        "Estimated pitch — the direction of the force over 1.5 s, nose up positive, against the empty bike (ORI1)",
    },
    speed: {
      label: "Speed",
      summary: "GPS speed",
      description:
        "Speed over ground, measured by the recording's GPS; between fixes, the forward accelerometer draws the shape once the bike's forward is known",
    },
    altitude: {
      label: "Altitude",
      summary: "Elevation profile",
      description: "Altitude above sea level, measured by the recording's GPS",
    },
    fork: {
      label: "Fork",
      summary: "Sensor position",
      summaryTravel: "Travel used",
      summaryRaw: "Raw reading",
      summaryAssumed: "Sensor position · 78 mm assumed",
      description:
        "The fork's linear sensor, read about 850 times a second — the rod's position along the sensor in mm, travel from the mounted zero once the logger is calibrated, or the raw reading when the file does not give the sensor's length",
    },
    shock: {
      label: "Shock",
      summary: "Sensor position",
      summaryTravel: "Travel used",
      summaryRaw: "Raw reading",
      summaryAssumed: "Sensor position · 78 mm assumed",
      description:
        "The shock's linear sensor, read about 850 times a second — the rod's position along the sensor in mm, travel from the mounted zero once the logger is calibrated, or the raw reading when the file does not give the sensor's length",
    },
  },

  /** A suspension sensor that never left the end of its range. */
  noSignal: {
    short: "No signal",
    summary: "No valid signal",
    about: (label: string): string => `${label}: no valid signal`,
    title: (label: string): string => `${label} with no valid signal`,
    text: "The reading sat at the end of the sensor's range for almost the whole session. Riding, that means an unplugged sensor, a bad contact or a loose rod. Check the cable and the mounting, and don't use this data to set up the suspension.",
  },

  /** The event kinds on the events menu, in the plural. */
  kinds: {
    curve: "Corners",
    jump: "Jumps",
    impact: "Impacts",
    rough_section: "Rough sections",
    braking: "Braking",
    crash: "Crashes",
    highg: "High-G",
  },

  /** An impact's severity, as its card's title carries it. */
  severity: {
    light: "Light",
    medium: "Medium",
    hard: "Hard",
  },

  /** The event cards: titles and the labels of their figures. */
  event: {
    duration: "Duration",
    lateralGMax: "Peak lateral G",
    leanMax: "Peak lean (est.)",
    curveSpeed: "Speed in the corner",
    radius: "Radius (est.)",
    theoreticalLean: "Theoretical lean",
    entryMinExit: "Entry → min → exit",
    entryMinExitInfo: {
      intro:
        "The chart shows how the speed evolved before, during and after the corner; the hatched band is the corner as identified on the telemetry.",
      points: [
        {
          lead: "Entry:",
          text: "the highest speed recorded in the 4 seconds before the corner, usually before braking begins.",
        },
        {
          lead: "Minimum:",
          text: "the lowest speed recorded between the entry point and the end of the corner. It can come before the corner if braking starts early.",
        },
        {
          lead: "Exit:",
          text: "the highest speed reached in the 4 seconds after the end of the corner, or until the start of the next corner if that comes first.",
        },
      ],
    },
    retention: "Retention",
    elevationDrop: "Elevation drop",
    curveLeft: "Left-hand corner",
    curveRight: "Right-hand corner",
    airtime: "Airtime",
    distance: "Distance",
    landing: "Landing",
    landingHighG: "High-G landing",
    severity: "Severity",
    /** A jump's pitch in the air, takeoff to landing (2026-09-27), and
     * which way the nose went. */
    /** A jump's pitch in the air; which way the nose went goes beside it,
     * two short lines under an arrow (2026-09-28, the layout). */
    airRotation: "Air rotation",
    noseDown: "Nose\nwent down",
    noseUp: "Nose\nwent up",
    /** The hardest compression in the half second before takeoff. */
    lip: "Lip",
    /** The lip's (i) (by request, 2026-09-27). The spread is 191 jumps'
     * across the owner's sessions: median 4.3 G, half of them 3.6–5.6. */
    lipInfo: {
      intro:
        "The hardest hit the bike took in the half second before the wheels left the ground. Across the jumps recorded so far it sits around 4.3 G, half of them between 3.6 and 5.6 G. A high value can mean two different things:",
      points: [
        {
          lead: "You loaded the lip:",
          text: "you compressed the suspension and your legs for a split second to gain height. It usually comes with more airtime.",
        },
        {
          lead: "A sharp hit:",
          text: "an edge, a root or the kick of the lip. A high peak with little airtime is often this.",
        },
      ],
    },
    /** Which wheel met the ground first, under the landing's G. */
    /** The (i)s of the jump's other figures (by request, 2026-09-27). The
     * spreads and medians are the 191–193 jumps across the owner's
     * sessions. */
    airRotationInfo: {
      intro:
        "How far the bike turned nose-down or nose-up between takeoff and landing. Part of it is natural: the bike follows the jump's arc — around 3° on short jumps (under 0.2 s in the air), around 18° on long ones (over 0.35 s).",
      points: [
        {
          lead: "Nose ↓:",
          text: "the front dropped in the air — the usual case, and what lines the bike up with a landing that falls away. On long jumps, more of it went with softer landings.",
        },
        {
          lead: "Nose ↑:",
          text: "the front rose — a manual in the air or the lip kicking the front up; the rear lands first.",
        },
      ],
    },
    landingInfo: {
      intro:
        "The hardest hit in the 0.3 s after the wheels met the ground again. Across the jumps recorded so far it sits around 8 G, half of them between 5.7 and 10.5 G. Under it, the wheel that touched first, read from how the bike rotated right after contact:",
      points: [
        {
          lead: "Front wheel first:",
          text: "the rear came down after it. The most common and the hardest — a median of 8.9 G.",
        },
        {
          lead: "Both wheels:",
          text: "a level landing — 7.1 G.",
        },
        {
          lead: "Rear wheel first:",
          text: "the front settled after it, and the legs and shock soak up more — 5.6 G.",
        },
      ],
    },
    severityInfo: {
      intro:
        "An index from 0 to 100 that combines how hard and how long the landing hit, over the 0.3 s after touchdown: a short spike and a lower but longer blow can score the same. A typical landing reads around 50; near 100, among the hardest recorded. It is relative to Bikit — not a force measured on the components.",
    },
    frontFirst: "front wheel first",
    rearFirst: "rear wheel first",
    bothWheels: "both wheels",
    dropTitle: "Drop",
    jumpTitle: "Jump",
    peak: "Peak",
    peakHighG: "High-G peak",
    /** "Light impact", or just "Impact" when the file gave no severity. */
    impactTitle: (severity: string | null): string =>
      severity ? `${severity} impact` : "Impact",
    brakingTitle: "Braking",
    brakingMax: "Peak braking",
    /** The braking's mean pull against its peak, % (2026-09-27). */
    brakingConsistency: "Consistency",
    /** The mean pull, read off the accelerometer — which does not feel
     * the slope, so the descent is already taken out. */
    brakingMean: "Mean decel. (− gradient)",
    speed: "Speed",
    vibration: "Vibration",
    retainedSpeed: "Speed retained",
    roughTitle: "Very rough section",
    /** A fall (2026-09-26): the speed it was ridden into, how fast the bike
     * turned over, and how long it lay on the ground. */
    crashTitle: "Crash",
    deceleration: "Deceleration",
    /** The deceleration's duration after its unit: "31 → 0 km/h in 2.4 s". */
    inSeconds: (seconds: string): string => `in ${seconds} s`,
    impactPeak: "Impact peak",
    rotationMax: "Max rotation",
    timeDown: "On the ground",
    gforce: "G force",
    shockTitle: "High-G shock",
    width: "Width",
    mainImu: "Main IMU",
  },

  /** The two filter menus on the plot's head. */
  menus: {
    metrics: "Metrics",
    metricsCount: (n: number): string => `${n} metrics`,
    noData: "no data",
    eventsHidden: "Events hidden",
    // The overview's callout beside the cursor (2026-12-22).
    noEventHere: "No event at this instant",
    openEvent: (title: string): string => `Open in Events: ${title}`,
    events: "Events",
    eventsOf: (n: number, total: number): string => `${n} of ${total} events`,
    more: "More",
    showEvents: "Show events",
  },

  /** The panel switches above the cards. */
  panels: {
    rider: "Rider",
    laps: "Laps",
    /** A start-to-finish track's sectors card (2026-11-12). */
    sectors: "Sectors",
    map: "Map",
    /** The /ui2 test copy's layout editing (2026-11-12). */
    editLayout: "Edit layout",
    doneLayout: "Done",
    resetLayout: "Reset",
    dragCard: "Drag to move this card",
    resizeCard: "Drag to change the width; double-click for its own",
    newRow: "Drop here for a new row",
    newRowHere: "New row",
    resizeRow: "Drag to change the row's height; double-click for its own",
    show: (label: string): string => `Show ${label}`,
  },

  /** The session's sections, under its identity (2026-12-16). Only the
   * overview is built so far; the others say so. */
  tabs: {
    label: "Session sections",
    overview: "Overview",
    sectors: "Sectors",
    lapsSectors: "Laps and sectors",
    events: "Events",
    suspension: "Suspension",
    telemetry: "RAW",
    soon: "Coming soon",
    needsTrack: "This session needs a track.",
    needsLines: "This track has no sector lines.",
    assignTrack: "Assign track",
    editTrack: "Edit track",
    distribution: "Event distribution",
    totals: "Event summary",
    inRun: (n: number): string => `${n} in the run`,
    stats: {
      min: "Min",
      max: "Max",
      mean: "Mean",
      empty: "Choose a metric to draw.",
    },
  },

  /** The Sectores tab (2026-12-16): a start-to-finish track's comparison
   * and a circuit's laps. */
  sectorsTab: {
    currentRun: "This run",
    bestRun: "Best run",
    perfectRun: "Perfect Run",
    perfectNote: "Best sectors combined",
    previousRun: "Previous run",
    otherRun: "Another run",
    potential: "Room to improve",
    potentialNote: "Against this run",
    thisRunOff: (s: string): string => `${s} in this run`,
    thisRun: "This run",
    byS: "By sector",
    compareWith: "Compare with",
    sector: "Sector",
    sectorN: (n: number): string => `Sector ${n}`,
    prevSector: "Previous sector",
    nextSector: "Next sector",
    current: "This run",
    potentialCol: "Room to improve",
    // The card's two views (2026-12-20).
    viewCompare: "Comparison",
    viewRuns: "Table",
    best: "Best",
    total: "Total",
    reference: "Reference",
    loading: "Reading the other runs on this track…",
    needsTwo: "The comparison needs at least two runs on this track.",
    sectorAnalysis: (n: number): string => `Sector ${n} — performance`,
    openTelemetry: "Open in telemetry",
    currentTime: "This run's time",
    toRecover: "Time to recover",
    avgSpeed: "Average speed",
    speedCompare: "Speed comparison",
    referenceFrom: (name: string): string => `Reference: ${name}`,
    worstZone: "Biggest loss",
    noSpeed: "No GPS speed for this sector.",
    // The overview's card (2026-12-22).
    whereLost: "Where I lost time",
    vsPerfect: "Against the Perfect Run",
    shareNote: (pct: number): string =>
      `${pct}% of the time to recover in this run`,
    nothingLost: "This run has the best time in every sector.",
    openSector: (n: number): string => `See sector ${n}`,
    mainChance: "Main chance to improve",
    shareOfLoss: (n: number, pct: number): string =>
      `Sector ${n} holds about ${pct}% of the time you can recover on this run.`,
    bestLap: "Best lap",
    perfectLap: "Perfect Lap",
    lapN: (n: number): string => `Lap ${n}`,
    lapsCombined: (n: number): string => `${n} laps combined`,
    vsBestLap: "Against the best lap",
    consistency: "Consistency",
    spreadNote: (n: number): string => `Standard deviation · ${n} laps`,
    lapsAndSectors: "Laps and sectors",
    lapsSectorsCount: (laps: number, sectors: number): string =>
      `${laps} laps · ${sectors} sectors`,
    lap: "Lap",
    lapTrend: "Lap times",
    bestLapVsPerfect: "Best lap vs. Perfect Lap",
    cellTitle: (sector: number, lap: number): string =>
      `Sector ${sector} — Lap ${lap}`,
    comparedWithLap: (lap: number): string => `Compared with lap ${lap}`,
    selectedLap: "Selected lap",
    bestSector: "Best sector",
    difference: "Difference",
    noLaps: "No lap crosses every sector line.",
  },

  /** The résumé tiles beside the session's identity. */
  resume: {
    duration: "Duration",
    distance: "Distance",
    maxSpeed: "Max speed",
    maxG: "High G",
    /** Under Max G when the high-g sensor (firmware V15) caught a harder
     * hit than the main IMU can read: "High-G 73 G". */
    highGPeak: (g: string): string => `High-G ${g} G`,
    impacts: "Impacts",
    curves: "Corners",
    jumps: "Jumps",
    airtime: "Airtime",
    /** Time spent in rough sections, in the header's figures. */
    rough: "Rough",
    /** The run's track, first of the tiles (2026-12-21): "Track" over its
     * name, "No track" where it has none, and the arrow's name. */
    track: "Track",
    trackLength: "Length",
    trackDrop: "Drop",
    noTrack: "No track",
    editTrack: "Edit track",
  },

  /** The zoom row under the plot. */
  /** The rider-sag reference on the pitch (firmware V18's SAG1). */
  sag: {
    line: "SAG1",
    lineToggle: "SAG line",
    relativeToggle: "From SAG",
  },
  zoom: {
    in: "Zoom in",
    out: "Zoom out",
    reset: "Reset zoom",
    values: "Values",
    trimSet: "Session trim",
    trim: "Trim the session",
  },

  /** The map card and its controls. */
  map: {
    title: "Map",
    route: "The session's route on the map",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    frame: "Frame the route",
    expand: "Open the map large",
    resizeWidth: "Resize the map",
    resizeHeight: "Resize the map's height",
    /** Leaflet's credit line takes HTML — the entity stays. */
    namesCredit: "Names &copy; OpenStreetMap",
    /** Over the map while the cursor sits where the receiver had no fix. */
    noGps: "No GPS signal",
    /** The switch that keeps the cursor in the middle of the map. */
    follow: "Follow the cursor",
  },

  /** The reading panel under the plot. */
  reading: {
    prompt: "Tap or drag over the chart to read an instant.",
    derived: "Derived (computed)",
    whatIs: (label: string): string => `What is ${label}`,
    split: "Split the reading",
    min: "Min",
    max: "Max",
    avg: "Mean",
  },

  /** An event's card head. */
  card: {
    confidence: "Confidence",
    now: (value: string): string => `Now ${value}`,
    /** The word before the live reading, the value set bold after it. */
    nowWord: "Now",
    speedNow: "Speed in the corner",
    profileMarks: ["Entry", "Min.", "Exit"],
    /** The corner's own span on the pace chart. */
    curveSpan: "Corner span",
    minSpeed: "Minimum speed",
    exitSpeed: "Exit speed",
    /** Over a peak's bar: the figure is the event's highest. */
    peak: "Peak",
    /** Under the bar: the reading at the cursor. */
    current: "Current value",
    before: (seconds: string): string => `${seconds} s before`,
    after: (seconds: string): string => `${seconds} s after`,
  },

  /** Too much vibration for the sensor's reading to say the bike's attitude. */
  vibration: {
    text: (pct: number): string => `High vibration · ${pct}% of the time`,
    title:
      "The sensor was shaken past 5 g on average for this part of the ride. The direction of the force stops saying the bike's attitude there, so the pitch is hidden at those instants, and the G figures may read wrong too. Check that the sensor is fixed firmly to the frame, not to a part that moves or steers.",
    pitchTitle: "Pitch hidden: too much vibration at this instant to read it.",
  },

  /** The warning badge for a file whose frames arrived rotated. */
  realignment: {
    text: (pct: string): string => `IMU realigned · ${pct}% of the time`,
    lost: (pct: number): string => ` · ${pct}% unrecoverable`,
    title: (stretches: number, windowS: number): string =>
      `The logger recorded ${stretches} stretch${stretches === 1 ? "" : "es"} with the six words of every sample rotated — gyroscope in the accelerometer channels and vice versa. The app put them back by the physics (1 g on the accelerometer, almost nothing on the gyroscope, in windows of ${windowS} s). Under hard riding the correction is approximate.`,
    lostTitle: (pct: number): string =>
      ` ⚠ For ${pct}% of the time the rotation changes faster than a window can follow and the correction did not take: those stretches are not to be trusted, nor the peaks that come out of them.`,
    /** Nothing was put back, but too much of the time looks wrong. */
    doubtful: (pct: number): string => `Doubtful IMU · ${pct}% of the time`,
    doubtfulTitle: (pct: number): string =>
      `For ${pct}% of the time the accelerometer and the gyroscope do not read as a sensor on a bike should. The app corrected nothing: those stretches are not to be trusted, nor the peaks that come out of them.`,
  },

  /** The frame badge: whose axes the reading is in. */
  mounting: {
    sensor: "Frame: sensor",
    sensorTitle:
      "The file carries no calibration — the angles are the sensor's, not the bike's.",
    frontUndefined: "Bike · forward undetermined",
    frontUndefinedTitle:
      "Gravity aligned by the calibration. No GPS, or not enough accelerating and braking, to find forward.",
    orientationFrom: (from: string, pct: number): string =>
      `Bike · orientation from ${from} (${pct}%)`,
    frontByLogger: (pct: number): string =>
      `Bike · forward by the logger (${pct}%)`,
    loggerTitle: (intervals: number, pct: number, yaw: number): string =>
      `Two-step calibration on the logger: at rest for gravity, riding straight for forward, with ${intervals} accelerating-and-braking votes from the GPS and ${pct}% confidence. The sensor sits ${yaw}° off forward. Axes: X forward, Y left, Z up.`,
    inheritedTitle: (from: string): string =>
      ` This session carried no orientation of its own: it uses the one from "${from}", the sensor having been in the same position.`,
    frontAt: (yaw: number, pct: number): string =>
      `Bike · forward ${yaw}° off the sensor (${pct}%)`,
    gpsTitle: (intervals: number, pct: number): string =>
      `Forward was found over ${intervals} accelerating and braking intervals from the GPS; confidence ${pct}%.`,
    frontUncertain: (pct: number): string =>
      `Bike · forward uncertain (${pct}%)`,
    uncertainTitle: (yaw: number, pct: number, intervals: number): string =>
      `The ride voted ${yaw}° with ${pct}% confidence over ${intervals} intervals — too little to rotate the axes. Forward stays the sensor's.`,
    invertedAxes: " · axes inverted",
    invertedTitle:
      " ⚠ In the corners the yaw gyroscope turns against the GPS heading — the sensor's axes are not a right-handed sensor's. Check the firmware before trusting the lean.",
  },

  /** The small drawing of a high-g shock's window. */
  shockWindow: (ms: string, hz: number): string =>
    `The shock's window: ${ms} ms at ${hz} Hz`,

  /** The plot itself: its slider, the resolution note and the event tabs. */
  chart: {
    cursor: "Session cursor",
    rawData: "raw data",
    envelope: (ms: number): string => `envelope ~${ms} ms`,
    /** A lone event's tab. */
    short: {
      curveLeft: "Corner ←",
      curveRight: "Corner →",
      jump: "Jump",
      drop: "Drop",
      rough_section: "Rough",
      braking: "Braking",
      impact: "Impact",
      crash: "Crash",
    },
    /** Several of one kind in a tab: "3× Corners". */
    plural: {
      curve: "Corners",
      jump: "Jumps",
      drop: "Drops",
      rough_section: "Rough",
      braking: "Braking",
      crash: "Crashes",
    },
  },
};

const pt: typeof en = {
  loading: "A carregar a sessão…",
  telemetry: "Telemetria",

  series: {
    gforce: {
      label: "Força G",
      summary: "Aceleração",
      description: "Magnitude total da aceleração — √(x²+y²+z²)",
    },
    ax: {
      label: "Acel X",
      summary: "Acelerar e travar",
      description: "Aceleração longitudinal — acelerar e travar",
    },
    ay: {
      label: "Acel Y",
      summary: "Curvas e movimento lateral",
      description:
        "Aceleração lateral — sobretudo curvas e movimentos laterais",
    },
    az: {
      label: "Acel Z",
      summary: "Impactos e aterragens",
      description:
        "Aceleração vertical — impactos, terreno, saltos e aterragens",
    },
    gx: {
      label: "Roll (X)",
      summary: "Inclinar a bicicleta",
      description: "Rotação sobre o eixo longitudinal — inclinar a bicicleta",
    },
    gy: {
      label: "Pitch (Y)",
      summary: "Empinar e mergulhar",
      description: "Rotação sobre o eixo lateral — empinar e mergulhar",
    },
    gz: {
      label: "Yaw (Z)",
      summary: "Mudar de direção",
      description: "Rotação sobre o eixo vertical — mudar de direção",
    },
    roughness: {
      label: "Roughness",
      summary: "Trepidação do terreno",
      description:
        "Trepidação do terreno — RMS do G dinâmico em janela de 0,5 s",
    },
    jerk: {
      label: "Jerk",
      summary: "Movimentos abruptos",
      description: "Variação da aceleração — transições e movimentos abruptos",
    },
    lean: {
      label: "Lean (est.)",
      summary: "Inclinação estimada",
      description:
        "Inclinação estimada — giroscópio de rolamento, ancorado ao ângulo de equilíbrio da curva atan(v·ω/g) da velocidade do GPS e da guinada; sem GPS, a inclinação média do acelerómetro",
    },
    pitch: {
      label: "Pitch (est.)",
      summary: "Pitch estimado",
      description:
        "Pitch estimado — a direção da força ao longo de 1,5 s, nariz acima positivo, contra a bicicleta vazia (ORI1)",
    },
    speed: {
      label: "Velocidade",
      summary: "Velocidade GPS",
      description:
        "Velocidade sobre o solo, medida pelo GPS da gravação; entre fixes, o acelerómetro frontal desenha a forma quando a frente da bicicleta é conhecida",
    },
    altitude: {
      label: "Altitude",
      summary: "Perfil de elevação",
      description:
        "Altitude acima do nível do mar, medida pelo GPS da gravação",
    },
    fork: {
      label: "Garfo",
      summary: "Posição do sensor",
      summaryTravel: "Curso usado",
      summaryRaw: "Leitura raw",
      summaryAssumed: "Posição do sensor · 78 mm assumidos",
      description:
        "O sensor linear do garfo, lido cerca de 850 vezes por segundo — a posição da haste ao longo do sensor em mm, o curso desde o zero montado quando o logger estiver calibrado, ou a leitura raw quando o ficheiro não diz o comprimento do sensor",
    },
    shock: {
      label: "Amortecedor",
      summary: "Posição do sensor",
      summaryTravel: "Curso usado",
      summaryRaw: "Leitura raw",
      summaryAssumed: "Posição do sensor · 78 mm assumidos",
      description:
        "O sensor linear do amortecedor, lido cerca de 850 vezes por segundo — a posição da haste ao longo do sensor em mm, o curso desde o zero montado quando o logger estiver calibrado, ou a leitura raw quando o ficheiro não diz o comprimento do sensor",
    },
  },

  noSignal: {
    short: "Sem sinal",
    summary: "Sem sinal válido",
    about: (label) => `${label}: sem sinal válido`,
    title: (label) => `${label} sem sinal válido`,
    text: "A leitura ficou no extremo do sensor durante quase toda a sessão. Em andamento, isso indica o sensor desligado, um mau contacto ou a haste solta. Verifica o cabo e a montagem, e não uses estes dados para afinar a suspensão.",
  },

  kinds: {
    curve: "Curvas",
    jump: "Saltos",
    impact: "Impactos",
    rough_section: "Zonas acidentadas",
    braking: "Travagens",
    crash: "Quedas",
    highg: "High-G",
  },

  severity: {
    light: "leve",
    medium: "médio",
    hard: "forte",
  },

  event: {
    duration: "Duração",
    lateralGMax: "G lateral máx",
    leanMax: "Inclinação máx (est.)",
    curveSpeed: "Velocidade na curva",
    radius: "Raio (est.)",
    theoreticalLean: "Inclinação teórica",
    entryMinExit: "Entrada → mín → saída",
    entryMinExitInfo: {
      intro:
        "O gráfico mostra a evolução da velocidade antes, durante e depois da curva, sendo a zona tracejada correspondente à curva identificada na telemetria.",
      points: [
        {
          lead: "Entrada:",
          text: "velocidade máxima registada nos 4 segundos anteriores à curva, geralmente antes de iniciar a travagem.",
        },
        {
          lead: "Mínima:",
          text: "velocidade mais baixa registada entre o ponto de entrada e o final da curva. Pode ocorrer antes da curva, caso a travagem seja antecipada.",
        },
        {
          lead: "Saída:",
          text: "velocidade máxima atingida nos 4 segundos após o final da curva, ou até ao início da curva seguinte, caso esta ocorra primeiro.",
        },
      ],
    },
    retention: "Retenção",
    elevationDrop: "Desnível",
    curveLeft: "Curva à esquerda",
    curveRight: "Curva à direita",
    airtime: "No ar",
    distance: "Distância",
    landing: "Aterragem",
    landingHighG: "Aterragem high-G",
    severity: "Severidade",
    airRotation: "Rotação no ar",
    noseDown: "Frente\ndesceu",
    noseUp: "Frente\nsubiu",
    lip: "Lábio",
    lipInfo: {
      intro:
        "A pancada mais forte que a bicicleta levou no meio segundo antes de as rodas saírem do chão. Nos saltos gravados até agora anda à volta dos 4,3 G, metade entre 3,6 e 5,6 G. Um valor alto pode querer dizer duas coisas diferentes:",
      points: [
        {
          lead: "Carregaste o lábio:",
          text: "comprimiste a suspensão e as pernas durante uma fração de segundo, para ganhar altura. Costuma vir com mais tempo no ar.",
        },
        {
          lead: "Pancada seca:",
          text: "uma aresta, uma raiz ou o bico do lábio. Um pico alto com pouco tempo no ar é, muitas vezes, isto.",
        },
      ],
    },
    airRotationInfo: {
      intro:
        "Quanto a bicicleta rodou de frente para baixo ou para cima entre a descolagem e a aterragem. Uma parte é natural: a bicicleta acompanha o arco do salto — à volta de 3° nos saltos curtos (menos de 0,2 s no ar), à volta de 18° nos longos (mais de 0,35 s).",
      points: [
        {
          lead: "Frente ↓:",
          text: "a frente desceu no ar — o caso habitual, e o que alinha a bicicleta com uma aterragem em descida. Nos saltos longos, rodar mais veio com aterragens mais suaves.",
        },
        {
          lead: "Frente ↑:",
          text: "a frente subiu — um manual no ar ou um coice da frente no lábio; a traseira aterra primeiro.",
        },
      ],
    },
    landingInfo: {
      intro:
        "A pancada mais forte nos 0,3 s depois de as rodas voltarem ao chão. Nos saltos gravados até agora anda à volta dos 8 G, metade entre 5,7 e 10,5 G. Por baixo, a roda que tocou primeiro, lida na rotação da bicicleta logo a seguir ao contacto:",
      points: [
        {
          lead: "Frente primeiro:",
          text: "a traseira caiu a seguir. É o caso mais comum e o mais duro — mediana de 8,9 G.",
        },
        {
          lead: "As duas rodas:",
          text: "uma aterragem nivelada — 7,1 G.",
        },
        {
          lead: "Traseira primeiro:",
          text: "a frente pousou a seguir, e as pernas e o amortecedor absorvem mais — 5,6 G.",
        },
      ],
    },
    severityInfo: {
      intro:
        "Um índice de 0 a 100 que junta a força e a duração da pancada nos 0,3 s depois de aterrar: um pico curto e uma pancada mais baixa mas mais longa podem valer o mesmo. Uma aterragem típica anda pelos 50; perto de 100, das mais duras já gravadas. É relativo ao Bikit — não é uma força medida nos componentes.",
    },
    frontFirst: "frente primeiro",
    rearFirst: "traseira primeiro",
    bothWheels: "as duas rodas",
    dropTitle: "Drop",
    jumpTitle: "Salto",
    peak: "Pico",
    peakHighG: "Pico high-G",
    impactTitle: (severity) => (severity ? `Impacto ${severity}` : "Impacto"),
    brakingTitle: "Travagem",
    brakingMax: "Travagem máx",
    brakingConsistency: "Consistência",
    brakingMean: "Desac. média (− desnível)",
    speed: "Velocidade",
    vibration: "Vibração",
    retainedSpeed: "Vel. retida",
    roughTitle: "Zona muito acidentada",
    crashTitle: "Queda",
    deceleration: "Desaceleração",
    inSeconds: (seconds) => `em ${seconds} s`,
    impactPeak: "Pico do impacto",
    rotationMax: "Rotação máx",
    timeDown: "No chão",
    gforce: "Força G",
    shockTitle: "Choque high-G",
    width: "Largura",
    mainImu: "IMU principal",
  },

  menus: {
    metrics: "Métricas",
    metricsCount: (n) => `${n} métricas`,
    noData: "sem dados",
    eventsHidden: "Eventos ocultos",
    noEventHere: "Sem evento neste instante",
    openEvent: (title) => `Abrir nos Eventos: ${title}`,
    events: "Eventos",
    eventsOf: (n, total) => `${n} de ${total} eventos`,
    more: "Mais",
    showEvents: "Mostrar eventos",
  },

  panels: {
    rider: "Rider",
    laps: "Voltas",
    sectors: "Sectores",
    map: "Mapa",
    editLayout: "Editar disposição",
    doneLayout: "Concluir",
    resetLayout: "Repor",
    dragCard: "Arrastar para mudar este cartão de lugar",
    resizeCard: "Arrastar para mudar a largura; duplo clique para a de origem",
    newRow: "Largar aqui para uma linha nova",
    newRowHere: "Linha nova",
    resizeRow:
      "Arrastar para mudar a altura da linha; duplo clique para a de origem",
    show: (label) => `Mostrar ${label}`,
  },

  sectorsTab: {
    currentRun: "Run atual",
    bestRun: "Melhor run",
    perfectRun: "Perfect Run",
    perfectNote: "Melhores sectores combinados",
    previousRun: "Passagem anterior",
    otherRun: "Outra passagem",
    potential: "Potencial de melhoria",
    potentialNote: "Face à run atual",
    thisRunOff: (s) => `${s} nesta run`,
    thisRun: "Esta run",
    byS: "Análise por sector",
    compareWith: "Comparar com",
    sector: "Sector",
    sectorN: (n) => `Sector ${n}`,
    prevSector: "Sector anterior",
    nextSector: "Sector seguinte",
    current: "Atual",
    potentialCol: "Potencial de melhoria",
    viewCompare: "Comparação",
    viewRuns: "Tabela",
    best: "Melhor",
    total: "Total",
    reference: "Referência",
    loading: "A ler as outras passagens nesta pista…",
    needsTwo: "A comparação precisa de pelo menos duas passagens nesta pista.",
    sectorAnalysis: (n) => `Sector ${n} — Análise de performance`,
    openTelemetry: "Ver na telemetria",
    currentTime: "Tempo atual",
    toRecover: "Tempo a recuperar",
    avgSpeed: "Velocidade média",
    speedCompare: "Comparação de velocidade",
    referenceFrom: (name) => `Referência: ${name}`,
    worstZone: "Zona de maior perda",
    noSpeed: "Sem velocidade GPS neste sector.",
    whereLost: "Onde perdi tempo",
    vsPerfect: "Face à Perfect Run",
    shareNote: (pct) => `${pct} % do tempo a recuperar nesta run`,
    nothingLost: "Esta run tem o melhor tempo em todos os sectores.",
    openSector: (n) => `Ver sector ${n}`,
    mainChance: "Principal oportunidade de melhoria",
    shareOfLoss: (n, pct) =>
      `O Sector ${n} representa aproximadamente ${pct}% do tempo que podes recuperar nesta passagem.`,
    bestLap: "Melhor volta",
    perfectLap: "Perfect Lap",
    lapN: (n) => `Volta ${n}`,
    lapsCombined: (n) => `${n} voltas combinadas`,
    vsBestLap: "Face à melhor volta",
    consistency: "Consistência",
    spreadNote: (n) => `Desvio padrão · ${n} voltas`,
    lapsAndSectors: "Voltas e sectores",
    lapsSectorsCount: (laps, sectors) => `${laps} voltas · ${sectors} sectores`,
    lap: "Volta",
    lapTrend: "Evolução dos tempos por volta",
    bestLapVsPerfect: "Melhor volta vs. Perfect Lap",
    cellTitle: (sector, lap) => `Sector ${sector} — Volta ${lap}`,
    comparedWithLap: (lap) => `Comparação com a Volta ${lap}`,
    selectedLap: "Volta selecionada",
    bestSector: "Melhor sector",
    difference: "Diferença",
    noLaps: "Nenhuma volta cruza todas as linhas de sector.",
  },

  tabs: {
    label: "Secções da sessão",
    overview: "Visão geral",
    sectors: "Sectores",
    lapsSectors: "Voltas e sectores",
    events: "Eventos",
    suspension: "Suspensão",
    telemetry: "RAW",
    soon: "Em breve",
    needsTrack: "Precisa de uma pista associada.",
    needsLines: "Esta pista não tem linhas de sector.",
    assignTrack: "Associar pista",
    editTrack: "Editar pista",
    distribution: "Distribuição de eventos",
    totals: "Resumo de eventos",
    inRun: (n) => `${n} na run`,
    stats: {
      min: "Mín",
      max: "Máx",
      mean: "Média",
      empty: "Escolhe uma métrica para desenhar.",
    },
  },

  resume: {
    duration: "Duração",
    distance: "Distância",
    maxSpeed: "Vel. máx",
    maxG: "High G",
    highGPeak: (g) => `High-G ${g} G`,
    impacts: "Impactos",
    curves: "Curvas",
    jumps: "Saltos",
    airtime: "No ar",
    rough: "Acidentado",
    track: "Pista",
    trackLength: "Distância",
    trackDrop: "Desnível",
    noTrack: "Sem pista",
    editTrack: "Editar pista",
  },

  sag: {
    line: "SAG1",
    lineToggle: "Linha SAG",
    relativeToggle: "Relativo ao SAG",
  },
  zoom: {
    in: "Aproximar",
    out: "Afastar",
    reset: "Repor zoom",
    values: "Valores",
    trimSet: "Recorte da sessão",
    trim: "Recortar a sessão",
  },

  map: {
    title: "Mapa",
    route: "Percurso da sessão no mapa",
    zoomIn: "Aproximar",
    zoomOut: "Afastar",
    frame: "Enquadrar o percurso",
    expand: "Abrir o mapa em grande",
    resizeWidth: "Redimensionar o mapa",
    resizeHeight: "Redimensionar a altura do mapa",
    namesCredit: "Nomes &copy; OpenStreetMap",
    noGps: "Sem sinal de GPS",
    follow: "Seguir o cursor",
  },

  reading: {
    prompt: "Toca ou arrasta sobre o gráfico para ler um instante.",
    derived: "Derivadas (calculadas)",
    whatIs: (label) => `O que é ${label}`,
    split: "Repartir a leitura",
    min: "Mín",
    max: "Máx",
    avg: "Média",
  },

  card: {
    confidence: "Confiança",
    now: (value) => `Agora ${value}`,
    nowWord: "Agora",
    speedNow: "Velocidade na curva",
    profileMarks: ["Entrada", "Mín.", "Saída"],
    curveSpan: "Intervalo da curva",
    minSpeed: "Velocidade mínima",
    exitSpeed: "Velocidade à saída",
    peak: "Máximo",
    current: "Valor atual",
    before: (seconds) => `${seconds} s antes`,
    after: (seconds) => `${seconds} s depois`,
  },

  vibration: {
    text: (pct) => `Vibração elevada · ${pct}% do tempo`,
    title:
      "O sensor esteve sujeito a mais de 5 g em média nesta parte da volta. Aí, a direção da força deixa de indicar a posição da mota, por isso a inclinação fica escondida nesses instantes, e os G também podem estar errados. Confirma que o sensor está bem fixo ao quadro, e não numa peça que se mexa ou rode com a direção.",
    pitchTitle:
      "Inclinação escondida: há demasiada vibração neste instante para a ler.",
  },
  realignment: {
    text: (pct) => `IMU realinhado · ${pct}% do tempo`,
    lost: (pct) => ` · ${pct}% irrecuperável`,
    title: (stretches, windowS) =>
      `O logger gravou ${stretches} troço${stretches === 1 ? "" : "s"} com as seis palavras de cada amostra rodadas — giroscópio nos canais do acelerómetro e vice-versa. A app pô-las no sítio pela física (1 g no acelerómetro, quase nada no giroscópio, em janelas de ${windowS} s). Em andamento forte a correção é aproximada.`,
    lostTitle: (pct) =>
      ` ⚠ Em ${pct}% do tempo a rotação muda mais depressa do que uma janela consegue seguir e a correção não pegou: esses troços não são de confiança, nem os máximos que saem deles.`,
    doubtful: (pct) => `IMU duvidoso · ${pct}% do tempo`,
    doubtfulTitle: (pct) =>
      `Em ${pct}% do tempo o acelerómetro e o giroscópio não dão leituras normais para um sensor numa bicicleta. A app não corrigiu nada: esses troços não são de confiança, nem os máximos que saem deles.`,
  },

  mounting: {
    sensor: "Referencial: sensor",
    sensorTitle:
      "O ficheiro não traz calibração — os ângulos são os do sensor, não os da bicicleta.",
    frontUndefined: "Bicicleta · frente por definir",
    frontUndefinedTitle:
      "Gravidade alinhada pela calibração. Sem GPS, ou sem acelerações e travagens suficientes, para descobrir a frente.",
    orientationFrom: (from, pct) =>
      `Bicicleta · orientação de ${from} (${pct}%)`,
    frontByLogger: (pct) => `Bicicleta · frente pelo logger (${pct}%)`,
    loggerTitle: (intervals, pct, yaw) =>
      `Calibração em dois passos no logger: parado para a gravidade, a andar a direito para a frente, com ${intervals} votos de aceleração e travagem do GPS e ${pct}% de confiança. O sensor está a ${yaw}° da frente. Eixos: X frente, Y esquerda, Z cima.`,
    inheritedTitle: (from) =>
      ` Esta sessão não trazia orientação própria: usa a de "${from}", por o sensor ter estado na mesma posição.`,
    frontAt: (yaw, pct) => `Bicicleta · frente a ${yaw}° do sensor (${pct}%)`,
    gpsTitle: (intervals, pct) =>
      `A frente foi encontrada em ${intervals} intervalos de aceleração e travagem do GPS; confiança ${pct}%.`,
    frontUncertain: (pct) => `Bicicleta · frente incerta (${pct}%)`,
    uncertainTitle: (yaw, pct, intervals) =>
      `A volta votou ${yaw}° com ${pct}% de confiança em ${intervals} intervalos — pouco para rodar os eixos. A frente fica a do sensor.`,
    invertedAxes: " · eixos invertidos",
    invertedTitle:
      " ⚠ Nas curvas, o giroscópio de guinada roda contra o rumo do GPS — os eixos do sensor não são os de um sensor destro. Verificar o firmware antes de confiar no lean.",
  },

  shockWindow: (ms, hz) => `A janela do choque: ${ms} ms a ${hz} Hz`,

  chart: {
    cursor: "Cursor da sessão",
    rawData: "dados brutos",
    envelope: (ms) => `envelope ~${ms} ms`,
    short: {
      curveLeft: "Curva ←",
      curveRight: "Curva →",
      jump: "Salto",
      drop: "Drop",
      rough_section: "Acidentado",
      braking: "Travagem",
      impact: "Impacto",
      crash: "Queda",
    },
    plural: {
      curve: "Curvas",
      jump: "Saltos",
      drop: "Drops",
      rough_section: "Acidentados",
      braking: "Travagens",
      crash: "Quedas",
    },
  },
};

export const analysis = { en, pt };

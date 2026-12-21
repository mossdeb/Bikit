/**
 * Pro dictionary, namespace `report` (2026-09-24): the session report —
 * the three sections' names, figures and sentences (lib/imu/report.ts and
 * the report page) — and, nested, the setup model and form (`setup`: the
 * summary line, the differences, the spread, the dialog) and the bikes
 * pages under Pro (`bikes`).
 *
 * The technical vocabulary stays as it is in both languages: Harshness,
 * Chassis Movement, Chatter, Rider, Bike, Trail, Bike setup, Stroke,
 * Rebound, SAG, the units. Percentages are handed in already formatted
 * (proPercent), so the Portuguese "30 %" and the English "30%" are the
 * caller's business, not the sentence's.
 */
const en = {
  /** The client component, while the file is on its way. */
  loadingSession: "Loading the session…",
  /** The report page's header. */
  page: {
    report: "Report",
  },
  /** The Bike card's two doors. */
  setupTrigger: "Bike setup for this session",
  compareSetups: "Compare setups",
  /** What each section is, for the "i" beside its name, when the section
   * has no caveat of its own. */
  info: {
    bike: "How the bike responded to the ground, read by the sensor on the frame.",
    rider:
      "How the run was ridden: the speed, the corners and the braking, read from the GPS fused with the accelerometer.",
    trail:
      "What the trail asked for: the distance, the elevation, the ground, the impacts, the corners and the jumps.",
  },
  subtitle: {
    rider: "Riding performance",
    bike: "Bike behaviour",
    trail: "Trail characteristics",
  },
  highlights: {
    rider: "Corners where most was lost",
    bike: "Impacts that went on oscillating the most",
    trail: "Hardest stretches",
  },
  units: {
    perKm: "per km",
    points: "points",
  },
  /** The tiles' names. The band-carrying ones (Chassis Movement 2–12 Hz,
   * Chatter 12–60 Hz) and Harshness are the lab's own words. */
  metric: {
    avgSpeed: "Average speed",
    maxSpeed: "Max speed",
    cornerRetention: "Corner retention",
    rightLeft: "Right · left",
    apexLoss: "Apex loss",
    consistency: "Consistency",
    brakings: "Braking",
    speedKeptInRough: "Speed kept in rough",
    harshness: "Harshness",
    chassisMovement: "Chassis Movement 2–12 Hz",
    chatter: "Chatter 12–60 Hz",
    residualOscillation: "Residual oscillation",
    recovery: "Recovery",
    stability: "Stability",
    distance: "Distance",
    elevation: "Elevation",
    roughness: "Roughness",
    impacts: "Impacts",
    corners: "Corners",
    naturalSpeed: "Natural speed",
    jumps: "Jumps",
  },
  /** One line under each figure saying what it is or how it was read. */
  hint: {
    avgSpeed: "while moving, above 3 km/h",
    retentionCorrected:
      "exit over the exit gravity alone would give, averaged over the corners",
    retention: "exit over entry, averaged over the corners",
    rightLeft: (right: number, left: number): string =>
      `${right} right-hand corners, ${left} left-hand`,
    apexLoss: "how much of the entry speed was lost by the minimum, on average",
    consistency: "spread of the retention across corners; lower is more even",
    brakings: (beforeCurve: number, total: number): string =>
      `${beforeCurve} of ${total} into a corner`,
    speedKeptInRough:
      "speed through the rough sections over the stretch before them",
    /** Appended to the bike hints when the figure is read over the rough
     * sections only, as a suffix with its leading space. */
    inRough: " in the rough sections",
    harshness: (where: string): string =>
      `peak (p99) over RMS of the dynamic force${where}; higher is harsher`,
    chassisMovement: (where: string): string =>
      `RMS of the force in the chassis-movement band${where}; what the compression damping controls`,
    chatter: (where: string): string =>
      `RMS of the force in the chatter band${where}; what gets through from the tyres to the frame`,
    residualOscillation: (ms: number): string =>
      `2–12 Hz energy in the ${ms} ms after an impact over its peak, median; less is the damper closing the hit`,
    recovery: (g: string, s: string, n: number): string =>
      `2–12 Hz energy in the 200 ms before the next hit over the previous one's peak, for hits of ${g} G or more less than ${s} s apart; median of ${n}. Less is the bike arriving settled at the next`,
    stability:
      "spread of the pitch and the lean in the rough sections; less pitch is the frame resisting compressions better",
    gradient: (percent: string, descending: boolean): string =>
      `average gradient ${percent} ${descending ? "downhill" : "uphill"}`,
    roughness: (percent: string): string =>
      `${percent} of the time in rough sections`,
    impacts: (total: number, severity: number | null): string =>
      severity != null
        ? `${total} in total, average severity ${severity}/100`
        : `${total} in total`,
    corners: (total: number, radiusM: number | null): string =>
      radiusM != null
        ? `${total} in total, median radius ~${radiusM} m`
        : `${total} in total`,
    naturalSpeed:
      "median on the straights, outside corners, braking and rough ground",
    jumps: (airtimeS: string | null): string =>
      airtimeS != null
        ? `${airtimeS} s in the air in total`
        : "no jumps detected",
  },
  /** The instants worth going back to. */
  highlight: {
    cornerRight: "Right-hand corner",
    cornerLeft: "Left-hand corner",
    corner: (
      entry: number,
      min: number,
      exit: number,
      retention: string,
    ): string => `${entry} → ${min} → ${exit} km/h · retention ${retention}`,
    impact: "Impact",
    impactDetail: (percent: string): string =>
      `${percent} of the hit went on oscillating`,
    roughSection: "Rough section",
  },
  /** The sections' conclusions, in words. */
  headline: {
    /** `worse` names the side that cost more, "none" when the two sides
     * are within 5 points of each other, null without both sides. */
    corners: (
      avg: string,
      worse: "right" | "left" | "none" | null,
      low: string,
      high: string,
    ): string =>
      `Kept ${avg} on average through the corners` +
      (worse === "none"
        ? ", with no difference between the two sides"
        : worse
          ? `, with the ${worse === "right" ? "right-hand" : "left-hand"} corners costing more (${low} against ${high})`
          : "") +
      ".",
    brakings: (n: number, ratePerKm: string | null, share: string): string =>
      `${n === 1 ? "Braked once" : `Braked ${n} times`}${ratePerKm != null ? `, ${ratePerKm} per km` : ""}, ${share} ${n === 1 ? "of it" : "of them"} into corners.`,
    noGps:
      "Without GPS there are no speeds, and riding is read by speed: the corners have no retention.",
    noRiding: "No corners or braking detected: nothing to judge the riding by.",
    decayOne: (percent: string): string =>
      `After the one impact ${percent} of the hit went on oscillating in the frame.`,
    decay: (percent: string, n: number): string =>
      `After an impact ${percent} of the hit goes on oscillating in the frame, median of ${n}.`,
    bands: (chassisG: string, chatterG: string, rough: boolean): string =>
      `Chassis at ${chassisG} G and chatter at ${chatterG} G${rough ? " on rough ground" : " over the whole recording"}.`,
    bikeUntested:
      "With no impacts or rough ground, the bike was not put to the test.",
    bikeCaveat:
      "A sensor on the frame measures the trail as filtered by the bike. These figures only make sense compared with another run on the same trail, with another setup or another bike.",
    /** The Trail sentence's bits, joined with commas. */
    drop: (m: string, descending: boolean): string =>
      `${m} m ${descending ? "down" : "up"}`,
    cornersCount: (n: number): string =>
      n === 1 ? "1 corner" : `${n} corners`,
    impactsCount: (n: number): string =>
      n === 1 ? "1 impact" : `${n} impacts`,
    roughShare: (percent: string): string =>
      `${percent} of the time on rough ground`,
    noEvents: "A route with no events.",
  },

  /** The setup model (lib/imu/setup.ts) and its form. */
  setup: {
    /** The blocks' headings when the bike has no component names. */
    fork: "Fork",
    shock: "Shock",
    /** The summary line's tyres: "Tyres 24/26 psi". */
    tyres: (front: string, rear: string): string =>
      `Tyres ${front}/${rear} psi`,
    /** The sag with its share of the travel: "sag 40 mm (25%)". */
    sag: (mm: string, share: string | null): string =>
      `sag ${mm} mm${share != null ? ` (${share})` : ""}`,
    /** What each knob is called in a difference and in the spread. */
    knob: {
      pressurePsi: "pressure",
      springRateLbs: "spring",
      travelMm: "travel",
      sagMm: "sag",
      compression: "C",
      compressionHigh: "HSC",
      compressionLow: "LSC",
      rebound: "R",
      reboundHigh: "HSR",
      reboundLow: "LSR",
    },
    /** The block a changed knob belongs to, short, before the knob. */
    diffFork: "fork",
    diffShock: "shock",
    diffTyreFront: "front tyre",
    diffTyreRear: "rear tyre",
    diffRider: "rider",
    /** The direction a change went, in a mechanic's words. */
    direction: {
      clicksUp: "more open",
      clicksDown: "more closed",
      springUp: "firmer",
      springDown: "softer",
      sagUp: "softer",
      sagDown: "firmer",
      tireUp: "harder",
      tireDown: "softer",
    },
    /** The spread of a set of setups: what they hold constant, named with
     * its value, and what varies, named by knob. */
    spread: {
      fork: "fork",
      shock: "shock",
      sagConstant: (name: string, mm: string): string =>
        `the ${name}'s sag at ${mm} mm`,
      travelConstant: (name: string, mm: string): string =>
        `the ${name}'s travel at ${mm} mm`,
      damperConstant: (name: string, value: string): string =>
        `the ${name} at ${value}`,
      knobVaries: (knob: string, name: string): string =>
        `${knob} on the ${name}`,
      tyresConstant: (front: string, rear: string): string =>
        `the tyres at ${front}/${rear} psi`,
      tyreFrontVaries: "front tyre",
      tyreRearVaries: "rear tyre",
      weightConstant: (kg: string): string => `the weight at ${kg} kg`,
      weightVaries: "rider weight",
    },
    /** The dialog. */
    form: {
      title: "Bike Setup",
      triggerTitle: "The bike's setup for this run",
      setupName: "Name",
      preset: "Current setup",
      presetNone: "Custom",
      newSetupHint:
        "It starts from the bike's current setup: change at least one value to make a new one.",
      setupNamePlaceholder: "e.g. Race, Wet",
      tyres: "Tyres",
      front: (label: string): string => `Front · ${label}`,
      frontPressure: "Front pressure",
      rear: (label: string): string => `Rear · ${label}`,
      rearPressure: "Rear pressure",
      riderWeight: "Weight, kitted up",
      notes: "Notes",
      notesPlaceholder: "something to remember about this setup",
      air: "Air",
      coil: "Coil",
      travel: "Travel",
      rearTravel: "Rear wheel travel",
      pressure: "Pressure",
      spring: "Spring",
      compression: "Compression",
      dual: "High/low",
      single: "Single",
      lowSpeed: "Low speed",
      highSpeed: "High speed",
      clicks: "Clicks",
      clicksUnit: "clicks",
      sagShare: (percent: string): string => `${percent} of the travel`,
      /** The frame's geometry, under the bike's mark (2026-10-27). */
      wheelbase: "Wheelbase",
      headAngle: "Head angle",
      geometry: "Geometry",
      /** Beside the share on the sag's bar: "33% SAG" (it said "of the
       * travel" until 2026-10-28). */
      sagOfTravel: "SAG",
      /** The logger's live SAG (firmware V19.0.038, 2026-11-22): both
       * ends' compression read by the linear sensors as the rider sits. */
      liveSag: {
        /** The button on the setup and the popup's title (2026-11-23). */
        start: "Live SAG",
        title: "Live SAG",
        close: "Close",
        connecting: "Connecting to the logger…",
        authenticating: "Unlocking the logger…",
        starting: "Starting the live reading…",
        settle: "Sit on the bike in your riding position and hold still.",
        steady: "Steady — ready to save.",
        stale: "The logger stopped sending readings.",
        save: "Save reading",
        /** The link failed or was refused: try again from the popup. */
        retry: "Connect again",
        /** Beside the share on each end's bar. */
        ofTravel: "of travel",
        /** The geometry card without the numbers to tilt the bike. */
        needsNumbers:
          "Fill in the stroke, the rear wheel travel, the wheelbase and the head angle to see the bike's balance.",
      },
      /** Deleting a bike's setup from its Pro page (2026-10-27). */
      delete: "Delete",
      deleteConfirm: "Confirm delete",
      deleting: "Deleting…",
      deleteWarning: (sessions: string): string =>
        `The sessions that rode on it (${sessions}) stay, with no setup. This cannot be undone.`,
      /** The rider-sag calibration step, read from the file (firmware V18).
       * Its card is "Bike Balance" (by request, 2026-10-28; was "IMU SAG"). */
      riderSag: {
        title: "Bike Balance",
        rearCompare: "Rear drop, two ways",
        bySensor: "Sensor",
        byShock: "Shock",
        ofWheelTravel: (percent: string): string =>
          `${percent} of wheel travel`,
        rearDiverges: (mm: string): string =>
          `These differ by ${mm}, so check them before relying on either: measure the sag again and repeat the calibration with the rider in the same position.`,
        importLabel: "Import rider SAG",
        importHint: "Pick BIKIT.SAG and BIKIT.CAL from the logger's card.",
        importReplace: "Replace",
        importRemove: "Remove",
        imported: (count: number, deg: string): string =>
          `Calibration ${count} · ${deg}`,
        importErrors: {
          unknown: "These aren't BIKIT.SAG and BIKIT.CAL files.",
          needsSag: "BIKIT.SAG is missing: pick both files together.",
          needsCal: "BIKIT.CAL is missing: pick both files together.",
          corrupt: "The files are damaged and couldn't be read.",
          otherCalibration: "These two files come from different calibrations.",
        },
        noseUp: (deg: string): string => `${deg} nose up`,
        noseDown: (deg: string): string => `${deg} nose down`,
        level: "Frame level",
        rearDeeper: (mm: string): string =>
          `The rear sinks ${mm} more than the front`,
        frontDeeper: (mm: string): string =>
          `The front sinks ${mm} more than the rear`,
        same: "Front and rear sink the same",
        needsWheelbase: "Enter the wheelbase to read it in mm.",
        /** Each end's vertical drop, from the fork's sag and the head
         * angle — the rear's is the one the sensor measured. */
        displacement: "Estimated vertical displacement",
        /** The switch between the rider on and the empty bike. */
        riderToggle: "with Rider",
        emptyBike: "empty bike, the reference",
        infoDescription:
          "Measures how much the bike tilts when the rider gets on, comparing its position unladen with the rider in their riding position.\n\nPositive angle (+): the rear suspension sank more than the front.",
        infoMethodLabel: "Calculation:",
        infoMethod:
          "uses the measured tilt, the wheelbase and the fork's sag to estimate how far the front and the rear sank.",
        infoFootnote:
          "Note: the values are estimates and include the tyres' compression. They hold for the calibration that was carried out. The head angle with the rider assumes the frame chart's is measured without a rider; some brands publish it already at sag.",
        front: "Front",
        rear: "Rear",
        deeperRear: "deeper at the rear",
        deeperFront: "deeper at the front",
        frontCaption: "from the fork's sag",
        rearCaption: "from the sensor",
        /** The head angle with the rider on: the frame's less the pitch —
         * nose up slackens it (by request, 2026-10-28). */
        headAngle: "Head angle",
        dropsNote:
          "Vertical. The front from the fork's sag and the head angle; the rear from the sensor.",
        needsForkSag:
          "With the fork's sag and the head angle, it splits the front from the rear.",
        /** The bike's readings, one per calibration (migration 00052). */
        historyTitle: "Rider sag history",
        historyHint:
          "One line per logger calibration, with the setup of the first run that carried it.",
        calibration: (n: number): string => `Calibration ${n}`,
        sessions: (n: number): string => (n === 1 ? "1 run" : `${n} runs`),
        thisRecording: "This recording",
        roll: (deg: string): string => `roll ${deg}`,
        noSetup: "No setup recorded",
        none: "No rider-sag step in this recording.",
      },
    },
    /** The server action's refusals. */
    errors: {
      invalidValues: "Invalid setup values.",
      emptySetup: "Fill in at least one value.",
      setupNotFound: "Setup not found.",
      sameAsExisting: (name: string | null): string =>
        `${name ? `"${name}"` : "A setup of this bike"} already has these values. Change at least one to make a new setup.`,
      sessionNotFound: "Session not found.",
      noResponse: "No response.",
      /** The request itself failed (network, a page older than the
       * deploy): nothing was answered, so nothing is known saved. */
      requestFailed: "Could not reach the server. Reload the page and try again.",
    },
  },

  /** The bikes pages under Pro. */
  bikes: {
    /** The page's tabs (2026-11-15): the bikes, the riders written on the
     * sessions, and the timed tracks. */
    tabs: { bikes: "Bikes", riders: "Riders", tracks: "Tracks" },
    riderCount: (n: number): string => (n === 1 ? "1 rider" : `${n} riders`),
    trackCount: (n: number): string => (n === 1 ? "1 track" : `${n} tracks`),
    bikeCount: (n: number): string => (n === 1 ? "1 bike" : `${n} bikes`),
    runCount: (n: number): string => (n === 1 ? "1 run" : `${n} runs`),
    lastRide: (date: string): string => `Last ride ${date}`,
    trackDelete: {
      title: (name: string): string => `Delete ${name}?`,
      description: (runs: number): string =>
        runs === 0
          ? "The track's lines go. No run counts on it."
          : `The track's lines go. Its ${runs === 1 ? "run stays" : `${runs} runs stay`}, and ${runs === 1 ? "takes" : "take"} the most similar track left when next opened.`,
      aria: (name: string): string => `Delete ${name}`,
    },
    riderDelete: {
      title: (name: string): string => `Delete ${name}?`,
      description: (name: string, sessions: number): string =>
        `The name "${name}" is taken off ${sessions === 1 ? "its session" : `its ${sessions} sessions`}. The sessions themselves stay, with all their data.`,
      aria: (name: string): string => `Delete ${name}`,
    },
    noRiders:
      "No riders yet. The rider's name written on a session shows up here.",
    noTracks:
      "No tracks yet. Draw one from a session's start and finish lines.",
    trackPlaceUnknown: "No location",
    title: "Bikes",
    empty: "No bikes yet. Register one in Bikit and it shows up here.",
    /** "2 setups in 5 sessions" — the two counts come formatted from
     * common.setup and common.session. */
    setupsInSessions: (setups: string, sessions: string): string =>
      `${setups} in ${sessions}`,
    bikeInApp: "the bike in Bikit",
    noSetups:
      "No session of this bike has a setup recorded. Open a session and record its setup; it shows up here.",
    noValues: "No values",
    /** Adding a bike from Pro (2026-10-27): the few facts the lab needs. */
    add: "Add bike",
    addTitle: "Add bike",
    addDescription:
      "The bike the sensor rides on. Components and maintenance stay in Bikit.",
    name: "Name",
    namePlaceholder: "e.g. Orbea Wild",
    type: "Type",
    brand: "Brand",
    model: "Model",
    year: "Year",
    cancel: "Cancel",
    create: "Add bike",
    creating: "Adding…",
    errors: {
      nameRequired: "Give the bike a name, or its brand and model.",
      limit: (max: number): string =>
        `Your plan is limited to ${max} bike${max === 1 ? "" : "s"}.`,
      invalid: "Check the bike's details.",
      notFound: "Bike not found.",
    },
    delete: "Delete",
    deleteTitle: (name: string): string => `Delete ${name}?`,
    deleteBody: (sessions: string): string =>
      `Its components and maintenance history are deleted with it. Its sessions (${sessions}) and setups stay, without a bike. This cannot be undone.`,
    deleteConfirm: "Delete bike",
    /** A setup for the bike, before any session (2026-10-27). */
    newSetup: "New setup",
    newSetupTitle: "New setup",
    upcoming: "Next imports",
    createdOn: (date: string): string => `created ${date}`,
    deleting: "Deleting…",
    /** The bike's ⋯ menu on its Pro page (2026-10-28): edit and delete. */
    actions: "Bike options",
    edit: "Edit",
    editTitle: "Edit bike",
    save: "Save",
    saving: "Saving…",
  },
};

const pt: typeof en = {
  loadingSession: "A carregar a sessão…",
  page: {
    report: "Relatório",
  },
  setupTrigger: "Afinação da bicicleta nesta sessão",
  compareSetups: "Comparar Setups",
  info: {
    bike: "Como a bicicleta respondeu ao terreno, lido pelo sensor no quadro.",
    rider:
      "Como a volta foi conduzida: a velocidade, as curvas e as travagens, lidas do GPS fundido com o acelerómetro.",
    trail:
      "O que o percurso pediu: a distância, o desnível, o terreno, os impactos, as curvas e os saltos.",
  },
  subtitle: {
    rider: "Performance de condução",
    bike: "Comportamento da bicicleta",
    trail: "Características do percurso",
  },
  highlights: {
    rider: "Curvas onde mais se perdeu",
    bike: "Impactos que mais ficaram a oscilar",
    trail: "Troços mais duros",
  },
  units: {
    perKm: "por km",
    points: "pontos",
  },
  metric: {
    avgSpeed: "Velocidade média",
    maxSpeed: "Velocidade máx",
    cornerRetention: "Retenção nas curvas",
    rightLeft: "Direita · esquerda",
    apexLoss: "Perda no ápice",
    consistency: "Consistência",
    brakings: "Travagens",
    speedKeptInRough: "Vel. retida em acidentado",
    harshness: "Harshness",
    chassisMovement: "Chassis Movement 2–12 Hz",
    chatter: "Chatter 12–60 Hz",
    residualOscillation: "Oscilação residual",
    recovery: "Recuperação",
    stability: "Estabilidade",
    distance: "Distância",
    elevation: "Desnível",
    roughness: "Rugosidade",
    impacts: "Impactos",
    corners: "Curvas",
    naturalSpeed: "Velocidade natural",
    jumps: "Saltos",
  },
  hint: {
    avgSpeed: "em andamento, acima de 3 km/h",
    retentionCorrected:
      "saída sobre a saída que a gravidade daria, média das curvas",
    retention: "saída sobre entrada, média das curvas",
    rightLeft: (right, left) => `${right} curvas à direita, ${left} à esquerda`,
    apexLoss: "quanto da entrada se perdeu até ao mínimo, média",
    consistency: "desvio da retenção entre curvas; menor é mais regular",
    brakings: (beforeCurve, total) =>
      `${beforeCurve} de ${total} à entrada de uma curva`,
    speedKeptInRough:
      "velocidade dentro das zonas acidentadas sobre a do troço antes",
    inRough: " nas zonas acidentadas",
    harshness: (where) =>
      `pico (p99) sobre RMS da força dinâmica${where}; maior é mais seco`,
    chassisMovement: (where) =>
      `RMS da força na banda do movimento do quadro${where}; o que a compressão controla`,
    chatter: (where) =>
      `RMS da força na banda do chatter${where}; o que passa dos pneus ao quadro`,
    residualOscillation: (ms) =>
      `energia de 2–12 Hz nos ${ms} ms após um impacto sobre o pico dele, mediana; menos é o amortecedor a fechar a pancada`,
    recovery: (g, s, n) =>
      `energia de 2–12 Hz nos 200 ms antes da pancada seguinte sobre o pico da anterior, para pancadas de ${g} G ou mais a menos de ${s} s uma da outra; mediana de ${n}. Menos é a bicicleta a chegar assente à próxima`,
    stability:
      "desvio do pitch e da inclinação nas zonas acidentadas; menos pitch é o quadro a resistir melhor às compressões",
    gradient: (percent, descending) =>
      `gradiente médio ${percent} ${descending ? "a descer" : "a subir"}`,
    roughness: (percent) => `${percent} do tempo em zonas acidentadas`,
    impacts: (total, severity) =>
      severity != null
        ? `${total} no total, severidade média ${severity}/100`
        : `${total} no total`,
    corners: (total, radiusM) =>
      radiusM != null
        ? `${total} no total, raio mediano ~${radiusM} m`
        : `${total} no total`,
    naturalSpeed: "mediana nas retas, fora de curvas, travagens e acidentado",
    jumps: (airtimeS) =>
      airtimeS != null
        ? `${airtimeS} s no ar no total`
        : "nenhum salto detetado",
  },
  highlight: {
    cornerRight: "Curva à direita",
    cornerLeft: "Curva à esquerda",
    corner: (entry, min, exit, retention) =>
      `${entry} → ${min} → ${exit} km/h · retenção ${retention}`,
    impact: "Impacto",
    impactDetail: (percent) => `${percent} da pancada ficou a oscilar`,
    roughSection: "Zona acidentada",
  },
  headline: {
    corners: (avg, worse, low, high) =>
      `Reteve em média ${avg} nas curvas` +
      (worse === "none"
        ? ", sem diferença entre os dois lados"
        : worse
          ? `, com as curvas ${worse === "right" ? "à direita" : "à esquerda"} a custar mais (${low} contra ${high})`
          : "") +
      ".",
    brakings: (n, ratePerKm, share) =>
      `Travou ${n} ${n === 1 ? "vez" : "vezes"}${ratePerKm != null ? `, ${ratePerKm} por km` : ""}, ${share} ${n === 1 ? "dela" : "delas"} à entrada de curvas.`,
    noGps:
      "Sem GPS não há velocidades, e a condução lê-se pela velocidade: as curvas ficam sem retenção.",
    noRiding:
      "Sem curvas nem travagens detetadas: nada para avaliar na condução.",
    decayOne: (percent) =>
      `Depois do único impacto ${percent} da pancada ficou a oscilar no quadro.`,
    decay: (percent, n) =>
      `Depois de um impacto ${percent} da pancada fica a oscilar no quadro, mediana de ${n}.`,
    bands: (chassisG, chatterG, rough) =>
      `Chassis a ${chassisG} G e chatter a ${chatterG} G${rough ? " em terreno acidentado" : " ao longo da gravação"}.`,
    bikeUntested:
      "Sem impactos nem terreno acidentado, a bicicleta não foi posta à prova.",
    bikeCaveat:
      "Um sensor no quadro mede o trilho filtrado pela bicicleta. Estes valores só ganham sentido comparados com outra passagem na mesma pista, com outra afinação ou outra bicicleta.",
    drop: (m, descending) => `${m} m ${descending ? "a descer" : "a subir"}`,
    // The Portuguese sentence has always counted "1 curvas, 1 impactos":
    // kept as it was, the copy is not rewritten here.
    cornersCount: (n) => `${n} curvas`,
    impactsCount: (n) => `${n} impactos`,
    roughShare: (percent) => `${percent} do tempo em terreno acidentado`,
    noEvents: "Um percurso sem eventos.",
  },

  setup: {
    fork: "Garfo",
    shock: "Amortecedor",
    tyres: (front, rear) => `Pneus ${front}/${rear} psi`,
    sag: (mm, share) => `sag ${mm} mm${share != null ? ` (${share})` : ""}`,
    knob: {
      pressurePsi: "pressão",
      springRateLbs: "mola",
      travelMm: "curso",
      sagMm: "sag",
      compression: "C",
      compressionHigh: "HSC",
      compressionLow: "LSC",
      rebound: "R",
      reboundHigh: "HSR",
      reboundLow: "LSR",
    },
    diffFork: "garfo",
    diffShock: "amort.",
    diffTyreFront: "pneu dt.",
    diffTyreRear: "pneu tr.",
    diffRider: "rider",
    direction: {
      clicksUp: "mais aberto",
      clicksDown: "mais fechado",
      springUp: "mais firme",
      springDown: "mais macio",
      sagUp: "mais macio",
      sagDown: "mais firme",
      tireUp: "mais duro",
      tireDown: "mais mole",
    },
    spread: {
      fork: "garfo",
      shock: "amortecedor",
      sagConstant: (name, mm) => `o sag do ${name} a ${mm} mm`,
      travelConstant: (name, mm) => `o curso do ${name} a ${mm} mm`,
      damperConstant: (name, value) => `o ${name} a ${value}`,
      knobVaries: (knob, name) => `${knob} do ${name}`,
      tyresConstant: (front, rear) => `os pneus a ${front}/${rear} psi`,
      tyreFrontVaries: "pneu da frente",
      tyreRearVaries: "pneu de trás",
      weightConstant: (kg) => `o peso a ${kg} kg`,
      weightVaries: "peso do rider",
    },
    form: {
      title: "Bike Setup",
      triggerTitle: "A afinação da bicicleta nesta volta",
      setupName: "Nome",
      preset: "Setup atual",
      presetNone: "Personalizado",
      newSetupHint:
        "Parte da afinação atual da bicicleta: muda pelo menos um valor para criar um setup novo.",
      setupNamePlaceholder: "ex. Corrida, Molhado",
      tyres: "Pneus",
      front: (label) => `À frente · ${label}`,
      frontPressure: "Pressão à frente",
      rear: (label) => `Atrás · ${label}`,
      rearPressure: "Pressão atrás",
      riderWeight: "Peso equipado",
      notes: "Notas",
      notesPlaceholder: "algo a lembrar desta afinação",
      air: "Ar",
      coil: "Mola",
      travel: "Curso",
      rearTravel: "Curso da roda traseira",
      pressure: "Pressão",
      spring: "Mola",
      compression: "Compressão",
      dual: "Alta/baixa",
      single: "Simples",
      lowSpeed: "Baixa velocidade",
      highSpeed: "Alta velocidade",
      clicks: "Cliques",
      clicksUnit: "cliques",
      sagShare: (percent) => `${percent} do curso`,
      wheelbase: "Entre eixos",
      headAngle: "Ângulo de direção",
      geometry: "Geometria",
      sagOfTravel: "de SAG",
      liveSag: {
        start: "SAG em direto",
        title: "Live SAG",
        close: "Fechar",
        connecting: "A ligar ao logger…",
        authenticating: "A desbloquear o logger…",
        starting: "A iniciar a leitura em direto…",
        settle: "Sobe para a bicicleta na posição de condução e fica quieto.",
        steady: "Estável — podes guardar.",
        stale: "O logger deixou de enviar leituras.",
        save: "Guardar leitura",
        retry: "Ligar outra vez",
        ofTravel: "do curso",
        needsNumbers:
          "Preenche o stroke, o curso da roda traseira, o entre eixos e o ângulo de direção para ver o equilíbrio da bicicleta.",
      },
      delete: "Apagar",
      deleteConfirm: "Confirmar apagar",
      deleting: "A apagar…",
      deleteWarning: (sessions) =>
        `As sessões que a usaram (${sessions}) ficam, sem afinação. Não dá para desfazer.`,
      riderSag: {
        title: "Bike Balance",
        rearCompare: "Descida de trás, duas medidas",
        bySensor: "Sensor",
        byShock: "Amortecedor",
        ofWheelTravel: (percent) => `${percent} do curso da roda`,
        rearDiverges: (mm) =>
          `Diferem ${mm}, por isso confirma-as antes de confiar em qualquer uma: volta a medir o SAG e repete a calibração com o piloto na mesma posição.`,
        importLabel: "Importar Rider SAG",
        importHint: "Escolhe o BIKIT.SAG e o BIKIT.CAL do cartão do logger.",
        importReplace: "Substituir",
        importRemove: "Remover",
        imported: (count, deg) => `Calibração ${count} · ${deg}`,
        importErrors: {
          unknown: "Estes ficheiros não são o BIKIT.SAG e o BIKIT.CAL.",
          needsSag: "Falta o BIKIT.SAG: escolhe os dois ficheiros em conjunto.",
          needsCal: "Falta o BIKIT.CAL: escolhe os dois ficheiros em conjunto.",
          corrupt: "Os ficheiros estão danificados e não foi possível lê-los.",
          otherCalibration:
            "Estes dois ficheiros são de calibrações diferentes.",
        },
        noseUp: (deg) => `${deg} nariz acima`,
        noseDown: (deg) => `${deg} nariz abaixo`,
        level: "Quadro nivelado",
        rearDeeper: (mm) => `A traseira afunda ${mm} mais do que a frente`,
        frontDeeper: (mm) => `A frente afunda ${mm} mais do que a traseira`,
        same: "Frente e traseira afundam o mesmo",
        needsWheelbase: "Indica a distância entre eixos para ler em mm.",
        displacement: "Deslocamento vertical estimado",
        riderToggle: "com Rider",
        emptyBike: "bicicleta vazia, a referência",
        infoDescription:
          "Mede quanto a bicicleta inclina quando o rider sobe, comparando a posição sem peso e com o rider em posição de condução.\n\nÂngulo positivo (+): a suspensão traseira afundou mais do que a dianteira.",
        infoMethodLabel: "Cálculo:",
        infoMethod:
          "utiliza a inclinação medida, a distância entre eixos e o SAG do garfo para estimar o afundamento da frente e da traseira.",
        infoFootnote:
          "Nota: os valores são estimativas e incluem a compressão dos pneus. São válidos para a calibração realizada. O ângulo de direção com rider assume que o da tabela do quadro é medido sem rider; algumas marcas publicam-no já em sag.",
        front: "Frente",
        rear: "Traseira",
        deeperRear: "mais afundada atrás",
        deeperFront: "mais afundada à frente",
        frontCaption: "pelo SAG do garfo",
        rearCaption: "pelo sensor",
        headAngle: "Ângulo de direção",
        dropsNote:
          "Na vertical. A frente pelo SAG do garfo e o ângulo de direção; a traseira pelo sensor.",
        needsForkSag:
          "Com o SAG do garfo e o ângulo de direção, separa a frente da traseira.",
        historyTitle: "Histórico do rider sag",
        historyHint:
          "Uma linha por calibração do logger, com a afinação da primeira volta que a trouxe.",
        calibration: (n) => `Calibração ${n}`,
        sessions: (n) => (n === 1 ? "1 volta" : `${n} voltas`),
        thisRecording: "Esta gravação",
        roll: (deg) => `roll ${deg}`,
        noSetup: "Sem afinação registada",
        none: "Sem passo de rider sag nesta gravação.",
      },
    },
    errors: {
      invalidValues: "Valores da afinação inválidos.",
      emptySetup: "Preenche pelo menos um valor.",
      setupNotFound: "Afinação não encontrada.",
      sameAsExisting: (name) =>
        `${name ? `O setup "${name}"` : "Um setup desta bicicleta"} já tem estes valores. Muda pelo menos um para criar um setup novo.`,
      sessionNotFound: "Sessão não encontrada.",
      noResponse: "Sem resposta.",
      requestFailed: "Não foi possível falar com o servidor. Recarrega a página e tenta outra vez.",
    },
  },

  bikes: {
    tabs: { bikes: "Bicicletas", riders: "Riders", tracks: "Pistas" },
    riderCount: (n) => (n === 1 ? "1 rider" : `${n} riders`),
    trackCount: (n) => (n === 1 ? "1 pista" : `${n} pistas`),
    bikeCount: (n) => (n === 1 ? "1 bicicleta" : `${n} bicicletas`),
    runCount: (n) => (n === 1 ? "1 run" : `${n} runs`),
    lastRide: (date) => `Última volta ${date}`,
    trackDelete: {
      title: (name) => `Apagar ${name}?`,
      description: (runs) =>
        runs === 0
          ? "As linhas da pista saem. Nenhuma run conta nela."
          : `As linhas da pista saem. ${runs === 1 ? "A run fica" : `As ${runs} runs ficam`} e ${runs === 1 ? "recebe" : "recebem"} a pista mais parecida que sobrar, quando ${runs === 1 ? "for aberta" : "forem abertas"}.`,
      aria: (name) => `Apagar ${name}`,
    },
    riderDelete: {
      title: (name) => `Apagar ${name}?`,
      description: (name, sessions) =>
        `O nome "${name}" sai ${sessions === 1 ? "da sessão dele" : `das ${sessions} sessões dele`}. As sessões ficam, com todos os dados.`,
      aria: (name) => `Apagar ${name}`,
    },
    noRiders:
      "Ainda não há riders. O nome do rider escrito numa sessão aparece aqui.",
    noTracks:
      "Ainda não há pistas. Desenha uma a partir da partida e da chegada de uma sessão.",
    trackPlaceUnknown: "Sem localização",
    title: "Bicicletas",
    empty: "Ainda não há bicicletas. Regista uma no Bikit e ela aparece aqui.",
    setupsInSessions: (setups, sessions) => `${setups} em ${sessions}`,
    bikeInApp: "a bicicleta no Bikit",
    noSetups:
      "Nenhuma sessão desta bicicleta tem afinação registada. Abre uma sessão e regista o setup dela; aparece aqui.",
    noValues: "Sem valores",
    add: "Adicionar bicicleta",
    addTitle: "Adicionar bicicleta",
    addDescription:
      "A bicicleta em que o sensor anda. Componentes e manutenção continuam no Bikit.",
    name: "Nome",
    namePlaceholder: "ex. Orbea Wild",
    type: "Tipo",
    brand: "Marca",
    model: "Modelo",
    year: "Ano",
    cancel: "Cancelar",
    create: "Adicionar bicicleta",
    creating: "A adicionar…",
    errors: {
      nameRequired: "Dá um nome à bicicleta, ou a marca e o modelo.",
      limit: (max) =>
        `O teu plano está limitado a ${max} bicicleta${max === 1 ? "" : "s"}.`,
      invalid: "Verifica os dados da bicicleta.",
      notFound: "Bicicleta não encontrada.",
    },
    delete: "Apagar",
    deleteTitle: (name) => `Apagar ${name}?`,
    deleteBody: (sessions) =>
      `Os componentes e o histórico de manutenção são apagados com ela. As sessões (${sessions}) e as afinações ficam, sem bicicleta. Não dá para desfazer.`,
    deleteConfirm: "Apagar bicicleta",
    newSetup: "Novo setup",
    newSetupTitle: "Novo setup",
    upcoming: "Próximas importações",
    createdOn: (date) => `criado a ${date}`,
    deleting: "A apagar…",
    actions: "Opções da bicicleta",
    edit: "Editar",
    editTitle: "Editar bicicleta",
    save: "Guardar",
    saving: "A guardar…",
  },
};

export const report = { en, pt };

/**
 * Pro dictionary, namespace `sessions` (2026-09-24): the sessions home
 * and one session's page — the list and its groups, the trash cans and
 * their confirmations, the settings dialog, the trim dialog, the instant
 * dashboard's labels — and the answers of the server actions in
 * src/lib/actions/imu.ts. The analysis card, the import dialog and the
 * report have namespaces of their own.
 *
 * Function entries annotate `: string`, or `typeof en` would infer
 * literal unions and the Portuguese side would not type-check.
 */
const en = {
  /** The sessions home (/pro). */
  list: {
    title: "Sessions",
    subtitle: "Import and analyse sessions",
    empty:
      "No sessions yet. Connect the device or import a .BKT file to get started.",
    /** A card's first line when the session rode on no registered bike. */
    noBike: "No bike",
    /** The header over the sessions that sit under no group. */
    ungrouped: "No group",
  },
  /** One group's section: the trash can on an empty group, and the line
   * that stands where its cards would. */
  group: {
    deleteTitle: "Delete group?",
    deleteDescription: (name: string): string =>
      `"${name}" has no sessions. The group will no longer exist.`,
    deleteAria: (name: string): string => `Delete the group ${name}`,
    renameTitle: "Rename group",
    renameDescription: "The day and the sessions stay as they are.",
    renameLabel: "Name",
    renameAria: (name: string): string => `Rename the group ${name}`,
    empty: "No sessions in this group.",
  },
  /** Several recordings in one ZIP (Dev info, 2026-12-24). */
  download: {
    group: (name: string): string => `Download all of ${name}`,
    selected: "Download",
    failed: (reason: string): string => `Nothing was downloaded. ${reason}`,
  },
  /** The list's multi-select (2026-12-15): a switch in the header, a box on
   * every card, and a bar with what can be done to the chosen ones. */
  select: {
    start: "Select sessions",
    stop: "Stop selecting",
    count: (n: number): string =>
      n === 0 ? "None selected" : n === 1 ? "1 selected" : `${n} selected`,
    toggle: (name: string): string => `Select the session ${name}`,
    all: "Select all",
    none: "Clear",
    moveGroup: "Change group",
    /** The group select's first line: nothing chosen yet, so Save waits. */
    pickGroup: "Choose a group…",
    moveTitle: "Change group",
    moveDescription: (n: number): string =>
      n === 1
        ? "The selected session moves to the group you choose."
        : `The ${n} selected sessions move to the group you choose.`,
    delete: "Delete",
    deleteTitle: (n: number): string =>
      n === 1 ? "Delete 1 session?" : `Delete ${n} sessions?`,
    deleteDescription: (n: number): string =>
      n === 1
        ? "The selected session and its original file will no longer exist. There is no way to bring them back."
        : `The ${n} selected sessions and their original files will no longer exist. There is no way to bring them back.`,
  },
  /** Deleting a session — the list's trash can and the settings dialog's
   * foot ask the same question. */
  deleteSession: {
    title: "Delete session?",
    description: (name: string): string =>
      `"${name}" and the original file will no longer exist. There is no way to bring them back.`,
    aria: (name: string): string => `Delete the session ${name}`,
    trigger: "Delete session",
  },
  /** One session's page header. */
  page: {
    report: "Report",
  },
  /** The share dialog: the filters laid over a photo (2026-12-23). The
   * figures' names are drawn in the picture, so they are kept short. */
  share: {
    title: "Share session",
    description:
      "Add a photo, or keep the background transparent to lay it over your photos and videos.",
    pick: "Filter",
    styles: {
      minimal: { name: "Minimal", description: "Top speed and the essentials" },
      performance: {
        name: "Performance",
        description: "A board with the forces on the bike",
      },
      telemetry: {
        name: "Telemetry",
        description: "The route and the ride's curves",
      },
      perfect: {
        name: "Perfect Run",
        description: "The best sectors added up, against this run",
      },
    },
    preview: (style: string): string => `Preview of the ${style} filter`,
    share: "Share",
    download: "Download PNG",
    downloadPhoto: "Download image",
    photo: {
      add: "Add photo",
      change: "Change photo",
      remove: "Remove photo",
      move: "Background photo. Drag it or use the arrow keys to frame it.",
      failed: "This photo could not be opened. Try a JPEG or a PNG.",
    },
    preparing: "Preparing…",
    shareFailed: "The share menu did not open. Download the picture instead.",
    renderFailed: "The picture could not be made. Close this and try again.",
    figures: {
      maxSpeed: "Max speed",
      distance: "Distance",
      duration: "Time",
      elevation: "Elevation",
      maxG: "Max G",
      airtime: "Airtime",
      jumps: "Jumps",
      impacts: "Impacts",
      harshness: "Harshness",
      chassisMovement: "Chassis Movement",
      chatter: "Chatter",
      forkUse: "Fork travel used",
      shockUse: "Shock travel used",
    },
    traces: { speed: "Speed", altitude: "Elevation", gForce: "G force" },
    perfect: {
      perfectRun: "Perfect Run",
      run: { thisRun: "This run", bestLap: "Best lap", bestRun: "Best run" },
      gap: "Difference",
      own: (n: number, total: number): string =>
        `${n} of ${total} sectors from this session`,
      loading: "Reading the runs on this track…",
      noTrack: "This session is not on a track.",
      needsTwo: "Needs two runs that cross every sector of this track.",
      noSectors: "This track is not split into sectors.",
    },
  },
  /** The instant dashboard's three instruments. "Rider" is the lab's word
   * in both languages. */
  dashboard: {
    rider: "Rider",
    accelerateBrake: "Acceleration and Braking",
    lateral: "Lateral movement",
    pitch: "Nose up and dive",
  },
  /** The settings dialog behind the three dots. */
  settings: {
    title: "Session settings",
    description:
      "The name, who rode, which bike carried the sensor, the track and the group it belongs to. The recording itself does not change, and can be downloaded exactly as it was stored.",
    /** The run's one track (2026-12-21), the same the track editor sets. */
    track: "Track (optional)",
    noTrack: "No track",
    /** The motorbike's filter: off by default, on from the start when the
     * logger was set to Motorcycle (2026-11-08). */
    engineFilter: "Motorbike: filter engine noise",
    engineFilterHint:
      "Only for motorbikes. Reduces the engine's vibration in this session's charts and G readings. The file and the events do not change. On by default when the logger was set to Motorcycle.",
    preparing: "Preparing…",
    download: (extension: string): string => `Download file (${extension})`,
    downloadFailed: (reason: string): string =>
      `Could not fetch the file: ${reason}.`,
    noStorageResponse: "no response from Storage",
    /** The file name when the session's own name is nothing but characters
     * a file system rejects. */
    fileFallbackName: "session",
  },
  /** The trim dialog. */
  trim: {
    title: "Trim the session",
    description: (fullDuration: string): string =>
      `Only the stretch between the two instants stays: the descent without the hike up or the roll back to the car. The file does not change and the trim can be lifted at any time. The times are the whole recording's, which lasts ${fullDuration}.`,
    start: "Start",
    end: "End",
    visibleWindow: "Visible window",
    suggest: "Suggest",
    wholeRecording: "Whole recording",
    hintFormat: "Write the times as mm:ss, with the end after the start.",
    tooShort: (minimum: string): string =>
      `The stretch has to last at least ${minimum}.`,
    isWhole: "The whole recording — the same as restoring the original.",
    kept: (kept: string, full: string): string =>
      `${kept} of ${full} stay. Time starts counting from the start of the trim.`,
    current: (start: string, end: string): string =>
      `Current trim: ${start}–${end}.`,
    noStretch:
      "The recording has no stretch of riding long enough to suggest one.",
    noGps: "Without GPS there is no speed to guess where the descent starts.",
    suggested:
      "The longest stretch above 3 km/h, with pauses of up to 10 s included.",
    submit: "Trim",
    restore: "Restore original",
  },
  /** The server actions' answers (src/lib/actions/imu.ts). "No access" is
   * common.noAccess. Where a Supabase message is quoted, it rides along
   * untranslated. */
  actions: {
    invalidPath: "Invalid file path.",
    sessionNeedsName: "The session needs a name.",
    invalidMetadata: "Invalid session metadata.",
    invalidTrackIndex: "Invalid track index.",
    bikeNotFound: "Bike not found.",
    bikeNeedsName: "The bike needs a name.",
    planBikeLimit: (plan: string, maxBikes: number): string =>
      `The ${plan} plan allows ${maxBikes} ${maxBikes === 1 ? "bike" : "bikes"}. Pick one from the list or change plan in the settings.`,
    createBikeFailed: "Could not create the bike.",
    groupNotFound: "Group not found.",
    groupNeedsName: "The group needs a name.",
    groupNameTaken: "There is already a group with that name on that day.",
    invalidGroupDay: "Invalid group day.",
    createGroupFailed: "Could not create the group.",
    groupHasSessions: "The group still has sessions.",
    sessionNotFound: "Session not found.",
    deletedButFileStayed: (reason: string): string =>
      `The session was deleted but the file stayed: ${reason}`,
    invalidTrimWindow: "Invalid trim window.",
    invalidSummary: "Invalid session summary.",
    /** The Snapshots whose gates the new window would leave out, by name;
     * the quotes are the language's own. */
    trimLeavesOutSnapshots: (names: string[]): string =>
      `The window leaves out the ${names.length === 1 ? "Snapshot" : "Snapshots"} ${names
        .map((name) => `“${name}”`)
        .join(", ")}. Widen the trim or delete it first.`,
    snapshotDidNotFollow: (name: string, reason: string): string =>
      `The trim was saved, but the Snapshot “${name}” did not follow: ${reason}`,
    invalidOrientation: "Invalid orientation.",
    emptyPin: "Empty PIN.",
  },
};

const pt: typeof en = {
  list: {
    title: "Sessões",
    subtitle: "Importe e analise sessões",
    empty:
      "Ainda não há sessões. Ligue o dispositivo ou importe um ficheiro .BKT para começar.",
    noBike: "Sem bicicleta",
    ungrouped: "Sem grupo",
  },
  group: {
    deleteTitle: "Apagar grupo?",
    deleteDescription: (name) =>
      `"${name}" não tem sessões. O grupo deixa de existir.`,
    deleteAria: (name) => `Apagar o grupo ${name}`,
    renameTitle: "Mudar nome do grupo",
    renameDescription: "O dia e as sessões ficam como estão.",
    renameLabel: "Nome",
    renameAria: (name) => `Mudar o nome do grupo ${name}`,
    empty: "Sem sessões neste grupo.",
  },
  download: {
    group: (name) => `Descarregar todos de ${name}`,
    selected: "Descarregar",
    failed: (reason) => `Nada foi descarregado. ${reason}`,
  },
  select: {
    start: "Selecionar sessões",
    stop: "Terminar seleção",
    count: (n) =>
      n === 0
        ? "Nenhuma selecionada"
        : n === 1
          ? "1 selecionada"
          : `${n} selecionadas`,
    toggle: (name) => `Selecionar a sessão ${name}`,
    all: "Selecionar todas",
    none: "Limpar",
    moveGroup: "Alterar grupo",
    pickGroup: "Escolhe um grupo…",
    moveTitle: "Alterar grupo",
    moveDescription: (n) =>
      n === 1
        ? "A sessão selecionada passa para o grupo que escolheres."
        : `As ${n} sessões selecionadas passam para o grupo que escolheres.`,
    delete: "Apagar",
    deleteTitle: (n) => (n === 1 ? "Apagar 1 sessão?" : `Apagar ${n} sessões?`),
    deleteDescription: (n) =>
      n === 1
        ? "A sessão selecionada e o ficheiro original deixam de existir. Não há forma de os repor."
        : `As ${n} sessões selecionadas e os ficheiros originais deixam de existir. Não há forma de os repor.`,
  },
  deleteSession: {
    title: "Apagar sessão?",
    description: (name) =>
      `"${name}" e o ficheiro original deixam de existir. Não há forma de os repor.`,
    aria: (name) => `Apagar a sessão ${name}`,
    trigger: "Apagar sessão",
  },
  page: {
    report: "Relatório",
  },
  share: {
    title: "Partilhar sessão",
    description:
      "Adiciona uma fotografia, ou deixa o fundo transparente para sobrepor às tuas fotos e vídeos.",
    pick: "Filtro",
    styles: {
      minimal: {
        name: "Minimal",
        description: "A velocidade máxima e o essencial",
      },
      performance: {
        name: "Performance",
        description: "Um quadro com as forças na bicicleta",
      },
      telemetry: {
        name: "Telemetry",
        description: "O percurso e as curvas da sessão",
      },
      perfect: {
        name: "Perfect Run",
        description: "Os melhores sectores somados, face a esta run",
      },
    },
    preview: (style) => `Pré-visualização do filtro ${style}`,
    share: "Partilhar",
    download: "Descarregar PNG",
    downloadPhoto: "Descarregar imagem",
    photo: {
      add: "Adicionar foto",
      change: "Trocar foto",
      remove: "Remover foto",
      move: "Fotografia de fundo. Arrasta-a ou usa as setas para a enquadrar.",
      failed:
        "Não foi possível abrir esta fotografia. Tenta um JPEG ou um PNG.",
    },
    preparing: "A preparar…",
    shareFailed: "O menu de partilha não abriu. Descarrega a imagem.",
    renderFailed:
      "Não foi possível criar a imagem. Fecha esta janela e tenta outra vez.",
    figures: {
      maxSpeed: "Velocidade máx",
      distance: "Distância",
      duration: "Tempo",
      elevation: "Desnível",
      maxG: "G máx",
      airtime: "No ar",
      jumps: "Saltos",
      impacts: "Impactos",
      harshness: "Harshness",
      chassisMovement: "Chassis Movement",
      chatter: "Chatter",
      forkUse: "Curso do garfo",
      shockUse: "Curso do amortecedor",
    },
    traces: { speed: "Velocidade", altitude: "Desnível", gForce: "Força G" },
    perfect: {
      perfectRun: "Perfect Run",
      run: {
        thisRun: "Esta run",
        bestLap: "Melhor volta",
        bestRun: "Melhor run",
      },
      gap: "Diferença",
      own: (n, total) => `${n} de ${total} sectores desta sessão`,
      loading: "A ler as runs desta pista…",
      noTrack: "Esta sessão não está numa pista.",
      needsTwo:
        "Precisa de duas runs que passem em todos os sectores desta pista.",
      noSectors: "Esta pista não está dividida em sectores.",
    },
  },
  dashboard: {
    rider: "Rider",
    accelerateBrake: "Acelerar e travar",
    lateral: "Movimento lateral",
    pitch: "Empinar e mergulhar",
  },
  settings: {
    title: "Definições da sessão",
    description:
      "O nome, quem pedalou, que bicicleta levou o sensor, a pista e o grupo a que pertence. A gravação em si não muda, e pode ser descarregada tal como foi guardada.",
    track: "Pista (opcional)",
    noTrack: "Sem pista",
    engineFilter: "Mota: filtrar o ruído do motor",
    engineFilterHint:
      "Só para motas. Reduz a vibração do motor nos gráficos e nos G desta sessão. O ficheiro e os eventos não mudam. Ligado por defeito quando o logger estava definido como Mota.",
    preparing: "A preparar…",
    download: (extension) => `Descarregar ficheiro (${extension})`,
    downloadFailed: (reason) => `Não foi possível obter o ficheiro: ${reason}.`,
    noStorageResponse: "sem resposta do Storage",
    fileFallbackName: "sessao",
  },
  trim: {
    title: "Recortar a sessão",
    description: (fullDuration) =>
      `Fica só o troço entre os dois instantes: a descida sem a subida a pé nem o rolar até ao carro. O ficheiro não muda e o recorte pode ser reposto a qualquer altura. Os tempos são os da gravação inteira, que dura ${fullDuration}.`,
    start: "Início",
    end: "Fim",
    visibleWindow: "Janela visível",
    suggest: "Sugerir",
    wholeRecording: "Gravação inteira",
    hintFormat: "Escreve os tempos como mm:ss, com o fim depois do início.",
    tooShort: (minimum) => `O troço tem de durar pelo menos ${minimum}.`,
    isWhole: "A gravação inteira — o mesmo que repor o original.",
    kept: (kept, full) =>
      `Ficam ${kept} de ${full}. O tempo passa a contar do início do recorte.`,
    current: (start, end) => `Recorte atual: ${start}–${end}.`,
    noStretch:
      "A gravação não tem um troço em andamento longo o suficiente para sugerir.",
    noGps: "Sem GPS não há velocidade para adivinhar onde a descida começa.",
    suggested:
      "O troço mais longo acima de 3 km/h, com pausas até 10 s incluídas.",
    submit: "Recortar",
    restore: "Repor original",
  },
  actions: {
    invalidPath: "Caminho de ficheiro inválido.",
    sessionNeedsName: "A sessão precisa de um nome.",
    invalidMetadata: "Metadados da sessão inválidos.",
    invalidTrackIndex: "Índice do traçado inválido.",
    bikeNotFound: "Bicicleta não encontrada.",
    bikeNeedsName: "A bicicleta precisa de um nome.",
    planBikeLimit: (plan, maxBikes) =>
      `O plano ${plan} permite ${maxBikes} ${maxBikes === 1 ? "bicicleta" : "bicicletas"}. Escolhe uma da lista ou muda de plano nas definições.`,
    createBikeFailed: "Não foi possível criar a bicicleta.",
    groupNotFound: "Grupo não encontrado.",
    groupNeedsName: "O grupo precisa de um nome.",
    groupNameTaken: "Já existe um grupo com esse nome nesse dia.",
    invalidGroupDay: "Dia do grupo inválido.",
    createGroupFailed: "Não foi possível criar o grupo.",
    groupHasSessions: "O grupo ainda tem sessões.",
    sessionNotFound: "Sessão não encontrada.",
    deletedButFileStayed: (reason) =>
      `A sessão foi apagada mas o ficheiro ficou: ${reason}`,
    invalidTrimWindow: "Janela de recorte inválida.",
    invalidSummary: "Resumo da sessão inválido.",
    trimLeavesOutSnapshots: (names) =>
      `A janela deixa de fora ${names.length === 1 ? "o Snapshot" : "os Snapshots"} ${names
        .map((name) => `«${name}»`)
        .join(", ")}. Alarga o recorte ou apaga-o primeiro.`,
    snapshotDidNotFollow: (name, reason) =>
      `O recorte ficou guardado, mas o Snapshot «${name}» não acompanhou: ${reason}`,
    invalidOrientation: "Orientação inválida.",
    emptyPin: "PIN vazio.",
  },
};

export const sessions = { en, pt };

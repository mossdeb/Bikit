/**
 * Pro dictionary, namespace `logger` (2026-11-08): the Logger area — its
 * header (the device card, whose words stay in `importing.device`), its
 * settings, and the Dev info ones.
 */
const en = {
  title: "Logger",
  description: "Connect to the logger to see its state and change how it records.",
  idleHint: "Connect to the logger over Bluetooth to see and change its settings.",
  simulated: "Simulated logger — nothing is sent to a real device.",
  connectSimulated: "Connect to the simulator",
  settingsTitle: "Settings",
  /** The GPS detail under the header, behind "Show more" (GPS_STATUS,
   * firmware V18.10, 2026-11-09). */
  gps: {
    show: "GPS details",
    hide: "Hide GPS details",
    unsupported: "This logger's firmware does not report GPS details yet.",
    reading: "Reading the GPS…",
    status: "Status",
    fix: "Fix",
    fixNone: "None",
    satellites: "Satellites",
    satellitesValue: (used: string, visible: string): string =>
      `${used} used · ${visible} visible`,
    accuracy: "Accuracy",
    age: "Last reading",
    ageValue: (seconds: string): string => `${seconds} s ago`,
    na: "–",
    states: {
      READY: "Ready",
      NO_DATA: "No data",
      NO_PVT: "No position",
      STALE: "Stale",
      NO_FIX: "No fix",
      LOW_SATS: "Few satellites",
      HIGH_HACC: "Low accuracy",
    } as Record<string, string>,
    explain: {
      READY: "The GPS meets the criteria to start recording.",
      NO_DATA: "No recent messages from the GPS.",
      NO_PVT: "Messages arrive, but no position solution has come yet.",
      STALE: "The position data expired or reception was poor.",
      NO_FIX: "No valid 2D or 3D fix.",
      LOW_SATS: "Fewer than 4 satellites in use.",
      HIGH_HACC: "Estimated accuracy worse than 30 m.",
    } as Record<string, string>,
  },

  settings: {
    /** Shown before connecting. */
    disconnected: "Connect to the logger to read its settings.",
    loading: "Reading the logger's settings…",
    /** CONFIG answered ERROR UNKNOWN_COMMAND. */
    unsupported:
      "This logger's firmware has no settings yet. Update the firmware to change them here.",
    readError: (error: string): string => `Could not read the settings: ${error}`,
    saved: "Saved on the logger.",
    notSent: "The logger did not send this setting.",
    power: {
      title: "Power & Recording",
      /** Under the title while the card is closed (2026-12-25). */
      summary: "Auto Stop, GPS Fix Protection, Sleep Mode and Sleep Timer",
      autoStop: "Auto Stop",
      /** The hint follows the switch: what happens with it on, and off. */
      autoStopOn:
        "The logger ends the recording once it confirms you have been still for long enough.",
      autoStopOff:
        "The recording carries on until you press the STOP button, even with the bike standing still.",
      /** GPS_FIX_PROTECTION (firmware V18.10, 2026-11-09): the hint
       * follows the switch, as Auto Stop's does. */
      gpsFix: "GPS Fix Protection",
      gpsFixOn:
        "The recording only starts once the GPS has a good fix. Without one, START is refused.",
      gpsFixOff:
        "The recording starts with or without a GPS fix. For bench tests.",
      /** AUTO_SLEEP: 1 = Timed, 0 = Motion-Aware (2026-11-08). */
      sleepMode: "Sleep Mode",
      sleepModeHint: "How the logger goes to sleep when it is not recording.",
      timedSleep: "Timed Sleep",
      timedSleepHint:
        "Sleeps once the Sleep Timer runs out, even while it detects movement.",
      motionSleep: "Motion-Aware Sleep",
      motionSleepHint:
        "Stays awake while it detects movement, even when not recording. The Sleep Timer starts once movement stops.",
      sleepAfter: "Sleep Timer",
      sleepAfterHint: "Time before the logger goes to sleep.",
      minutes: (n: number): string => `${n} min`,
    },
    vehicle: {
      title: "Vehicle Type",
      hint: "Saved with each session as metadata. The logger applies no filter.",
      bicycle: "Bicycle / E-MTB",
      bicycleHint: "Conventional and electric bikes",
      motorcycle: "Dirt Bike",
      motorcycleHint: "Motorbikes, with the engine's added vibration",
    },
    /** The suspension's linear sensors (firmware V20.5, 2026-11-22). */
    linear: {
      title: "Suspension Sensors",
      /** The title-line switch: both sensors on or off at once. */
      both: "Both suspension sensors",
      hint: "The fork on CH0, the shock on CH1.",
      /** CONFIG sent neither key: a firmware from before the sensors. */
      unsupported: "This logger's firmware has no suspension sensors.",
      /** LINEAR_TYPE / SHOCK_TYPE (firmware V20.7.2, 2026-11-25). */
      type: "Sensor type",
      typeLinear: "Linear",
      typeLinearHint: "Analogue linear position sensor · 900 Hz",
      typeInfrared: "Infrared",
      typeInfraredHint: "Distance sensor, experimental · 500 Hz",
      infraredNote:
        "Experimental: records raw 12-bit ADC values, with no distance conversion, calibration or suspension speed yet. 500 Hz is the ADC's acquisition rate, not the sensor's own measuring rate.",
      fork: "Fork Sensor",
      forkOn: "The fork sensor is read and recorded in every session.",
      forkOff: "The fork sensor is neither read nor recorded.",
      /** No LINEAR_ENABLED in CONFIG: firmware before V19.0.036, which
       * records the fork always. */
      forkNotSent:
        "This firmware always records the fork; it cannot be switched off yet.",
      shock: "Shock Sensor",
      shockOn: "The shock sensor is read and recorded in every session.",
      shockOff: "The shock sensor is neither read nor recorded.",
    },
    /** Calibration's bench tests (CAL_BENCH, 2026-12-07), temporary. */
    /** The logger's own files, Dev info only (FILES / GET <key>, 2026-12-24). */
    files: {
      title: "Diagnostics & Calibration",
      summary: "Diagnostic log and calibration file",
      loading: "Reading the logger's files…",
      unsupported: "This logger's firmware doesn't have file downloads yet.",
      missing: "Not available on the logger",
      empty: "Empty file",
      refresh: "Read the list again",
      download: (name: string) => `Download: ${name}`,
      all: {
        button: "Download all (ZIP)",
        listing: "Finding the files…",
        progress: (n: number, total: number, name: string, percent: number) =>
          `${n} of ${total} · ${name} · ${percent}%`,
        none: "The logger has no files to download.",
        done: (n: number) => `ZIP saved with ${n} ${n === 1 ? "file" : "files"}.`,
        activeOnly:
          "This firmware can't list every file, so the ZIP has the logs and the active calibration only.",
        failed: (n: number, total: number) =>
          `${n} of ${total} files failed. The others are kept, checked.`,
        retry: "Retry failed",
        partial: (n: number) => `Save ZIP with ${n}`,
      },
      items: {
        LOG: { label: "Diagnostic log", hint: "Download logger diagnostic history" },
        LOG_OLD: { label: "Previous diagnostic log", hint: "Download the archived log" },
        CAL: { label: "Calibration file", hint: "Export the active logger calibration" },
        CAL_SAG: { label: "SAG reference", hint: "Export the separate SAG file" },
        CAL_CH0: { label: "CH0 calibration", hint: "Export the fork sensor's calibration" },
        CAL_CH1: { label: "CH1 calibration", hint: "Export the shock sensor's calibration" },
      },
    },
    /** Above the Dev info cards. */
    devTitle: "Dev settings",
    calBench: {
      title: "Calibration",
      label: "Bench test mode",
      on: "On: the logger runs the calibration in bench-test mode.",
      off: "Off: the calibration runs as usual.",
    },
    /** The Bluetooth remote (REMOTE_ENABLE / REMOTE_AVAILABLE, 2026-11-26). */
    connectivity: {
      title: "Connectivity",
      remote: "Bluetooth Remote Control",
      remoteHint: "Control your logger wirelessly using a compatible Bluetooth remote.",
      /** LINEAR_ENABLED or SHOCK_ENABLED on: the switch is locked. */
      blocked:
        "Bluetooth remote control is unavailable while suspension sensors are enabled.",
      /** On, no suspension sensor, yet REMOTE_AVAILABLE 0. */
      unavailable: "The logger reports the remote as unavailable right now.",
      /** REMOTE_CONNECTED (notification). No name: the firmware sends none. */
      remoteConnected: "Remote connected",
      remoteDisconnected: "No remote connected",
      battery: "Remote battery",
      /** Before a suspension sensor goes on with the remote on. */
      warnTitle: "Turn off the Bluetooth remote?",
      warnText:
        "With the suspension sensors on, the Bluetooth remote is switched off: its button stops working and its BLE link is turned off. Your preference is kept and comes back once both sensors are off.",
      warnCancel: "Cancel",
      warnConfirm: "Turn sensors on",
      /** The locked switch, clicked: why the remote is off. */
      lockedTitle: "Bluetooth remote unavailable",
      lockedText:
        "While recording with the suspension sensors on, the remote's button does not work. Turn both suspension sensors off to use the Bluetooth remote.",
      lockedOk: "Got it",
      /** SET_OK came, the CONFIG re-read did not finish. */
      syncError: (error: string): string =>
        `Saved, but the settings could not be read back: ${error}`,
      actions: "Remote buttons",
      singleClick: "Single click",
      doubleClick: "Double click",
      longPress: "Long press",
      startStop: "Start / Stop",
      appBluetooth: "App Bluetooth",
      calibration: "Calibration",
      /** The remote's panel (REMOTE STATUS / PAIR / LIST / SELECT / CANCEL /
       * UNPAIR / RECONNECT over GATT, firmware V21.4.0, 2026-12-03). */
      pairing: {
        title: "BLE Remote",
        badge: {
          unpaired: "Not paired",
          pairing: "Searching",
          selecting: "Choose",
          confirming: "Confirm",
          connecting: "Connecting",
          connected: "Connected",
          disconnected: "Disconnected",
        },
        unpairedText: "Pair a Bluetooth remote to control your BIKIT device.",
        pair: "Pair remote",
        searching:
          "Looking for remotes for 2 minutes… Press a button on the remote to wake it up. You can select one as soon as it shows up.",
        choose: "The search has ended. Select one of the remotes found within 60 seconds.",
        select: "Select",
        keepSaved: "The saved remote stays paired unless you confirm another.",
        pressTitle: "Press the remote's button",
        pressText: (name: string): string =>
          `The logger is linked to ${name}. Press and release its button within 30 seconds to confirm the pairing.`,
        /** REMOTE_PAIR_END: why a pairing did not finish. */
        pairEnd: {
          CANCELLED: "Pairing cancelled.",
          CANCELLED_BY_D3: "Pairing cancelled with the logger's button.",
          APP_LINK_LOST: "The link to the app dropped before the remote was saved. Pair again.",
          RADIO_FAILED: "The logger could not turn on its radio for the search. Try again.",
          DISCOVERY_EXPIRED:
            "No remote was found. Press a button on the remote to wake it up and pair again.",
          SELECTION_EXPIRED: "No remote was selected in time. Pair again.",
          CONFIRMATION_EXPIRED:
            "The remote's button was not pressed in time. Pair again and press it within 30 seconds.",
          CONNECTION_FAILED:
            "The logger could not link to that remote. Press a button on it and pair again.",
          HID_VALIDATION_FAILED:
            "That device does not work as a remote. Pick another, or pair again.",
          INVALID_ADDRESS: "That remote's address is not valid. Pick another, or pair again.",
          LINK_LOST: "The link to the remote dropped before it was confirmed. Pair again.",
          ABORTED_POLICY: "Pairing stopped: the logger got busy, or a suspension sensor was turned on.",
          STORAGE_FAILED: "The logger could not save the remote. Pair again.",
          SCAN_FAILED: "The logger could not start the search. Try again.",
          SCAN_RESTART_FAILED:
            "The logger's search stopped working. Restart the logger and pair again.",
          DISCONNECT_FAILED:
            "The logger could not let go of the current remote. Restart the logger and pair again.",
        } as Record<string, string>,
        pairEndOther: (reason: string): string => `Pairing did not finish (${reason}).`,
        mac: "MAC",
        cancel: "Cancel",
        unnamed: "Unnamed remote",
        connectingTo: (name: string): string => `Connecting to ${name}…`,
        device: "Device",
        battery: "Battery",
        connection: "Connection",
        active: "Active",
        pairingRow: "Pairing",
        saved: "Saved",
        replace: "Replace remote",
        unpair: "Unpair",
        unpairRemote: "Unpair remote",
        reconnect: "Reconnect",
        reconnectDeferred:
          "Request saved. While the app is connected, the logger does not look for the remote: it will reconnect once the logger's app Bluetooth is turned off.",
        unpairTitle: "Unpair the remote?",
        unpairText:
          "The logger forgets this remote. To use it again you will have to pair it again.",
        unpairConfirm: "Unpair",
      },
    },
  },
};

const pt: typeof en = {
  title: "Logger",
  description: "Liga ao logger para ver o estado dele e mudar a forma como grava.",
  idleHint: "Liga ao logger por Bluetooth para ver e mudar as definições.",
  simulated: "Logger simulado — nada é enviado para um dispositivo real.",
  connectSimulated: "Ligar ao simulador",
  settingsTitle: "Definições",
  gps: {
    show: "Detalhes do GPS",
    hide: "Esconder detalhes do GPS",
    unsupported: "O firmware deste logger ainda não envia os detalhes do GPS.",
    reading: "A ler o GPS…",
    status: "Estado",
    fix: "Fix",
    fixNone: "Nenhum",
    satellites: "Satélites",
    satellitesValue: (used, visible) => `${used} usados · ${visible} visíveis`,
    accuracy: "Precisão",
    age: "Última leitura",
    ageValue: (seconds) => `há ${seconds} s`,
    na: "–",
    states: {
      READY: "Pronto",
      NO_DATA: "Sem dados",
      NO_PVT: "Sem posição",
      STALE: "Desatualizado",
      NO_FIX: "Sem fix",
      LOW_SATS: "Poucos satélites",
      HIGH_HACC: "Pouca precisão",
    },
    explain: {
      READY: "O GPS cumpre os critérios para começar a gravar.",
      NO_DATA: "Sem mensagens recentes do GPS.",
      NO_PVT: "Chegam mensagens, mas ainda nenhuma solução de posição.",
      STALE: "Os dados de posição expiraram ou a receção foi fraca.",
      NO_FIX: "Sem fix 2D ou 3D válido.",
      LOW_SATS: "Menos de 4 satélites em uso.",
      HIGH_HACC: "Precisão estimada pior que 30 m.",
    },
  },

  settings: {
    disconnected: "Liga ao logger para ler as definições.",
    loading: "A ler as definições do logger…",
    unsupported:
      "O firmware deste logger ainda não tem definições. Atualiza o firmware para as mudares aqui.",
    readError: (error: string): string => `Não foi possível ler as definições: ${error}`,
    saved: "Guardado no logger.",
    notSent: "O logger não enviou esta definição.",
    power: {
      title: "Energia e gravação",
      summary: "Auto Stop, GPS Fix Protection, Sleep Mode e Sleep Timer",
      autoStop: "Auto Stop",
      autoStopOn:
        "O logger termina a gravação quando confirma que estás parado durante o período necessário.",
      autoStopOff:
        "A gravação continua até carregares no botão STOP, mesmo que a bicicleta esteja parada.",
      gpsFix: "GPS Fix Protection",
      gpsFixOn:
        "A gravação só começa quando o GPS tem um bom fix. Sem ele, o START é recusado.",
      gpsFixOff:
        "A gravação começa com ou sem fix de GPS. Para testes de bancada.",
      sleepMode: "Sleep Mode",
      sleepModeHint: "Como o logger entra em suspensão quando não está a gravar.",
      timedSleep: "Timed Sleep",
      timedSleepHint:
        "Entra em suspensão quando acaba o Sleep Timer, mesmo que esteja a detetar movimento.",
      motionSleep: "Motion-Aware Sleep",
      motionSleepHint:
        "Mantém-se acordado enquanto detetar movimento, mesmo sem gravar. Quando o movimento para, começa a contagem do Sleep Timer.",
      sleepAfter: "Sleep Timer",
      sleepAfterHint: "Tempo até o logger entrar em suspensão.",
      minutes: (n: number): string => `${n} min`,
    },
    vehicle: {
      title: "Tipo de veículo",
      hint: "Fica guardado em cada sessão como metadado. O logger não aplica nenhum filtro.",
      bicycle: "Bicicleta / E-MTB",
      bicycleHint: "Bicicletas convencionais e elétricas",
      motorcycle: "Mota de cross",
      motorcycleHint: "Motas, com a vibração adicional do motor",
    },
    linear: {
      title: "Sensores de suspensão",
      both: "Os dois sensores de suspensão",
      hint: "O garfo no CH0, o amortecedor no CH1.",
      unsupported: "O firmware deste logger não tem sensores de suspensão.",
      type: "Tipo de sensor",
      typeLinear: "Linear",
      typeLinearHint: "Sensor de posição linear analógico · 900 Hz",
      typeInfrared: "Infravermelho",
      typeInfraredHint: "Sensor de distância, experimental · 500 Hz",
      infraredNote:
        "Experimental: grava os valores do ADC em bruto (12 bits), ainda sem conversão para distância, calibração nem velocidade da suspensão. Os 500 Hz são a frequência de aquisição do ADC, não a de medição do próprio sensor.",
      fork: "Sensor do garfo",
      forkOn: "O sensor do garfo é lido e gravado em todas as sessões.",
      forkOff: "O sensor do garfo não é lido nem gravado.",
      forkNotSent:
        "Este firmware grava sempre o garfo; ainda não o deixa desligar.",
      shock: "Sensor do amortecedor",
      shockOn: "O sensor do amortecedor é lido e gravado em todas as sessões.",
      shockOff: "O sensor do amortecedor não é lido nem gravado.",
    },
    files: {
      title: "Diagnóstico e calibração",
      summary: "Registo de diagnóstico e ficheiro de calibração",
      loading: "A ler os ficheiros do logger…",
      unsupported: "O firmware deste logger ainda não permite descarregar ficheiros.",
      missing: "Não disponível no logger",
      empty: "Ficheiro vazio",
      refresh: "Ler a lista outra vez",
      download: (name: string) => `Descarregar: ${name}`,
      all: {
        button: "Descarregar todos (ZIP)",
        listing: "A procurar os ficheiros…",
        progress: (n: number, total: number, name: string, percent: number) =>
          `${n} de ${total} · ${name} · ${percent}%`,
        none: "O logger não tem ficheiros para descarregar.",
        done: (n: number) =>
          `ZIP guardado com ${n} ${n === 1 ? "ficheiro" : "ficheiros"}.`,
        activeOnly:
          "Este firmware não lista todos os ficheiros: o ZIP só tem os registos e a calibração ativa.",
        failed: (n: number, total: number) =>
          `${n === 1 ? "Falhou" : "Falharam"} ${n} de ${total} ficheiros. Os outros ficam guardados aqui, já validados.`,
        retry: "Repetir em falta",
        partial: (n: number) => `Guardar ZIP com ${n}`,
      },
      items: {
        LOG: { label: "Registo de diagnóstico", hint: "Descarrega o histórico de diagnóstico do logger" },
        LOG_OLD: { label: "Registo de diagnóstico anterior", hint: "Descarrega o registo arquivado" },
        CAL: { label: "Ficheiro de calibração", hint: "Exporta a calibração ativa do logger" },
        CAL_SAG: { label: "Referência do SAG", hint: "Exporta o ficheiro separado do SAG" },
        CAL_CH0: { label: "Calibração do CH0", hint: "Exporta a calibração do sensor da suspensão dianteira" },
        CAL_CH1: { label: "Calibração do CH1", hint: "Exporta a calibração do sensor do amortecedor" },
      },
    },
    devTitle: "Dev settings",
    calBench: {
      title: "Calibração",
      label: "Modo de teste de bancada",
      on: "Ligado: o logger faz a calibração em modo de teste de bancada.",
      off: "Desligado: a calibração funciona como habitualmente.",
    },
    connectivity: {
      title: "Conectividade",
      remote: "Comando Bluetooth",
      remoteHint: "Controla o logger sem fios com um comando Bluetooth compatível.",
      blocked:
        "O comando Bluetooth não está disponível enquanto os sensores de suspensão estiverem ligados.",
      unavailable: "O logger indica que o comando não está disponível neste momento.",
      remoteConnected: "Comando ligado",
      remoteDisconnected: "Nenhum comando ligado",
      battery: "Bateria do comando",
      warnTitle: "Desligar o comando Bluetooth?",
      warnText:
        "Com os sensores de suspensão ligados, o comando Bluetooth é desligado: o botão deixa de funcionar e a ligação BLE do comando é desligada. A tua preferência fica guardada e volta quando os dois sensores estiverem desligados.",
      warnCancel: "Cancelar",
      warnConfirm: "Ligar sensores",
      lockedTitle: "Comando Bluetooth indisponível",
      lockedText:
        "Durante a aquisição com os sensores de suspensão ligados, o botão do comando não funciona. Desliga os dois sensores de suspensão para usar o comando Bluetooth.",
      lockedOk: "Entendido",
      syncError: (error) =>
        `Guardado, mas não foi possível voltar a ler as definições: ${error}`,
      actions: "Botões do comando",
      singleClick: "Clique simples",
      doubleClick: "Duplo clique",
      longPress: "Pressão longa",
      startStop: "Start / Stop",
      appBluetooth: "Bluetooth da app",
      calibration: "Calibração",
      pairing: {
        title: "Comando BLE",
        badge: {
          unpaired: "Não emparelhado",
          pairing: "A procurar",
          selecting: "Escolher",
          confirming: "Confirmar",
          connecting: "A ligar",
          connected: "Ligado",
          disconnected: "Desligado",
        },
        unpairedText: "Emparelha um comando Bluetooth para controlar o teu BIKIT.",
        pair: "Emparelhar comando",
        searching:
          "À procura de comandos durante 2 minutos… Prime um botão do comando para o acordar. Podes selecioná-lo assim que aparecer.",
        choose: "A procura terminou. Seleciona um dos comandos encontrados nos próximos 60 segundos.",
        select: "Selecionar",
        keepSaved: "O comando guardado continua emparelhado, a não ser que confirmes outro.",
        pressTitle: "Prime o botão do comando",
        pressText: (name) =>
          `O logger está ligado a ${name}. Prime e solta o botão do comando nos próximos 30 segundos para confirmar o emparelhamento.`,
        pairEnd: {
          CANCELLED: "Emparelhamento cancelado.",
          CANCELLED_BY_D3: "Emparelhamento cancelado com o botão do logger.",
          APP_LINK_LOST: "A ligação à app caiu antes de o comando ficar guardado. Emparelha outra vez.",
          RADIO_FAILED: "O logger não conseguiu ligar o rádio para a procura. Tenta outra vez.",
          DISCOVERY_EXPIRED:
            "Não foi encontrado nenhum comando. Prime um botão do comando para o acordar e emparelha outra vez.",
          SELECTION_EXPIRED: "Nenhum comando foi selecionado a tempo. Emparelha outra vez.",
          CONFIRMATION_EXPIRED:
            "O botão do comando não foi premido a tempo. Emparelha outra vez e prime-o nos 30 segundos.",
          CONNECTION_FAILED:
            "O logger não conseguiu ligar-se a esse comando. Prime um botão do comando e emparelha outra vez.",
          HID_VALIDATION_FAILED:
            "Esse dispositivo não funciona como comando. Escolhe outro, ou emparelha outra vez.",
          INVALID_ADDRESS: "O endereço desse comando não é válido. Escolhe outro, ou emparelha outra vez.",
          LINK_LOST: "A ligação ao comando caiu antes da confirmação. Emparelha outra vez.",
          ABORTED_POLICY: "O emparelhamento parou: o logger ficou ocupado, ou foi ligado um sensor de suspensão.",
          STORAGE_FAILED: "O logger não conseguiu guardar o comando. Emparelha outra vez.",
          SCAN_FAILED: "O logger não conseguiu começar a procura. Tenta outra vez.",
          SCAN_RESTART_FAILED:
            "A procura do logger deixou de funcionar. Reinicia o logger e emparelha outra vez.",
          DISCONNECT_FAILED:
            "O logger não conseguiu largar o comando atual. Reinicia o logger e emparelha outra vez.",
        },
        pairEndOther: (reason) => `O emparelhamento não terminou (${reason}).`,
        mac: "MAC",
        cancel: "Cancelar",
        unnamed: "Comando sem nome",
        connectingTo: (name) => `A ligar a ${name}…`,
        device: "Dispositivo",
        battery: "Bateria",
        connection: "Ligação",
        active: "Ativa",
        pairingRow: "Emparelhamento",
        saved: "Guardado",
        replace: "Substituir comando",
        unpair: "Desemparelhar",
        unpairRemote: "Desemparelhar comando",
        reconnect: "Reconectar",
        reconnectDeferred:
          "Pedido registado. Enquanto a app estiver ligada, o logger não procura o comando: volta a ligá-lo quando o Bluetooth da app for desligado no logger.",
        unpairTitle: "Desemparelhar o comando?",
        unpairText:
          "O logger esquece este comando. Para o voltar a usar, tens de o emparelhar outra vez.",
        unpairConfirm: "Desemparelhar",
      },
    },
  },
};

export const logger = { en, pt };

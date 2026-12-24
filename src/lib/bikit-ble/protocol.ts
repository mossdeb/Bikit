/**
 * The BIKIT BLE application protocol (v1), over any BikitTransport.
 *
 * Mirrors the transport the firmware validated on a 3.1 MB session (S0048:
 * 12,940 DATA packets, 20 duplicates, 0 missing bytes, 756/756 CRC-valid
 * blocks) and the Python receiver that validated it — the same window
 * discipline, the same re-ACK rule, the same tolerance for retransmission.
 * The transport is STABLE; this file implements it and does not redesign it.
 *
 * Commands are text on CONTROL; replies are text lines on STATUS; file bytes
 * arrive on DATA as `u32 LE offset` + payload. The device sends one window
 * (1440 bytes ≈ six 240-byte packets), then waits for `ACK <windowEnd>`.
 * If the ACK does not arrive within 900 ms it retransmits the whole window,
 * up to 20 times, then gives up with `ERROR ACK_TIMEOUT`. `ACK <fileSize>`
 * closes the transfer and the device answers `TRANSFER_END`.
 *
 * Three rules the receiver must keep, each learnt the hard way upstream:
 *
 * 1. **Reconstruct by absolute offset, never by packet order.** Every byte
 *    lands where its offset says; a bitmap remembers which bytes have been
 *    seen. That is what makes a retransmitted window harmless.
 * 2. **Duplicates are normal, not errors** — and they never move progress.
 *    Progress is `uniqueBytes / totalBytes`, counted off the bitmap.
 * 3. **Data from below the current window means our ACK was lost.** The
 *    device only goes backwards to retransmit; when it does, re-send the ACK
 *    for the boundary we already reached (rate-limited) instead of waiting
 *    for it to time out and try again.
 *
 * `download()` resolves only when the device says TRANSFER_END AND every
 * byte is accounted for. Even then the ride is not imported: the caller
 * validates the .BKT (every block's CRC) before anything is stored. A
 * transfer completing and a session being accepted are two different facts.
 */

import { crc32 } from "@/lib/imu/bkt";
import type { BikitTransport, ControlWriteMode } from "./transport";

export interface BikitDeviceInfo {
  protocolVersion: number;
  firmware: string;
  uid: string;
  /** `INFO_BAT <percent> <millivolts>`. The percentage is an estimate off
   * the LiPo curve; the millivolts are the number to trust while that
   * estimate is being validated. `INFO_BAT NA` — the firmware could not
   * read the ADC — is `{ unavailable: true }`, so the screen can say "no
   * reading" instead of showing nothing. Null on firmware that predates
   * the line. */
  battery:
    | { percent: number; millivolts: number }
    | { unavailable: true; raw: string }
    | null;
  /** `INFO_GPS <state> <satellites> <hdop×100> <signal> <age_ms>` — the last
   * GGA snapshot the receiver kept, fix or not, answered at once and not
   * waited for. `hdop` is already divided back (95 → 0.95). */
  gps: {
    state: "FIX" | "NO_FIX" | "NO_DATA" | string;
    satellites: number;
    hdop: number;
    signal: "GOOD" | "FAIR" | "WEAK" | "NONE" | string;
    ageMs: number;
    /** GPS_STATUS said READY (firmware V18.10) — the start criteria met.
     * Absent when the reading came from INFO_GPS alone. */
    ready?: boolean;
    /** The state's name, in the reader's language, when it came from
     * GPS_STATUS — the cell then says what the GPS detail says. */
    label?: string;
  } | null;
  /** `INFO_SD <status>` and `INFO_IMU <status>` — "OK", or the firmware's
   * own word for what is wrong. Null when the line was not sent. */
  sd: string | null;
  imu: string | null;
  /** `INFO_CAL <VALID|INVALID> [<steps>]` — whether the logger holds a
   * calibration it will record with (V17 on). The steps — 2 for Neutral +
   * Forward, 3 with the Rider Sag between them — are not sent by any
   * firmware yet (2026-10-27): proposed to the firmware as the line's second
   * word, read when it comes, null until then. Null altogether when the
   * line was not sent. */
  calibration: { valid: boolean; steps: number | null } | null;
}

/** The vehicle the logger records on — metadata for the session, never a
 * filter on the logger (by request, 2026-11-08). */
export type BikitVehicleType = "BICYCLE" | "MOTORCYCLE";

/** The settings the Logger area edits (`CONFIG`/`SET`). Null where the
 * firmware did not say. */
export interface BikitDeviceConfig {
  autoStop: boolean | null;
  /** Sleep Mode, AUTO_SLEEP: true = Timed (sleeps when the timer runs out,
   * moving or not), false = Motion-Aware (awake while moving; the timer
   * starts when movement stops). The logger sleeps in both. */
  autoSleep: boolean | null;
  /** The Sleep Timer, minutes: 5, 10 or 15. */
  sleepMinutes: number | null;
  /** GPS Fix Protection (firmware V18.10): START is refused without a
   * recent, good fix. On by default; off only for bench tests. */
  gpsFixProtection: boolean | null;
  vehicle: BikitVehicleType | null;
  /** LINEAR_ENABLED (firmware V19.0.036+): whether the fork sensor (CH0)
   * is read and recorded at all — SHOCK_ENABLED's twin. Firmware before it
   * records the fork always and does not send the key: null. The older
   * LINEAR_DETECTION, a CH0 presence check that never stopped the fork
   * recording, is not read. */
  forkEnabled: boolean | null;
  /** SHOCK_ENABLED (firmware V19.0.022+): whether the shock sensor (CH1) is
   * read and recorded at all. On by default since V19.0.024. */
  shockEnabled: boolean | null;
  /** LINEAR_TYPE / SHOCK_TYPE (firmware V20.7.2, 2026-11-25): what is wired
   * on each channel — 0 a linear position sensor (900 Hz), 1 an infrared
   * distance sensor (experimental, 500 Hz ADC, raw 12-bit values for now).
   * Null on firmware that does not send the key: no type to choose. */
  forkType: BikitSensorType | null;
  shockType: BikitSensorType | null;
  /** REMOTE_ENABLE (2026-11-26): the rider's preference for the Bluetooth
   * remote — read and written. Null on firmware without the remote, whose
   * card is then not drawn. */
  remoteEnabled: boolean | null;
  /** REMOTE_AVAILABLE, read only: whether the remote can work right now
   * (the preference, and no suspension sensor on). Availability, never a
   * remote actually connected. */
  remoteAvailable: boolean | null;
  /** REMOTE_CONNECTED / REMOTE_BATTERY, if CONFIG carries them; the live
   * values come as notifications (see BikitRemoteLive). Null: not sent. */
  remoteConnected: boolean | null;
  remoteBattery: number | null;
  /** CAL_BENCH (2026-12-07): a temporary flag for bench tests of the
   * calibration, off by default, kept on the SD card. Null: this firmware
   * does not have it (CONFIG_END without the key). */
  calBench: boolean | null;
}

export type BikitSensorType = "LINEAR" | "INFRARED";

/** A config with nothing read yet — every field null. */
export function emptyDeviceConfig(): BikitDeviceConfig {
  return {
    autoStop: null,
    autoSleep: null,
    sleepMinutes: null,
    vehicle: null,
    gpsFixProtection: null,
    forkEnabled: null,
    shockEnabled: null,
    forkType: null,
    shockType: null,
    remoteEnabled: null,
    remoteAvailable: null,
    remoteConnected: null,
    remoteBattery: null,
    calBench: null,
  };
}

export type BikitConfigKey =
  | "AUTO_STOP"
  | "AUTO_SLEEP"
  | "SLEEP_MIN"
  | "VEHICLE"
  | "GPS_FIX_PROTECTION"
  | "LINEAR_ENABLED"
  | "SHOCK_ENABLED"
  | "LINEAR_TYPE"
  | "SHOCK_TYPE"
  | "REMOTE_ENABLE"
  | "CAL_BENCH";

/** A sensor type as SET sends it, and back. */
export const SENSOR_TYPE_VALUE: Record<BikitSensorType, string> = {
  LINEAR: "0",
  INFRARED: "1",
};

export const SLEEP_MINUTES = [5, 10, 15] as const;

/** One `<KEY> <VALUE>` of CONFIG or SET_OK onto the config. Unknown keys and
 * values out of the contract leave the field as it was. */
function applyConfigLine(
  config: BikitDeviceConfig,
  key: string,
  value: string,
): void {
  const v = value.toUpperCase();
  switch (key) {
    case "AUTO_STOP":
    case "AUTO_SLEEP":
    case "GPS_FIX_PROTECTION":
    case "LINEAR_ENABLED":
    case "SHOCK_ENABLED":
    case "REMOTE_ENABLE":
    case "REMOTE_AVAILABLE":
    case "CAL_BENCH": {
      const on = v === "1" || v === "ON" ? true : v === "0" || v === "OFF" ? false : null;
      if (on === null) return;
      if (key === "AUTO_STOP") config.autoStop = on;
      else if (key === "AUTO_SLEEP") config.autoSleep = on;
      else if (key === "GPS_FIX_PROTECTION") config.gpsFixProtection = on;
      else if (key === "LINEAR_ENABLED") config.forkEnabled = on;
      else if (key === "REMOTE_ENABLE") config.remoteEnabled = on;
      else if (key === "REMOTE_AVAILABLE") config.remoteAvailable = on;
      else if (key === "CAL_BENCH") config.calBench = on;
      else config.shockEnabled = on;
      return;
    }
    case "SLEEP_MIN": {
      const n = parseInt(v, 10);
      if ((SLEEP_MINUTES as readonly number[]).includes(n)) config.sleepMinutes = n;
      return;
    }
    case "VEHICLE":
      if (v === "BICYCLE" || v === "MOTORCYCLE") config.vehicle = v;
      return;
    case "REMOTE_CONNECTED":
    case "REMOTE_BATTERY": {
      const live = parseRemoteLine(`${key} ${v}`);
      if (live?.connected !== undefined) config.remoteConnected = live.connected;
      if (live?.battery !== undefined) config.remoteBattery = live.battery;
      return;
    }
    case "LINEAR_TYPE":
    case "SHOCK_TYPE": {
      const type = v === "0" ? "LINEAR" : v === "1" ? "INFRARED" : null;
      if (type === null) return;
      if (key === "LINEAR_TYPE") config.forkType = type;
      else config.shockType = type;
      return;
    }
  }
}

/**
 * The Bluetooth remote's live state (2026-11-26): Status lines the logger
 * sends unasked, after the PIN and whenever a value changes —
 * `REMOTE_CONNECTED 0|1`, `REMOTE_BATTERY <0–100|-1>`, `REMOTE_AVAILABLE
 * 0|1`. Held back by the firmware during transfers, calibration, SAG and
 * recording. A battery of -1 is "no reading": null. CONFIG may carry the
 * same keys; they are read there too.
 */
export interface BikitRemoteLive {
  connected?: boolean;
  battery?: number | null;
  available?: boolean;
  /** The pairing commands (2026-12-03): `REMOTE_PAIRED 0|1`, whether a
   * remote is saved on the logger, connected or not. */
  paired?: boolean;
  /** `REMOTE_NAME <name…>` / `REMOTE_MAC <mac>`, the saved remote's; `NONE`,
   * `-` or nothing after the key is "none": null. Firmware V21.2.4 sends
   * the name "HID remote" for any bound remote — it does not read it. */
  name?: string | null;
  mac?: string | null;
  /** Where a pairing is (firmware V21.4.0): `REMOTE_PAIR_STATE 0–4` in
   * REMOTE STATUS, or a `REMOTE_PAIR <step>` notification. Null: none
   * running — the panel then goes by PAIRED / CONNECTED. */
  state?: BikitRemoteState | null;
  /** A pairing's end, `REMOTE_PAIR <reason>`: COMPLETE, or why not
   * (CANCELLED, DISCOVERY_EXPIRED, HID_VALIDATION_FAILED, LINK_LOST, …), in
   * the firmware's own words (finishRemotePair), with spaces made
   * underscores: "CANCELLED BY D3" → CANCELLED_BY_D3. */
  pairEnd?: string;
}

/** A pairing's steps (firmware V21.4.0, g_pairState). PAIRING (1): the
 * 120 s scan after REMOTE PAIR; a found remote can already be selected.
 * SELECTING (4): the scan ended with remotes found; the list is fixed and
 * one can be selected for 60 s more. CONNECTING (2): after REMOTE SELECT,
 * the logger links to the remote. CONFIRMING (3): it waits 30 s for the
 * remote's button to be pressed and released. */
export type BikitRemoteState = "PAIRING" | "SELECTING" | "CONNECTING" | "CONFIRMING";

/** REMOTE_PAIR_STATE's numbers; 0 is idle. */
const PAIR_STATE_BY_NUMBER: Record<string, BikitRemoteState | null> = {
  "0": null,
  "1": "PAIRING",
  "2": "CONNECTING",
  "3": "CONFIRMING",
  "4": "SELECTING",
};

/** `REMOTE_PAIR <step>` notifications that are not an end. */
const PAIR_STEPS: Record<string, BikitRemoteState> = {
  DISCOVERY: "PAIRING",
  SELECTION: "SELECTING",
  CONNECTING: "CONNECTING",
  PRESS_BUTTON: "CONFIRMING",
};

/** The pairing's windows in firmware V21.3.3+ (PAIR_DISCOVERY_MS,
 * PAIR_SELECTION_MS, PAIR_CONFIRM_MS): scan, then choose from what the scan
 * found, then press the remote's button. */
export const REMOTE_PAIR_WINDOWS_MS = {
  PAIRING: 120_000,
  SELECTING: 60_000,
  CONFIRMING: 30_000,
} as const;

export function parseRemoteLine(line: string): BikitRemoteLive | null {
  const trimmed = line.trim();
  const [head = "", value = ""] = trimmed.split(/\s+/);
  if (
    head === "REMOTE_CONNECTED" ||
    head === "REMOTE_AVAILABLE" ||
    head === "REMOTE_PAIRED"
  ) {
    const on = value === "1" ? true : value === "0" ? false : null;
    if (on === null) return null;
    return head === "REMOTE_CONNECTED"
      ? { connected: on }
      : head === "REMOTE_PAIRED"
        ? { paired: on }
        : { available: on };
  }
  if (head === "REMOTE_BATTERY") {
    const n = Number(value);
    if (!Number.isFinite(n) || value === "") return null;
    return { battery: n >= 0 && n <= 100 ? Math.round(n) : null };
  }
  if (head === "REMOTE_NAME" || head === "REMOTE_MAC") {
    // The name may carry spaces ("AB Shutter3"): the rest of the line.
    const rest = trimmed.slice(head.length).trim();
    const v = rest === "" || rest === "-" || rest.toUpperCase() === "NONE" ? null : rest;
    return head === "REMOTE_NAME" ? { name: v } : { mac: v };
  }
  if (head === "REMOTE_PAIR_STATE") {
    const state = PAIR_STATE_BY_NUMBER[value];
    return state === undefined ? null : { state };
  }
  if (head === "REMOTE_PAIR" && value !== "") {
    const word = value.toUpperCase();
    const step = PAIR_STEPS[word];
    if (step) return { state: step };
    // Answers to one command (NOT_ACTIVE, ERROR …), not news: the command
    // that asked reads them.
    if (word === "NOT_ACTIVE" || word === "ERROR") return null;
    // An end. "ABORTED POLICY" and "CANCELLED BY D3" come with spaces.
    const reason = trimmed.slice(head.length).trim().toUpperCase();
    return { state: null, pairEnd: reason.replace(/\s+/g, "_") };
  }
  return null;
}

/** One remote seen by REMOTE PAIR's scan (firmware V21.4.0): `REMOTE_FOUND
 * <id> <mac> <rssi> <name…>`, sent as the scan finds it and again in REMOTE
 * LIST's answer. The id counts from 1, for REMOTE SELECT; a name the
 * remote did not send is `UNKNOWN` (or `-`): null. */
export interface BikitRemoteFound {
  id: string;
  rssi: number | null;
  mac: string;
  name: string | null;
}

export function parseRemoteFound(line: string): BikitRemoteFound | null {
  const parts = line.trim().split(/\s+/);
  if (parts[0] !== "REMOTE_FOUND" || parts.length < 4) return null;
  const [, id = "", mac = "", rssi = ""] = parts;
  const name = parts.slice(4).join(" ");
  const n = Number(rssi);
  return {
    id,
    rssi: rssi !== "" && Number.isFinite(n) ? n : null,
    mac,
    name: name === "" || name === "-" || name.toUpperCase() === "UNKNOWN" ? null : name,
  };
}

/** The remote commands the app sends over GATT (firmware V21.4.0): the
 * scan with a list to pick from. REMOTE BIND <MAC>, REMOTE DIRECT and
 * REMOTE SCAN TEST stay USB tools and are not sent from here. */
export type BikitRemoteAction =
  | "PAIR"
  | "CANCEL"
  | "UNPAIR"
  | "RECONNECT"
  | "ON"
  | "OFF"
  | { select: string };

/** `GPS_STATUS` (firmware V18.10): the receiver's readiness for START, as
 * GPS Fix Protection judges it. Each number is null where the logger sent
 * `NA` — its data are older than 5 s, or never came. */
export interface BikitGpsStatus {
  /** 2 = 2D, 3 = 3D; anything else is no fix. */
  fixType: number | null;
  visible: number | null;
  used: number | null;
  /** Estimated horizontal accuracy, mm. */
  hAccMm: number | null;
  /** Age of the last navigation solution, ms. */
  ageMs: number | null;
  /** NO_DATA, NO_PVT, STALE, NO_FIX, LOW_SATS, HIGH_HACC or READY — kept
   * as sent, so a new word still shows. */
  state: string;
}

/** One `GPS_STATUS …` line, or null when it is not one. */
export function parseGpsStatus(line: string): BikitGpsStatus | null {
  const parts = line.trim().split(/\s+/);
  if (parts[0] !== "GPS_STATUS" || parts.length < 7) return null;
  const num = (v: string) => {
    const n = Number(v);
    return v.toUpperCase() === "NA" || !Number.isFinite(n) ? null : n;
  };
  return {
    fixType: num(parts[1]),
    visible: num(parts[2]),
    used: num(parts[3]),
    hAccMm: num(parts[4]),
    ageMs: num(parts[5]),
    state: parts[6].toUpperCase(),
  };
}

/** One live-SAG reading: each end's compression from its calibrated zero,
 * mm, positive compressing — null where the logger sent NA (the channel
 * off, not calibrated, or its last sample older than 300 ms). */
export interface BikitLiveSag {
  forkMm: number | null;
  shockMm: number | null;
}

/** One `SAG <ch0> <ch1>` line (tenths of a mm, signed, or NA), or null when
 * it is not one. */
export function parseLiveSag(line: string): BikitLiveSag | null {
  const parts = line.trim().split(/\s+/);
  if (parts[0] !== "SAG" || parts.length !== 3) return null;
  const mm = (token: string): number | null | undefined => {
    if (token.toUpperCase() === "NA") return null;
    if (!/^-?\d+$/.test(token)) return undefined;
    return Number(token) / 10;
  };
  const forkMm = mm(parts[1]);
  const shockMm = mm(parts[2]);
  if (forkMm === undefined || shockMm === undefined) return null;
  return { forkMm, shockMm };
}

export interface BikitSessionEntry {
  id: number;
  sizeBytes: number;
  /** When the recording began (the file header's start_unix_ms), when the
   * firmware lists it (2026-12-13) and the logger's clock was set. */
  startedAtMs?: number;
}

/** Recordings dated before this are a clock never set, not a ride — the
 * same floor the .BKT reader uses (recordingStartMs). */
const EARLIEST_LISTED_MS = Date.UTC(2025, 0, 1);

/**
 * `SESSION <id> <bytes> [<start>]`. The start is optional: firmware before
 * 2026-12-13 sends two fields, and a logger whose clock was never set sends
 * 0. It is the header's start_unix_ms; a value in seconds is taken too.
 * A start that cannot be a ride (before 2025, or a day or more ahead of
 * `now`) is left out rather than shown wrong.
 */
export function parseSessionLine(
  line: string,
  now = Date.now(),
): BikitSessionEntry | null {
  const [head, id, size, start] = line.trim().split(/\s+/);
  if (head !== "SESSION") return null;
  const entry: BikitSessionEntry = { id: Number(id), sizeBytes: Number(size) };
  if (
    !Number.isInteger(entry.id) ||
    !Number.isFinite(entry.sizeBytes) ||
    entry.sizeBytes < 0
  )
    return null;
  if (start && /^\d+$/.test(start)) {
    let ms = Number(start);
    if (ms < 1e11) ms *= 1000; // seconds, not milliseconds
    if (
      Number.isSafeInteger(ms) &&
      ms >= EARLIEST_LISTED_MS &&
      ms <= now + 24 * 3600 * 1000
    )
      entry.startedAtMs = ms;
  }
  return entry;
}

/** The logger's own files the app knows by name (2026-12-24): the
 * diagnostic log and its archive, the active calibration, and the parts the
 * firmware keeps apart from it (the SAG reference, each channel's). */
export const BIKIT_FILE_KEYS = [
  "LOG",
  "LOG_OLD",
  "CAL",
  "CAL_SAG",
  "CAL_CH0",
  "CAL_CH1",
] as const;
export type BikitFileKey = (typeof BIKIT_FILE_KEYS)[number];

export interface BikitFileEntry {
  /** The token GET asks for it by: one of BIKIT_FILE_KEYS, or another the
   * firmware lists (FILES_ALL's CAL_FIELD, CAL_BENCH_A, …). */
  key: string;
  /** The number the logger names this file by in the transfer's lines
   * (TRANSFER_BEGIN, FILE_CRC, TRANSFER_END): outside the sessions' 1–9999.
   * Always the one FILES sent, never assumed here. */
  transferId: number;
  size: number;
  /** The file's name on the card, when the logger says it. */
  name: string | null;
}

/** `FILE <key> <transfer_id> <size> <name>`, one line of FILES' answer
 * and FILES_ALL's. Null for any other line. Any well-formed key is taken,
 * so a file a later firmware adds is not left out. */
export function parseFileLine(line: string): BikitFileEntry | null {
  const [head, rawKey = "", rawId = "", rawSize = "", rawName] = line.trim().split(/\s+/);
  if (head !== "FILE" || !/^\d+$/.test(rawId) || !/^\d+$/.test(rawSize)) return null;
  const key = rawKey.toUpperCase();
  if (!/^[A-Z][A-Z0-9_]*$/.test(key)) return null;
  return {
    key,
    transferId: Number(rawId),
    size: Number(rawSize),
    // A path is cut down to the file's own name.
    name: rawName?.split("/").pop() || null,
  };
}

export interface TransferProgress {
  uniqueBytes: number;
  totalBytes: number;
}

/** Protocol-level counters. For the developer view — never the user's. */
export interface TransferDiagnostics {
  packets: number;
  duplicates: number;
  acks: number;
  reAcks: number;
  windows: number;
  elapsedMs: number;
  payloadSize: number;
  windowSize: number;
}

export interface TransferResult {
  bytes: ArrayBuffer;
  diagnostics: TransferDiagnostics;
}

/** The device said no, in its own words — translated for the screen. */
export class BikitDeviceError extends Error {
  constructor(
    message: string,
    readonly raw: string,
  ) {
    super(message);
    this.name = "BikitDeviceError";
  }
}

const COMMAND_TIMEOUT_MS = 5_000;
/** FILES opens and checks every file before it ends. */
const FILES_TIMEOUT_MS = 15_000;
/** The list is timed on silence between lines, not on the whole — see
 * listSessions. 20 s is generous for one SD open; the device pauses 12 ms
 * between lines when it is flowing. */
const LIST_SILENCE_MS = 20_000;
/** How long to wait for LIST_END once every announced line is in. */
const LIST_END_GRACE_MS = 1_500;
/** After the first INFO line, how long to wait for the extra lines a newer
 * firmware sends before settling for the first alone. Firmware that sends
 * INFO_END never waits this out. */
const INFO_GRACE_MS = 800;
/** Once an INFO_* line has shown the block is coming, how much silence
 * between its lines before giving up on INFO_END and using what came. */
const INFO_BLOCK_SILENCE_MS = 4_000;
/** Longer than the device's own give-up (20 retries × 900 ms = 18 s), so
 * its ERROR ACK_TIMEOUT arrives before ours does and the message is its. */
const TRANSFER_STALL_MS = 30_000;
const REACK_MIN_INTERVAL_MS = 80;

/** The firmware's refusals, in the words the screen should use. */
export function describeDeviceMessage(raw: string): string {
  const [head, code = ""] = raw.split(/\s+/, 2);
  if (head === "BUSY") {
    if (code === "RECORDING")
      return "O dispositivo está a gravar. Pára a gravação para transferir sessões.";
    if (code === "CALIBRATING" || code === "CALIBRATION")
      return "O dispositivo está a calibrar. Espera que termine.";
    // V18.9: a SET while a GET is streaming — a flash write would stall it.
    if (code === "TRANSFER")
      return "O dispositivo está a transferir uma sessão. Espera que termine.";
    // V19.0.038: a GET while the live SAG is on.
    if (code === "SAG")
      return "O dispositivo está a enviar o SAG em direto. Fecha-o e tenta outra vez.";
    return "O dispositivo está ocupado. Tenta outra vez daqui a pouco.";
  }
  if (head === "ERROR") {
    switch (code) {
      case "SESSION_NOT_FOUND":
        return "Essa sessão já não está no cartão.";
      case "FILE_NOT_FOUND":
        return "Esse ficheiro não está no cartão do logger.";
      case "FILE_NOT_AVAILABLE":
        return "O logger não tem esse ficheiro disponível: falta uma calibração ativa.";
      case "FILE_EMPTY":
        return "Esse ficheiro está vazio.";
      case "INVALID_FILE":
        return "O ficheiro no cartão não é válido, ou não corresponde à calibração ativa.";
      case "SD":
        return "O logger não consegue usar o cartão SD.";
      case "STATUS_SUBSCRIBE":
      case "DATA_SUBSCRIBE":
        return "O logger não recebeu o pedido de notificações. Desliga e volta a ligar.";
      case "INVALID_SESSION":
        return "Número de sessão inválido.";
      case "INVALID_BKT_SIZE":
        return "O ficheiro no cartão tem um tamanho inválido — gravação incompleta.";
      case "OPEN_FAILED":
      case "READ_FAILED":
        return "O dispositivo não conseguiu ler o cartão.";
      case "TRANSFER_ACTIVE":
        return "Já há uma transferência em curso no dispositivo.";
      case "ACK_TIMEOUT":
        return "A ligação perdeu-se a meio da transferência.";
      case "NO_TRANSFER":
        return "O dispositivo não tem nenhuma transferência em curso.";
      case "UNKNOWN_COMMAND":
        return "O dispositivo não reconheceu o comando — firmware desatualizado?";
      case "AUTH_REQUIRED":
        return "O dispositivo pede o PIN antes de continuar.";
      case "INVALID_SETTING":
        return "O dispositivo recusou esse valor.";
      case "STORAGE_FAILED":
        return "O dispositivo não conseguiu guardar a definição na memória.";
      // The remote's commands over GATT (firmware V21.4.0).
      case "REMOTE_BUSY":
        return "O logger está ocupado (a gravar, a calibrar ou a transferir). Tenta outra vez quando terminar.";
      case "REMOTE_PAIR_BUSY":
        return "O logger está a emparelhar um comando. Espera que termine ou cancela.";
      case "REMOTE_DISABLED_OR_UNPAIRED":
        return "O comando está desligado, ou não há nenhum emparelhado.";
      case "REMOTE_DISCONNECT_FAILED":
        return "O logger não conseguiu largar o comando. Reinicia o logger e tenta outra vez.";
      case "UNKNOWN_REMOTE_COMMAND":
        return "O logger não reconheceu esse pedido do comando.";
      case "BUSY_OR_DISABLED":
        return "O logger não pode procurar agora: o comando tem de estar ligado, os sensores de suspensão desligados, e o logger sem gravar nem transferir.";
      case "BUSY_OTHER_INTERFACE":
        return "Já há um emparelhamento a decorrer pelo USB.";
      // The pairing's refusals (firmware V21.3.3+).
      case "INVALID_ID":
        return "Esse comando não está na lista. Escolhe outro, ou procura outra vez.";
      case "NOT_ACTIVE":
      case "NOT_ACTIVE_OR_BUSY":
        return "O logger já não está à procura de comandos.";
      case "DISCOVERY_EXPIRED":
        return "A procura terminou sem nenhum comando escolhido. Procura outra vez.";
      default:
        return `O dispositivo devolveu um erro (${code || raw}).`;
    }
  }
  // The live SAG's refusals (firmware V19.0.038).
  if (head === "SAG_NO_CAL")
    return "O logger não tem a suspensão calibrada. Faz a calibração com os sensores montados e tenta outra vez.";
  if (head === "SAG_BUSY")
    return "O logger não pode enviar o SAG agora: está a gravar, a calibrar ou a transferir.";
  if (head === "SAG_SUBSCRIBE")
    return "O logger não recebeu o pedido de notificações. Desliga e volta a ligar.";
  if (head === "TRANSFER_CANCELLED") return "Transferência cancelada.";
  if (head === "AUTH_FAIL") return "PIN incorreto.";
  return raw;
}

/** `REMOTE_PAIR ERROR <x>` / `REMOTE_PAIR NOT_ACTIVE` (V21.4.0): a pairing
 * command refused, worded as the ERROR line would be. */
function pairRefusal(message: string): BikitDeviceError | null {
  if (!message.startsWith("REMOTE_PAIR ")) return null;
  const rest = message.slice("REMOTE_PAIR ".length).trim();
  const line = rest === "NOT_ACTIVE" ? "ERROR NOT_ACTIVE" : rest.startsWith("ERROR ") ? rest : null;
  return line ? new BikitDeviceError(describeDeviceMessage(line), line) : null;
}

const isRefusal = (message: string) =>
  message.startsWith("ERROR ") ||
  message === "ERROR" ||
  message.startsWith("BUSY") ||
  message.startsWith("AUTH_FAIL");

/** The device's refusal that means "authenticate first" — the one the UI
 * answers with the PIN form instead of an error line. */
export const AUTH_REQUIRED = "ERROR AUTH_REQUIRED";

/** One line of the conversation, for the developer view: what we wrote on
 * CONTROL and what came back on STATUS. DATA packets are not logged — there
 * are thousands, and the counters already describe them. */
export interface BikitLogEntry {
  at: number;
  direction: "in" | "out";
  text: string;
}

const LOG_CAPACITY = 200;

export class BikitDevice {
  readonly name: string;
  /** The last LOG_CAPACITY lines, oldest first. */
  readonly log: BikitLogEntry[] = [];
  private readonly logHandlers = new Set<(entry: BikitLogEntry) => void>();
  private readonly unsubscribe: (() => void)[] = [];
  private readonly statusHandlers = new Set<(message: string) => void>();
  private readonly dataHandlers = new Set<(packet: Uint8Array) => void>();
  private readonly disconnectHandlers = new Set<() => void>();
  private connected = true;

  private constructor(
    private readonly transport: BikitTransport,
    name: string,
  ) {
    this.name = name;
    this.unsubscribe.push(
      transport.subscribeStatus((message) => {
        // The live SAG's 20 lines a second would push everything else out
        // of the log; the lines around it (SAG_OK, SAG_STOPPED) stay.
        if (!message.startsWith("SAG ")) this.record("in", message);
        for (const handler of [...this.statusHandlers]) handler(message);
      }),
      transport.subscribeData((packet) => {
        for (const handler of [...this.dataHandlers]) handler(packet);
      }),
      transport.subscribeDisconnect(() => {
        this.connected = false;
        for (const handler of [...this.disconnectHandlers]) handler();
      }),
    );
  }

  /** Opens the transport and wraps it. On Web Bluetooth this must run inside
   * a user gesture — the picker is the transport's, not ours. */
  static async connect(transport: BikitTransport): Promise<BikitDevice> {
    const { name } = await transport.connect();
    return new BikitDevice(transport, name);
  }

  get isConnected(): boolean {
    return this.connected;
  }

  onDisconnect(handler: () => void): () => void {
    this.disconnectHandlers.add(handler);
    return () => this.disconnectHandlers.delete(handler);
  }

  disconnect(): void {
    for (const off of this.unsubscribe) off();
    this.transport.disconnect();
    this.connected = false;
  }

  onLog(handler: (entry: BikitLogEntry) => void): () => void {
    this.logHandlers.add(handler);
    return () => this.logHandlers.delete(handler);
  }

  private record(direction: "in" | "out", text: string) {
    const entry = { at: Date.now(), direction, text };
    this.log.push(entry);
    if (this.log.length > LOG_CAPACITY) this.log.shift();
    for (const handler of [...this.logHandlers]) handler(entry);
  }

  /** Every CONTROL write goes through here so the log sees it — the PIN
   * excepted: the log is for pasting, and a secret must not ride in it. */
  private write(command: string, mode: ControlWriteMode): Promise<void> {
    this.record("out", command.startsWith("AUTH ") ? "AUTH ••••" : command);
    return this.transport.writeControl(command, mode);
  }

  /**
   * Writes a command and waits for the STATUS line that answers it. Any
   * ERROR/BUSY line in the meantime rejects with the device's own reason;
   * silence past the timeout rejects with ours.
   */
  private async request<T>(
    command: string,
    accept: (message: string) => T | undefined,
    timeoutMs = COMMAND_TIMEOUT_MS,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.statusHandlers.delete(onStatus);
        this.disconnectHandlers.delete(onDisconnect);
        fn();
      };
      const onStatus = (message: string) => {
        // `accept` may throw a refusal worded its own way (REMOTE_PAIR ERROR).
        let value: T | undefined;
        try {
          value = accept(message);
        } catch (error) {
          finish(() => reject(error instanceof Error ? error : new Error(String(error))));
          return;
        }
        if (value !== undefined) finish(() => resolve(value));
        else if (isRefusal(message))
          finish(() =>
            reject(
              new BikitDeviceError(describeDeviceMessage(message), message),
            ),
          );
      };
      const onDisconnect = () =>
        finish(() => reject(new Error("A ligação ao dispositivo caiu.")));
      const timer = setTimeout(
        () =>
          finish(() =>
            reject(
              new Error(
                `O dispositivo não respondeu a ${command.split(" ")[0]}.`,
              ),
            ),
          ),
        timeoutMs,
      );
      this.statusHandlers.add(onStatus);
      this.disconnectHandlers.add(onDisconnect);
      this.write(command, "response").catch((error: unknown) =>
        finish(() =>
          reject(error instanceof Error ? error : new Error(String(error))),
        ),
      );
    });
  }

  /**
   * The live SAG (firmware V19.0.038): `SAG START` → `SAG_OK <hz>`, then a
   * `SAG <ch0> <ch1>` line every 1/hz s until `SAG STOP` (→ `SAG_STOPPED`)
   * or the link drops. Each reading goes to `onReading`; the logger ending
   * it on its own (`SAG_BUSY` — a recording or calibration began —, or
   * `SAG_NO_CAL`) goes to `onEnd` with its reason. Refused at the start
   * with that same reason (also `SAG_SUBSCRIBE`), as a BikitDeviceError.
   *
   * The readings' listener is on before the command goes out, so the first
   * line after SAG_OK is not lost.
   */
  async startLiveSag(
    onReading: (reading: BikitLiveSag) => void,
    onEnd: (reason: string) => void,
  ): Promise<{ rateHz: number; stop: () => Promise<void> }> {
    let started = false;
    const listener = (message: string) => {
      // Started from SAG_OK itself, not from the await after it: a refusal
      // can come in the same breath as the acceptance.
      if (message.startsWith("SAG_OK")) started = true;
      const reading = parseLiveSag(message);
      if (reading) {
        onReading(reading);
        return;
      }
      if (started && (message === "SAG_BUSY" || message === "SAG_NO_CAL")) {
        this.statusHandlers.delete(listener);
        onEnd(describeDeviceMessage(message));
      }
    };
    this.statusHandlers.add(listener);
    let answer: { rateHz: number } | { refused: string };
    try {
      answer = await this.request("SAG START", (m) => {
        const [head, rate] = m.split(/\s+/);
        if (head === "SAG_OK") return { rateHz: Number(rate) || 20 };
        if (m === "SAG_NO_CAL" || m === "SAG_BUSY" || m === "SAG_SUBSCRIBE")
          return { refused: m };
        return undefined;
      });
    } catch (e) {
      this.statusHandlers.delete(listener);
      throw e;
    }
    if ("refused" in answer) {
      this.statusHandlers.delete(listener);
      throw new BikitDeviceError(
        describeDeviceMessage(answer.refused),
        answer.refused,
      );
    }
    let stopped = false;
    return {
      rateHz: answer.rateHz,
      stop: async () => {
        if (stopped) return;
        stopped = true;
        this.statusHandlers.delete(listener);
        if (!this.connected) return;
        // SAG_STOPPED comes even when the mode had already stopped.
        await this.request("SAG STOP", (m) =>
          m === "SAG_STOPPED" ? true : undefined,
        );
      },
    };
  }

  ping(): Promise<void> {
    return this.request("PING", (m) => (m === "PONG" ? true : undefined)).then(
      () => undefined,
    );
  }

  /**
   * `AUTH <pin>` → `AUTH_OK`, or `AUTH_FAIL` (rejects with "PIN incorreto").
   *
   * Authentication is per BLE connection: the device forgets it the moment
   * the link drops, so every connect() runs this again — a saved PIN saves
   * the typing, never the step. Before AUTH_OK the device answers only PING
   * and AUTH; everything else gets `ERROR AUTH_REQUIRED`.
   *
   * Resolves "not-required" on firmware that predates the PIN — it answers
   * `ERROR UNKNOWN_COMMAND` to a command it has never heard of, and that is
   * a logger with no lock, not a wrong key.
   */
  auth(pin: string): Promise<"ok" | "not-required"> {
    return this.request(`AUTH ${pin.trim()}`, (m) => {
      if (m === "AUTH_OK") return "ok";
      if (m === "ERROR UNKNOWN_COMMAND") return "not-required";
      return undefined;
    });
  }

  /**
   * `INFO <protocol> <firmware> <uid>`, then — on firmware from 2026-09-05
   * on — `INFO_BAT`, `INFO_GPS`, `INFO_SD`, `INFO_IMU` and `INFO_END`.
   *
   * The first line is the contract older firmware honours alone, so this
   * resolves either way: at `INFO_END` when it comes, or after a short
   * grace with only the first line in hand. The extra lines fill in what
   * they describe; what was not sent stays null and the screen leaves it
   * out — no invented "OK".
   */
  info(): Promise<BikitDeviceInfo> {
    return new Promise<BikitDeviceInfo>((resolve, reject) => {
      let info: BikitDeviceInfo | null = null;
      let settled = false;
      let grace: ReturnType<typeof setTimeout> | null = null;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (grace) clearTimeout(grace);
        this.statusHandlers.delete(onStatus);
        this.disconnectHandlers.delete(onDisconnect);
        fn();
      };
      const done = () => {
        // A const copy: `info` is a `let` the closure below cannot narrow.
        const value = info;
        if (value) finish(() => resolve(value));
      };
      // Two waits, because two firmwares. Before any INFO_* line we do not
      // know which one is talking: a short grace settles for the first line
      // alone (old firmware). The moment an INFO_* line arrives we know the
      // block is coming and wait for its INFO_END with a longer silence —
      // the battery read behind INFO_BAT touches an ADC and may not be
      // instant, and a line that takes a second must not be the line that
      // gets dropped.
      let inBlock = false;
      const armGrace = () => {
        if (grace) clearTimeout(grace);
        grace = setTimeout(
          done,
          inBlock ? INFO_BLOCK_SILENCE_MS : INFO_GRACE_MS,
        );
      };
      // "82" and "82%" and "3975mV" all read as their number; a firmware
      // that grows a unit onto the value must not zero the reading.
      const num = (text: string | undefined) =>
        text === undefined ? NaN : parseFloat(text);

      const onStatus = (m: string) => {
        if (m.startsWith("INFO ")) {
          const [, version, firmware, uid] = m.split(/\s+/);
          info = {
            protocolVersion: Number(version) || 0,
            firmware: firmware ?? "",
            uid: uid ?? "",
            battery: null,
            gps: null,
            sd: null,
            imu: null,
            calibration: null,
          };
          armGrace();
          return;
        }
        if (!info) {
          if (isRefusal(m))
            finish(() =>
              reject(new BikitDeviceError(describeDeviceMessage(m), m)),
            );
          return;
        }
        const parts = m.split(/\s+/);
        const key = parts[0]?.toUpperCase();
        if (!key?.startsWith("INFO_")) return; // not ours
        inBlock = true;
        switch (key) {
          case "INFO_BAT": {
            const percent = num(parts[1]);
            const millivolts = num(parts[2]);
            info.battery =
              Number.isFinite(percent) && Number.isFinite(millivolts)
                ? { percent, millivolts }
                : // "NA" (or anything not a number): the line came, the
                  // reading did not.
                  { unavailable: true, raw: parts.slice(1).join(" ") };
            armGrace();
            return;
          }
          case "INFO_GPS": {
            const satellites = num(parts[2]);
            const hdopCenti = num(parts[3]);
            const ageMs = num(parts[5]);
            info.gps = {
              state: (parts[1] ?? "NO_DATA").toUpperCase(),
              satellites: Number.isFinite(satellites) ? satellites : 0,
              hdop: Number.isFinite(hdopCenti) ? hdopCenti / 100 : NaN,
              signal: (parts[4] ?? "NONE").toUpperCase(),
              ageMs: Number.isFinite(ageMs) ? ageMs : NaN,
            };
            armGrace();
            return;
          }
          case "INFO_SD":
            info.sd = parts.slice(1).join(" ") || null;
            armGrace();
            return;
          case "INFO_IMU":
            info.imu = parts.slice(1).join(" ") || null;
            armGrace();
            return;
          case "INFO_CAL": {
            // "3", "3STEP" and "3_STEPS" all read as three.
            const steps = parseInt(parts[2] ?? "", 10);
            info.calibration = {
              valid: (parts[1] ?? "").toUpperCase() === "VALID",
              steps: Number.isFinite(steps) && steps > 0 ? steps : null,
            };
            armGrace();
            return;
          }
          case "INFO_END":
            done();
            return;
          default:
            // An INFO_* line this build does not know: part of the block,
            // so keep waiting for its end, but nothing to read from it.
            armGrace();
            return;
        }
      };
      const onDisconnect = () =>
        finish(() => reject(new Error("A ligação ao dispositivo caiu.")));
      const timer = setTimeout(
        () =>
          finish(() =>
            reject(new Error("O dispositivo não respondeu a INFO.")),
          ),
        COMMAND_TIMEOUT_MS,
      );

      this.statusHandlers.add(onStatus);
      this.disconnectHandlers.add(onDisconnect);
      this.write("INFO", "response").catch((error: unknown) =>
        finish(() =>
          reject(error instanceof Error ? error : new Error(String(error))),
        ),
      );
    });
  }

  /**
   * `LIST_BEGIN <n>`, then `SESSION <id> <bytes> [<start>]` per session, then
   * `LIST_END`. The device only lists files whose size is a whole number of
   * 4096-byte blocks, so what comes back is already the importable set.
   *
   * Built to survive a slow card and a lost line, because the listing is
   * the one part of the protocol the Python receiver never exercised over
   * BLE (it went PING → GET). The device scans the card twice before and
   * during the list — once to count, once to send — with an SD open per
   * session each time, so the timeout is on SILENCE and not on the whole:
   * lines can trickle in for as long as they keep coming. And a LIST_END
   * that never arrives is not fatal when LIST_BEGIN said how many to expect
   * and that many have been seen — a notification lost in a burst should
   * not cost the whole list.
   */
  listSessions(): Promise<BikitSessionEntry[]> {
    return new Promise<BikitSessionEntry[]>((resolve, reject) => {
      const entries: BikitSessionEntry[] = [];
      let expected: number | null = null;
      let settled = false;
      let silence: ReturnType<typeof setTimeout> | null = null;
      let grace: ReturnType<typeof setTimeout> | null = null;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        if (silence) clearTimeout(silence);
        if (grace) clearTimeout(grace);
        this.statusHandlers.delete(onStatus);
        this.disconnectHandlers.delete(onDisconnect);
        fn();
      };
      const done = () =>
        finish(() => resolve([...entries].sort((a, b) => b.id - a.id)));
      const armSilence = () => {
        if (silence) clearTimeout(silence);
        silence = setTimeout(
          () =>
            finish(() =>
              reject(
                new Error(
                  entries.length > 0 || expected !== null
                    ? `A lista parou a meio: ${entries.length} sessão(ões) recebida(s)${expected !== null ? ` de ${expected}` : ""}, e nada mais em ${LIST_SILENCE_MS / 1000} s.`
                    : `O dispositivo não respondeu a SESSIONS em ${LIST_SILENCE_MS / 1000} s.`,
                ),
              ),
            ),
          LIST_SILENCE_MS,
        );
      };
      const maybeCompleteByCount = () => {
        if (expected === null || entries.length < expected) return;
        // All announced lines are in; give LIST_END a moment, then stop
        // waiting for it.
        if (grace) clearTimeout(grace);
        grace = setTimeout(() => {
          this.record(
            "in",
            "(LIST_END em falta — lista fechada pela contagem)",
          );
          done();
        }, LIST_END_GRACE_MS);
      };

      const onStatus = (message: string) => {
        if (message.startsWith("LIST_BEGIN")) {
          const n = Number(message.split(/\s+/)[1]);
          expected = Number.isFinite(n) ? n : null;
          armSilence();
          maybeCompleteByCount(); // an empty card announces 0 and may stop
          return;
        }
        if (message.startsWith("SESSION ")) {
          const entry = parseSessionLine(message);
          if (entry) entries.push(entry);
          armSilence();
          maybeCompleteByCount();
          return;
        }
        if (message === "LIST_END") {
          done();
          return;
        }
        if (isRefusal(message))
          finish(() =>
            reject(
              new BikitDeviceError(describeDeviceMessage(message), message),
            ),
          );
      };
      const onDisconnect = () =>
        finish(() => reject(new Error("A ligação ao dispositivo caiu.")));

      this.statusHandlers.add(onStatus);
      this.disconnectHandlers.add(onDisconnect);
      armSilence();
      this.write("SESSIONS", "response").catch((error: unknown) =>
        finish(() =>
          reject(error instanceof Error ? error : new Error(String(error))),
        ),
      );
    });
  }

  /** Asks the device to drop whatever transfer it has going. Safe to call
   * with none — it answers `CANCELLED NONE`. */
  /**
   * `CONFIG` → one `CONFIG <KEY> <VALUE>` line per setting, then
   * `CONFIG_END` (the Logger area's contract, proposed 2026-11-08; no
   * firmware sends it yet). Resolves null on firmware that predates it —
   * `ERROR UNKNOWN_COMMAND` is "this logger has no settings", not a
   * failure. A key the firmware did not send stays null and its control
   * is shown disabled rather than with an invented default; a key this
   * build does not know is ignored.
   *
   * `strict` (the remote's re-read after SET_OK, 2026-11-26): the sync only
   * counts once CONFIG_END arrives — lines without it are an error, not a
   * partial answer.
   */
  readConfig({ strict = false }: { strict?: boolean } = {}): Promise<BikitDeviceConfig | null> {
    return new Promise<BikitDeviceConfig | null>((resolve, reject) => {
      const config = emptyDeviceConfig();
      let seen = false;
      let settled = false;
      let silence: ReturnType<typeof setTimeout> | null = null;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        if (silence) clearTimeout(silence);
        this.statusHandlers.delete(onStatus);
        this.disconnectHandlers.delete(onDisconnect);
        fn();
      };
      const arm = () => {
        if (silence) clearTimeout(silence);
        silence = setTimeout(
          () =>
            finish(() =>
              seen && strict
                ? reject(new Error("O dispositivo não terminou a resposta a CONFIG."))
                : seen
                ? // The lines came but CONFIG_END did not: use what came.
                  resolve(config)
                : reject(new Error("O dispositivo não respondeu a CONFIG.")),
            ),
          seen ? INFO_GRACE_MS : COMMAND_TIMEOUT_MS,
        );
      };
      const onStatus = (m: string) => {
        if (m === "ERROR UNKNOWN_COMMAND") {
          finish(() => resolve(null));
          return;
        }
        if (m === "CONFIG_END") {
          finish(() => resolve(config));
          return;
        }
        if (m.startsWith("CONFIG ")) {
          const [, key = "", value = ""] = m.split(/\s+/);
          applyConfigLine(config, key.toUpperCase(), value);
          seen = true;
          arm();
          return;
        }
        if (isRefusal(m))
          finish(() => reject(new BikitDeviceError(describeDeviceMessage(m), m)));
      };
      const onDisconnect = () =>
        finish(() => reject(new Error("A ligação ao dispositivo caiu.")));
      this.statusHandlers.add(onStatus);
      this.disconnectHandlers.add(onDisconnect);
      arm();
      this.write("CONFIG", "response").catch((error: unknown) =>
        finish(() =>
          reject(error instanceof Error ? error : new Error(String(error))),
        ),
      );
    });
  }

  /**
   * `SET <KEY> <VALUE>` → `SET_OK <KEY> <VALUE>`, the value as the logger
   * stored it. Refused with `ERROR INVALID_SETTING`, or `BUSY RECORDING` /
   * `BUSY CALIBRATING` — the device's own reason, as every refusal.
   */
  async setConfig(
    key: BikitConfigKey,
    value: string,
  ): Promise<BikitDeviceConfig> {
    const stored = await this.request(`SET ${key} ${value}`, (m) => {
      const [head, k, v] = m.split(/\s+/);
      return head === "SET_OK" && k?.toUpperCase() === key ? (v ?? value) : undefined;
    });
    const config = emptyDeviceConfig();
    applyConfigLine(config, key, stored);
    return config;
  }

  /** The remote's notifications as they come (2026-11-26), until the
   * returned function is called or the link drops. */
  watchRemote(handler: (live: BikitRemoteLive) => void): () => void {
    const listener = (m: string) => {
      const live = parseRemoteLine(m);
      if (live) handler(live);
    };
    this.statusHandlers.add(listener);
    return () => this.statusHandlers.delete(listener);
  }

  /**
   * `REMOTE STATUS` (2026-12-03) → the remote's whole state, one
   * `REMOTE_<KEY> <value>` line per key (the notifications' own lines:
   * AVAILABLE, STATE, PAIRED, CONNECTED, BATTERY, NAME, MAC), then
   * `REMOTE_END`. Resolves null on firmware without the pairing commands
   * (`ERROR UNKNOWN_COMMAND`): its remote is the fixed one, no pairing UI.
   * The lines also reach watchRemote, as any notification does.
   */
  remoteStatus(): Promise<BikitRemoteLive | null> {
    const status: BikitRemoteLive = {};
    return this.request("REMOTE STATUS", (m) => {
      if (m === "ERROR UNKNOWN_COMMAND") return { unsupported: true } as const;
      if (m === "REMOTE_STATUS_END") return { status };
      const live = parseRemoteLine(m);
      if (live) Object.assign(status, live);
      return undefined;
    }).then((r) => ("unsupported" in r ? null : r.status));
  }

  /** `REMOTE LIST` → `REMOTE_CANDIDATES <n>`, the candidates REMOTE
   * PAIR's scan has found so far, one `REMOTE_FOUND` line each, then
   * `REMOTE_LIST_END` (V21.4.0). `REMOTE_PAIR NOT_ACTIVE`: no pairing
   * running — an empty list. The finds are also announced as they come
   * (watchRemoteFound); this is the recovery for a lost notification. */
  remoteList(): Promise<BikitRemoteFound[]> {
    const found: BikitRemoteFound[] = [];
    return this.request("REMOTE LIST", (m) => {
      if (m === "REMOTE_LIST_END") return found;
      if (m === "REMOTE_PAIR NOT_ACTIVE") return [];
      const refusal = pairRefusal(m);
      if (refusal) throw refusal;
      const f = parseRemoteFound(m);
      if (f) found.push(f);
      return undefined;
    });
  }

  /** The scan's finds as the logger announces them (`REMOTE_FOUND`). */
  watchRemoteFound(handler: (found: BikitRemoteFound) => void): () => void {
    const listener = (m: string) => {
      const f = parseRemoteFound(m);
      if (f) handler(f);
    };
    this.statusHandlers.add(listener);
    return () => this.statusHandlers.delete(listener);
  }

  /**
   * One remote command over GATT (firmware V21.4.0), done once its own
   * answer comes:
   * - PAIR / SELECT / CANCEL → a `REMOTE_PAIR <step or end>` line
   *   (DISCOVERY 120s, CONNECTING, CANCELLED, …); `REMOTE_PAIR ERROR <x>`
   *   or `REMOTE_PAIR NOT_ACTIVE` is a refusal.
   * - ON / OFF → the whole status, ending in `REMOTE_STATUS_END`.
   * - UNPAIR → `REMOTE_UNPAIRED` (the status follows).
   * - RECONNECT → `REMOTE_RECONNECT_DEFERRED APP_OFF`: the logger looks for
   *   the remote only once its app Bluetooth is off.
   * What follows comes as notifications (watchRemote); ERROR lines refuse,
   * as for every command.
   */
  async remoteCommand(action: BikitRemoteAction): Promise<void> {
    const command =
      typeof action === "string" ? `REMOTE ${action}` : `REMOTE SELECT ${action.select}`;
    const word = typeof action === "string" ? action : "SELECT";
    await this.request(command, (m) => {
      const refusal = pairRefusal(m);
      if (refusal) throw refusal;
      switch (word) {
        case "PAIR":
        case "SELECT":
        case "CANCEL":
          return m.startsWith("REMOTE_PAIR ") ? true : undefined;
        case "ON":
        case "OFF":
          return m === "REMOTE_STATUS_END" ? true : undefined;
        case "UNPAIR":
          return m === "REMOTE_UNPAIRED" ? true : undefined;
        case "RECONNECT":
          return m.startsWith("REMOTE_RECONNECT_DEFERRED") ? true : undefined;
      }
    });
  }

  /**
   * `GPS_STATUS` → one `GPS_STATUS <fixType> <visible> <used> <hAcc_mm>
   * <age_ms> <state>` line. Resolves null on firmware that predates it
   * (`ERROR UNKNOWN_COMMAND`).
   */
  gpsStatus(): Promise<BikitGpsStatus | null> {
    return this.request("GPS_STATUS", (m) => {
      if (m === "ERROR UNKNOWN_COMMAND") return { unsupported: true } as const;
      const status = parseGpsStatus(m);
      return status ?? undefined;
    }).then((r) => ("unsupported" in r ? null : r));
  }

  /**
   * `FILES` → `FILES_BEGIN`, one `FILE` line per file the logger can send
   * now, `CAL_SOURCE …` (not read), then `FILES_END` (firmware V22 FILE
   * EXPORT, 2026-12-24). Resolves null on firmware without it
   * (`ERROR UNKNOWN_COMMAND`).
   *
   * `all` asks `FILES_ALL` (V22 ALL FILES) instead, same answer: every file
   * on the card as it is, old, invalid and empty calibrations included,
   * where FILES lists only what the active calibration uses.
   */
  listFiles({ all = false }: { all?: boolean } = {}): Promise<BikitFileEntry[] | null> {
    const files: BikitFileEntry[] = [];
    return this.request(all ? "FILES_ALL" : "FILES", (m) => {
      if (m === "ERROR UNKNOWN_COMMAND") return { files: null };
      if (m === "FILES_END") return { files };
      const file = parseFileLine(m);
      if (file) files.push(file);
      return undefined;
    }, FILES_TIMEOUT_MS).then((r) => r.files);
  }

  async cancel(): Promise<void> {
    await this.write("CANCEL", "response").catch(() => {});
  }

  /**
   * Downloads one session's .BKT, or one of the logger's own files as FILES
   * listed it (`GET LOG`, …), byte-exact. A file goes by its transferId in
   * the transfer's lines, and brings `FILE_CRC <id> <crc32 hex>` before
   * TRANSFER_END: it resolves only with that CRC matching the bytes. An
   * empty file comes as BEGIN, CRC and END alone, with no DATA and no ACK. Resolves with the file and the
   * protocol counters; rejects on the device's refusal, a stall, a dropped
   * link, or the caller's abort. The bytes are NOT validated here — see
   * the file header.
   */
  download(
    target: number | BikitFileEntry,
    options: {
      onProgress?: (progress: TransferProgress) => void;
      signal?: AbortSignal;
    } = {},
  ): Promise<TransferResult> {
    return new Promise<TransferResult>((resolve, reject) => {
      // ---- transfer state ------------------------------------------------
      const file = typeof target === "number" ? null : target;
      const expectedId = typeof target === "number" ? target : target.transferId;
      /** FILE_CRC's value, once it came. */
      let fileCrc: number | null = null;
      let size = 0;
      let windowSize = 0;
      let buffer: Uint8Array | null = null;
      let have: Uint8Array | null = null;
      let unique = 0;
      let windowStart = 0;
      let windowEnd = 0;
      let windowReceived = 0;
      let ackInFlight = false;
      let pendingAckWrites = 0;
      let ackWrites: Promise<void> = Promise.resolve();
      let lastReAckAt = 0;
      const startedAt = Date.now();
      // Bounded diagnostics use monotonic time; no per-packet log/UI updates.
      const timingStart = performance.now();
      const timingEvents: string[] = [];
      let windowOpenedAt = timingStart;
      let windowFirstDataAt: number | null = null;
      let lastDataAt: number | null = null;
      let windowMaxGapMs = 0;
      let maxDataGapMs = 0;
      let ackSamples = 0;
      let ackWriteTotalMs = 0;
      let ackWriteMaxMs = 0;
      let ackQueueMaxMs = 0;
      let timingReported = false;
      const rememberTiming = (message: string) => {
        timingEvents.push(message);
        if (timingEvents.length > 24) timingEvents.shift();
      };
      const reportTiming = (outcome: string) => {
        if (timingReported) return;
        timingReported = true;
        this.record("in", `CLIENT_TIMING ${outcome} ack_writes_completed=${ackSamples} ack_pending=${pendingAckWrites} ack_write_avg_ms=${(ackSamples ? ackWriteTotalMs / ackSamples : 0).toFixed(1)} ack_write_max_ms=${ackWriteMaxMs.toFixed(1)} ack_queue_max_ms=${ackQueueMaxMs.toFixed(1)} data_gap_max_ms=${maxDataGapMs.toFixed(1)}`);
        for (const event of timingEvents) this.record("in", `CLIENT_TIMING ${event}`);
      };
      const diagnostics: TransferDiagnostics = {
        packets: 0,
        duplicates: 0,
        acks: 0,
        reAcks: 0,
        windows: 0,
        elapsedMs: 0,
        payloadSize: 0,
        windowSize: 0,
      };

      let settled = false;
      let stallTimer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        if (stallTimer) clearTimeout(stallTimer);
        this.statusHandlers.delete(onStatus);
        this.dataHandlers.delete(onData);
        this.disconnectHandlers.delete(onDisconnect);
        options.signal?.removeEventListener("abort", onAbort);
      };
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reportTiming("FAILED");
        reject(error);
      };
      const succeed = () => {
        if (settled || !buffer) return;
        settled = true;
        cleanup();
        diagnostics.elapsedMs = Date.now() - startedAt;
        reportTiming("END");
        // A fresh ArrayBuffer of exactly `size` bytes, owned by the caller.
        const out = buffer.slice().buffer as ArrayBuffer;
        resolve({ bytes: out, diagnostics });
      };
      const armStall = () => {
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
          this.cancel();
          fail(
            new Error(
              `Sem resposta do dispositivo durante ${TRANSFER_STALL_MS / 1000} s.`,
            ),
          );
        }, TRANSFER_STALL_MS);
      };

      const setWindow = (start: number) => {
        windowStart = start;
        windowEnd = Math.min(start + windowSize, size);
        windowReceived = 0;
        ackInFlight = false;
        diagnostics.windows++;
        windowOpenedAt = performance.now();
        windowFirstDataAt = null;
        windowMaxGapMs = 0;
      };

      const sendAck = async (offset: number, advance: boolean) => {
        const queuedAt = performance.now();
        if (advance && (diagnostics.windows <= 3 || diagnostics.windows % 256 === 0 || queuedAt - windowOpenedAt > 250)) {
          rememberTiming(`WINDOW end=${offset} t_ms=${(queuedAt - timingStart).toFixed(1)} ready_ms=${(queuedAt - windowOpenedAt).toFixed(1)} receive_ms=${(queuedAt - (windowFirstDataAt ?? queuedAt)).toFixed(1)} gap_max_ms=${windowMaxGapMs.toFixed(1)}`);
        } else if (!advance) {
          rememberTiming(`REACK end=${offset} t_ms=${(queuedAt - timingStart).toFixed(1)}`);
        }
        pendingAckWrites++;
        // The device can act on the ACK before the browser resolves the
        // write promise. Prepare reception first; never reset this window
        // from an older write's completion handler.
        if (advance && offset < size) setWindow(offset);
        const operation = ackWrites.then(async () => {
          if (settled) return;
          if (advance) diagnostics.acks++;
          else diagnostics.reAcks++;
          const writeAt = performance.now();
          const queueMs = writeAt - queuedAt;
          ackQueueMaxMs = Math.max(ackQueueMaxMs, queueMs);
          await this.write(`ACK ${offset}`, "no-response");
          const writeMs = performance.now() - writeAt;
          // END may arrive before the last write resolves. Its summary
          // explicitly reports pending writes; never mutate that report later.
          if (!timingReported) {
            ackSamples++;
            ackWriteTotalMs += writeMs;
            ackWriteMaxMs = Math.max(ackWriteMaxMs, writeMs);
            if (queueMs > 50 || writeMs > 50)
              rememberTiming(`ACK end=${offset} queue_ms=${queueMs.toFixed(1)} write_ms=${writeMs.toFixed(1)}`);
          }
        });
        // Serialize GATT writes even when several windows arrive while a
        // previous write is still pending. A failure closes the transfer
        // before any queued write is allowed to run.
        ackWrites = operation.catch((error: unknown) => {
          fail(
            new Error(
              `Falhou o ACK em ${offset}: ${error instanceof Error ? error.message : String(error)}`,
            ),
          );
        });
        await ackWrites;
        pendingAckWrites--;
      };

      // ---- handlers --------------------------------------------------------
      const onStatus = (message: string) => {
        armStall();
        if (message.startsWith("TRANSFER_BEGIN ")) {
          const [, sent, ...geometry] = message.split(/\s+/);
          const [total, payload, win] = geometry.map(Number);
          if (Number(sent) !== expectedId) {
            fail(
              new Error(
                file
                  ? `O dispositivo começou a enviar outro ficheiro (${sent}) em vez de ${file.key} (${expectedId}).`
                  : `O dispositivo começou a enviar a sessão ${sent} em vez da ${expectedId}.`,
              ),
            );
            return;
          }
          if (!(file ? total >= 0 : total > 0) || !(payload > 0) || !(win > 0)) {
            fail(new Error("TRANSFER_BEGIN sem geometria — firmware antigo?"));
            return;
          }
          // The size FILES said — a log may have grown since, the rest not.
          if (file && (file.key.startsWith("LOG") ? total < file.size : total !== file.size)) {
            fail(
              new Error(
                `${file.key} mudou de tamanho (${total} bytes em vez de ${file.size}). Lê a lista outra vez.`,
              ),
            );
            return;
          }
          size = total;
          windowSize = win;
          diagnostics.payloadSize = payload;
          diagnostics.windowSize = win;
          buffer = new Uint8Array(size);
          have = new Uint8Array(size);
          setWindow(0);
          options.onProgress?.({ uniqueBytes: 0, totalBytes: size });
          return;
        }
        if (file && message.startsWith("FILE_CRC ")) {
          const [, sent, crc = ""] = message.split(/\s+/);
          if (Number(sent) !== expectedId || !/^[0-9a-f]{8}$/i.test(crc)) {
            fail(new Error(`O CRC recebido não é o de ${file.key}: ${message}`));
            return;
          }
          fileCrc = parseInt(crc, 16);
          return;
        }
        if (message.startsWith("TRANSFER_END")) {
          if (file) {
            const [, sent, total] = message.split(/\s+/);
            if (Number(sent) !== expectedId || (buffer && Number(total) !== size)) {
              fail(new Error(`O fim da transferência não é o de ${file.key}: ${message}`));
              return;
            }
          }
          if (!buffer || unique !== size) {
            fail(
              new Error(
                `O dispositivo deu a transferência por terminada com ${size - unique} bytes em falta.`,
              ),
            );
            return;
          }
          if (file && fileCrc === null) {
            fail(new Error(`O dispositivo não enviou o CRC de ${file.key}. Tenta outra vez.`));
            return;
          }
          if (file && crc32(buffer) !== fileCrc) {
            fail(new Error(`${file.key} chegou com erros (o CRC não confere). Tenta outra vez.`));
            return;
          }
          succeed();
          return;
        }
        // The end of an earlier file's transfer, arriving late: not ours.
        if (
          file &&
          message.startsWith("TRANSFER_CANCELLED") &&
          Number(message.split(/\s+/)[1]) !== expectedId
        )
          return;
        if (isRefusal(message) || message.startsWith("TRANSFER_CANCELLED")) {
          fail(new BikitDeviceError(describeDeviceMessage(message), message));
        }
        // PONG, INFO, BENCH_OK, CANCELLED NONE… — not ours, ignored.
      };

      const onData = (packet: Uint8Array) => {
        if (!buffer || !have || packet.length < 5) return;
        armStall();
        const view = new DataView(
          packet.buffer,
          packet.byteOffset,
          packet.byteLength,
        );
        const offset = view.getUint32(0, true);
        if (offset >= size) return;
        const end = Math.min(offset + packet.length - 4, size);
        diagnostics.packets++;
        const receivedAt = performance.now();
        if (lastDataAt !== null) {
          const gap = receivedAt - lastDataAt;
          maxDataGapMs = Math.max(maxDataGapMs, gap);
          windowMaxGapMs = Math.max(windowMaxGapMs, gap);
          if (gap > 250)
            rememberTiming(`GAP offset=${offset} t_ms=${(receivedAt - timingStart).toFixed(1)} gap_ms=${gap.toFixed(1)} window=${windowStart}:${windowEnd} missing_before=${windowEnd - windowStart - windowReceived}`);
        }
        lastDataAt = receivedAt;
        if (offset >= windowStart && offset < windowEnd && windowFirstDataAt === null)
          windowFirstDataAt = receivedAt;

        // Land the bytes where they belong, whatever window they came from.
        let fresh = 0;
        for (let i = offset, p = 4; i < end; i++, p++) {
          buffer[i] = packet[p];
          if (have[i] === 0) {
            have[i] = 1;
            fresh++;
            if (i >= windowStart && i < windowEnd) windowReceived++;
          }
        }
        if (fresh === 0) diagnostics.duplicates++;
        else {
          unique += fresh;
          options.onProgress?.({ uniqueBytes: unique, totalBytes: size });
        }

        // Bytes from BELOW the current window: the device is retransmitting
        // a window we already completed, so it never saw our ACK. Say it
        // again, but not more than once per 80 ms and not while one is out.
        if (
          offset < windowStart && windowStart > 0 && !ackInFlight &&
          pendingAckWrites === 0
        ) {
          const now = Date.now();
          if (now - lastReAckAt >= REACK_MIN_INTERVAL_MS) {
            lastReAckAt = now;
            void sendAck(windowStart, false);
          }
        }

        // The current window is whole: acknowledge its end. Only the
        // current window drives this — stale packets cannot.
        if (windowReceived === windowEnd - windowStart && !ackInFlight) {
          ackInFlight = true;
          void sendAck(windowEnd, true);
        }
      };

      const onDisconnect = () =>
        fail(
          new Error("A ligação ao dispositivo caiu durante a transferência."),
        );

      const onAbort = () => {
        void this.cancel();
        fail(new BikitDeviceError("Transferência cancelada.", "ABORTED"));
      };

      if (options.signal?.aborted) {
        fail(new BikitDeviceError("Transferência cancelada.", "ABORTED"));
        return;
      }
      options.signal?.addEventListener("abort", onAbort);
      this.statusHandlers.add(onStatus);
      this.dataHandlers.add(onData);
      this.disconnectHandlers.add(onDisconnect);
      armStall();

      this.write(`GET ${file ? file.key : expectedId}`, "response").catch((error: unknown) =>
        fail(error instanceof Error ? error : new Error(String(error))),
      );
    });
  }
}

import { crc32 } from "@/lib/imu/bkt";
import { REMOTE_PAIR_WINDOWS_MS } from "./protocol";
import type { BikitTransport } from "./transport";

/**
 * A logger in software (2026-11-08): it speaks the protocol of the Logger
 * area — PING, INFO with its block, SESSIONS, the CONFIG/SET pair and the
 * live SAG — so the screens can be built and checked before the firmware
 * catches up. Reached with `?simulate=1` on /pro/logger and on a bike's
 * page (the setup's live SAG).
 *
 * It holds its settings for as long as the page lives, and answers with a
 * short delay, so the screen's "saving" state is seen as it will be on the
 * air. `SET` follows the contract: SET_OK with the value as stored, or
 * ERROR INVALID_SETTING for a key or value out of it.
 */
export class SimulatedLoggerTransport implements BikitTransport {
  private status = new Set<(m: string) => void>();
  private disconnects = new Set<() => void>();
  private settings: Record<string, string> = {
    AUTO_STOP: "1",
    AUTO_SLEEP: "1",
    SLEEP_MIN: "5",
    VEHICLE: "BICYCLE",
    GPS_FIX_PROTECTION: "1",
    // The linear sensors (firmware V19.0.036), both recorded by default.
    LINEAR_ENABLED: "1",
    SHOCK_ENABLED: "1",
    // What each channel carries (firmware V20.7.2): 0 linear, 1 infrared.
    LINEAR_TYPE: "0",
    SHOCK_TYPE: "0",
    // The Bluetooth remote's preference (2026-11-26). REMOTE_AVAILABLE is
    // not stored: CONFIG works it out, as the firmware does.
    REMOTE_ENABLE: "1",
    // The calibration's bench-test flag (2026-12-07), off by default.
    CAL_BENCH: "0",
  };

  private data = new Set<(p: Uint8Array) => void>();
  /** The logger's own files (2026-12-24), for FILES, FILES_ALL and GET
   * <key>. As in the firmware, FILES lists the active ones (ids to 10006),
   * FILES_ALL the logs and the card's own files (10007 on), one of them
   * empty here. The
   * calibrations are filler bytes, not real ones; no LOG_OLD, so a file
   * missing from the card can be seen too. */
  private readonly files: Record<string, { id: number; name: string; bytes: Uint8Array }> = {
    LOG: {
      id: 10001,
      name: "BIKIT.LOG",
      bytes: new TextEncoder().encode(
        Array.from({ length: 160 }, (_, i) => `[${i * 1000}] SIMULATED diagnostic line ${i}\n`).join(""),
      ),
    },
    CAL: { id: 10003, name: "BIKIT.CAL", bytes: new Uint8Array(128).fill(0xca) },
    CAL_SAG: { id: 10004, name: "BIKIT.SAG", bytes: new Uint8Array(64).fill(0x5a) },
    CAL_CH0: { id: 10005, name: "BIKIT.LCA", bytes: new Uint8Array(64).fill(0xc0) },
    CAL_CH1: { id: 10006, name: "BIKIT.LCB", bytes: new Uint8Array(64).fill(0xc1) },
    CAL_FIELD: { id: 10007, name: "BIKIT.CAL", bytes: new Uint8Array(128).fill(0xca) },
    CAL_FIELD_SAG: { id: 10008, name: "BIKIT.SAG", bytes: new Uint8Array(40).fill(0x5a) },
    CAL_FIELD_CH0: { id: 10009, name: "BIKIT.LCA", bytes: new Uint8Array(24).fill(0xc0) },
    CAL_FIELD_CH1: { id: 10010, name: "BIKIT.LCB", bytes: new Uint8Array(24).fill(0xc1) },
    CAL_BENCH_A: { id: 10011, name: "BENCH.CAL", bytes: new Uint8Array(236).fill(0xba) },
    CAL_BENCH_B: { id: 10012, name: "BENCH.CAB", bytes: new Uint8Array(0) },
  };
  private transfer: { id: number; bytes: Uint8Array; windowEnd: number } | null = null;
  private static readonly PAYLOAD = 240;
  private static readonly WINDOW = 1440;

  /** One window of DATA from `start`: `u32 LE offset` + payload. */
  private sendWindow(start: number) {
    const t = this.transfer;
    if (!t) return;
    t.windowEnd = Math.min(start + SimulatedLoggerTransport.WINDOW, t.bytes.length);
    for (let at = start; at < t.windowEnd; at += SimulatedLoggerTransport.PAYLOAD) {
      const part = t.bytes.subarray(at, Math.min(at + SimulatedLoggerTransport.PAYLOAD, t.windowEnd));
      const packet = new Uint8Array(4 + part.length);
      new DataView(packet.buffer).setUint32(0, at, true);
      packet.set(part, 4);
      for (const h of [...this.data]) h(packet);
    }
  }

  private readonly bornAt = Date.now();
  /** The live SAG's 20 Hz stream (firmware V19.0.038), while it is on. */
  private sagTimer: ReturnType<typeof setInterval> | null = null;
  /** The Bluetooth remote, as firmware V21.4.0 runs it with the app
   * linked. APP PRIORITY: while the app is connected the logger does not
   * look for its saved remote, so the remote starts disconnected and
   * REMOTE RECONNECT is only deferred to when the app Bluetooth is off. A
   * remote just paired keeps its link, and falls asleep a while later. The
   * firmware does not read the name: "HID remote" for any. */
  private remoteConnected = false;
  private remoteTimer: ReturnType<typeof setTimeout> | null = null;
  private remotePaired: { mac: string } | null = { mac: "2A:07:98:22:05:BD" };
  /** REMOTE PAIR over GATT: a 120 s scan whose finds are announced as
   * they come (REMOTE_FOUND), two remotes "in range" a moment apart; one
   * can be selected at once, or for 60 s after a scan that found any.
   * SELECT links to it (CONNECTING) and waits 30 s for its button, here
   * pressed for the rider 4 s later. */
  private pairing: "scan" | "select" | "connecting" | "confirm" | null = null;
  private pairCandidates: string[] = [];
  private pairTimers: ReturnType<typeof setTimeout>[] = [];
  /** REMOTE_PAIR_RESULT: the last pairing's end, kept in RAM. */
  private pairResult = "NONE";
  private pairExpired = false;
  private static readonly IN_RANGE = [
    "2A:07:98:22:05:BD -52 AB Shutter3",
    "F4:12:FA:3C:08:91 -74 UNKNOWN",
  ];
  private static readonly LINK_MS = 1_200;
  private static readonly CONFIRM_AFTER_MS = 4_000;
  /** The remote falls asleep after a while, as the AB Shutter3 does. */
  private static readonly REMOTE_SLEEP_MS = 45_000;

  /** The preference, and no suspension sensor on: what pairing needs. */
  private remotePolicy() {
    const s = this.settings;
    return s.REMOTE_ENABLE === "1" && s.LINEAR_ENABLED === "0" && s.SHOCK_ENABLED === "0";
  }

  /** REMOTE_AVAILABLE, the firmware's remoteAllowed(): also a saved remote. */
  private remoteAvailable() {
    return this.remotePolicy() && this.remotePaired !== null;
  }

  private pairStateNumber() {
    const n = { scan: 1, connecting: 2, confirm: 3, select: 4 } as const;
    return this.pairing ? n[this.pairing] : 0;
  }

  /** REMOTE STATUS's answer (sendRemoteGattStatus). */
  private remoteStatusLines() {
    const p = this.remotePaired;
    return [
      `REMOTE_ENABLE ${this.settings.REMOTE_ENABLE}`,
      `REMOTE_PAIRED ${p ? 1 : 0}`,
      `REMOTE_MAC ${p?.mac ?? "NONE"}`,
      `REMOTE_NAME ${p ? "HID remote" : "NONE"}`,
      `REMOTE_AVAILABLE ${this.remoteAvailable() ? 1 : 0}`,
      `REMOTE_CONNECTED ${this.remoteConnected ? 1 : 0}`,
      `REMOTE_BATTERY ${this.remoteConnected ? 99 : -1}`,
      `REMOTE_PAIR_STATE ${this.pairStateNumber()}`,
      `REMOTE_PAIR_RESULT ${this.pairResult}`,
      "REMOTE_STATUS_END",
    ];
  }

  private foundLine(i: number) {
    const [mac, rssi, ...name] = this.pairCandidates[i].split(" ");
    return `REMOTE_FOUND ${i + 1} ${mac} ${rssi} ${name.join(" ")}`;
  }

  /** The firmware's finishRemotePair: the reason, then the association
   * (kept unless another was confirmed). */
  private finishPair(reason: string) {
    for (const t of this.pairTimers) clearTimeout(t);
    this.pairTimers = [];
    this.pairing = null;
    this.pairResult = reason;
    this.pairExpired = reason === "DISCOVERY_EXPIRED" || reason === "SELECTION_EXPIRED";
    const p = this.remotePaired;
    this.send(`REMOTE_PAIR ${reason}`, `REMOTE_MAC ${p?.mac ?? "NONE"}`, `REMOTE_PAIRED ${p ? 1 : 0}`);
  }

  private scheduleSleep() {
    if (this.remoteTimer) clearTimeout(this.remoteTimer);
    this.remoteTimer = setTimeout(() => {
      this.remoteConnected = false;
      this.send("REMOTE_CONNECTED 0", "REMOTE_BATTERY -1");
    }, SimulatedLoggerTransport.REMOTE_SLEEP_MS);
  }

  /** After a setting changed the policy: what moved, as notifications. */
  private updateRemote(wasAvailable: boolean) {
    const lines: string[] = [];
    if (!this.remotePolicy()) {
      if (this.remoteTimer) clearTimeout(this.remoteTimer);
      this.remoteTimer = null;
      if (this.remoteConnected) lines.push("REMOTE_CONNECTED 0", "REMOTE_BATTERY -1");
      this.remoteConnected = false;
    }
    if (this.remoteAvailable() !== wasAvailable)
      lines.push(`REMOTE_AVAILABLE ${this.remoteAvailable() ? 1 : 0}`);
    if (lines.length) setTimeout(() => this.send(...lines), this.delayMs);
    if (this.pairing && !this.remotePolicy())
      setTimeout(() => this.finishPair("ABORTED POLICY"), this.delayMs);
  }

  /** REMOTE PAIR / LIST / SELECT / CANCEL (handleRemotePairCommand). */
  private answerPair(action: string, arg: string) {
    const reply = (m: string) => this.send(`REMOTE_PAIR ${m}`);
    switch (action) {
      case "LIST":
        if (!this.pairing) return reply("NOT_ACTIVE");
        return this.send(
          `REMOTE_CANDIDATES ${this.pairCandidates.length}`,
          ...this.pairCandidates.map((_, i) => this.foundLine(i)),
          "REMOTE_LIST_END",
        );
      case "CANCEL":
        return this.pairing ? this.finishPair("CANCELLED") : reply("NOT_ACTIVE");
      case "SELECT": {
        if (this.pairing !== "scan" && this.pairing !== "select")
          return reply(this.pairExpired ? "ERROR DISCOVERY_EXPIRED" : "ERROR NOT_ACTIVE_OR_BUSY");
        const n = Number(arg);
        const candidate = this.pairCandidates[n - 1];
        if (!/^\d+$/.test(arg) || !candidate) return reply("ERROR INVALID_ID");
        for (const t of this.pairTimers) clearTimeout(t);
        this.pairTimers = [];
        this.pairing = "connecting";
        reply("CONNECTING");
        const mac = candidate.split(" ")[0];
        this.pairTimers.push(
          setTimeout(() => {
            this.pairing = "confirm";
            reply("PRESS_BUTTON 30s");
            this.pairTimers.push(
              setTimeout(() => {
                this.remotePaired = { mac };
                this.remoteConnected = true;
                this.finishPair("COMPLETE");
                this.scheduleSleep();
              }, SimulatedLoggerTransport.CONFIRM_AFTER_MS),
              setTimeout(() => this.finishPair("CONFIRMATION_EXPIRED"), this.pairMs.CONFIRMING),
            );
          }, SimulatedLoggerTransport.LINK_MS),
        );
        return;
      }
      case "PAIR": {
        if (this.pairing || !this.remotePolicy()) return reply("ERROR BUSY_OR_DISABLED");
        // The current link is let go for the scan; the saved remote stays
        // saved unless another is confirmed.
        if (this.remoteTimer) clearTimeout(this.remoteTimer);
        if (this.remoteConnected) this.send("REMOTE_CONNECTED 0", "REMOTE_BATTERY -1");
        this.remoteConnected = false;
        this.pairing = "scan";
        this.pairCandidates = [];
        this.pairExpired = false;
        this.pairResult = "IN_PROGRESS";
        reply("DISCOVERY 120s");
        SimulatedLoggerTransport.IN_RANGE.forEach((c, i) =>
          this.pairTimers.push(
            setTimeout(() => {
              this.pairCandidates.push(c);
              this.send(this.foundLine(this.pairCandidates.length - 1));
            }, 1200 + i * 1400),
          ),
        );
        this.pairTimers.push(
          setTimeout(() => {
            if (!this.pairCandidates.length) return this.finishPair("DISCOVERY_EXPIRED");
            this.pairing = "select";
            reply("SELECTION 60s");
            this.pairTimers.push(
              setTimeout(() => this.finishPair("SELECTION_EXPIRED"), this.pairMs.SELECTING),
            );
          }, this.pairMs.PAIRING),
        );
        return;
      }
    }
  }

  /** REMOTE <action> over GATT (handleRemoteGatt, firmware V21.4.0). */
  private answerRemote(action: string, arg: string) {
    if (action === "STATUS") return this.send(...this.remoteStatusLines());
    if (["PAIR", "LIST", "SELECT", "CANCEL"].includes(action))
      return this.answerPair(action, arg);
    if (this.pairing) return this.send("ERROR REMOTE_PAIR_BUSY");
    switch (action) {
      case "ON":
      case "OFF": {
        const was = this.remoteAvailable();
        this.settings.REMOTE_ENABLE = action === "ON" ? "1" : "0";
        this.updateRemote(was);
        return this.send(...this.remoteStatusLines());
      }
      case "UNPAIR": {
        const was = this.remoteAvailable();
        if (this.remoteTimer) clearTimeout(this.remoteTimer);
        this.remotePaired = null;
        this.remoteConnected = false;
        this.send("REMOTE_UNPAIRED", ...this.remoteStatusLines());
        if (was) this.send("REMOTE_AVAILABLE 0");
        return;
      }
      case "RECONNECT":
        if (!this.remoteAvailable()) return this.send("ERROR REMOTE_DISABLED_OR_UNPAIRED");
        return this.send("REMOTE_RECONNECT_DEFERRED APP_OFF");
      default:
        return this.send("ERROR UNKNOWN_REMOTE_COMMAND");
    }
  }

  /** `pairMs`: the pairing's windows, shorter in tests. */
  constructor(
    private readonly delayMs = 250,
    private readonly pairMs: Record<keyof typeof REMOTE_PAIR_WINDOWS_MS, number> = REMOTE_PAIR_WINDOWS_MS,
  ) {}

  connect() {
    return new Promise<{ name: string }>((resolve) =>
      setTimeout(() => resolve({ name: "BIKIT-SIMULATED" }), this.delayMs),
    );
  }

  disconnect() {
    this.stopSag();
    if (this.remoteTimer) clearTimeout(this.remoteTimer);
    for (const t of this.pairTimers) clearTimeout(t);
    for (const d of [...this.disconnects]) d();
  }

  private stopSag() {
    if (this.sagTimer) clearInterval(this.sagTimer);
    this.sagTimer = null;
  }

  /**
   * A rider getting on: both ends compress over ~1.5 s, sway for a couple
   * of seconds more and settle at 45.4 mm (fork) and 21.2 mm (shock), the
   * contract's example, with a tenth or two of jitter — so the panel's
   * "steady" wait can be seen to work. An end set to infrared jumps by
   * millimetres, with spikes and a dropped reading now and then: made-up
   * noise, not measured on the sensor.
   */
  private startSag() {
    this.stopSag();
    const startedAt = Date.now();
    const tenths = (mm: number) => String(Math.round(mm * 10));
    const at = (target: number, s: number, type: string) => {
      const ramp = Math.min(1, s / 1.5);
      const sway = s < 4 ? Math.sin(s * 5) * 3 * Math.max(0, 1 - s / 4) : 0;
      const mm = target * ramp + sway + (Math.random() - 0.5) * 0.3;
      if (type !== "1") return tenths(mm);
      if (Math.random() < 0.02) return "NA";
      const spike = Math.random() < 0.05 ? (Math.random() - 0.5) * 20 : 0;
      const noise = (Math.random() + Math.random() + Math.random() - 1.5) * 3;
      return tenths(Math.max(0, mm + noise + spike));
    };
    this.sagTimer = setInterval(() => {
      const s = (Date.now() - startedAt) / 1000;
      const { LINEAR_TYPE, SHOCK_TYPE } = this.settings;
      this.send(`SAG ${at(45.4, s, LINEAR_TYPE)} ${at(21.2, s, SHOCK_TYPE)}`);
    }, 50);
  }

  subscribeStatus(handler: (m: string) => void) {
    this.status.add(handler);
    return () => this.status.delete(handler);
  }

  subscribeData(handler: (p: Uint8Array) => void) {
    this.data.add(handler);
    return () => this.data.delete(handler);
  }

  subscribeDisconnect(handler: () => void) {
    this.disconnects.add(handler);
    return () => this.disconnects.delete(handler);
  }

  writeControl(command: string): Promise<void> {
    setTimeout(() => this.answer(command.trim()), this.delayMs);
    return Promise.resolve();
  }

  private send(...lines: string[]) {
    for (const line of lines) for (const h of [...this.status]) h(line);
  }

  private answer(command: string) {
    const [head = "", key = "", value = ""] = command.split(/\s+/);
    // While pairing, the firmware takes only these (V21.4.0).
    if (this.pairing && !["REMOTE", "INFO", "CONFIG", "GPS_STATUS"].includes(head.toUpperCase()))
      return this.send("ERROR REMOTE_PAIR_BUSY");
    switch (head.toUpperCase()) {
      case "PING":
        return this.send("PONG");
      case "AUTH":
        return this.send("ERROR UNKNOWN_COMMAND");
      case "INFO":
        // The remote's state, unasked, once the link is up.
        setTimeout(
          () =>
            this.send(
              `REMOTE_AVAILABLE ${this.remoteAvailable() ? 1 : 0}`,
              `REMOTE_CONNECTED ${this.remoteConnected ? 1 : 0}`,
              `REMOTE_BATTERY ${this.remoteConnected ? 99 : -1}`,
            ),
          this.delayMs,
        );
        return this.send(
          "INFO 1 18.9.000-sim 0123456789ABCDEF",
          "INFO_BAT 96 4113",
          "INFO_GPS NO_FIX 0 9999 NONE 1100",
          "INFO_SD OK",
          "INFO_IMU OK",
          "INFO_CAL VALID 3",
          "INFO_END",
        );
      case "GPS_STATUS": {
        // A receiver warming up: no fix for the first 6 s, then 3D with a
        // few satellites, so every state the panel draws can be seen.
        const s = (Date.now() - this.bornAt) / 1000;
        if (s < 3) return this.send("GPS_STATUS NA NA NA NA NA NO_DATA");
        if (s < 6) return this.send("GPS_STATUS 0 5 0 NA 900 NO_FIX");
        if (s < 9) return this.send("GPS_STATUS 3 9 3 41000 800 LOW_SATS");
        return this.send("GPS_STATUS 3 12 9 4200 600 READY");
      }
      case "SAG":
        if (key.toUpperCase() === "START") {
          this.send("SAG_OK 20");
          this.startSag();
          return;
        }
        if (key.toUpperCase() === "STOP") {
          this.stopSag();
          return this.send("SAG_STOPPED");
        }
        return this.send("ERROR UNKNOWN_COMMAND");
      case "SESSIONS":
        return this.send("LIST_BEGIN 0", "LIST_END");
      case "FILES":
      case "FILES_ALL": {
        const all = head.toUpperCase() === "FILES_ALL";
        return this.send(
          "FILES_BEGIN",
          ...Object.entries(this.files)
            .filter(([, f]) => f.id <= 10002 || f.id > 10006 === all)
            .map(([k, f]) => `FILE ${k} ${f.id} ${f.bytes.length} ${f.name}`),
          "CAL_SOURCE FIELD 1",
          "FILES_END",
        );
      }
      case "GET": {
        const k = key.toUpperCase();
        if (/^\d+$/.test(k)) return this.send("ERROR SESSION_NOT_FOUND");
        const file = this.files[k];
        if (!file) return this.send("ERROR FILE_NOT_FOUND");
        if (this.transfer) return this.send("ERROR TRANSFER_ACTIVE");
        if (!file.bytes.length)
          return this.send(
            `TRANSFER_BEGIN ${file.id} 0 ${SimulatedLoggerTransport.PAYLOAD} ${SimulatedLoggerTransport.WINDOW}`,
            `FILE_CRC ${file.id} 00000000`,
            `TRANSFER_END ${file.id} 0`,
          );
        this.transfer = { id: file.id, bytes: file.bytes, windowEnd: 0 };
        this.send(
          `TRANSFER_BEGIN ${file.id} ${file.bytes.length} ${SimulatedLoggerTransport.PAYLOAD} ${SimulatedLoggerTransport.WINDOW}`,
        );
        return this.sendWindow(0);
      }
      case "ACK": {
        const t = this.transfer;
        if (!t) return this.send("ERROR NO_TRANSFER");
        if (Number(key) !== t.windowEnd) return;
        if (t.windowEnd < t.bytes.length) return this.sendWindow(t.windowEnd);
        this.transfer = null;
        return this.send(
          `FILE_CRC ${t.id} ${crc32(t.bytes).toString(16).toUpperCase().padStart(8, "0")}`,
          `TRANSFER_END ${t.id} ${t.bytes.length}`,
        );
      }
      case "CANCEL": {
        const t = this.transfer;
        this.transfer = null;
        return this.send(t ? `TRANSFER_CANCELLED ${t.id} 0` : "CANCELLED NONE");
      }
      case "REMOTE":
        return this.answerRemote(key.toUpperCase(), value);
      case "CONFIG":
        return this.send(
          ...Object.entries(this.settings).map(([k, v]) => `CONFIG ${k} ${v}`),
          `CONFIG REMOTE_AVAILABLE ${this.remoteAvailable() ? "1" : "0"}`,
          "CONFIG_END",
        );
      case "SET": {
        const k = key.toUpperCase();
        const v = value.toUpperCase();
        const valid =
          ((k === "AUTO_STOP" ||
            k === "AUTO_SLEEP" ||
            k === "GPS_FIX_PROTECTION" ||
            k === "LINEAR_ENABLED" ||
            k === "SHOCK_ENABLED" ||
            k === "LINEAR_TYPE" ||
            k === "SHOCK_TYPE" ||
            k === "REMOTE_ENABLE" ||
            k === "CAL_BENCH") &&
            (v === "0" || v === "1")) ||
          (k === "SLEEP_MIN" && ["5", "10", "15"].includes(v)) ||
          (k === "VEHICLE" && (v === "BICYCLE" || v === "MOTORCYCLE"));
        if (!valid) return this.send("ERROR INVALID_SETTING");
        const wasAvailable = this.remoteAvailable();
        this.settings[k] = v;
        this.send(`SET_OK ${k} ${v}`);
        if (this.remoteAvailable() !== wasAvailable) this.updateRemote(wasAvailable);
        return;
      }
      default:
        return this.send("ERROR UNKNOWN_COMMAND");
    }
  }
}

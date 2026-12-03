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
  };

  private readonly bornAt = Date.now();
  /** The live SAG's 20 Hz stream (firmware V19.0.038), while it is on. */
  private sagTimer: ReturnType<typeof setInterval> | null = null;
  /** The Bluetooth remote (2026-11-26): an "AB Shutter3" that pairs a
   * moment after the remote becomes available, and drops when it stops
   * being so — sent as the firmware's notifications. */
  private remoteConnected = false;
  private remoteTimer: ReturnType<typeof setTimeout> | null = null;
  /** The pairing commands (2026-12-03): the saved remote (one to start
   * with, as on the bench), and the scan REMOTE PAIR runs. Two remotes are
   * "in range": the saved one and another, found a moment apart. */
  private remotePaired: { name: string; mac: string } | null = {
    name: "AB Shutter3",
    mac: "2A:07:98:22:05:BD",
  };
  private remotePairing = false;
  private remoteConnecting = false;
  private remoteFound: string[] = [];
  private pairTimers: ReturnType<typeof setTimeout>[] = [];
  /** The remote falls asleep after a while, as the AB Shutter3 does —
   * so "Disconnected" and Reconnect can be seen. */
  private static readonly REMOTE_SLEEP_MS = 45_000;
  private static readonly IN_RANGE = [
    "REMOTE_FOUND 1 -52 2A:07:98:22:05:BD AB Shutter3",
    "REMOTE_FOUND 2 -74 F4:12:FA:3C:08:91 BT Remote",
  ];

  private remoteAvailable() {
    const s = this.settings;
    return s.REMOTE_ENABLE === "1" && s.LINEAR_ENABLED === "0" && s.SHOCK_ENABLED === "0";
  }

  private remoteState() {
    if (this.settings.REMOTE_ENABLE !== "1") return "OFF";
    if (!this.remoteAvailable()) return "BLOCKED";
    if (this.remotePairing) return "PAIRING";
    if (this.remoteConnecting) return "CONNECTING";
    if (!this.remotePaired) return "UNPAIRED";
    return this.remoteConnected ? "CONNECTED" : "DISCONNECTED";
  }

  private remoteStatusLines() {
    const p = this.remotePaired;
    return [
      `REMOTE_AVAILABLE ${this.remoteAvailable() ? 1 : 0}`,
      `REMOTE_STATE ${this.remoteState()}`,
      `REMOTE_PAIRED ${p ? 1 : 0}`,
      `REMOTE_CONNECTED ${this.remoteConnected ? 1 : 0}`,
      `REMOTE_BATTERY ${this.remoteConnected ? 99 : -1}`,
      `REMOTE_NAME ${p?.name ?? "-"}`,
      `REMOTE_MAC ${p?.mac ?? "-"}`,
    ];
  }

  private stopPairing() {
    for (const t of this.pairTimers) clearTimeout(t);
    this.pairTimers = [];
    this.remotePairing = false;
    this.remoteFound = [];
  }

  /** The saved remote links, a moment later, and later falls asleep. */
  private scheduleConnect(ms = 1500) {
    if (this.remoteTimer) clearTimeout(this.remoteTimer);
    this.remoteTimer = setTimeout(() => {
      this.remoteConnecting = false;
      if (!this.remotePaired || !this.remoteAvailable()) return;
      this.remoteConnected = true;
      this.send("REMOTE_CONNECTED 1", "REMOTE_BATTERY 99", "REMOTE_STATE CONNECTED");
      this.remoteTimer = setTimeout(() => {
        this.remoteConnected = false;
        this.send("REMOTE_CONNECTED 0", "REMOTE_BATTERY -1", "REMOTE_STATE DISCONNECTED");
      }, SimulatedLoggerTransport.REMOTE_SLEEP_MS);
    }, ms);
  }

  /** After a change: notify what moved, as the firmware does. */
  private updateRemote(wasAvailable: boolean) {
    const available = this.remoteAvailable();
    if (this.remoteTimer) clearTimeout(this.remoteTimer);
    this.remoteTimer = null;
    if (!available) {
      const lines: string[] = [];
      if (wasAvailable) lines.push("REMOTE_AVAILABLE 0");
      if (this.remoteConnected || wasAvailable)
        lines.push("REMOTE_CONNECTED 0", "REMOTE_BATTERY -1");
      this.remoteConnected = false;
      this.remoteConnecting = false;
      this.stopPairing();
      if (wasAvailable) lines.push(`REMOTE_STATE ${this.remoteState()}`);
      if (lines.length) setTimeout(() => this.send(...lines), this.delayMs);
      return;
    }
    if (!wasAvailable)
      setTimeout(
        () => this.send("REMOTE_AVAILABLE 1", `REMOTE_STATE ${this.remoteState()}`),
        this.delayMs,
      );
    if (!this.remoteConnected && this.remotePaired) this.scheduleConnect();
  }

  /** REMOTE <action> (2026-12-03): REMOTE_OK, then the notifications. */
  private answerRemote(action: string, arg: string) {
    const ok = (word: string, ...after: string[]) =>
      this.send(word === "SELECT" ? `REMOTE_OK SELECT ${arg}` : `REMOTE_OK ${word}`, ...after);
    switch (action) {
      case "STATUS":
        return this.send(...this.remoteStatusLines(), "REMOTE_END");
      case "LIST":
        return this.send(...this.remoteFound, "REMOTE_LIST_END");
      case "ON":
      case "OFF": {
        const was = this.remoteAvailable();
        this.settings.REMOTE_ENABLE = action === "ON" ? "1" : "0";
        ok(action);
        if (this.remoteAvailable() !== was) this.updateRemote(was);
        return;
      }
    }
    if (this.settings.REMOTE_ENABLE !== "1") return this.send("ERROR REMOTE_OFF");
    if (!this.remoteAvailable()) return this.send("ERROR REMOTE_BLOCKED");
    switch (action) {
      case "PAIR": {
        // The saved remote stays until another is selected (Replace).
        this.stopPairing();
        if (this.remoteTimer) clearTimeout(this.remoteTimer);
        if (this.remoteConnected)
          this.send("REMOTE_CONNECTED 0", "REMOTE_BATTERY -1");
        this.remoteConnected = false;
        this.remoteConnecting = false;
        this.remotePairing = true;
        ok("PAIR", "REMOTE_STATE PAIRING");
        SimulatedLoggerTransport.IN_RANGE.forEach((line, i) =>
          this.pairTimers.push(
            setTimeout(() => {
              this.remoteFound.push(line);
              this.send(line);
            }, 1200 + i * 1400),
          ),
        );
        return;
      }
      case "CANCEL":
        if (!this.remotePairing) return this.send("ERROR REMOTE_NOT_PAIRING");
        this.stopPairing();
        ok("CANCEL", `REMOTE_STATE ${this.remoteState()}`);
        if (this.remotePaired) this.scheduleConnect();
        return;
      case "SELECT": {
        const line = this.remoteFound.find((l) => l.split(/\s+/)[1] === arg);
        if (!this.remotePairing) return this.send("ERROR REMOTE_NOT_PAIRING");
        if (!line) return this.send("ERROR REMOTE_NOT_FOUND");
        const [, , , mac = "", ...name] = line.split(/\s+/);
        this.stopPairing();
        this.remotePaired = { name: name.join(" ") || "-", mac };
        this.remoteConnecting = true;
        ok("SELECT", "REMOTE_STATE CONNECTING");
        setTimeout(
          () =>
            this.send(
              "REMOTE_PAIRED 1",
              `REMOTE_NAME ${this.remotePaired?.name ?? "-"}`,
              `REMOTE_MAC ${mac}`,
            ),
          this.delayMs,
        );
        this.scheduleConnect(1800);
        return;
      }
      case "UNPAIR":
        if (!this.remotePaired) return this.send("ERROR REMOTE_NOT_PAIRED");
        if (this.remoteTimer) clearTimeout(this.remoteTimer);
        this.stopPairing();
        this.remotePaired = null;
        this.remoteConnected = false;
        this.remoteConnecting = false;
        return ok(
          "UNPAIR",
          "REMOTE_CONNECTED 0",
          "REMOTE_BATTERY -1",
          "REMOTE_PAIRED 0",
          "REMOTE_NAME -",
          "REMOTE_MAC -",
          "REMOTE_STATE UNPAIRED",
        );
      case "RECONNECT":
        if (!this.remotePaired) return this.send("ERROR REMOTE_NOT_PAIRED");
        if (this.remoteConnected) return ok("RECONNECT");
        this.remoteConnecting = true;
        ok("RECONNECT", "REMOTE_STATE CONNECTING");
        this.scheduleConnect(1800);
        return;
      default:
        return this.send("ERROR UNKNOWN_COMMAND");
    }
  }

  constructor(private readonly delayMs = 250) {}

  connect() {
    return new Promise<{ name: string }>((resolve) =>
      setTimeout(() => resolve({ name: "BIKIT-SIMULATED" }), this.delayMs),
    );
  }

  disconnect() {
    this.stopSag();
    if (this.remoteTimer) clearTimeout(this.remoteTimer);
    this.stopPairing();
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
   * "steady" wait can be seen to work.
   */
  private startSag() {
    this.stopSag();
    const startedAt = Date.now();
    const at = (target: number, s: number) => {
      const ramp = Math.min(1, s / 1.5);
      const sway = s < 4 ? Math.sin(s * 5) * 3 * Math.max(0, 1 - s / 4) : 0;
      return target * ramp + sway + (Math.random() - 0.5) * 0.3;
    };
    this.sagTimer = setInterval(() => {
      const s = (Date.now() - startedAt) / 1000;
      const tenths = (mm: number) => String(Math.round(mm * 10));
      this.send(`SAG ${tenths(at(45.4, s))} ${tenths(at(21.2, s))}`);
    }, 50);
  }

  subscribeStatus(handler: (m: string) => void) {
    this.status.add(handler);
    return () => this.status.delete(handler);
  }

  subscribeData() {
    return () => {};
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
    switch (head.toUpperCase()) {
      case "PING":
        return this.send("PONG");
      case "AUTH":
        return this.send("ERROR UNKNOWN_COMMAND");
      case "INFO":
        // The remote's state, unasked, once the link is up.
        this.updateRemote(this.remoteAvailable());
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
      case "REMOTE":
        return this.answerRemote(key.toUpperCase(), value);
      case "CONFIG":
      {
        const s = this.settings;
        const available =
          s.REMOTE_ENABLE === "1" && s.LINEAR_ENABLED === "0" && s.SHOCK_ENABLED === "0";
        return this.send(
          ...Object.entries(s).map(([k, v]) => `CONFIG ${k} ${v}`),
          `CONFIG REMOTE_AVAILABLE ${available ? "1" : "0"}`,
          "CONFIG_END",
        );
      }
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
            k === "REMOTE_ENABLE") &&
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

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
  };

  private readonly bornAt = Date.now();
  /** The live SAG's 20 Hz stream (firmware V19.0.038), while it is on. */
  private sagTimer: ReturnType<typeof setInterval> | null = null;
  /** The Bluetooth remote (2026-11-26): an "AB Shutter3" that pairs a
   * moment after the remote becomes available, and drops when it stops
   * being so — sent as the firmware's notifications. */
  private remoteConnected = false;
  private remoteTimer: ReturnType<typeof setTimeout> | null = null;
  /** The remote commands (firmware V21.2.4, 2026-12-03): the saved
   * remote — one to start with, as on the bench. The firmware does not
   * read the remote's name: it says "HID remote" for any. */
  private remotePaired: { mac: string } | null = { mac: "2A:07:98:22:05:BD" };
  private remoteConnecting = false;
  /** REMOTE PAIR, as firmware V21.3.3 runs it: a 120 s scan whose finds
   * are only told by REMOTE LIST (two remotes "in range", a moment apart)
   * and can be selected at once; if none is, 60 s more to choose from the
   * fixed list. REMOTE SELECT links to one and waits 30 s for its button,
   * here pressed for the rider 4 s later. */
  private pairing: "scan" | "select" | "confirm" | null = null;
  private pairCandidates: string[] = [];
  private pairTimers: ReturnType<typeof setTimeout>[] = [];
  private static readonly IN_RANGE = [
    "2A:07:98:22:05:BD -52 AB Shutter3",
    "F4:12:FA:3C:08:91 -74 UNKNOWN",
  ];
  private static readonly CONFIRM_AFTER_MS = 4_000;
  /** The remote falls asleep after a while, as the AB Shutter3 does —
   * so "Disconnected" and Reconnect can be seen. */
  private static readonly REMOTE_SLEEP_MS = 45_000;

  private remoteAvailable() {
    const s = this.settings;
    return s.REMOTE_ENABLE === "1" && s.LINEAR_ENABLED === "0" && s.SHOCK_ENABLED === "0";
  }

  private remoteState() {
    if (this.settings.REMOTE_ENABLE !== "1") return "OFF";
    if (!this.remoteAvailable()) return "BLOCKED";
    if (this.pairing === "scan") return "PAIRING";
    if (this.pairing === "select") return "SELECTING";
    if (this.pairing === "confirm") return "CONFIRMING";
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
      `REMOTE_NAME ${p ? "HID remote" : "NONE"}`,
      `REMOTE_MAC ${p?.mac ?? "NONE"}`,
    ];
  }

  /** The firmware's finishRemotePair: the scan stops, the reason is told,
   * and a saved remote is looked for again. */
  private finishPair(reason: string, ...before: string[]) {
    for (const t of this.pairTimers) clearTimeout(t);
    this.pairTimers = [];
    this.pairing = null;
    this.send(...before, `REMOTE_PAIR_END ${reason}`, `REMOTE_STATE ${this.remoteState()}`);
    if (reason !== "COMPLETE" && this.remotePaired && this.remoteAvailable())
      this.scheduleConnect();
  }

  /** The saved remote links, a moment later, and later falls asleep. */
  private scheduleConnect(ms = 1500) {
    if (this.remoteTimer) clearTimeout(this.remoteTimer);
    this.remoteTimer = setTimeout(() => {
      this.remoteConnecting = false;
      if (!this.remotePaired || !this.remoteAvailable() || this.pairing) return;
      this.remoteConnected = true;
      this.send("REMOTE_CONNECTED 1", "REMOTE_BATTERY 99", "REMOTE_STATE CONNECTED");
      this.scheduleSleep();
    }, ms);
  }

  private scheduleSleep() {
    if (this.remoteTimer) clearTimeout(this.remoteTimer);
    this.remoteTimer = setTimeout(() => {
      this.remoteConnected = false;
      this.send("REMOTE_CONNECTED 0", "REMOTE_BATTERY -1", "REMOTE_STATE DISCONNECTED");
    }, SimulatedLoggerTransport.REMOTE_SLEEP_MS);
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
      if (this.pairing) {
        for (const t of this.pairTimers) clearTimeout(t);
        this.pairTimers = [];
        this.pairing = null;
        // With a space, as the firmware words it.
        lines.push("REMOTE_PAIR_END ABORTED POLICY");
      }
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

  /** REMOTE <action> (firmware V21.3.3, 2026-12-03): REMOTE_OK, then the
   * notifications. While a pairing runs, only STATUS, LIST, SELECT and
   * CANCEL are taken (the firmware's "[REMOTE PAIR] BUSY"). */
  private answerRemote(action: string, arg: string) {
    const ok = (word: string, ...after: string[]) =>
      this.send(word === "SELECT" ? `REMOTE_OK SELECT ${arg}` : `REMOTE_OK ${word}`, ...after);
    if (this.pairing && !["STATUS", "LIST", "SELECT", "CANCEL"].includes(action))
      return this.send("ERROR PAIR_BUSY");
    switch (action) {
      case "STATUS":
        return this.send(...this.remoteStatusLines(), "REMOTE_END");
      case "LIST":
        return this.send(
          ...this.pairCandidates.map((c, i) => {
            const [mac, rssi, ...name] = c.split(" ");
            return `REMOTE_FOUND ${i + 1} ${rssi} ${mac} ${name.join(" ")}`;
          }),
          "REMOTE_LIST_END",
        );
      case "ON":
      case "OFF": {
        const was = this.remoteAvailable();
        this.settings.REMOTE_ENABLE = action === "ON" ? "1" : "0";
        ok(action);
        if (this.remoteAvailable() !== was) this.updateRemote(was);
        return;
      }
      case "PAIR": {
        if (this.settings.REMOTE_ENABLE !== "1") return this.send("ERROR REMOTE_OFF");
        if (!this.remoteAvailable()) return this.send("ERROR REMOTE_BLOCKED");
        // The saved remote is let go for the scan, and kept saved unless
        // another is confirmed.
        if (this.remoteTimer) clearTimeout(this.remoteTimer);
        const drop = this.remoteConnected ? ["REMOTE_CONNECTED 0", "REMOTE_BATTERY -1"] : [];
        this.remoteConnected = false;
        this.remoteConnecting = false;
        this.pairing = "scan";
        this.pairCandidates = [];
        ok("PAIR", ...drop, "REMOTE_STATE PAIRING");
        SimulatedLoggerTransport.IN_RANGE.forEach((c, i) =>
          this.pairTimers.push(
            setTimeout(() => this.pairCandidates.push(c), 1200 + i * 1400),
          ),
        );
        // The scan ends: nothing found, or the list is fixed for choosing.
        this.pairTimers.push(
          setTimeout(() => {
            if (!this.pairCandidates.length) return this.finishPair("DISCOVERY_EXPIRED");
            this.pairing = "select";
            this.send("REMOTE_STATE SELECTING");
            this.pairTimers.push(
              setTimeout(() => this.finishPair("SELECTION_EXPIRED"), this.pairMs.SELECTING),
            );
          }, this.pairMs.PAIRING),
        );
        return;
      }
      case "CANCEL":
        if (!this.pairing) return this.send("ERROR NOT_ACTIVE");
        this.send("REMOTE_OK CANCEL");
        return this.finishPair("CANCELLED");
      case "SELECT": {
        const n = Number(arg);
        const candidate = this.pairCandidates[n - 1];
        if (this.pairing !== "scan" && this.pairing !== "select")
          return this.send("ERROR NOT_ACTIVE_OR_BUSY");
        if (!Number.isInteger(n) || !candidate) return this.send("ERROR INVALID_ID");
        for (const t of this.pairTimers) clearTimeout(t);
        this.pairTimers = [];
        this.pairing = "confirm";
        ok("SELECT", "REMOTE_STATE CONFIRMING");
        const mac = candidate.split(" ")[0];
        this.pairTimers.push(
          setTimeout(() => {
            this.remotePaired = { mac };
            this.remoteConnected = true;
            this.finishPair(
              "COMPLETE",
              "REMOTE_PAIRED 1",
              "REMOTE_NAME HID remote",
              `REMOTE_MAC ${mac}`,
              "REMOTE_CONNECTED 1",
              "REMOTE_BATTERY 99",
            );
            this.scheduleSleep();
          }, SimulatedLoggerTransport.CONFIRM_AFTER_MS),
          setTimeout(
            () => this.finishPair("CONFIRMATION_EXPIRED"),
            this.pairMs.CONFIRMING,
          ),
        );
        return;
      }
      case "UNPAIR":
        if (!this.remotePaired) return this.send("ERROR REMOTE_NOT_PAIRED");
        if (this.remoteTimer) clearTimeout(this.remoteTimer);
        this.remotePaired = null;
        this.remoteConnected = false;
        this.remoteConnecting = false;
        return ok(
          "UNPAIR",
          "REMOTE_CONNECTED 0",
          "REMOTE_BATTERY -1",
          "REMOTE_PAIRED 0",
          "REMOTE_NAME NONE",
          "REMOTE_MAC NONE",
          `REMOTE_STATE ${this.remoteState()}`,
        );
      case "RECONNECT":
        if (this.settings.REMOTE_ENABLE !== "1") return this.send("ERROR REMOTE_OFF");
        if (!this.remoteAvailable()) return this.send("ERROR REMOTE_BLOCKED");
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

  /** `pairMs`: the pairing's windows, shorter in tests. `remoteOverBle`:
   * false plays firmware up to V21.3.3, whose REMOTE commands are USB-only
   * (ERROR UNKNOWN_COMMAND over Bluetooth); on the page, `?simulate=v21`. */
  constructor(
    private readonly delayMs = 250,
    private readonly pairMs: Record<keyof typeof REMOTE_PAIR_WINDOWS_MS, number> = REMOTE_PAIR_WINDOWS_MS,
    private readonly remoteOverBle = typeof window === "undefined" ||
      new URLSearchParams(window.location.search).get("simulate") !== "v21",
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
        if (!this.remoteOverBle) return this.send("ERROR UNKNOWN_COMMAND");
        return this.answerRemote(key.toUpperCase(), value);
      case "CONFIG":
      {
        const s = this.settings;
        const available =
          s.REMOTE_ENABLE === "1" && s.LINEAR_ENABLED === "0" && s.SHOCK_ENABLED === "0";
        return this.send(
          ...Object.entries(s).map(([k, v]) => `CONFIG ${k} ${v}`),
          `CONFIG REMOTE_AVAILABLE ${available ? "1" : "0"}`,
          // The saved remote, as V21.2.3+ sends it in CONFIG.
          ...this.remoteStatusLines()
            .filter((l) => !/^REMOTE_(STATE|AVAILABLE) /.test(l))
            .map((l) => `CONFIG ${l}`),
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

import { describe, expect, it } from "vitest";
import {
  BikitDevice,
  BikitDeviceError,
  parseRemoteFound,
  parseRemoteLine,
  parseGpsStatus,
  parseLiveSag,
} from "./protocol";
import { SimulatedLoggerTransport } from "./simulated-transport";
import type { BikitTransport } from "./transport";

/** A logger that answers only the lines it is given, per command. */
function scripted(replies: Record<string, string[]>): BikitTransport {
  const status = new Set<(m: string) => void>();
  return {
    connect: () => Promise.resolve({ name: "BIKIT-TEST" }),
    disconnect: () => {},
    subscribeStatus: (h) => (status.add(h), () => status.delete(h)),
    subscribeData: () => () => {},
    subscribeDisconnect: () => () => {},
    writeControl: (command) => {
      const lines = replies[command.split(/\s+/)[0]] ?? ["ERROR UNKNOWN_COMMAND"];
      setTimeout(() => lines.forEach((l) => status.forEach((h) => h(l))), 0);
      return Promise.resolve();
    },
  };
}

describe("CONFIG / SET", () => {
  it("reads every setting the logger sends", async () => {
    const device = await BikitDevice.connect(new SimulatedLoggerTransport(0));
    expect(await device.readConfig()).toEqual({
      autoStop: true,
      autoSleep: true,
      sleepMinutes: 5,
      vehicle: "BICYCLE",
      gpsFixProtection: true,
      forkEnabled: true,
      shockEnabled: true,
      forkType: "LINEAR",
      shockType: "LINEAR",
      remoteEnabled: true,
      remoteAvailable: false,
      remoteConnected: null,
      remoteBattery: null,
      calBench: false,
    });
  });

  it("reads the remote's notifications", () => {
    expect(parseRemoteLine("REMOTE_CONNECTED 1")).toEqual({ connected: true });
    expect(parseRemoteLine("REMOTE_BATTERY 99")).toEqual({ battery: 99 });
    expect(parseRemoteLine("REMOTE_BATTERY -1")).toEqual({ battery: null });
    expect(parseRemoteLine("REMOTE_AVAILABLE 0")).toEqual({ available: false });
    expect(parseRemoteLine("REMOTE_CONNECTED x")).toBeNull();
    expect(parseRemoteLine("CONFIG_END")).toBeNull();
  });

  it("hears the remote become available, and stop being so", async () => {
    const device = await BikitDevice.connect(new SimulatedLoggerTransport(0));
    const heard: string[] = [];
    device.watchRemote((l) => heard.push(JSON.stringify(l)));
    await device.setConfig("LINEAR_ENABLED", "0");
    await device.setConfig("SHOCK_ENABLED", "0");
    await new Promise((r) => setTimeout(r, 10));
    expect(heard).toEqual([JSON.stringify({ available: true })]);
    heard.length = 0;
    await device.setConfig("SHOCK_ENABLED", "1");
    await new Promise((r) => setTimeout(r, 10));
    expect(heard).toEqual([JSON.stringify({ available: false })]);
  });

  it("reads the remote's pairing lines (V21.4.0)", () => {
    expect(parseRemoteLine("REMOTE_PAIRED 1")).toEqual({ paired: true });
    expect(parseRemoteLine("REMOTE_NAME HID remote")).toEqual({ name: "HID remote" });
    expect(parseRemoteLine("REMOTE_NAME NONE")).toEqual({ name: null });
    expect(parseRemoteLine("REMOTE_MAC NONE")).toEqual({ mac: null });
    expect(parseRemoteLine("REMOTE_PAIR_STATE 0")).toEqual({ state: null });
    expect(parseRemoteLine("REMOTE_PAIR_STATE 4")).toEqual({ state: "SELECTING" });
    expect(parseRemoteLine("REMOTE_PAIR_STATE 9")).toBeNull();
    expect(parseRemoteLine("REMOTE_PAIR DISCOVERY 120s")).toEqual({ state: "PAIRING" });
    expect(parseRemoteLine("REMOTE_PAIR SELECTION 60s")).toEqual({ state: "SELECTING" });
    expect(parseRemoteLine("REMOTE_PAIR CONNECTING")).toEqual({ state: "CONNECTING" });
    expect(parseRemoteLine("REMOTE_PAIR PRESS_BUTTON 30s")).toEqual({ state: "CONFIRMING" });
    expect(parseRemoteLine("REMOTE_PAIR CANCELLED BY D3")).toEqual({
      state: null,
      pairEnd: "CANCELLED_BY_D3",
    });
    expect(parseRemoteLine("REMOTE_PAIR ABORTED POLICY")?.pairEnd).toBe("ABORTED_POLICY");
    expect(parseRemoteLine("REMOTE_PAIR ERROR INVALID_ID")).toBeNull();
    expect(parseRemoteLine("REMOTE_PAIR NOT_ACTIVE")).toBeNull();
    expect(parseRemoteFound("REMOTE_FOUND 1 2A:07:98:22:05:BD -52 AB Shutter3")).toEqual({
      id: "1",
      rssi: -52,
      mac: "2A:07:98:22:05:BD",
      name: "AB Shutter3",
    });
    expect(parseRemoteFound("REMOTE_FOUND 2 F4:12:FA:3C:08:91 -74 UNKNOWN")?.name).toBeNull();
    expect(parseRemoteFound("REMOTE_FOUND 2")).toBeNull();
  });

  it("scans, hears the finds, selects and confirms a remote", async () => {
    const device = await BikitDevice.connect(new SimulatedLoggerTransport(0));
    await device.setConfig("LINEAR_ENABLED", "0");
    await device.setConfig("SHOCK_ENABLED", "0");
    const heard: string[] = [];
    const found: string[] = [];
    device.watchRemote((l) => l.pairEnd && heard.push(l.pairEnd));
    device.watchRemoteFound((f) => found.push(f.id));
    await device.remoteCommand("UNPAIR");
    expect(await device.remoteStatus()).toMatchObject({ paired: false, state: null });
    await expect(device.remoteCommand("CANCEL")).rejects.toThrow("já não está à procura");
    await device.remoteCommand("PAIR");
    expect((await device.remoteStatus())?.state).toBe("PAIRING");
    // While it scans, only the pairing's own commands are taken.
    await expect(device.remoteCommand("RECONNECT")).rejects.toThrow("a emparelhar");
    await expect(device.setConfig("AUTO_STOP", "0")).rejects.toThrow("a emparelhar");
    expect(await device.remoteList()).toEqual([]);
    await new Promise((r) => setTimeout(r, 2800));
    expect(found).toEqual(["1", "2"]);
    const list = await device.remoteList();
    expect(list.map((f) => [f.id, f.mac, f.name])).toEqual([
      ["1", "2A:07:98:22:05:BD", "AB Shutter3"],
      ["2", "F4:12:FA:3C:08:91", null],
    ]);
    await expect(device.remoteCommand({ select: "9" })).rejects.toThrow("não está na lista");
    await device.remoteCommand({ select: "2" });
    expect((await device.remoteStatus())?.state).toBe("CONNECTING");
    await new Promise((r) => setTimeout(r, 1300));
    expect((await device.remoteStatus())?.state).toBe("CONFIRMING");
    await new Promise((r) => setTimeout(r, 4200));
    expect(heard).toEqual(["COMPLETE"]);
    expect(await device.remoteStatus()).toMatchObject({
      paired: true,
      connected: true,
      name: "HID remote",
      mac: "F4:12:FA:3C:08:91",
      state: null,
    });
    device.disconnect();
  }, 15_000);

  it("fixes the list when the scan ends, and says when nothing was chosen", async () => {
    const device = await BikitDevice.connect(
      new SimulatedLoggerTransport(0, { PAIRING: 3_000, SELECTING: 600, CONFIRMING: 30_000 }),
    );
    await device.setConfig("LINEAR_ENABLED", "0");
    await device.setConfig("SHOCK_ENABLED", "0");
    const heard: string[] = [];
    device.watchRemote((l) => {
      if (l.pairEnd) heard.push(l.pairEnd);
      if (l.state === "SELECTING") heard.push("SELECTING");
    });
    await device.remoteCommand("PAIR");
    await new Promise((r) => setTimeout(r, 3_200));
    expect(heard).toEqual(["SELECTING"]);
    expect(await device.remoteList()).toHaveLength(2);
    await new Promise((r) => setTimeout(r, 700));
    expect(heard).toEqual(["SELECTING", "SELECTION_EXPIRED"]);
    await expect(device.remoteCommand({ select: "1" })).rejects.toThrow("A procura terminou");
    device.disconnect();
  }, 10_000);

  it("keeps the saved remote when a pairing is cancelled, and defers a reconnect", async () => {
    const device = await BikitDevice.connect(new SimulatedLoggerTransport(0));
    await device.setConfig("LINEAR_ENABLED", "0");
    await device.setConfig("SHOCK_ENABLED", "0");
    const heard: string[] = [];
    device.watchRemote((l) => l.pairEnd && heard.push(l.pairEnd));
    await device.remoteCommand("PAIR");
    await device.remoteCommand("CANCEL");
    expect(heard).toEqual(["CANCELLED"]);
    expect(await device.remoteStatus()).toMatchObject({
      paired: true,
      connected: false,
      mac: "2A:07:98:22:05:BD",
    });
    await device.remoteCommand("RECONNECT");
    device.disconnect();
  });

  it("refuses pairing while a suspension sensor is on, and has no status on older firmware", async () => {
    const device = await BikitDevice.connect(new SimulatedLoggerTransport(0));
    await expect(device.remoteCommand("PAIR")).rejects.toThrow("sensores de suspensão desligados");
    await expect(device.remoteCommand("RECONNECT")).rejects.toThrow("não há nenhum emparelhado");
    const older = await BikitDevice.connect(scripted({}));
    expect(await older.remoteStatus()).toBeNull();
  });

  it("reads the remote's preference apart from its availability", async () => {
    const device = await BikitDevice.connect(new SimulatedLoggerTransport(0));
    await device.setConfig("LINEAR_ENABLED", "0");
    await device.setConfig("SHOCK_ENABLED", "0");
    const read = await device.readConfig({ strict: true });
    expect(read?.remoteEnabled).toBe(true);
    expect(read?.remoteAvailable).toBe(true);
    const off = await device.setConfig("REMOTE_ENABLE", "0");
    expect(off.remoteEnabled).toBe(false);
    expect((await device.readConfig({ strict: true }))?.remoteAvailable).toBe(false);
    // Older firmware: no key, no card.
    const older = await BikitDevice.connect(
      scripted({ CONFIG: ["CONFIG AUTO_STOP 1", "CONFIG_END"] }),
    );
    expect((await older.readConfig())?.remoteEnabled).toBeNull();
  });

  it("reads each channel's sensor type, and none from older firmware", async () => {
    const device = await BikitDevice.connect(
      scripted({
        CONFIG: [
          "CONFIG LINEAR_ENABLED 1",
          "CONFIG SHOCK_ENABLED 0",
          "CONFIG LINEAR_TYPE 1",
          "CONFIG SHOCK_TYPE 0",
          "CONFIG_END",
        ],
      }),
    );
    const config = await device.readConfig();
    expect(config?.forkType).toBe("INFRARED");
    expect(config?.shockType).toBe("LINEAR");
    const older = await BikitDevice.connect(
      scripted({ CONFIG: ["CONFIG SHOCK_ENABLED 1", "CONFIG LINEAR_TYPE 7", "CONFIG_END"] }),
    );
    const read = await older.readConfig();
    expect(read?.forkType).toBeNull();
    expect(read?.shockType).toBeNull();
  });

  it("is null on a firmware without settings", async () => {
    const device = await BikitDevice.connect(scripted({}));
    expect(await device.readConfig()).toBeNull();
  });

  it("reads a V19.0.034 logger's linear sensors: the shock, and no fork key", async () => {
    const device = await BikitDevice.connect(
      scripted({
        CONFIG: [
          "CONFIG GPS_FIX_PROTECTION 1",
          "CONFIG LINEAR_DETECTION 0",
          "CONFIG SHOCK_ENABLED 1",
          "CONFIG_END",
        ],
      }),
    );
    const config = await device.readConfig();
    // LINEAR_DETECTION is a presence check, not the fork's switch: ignored.
    expect(config?.forkEnabled).toBeNull();
    expect(config?.shockEnabled).toBe(true);
  });

  it("leaves out what was not sent or is out of the contract", async () => {
    const device = await BikitDevice.connect(
      scripted({
        CONFIG: ["CONFIG AUTO_STOP 0", "CONFIG SLEEP_MIN 7", "CONFIG LED 1", "CONFIG_END"],
      }),
    );
    expect(await device.readConfig()).toEqual({
      autoStop: false,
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
    });
  });

  it("reads, stores and keeps the bench-test flag, and none on older firmware", async () => {
    const device = await BikitDevice.connect(new SimulatedLoggerTransport(0));
    expect((await device.readConfig())?.calBench).toBe(false);
    expect((await device.setConfig("CAL_BENCH", "1")).calBench).toBe(true);
    expect((await device.readConfig())?.calBench).toBe(true);
    const full = await BikitDevice.connect(scripted({ SET: ["ERROR STORAGE_FAILED"] }));
    await expect(full.setConfig("CAL_BENCH", "1")).rejects.toThrow("guardar a definição");
    const older = await BikitDevice.connect(
      scripted({ CONFIG: ["CONFIG AUTO_STOP 1", "CONFIG_END"] }),
    );
    expect((await older.readConfig())?.calBench).toBeNull();
  });

  it("stores a value and reads it back", async () => {
    const device = await BikitDevice.connect(new SimulatedLoggerTransport(0));
    const stored = await device.setConfig("SLEEP_MIN", "15");
    expect(stored.sleepMinutes).toBe(15);
    expect((await device.readConfig())?.sleepMinutes).toBe(15);
    expect((await device.setConfig("VEHICLE", "MOTORCYCLE")).vehicle).toBe("MOTORCYCLE");
    // The linear sensors, each on or off on its own.
    expect((await device.setConfig("LINEAR_ENABLED", "0")).forkEnabled).toBe(false);
    expect((await device.setConfig("SHOCK_ENABLED", "0")).shockEnabled).toBe(false);
    const read = await device.readConfig();
    expect(read?.forkEnabled).toBe(false);
    expect(read?.shockEnabled).toBe(false);
    // Each channel's type on its own, kept while the channel is off.
    expect((await device.setConfig("LINEAR_TYPE", "1")).forkType).toBe("INFRARED");
    expect((await device.setConfig("SHOCK_TYPE", "1")).shockType).toBe("INFRARED");
    const typed = await device.readConfig();
    expect(typed?.forkType).toBe("INFRARED");
    expect(typed?.forkEnabled).toBe(false);
    expect(typed?.shockType).toBe("INFRARED");
    expect((await device.setConfig("GPS_FIX_PROTECTION", "0")).gpsFixProtection).toBe(false);
    expect((await device.readConfig())?.gpsFixProtection).toBe(false);
  });

  it("rejects with the device's own refusal", async () => {
    const device = await BikitDevice.connect(new SimulatedLoggerTransport(0));
    await expect(device.setConfig("SLEEP_MIN", "7")).rejects.toBeInstanceOf(BikitDeviceError);
    const busy = await BikitDevice.connect(scripted({ SET: ["BUSY RECORDING"] }));
    await expect(busy.setConfig("AUTO_STOP", "0")).rejects.toMatchObject({
      raw: "BUSY RECORDING",
    });
  });
});

describe("GPS_STATUS", () => {
  it("reads every field, NA as null", () => {
    expect(parseGpsStatus("GPS_STATUS 3 12 4 28000 1000 READY")).toEqual({
      fixType: 3,
      visible: 12,
      used: 4,
      hAccMm: 28000,
      ageMs: 1000,
      state: "READY",
    });
    expect(parseGpsStatus("GPS_STATUS NA 7 NA NA NA NO_PVT")).toEqual({
      fixType: null,
      visible: 7,
      used: null,
      hAccMm: null,
      ageMs: null,
      state: "NO_PVT",
    });
    expect(parseGpsStatus("INFO_GPS FIX 9 90 GOOD 100")).toBeNull();
  });

  it("asks the logger, and is null on a firmware without it", async () => {
    const device = await BikitDevice.connect(
      scripted({ GPS_STATUS: ["GPS_STATUS 2 8 5 12000 400 READY"] }),
    );
    expect((await device.gpsStatus())?.fixType).toBe(2);
    const old = await BikitDevice.connect(scripted({}));
    expect(await old.gpsStatus()).toBeNull();
  });
});

describe("live SAG", () => {
  it("reads a SAG line in tenths of a mm, NA per channel", () => {
    expect(parseLiveSag("SAG 454 212")).toEqual({ forkMm: 45.4, shockMm: 21.2 });
    expect(parseLiveSag("SAG 454 NA")).toEqual({ forkMm: 45.4, shockMm: null });
    expect(parseLiveSag("SAG -12 NA")).toEqual({ forkMm: -1.2, shockMm: null });
    expect(parseLiveSag("SAG_OK 20")).toBeNull();
    expect(parseLiveSag("SAG 4.5 1")).toBeNull();
    expect(parseLiveSag("SAG 454")).toBeNull();
  });

  it("starts, streams readings and stops", async () => {
    const device = await BikitDevice.connect(new SimulatedLoggerTransport(0));
    const readings: { forkMm: number | null; shockMm: number | null }[] = [];
    const live = await device.startLiveSag(
      (r) => readings.push(r),
      () => {},
    );
    expect(live.rateHz).toBe(20);
    await new Promise((r) => setTimeout(r, 180));
    await live.stop();
    const count = readings.length;
    expect(count).toBeGreaterThanOrEqual(2);
    await new Promise((r) => setTimeout(r, 120));
    // Nothing after STOP.
    expect(readings.length).toBe(count);
    device.disconnect();
  });

  it("refuses with the logger's reason when the suspension is not calibrated", async () => {
    const device = await BikitDevice.connect(scripted({ SAG: ["SAG_NO_CAL"] }));
    await expect(device.startLiveSag(() => {}, () => {})).rejects.toMatchObject({
      raw: "SAG_NO_CAL",
    });
  });

  it("tells when the logger ends it on its own", async () => {
    const device = await BikitDevice.connect(
      scripted({ SAG: ["SAG_OK 20", "SAG 400 200", "SAG_BUSY"] }),
    );
    const readings: unknown[] = [];
    let ended: string | null = null;
    await device.startLiveSag(
      (r) => readings.push(r),
      (reason) => (ended = reason),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(readings).toHaveLength(1);
    expect(ended).toMatch(/a gravar, a calibrar ou a transferir/);
  });
});

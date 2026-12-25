"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Bluetooth,
  Check,
  ChevronDown,
  Download,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible } from "@/components/collapsible";
import { LoggerDeviceCard } from "@/components/logger-device-card";
import { BIKE_ICON_FALLBACK, MotorbikeIcon } from "@/components/bike-type-icon";
import {
  AutoStopIcon,
  GpsFixIcon,
  MotionSleepIcon,
  SleepModeIcon,
  SleepTimerIcon,
  SuspensionIcon,
  TimedSleepIcon,
  LinearSensorIcon,
  InfraredSensorIcon,
} from "@/components/menu-icons";
import { useProDict } from "@/components/pro-locale";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DARK_CARD_HAIRLINE } from "@/lib/card-styles";
import { cn } from "@/lib/utils";
import {
  SENSOR_TYPE_VALUE,
  SLEEP_MINUTES,
  type BikitConfigKey,
  type BikitDeviceConfig,
  type BikitDeviceInfo,
  type BikitFileEntry,
  type BikitFileKey,
  type BikitGpsStatus,
  type BikitRemoteAction,
  type BikitRemoteFound,
  type BikitRemoteLive,
  type BikitSensorType,
  type BikitVehicleType,
  REMOTE_PAIR_WINDOWS_MS,
} from "@/lib/bikit-ble/protocol";
import { BikitPinForm, useBikitLink } from "@/components/use-bikit-link";
import { useAdminUi } from "@/components/admin-ui";
import {
  batchZipFiles,
  downloadAll,
  type FileBatch,
} from "@/lib/bikit-ble/download-all";
import { saveBytes } from "@/lib/save-bytes";
import { zipStored } from "@/lib/zip";
import { throttleBleProgress } from "@/lib/bikit-ble/progress";

/**
 * The Logger area (2026-11-08): connect to the logger, see it in the header
 * — the same card as the import dialog's device tab — and change how it
 * records, under Settings. The connection is the page's, so whatever joins
 * them here will share it.
 *
 * The connection lives and dies with this page. A held link is a held
 * radio, and the logger cannot record while a client is attached, so
 * leaving the page lets go of it. The import dialog keeps its own link for
 * now; moving it onto this one is the next step, not this one.
 *
 * Every setting is the logger's, not the account's: CONFIG reads them, and
 * each change is one SET that is shown as saved only when SET_OK comes
 * back. A refusal puts the control back where it was, with the logger's
 * reason. A firmware without CONFIG (all of them, until the firmware's
 * phase 1) says so and leaves the controls off.
 */

type ConfigState =
  | { kind: "loading" }
  | { kind: "unsupported" }
  | { kind: "error"; message: string }
  | { kind: "ready"; config: BikitDeviceConfig };

const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The rider said no before anything was sent: the control goes back, with
 * no message (the remote's warning, 2026-11-26). */
class SaveCancelled extends Error {}

export function LoggerArea({ simulate }: { simulate: boolean }) {
  const dict = useProDict();
  const t = dict.logger;
  const td = dict.importing.device;
  const adminUi = useAdminUi();
  const [info, setInfo] = useState<BikitDeviceInfo | null>(null);
  const [config, setConfig] = useState<ConfigState>({ kind: "loading" });
  /** One command on the air at a time: Web Bluetooth refuses a write while
   * another is in flight, and the GPS detail polls beside the settings'
   * SETs (2026-11-09). Each command waits for the one before it. */
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  /** The remote's notifications (2026-11-26), newer than the last CONFIG
   * for the keys they carry. Listened to from the moment the PIN is
   * accepted — the logger sends them right after it, before INFO answers. */
  const [remoteLive, setRemoteLive] = useState<BikitRemoteLive>({});
  const stopRemoteRef = useRef<(() => void) | null>(null);
  /** The remote commands (2026-12-03): whether this firmware has them over
   * Bluetooth (REMOTE STATUS answered; null: not asked yet). */
  const [pairingSupported, setPairingSupported] = useState<boolean | null>(null);
  /** The remotes REMOTE PAIR's scan has found (REMOTE LIST). */
  const [remoteFound, setRemoteFound] = useState<BikitRemoteFound[]>([]);
  /** A fresh CONFIG is newer than any notification for the keys it sent. */
  const takeConfig = (read: BikitDeviceConfig) => {
    setRemoteLive((live) => ({
      ...live,
      available: read.remoteAvailable !== null ? undefined : live.available,
      connected: read.remoteConnected !== null ? undefined : live.connected,
      battery: read.remoteBattery !== null ? undefined : live.battery,
    }));
    setConfig({ kind: "ready", config: read });
  };
  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = queueRef.current.then(fn, fn);
    queueRef.current = next.catch(() => undefined);
    return next;
  }

  // The picker, the PIN and the link's ups and downs are the shared hook's
  // (2026-11-22, with the setup's live SAG): past the lock, INFO for the
  // header, then CONFIG for the settings.
  const link = useBikitLink({
    simulate,
    // Through the queue: the GPS detail starts polling as soon as the link
    // is up, and the two must not write at once.
    onAuthenticated: async (device) => {
      stopRemoteRef.current?.();
      setRemoteLive({});
      setRemoteFound([]);
      setPairingSupported(null);
      const stopLive = device.watchRemote((live) => {
        setRemoteLive((r) => ({ ...r, ...live }));
        // A pairing's end tells the association, not the link: the
        // firmware asks for REMOTE STATUS after it (V21.4.0).
        if (live.pairEnd)
          void serial(() => device.remoteStatus())
            .then((status) => status && setRemoteLive((r) => ({ ...r, ...status })))
            .catch(() => {});
      });
      // The scan's finds, announced as they come.
      const stopFound = device.watchRemoteFound((f) =>
        setRemoteFound((list) => [...list.filter((x) => x.id !== f.id), f]),
      );
      stopRemoteRef.current = () => {
        stopLive();
        stopFound();
      };
      setInfo(await serial(() => device.info()));
      setConfig({ kind: "loading" });
      let read: BikitDeviceConfig | null = null;
      try {
        read = await serial(() => device.readConfig());
        if (read) takeConfig(read);
        else setConfig({ kind: "unsupported" });
      } catch (e) {
        setConfig({ kind: "error", message: describe(e) });
      }
      // The remote's whole state, on firmware with the remote commands.
      if (read?.remoteEnabled != null) {
        try {
          const status = await serial(() => device.remoteStatus());
          setPairingSupported(status !== null);
        } catch {
          // Unanswered: the card keeps the fixed remote's line.
          setPairingSupported(false);
        }
      }
    },
    onLost: () => {
      setInfo(null);
      stopRemoteRef.current?.();
      stopRemoteRef.current = null;
      setRemoteLive({});
      setRemoteFound([]);
      setPairingSupported(null);
    },
  });
  const { phase, error, notice, deviceName, supported } = link;
  const linkedDevice = link.device;
  const connect = link.connect;
  const disconnect = link.disconnect;

  /** One SET; the screen moves to what the logger says it stored. */
  async function save(key: BikitConfigKey, value: string) {
    const device = linkedDevice();
    if (!device) throw new Error(td.deviceDisconnected);
    const stored = await serial(() => device.setConfig(key, value));
    setConfig((c) => {
      if (c.kind !== "ready") return c;
      const next = { ...c.config };
      for (const [k, v] of Object.entries(stored))
        if (v !== null) (next as Record<string, unknown>)[k] = v;
      return { kind: "ready", config: next };
    });
  }

  /** CONFIG again, all of it, and only done at CONFIG_END (the remote's
   * sync, 2026-11-26): the screen takes the logger's whole answer. */
  async function resync() {
    const device = linkedDevice();
    if (!device) throw new Error(td.deviceDisconnected);
    const read = await serial(() => device.readConfig({ strict: true }));
    if (read) takeConfig(read);
  }

  /** One remote command (2026-12-03). A new REMOTE PAIR starts an empty
   * list. */
  async function remoteCommand(action: BikitRemoteAction) {
    const device = linkedDevice();
    if (!device) throw new Error(td.deviceDisconnected);
    if (action === "PAIR") {
      setRemoteFound([]);
      setRemoteLive((r) => ({ ...r, pairEnd: undefined }));
    }
    await serial(() => device.remoteCommand(action));
  }

  /** The logger's own files (2026-12-24). A download keeps its place in
   * the queue to the end, so nothing else is written in the middle of it. */
  const readFiles = useCallback(async (all = false) => {
    const device = linkedDevice();
    if (!device) throw new Error(td.deviceDisconnected);
    return serial(() => device.listFiles({ all }));
  }, [linkedDevice, td]);
  async function downloadFile(file: BikitFileEntry, onPercent: (n: number) => void) {
    const device = linkedDevice();
    if (!device) throw new Error(td.deviceDisconnected);
    return serial(async () => {
      try {
        const { bytes } = await device.download(file, {
          onProgress: throttleBleProgress((p) =>
            onPercent(p.totalBytes ? Math.floor((p.uniqueBytes / p.totalBytes) * 100) : 100),
          ),
        });
        return bytes;
      } catch (e) {
        // Refused on this side, the logger may still be sending: let go of
        // it, and give it a moment, before the queue's next command.
        if (device.isConnected) {
          await device.cancel();
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
        throw e;
      }
    });
  }

  // The finds come as notifications (V21.4.0), best effort: while the scan
  // runs, REMOTE LIST every few seconds recovers a lost one. Once the scan
  // ends with remotes found (SELECTING), the list is fixed: asked once,
  // for a page that joined late.
  const listing =
    phase.kind !== "connected"
      ? null
      : remoteLive.state === "PAIRING"
        ? "scan"
        : remoteLive.state === "SELECTING"
          ? "fixed"
          : null;
  useEffect(() => {
    if (!listing) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      const device = linkedDevice();
      if (!device) return;
      try {
        const list = await serial(() => device.remoteList());
        if (!stopped) setRemoteFound(list);
      } catch {
        // A missed answer: the next poll asks again.
      }
      if (!stopped && listing === "scan") timer = setTimeout(poll, REMOTE_LIST_POLL_MS);
    };
    void poll();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [listing, linkedDevice]);

  const connected = phase.kind !== "idle" && phase.kind !== "connecting";

  // The GPS, asked every two seconds while connected (GPS_STATUS), for the
  // header's cell and the folded detail alike. A firmware without the
  // command is asked once; its cell keeps INFO's reading.
  const [gps, setGps] = useState<GpsReading>({ kind: "reading" });
  const isConnected = phase.kind === "connected";
  useEffect(() => {
    if (!isConnected) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      const device = linkedDevice();
      if (!device) return;
      try {
        const value = await serial(() => device.gpsStatus());
        if (stopped) return;
        if (!value) {
          setGps({ kind: "unsupported" });
          return;
        }
        setGps({ kind: "ok", value });
      } catch (e) {
        if (stopped) return;
        setGps({ kind: "error", message: describe(e) });
      }
      if (!stopped) timer = setTimeout(poll, GPS_POLL_MS);
    };
    void poll();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      setGps({ kind: "reading" });
    };
  }, [isConnected, linkedDevice]);
  // The cell names the state as the GPS detail does (by request,
  // 2026-11-09): "Ready", not "Fix".
  const shownInfo =
    info && gps.kind === "ok"
      ? {
          ...info,
          gps: {
            ...gpsCellFrom(gps.value),
            label: t.gps.states[gps.value.state] ?? gps.value.state,
          },
        }
      : info;

  return (
    <div className="pt-4 sm:pt-8">
      <div className={cn("mb-6 rounded-lg bg-card", DARK_CARD_HAIRLINE)}>
        <LoggerDeviceCard
          className="p-6 pb-8 sm:p-7 sm:pb-9"
          connected={connected}
          connecting={phase.kind === "connecting"}
          supported={supported}
          info={shownInfo}
          deviceName={deviceName}
          hint={t.idleHint}
          onConnect={connect}
          onDisconnect={disconnect}
        />
        {/* The detail is Dev info only (by request, 2026-12-25); the GPS
            cell above keeps the state for everyone. */}
        {adminUi && phase.kind === "connected" && <GpsDetails status={gps} />}
        {(phase.kind === "auth" ||
          phase.kind === "authenticating" ||
          error ||
          notice ||
          simulate) && (
          <div className="space-y-4 border-t border-border p-6 sm:p-7">
            {simulate && (
              <p className="text-xs text-muted-foreground">{t.simulated}</p>
            )}
            {phase.kind === "auth" && (
              <BikitPinForm link={link} idPrefix="logger" />
            )}
            {phase.kind === "authenticating" && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden />
                {td.authenticating}
              </p>
            )}
            {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
        )}
      </div>

      {/* A title, as Dev settings': the only tab there was (by request,
          2026-12-25). */}
      <section aria-labelledby="logger-settings">
        <SectionTitle id="logger-settings">{t.settingsTitle}</SectionTitle>
        <LoggerSettings
          connected={phase.kind === "connected"}
          state={config}
          save={save}
          resync={resync}
          remoteLive={remoteLive}
          files={
            // Past the lock and the first reads: INFO and CONFIG are in.
            phase.kind === "connected" && info && config.kind !== "loading"
              ? { read: readFiles, download: downloadFile, deviceName }
              : null
          }
          pairing={
            pairingSupported
              ? { found: remoteFound, run: remoteCommand }
              : null
          }
        />
      </section>
    </div>
  );
}

/** How often the remote's scan is asked for its finds, ms. */
const REMOTE_LIST_POLL_MS = 5000;

/* ───────────────────────── GPS details ───────────────────────── */

/** How often the open panel asks the logger again, ms. */
const GPS_POLL_MS = 2000;

/**
 * The receiver in detail (GPS_STATUS, firmware V18.10), folded under the
 * header's cells behind "GPS details" so the page stays quiet (by request,
 * 2026-11-09), and Dev info only: the state GPS Fix Protection judges START by, the fix, the
 * satellites, the accuracy and the reading's age. The page asks every two
 * seconds while connected; the header's GPS cell reads the same answer.
 */
type GpsReading =
  | { kind: "reading" }
  | { kind: "unsupported" }
  | { kind: "error"; message: string }
  | { kind: "ok"; value: BikitGpsStatus };

/** The INFO_GPS shape the header's cell draws, from a GPS_STATUS reading —
 * so the cell and the detail say the same thing (2026-11-09). */
function gpsCellFrom(v: BikitGpsStatus): NonNullable<BikitDeviceInfo["gps"]> {
  const fix = v.fixType === 2 || v.fixType === 3;
  return {
    state:
      v.state === "NO_DATA" ? "NO_DATA" : fix && v.state !== "STALE" ? "FIX" : "NO_FIX",
    satellites: v.used ?? 0,
    hdop: NaN,
    signal: "NONE",
    ageMs: v.ageMs ?? NaN,
    ready: v.state === "READY",
  };
}

function GpsDetails({ status }: { status: GpsReading }) {
  const t = useProDict().logger.gps;
  const [open, setOpen] = useState(false);

  const v = status.kind === "ok" ? status.value : null;
  const ready = v?.state === "READY";
  const n = (x: number | null) => (x == null ? t.na : String(x));
  return (
    <div className="-mt-4 px-6 pb-6 sm:px-7">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex cursor-pointer items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        {open ? t.hide : t.show}
        <ChevronDown
          className={cn("size-4 transition-transform", open && "rotate-180")}
          aria-hidden
        />
      </button>
      {open && (
        <div className="mt-3 rounded-[20px] border border-border p-4">
          {status.kind === "reading" && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
              {t.reading}
            </p>
          )}
          {status.kind === "unsupported" && (
            <p className="text-sm text-muted-foreground">{t.unsupported}</p>
          )}
          {status.kind === "error" && (
            <p className="text-sm text-destructive">{status.message}</p>
          )}
          {v && (
            <>
              <div className="flex items-start gap-3">
                <span
                  aria-hidden
                  className={cn(
                    "mt-1.5 size-2.5 shrink-0 rounded-full",
                    ready ? "bg-[#D9FF00]" : "bg-[#FFC711]",
                  )}
                />
                <div className="min-w-0">
                  <p className="text-base font-semibold">
                    {t.states[v.state] ?? v.state}
                  </p>
                  {t.explain[v.state] && (
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      {t.explain[v.state]}
                    </p>
                  )}
                </div>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-xs text-muted-foreground">{t.fix}</dt>
                  <dd className="font-semibold tabular-nums">
                    {v.fixType === 2 || v.fixType === 3
                      ? `${v.fixType}D`
                      : v.fixType == null
                        ? t.na
                        : t.fixNone}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t.satellites}
                  </dt>
                  <dd className="font-semibold tabular-nums">
                    {t.satellitesValue(n(v.used), n(v.visible))}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t.accuracy}</dt>
                  <dd className="font-semibold tabular-nums">
                    {v.hAccMm == null ? t.na : `± ${Math.round(v.hAccMm / 1000)} m`}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t.age}</dt>
                  <dd className="font-semibold tabular-nums">
                    {v.ageMs == null
                      ? t.na
                      : t.ageValue((v.ageMs / 1000).toFixed(1))}
                  </dd>
                </div>
              </dl>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── Settings ───────────────────────── */

type SaveFn = (key: BikitConfigKey, value: string) => Promise<void>;

function LoggerSettings({
  connected,
  state,
  save,
  resync,
  remoteLive,
  files,
  pairing,
}: {
  connected: boolean;
  state: ConfigState;
  save: SaveFn;
  resync: () => Promise<void>;
  remoteLive: BikitRemoteLive;
  /** Null until the logger is linked and read. */
  files: LoggerFiles | null;
  /** Null on firmware without the pairing commands (2026-12-03). */
  pairing: RemotePairing | null;
}) {
  const t = useProDict().logger.settings;
  const config = connected && state.kind === "ready" ? state.config : null;
  /** The bench-test card is a tool for the owner: Dev info only. */
  const adminUi = useAdminUi();
  /** A firmware with the remote works REMOTE_AVAILABLE out from the
   * suspension's switches, so a change to them is read back — quietly: the
   * sensor's own SET_OK already counted, and the remote's lock follows the
   * switches on this side anyway. */
  const saveSuspension: SaveFn = async (key, value) => {
    await save(key, value);
    if (config?.remoteEnabled != null) await resync().catch(() => undefined);
  };
  /** Turning a suspension sensor on switches the Bluetooth remote off (its
   * button and its BLE link), so the rider is warned first (by request,
   * 2026-11-26) — only when the remote is on and not already locked. No is
   * thrown as SaveCancelled, before any SET. */
  const [askRemote, setAskRemote] = useState<((ok: boolean) => void) | null>(
    null,
  );
  const remoteWouldDrop =
    config !== null &&
    config.remoteEnabled === true &&
    config.forkEnabled !== true &&
    config.shockEnabled !== true;
  async function confirmSensorsOn(on: boolean) {
    if (!on || !remoteWouldDrop) return;
    const ok = await new Promise<boolean>((resolve) =>
      setAskRemote(() => resolve),
    );
    if (!ok) throw new SaveCancelled();
  }
  const answerRemote = (ok: boolean) => {
    askRemote?.(ok);
    setAskRemote(null);
  };
  const status = !connected
    ? t.disconnected
    : state.kind === "loading"
      ? t.loading
      : state.kind === "unsupported"
        ? t.unsupported
        : state.kind === "error"
          ? t.readError(state.message)
          : null;

  return (
    <div className="space-y-4">
      <WarningDialog
        open={askRemote !== null}
        onClose={() => answerRemote(false)}
        title={t.connectivity.warnTitle}
        text={t.connectivity.warnText}
        cancel={t.connectivity.warnCancel}
        confirm={t.connectivity.warnConfirm}
        onConfirm={() => answerRemote(true)}
      />
      {status && (
        <p
          className={cn(
            "flex items-center gap-2 text-sm",
            state.kind === "error" && connected
              ? "text-destructive"
              : "text-muted-foreground",
          )}
        >
          {connected && state.kind === "loading" && (
            <Loader2 className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden />
          )}
          {status}
        </p>
      )}
      {/* One card per row, across the page, each opening and closing (by
          request, 2026-12-25). The closed cards' icons share a 2 px line. */}
      <SettingsCard
        title={t.power.title}
        summary={t.power.summary}
        icon={<AutoStopIcon className="size-[38px] [stroke-width:4.7]" />}
        defaultOpen
      >
        <ToggleRow
          label={t.power.autoStop}
          // 28 px, centred on the title and hint together.
          icon={<AutoStopIcon className="size-7 shrink-0" />}
          hint={(on) => (on === false ? t.power.autoStopOff : t.power.autoStopOn)}
          value={config ? config.autoStop : null}
          onSave={(on) => save("AUTO_STOP", on ? "1" : "0")}
        />
        <ToggleRow
          label={t.power.gpsFix}
          icon={<GpsFixIcon className="size-7 shrink-0" />}
          hint={(on) => (on === false ? t.power.gpsFixOff : t.power.gpsFixOn)}
          value={config ? config.gpsFixProtection : null}
          onSave={(on) => save("GPS_FIX_PROTECTION", on ? "1" : "0")}
        />
        {/* Sleep Mode (2026-11-08): AUTO_SLEEP picks HOW the logger sleeps
            when it is not recording, not WHETHER — it always sleeps, by
            the timer, and the timer counts in both modes. */}
        <ChoiceRow
          label={t.power.sleepMode}
          hint={t.power.sleepModeHint}
          icon={<SleepModeIcon className="size-7 shrink-0" />}
          value={config ? config.autoSleep : null}
          options={[
            {
              value: true,
              label: t.power.timedSleep,
              hint: t.power.timedSleepHint,
              icon: <TimedSleepIcon className="size-6" />,
            },
            {
              value: false,
              label: t.power.motionSleep,
              hint: t.power.motionSleepHint,
              icon: <MotionSleepIcon className="h-6 w-auto" />,
            },
          ]}
          onSave={(timed) => save("AUTO_SLEEP", timed ? "1" : "0")}
        />
        <SleepSliderRow
          value={config ? config.sleepMinutes : null}
          onSave={(n) => save("SLEEP_MIN", String(n))}
        />
      </SettingsCard>
      {/* Connectivity (2026-11-26): the Bluetooth remote. Drawn and
          disabled until CONFIG is read, as the other cards (by request,
          2026-11-26); hidden once a CONFIG without REMOTE_ENABLE says the
          firmware has no remote. */}
      {(config === null || config.remoteEnabled !== null) && (
        <SettingsCard
          title={t.connectivity.title}
          summary={t.connectivity.remote}
          icon={<Bluetooth className="size-11" strokeWidth={1.1} />}
        >
          <RemoteRow
            config={config}
            live={remoteLive}
            pairing={pairing}
            onSave={async (on) => {
              // With the pairing commands, the switch is REMOTE ON / OFF
              // (2026-12-03); before them, SET REMOTE_ENABLE.
              if (pairing) await pairing.run(on ? "ON" : "OFF");
              else await save("REMOTE_ENABLE", on ? "1" : "0");
              try {
                await resync();
              } catch (e) {
                throw new Error(t.connectivity.syncError(describe(e)));
              }
            }}
          />
        </SettingsCard>
      )}
      <SettingsCard
        title={t.vehicle.title}
        hint={t.vehicle.hint}
        // The vehicle chosen; the bike until CONFIG is read.
        icon={
          config?.vehicle === "MOTORCYCLE" ? (
            <MotorbikeIcon className="h-auto w-11 [stroke-width:4.5]" />
          ) : (
            <BIKE_ICON_FALLBACK className="h-auto w-11 [&_path]:[stroke-width:4.6]" />
          )
        }
      >
        <ChoiceRow
          label={t.vehicle.title}
          hideLabel
          value={config ? config.vehicle : null}
          options={[
            {
              value: "BICYCLE",
              label: t.vehicle.bicycle,
              hint: t.vehicle.bicycleHint,
              icon: <BIKE_ICON_FALLBACK className="h-6 w-auto" />,
            },
            {
              value: "MOTORCYCLE",
              label: t.vehicle.motorcycle,
              hint: t.vehicle.motorcycleHint,
              icon: <MotorbikeIcon className="h-6 w-auto" />,
            },
          ]}
          onSave={(v: BikitVehicleType) => save("VEHICLE", v)}
        />
      </SettingsCard>
      {/* The suspension's sensors (renamed from "linear" on 2026-11-25,
          when the infrared one came): each in or out of the recordings,
          and under each, while on, its type. LINEAR_ENABLED (the
          fork, CH0) and SHOCK_ENABLED (the shock, CH1), the same switch
          for both (by request, 2026-11-22; firmware V19.0.036). Before
          it the firmware sends only the shock's, and the fork's switch
          stays disabled, saying why. A logger whose CONFIG sends
          neither has no linear sensors. */}
      <SettingsCard
        title={t.linear.title}
        icon={<SuspensionIcon className="size-[42px] [&_path]:[stroke-width:0.78]" />}
        hint={
          config &&
          config.forkEnabled === null &&
          config.shockEnabled === null
            ? t.linear.unsupported
            : t.linear.hint
        }
        action={
          <CardToggle
            label={t.linear.both}
            values={
              config ? [config.forkEnabled, config.shockEnabled] : [null]
            }
            onSave={async (on) => {
              await confirmSensorsOn(on);
              const value = on ? "1" : "0";
              await save("LINEAR_ENABLED", value);
              await saveSuspension("SHOCK_ENABLED", value);
            }}
          />
        }
      >
        <ToggleRow
          label={t.linear.fork}
          hint={(on) =>
            config && config.forkEnabled === null && config.shockEnabled !== null
              ? t.linear.forkNotSent
              : on === false
                ? t.linear.forkOff
                : t.linear.forkOn
          }
          value={config ? config.forkEnabled : null}
          onSave={async (on) => {
            await confirmSensorsOn(on);
            await saveSuspension("LINEAR_ENABLED", on ? "1" : "0");
          }}
        >
          {() => (
            <SensorTypeRow
              label={t.linear.fork}
              value={config ? config.forkType : null}
              onSave={(type) => save("LINEAR_TYPE", SENSOR_TYPE_VALUE[type])}
            />
          )}
        </ToggleRow>
        <ToggleRow
          label={t.linear.shock}
          hint={(on) => (on === false ? t.linear.shockOff : t.linear.shockOn)}
          value={config ? config.shockEnabled : null}
          onSave={async (on) => {
            await confirmSensorsOn(on);
            await saveSuspension("SHOCK_ENABLED", on ? "1" : "0");
          }}
        >
          {() => (
            <SensorTypeRow
              label={t.linear.shock}
              value={config ? config.shockType : null}
              onSave={(type) => save("SHOCK_TYPE", SENSOR_TYPE_VALUE[type])}
            />
          )}
        </ToggleRow>
      </SettingsCard>
      {/* The owner's tools, apart from the rider's settings: a line and a
          title across the page (by request, 2026-12-24). Dev info only. */}
      {adminUi && (
        <section aria-labelledby="logger-dev-settings" className="pt-6">
          <SectionTitle id="logger-dev-settings">{t.devTitle}</SectionTitle>
          <div className="space-y-4">
            {/* Calibration's bench tests (2026-12-07): a temporary flag,
                CAL_BENCH, kept on the SD card. Hidden once a CONFIG without
                the key says the firmware lacks it. A refused SET (ERROR
                STORAGE_FAILED) leaves the switch on the value last
                confirmed. */}
            {(config === null || config.calBench !== null) && (
              <SettingsCard
                title={t.calBench.title}
                summary={t.calBench.label}
                icon={<SlidersHorizontal className="size-[42px]" strokeWidth={1.15} />}
              >
                <ToggleRow
                  label={t.calBench.label}
                  hint={(on) => (on === true ? t.calBench.on : t.calBench.off)}
                  value={config ? config.calBench : null}
                  onSave={(on) => save("CAL_BENCH", on ? "1" : "0")}
                />
              </SettingsCard>
            )}
            <LoggerFilesCard files={files} />
          </div>
        </section>
      )}
    </div>
  );
}

/** What the files' card needs from the page (2026-12-24). */
interface LoggerFiles {
  /** FILES, or FILES_ALL. */
  read: (all?: boolean) => Promise<BikitFileEntry[] | null>;
  download: (file: BikitFileEntry, onPercent: (n: number) => void) => Promise<ArrayBuffer>;
  deviceName: string | null;
}

/** The card's rows, with the name to save as when the logger gives none.
 * The two `always` rows are drawn whatever the card holds; the others only
 * when FILES lists them. */
const LOGGER_FILES: { key: BikitFileKey; name: string; always?: boolean }[] = [
  { key: "LOG", name: "BIKIT.LOG", always: true },
  { key: "LOG_OLD", name: "BIKIT.OLD" },
  { key: "CAL", name: "BIKIT.CAL", always: true },
  { key: "CAL_SAG", name: "BIKIT.SAG" },
  { key: "CAL_CH0", name: "BIKIT.LCA" },
  { key: "CAL_CH1", name: "BIKIT.LCB" },
];

/** With no-break spaces, so the unit stays with its number. */
const zipName = (deviceName: string | null) => {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  const device = (deviceName ?? "BIKIT").replace(/[^\w-]+/g, "_");
  return `${device}_${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}${two(d.getMinutes())}.zip`;
};

const fileSize = (bytes: number) =>
  bytes < 1024 ? `${bytes}\u00a0B` : `${(bytes / 1024).toFixed(1)}\u00a0KB`;

/**
 * Diagnostics & Calibration (by request, 2026-12-24): the logger's log and
 * calibration files, saved to this computer. Dev info only. FILES says what
 * the card holds; a firmware without it says so, with the buttons off.
 *
 * "Download all" asks FILES_ALL — every file, not only the active
 * calibration's — takes them one by one, each checked, and saves one ZIP.
 * If some fail nothing is saved by itself: the rest is kept to retry only
 * those, or to save without them. A new link starts afresh, so two loggers
 * never share a ZIP.
 */
function LoggerFilesCard({ files }: { files: LoggerFiles | null }) {
  const t = useProDict().logger.settings.files;
  type Listing =
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | { kind: "ready"; entries: BikitFileEntry[] | null };
  const [listing, setListing] = useState<Listing>({ kind: "loading" });
  /** Bumped to read the list again. */
  const [round, setRound] = useState(0);
  const [active, setActive] = useState<{ key: string; percent: number } | null>(null);
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);
  /** The batch's step while it runs. */
  const [running, setRunning] = useState<
    { n: number; total: number; name: string; percent: number } | "listing" | null
  >(null);
  const [batch, setBatch] = useState<(FileBatch & { activeOnly: boolean }) | null>(null);
  const [batchNote, setBatchNote] = useState<{ text: string; bad: boolean } | null>(null);
  const busy = active !== null || running !== null;
  const read = files?.read;
  useEffect(() => {
    if (!read) return;
    let stopped = false;
    read().then(
      (entries) => {
        if (stopped) return;
        setListing({ kind: "ready", entries });
        setBatch(null);
        setBatchNote(null);
      },
      (e) => !stopped && setListing({ kind: "error", message: describe(e) }),
    );
    return () => {
      stopped = true;
      setListing({ kind: "loading" });
      setFailed(null);
    };
  }, [read, round]);

  async function download(file: BikitFileEntry, name: string) {
    if (!files || busy) return;
    const { key } = file;
    setFailed(null);
    setActive({ key, percent: 0 });
    try {
      const bytes = await files.download(file, (percent) => setActive({ key, percent }));
      saveBytes(bytes, name);
    } catch (e) {
      setFailed({ key, message: describe(e) });
    } finally {
      setActive(null);
    }
  }

  function saveZip(b: FileBatch & { activeOnly: boolean }) {
    const zipped = batchZipFiles(b);
    saveBytes(zipStored(zipped), zipName(files?.deviceName ?? null), "application/zip");
    setBatch(null);
    setBatchNote({
      text: [t.all.done(zipped.length), b.activeOnly && t.all.activeOnly]
        .filter(Boolean)
        .join(" "),
      bad: false,
    });
  }

  /** From the start, or only what failed in `before`. */
  async function runAll(before: (FileBatch & { activeOnly: boolean }) | null) {
    if (!files || busy) return;
    setBatchNote(null);
    setFailed(null);
    try {
      let list = before?.files ?? null;
      let activeOnly = before?.activeOnly ?? false;
      if (!list) {
        setRunning("listing");
        list = await files.read(true);
        if (!list) {
          activeOnly = true;
          list = await files.read();
        }
        if (!list?.length) {
          setBatchNote({ text: list ? t.all.none : t.unsupported, bad: true });
          return;
        }
      }
      const total = list.length;
      let step = { n: 0, total, name: "", percent: 0 };
      const result = await downloadAll(
        list,
        (file) =>
          files.download(file, (percent) => {
            step = { ...step, percent };
            setRunning(step);
          }),
        {
          done: before?.done,
          onFile: (file, index) => {
            step = { n: index + 1, total, name: file.name ?? file.key, percent: 0 };
            setRunning(step);
          },
        },
      );
      if (result.failed.length) setBatch({ ...result, activeOnly });
      else saveZip({ ...result, activeOnly });
    } catch (e) {
      setBatchNote({ text: describe(e), bad: true });
    } finally {
      setRunning(null);
    }
  }

  const entries = files && listing.kind === "ready" ? listing.entries : null;
  const note = !files
    ? undefined
    : listing.kind === "loading"
      ? t.loading
      : listing.kind === "error"
        ? listing.message
        : listing.entries === null
          ? t.unsupported
          : undefined;
  return (
    <SettingsCard
      title={t.title}
      hint={note}
      summary={t.summary}
      icon={<FileText className="size-[42px]" strokeWidth={1.15} />}
      action={
        files && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-my-1.5"
            aria-label={t.refresh}
            title={t.refresh}
            disabled={listing.kind === "loading" || busy}
            onClick={() => setRound((n) => n + 1)}
          >
            <RefreshCw className="size-4" aria-hidden />
          </Button>
        )
      }
    >
      {LOGGER_FILES.map(({ key, name, always }) => {
        const entry = entries?.find((f) => f.key === key);
        if (!always && !entry) return null;
        const { label, hint } = t.items[key];
        const Icon = key.startsWith("LOG") ? FileText : SlidersHorizontal;
        const current = active?.key === key ? active : null;
        const detail = !entries
          ? hint
          : !entry
            ? t.missing
            : entry.size === 0
              ? t.empty
              : `${hint} · ${fileSize(entry.size)}`;
        return (
          <div key={key} className="py-5 first:pt-0 last:pb-0">
            <div className="flex items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-3">
                <Icon className="size-7 shrink-0" strokeWidth={1.75} aria-hidden />
                <div className="min-w-0">
                  <p className="text-base font-semibold">{label}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{detail}</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {current && (
                  <span className="text-sm text-muted-foreground tabular-nums">
                    {current.percent}%
                  </span>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t.download(label)}
                  title={t.download(label)}
                  disabled={!entry || entry.size === 0 || busy}
                  onClick={() => entry && void download(entry, entry.name ?? name)}
                >
                  {current ? (
                    <Loader2 className="size-5 motion-safe:animate-spin" aria-hidden />
                  ) : (
                    <Download className="size-5" aria-hidden />
                  )}
                </Button>
              </div>
            </div>
            {failed?.key === key && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {failed.message}
              </p>
            )}
          </div>
        );
      })}
      <div className="space-y-3 pt-5">
        <Button
          type="button"
          variant="outline"
          className="w-full tabular-nums"
          disabled={!entries || busy}
          onClick={() => void runAll(null)}
        >
          {running ? (
            <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
          ) : (
            <Download className="size-4" aria-hidden />
          )}
          {running === null
            ? t.all.button
            : running === "listing"
              ? t.all.listing
              : t.all.progress(running.n, running.total, running.name, running.percent)}
        </Button>
        {batch && !running && (
          <div role="alert" className="space-y-3 text-sm">
            <p className="text-destructive">
              {t.all.failed(batch.failed.length, batch.files.length)}
            </p>
            <ul className="space-y-1 text-muted-foreground">
              {batch.failed.map(({ file, message }) => (
                <li key={file.key}>
                  <span className="font-semibold">{file.name ?? file.key}</span>: {message}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="inverted"
                size="sm"
                disabled={!files || busy}
                onClick={() => void runAll(batch)}
              >
                {t.all.retry}
              </Button>
              {batch.done.size > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => saveZip(batch)}
                >
                  {t.all.partial(batch.done.size)}
                </Button>
              )}
            </div>
          </div>
        )}
        {batchNote && (
          <p
            role={batchNote.bad ? "alert" : "status"}
            className={cn("text-sm", batchNote.bad ? "text-destructive" : "text-muted-foreground")}
          >
            {batchNote.text}
          </p>
        )}
      </div>
    </SettingsCard>
  );
}

/**
 * The Bluetooth remote (2026-11-26). The switch is REMOTE_ENABLE, the
 * rider's preference; REMOTE_AVAILABLE only says whether it can work now,
 * never that a remote is connected. With a suspension sensor on, the switch
 * is locked off and nothing is written — the logger keeps the preference,
 * and the switch shows it again once both sensors are off. A change counts
 * as saved after SET_OK and a full CONFIG read back to CONFIG_END.
 */
function RemoteRow({
  config,
  live,
  pairing,
  onSave,
}: {
  /** Null until CONFIG is read: the switch is drawn off and disabled. */
  config: BikitDeviceConfig | null;
  live: BikitRemoteLive;
  pairing: RemotePairing | null;
  onSave: (on: boolean) => Promise<void>;
}) {
  const t = useProDict().logger.settings.connectivity;
  const blocked =
    config !== null && (config.forkEnabled === true || config.shockEnabled === true);
  // The notification where one came since the last CONFIG, else CONFIG's.
  const available = live.available ?? config?.remoteAvailable ?? null;
  const remoteConnected = live.connected ?? config?.remoteConnected ?? null;
  const battery =
    live.battery !== undefined ? live.battery : (config?.remoteBattery ?? null);
  const { shown, saving, message, commit } = useSaving(
    blocked ? false : (config?.remoteEnabled ?? null),
    onSave,
  );
  const hint = blocked
    ? t.blocked
    : shown === true && !saving && available === false && !(pairing && live.paired === false)
      ? t.unavailable
      : t.remoteHint;
  /** The locked switch explains itself when clicked (by request,
   * 2026-11-26): during an acquisition with the suspension sensors on, the
   * remote's button does nothing. */
  const [lockedInfo, setLockedInfo] = useState(false);
  const actions = [
    [t.singleClick, t.startStop],
    [t.doubleClick, t.appBluetooth],
    [t.longPress, t.calibration],
  ];
  return (
    <div>
      <WarningDialog
        open={lockedInfo}
        onClose={() => setLockedInfo(false)}
        title={t.lockedTitle}
        text={t.lockedText}
        confirm={t.lockedOk}
        onConfirm={() => setLockedInfo(false)}
      />
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <Bluetooth className="size-7 shrink-0" strokeWidth={1.75} aria-hidden />
          <div className="min-w-0">
            <p className="text-base font-semibold">{t.remote}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-0.5">
          {!message?.bad && <RowStatus saving={saving} message={message} />}
          <Switch
            label={t.remote}
            checked={shown === true}
            disabled={!blocked && (shown === null || saving)}
            dimmed={blocked}
            onChange={(on) => (blocked ? setLockedInfo(true) : void commit(on))}
          />
        </div>
      </div>
      {message?.bad && <RowStatus saving={false} message={message} />}
      {/* The remote itself (REMOTE_CONNECTED / REMOTE_BATTERY): drawn once
          the logger has said, never guessed from REMOTE_AVAILABLE. The
          firmware sends no name, so the line names the state alone. */}
      {/* With the pairing commands (2026-12-03) the remote has a panel of
          its own: pair, pick, reconnect, replace, unpair. */}
      {pairing && shown === true && !blocked && !saving && (
        <RemotePairingPanel live={live} pairing={pairing} />
      )}
      {!pairing && shown === true && !blocked && remoteConnected !== null && (
        <div className="mt-6 flex items-center justify-between gap-4 border-t border-border pt-5">
          {/* A green dot, the text in ink (by request, 2026-11-26); grey
              dot and muted text with no remote. */}
          <p
            className={cn(
              "flex items-center gap-2.5 text-base font-medium",
              !remoteConnected && "text-muted-foreground",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "size-2.5 shrink-0 rounded-full",
                remoteConnected ? "bg-success" : "bg-muted-foreground/40",
              )}
            />
            {remoteConnected ? t.remoteConnected : t.remoteDisconnected}
          </p>
          {remoteConnected && battery !== null && (
            <RemoteBattery percent={battery} label={t.battery} />
          )}
        </div>
      )}
      {shown === true && !blocked && (!pairing || live.paired === true) && (
        <div className="mt-6 border-t border-border pt-5">
          <p className="text-xs font-medium text-muted-foreground">{t.actions}</p>
          <dl className="mt-3 space-y-3">
            {actions.map(([gesture, action]) => (
              <div key={gesture}>
                <dt className="text-sm text-muted-foreground">{gesture}</dt>
                <dd className="text-base">{action}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

/** What the remote's panel needs from the page (2026-12-03). */
interface RemotePairing {
  found: BikitRemoteFound[];
  run: (action: BikitRemoteAction) => Promise<void>;
}

type RemotePhase =
  | "unpaired"
  | "pairing"
  | "selecting"
  | "confirming"
  | "connecting"
  | "connected"
  | "disconnected";

/** The panel's state from the logger's: the pairing's step while one
 * runs (CONNECTING: linking to the remote picked), else the paired /
 * connected flags. Null: nothing said yet. */
function remotePhase(live: BikitRemoteLive): RemotePhase | null {
  if (live.state === "PAIRING") return "pairing";
  if (live.state === "SELECTING") return "selecting";
  if (live.state === "CONFIRMING") return "confirming";
  if (live.state === "CONNECTING") return "connecting";
  if (live.connected === true) return "connected";
  if (live.paired === false) return "unpaired";
  if (live.paired === true) return "disconnected";
  return null;
}

/** Each timed phase's window in the firmware (V21.3.3). */
const PHASE_WINDOW_MS: Partial<Record<RemotePhase, number>> = {
  pairing: REMOTE_PAIR_WINDOWS_MS.PAIRING,
  selecting: REMOTE_PAIR_WINDOWS_MS.SELECTING,
  confirming: REMOTE_PAIR_WINDOWS_MS.CONFIRMING,
};

/** Seconds left of the firmware's window for the phase (120 s scan, 60 s
 * to choose, 30 s for the button), counted from when the panel saw the
 * phase begin. Null outside a timed phase. */
function useWindowCountdown(phase: RemotePhase | null): number | null {
  const windowMs = phase ? PHASE_WINDOW_MS[phase] : undefined;
  const timed = windowMs !== undefined ? phase : null;
  /** The last tick, for the phase it was counted in. */
  const [tick, setTick] = useState<{ phase: string; left: number } | null>(null);
  useEffect(() => {
    if (!timed) return;
    const start = Date.now();
    const id = setInterval(() => {
      const left = Math.ceil(((windowMs ?? 0) - (Date.now() - start)) / 1000);
      setTick({ phase: timed, left: Math.max(0, left) });
    }, 500);
    return () => {
      clearInterval(id);
      // A later window of the same phase starts from the top again.
      setTick(null);
    };
  }, [timed, windowMs]);
  if (!timed || windowMs === undefined) return null;
  // Until the first tick of this phase: the whole window.
  return tick?.phase === timed ? tick.left : windowMs / 1000;
}

/**
 * The Bluetooth remote's own panel (by request, 2026-12-03, from the
 * sketches; firmware V21.3.3's pairing): not paired → Pair remote, a 120 s
 * scan whose finds are listed (REMOTE LIST, asked by the page) to Select
 * one or Cancel; if the scan ends unchosen, 60 s more to choose from that
 * list; then the logger links to it and waits 30 s for the remote's button
 * to be pressed and released; connected → device, battery,
 * Active, with Replace remote (a new scan; the saved remote stays unless
 * another is confirmed) and Unpair; disconnected → device, pairing Saved,
 * Reconnect and Unpair remote. A pairing that ends without COMPLETE says
 * why. The panel moves when the logger's notifications say so, not on
 * REMOTE_OK.
 */
function RemotePairingPanel({
  live,
  pairing,
}: {
  live: BikitRemoteLive;
  pairing: RemotePairing;
}) {
  const t = useProDict().logger.settings.connectivity.pairing;
  const phase = remotePhase(live);
  const secondsLeft = useWindowCountdown(phase);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [askUnpair, setAskUnpair] = useState(false);
  /** The remote picked in the list, named on the confirm step. */
  const [picked, setPicked] = useState<BikitRemoteFound | null>(null);
  /** REMOTE RECONNECT taken: deferred until the app Bluetooth is off. */
  const [deferred, setDeferred] = useState(false);
  async function run(key: string, action: BikitRemoteAction) {
    setBusy(key);
    setError(null);
    setDeferred(false);
    try {
      await pairing.run(action);
      if (action === "RECONNECT") setDeferred(true);
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(null);
    }
  }
  const name = live.name ?? t.unnamed;
  const badge = phase ? t.badge[phase] : null;
  const pairFailed =
    live.pairEnd &&
    live.pairEnd !== "COMPLETE" &&
    phase !== "pairing" &&
    phase !== "selecting" &&
    phase !== "confirming"
      ? (t.pairEnd[live.pairEnd as keyof typeof t.pairEnd] ?? t.pairEndOther(live.pairEnd))
      : null;
  const spin = (action: string) =>
    busy === action ? (
      <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
    ) : null;
  const row = (label: string, value: ReactNode) => (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right font-semibold">{value}</dd>
    </div>
  );
  const deviceRows = (
    <>
      {row(t.device, name)}
      {live.mac && row(t.mac, <span className="tabular-nums">{live.mac}</span>)}
    </>
  );
  const pair = () => {
    setPicked(null);
    void run("PAIR", "PAIR");
  };
  const cancelButton = (
    <Button
      variant="outline"
      className="mt-4 w-full"
      disabled={busy !== null}
      onClick={() => void run("CANCEL", "CANCEL")}
    >
      {spin("CANCEL")}
      {t.cancel}
    </Button>
  );

  return (
    <div className="mt-6 rounded-[20px] border border-border p-5">
      <WarningDialog
        open={askUnpair}
        onClose={() => setAskUnpair(false)}
        title={t.unpairTitle}
        text={t.unpairText}
        cancel={t.cancel}
        confirm={t.unpairConfirm}
        onConfirm={() => {
          setAskUnpair(false);
          void run("UNPAIR", "UNPAIR");
        }}
      />
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-base font-semibold">{t.title}</p>
        {badge && (
          <span
            className={cn(
              "shrink-0 rounded-full px-3 py-1 text-sm font-medium tabular-nums",
              phase === "connected"
                ? "bg-success/15 text-success"
                : "bg-muted text-foreground",
            )}
          >
            {badge}
            {secondsLeft !== null && ` · ${secondsLeft} s`}
          </span>
        )}
      </div>

      {phase === null && (
        <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
        </p>
      )}

      {phase === "unpaired" && (
        <>
          <p className="mt-3 text-sm text-muted-foreground">{t.unpairedText}</p>
          <Button
            variant="outline"
            className="mt-4 w-full"
            disabled={busy !== null}
            onClick={pair}
          >
            {spin("PAIR") ?? <Plus aria-hidden />}
            {t.pair}
          </Button>
        </>
      )}

      {(phase === "pairing" || phase === "selecting") && (
        <div className="mt-4 border-t border-border pt-4">
          {phase === "pairing" ? (
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <Loader2 className="mt-0.5 size-4 shrink-0 motion-safe:animate-spin" aria-hidden />
              {t.searching}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">{t.choose}</p>
          )}
          {pairing.found.length > 0 && (
            <ul className="mt-4 divide-y divide-border rounded-[16px] border border-border">
              {pairing.found.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-3 p-3 pl-4">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{f.name ?? t.unnamed}</p>
                    <p className="truncate text-xs text-muted-foreground tabular-nums">
                      {f.mac}
                      {f.rssi !== null && ` · ${f.rssi} dBm`}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => {
                      setPicked(f);
                      void run(`SELECT ${f.id}`, { select: f.id });
                    }}
                  >
                    {spin(`SELECT ${f.id}`)}
                    {t.select}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {live.paired === true && (
            <p className="mt-3 text-xs text-muted-foreground">{t.keepSaved}</p>
          )}
          {cancelButton}
        </div>
      )}

      {phase === "confirming" && (
        <div className="mt-4 border-t border-border pt-4">
          <p className="text-base font-semibold">{t.pressTitle}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t.pressText(picked ? (picked.name ?? picked.mac) : t.unnamed)}
          </p>
          {cancelButton}
        </div>
      )}

      {phase === "connecting" && (
        <p className="mt-4 flex items-center gap-2 border-t border-border pt-4 text-sm text-muted-foreground">
          <Loader2 className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden />
          {t.connectingTo(picked ? (picked.name ?? picked.mac) : (live.mac ?? name))}
        </p>
      )}

      {phase === "connected" && (
        <>
          <dl className="mt-4 space-y-4 border-t border-border pt-4 text-base">
            {deviceRows}
            {live.battery != null &&
              row(t.battery, <RemoteBattery percent={live.battery} label={t.battery} />)}
            {row(t.connection, <span className="font-medium text-success">{t.active}</span>)}
          </dl>
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4">
            <Button variant="outline" disabled={busy !== null} onClick={pair}>
              {spin("PAIR")}
              {t.replace}
            </Button>
            <Button
              variant="outline"
              className="text-destructive hover:text-destructive"
              disabled={busy !== null}
              onClick={() => setAskUnpair(true)}
            >
              {spin("UNPAIR")}
              {t.unpair}
            </Button>
          </div>
        </>
      )}

      {phase === "disconnected" && (
        <>
          <dl className="mt-4 space-y-4 border-t border-border pt-4 text-base">
            {deviceRows}
            {row(t.pairingRow, t.saved)}
          </dl>
          {/* With the app linked the logger does not look for its saved
              remote (V21.4.0), so this is where a pairing starts too. */}
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4">
            <Button
              variant="outline"
              disabled={busy !== null}
              onClick={() => void run("RECONNECT", "RECONNECT")}
            >
              {spin("RECONNECT") ?? <RefreshCw aria-hidden />}
              {t.reconnect}
            </Button>
            <Button variant="outline" disabled={busy !== null} onClick={pair}>
              {spin("PAIR")}
              {t.replace}
            </Button>
          </div>
          {deferred && (
            <p className="mt-3 text-sm text-muted-foreground">{t.reconnectDeferred}</p>
          )}
          <div className="mt-2 flex justify-center">
            <Button
              variant="ghost"
              className="text-destructive hover:text-destructive"
              disabled={busy !== null}
              onClick={() => setAskUnpair(true)}
            >
              {spin("UNPAIR")}
              {t.unpairRemote}
            </Button>
          </div>
        </>
      )}

      {pairFailed && <p className="mt-3 text-sm text-destructive">{pairFailed}</p>}
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
    </div>
  );
}

/** The remote's charge, in the header battery's drawing at a row's size —
 * filled in the ink colour at every level, never green/amber/red (by
 * request, 2026-11-26). */
function RemoteBattery({ percent, label }: { percent: number; label: string }) {
  return (
    <span
      role="img"
      aria-label={`${label} ${percent}%`}
      className="flex shrink-0 items-center gap-2"
    >
      <svg width="25" height="12" viewBox="0 0 50 24" fill="none" aria-hidden>
        <path
          d="M4.01286 1H41.9871C43.6511 1 45 2.36352 45 4.04551V19.9545C45 21.6365 43.6511 23 41.9871 23H4.01286C2.3489 23 1 21.6365 1 19.9545V4.04551C1 2.36352 2.3489 1 4.01286 1Z"
          stroke="currentColor"
          strokeWidth="2.5"
        />
        <path
          d="M46.2147 7.88477H45V16.1173H46.2147C47.717 16.1173 48.9461 14.8069 48.9461 13.2052V10.7969C48.9461 9.19521 47.717 7.88477 46.2147 7.88477Z"
          fill="currentColor"
        />
        <rect
          x="4"
          y="4"
          width={(37 * Math.max(percent, 4)) / 100}
          height="16"
          fill="currentColor"
        />
      </svg>
      <span className="text-base font-semibold tabular-nums">{percent}%</span>
    </span>
  );
}

/**
 * The Logger area's warnings (2026-11-26): a monochrome warning sign above
 * the title, twice the dialog's own padding, and the confirm button white
 * on dark rather than the lime primary — all by request. Without `cancel`
 * it is a notice with a single button.
 */
function WarningDialog({
  open,
  onClose,
  title,
  text,
  cancel,
  confirm,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  text: string;
  cancel?: string;
  confirm: string;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent className="p-8">
        <AlertDialogHeader>
          <span className="mb-3 inline-flex size-12 items-center justify-center rounded-full bg-muted">
            <TriangleAlert className="size-6 text-foreground" aria-hidden />
          </span>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="-mx-8 -mb-8 p-8">
          {cancel && <AlertDialogCancel>{cancel}</AlertDialogCancel>}
          <AlertDialogAction type="button" variant="inverted" onClick={onConfirm}>
            {confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** A group of cards' title, with a line to the page's edge. */
function SectionTitle({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div className="mb-5 flex items-center gap-4">
      <h2 id={id} className="shrink-0 font-display text-xl font-semibold">
        {children}
      </h2>
      <span aria-hidden className="h-px flex-1 bg-border" />
    </div>
  );
}

/**
 * A card of settings that opens and closes on its header (by request,
 * 2026-12-25). Closed, it shows a large icon left of the title and a line on
 * what is inside. The content stays mounted either way, so a save or a
 * download on its way is not lost by closing its card.
 */
function SettingsCard({
  title,
  hint,
  summary,
  icon,
  action,
  defaultOpen = false,
  children,
}: {
  title: string;
  /** Under the title, open or closed. */
  hint?: string;
  /** What is inside: in the hint's place while closed, when there is none. */
  summary?: string;
  /** Drawn while closed, in a 44 px box. */
  icon: ReactNode;
  /** On the title's line, at its right — a switch for the card. */
  action?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className={cn("rounded-lg bg-card", DARK_CARD_HAIRLINE)}>
      <div
        className={cn(
          "relative flex items-start justify-between gap-4 p-6 transition-[padding] duration-300 ease-out motion-reduce:transition-none sm:p-7",
          open && "pb-4 sm:pb-4",
        )}
      >
        <div className="flex min-w-0 flex-1 items-center">
          <span
            aria-hidden
            className={cn(
              "flex h-11 shrink-0 items-center overflow-hidden transition-[width,height,margin,opacity] duration-300 ease-out motion-reduce:transition-none",
              open ? "h-0 w-0 opacity-0" : "mr-4 w-11",
            )}
          >
            <span className="flex size-11 shrink-0 items-center justify-center">
              {icon}
            </span>
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-xl font-semibold">
              {/* The whole header is the button's; `action` sits above it. */}
              <button
                type="button"
                aria-expanded={open}
                aria-controls={id}
                onClick={() => setOpen((o) => !o)}
                className="cursor-pointer text-left outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50"
              >
                {title}
              </button>
            </h2>
            {hint ? (
              <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
            ) : (
              summary && (
                <Collapsible show={!open}>
                  <p className="pt-1 text-sm text-muted-foreground">{summary}</p>
                </Collapsible>
              )
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-start gap-4">
          {action && <div className="relative z-10">{action}</div>}
          <span aria-hidden className="flex size-7 items-center justify-center">
            <ChevronDown
              className={cn(
                "size-6 text-muted-foreground transition-transform duration-300 motion-reduce:transition-none",
                open && "rotate-180",
              )}
            />
          </span>
        </div>
      </div>
      <div id={id}>
        <Collapsible show={open}>
          {/* The padding is inside, so the clip leaves room for the focus rings. */}
          <div className="divide-y divide-border px-6 pt-1 pb-6 sm:px-7 sm:pb-7">
            {children}
          </div>
        </Collapsible>
      </div>
    </section>
  );
}

/**
 * A setting's save cycle: the value shown while SET is on the air (so the
 * control moves at once), the logger's answer once it comes, and the
 * logger's refusal — with the control back where it was — if it says no.
 */
function useSaving<T>(value: T | null, onSave: (v: T) => Promise<void>) {
  const t = useProDict().logger.settings;
  const [pending, setPending] = useState<{ value: T } | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(
    null,
  );
  async function commit(next: T) {
    setPending({ value: next });
    setMessage(null);
    try {
      await onSave(next);
      setMessage({ text: t.saved, bad: false });
    } catch (e) {
      setMessage(
        e instanceof SaveCancelled ? null : { text: describe(e), bad: true },
      );
    } finally {
      setPending(null);
    }
  }
  return {
    shown: pending ? pending.value : value,
    saving: pending !== null,
    message,
    commit,
  };
}

function RowStatus({
  saving,
  message,
}: {
  saving: boolean;
  message: { text: string; bad: boolean } | null;
}) {
  if (saving)
    return (
      <Loader2
        className="size-4 shrink-0 text-muted-foreground motion-safe:animate-spin"
        aria-hidden
      />
    );
  if (!message) return null;
  return message.bad ? (
    <p className="mt-2 text-xs text-destructive">{message.text}</p>
  ) : (
    <Check className="size-4 shrink-0 text-muted-foreground" aria-label={message.text} />
  );
}

function ToggleRow({
  label,
  icon,
  hint,
  value,
  onSave,
  children,
}: {
  label: string;
  /** Drawn on the title's line, left of it (Auto Stop, 2026-11-09). */
  icon?: ReactNode;
  /** A fixed line, or one that follows the switch (null: not read yet). */
  hint: string | ((on: boolean | null) => string);
  value: boolean | null;
  onSave: (on: boolean) => Promise<void>;
  /** Under the row, while the switch is on — a sensor's type (2026-11-25). */
  children?: (on: boolean) => ReactNode;
}) {
  const { shown, saving, message, commit } = useSaving(value, onSave);
  const hintText = typeof hint === "function" ? hint(shown) : hint;
  const disabled = value === null || saving;
  return (
    <div className="py-8 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-4">
        {/* The icon has a column of its own, so the hint lines up with the
            title's text rather than running under the icon. */}
        <div className="flex min-w-0 items-center gap-3">
          {icon}
          <div className="min-w-0">
            <p className="text-base font-semibold">{label}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">{hintText}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-0.5">
          {!message?.bad && <RowStatus saving={saving} message={message} />}
          <Switch
            label={label}
            checked={shown === true}
            disabled={disabled}
            onChange={(on) => void commit(on)}
          />
        </div>
      </div>
      {message?.bad && <RowStatus saving={false} message={message} />}
      {children && shown === true && children(true)}
    </div>
  );
}

/**
 * A sensor's type under its switch (by request, 2026-11-25; LINEAR_TYPE /
 * SHOCK_TYPE, firmware V20.7.2): a dropdown of the two, saved with its own
 * SET as every setting. Not drawn where the firmware did not send the key;
 * the type is kept by the logger while its channel is off, and shown again
 * when it comes back on.
 */
function SensorTypeRow({
  label,
  value,
  onSave,
}: {
  label: string;
  value: BikitSensorType | null;
  onSave: (type: BikitSensorType) => Promise<void>;
}) {
  const t = useProDict().logger.settings.linear;
  const { shown, saving, message, commit } = useSaving(value, onSave);
  if (value === null) return null;
  // Cards as Sleep Mode's, not a dropdown (by request, 2026-11-25).
  return (
    <div className="mt-5">
      <ChoiceCards
        label={`${label}: ${t.type}`}
        options={[
          {
            value: "LINEAR" as const,
            label: t.typeLinear,
            hint: t.typeLinearHint,
            icon: <LinearSensorIcon className="size-6" />,
          },
          {
            value: "INFRARED" as const,
            label: t.typeInfrared,
            hint: t.typeInfraredHint,
            icon: <InfraredSensorIcon className="size-6" />,
          },
        ]}
        shown={shown}
        saving={saving}
        disabled={saving}
        unread={false}
        onPick={(v) => void commit(v)}
      />
      {shown === "INFRARED" && (
        <p className="mt-3 text-xs text-muted-foreground">{t.infraredNote}</p>
      )}
      {message?.bad && <RowStatus saving={false} message={message} />}
    </div>
  );
}

/**
 * A switch on a card's title line that sets several keys at once — the
 * linear sensors' "both on / both off" (by request, 2026-11-22). On when
 * every one is on; a click turns them all off from there, and all on from
 * anything else. The keys go one after the other (one command on the air at
 * a time), and a refusal stops there, with the logger's reason under the
 * title — the rows then show what each key really holds.
 */
function CardToggle({
  label,
  values,
  onSave,
}: {
  label: string;
  /** Null while not read, or when the logger did not send one of them. */
  values: (boolean | null)[];
  onSave: (on: boolean) => Promise<void>;
}) {
  const known = values.every((v) => v !== null);
  const allOn = known && values.every((v) => v === true);
  const { shown, saving, message, commit } = useSaving(
    known ? allOn : null,
    onSave,
  );
  return (
    <div className="flex shrink-0 flex-col items-end">
      <div className="flex items-center gap-2">
        {!message?.bad && <RowStatus saving={saving} message={message} />}
        <Switch
          label={label}
          checked={shown === true}
          disabled={!known || saving}
          onChange={(on) => void commit(on)}
        />
      </div>
      {message?.bad && <RowStatus saving={false} message={message} />}
    </div>
  );
}

/** The track-and-thumb of the lab's switches, at a size for a settings row. */
function Switch({
  label,
  checked,
  disabled,
  dimmed = false,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  /** Drawn as disabled yet still clickable — to explain why it is locked. */
  dimmed?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      aria-disabled={dimmed || undefined}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-7 w-12 shrink-0 rounded-full transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
        checked ? "bg-foreground" : "bg-muted-foreground/30",
        disabled ? "cursor-default opacity-50" : dimmed ? "cursor-pointer opacity-50" : "cursor-pointer",
      )}
    >
      <span
        className={cn(
          "absolute top-1 left-1 size-5 rounded-full bg-background shadow-sm transition-transform",
          checked && "translate-x-5",
        )}
      />
    </button>
  );
}

/**
 * Three stops on a slide bar — 5, 10, 15 minutes. Sent when the thumb is let
 * go (or a key moves it), not on every step of a drag: each SET is a write
 * to the logger's flash.
 */
function SleepSliderRow({
  value,
  onSave,
}: {
  value: number | null;
  onSave: (minutes: number) => Promise<void>;
}) {
  const t = useProDict().logger.settings.power;
  const { shown, saving, message, commit } = useSaving(value, onSave);
  const [dragging, setDragging] = useState<number | null>(null);
  const current = dragging ?? shown ?? SLEEP_MINUTES[0];
  const index = Math.max(0, SLEEP_MINUTES.indexOf(current as 5 | 10 | 15));
  const disabled = value === null || saving;
  const finish = () => {
    if (dragging !== null && dragging !== shown) void commit(dragging);
    setDragging(null);
  };
  return (
    <div className="py-8 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-4">
        {/* Laid out as ToggleRow's icon column (2026-11-09). */}
        <div className="flex min-w-0 items-center gap-3">
          <SleepTimerIcon className="size-7 shrink-0" />
          <div className="min-w-0">
            <p className="text-base font-semibold">{t.sleepAfter}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">{t.sleepAfterHint}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-0.5">
          {!message?.bad && <RowStatus saving={saving} message={message} />}
          <span className="font-display text-lg font-semibold tabular-nums">
            {value === null ? "–" : t.minutes(current)}
          </span>
        </div>
      </div>
      <input
        type="range"
        min={0}
        max={SLEEP_MINUTES.length - 1}
        step={1}
        value={index}
        disabled={disabled}
        aria-label={t.sleepAfter}
        aria-valuetext={t.minutes(current)}
        onChange={(event) => setDragging(SLEEP_MINUTES[Number(event.target.value)])}
        onPointerUp={finish}
        onKeyUp={finish}
        onBlur={finish}
        className="mt-4 w-full cursor-pointer accent-foreground disabled:cursor-default"
      />
      <div className="mt-1 flex justify-between text-xs text-muted-foreground tabular-nums">
        {SLEEP_MINUTES.map((n) => (
          <span key={n}>{t.minutes(n)}</span>
        ))}
      </div>
      {message?.bad && <RowStatus saving={false} message={message} />}
    </div>
  );
}

/** Two or more cards to pick one from — the Sleep Mode and the Vehicle Type. */
function ChoiceRow<T extends string | boolean>({
  label,
  hint,
  icon,
  hideLabel = false,
  value,
  options,
  onSave,
}: {
  label: string;
  hint?: string;
  /** Drawn left of the label and hint (Sleep Mode, 2026-11-09). */
  icon?: ReactNode;
  /** The card's own title already says it (Vehicle Type). */
  hideLabel?: boolean;
  value: T | null;
  options: { value: T; label: string; hint: string; icon?: ReactNode }[];
  onSave: (v: T) => Promise<void>;
}) {
  const { shown, saving, message, commit } = useSaving(value, onSave);
  const disabled = value === null || saving;
  return (
    <div className="py-8 first:pt-0 last:pb-0">
      {!hideLabel && (
        // ToggleRow's icon column; the cards below keep the full width.
        <div className="mb-3 flex min-w-0 items-center gap-3">
          {icon}
          <div className="min-w-0">
            <p className="text-base font-semibold">{label}</p>
            {hint && <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>}
          </div>
        </div>
      )}
      <ChoiceCards
        label={label}
        options={options}
        shown={shown}
        saving={saving}
        disabled={disabled}
        unread={value === null}
        onPick={(v) => void commit(v)}
      />
      {message?.bad && <RowStatus saving={false} message={message} />}
    </div>
  );
}

/** The cards of a choice — Sleep Mode's, the vehicle's, a sensor's type. */
function ChoiceCards<T extends string | boolean>({
  label,
  options,
  shown,
  saving,
  disabled,
  unread,
  onPick,
}: {
  label: string;
  options: { value: T; label: string; hint: string; icon?: ReactNode }[];
  shown: T | null;
  saving: boolean;
  disabled: boolean;
  unread: boolean;
  onPick: (v: T) => void;
}) {
  return (
      <div role="radiogroup" aria-label={label} className="grid gap-3 sm:grid-cols-2">
        {options.map((o) => {
          const active = shown === o.value;
          return (
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => !active && onPick(o.value)}
              className={cn(
                // Top-aligned: a button centres its content, which sank the
                // title of the card with the shorter line.
                "flex flex-col justify-start rounded-[20px] border p-4 text-left transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
                active
                  ? "border-foreground bg-muted"
                  : "border-border hover:border-muted-foreground/40",
                disabled ? "cursor-default" : "cursor-pointer",
                unread && "opacity-50",
              )}
            >
              {o.icon && <span className="mb-3 block text-foreground">{o.icon}</span>}
              <span className="flex items-center justify-between gap-2">
                <span className="text-base font-semibold">{o.label}</span>
                {active &&
                  (saving ? (
                    <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
                  ) : (
                    <Check className="size-4" aria-hidden />
                  ))}
              </span>
              <span className="mt-0.5 block text-sm text-muted-foreground">{o.hint}</span>
            </button>
          );
        })}
      </div>
  );
}

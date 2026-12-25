"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Download, ImagePlus, Share2, X } from "lucide-react";
import { CLICKABLE_CARD_HOVER } from "@/lib/card-styles";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  useLoadedSession,
  useSessionPerfectRun,
  useSessionTrackFigures,
} from "@/components/imu-session-data";
import { useProDict, useProLocale } from "@/components/pro-locale";
import { buildShareData, sharePerfect } from "@/lib/imu/share-figures";
import {
  coverPhoto,
  drawShareOverlay,
  drawSharePhoto,
  loadSharePhoto,
  renderShareImage,
  SHARE_FRAME,
  SHARE_STYLES,
  type ShareOverlay,
  type SharePhoto,
  type ShareStyle,
} from "@/lib/imu/share-overlay";

/** What stands for the transparency under the preview: a mid grey, so the
 * white of the overlay reads as it would on a photo, in both themes. */
const CHECKERBOARD = {
  backgroundColor: "#7c8087",
  backgroundImage:
    "repeating-conic-gradient(#6f737a 0% 25%, transparent 0% 50%)",
  backgroundSize: "24px 24px",
};

/** The overlay on the page's own font, once the browser has it: a canvas
 * drawn before that would be set in the fallback, and stay so. */
function usePageFont(): string | null {
  const [family, setFamily] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const css = getComputedStyle(document.body).fontFamily;
    void Promise.all(
      [500, 600].map((weight) => document.fonts.load(`${weight} 48px ${css}`)),
    )
      .catch(() => {})
      .then(() => {
        if (live) setFamily(css);
      });
    return () => {
      live = false;
    };
  }, []);
  return family;
}

function OverlayPreview({
  overlay,
  label,
}: {
  overlay: ShareOverlay;
  label: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    drawShareOverlay(ctx, overlay);
  }, [overlay]);
  return (
    <canvas
      ref={ref}
      width={SHARE_FRAME.width}
      height={SHARE_FRAME.height}
      role="img"
      aria-label={label}
      className="pointer-events-none absolute inset-0 size-full"
    />
  );
}

/** How far an arrow key moves the photo, as a share of what is cut off. */
const KEY_STEP = 0.05;

/** The photo under the overlay, on a canvas of its own so moving it does
 * not redraw the filter. Dragged, or moved with the arrows, to choose what
 * the 9:16 frame keeps of it. */
function PhotoLayer({
  photo,
  label,
  onMove,
}: {
  photo: SharePhoto;
  label: string;
  onMove: (x: number, y: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ id: number; x: number; y: number } | null>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (ctx) drawSharePhoto(ctx, photo);
  }, [photo]);
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return (
    <canvas
      ref={ref}
      width={SHARE_FRAME.width}
      height={SHARE_FRAME.height}
      tabIndex={0}
      role="img"
      aria-label={label}
      className="absolute inset-0 size-full cursor-grab touch-none outline-none focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing"
      onPointerDown={(e) => {
        if (dragRef.current) return;
        dragRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const drag = dragRef.current;
        if (!drag || drag.id !== e.pointerId) return;
        const { overX, overY } = coverPhoto(photo, {
          width: e.currentTarget.clientWidth,
          height: e.currentTarget.clientHeight,
        });
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        drag.x = e.clientX;
        drag.y = e.clientY;
        onMove(
          overX > 1 ? clamp(photo.x - dx / overX) : photo.x,
          overY > 1 ? clamp(photo.y - dy / overY) : photo.y,
        );
      }}
      onPointerUp={() => {
        dragRef.current = null;
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
      onKeyDown={(e) => {
        const step = {
          ArrowLeft: [-KEY_STEP, 0],
          ArrowRight: [KEY_STEP, 0],
          ArrowUp: [0, -KEY_STEP],
          ArrowDown: [0, KEY_STEP],
        }[e.key];
        if (!step) return;
        e.preventDefault();
        onMove(clamp(photo.x + step[0]), clamp(photo.y + step[1]));
      }}
    />
  );
}

/** Let the photo settle this long before making the file again, ms: a drag
 * changes it at every move. */
const PHOTO_SETTLE_MS = 250;

/** The dialog's body, mounted while it is open: reading the figures takes
 * the report's own pass over the recording. */
function ShareBody({ sessionId, name, title, date, ...options }: ShareProps) {
  const session = useLoadedSession();
  const locale = useProLocale();
  const t = useProDict().sessions.share;
  const fontFamily = usePageFont();
  const [style, setStyle] = useState<ShareStyle>("minimal");
  const { runMs, forkTravelMm, shockStrokeMm } = options;
  const track = useSessionTrackFigures();
  const trackLengthM = track?.lengthM ?? null;
  const trackDropM = track?.dropM ?? null;

  const data = useMemo(
    () =>
      session &&
      buildShareData(session, {
        locale,
        runMs,
        forkTravelMm,
        shockStrokeMm,
        trackLengthM,
        trackDropM,
      }),
    [
      session,
      locale,
      runMs,
      forkTravelMm,
      shockStrokeMm,
      trackLengthM,
      trackDropM,
    ],
  );
  // The other runs' files may still be on their way when the dialog opens.
  const perfectState = useSessionPerfectRun();
  const perfect = useMemo(
    () =>
      perfectState?.status === "ready"
        ? sharePerfect(perfectState, sessionId, locale)
        : null,
    [perfectState, sessionId, locale],
  );
  /** Why the Perfect Run filter cannot be chosen, or null when it can. */
  const perfectMissing = perfect
    ? null
    : !perfectState
      ? t.perfect.noTrack
      : perfectState.status === "loading"
        ? t.perfect.loading
        : perfectState.status === "unavailable" &&
            perfectState.reason === "needsTwo"
          ? t.perfect.needsTwo
          : t.perfect.noSectors;

  const overlay = useMemo<ShareOverlay | null>(
    () =>
      data && fontFamily
        ? {
            style,
            data,
            title,
            date,
            labels: t.figures,
            traceLabels: t.traces,
            perfect,
            perfectLabels: t.perfect,
            fontFamily,
          }
        : null,
    [data, fontFamily, style, title, date, t, perfect],
  );

  const [photo, setPhoto] = useState<SharePhoto | null>(null);
  const [photoFailed, setPhotoFailed] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  async function pickPhoto(picked: File) {
    setPhotoFailed(false);
    try {
      setPhoto(await loadSharePhoto(picked));
    } catch {
      setPhotoFailed(true);
    }
  }

  // The file is made as soon as the filter is chosen, not on the press: iOS
  // only opens the share sheet straight from a tap, and a PNG this size
  // takes longer than it allows.
  const [made, setMade] = useState<{
    overlay: ShareOverlay;
    photo: SharePhoto | null;
    file: File | null;
  } | null>(null);
  useEffect(() => {
    if (!overlay) return;
    let live = true;
    const safeName = name.replace(/[\\/:*?"<>|\s]+/g, "-") || "bikit";
    const timer = setTimeout(
      () =>
        renderShareImage(overlay, photo).then(
          (blob) => {
            if (!live) return;
            const extension = blob.type === "image/jpeg" ? "jpg" : "png";
            const file = new File(
              [blob],
              `${safeName}-${overlay.style}.${extension}`,
              { type: blob.type },
            );
            setMade({ overlay, photo, file });
          },
          () => {
            if (live) setMade({ overlay, photo, file: null });
          },
        ),
      photo ? PHOTO_SETTLE_MS : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [overlay, photo, name]);
  const current =
    made?.overlay === overlay && made.photo === photo ? made : null;
  const file = current?.file ?? null;
  const canShare =
    file != null &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [file] });
  const [shareFailed, setShareFailed] = useState(false);

  function download() {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    // Revoked after the click has been handed to the browser.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  async function share() {
    if (!file) return;
    setShareFailed(false);
    try {
      await navigator.share({ files: [file] });
    } catch (error) {
      // Closing the sheet is a choice, not a failure.
      if (error instanceof DOMException && error.name === "AbortError") return;
      setShareFailed(true);
    }
  }

  return (
    <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-7">
      <div
        className="relative mx-auto aspect-[9/16] h-[min(56dvh,480px)] overflow-hidden rounded-[16px] sm:h-[min(74dvh,600px)]"
        style={CHECKERBOARD}
      >
        {photo && (
          <PhotoLayer
            photo={photo}
            label={t.photo.move}
            onMove={(x, y) => setPhoto((p) => p && { ...p, x, y })}
          />
        )}
        {overlay && (
          <OverlayPreview
            overlay={overlay}
            label={t.preview(t.styles[style].name)}
          />
        )}
        {/* In the frame's foot, which every filter leaves empty. */}
        <div className="absolute inset-x-0 bottom-3 flex justify-center gap-2">
          <button
            type="button"
            onClick={() => photoInputRef.current?.click()}
            className="flex h-11 cursor-pointer items-center gap-2 rounded-full bg-[#101014]/85 px-4 text-sm font-medium text-white outline-none transition-colors hover:bg-[#101014] focus-visible:ring-3 focus-visible:ring-ring"
          >
            <ImagePlus className="size-4" aria-hidden />
            {photo ? t.photo.change : t.photo.add}
          </button>
          {photo && (
            <button
              type="button"
              aria-label={t.photo.remove}
              title={t.photo.remove}
              onClick={() => setPhoto(null)}
              className="flex size-11 cursor-pointer items-center justify-center rounded-full bg-[#101014]/85 text-white outline-none transition-colors hover:bg-[#101014] focus-visible:ring-3 focus-visible:ring-ring"
            >
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const picked = e.target.files?.[0];
            // Cleared, so the same photo can be picked again.
            e.target.value = "";
            if (picked) void pickPhoto(picked);
          }}
        />
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <div
          role="radiogroup"
          aria-label={t.pick}
          className="grid grid-cols-2 gap-2 sm:grid-cols-1"
        >
          {SHARE_STYLES.map((id) => {
            const missing = id === "perfect" ? perfectMissing : null;
            return (
              <label
                key={id}
                className={cn(
                  "flex min-h-11 flex-col justify-center rounded-[14px] border px-2 py-2.5 text-center has-focus-visible:ring-3 has-focus-visible:ring-ring/50 sm:px-4 sm:py-3.5 sm:text-left",
                  missing
                    ? "border-border text-muted-foreground"
                    : style === id
                      ? "cursor-pointer border-foreground ring-1 ring-foreground"
                      : cn(
                          "cursor-pointer border-border",
                          CLICKABLE_CARD_HOVER,
                        ),
                )}
              >
                <input
                  type="radio"
                  name="share-style"
                  value={id}
                  checked={style === id}
                  disabled={missing != null}
                  onChange={() => setStyle(id)}
                  className="sr-only"
                />
                <span className="text-sm font-semibold sm:text-base">
                  {t.styles[id].name}
                </span>
                {/* On a phone the names alone, but for why one is off. */}
                <span
                  className={cn(
                    "mt-0.5 text-muted-foreground sm:block sm:text-sm",
                    missing ? "text-xs" : "hidden",
                  )}
                >
                  {missing ?? t.styles[id].description}
                </span>
              </label>
            );
          })}
        </div>

        <div className="flex flex-col gap-2 sm:mt-auto">
          {canShare && (
            <Button variant="inverted" className="w-full" onClick={share}>
              <Share2 aria-hidden />
              {t.share}
            </Button>
          )}
          <Button
            variant={canShare ? "ghost" : "inverted"}
            className="w-full"
            disabled={!file}
            onClick={download}
          >
            <Download aria-hidden />
            {!current ? t.preparing : photo ? t.downloadPhoto : t.download}
          </Button>
          {(photoFailed || shareFailed || (current && !file)) && (
            <p role="alert" className="text-center text-sm text-destructive">
              {photoFailed
                ? t.photo.failed
                : shareFailed
                  ? t.shareFailed
                  : t.renderFailed}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

interface ShareProps {
  /** Which of the Perfect Run's sectors are this session's. */
  sessionId: string;
  /** The session's name, for the file's. */
  name: string;
  /** What the overlay is headed with: the track, the bike or the session. */
  title: string;
  /** The day, already written in the reader's language. */
  date: string;
  /** The run's time when a track's lines set the trim. */
  runMs: number | null;
  /** The setup's travels, for the suspension's use. */
  forkTravelMm: number | null;
  shockStrokeMm: number | null;
}

/**
 * "Share", among the session's doors (2026-12-23): the recording's figures
 * as a transparent picture to lay over a photo or a video — four filters,
 * a preview, and the PNG handed to the device's share sheet or downloaded.
 * Waits for the recording: every figure is read from it.
 */
export function ImuSessionShare(props: ShareProps) {
  const session = useLoadedSession();
  const t = useProDict().sessions.share;
  return (
    <Dialog>
      {/* The icon alone, with no outline (by request, 2026-12-23: something
          discreet); the box keeps the row's height for a finger. */}
      <DialogTrigger
        disabled={!session}
        aria-label={t.title}
        title={t.title}
        className="inline-flex h-[50px] w-11 shrink-0 cursor-pointer items-center justify-center rounded-[14px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
      >
        <Share2 className="size-[18px]" strokeWidth={2} aria-hidden />
      </DialogTrigger>
      <DialogContent className="max-w-[calc(100%-1.5rem)] p-5 sm:max-w-[760px] sm:p-7">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription className="hidden sm:block">
            {t.description}
          </DialogDescription>
        </DialogHeader>
        <ShareBody {...props} />
      </DialogContent>
    </Dialog>
  );
}

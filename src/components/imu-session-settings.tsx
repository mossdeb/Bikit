"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Pencil, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ConfirmActionButton } from "@/components/delete-confirm-button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { useProDict } from "@/components/pro-locale";
import {
  ImuSessionDetailsFields,
  type BikeOption,
} from "@/components/imu-session-details-fields";
import { deleteImuSession, updateImuSession } from "@/lib/actions/imu";
import { setImuSessionTrack } from "@/lib/actions/imu-tracks";
import {
  groupFormValid,
  groupRefFromForm,
  type ImuGroupOption,
} from "@/lib/imu/groups";
import { bikeFormValid, bikeRefFromForm } from "@/lib/imu/bike-ref";

/**
 * The session's settings, behind the three dots in the identity card's
 * corner: the name, the rider, the bike and the group — the same fields
 * the import dialog asks for, because they are the same facts, and a fact
 * typed wrong at import should be fixable without importing again. And the
 * run's track (by request, 2026-12-21), the one the track editor sets:
 * chosen here it is chosen by hand, so the automatic pick never replaces
 * it — "No track" included.
 * Deleting lives here too, at the foot and behind its own confirmation:
 * it is a setting of this session, and the list's trash can is a long
 * way from the page you are looking at.
 *
 * Errors are written into the dialog, never toasted — the garage rule.
 */
export function ImuSessionSettings({
  sessionId,
  name,
  riderName,
  bikeId,
  bikes,
  groupId,
  groups,
  riderDefault,
  riders,
  storagePath,
  canDownload,
  engineFilter,
  trackId,
  tracks,
}: {
  /** The run's track, null for none. */
  trackId: string | null;
  /** The tracks this run may pass, and its own, to pick from. */
  tracks: { id: string; name: string }[];
  /** The engine noise filter's state, off unless the rider turned it on. */
  engineFilter: boolean;
  sessionId: string;
  name: string;
  riderName: string | null;
  bikeId: string | null;
  bikes: BikeOption[];
  groupId: string | null;
  /** Where the recording sits in the imu-sessions bucket, for the download. */
  storagePath: string;
  /** Whether the account is shown the download (canDownloadRecordings). */
  canDownload: boolean;
  /** The account's groups, newest first. */
  groups: ImuGroupOption[];
  /** The account's own name — what a blank rider becomes on save. */
  riderDefault: string;
  /** The riders the account's sessions know, most recent first. */
  riders: string[];
}) {
  const router = useRouter();
  const t = useProDict();
  const [open, setOpen] = useState(false);
  const [draftName, setDraftName] = useState(name);
  const [draftRider, setDraftRider] = useState(riderName ?? "");
  const [draftBike, setDraftBike] = useState(bikeId ?? "");
  const [newBikeName, setNewBikeName] = useState("");
  const [draftGroup, setDraftGroup] = useState(groupId ?? "");
  const [newGroupName, setNewGroupName] = useState("");
  const [draftFilter, setDraftFilter] = useState(engineFilter);
  const [draftTrack, setDraftTrack] = useState(trackId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setDraftName(name);
    setDraftRider(riderName ?? "");
    setDraftBike(bikeId ?? "");
    setNewBikeName("");
    setDraftGroup(groupId ?? "");
    setNewGroupName("");
    setDraftFilter(engineFilter);
    setDraftTrack(trackId ?? "");
    setBusy(false);
    setError(null);
  }

  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  // ".bkt" or ".json": what the parser found on import, kept in the path.
  const fileExtension = storagePath.split(".").pop()?.toLowerCase() ?? "bkt";

  async function download() {
    if (downloading) return;
    setDownloading(true);
    setDownloadError(null);
    const supabase = createClient();
    const { data, error: downloadFailure } = await supabase.storage
      .from("imu-sessions")
      .download(storagePath);
    setDownloading(false);
    if (downloadFailure || !data) {
      setDownloadError(
        t.sessions.settings.downloadFailed(
          downloadFailure?.message ?? t.sessions.settings.noStorageResponse,
        ),
      );
      return;
    }
    // The session's name as the file name, minus what a file system rejects.
    const safeName =
      name.replace(/[\\/:*?"<>|]+/g, "_").trim() ||
      t.sessions.settings.fileFallbackName;
    const url = URL.createObjectURL(data);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${safeName}.${fileExtension}`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    // Revoked after the click has been handed to the browser.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  const dirty =
    draftName.trim() !== name ||
    (draftRider.trim() || null) !== (riderName ?? null) ||
    (draftBike || null) !== (bikeId ?? null) ||
    (draftGroup || null) !== (groupId ?? null) ||
    draftFilter !== engineFilter ||
    (draftTrack || null) !== (trackId ?? null);
  const valid =
    draftName.trim().length > 0 &&
    groupFormValid(draftGroup, newGroupName) &&
    bikeFormValid(draftBike, newBikeName);

  async function save() {
    if (busy || !valid) return;
    setBusy(true);
    setError(null);
    const result = await updateImuSession({
      sessionId,
      name: draftName,
      riderName: draftRider,
      bike: bikeRefFromForm(draftBike, newBikeName),
      group: groupRefFromForm(draftGroup, newGroupName),
      engineFilter: draftFilter,
    });
    if (result.status === "error") {
      setBusy(false);
      setError(result.message);
      return;
    }
    // The track has its own action (the track editor's): only when it
    // changed, so saving a name does not make the automatic pick a hand one.
    if ((draftTrack || null) !== (trackId ?? null)) {
      const tracked = await setImuSessionTrack({
        sessionId,
        trackId: draftTrack || null,
        byHand: true,
      });
      if (tracked.status === "error") {
        setBusy(false);
        setError(tracked.message);
        return;
      }
    }
    setOpen(false);
    setBusy(false);
    router.refresh();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) reset();
      }}
    >
      {/* A square door beside the report, with a pencil (by request,
          2026-10-26, from a mockup) — it was three dots in the card's
          corner. Outlined like the doors it stands with. */}
      <DialogTrigger
        aria-label={t.sessions.settings.title}
        title={t.sessions.settings.title}
        className="inline-flex size-[50px] shrink-0 cursor-pointer items-center justify-center rounded-[14px] border border-border bg-card transition-colors hover:bg-[#F7F7F7] dark:hover:bg-muted/50"
      >
        <Pencil className="size-[18px]" strokeWidth={2.1} />
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.sessions.settings.title}</DialogTitle>
          <DialogDescription className="mt-1">
            {t.sessions.settings.description}
          </DialogDescription>
        </DialogHeader>

        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <ImuSessionDetailsFields
            idPrefix="settings"
            name={draftName}
            onNameChange={setDraftName}
            rider={draftRider}
            onRiderChange={setDraftRider}
            riderDefault={riderDefault}
            riders={riders}
            bikeId={draftBike}
            onBikeIdChange={setDraftBike}
            bikes={bikes}
            newBikeName={newBikeName}
            onNewBikeNameChange={setNewBikeName}
            groups={groups}
            groupId={draftGroup}
            onGroupIdChange={setDraftGroup}
            newGroupName={newGroupName}
            onNewGroupNameChange={setNewGroupName}
          />

          <div className="space-y-1.5">
            <Label htmlFor="settings-track">{t.sessions.settings.track}</Label>
            <NativeSelect
              id="settings-track"
              value={draftTrack}
              onChange={(event) => setDraftTrack(event.target.value)}
            >
              <option value="">{t.sessions.settings.noTrack}</option>
              {tracks.map((track) => (
                <option key={track.id} value={track.id}>
                  {track.name}
                </option>
              ))}
            </NativeSelect>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              checked={draftFilter}
              onChange={(e) => setDraftFilter(e.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-foreground"
            />
            <span>
              <span className="block text-sm font-medium">
                {t.sessions.settings.engineFilter}
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                {t.sessions.settings.engineFilterHint}
              </span>
            </span>
          </label>
          <Button
            type="submit"
            className="w-full"
            variant="inverted"
            disabled={busy || !dirty || !valid}
          >
            {busy ? t.common.saving : t.common.save}
          </Button>
        </form>

        {/* The recording itself, as it was stored — the .BKT the logger
            wrote, or the exporter's JSON — straight from Storage, where RLS
            already limits it to the owner. Fetched into a blob and handed to
            the browser as a download named after the session; a signed URL
            would also work, but would put the file's address in the page.
            Not shown to the beta accounts (2026-10-23). */}
        {canDownload && (
          <div className="border-t border-border pt-4">
            <button
              type="button"
              disabled={downloading}
              onClick={download}
              className="flex w-full items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
            >
              <Download className="size-4" />
              {downloading
                ? t.sessions.settings.preparing
                : t.sessions.settings.download(fileExtension.toUpperCase())}
            </button>
            {downloadError && (
              <p className="mt-2 text-center text-sm text-destructive">
                {downloadError}
              </p>
            )}
          </div>
        )}

        {/* The danger zone, under a rule, with its own confirmation. On
            success the page under this dialog no longer exists, so the
            list is where to land. */}
        <div className="border-t border-border pt-4">
          <ConfirmActionButton
            title={t.sessions.deleteSession.title}
            description={t.sessions.deleteSession.description(name)}
            confirmLabel={t.common.delete}
            cancelLabel={t.common.cancel}
            triggerAriaLabel={t.sessions.deleteSession.aria(name)}
            triggerClassName="flex w-full items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium text-destructive transition-colors hover:bg-destructive/10"
            triggerContent={
              <>
                <Trash2 className="size-4" />
                {t.sessions.deleteSession.trigger}
              </>
            }
            action={async () => {
              const result = await deleteImuSession(sessionId);
              if (result.status === "error") {
                setError(result.message);
                return;
              }
              router.push("/pro");
            }}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

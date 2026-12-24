"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useAdminUi } from "@/components/admin-ui";
import { useProDict } from "@/components/pro-locale";
import { createClient } from "@/lib/supabase/client";
import { safeFileName, sessionFileNames } from "@/lib/imu/session-files";
import { saveBytes } from "@/lib/save-bytes";
import { zipStored } from "@/lib/zip";

/** Files fetched at once: quicker than one by one, without a group of forty
 * opening forty requests. */
const PARALLEL = 4;

/**
 * Several sessions' recordings in one ZIP, as they were stored (by request,
 * 2026-12-24): a group's, from its line, or the selected ones, from the bar.
 * Dev info only. RLS limits both the rows and the files to their owner. If
 * any file fails nothing is saved: a ZIP with a session missing would pass
 * for a whole one.
 */
export function SessionsDownloadButton({
  sessionIds,
  zipName,
  iconOnly = false,
  label,
  onError,
}: {
  sessionIds: string[];
  /** The ZIP's name, without the extension. */
  zipName: string;
  iconOnly?: boolean;
  label: string;
  /** Where the caller shows a failure; null clears it. */
  onError: (message: string | null) => void;
}) {
  const admin = useAdminUi();
  const t = useProDict().sessions;
  const [done, setDone] = useState<number | null>(null);
  if (!admin) return null;
  const busy = done !== null;

  async function run() {
    if (busy) return;
    onError(null);
    setDone(0);
    try {
      const supabase = createClient();
      const { data: rows, error } = await supabase
        .from("imu_sessions")
        .select("id, name, storage_path")
        .in("id", sessionIds);
      if (error) throw new Error(error.message);
      const byId = new Map((rows ?? []).map((row) => [row.id, row]));
      const sessions = sessionIds.map((id) => {
        const row = byId.get(id);
        if (!row) throw new Error(t.actions.sessionNotFound);
        return { name: row.name, storagePath: row.storage_path };
      });

      const bytes: Uint8Array[] = new Array(sessions.length);
      let next = 0;
      let failed = false;
      const worker = async () => {
        while (!failed && next < sessions.length) {
          const i = next++;
          const { data, error: failure } = await supabase.storage
            .from("imu-sessions")
            .download(sessions[i].storagePath);
          if (failure || !data) {
            failed = true;
            throw new Error(
              `${sessions[i].name}: ${failure?.message ?? t.settings.noStorageResponse}`,
            );
          }
          bytes[i] = new Uint8Array(await data.arrayBuffer());
          setDone((n) => (n ?? 0) + 1);
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(PARALLEL, sessions.length) }, worker),
      );

      const names = sessionFileNames(sessions, t.settings.fileFallbackName);
      saveBytes(
        zipStored(names.map((name, i) => ({ name, bytes: bytes[i] }))),
        `${safeFileName(zipName, t.settings.fileFallbackName)}.zip`,
        "application/zip",
      );
    } catch (e) {
      onError(t.download.failed(e instanceof Error ? e.message : String(e)));
    } finally {
      setDone(null);
    }
  }

  const progress = busy ? `${done}/${sessionIds.length}` : null;
  if (iconOnly)
    return (
      <button
        type="button"
        onClick={() => void run()}
        disabled={busy}
        aria-label={label}
        title={label}
        className={cn(
          "flex h-10 min-w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-default",
          busy && "px-2 text-sm tabular-nums",
        )}
      >
        {progress ?? <Download className="size-4" aria-hidden />}
      </button>
    );
  return (
    <Button
      type="button"
      variant="secondary"
      disabled={busy || sessionIds.length === 0}
      onClick={() => void run()}
    >
      <Download className="size-4" aria-hidden />
      <span className="tabular-nums">{progress ?? label}</span>
    </Button>
  );
}

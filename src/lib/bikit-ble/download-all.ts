import type { ZipFile } from "@/lib/zip";
import type { BikitFileEntry } from "./protocol";

/** "Download all", as far as it got (2026-12-24): what arrived and was
 * checked is kept, so a retry asks only for the rest. */
export interface FileBatch {
  files: BikitFileEntry[];
  /** The validated bytes, by the file's key. */
  done: Map<string, Uint8Array>;
  failed: { file: BikitFileEntry; message: string }[];
}

/**
 * The files one after the other, each only after the one before it ended;
 * one that fails does not stop the others. `download` resolves only with
 * bytes already checked (size and CRC32, BikitDevice.download).
 */
export async function downloadAll(
  files: BikitFileEntry[],
  download: (file: BikitFileEntry) => Promise<ArrayBuffer>,
  {
    done: before,
    onFile,
  }: {
    done?: ReadonlyMap<string, Uint8Array>;
    onFile?: (file: BikitFileEntry, index: number) => void;
  } = {},
): Promise<FileBatch> {
  const done = new Map(before);
  const failed: FileBatch["failed"] = [];
  for (const [index, file] of files.entries()) {
    if (done.has(file.key)) continue;
    onFile?.(file, index);
    try {
      done.set(file.key, new Uint8Array(await download(file)));
    } catch (e) {
      failed.push({ file, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return { files, done, failed };
}

/** The batch's validated files for the ZIP, under their names on the card. */
export function batchZipFiles(batch: FileBatch): ZipFile[] {
  const taken = new Set<string>();
  return batch.files.flatMap((file) => {
    const bytes = batch.done.get(file.key);
    if (!bytes) return [];
    let name = file.name ?? `${file.key}.bin`;
    if (taken.has(name.toUpperCase())) name = `${file.key}_${name}`;
    taken.add(name.toUpperCase());
    return [{ name, bytes }];
  });
}

/** A name a file system takes: what it rejects becomes "_". */
export function safeFileName(name: string, fallback: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, "_").trim() || fallback;
}

/**
 * The name each session's file gets inside the ZIP: the session's own, with
 * the extension it was stored with. Two sessions may share a name, and a ZIP
 * with two entries alike loses one when opened, so the second is "R0213 (2)"
 * — compared without case, as macOS and Windows do.
 */
export function sessionFileNames(
  sessions: { name: string; storagePath: string }[],
  fallback: string,
): string[] {
  const used = new Set<string>();
  return sessions.map(({ name, storagePath }) => {
    const extension = storagePath.split(".").pop()?.toLowerCase() ?? "bkt";
    const base = safeFileName(name, fallback);
    let file = `${base}.${extension}`;
    for (let n = 2; used.has(file.toLowerCase()); n++)
      file = `${base} (${n}).${extension}`;
    used.add(file.toLowerCase());
    return file;
  });
}

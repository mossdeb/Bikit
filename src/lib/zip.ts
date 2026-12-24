import { crc32 } from "@/lib/imu/bkt";

export interface ZipFile {
  name: string;
  bytes: Uint8Array;
}

/**
 * A ZIP of the files as they are, uncompressed ("stored"): the logger's
 * files are few and small, and their bytes are evidence, so nothing is
 * gained by a library that packs them (2026-12-24). Names in UTF-8, one
 * date for all. No ZIP64: far under 4 GB.
 */
export function zipStored(files: ZipFile[], at = new Date()): Uint8Array<ArrayBuffer> {
  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1);
  const date =
    (Math.max(0, at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  const entries = files.map((f) => ({
    name: new TextEncoder().encode(f.name),
    bytes: f.bytes,
    crc: crc32(f.bytes),
  }));
  const localSize = entries.reduce((n, e) => n + 30 + e.name.length + e.bytes.length, 0);
  const centralSize = entries.reduce((n, e) => n + 46 + e.name.length, 0);
  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  /** The fields both headers share, from "version needed" on. */
  const common = (p: number, e: (typeof entries)[number]) => {
    view.setUint16(p, 20, true); // version needed
    view.setUint16(p + 2, 0x0800, true); // UTF-8 names
    view.setUint16(p + 4, 0, true); // stored
    view.setUint16(p + 6, time, true);
    view.setUint16(p + 8, date, true);
    view.setUint32(p + 10, e.crc, true);
    view.setUint32(p + 14, e.bytes.length, true);
    view.setUint32(p + 18, e.bytes.length, true);
    view.setUint16(p + 22, e.name.length, true);
  };
  let local = 0;
  let central = localSize;
  for (const e of entries) {
    view.setUint32(central, 0x02014b50, true);
    view.setUint16(central + 4, 20, true); // version made by
    common(central + 6, e);
    view.setUint32(central + 42, local, true);
    out.set(e.name, central + 46);
    central += 46 + e.name.length;

    view.setUint32(local, 0x04034b50, true);
    common(local + 4, e);
    out.set(e.name, local + 30);
    out.set(e.bytes, local + 30 + e.name.length);
    local += 30 + e.name.length + e.bytes.length;
  }
  view.setUint32(central, 0x06054b50, true);
  view.setUint16(central + 8, entries.length, true);
  view.setUint16(central + 10, entries.length, true);
  view.setUint32(central + 12, centralSize, true);
  view.setUint32(central + 16, localSize, true);
  return out;
}

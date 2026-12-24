import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { zipStored } from "./zip";

describe("zipStored", () => {
  it("lays out one entry per file, and ends where the directory says", () => {
    const zip = zipStored([
      { name: "BIKIT.LOG", bytes: new TextEncoder().encode("hello") },
      { name: "BENCH.CAB", bytes: new Uint8Array(0) },
    ]);
    const view = new DataView(zip.buffer);
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    const central = view.getUint32(end + 16, true);
    expect(central + view.getUint32(end + 12, true)).toBe(end);
    expect(view.getUint32(central, true)).toBe(0x02014b50);
    // CRC32 of "hello".
    expect(view.getUint32(central + 16, true)).toBe(0x3610a686);
  });

  // The system's own unzip, where there is one, as the outside judge.
  const hasUnzip = (() => {
    try {
      execFileSync("unzip", ["-v"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  })();
  it.skipIf(!hasUnzip)("opens in unzip, byte for byte", () => {
    const dir = mkdtempSync(join(tmpdir(), "bikit-zip-"));
    try {
      const bytes = Uint8Array.from({ length: 3000 }, (_, i) => (i * 31) & 0xff);
      writeFileSync(
        join(dir, "a.zip"),
        zipStored([
          { name: "BIKIT.CAL", bytes },
          { name: "BENCH.CAB", bytes: new Uint8Array(0) },
        ]),
      );
      execFileSync("unzip", ["-q", "a.zip"], { cwd: dir });
      expect(new Uint8Array(readFileSync(join(dir, "BIKIT.CAL")))).toEqual(bytes);
      expect(readFileSync(join(dir, "BENCH.CAB")).length).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

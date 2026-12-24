import { describe, expect, it } from "vitest";
import { safeFileName, sessionFileNames } from "@/lib/imu/session-files";

describe("sessionFileNames", () => {
  it("keeps the session's name and the stored extension", () => {
    expect(
      sessionFileNames(
        [
          { name: "R0213", storagePath: "u/a.bkt" },
          { name: "Old", storagePath: "u/b.JSON" },
        ],
        "session",
      ),
    ).toEqual(["R0213.bkt", "Old.json"]);
  });

  it("never repeats a name, whatever its case", () => {
    expect(
      sessionFileNames(
        [
          { name: "Run", storagePath: "a.bkt" },
          { name: "run", storagePath: "b.bkt" },
          { name: "Run (2)", storagePath: "c.bkt" },
        ],
        "session",
      ),
    ).toEqual(["Run.bkt", "run (2).bkt", "Run (2) (2).bkt"]);
  });

  it("drops what a file system rejects and falls back when empty", () => {
    expect(safeFileName("a/b:c", "session")).toBe("a_b_c");
    expect(safeFileName("  ", "session")).toBe("session");
  });
});

import { describe, expect, it } from "vitest";
import { pickTrack, type TimedRun } from "./timed-track";

/** A track the run passes, covering `ms` of it. */
const passed = (name: string, ms = 180_000) => ({
  track: { id: name, name },
  runs: [{ durationMs: ms } as TimedRun],
});

describe("pickTrack", () => {
  it("keeps the track the run's name names", () => {
    expect(
      pickTrack(
        [passed("Casa Velha"), passed("Casa DH race")],
        "R0108 - casa velha",
      )?.id,
    ).toBe("Casa Velha");
  });

  it("gives a run named after a track to its newer version", () => {
    const tracks = [passed("Porno Dave", 190_000), passed("Porno Dave - 2.0")];
    expect(pickTrack(tracks, "R0050 - Porno Dave - Run 2")?.id).toBe(
      "Porno Dave - 2.0",
    );
    expect(
      pickTrack([passed("Javaly"), passed("Javaly 2.0")], "R0077 - Javaly")?.id,
    ).toBe("Javaly 2.0");
  });

  it("takes the highest version, read as written", () => {
    expect(
      pickTrack(
        [passed("Javaly"), passed("Javaly 2.0"), passed("Javaly 3")],
        "R0077 - Javaly",
      )?.id,
    ).toBe("Javaly 3");
  });

  it("does not take a longer name for a version", () => {
    expect(
      pickTrack(
        [
          passed("Passarinhos-RoadGap"),
          passed("Passarinhos-RoadGap-XdreamRoadGap"),
        ],
        "R0300 - Passarinhos-RoadGap",
      )?.id,
    ).toBe("Passarinhos-RoadGap");
  });

  it("keeps the old track when the run does not pass the new one", () => {
    expect(pickTrack([passed("Javaly")], "R0077 - Javaly")?.id).toBe("Javaly");
  });
});

"use client";

import { createContext, useContext } from "react";
import type { ImuSessionData } from "@/lib/imu/format";
import type { PerfectRunState } from "@/components/imu-perfect-run";

/** The loaded recording, for what the page's header shows of it: the
 * header is the server page's, handed in as a prop, but it renders inside
 * the analysis component's tree, so a context reaches it once the file is
 * read. Its own module so the header's pieces (the setup dialog, the file
 * badges) can read it without importing the analysis. */
export const SessionDataContext = createContext<ImuSessionData | null>(null);

/** The run's ground and drop as the track's card prints them, for the share
 * dialog to print the same. */
export interface SessionTrackFigures {
  lengthM: number | null;
  /** Height lost from the start line to the finish; negative on a climb. */
  dropM: number | null;
}

/** Null unless the session is exactly one pass of its track: with several
 * laps in it, the card speaks of one and the session of them all. */
export const SessionTrackFiguresContext =
  createContext<SessionTrackFigures | null>(null);

export function useSessionTrackFigures(): SessionTrackFigures | null {
  return useContext(SessionTrackFiguresContext);
}

/** The Perfect Run of the session's track, for the share dialog's filter
 * (2026-12-25). Null when the session passes no track. */
export const SessionPerfectRunContext = createContext<PerfectRunState | null>(
  null,
);

export function useSessionPerfectRun(): PerfectRunState | null {
  return useContext(SessionPerfectRunContext);
}

/** The recording once it is read; null before that, and on pages with no
 * recording loaded (the report, a bike's setups). */
export function useLoadedSession(): ImuSessionData | null {
  return useContext(SessionDataContext);
}

"use client";

import { useEffect, useId, useState } from "react";
import { cn } from "@/lib/utils";
import {
  GLYPH_BOTTOM_PATH,
  GLYPH_TOP_PATH,
  TILE_PATH,
} from "@/components/logo";
import { WELCOME_COOKIE, type WelcomeKind } from "@/lib/welcome";
import s from "./welcome-splash.module.css";

/**
 * The welcome after a sign-in (2026-12-20), centred over the page in three
 * beats: the glyph spins half round into place inside the still tile as
 * its two halves close in, and locks with a click; the mark fades; "Welcome"
 * or "Welcome back" takes its place, and the ground lifts off the page that
 * has been loading under it all along. 2.4 s; the timeline is in
 * welcome-splash.module.css.
 *
 * The mark is LogoMark's drawing, path for path — the paths are imported,
 * not copied, so it cannot drift from the logo. The motion moves its parts
 * and never reshapes them.
 */

/** The box the SVG draws in: the tile's 102 square with 30 units of room
 * on every side, for the ring and for the corners while it turns. */
const VIEW_BOX = "-30 -30 162 162";

/** The greeting after the mark (by request, 2026-12-20). English in both
 * of the Pro's languages: it is the brand speaking, like the login's own
 * "Welcome back". */
const GREETING: Record<WelcomeKind, string> = {
  new: "Welcome",
  back: "Welcome back",
};

function Mark() {
  // The clip's id must be unique in the document.
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const clip = `splash-clip-${uid}`;

  const halves = (
    <>
      <g className={cn(s.part, s.lockTop)}>
        <path d={GLYPH_TOP_PATH} className={s.cut} />
      </g>
      <g className={cn(s.part, s.lockBottom)}>
        <path d={GLYPH_BOTTOM_PATH} className={s.cut} />
      </g>
    </>
  );

  return (
    <svg viewBox={VIEW_BOX} className={s.svg} aria-hidden="true">
      <defs>
        <clipPath id={clip}>
          <path d={TILE_PATH} />
        </clipPath>
      </defs>

      <g className={cn(s.part, s.thump)}>
        {/* The tile stands still; only the glyph turns inside it. The
            clip keeps the glyph's corners, and the halves while they are
            still outside, out of sight, so they read as cut in. */}
        <path d={TILE_PATH} className={s.tile} />
        <g clipPath={`url(#${clip})`}>
          {[s.echo2, s.echo1].map((echo) => (
            <g key={echo} className={cn(s.part, s.accent, s.echo, echo)}>
              {halves}
            </g>
          ))}
          <g className={cn(s.part, s.spin)}>{halves}</g>
        </g>
      </g>

      <path
        d={TILE_PATH}
        className={cn(s.part, s.accent, s.ring, s.lockRing)}
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** Plays once and takes itself away. */
export function WelcomeSplash({
  greeting,
  onDone,
}: {
  greeting: WelcomeKind;
  onDone?: () => void;
}) {
  const [done, setDone] = useState(false);
  if (done) return null;
  return (
    <div
      className={s.root}
      role="status"
      onAnimationEnd={(e) => {
        // Only the ground's own fade ends it, not a part inside.
        if (e.target !== e.currentTarget) return;
        setDone(true);
        onDone?.();
      }}
    >
      <div className={s.stage}>
        <div className={s.mark}>
          <Mark />
        </div>
        <p className={s.greeting}>
          <span className={s.greetingText}>{GREETING[greeting]}</span>
        </p>
      </div>
    </div>
  );
}

/**
 * The splash where the Pro's layout puts it: played when the layout found
 * the welcome cookie a sign-in leaves (src/lib/welcome.ts), and the cookie
 * cleared at once, so the next load — a refresh, a later visit — has none.
 *
 * `kind` is latched on the first render: a later render of the layout
 * (a refresh of the route's data) finds no cookie and passes null, and
 * must not cut the animation short.
 */
export function WelcomeOnSignIn({ kind }: { kind: WelcomeKind | null }) {
  const [shown, setShown] = useState(kind);
  useEffect(() => {
    if (kind)
      document.cookie = `${WELCOME_COOKIE}=; Max-Age=0; path=/; SameSite=Lax`;
    // Only the first mount's value counts (see above).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!shown) return null;
  return <WelcomeSplash greeting={shown} onDone={() => setShown(null)} />;
}

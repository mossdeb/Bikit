"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { topoContours } from "@/lib/topo-contours";

/**
 * A route drawn on a plain plate (by request, 2026-10-27, from a
 * reference): a flat dark ground with a topographic map's contour lines
 * (the Snapshot simulation's, since 2026-11-10, by request), the
 * stretch in mint — a dot where it starts, the session map's checkered
 * disc where it ends — and north in the top-right corner. No imagery: the
 * pictures are plain SVG from the points, so a list of them fetches no
 * tiles and opens no maps.
 *
 * Fitted to the box it is given, measured, so the same plate serves the
 * sessions list's 156×106 thumbnails, the Snapshots' 220×150 and their
 * full-width picture on a phone. With a `track` too, the whole ride is
 * drawn faint behind the stretch, as the Snapshots' map always showed it;
 * the frame fits the stretch and the track runs out of it.
 */

type LatLon = [number, number];

const PLATE = "#101412";
const MINT = "#D9FF00";
const RADIUS = 12;
/** The route's line, px (3 since 2026-10-27, by request: 2 read thin). */
const ROUTE_WIDTH = 3;
/** The north badge, drawn at 19px across and scaled (1.5×, by request,
 * 2026-10-27). */
const NORTH_SCALE = 1.5;
const PAD = 14;
const R = 6_371_000;
const RAD = Math.PI / 180;

/** A stretch of the route in its own colour — a Perfect Run sector. */
export interface RoutePlateSegment {
  points: LatLon[];
  color: string;
  opacity: number;
  /** A dash pattern, for a stretch the figures leave out. */
  dashed?: boolean;
  /** A small pill beside the stretch's start, in its colour — "S1" for
   * the Perfect Run's sectors (by request, 2026-11-12). */
  label?: string;
}

export function ImuRoutePlate({
  section,
  track,
  ends = true,
  segments,
  upright = false,
  pad = PAD,
  className,
}: {
  /** The stretch cut into pieces drawn each in its own colour, in place of
   * the one mint line (the Perfect Run's sectors, 2026-11-09); `section`
   * still frames the plate and places the ends. A white tick marks where
   * one piece meets the next. */
  segments?: RoutePlateSegment[];
  /** The stretch drawn bright and framed, first point first. */
  section: LatLon[];
  /** The whole ride, faint, behind it — omitted when the stretch is the
   * whole ride. */
  track?: LatLon[];
  /** The start dot and the finish disc — for a whole ride; a Snapshot's
   * stretch is a section of one, and has neither (by request,
   * 2026-10-27). */
  ends?: boolean;
  /** Turned so the start stands straight above the finish (the Sectores
   * tab's Perfect Run, by request 2026-12-18: a tall plate beside the
   * list, read top to bottom) — north then no longer up, the badge's
   * arrow turned with it. Only on a plate about as tall as wide: a wide
   * strip keeps north up, where a standing route would be tiny. */
  upright?: boolean;
  /** The room left round the stretch, in px: more draws it smaller, as if
   * zoomed out (the Perfect Run's plate, 2026-12-18). */
  pad?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 156, h: 106 });
  const clip = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0)
        setSize((s) =>
          s.w === Math.round(r.width) && s.h === Math.round(r.height)
            ? s
            : { w: Math.round(r.width), h: Math.round(r.height) },
        );
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { w: W, h: H } = size;
  // The plate's lines: the Snapshot simulation's contours (by request,
  // 2026-11-10), made up and the same for a box of a size, so the routes
  // are what differ — white and faint on the black.
  const contours = useMemo(() => topoContours(W, H), [W, H]);
  if (section.length < 2) return <div ref={ref} className={className} />;

  // Metres east and north of the stretch's first point; the stretch is
  // fitted into the plate with one scale on both axes, north up — or, when
  // upright, turned by `turn` so the start is straight above the finish.
  const lat0 = section[0][0];
  const lon0 = section[0][1];
  const cos = Math.cos(lat0 * RAD);
  const east = ([lat, lon]: LatLon) => [
    (lon - lon0) * RAD * R * cos,
    (lat - lat0) * RAD * R,
  ];
  const [vx, vy] = east(section[section.length - 1]);
  const turn =
    upright && H >= W * 0.75 && Math.hypot(vx, vy) > 1
      ? -Math.PI / 2 - Math.atan2(vy, vx)
      : 0;
  const tc = Math.cos(turn);
  const ts = Math.sin(turn);
  const toXY = (p: LatLon) => {
    const [x, y] = east(p);
    return [x * tc - y * ts, x * ts + y * tc];
  };
  const sxy = section.map(toXY);
  const xs = sxy.map((p) => p[0]);
  const ys = sxy.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const scale = Math.min(
    (W - 2 * pad) / Math.max(1, maxX - minX),
    (H - 2 * pad) / Math.max(1, maxY - minY),
  );
  const offX = (W - (maxX - minX) * scale) / 2;
  const offY = (H - (maxY - minY) * scale) / 2;
  const place = ([x, y]: number[]) =>
    [offX + (x - minX) * scale, H - (offY + (y - minY) * scale)] as const;
  const path = (pts: (readonly [number, number])[]) =>
    `M${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" L")}`;
  const bright = sxy.map(place);
  const faint = track && track.length > 1 ? track.map(toXY).map(place) : null;
  // The marks' places to a tenth of a pixel, as the lines are written: the
  // server and the browser disagree in the last digits of a cosine, and
  // unrounded the page failed to hydrate (2026-10-27).
  const tenth = (v: number) => Math.round(v * 10) / 10;
  const [sx, sy] = bright[0].map(tenth);
  const [ex, ey] = bright[bright.length - 1].map(tenth);

  return (
    <div ref={ref} className={className}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        className="block h-full w-full"
        aria-hidden="true"
      >
        <defs>
          <clipPath id={clip}>
            <rect width={W} height={H} rx={RADIUS} />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clip})`}>
          <rect width={W} height={H} fill={PLATE} />
          <g
            fill="none"
            stroke="#ffffff"
            strokeOpacity={0.07}
            strokeLinecap="round"
          >
            <path d={contours.lines} strokeWidth={1} />
            <path d={contours.index} strokeWidth={1.6} />
          </g>
          {faint && (
            <path
              d={path(faint)}
              fill="none"
              stroke={MINT}
              strokeOpacity={0.3}
              strokeWidth={ROUTE_WIDTH}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {segments ? (
            <>
              {segments.map(
                (seg, i) =>
                  seg.points.length > 1 && (
                    <path
                      key={i}
                      d={path(seg.points.map(toXY).map(place))}
                      fill="none"
                      stroke={seg.color}
                      strokeOpacity={seg.opacity}
                      strokeWidth={ROUTE_WIDTH + 1}
                      strokeDasharray={seg.dashed ? "4 4" : undefined}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ),
              )}
              {segments.slice(1).map((seg, i) => {
                if (seg.points.length === 0) return null;
                // A short white bar across the line where one sector meets
                // the next (by request, 2026-12-18), as on the session's
                // map, in place of a dot: square to the line's heading over
                // the next few points.
                const pts = seg.points.map(toXY).map(place);
                const [x, y] = pts[0];
                const [ax, ay] = pts[Math.min(pts.length - 1, 4)];
                const len = Math.hypot(ax - x, ay - y);
                const [nx, ny] =
                  len > 0 ? [-(ay - y) / len, (ax - x) / len] : [1, 0];
                const half = 6;
                return (
                  <line
                    key={i}
                    x1={tenth(x - nx * half)}
                    y1={tenth(y - ny * half)}
                    x2={tenth(x + nx * half)}
                    y2={tenth(y + ny * half)}
                    stroke="#ffffff"
                    strokeWidth={2.5}
                    strokeLinecap="round"
                  />
                );
              })}
            </>
          ) : (
            <path
              d={path(bright)}
              fill="none"
              stroke={MINT}
              strokeWidth={ROUTE_WIDTH}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {/* The session map's own marks: a mint dot where the stretch
              begins, the checkered disc where it ends. */}
          {ends && (
            <>
              <circle cx={sx} cy={sy} r={3.5} fill={MINT} />
              <FinishDisc cx={ex} cy={ey} r={5} />
            </>
          )}
          {/* Each labelled stretch's pill, on its own line halfway along
              it (by request, 2026-11-12: beside the start, where the
              stretches cross, it read as the wrong one), over the lines
              and the ends. */}
          {segments?.map((seg, i) => {
            if (!seg.label || seg.points.length === 0) return null;
            const [x, y] = midway(seg.points.map(toXY).map(place));
            // Bigger since 2026-12-18 (by request): 20 high, 12 px text.
            const w = 12 + seg.label.length * 8;
            const h = 20;
            // Centred on the line, kept inside the plate.
            const px = Math.min(Math.max(x - w / 2, 4), W - w - 4);
            const py = Math.min(Math.max(y - h / 2, 4), H - h - 4);
            return (
              <g key={`label-${i}`}>
                <rect
                  x={tenth(px)}
                  y={tenth(py)}
                  width={w}
                  height={h}
                  rx={h / 2}
                  fill={seg.color}
                  stroke={PLATE}
                  strokeWidth={1}
                />
                <text
                  x={tenth(px + w / 2)}
                  y={tenth(py + h / 2)}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={12}
                  fontWeight={700}
                  fill="#101014"
                >
                  {seg.label}
                </text>
              </g>
            );
          })}
          {/* North, top-right: the arrow and the N in white in a disc of
              the plate's colour, outlined dark grey. */}
          <g transform={`translate(${W - 21} 21) scale(${NORTH_SCALE})`}>
            <circle r={9.5} fill={PLATE} stroke="#3a3f3d" strokeWidth={1} />
            <path
              transform={
                turn
                  ? `rotate(${Math.round((-turn / RAD) * 10) / 10})`
                  : undefined
              }
              d="M0 -0.5 V-7 M-2.5 -4.5 L0 -7 L2.5 -4.5"
              fill="none"
              stroke="#ffffff"
              strokeWidth={1.1}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <text
              y={6.5}
              textAnchor="middle"
              fontSize={6}
              fontWeight={700}
              fill="#ffffff"
            >
              N
            </text>
          </g>
        </g>
      </svg>
    </div>
  );
}

/** The finish mark of the session map (finishIconSvg there): a 4×4
 * checkerboard clipped to a disc, in a white ring. */
function FinishDisc({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  const clip = useId();
  const cell = (2 * r) / 4;
  const cells = [];
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++)
      if ((i + j) % 2 === 0)
        cells.push(
          <rect
            key={`${i}-${j}`}
            x={cx - r + i * cell}
            y={cy - r + j * cell}
            width={cell}
            height={cell}
            fill="#1c1c1c"
          />,
        );
  return (
    <g>
      <defs>
        <clipPath id={clip}>
          <circle cx={cx} cy={cy} r={r} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        <rect
          x={cx - r}
          y={cy - r}
          width={2 * r}
          height={2 * r}
          fill="#ffffff"
        />
        {cells}
      </g>
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill="none"
        stroke="#ffffff"
        strokeWidth={1}
      />
    </g>
  );
}

/** The point halfway along a line, by length on the plate. */
function midway(pts: (readonly [number, number])[]): [number, number] {
  if (pts.length < 2) return [pts[0][0], pts[0][1]];
  const lengths = pts
    .slice(1)
    .map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  let left = lengths.reduce((sum, l) => sum + l, 0) / 2;
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i] && lengths[i] > 0) {
      const f = left / lengths[i];
      return [
        pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f,
        pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f,
      ];
    }
    left -= lengths[i];
  }
  const last = pts[pts.length - 1];
  return [last[0], last[1]];
}

/**
 * The share overlays (2026-12-23): a session's figures drawn on a
 * transparent canvas, to be laid over a photo or a video.
 *
 * Drawn on a canvas and not as HTML turned into a picture: the preview and
 * the exported file run the same code at two sizes, the alpha is the
 * canvas's own, and a later animated version is this function called once a
 * frame. Everything is placed in a 1080-wide frame and scaled to the
 * canvas, so the export can be any number of times larger.
 *
 * There is no knowing what lies underneath, a snowfield or a forest: every
 * mark drawn straight on the photo is light with a dark halo, and a line
 * carries a dark casing.
 */

import {
  GLYPH_BOTTOM_PATH,
  GLYPH_TOP_PATH,
  TILE_PATH,
  WORD_PATH,
} from "@/components/logo";
import type {
  ShareData,
  ShareFigure,
  ShareFigureKey,
  SharePerfect,
  ShareRoute,
  ShareTrace,
} from "./share-figures";

export const SHARE_STYLES = [
  "minimal",
  "performance",
  "telemetry",
  "perfect",
] as const;
export type ShareStyle = (typeof SHARE_STYLES)[number];

/** 9:16, Stories and Reels, in the overlay's own units. */
export const SHARE_FRAME = { width: 1080, height: 1920 };
/** The exported file, against the frame: 2160 × 3840. */
export const SHARE_EXPORT_SCALE = 2;

/** Clear of what Instagram and TikTok draw over a story: the account at
 * the top, the reply box and the caption at the bottom. */
const SAFE_TOP = 270;
const SAFE_BOTTOM = 1590;
const MARGIN = 72;
const RIGHT = SHARE_FRAME.width - MARGIN;

const WHITE = "#FFFFFF";
const LIME = "#D9FF00";
const INK = "#101014";
const CASING = "rgba(16,16,20,0.5)";

/** Which figures each filter shows, in order, when the session has them. */
const HERO: ShareFigureKey[] = ["maxSpeed", "duration", "maxG"];
const MINIMAL_ROW: ShareFigureKey[] = [
  "distance",
  "duration",
  "elevation",
  "maxG",
];
const PERFORMANCE_CELLS: ShareFigureKey[] = [
  "maxG",
  "airtime",
  "jumps",
  "impacts",
  "harshness",
  "chassisMovement",
  "chatter",
  "forkUse",
  "shockUse",
];
/** What fills the board's last row when those leave a hole in it. */
const PERFORMANCE_FILL: ShareFigureKey[] = [
  "duration",
  "distance",
  "elevation",
];
const TELEMETRY_COLUMN: ShareFigureKey[] = ["duration", "distance", "jumps"];

/** The figures of `keys` the session has, at most `limit`, less `skip`. */
export function pickFigures(
  data: ShareData,
  keys: readonly ShareFigureKey[],
  limit = Infinity,
  skip?: ShareFigureKey,
): ShareFigure[] {
  return keys
    .filter((key) => key !== skip)
    .flatMap((key) => data.figures[key] ?? [])
    .slice(0, limit);
}

/** The board's cells: its own figures, and enough of the ride's to close
 * the last row of three. */
export function performanceCells(
  data: ShareData,
  hero?: ShareFigureKey,
): ShareFigure[] {
  const cells = pickFigures(data, PERFORMANCE_CELLS, 9, hero);
  const missing = (3 - (cells.length % 3)) % 3;
  return [...cells, ...pickFigures(data, PERFORMANCE_FILL, missing, hero)];
}

export interface ShareOverlay {
  style: ShareStyle;
  data: ShareData;
  /** The track's name, or what the ride goes by. */
  title: string;
  date: string;
  labels: Record<ShareFigureKey, string>;
  /** The names over the curves. */
  traceLabels: { speed: string; altitude: string; gForce: string };
  /** The track's Perfect Run, once its runs are read; the "perfect" filter
   * draws nothing but the heading without it. */
  perfect: SharePerfect | null;
  perfectLabels: {
    perfectRun: string;
    run: Record<SharePerfect["run"]["kind"], string>;
    gap: string;
    /** How many of the sectors were ridden in this session. */
    own: (n: number, total: number) => string;
  };
  /** The page's loaded font family, as CSS writes it. */
  fontFamily: string;
}

type Ctx = CanvasRenderingContext2D;

/** Draws the overlay across the canvas's whole width, over what it holds. */
export function drawShareOverlay(ctx: Ctx, overlay: ShareOverlay): void {
  const scale = ctx.canvas.width / SHARE_FRAME.width;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const pen = new Pen(ctx, scale, overlay.fontFamily);
  if (overlay.style === "minimal") drawMinimal(pen, overlay);
  else if (overlay.style === "performance") drawPerformance(pen, overlay);
  else if (overlay.style === "telemetry") drawTelemetry(pen, overlay);
  else drawPerfect(pen, overlay);
}

interface TextStyle {
  size: number;
  weight?: number;
  color?: string;
  align?: "left" | "right";
  /** The text shrinks, then is cut with an ellipsis, to stay within. */
  maxWidth?: number;
  halo?: boolean;
}

class Pen {
  constructor(
    readonly ctx: Ctx,
    private readonly scale: number,
    private readonly fontFamily: string,
  ) {}

  /** A dark halo behind what `draw` paints: one wide and soft, one tight —
   * laid twice under small type, whose strokes are too thin to hold against
   * a white sky with one. Shadows ignore the transform, hence the scale. */
  halo(draw: () => void, small = false) {
    const { ctx } = this;
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.5)";
    ctx.shadowBlur = 44 * this.scale;
    draw();
    ctx.shadowColor = small ? "rgba(0,0,0,0.8)" : "rgba(0,0,0,0.65)";
    ctx.shadowBlur = (small ? 12 : 10) * this.scale;
    draw();
    if (small) draw();
    ctx.restore();
  }

  private font(size: number, weight: number) {
    this.ctx.font = `${weight} ${size}px ${this.fontFamily}`;
  }

  width(text: string, size: number, weight = 600): number {
    this.font(size, weight);
    return this.ctx.measureText(text).width;
  }

  text(text: string, x: number, y: number, style: TextStyle): number {
    const { weight = 600, color = WHITE, align = "left", maxWidth } = style;
    let { size } = style;
    let shown = text;
    if (maxWidth != null) {
      const full = this.width(text, size, weight);
      if (full > maxWidth)
        size = Math.max(size * 0.6, (size * maxWidth) / full);
      while (shown.length > 1 && this.width(shown, size, weight) > maxWidth + 1)
        shown = `${shown.replace(/…$/, "").slice(0, -1).trimEnd()}…`;
    }
    const width = this.width(shown, size, weight);
    const paint = () => {
      this.ctx.fillStyle = color;
      this.ctx.textAlign = align;
      this.ctx.fillText(shown, x, y);
    };
    if (style.halo) this.halo(paint, size < 80);
    else paint();
    return width;
  }

  figureWidth(figure: ShareFigure, size: number): number {
    return (
      this.width(figure.value, size) +
      (figure.unit ? size * 0.12 + this.width(figure.unit, size * 0.56) : 0)
    );
  }

  /** A figure and its unit on one baseline, the pair kept in `maxWidth`. */
  figure(
    figure: ShareFigure,
    x: number,
    y: number,
    style: TextStyle & { unitSize?: number; maxWidth: number },
  ) {
    let { size, unitSize = style.size * 0.56 } = style;
    const gap = () => size * 0.12;
    const total = () =>
      this.width(figure.value, size) +
      (figure.unit ? gap() + this.width(figure.unit, unitSize) : 0);
    const over = total() / style.maxWidth;
    if (over > 1) {
      size /= over;
      unitSize /= over;
    }
    const valueWidth = this.width(figure.value, size);
    const startX = style.align === "right" ? x - total() : x;
    const base = { ...style, align: "left" as const, maxWidth: undefined };
    this.text(figure.value, startX, y, { ...base, size });
    if (figure.unit)
      this.text(figure.unit, startX + valueWidth + gap(), y, {
        ...base,
        size: unitSize,
      });
  }

  /** The lockup and the address, `y` the foot of the tile. */
  brand(left: number, right: number, y: number, halo: boolean) {
    const { ctx } = this;
    const height = 60;
    const k = height / 102;
    const paint = () => {
      ctx.save();
      ctx.translate(left, y - height);
      ctx.scale(k, k);
      ctx.fillStyle = WHITE;
      ctx.fill(new Path2D(TILE_PATH));
      ctx.fill(new Path2D(WORD_PATH));
      ctx.restore();
    };
    if (halo) this.halo(paint);
    else paint();
    ctx.save();
    ctx.translate(left, y - height);
    ctx.scale(k, k);
    ctx.fillStyle = INK;
    ctx.fill(new Path2D(GLYPH_TOP_PATH));
    ctx.fill(new Path2D(GLYPH_BOTTOM_PATH));
    ctx.restore();
    this.text("bikit.app", right, y - 18, {
      size: 38,
      weight: 500,
      align: "right",
      halo,
    });
  }

  /** A light line readable on anything: the halo, a dark casing, the line. */
  line(path: Path2D, color: string, width: number) {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = CASING;
    ctx.lineWidth = width + 6;
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.shadowBlur = 24 * this.scale;
    ctx.stroke(path);
    ctx.restore();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(path);
  }

  dot(x: number, y: number, radius: number, color: string) {
    const { ctx } = this;
    ctx.beginPath();
    ctx.arc(x, y, radius + 5, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
}

function drawTitle(pen: Pen, { title, date }: ShareOverlay) {
  pen.text(title, MARGIN, SAFE_TOP + 50, {
    size: 60,
    maxWidth: RIGHT - MARGIN,
    halo: true,
  });
  pen.text(date, MARGIN, SAFE_TOP + 104, {
    size: 36,
    weight: 600,
    halo: true,
  });
}

// ── Minimal: one figure, as large as the frame allows ──────────────────

function drawMinimal(pen: Pen, overlay: ShareOverlay) {
  const { data, labels } = overlay;
  drawTitle(pen, overlay);
  pen.brand(MARGIN, RIGHT, SAFE_BOTTOM, true);
  const [hero] = pickFigures(data, HERO, 1);
  if (!hero) return;
  const row = pickFigures(data, MINIMAL_ROW, 3, hero.key);
  const heroY = row.length > 0 ? 1270 : 1440;
  pen.text(labels[hero.key], MARGIN + 6, heroY - 262, { size: 46, halo: true });
  pen.figure(hero, MARGIN - 6, heroY, {
    size: 340,
    unitSize: 92,
    maxWidth: RIGHT - MARGIN,
    halo: true,
  });
  // Each as wide as it needs, one even gap between them: a run's time is
  // twice the width of its drop.
  const gap = 64;
  const widths = row.map((figure) =>
    Math.max(
      pen.width(labels[figure.key], 34, 500),
      pen.figureWidth(figure, 72),
    ),
  );
  const room = RIGHT - MARGIN - gap * (row.length - 1);
  const shrink = Math.min(1, room / widths.reduce((a, b) => a + b, 0));
  let x = MARGIN + 4;
  row.forEach((figure, i) => {
    const cell = widths[i] * shrink;
    pen.text(labels[figure.key], x, 1366, {
      size: 34,
      weight: 500,
      maxWidth: cell,
      halo: true,
    });
    pen.figure(figure, x, 1438, { size: 72, maxWidth: cell, halo: true });
    x += cell + gap;
  });
}

// ── Performance: a board of its own, readable on any photo ─────────────

function drawPerformance(pen: Pen, overlay: ShareOverlay) {
  const { ctx } = pen;
  const { data, labels, title, date } = overlay;
  const [hero] = pickFigures(data, HERO, 1);
  const cells = performanceCells(data, hero?.key);
  const columns = 3;
  const rows = Math.ceil(cells.length / columns);
  const inset = 20;
  const heroH = hero ? 388 : 130;
  const rowH = 148;
  const footH = 122;
  const x = 48;
  const w = SHARE_FRAME.width - 2 * x;
  const h = inset + heroH + (rows > 0 ? 18 + rows * rowH : 0) + footH;
  const y = SAFE_BOTTOM - h;

  ctx.fillStyle = "rgba(16,16,20,0.88)";
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 60);
  ctx.fill();

  const plate = { x: x + inset, y: y + inset, w: w - 2 * inset };
  ctx.fillStyle = LIME;
  ctx.beginPath();
  ctx.roundRect(plate.x, plate.y, plate.w, heroH, 42);
  ctx.fill();
  const left = plate.x + 36;
  const right = plate.x + plate.w - 36;
  const dateW = pen.text(date, right, plate.y + 76, {
    size: 34,
    weight: 500,
    color: INK,
    align: "right",
  });
  pen.text(title, left, plate.y + 76, {
    size: 44,
    color: INK,
    maxWidth: right - left - dateW - 32,
  });
  if (hero) {
    pen.text(labels[hero.key], left, plate.y + 152, {
      size: 36,
      weight: 500,
      color: INK,
    });
    pen.figure(hero, left - 6, plate.y + heroH - 44, {
      size: 238,
      unitSize: 76,
      color: INK,
      maxWidth: right - left,
    });
  }

  const cellW = (right - left + 24) / columns;
  const top = plate.y + heroH + 18;
  cells.forEach((figure, i) => {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const cx = left + col * cellW;
    const cy = top + row * rowH;
    if (row > 0 && col === 0) {
      ctx.fillStyle = "rgba(255,255,255,0.14)";
      ctx.fillRect(left, cy, right - left, 2);
    }
    pen.text(labels[figure.key], cx, cy + 54, {
      size: 32,
      weight: 500,
      color: "rgba(255,255,255,0.72)",
      maxWidth: cellW - 44,
    });
    pen.figure(figure, cx, cy + 120, { size: 70, maxWidth: cellW - 44 });
  });
  pen.brand(left, right, SAFE_BOTTOM - 38, false);
}

// ── Telemetry: the recording's own curves and the ride's shape ─────────

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The route turned to be drawn as large as the box allows, the start above
 * the finish: it is the ride's shape and not a map, and a trail that runs
 * east would be a flat line across a tall frame.
 */
export function turnToFit(
  points: ShareRoute["points"],
  box: { w: number; h: number },
): ShareRoute["points"] {
  let best = points;
  let bestScale = 0;
  for (let deg = 0; deg < 180; deg += 5) {
    const c = Math.cos((deg * Math.PI) / 180);
    const s = Math.sin((deg * Math.PI) / 180);
    const turned = points.map((p) => ({
      x: p.x * c - p.y * s,
      y: p.x * s + p.y * c,
    }));
    const xs = turned.map((p) => p.x);
    const ys = turned.map((p) => p.y);
    const scale = Math.min(
      box.w / Math.max(1e-6, Math.max(...xs) - Math.min(...xs)),
      box.h / Math.max(1e-6, Math.max(...ys) - Math.min(...ys)),
    );
    if (scale > bestScale) {
      bestScale = scale;
      best = turned;
    }
  }
  return best[0].y > best[best.length - 1].y
    ? best.map((p) => ({ x: -p.x, y: -p.y }))
    : best;
}

/** `stretches` paints parts of the line in their own colours, each from its
 * first point to the next one's. */
function drawRoute(
  pen: Pen,
  route: ShareRoute,
  box: Box,
  stretches: { from: number; color: string }[] = [],
) {
  const points = turnToFit(route.points, box);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;
  const k = Math.min(
    spanX > 0 ? box.w / spanX : Infinity,
    spanY > 0 ? box.h / spanY : Infinity,
  );
  // Against the box's right edge, and centred on its height.
  const ox = box.x + box.w - spanX * k;
  const oy = box.y + (box.h - spanY * k) / 2;
  const at = (p: { x: number; y: number }) =>
    [ox + (p.x - minX) * k, oy + (p.y - minY) * k] as const;
  const path = new Path2D();
  points.forEach((p, i) => {
    const [x, y] = at(p);
    if (i === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  });
  pen.line(path, WHITE, 9);
  stretches.forEach(({ from, color }, i) => {
    const to = stretches[i + 1]?.from ?? points.length - 1;
    if (color === WHITE || to <= from) return;
    const { ctx } = pen;
    ctx.beginPath();
    for (let k = from; k <= to; k++) ctx.lineTo(...at(points[k]));
    ctx.strokeStyle = color;
    ctx.lineWidth = 9;
    ctx.stroke();
  });
  pen.dot(...at(points[0]), 12, LIME);
  pen.dot(...at(points[points.length - 1]), 12, WHITE);
}

function drawTrace(
  pen: Pen,
  trace: ShareTrace,
  box: Box,
  options: { color: string; width: number; fromZero: boolean; peak: boolean },
) {
  const { ctx } = pen;
  const low = options.fromZero ? Math.min(0, trace.min) : trace.min;
  const span = trace.max - low || 1;
  const n = trace.values.length;
  const px = (i: number) => box.x + (i / (n - 1)) * box.w;
  const py = (v: number) => box.y + box.h - ((v - low) / span) * box.h;
  const line = new Path2D();
  const area = new Path2D();
  area.moveTo(box.x, box.y + box.h);
  trace.values.forEach((v, i) => {
    if (i === 0) line.moveTo(px(i), py(v));
    else line.lineTo(px(i), py(v));
    area.lineTo(px(i), py(v));
  });
  area.lineTo(box.x + box.w, box.y + box.h);
  area.closePath();
  const fill = ctx.createLinearGradient(0, box.y, 0, box.y + box.h);
  fill.addColorStop(0, "rgba(16,16,20,0.5)");
  fill.addColorStop(1, "rgba(16,16,20,0.12)");
  ctx.fillStyle = fill;
  ctx.fill(area);
  pen.line(line, options.color, options.width);
  if (options.peak) {
    const i = trace.values.indexOf(trace.max);
    pen.dot(px(i), py(trace.max), 11, WHITE);
  }
}

function drawTelemetry(pen: Pen, overlay: ShareOverlay) {
  const { data, labels, traceLabels } = overlay;
  const { figures, traces, route } = data;
  drawTitle(pen, overlay);
  pen.brand(MARGIN, RIGHT, SAFE_BOTTOM, true);

  // Each curve with the figure it peaks at; the first gets the full width.
  const curves = [
    { label: traceLabels.speed, trace: traces.speed, figure: figures.maxSpeed },
    {
      label: traceLabels.altitude,
      trace: traces.altitude,
      figure: figures.elevation,
    },
    { label: traceLabels.gForce, trace: traces.gForce, figure: figures.maxG },
  ].flatMap((c) =>
    c.trace && c.trace.max > c.trace.min ? [{ ...c, trace: c.trace }] : [],
  );
  const [main, ...rest] = curves;

  if (route) drawRoute(pen, route, { x: 440, y: 450, w: 568 - 14, h: 470 });
  pickFigures(data, TELEMETRY_COLUMN).forEach((figure, i) => {
    const y = 500 + i * 154;
    pen.text(labels[figure.key], MARGIN, y, {
      size: 34,
      weight: 500,
      halo: true,
    });
    pen.figure(figure, MARGIN, y + 70, { size: 72, maxWidth: 340, halo: true });
  });

  const heading = (
    curve: (typeof curves)[number],
    box: Box,
    size: number,
    labelSize: number,
  ) => {
    const y = box.y - 26;
    pen.text(curve.label, box.x, y, {
      size: labelSize,
      halo: true,
      maxWidth: box.w * 0.5,
    });
    if (curve.figure)
      pen.figure(curve.figure, box.x + box.w, y, {
        size,
        align: "right",
        maxWidth: box.w * 0.62,
        halo: true,
      });
  };
  if (main) {
    const box = { x: MARGIN, y: 1064, w: RIGHT - MARGIN, h: 170 };
    drawTrace(pen, main.trace, box, {
      color: LIME,
      width: 7,
      fromZero: true,
      peak: true,
    });
    heading(main, box, 104, 44);
  }
  const gap = 48;
  const w = (RIGHT - MARGIN - gap * (rest.length - 1)) / rest.length;
  rest.forEach((curve, i) => {
    const box = { x: MARGIN + i * (w + gap), y: 1360, w, h: 110 };
    drawTrace(pen, curve.trace, box, {
      color: WHITE,
      width: 4,
      fromZero: curve.label === traceLabels.gForce,
      peak: false,
    });
    heading(curve, box, 56, 34);
  });
}

// ── Perfect Run: the best sectors added up, and this run against them ──

/** The sectors' grid: three rows at most, so it clears the brand. */
export function sectorColumns(count: number): number {
  return count <= 4 ? count : count <= 9 ? 3 : 4;
}

function drawPerfect(pen: Pen, overlay: ShareOverlay) {
  const { ctx } = pen;
  const { perfect, perfectLabels: labels } = overlay;
  drawTitle(pen, overlay);
  pen.brand(MARGIN, RIGHT, SAFE_BOTTOM, true);
  if (!perfect) return;
  const { sectors } = perfect;
  // Lime for the sectors ridden in this session, as in the Sectores tab.
  const colorOf = (own: boolean) => (own ? LIME : WHITE);

  if (perfect.route)
    drawRoute(
      pen,
      perfect.route,
      { x: 460, y: 440, w: 534, h: 400 },
      sectors.map((s, i) => ({
        from: perfect.cuts[i],
        color: colorOf(s.own),
      })),
    );
  const column = [
    { label: labels.run[perfect.run.kind], value: perfect.run.time },
    ...(perfect.gap
      ? [{ label: labels.gap, value: perfect.gap, unit: "s" }]
      : []),
  ];
  column.forEach(({ label, ...figure }, i) => {
    const y = 520 + i * 154;
    pen.text(label, MARGIN, y, {
      size: 34,
      weight: 500,
      maxWidth: 360,
      halo: true,
    });
    pen.figure({ key: "duration", ...figure }, MARGIN, y + 70, {
      size: 72,
      maxWidth: 360,
      halo: true,
    });
  });

  pen.text(labels.perfectRun, MARGIN + 4, 930, { size: 46, halo: true });
  pen.figure({ key: "duration", value: perfect.time }, MARGIN - 4, 1106, {
    size: 220,
    maxWidth: RIGHT - MARGIN,
    halo: true,
  });

  // Each sector as wide as its time.
  const gap = 8;
  const room = RIGHT - MARGIN - gap * (sectors.length - 1);
  let x = MARGIN;
  for (const s of sectors) {
    const w = s.share * room;
    pen.halo(() => {
      ctx.fillStyle = colorOf(s.own);
      ctx.beginPath();
      ctx.roundRect(x, 1158, w, 20, 6);
      ctx.fill();
    });
    x += w + gap;
  }

  const columns = sectorColumns(sectors.length);
  const cell = (RIGHT - MARGIN) / columns;
  // Larger when there is a row to spare.
  const roomy = Math.ceil(sectors.length / columns) < 3;
  const rowH = roomy ? 104 : 76;
  const size = roomy ? 60 : 48;
  sectors.forEach((s, i) => {
    const cx = MARGIN + (i % columns) * cell;
    const cy = (roomy ? 1268 : 1252) + Math.floor(i / columns) * rowH;
    pen.dot(cx + 14, cy - 15, 9, colorOf(s.own));
    const nameW = pen.text(`S${i + 1}`, cx + 40, cy, {
      size: 34,
      weight: 500,
      halo: true,
    });
    pen.figure(
      { key: "duration", value: s.time, unit: "s" },
      cx + 40 + nameW + 14,
      cy,
      { size, maxWidth: cell - nameW - 74, halo: true },
    );
  });

  // What the lime says, when there is any.
  const own = sectors.filter((s) => s.own).length;
  if (own > 0) {
    pen.dot(MARGIN + 14, 1481, 9, LIME);
    pen.text(labels.own(own, sectors.length), MARGIN + 40, 1493, {
      size: 34,
      weight: 500,
      maxWidth: RIGHT - MARGIN - 40,
      halo: true,
    });
  }
}

/** The rider's photo behind the overlay (by request, 2026-12-23). */
export interface SharePhoto {
  source: CanvasImageSource;
  width: number;
  height: number;
  /** Which part shows of what the frame cuts off, 0–1 on each axis: 0 the
   * left or the top, ½ the middle. */
  x: number;
  y: number;
}

/** Where a photo lands when it covers a frame, and how much it overflows. */
export function coverPhoto(
  photo: Pick<SharePhoto, "width" | "height" | "x" | "y">,
  frame: { width: number; height: number },
) {
  const k = Math.max(frame.width / photo.width, frame.height / photo.height);
  const width = photo.width * k;
  const height = photo.height * k;
  const overX = width - frame.width;
  const overY = height - frame.height;
  return {
    left: -overX * photo.x,
    top: -overY * photo.y,
    width,
    height,
    overX,
    overY,
  };
}

export function drawSharePhoto(ctx: Ctx, photo: SharePhoto): void {
  const at = coverPhoto(photo, ctx.canvas);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(photo.source, at.left, at.top, at.width, at.height);
}

/**
 * A photo file read into a canvas no larger than the export needs, so a
 * phone's 48 megapixels are held once and moved cheaply. It never leaves
 * the browser. Rejects a file the browser cannot show.
 */
export async function loadSharePhoto(file: File): Promise<SharePhoto> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: w, naturalHeight: h } = image;
    if (!w || !h) throw new Error("empty image");
    const k = Math.min(
      1,
      Math.max(
        (SHARE_FRAME.width * SHARE_EXPORT_SCALE) / w,
        (SHARE_FRAME.height * SHARE_EXPORT_SCALE) / h,
      ),
    );
    const source = document.createElement("canvas");
    source.width = Math.round(w * k);
    source.height = Math.round(h * k);
    const ctx = source.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    ctx.imageSmoothingQuality = "high";
    // Opaque: a cut-out picked as the photo would show its last position
    // through its holes when moved, and come out black in the JPEG.
    ctx.fillStyle = WHITE;
    ctx.fillRect(0, 0, source.width, source.height);
    ctx.drawImage(image, 0, 0, source.width, source.height);
    return {
      source,
      width: source.width,
      height: source.height,
      x: 0.5,
      y: 0.5,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The overlay at the export size: a transparent PNG on its own, a JPEG
 * with a photo behind it. */
export async function renderShareImage(
  overlay: ShareOverlay,
  photo: SharePhoto | null,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = SHARE_FRAME.width * SHARE_EXPORT_SCALE;
  canvas.height = SHARE_FRAME.height * SHARE_EXPORT_SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  if (photo) drawSharePhoto(ctx, photo);
  drawShareOverlay(ctx, overlay);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, photo ? "image/jpeg" : "image/png", 0.92),
  );
  // iOS keeps a canvas's memory until it is collected; this frees it now.
  canvas.width = 0;
  if (!blob) throw new Error("no blob");
  return blob;
}

import type { InkRegionContext, InkStroke, InkToolKind } from '@learning-os/shared';
import { getStoredLocale, tOs } from './i18nCore';

export interface InkColorPreset {
  id: 'charcoal' | 'crimson' | 'cobalt' | 'forest' | 'yellow';
  hex: string;
}

export interface InkWidthPreset {
  id: 'thin' | 'medium' | 'bold';
  width: number;
}

export const INK_COLORS: readonly InkColorPreset[] = [
  { id: 'charcoal', hex: '#1E1D1B' },
  { id: 'crimson', hex: '#C82829' },
  { id: 'cobalt', hex: '#1D4ED8' },
  { id: 'forest', hex: '#15803D' },
  { id: 'yellow', hex: '#EAB308' },
] as const;

export const INK_WIDTHS: readonly InkWidthPreset[] = [
  { id: 'thin', width: 2.5 },
  { id: 'medium', width: 4.5 },
  { id: 'bold', width: 8 },
] as const;

export type EraserMode = 'precision' | 'stroke';
export type EraserSizePreset = 'sm' | 'md' | 'lg';

export interface EraserSizeConfig {
  id: EraserSizePreset;
  radiusPx: number;
}

export const ERASER_SIZE_PRESETS: readonly EraserSizeConfig[] = [
  { id: 'sm', radiusPx: 10 },
  { id: 'md', radiusPx: 22 },
  { id: 'lg', radiusPx: 40 },
] as const;

export const ERASER_RADIUS_PX: Record<EraserSizePreset, number> = {
  sm: 10,
  md: 22,
  lg: 40,
};

export interface EraseStrokesOptions {
  highlighterOnly?: boolean;
}

export interface EraseStrokesResult {
  strokes: InkStroke[];
  changed: boolean;
}

export interface RenderedStrokeSvg {
  d: string;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity: number;
  strokeLinecap?: 'round' | 'butt' | 'square';
  strokeLinejoin?: 'round' | 'miter' | 'bevel';
}

export interface CaptureAnnotatedRegionOptions {
  containerEl?: HTMLElement | null;
  mediaEl?: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement | null;
  strokes: InkStroke[];
  title?: string;
  excerptText?: string;
  maxDimension?: number;
}

interface PixelPoint {
  x: number;
  y: number;
  pressure: number;
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

function fmt(n: number): string {
  return Number.isFinite(n) ? (Math.round(n * 100) / 100).toString() : '0';
}

function dist2D(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

function resolveScaledWidth(stroke: InkStroke, width: number): number {
  const refW = stroke.anchor?.refWidth;
  const scale =
    refW && Number.isFinite(refW) && refW > 0 && width > 0
      ? clamp(width / refW, 0.45, 2.5)
      : 1;
  return clamp((stroke.width || 4) * scale, 1, 48);
}

function toPixelPoints(
  stroke: InkStroke,
  width: number,
  height: number,
): PixelPoint[] {
  if (!Array.isArray(stroke.points) || stroke.points.length === 0) return [];
  const out: PixelPoint[] = [];
  for (const pt of stroke.points) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const nx = Number(pt[0]);
    const ny = Number(pt[1]);
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) continue;
    const rawPressure = pt.length >= 3 && Number.isFinite(Number(pt[2])) ? Number(pt[2]) : 0.5;
    out.push({
      x: nx * width,
      y: ny * height,
      pressure: clamp(rawPressure, 0.05, 1),
    });
  }
  return out;
}

function buildDotPath(cx: number, cy: number, radius: number): string {
  const r = Math.max(0.75, radius);
  return `M ${fmt(cx - r)} ${fmt(cy)} A ${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(cx + r)} ${fmt(cy)} A ${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(cx - r)} ${fmt(cy)} Z`;
}

function buildSmoothPolylinePath(pts: PixelPoint[]): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) {
    return `M ${fmt(pts[0].x)} ${fmt(pts[0].y)} L ${fmt(pts[0].x + 0.01)} ${fmt(pts[0].y)}`;
  }
  if (pts.length === 2) {
    return `M ${fmt(pts[0].x)} ${fmt(pts[0].y)} L ${fmt(pts[1].x)} ${fmt(pts[1].y)}`;
  }
  let d = `M ${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const mx = (pts[i].x + pts[i + 1].x) * 0.5;
    const my = (pts[i].y + pts[i + 1].y) * 0.5;
    d += ` Q ${fmt(pts[i].x)} ${fmt(pts[i].y)} ${fmt(mx)} ${fmt(my)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${fmt(last.x)} ${fmt(last.y)}`;
  return d;
}

/**
 * Generates a variable-width pressure- & velocity-modulated outline polygon:
 * - 'pencil': fine graphite lead with sharper tip taper and stronger pressure/speed response.
 * - 'pen': smooth, bold, saturated rollerball/gel-ink stroke with clean rounded tips.
 */
function buildVariableInkOutlinePath(
  rawPts: PixelPoint[],
  baseWidth: number,
  variant: 'pencil' | 'pen',
): string {
  const isPencil = variant === 'pencil';
  const effectiveWidth = isPencil
    ? Math.max(1.1, baseWidth * 0.76)
    : Math.max(1.4, baseWidth);

  if (rawPts.length === 0) return '';
  if (rawPts.length === 1) {
    const dotFactor = isPencil
      ? 0.28 + rawPts[0].pressure * 0.42
      : 0.48 + rawPts[0].pressure * 0.28;
    return buildDotPath(rawPts[0].x, rawPts[0].y, effectiveWidth * dotFactor);
  }

  // 1. Streamline coordinates & deduplicate near-overlapping samples
  const pts: PixelPoint[] = [rawPts[0]];
  const minSpacing = Math.max(0.7, effectiveWidth * (isPencil ? 0.14 : 0.18));
  let sx = rawPts[0].x;
  let sy = rawPts[0].y;
  let sp = rawPts[0].pressure;

  for (let i = 1; i < rawPts.length; i += 1) {
    const curr = rawPts[i];
    const isLast = i === rawPts.length - 1;
    const alpha = isLast ? 0.88 : isPencil ? 0.68 : 0.52;
    sx = sx + (curr.x - sx) * alpha;
    sy = sy + (curr.y - sy) * alpha;
    sp = sp + (curr.pressure - sp) * (isPencil ? 0.6 : 0.45);
    const prev = pts[pts.length - 1];
    if (isLast || dist2D(prev.x, prev.y, sx, sy) >= minSpacing) {
      pts.push({
        x: isLast ? curr.x : sx,
        y: isLast ? curr.y : sy,
        pressure: sp,
      });
    }
  }

  if (pts.length < 2) {
    return buildDotPath(pts[0].x, pts[0].y, effectiveWidth * (isPencil ? 0.45 : 0.58));
  }

  // 2. Measure total path length & detect whether real stylus pressure variance is present
  const segLens: number[] = [0];
  let totalLen = 0;
  let hasRealPressure = false;
  for (let i = 1; i < pts.length; i += 1) {
    const seg = dist2D(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
    segLens.push(seg);
    totalLen += seg;
    if (Math.abs(pts[i].pressure - 0.5) > 0.04) {
      hasRealPressure = true;
    }
  }

  if (totalLen < 0.6) {
    return buildDotPath(pts[0].x, pts[0].y, effectiveWidth * (isPencil ? 0.45 : 0.58));
  }

  // 3. Compute per-sample half-width with pressure, velocity modulation, and tip taper
  const left: Array<{ x: number; y: number }> = [];
  const right: Array<{ x: number; y: number }> = [];
  const taperDist = isPencil
    ? Math.min(totalLen * 0.28, effectiveWidth * 4.2)
    : Math.min(totalLen * 0.12, effectiveWidth * 1.6);
  const minTaper = isPencil ? 0.18 : 0.62;
  let runningDist = 0;
  let prevRadius = effectiveWidth * 0.5;

  for (let i = 0; i < pts.length; i += 1) {
    runningDist += segLens[i];
    const curr = pts[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];

    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty);
    if (tLen < 1e-5) {
      tx = 1;
      ty = 0;
    } else {
      tx /= tLen;
      ty /= tLen;
    }

    // Normal perpendicular to stroke direction
    const nx = -ty;
    const ny = tx;

    // Velocity factor: faster movement gently thins the stroke (stronger for pencil)
    const step = i === 0 ? segLens[1] ?? 0 : segLens[i];
    const velocityRatio = clamp(step / Math.max(8, effectiveWidth * 5.2), 0, 1);

    let widthFactor: number;
    if (isPencil) {
      widthFactor = hasRealPressure
        ? 0.2 + curr.pressure * 0.98 - velocityRatio * 0.24
        : 0.58 - velocityRatio * 0.3;
    } else {
      widthFactor = hasRealPressure
        ? 0.56 + curr.pressure * 0.56 - velocityRatio * 0.08
        : 0.86 - velocityRatio * 0.1;
    }

    if (taperDist > 0.5) {
      const startTaper = clamp(runningDist / taperDist, minTaper, 1);
      const endTaper = clamp((totalLen - runningDist) / taperDist, minTaper, 1);
      widthFactor *= Math.min(startTaper, endTaper);
    }

    const minR = effectiveWidth * (isPencil ? 0.12 : 0.34);
    const maxR = effectiveWidth * (isPencil ? 0.82 : 0.96);
    const rawRadius = clamp(effectiveWidth * 0.5 * widthFactor, minR, maxR);
    const radius = i === 0 ? rawRadius : prevRadius * 0.45 + rawRadius * 0.55;
    prevRadius = radius;

    left.push({ x: curr.x + nx * radius, y: curr.y + ny * radius });
    right.push({ x: curr.x - nx * radius, y: curr.y - ny * radius });
  }

  // 4. Assemble closed contour with smooth quadratic midpoint curves + rounded end caps
  const startCapStart = right[0];
  const startCapEnd = left[0];
  const endCapStart = left[left.length - 1];
  const endCapEnd = right[right.length - 1];

  const startR = Math.max(0.5, dist2D(startCapStart.x, startCapStart.y, startCapEnd.x, startCapEnd.y) * 0.5);
  const endR = Math.max(0.5, dist2D(endCapStart.x, endCapStart.y, endCapEnd.x, endCapEnd.y) * 0.5);

  let d = `M ${fmt(left[0].x)} ${fmt(left[0].y)}`;

  for (let i = 1; i < left.length - 1; i += 1) {
    const mx = (left[i].x + left[i + 1].x) * 0.5;
    const my = (left[i].y + left[i + 1].y) * 0.5;
    d += ` Q ${fmt(left[i].x)} ${fmt(left[i].y)} ${fmt(mx)} ${fmt(my)}`;
  }
  d += ` L ${fmt(endCapStart.x)} ${fmt(endCapStart.y)}`;

  // Rounded end cap
  d += ` A ${fmt(endR)} ${fmt(endR)} 0 0 1 ${fmt(endCapEnd.x)} ${fmt(endCapEnd.y)}`;

  for (let i = right.length - 2; i >= 1; i -= 1) {
    const mx = (right[i].x + right[i - 1].x) * 0.5;
    const my = (right[i].y + right[i - 1].y) * 0.5;
    d += ` Q ${fmt(right[i].x)} ${fmt(right[i].y)} ${fmt(mx)} ${fmt(my)}`;
  }
  d += ` L ${fmt(startCapStart.x)} ${fmt(startCapStart.y)}`;

  // Rounded start cap back to left[0]
  d += ` A ${fmt(startR)} ${fmt(startR)} 0 0 1 ${fmt(startCapEnd.x)} ${fmt(startCapEnd.y)} Z`;

  return d;
}

export function renderStrokeToSvg(
  stroke: InkStroke,
  width: number,
  height: number,
): RenderedStrokeSvg {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const pts = toPixelPoints(stroke, safeW, safeH);
  const baseWidth = resolveScaledWidth(stroke, safeW);
  const opacity = clamp(typeof stroke.opacity === 'number' ? stroke.opacity : 1, 0.05, 1);

  if (pts.length === 0) {
    return { d: '', fill: 'none', opacity };
  }

  switch (stroke.tool) {
    case 'pencil': {
      const d = buildVariableInkOutlinePath(pts, baseWidth, 'pencil');
      return {
        d,
        fill: stroke.color || '#1E1D1B',
        opacity: Math.min(opacity, 0.82),
      };
    }

    case 'pen': {
      const d = buildVariableInkOutlinePath(pts, baseWidth, 'pen');
      return {
        d,
        fill: stroke.color || '#1E1D1B',
        opacity,
      };
    }

    case 'highlighter': {
      const d = buildSmoothPolylinePath(pts);
      return {
        d,
        fill: 'none',
        stroke: stroke.color || '#EAB308',
        strokeWidth: baseWidth * 3.2,
        opacity: Math.min(opacity, 0.34),
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      };
    }

    case 'line': {
      const p0 = pts[0];
      const p1 = pts[pts.length - 1];
      const d = `M ${fmt(p0.x)} ${fmt(p0.y)} L ${fmt(p1.x)} ${fmt(p1.y)}`;
      return {
        d,
        fill: 'none',
        stroke: stroke.color || '#1E1D1B',
        strokeWidth: baseWidth,
        opacity,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      };
    }

    case 'arrow': {
      const p0 = pts[0];
      const p1 = pts[pts.length - 1];
      const len = dist2D(p0.x, p0.y, p1.x, p1.y);
      let d = `M ${fmt(p0.x)} ${fmt(p0.y)} L ${fmt(p1.x)} ${fmt(p1.y)}`;
      if (len >= 2) {
        const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
        const headLen = clamp(baseWidth * 3.8, 10, Math.min(28, len * 0.45));
        const spread = Math.PI / 6;
        const b1x = p1.x - headLen * Math.cos(angle - spread);
        const b1y = p1.y - headLen * Math.sin(angle - spread);
        const b2x = p1.x - headLen * Math.cos(angle + spread);
        const b2y = p1.y - headLen * Math.sin(angle + spread);
        d += ` M ${fmt(b1x)} ${fmt(b1y)} L ${fmt(p1.x)} ${fmt(p1.y)} L ${fmt(b2x)} ${fmt(b2y)}`;
      }
      return {
        d,
        fill: 'none',
        stroke: stroke.color || '#C82829',
        strokeWidth: baseWidth,
        opacity,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      };
    }

    case 'rect': {
      const p0 = pts[0];
      const p1 = pts[pts.length - 1];
      const x = Math.min(p0.x, p1.x);
      const y = Math.min(p0.y, p1.y);
      const w = Math.abs(p1.x - p0.x);
      const h = Math.abs(p1.y - p0.y);
      if (w < 1 && h < 1) {
        return {
          d: buildDotPath(x, y, baseWidth * 0.6),
          fill: stroke.color || '#C82829',
          opacity,
        };
      }
      const r = Math.min(6, w * 0.25, h * 0.25);
      const d =
        `M ${fmt(x + r)} ${fmt(y)}` +
        ` H ${fmt(x + w - r)}` +
        ` Q ${fmt(x + w)} ${fmt(y)} ${fmt(x + w)} ${fmt(y + r)}` +
        ` V ${fmt(y + h - r)}` +
        ` Q ${fmt(x + w)} ${fmt(y + h)} ${fmt(x + w - r)} ${fmt(y + h)}` +
        ` H ${fmt(x + r)}` +
        ` Q ${fmt(x)} ${fmt(y + h)} ${fmt(x)} ${fmt(y + h - r)}` +
        ` V ${fmt(y + r)}` +
        ` Q ${fmt(x)} ${fmt(y)} ${fmt(x + r)} ${fmt(y)} Z`;
      return {
        d,
        fill: 'none',
        stroke: stroke.color || '#C82829',
        strokeWidth: baseWidth,
        opacity,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      };
    }

    case 'ellipse': {
      const p0 = pts[0];
      const p1 = pts[pts.length - 1];
      const cx = (p0.x + p1.x) * 0.5;
      const cy = (p0.y + p1.y) * 0.5;
      const rx = Math.max(1, Math.abs(p1.x - p0.x) * 0.5);
      const ry = Math.max(1, Math.abs(p1.y - p0.y) * 0.5);
      const d = `M ${fmt(cx - rx)} ${fmt(cy)} A ${fmt(rx)} ${fmt(ry)} 0 1 0 ${fmt(cx + rx)} ${fmt(cy)} A ${fmt(rx)} ${fmt(ry)} 0 1 0 ${fmt(cx - rx)} ${fmt(cy)} Z`;
      return {
        d,
        fill: 'none',
        stroke: stroke.color || '#C82829',
        strokeWidth: baseWidth,
        opacity,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      };
    }

    default: {
      const d = buildSmoothPolylinePath(pts);
      return {
        d,
        fill: 'none',
        stroke: stroke.color || '#1E1D1B',
        strokeWidth: baseWidth,
        opacity,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      };
    }
  }
}

function pointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(px - projX, py - projY);
}

/**
 * Point-to-stroke hit test in normalized (0..1, 0..1) coordinates for whole-stroke eraser.
 */
export function hitTestStroke(
  stroke: InkStroke,
  normX: number,
  normY: number,
  toleranceNorm = 0.025,
): boolean {
  const pts = stroke.points;
  if (!Array.isArray(pts) || pts.length === 0) return false;
  const tol =
    stroke.tool === 'highlighter'
      ? Math.max(0.005, toleranceNorm * 1.6)
      : Math.max(0.005, toleranceNorm);

  // Quick bounding-box reject
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of pts) {
    if (pt[0] < minX) minX = pt[0];
    if (pt[0] > maxX) maxX = pt[0];
    if (pt[1] < minY) minY = pt[1];
    if (pt[1] > maxY) maxY = pt[1];
  }
  if (
    normX < minX - tol ||
    normX > maxX + tol ||
    normY < minY - tol ||
    normY > maxY + tol
  ) {
    return false;
  }

  if (pts.length === 1) {
    return Math.hypot(normX - pts[0][0], normY - pts[0][1]) <= tol;
  }

  if (stroke.tool === 'line' || stroke.tool === 'arrow') {
    const p0 = pts[0];
    const p1 = pts[pts.length - 1];
    return pointToSegmentDistance(normX, normY, p0[0], p0[1], p1[0], p1[1]) <= tol;
  }

  if (stroke.tool === 'rect') {
    const p0 = pts[0];
    const p1 = pts[pts.length - 1];
    const x0 = Math.min(p0[0], p1[0]);
    const y0 = Math.min(p0[1], p1[1]);
    const x1 = Math.max(p0[0], p1[0]);
    const y1 = Math.max(p0[1], p1[1]);
    return (
      pointToSegmentDistance(normX, normY, x0, y0, x1, y0) <= tol ||
      pointToSegmentDistance(normX, normY, x1, y0, x1, y1) <= tol ||
      pointToSegmentDistance(normX, normY, x1, y1, x0, y1) <= tol ||
      pointToSegmentDistance(normX, normY, x0, y1, x0, y0) <= tol
    );
  }

  if (stroke.tool === 'ellipse') {
    const p0 = pts[0];
    const p1 = pts[pts.length - 1];
    const cx = (p0[0] + p1[0]) * 0.5;
    const cy = (p0[1] + p1[1]) * 0.5;
    const rx = Math.abs(p1[0] - p0[0]) * 0.5;
    const ry = Math.abs(p1[1] - p0[1]) * 0.5;
    if (rx < 1e-4 && ry < 1e-4) {
      return Math.hypot(normX - cx, normY - cy) <= tol;
    }
    const steps = 28;
    let prevX = cx + rx;
    let prevY = cy;
    for (let i = 1; i <= steps; i += 1) {
      const theta = (i / steps) * Math.PI * 2;
      const curX = cx + Math.cos(theta) * rx;
      const curY = cy + Math.sin(theta) * ry;
      if (pointToSegmentDistance(normX, normY, prevX, prevY, curX, curY) <= tol) {
        return true;
      }
      prevX = curX;
      prevY = curY;
    }
    return false;
  }

  // Freehand pencil, pen & highlighter: segment distance along polyline
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    if (pointToSegmentDistance(normX, normY, a[0], a[1], b[0], b[1]) <= tol) {
      return true;
    }
  }
  return false;
}

const SHAPE_STROKE_TOOLS: ReadonlySet<InkToolKind> = new Set([
  'line',
  'arrow',
  'rect',
  'ellipse',
]);

let splitStrokeSeq = 0;

function createSplitStrokeId(): string {
  splitStrokeSeq = (splitStrokeSeq + 1) % 1_000_000;
  return `stk-${Date.now()}-${splitStrokeSeq.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function buildSweepCenters(
  prevNormPt: readonly [number, number],
  currNormPt: readonly [number, number],
  radiusPx: number,
  canvasW: number,
  canvasH: number,
): Array<{ cx: number; cy: number }> {
  const x0 = clamp(prevNormPt[0], 0, 1) * canvasW;
  const y0 = clamp(prevNormPt[1], 0, 1) * canvasH;
  const x1 = clamp(currNormPt[0], 0, 1) * canvasW;
  const y1 = clamp(currNormPt[1], 0, 1) * canvasH;
  const sweepDist = Math.hypot(x1 - x0, y1 - y0);
  if (sweepDist <= 1e-4) {
    return [{ cx: x1, cy: y1 }];
  }
  const stepPx = Math.max(3, radiusPx * 0.45);
  const steps = Math.max(1, Math.ceil(sweepDist / stepPx));
  const out: Array<{ cx: number; cy: number }> = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    out.push({ cx: x0 + (x1 - x0) * t, cy: y0 + (y1 - y0) * t });
  }
  return out;
}

function getStrokePixelBbox(pts: PixelPoint[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of pts) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  return { minX, minY, maxX, maxY };
}

function polylinePixelLength(pts: PixelPoint[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i += 1) {
    len += dist2D(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
  }
  return len;
}

function hitTestShapeInPixels(
  tool: InkToolKind,
  pts: PixelPoint[],
  cx: number,
  cy: number,
  radiusPx: number,
): boolean {
  if (pts.length === 0) return false;
  if (pts.length === 1) {
    return dist2D(cx, cy, pts[0].x, pts[0].y) <= radiusPx;
  }
  const p0 = pts[0];
  const p1 = pts[pts.length - 1];

  if (tool === 'line' || tool === 'arrow') {
    return pointToSegmentDistance(cx, cy, p0.x, p0.y, p1.x, p1.y) <= radiusPx;
  }

  if (tool === 'rect') {
    const x0 = Math.min(p0.x, p1.x);
    const y0 = Math.min(p0.y, p1.y);
    const x1 = Math.max(p0.x, p1.x);
    const y1 = Math.max(p0.y, p1.y);
    return (
      pointToSegmentDistance(cx, cy, x0, y0, x1, y0) <= radiusPx ||
      pointToSegmentDistance(cx, cy, x1, y0, x1, y1) <= radiusPx ||
      pointToSegmentDistance(cx, cy, x1, y1, x0, y1) <= radiusPx ||
      pointToSegmentDistance(cx, cy, x0, y1, x0, y0) <= radiusPx
    );
  }

  if (tool === 'ellipse') {
    const ecx = (p0.x + p1.x) * 0.5;
    const ecy = (p0.y + p1.y) * 0.5;
    const rx = Math.abs(p1.x - p0.x) * 0.5;
    const ry = Math.abs(p1.y - p0.y) * 0.5;
    if (rx < 0.5 && ry < 0.5) {
      return dist2D(cx, cy, ecx, ecy) <= radiusPx;
    }
    const steps = 32;
    let prevX = ecx + rx;
    let prevY = ecy;
    for (let i = 1; i <= steps; i += 1) {
      const theta = (i / steps) * Math.PI * 2;
      const curX = ecx + Math.cos(theta) * rx;
      const curY = ecy + Math.sin(theta) * ry;
      if (pointToSegmentDistance(cx, cy, prevX, prevY, curX, curY) <= radiusPx) {
        return true;
      }
      prevX = curX;
      prevY = curY;
    }
    return false;
  }

  return false;
}

function interpPixelPoint(a: PixelPoint, b: PixelPoint, t: number): PixelPoint {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    pressure: clamp(a.pressure + (b.pressure - a.pressure) * t, 0.05, 1),
  };
}

function appendUniquePixelPoint(list: PixelPoint[], pt: PixelPoint): void {
  const prev = list[list.length - 1];
  if (!prev || dist2D(prev.x, prev.y, pt.x, pt.y) > 1e-3) {
    list.push(pt);
  }
}

/**
 * Analytical line-segment vs circle subtraction for a single freehand polyline.
 * Returns surviving sub-polylines outside circle (cx, cy, r) plus whether anything was cut.
 */
function subtractCircleFromPolyline(
  pts: PixelPoint[],
  cx: number,
  cy: number,
  r: number,
): { pieces: PixelPoint[][]; cut: boolean } {
  if (pts.length === 0) return { pieces: [], cut: false };
  if (pts.length === 1) {
    if (dist2D(pts[0].x, pts[0].y, cx, cy) <= r) {
      return { pieces: [], cut: true };
    }
    return { pieces: [pts], cut: false };
  }

  const rSq = r * r;
  const pieces: PixelPoint[][] = [];
  let current: PixelPoint[] = [];
  let cut = false;

  const flush = () => {
    if (current.length >= 2) {
      pieces.push(current);
    }
    current = [];
  };

  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const fx = a.x - cx;
    const fy = a.y - cy;
    const qa = dx * dx + dy * dy;

    if (qa <= 1e-10) {
      const inside = fx * fx + fy * fy <= rSq;
      if (inside) {
        cut = true;
        flush();
      } else {
        appendUniquePixelPoint(current, a);
      }
      continue;
    }

    const qb = 2 * (fx * dx + fy * dy);
    const qc = fx * fx + fy * fy - rSq;
    const disc = qb * qb - 4 * qa * qc;

    if (disc <= 0) {
      // Line never enters the circle interior
      appendUniquePixelPoint(current, a);
      appendUniquePixelPoint(current, b);
      continue;
    }

    const sqrtDisc = Math.sqrt(disc);
    const t1 = (-qb - sqrtDisc) / (2 * qa);
    const t2 = (-qb + sqrtDisc) / (2 * qa);

    // No intersection with segment [0, 1]
    if (t2 <= 0 || t1 >= 1) {
      appendUniquePixelPoint(current, a);
      appendUniquePixelPoint(current, b);
      continue;
    }

    const eps = 1e-6;
    cut = true;

    if (t1 <= eps && t2 >= 1 - eps) {
      // Entire segment lies inside the eraser circle
      flush();
    } else if (t1 > eps && t2 < 1 - eps) {
      // Eraser cuts cleanly through the interior of this segment -> splits into 2 pieces
      appendUniquePixelPoint(current, a);
      appendUniquePixelPoint(current, interpPixelPoint(a, b, t1));
      flush();
      appendUniquePixelPoint(current, interpPixelPoint(a, b, t2));
      appendUniquePixelPoint(current, b);
    } else if (t1 > eps) {
      // Starts outside, ends inside
      appendUniquePixelPoint(current, a);
      appendUniquePixelPoint(current, interpPixelPoint(a, b, t1));
      flush();
    } else {
      // Starts inside, exits outside
      flush();
      appendUniquePixelPoint(current, interpPixelPoint(a, b, t2));
      appendUniquePixelPoint(current, b);
    }
  }

  flush();
  return { pieces, cut };
}

/**
 * Finds all stroke IDs touched by a swept circular eraser from prevNormPt -> currNormPt
 * in true CSS pixel space (always circular regardless of canvas aspect ratio).
 */
export function findHitStrokeIds(
  strokes: InkStroke[],
  prevNormPt: readonly [number, number],
  currNormPt: readonly [number, number],
  radiusPx: number,
  canvasW: number,
  canvasH: number,
  opts?: EraseStrokesOptions,
): Set<string> {
  const hits = new Set<string>();
  if (!Array.isArray(strokes) || strokes.length === 0) return hits;

  const safeW = Math.max(1, canvasW);
  const safeH = Math.max(1, canvasH);
  const safeR = Math.max(2, radiusPx);
  const highlighterOnly = Boolean(opts?.highlighterOnly);

  const centers = buildSweepCenters(prevNormPt, currNormPt, safeR, safeW, safeH);
  const x0 = clamp(prevNormPt[0], 0, 1) * safeW;
  const y0 = clamp(prevNormPt[1], 0, 1) * safeH;
  const x1 = clamp(currNormPt[0], 0, 1) * safeW;
  const y1 = clamp(currNormPt[1], 0, 1) * safeH;

  for (const stroke of strokes) {
    if (highlighterOnly && stroke.tool !== 'highlighter') continue;
    const pts = toPixelPoints(stroke, safeW, safeH);
    if (pts.length === 0) continue;

    const hitR =
      stroke.tool === 'highlighter'
        ? safeR + resolveScaledWidth(stroke, safeW) * 0.75
        : safeR;

    const bbox = getStrokePixelBbox(pts);
    if (
      Math.max(x0, x1) + hitR < bbox.minX ||
      Math.min(x0, x1) - hitR > bbox.maxX ||
      Math.max(y0, y1) + hitR < bbox.minY ||
      Math.min(y0, y1) - hitR > bbox.maxY
    ) {
      continue;
    }

    let matched = false;
    if (SHAPE_STROKE_TOOLS.has(stroke.tool)) {
      for (const c of centers) {
        if (hitTestShapeInPixels(stroke.tool, pts, c.cx, c.cy, hitR)) {
          matched = true;
          break;
        }
      }
    } else if (pts.length === 1) {
      for (const c of centers) {
        if (dist2D(pts[0].x, pts[0].y, c.cx, c.cy) <= hitR) {
          matched = true;
          break;
        }
      }
    } else {
      outer: for (const c of centers) {
        for (let i = 0; i < pts.length - 1; i += 1) {
          const a = pts[i];
          const b = pts[i + 1];
          if (pointToSegmentDistance(c.cx, c.cy, a.x, a.y, b.x, b.y) <= hitR) {
            matched = true;
            break outer;
          }
        }
      }
    }

    if (matched) {
      hits.add(stroke.id);
    }
  }

  return hits;
}

/**
 * GoodNotes-style Whole-Stroke Eraser: deletes any touched stroke along the pixel-space sweep.
 */
export function eraseStrokesWhole(
  strokes: InkStroke[],
  prevNormPt: readonly [number, number],
  currNormPt: readonly [number, number],
  radiusPx: number,
  canvasW: number,
  canvasH: number,
  opts?: EraseStrokesOptions,
): EraseStrokesResult {
  const hitIds = findHitStrokeIds(
    strokes,
    prevNormPt,
    currNormPt,
    radiusPx,
    canvasW,
    canvasH,
    opts,
  );
  if (hitIds.size === 0) {
    return { strokes, changed: false };
  }
  return {
    strokes: strokes.filter((s) => !hitIds.has(s.id)),
    changed: true,
  };
}

/**
 * GoodNotes-style Precision / Partial Eraser:
 * - Converts normalized [0..1] coordinates into true CSS pixels so eraser circles are never stretched.
 * - Sweeps continuously from prevNormPt -> currNormPt (every max(3, radiusPx * 0.45) px) so fast swipes never skip.
 * - Analytically splits freehand strokes (pencil / pen / highlighter) at exact circle intersections with
 *   interpolated boundary points, emits fresh unique stroke IDs, and discards degenerate (<2 pts or <2px) fragments.
 * - Removes geometric shapes (line / arrow / rect / ellipse) cleanly when touched.
 */
export function eraseStrokesPrecision(
  strokes: InkStroke[],
  prevNormPt: readonly [number, number],
  currNormPt: readonly [number, number],
  radiusPx: number,
  canvasW: number,
  canvasH: number,
  opts?: EraseStrokesOptions,
): EraseStrokesResult {
  if (!Array.isArray(strokes) || strokes.length === 0) {
    return { strokes, changed: false };
  }

  const safeW = Math.max(1, canvasW);
  const safeH = Math.max(1, canvasH);
  const safeR = Math.max(2, radiusPx);
  const highlighterOnly = Boolean(opts?.highlighterOnly);

  const centers = buildSweepCenters(prevNormPt, currNormPt, safeR, safeW, safeH);
  const x0 = clamp(prevNormPt[0], 0, 1) * safeW;
  const y0 = clamp(prevNormPt[1], 0, 1) * safeH;
  const x1 = clamp(currNormPt[0], 0, 1) * safeW;
  const y1 = clamp(currNormPt[1], 0, 1) * safeH;
  const sweepMinX = Math.min(x0, x1) - safeR;
  const sweepMaxX = Math.max(x0, x1) + safeR;
  const sweepMinY = Math.min(y0, y1) - safeR;
  const sweepMaxY = Math.max(y0, y1) + safeR;

  const nextStrokes: InkStroke[] = [];
  let changed = false;

  for (const stroke of strokes) {
    if (highlighterOnly && stroke.tool !== 'highlighter') {
      nextStrokes.push(stroke);
      continue;
    }

    const pts = toPixelPoints(stroke, safeW, safeH);
    if (pts.length === 0) continue;

    const bbox = getStrokePixelBbox(pts);
    if (
      sweepMaxX < bbox.minX ||
      sweepMinX > bbox.maxX ||
      sweepMaxY < bbox.minY ||
      sweepMinY > bbox.maxY
    ) {
      nextStrokes.push(stroke);
      continue;
    }

    if (SHAPE_STROKE_TOOLS.has(stroke.tool)) {
      let hitShape = false;
      for (const c of centers) {
        if (hitTestShapeInPixels(stroke.tool, pts, c.cx, c.cy, safeR)) {
          hitShape = true;
          break;
        }
      }
      if (hitShape) {
        changed = true;
      } else {
        nextStrokes.push(stroke);
      }
      continue;
    }

    // Freehand stroke (pencil / pen / highlighter): sequentially carve with every swept circle
    let activePieces: PixelPoint[][] = [pts];
    let strokeWasCut = false;

    for (const c of centers) {
      if (activePieces.length === 0) break;
      const nextPieces: PixelPoint[][] = [];
      for (const piece of activePieces) {
        const res = subtractCircleFromPolyline(piece, c.cx, c.cy, safeR);
        if (res.cut) strokeWasCut = true;
        for (const p of res.pieces) {
          nextPieces.push(p);
        }
      }
      activePieces = nextPieces;
    }

    if (!strokeWasCut) {
      nextStrokes.push(stroke);
      continue;
    }

    changed = true;
    for (const piece of activePieces) {
      if (piece.length < 2 || polylinePixelLength(piece) < 2) {
        continue;
      }
      const normPoints: Array<[number, number, number]> = piece.map((pt) => [
        clamp(pt.x / safeW, 0, 1),
        clamp(pt.y / safeH, 0, 1),
        clamp(pt.pressure, 0.05, 1),
      ]);
      nextStrokes.push({
        id: createSplitStrokeId(),
        tool: stroke.tool,
        color: stroke.color,
        width: stroke.width,
        opacity: stroke.opacity,
        anchor: { ...stroke.anchor },
        points: normPoints,
        createdAt: stroke.createdAt,
      });
    }
  }

  return changed ? { strokes: nextStrokes, changed: true } : { strokes, changed: false };
}

function round3(n: number): number {
  return Math.round(clamp(n, 0, 1) * 1000) / 1000;
}

function computeStrokeNormBbox(stroke: InkStroke): [number, number, number, number] | null {
  const pts = stroke.points;
  if (!Array.isArray(pts) || pts.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  if (
    stroke.tool === 'line' ||
    stroke.tool === 'arrow' ||
    stroke.tool === 'rect' ||
    stroke.tool === 'ellipse'
  ) {
    const p0 = pts[0];
    const p1 = pts[pts.length - 1];
    minX = Math.min(p0[0], p1[0]);
    maxX = Math.max(p0[0], p1[0]);
    minY = Math.min(p0[1], p1[1]);
    maxY = Math.max(p0[1], p1[1]);
  } else {
    for (const pt of pts) {
      if (pt[0] < minX) minX = pt[0];
      if (pt[0] > maxX) maxX = pt[0];
      if (pt[1] < minY) minY = pt[1];
      if (pt[1] > maxY) maxY = pt[1];
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return [clamp(minX, 0, 1), clamp(minY, 0, 1), clamp(maxX, 0, 1), clamp(maxY, 0, 1)];
}

function boxesIntersect(
  a: [number, number, number, number],
  b: [number, number, number, number],
  pad = 0.008,
): boolean {
  return (
    a[0] - pad <= b[2] &&
    a[2] + pad >= b[0] &&
    a[1] - pad <= b[3] &&
    a[3] + pad >= b[1]
  );
}

const CONTENT_BLOCK_SELECTOR = 'h1, h2, h3, h4, p, li, blockquote, pre, tr';

/**
 * Extracts structured spatial ink awareness (<2ms): computes each stroke's normalized
 * bounding box and intersects it against rendered content blocks inside containerEl
 * so the Harness automatically knows what text/formulas the user circled or underlined.
 */
export function extractInkRegionContext(
  containerEl: HTMLElement | null,
  strokes: InkStroke[],
): InkRegionContext | null {
  if (!Array.isArray(strokes) || strokes.length === 0) return null;

  const toolsSet = new Set<InkToolKind>();
  const colorsSet = new Set<string>();
  let latestUpdatedAt = '';

  const strokeBoxes: Array<{
    stroke: InkStroke;
    bbox: [number, number, number, number];
  }> = [];

  for (const stroke of strokes) {
    toolsSet.add(stroke.tool);
    if (stroke.color) colorsSet.add(stroke.color);
    if (stroke.createdAt && stroke.createdAt > latestUpdatedAt) {
      latestUpdatedAt = stroke.createdAt;
    }
    const bbox = computeStrokeNormBbox(stroke);
    if (bbox) {
      strokeBoxes.push({ stroke, bbox });
    }
  }

  const circledExcerpts: InkRegionContext['circledExcerpts'] = [];

  if (
    containerEl &&
    typeof window !== 'undefined' &&
    typeof containerEl.getBoundingClientRect === 'function' &&
    strokeBoxes.length > 0
  ) {
    const containerRect = containerEl.getBoundingClientRect();
    const fullW = containerEl.offsetWidth || containerRect.width;
    const fullH = containerEl.offsetHeight || containerRect.height;

    if (fullW > 0 && fullH > 0) {
      const candidates = Array.from(
        containerEl.querySelectorAll<HTMLElement>(CONTENT_BLOCK_SELECTOR),
      );
      const seenTexts = new Set<string>();

      for (const el of candidates) {
        if (el.closest?.('[data-ink-overlay="true"]')) continue;
        // Prefer leaf content blocks so parent blockquotes/list items do not duplicate child <p> text
        if (el.querySelector(CONTENT_BLOCK_SELECTOR)) continue;

        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;

        const blockBox: [number, number, number, number] = [
          clamp((rect.left - containerRect.left) / fullW, 0, 1),
          clamp((rect.top - containerRect.top) / fullH, 0, 1),
          clamp((rect.right - containerRect.left) / fullW, 0, 1),
          clamp((rect.bottom - containerRect.top) / fullH, 0, 1),
        ];

        const hitTools = new Set<InkToolKind>();
        const hitColors = new Set<string>();
        let unionMinX = 1;
        let unionMinY = 1;
        let unionMaxX = 0;
        let unionMaxY = 0;
        let hitCount = 0;

        for (const item of strokeBoxes) {
          if (boxesIntersect(item.bbox, blockBox, 0.008)) {
            hitCount += 1;
            hitTools.add(item.stroke.tool);
            if (item.stroke.color) hitColors.add(item.stroke.color);
            if (item.bbox[0] < unionMinX) unionMinX = item.bbox[0];
            if (item.bbox[1] < unionMinY) unionMinY = item.bbox[1];
            if (item.bbox[2] > unionMaxX) unionMaxX = item.bbox[2];
            if (item.bbox[3] > unionMaxY) unionMaxY = item.bbox[3];
          }
        }

        if (hitCount === 0) continue;

        const rawText = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!rawText) continue;

        const snippet = rawText.length > 220 ? `${rawText.slice(0, 219)}…` : rawText;
        if (seenTexts.has(snippet)) continue;
        seenTexts.add(snippet);

        circledExcerpts.push({
          text: snippet,
          tools: Array.from(hitTools),
          colors: Array.from(hitColors),
          bbox: [
            round3(unionMinX),
            round3(unionMinY),
            round3(unionMaxX),
            round3(unionMaxY),
          ],
        });

        if (circledExcerpts.length >= 12) break;
      }

      circledExcerpts.sort((a, b) => a.bbox[1] - b.bbox[1]);
    }
  }

  return {
    strokeCount: strokes.length,
    toolsUsed: Array.from(toolsSet),
    colorsUsed: Array.from(colorsSet),
    circledExcerpts,
    updatedAt: latestUpdatedAt || new Date().toISOString(),
  };
}

/**
 * Draws all normalized InkStrokes onto a Canvas2D context at (width x height).
 */
export function drawStrokesOnCanvas(
  ctx: CanvasRenderingContext2D,
  strokes: InkStroke[],
  width: number,
  height: number,
): void {
  if (!strokes || strokes.length === 0 || width <= 0 || height <= 0) return;
  const hasPath2D = typeof Path2D !== 'undefined';

  for (const stroke of strokes) {
    const rendered = renderStrokeToSvg(stroke, width, height);
    if (!rendered.d) continue;

    ctx.save();
    ctx.globalAlpha = rendered.opacity;
    ctx.lineCap = rendered.strokeLinecap ?? 'round';
    ctx.lineJoin = rendered.strokeLinejoin ?? 'round';

    if (hasPath2D) {
      const path = new Path2D(rendered.d);
      if (rendered.fill && rendered.fill !== 'none') {
        ctx.fillStyle = rendered.fill;
        ctx.fill(path);
      }
      if (rendered.stroke && rendered.stroke !== 'none') {
        ctx.strokeStyle = rendered.stroke;
        ctx.lineWidth = rendered.strokeWidth ?? 3;
        ctx.stroke(path);
      }
    } else {
      // Minimal Canvas2D fallback when Path2D is unavailable
      const pts = toPixelPoints(stroke, width, height);
      if (pts.length > 0) {
        ctx.strokeStyle = rendered.stroke ?? rendered.fill ?? stroke.color;
        ctx.lineWidth = rendered.strokeWidth ?? resolveScaledWidth(stroke, width);
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i += 1) {
          ctx.lineTo(pts[i].x, pts[i].y);
        }
        ctx.stroke();
      }
    }

    ctx.restore();
  }
}

function drawPaperGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  bgColor: string,
  dotColor: string,
): void {
  ctx.save();
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = dotColor;
  const step = 20;
  for (let y = step; y < height; y += step) {
    for (let x = step; x < width; x += step) {
      ctx.fillRect(x, y, 1.5, 1.5);
    }
  }
  ctx.restore();
}

function drawWrappedTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxY: number,
): number {
  const safeMaxW = Math.max(40, maxWidth);
  let curY = y;
  const paragraphs = text.split(/\r?\n/);

  for (const para of paragraphs) {
    if (curY > maxY) break;
    if (!para.trim()) {
      curY += lineHeight * 0.65;
      continue;
    }

    let line = '';
    for (const ch of para) {
      const candidate = line + ch;
      if (line.length > 0 && ctx.measureText(candidate).width > safeMaxW) {
        ctx.fillText(line, x, curY);
        curY += lineHeight;
        if (curY > maxY) return curY;
        line = ch === ' ' ? '' : ch;
      } else {
        line = candidate;
      }
    }
    if (line) {
      ctx.fillText(line, x, curY);
      curY += lineHeight;
    }
  }
  return curY;
}

function isOpaqueColor(color: string | null | undefined): boolean {
  if (!color) return false;
  const c = color.trim().toLowerCase();
  if (!c || c === 'transparent' || c === 'rgba(0, 0, 0, 0)') return false;
  return true;
}

function getMediaDimensions(
  mediaEl: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
): { w: number; h: number } {
  if (typeof HTMLVideoElement !== 'undefined' && mediaEl instanceof HTMLVideoElement) {
    return {
      w: mediaEl.videoWidth || mediaEl.clientWidth || 0,
      h: mediaEl.videoHeight || mediaEl.clientHeight || 0,
    };
  }
  if (typeof HTMLCanvasElement !== 'undefined' && mediaEl instanceof HTMLCanvasElement) {
    return {
      w: mediaEl.width || mediaEl.clientWidth || 0,
      h: mediaEl.height || mediaEl.clientHeight || 0,
    };
  }
  const img = mediaEl as HTMLImageElement;
  return {
    w: img.naturalWidth || img.width || img.clientWidth || 0,
    h: img.naturalHeight || img.height || img.clientHeight || 0,
  };
}

function renderDomContainerSnapshot(
  ctx: CanvasRenderingContext2D,
  containerEl: HTMLElement,
  fullW: number,
  fullH: number,
  cropTop: number,
  cropH: number,
  scale: number,
  opts: CaptureAnnotatedRegionOptions,
): boolean {
  const containerRect = containerEl.getBoundingClientRect();
  if (containerRect.width <= 0 || containerRect.height <= 0) return false;

  const isDark =
    typeof document !== 'undefined' &&
    document.documentElement.getAttribute('data-theme') === 'chalk-dark';
  const bgFallback = isDark ? '#17181B' : '#FAF6EC';
  const inkFallback = isDark ? '#ECE7DB' : '#1E1D1B';
  const dotColor = isDark ? 'rgba(236, 231, 219, 0.08)' : 'rgba(30, 29, 27, 0.08)';

  const containerStyle = window.getComputedStyle(containerEl);
  const bg = isOpaqueColor(containerStyle.backgroundColor)
    ? containerStyle.backgroundColor
    : bgFallback;

  drawPaperGrid(ctx, fullW * scale, cropH * scale, bg, dotColor);

  let paintedContentNodes = 0;
  let hasIframe = false;

  try {
    // 1. Paint visual container boxes (mark highlights, code blocks, blockquotes, tables, media)
    const walker = document.createTreeWalker(
      containerEl,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    );
    const range = document.createRange();

    let node: Node | null = walker.nextNode();
    while (node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        if (el.getAttribute('data-ink-overlay') === 'true') {
          node = walker.nextNode();
          continue;
        }
        // Skip descendants inside ink overlay
        if (el.closest?.('[data-ink-overlay="true"]')) {
          node = walker.nextNode();
          continue;
        }

        const tag = el.tagName.toLowerCase();
        if (tag === 'iframe') {
          hasIframe = true;
          node = walker.nextNode();
          continue;
        }

        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
          node = walker.nextNode();
          continue;
        }

        const relX = rect.left - containerRect.left;
        const relY = rect.top - containerRect.top - cropTop;
        if (relY + rect.height < -20 || relY > cropH + 20) {
          node = walker.nextNode();
          continue;
        }

        // Paint embedded images / canvases / videos at exact coordinates
        if (tag === 'img' || tag === 'canvas' || tag === 'video') {
          try {
            ctx.drawImage(
              el as HTMLImageElement | HTMLCanvasElement | HTMLVideoElement,
              relX * scale,
              relY * scale,
              rect.width * scale,
              rect.height * scale,
            );
            paintedContentNodes += 1;
          } catch {
            // Ignore cross-origin tainted media
          }
          node = walker.nextNode();
          continue;
        }

        // Paint highlight / code / blockquote / table header backgrounds cleanly
        if (
          tag === 'mark' ||
          tag === 'pre' ||
          tag === 'blockquote' ||
          tag === 'code' ||
          tag === 'th' ||
          tag === 'td'
        ) {
          const style = window.getComputedStyle(el);
          if (isOpaqueColor(style.backgroundColor)) {
            ctx.save();
            ctx.fillStyle = style.backgroundColor;
            ctx.fillRect(
              relX * scale,
              relY * scale,
              rect.width * scale,
              rect.height * scale,
            );
            ctx.restore();
          }
          if (tag === 'blockquote' || tag === 'pre') {
            ctx.save();
            ctx.strokeStyle = isDark ? 'rgba(236,231,219,0.4)' : 'rgba(30,29,27,0.35)';
            ctx.lineWidth = Math.max(1, 1.5 * scale);
            ctx.strokeRect(
              relX * scale,
              relY * scale,
              rect.width * scale,
              rect.height * scale,
            );
            ctx.restore();
          }
        }
      } else if (node.nodeType === Node.TEXT_NODE) {
        const raw = node.textContent ?? '';
        const text = raw.replace(/\s+/g, ' ');
        if (!text.trim()) {
          node = walker.nextNode();
          continue;
        }

        const parentEl = node.parentElement;
        if (!parentEl || parentEl.closest?.('[data-ink-overlay="true"]')) {
          node = walker.nextNode();
          continue;
        }
        const parentTag = parentEl.tagName.toLowerCase();
        if (parentTag === 'script' || parentTag === 'style' || parentTag === 'noscript') {
          node = walker.nextNode();
          continue;
        }

        const style = window.getComputedStyle(parentEl);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
          node = walker.nextNode();
          continue;
        }

        range.selectNodeContents(node);
        const rects = Array.from(range.getClientRects()).filter(
          (r) => r.width > 0 && r.height > 0,
        );
        if (rects.length === 0) {
          node = walker.nextNode();
          continue;
        }

        const firstRect = rects[0];
        const lastRect = rects[rects.length - 1];
        const topRel = firstRect.top - containerRect.top - cropTop;
        const bottomRel = lastRect.bottom - containerRect.top - cropTop;
        if (bottomRel < -20 || topRel > cropH + 20) {
          node = walker.nextNode();
          continue;
        }

        const fontSizePx = parseFloat(style.fontSize) || 14;
        const scaledFontSize = Math.max(8, fontSizePx * scale);
        const fontWeight = style.fontWeight || '600';
        const fontFamily =
          style.fontFamily ||
          '"HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei UI", sans-serif';
        const lineHeightPx = parseFloat(style.lineHeight) || fontSizePx * 1.45;
        const textColor = isOpaqueColor(style.color) ? style.color : inkFallback;

        ctx.save();
        ctx.font = `${fontWeight} ${fmt(scaledFontSize)}px ${fontFamily}`;
        ctx.fillStyle = textColor;
        ctx.textBaseline = 'top';

        // Paint underline/wavy decoration if highlighted with underline/wavy style
        const decLine = style.textDecorationLine || '';
        const hasUnderline = decLine.includes('underline');

        if (rects.length === 1) {
          const drawX = (firstRect.left - containerRect.left) * scale;
          const drawY = topRel * scale;
          ctx.fillText(text.trim(), drawX, drawY);
          if (hasUnderline) {
            ctx.strokeStyle = isOpaqueColor(style.textDecorationColor)
              ? style.textDecorationColor
              : textColor;
            ctx.lineWidth = Math.max(1.5, 2 * scale);
            ctx.beginPath();
            ctx.moveTo(drawX, drawY + firstRect.height * scale);
            ctx.lineTo(drawX + firstRect.width * scale, drawY + firstRect.height * scale);
            ctx.stroke();
          }
        } else {
          // Multi-line wrapped text: wrap cleanly inside parent block width starting at firstRect
          const parentRect = parentEl.getBoundingClientRect();
          const blockLeft = Math.max(0, parentRect.left - containerRect.left);
          const blockMaxW = Math.max(80, parentRect.width) * scale;
          const drawX = blockLeft * scale;
          const drawY = topRel * scale;
          drawWrappedTextLines(
            ctx,
            text.trim(),
            drawX,
            drawY,
            blockMaxW,
            lineHeightPx * scale,
            cropH * scale + 20,
          );
        }

        ctx.restore();
        paintedContentNodes += 1;
      }

      node = walker.nextNode();
    }
  } catch {
    // Fall through to structured card text fallback if DOM traversal fails
  }

  // If the container only held a cross-origin sandboxed iframe, draw a clean card header + excerpt context
  if (paintedContentNodes === 0) {
    const pad = 28 * scale;
    const w = fullW * scale;
    const h = cropH * scale;
    ctx.save();
    ctx.strokeStyle = inkFallback;
    ctx.lineWidth = Math.max(2, 2.5 * scale);
    ctx.strokeRect(pad * 0.5, pad * 0.5, w - pad, h - pad);

    let yCursor = pad * 1.1;
    if (opts.title) {
      ctx.font = `900 ${fmt(20 * scale)}px "HarmonyOS Sans SC", "Microsoft YaHei UI", sans-serif`;
      ctx.fillStyle = inkFallback;
      ctx.textBaseline = 'top';
      yCursor = drawWrappedTextLines(ctx, opts.title, pad, yCursor, w - pad * 2, 28 * scale, h - pad);
      yCursor += 8 * scale;
    }

    const locale = getStoredLocale();
    const noteText =
      opts.excerptText?.trim() ||
      (hasIframe ? tOs(locale, 'ink.interactiveSnapshotNote') : '');
    if (noteText) {
      ctx.font = `600 ${fmt(14 * scale)}px "HarmonyOS Sans SC", "Microsoft YaHei UI", sans-serif`;
      ctx.fillStyle = isDark ? '#CFC9BC' : '#42403C';
      ctx.textBaseline = 'top';
      drawWrappedTextLines(ctx, noteText, pad, yCursor, w - pad * 2, 22 * scale, h - pad);
    }
    ctx.restore();
  }

  return true;
}

/**
 * Composites a video/canvas/image frame OR a visually aligned card snapshot together with
 * all vector InkStrokes into a JPEG data URL (max 1280px) ready to attach to multimodal AI.
 */
export async function captureAnnotatedRegionDataUrl(
  opts: CaptureAnnotatedRegionOptions,
): Promise<string | null> {
  if (typeof document === 'undefined') return null;

  const maxDim = clamp(opts.maxDimension ?? 1280, 320, 2048);
  const strokes = Array.isArray(opts.strokes) ? opts.strokes : [];

  // Mode A: Direct media element (<video>, <canvas>, <img>) + exact overlay strokes
  if (opts.mediaEl) {
    const { w: rawW, h: rawH } = getMediaDimensions(opts.mediaEl);
    if (rawW > 0 && rawH > 0) {
      const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
      const outW = Math.max(1, Math.round(rawW * scale));
      const outH = Math.max(1, Math.round(rawH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      try {
        ctx.fillStyle = '#FAF6EC';
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(opts.mediaEl, 0, 0, outW, outH);
        drawStrokesOnCanvas(ctx, strokes, outW, outH);
        return canvas.toDataURL('image/jpeg', 0.86);
      } catch {
        // Fall through to container/text fallback if media is cross-origin tainted
      }
    }
  }

  // Mode B: Container DOM snapshot with exact aligned ink overlay (smart vertical crop on long cards)
  if (opts.containerEl) {
    const rect = opts.containerEl.getBoundingClientRect();
    const fullW = Math.max(320, Math.round(opts.containerEl.offsetWidth || rect.width || 720));
    const fullH = Math.max(240, Math.round(opts.containerEl.offsetHeight || rect.height || 540));

    let cropTop = 0;
    let cropH = fullH;

    // On tall cards (> 1.8x width), crop closely around the drawn strokes so text stays sharp for AI
    if (fullH > fullW * 1.8 && strokes.length > 0) {
      let minNormY = 1;
      let maxNormY = 0;
      for (const s of strokes) {
        for (const pt of s.points) {
          if (pt[1] < minNormY) minNormY = pt[1];
          if (pt[1] > maxNormY) maxNormY = pt[1];
        }
      }
      const padPx = 220;
      const topPx = Math.max(0, Math.floor(minNormY * fullH) - padPx);
      const bottomPx = Math.min(fullH, Math.ceil(maxNormY * fullH) + padPx);
      const minWindow = Math.min(fullH, Math.round(fullW * 1.1));
      cropTop = topPx;
      cropH = Math.max(minWindow, bottomPx - topPx);
      if (cropTop + cropH > fullH) {
        cropTop = Math.max(0, fullH - cropH);
      }
    }

    const scale = Math.min(1.5, maxDim / Math.max(fullW, cropH));
    const outW = Math.max(1, Math.round(fullW * scale));
    const outH = Math.max(1, Math.round(cropH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    renderDomContainerSnapshot(ctx, opts.containerEl, fullW, fullH, cropTop, cropH, scale, opts);

    // Draw vector strokes aligned to the exact same full container coordinate system
    ctx.save();
    ctx.translate(0, -cropTop * scale);
    drawStrokesOnCanvas(ctx, strokes, fullW * scale, fullH * scale);
    ctx.restore();

    try {
      return canvas.toDataURL('image/jpeg', 0.86);
    } catch {
      return null;
    }
  }

  // Mode C: Standalone sketchbook fallback (title + excerpt + strokes)
  const outW = Math.min(maxDim, 960);
  const outH = Math.round(outW * 0.7);
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  drawPaperGrid(ctx, outW, outH, '#FAF6EC', 'rgba(30, 29, 27, 0.08)');
  let yCursor = 28;
  if (opts.title) {
    ctx.font = '900 22px "HarmonyOS Sans SC", "Microsoft YaHei UI", sans-serif';
    ctx.fillStyle = '#1E1D1B';
    ctx.textBaseline = 'top';
    yCursor = drawWrappedTextLines(ctx, opts.title, 28, yCursor, outW - 56, 30, outH - 28);
    yCursor += 10;
  }
  if (opts.excerptText) {
    ctx.font = '600 15px "HarmonyOS Sans SC", "Microsoft YaHei UI", sans-serif';
    ctx.fillStyle = '#3F3D39';
    ctx.textBaseline = 'top';
    drawWrappedTextLines(ctx, opts.excerptText, 28, yCursor, outW - 56, 24, outH - 28);
  }
  drawStrokesOnCanvas(ctx, strokes, outW, outH);

  try {
    return canvas.toDataURL('image/jpeg', 0.86);
  } catch {
    return null;
  }
}

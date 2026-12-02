import * as THREE from 'three';

// =============================================================================
// 1. LATTICE 01 CAD TYPES & DEFAULTS
// =============================================================================

export type LatticePlateMaterial = 'cobalt' | 'frosted';
export type LatticePlateFamily = 'A' | 'B' | 'C' | 'D' | 'CORE';
export type LatticeViewMode = 'lamp' | 'explode' | 'bed';
export type LatticeExportKind =
  | '3mf-kit'
  | 'stl-bed-cobalt'
  | 'stl-bed-frosted'
  | 'stl-assembled'
  | 'dxf-flat';

export interface LatticePoint2D {
  x: number;
  y: number;
}

export interface LatticeVec3 {
  x: number;
  y: number;
  z: number;
}

export interface LatticeQuat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface LatticeCadParams {
  thicknessMm: number;
  toleranceMm: number;
  scale: number;
  cornerRadiusMm: number;
}

export interface LatticeLightSettings {
  enabled: boolean;
  intensity: number;
  kelvin: number;
  rimFill: number;
}

export interface LatticePlateSpec {
  id: string;
  name: string;
  family: LatticePlateFamily;
  material: LatticePlateMaterial;
  outerLoop: LatticePoint2D[];
  holes: LatticePoint2D[][];
  thicknessMm: number;
  slotCount: number;
  bounds2D: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    width: number;
    height: number;
  };
  assembledPosition: LatticeVec3;
  assembledQuaternion: LatticeQuat;
  explodeOffset: LatticeVec3;
}

export interface LatticeAssembly {
  params: LatticeCadParams;
  parts: LatticePlateSpec[];
  overallDimensionsMm: {
    width: number;
    depth: number;
    height: number;
  };
  bulbCenterMm: LatticeVec3;
  bulbRadiusMm: number;
  minWorldYMm: number;
}

export interface LatticePackedPlacement {
  partId: string;
  material: LatticePlateMaterial;
  bedIndex: number;
  x: number;
  y: number;
  rotated90: boolean;
  placedMinX: number;
  placedMaxX: number;
  placedMinY: number;
  placedMaxY: number;
}

export interface LatticePrintBed {
  bedIndex: number;
  material: LatticePlateMaterial;
  label: string;
  bedSizeMm: number;
  placements: LatticePackedPlacement[];
  utilizationPct: number;
}

export const DEFAULT_LATTICE_CAD_PARAMS: LatticeCadParams = {
  thicknessMm: 2.4,
  toleranceMm: 0.15,
  scale: 1.0,
  cornerRadiusMm: 3.6,
};

export const DEFAULT_LATTICE_LIGHT_SETTINGS: LatticeLightSettings = {
  enabled: true,
  intensity: 0.92,
  kelvin: 2700,
  rimFill: 0.34,
};

export const LATTICE_KELVIN_PRESETS = [2200, 2700, 3200, 4500] as const;

// =============================================================================
// 2. PARAMETRIC INTERLOCKING CAD ENGINE (EXACT MILLIMETERS, FLAT-PRINT READY)
// =============================================================================

const TILT_DEG = 44;
const TILT_RAD = (TILT_DEG * Math.PI) / 180;
const COS_T = Math.cos(TILT_RAD);
const SIN_T = Math.sin(TILT_RAD);

const BASIS_U: LatticeVec3 = { x: COS_T, y: SIN_T, z: 0 };
const BASIS_V: LatticeVec3 = { x: -SIN_T, y: COS_T, z: 0 };
const BASIS_W: LatticeVec3 = { x: 0, y: 0, z: 1 };

const WORLD_X: LatticeVec3 = { x: 1, y: 0, z: 0 };
const WORLD_Y: LatticeVec3 = { x: 0, y: 1, z: 0 };
const WORLD_Z: LatticeVec3 = { x: 0, y: 0, z: 1 };

function add3(a: LatticeVec3, b: LatticeVec3): LatticeVec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function scale3(v: LatticeVec3, s: number): LatticeVec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

function basisToQuaternion(ex: LatticeVec3, ey: LatticeVec3, ez: LatticeVec3): LatticeQuat {
  const m00 = ex.x, m01 = ey.x, m02 = ez.x;
  const m10 = ex.y, m11 = ey.y, m12 = ez.y;
  const m20 = ex.z, m21 = ey.z, m22 = ez.z;

  const trace = m00 + m11 + m22;
  let x = 0, y = 0, z = 0, w = 1;

  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1.0);
    w = 0.25 / s;
    x = (m21 - m12) * s;
    y = (m02 - m20) * s;
    z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2.0 * Math.sqrt(1.0 + m00 - m11 - m22);
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2.0 * Math.sqrt(1.0 + m11 - m00 - m22);
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = 2.0 * Math.sqrt(1.0 + m22 - m00 - m11);
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }

  const len = Math.hypot(x, y, z, w) || 1;
  return { x: x / len, y: y / len, z: z / len, w: w / len };
}

export function rotateVec3ByQuat(v: LatticeVec3, q: LatticeQuat): LatticeVec3 {
  const ix = q.w * v.x + q.y * v.z - q.z * v.y;
  const iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x;
  const iw = -q.x * v.x - q.y * v.y - q.z * v.z;

  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  };
}

export function localToWorld(
  lx: number,
  ly: number,
  lz: number,
  pos: LatticeVec3,
  quat: LatticeQuat,
): LatticeVec3 {
  const r = rotateVec3ByQuat({ x: lx, y: ly, z: lz }, quat);
  return { x: r.x + pos.x, y: r.y + pos.y, z: r.z + pos.z };
}

function computeBounds2D(points: LatticePoint2D[]) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

function cleanLoop(pts: LatticePoint2D[]): LatticePoint2D[] {
  const cleaned: LatticePoint2D[] = [];
  for (const p of pts) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.05) {
      cleaned.push(p);
    }
  }
  if (
    cleaned.length > 2 &&
    Math.hypot(
      cleaned[0].x - cleaned[cleaned.length - 1].x,
      cleaned[0].y - cleaned[cleaned.length - 1].y,
    ) < 0.05
  ) {
    cleaned.pop();
  }
  return cleaned;
}

function makeCircleLoop(
  cx: number,
  cy: number,
  radius: number,
  segments = 36,
  cw = true,
): LatticePoint2D[] {
  const pts: LatticePoint2D[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    const angle = cw ? -t : t;
    pts.push({
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
    });
  }
  return pts;
}

function makeRoundedRectLoop(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  radius: number,
  arcSegs = 5,
  cw = false,
): LatticePoint2D[] {
  const w = x1 - x0;
  const h = y1 - y0;
  const r = Math.max(0.5, Math.min(radius, w * 0.45, h * 0.45));
  const corners = [
    { cx: x1 - r, cy: y0 + r, start: -Math.PI / 2, end: 0 },
    { cx: x1 - r, cy: y1 - r, start: 0, end: Math.PI / 2 },
    { cx: x0 + r, cy: y1 - r, start: Math.PI / 2, end: Math.PI },
    { cx: x0 + r, cy: y0 + r, start: Math.PI, end: (3 * Math.PI) / 2 },
  ];

  const pts: LatticePoint2D[] = [];
  for (const c of corners) {
    for (let i = 0; i <= arcSegs; i++) {
      const a = c.start + ((c.end - c.start) * i) / arcSegs;
      pts.push({ x: c.cx + Math.cos(a) * r, y: c.cy + Math.sin(a) * r });
    }
  }
  if (cw) pts.reverse();
  return cleanLoop(pts);
}

function pushArc(
  pts: LatticePoint2D[],
  cx: number,
  cy: number,
  r: number,
  startRad: number,
  endRad: number,
  segs = 4,
) {
  for (let i = 0; i <= segs; i++) {
    const a = startRad + ((endRad - startRad) * i) / segs;
    pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
}

interface EdgeSlot {
  pos: number;
  width: number;
  depth: number;
}

interface DomeFrontTiers {
  step1: number;
  step2: number;
  wOuter: number;
  wMid: number;
  wCore: number;
}

function evalDomeFrontW(absCoord: number, tiers: DomeFrontTiers): number {
  if (absCoord <= tiers.step2) return tiers.wCore;
  if (absCoord <= tiers.step1) return tiers.wMid;
  return tiers.wOuter;
}

function buildSteppedDomePlateA(opts: {
  spanMin: number;
  spanMax: number;
  wMin: number;
  tiers: DomeFrontTiers;
  cornerRadius: number;
  bottomSlots: EdgeSlot[];
}): LatticePoint2D[] {
  const { spanMin, spanMax, wMin, tiers, cornerRadius } = opts;
  const r = Math.min(cornerRadius, 3.6);
  const s1 = tiers.step1;
  const s2 = tiers.step2;
  const wR = evalDomeFrontW(Math.abs(spanMax), tiers);
  const wL = evalDomeFrontW(Math.abs(spanMin), tiers);

  const bSlots = opts.bottomSlots
    .filter((s) => s.pos - s.width / 2 > spanMin + r + 1.2 && s.pos + s.width / 2 < spanMax - r - 1.2)
    .sort((a, b) => a.pos - b.pos);

  const pts: LatticePoint2D[] = [];
  pushArc(pts, spanMin + r, wMin + r, r, Math.PI, (3 * Math.PI) / 2, 4);

  for (const s of bSlots) {
    const hw = s.width / 2;
    pts.push({ x: s.pos - hw, y: wMin });
    pts.push({ x: s.pos - hw, y: wMin + s.depth });
    pts.push({ x: s.pos + hw, y: wMin + s.depth });
    pts.push({ x: s.pos + hw, y: wMin });
  }

  pushArc(pts, spanMax - r, wMin + r, r, -Math.PI / 2, 0, 4);
  pushArc(pts, spanMax - r, wR - r, r, 0, Math.PI / 2, 4);

  const stepR = Math.min(2.2, r * 0.65);

  if (spanMax > s1 + 4 && tiers.wMid > tiers.wOuter + 1.5) {
    pts.push({ x: s1, y: tiers.wOuter });
    pushArc(pts, s1 - stepR, tiers.wMid - stepR, stepR, 0, Math.PI / 2, 3);
  }
  if (spanMax > s2 + 4 && tiers.wCore > tiers.wMid + 1.5) {
    pts.push({ x: s2, y: Math.min(tiers.wMid, spanMax > s1 + 4 ? tiers.wMid : wR) });
    pushArc(pts, s2 - stepR, tiers.wCore - stepR, stepR, 0, Math.PI / 2, 3);
  }
  if (-spanMin > s2 + 4 && tiers.wCore > tiers.wMid + 1.5) {
    pushArc(pts, -s2 + stepR, tiers.wCore - stepR, stepR, Math.PI / 2, Math.PI, 3);
    pts.push({ x: -s2, y: tiers.wMid });
  }
  if (-spanMin > s1 + 4 && tiers.wMid > tiers.wOuter + 1.5) {
    pushArc(pts, -s1 + stepR, tiers.wMid - stepR, stepR, Math.PI / 2, Math.PI, 3);
    pts.push({ x: -s1, y: tiers.wOuter });
  }

  pushArc(pts, spanMin + r, wL - r, r, Math.PI / 2, Math.PI, 4);
  return cleanLoop(pts);
}

function buildSteppedDomePlateB(opts: {
  spanMin: number;
  spanMax: number;
  wMin: number;
  tiers: DomeFrontTiers;
  cornerRadius: number;
  rightSlots: EdgeSlot[];
}): LatticePoint2D[] {
  const { spanMin, spanMax, wMin, tiers, cornerRadius } = opts;
  const r = Math.min(cornerRadius, 3.6);
  const stepR = Math.min(2.2, r * 0.65);
  const s1 = tiers.step1;
  const s2 = tiers.step2;
  const wBot = evalDomeFrontW(Math.abs(spanMin), tiers);
  const wTop = evalDomeFrontW(Math.abs(spanMax), tiers);

  interface Seg {
    yStart: number;
    yEnd: number;
    xVal: number;
  }
  const breakpoints = [spanMin];
  if (-s1 > spanMin + 4 && -s1 < spanMax - 4 && tiers.wMid > tiers.wOuter + 1.5) {
    breakpoints.push(-s1);
  }
  if (-s2 > spanMin + 4 && -s2 < spanMax - 4 && tiers.wCore > tiers.wMid + 1.5) {
    breakpoints.push(-s2);
  }
  if (s2 > spanMin + 4 && s2 < spanMax - 4 && tiers.wCore > tiers.wMid + 1.5) {
    breakpoints.push(s2);
  }
  if (s1 > spanMin + 4 && s1 < spanMax - 4 && tiers.wMid > tiers.wOuter + 1.5) {
    breakpoints.push(s1);
  }
  breakpoints.push(spanMax);

  const segments: Seg[] = [];
  for (let i = 0; i < breakpoints.length - 1; i++) {
    const yStart = breakpoints[i];
    const yEnd = breakpoints[i + 1];
    const yMid = (yStart + yEnd) * 0.5;
    segments.push({ yStart, yEnd, xVal: evalDomeFrontW(Math.abs(yMid), tiers) });
  }

  const pts: LatticePoint2D[] = [];
  pushArc(pts, wMin + r, spanMin + r, r, Math.PI, (3 * Math.PI) / 2, 4);
  pushArc(pts, wBot - r, spanMin + r, r, -Math.PI / 2, 0, 4);

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const prev = i > 0 ? segments[i - 1] : null;
    const next = i < segments.length - 1 ? segments[i + 1] : null;

    if (prev && Math.abs(seg.xVal - prev.xVal) > 0.5) {
      if (seg.xVal > prev.xVal) {
        pts.push({ x: prev.xVal, y: seg.yStart });
        pushArc(pts, seg.xVal - stepR, seg.yStart + stepR, stepR, -Math.PI / 2, 0, 3);
      } else {
        pushArc(pts, prev.xVal - stepR, seg.yStart - stepR, stepR, 0, Math.PI / 2, 3);
        pts.push({ x: seg.xVal, y: seg.yStart });
      }
    }

    const padBot = i === 0 ? r + 1.2 : stepR + 1.0;
    const padTop = i === segments.length - 1 ? r + 1.2 : stepR + 1.0;
    const segSlots = opts.rightSlots
      .filter((s) => s.pos - s.width / 2 > seg.yStart + padBot && s.pos + s.width / 2 < seg.yEnd - padTop)
      .sort((a, b) => a.pos - b.pos);

    for (const s of segSlots) {
      const hw = s.width / 2;
      pts.push({ x: seg.xVal, y: s.pos - hw });
      pts.push({ x: seg.xVal - s.depth, y: s.pos - hw });
      pts.push({ x: seg.xVal - s.depth, y: s.pos + hw });
      pts.push({ x: seg.xVal, y: s.pos + hw });
    }

    if (!next) {
      pushArc(pts, wTop - r, spanMax - r, r, 0, Math.PI / 2, 4);
    }
  }

  pushArc(pts, wMin + r, spanMax - r, r, Math.PI / 2, Math.PI, 4);
  return cleanLoop(pts);
}

function buildSlottedRectPlate(opts: {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  cornerRadius: number;
  bottomSlots?: EdgeSlot[];
  topSlots?: EdgeSlot[];
  rightSlots?: EdgeSlot[];
  leftSlots?: EdgeSlot[];
  sharpBottom?: boolean;
  topShiftX?: number;
  footToe?: {
    xTip: number;
    yKnee: number;
  };
}): LatticePoint2D[] {
  const { x0, x1, y0, y1 } = opts;
  const maxR = Math.min(opts.cornerRadius, (x1 - x0) * 0.35, (y1 - y0) * 0.35);
  const rBL = opts.sharpBottom ? 1.5 : maxR;
  const rBR = opts.sharpBottom ? 1.5 : maxR;
  const rTR = maxR;
  const rTL = maxR;
  const shiftX = opts.topShiftX ?? 0;

  const pts: LatticePoint2D[] = [];

  const bSlots = (opts.bottomSlots ?? [])
    .filter((s) => s.pos - s.width / 2 > x0 + rBL + 1.0 && s.pos + s.width / 2 < (opts.footToe ? opts.footToe.xTip : x1) - rBR - 1.0)
    .sort((a, b) => a.pos - b.pos);

  const tSlots = (opts.topSlots ?? [])
    .filter((s) => s.pos - s.width / 2 > x0 + shiftX + rTL + 1.0 && s.pos + s.width / 2 < x1 + shiftX - rTR - 1.0)
    .sort((a, b) => b.pos - a.pos);

  const rSlots = (opts.rightSlots ?? [])
    .filter((s) => s.pos - s.width / 2 > y0 + rBR + 1.0 && s.pos + s.width / 2 < y1 - rTR - 1.0)
    .sort((a, b) => a.pos - b.pos);

  const lSlots = (opts.leftSlots ?? [])
    .filter((s) => s.pos - s.width / 2 > y0 + rBL + 1.0 && s.pos + s.width / 2 < y1 - rTL - 1.0)
    .sort((a, b) => b.pos - a.pos);

  pushArc(pts, x0 + rBL, y0 + rBL, rBL, Math.PI, (3 * Math.PI) / 2, 4);

  for (const s of bSlots) {
    const hw = s.width / 2;
    pts.push({ x: s.pos - hw, y: y0 });
    pts.push({ x: s.pos - hw, y: y0 + s.depth });
    pts.push({ x: s.pos + hw, y: y0 + s.depth });
    pts.push({ x: s.pos + hw, y: y0 });
  }

  if (opts.footToe && opts.footToe.xTip > x1 + 4) {
    const toeR = Math.min(3.5, opts.footToe.yKnee * 0.35);
    pushArc(pts, opts.footToe.xTip - rBR, y0 + rBR, rBR, -Math.PI / 2, 0, 3);
    pushArc(pts, opts.footToe.xTip - toeR, opts.footToe.yKnee - toeR, toeR, 0, Math.PI / 3, 3);
    pts.push({ x: x1, y: opts.footToe.yKnee + 14 });
  } else {
    pushArc(pts, x1 - rBR, y0 + rBR, rBR, -Math.PI / 2, 0, 4);
  }

  if (shiftX === 0) {
    for (const s of rSlots) {
      const hw = s.width / 2;
      pts.push({ x: x1, y: s.pos - hw });
      pts.push({ x: x1 - s.depth, y: s.pos - hw });
      pts.push({ x: x1 - s.depth, y: s.pos + hw });
      pts.push({ x: x1, y: s.pos + hw });
    }
  }

  pushArc(pts, x1 + shiftX - rTR, y1 - rTR, rTR, 0, Math.PI / 2, 4);

  for (const s of tSlots) {
    const hw = s.width / 2;
    pts.push({ x: s.pos + hw, y: y1 });
    pts.push({ x: s.pos + hw, y: y1 - s.depth });
    pts.push({ x: s.pos - hw, y: y1 - s.depth });
    pts.push({ x: s.pos - hw, y: y1 });
  }

  pushArc(pts, x0 + shiftX + rTL, y1 - rTL, rTL, Math.PI / 2, Math.PI, 4);

  if (shiftX === 0) {
    for (const s of lSlots) {
      const hw = s.width / 2;
      pts.push({ x: x0, y: s.pos + hw });
      pts.push({ x: x0 + s.depth, y: s.pos + hw });
      pts.push({ x: x0 + s.depth, y: s.pos - hw });
      pts.push({ x: x0, y: s.pos - hw });
    }
  }

  return cleanLoop(pts);
}

function buildIrisPlate(
  halfSize: number,
  cornerRadius: number,
  slotWidth: number,
  mountUCoords: number[],
  mountSlotDepth: number,
  centerWindowHalf?: number,
): { outerLoop: LatticePoint2D[]; holes: LatticePoint2D[][]; slotCount: number } {
  const slots: EdgeSlot[] =
    mountSlotDepth > 0
      ? mountUCoords.map((u) => ({
          pos: u,
          width: slotWidth,
          depth: mountSlotDepth,
        }))
      : [];

  const outerLoop = buildSlottedRectPlate({
    x0: -halfSize,
    x1: halfSize,
    y0: -halfSize,
    y1: halfSize,
    cornerRadius,
    bottomSlots: slots,
    topSlots: slots,
  });

  const holes: LatticePoint2D[][] = [];
  if (centerWindowHalf && centerWindowHalf > 5) {
    holes.push(
      makeRoundedRectLoop(
        -centerWindowHalf,
        centerWindowHalf,
        -centerWindowHalf,
        centerWindowHalf,
        Math.min(cornerRadius * 0.72, centerWindowHalf * 0.45),
        5,
        true,
      ),
    );
  }

  return {
    outerLoop,
    holes,
    slotCount: slots.length * 2,
  };
}

interface HeadRibDef {
  id: string;
  name: string;
  family: LatticePlateFamily;
  material: LatticePlateMaterial;
  axis: 'A' | 'B';
  coord: number;
  spanMin: number;
  spanMax: number;
  wMin: number;
  tiers: DomeFrontTiers;
  bulbHoleRadius?: number;
  explodeVec: LatticeVec3;
}

export function generateLatticeAssembly(
  inputParams?: Partial<LatticeCadParams>,
): LatticeAssembly {
  const params: LatticeCadParams = {
    ...DEFAULT_LATTICE_CAD_PARAMS,
    ...inputParams,
  };

  const S = params.scale;
  const T = params.thicknessMm;
  const TOL = params.toleranceMm;
  const slotWidth = T + TOL;
  const cornerR = params.cornerRadiusMm * S;

  const P = 24.0 * S;
  const headOrigin: LatticeVec3 = { x: -12 * S, y: 178 * S, z: 0 };
  const bulbCenterW = 12 * S;

  const step1 = 2.5 * P;
  const step2 = 1.25 * P;

  const quatA = basisToQuaternion(BASIS_V, BASIS_W, BASIS_U);
  const quatB = basisToQuaternion(BASIS_W, BASIS_U, BASIS_V);
  const quatC = basisToQuaternion(BASIS_U, BASIS_V, BASIS_W);
  const quatPedX = basisToQuaternion(WORLD_Z, WORLD_Y, { x: -1, y: 0, z: 0 });
  const quatPedZ = basisToQuaternion(WORLD_X, WORLD_Y, WORLD_Z);

  const cobaltSpan = (absIdx: number): number => {
    if (absIdx === 0) return 90 * S;
    if (absIdx === 1) return 84 * S;
    if (absIdx === 2) return 72 * S;
    return 52 * S;
  };
  const cobaltWBack = (absIdx: number): number => {
    if (absIdx === 0) return -46 * S;
    if (absIdx === 1) return -42 * S;
    if (absIdx === 2) return -32 * S;
    return -22 * S;
  };
  const cobaltTiers = (absIdx: number): DomeFrontTiers => {
    if (absIdx === 0) {
      return { step1, step2: 18 * S, wOuter: 46 * S, wMid: 46 * S, wCore: 92 * S };
    }
    if (absIdx === 1) {
      return { step1, step2: 28 * S, wOuter: 40 * S, wMid: 40 * S, wCore: 79 * S };
    }
    if (absIdx === 2) {
      return { step1, step2: 36 * S, wOuter: 30 * S, wMid: 30 * S, wCore: 49 * S };
    }
    return { step1, step2, wOuter: 18 * S, wMid: 18 * S, wCore: 18 * S };
  };

  const aDefs: HeadRibDef[] = [];
  const bDefs: HeadRibDef[] = [];

  for (let idx = -3; idx <= 3; idx++) {
    const absIdx = Math.abs(idx);
    const span = cobaltSpan(absIdx);
    aDefs.push({
      id: `A-0${idx + 4}`,
      name: idx === 0 ? 'Central Cage Rib A-04' : `Cobalt Cage Rib A-0${idx + 4}`,
      family: 'A',
      material: 'cobalt',
      axis: 'A',
      coord: idx * P,
      spanMin: -span,
      spanMax: span,
      wMin: cobaltWBack(absIdx),
      tiers: cobaltTiers(absIdx),
      bulbHoleRadius: idx === 0 ? 23.0 * S : undefined,
      explodeVec: add3(scale3(BASIS_W, -54 * S), scale3(BASIS_U, idx * 11 * S)),
    });
  }

  const dAIndices = [-0.5, 0.5, 1.5];
  dAIndices.forEach((hIdx, k) => {
    const isCore = Math.abs(hIdx) < 1;
    const span = isCore ? 64 * S : 66 * S;
    aDefs.push({
      id: `D-A${k + 1}`,
      name: isCore ? `Core Frost Diffuser D-A${k + 1}` : 'Upper Frost Accent Fin D-A3',
      family: 'D',
      material: 'frosted',
      axis: 'A',
      coord: hIdx * P,
      spanMin: isCore ? -span : -38 * S,
      spanMax: span,
      wMin: isCore ? -36 * S : -26 * S,
      tiers: isCore
        ? { step1, step2, wOuter: 38 * S, wMid: 38 * S, wCore: 46 * S }
        : { step1, step2, wOuter: 22 * S, wMid: 22 * S, wCore: 22 * S },
      bulbHoleRadius: isCore ? 19.0 * S : undefined,
      explodeVec: add3(scale3(BASIS_W, -30 * S), scale3(BASIS_U, hIdx * 13 * S)),
    });
  });

  for (let idx = -3; idx <= 3; idx++) {
    const absIdx = Math.abs(idx);
    const span = cobaltSpan(absIdx);
    bDefs.push({
      id: `B-0${idx + 4}`,
      name: idx === 0 ? 'Central Cross Rib B-04' : `Cobalt Cross Rib B-0${idx + 4}`,
      family: 'B',
      material: 'cobalt',
      axis: 'B',
      coord: idx * P,
      spanMin: -span,
      spanMax: span,
      wMin: cobaltWBack(absIdx),
      tiers: cobaltTiers(absIdx),
      bulbHoleRadius: idx === 0 ? 23.0 * S : undefined,
      explodeVec: add3(scale3(BASIS_W, 28 * S), scale3(BASIS_V, idx * 11 * S)),
    });
  }

  const dBIndices = [-0.5, 0.5, 1.5];
  dBIndices.forEach((hIdx, k) => {
    const isCore = Math.abs(hIdx) < 1;
    const span = isCore ? 64 * S : 66 * S;
    bDefs.push({
      id: `D-B${k + 1}`,
      name: isCore ? `Core Frost Cross D-B${k + 1}` : 'Crown Frost Accent Fin D-B3',
      family: 'D',
      material: 'frosted',
      axis: 'B',
      coord: hIdx * P,
      spanMin: isCore ? -span : -38 * S,
      spanMax: span,
      wMin: isCore ? -36 * S : -26 * S,
      tiers: isCore
        ? { step1, step2, wOuter: 38 * S, wMid: 38 * S, wCore: 46 * S }
        : { step1, step2, wOuter: 22 * S, wMid: 22 * S, wCore: 22 * S },
      bulbHoleRadius: isCore ? 19.0 * S : undefined,
      explodeVec: add3(scale3(BASIS_W, 48 * S), scale3(BASIS_V, hIdx * 13 * S)),
    });
  });

  const parts: LatticePlateSpec[] = [];

  for (const a of aDefs) {
    const bottomSlots: EdgeSlot[] = [];
    for (const b of bDefs) {
      if (a.bulbHoleRadius && Math.abs(b.coord) < a.bulbHoleRadius + 2.8 * S) continue;
      if (b.bulbHoleRadius && Math.abs(a.coord) < b.bulbHoleRadius + 2.8 * S) continue;

      const uInsideB = a.coord > b.spanMin + 5.0 * S && a.coord < b.spanMax - 5.0 * S;
      const vInsideA = b.coord > a.spanMin + 5.0 * S && b.coord < a.spanMax - 5.0 * S;
      if (!uInsideB || !vInsideA) continue;

      const wAFront = evalDomeFrontW(Math.abs(b.coord), a.tiers);
      const wBFront = evalDomeFrontW(Math.abs(a.coord), b.tiers);
      const wOvlMin = Math.max(a.wMin, b.wMin);
      const wOvlMax = Math.min(wAFront, wBFront);

      if (wOvlMax - wOvlMin > 16 * S) {
        const wMid = (wOvlMin + wOvlMax) * 0.5;
        const depth = wMid - a.wMin;
        if (depth > 3.5 * S && depth < (wAFront - a.wMin) * 0.72) {
          bottomSlots.push({ pos: b.coord, width: slotWidth, depth });
        }
      }
    }

    const outerLoop = buildSteppedDomePlateA({
      spanMin: a.spanMin,
      spanMax: a.spanMax,
      wMin: a.wMin,
      tiers: a.tiers,
      cornerRadius: cornerR,
      bottomSlots,
    });

    const holes: LatticePoint2D[][] = [];
    if (a.bulbHoleRadius) {
      holes.push(makeCircleLoop(0, bulbCenterW, a.bulbHoleRadius, 36, true));
    }

    parts.push({
      id: a.id,
      name: a.name,
      family: a.family,
      material: a.material,
      outerLoop,
      holes,
      thicknessMm: T,
      slotCount: bottomSlots.length,
      bounds2D: computeBounds2D(outerLoop),
      assembledPosition: add3(headOrigin, scale3(BASIS_U, a.coord)),
      assembledQuaternion: quatA,
      explodeOffset: a.explodeVec,
    });
  }

  for (const b of bDefs) {
    const rightSlots: EdgeSlot[] = [];
    for (const a of aDefs) {
      if (a.bulbHoleRadius && Math.abs(b.coord) < a.bulbHoleRadius + 2.8 * S) continue;
      if (b.bulbHoleRadius && Math.abs(a.coord) < b.bulbHoleRadius + 2.8 * S) continue;

      const uInsideB = a.coord > b.spanMin + 5.0 * S && a.coord < b.spanMax - 5.0 * S;
      const vInsideA = b.coord > a.spanMin + 5.0 * S && b.coord < a.spanMax - 5.0 * S;
      if (!uInsideB || !vInsideA) continue;

      const wAFront = evalDomeFrontW(Math.abs(b.coord), a.tiers);
      const wBFront = evalDomeFrontW(Math.abs(a.coord), b.tiers);
      const wOvlMin = Math.max(a.wMin, b.wMin);
      const wOvlMax = Math.min(wAFront, wBFront);

      if (wOvlMax - wOvlMin > 16 * S) {
        const wMid = (wOvlMin + wOvlMax) * 0.5;
        const depth = wBFront - wMid;
        if (depth > 3.5 * S && depth < (wBFront - b.wMin) * 0.72) {
          rightSlots.push({ pos: a.coord, width: slotWidth, depth });
        }
      }
    }

    const outerLoop = buildSteppedDomePlateB({
      spanMin: b.spanMin,
      spanMax: b.spanMax,
      wMin: b.wMin,
      tiers: b.tiers,
      cornerRadius: cornerR,
      rightSlots,
    });

    const holes: LatticePoint2D[][] = [];
    if (b.bulbHoleRadius) {
      holes.push(makeCircleLoop(bulbCenterW, 0, b.bulbHoleRadius, 36, true));
    }

    parts.push({
      id: b.id,
      name: b.name,
      family: b.family,
      material: b.material,
      outerLoop,
      holes,
      thicknessMm: T,
      slotCount: rightSlots.length,
      bounds2D: computeBounds2D(outerLoop),
      assembledPosition: add3(headOrigin, scale3(BASIS_V, b.coord)),
      assembledQuaternion: quatB,
      explodeOffset: b.explodeVec,
    });
  }

  const irisConfigs: Array<{
    id: string;
    name: string;
    material: LatticePlateMaterial;
    w: number;
    halfSize: number;
    windowHalf?: number;
    mountUs: number[];
    mountDepth: number;
    explodeW: number;
  }> = [
    {
      id: 'C-01',
      name: 'Outer Cobalt Collar C-01',
      material: 'cobalt',
      w: 50 * S,
      halfSize: 45 * S,
      windowHalf: 33 * S,
      mountUs: [-P, P],
      mountDepth: 6.5 * S,
      explodeW: 68 * S,
    },
    {
      id: 'C-02',
      name: 'Outer Frost Aperture C-02',
      material: 'frosted',
      w: 64 * S,
      halfSize: 40 * S,
      windowHalf: 22 * S,
      mountUs: [-P, P],
      mountDepth: 6.5 * S,
      explodeW: 102 * S,
    },
    {
      id: 'C-03',
      name: 'Inner Frost Aperture C-03',
      material: 'frosted',
      w: 78 * S,
      halfSize: 31 * S,
      windowHalf: 13 * S,
      mountUs: [-P, P],
      mountDepth: 6.0 * S,
      explodeW: 136 * S,
    },
    {
      id: 'C-04',
      name: 'Cobalt Focal Diamond C-04',
      material: 'cobalt',
      w: 92 * S,
      halfSize: 20.5 * S,
      windowHalf: undefined,
      mountUs: [],
      mountDepth: 0,
      explodeW: 168 * S,
    },
  ];

  for (const cfg of irisConfigs) {
    const built = buildIrisPlate(
      cfg.halfSize,
      cornerR * 0.95,
      slotWidth,
      cfg.mountUs,
      cfg.mountDepth,
      cfg.windowHalf,
    );

    parts.push({
      id: cfg.id,
      name: cfg.name,
      family: 'C',
      material: cfg.material,
      outerLoop: built.outerLoop,
      holes: built.holes,
      thicknessMm: T,
      slotCount: built.slotCount,
      bounds2D: computeBounds2D(built.outerLoop),
      assembledPosition: add3(headOrigin, scale3(BASIS_W, cfg.w)),
      assembledQuaternion: quatC,
      explodeOffset: scale3(BASIS_W, cfg.explodeW),
    });
  }

  const legXs = [-14 * S, 12 * S, 36 * S];
  const crossZBack = -20 * S;
  const crossZMid = 2 * S;
  const frostZ = 18 * S;

  legXs.forEach((lx, idx) => {
    const topY = idx === 0 ? 116 * S : idx === 1 ? 124 * S : 108 * S;
    const zBack = idx === 2 ? -28 * S : -34 * S;
    const zFrontBody = idx === 2 ? 12 * S : 19 * S;
    const footTipZ = idx === 2 ? 20 * S : 36 * S;

    const legTopSlots: EdgeSlot[] = [
      { pos: crossZBack, width: slotWidth, depth: 36 * S },
      { pos: crossZMid, width: slotWidth, depth: 36 * S },
    ];
    const legBottomSlots: EdgeSlot[] =
      idx < 2 ? [{ pos: frostZ, width: slotWidth, depth: 18 * S }] : [];

    const outerLoop = buildSlottedRectPlate({
      x0: zBack,
      x1: zFrontBody,
      y0: 0,
      y1: topY,
      cornerRadius: cornerR * 0.9,
      topSlots: legTopSlots,
      bottomSlots: legBottomSlots,
      sharpBottom: true,
      footToe: { xTip: footTipZ, yKnee: 21 * S },
    });

    parts.push({
      id: `P-0${idx + 1}`,
      name: `Pedestal Foot Leg P-0${idx + 1}`,
      family: 'A',
      material: 'cobalt',
      outerLoop,
      holes: [],
      thicknessMm: T,
      slotCount: legTopSlots.length + legBottomSlots.length,
      bounds2D: computeBounds2D(outerLoop),
      assembledPosition: { x: lx, y: 0, z: 0 },
      assembledQuaternion: quatPedX,
      explodeOffset: { x: (idx - 1) * 28 * S, y: -46 * S, z: -18 * S },
    });
  });

  const crossConfigs = [
    { id: 'P-B1', name: 'Pedestal Spine Cross P-B1', z: crossZBack, topY: 120 * S, x1: 42 * S },
    { id: 'P-B2', name: 'Pedestal Mid Cross P-B2', z: crossZMid, topY: 118 * S, x1: 38 * S },
  ];
  crossConfigs.forEach((cc, idx) => {
    const crossBottomSlots: EdgeSlot[] = legXs
      .filter((lx) => lx < cc.x1 - 5 * S)
      .map((lx) => ({
        pos: lx,
        width: slotWidth,
        depth: 40 * S,
      }));

    const outerLoop = buildSlottedRectPlate({
      x0: -22 * S,
      x1: cc.x1,
      y0: 0,
      y1: cc.topY,
      cornerRadius: cornerR * 0.9,
      bottomSlots: crossBottomSlots,
      sharpBottom: true,
      topShiftX: 16 * S,
    });

    parts.push({
      id: cc.id,
      name: cc.name,
      family: 'B',
      material: 'cobalt',
      outerLoop,
      holes: [],
      thicknessMm: T,
      slotCount: crossBottomSlots.length,
      bounds2D: computeBounds2D(outerLoop),
      assembledPosition: { x: 0, y: 0, z: cc.z },
      assembledQuaternion: quatPedZ,
      explodeOffset: { x: 0, y: -58 * S, z: (idx === 0 ? -44 : 16) * S },
    });
  });

  const frostPanels = [
    {
      id: 'C-05',
      name: 'Pedestal Frost Panel Left C-05',
      x0: -25 * S,
      x1: -1 * S,
      y0: 14 * S,
      y1: 102 * S,
      slotX: legXs[0],
      explodeX: -24 * S,
    },
    {
      id: 'C-06',
      name: 'Pedestal Frost Panel Right C-06',
      x0: 3 * S,
      x1: 31 * S,
      y0: 12 * S,
      y1: 102 * S,
      slotX: legXs[1],
      explodeX: 24 * S,
    },
  ];
  for (const fp of frostPanels) {
    const outerLoop = buildSlottedRectPlate({
      x0: fp.x0,
      x1: fp.x1,
      y0: fp.y0,
      y1: fp.y1,
      cornerRadius: cornerR * 0.95,
      bottomSlots: [{ pos: fp.slotX, width: slotWidth, depth: 20 * S }],
      topShiftX: 17 * S,
    });

    parts.push({
      id: fp.id,
      name: fp.name,
      family: 'C',
      material: 'frosted',
      outerLoop,
      holes: [],
      thicknessMm: T,
      slotCount: 1,
      bounds2D: computeBounds2D(outerLoop),
      assembledPosition: { x: 0, y: 0, z: frostZ },
      assembledQuaternion: quatPedZ,
      explodeOffset: { x: fp.explodeX, y: -22 * S, z: 62 * S },
    });
  }

  const coreHalf = 30 * S;
  const coreOuter = buildSlottedRectPlate({
    x0: -coreHalf,
    x1: coreHalf,
    y0: -coreHalf,
    y1: coreHalf,
    cornerRadius: 3.5 * S,
    bottomSlots: [
      { pos: -P, width: slotWidth, depth: 7 * S },
      { pos: P, width: slotWidth, depth: 7 * S },
    ],
    topSlots: [
      { pos: -P, width: slotWidth, depth: 7 * S },
      { pos: P, width: slotWidth, depth: 7 * S },
    ],
  });
  const e14BoreHole = makeCircleLoop(0, 0, 14.2 * S, 36, true);

  parts.push({
    id: 'CORE-01',
    name: 'E14 Socket Carrier CORE-01',
    family: 'CORE',
    material: 'cobalt',
    outerLoop: coreOuter,
    holes: [e14BoreHole],
    thicknessMm: T,
    slotCount: 4,
    bounds2D: computeBounds2D(coreOuter),
    assembledPosition: add3(headOrigin, scale3(BASIS_W, -20 * S)),
    assembledQuaternion: quatC,
    explodeOffset: scale3(BASIS_W, -108 * S),
  });

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  for (const part of parts) {
    for (const pt of part.outerLoop) {
      for (const zOff of [-part.thicknessMm / 2, part.thicknessMm / 2]) {
        const w = localToWorld(
          pt.x,
          pt.y,
          zOff,
          part.assembledPosition,
          part.assembledQuaternion,
        );
        if (w.x < minX) minX = w.x;
        if (w.x > maxX) maxX = w.x;
        if (w.y < minY) minY = w.y;
        if (w.y > maxY) maxY = w.y;
        if (w.z < minZ) minZ = w.z;
        if (w.z > maxZ) maxZ = w.z;
      }
    }
  }

  const yShift = -minY;
  for (const part of parts) {
    part.assembledPosition = {
      x: part.assembledPosition.x,
      y: part.assembledPosition.y + yShift,
      z: part.assembledPosition.z,
    };
  }

  return {
    params,
    parts,
    overallDimensionsMm: {
      width: Math.round((maxX - minX) * 10) / 10,
      depth: Math.round((maxZ - minZ) * 10) / 10,
      height: Math.round((maxY - minY) * 10) / 10,
    },
    bulbCenterMm: {
      x: headOrigin.x,
      y: headOrigin.y + yShift,
      z: headOrigin.z + bulbCenterW,
    },
    bulbRadiusMm: 17.5 * S,
    minWorldYMm: 0,
  };
}

// =============================================================================
// 3. DETERMINISTIC 2D PRINT-BED PACKER (256x256 MM, ZERO OVERLAPS)
// =============================================================================

interface ShelfRow {
  y: number;
  height: number;
  cursorX: number;
}

interface WorkingBed {
  material: LatticePlateMaterial;
  shelves: ShelfRow[];
  placements: LatticePackedPlacement[];
  usedArea: number;
}

function makePlacement(
  part: LatticePlateSpec,
  bedIndex: number,
  placedMinX: number,
  placedMinY: number,
  w: number,
  h: number,
  rotated90: boolean,
): LatticePackedPlacement {
  const tx = rotated90
    ? placedMinX + part.bounds2D.maxY
    : placedMinX - part.bounds2D.minX;
  const ty = rotated90
    ? placedMinY - part.bounds2D.minX
    : placedMinY - part.bounds2D.minY;

  return {
    partId: part.id,
    material: part.material,
    bedIndex,
    x: tx,
    y: ty,
    rotated90,
    placedMinX,
    placedMaxX: placedMinX + w,
    placedMinY,
    placedMaxY: placedMinY + h,
  };
}

export function packLatticePrintBeds(
  parts: LatticePlateSpec[],
  bedSizeMm = 256,
  marginMm = 6,
  edgeInsetMm = 8,
): LatticePrintBed[] {
  const materials: LatticePlateMaterial[] = ['cobalt', 'frosted'];
  const resultBeds: LatticePrintBed[] = [];
  let globalBedIndex = 0;

  for (const material of materials) {
    const matParts = parts
      .filter((p) => p.material === material)
      .slice()
      .sort((a, b) => {
        const maxA = Math.max(a.bounds2D.width, a.bounds2D.height);
        const maxB = Math.max(b.bounds2D.width, b.bounds2D.height);
        if (Math.abs(maxB - maxA) > 4) return maxB - maxA;
        return b.bounds2D.width * b.bounds2D.height - a.bounds2D.width * a.bounds2D.height;
      });

    const usableSpan = bedSizeMm - edgeInsetMm * 2;
    const workingBeds: WorkingBed[] = [];

    const createBed = (): WorkingBed => {
      const bed: WorkingBed = {
        material,
        shelves: [],
        placements: [],
        usedArea: 0,
      };
      workingBeds.push(bed);
      return bed;
    };

    const tryPlaceOnBed = (
      bed: WorkingBed,
      part: LatticePlateSpec,
      bedIdx: number,
    ): boolean => {
      const w0 = part.bounds2D.width;
      const h0 = part.bounds2D.height;
      const candidates: Array<{ w: number; h: number; rotated: boolean }> = [
        { w: w0, h: h0, rotated: false },
      ];
      if (Math.abs(w0 - h0) > 1) {
        candidates.push({ w: h0, h: w0, rotated: true });
      }

      let bestExisting: { shelf: ShelfRow; cand: { w: number; h: number; rotated: boolean }; waste: number } | null = null;
      for (const shelf of bed.shelves) {
        for (const cand of candidates) {
          if (
            cand.h <= shelf.height + 0.01 &&
            shelf.cursorX + cand.w <= bedSizeMm - edgeInsetMm + 0.01
          ) {
            const waste = (shelf.height - cand.h) * 2 + cand.w * 0.2;
            if (!bestExisting || waste < bestExisting.waste) {
              bestExisting = { shelf, cand, waste };
            }
          }
        }
      }
      if (bestExisting) {
        const { shelf, cand } = bestExisting;
        bed.placements.push(makePlacement(part, bedIdx, shelf.cursorX, shelf.y, cand.w, cand.h, cand.rotated));
        shelf.cursorX += cand.w + marginMm;
        bed.usedArea += cand.w * cand.h;
        return true;
      }

      candidates.sort((a, b) => a.h - b.h);
      const nextY =
        bed.shelves.length === 0
          ? edgeInsetMm
          : bed.shelves[bed.shelves.length - 1].y +
            bed.shelves[bed.shelves.length - 1].height +
            marginMm;

      for (const cand of candidates) {
        if (
          cand.w <= usableSpan + 0.01 &&
          nextY + cand.h <= bedSizeMm - edgeInsetMm + 0.01
        ) {
          bed.shelves.push({
            y: nextY,
            height: cand.h,
            cursorX: edgeInsetMm + cand.w + marginMm,
          });
          bed.placements.push(
            makePlacement(part, bedIdx, edgeInsetMm, nextY, cand.w, cand.h, cand.rotated),
          );
          bed.usedArea += cand.w * cand.h;
          return true;
        }
      }

      return false;
    };

    for (const part of matParts) {
      let placed = false;
      for (let b = 0; b < workingBeds.length; b++) {
        if (tryPlaceOnBed(workingBeds[b], part, globalBedIndex + b)) {
          placed = true;
          break;
        }
      }
      if (!placed) {
        const newBed = createBed();
        const bIdx = globalBedIndex + workingBeds.length - 1;
        if (!tryPlaceOnBed(newBed, part, bIdx)) {
          const w0 = part.bounds2D.width;
          const h0 = part.bounds2D.height;
          newBed.placements.push(
            makePlacement(
              part,
              bIdx,
              (bedSizeMm - w0) * 0.5,
              (bedSizeMm - h0) * 0.5,
              w0,
              h0,
              false,
            ),
          );
          newBed.usedArea += w0 * h0;
        }
      }
    }

    workingBeds.forEach((bed, idx) => {
      const matLabel = material === 'cobalt' ? 'COBALT' : 'FROSTED';
      const suffix = workingBeds.length > 1 ? ` ${idx + 1}/${workingBeds.length}` : '';
      resultBeds.push({
        bedIndex: globalBedIndex,
        material,
        label: `${matLabel}${suffix}`,
        bedSizeMm,
        placements: bed.placements,
        utilizationPct: Math.min(
          100,
          Math.round((bed.usedArea / (bedSizeMm * bedSizeMm)) * 100),
        ),
      });
      globalBedIndex += 1;
    });
  }

  return resultBeds;
}

// =============================================================================
// 4. MANIFOLD EXTRUSION MESH BUILDER & BLACKBODY KELVIN CONVERTER
// =============================================================================

function pointsToShape(pts: LatticePoint2D[]): THREE.Shape {
  const shape = new THREE.Shape();
  if (pts.length === 0) return shape;
  shape.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i].x, pts[i].y);
  shape.closePath();
  return shape;
}

function pointsToPath(pts: LatticePoint2D[]): THREE.Path {
  const path = new THREE.Path();
  if (pts.length === 0) return path;
  path.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) path.lineTo(pts[i].x, pts[i].y);
  path.closePath();
  return path;
}

export function buildLatticePlateGeometry(
  part: LatticePlateSpec,
  options: { chamfer?: boolean } = {},
): THREE.BufferGeometry {
  const shape = pointsToShape(part.outerLoop);
  for (const hole of part.holes) {
    shape.holes.push(pointsToPath(hole));
  }

  const useChamfer = options.chamfer ?? true;
  const bevel = useChamfer ? Math.min(0.28, part.thicknessMm * 0.11) : 0;
  const coreDepth = Math.max(0.2, part.thicknessMm - bevel * 2);

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: coreDepth,
    steps: 1,
    bevelEnabled: useChamfer && bevel > 0.02,
    bevelThickness: bevel,
    bevelSize: bevel * 0.72,
    bevelOffset: -bevel * 0.72,
    bevelSegments: 2,
    curveSegments: 12,
  });

  geom.translate(0, 0, -coreDepth * 0.5);
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();

  return geom;
}

export { kelvinToRgb } from '../utils/studioUtils';

// =============================================================================
// 5. ZERO-DEPENDENCY CAD EXPORTERS (BINARY STL, MULTI-MATERIAL 3MF, R12 DXF)
// =============================================================================

interface TriangleMeshData {
  name: string;
  materialIndex: number;
  positions: Float32Array;
}

function extractPartTriangles(
  part: LatticePlateSpec,
  mode: 'assembled' | 'flat',
  placement?: LatticePackedPlacement,
  bedOffsetX = 0,
): TriangleMeshData {
  const geom = buildLatticePlateGeometry(part, { chamfer: false });
  const nonIndexed = geom.index ? geom.toNonIndexed() : geom;
  const posAttr = nonIndexed.getAttribute('position');
  const count = posAttr.count;
  const out = new Float32Array(count * 3);
  const matrix = new THREE.Matrix4();

  if (mode === 'assembled') {
    const partPos = new THREE.Vector3(
      part.assembledPosition.x,
      part.assembledPosition.y,
      part.assembledPosition.z,
    );
    const partQuat = new THREE.Quaternion(
      part.assembledQuaternion.x,
      part.assembledQuaternion.y,
      part.assembledQuaternion.z,
      part.assembledQuaternion.w,
    );
    const partMat = new THREE.Matrix4().compose(partPos, partQuat, new THREE.Vector3(1, 1, 1));
    const yUpToZUp = new THREE.Matrix4().makeRotationX(Math.PI / 2);
    matrix.multiplyMatrices(yUpToZUp, partMat);
  } else {
    const zLift = part.thicknessMm * 0.5;
    if (placement) {
      const rotZ = placement.rotated90 ? Math.PI / 2 : 0;
      const rotMat = new THREE.Matrix4().makeRotationZ(rotZ);
      const transMat = new THREE.Matrix4().makeTranslation(
        placement.x + bedOffsetX,
        placement.y,
        zLift,
      );
      matrix.multiplyMatrices(transMat, rotMat);
    } else {
      const cx = (part.bounds2D.minX + part.bounds2D.maxX) * 0.5;
      const cy = (part.bounds2D.minY + part.bounds2D.maxY) * 0.5;
      matrix.makeTranslation(-cx, -cy, zLift);
    }
  }

  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
    v.applyMatrix4(matrix);
    out[i * 3] = v.x;
    out[i * 3 + 1] = v.y;
    out[i * 3 + 2] = v.z;
  }

  if (nonIndexed !== geom) nonIndexed.dispose();
  geom.dispose();

  return {
    name: part.id,
    materialIndex: part.material === 'cobalt' ? 0 : 1,
    positions: out,
  };
}

function serializeBinarySTL(meshes: TriangleMeshData[], headerLabel: string): Uint8Array {
  let totalTriangles = 0;
  for (const m of meshes) totalTriangles += Math.floor(m.positions.length / 9);

  const buffer = new ArrayBuffer(84 + totalTriangles * 50);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const headerText = `LATTICE-01 CAD MM ${headerLabel}`.slice(0, 79);
  for (let i = 0; i < headerText.length; i++) bytes[i] = headerText.charCodeAt(i);
  view.setUint32(80, totalTriangles, true);

  let offset = 84;
  for (const m of meshes) {
    const pos = m.positions;
    const triCount = Math.floor(pos.length / 9);
    for (let t = 0; t < triCount; t++) {
      const i = t * 9;
      const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
      const bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5];
      const cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];

      const abx = bx - ax, aby = by - ay, abz = bz - az;
      const acx = cx - ax, acy = cy - ay, acz = cz - az;
      let nx = aby * acz - abz * acy;
      let ny = abz * acx - abx * acz;
      let nz = abx * acy - aby * acx;
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-12) {
        nx /= len;
        ny /= len;
        nz /= len;
      }

      view.setFloat32(offset, nx, true); offset += 4;
      view.setFloat32(offset, ny, true); offset += 4;
      view.setFloat32(offset, nz, true); offset += 4;
      view.setFloat32(offset, ax, true); offset += 4;
      view.setFloat32(offset, ay, true); offset += 4;
      view.setFloat32(offset, az, true); offset += 4;
      view.setFloat32(offset, bx, true); offset += 4;
      view.setFloat32(offset, by, true); offset += 4;
      view.setFloat32(offset, bz, true); offset += 4;
      view.setFloat32(offset, cx, true); offset += 4;
      view.setFloat32(offset, cy, true); offset += 4;
      view.setFloat32(offset, cz, true); offset += 4;
      view.setUint16(offset, 0, true); offset += 2;
    }
  }
  return bytes;
}

export function buildLatticeAssembledSTL(assembly: LatticeAssembly): Uint8Array {
  return serializeBinarySTL(
    assembly.parts.map((p) => extractPartTriangles(p, 'assembled')),
    'ASSEMBLED',
  );
}

export function buildLatticeSinglePartSTL(part: LatticePlateSpec): Uint8Array {
  return serializeBinarySTL([extractPartTriangles(part, 'flat')], `PART ${part.id}`);
}

export function buildLatticePrintBedSTL(
  assembly: LatticeAssembly,
  beds: LatticePrintBed[],
  material: LatticePlateMaterial,
): Uint8Array {
  const partMap = new Map(assembly.parts.map((p) => [p.id, p]));
  const matchingBeds = beds.filter((b) => b.material === material);
  const meshes: TriangleMeshData[] = [];
  matchingBeds.forEach((bed, idx) => {
    const offsetX = idx * (bed.bedSizeMm + 20);
    for (const pl of bed.placements) {
      const part = partMap.get(pl.partId);
      if (part) meshes.push(extractPartTriangles(part, 'flat', pl, offsetX));
    }
  });
  return serializeBinarySTL(meshes, `BED ${material.toUpperCase()}`);
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC32_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildStoredZip(entries: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const encoder = new TextEncoder();
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lfhView = new DataView(lfh.buffer);
    lfhView.setUint32(0, 0x04034b50, true);
    lfhView.setUint16(4, 20, true);
    lfhView.setUint16(6, 0, true);
    lfhView.setUint16(8, 0, true);
    lfhView.setUint16(10, 0, true);
    lfhView.setUint16(12, 0, true);
    lfhView.setUint32(14, crc, true);
    lfhView.setUint32(18, size, true);
    lfhView.setUint32(22, size, true);
    lfhView.setUint16(26, nameBytes.length, true);
    lfhView.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);
    localChunks.push(lfh, entry.data);

    const cdfh = new Uint8Array(46 + nameBytes.length);
    const cdView = new DataView(cdfh.buffer);
    cdView.setUint32(0, 0x02014b50, true);
    cdView.setUint16(4, 20, true);
    cdView.setUint16(6, 20, true);
    cdView.setUint16(8, 0, true);
    cdView.setUint16(10, 0, true);
    cdView.setUint16(12, 0, true);
    cdView.setUint16(14, 0, true);
    cdView.setUint32(16, crc, true);
    cdView.setUint32(20, size, true);
    cdView.setUint32(24, size, true);
    cdView.setUint16(28, nameBytes.length, true);
    cdView.setUint16(30, 0, true);
    cdView.setUint16(32, 0, true);
    cdView.setUint16(34, 0, true);
    cdView.setUint16(36, 0, true);
    cdView.setUint32(38, 0, true);
    cdView.setUint32(42, offset, true);
    cdfh.set(nameBytes, 46);
    centralChunks.push(cdfh);

    offset += lfh.length + entry.data.length;
  }

  const centralSize = centralChunks.reduce((acc, c) => acc + c.length, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralSize, true);
  eocdView.setUint32(16, offset, true);
  eocdView.setUint16(20, 0, true);

  const result = new Uint8Array(offset + centralSize + eocd.length);
  let cursor = 0;
  for (const c of localChunks) { result.set(c, cursor); cursor += c.length; }
  for (const c of centralChunks) { result.set(c, cursor); cursor += c.length; }
  result.set(eocd, cursor);
  return result;
}

function buildIndexedMeshXml(mesh: TriangleMeshData) {
  const pos = mesh.positions;
  const vertMap = new Map<string, number>();
  const vertLines: string[] = [];
  const triLines: string[] = [];

  const getVertIndex = (x: number, y: number, z: number): number => {
    const rx = x.toFixed(4);
    const ry = y.toFixed(4);
    const rz = z.toFixed(4);
    const key = `${rx},${ry},${rz}`;
    const existing = vertMap.get(key);
    if (existing !== undefined) return existing;
    const idx = vertLines.length;
    vertMap.set(key, idx);
    vertLines.push(`<vertex x="${rx}" y="${ry}" z="${rz}"/>`);
    return idx;
  };

  const triCount = Math.floor(pos.length / 9);
  for (let t = 0; t < triCount; t++) {
    const i = t * 9;
    const v1 = getVertIndex(pos[i], pos[i + 1], pos[i + 2]);
    const v2 = getVertIndex(pos[i + 3], pos[i + 4], pos[i + 5]);
    const v3 = getVertIndex(pos[i + 6], pos[i + 7], pos[i + 8]);
    if (v1 !== v2 && v2 !== v3 && v1 !== v3) {
      triLines.push(`<triangle v1="${v1}" v2="${v2}" v3="${v3}"/>`);
    }
  }
  return { verticesXml: vertLines.join(''), trianglesXml: triLines.join('') };
}

export function buildLattice3MFPackage(
  assembly: LatticeAssembly,
  beds: LatticePrintBed[],
): Uint8Array {
  const partMap = new Map(assembly.parts.map((p) => [p.id, p]));
  const objectXmls: string[] = [];
  const buildItems: string[] = [];
  let objectId = 2;

  beds.forEach((bed, bIdx) => {
    const bedOffsetX = bIdx * (bed.bedSizeMm + 24);
    for (const pl of bed.placements) {
      const part = partMap.get(pl.partId);
      if (!part) continue;
      const mesh = extractPartTriangles(part, 'flat', pl, bedOffsetX);
      const { verticesXml, trianglesXml } = buildIndexedMeshXml(mesh);
      objectXmls.push(
        `<object id="${objectId}" name="${part.id} ${part.name}" type="model" pid="1" pindex="${mesh.materialIndex}"><mesh><vertices>${verticesXml}</vertices><triangles>${trianglesXml}</triangles></mesh></object>`,
      );
      buildItems.push(`<item objectid="${objectId}"/>`);
      objectId += 1;
    }
  });

  const modelXml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">` +
    `<metadata name="Title">Lattice 01 Sculptural Lamp Print Kit</metadata>` +
    `<metadata name="Application">Lattice 01 CAD</metadata>` +
    `<resources>` +
    `<basematerials id="1">` +
    `<base name="Cobalt Blue PETG" displaycolor="#0445A6FF"/>` +
    `<base name="Frosted Natural PETG" displaycolor="#DCE6F2D8"/>` +
    `</basematerials>` +
    objectXmls.join('') +
    `</resources>` +
    `<build>${buildItems.join('')}</build>` +
    `</model>`;

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>` +
    `</Types>`;

  const relsXml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>` +
    `</Relationships>`;

  const encoder = new TextEncoder();
  return buildStoredZip([
    { name: '[Content_Types].xml', data: encoder.encode(contentTypesXml) },
    { name: '_rels/.rels', data: encoder.encode(relsXml) },
    { name: '3D/3dmodel.model', data: encoder.encode(modelXml) },
  ]);
}

export function buildLatticeFlatPackDXF(
  assembly: LatticeAssembly,
  beds: LatticePrintBed[],
): string {
  const partMap = new Map(assembly.parts.map((p) => [p.id, p]));
  const lines: string[] = [
    '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
  ];

  const writeClosedLoop = (
    pts: LatticePoint2D[],
    layer: string,
    placement: LatticePackedPlacement,
    bedOffsetX: number,
  ) => {
    if (pts.length < 3) return;
    lines.push('0', 'POLYLINE', '8', layer, '66', '1', '70', '1');
    for (const p of pts) {
      const rx = placement.rotated90 ? -p.y : p.x;
      const ry = placement.rotated90 ? p.x : p.y;
      lines.push(
        '0', 'VERTEX', '8', layer,
        '10', (rx + placement.x + bedOffsetX).toFixed(4),
        '20', (ry + placement.y).toFixed(4),
        '30', '0.0000',
      );
    }
    lines.push('0', 'SEQEND', '8', layer);
  };

  beds.forEach((bed, bIdx) => {
    const bedOffsetX = bIdx * (bed.bedSizeMm + 24);
    const layer = bed.material === 'cobalt' ? 'COBALT' : 'FROSTED';
    for (const pl of bed.placements) {
      const part = partMap.get(pl.partId);
      if (!part) continue;
      writeClosedLoop(part.outerLoop, layer, pl, bedOffsetX);
      for (const hole of part.holes) writeClosedLoop(hole, layer, pl, bedOffsetX);
    }
  });

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n');
}

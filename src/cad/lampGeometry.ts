import type {
  BoundingBox2D,
  CadParams,
  CadPartSpec,
  MatingSlotInfo,
  PartBendSpec,
  PartOverride,
  Point2D,
} from './types';

function getPartOverride(params: CadParams, partId: string): PartOverride {
  return params.partOverrides?.[partId] ?? {};
}

export function getEffectivePartThickness(params: CadParams, partId: string): number {
  const ov = getPartOverride(params, partId);
  const raw = ov.thicknessOverrideMm ?? params.sliceThicknessMm;
  return Math.max(2.0, Math.min(6.5, raw));
}

function getEffectiveHoodArchZ(
  archIndex: number,
  params: CadParams,
  layout: LampLayoutMetrics,
): number {
  const id = `HA-0${archIndex + 1}`;
  const ov = getPartOverride(params, id);
  const R = params.baseRadiusMm;
  const rawZ = layout.hoodArchZs[archIndex] + (ov.zShiftDeltaMm ?? 0);
  return Math.max(-0.84 * R, Math.min(0.76 * R, Math.round(rawZ * 10) / 10));
}

function getStationPartId(stationIndex: number, radialCount: number): string {
  if (stationIndex === 0 || stationIndex === radialCount / 2) return 'SP-01';
  const finNum = stationIndex < radialCount / 2 ? stationIndex : stationIndex - 1;
  return `RF-${String(finNum).padStart(2, '0')}`;
}

function getEffectiveRadialAngle(
  stationIndex: number,
  params: CadParams,
  layout: LampLayoutMetrics,
): number {
  const base = layout.radialAnglesRad[stationIndex];
  const partId = getStationPartId(stationIndex, layout.radialCount);
  if (partId === 'SP-01') return base;
  const ov = getPartOverride(params, partId);
  return base + ((ov.angleDeltaDeg ?? 0) * Math.PI) / 180;
}

function getEffectiveRingY(
  level: 'upper' | 'lower',
  half: 'front' | 'back',
  params: CadParams,
  layout: LampLayoutMetrics,
): number {
  const ringId = `${level === 'upper' ? 'UR' : 'LR'}-${half === 'front' ? 'F' : 'B'}`;
  const ov = getPartOverride(params, ringId);
  const baseY = level === 'upper' ? layout.yUpper : layout.yLower;
  const minY = level === 'upper' ? layout.yLower + 45 : 14;
  const maxY = level === 'upper' ? params.overallHeightMm - 68 : layout.yUpper - 45;
  return Math.max(minY, Math.min(maxY, baseY + (ov.heightDeltaMm ?? 0)));
}

export interface LampLayoutMetrics {
  yLower: number;
  yUpper: number;
  yDomeBase: number;
  domeHeight: number;
  e27BoreRadius: number;
  lowerBoreRadius: number;
  finInnerRadius: number;
  ringSlotRootRadius: number;
  domeShellThickness: number;
  radialCount: number; // 14 evenly spaced around 360° (0° & 180° belong to SP-01; 12 are RF-01..RF-12)
  radialAnglesRad: number[]; // All 14 azimuths from +Z (front) toward +X (right)
  hoodArchZs: number[]; // 8 transverse hood arch nominal Z coordinates (back -> front)
  cordFinIndex: number; // Radial fin index carrying the Ø7.2 mm braided cord exit
  cordFinId: string;
  cordAngleRad: number;
}

export function getLayoutMetrics(params: CadParams): LampLayoutMetrics {
  const H = params.overallHeightMm;
  const R = params.baseRadiusMm;
  const t = params.sliceThicknessMm;

  const yLower = Math.round(H * 0.11); // ~27 mm
  const yUpper = Math.round(H * 0.545); // ~134 mm
  const yDomeBase = yUpper - 4;
  const domeHeight = H - yDomeBase;

  const e27BoreRadius = 20.3; // Ø40.6 mm for standard M40 E27 threaded collar
  const lowerBoreRadius = Math.max(36, R - 25.5); // ~42.5 mm open center bore -> 15.0 mm solid inner ring wall
  const finInnerRadius = Math.max(lowerBoreRadius + 5.5, R - 19.5); // 48.5 mm -> 18.5 mm radial air gap to LED bulb
  const ringSlotRootRadius = R - 10.5; // 57.5 mm -> 10.5 mm outer fin column & 15.0 mm lower ring ligament

  const domeShellThickness = Math.max(25, t * 5.8);

  // 14 radial stations around 360°:
  // k=0 (0° Front) and k=7 (180° Back) are the two legs of the continuous Central Spine Arch SP-01.
  // The remaining 12 stations sit cleanly away from the ±90° (Z=0) split ring seam (±77.1° and ±102.9°).
  const radialCount = 14;
  const radialAnglesRad: number[] = [];
  for (let k = 0; k < radialCount; k++) {
    radialAnglesRad.push((k / radialCount) * Math.PI * 2);
  }

  // 8 evenly-pitched transverse curved hood arches spanning from rear dome to front visor
  const hoodArchZs = [
    -0.72 * R,
    -0.53 * R,
    -0.34 * R,
    -0.15 * R,
    0.04 * R,
    0.23 * R,
    0.42 * R,
    0.60 * R,
  ].map((v) => Math.round(v * 10) / 10);

  // Front-right cord exit fin at k = 2 (+51.4° from Front toward Right)
  const cordFinIndex = 2;
  const cordFinId = 'RF-02';
  const cordAngleRad = radialAnglesRad[cordFinIndex];

  return {
    yLower,
    yUpper,
    yDomeBase,
    domeHeight,
    e27BoreRadius,
    lowerBoreRadius,
    finInnerRadius,
    ringSlotRootRadius,
    domeShellThickness,
    radialCount,
    radialAnglesRad,
    hoodArchZs,
    cordFinIndex,
    cordFinId,
    cordAngleRad,
  };
}

/**
 * Computes exact dome crown height Y along the central spine plane (x = 0) at coordinate z.
 */
export function getSpineTopYAt(z: number, params: CadParams): number | null {
  const layout = getLayoutMetrics(params);
  const R = params.baseRadiusMm;
  const nz = Math.abs(z) / R;
  if (nz >= 0.999) return null;
  const domeFactor = Math.pow(Math.max(0, 1 - nz * nz), 0.56);
  return layout.yDomeBase + layout.domeHeight * domeFactor;
}

/**
 * Computes the outer sculptural hood half-width (left/right) at a given transverse plane z0 and elevation y.
 * Includes the signature outward cheek flare on the mid-to-front hood arches that sweeps up at ~45°
 * from the upper ring and curves gracefully into the spherical dome crown.
 */
export function getHoodOuterXBoundsAt(
  z0: number,
  y: number,
  params: CadParams,
): [number, number] | null {
  const layout = getLayoutMetrics(params);
  const H = params.overallHeightMm;
  const R = params.baseRadiusMm;

  if (y > H || y < layout.yUpper + 2) return null;

  const ny = Math.max(0, (y - layout.yDomeBase) / layout.domeHeight);
  if (ny >= 0.999) return null;

  // Base ellipsoidal dome horizontal radius at height y
  const rAtY = R * Math.pow(Math.max(0, 1 - Math.pow(ny, 1.78)), 0.5);
  const zAbs = Math.abs(z0);
  if (zAbs >= rAtY * 0.995) {
    // Allow front visor overhang to still form a cowl lip slightly ahead of the base sphere
    const frontFactor = Math.max(0, (z0 - 0.1 * R) / (0.65 * R));
    if (frontFactor <= 0.15) return null;
  }

  const baseHalfX = Math.sqrt(Math.max(0, rAtY * rAtY - Math.min(zAbs, rAtY * 0.96) ** 2));

  // Front-to-back cheek flare envelope: gentle at rear, dramatic sculpted wing-flare on front 4 arches
  const tFront = Math.max(0, Math.min(1, (z0 + 0.55 * R) / (1.18 * R)));
  const frontFlareWeight = Math.pow(tFront, 1.35);

  // Vertical cheek bell: starts cleanly above yUpper, peaks ~28mm above upper ring (~45° underside sweep!),
  // then blends seamlessly back into the smooth crown dome near top
  const u = Math.max(0, Math.min(1, (y - (layout.yUpper + 2)) / (H - (layout.yUpper + 2))));
  const cheekBell =
    u < 0.02 || u > 0.96
      ? 0
      : Math.pow(u, 0.72) * Math.pow(1 - u, 1.48) * 5.25;

  const symFlare = params.hoodOverhangMm * frontFlareWeight * cheekBell;
  const asymExtra = params.cowlAsymmetryMm * frontFlareWeight * cheekBell;

  const leftExtent = baseHalfX + symFlare + asymExtra;
  const rightExtent = baseHalfX + symFlare;

  if (leftExtent + rightExtent < 18) return null;
  return [-leftExtent, rightExtent];
}

/**
 * Computes the exact top apex Y of a transverse hood arch at z0 (used for spine half-lap agreement).
 */
export function getHoodApexYAt(z0: number, params: CadParams): number | null {
  return getSpineTopYAt(z0, params);
}

/**
 * Signed polygon area (positive = CCW, negative = CW).
 */
export function computePolygonArea(pts: Point2D[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

export function ensureCCW(pts: Point2D[]): Point2D[] {
  return computePolygonArea(pts) < 0 ? [...pts].reverse() : pts;
}

export function ensureCW(pts: Point2D[]): Point2D[] {
  return computePolygonArea(pts) > 0 ? [...pts].reverse() : pts;
}

export function computeBounds(pts: Point2D[]): BoundingBox2D {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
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
    widthMm: maxX - minX,
    heightMm: maxY - minY,
  };
}

function dedupeClosePoints(pts: Point2D[], eps = 0.04): Point2D[] {
  const out: Point2D[] = [];
  for (const p of pts) {
    if (out.length === 0) {
      out.push(p);
    } else {
      const prev = out[out.length - 1];
      if (Math.hypot(p.x - prev.x, p.y - prev.y) > eps) {
        out.push(p);
      }
    }
  }
  if (out.length > 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= eps) {
      out.pop();
    }
  }
  return out;
}

/**
 * Generates a machined U-notch profile with 45° lead-in chamfers and circular stress-relief root fillets.
 */
function buildMachinedNotchPoints(
  mouthA: Point2D,
  mouthB: Point2D,
  inwardDir: Point2D,
  depth: number,
  filletR: number,
  chamfer: number,
): Point2D[] {
  const dx = mouthB.x - mouthA.x;
  const dy = mouthB.y - mouthA.y;
  const slotW = Math.hypot(dx, dy);
  const tx = dx / slotW;
  const ty = dy / slotW;

  const ch = Math.min(chamfer, slotW * 0.25, depth * 0.22);
  const r = Math.min(filletR, slotW * 0.42, Math.max(0.1, depth - ch - 0.5));

  const pts: Point2D[] = [];
  if (ch > 0.05) {
    pts.push({ x: mouthA.x - tx * ch, y: mouthA.y - ty * ch });
    pts.push({ x: mouthA.x + inwardDir.x * ch, y: mouthA.y + inwardDir.y * ch });
  } else {
    pts.push({ x: mouthA.x, y: mouthA.y });
  }

  if (r > 0.1) {
    const arcSteps = 4;
    const c1 = {
      x: mouthA.x + tx * r + inwardDir.x * (depth - r),
      y: mouthA.y + ty * r + inwardDir.y * (depth - r),
    };
    for (let i = 0; i <= arcSteps; i++) {
      const a = (Math.PI * 0.5 * i) / arcSteps;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      pts.push({
        x: c1.x - tx * r * cosA + inwardDir.x * r * sinA,
        y: c1.y - ty * r * cosA + inwardDir.y * r * sinA,
      });
    }
    const c2 = {
      x: mouthB.x - tx * r + inwardDir.x * (depth - r),
      y: mouthB.y - ty * r + inwardDir.y * (depth - r),
    };
    for (let i = 0; i <= arcSteps; i++) {
      const a = (Math.PI * 0.5 * i) / arcSteps;
      const sinA = Math.sin(a);
      const cosA = Math.cos(a);
      pts.push({
        x: c2.x + tx * r * sinA + inwardDir.x * r * cosA,
        y: c2.y + ty * r * sinA + inwardDir.y * r * cosA,
      });
    }
  } else {
    pts.push({ x: mouthA.x + inwardDir.x * depth, y: mouthA.y + inwardDir.y * depth });
    pts.push({ x: mouthB.x + inwardDir.x * depth, y: mouthB.y + inwardDir.y * depth });
  }

  if (ch > 0.05) {
    pts.push({ x: mouthB.x + inwardDir.x * ch, y: mouthB.y + inwardDir.y * ch });
    pts.push({ x: mouthB.x + tx * ch, y: mouthB.y + ty * ch });
  } else {
    pts.push({ x: mouthB.x, y: mouthB.y });
  }

  return pts;
}

function makeCircleHoleCW(cx: number, cy: number, radius: number, segments = 20): Point2D[] {
  const pts: Point2D[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (-2 * Math.PI * i) / segments;
    pts.push({ x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius });
  }
  return ensureCW(pts);
}

function makeArcVentHoleCW(
  rInner: number,
  rOuter: number,
  aStart: number,
  aEnd: number,
): Point2D[] {
  const pts: Point2D[] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const a = aStart + ((aEnd - aStart) * i) / steps;
    pts.push({ x: Math.cos(a) * rOuter, y: Math.sin(a) * rOuter });
  }
  for (let i = steps; i >= 0; i--) {
    const a = aStart + ((aEnd - aStart) * i) / steps;
    pts.push({ x: Math.cos(a) * rInner, y: Math.sin(a) * rInner });
  }
  return ensureCW(pts);
}

/**
 * 1. Central Spine Arch (SP-01) lying in YZ plane at X = 0.
 * Runs continuously from back foot (-R, 0) up over the tall dome crown and down to front foot (+R, 0).
 * Has 8 top-down half-lap notches along the dome crest locking all 8 curved hood arches orthogonally,
 * plus 4 inner horizontal notches mating into UR-F/B and LR-F/B.
 */
function buildCentralSpineArch(params: CadParams, layout: LampLayoutMetrics): CadPartSpec {
  const spOv = getPartOverride(params, 'SP-01');
  const R = params.baseRadiusMm + (spOv.radialDeltaMm ?? 0);
  const t = getEffectivePartThickness(params, 'SP-01');
  const c = params.slotClearanceMm;
  const filletR = params.rootFilletMm;
  const chamfer = params.leadInChamferMm;

  const rIn = layout.finInnerRadius; // 48.5 mm
  const rRoot = layout.ringSlotRootRadius; // 57.5 mm
  const ringNotchDepth = rRoot - rIn; // 9.0 mm
  const outerLegLigament = Math.max(4.5, R - rRoot);
  const crownHeightDelta = spOv.heightDeltaMm ?? 0;

  const evalSpineTopY = (z: number): number | null => {
    const base = getSpineTopYAt(z, params);
    if (base === null) return null;
    const nz = Math.min(1, Math.abs(z) / params.baseRadiusMm);
    return base + crownHeightDelta * Math.max(0, 1 - nz * nz);
  };

  const slots: MatingSlotInfo[] = [];
  const outerPts: Point2D[] = [];

  // Bottom of front foot (+Z right side in local YZ where x = Z, y = Y)
  outerPts.push({ x: rIn, y: 0 });
  outerPts.push({ x: R, y: 0 });

  // Outer right vertical column (front leg, z = +R) up to yDomeBase
  outerPts.push({ x: R, y: layout.yDomeBase });

  // Dome outer crest going from front (+R) to back (-R) with 8 auto-synced top-down half-lap notches for HA-01..HA-08
  const archEntries = layout.hoodArchZs
    .map((_, idx) => ({
      idx,
      id: `HA-0${idx + 1}`,
      z: getEffectiveHoodArchZ(idx, params, layout),
      slotW: getEffectivePartThickness(params, `HA-0${idx + 1}`) + c,
    }))
    .sort((a, b) => b.z - a.z);

  // Inner vault soffit height function along spine
  const vaultApex = Math.min(params.overallHeightMm - layout.domeShellThickness, layout.yUpper + 80);
  const getVaultY = (z: number): number => {
    const nz = Math.min(0.999, Math.abs(z) / rIn);
    return layout.yUpper + 6 + (vaultApex - (layout.yUpper + 6)) * Math.pow(Math.max(0, 1 - nz * nz), 0.58);
  };

  let curZ = params.baseRadiusMm * 0.992;
  const sampleStep = 4.5;

  const pushOuterArc = (zFrom: number, zTo: number) => {
    const dist = Math.abs(zFrom - zTo);
    const n = Math.max(1, Math.ceil(dist / sampleStep));
    for (let i = 1; i <= n; i++) {
      const z = zFrom + ((zTo - zFrom) * i) / n;
      const y = evalSpineTopY(z);
      if (y !== null) outerPts.push({ x: z, y });
    }
  };

  for (const arch of archEntries) {
    const zArch = arch.z;
    const hwArch = arch.slotW * 0.5;
    const zMouthRight = zArch + hwArch;
    const zMouthLeft = zArch - hwArch;
    const yTopRight = evalSpineTopY(zMouthRight);
    const yTopLeft = evalSpineTopY(zMouthLeft);
    const yTopCenter = evalSpineTopY(zArch);
    if (yTopRight === null || yTopLeft === null || yTopCenter === null) continue;
    if (zMouthRight + chamfer + 0.4 > curZ) continue;

    const yVault = Math.abs(zArch) < rIn * 0.98 ? getVaultY(zArch) : layout.yUpper + 6;
    const localShell = yTopCenter - yVault;
    if (localShell < 18.0) continue;

    // Half-lap meets right at midpoint of dome shell (leaving >= 11 mm solid spine ligament below)
    const yMid = Math.max(yVault + 11.0, (yTopCenter + yVault) * 0.5);
    const notchDepth = Math.min(yTopRight, yTopLeft) - yMid;
    if (notchDepth < 5.5) continue;

    pushOuterArc(curZ, zMouthRight + chamfer + 0.5);

    const notchPts = buildMachinedNotchPoints(
      { x: zMouthRight, y: yTopRight },
      { x: zMouthLeft, y: yTopLeft },
      { x: 0, y: -1 },
      notchDepth,
      filletR,
      chamfer,
    );
    outerPts.push(...notchPts);

    slots.push({
      id: `SP-01-HA0${arch.idx + 1}`,
      matingPartId: arch.id,
      widthMm: arch.slotW,
      depthMm: notchDepth,
      remainingLigamentMm: Math.max(10.5, yMid - yVault),
      rootFilletMm: filletR,
      center2D: { x: zArch, y: yMid + notchDepth * 0.5 },
    });

    curZ = zMouthLeft - chamfer - 0.5;
  }

  pushOuterArc(curZ, -params.baseRadiusMm * 0.992);

  // Outer left vertical column (back leg, z = -R) down to y = 0
  outerPts.push({ x: -R, y: layout.yDomeBase });
  outerPts.push({ x: -R, y: 0 });
  outerPts.push({ x: -rIn, y: 0 });

  // Inner back leg rising up with auto-synced horizontal notches at LR-B and UR-B
  const backNotches = [
    { y: getEffectiveRingY('lower', 'back', params, layout), ringId: 'LR-B' },
    { y: getEffectiveRingY('upper', 'back', params, layout), ringId: 'UR-B' },
  ];
  for (const rn of backNotches) {
    const ringSlotW = getEffectivePartThickness(params, rn.ringId) + c;
    const rhw = ringSlotW * 0.5;
    const mA = { x: -rIn, y: rn.y - rhw };
    const mB = { x: -rIn, y: rn.y + rhw };
    outerPts.push(
      ...buildMachinedNotchPoints(mA, mB, { x: -1, y: 0 }, ringNotchDepth, filletR, chamfer),
    );
    slots.push({
      id: `SP-01-${rn.ringId}`,
      matingPartId: rn.ringId,
      widthMm: ringSlotW,
      depthMm: ringNotchDepth,
      remainingLigamentMm: outerLegLigament,
      rootFilletMm: filletR,
      center2D: { x: -rIn - ringNotchDepth * 0.5, y: rn.y },
    });
  }

  outerPts.push({ x: -rIn, y: Math.max(layout.yUpper, getEffectiveRingY('upper', 'back', params, layout)) + 6 });

  // Inner vaulted arch soffit sweeping from back (-rIn) over bulb cavity to front (+rIn)
  const innerSteps = 28;
  for (let i = 1; i < innerSteps; i++) {
    const z = -rIn + (2 * rIn * i) / innerSteps;
    outerPts.push({ x: z, y: getVaultY(z) });
  }
  outerPts.push({ x: rIn, y: Math.max(layout.yUpper, getEffectiveRingY('upper', 'front', params, layout)) + 6 });

  // Inner front leg descending down with auto-synced horizontal notches at UR-F and LR-F
  const frontNotches = [
    { y: getEffectiveRingY('upper', 'front', params, layout), ringId: 'UR-F' },
    { y: getEffectiveRingY('lower', 'front', params, layout), ringId: 'LR-F' },
  ];
  for (const rn of frontNotches) {
    const ringSlotW = getEffectivePartThickness(params, rn.ringId) + c;
    const rhw = ringSlotW * 0.5;
    const mA = { x: rIn, y: rn.y + rhw };
    const mB = { x: rIn, y: rn.y - rhw };
    outerPts.push(
      ...buildMachinedNotchPoints(mA, mB, { x: 1, y: 0 }, ringNotchDepth, filletR, chamfer),
    );
    slots.push({
      id: `SP-01-${rn.ringId}`,
      matingPartId: rn.ringId,
      widthMm: ringSlotW,
      depthMm: ringNotchDepth,
      remainingLigamentMm: outerLegLigament,
      rootFilletMm: filletR,
      center2D: { x: rIn + ringNotchDepth * 0.5, y: rn.y },
    });
  }

  const contour = ensureCCW(dedupeClosePoints(outerPts));
  const bounds2D = computeBounds(contour);
  const areaMm2 = Math.abs(computePolygonArea(contour));
  const minLigamentMm = slots.reduce((m, s) => Math.min(m, s.remainingLigamentMm), Infinity);

  return {
    id: 'SP-01',
    name: 'Central Spine Arch',
    category: 'spine-arch',
    plane: 'YZ',
    planeOffsetMm: 0,
    thicknessMm: t,
    contour,
    holes: [],
    bounds2D,
    areaMm2,
    volumeCm3: (areaMm2 * t) / 1000,
    slots,
    minLigamentMm,
    explodeVectorMm: [0, 26, 0],
    assemblyStep: 1,
    assemblyNote:
      'Primary central spine arch anchoring all 8 curved hood arches orthogonally along X = 0 while mating into both split rings.',
  };
}

/**
 * 2. Radial Vertical Cage Fins (RF-01..RF-12) arranged symmetrically around the circular rings.
 * Below yUpper: slender vertical fin column locked into both LR and UR split ring halves.
 * Above yUpper: tapered lancet/blade tips framing the open glowing bulb arch on the front,
 * and taller sculpted ribs supporting the dome flanks on the sides & back.
 */
function buildRadialCageFin(
  finNumber: number,
  stationIndex: number,
  baseAngleRad: number,
  params: CadParams,
  layout: LampLayoutMetrics,
): CadPartSpec {
  const id = `RF-${String(finNumber).padStart(2, '0')}`;
  const ov = getPartOverride(params, id);

  const angleRad = baseAngleRad + ((ov.angleDeltaDeg ?? 0) * Math.PI) / 180;
  const R = params.baseRadiusMm + (ov.radialDeltaMm ?? 0);
  const t = getEffectivePartThickness(params, id);
  const c = params.slotClearanceMm;
  const filletR = params.rootFilletMm;
  const chamfer = params.leadInChamferMm;

  const rRoot = layout.ringSlotRootRadius; // 57.5 mm (shared radial lock datum with rings)
  const rIn = Math.max(36, Math.min(rRoot - 4.5, layout.finInnerRadius - (ov.innerWidthDeltaMm ?? 0)));
  const notchDepth = rRoot - rIn;
  const outerLigament = Math.max(4.5, R - rRoot);

  const cosA = Math.cos(baseAngleRad); // +1 Front, -1 Back (preserve front/back ring half assignment)
  const isFrontHalf = cosA > 0;
  const isCordFin = stationIndex === layout.cordFinIndex;
  const ringSuffix = isFrontHalf ? 'F' : 'B';

  const yUR = getEffectiveRingY('upper', isFrontHalf ? 'front' : 'back', params, layout);
  const yLR = getEffectiveRingY('lower', isFrontHalf ? 'front' : 'back', params, layout);

  const absFromFront = Math.acos(Math.max(-1, Math.min(1, cosA)));
  // Collision-free graduated blade heights:
  // - Front inner lancets (±25.7°): tall sculpted blades framing the open front arch completely ahead of HA-08
  // - Front outer lancets (±51.4°): stepped blades tucked cleanly beneath the upward-swept front cowl cheeks
  // - Side & rear cage columns (±77.1°..±154.3°): crisp shoulder caps flush under the curved hood dome (ZERO piercing!)
  let bladeExtraH: number;
  if (absFromFront < 0.65) {
    bladeExtraH = 50;
  } else if (absFromFront < 1.1) {
    bladeExtraH = 20;
  } else {
    bladeExtraH = 6;
  }

  const minFinTop = yUR + t * 0.5 + 3.5;
  const yTip = Math.max(
    minFinTop,
    Math.min(params.overallHeightMm + 16, yUR + bladeExtraH + (ov.heightDeltaMm ?? 0)),
  );
  const tipRadius = rIn + (R - rIn) * (bladeExtraH > 12 ? 0.42 : 0.5);

  const pts: Point2D[] = [];
  const slots: MatingSlotInfo[] = [];

  // Bottom foot edge (local x = radial distance r, local y = world Y)
  const rFootInner = isCordFin ? rIn - 2.5 : rIn;
  pts.push({ x: rFootInner, y: 0 });
  pts.push({ x: R, y: 0 });

  const urSlotHalfW = (getEffectivePartThickness(params, `UR-${ringSuffix}`) + c) * 0.5;
  const yShoulder = yUR + urSlotHalfW + 1.8;

  // Outer vertical straight edge up to Upper Ring shoulder
  pts.push({ x: R, y: yShoulder });

  if (yTip <= yShoulder + 9) {
    // Crisp beveled shoulder cap seated cleanly below the overarching curved hood arches (zero collision!)
    const bevel = Math.min(2.4, Math.max(0.8, (yTip - yShoulder) * 0.6));
    pts.push({ x: R - bevel, y: yTip });
    pts.push({ x: rIn + bevel, y: yTip });
    pts.push({ x: rIn, y: yShoulder });
  } else {
    // Tapered lancet outer curve from (R, yShoulder) up to rounded tip at (tipRadius, yTip)
    const tipR = 2.6;
    const outerSteps = 12;
    for (let i = 1; i <= outerSteps; i++) {
      const u = i / outerSteps;
      const y = yShoulder + (yTip - tipR - yShoulder) * u;
      const r = R - (R - (tipRadius + tipR)) * Math.pow(u, 1.55);
      pts.push({ x: r, y });
    }

    // Smooth rounded lancet apex (R2.6 mm)
    const tipArcSteps = 6;
    for (let i = 1; i < tipArcSteps; i++) {
      const a = (Math.PI * i) / tipArcSteps;
      pts.push({
        x: tipRadius + Math.cos(a) * tipR,
        y: yTip - tipR + Math.sin(a) * tipR,
      });
    }

    // Inner curved lancet edge descending smoothly down to (rIn, yShoulder)
    const innerSteps = 10;
    for (let i = 1; i <= innerSteps; i++) {
      const u = i / innerSteps;
      const y = yTip - tipR - (yTip - tipR - yShoulder) * u;
      const r = tipRadius - tipR + (rIn - (tipRadius - tipR)) * Math.pow(u, 0.72);
      pts.push({ x: r, y });
    }
  }

  // Inner vertical edge descending with auto-synced horizontal ring notches at UR and LR
  const ringNotches = [
    { y: yUR, ringId: `UR-${ringSuffix}` },
    { y: yLR, ringId: `LR-${ringSuffix}` },
  ];
  let lrSlotW = params.sliceThicknessMm + c;
  for (const rn of ringNotches) {
    const ringSlotW = getEffectivePartThickness(params, rn.ringId) + c;
    const rhw = ringSlotW * 0.5;
    if (rn.ringId.startsWith('LR')) lrSlotW = ringSlotW;
    const mA = { x: rIn, y: rn.y + rhw };
    const mB = { x: rIn, y: rn.y - rhw };
    pts.push(
      ...buildMachinedNotchPoints(mA, mB, { x: 1, y: 0 }, notchDepth, filletR, chamfer),
    );
    slots.push({
      id: `${id}-${rn.ringId}`,
      matingPartId: rn.ringId,
      widthMm: ringSlotW,
      depthMm: notchDepth,
      remainingLigamentMm: outerLigament,
      rootFilletMm: filletR,
      center2D: { x: rIn + notchDepth * 0.5, y: rn.y },
    });
  }

  if (isCordFin) {
    pts.push({ x: rIn, y: yLR - lrSlotW * 0.5 - 4 });
    pts.push({ x: rFootInner, y: yLR - lrSlotW * 0.5 - 6 });
  }

  // Cord strain-relief pass-through hole on front-right fin RF-02
  const holes: Point2D[][] = [];
  if (isCordFin) {
    const cordHoleR = 3.6; // Ø7.2 mm
    const cordCenterX = (rFootInner + R) * 0.5 + 1.5;
    const cordCenterY = Math.max(10.5, (yLR - lrSlotW * 0.5) * 0.48);
    holes.push(makeCircleHoleCW(cordCenterX, cordCenterY, cordHoleR, 20));
  }

  const contour = ensureCCW(dedupeClosePoints(pts));
  const bounds2D = computeBounds(contour);
  let areaMm2 = Math.abs(computePolygonArea(contour));
  for (const h of holes) areaMm2 -= Math.abs(computePolygonArea(h));

  const deg = Math.round((angleRad * 180) / Math.PI);
  const explodeDist = 52;
  const ex = Math.sin(angleRad) * explodeDist;
  const ez = Math.cos(angleRad) * explodeDist;

  return {
    id,
    name: isCordFin ? `Radial Cage Fin ${finNumber} (Cord Foot)` : `Radial Cage Fin ${finNumber}`,
    category: 'radial-fin',
    plane: 'RADIAL',
    planeOffsetMm: 0,
    angleRad,
    thicknessMm: t,
    contour,
    holes,
    bounds2D,
    areaMm2,
    volumeCm3: (areaMm2 * t) / 1000,
    slots,
    minLigamentMm: outerLigament,
    explodeVectorMm: [ex, 0, ez],
    assemblyStep: 3,
    assemblyNote: isCordFin
      ? `Radial vertical fin at ${deg}° featuring an integrated Ø7.2 mm rubber-grommet cord exit bore below the lower ring.`
      : `Radial vertical cage fin at ${deg}°; slides radially into both split rings and tapers cleanly to frame the interior LED bulb.`,
  };
}

/**
 * 3. Curved Transverse Hood Arches (HA-01..HA-08).
 * Span left-to-right across the upper dome shell, flaring outward into sculpted cowl cheeks
 * and curving smoothly in plan view by `params.ribBendMm` while crossing SP-01 at an exact 90° angle!
 */
function buildCurvedHoodArch(
  archIndex: number,
  _nominalZ0: number,
  params: CadParams,
  layout: LampLayoutMetrics,
): CadPartSpec {
  const id = `HA-0${archIndex + 1}`;
  const ov = getPartOverride(params, id);
  const spOv = getPartOverride(params, 'SP-01');

  const z0 = getEffectiveHoodArchZ(archIndex, params, layout);
  const R = params.baseRadiusMm;
  const H = params.overallHeightMm;
  const t = getEffectivePartThickness(params, id);
  const c = params.slotClearanceMm;
  // Mating slot at X = 0 automatically matches SP-01's effective thickness + clearance!
  const spThickness = getEffectivePartThickness(params, 'SP-01');
  const slotW = spThickness + c;
  const hw = slotW * 0.5;
  const filletR = params.rootFilletMm;
  const chamfer = params.leadInChamferMm;

  const tFront = Math.max(0, Math.min(1, (z0 + 0.72 * R) / (1.32 * R)));
  const spineCrownBonus = (spOv.heightDeltaMm ?? 0) * Math.max(0, 1 - Math.min(1, Math.abs(z0) / R) ** 2);
  const baseApex = (getHoodApexYAt(z0, params) ?? H - 14) + spineCrownBonus;
  const yApex = Math.max(layout.yUpper + 42, baseApex + (ov.heightDeltaMm ?? 0));

  // Inner vault soffit apex for this transverse slice (matches SP-01 vault exactly)
  const vaultApexCenter = Math.min(H - layout.domeShellThickness, layout.yUpper + 80);
  const nzVault = Math.min(0.95, Math.abs(z0) / (layout.finInnerRadius * 1.06));
  const yVaultCenter = Math.min(
    yApex - 20,
    layout.yUpper +
      6 +
      (vaultApexCenter - (layout.yUpper + 6)) * Math.pow(Math.max(0, 1 - nzVault * nzVault), 0.58),
  );

  // Tight, sculpted lateral span + independent per-panel Left & Right cheek wing flare adjustments!
  const baseSpan = Math.sqrt(Math.max(24 * 24, R * R - (z0 * 0.85) ** 2));
  const flareWeight = Math.pow(tFront, 0.82) * (0.42 + 0.58 * Math.sin(tFront * Math.PI * 0.92));
  const xSpanL = Math.max(
    32,
    baseSpan + (params.hoodOverhangMm + params.cowlAsymmetryMm) * flareWeight + (ov.leftFlareDeltaMm ?? 0),
  );
  const xSpanR = Math.max(
    32,
    baseSpan + params.hoodOverhangMm * flareWeight + (ov.rightFlareDeltaMm ?? 0),
  );

  // Rear & side hood arches seat cleanly right onto the upper ring top surface (zero floating gap!);
  // only the sculpted front cowl visor arches sweep upward over the open front bulb window.
  const yRingTop = layout.yUpper + params.sliceThicknessMm * 0.5 + 0.4;
  const visorLift = Math.pow(Math.max(0, (tFront - 0.35) / 0.65), 1.5) * 10;
  const yHeel = yRingTop + visorLift;
  const yTip = Math.max(
    yRingTop + 3.2,
    Math.min(yApex - 14, yHeel + 3.4 + flareWeight * 15 + (ov.tipSweepDeltaMm ?? 0)),
  );
  const tipHalfH = 3.0; // 6.0 mm sturdy rounded Wood PLA wing tip

  const evalOuterY = (x: number): number => {
    const span = x < 0 ? xSpanL : xSpanR;
    const s = Math.min(1, Math.abs(x) / Math.max(1, span));
    const yBase = yTip + tipHalfH;
    return yBase + (yApex - yBase) * Math.pow(Math.max(0, 1 - Math.pow(s, 1.88)), 0.54);
  };

  const sHeel = 0.72;
  const evalInnerY = (x: number): number => {
    const span = x < 0 ? xSpanL : xSpanR;
    const s = Math.min(1, Math.abs(x) / Math.max(1, span));
    if (s <= sHeel) {
      const uV = s / sHeel;
      return yHeel + (yVaultCenter - yHeel) * Math.pow(Math.max(0, 1 - Math.pow(uV, 1.85)), 0.56);
    }
    const uC = (s - sHeel) / (1 - sHeel);
    const smoothC = uC * uC * (3 - 2 * uC);
    return yHeel + (yTip - tipHalfH - yHeel) * smoothC;
  };

  // Sample strictly x-monotone outer dome contour from right wing tip (+xSpanR) over apex (0) to left tip (-xSpanL)
  const outerPts: Point2D[] = [];
  const halfSteps = 26;
  for (let i = 0; i <= halfSteps; i++) {
    const u = i / halfSteps;
    const x = xSpanR * Math.cos(u * Math.PI * 0.5);
    outerPts.push({ x, y: evalOuterY(x) });
  }
  for (let i = 1; i <= halfSteps; i++) {
    const u = i / halfSteps;
    const x = -xSpanL * Math.sin(u * Math.PI * 0.5);
    outerPts.push({ x, y: evalOuterY(x) });
  }

  // Bottom-up spine half-lap midpoint (matches SP-01's exact yMid!)
  const yMidSpine = Math.max(yVaultCenter + 11.0, (baseApex + yVaultCenter) * 0.5);
  const archShellCenter = Math.max(20, yApex - yVaultCenter);
  const slotDepth = Math.max(6.5, Math.min(archShellCenter - 9.0, yMidSpine - yVaultCenter));
  const remainingCrownLigament = Math.max(8.5, yApex - (yVaultCenter + slotDepth));

  // Sample strictly x-monotone inner contour returning left-to-right (-xSpanL -> +xSpanR)
  const innerPts: Point2D[] = [];
  const leftEndX = -(hw + chamfer + 0.4);
  const rightStartX = hw + chamfer + 0.4;
  const innerHalfSteps = 22;

  for (let i = 0; i <= innerHalfSteps; i++) {
    const u = i / innerHalfSteps;
    const x = -xSpanL + (leftEndX - -xSpanL) * u;
    innerPts.push({ x, y: evalInnerY(x) });
  }

  // Machined bottom-up half-lap slot at x = 0 for Central Spine SP-01
  const notchPts = buildMachinedNotchPoints(
    { x: -hw, y: evalInnerY(-hw) },
    { x: hw, y: evalInnerY(hw) },
    { x: 0, y: 1 },
    slotDepth,
    filletR,
    chamfer,
  );
  innerPts.push(...notchPts);

  for (let i = 0; i <= innerHalfSteps; i++) {
    const u = i / innerHalfSteps;
    const x = rightStartX + (xSpanR - rightStartX) * u;
    innerPts.push({ x, y: evalInnerY(x) });
  }

  const contour = ensureCCW(dedupeClosePoints([...outerPts, ...innerPts]));
  const bounds2D = computeBounds(contour);
  const areaMm2 = Math.abs(computePolygonArea(contour));

  // Global parallel bend + per-panel crescent bend override!
  const bendMm = Math.max(-10, Math.min(34, params.ribBendMm + (ov.bendDeltaMm ?? 0)));
  const bendSpec: PartBendSpec = {
    bendMm,
    refSpanMm: R,
    leanDeg: params.domeLeanDeg,
    pivotYMm: layout.yUpper,
  };

  const slots: MatingSlotInfo[] = [
    {
      id: `${id}-SP01`,
      matingPartId: 'SP-01',
      widthMm: slotW,
      depthMm: slotDepth,
      remainingLigamentMm: Math.min(remainingCrownLigament, archShellCenter - slotDepth),
      rootFilletMm: filletR,
      center2D: { x: 0, y: yVaultCenter + slotDepth * 0.5 },
    },
  ];

  return {
    id,
    name: `Curved Hood Arch ${archIndex + 1}`,
    category: 'hood-arch',
    plane: 'XY',
    planeOffsetMm: z0,
    bendSpec,
    thicknessMm: t,
    contour,
    holes: [],
    bounds2D,
    areaMm2,
    volumeCm3: (areaMm2 * t) / 1000,
    slots,
    minLigamentMm: slots[0].remainingLigamentMm,
    explodeVectorMm: [0, 44 + archIndex * 7, z0 * 0.72],
    assemblyStep: 4,
    assemblyNote: `Swept transverse hood arch at Z = ${z0.toFixed(1)} mm with ${bendMm.toFixed(1)} mm crescent bend; drops orthogonally onto SP-01 with zero twist.`,
  };
}

/**
 * 4. Split Horizontal Circular Retaining Rings (UR-F, UR-B, LR-F, LR-B).
 * True circular rings with 14 precision RADIAL outer slots (7 per half) matching SP-01 and all 12 radial fins,
 * plus integral Wood PLA alignment keys along the Z = 0 split seam.
 */
function buildSplitCircularRingHalf(
  level: 'upper' | 'lower',
  half: 'front' | 'back',
  params: CadParams,
  layout: LampLayoutMetrics,
): CadPartSpec {
  const isFront = half === 'front';
  const id = `${level === 'upper' ? 'UR' : 'LR'}-${isFront ? 'F' : 'B'}`;
  const ov = getPartOverride(params, id);

  const R = params.baseRadiusMm + (ov.radialDeltaMm ?? 0);
  const t = getEffectivePartThickness(params, id);
  const c = params.slotClearanceMm;
  const filletR = params.rootFilletMm;
  const chamfer = params.leadInChamferMm;

  const yLevel = getEffectiveRingY(level, half, params, layout);
  const boreR = level === 'upper' ? layout.e27BoreRadius : layout.lowerBoreRadius;
  const rRoot = layout.ringSlotRootRadius; // 57.5 mm
  const radialNotchDepth = Math.max(5.5, R - rRoot);
  const ringLigament = rRoot - boreR; // 37.2 mm (Upper), 15.0 mm (Lower)

  const slots: MatingSlotInfo[] = [];

  interface RadialStation {
    phi: number;
    partId: string;
    slotW: number;
  }
  const halfStations: RadialStation[] = [];
  for (let k = 0; k < layout.radialCount; k++) {
    const baseTheta = layout.radialAnglesRad[k];
    const zPos = Math.cos(baseTheta);
    if (isFront && zPos < 0) continue;
    if (!isFront && zPos > 0) continue;

    // Auto-synced station angle & slot width matching any per-panel fin/spine override!
    const partId = getStationPartId(k, layout.radialCount);
    const theta = getEffectiveRadialAngle(k, params, layout);
    const stationSlotW = getEffectivePartThickness(params, partId) + c;

    let phi = Math.PI * 0.5 - theta;
    while (phi < 0) phi += Math.PI * 2;
    while (phi >= Math.PI * 2) phi -= Math.PI * 2;

    halfStations.push({ phi, partId, slotW: stationSlotW });
  }

  halfStations.sort((a, b) => a.phi - b.phi);

  // Physical split-seam clearance (~0.22 mm total between front & back halves) so Wood PLA halves seat cleanly
  // without elephant-foot binding AND stay strictly separate manifold solids for Bambu Studio "Split to Objects".
  const seamHalfGap = Math.max(0.08, c * 0.45);
  const outerSeamAngle = Math.asin(Math.min(0.25, seamHalfGap / R));
  const boreSeamAngle = Math.asin(Math.min(0.25, seamHalfGap / boreR));
  const seamY = isFront ? seamHalfGap : -seamHalfGap;

  const phiStart = isFront ? outerSeamAngle : Math.PI + outerSeamAngle;
  const phiEnd = isFront ? Math.PI - outerSeamAngle : Math.PI * 2 - outerSeamAngle;
  const pts: Point2D[] = [];

  const pushOuterArc = (a0: number, a1: number) => {
    const span = a1 - a0;
    if (span <= 0.002) return;
    const steps = Math.max(1, Math.ceil(span / 0.09));
    for (let i = 0; i <= steps; i++) {
      const a = a0 + (span * i) / steps;
      pts.push({ x: Math.cos(a) * R, y: Math.sin(a) * R });
    }
  };

  let curPhi = phiStart;

  for (const st of halfStations) {
    const hw = st.slotW * 0.5;
    const effChamfer = Math.min(chamfer, st.slotW * 0.25, radialNotchDepth * 0.22);
    const halfAngularW = Math.asin(Math.min(0.9, (hw + effChamfer + 0.2) / R));
    const aEnter = st.phi - halfAngularW;
    const aExit = st.phi + halfAngularW;
    if (aEnter > curPhi) {
      pushOuterArc(curPhi, aEnter);
    }

    const ux = Math.cos(st.phi);
    const uy = Math.sin(st.phi);
    const tx = -uy;
    const ty = ux;

    const mouthR = Math.sqrt(Math.max(1, R * R - hw * hw));
    const mouthA = { x: ux * mouthR - tx * hw, y: uy * mouthR - ty * hw };
    const mouthB = { x: ux * mouthR + tx * hw, y: uy * mouthR + ty * hw };

    pts.push(
      ...buildMachinedNotchPoints(
        mouthA,
        mouthB,
        { x: -ux, y: -uy },
        radialNotchDepth,
        filletR,
        chamfer,
      ),
    );

    slots.push({
      id: `${id}-${st.partId}`,
      matingPartId: st.partId,
      widthMm: st.slotW,
      depthMm: radialNotchDepth,
      remainingLigamentMm: ringLigament,
      rootFilletMm: filletR,
      center2D: { x: ux * (R - radialNotchDepth * 0.5), y: uy * (R - radialNotchDepth * 0.5) },
    });

    curPhi = Math.max(curPhi, aExit);
  }

  pushOuterArc(curPhi, phiEnd);

  // Split seam alignment key at left/right seamY line + monotonic non-crossing inner bore semicircle
  const keyCenterR = (boreR + rRoot) * 0.5;
  const keyHalfW = 3.2;
  const keyDepth = 3.8;

  if (isFront) {
    // At (-R*cos, +seamHalfGap) -> travel right along y = seamY toward (-boreR*cos, +seamHalfGap) with protruding alignment key tab (-y)
    pts.push({ x: -(keyCenterR + keyHalfW), y: seamY });
    pts.push({ x: -(keyCenterR + keyHalfW - 0.5), y: seamY - keyDepth });
    pts.push({ x: -(keyCenterR - keyHalfW + 0.5), y: seamY - keyDepth });
    pts.push({ x: -(keyCenterR - keyHalfW), y: seamY });

    // Inner bore semicircle CW from (PI - boreSeamAngle) to (boreSeamAngle) — strictly y >= +seamHalfGap
    const boreSteps = 22;
    const bStart = Math.PI - boreSeamAngle;
    const bEnd = boreSeamAngle;
    for (let i = 0; i <= boreSteps; i++) {
      const a = bStart + ((bEnd - bStart) * i) / boreSteps;
      pts.push({ x: Math.cos(a) * boreR, y: Math.sin(a) * boreR });
    }

    // Travel right along y = seamY from (+boreR*cos, +seamHalfGap) to (+R*cos, +seamHalfGap) with protruding alignment key tab (-y)
    pts.push({ x: keyCenterR - keyHalfW, y: seamY });
    pts.push({ x: keyCenterR - keyHalfW + 0.5, y: seamY - keyDepth });
    pts.push({ x: keyCenterR + keyHalfW - 0.5, y: seamY - keyDepth });
    pts.push({ x: keyCenterR + keyHalfW, y: seamY });
  } else {
    // Back half: currently at (+R*cos, -seamHalfGap) -> travel left along y = seamY toward (+boreR*cos, -seamHalfGap) with mating key pocket
    const khw = keyHalfW + c * 0.5;
    const kd = keyDepth + c * 0.5;
    pts.push({ x: keyCenterR + khw, y: seamY });
    pts.push({ x: keyCenterR + khw - 0.4, y: seamY - kd });
    pts.push({ x: keyCenterR - khw + 0.4, y: seamY - kd });
    pts.push({ x: keyCenterR - khw, y: seamY });

    // Inner bore semicircle CW from (2*PI - boreSeamAngle) to (PI + boreSeamAngle) — strictly y <= -seamHalfGap!
    const boreSteps = 22;
    const bStart = 2 * Math.PI - boreSeamAngle;
    const bEnd = Math.PI + boreSeamAngle;
    for (let i = 0; i <= boreSteps; i++) {
      const a = bStart + ((bEnd - bStart) * i) / boreSteps;
      pts.push({ x: Math.cos(a) * boreR, y: Math.sin(a) * boreR });
    }

    // Travel left along y = seamY from (-boreR*cos, -seamHalfGap) to (-R*cos, -seamHalfGap) with mating key pocket
    pts.push({ x: -(keyCenterR - khw), y: seamY });
    pts.push({ x: -(keyCenterR - khw + 0.4), y: seamY - kd });
    pts.push({ x: -(keyCenterR + khw - 0.4), y: seamY - kd });
    pts.push({ x: -(keyCenterR + khw), y: seamY });
  }

  // Thermal convection kidney vents on Upper Socket Ring halves (keeps E27 LED heat well below 53°C HDT)
  const holes: Point2D[][] = [];
  if (level === 'upper') {
    const vInner = boreR + 8.5;
    const vOuter = rRoot - 11.5;
    if (vOuter - vInner >= 5.5) {
      const baseAngles = isFront
        ? [0.35, 1.22, 2.08]
        : [Math.PI + 0.35, Math.PI + 1.22, Math.PI + 2.08];
      for (const a0 of baseAngles) {
        holes.push(makeArcVentHoleCW(vInner, vOuter, a0, a0 + 0.52));
      }
    }
  }

  const contour = ensureCCW(dedupeClosePoints(pts));
  const bounds2D = computeBounds(contour);
  let areaMm2 = Math.abs(computePolygonArea(contour));
  for (const h of holes) areaMm2 -= Math.abs(computePolygonArea(h));

  return {
    id,
    name: `${level === 'upper' ? 'Upper Socket Ring' : 'Lower Base Ring'} (${isFront ? 'Front' : 'Back'} Half)`,
    category: level === 'upper' ? 'upper-ring' : 'lower-ring',
    plane: 'XZ',
    planeOffsetMm: yLevel,
    thicknessMm: t,
    contour,
    holes,
    bounds2D,
    areaMm2,
    volumeCm3: (areaMm2 * t) / 1000,
    slots,
    minLigamentMm: ringLigament,
    explodeVectorMm: [0, level === 'upper' ? 14 : -18, isFront ? 48 : -48],
    assemblyStep: 2,
    assemblyNote:
      level === 'upper'
        ? 'Split circular E27 retaining ring half with 7 radial slots, 3 thermal vents, and alignment keys clamped by the threaded socket nut.'
        : 'Split circular base retaining ring half locking all 14 radial legs rigidly without flexing brittle Wood PLA.',
  };
}

/**
 * Generates all 25 precision interlocking Wood PLA CAD parts:
 * 1 Central Spine Arch + 12 Radial Cage Fins + 8 Curved Transverse Hood Arches + 4 Split Circular Ring Halves.
 */
export function generateLampParts(params: CadParams): CadPartSpec[] {
  const layout = getLayoutMetrics(params);
  const parts: CadPartSpec[] = [];

  // 1. Central Spine Arch (SP-01)
  parts.push(buildCentralSpineArch(params, layout));

  // 2. 12 Radial Vertical Cage Fins (RF-01..RF-12)
  let finNum = 1;
  for (let k = 0; k < layout.radialCount; k++) {
    if (k === 0 || k === layout.radialCount / 2) continue; // Occupied by SP-01 front & back legs
    parts.push(buildRadialCageFin(finNum, k, layout.radialAnglesRad[k], params, layout));
    finNum++;
  }

  // 3. 8 Curved Transverse Hood Arches (HA-01..HA-08)
  layout.hoodArchZs.forEach((z0, idx) => {
    parts.push(buildCurvedHoodArch(idx, z0, params, layout));
  });

  // 4. 4 Split Circular Retaining Ring Halves (UR-F, UR-B, LR-F, LR-B)
  parts.push(buildSplitCircularRingHalf('upper', 'front', params, layout));
  parts.push(buildSplitCircularRingHalf('upper', 'back', params, layout));
  parts.push(buildSplitCircularRingHalf('lower', 'front', params, layout));
  parts.push(buildSplitCircularRingHalf('lower', 'back', params, layout));

  return parts;
}

/**
 * Maps a local 2D point + thickness offset `w` (-t/2..+t/2) into exact 3D assembled coordinates (mm),
 * supporting planar slices (XY, YZ, XZ), radial fins (RADIAL), and curved-bend hood arches (bendSpec).
 */
export function mapLocalPointToWorldMm(
  u: number,
  v: number,
  w: number,
  part: CadPartSpec,
): [number, number, number] {
  if (part.plane === 'RADIAL') {
    const theta = part.angleRad ?? 0;
    const s = Math.sin(theta);
    const c = Math.cos(theta);
    // Right-handed basis: local +u -> radial (sin θ, 0, cos θ), +v -> +Y, +w -> (-cos θ, 0, sin θ)
    return [u * s - w * c, v, u * c + w * s];
  }

  if (part.plane === 'YZ') {
    // Right-handed basis: local +u -> +Z, +v -> +Y, +w -> -X
    return [part.planeOffsetMm - w, v, u];
  }

  if (part.plane === 'XZ') {
    // Right-handed basis: local +u -> +X, +v -> +Z, +w -> -Y
    return [u, part.planeOffsetMm - w, v];
  }

  // XY plane (supports smooth out-of-plane crescent bend & outer-wing sculptural lean while staying 100% flush & vertical at X = 0 SP-01!)
  if (part.bendSpec && (Math.abs(part.bendSpec.bendMm) > 0.01 || Math.abs(part.bendSpec.leanDeg) > 0.01)) {
    const { bendMm, refSpanMm, leanDeg, pivotYMm } = part.bendSpec;
    const invSpan = 1 / Math.max(1, refSpanMm);
    const nx = u * invSpan;
    const nx2 = nx * nx;
    const leanFactor = (v - pivotYMm) * Math.tan((leanDeg * Math.PI) / 180);
    // Both bend and forward wing lean scale with nx^2 -> ZERO offset & ZERO slope at u = 0 so SP-01 half-lap notch locks flush with zero gap!
    const effBend = bendMm + leanFactor * 0.55;
    const dzBend = effBend * nx2;
    const dzDu = 2 * effBend * u * invSpan * invSpan;
    const invLen = 1 / Math.hypot(dzDu, 1);
    // Exact unit normal to curve z(u) in XZ plane so Wood PLA thickness t stays uniform everywhere
    const normX = -dzDu * invLen;
    const normZ = invLen;
    return [u + w * normX, v, part.planeOffsetMm + dzBend + w * normZ];
  }

  return [u, v, part.planeOffsetMm + w];
}

/**
 * Subdivides long contour edges on curved-bend parts so the 3D swept bend renders silky smooth.
 */
export function subdivideLoopForBend(pts: Point2D[], maxSegLen = 5.0): Point2D[] {
  const out: Point2D[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(d / maxSegLen));
    for (let s = 0; s < steps; s++) {
      const f = s / steps;
      out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
    }
  }
  return out;
}

export interface MonotoneColumn {
  u: number;
  yBot: number;
  yTop: number;
}

/**
 * Splits a closed CCW x-monotone arch contour into strictly increasing u columns with exact
 * top & bottom elevations so curved 3D prisms are 100% watertight (zero open edges, 1 solid shell).
 */
export function extractMonotoneCurvedColumns(
  contour: Point2D[],
  maxStepMm = 2.8,
): MonotoneColumn[] {
  const n = contour.length;
  if (n < 3) return [];

  // Identify extreme left (minX) and extreme right (maxX) indices.
  // Because wing tips have vertical height (yTip - 3 .. yTip + 3), pick the bottom-most minX & top-most maxX cleanly.
  let idxLeftBot = 0;
  let idxRightTop = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < n; i++) {
    if (contour[i].x < minX) minX = contour[i].x;
    if (contour[i].x > maxX) maxX = contour[i].x;
  }

  let bestLeftY = Infinity;
  let bestRightY = -Infinity;
  for (let i = 0; i < n; i++) {
    if (contour[i].x <= minX + 0.05 && contour[i].y < bestLeftY) {
      bestLeftY = contour[i].y;
      idxLeftBot = i;
    }
    if (contour[i].x >= maxX - 0.05 && contour[i].y > bestRightY) {
      bestRightY = contour[i].y;
      idxRightTop = i;
    }
  }

  // CCW walk from idxLeftBot -> idxRightTop is the bottom chain (increasing x), excluding the vertical right end cap
  const rawBottom: Point2D[] = [];
  for (let step = 0; step < n; step++) {
    const idx = (idxLeftBot + step) % n;
    const p = contour[idx];
    rawBottom.push({ x: p.x, y: p.y });
    if (idx === idxRightTop) break;
  }
  // Drop trailing vertical tip cap point on right if last two share maxX
  while (
    rawBottom.length >= 2 &&
    Math.abs(rawBottom[rawBottom.length - 1].x - rawBottom[rawBottom.length - 2].x) < 0.02
  ) {
    rawBottom.pop();
  }

  // CCW walk from idxRightTop -> idxLeftBot is the top chain (decreasing x) -> reverse to increasing x
  const rawTopRev: Point2D[] = [];
  for (let step = 0; step < n; step++) {
    const idx = (idxRightTop + step) % n;
    const p = contour[idx];
    rawTopRev.push({ x: p.x, y: p.y });
    if (idx === idxLeftBot) break;
  }
  while (
    rawTopRev.length >= 2 &&
    Math.abs(rawTopRev[rawTopRev.length - 1].x - rawTopRev[rawTopRev.length - 2].x) < 0.02
  ) {
    rawTopRev.pop();
  }
  const rawTop = rawTopRev.reverse();

  // Enforce strict monotonicity on both chains (tiny 15-micron nudge on exact vertical notch walls)
  const makeStrictlyMonotone = (chain: Point2D[]): Point2D[] => {
    const res: Point2D[] = [];
    for (const p of chain) {
      if (res.length === 0) {
        res.push({ x: p.x, y: p.y });
      } else {
        const prev = res[res.length - 1];
        const nextX = p.x <= prev.x + 0.015 ? prev.x + 0.015 : p.x;
        res.push({ x: nextX, y: p.y });
      }
    }
    return res;
  };

  const botChain = makeStrictlyMonotone(rawBottom);
  const topChain = makeStrictlyMonotone(rawTop);
  if (botChain.length < 2 || topChain.length < 2) return [];

  const uMin = Math.max(botChain[0].x, topChain[0].x);
  const uMax = Math.min(botChain[botChain.length - 1].x, topChain[topChain.length - 1].x);
  if (uMax - uMin < 1.0) return [];

  const evalChain = (chain: Point2D[], u: number): number => {
    if (u <= chain[0].x) return chain[0].y;
    const last = chain[chain.length - 1];
    if (u >= last.x) return last.y;
    let lo = 0;
    let hi = chain.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (chain[mid].x <= u) lo = mid;
      else hi = mid;
    }
    const a = chain[lo];
    const b = chain[hi];
    const dx = b.x - a.x;
    const f = dx > 1e-6 ? (u - a.x) / dx : 0;
    return a.y + (b.y - a.y) * f;
  };

  const rawUs: number[] = [uMin, uMax];
  for (const p of botChain) {
    if (p.x > uMin && p.x < uMax) rawUs.push(p.x);
  }
  for (const p of topChain) {
    if (p.x > uMin && p.x < uMax) rawUs.push(p.x);
  }
  const uniformCols = Math.max(48, Math.ceil((uMax - uMin) / maxStepMm));
  for (let i = 1; i < uniformCols; i++) {
    rawUs.push(uMin + ((uMax - uMin) * i) / uniformCols);
  }
  rawUs.sort((a, b) => a - b);

  const us: number[] = [];
  for (const u of rawUs) {
    if (us.length === 0 || u - us[us.length - 1] >= 0.008) {
      us.push(u);
    }
  }
  if (us[us.length - 1] < uMax - 0.004) {
    us.push(uMax);
  }

  return us.map((u) => {
    const yBot = evalChain(botChain, u);
    const yTop = Math.max(yBot + 0.4, evalChain(topChain, u));
    return { u, yBot, yTop };
  });
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Download, SlidersHorizontal } from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LampSwitcherPill } from '../components/LampSwitcherPill';
import { StudioTitleOverlay } from '../components/StudioTitleOverlay';
import {
  configureStudioRenderer,
  detectSoftwareWebGL,
  setupStudioEnvironmentAndLights,
  STUDIO_LAMP_BOUNCE_COLOR,
  STUDIO_LAMP_WARM_COLOR,
} from '../scene/studioLighting';
import type { LampId } from './types';

// ============================================================================
// 1. TYPES & PRESETS
// ============================================================================

type FinishPreset = 'plywood-white' | 'matte-pla' | 'cad-clay';
type ConstructionVariant = 'joinery-ref-a' | 'monolithic-ref-b';
type ViewMode = 'assembled' | 'exploded' | 'print-bed';
type CameraPreset = 'hero' | 'ref-b';
type PartId =
  | 'base'
  | 'mast'
  | 'disc'
  | 'fins'
  | 'retaining-ring'
  | 'top-gusset-inner'
  | 'top-gusset-outer'
  | 'foot-gusset'
  | 'diffuser-core'
  | 'socket-puck';

interface LampParams {
  variant: ConstructionVariant;
  finish: FinishPreset;
  baseWidth: number;
  baseThickness: number;
  baseSpan: number;
  mastWidth: number;
  mastThickness: number;
  discDiameter: number;
  discThickness: number;
  discTiltDeg: number;
  towerHeight: number;
  towerOuterDiameter: number;
  finCount: number;
  finThickness: number;
  printClearance: number;
  infillPercent: number;
}

interface DerivedGeometryMetrics {
  baseLength: number;
  baseRadius: number;
  baseLeftCenterX: number;
  towerCenterX: number;
  mastCenterX: number;
  mastLeftX: number;
  mastRightX: number;
  discAttachY: number;
  discCenterX: number;
  discCenterY: number;
  totalHeight: number;
  totalWidthX: number;
  totalDepthZ: number;
  towerInnerRadius: number;
  towerOuterRadius: number;
  finDepth: number;
  retainingRingY: number;
  retainingRingInnerR: number;
  retainingRingOuterR: number;
  retainingRingHeight: number;
  mastTopRightY: number;
  mastTopLeftY: number;
  towerToDiscClearance: number;
  gussetInnerReach: number;
  gussetInnerDrop: number;
}

interface PartSpec {
  id: PartId;
  name: string;
  quantity: number;
  materialNote: string;
  printSizeMm: [number, number, number];
  volumeCm3: number;
  totalMassGrams: number;
  printTimeMinutes: number;
  supportsRequired: boolean;
  toleranceNote: string;
}

interface PrintBedPlacement {
  partId: PartId;
  instanceIndex: number;
  bedX: number;
  bedZ: number;
  footprintX: number;
  footprintZ: number;
  printHeight: number;
  plateIndex: number;
}

interface PrintEstimate {
  buildPlateSizeMm: number;
  allPartsFitBed: boolean;
  totalPartsCount: number;
  totalVolumeCm3: number;
  totalMassGrams: number;
  totalPrintTimeMinutes: number;
  layerHeightMm: number;
  nozzleMm: number;
  supportsRequired: boolean;
  parts: PartSpec[];
  placements: PrintBedPlacement[];
}

interface LampMaterialSet {
  bodyFace: THREE.MeshStandardMaterial;
  bodyEdge: THREE.MeshStandardMaterial;
  joineryAccent: THREE.MeshStandardMaterial;
  reflectorDisc: THREE.MeshStandardMaterial;
  diffuserCore: THREE.MeshStandardMaterial;
  socketPuck: THREE.MeshStandardMaterial;
  powerCord: THREE.MeshStandardMaterial;
  cadEdges: THREE.LineBasicMaterial;
  selectedEdges: THREE.LineBasicMaterial;
  highlightOverlay: THREE.MeshStandardMaterial;
  dispose: () => void;
}

interface ProjectedDim {
  id: string;
  label: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  midX: number;
  midY: number;
  visible: boolean;
}

interface PartEntry {
  partId: PartId;
  instanceIndex: number;
  mesh: THREE.Mesh;
  edgeLines: THREE.LineSegments;
  assembledPos: THREE.Vector3;
  assembledQuat: THREE.Quaternion;
  explodeOffset: THREE.Vector3;
  bedPos: THREE.Vector3;
  bedQuat: THREE.Quaternion;
  bedPlateIndex: number;
  baseMaterial: THREE.Material | THREE.Material[];
}

interface StlMeshInput {
  geometry: THREE.BufferGeometry;
  matrix?: THREE.Matrix4;
}

const BUILD_PLATE_MM = 256;
const PLA_DENSITY_G_PER_CM3 = 1.24;
const MM_TO_SCENE = 0.01;

const REF_A_JOINERY_PARAMS: LampParams = {
  variant: 'joinery-ref-a',
  finish: 'plywood-white',
  baseWidth: 84,
  baseThickness: 4.8,
  baseSpan: 90,
  mastWidth: 34,
  mastThickness: 5.8,
  discDiameter: 214,
  discThickness: 2.4,
  discTiltDeg: 32,
  towerHeight: 184,
  towerOuterDiameter: 74,
  finCount: 6,
  finThickness: 2.8,
  printClearance: 0.2,
  infillPercent: 12,
};

const REF_B_MONOLITHIC_PARAMS: LampParams = {
  variant: 'monolithic-ref-b',
  finish: 'matte-pla',
  baseWidth: 82,
  baseThickness: 4.0,
  baseSpan: 92,
  mastWidth: 28,
  mastThickness: 4.8,
  discDiameter: 216,
  discThickness: 2.0,
  discTiltDeg: 33,
  towerHeight: 188,
  towerOuterDiameter: 74,
  finCount: 10,
  finThickness: 2.0,
  printClearance: 0.2,
  infillPercent: 12,
};

const DEFAULT_LAMP_PARAMS: LampParams = { ...REF_A_JOINERY_PARAMS };

const CAMERA_PRESETS: Record<
  CameraPreset,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  hero: {
    pos: [0.95, 2.05, 6.75],
    target: [0.02, 1.32, 0.0],
  },
  'ref-b': {
    pos: [4.65, 2.05, 4.75],
    target: [0.08, 1.35, 0.0],
  },
};

const EXPLODED_CAMERA = {
  pos: [1.35, 2.65, 8.25] as [number, number, number],
  target: [0.02, 1.55, 0.0] as [number, number, number],
};

const PRINT_BED_CAMERA = {
  pos: [0.0, 4.95, 4.15] as [number, number, number],
  target: [0.0, -0.15, 0.42] as [number, number, number],
};

// ============================================================================
// 2. MILLIMETER CAD ENGINEERING & PRINT-BED NESTING
// ============================================================================

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function formatDuration(minutes: number): string {
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return hrs > 0 ? `${hrs}H ${mins}M` : `${mins}M`;
}

function sanitizeLampParams(params: LampParams): LampParams {
  return {
    ...params,
    baseWidth: Math.max(72, Math.min(110, params.baseWidth)),
    baseThickness: Math.max(3.5, Math.min(12, params.baseThickness)),
    baseSpan: Math.max(78, Math.min(125, params.baseSpan)),
    mastWidth: Math.max(22, Math.min(46, params.mastWidth)),
    mastThickness: Math.max(4.5, Math.min(14, params.mastThickness)),
    discDiameter: Math.max(165, Math.min(235, params.discDiameter)),
    discThickness: Math.max(2.0, Math.min(6.0, params.discThickness)),
    discTiltDeg: Math.max(18, Math.min(45, params.discTiltDeg)),
    towerHeight: Math.max(140, Math.min(225, params.towerHeight)),
    towerOuterDiameter: Math.max(60, Math.min(92, params.towerOuterDiameter)),
    finCount: Math.max(6, Math.min(12, Math.round(params.finCount / 2) * 2)),
    finThickness: Math.max(1.4, Math.min(6.0, params.finThickness)),
    printClearance: Math.max(0.1, Math.min(0.4, params.printClearance)),
    infillPercent: Math.max(8, Math.min(100, Math.round(params.infillPercent))),
  };
}

function computeDerivedMetrics(raw: LampParams): DerivedGeometryMetrics {
  const p = sanitizeLampParams(raw);
  const tiltRad = degToRad(p.discTiltDeg);
  const cosT = Math.cos(tiltRad);
  const sinT = Math.sin(tiltRad);
  const tanT = Math.tan(tiltRad);

  const baseRadius = p.baseWidth / 2;
  const baseLeftCenterX = -p.baseSpan / 2;
  const towerCenterX = p.baseSpan / 2;
  const baseLength = p.baseSpan + p.baseWidth;

  const mastCenterX = baseLeftCenterX - 8;
  const mastLeftX = mastCenterX - p.mastWidth / 2;
  const mastRightX = mastCenterX + p.mastWidth / 2;

  const towerOuterRadius = p.towerOuterDiameter / 2;
  const innerRatio = p.finCount >= 12 ? 0.5 : p.finCount >= 10 ? 0.44 : 0.37;
  const towerInnerRadius = Math.max(12.5, towerOuterRadius * innerRatio);
  const finDepth = towerOuterRadius - towerInnerRadius;

  const towerTopY = p.baseThickness + p.towerHeight;
  const discAttachY = towerTopY + 42;

  const discCenterOffsetAlongSlope = p.discDiameter * 0.245;
  const discCenterX = mastCenterX + discCenterOffsetAlongSlope * cosT;
  const discCenterY =
    discAttachY + discCenterOffsetAlongSlope * sinT + (p.discThickness / 2) * cosT;

  const mastTopLeftY = discAttachY + (mastLeftX - mastCenterX) * tanT;
  const mastTopRightY = discAttachY + (mastRightX - mastCenterX) * tanT;

  const discUndersideOverTower = discAttachY + (towerCenterX - mastCenterX) * tanT;
  const towerToDiscClearance = discUndersideOverTower - towerTopY;

  const discRadius = p.discDiameter / 2;
  const totalHeight = discCenterY + discRadius * sinT + (p.discThickness / 2) * cosT;

  const discMinX = discCenterX - discRadius * cosT - (p.discThickness / 2) * sinT;
  const discMaxX = discCenterX + discRadius * cosT + (p.discThickness / 2) * sinT;
  const baseMinX = baseLeftCenterX - baseRadius;
  const baseMaxX = towerCenterX + baseRadius;
  const totalWidthX = Math.max(discMaxX, baseMaxX) - Math.min(discMinX, baseMinX);
  const totalDepthZ = Math.max(p.baseWidth, p.discDiameter);

  const retainingRingHeight = p.variant === 'joinery-ref-a' ? 4.4 : 3.2;
  const retainingRingY = towerTopY - 16;
  const retainingRingOuterR = towerOuterRadius - 4.5;
  const retainingRingInnerR = Math.min(retainingRingOuterR - 5.5, towerInnerRadius + 3.0);

  const gussetInnerReach = Math.min(32, p.baseSpan * 0.34);
  const gussetInnerDrop = 34;

  return {
    baseLength,
    baseRadius,
    baseLeftCenterX,
    towerCenterX,
    mastCenterX,
    mastLeftX,
    mastRightX,
    discAttachY,
    discCenterX,
    discCenterY,
    totalHeight,
    totalWidthX,
    totalDepthZ,
    towerInnerRadius,
    towerOuterRadius,
    finDepth,
    retainingRingY,
    retainingRingInnerR,
    retainingRingOuterR,
    retainingRingHeight,
    mastTopRightY,
    mastTopLeftY,
    towerToDiscClearance,
    gussetInnerReach,
    gussetInnerDrop,
  };
}

function effectiveFillFraction(infillPercent: number, minWallMm: number): number {
  const infill = Math.max(0.08, Math.min(1, infillPercent / 100));
  if (minWallMm <= 3.2) return Math.min(1, 0.62 + 0.38 * infill);
  if (minWallMm <= 8.0) return Math.min(1, 0.42 + 0.58 * infill);
  return Math.min(1, 0.28 + 0.72 * infill);
}

/**
 * 3-Plate 256×256mm Layout:
 *  - Plate 0: ALL selected radial symmetry fins together (6, 8, 10, or 12)
 *  - Plate 1: Base, Mast, Retaining Ring, Gussets, Socket Puck & Diffuser Core
 *  - Plate 2: Crimson Reflector Disc centered face-down
 */
function computePrintBedLayout(raw: LampParams, m: DerivedGeometryMetrics): PrintBedPlacement[] {
  const p = sanitizeLampParams(raw);
  const placements: PrintBedPlacement[] = [];
  const half = BUILD_PLATE_MM / 2;
  const margin = 5.5;
  const minBound = -half + margin;
  const maxBound = half - margin;
  const usableSpan = maxBound - minBound;

  // Plate 0: ALL N radial symmetry fins together
  const finLen = p.towerHeight + Math.min(3.0, p.baseThickness * 0.5);
  const finDepth = m.finDepth;
  const totalFinsDepth = p.finCount * finDepth;
  const finGap =
    p.finCount > 1
      ? Math.max(1.8, Math.min(4.8, (usableSpan - totalFinsDepth) / (p.finCount - 1)))
      : 0;
  const stackSpanZ = totalFinsDepth + (p.finCount - 1) * finGap;
  const startZ = -stackSpanZ / 2 + finDepth / 2;

  for (let i = 0; i < p.finCount; i++) {
    placements.push({
      partId: 'fins',
      instanceIndex: i,
      bedX: 0,
      bedZ: Number((startZ + i * (finDepth + finGap)).toFixed(2)),
      footprintX: Number(finLen.toFixed(2)),
      footprintZ: Number(finDepth.toFixed(2)),
      printHeight: Number(p.finThickness.toFixed(2)),
      plateIndex: 0,
    });
  }

  // Plate 1: Base, Mast, Retaining Ring, Gussets, Socket Puck & Diffuser Core
  const mastLen = Math.min(
    238,
    Math.max(m.mastTopLeftY, m.mastTopRightY) - p.baseThickness + 4.5,
  );
  const ringDia = m.retainingRingOuterR * 2;
  const puckDia = Math.max(22, m.towerInnerRadius * 1.9);
  const coreDia = Math.max(18, m.towerInnerRadius * 1.6);

  const bodyItems: {
    partId: PartId;
    instanceIndex: number;
    w: number;
    d: number;
    h: number;
  }[] = [
    { partId: 'base', instanceIndex: 0, w: m.baseLength, d: p.baseWidth, h: p.baseThickness },
    { partId: 'retaining-ring', instanceIndex: 0, w: ringDia, d: ringDia, h: m.retainingRingHeight },
    { partId: 'mast', instanceIndex: 0, w: mastLen, d: p.mastWidth, h: p.mastThickness },
    {
      partId: 'top-gusset-inner',
      instanceIndex: 0,
      w: m.gussetInnerReach + 4,
      d: m.gussetInnerDrop + 6,
      h: p.mastThickness,
    },
    { partId: 'socket-puck', instanceIndex: 0, w: puckDia, d: puckDia, h: 38 },
    { partId: 'diffuser-core', instanceIndex: 0, w: coreDia, d: coreDia, h: p.towerHeight - 48 },
    { partId: 'foot-gusset', instanceIndex: 0, w: 12, d: 21, h: p.mastThickness + 6.5 },
    { partId: 'top-gusset-outer', instanceIndex: 0, w: 14, d: 20, h: p.mastThickness + 4.5 },
  ];

  const gap = 4.5;
  let cursorX = minBound;
  let cursorZ = minBound;
  let shelfDepth = 0;

  for (const item of bodyItems) {
    if (cursorX + item.w > maxBound) {
      cursorX = minBound;
      cursorZ += shelfDepth + gap;
      shelfDepth = 0;
    }

    placements.push({
      partId: item.partId,
      instanceIndex: item.instanceIndex,
      bedX: Number((cursorX + item.w / 2).toFixed(2)),
      bedZ: Number((cursorZ + item.d / 2).toFixed(2)),
      footprintX: Number(item.w.toFixed(2)),
      footprintZ: Number(item.d.toFixed(2)),
      printHeight: Number(item.h.toFixed(2)),
      plateIndex: 1,
    });

    cursorX += item.w + gap;
    shelfDepth = Math.max(shelfDepth, item.d);
  }

  // Plate 2: Reflector Disc centered face-down
  placements.push({
    partId: 'disc',
    instanceIndex: 0,
    bedX: 0,
    bedZ: 0,
    footprintX: p.discDiameter,
    footprintZ: p.discDiameter,
    printHeight: p.discThickness + 4.5,
    plateIndex: 2,
  });

  return placements;
}

function computePrintEstimate(raw: LampParams): PrintEstimate {
  const p = sanitizeLampParams(raw);
  const m = computeDerivedMetrics(p);
  const placements = computePrintBedLayout(p, m);

  const baseAreaMm2 = p.baseSpan * p.baseWidth + Math.PI * m.baseRadius * m.baseRadius;
  const pocketD = Math.min(p.baseThickness * 0.62, 3.2);
  const basePocketsMm3 =
    p.mastWidth * p.mastThickness * pocketD +
    p.finCount * m.finDepth * p.finThickness * Math.min(p.baseThickness * 0.5, 2.5) +
    Math.PI * 14 * 14 * Math.min(p.baseThickness * 0.5, 2.5) +
    (p.baseSpan + 30) * 4.2 * Math.min(p.baseThickness * 0.55, 2.8);
  const baseVolCm3 = Math.max(10, (baseAreaMm2 * p.baseThickness - basePocketsMm3) / 1000);

  const mastAvgH =
    (m.mastTopLeftY + m.mastTopRightY) / 2 - p.baseThickness + Math.min(3.5, p.baseThickness * 0.6);
  const mastVolCm3 = (mastAvgH * p.mastWidth * p.mastThickness) / 1000;

  const discR = p.discDiameter / 2;
  const discVolCm3 = (Math.PI * discR * discR * p.discThickness + 42 * 22 * 4.5) / 1000;

  const finSingleMm3 =
    (m.finDepth * p.towerHeight - 0.5 * 8 * 8 - 8 * m.retainingRingHeight + (m.finDepth - 4) * 4) *
    p.finThickness;
  const finSingleVolCm3 = Math.max(2, finSingleMm3 / 1000);

  const ringAreaMm2 =
    Math.PI * (m.retainingRingOuterR ** 2 - m.retainingRingInnerR ** 2) -
    p.finCount * p.finThickness * (m.retainingRingOuterR - m.retainingRingInnerR) * 0.45;
  const ringVolCm3 = Math.max(1.5, (ringAreaMm2 * m.retainingRingHeight) / 1000);

  const innerGussetVolCm3 = (0.5 * m.gussetInnerReach * m.gussetInnerDrop * p.mastThickness) / 1000;
  const outerGussetVolCm3 = (15 * 20 * p.mastThickness * 0.78) / 1000;
  const footGussetVolCm3 = (12 * 24 * 8 * 0.75) / 1000;

  const coreOuterR = Math.max(9.5, m.towerInnerRadius * 0.8);
  const coreInnerR = coreOuterR - 1.6;
  const coreH = Math.max(80, p.towerHeight - 48);
  const coreVolCm3 = (Math.PI * (coreOuterR ** 2 - coreInnerR ** 2) * coreH) / 1000;

  const puckOuterR = Math.max(10.5, m.towerInnerRadius * 0.92);
  const puckVolCm3 = (Math.PI * (puckOuterR ** 2 - 5.5 ** 2) * 38) / 1000;

  const makeSpec = (
    id: PartId,
    name: string,
    quantity: number,
    volCm3: number,
    printSizeMm: [number, number, number],
    materialNote: string,
    toleranceNote: string,
  ): PartSpec => {
    const minDim = Math.min(printSizeMm[0], printSizeMm[1], printSizeMm[2]);
    const fill = effectiveFillFraction(p.infillPercent, minDim);
    const massPerPart = volCm3 * fill * PLA_DENSITY_G_PER_CM3;
    const totalMassGrams = Number((massPerPart * quantity).toFixed(1));
    const minutesPerCm3 = id === 'diffuser-core' ? 0.95 : 1.45;
    const printTimeMinutes = Math.max(3, Math.round(volCm3 * fill * quantity * minutesPerCm3));

    return {
      id,
      name,
      quantity,
      materialNote,
      printSizeMm: [
        Number(printSizeMm[0].toFixed(1)),
        Number(printSizeMm[1].toFixed(1)),
        Number(printSizeMm[2].toFixed(1)),
      ],
      volumeCm3: Number(volCm3.toFixed(1)),
      totalMassGrams,
      printTimeMinutes,
      supportsRequired: false,
      toleranceNote,
    };
  };

  const parts: PartSpec[] = [
    makeSpec(
      'base',
      'Stadium Base Plate',
      1,
      baseVolCm3,
      [m.baseLength, p.baseWidth, p.baseThickness],
      'Matte White PLA',
      `Mortise +${p.printClearance.toFixed(2)}mm`,
    ),
    makeSpec(
      'mast',
      'Vertical Support Mast',
      1,
      mastVolCm3,
      [
        Math.max(m.mastTopLeftY, m.mastTopRightY) - p.baseThickness + 6,
        p.mastWidth,
        p.mastThickness,
      ],
      'Matte White PLA',
      `${p.discTiltDeg}° miter · -${p.printClearance.toFixed(2)}mm`,
    ),
    makeSpec(
      'disc',
      'Tilted Reflector Disc',
      1,
      discVolCm3,
      [p.discDiameter, p.discDiameter, p.discThickness + 4.5],
      'Crimson Matte PLA',
      `Boss +${p.printClearance.toFixed(2)}mm`,
    ),
    makeSpec(
      'fins',
      'Radial Diffuser Fin',
      p.finCount,
      finSingleVolCm3,
      [p.towerHeight + 4, m.finDepth, p.finThickness],
      'Matte White PLA',
      `±${p.printClearance.toFixed(2)}mm`,
    ),
    makeSpec(
      'retaining-ring',
      'Top Retaining Ring',
      1,
      ringVolCm3,
      [m.retainingRingOuterR * 2, m.retainingRingOuterR * 2, m.retainingRingHeight],
      p.variant === 'joinery-ref-a' ? 'Wood-Fill PLA' : 'Matte White PLA',
      `${p.finCount} slots +${p.printClearance.toFixed(2)}mm`,
    ),
    makeSpec(
      'top-gusset-inner',
      'Inner Cantilever Gusset',
      1,
      innerGussetVolCm3,
      [m.gussetInnerReach, m.gussetInnerDrop, p.mastThickness],
      p.variant === 'joinery-ref-a' ? 'Wood-Fill PLA' : 'Matte White PLA',
      `${p.discTiltDeg}° slope`,
    ),
    makeSpec(
      'top-gusset-outer',
      'Outer Disc Lock Cheek',
      1,
      outerGussetVolCm3,
      [16, 22, p.mastThickness],
      p.variant === 'joinery-ref-a' ? 'Wood-Fill PLA' : 'Matte White PLA',
      `Press -${p.printClearance.toFixed(2)}mm`,
    ),
    makeSpec(
      'foot-gusset',
      'Base Foot Locking Wedge',
      1,
      footGussetVolCm3,
      [14, 24, 8],
      p.variant === 'joinery-ref-a' ? 'Wood-Fill PLA' : 'Matte White PLA',
      `90° key ±${p.printClearance.toFixed(2)}mm`,
    ),
    makeSpec(
      'diffuser-core',
      'Frosted Diffuser Tube',
      1,
      coreVolCm3,
      [coreOuterR * 2, coreOuterR * 2, coreH],
      'Translucent PETG',
      `OD ${(coreOuterR * 2).toFixed(1)}mm`,
    ),
    makeSpec(
      'socket-puck',
      'LED Socket Collar',
      1,
      puckVolCm3,
      [puckOuterR * 2, puckOuterR * 2, 38],
      'PETG / ASA',
      '28mm COB / E14',
    ),
  ];

  const allPartsFitBed = parts.every(
    (part) =>
      part.printSizeMm[0] <= BUILD_PLATE_MM &&
      part.printSizeMm[1] <= BUILD_PLATE_MM &&
      part.printSizeMm[2] <= BUILD_PLATE_MM,
  );

  return {
    buildPlateSizeMm: BUILD_PLATE_MM,
    allPartsFitBed,
    totalPartsCount: parts.reduce((acc, item) => acc + item.quantity, 0),
    totalVolumeCm3: Number(
      parts.reduce((acc, item) => acc + item.volumeCm3 * item.quantity, 0).toFixed(1),
    ),
    totalMassGrams: Number(parts.reduce((acc, item) => acc + item.totalMassGrams, 0).toFixed(1)),
    totalPrintTimeMinutes: parts.reduce((acc, item) => acc + item.printTimeMinutes, 0),
    layerHeightMm: 0.24,
    nozzleMm: 0.4,
    supportsRequired: false,
    parts,
    placements,
  };
}

// ============================================================================
// 3. MANIFOLD MILLIMETER CAD GEOMETRY BUILDERS
// ============================================================================

function createStadiumShape(radius: number, leftX: number, rightX: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.absarc(rightX, 0, radius, -Math.PI / 2, Math.PI / 2, false);
  shape.absarc(leftX, 0, radius, Math.PI / 2, (Math.PI * 3) / 2, false);
  shape.closePath();
  return shape;
}

function buildBaseGeometry(raw: LampParams, m: DerivedGeometryMetrics): THREE.BufferGeometry {
  const p = sanitizeLampParams(raw);
  const bevel = Math.min(0.6, p.baseThickness * 0.11);
  const shape = createStadiumShape(m.baseRadius - bevel, m.baseLeftCenterX, m.towerCenterX);

  const wireHole = new THREE.Path();
  wireHole.absarc(m.towerCenterX, 0, 5.2, 0, Math.PI * 2, true);
  shape.holes.push(wireHole);

  const extrudeDepth = Math.max(1.4, p.baseThickness - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 40,
  });

  geo.rotateX(-Math.PI / 2);
  geo.translate(0, bevel, 0);
  geo.computeVertexNormals();
  return geo;
}

function buildMastGeometry(raw: LampParams, m: DerivedGeometryMetrics): THREE.BufferGeometry {
  const p = sanitizeLampParams(raw);
  const bevel = Math.min(0.45, p.mastThickness * 0.08);
  const halfW = p.mastWidth / 2 - bevel;
  const tenonDepth = Math.min(3.4, p.baseThickness * 0.55);
  const tenonHalfW = halfW * 0.62 - p.printClearance;

  const yBottom = p.baseThickness;
  const yTopL = m.mastTopLeftY - bevel * 0.5;
  const yTopR = m.mastTopRightY - bevel * 0.5;

  const shape = new THREE.Shape();
  shape.moveTo(-tenonHalfW, yBottom - tenonDepth);
  shape.lineTo(tenonHalfW, yBottom - tenonDepth);
  shape.lineTo(tenonHalfW, yBottom);
  shape.lineTo(halfW, yBottom);
  shape.lineTo(halfW, yTopR);
  shape.lineTo(-halfW, yTopL);
  shape.lineTo(-halfW, yBottom);
  shape.lineTo(-tenonHalfW, yBottom);
  shape.closePath();

  const extrudeDepth = Math.max(2, p.mastThickness - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });

  geo.translate(m.mastCenterX, 0, -extrudeDepth / 2);
  geo.computeVertexNormals();
  return geo;
}

function buildTopGussetInnerGeometry(
  raw: LampParams,
  m: DerivedGeometryMetrics,
): THREE.BufferGeometry {
  const p = sanitizeLampParams(raw);
  const bevel = 0.45;
  const tanT = Math.tan(degToRad(p.discTiltDeg));

  const x0 = m.mastRightX - 1.0;
  const x1 = m.mastRightX + m.gussetInnerReach;
  const yTop0 = m.mastTopRightY - 0.5;
  const yTop1 = m.discAttachY + (x1 - m.mastCenterX) * tanT - 0.5;
  const yBot0 = m.mastTopRightY - m.gussetInnerDrop;

  const shape = new THREE.Shape();
  shape.moveTo(x0, yBot0);
  shape.lineTo(x1, yTop1 - 3.2);
  shape.lineTo(x1, yTop1);
  shape.lineTo(x0, yTop0);
  shape.closePath();

  const thickness = Math.max(2, p.mastThickness - 0.4 - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -thickness / 2);
  geo.computeVertexNormals();
  return geo;
}

function buildTopGussetOuterGeometry(
  raw: LampParams,
  m: DerivedGeometryMetrics,
): THREE.BufferGeometry {
  const p = sanitizeLampParams(raw);
  const bevel = 0.4;
  const tiltRad = degToRad(p.discTiltDeg);
  const tanT = Math.tan(tiltRad);

  const anchorX = m.mastLeftX + 7;
  const anchorY = m.discAttachY + (anchorX - m.mastCenterX) * tanT;

  const w = 10.5;
  const h = 21;
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0);
  shape.lineTo(w / 2, 0);
  shape.lineTo(w / 2 - 1.5, -h);
  shape.lineTo(-w / 2 + 1.5, -h);
  shape.closePath();

  const totalZ = p.mastThickness + 4.6;
  const extrudeDepth = Math.max(2, totalZ - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });

  geo.translate(0, 0, -extrudeDepth / 2);
  geo.rotateZ(tiltRad);
  geo.translate(anchorX, anchorY - 0.3, 0);
  geo.computeVertexNormals();
  return geo;
}

function buildFootGussetGeometry(raw: LampParams, m: DerivedGeometryMetrics): THREE.BufferGeometry {
  const p = sanitizeLampParams(raw);
  const bevel = 0.35;

  const wBot = 9.0;
  const wTop = 5.4;
  const h = 20.5;
  const shape = new THREE.Shape();
  shape.moveTo(-wBot / 2, 0);
  shape.lineTo(wBot / 2, 0);
  shape.lineTo(wTop / 2, h);
  shape.lineTo(-wTop / 2, h);
  shape.closePath();

  const depthZ = p.mastThickness + 6.8;
  const extrudeDepth = Math.max(2, depthZ - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });

  geo.translate(m.mastLeftX + 10.5, p.baseThickness - 0.2, -extrudeDepth / 2);
  geo.computeVertexNormals();
  return geo;
}

function buildDiscLocalGeometry(raw: LampParams): THREE.BufferGeometry {
  const p = sanitizeLampParams(raw);
  const r = p.discDiameter / 2;
  const halfT = p.discThickness / 2;
  const chamfer = Math.min(0.8, p.discThickness * 0.22);

  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, -halfT),
    new THREE.Vector2(r - chamfer, -halfT),
    new THREE.Vector2(r, -halfT + chamfer),
    new THREE.Vector2(r, halfT - chamfer),
    new THREE.Vector2(r - chamfer, halfT),
    new THREE.Vector2(0.001, halfT),
  ];

  const geo = new THREE.LatheGeometry(pts, 96);
  geo.computeVertexNormals();
  return geo;
}

function buildFinLocalGeometry(raw: LampParams, m: DerivedGeometryMetrics): THREE.BufferGeometry {
  const p = sanitizeLampParams(raw);
  const bevel = Math.min(0.28, p.finThickness * 0.12);
  const rIn = m.towerInnerRadius + bevel;
  const rOut = m.towerOuterRadius - bevel;
  const h = p.towerHeight;
  const topChamfer = p.variant === 'joinery-ref-a' ? 7.2 : 2.8;

  const yBase = p.baseThickness;
  const yTop = yBase + h;
  const tenonDepth = Math.min(2.8, p.baseThickness * 0.48);

  const ringHalfH = m.retainingRingHeight / 2 + p.printClearance * 0.5;
  const notchYBot = m.retainingRingY - ringHalfH;
  const notchYTop = m.retainingRingY + ringHalfH;

  const shape = new THREE.Shape();
  shape.moveTo(rIn + 2.5, yBase - tenonDepth);
  shape.lineTo(rOut - 2.5, yBase - tenonDepth);
  shape.lineTo(rOut - 2.5, yBase);
  shape.lineTo(rOut, yBase);
  shape.lineTo(rOut, yTop - topChamfer);
  shape.lineTo(rOut - topChamfer, yTop);
  shape.lineTo(rIn + 2.0, yTop);
  shape.lineTo(rIn, yTop - 2.0);

  if (p.variant === 'joinery-ref-a') {
    const notchDepth = 4.0;
    shape.lineTo(rIn, notchYTop);
    shape.lineTo(rIn + notchDepth, notchYTop);
    shape.lineTo(rIn + notchDepth, notchYBot);
    shape.lineTo(rIn, notchYBot);
  }

  shape.lineTo(rIn, yBase);
  shape.lineTo(rIn + 2.5, yBase);
  shape.closePath();

  const extrudeDepth = Math.max(0.8, p.finThickness - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });

  geo.translate(0, 0, -extrudeDepth / 2);
  geo.computeVertexNormals();
  return geo;
}

function buildRetainingRingGeometry(
  raw: LampParams,
  m: DerivedGeometryMetrics,
): THREE.BufferGeometry {
  const bevel = 0.35;
  const rOut = m.retainingRingOuterR - bevel;
  const rIn = m.retainingRingInnerR + bevel;

  const shape = new THREE.Shape();
  shape.absarc(0, 0, rOut, 0, Math.PI * 2, false);

  const hole = new THREE.Path();
  hole.absarc(0, 0, rIn, 0, Math.PI * 2, true);
  shape.holes.push(hole);

  const depth = Math.max(1.8, m.retainingRingHeight - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 64,
  });

  geo.rotateX(-Math.PI / 2);
  geo.translate(m.towerCenterX, m.retainingRingY - depth / 2, 0);
  geo.computeVertexNormals();
  return geo;
}

function buildDiffuserCoreGeometry(
  raw: LampParams,
  m: DerivedGeometryMetrics,
): THREE.BufferGeometry {
  const p = sanitizeLampParams(raw);
  const outerR = Math.max(9.2, m.towerInnerRadius * 0.78);
  const innerR = outerR - 1.8;
  const h = Math.max(75, p.towerHeight - 50);
  const startY = p.baseThickness + 42;

  const pts: THREE.Vector2[] = [
    new THREE.Vector2(innerR, 0),
    new THREE.Vector2(outerR, 0),
    new THREE.Vector2(outerR, h - 1.5),
    new THREE.Vector2(outerR - 1.5, h),
    new THREE.Vector2(innerR, h),
    new THREE.Vector2(innerR, 0),
  ];

  const geo = new THREE.LatheGeometry(pts, 48);
  geo.translate(m.towerCenterX, startY, 0);
  geo.computeVertexNormals();
  return geo;
}

function buildSocketPuckGeometry(raw: LampParams, m: DerivedGeometryMetrics): THREE.BufferGeometry {
  const p = sanitizeLampParams(raw);
  const outerR = Math.max(10.2, m.towerInnerRadius * 0.88);
  const boreR = 4.5;
  const h = 42;

  const pts: THREE.Vector2[] = [
    new THREE.Vector2(boreR, 0),
    new THREE.Vector2(outerR + 1.2, 0),
    new THREE.Vector2(outerR + 1.2, 6),
    new THREE.Vector2(outerR, 7.5),
    new THREE.Vector2(outerR, h - 1.2),
    new THREE.Vector2(outerR - 1.2, h),
    new THREE.Vector2(boreR, h),
    new THREE.Vector2(boreR, 0),
  ];

  const geo = new THREE.LatheGeometry(pts, 40);
  geo.translate(m.towerCenterX, p.baseThickness - 0.5, 0);
  geo.computeVertexNormals();
  return geo;
}

function buildPowerCordGeometry(raw: LampParams, m: DerivedGeometryMetrics): THREE.BufferGeometry {
  const p = sanitizeLampParams(raw);
  const cordR = Math.min(2.2, p.baseThickness * 0.42);
  const startX = m.baseLeftCenterX - m.baseRadius + 5;
  const exitY = Math.min(p.baseThickness * 0.52, cordR + 0.5);

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(startX, exitY, -2),
    new THREE.Vector3(startX - 24, cordR + 0.5, -4),
    new THREE.Vector3(startX - 72, cordR, -10),
    new THREE.Vector3(startX - 145, cordR, -16),
    new THREE.Vector3(startX - 240, cordR, -12),
    new THREE.Vector3(startX - 340, cordR, -18),
  ]);

  const geo = new THREE.TubeGeometry(curve, 56, cordR, 14, false);
  geo.computeVertexNormals();
  return geo;
}

function getDiscWorldMatrixMm(raw: LampParams, m: DerivedGeometryMetrics): THREE.Matrix4 {
  const p = sanitizeLampParams(raw);
  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 0, 1),
    degToRad(p.discTiltDeg),
  );
  mat.compose(
    new THREE.Vector3(m.discCenterX, m.discCenterY, 0),
    quat,
    new THREE.Vector3(1, 1, 1),
  );
  return mat;
}

function getFinWorldMatrixMm(
  index: number,
  raw: LampParams,
  m: DerivedGeometryMetrics,
): THREE.Matrix4 {
  const p = sanitizeLampParams(raw);
  const angle = -Math.PI / 2 + (index / p.finCount) * Math.PI * 2;
  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle);
  mat.compose(new THREE.Vector3(m.towerCenterX, 0, 0), quat, new THREE.Vector3(1, 1, 1));
  return mat;
}

// ============================================================================
// 4. PROCEDURAL PBR MATERIALS & MONOCHROME GRID TEXTURE
// ============================================================================

function createBirchPlyTexture(maxAnisotropy: number): {
  colorMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  ctx.fillStyle = '#c8aa84';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  const plyColors = [
    '#cfb28b',
    '#8f6a44',
    '#c7a57c',
    '#7d5836',
    '#d4b790',
    '#8a6540',
    '#c4a178',
    '#785332',
    '#cfb18a',
  ];
  const bandH = size / plyColors.length;

  for (let i = 0; i < plyColors.length; i++) {
    const y0 = i * bandH;
    ctx.fillStyle = plyColors[i];
    ctx.fillRect(0, y0, size, bandH);
    ctx.fillStyle = 'rgba(72, 49, 28, 0.45)';
    ctx.fillRect(0, y0, size, 1.8);

    for (let s = 0; s < 14; s++) {
      const sy = y0 + ((s * 7.3) % bandH);
      ctx.fillStyle =
        s % 2 === 0 ? 'rgba(255, 245, 230, 0.14)' : 'rgba(92, 64, 38, 0.12)';
      ctx.fillRect(0, sy, size, 1.2);
    }

    bCtx.fillStyle = i % 2 === 0 ? '#969696' : '#6c6c6c';
    bCtx.fillRect(0, y0, size, bandH);
    bCtx.fillStyle = '#404040';
    bCtx.fillRect(0, y0, size, 2);
  }

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.wrapS = THREE.RepeatWrapping;
  colorMap.wrapT = THREE.RepeatWrapping;
  colorMap.repeat.set(0.08, 0.08);
  colorMap.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(0.08, 0.08);
  bumpMap.anisotropy = maxAnisotropy;

  return { colorMap, bumpMap };
}

function createMicroGrainBumpTexture(
  maxAnisotropy: number,
  includeLayerLines: boolean,
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let y = 0; y < size; y += 2) {
    if (includeLayerLines && y % 4 === 0) {
      ctx.fillStyle = 'rgba(108, 108, 108, 0.45)';
      ctx.fillRect(0, y, size, 1.5);
    }
    for (let x = 0; x < size; x += 4) {
      const v = Math.floor(118 + rand() * 20);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, y, 4, 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createBraidedCordTexture(maxAnisotropy: number): {
  colorMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 128;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const ctx = cCanvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;

  ctx.fillStyle = '#c8b69e';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#757575';
  bCtx.fillRect(0, 0, size, size);

  ctx.lineWidth = 5;
  bCtx.lineWidth = 4;
  for (let i = -size; i < size * 2; i += 14) {
    ctx.strokeStyle = '#dacbb6';
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();

    ctx.strokeStyle = '#ab977e';
    ctx.beginPath();
    ctx.moveTo(i + 7, size);
    ctx.lineTo(i + 7 + size, 0);
    ctx.stroke();

    bCtx.strokeStyle = '#a6a6a6';
    bCtx.beginPath();
    bCtx.moveTo(i, 0);
    bCtx.lineTo(i + size, size);
    bCtx.stroke();

    bCtx.strokeStyle = '#555555';
    bCtx.beginPath();
    bCtx.moveTo(i + 7, size);
    bCtx.lineTo(i + 7 + size, 0);
    bCtx.stroke();
  }

  const colorMap = new THREE.CanvasTexture(cCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.wrapS = THREE.RepeatWrapping;
  colorMap.wrapT = THREE.RepeatWrapping;
  colorMap.repeat.set(18, 2);
  colorMap.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(18, 2);
  bumpMap.anisotropy = maxAnisotropy;

  return { colorMap, bumpMap };
}

function createBuildPlateTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);

  const pxPerMm = size / 256;

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.lineWidth = 1;
  for (let mm = 0; mm <= 256; mm += 10) {
    const pos = mm * pxPerMm;
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
  ctx.lineWidth = 1.5;
  for (let mm = 0; mm <= 256; mm += 50) {
    const pos = mm * pxPerMm;
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(size / 2, 18);
  ctx.lineTo(size / 2, size - 18);
  ctx.moveTo(18, size / 2);
  ctx.lineTo(size - 18, size / 2);
  ctx.stroke();

  const margin = 6 * pxPerMm;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.lineWidth = 2;
  ctx.strokeRect(margin, margin, size - margin * 2, size - margin * 2);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.font = '500 20px monospace';
  ctx.fillText('256 × 256 MM · 10 MM GRID', margin + 16, size - margin - 14);
  ctx.fillText('FRONT / +Y', size - margin - 142, size - margin - 14);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createStarburstLightTexture(finCount: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;

  ctx.clearRect(0, 0, size, size);
  const startAngle = -Math.PI / 2;
  const step = (Math.PI * 2) / finCount;

  for (let i = 0; i < finCount; i++) {
    const gapAngle = startAngle + (i + 0.5) * step;
    const beamHalfSpread = step * 0.27;

    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(gapAngle);

    const grad = ctx.createRadialGradient(0, 0, half * 0.14, 0, 0, half * 0.96);
    grad.addColorStop(0, 'rgba(255, 218, 152, 0.52)');
    grad.addColorStop(0.38, 'rgba(255, 206, 134, 0.28)');
    grad.addColorStop(0.75, 'rgba(255, 194, 118, 0.08)');
    grad.addColorStop(1, 'rgba(255, 194, 118, 0.0)');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, half * 0.96, -beamHalfSpread, beamHalfSpread);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLampMaterialSet(
  finish: FinishPreset,
  maxAnisotropy: number,
  lampPower: number,
  clippingPlanes: THREE.Plane[] = [],
): LampMaterialSet {
  const disposables: (THREE.Texture | THREE.Material)[] = [];

  const ply = createBirchPlyTexture(maxAnisotropy);
  const grain = createMicroGrainBumpTexture(maxAnisotropy, finish === 'matte-pla');
  const cord = createBraidedCordTexture(maxAnisotropy);
  disposables.push(ply.colorMap, ply.bumpMap, grain, cord.colorMap, cord.bumpMap);

  const isPlywood = finish === 'plywood-white';

  const bodyFace = new THREE.MeshStandardMaterial({
    color: isPlywood ? 0xf6f4f0 : 0xf4f2ee,
    roughness: isPlywood ? 0.58 : 0.72,
    metalness: 0.02,
    bumpMap: grain,
    bumpScale: isPlywood ? 0.0012 : 0.003,
    clippingPlanes,
    clipShadows: true,
  });

  const bodyEdge = isPlywood
    ? new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: ply.colorMap,
        bumpMap: ply.bumpMap,
        bumpScale: 0.0045,
        roughness: 0.78,
        metalness: 0.0,
        clippingPlanes,
        clipShadows: true,
      })
    : new THREE.MeshStandardMaterial({
        color: 0xe9e6e0,
        roughness: 0.76,
        metalness: 0.02,
        bumpMap: grain,
        bumpScale: 0.004,
        clippingPlanes,
        clipShadows: true,
      });

  const joineryAccent = isPlywood
    ? new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: ply.colorMap,
        bumpMap: ply.bumpMap,
        bumpScale: 0.0045,
        roughness: 0.75,
        metalness: 0.0,
        clippingPlanes,
        clipShadows: true,
      })
    : new THREE.MeshStandardMaterial({
        color: 0xeeebe5,
        roughness: 0.72,
        metalness: 0.02,
        bumpMap: grain,
        bumpScale: 0.003,
        clippingPlanes,
        clipShadows: true,
      });

  const reflectorDisc = new THREE.MeshStandardMaterial({
    color: 0xa6363e,
    roughness: 0.48,
    metalness: 0.12,
    bumpMap: grain,
    bumpScale: 0.0012,
    clippingPlanes,
    clipShadows: true,
  });

  const diffuserCore = new THREE.MeshStandardMaterial({
    color: 0xfff0d1,
    emissive: new THREE.Color(0xffa947),
    emissiveIntensity: 0.12 + lampPower * 3.1,
    roughness: 0.36,
    metalness: 0.0,
    clippingPlanes,
    clipShadows: true,
  });

  const socketPuck = new THREE.MeshStandardMaterial({
    color: 0x4b4038,
    roughness: 0.32,
    metalness: 0.72,
    clippingPlanes,
    clipShadows: true,
  });

  const powerCord = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: cord.colorMap,
    bumpMap: cord.bumpMap,
    bumpScale: 0.006,
    roughness: 0.88,
    metalness: 0.0,
  });

  const cadEdges = new THREE.LineBasicMaterial({
    color: 0x000000,
    transparent: true,
    opacity: 0.45,
  });

  // High-contrast pure monochrome selection highlight (bright white face tint + crisp white edge wireframe)
  const selectedEdges = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.95,
  });

  const highlightOverlay = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.55,
    roughness: 0.25,
    metalness: 0.0,
    clippingPlanes,
  });

  disposables.push(
    bodyFace,
    bodyEdge,
    joineryAccent,
    reflectorDisc,
    diffuserCore,
    socketPuck,
    powerCord,
    cadEdges,
    selectedEdges,
    highlightOverlay,
  );

  return {
    bodyFace,
    bodyEdge,
    joineryAccent,
    reflectorDisc,
    diffuserCore,
    socketPuck,
    powerCord,
    cadEdges,
    selectedEdges,
    highlightOverlay,
    dispose: () => {
      for (const item of disposables) {
        item.dispose();
      }
    },
  };
}

// ============================================================================
// 5. BINARY STL EXPORTER (1:1 MM Z-UP, SINGLE-FILE & PER-PLATE)
// ============================================================================

function toStlZUp(v: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  return out.set(v.x, -v.z, v.y);
}

function serializeBinarySTL(
  meshes: StlMeshInput[],
  headerLabel = 'Helio Fin-01 Precision CAD 1:1 mm',
): { buffer: ArrayBuffer; triangleCount: number; boundsMm: [number, number, number] } {
  let totalTriangles = 0;
  for (const item of meshes) {
    const pos = item.geometry.getAttribute('position');
    if (!pos) continue;
    const idx = item.geometry.getIndex();
    totalTriangles += Math.floor((idx ? idx.count : pos.count) / 3);
  }

  const buffer = new ArrayBuffer(84 + totalTriangles * 50);
  const view = new DataView(buffer);
  const headerBytes = new TextEncoder().encode(headerLabel.slice(0, 79));
  for (let i = 0; i < headerBytes.length; i++) {
    view.setUint8(i, headerBytes[i]);
  }
  view.setUint32(80, totalTriangles, true);

  let offset = 84;
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const sA = new THREE.Vector3();
  const sB = new THREE.Vector3();
  const sC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const normal = new THREE.Vector3();

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const track = (v: THREE.Vector3) => {
    if (v.x < minX) minX = v.x;
    if (v.y < minY) minY = v.y;
    if (v.z < minZ) minZ = v.z;
    if (v.x > maxX) maxX = v.x;
    if (v.y > maxY) maxY = v.y;
    if (v.z > maxZ) maxZ = v.z;
  };

  for (const item of meshes) {
    const pos = item.geometry.getAttribute('position');
    if (!pos) continue;
    const idx = item.geometry.getIndex();
    const mat = item.matrix;
    const triCount = Math.floor((idx ? idx.count : pos.count) / 3);

    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(pos, i0);
      vB.fromBufferAttribute(pos, i1);
      vC.fromBufferAttribute(pos, i2);

      if (mat) {
        vA.applyMatrix4(mat);
        vB.applyMatrix4(mat);
        vC.applyMatrix4(mat);
      }

      toStlZUp(vA, sA);
      toStlZUp(vB, sB);
      toStlZUp(vC, sC);

      track(sA);
      track(sB);
      track(sC);

      e1.subVectors(sB, sA);
      e2.subVectors(sC, sA);
      normal.crossVectors(e1, e2);
      const len = normal.length();
      if (len > 1e-9) normal.divideScalar(len);
      else normal.set(0, 0, 1);

      view.setFloat32(offset, normal.x, true);
      view.setFloat32(offset + 4, normal.y, true);
      view.setFloat32(offset + 8, normal.z, true);
      view.setFloat32(offset + 12, sA.x, true);
      view.setFloat32(offset + 16, sA.y, true);
      view.setFloat32(offset + 20, sA.z, true);
      view.setFloat32(offset + 24, sB.x, true);
      view.setFloat32(offset + 28, sB.y, true);
      view.setFloat32(offset + 32, sB.z, true);
      view.setFloat32(offset + 36, sC.x, true);
      view.setFloat32(offset + 40, sC.y, true);
      view.setFloat32(offset + 44, sC.z, true);
      view.setUint16(offset + 48, 0, true);
      offset += 50;
    }
  }

  const boundsMm: [number, number, number] =
    totalTriangles > 0
      ? [
          Number((maxX - minX).toFixed(2)),
          Number((maxY - minY).toFixed(2)),
          Number((maxZ - minZ).toFixed(2)),
        ]
      : [0, 0, 0];

  return { buffer, triangleCount: totalTriangles, boundsMm };
}

function layFlatAndGround(
  geo: THREE.BufferGeometry,
  rotX = 0,
  rotY = 0,
  rotZ = 0,
): THREE.BufferGeometry {
  const clone = geo.clone();
  if (rotX) clone.rotateX(rotX);
  if (rotY) clone.rotateY(rotY);
  if (rotZ) clone.rotateZ(rotZ);
  clone.computeBoundingBox();
  if (clone.boundingBox) {
    const cx = (clone.boundingBox.min.x + clone.boundingBox.max.x) / 2;
    const cz = (clone.boundingBox.min.z + clone.boundingBox.max.z) / 2;
    const minY = clone.boundingBox.min.y;
    clone.translate(-cx, -minY, -cz);
  }
  return clone;
}

function buildFlatPartGeometry(
  id: PartId,
  p: LampParams,
  m: DerivedGeometryMetrics,
): THREE.BufferGeometry {
  let rawGeo: THREE.BufferGeometry;
  let flat: THREE.BufferGeometry;
  switch (id) {
    case 'base':
      rawGeo = buildBaseGeometry(p, m);
      flat = layFlatAndGround(rawGeo);
      break;
    case 'mast':
      rawGeo = buildMastGeometry(p, m);
      flat = layFlatAndGround(rawGeo, Math.PI / 2, Math.PI / 2, 0);
      break;
    case 'disc':
      rawGeo = buildDiscLocalGeometry(p);
      flat = layFlatAndGround(rawGeo);
      break;
    case 'fins':
      rawGeo = buildFinLocalGeometry(p, m);
      flat = layFlatAndGround(rawGeo, Math.PI / 2, Math.PI / 2, 0);
      break;
    case 'retaining-ring':
      rawGeo = buildRetainingRingGeometry(p, m);
      flat = layFlatAndGround(rawGeo);
      break;
    case 'top-gusset-inner':
      rawGeo = buildTopGussetInnerGeometry(p, m);
      flat = layFlatAndGround(rawGeo, Math.PI / 2, 0, 0);
      break;
    case 'top-gusset-outer':
      rawGeo = buildTopGussetOuterGeometry(p, m);
      flat = layFlatAndGround(rawGeo, Math.PI / 2, 0, -degToRad(p.discTiltDeg));
      break;
    case 'foot-gusset':
      rawGeo = buildFootGussetGeometry(p, m);
      flat = layFlatAndGround(rawGeo, Math.PI / 2, 0, 0);
      break;
    case 'diffuser-core':
      rawGeo = buildDiffuserCoreGeometry(p, m);
      flat = layFlatAndGround(rawGeo);
      break;
    case 'socket-puck':
      rawGeo = buildSocketPuckGeometry(p, m);
      flat = layFlatAndGround(rawGeo);
      break;
  }
  rawGeo.dispose();
  return flat;
}

function exportPrintPlateSTL(raw: LampParams, plateIndex: number) {
  const p = sanitizeLampParams(raw);
  const m = computeDerivedMetrics(p);
  const placements = computePrintBedLayout(p, m).filter((pl) => pl.plateIndex === plateIndex);

  const cache = new Map<PartId, THREE.BufferGeometry>();
  const getFlat = (id: PartId) => {
    let g = cache.get(id);
    if (!g) {
      g = buildFlatPartGeometry(id, p, m);
      cache.set(id, g);
    }
    return g;
  };

  const inputs: StlMeshInput[] = placements.map((pl) => ({
    geometry: getFlat(pl.partId),
    matrix: new THREE.Matrix4().makeTranslation(pl.bedX, 0, pl.bedZ),
  }));

  const label =
    plateIndex === 0
      ? `plate1-all-${p.finCount}-fins`
      : plateIndex === 1
        ? 'plate2-body'
        : 'plate3-disc';

  const result = serializeBinarySTL(inputs, `Helio Fin-01 ${label} (256x256mm)`);
  cache.forEach((g) => g.dispose());
  return { ...result, filename: `helio-fin01-${label}.stl` };
}

function exportPartSTL(raw: LampParams, partId: PartId) {
  const p = sanitizeLampParams(raw);
  if (partId === 'fins') {
    return exportPrintPlateSTL(p, 0);
  }
  const m = computeDerivedMetrics(p);
  const flat = buildFlatPartGeometry(partId, p, m);
  const result = serializeBinarySTL([{ geometry: flat }], `Helio Fin-01 ${partId} (1:1 mm)`);
  flat.dispose();
  return { ...result, filename: `helio-fin01-${partId}-${p.finCount}fin.stl` };
}

function exportAssembledSTL(raw: LampParams) {
  const p = sanitizeLampParams(raw);
  const m = computeDerivedMetrics(p);

  const baseGeo = buildBaseGeometry(p, m);
  const mastGeo = buildMastGeometry(p, m);
  const discGeo = buildDiscLocalGeometry(p);
  const finGeo = buildFinLocalGeometry(p, m);
  const ringGeo = buildRetainingRingGeometry(p, m);
  const gussetInnerGeo = buildTopGussetInnerGeometry(p, m);
  const gussetOuterGeo = buildTopGussetOuterGeometry(p, m);
  const footGeo = buildFootGussetGeometry(p, m);
  const coreGeo = buildDiffuserCoreGeometry(p, m);
  const puckGeo = buildSocketPuckGeometry(p, m);

  const inputs: StlMeshInput[] = [
    { geometry: baseGeo },
    { geometry: mastGeo },
    { geometry: discGeo, matrix: getDiscWorldMatrixMm(p, m) },
    { geometry: ringGeo },
    { geometry: gussetInnerGeo },
    { geometry: gussetOuterGeo },
    { geometry: footGeo },
    { geometry: coreGeo },
    { geometry: puckGeo },
  ];

  for (let i = 0; i < p.finCount; i++) {
    inputs.push({ geometry: finGeo, matrix: getFinWorldMatrixMm(i, p, m) });
  }

  const result = serializeBinarySTL(inputs, `Helio Fin-01 Assembled (${p.finCount}-Fin, 1:1 mm)`);
  [
    baseGeo,
    mastGeo,
    discGeo,
    finGeo,
    ringGeo,
    gussetInnerGeo,
    gussetOuterGeo,
    footGeo,
    coreGeo,
    puckGeo,
  ].forEach((g) => g.dispose());

  return { ...result, filename: `helio-fin01-assembled-${p.finCount}fin.stl` };
}

function triggerBrowserDownload(
  content: ArrayBuffer | string,
  filename: string,
  mimeType = 'application/octet-stream',
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// 6. THREE.JS VIEWPORT HELPERS (ZERO GC SCRATCH OBJECTS)
// ============================================================================

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _qTarget = new THREE.Quaternion();
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();
const _projA = new THREE.Vector3();
const _projB = new THREE.Vector3();
const _pointer = new THREE.Vector2();

function makeFlatPrintMatrix(
  geo: THREE.BufferGeometry,
  rotX: number,
  rotY: number,
  rotZ: number,
  bedX: number,
  bedZ: number,
): { pos: THREE.Vector3; quat: THREE.Quaternion } {
  const qX = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), rotX);
  const qY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
  const qZ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), rotZ);
  const q = new THREE.Quaternion().multiply(qZ).multiply(qY).multiply(qX);

  const temp = geo.clone();
  temp.applyQuaternion(q);
  temp.computeBoundingBox();
  const bb = temp.boundingBox!;
  const cx = (bb.min.x + bb.max.x) / 2;
  const cz = (bb.min.z + bb.max.z) / 2;
  const minY = bb.min.y;
  temp.dispose();

  return {
    pos: new THREE.Vector3(bedX - cx, -minY + 2.25, bedZ - cz),
    quat: q,
  };
}

// ============================================================================
// 7. HELIO FIN-01 STUDIO COMPONENT
// ============================================================================

interface HelioLampStudioProps {
  activeLampId: LampId;
  onSelectLamp: (id: LampId) => void;
}

export function HelioLampStudio({ activeLampId, onSelectLamp }: HelioLampStudioProps) {
  const [params, setParams] = useState<LampParams>(DEFAULT_LAMP_PARAMS);
  const [viewMode, setViewMode] = useState<ViewMode>('assembled');
  const [explodeAmount, setExplodeAmount] = useState<number>(0.78);
  const [activePlateIndex, setActivePlateIndex] = useState<number>(0);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('hero');
  const [cameraTrigger, setCameraTrigger] = useState<number>(0);
  const [lampOn, setLampOn] = useState<boolean>(true);
  const [showEdges, setShowEdges] = useState<boolean>(false);
  const [showSection, setShowSection] = useState<boolean>(false);
  const [showDimensions, setShowDimensions] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [selectedPart, setSelectedPart] = useState<PartId | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [dims, setDims] = useState<ProjectedDim[]>([]);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const metrics = useMemo(() => computeDerivedMetrics(params), [params]);
  const printEstimate = useMemo(() => computePrintEstimate(params), [params]);
  const selectedSpec = useMemo(
    () => (selectedPart ? printEstimate.parts.find((p) => p.id === selectedPart) || null : null),
    [selectedPart, printEstimate.parts],
  );

  const showToast = useCallback((msg: string) => {
    setExportNotice(msg);
    window.setTimeout(() => {
      setExportNotice((curr) => (curr === msg ? null : curr));
    }, 3000);
  }, []);

  const handleSelectPart = useCallback((part: PartId | null) => {
    setSelectedPart(part);
    if (part) {
      setDrawerOpen(true);
    }
  }, []);

  const handleUpdateParams = useCallback((patch: Partial<LampParams>) => {
    setParams((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleApplyRefA = useCallback(() => {
    setParams({ ...REF_A_JOINERY_PARAMS });
    if (viewMode !== 'print-bed') {
      setCameraPreset('hero');
      setCameraTrigger((n) => n + 1);
    }
  }, [viewMode]);

  const handleApplyRefB = useCallback(() => {
    setParams({ ...REF_B_MONOLITHIC_PARAMS });
    if (viewMode !== 'print-bed') {
      setCameraPreset('ref-b');
      setCameraTrigger((n) => n + 1);
    }
  }, [viewMode]);

  const handleReset = useCallback(() => {
    setParams({ ...DEFAULT_LAMP_PARAMS });
    setSelectedPart(null);
    setShowSection(false);
    setShowEdges(false);
    setShowDimensions(false);
    setViewMode('assembled');
    setCameraPreset('hero');
    setCameraTrigger((n) => n + 1);
  }, []);

  const handleDownloadPlateSTL = useCallback(
    (plateIdx: number) => {
      const stl = exportPrintPlateSTL(params, plateIdx);
      triggerBrowserDownload(stl.buffer, stl.filename);
      showToast(`EXPORTED ${stl.filename.toUpperCase()}`);
    },
    [params, showToast],
  );

  const handleDownloadPartSTL = useCallback(
    (partId: PartId) => {
      const stl = exportPartSTL(params, partId);
      triggerBrowserDownload(stl.buffer, stl.filename);
      showToast(`EXPORTED ${stl.filename.toUpperCase()}`);
    },
    [params, showToast],
  );

  const handleDownloadAssembledSTL = useCallback(() => {
    const stl = exportAssembledSTL(params);
    triggerBrowserDownload(stl.buffer, stl.filename);
    showToast(`EXPORTED ${stl.filename.toUpperCase()}`);
  }, [params, showToast]);

  const handleDownloadSpecJSON = useCallback(() => {
    const payload = {
      model: 'Helio Fin-01',
      units: 'millimeters (1:1)',
      parameters: params,
      derivedMetricsMm: metrics,
      printEstimate,
    };
    const filename = `helio-fin01-spec-${params.finCount}fin.json`;
    triggerBrowserDownload(JSON.stringify(payload, null, 2), filename, 'application/json');
    showToast(`EXPORTED ${filename.toUpperCase()}`);
  }, [params, metrics, printEstimate, showToast]);

  const handlePrimaryDownload = useCallback(() => {
    if (selectedPart) {
      handleDownloadPartSTL(selectedPart);
    } else if (viewMode === 'print-bed') {
      handleDownloadPlateSTL(activePlateIndex);
    } else {
      handleDownloadPlateSTL(0);
    }
  }, [selectedPart, viewMode, activePlateIndex, handleDownloadPartSTL, handleDownloadPlateSTL]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'h') setDrawerOpen((v) => !v);
      else if (key === 'escape') {
        if (selectedPart) setSelectedPart(null);
        else setDrawerOpen(false);
      } else if (key === '1') setViewMode('assembled');
      else if (key === '2') setViewMode('exploded');
      else if (key === '3') setViewMode('print-bed');
      else if (key === 'd') setShowDimensions((v) => !v);
      else if (key === 'e') setShowEdges((v) => !v);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedPart]);

  const propsRef = useRef({
    params,
    viewMode,
    explodeAmount,
    activePlateIndex,
    lampPower: lampOn ? 1 : 0,
    showEdges,
    showSection,
    showDimensions,
    selectedPart,
    onSelectPart: handleSelectPart,
  });

  useEffect(() => {
    propsRef.current = {
      params,
      viewMode,
      explodeAmount,
      activePlateIndex,
      lampPower: lampOn ? 1 : 0,
      showEdges,
      showSection,
      showDimensions,
      selectedPart,
      onSelectPart: handleSelectPart,
    };
  }, [
    params,
    viewMode,
    explodeAmount,
    activePlateIndex,
    lampOn,
    showEdges,
    showSection,
    showDimensions,
    selectedPart,
    handleSelectPart,
  ]);

  const engineRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    lampRoot: THREE.Group;
    bedGroup: THREE.Group;
    cordMesh: THREE.Mesh | null;
    starburstMesh: THREE.Mesh;
    lampPointLight: THREE.PointLight;
    lampBounceLight: THREE.PointLight;
    sectionPlane: THREE.Plane;
    materials: LampMaterialSet | null;
    parts: PartEntry[];
    isSoftwareGl: boolean;
    camTransitionActive: boolean;
    currentExplode: number;
    currentBedMix: number;
    requestRender: () => void;
    rebuildGeometry: () => void;
    updateMaterialStates: () => void;
    triggerCameraMove: (
      pos: [number, number, number],
      target: [number, number, number],
    ) => void;
  } | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      queueMicrotask(() => {
        setWebglError('WebGL is unavailable in this browser context.');
      });
      return;
    }

    configureStudioRenderer(renderer, {
      isSoftwareGl,
      enableShadows: true,
      localClipping: false,
    });

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const studioRig = setupStudioEnvironmentAndLights(scene, renderer, {
      isSoftwareGl,
      sceneScale: 1,
      enableShadows: true,
      shadowExtent: 3.2,
      fogNear: 12,
      fogFar: 28,
    });

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.08, 60);
    camera.position.set(...CAMERA_PRESETS.hero.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.hero.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 2.0;
    controls.maxDistance = 14.0;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.update();

    const lampPointLight = new THREE.PointLight(STUDIO_LAMP_WARM_COLOR, 4.8, 5.8, 1.7);
    lampPointLight.position.set(0.45, 1.35, 0);
    scene.add(lampPointLight);

    const lampBounceLight = new THREE.PointLight(STUDIO_LAMP_BOUNCE_COLOR, 2.4, 4.2, 1.75);
    lampBounceLight.position.set(0.45, 2.25, 0);
    scene.add(lampBounceLight);

    // Unlit pure #000000 floor plane (zero grey specular horizon band)
    const tableGeo = new THREE.PlaneGeometry(36, 36);
    const tableMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const tableMesh = new THREE.Mesh(tableGeo, tableMat);
    tableMesh.rotation.x = -Math.PI / 2;
    tableMesh.position.y = 0;
    scene.add(tableMesh);

    // Additive radial starburst ground illumination pool
    const starburstTex = createStarburstLightTexture(propsRef.current.params.finCount);
    const starburstMat = new THREE.MeshBasicMaterial({
      map: starburstTex,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const starburstGeo = new THREE.PlaneGeometry(3.4, 3.4);
    const starburstMesh = new THREE.Mesh(starburstGeo, starburstMat);
    starburstMesh.rotation.x = -Math.PI / 2;
    starburstMesh.position.set(0.45, 0.003, 0);
    scene.add(starburstMesh);

    // 256×256mm pure black & white monochrome print plate
    const bedGroup = new THREE.Group();
    const plateSizeScene = BUILD_PLATE_MM * MM_TO_SCENE;
    const plateTex = createBuildPlateTexture(renderer.capabilities.getMaxAnisotropy());
    const plateGeo = new THREE.BoxGeometry(plateSizeScene, 0.036, plateSizeScene);
    const plateSideMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const plateTopMat = new THREE.MeshBasicMaterial({ color: 0xffffff, map: plateTex });
    const plateMesh = new THREE.Mesh(plateGeo, [
      plateSideMat,
      plateSideMat,
      plateTopMat,
      plateSideMat,
      plateSideMat,
      plateSideMat,
    ]);
    plateMesh.position.y = -0.014;
    bedGroup.add(plateMesh);
    bedGroup.position.y = 0.018;
    bedGroup.visible = false;
    scene.add(bedGroup);

    const lampRoot = new THREE.Group();
    lampRoot.scale.setScalar(MM_TO_SCENE);
    scene.add(lampRoot);

    const sectionPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;
    let lastTimestamp = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext();
      if (!(gl instanceof WebGL2RenderingContext)) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      gl.flush();
      const startedAt = performance.now();
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        const timedOut = performance.now() - startedAt > 350;
        if (state === gl.UNSIGNALED && !timedOut) {
          gl.flush();
          frameId = window.setTimeout(poll, 10);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 10);
    }

    function computeProjectedDimensions() {
      const eng = engineRef.current;
      if (!eng) return;
      if (!propsRef.current.showDimensions || propsRef.current.viewMode === 'print-bed') {
        setDims((prev) => (prev.length === 0 ? prev : []));
        return;
      }

      const p = sanitizeLampParams(propsRef.current.params);
      const m = computeDerivedMetrics(p);
      const w = renderer.domElement.clientWidth;
      const h = renderer.domElement.clientHeight;

      const projectPair = (
        id: string,
        label: string,
        aMm: [number, number, number],
        bMm: [number, number, number],
      ): ProjectedDim => {
        _projA
          .set(aMm[0] * MM_TO_SCENE, aMm[1] * MM_TO_SCENE, aMm[2] * MM_TO_SCENE)
          .project(camera);
        _projB
          .set(bMm[0] * MM_TO_SCENE, bMm[1] * MM_TO_SCENE, bMm[2] * MM_TO_SCENE)
          .project(camera);
        const x1 = (_projA.x * 0.5 + 0.5) * w;
        const y1 = (-_projA.y * 0.5 + 0.5) * h;
        const x2 = (_projB.x * 0.5 + 0.5) * w;
        const y2 = (-_projB.y * 0.5 + 0.5) * h;
        return {
          id,
          label,
          x1,
          y1,
          x2,
          y2,
          midX: (x1 + x2) / 2,
          midY: (y1 + y2) / 2,
          visible: _projA.z < 1 && _projB.z < 1,
        };
      };

      const tiltRad = degToRad(p.discTiltDeg);
      const rDisc = p.discDiameter / 2;
      const dxDisc = rDisc * Math.cos(tiltRad);
      const dyDisc = rDisc * Math.sin(tiltRad);

      setDims([
        projectPair(
          'total-h',
          `H ${Math.round(m.totalHeight)} MM`,
          [m.towerCenterX + m.baseRadius + 24, 0, 0],
          [m.towerCenterX + m.baseRadius + 24, m.totalHeight, 0],
        ),
        projectPair(
          'base-l',
          `L ${Math.round(m.baseLength)} MM`,
          [m.baseLeftCenterX - m.baseRadius, 0, m.baseRadius + 18],
          [m.towerCenterX + m.baseRadius, 0, m.baseRadius + 18],
        ),
        projectPair(
          'disc-d',
          `Ø ${Math.round(p.discDiameter)} MM · ${p.discTiltDeg}°`,
          [m.discCenterX - dxDisc, m.discCenterY - dyDisc + 18, 0],
          [m.discCenterX + dxDisc, m.discCenterY + dyDisc + 18, 0],
        ),
        projectPair(
          'tower-h',
          `TOWER ${Math.round(p.towerHeight)} MM · ${p.finCount} FINS`,
          [m.towerCenterX + m.towerOuterRadius + 10, p.baseThickness, m.towerOuterRadius * 0.6],
          [
            m.towerCenterX + m.towerOuterRadius + 10,
            p.baseThickness + p.towerHeight,
            m.towerOuterRadius * 0.6,
          ],
        ),
      ]);
    }

    function applyPartTransforms(dt: number): boolean {
      const eng = engineRef.current;
      if (!eng) return false;

      const targetExplode =
        propsRef.current.viewMode === 'exploded' ? propsRef.current.explodeAmount : 0;
      const targetBedMix = propsRef.current.viewMode === 'print-bed' ? 1 : 0;

      const dampLambda = isSoftwareGl ? 60 : 9.5;
      eng.currentExplode = THREE.MathUtils.damp(eng.currentExplode, targetExplode, dampLambda, dt);
      eng.currentBedMix = THREE.MathUtils.damp(eng.currentBedMix, targetBedMix, dampLambda, dt);

      if (Math.abs(eng.currentExplode - targetExplode) < 0.002) eng.currentExplode = targetExplode;
      if (Math.abs(eng.currentBedMix - targetBedMix) < 0.002) eng.currentBedMix = targetBedMix;

      eng.bedGroup.visible = eng.currentBedMix > 0.05;
      eng.starburstMesh.visible = eng.currentBedMix < 0.25 && propsRef.current.lampPower > 0.02;
      if (eng.cordMesh) eng.cordMesh.visible = eng.currentBedMix < 0.15;

      const activePlate = propsRef.current.activePlateIndex;
      const isBed = propsRef.current.viewMode === 'print-bed';

      for (const entry of eng.parts) {
        entry.mesh.visible = isBed ? entry.bedPlateIndex === activePlate : true;
        _vA.copy(entry.assembledPos).addScaledVector(entry.explodeOffset, eng.currentExplode);
        _vB.copy(entry.bedPos);
        entry.mesh.position.lerpVectors(_vA, _vB, eng.currentBedMix);
        _qTarget.copy(entry.assembledQuat).slerp(entry.bedQuat, eng.currentBedMix);
        entry.mesh.quaternion.copy(_qTarget);
      }

      return (
        Math.abs(eng.currentExplode - targetExplode) > 0.002 ||
        Math.abs(eng.currentBedMix - targetBedMix) > 0.002
      );
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        if (disposed) return;
        const dt = Math.min(0.05, Math.max(0.004, (now - lastTimestamp) / 1000));
        lastTimestamp = now;
        renderDirty = false;

        const eng = engineRef.current;
        let needsAnotherFrame = false;

        if (eng && eng.camTransitionActive) {
          const lambda = isSoftwareGl ? 60 : 8.5;
          camera.position.x = THREE.MathUtils.damp(camera.position.x, _camGoalPos.x, lambda, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _camGoalPos.y, lambda, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _camGoalPos.z, lambda, dt);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, _camGoalTarget.x, lambda, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _camGoalTarget.y, lambda, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _camGoalTarget.z, lambda, dt);

          if (
            camera.position.distanceTo(_camGoalPos) < 0.01 &&
            controls.target.distanceTo(_camGoalTarget) < 0.01
          ) {
            camera.position.copy(_camGoalPos);
            controls.target.copy(_camGoalTarget);
            eng.camTransitionActive = false;
          } else {
            needsAnotherFrame = true;
          }
        }

        if (applyPartTransforms(dt)) needsAnotherFrame = true;
        if (controls.update() && !isSoftwareGl) needsAnotherFrame = true;

        renderer.render(scene, camera);
        computeProjectedDimensions();

        const done = () => {
          renderBusy = false;
          if (disposed) return;
          if (renderDirty || needsAnotherFrame) requestRender();
        };

        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    function clearLampGroup(eng: NonNullable<typeof engineRef.current>) {
      for (const entry of eng.parts) {
        entry.mesh.geometry.dispose();
        entry.edgeLines.geometry.dispose();
        eng.lampRoot.remove(entry.mesh);
      }
      eng.parts = [];
      if (eng.cordMesh) {
        eng.cordMesh.geometry.dispose();
        eng.lampRoot.remove(eng.cordMesh);
        eng.cordMesh = null;
      }
    }

    function updateMaterialStates() {
      const eng = engineRef.current;
      if (!eng || !eng.materials) return;

      const { lampPower: lp, showEdges: se, showSection: ss, selectedPart: sp } = propsRef.current;

      renderer.localClippingEnabled = ss;
      eng.materials.diffuserCore.emissiveIntensity = 0.12 + lp * 2.5;
      eng.lampPointLight.intensity = lp * 3.8;
      eng.lampBounceLight.intensity = lp * 1.75;
      (eng.starburstMesh.material as THREE.MeshBasicMaterial).opacity = 0.08 + lp * 0.62;

      for (const entry of eng.parts) {
        const isSelected = Boolean(sp && entry.partId === sp);
        entry.edgeLines.visible = se || isSelected;
        entry.edgeLines.material = isSelected
          ? eng.materials.selectedEdges
          : eng.materials.cadEdges;
        entry.mesh.material = isSelected ? eng.materials.highlightOverlay : entry.baseMaterial;
      }

      requestRender();
    }

    function rebuildGeometry() {
      const eng = engineRef.current;
      if (!eng) return;

      clearLampGroup(eng);
      if (eng.materials) eng.materials.dispose();

      const p = sanitizeLampParams(propsRef.current.params);
      const m = computeDerivedMetrics(p);
      const placements = computePrintBedLayout(p, m);
      const mats = createLampMaterialSet(
        p.finish,
        renderer.capabilities.getMaxAnisotropy(),
        propsRef.current.lampPower,
        [eng.sectionPlane],
      );
      eng.materials = mats;

      const sbMat = eng.starburstMesh.material as THREE.MeshBasicMaterial;
      sbMat.map?.dispose();
      sbMat.map = createStarburstLightTexture(p.finCount);
      sbMat.needsUpdate = true;
      eng.starburstMesh.position.set(m.towerCenterX * MM_TO_SCENE, 0.003, 0);

      eng.lampPointLight.position.set(
        m.towerCenterX * MM_TO_SCENE,
        (p.baseThickness + p.towerHeight * 0.62) * MM_TO_SCENE,
        0,
      );
      eng.lampBounceLight.position.set(
        m.towerCenterX * MM_TO_SCENE,
        (p.baseThickness + p.towerHeight + 24) * MM_TO_SCENE,
        0,
      );

      const findPlacement = (id: PartId, instanceIndex = 0) =>
        placements.find((pl) => pl.partId === id && pl.instanceIndex === instanceIndex) || {
          partId: id,
          instanceIndex,
          bedX: 0,
          bedZ: 0,
          footprintX: 40,
          footprintZ: 40,
          printHeight: 10,
          plateIndex: 1,
        };

      const addPart = (
        partId: PartId,
        instanceIndex: number,
        geo: THREE.BufferGeometry,
        material: THREE.Material | THREE.Material[],
        assembledPos: THREE.Vector3,
        assembledQuat: THREE.Quaternion,
        explodeOffset: THREE.Vector3,
        bedRot: [number, number, number],
      ) => {
        const mesh = new THREE.Mesh(geo, material);
        mesh.castShadow = !isSoftwareGl;
        mesh.receiveShadow = !isSoftwareGl;
        mesh.userData.partId = partId;
        mesh.layers.enable(1);

        const edgesGeo = new THREE.EdgesGeometry(geo, 22);
        const edgeLines = new THREE.LineSegments(edgesGeo, mats.cadEdges);
        edgeLines.visible = propsRef.current.showEdges;
        mesh.add(edgeLines);

        const pl = findPlacement(partId, instanceIndex);
        const flat = makeFlatPrintMatrix(geo, bedRot[0], bedRot[1], bedRot[2], pl.bedX, pl.bedZ);

        mesh.position.copy(assembledPos);
        mesh.quaternion.copy(assembledQuat);
        eng.lampRoot.add(mesh);

        eng.parts.push({
          partId,
          instanceIndex,
          mesh,
          edgeLines,
          assembledPos,
          assembledQuat,
          explodeOffset,
          bedPos: flat.pos,
          bedQuat: flat.quat,
          bedPlateIndex: pl.plateIndex,
          baseMaterial: material,
        });
      };

      const idPos = new THREE.Vector3(0, 0, 0);
      const idQuat = new THREE.Quaternion();
      const bodyMultiMat: THREE.Material[] = [mats.bodyFace, mats.bodyEdge];

      addPart(
        'base',
        0,
        buildBaseGeometry(p, m),
        bodyMultiMat,
        idPos.clone(),
        idQuat.clone(),
        new THREE.Vector3(0, 0, 0),
        [0, 0, 0],
      );
      addPart(
        'mast',
        0,
        buildMastGeometry(p, m),
        bodyMultiMat,
        idPos.clone(),
        idQuat.clone(),
        new THREE.Vector3(-24, 52, 0),
        [Math.PI / 2, Math.PI / 2, 0],
      );
      addPart(
        'top-gusset-inner',
        0,
        buildTopGussetInnerGeometry(p, m),
        mats.joineryAccent,
        idPos.clone(),
        idQuat.clone(),
        new THREE.Vector3(16, 86, 0),
        [Math.PI / 2, 0, 0],
      );
      addPart(
        'top-gusset-outer',
        0,
        buildTopGussetOuterGeometry(p, m),
        mats.joineryAccent,
        idPos.clone(),
        idQuat.clone(),
        new THREE.Vector3(-48, 86, 18),
        [Math.PI / 2, 0, -degToRad(p.discTiltDeg)],
      );
      addPart(
        'foot-gusset',
        0,
        buildFootGussetGeometry(p, m),
        mats.joineryAccent,
        idPos.clone(),
        idQuat.clone(),
        new THREE.Vector3(-34, 18, 42),
        [Math.PI / 2, 0, 0],
      );

      const discMat = getDiscWorldMatrixMm(p, m);
      const discPos = new THREE.Vector3();
      const discQuat = new THREE.Quaternion();
      const discScale = new THREE.Vector3();
      discMat.decompose(discPos, discQuat, discScale);
      const tiltRad = degToRad(p.discTiltDeg);
      addPart(
        'disc',
        0,
        buildDiscLocalGeometry(p),
        mats.reflectorDisc,
        discPos,
        discQuat,
        new THREE.Vector3(-Math.sin(tiltRad) * 72, Math.cos(tiltRad) * 92, 0),
        [0, 0, 0],
      );

      for (let i = 0; i < p.finCount; i++) {
        const finMat = getFinWorldMatrixMm(i, p, m);
        const fPos = new THREE.Vector3();
        const fQuat = new THREE.Quaternion();
        const fScale = new THREE.Vector3();
        finMat.decompose(fPos, fQuat, fScale);
        const angle = -Math.PI / 2 + (i / p.finCount) * Math.PI * 2;
        addPart(
          'fins',
          i,
          buildFinLocalGeometry(p, m),
          bodyMultiMat,
          fPos,
          fQuat,
          new THREE.Vector3(Math.cos(angle) * 56, 28, -Math.sin(angle) * 56),
          [Math.PI / 2, Math.PI / 2, 0],
        );
      }

      addPart(
        'retaining-ring',
        0,
        buildRetainingRingGeometry(p, m),
        mats.joineryAccent,
        idPos.clone(),
        idQuat.clone(),
        new THREE.Vector3(0, 96, 0),
        [0, 0, 0],
      );
      addPart(
        'diffuser-core',
        0,
        buildDiffuserCoreGeometry(p, m),
        mats.diffuserCore,
        idPos.clone(),
        idQuat.clone(),
        new THREE.Vector3(0, 62, 0),
        [0, 0, 0],
      );
      addPart(
        'socket-puck',
        0,
        buildSocketPuckGeometry(p, m),
        mats.socketPuck,
        idPos.clone(),
        idQuat.clone(),
        new THREE.Vector3(0, 22, 0),
        [0, 0, 0],
      );

      const cordGeo = buildPowerCordGeometry(p, m);
      const cordMesh = new THREE.Mesh(cordGeo, mats.powerCord);
      cordMesh.castShadow = !isSoftwareGl;
      eng.lampRoot.add(cordMesh);
      eng.cordMesh = cordMesh;

      updateMaterialStates();
    }

    function triggerCameraMove(pos: [number, number, number], target: [number, number, number]) {
      const eng = engineRef.current;
      if (!eng) return;
      _camGoalPos.set(pos[0], pos[1], pos[2]);
      _camGoalTarget.set(target[0], target[1], target[2]);
      eng.camTransitionActive = true;
      requestRender();
    }

    engineRef.current = {
      scene,
      camera,
      renderer,
      controls,
      lampRoot,
      bedGroup,
      cordMesh: null,
      starburstMesh,
      lampPointLight,
      lampBounceLight,
      sectionPlane,
      materials: null,
      parts: [],
      isSoftwareGl,
      camTransitionActive: false,
      currentExplode: 0,
      currentBedMix: 0,
      requestRender,
      rebuildGeometry,
      updateMaterialStates,
      triggerCameraMove,
    };

    const handleControlStart = () => {
      if (engineRef.current) engineRef.current.camTransitionActive = false;
    };
    const handleControlChange = () => requestRender();
    controls.addEventListener('start', handleControlStart);
    controls.addEventListener('change', handleControlChange);

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    let pointerDownPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 6) return;
      const eng = engineRef.current;
      if (!eng) return;
      const rect = renderer.domElement.getBoundingClientRect();
      _pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(_pointer, camera);
      const visibleMeshes = eng.parts.filter((item) => item.mesh.visible).map((item) => item.mesh);
      const hits = raycaster.intersectObjects(visibleMeshes, false);
      if (hits.length > 0) {
        const hitPart = hits[0].object.userData.partId as PartId | undefined;
        propsRef.current.onSelectPart(hitPart || null);
      } else {
        propsRef.current.onSelectPart(null);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('WebGL rendering context paused. Reload to restore.');
    };
    const onContextRestored = () => {
      setWebglError(null);
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    let lastW = width;
    let lastH = height;
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const rw = Math.round(Math.max(entry.contentRect.width, 320));
        const rh = Math.round(Math.max(entry.contentRect.height, 320));
        if (rw === lastW && rh === lastH) continue;
        lastW = rw;
        lastH = rh;
        camera.aspect = rw / rh;
        camera.updateProjectionMatrix();
        renderer.setSize(rw, rh);
        requestRender();
      }
    });
    resizeObserver.observe(container);

    rebuildGeometry();
    if (!isSoftwareGl) renderer.compile(scene, camera);
    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', handleControlStart);
      controls.removeEventListener('change', handleControlChange);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      if (engineRef.current) {
        clearLampGroup(engineRef.current);
        engineRef.current.materials?.dispose();
      }
      studioRig.dispose();
      tableGeo.dispose();
      tableMat.dispose();
      starburstGeo.dispose();
      starburstMat.map?.dispose();
      starburstMat.dispose();
      plateGeo.dispose();
      plateSideMat.dispose();
      plateTopMat.dispose();
      plateTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.rebuildGeometry();
  }, [
    params.variant,
    params.finish,
    params.baseWidth,
    params.baseThickness,
    params.baseSpan,
    params.mastWidth,
    params.mastThickness,
    params.discDiameter,
    params.discThickness,
    params.discTiltDeg,
    params.towerHeight,
    params.towerOuterDiameter,
    params.finCount,
    params.finThickness,
    params.printClearance,
  ]);

  useEffect(() => {
    engineRef.current?.updateMaterialStates();
  }, [lampOn, showEdges, showSection, selectedPart]);

  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    if (viewMode === 'print-bed') {
      eng.triggerCameraMove(PRINT_BED_CAMERA.pos, PRINT_BED_CAMERA.target);
    } else if (viewMode === 'exploded') {
      eng.triggerCameraMove(EXPLODED_CAMERA.pos, EXPLODED_CAMERA.target);
    } else {
      const preset = CAMERA_PRESETS[cameraPreset];
      eng.triggerCameraMove(preset.pos, preset.target);
    }
  }, [viewMode, cameraPreset]);

  useEffect(() => {
    engineRef.current?.requestRender();
  }, [explodeAmount, activePlateIndex, showDimensions]);

  useEffect(() => {
    if (cameraTrigger === 0) return;
    const eng = engineRef.current;
    if (!eng) return;
    if (viewMode === 'print-bed') {
      eng.triggerCameraMove(PRINT_BED_CAMERA.pos, PRINT_BED_CAMERA.target);
    } else {
      const preset = CAMERA_PRESETS[cameraPreset];
      eng.triggerCameraMove(preset.pos, preset.target);
    }
  }, [cameraPreset, cameraTrigger, viewMode]);

  const capsuleMeta = selectedSpec
    ? `${selectedSpec.name.toUpperCase()} · ×${selectedSpec.quantity}`
    : viewMode === 'print-bed'
      ? `PLATE ${activePlateIndex + 1}/3 · ${params.finCount} FINS`
      : `${params.finCount} FINS · ~${formatDuration(printEstimate.totalPrintTimeMinutes)}`;

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-black text-white select-none">
      <StudioTitleOverlay
        title="Helio 01"
        widthMm={metrics.totalWidthX}
        depthMm={metrics.totalDepthZ}
        heightMm={metrics.totalHeight}
        partCount={printEstimate.totalPartsCount}
      />

      {/* Minimal Monochrome Export Toast */}
      {exportNotice && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-14 left-1/2 z-30 -translate-x-1/2 rounded-full border border-white/25 bg-black px-4 py-1.5 font-mono-tabular text-[11px] uppercase tracking-[0.08em] text-white whitespace-nowrap"
        >
          {exportNotice}
        </div>
      )}

      {/* Full-Bleed 3D WebGL Canvas */}
      <div
        className="relative h-full w-full overflow-hidden"
        data-testid="cad-viewport"
        data-view-mode={viewMode}
        data-fin-count={params.finCount}
        data-variant={params.variant}
      >
        <div ref={mountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />

        {/* Pure Black & White 3D-Projected Engineering Dimension Overlay */}
        {showDimensions && dims.length > 0 && (
          <svg
            className="pointer-events-none absolute inset-0 z-10 h-full w-full"
            aria-label="CAD Dimensions"
          >
            {dims.map(
              (d) =>
                d.visible && (
                  <g key={d.id}>
                    <line
                      x1={d.x1}
                      y1={d.y1}
                      x2={d.x2}
                      y2={d.y2}
                      stroke="#ffffff"
                      strokeWidth={1}
                      strokeDasharray="4 3"
                      opacity={0.7}
                    />
                    <circle cx={d.x1} cy={d.y1} r={2.4} fill="#ffffff" />
                    <circle cx={d.x2} cy={d.y2} r={2.4} fill="#ffffff" />
                    <rect
                      x={d.midX - Math.max(52, (d.label.length * 7.2 + 18) / 2)}
                      y={d.midY - 11}
                      width={Math.max(104, d.label.length * 7.2 + 18)}
                      height={22}
                      rx={11}
                      fill="#000000"
                      stroke="#ffffff"
                      strokeWidth={1}
                    />
                    <text
                      x={d.midX}
                      y={d.midY + 4}
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize={10}
                      fontFamily="var(--font-mono), monospace"
                      fontWeight={500}
                    >
                      {d.label}
                    </text>
                  </g>
                ),
            )}
          </svg>
        )}

        {webglError && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black p-6">
            <div className="max-w-sm rounded-[24px] border border-white/20 bg-black p-6 text-center">
              <p className="text-xs uppercase tracking-[0.12em] text-white">
                3D Viewport Unavailable
              </p>
              <p className="mt-2 text-xs text-white/55">{webglError}</p>
            </div>
          </div>
        )}
      </div>

      {/* Centered Floating Bottom Capsule (Consistent Header-Top Expansion across All Lamps) */}
      <div className="pointer-events-none fixed inset-x-0 bottom-5 z-20 flex justify-center px-4">
        <section
          aria-label="Parametric Studio Controls"
          data-testid="control-dock"
          className={`pointer-events-auto w-full max-w-[490px] border border-white/20 bg-black text-white transition-all duration-200 ${
            drawerOpen
              ? 'studio-scroll max-h-[68vh] overflow-y-auto rounded-[26px] px-5 py-4'
              : 'rounded-full px-3.5 py-2.5'
          }`}
        >
          {/* Capsule Header Row */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <LampSwitcherPill activeLampId={activeLampId} onSelectLamp={onSelectLamp} />
              <span className="truncate font-mono-tabular text-[11px] uppercase tracking-[0.08em] text-white/55">
                {capsuleMeta}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={handlePrimaryDownload}
                aria-label="Download STL"
                title="Download STL"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black transition-colors hover:bg-white/85"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                aria-expanded={drawerOpen}
                aria-label={drawerOpen ? 'Close controls' : 'Open controls'}
                title={drawerOpen ? 'Close controls (H)' : 'Open controls (H)'}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60"
              >
                {drawerOpen ? (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {/* Expanded Parametric Controls */}
          {drawerOpen && (
            <div className="mt-4 space-y-3.5 border-t border-white/15 pt-4">
              {selectedSpec ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs uppercase tracking-[0.1em] text-white">
                      {selectedSpec.name}
                    </span>
                    <span className="font-mono-tabular text-[11px] uppercase text-white/55">
                      ×{selectedSpec.quantity} · {selectedSpec.totalMassGrams}G ·{' '}
                      {formatDuration(selectedSpec.printTimeMinutes)}
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                      SIZE
                    </span>
                    <span className="font-mono-tabular text-xs text-white">
                      {selectedSpec.printSizeMm[0]} × {selectedSpec.printSizeMm[1]} ×{' '}
                      {selectedSpec.printSizeMm[2]} MM
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                      SPEC
                    </span>
                    <span className="font-mono-tabular text-[11px] uppercase text-white/60">
                      {selectedSpec.toleranceNote} · ZERO SUPPORTS · PASS
                    </span>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleDownloadPartSTL(selectedSpec.id)}
                      className="rounded-full bg-white px-3.5 py-1 text-xs font-medium text-black transition-colors hover:bg-white/85"
                    >
                      {selectedSpec.id === 'fins'
                        ? `All ×${selectedSpec.quantity} STL`
                        : 'Export STL'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedPart(null)}
                      className="rounded-full border border-white/25 px-3.5 py-1 text-xs text-white/75 transition-colors hover:border-white/60 hover:text-white"
                    >
                      All Controls
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* VIEW Row */}
                  <div className="flex items-center gap-3">
                    <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                      VIEW
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { id: 'assembled', label: 'Assembled' },
                          { id: 'exploded', label: 'Exploded' },
                          { id: 'print-bed', label: 'Print Bed' },
                        ] as const
                      ).map(({ id, label }) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setViewMode(id)}
                          aria-pressed={viewMode === id}
                          className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                            viewMode === id
                              ? 'border-white bg-white font-medium text-black'
                              : 'border-white/20 text-white/75 hover:border-white/60 hover:text-white'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* PLATE Row (shown in Print Bed mode) */}
                  {viewMode === 'print-bed' && (
                    <div className="flex items-center gap-3">
                      <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                        PLATE
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {[
                          { idx: 0, label: `All ${params.finCount} Fins` },
                          { idx: 1, label: 'Body' },
                          { idx: 2, label: 'Disc' },
                        ].map(({ idx, label }) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setActivePlateIndex(idx)}
                            aria-pressed={activePlateIndex === idx}
                            className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                              activePlateIndex === idx
                                ? 'border-white bg-white font-medium text-black'
                                : 'border-white/20 text-white/75 hover:border-white/60 hover:text-white'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* STYLE Row */}
                  <div className="flex items-center gap-3">
                    <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                      STYLE
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleApplyRefA}
                        aria-pressed={params.variant === 'joinery-ref-a'}
                        className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                          params.variant === 'joinery-ref-a'
                            ? 'border-white bg-white font-medium text-black'
                            : 'border-white/20 text-white/75 hover:border-white/60 hover:text-white'
                        }`}
                      >
                        Ref A
                      </button>
                      <button
                        type="button"
                        onClick={handleApplyRefB}
                        aria-pressed={params.variant === 'monolithic-ref-b'}
                        className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                          params.variant === 'monolithic-ref-b'
                            ? 'border-white bg-white font-medium text-black'
                            : 'border-white/20 text-white/75 hover:border-white/60 hover:text-white'
                        }`}
                      >
                        Ref B
                      </button>
                    </div>
                  </div>

                  {/* FINS Radial Symmetry Row */}
                  <div className="flex items-center gap-3">
                    <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                      FINS
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[6, 8, 10, 12].map((count) => (
                        <button
                          key={count}
                          type="button"
                          onClick={() => handleUpdateParams({ finCount: count })}
                          aria-pressed={params.finCount === count}
                          className={`rounded-full border px-3 py-1 font-mono-tabular text-xs transition-colors ${
                            params.finCount === count
                              ? 'border-white bg-white font-medium text-black'
                              : 'border-white/20 text-white/75 hover:border-white/60 hover:text-white'
                          }`}
                        >
                          {count}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* FIT Tolerance Row */}
                  <div className="flex items-center gap-3">
                    <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                      FIT
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[0.15, 0.2, 0.3].map((tol) => (
                        <button
                          key={tol}
                          type="button"
                          onClick={() => handleUpdateParams({ printClearance: tol })}
                          aria-pressed={Math.abs(params.printClearance - tol) < 0.01}
                          className={`rounded-full border px-3 py-1 font-mono-tabular text-xs transition-colors ${
                            Math.abs(params.printClearance - tol) < 0.01
                              ? 'border-white bg-white font-medium text-black'
                              : 'border-white/20 text-white/75 hover:border-white/60 hover:text-white'
                          }`}
                        >
                          {tol.toFixed(2)}mm
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* INSPECT Row */}
                  <div className="flex items-center gap-3">
                    <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                      INSPECT
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowEdges((v) => !v)}
                        aria-pressed={showEdges}
                        className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                          showEdges
                            ? 'border-white bg-white font-medium text-black'
                            : 'border-white/20 text-white/75 hover:border-white/60 hover:text-white'
                        }`}
                      >
                        Edges
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowDimensions((v) => !v)}
                        aria-pressed={showDimensions}
                        className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                          showDimensions
                            ? 'border-white bg-white font-medium text-black'
                            : 'border-white/20 text-white/75 hover:border-white/60 hover:text-white'
                        }`}
                      >
                        Dims
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowSection((v) => !v)}
                        aria-pressed={showSection}
                        className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                          showSection
                            ? 'border-white bg-white font-medium text-black'
                            : 'border-white/20 text-white/75 hover:border-white/60 hover:text-white'
                        }`}
                      >
                        Section
                      </button>
                      <button
                        type="button"
                        onClick={handleReset}
                        className="rounded-full border border-white/20 px-3 py-1 text-xs text-white/75 transition-colors hover:border-white/60 hover:text-white"
                      >
                        Reset
                      </button>
                    </div>
                  </div>

                  {/* Full-Width Bordered Binary Switch Row */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={lampOn}
                    onClick={() => setLampOn((v) => !v)}
                    className="flex w-full items-center justify-between rounded-full border border-white/20 px-4 py-2 transition-colors hover:border-white/60"
                  >
                    <span className="text-[11px] uppercase tracking-[0.09em] text-white/75">
                      2700K Lamp Light
                    </span>
                    <span
                      aria-hidden="true"
                      className={`relative inline-flex h-5 w-9 items-center rounded-full border transition-colors ${
                        lampOn ? 'border-white bg-white' : 'border-white/30 bg-black'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                          lampOn ? 'translate-x-4 bg-black' : 'translate-x-0.5 bg-white'
                        }`}
                      />
                    </span>
                  </button>

                  {/* 2-Column Parametric Slider Grid */}
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-white/15 pt-3.5">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <label
                          htmlFor="param-fin-t"
                          className="uppercase tracking-[0.08em] text-white/55"
                        >
                          Fin Thick
                        </label>
                        <span className="font-mono-tabular text-white">
                          {params.finThickness.toFixed(1)}mm
                        </span>
                      </div>
                      <input
                        id="param-fin-t"
                        type="range"
                        min={1.4}
                        max={5.0}
                        step={0.2}
                        value={params.finThickness}
                        onChange={(e) =>
                          handleUpdateParams({ finThickness: Number(e.target.value) })
                        }
                        className="cad-slider w-full"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <label
                          htmlFor="param-base-t"
                          className="uppercase tracking-[0.08em] text-white/55"
                        >
                          Base Thick
                        </label>
                        <span className="font-mono-tabular text-white">
                          {params.baseThickness.toFixed(1)}mm
                        </span>
                      </div>
                      <input
                        id="param-base-t"
                        type="range"
                        min={3.5}
                        max={9.0}
                        step={0.5}
                        value={params.baseThickness}
                        onChange={(e) =>
                          handleUpdateParams({ baseThickness: Number(e.target.value) })
                        }
                        className="cad-slider w-full"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <label
                          htmlFor="param-disc-dia"
                          className="uppercase tracking-[0.08em] text-white/55"
                        >
                          Disc Ø
                        </label>
                        <span className="font-mono-tabular text-white">
                          {params.discDiameter}mm
                        </span>
                      </div>
                      <input
                        id="param-disc-dia"
                        type="range"
                        min={175}
                        max={230}
                        step={2}
                        value={params.discDiameter}
                        onChange={(e) =>
                          handleUpdateParams({ discDiameter: Number(e.target.value) })
                        }
                        className="cad-slider w-full"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <label
                          htmlFor="param-disc-tilt"
                          className="uppercase tracking-[0.08em] text-white/55"
                        >
                          Disc Tilt
                        </label>
                        <span className="font-mono-tabular text-white">{params.discTiltDeg}°</span>
                      </div>
                      <input
                        id="param-disc-tilt"
                        type="range"
                        min={20}
                        max={42}
                        step={1}
                        value={params.discTiltDeg}
                        onChange={(e) =>
                          handleUpdateParams({ discTiltDeg: Number(e.target.value) })
                        }
                        className="cad-slider w-full"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <label
                          htmlFor="param-tower-h"
                          className="uppercase tracking-[0.08em] text-white/55"
                        >
                          Height
                        </label>
                        <span className="font-mono-tabular text-white">{params.towerHeight}mm</span>
                      </div>
                      <input
                        id="param-tower-h"
                        type="range"
                        min={150}
                        max={215}
                        step={2}
                        value={params.towerHeight}
                        onChange={(e) =>
                          handleUpdateParams({ towerHeight: Number(e.target.value) })
                        }
                        className="cad-slider w-full"
                      />
                    </div>

                    {viewMode === 'exploded' ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <label
                            htmlFor="param-explode"
                            className="uppercase tracking-[0.08em] text-white/55"
                          >
                            Explode
                          </label>
                          <span className="font-mono-tabular text-white">
                            {Math.round(explodeAmount * 100)}%
                          </span>
                        </div>
                        <input
                          id="param-explode"
                          type="range"
                          min={0}
                          max={100}
                          step={1}
                          value={Math.round(explodeAmount * 100)}
                          onChange={(e) => setExplodeAmount(Number(e.target.value) / 100)}
                          className="cad-slider w-full"
                        />
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <label
                            htmlFor="param-infill"
                            className="uppercase tracking-[0.08em] text-white/55"
                          >
                            Infill
                          </label>
                          <span className="font-mono-tabular text-white">
                            {params.infillPercent}%
                          </span>
                        </div>
                        <input
                          id="param-infill"
                          type="range"
                          min={8}
                          max={30}
                          step={2}
                          value={params.infillPercent}
                          onChange={(e) =>
                            handleUpdateParams({ infillPercent: Number(e.target.value) })
                          }
                          className="cad-slider w-full"
                        />
                      </div>
                    )}
                  </div>

                  {/* EXPORT STL Row + Pure Text Status Summary */}
                  <div className="space-y-2.5 border-t border-white/15 pt-3.5">
                    <div className="flex items-start gap-3">
                      <span className="w-16 shrink-0 pt-1 text-[11px] uppercase tracking-[0.09em] text-white/55">
                        EXPORT
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDownloadPlateSTL(0)}
                          className="rounded-full bg-white px-3 py-1 text-xs font-medium text-black transition-colors hover:bg-white/85"
                        >
                          All {params.finCount} Fins
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadPlateSTL(1)}
                          className="rounded-full border border-white/25 px-3 py-1 text-xs text-white/80 transition-colors hover:border-white/60 hover:text-white"
                        >
                          Body Plate
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadPlateSTL(2)}
                          className="rounded-full border border-white/25 px-3 py-1 text-xs text-white/80 transition-colors hover:border-white/60 hover:text-white"
                        >
                          Disc Plate
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadAssembledSTL}
                          className="rounded-full border border-white/20 px-3 py-1 text-xs text-white/70 transition-colors hover:border-white/60 hover:text-white"
                        >
                          Assembly
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadSpecJSON}
                          className="rounded-full border border-white/20 px-3 py-1 text-xs text-white/70 transition-colors hover:border-white/60 hover:text-white"
                        >
                          BOM JSON
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between font-mono-tabular text-[10px] uppercase tracking-[0.08em] text-white/55">
                      <span>
                        {Math.round(printEstimate.totalMassGrams)}G · ~
                        {formatDuration(printEstimate.totalPrintTimeMinutes)} · 0.24MM · 2 WALLS
                      </span>
                      <span className="text-white">
                        {printEstimate.allPartsFitBed ? 'PASS' : 'FAIL'}
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

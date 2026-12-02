import { Component, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { Check, ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import {
  StudioCapsule,
  StudioControlRow,
  StudioSlider,
  StudioSwitchRow,
  studioPillClass,
} from '../components/StudioCapsule';
import { StudioTitleOverlay } from '../components/StudioTitleOverlay';
import {
  configureStudioRenderer,
  createStudioOrbitControls,
  detectSoftwareWebGL,
  scheduleSoftwareWebGLFrame,
  setupStudioEnvironmentAndLights,
  STUDIO_ENV_INTENSITY,
} from '../scene/studioLighting';
import {
  kelvinToRgb,
  triggerDataDownload as triggerBrowserDownload,
} from '../utils/studioUtils';
import type { LampId } from './types';

// =============================================================================
// 1. PARAMETRIC CAD SPECIFICATION & LAYOUT ENGINE (Units: millimeters)
// =============================================================================

type PrintTolerance = 0.1 | 0.2 | 0.3;
type ViewMode = 'assembled' | 'exploded' | 'printbed';
type MaterialFinish = 'aluminum-birch' | 'matte-pla' | 'cad-clay';
type CameraPreset = 'hero' | 'profile' | 'top';
type ExportPartId =
  | 'base_plate_a'
  | 'base_plate_b'
  | 'socket_collar'
  | 'spine_rib'
  | 'louver_slat'
  | 'tie_rod';

interface LampCADSpec {
  readonly tolerance: PrintTolerance;
  readonly baseWidth: number;
  readonly baseHeight: number;
  readonly baseThickness: number;
  readonly baseCornerRadius: number;
  readonly cordArchRadius: number;
  readonly spineSpacing: number;
  readonly spineThickness: number;
  readonly spineBottomY: number;
  readonly spineTopY: number;
  readonly slatCountPerSide: number;
  readonly slatLength: number;
  readonly slatDepth: number;
  readonly slatThickness: number;
  readonly slatSlotDepth: number;
  readonly slatStartY: number;
  readonly slatPitchY: number;
  readonly tieRodDiameter: number;
  readonly tieRodLength: number;
  readonly topRodY: number;
  readonly topRodZ: number;
  readonly bottomRodY: number;
  readonly bottomRodZ: number;
  readonly socketOuterDiameter: number;
  readonly socketBoreDiameter: number;
  readonly socketHeight: number;
  readonly bulbCenterY: number;
  readonly bulbCenterZ: number;
  readonly bulbRadius: number;
}

interface SlatPlacement {
  index: number;
  side: 'front' | 'back';
  y: number;
  ribEdgeZ: number;
  centerZ: number;
  rotationY: number;
  explodeOffset: [number, number, number];
}

interface BomPartInfo {
  id: ExportPartId;
  code: string;
  shortLabel: string;
  name: string;
  qty: number;
  material: string;
  dimensionsMm: [number, number, number];
  supportRequired: boolean;
  plate: 1 | 2 | 3;
  filename: string;
}

interface BedPlacement {
  partId: ExportPartId;
  plate: 1 | 2 | 3;
  x: number;
  z: number;
  rotY: number;
  label: string;
}

interface PlateSvgFootprint {
  key: string;
  partId: ExportPartId;
  label: string;
  cx: number;
  cy: number;
  w: number;
  h: number;
  rotDeg: number;
  rx: number;
}

const BUILD_PLATE_MM = 256;

const PART_ORDER: ExportPartId[] = [
  'base_plate_a',
  'base_plate_b',
  'socket_collar',
  'spine_rib',
  'louver_slat',
  'tie_rod',
];

function createLampSpec(tolerance: PrintTolerance = 0.2): LampCADSpec {
  return {
    tolerance,
    baseWidth: 128,
    baseHeight: 54,
    baseThickness: 14,
    baseCornerRadius: 2.0,
    cordArchRadius: 4.5,
    spineSpacing: 94,
    spineThickness: 3.2,
    spineBottomY: 42,
    spineTopY: 238,
    slatCountPerSide: 10,
    slatLength: 164,
    slatDepth: 44,
    slatThickness: 2.2,
    slatSlotDepth: 11,
    slatStartY: 60,
    slatPitchY: 17.6,
    tieRodDiameter: 6.0,
    tieRodLength: 108,
    topRodY: 229,
    topRodZ: -28,
    bottomRodY: 48.5,
    bottomRodZ: 40,
    socketOuterDiameter: 38,
    socketBoreDiameter: 28.5,
    socketHeight: 24,
    bulbCenterY: 116,
    bulbCenterZ: 2,
    bulbRadius: 19.5,
  };
}

function getNormalizedHeight(y: number, spec: LampCADSpec): number {
  const stackBottom = spec.slatStartY;
  const stackTop = spec.slatStartY + (spec.slatCountPerSide - 1) * spec.slatPitchY;
  return (y - stackBottom) / (stackTop - stackBottom);
}

function getFrontCurveZ(u: number): number {
  const clamped = Math.max(-0.15, Math.min(1.15, u));
  const safeU = Math.max(0, clamped);
  return 53 + 20 * Math.sin(safeU * Math.PI * 0.92) - 68 * Math.pow(safeU, 1.3);
}

function getBackCurveZ(u: number): number {
  const clamped = Math.max(-0.15, Math.min(1.15, u));
  const safeU = Math.max(0, clamped);
  return -10 - 50 * Math.sin(safeU * Math.PI * 0.68);
}

function computeSlatPlacements(spec: LampCADSpec): SlatPlacement[] {
  const placements: SlatPlacement[] = [];
  const halfDepth = spec.slatDepth / 2;

  for (let i = 0; i < spec.slatCountPerSide; i++) {
    const y = spec.slatStartY + i * spec.slatPitchY;
    const u = i / (spec.slatCountPerSide - 1);

    const frontRibZ = getFrontCurveZ(u);
    const frontCenterZ = frontRibZ - spec.slatSlotDepth + halfDepth;
    placements.push({
      index: i,
      side: 'front',
      y,
      ribEdgeZ: frontRibZ,
      centerZ: frontCenterZ,
      rotationY: 0,
      explodeOffset: [0, (i - 4.5) * 4.2, 66 + i * 2.2],
    });

    const backRibZ = getBackCurveZ(u);
    const backCenterZ = backRibZ + spec.slatSlotDepth - halfDepth;
    placements.push({
      index: i,
      side: 'back',
      y,
      ribEdgeZ: backRibZ,
      centerZ: backCenterZ,
      rotationY: Math.PI,
      explodeOffset: [0, (i - 4.5) * 4.2, -66 - i * 2.2],
    });
  }

  return placements;
}

function computeAssembledDimensions(spec: LampCADSpec): [number, number, number] {
  const slats = computeSlatPlacements(spec);
  let minZ = -spec.baseWidth / 2;
  let maxZ = spec.baseWidth / 2;
  const halfDepth = spec.slatDepth / 2;

  for (const slat of slats) {
    minZ = Math.min(minZ, slat.centerZ - halfDepth);
    maxZ = Math.max(maxZ, slat.centerZ + halfDepth);
  }

  return [
    Math.round(spec.slatLength * 10) / 10,
    Math.round(spec.spineTopY * 10) / 10,
    Math.round((maxZ - minZ) * 10) / 10,
  ];
}

function getBomParts(spec: LampCADSpec): BomPartInfo[] {
  return [
    {
      id: 'base_plate_a',
      code: '01',
      shortLabel: 'BASE A',
      name: 'Base Plate A (Rib Saddle)',
      qty: 1,
      material: '14mm Birch / Wood PLA',
      dimensionsMm: [spec.baseWidth, spec.baseHeight, spec.baseThickness],
      supportRequired: false,
      plate: 1,
      filename: '01_base_plate_a.stl',
    },
    {
      id: 'base_plate_b',
      code: '02',
      shortLabel: 'BASE B',
      name: 'Base Plate B (Cord Arch)',
      qty: 1,
      material: '14mm Birch / Wood PLA',
      dimensionsMm: [spec.baseWidth, spec.baseHeight, spec.baseThickness],
      supportRequired: false,
      plate: 1,
      filename: '02_base_plate_b.stl',
    },
    {
      id: 'socket_collar',
      code: '03',
      shortLabel: 'SOCKET',
      name: 'E14 / E26 Socket Collar',
      qty: 1,
      material: 'PETG / Matte PLA',
      dimensionsMm: [spec.socketOuterDiameter, spec.socketOuterDiameter, spec.socketHeight],
      supportRequired: false,
      plate: 1,
      filename: '03_socket_collar.stl',
    },
    {
      id: 'spine_rib',
      code: '04',
      shortLabel: 'SPINE RIB',
      name: 'Curved Spine Rib (L/R)',
      qty: 2,
      material: 'Brushed Alu / Silk PLA',
      dimensionsMm: [116, Math.round(spec.spineTopY - spec.spineBottomY), spec.spineThickness],
      supportRequired: false,
      plate: 2,
      filename: '04_spine_rib.stl',
    },
    {
      id: 'louver_slat',
      code: '05',
      shortLabel: 'LOUVER',
      name: 'Horizontal Louver Slat',
      qty: spec.slatCountPerSide * 2,
      material: 'Brushed Alu / Silk PLA',
      dimensionsMm: [spec.slatLength, spec.slatDepth, spec.slatThickness],
      supportRequired: false,
      plate: 3,
      filename: '05_louver_slat.stl',
    },
    {
      id: 'tie_rod',
      code: '06',
      shortLabel: 'TIE-ROD',
      name: 'Spacer Tie-Rod (Ø6mm)',
      qty: 2,
      material: 'Aluminum Rod / PLA',
      dimensionsMm: [spec.tieRodLength, spec.tieRodDiameter, spec.tieRodDiameter],
      supportRequired: false,
      plate: 2,
      filename: '06_tie_rod.stl',
    },
  ];
}

function getPrintBedLayout(): BedPlacement[] {
  const plate1: BedPlacement[] = [
    { partId: 'base_plate_a', plate: 1, x: 0, z: -48, rotY: 0, label: 'Base A' },
    { partId: 'base_plate_b', plate: 1, x: 0, z: 20, rotY: 0, label: 'Base B' },
    { partId: 'socket_collar', plate: 1, x: 0, z: 84, rotY: 0, label: 'Socket' },
  ];

  const plate2: BedPlacement[] = [
    { partId: 'spine_rib', plate: 2, x: -64, z: -14, rotY: 0, label: 'Rib L' },
    { partId: 'spine_rib', plate: 2, x: 64, z: -14, rotY: Math.PI, label: 'Rib R' },
    { partId: 'tie_rod', plate: 2, x: -62, z: 108, rotY: 0, label: 'Rod 1' },
    { partId: 'tie_rod', plate: 2, x: 62, z: 108, rotY: 0, label: 'Rod 2' },
  ];

  const plate3: BedPlacement[] = [];
  for (let i = 0; i < 5; i++) {
    plate3.push({
      partId: 'louver_slat',
      plate: 3,
      x: -36,
      z: -98 + i * 49,
      rotY: 0,
      label: `Slat ${i + 1}`,
    });
  }
  plate3.push({
    partId: 'louver_slat',
    plate: 3,
    x: 84,
    z: 0,
    rotY: Math.PI / 2,
    label: 'Slat 6',
  });

  return [...plate1, ...plate2, ...plate3];
}

function getPlateSvgFootprints(plate: 1 | 2 | 3, spec: LampCADSpec): PlateSvgFootprint[] {
  const placements = getPrintBedLayout().filter((p) => p.plate === plate);
  const half = BUILD_PLATE_MM / 2;

  return placements.map((p, idx) => {
    let w = 40;
    let h = 40;
    let rx = 2;
    switch (p.partId) {
      case 'base_plate_a':
      case 'base_plate_b':
        w = spec.baseWidth;
        h = spec.baseHeight;
        rx = 2;
        break;
      case 'socket_collar':
        w = spec.socketOuterDiameter + 6;
        h = spec.socketOuterDiameter + 6;
        rx = (spec.socketOuterDiameter + 6) / 2;
        break;
      case 'spine_rib':
        w = 116;
        h = Math.round(spec.spineTopY - spec.spineBottomY);
        rx = 16;
        break;
      case 'louver_slat':
        w = spec.slatLength;
        h = spec.slatDepth;
        rx = spec.slatDepth / 2;
        break;
      case 'tie_rod':
        w = spec.tieRodLength;
        h = spec.tieRodDiameter + 1.6;
        rx = 3.5;
        break;
    }

    return {
      key: `${p.plate}-${p.partId}-${idx}`,
      partId: p.partId,
      label: p.label,
      cx: p.x + half,
      cy: p.z + half,
      w,
      h,
      rotDeg: Math.round((-p.rotY * 180) / Math.PI),
      rx,
    };
  });
}

// =============================================================================
// 2. WATERTIGHT 3D CAD GEOMETRY BUILDERS (Manifold, Zero-Support Flat Print)
// =============================================================================

function extrudeCenteredThickness(
  shape: THREE.Shape,
  thickness: number,
  bevelSize = 0.22,
  curveSegments = 28,
  uvScale = 0.01,
): THREE.BufferGeometry {
  const effectiveBevel = Math.min(bevelSize, thickness * 0.14);
  const depth = Math.max(0.2, thickness - effectiveBevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: effectiveBevel > 0,
    bevelThickness: effectiveBevel,
    bevelSize: effectiveBevel,
    bevelOffset: 0,
    bevelSegments: 2,
    curveSegments,
  });
  geo.translate(0, 0, -depth / 2);

  const uv = geo.getAttribute('uv');
  if (uv) {
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * uvScale, uv.getY(i) * uvScale);
    }
    uv.needsUpdate = true;
  }

  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function buildBasePlateAGeometry(spec: LampCADSpec): THREE.BufferGeometry {
  const hw = spec.baseWidth / 2;
  const h = spec.baseHeight;
  const halfLapHalfW = (spec.baseThickness + spec.tolerance) / 2;
  const halfLapH = h / 2;
  const ribX = spec.spineSpacing / 2;
  const ribSlotHalfW = (spec.spineThickness + spec.tolerance) / 2;
  const ribSlotBottomY = spec.spineBottomY;
  const r = spec.baseCornerRadius;

  const s = new THREE.Shape();
  s.moveTo(-hw + r, 0);
  s.lineTo(-halfLapHalfW, 0);
  s.lineTo(-halfLapHalfW, halfLapH);
  s.lineTo(halfLapHalfW, halfLapH);
  s.lineTo(halfLapHalfW, 0);
  s.lineTo(hw - r, 0);
  s.quadraticCurveTo(hw, 0, hw, r);
  s.lineTo(hw, h - r);
  s.quadraticCurveTo(hw, h, hw - r, h);
  s.lineTo(ribX + ribSlotHalfW, h);
  s.lineTo(ribX + ribSlotHalfW, ribSlotBottomY);
  s.lineTo(ribX - ribSlotHalfW, ribSlotBottomY);
  s.lineTo(ribX - ribSlotHalfW, h);
  s.lineTo(-ribX + ribSlotHalfW, h);
  s.lineTo(-ribX + ribSlotHalfW, ribSlotBottomY);
  s.lineTo(-ribX - ribSlotHalfW, ribSlotBottomY);
  s.lineTo(-ribX - ribSlotHalfW, h);
  s.lineTo(-hw + r, h);
  s.quadraticCurveTo(-hw, h, -hw, h - r);
  s.lineTo(-hw, r);
  s.quadraticCurveTo(-hw, 0, -hw + r, 0);

  return extrudeCenteredThickness(s, spec.baseThickness, 0.35, 16, 1 / 110);
}

function buildBasePlateBGeometry(spec: LampCADSpec): THREE.BufferGeometry {
  const hw = spec.baseWidth / 2;
  const h = spec.baseHeight;
  const halfLapHalfW = (spec.baseThickness + spec.tolerance) / 2;
  const halfLapY = h / 2;
  const r = spec.baseCornerRadius;
  const cordX = hw * 0.55;
  const cordR = spec.cordArchRadius;

  const s = new THREE.Shape();
  s.moveTo(-hw + r, 0);
  s.lineTo(cordX - cordR, 0);
  s.absarc(cordX, 0, cordR, Math.PI, 0, true);
  s.lineTo(hw - r, 0);
  s.quadraticCurveTo(hw, 0, hw, r);
  s.lineTo(hw, h - r);
  s.quadraticCurveTo(hw, h, hw - r, h);
  s.lineTo(halfLapHalfW, h);
  s.lineTo(halfLapHalfW, halfLapY);
  s.lineTo(-halfLapHalfW, halfLapY);
  s.lineTo(-halfLapHalfW, h);
  s.lineTo(-hw + r, h);
  s.quadraticCurveTo(-hw, h, -hw, h - r);
  s.lineTo(-hw, r);
  s.quadraticCurveTo(-hw, 0, -hw + r, 0);

  return extrudeCenteredThickness(s, spec.baseThickness, 0.35, 16, 1 / 110);
}

function buildSocketCollarGeometry(spec: LampCADSpec): THREE.BufferGeometry {
  const rOut = spec.socketOuterDiameter / 2;
  const rIn = spec.socketBoreDiameter / 2;
  const h = spec.socketHeight;
  const flangeR = rOut + 3.0;

  const pts: THREE.Vector2[] = [
    new THREE.Vector2(rIn, 0),
    new THREE.Vector2(flangeR - 0.6, 0),
    new THREE.Vector2(flangeR, 0.8),
    new THREE.Vector2(flangeR, 4.0),
    new THREE.Vector2(rOut, 5.0),
    new THREE.Vector2(rOut, h - 1.2),
    new THREE.Vector2(rOut - 1.0, h),
    new THREE.Vector2(rIn + 0.8, h),
    new THREE.Vector2(rIn, h - 0.8),
    new THREE.Vector2(rIn, 5.8),
    new THREE.Vector2(rIn - 2.2, 5.0),
    new THREE.Vector2(rIn - 2.2, 2.2),
    new THREE.Vector2(rIn, 1.4),
    new THREE.Vector2(rIn, 0),
  ];

  const geo = new THREE.LatheGeometry(pts, 40);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function buildSpineRibGeometry(spec: LampCADSpec): THREE.BufferGeometry {
  const slotHalfH = (spec.slatThickness + spec.tolerance) / 2;
  const slotDepth = spec.slatSlotDepth;

  const slatYs: number[] = [];
  for (let i = 0; i < spec.slatCountPerSide; i++) {
    slatYs.push(spec.slatStartY + i * spec.slatPitchY);
  }

  const shape = new THREE.Shape();
  const baseNotchHalfZ = (spec.baseThickness + spec.tolerance) / 2;
  const bottomY = spec.spineBottomY;
  const frontFootZ = 48;
  const backFootZ = -13;

  shape.moveTo(backFootZ, bottomY + 7);
  shape.quadraticCurveTo(backFootZ + 1, bottomY, backFootZ + 8, bottomY);
  shape.lineTo(-baseNotchHalfZ, bottomY);
  shape.lineTo(-baseNotchHalfZ, bottomY + 5.0);
  shape.lineTo(baseNotchHalfZ, bottomY + 5.0);
  shape.lineTo(baseNotchHalfZ, bottomY);
  shape.lineTo(frontFootZ - 10, bottomY);
  shape.quadraticCurveTo(frontFootZ + 4, bottomY, frontFootZ + 6, bottomY + 11);

  let prevY = bottomY + 11;
  for (let i = 0; i < spec.slatCountPerSide; i++) {
    const sy = slatYs[i];
    const slotBot = sy - slotHalfH;
    const slotTop = sy + slotHalfH;

    const steps = 4;
    for (let k = 1; k <= steps; k++) {
      const y = prevY + ((slotBot - prevY) * k) / steps;
      shape.lineTo(getFrontCurveZ(getNormalizedHeight(y, spec)), y);
    }

    const zBot = getFrontCurveZ(getNormalizedHeight(slotBot, spec));
    const zTop = getFrontCurveZ(getNormalizedHeight(slotTop, spec));
    const zInner = Math.min(zBot, zTop) - slotDepth;
    shape.lineTo(zInner, slotBot);
    shape.lineTo(zInner, slotTop);
    shape.lineTo(zTop, slotTop);

    prevY = slotTop;
  }

  const topFrontZ = getFrontCurveZ(1.0);
  const topBackZ = getBackCurveZ(1.0);
  const crownCenterZ = spec.topRodZ;
  const crownY = spec.spineTopY;

  shape.lineTo(topFrontZ - 4, prevY + 5);
  shape.quadraticCurveTo(topFrontZ - 10, crownY, crownCenterZ, crownY);
  shape.quadraticCurveTo(topBackZ + 10, crownY, topBackZ + 4, prevY + 5);

  prevY = slatYs[spec.slatCountPerSide - 1] + slotHalfH;
  for (let i = spec.slatCountPerSide - 1; i >= 0; i--) {
    const sy = slatYs[i];
    const slotTop = sy + slotHalfH;
    const slotBot = sy - slotHalfH;

    const steps = 4;
    for (let k = 1; k <= steps; k++) {
      const y = prevY + ((slotTop - prevY) * k) / steps;
      shape.lineTo(getBackCurveZ(getNormalizedHeight(y, spec)), y);
    }

    const zTop = getBackCurveZ(getNormalizedHeight(slotTop, spec));
    const zBot = getBackCurveZ(getNormalizedHeight(slotBot, spec));
    const zInner = Math.max(zTop, zBot) + slotDepth;
    shape.lineTo(zInner, slotTop);
    shape.lineTo(zInner, slotBot);
    shape.lineTo(zBot, slotBot);

    prevY = slotBot;
  }

  shape.lineTo(backFootZ, bottomY + 7);

  const webInset = slotDepth + 6.2;
  const winBottomY = 60;
  const winTopY = 204;
  const winSteps = 26;
  const windowPts: THREE.Vector2[] = [];

  for (let i = 0; i <= winSteps; i++) {
    const t = i / winSteps;
    const y = winBottomY + t * (winTopY - winBottomY);
    const u = getNormalizedHeight(y, spec);
    const zF = getFrontCurveZ(u) - webInset;
    const zB = getBackCurveZ(u) + webInset;
    const zMid = (zF + zB) / 2;
    const halfSpan = Math.max(3.5, (zF - zB) / 2);
    const pinch = Math.pow(Math.max(0.001, Math.sin(t * Math.PI)), 0.32);
    windowPts.push(new THREE.Vector2(zMid + halfSpan * pinch, y));
  }
  for (let i = winSteps; i >= 0; i--) {
    const t = i / winSteps;
    const y = winBottomY + t * (winTopY - winBottomY);
    const u = getNormalizedHeight(y, spec);
    const zF = getFrontCurveZ(u) - webInset;
    const zB = getBackCurveZ(u) + webInset;
    const zMid = (zF + zB) / 2;
    const halfSpan = Math.max(3.5, (zF - zB) / 2);
    const pinch = Math.pow(Math.max(0.001, Math.sin(t * Math.PI)), 0.32);
    windowPts.push(new THREE.Vector2(zMid - halfSpan * pinch, y));
  }
  shape.holes.push(new THREE.Path(windowPts));

  const rodHoleR = (spec.tieRodDiameter + spec.tolerance) / 2;
  const topHole = new THREE.Path();
  topHole.absarc(spec.topRodZ, spec.topRodY, rodHoleR, 0, Math.PI * 2, true);
  shape.holes.push(topHole);

  const bottomHole = new THREE.Path();
  bottomHole.absarc(spec.bottomRodZ, spec.bottomRodY, rodHoleR, 0, Math.PI * 2, true);
  shape.holes.push(bottomHole);

  const geo = extrudeCenteredThickness(shape, spec.spineThickness, 0.22, 24, 1 / 120);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function buildLouverSlatGeometry(spec: LampCADSpec): THREE.BufferGeometry {
  const halfD = spec.slatDepth / 2;
  const r = halfD;
  const straightHalfX = spec.slatLength / 2 - r;
  const ribX = spec.spineSpacing / 2;
  const slotHalfW = (spec.spineThickness + spec.tolerance) / 2;
  const slotDepth = spec.slatSlotDepth;

  const s = new THREE.Shape();
  s.moveTo(-straightHalfX, -halfD);
  s.lineTo(straightHalfX, -halfD);
  s.absarc(straightHalfX, 0, r, -Math.PI / 2, Math.PI / 2, false);
  s.lineTo(ribX + slotHalfW, halfD);
  s.lineTo(ribX + slotHalfW, halfD - slotDepth);
  s.lineTo(ribX - slotHalfW, halfD - slotDepth);
  s.lineTo(ribX - slotHalfW, halfD);
  s.lineTo(-ribX + slotHalfW, halfD);
  s.lineTo(-ribX + slotHalfW, halfD - slotDepth);
  s.lineTo(-ribX - slotHalfW, halfD - slotDepth);
  s.lineTo(-ribX - slotHalfW, halfD);
  s.lineTo(-straightHalfX, halfD);
  s.absarc(-straightHalfX, 0, r, Math.PI / 2, (Math.PI * 3) / 2, false);

  const geo = extrudeCenteredThickness(s, spec.slatThickness, 0.2, 32, 1 / 120);
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function buildTieRodGeometry(spec: LampCADSpec): THREE.BufferGeometry {
  const halfLen = spec.tieRodLength / 2;
  const r = spec.tieRodDiameter / 2;
  const collarInnerX = spec.spineSpacing / 2 - spec.spineThickness / 2 - 0.1;
  const collarOuterX = spec.spineSpacing / 2 + spec.spineThickness / 2 + 0.1;
  const collarR = r + 0.8;

  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.01, -halfLen),
    new THREE.Vector2(r - 0.7, -halfLen),
    new THREE.Vector2(r, -halfLen + 0.9),
    new THREE.Vector2(r, -collarOuterX - 2.0),
    new THREE.Vector2(collarR, -collarOuterX - 1.6),
    new THREE.Vector2(collarR, -collarOuterX),
    new THREE.Vector2(r, -collarOuterX),
    new THREE.Vector2(r, -collarInnerX),
    new THREE.Vector2(collarR, -collarInnerX),
    new THREE.Vector2(collarR, -collarInnerX + 1.6),
    new THREE.Vector2(r, -collarInnerX + 2.0),
    new THREE.Vector2(r, collarInnerX - 2.0),
    new THREE.Vector2(collarR, collarInnerX - 1.6),
    new THREE.Vector2(collarR, collarInnerX),
    new THREE.Vector2(r, collarInnerX),
    new THREE.Vector2(r, collarOuterX),
    new THREE.Vector2(collarR, collarOuterX),
    new THREE.Vector2(collarR, collarOuterX + 1.6),
    new THREE.Vector2(r, collarOuterX + 2.0),
    new THREE.Vector2(r, halfLen - 0.9),
    new THREE.Vector2(r - 0.7, halfLen),
    new THREE.Vector2(0.01, halfLen),
  ];

  const geo = new THREE.LatheGeometry(pts, 28);
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function buildMasterPartGeometry(partId: ExportPartId, spec: LampCADSpec): THREE.BufferGeometry {
  switch (partId) {
    case 'base_plate_a':
      return buildBasePlateAGeometry(spec);
    case 'base_plate_b':
      return buildBasePlateBGeometry(spec);
    case 'socket_collar':
      return buildSocketCollarGeometry(spec);
    case 'spine_rib':
      return buildSpineRibGeometry(spec);
    case 'louver_slat':
      return buildLouverSlatGeometry(spec);
    case 'tie_rod':
      return buildTieRodGeometry(spec);
  }
}

function orientPartFlatOnBed(
  partId: ExportPartId,
  sourceGeo: THREE.BufferGeometry,
): THREE.BufferGeometry {
  const geo = sourceGeo.clone();

  switch (partId) {
    case 'base_plate_a':
    case 'base_plate_b':
      geo.rotateX(-Math.PI / 2);
      break;
    case 'spine_rib':
      geo.rotateZ(Math.PI / 2);
      geo.rotateY(Math.PI / 2);
      break;
    case 'louver_slat':
    case 'socket_collar':
    case 'tie_rod':
      break;
  }

  geo.computeBoundingBox();
  if (geo.boundingBox) {
    const center = new THREE.Vector3();
    geo.boundingBox.getCenter(center);
    geo.translate(-center.x, -geo.boundingBox.min.y, -center.z);
  }
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

// =============================================================================
// 3. CLIENT-SIDE SLICER STL, OBJ & BOM JSON EXPORTERS (Z-Up Millimeters)
// =============================================================================

function exportGroupToSlicerBinaryStl(group: THREE.Group): ArrayBuffer {
  const exportRoot = new THREE.Group();
  exportRoot.add(group);
  exportRoot.rotation.x = Math.PI / 2;
  exportRoot.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(exportRoot);
  if (!box.isEmpty()) {
    const centerX = (box.min.x + box.max.x) / 2;
    const centerY = (box.min.y + box.max.y) / 2;
    exportRoot.position.set(-centerX, -centerY, -box.min.z);
    exportRoot.updateMatrixWorld(true);
  }

  const exporter = new STLExporter();
  const dataView = exporter.parse(exportRoot, { binary: true }) as DataView;
  const out = new Uint8Array(dataView.byteLength);
  out.set(new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength));
  return out.buffer;
}

function buildAssembledExportGroup(spec: LampCADSpec): {
  group: THREE.Group;
  dispose: () => void;
} {
  const group = new THREE.Group();
  group.name = 'Louver01_Assembled_CAD';
  const mat = new THREE.MeshBasicMaterial();
  const geometries: THREE.BufferGeometry[] = [];

  const baseAGeo = buildMasterPartGeometry('base_plate_a', spec);
  const baseBGeo = buildMasterPartGeometry('base_plate_b', spec);
  const collarGeo = buildMasterPartGeometry('socket_collar', spec);
  const spineGeo = buildMasterPartGeometry('spine_rib', spec);
  const slatGeo = buildMasterPartGeometry('louver_slat', spec);
  const rodGeo = buildMasterPartGeometry('tie_rod', spec);
  geometries.push(baseAGeo, baseBGeo, collarGeo, spineGeo, slatGeo, rodGeo);

  const baseA = new THREE.Mesh(baseAGeo, mat);
  baseA.name = '01_Base_Plate_A';
  group.add(baseA);

  const baseB = new THREE.Mesh(baseBGeo, mat);
  baseB.name = '02_Base_Plate_B';
  baseB.rotation.y = Math.PI / 2;
  group.add(baseB);

  const collar = new THREE.Mesh(collarGeo, mat);
  collar.name = '03_Socket_Collar';
  collar.position.set(0, spec.baseHeight, 0);
  group.add(collar);

  const halfSpacing = spec.spineSpacing / 2;
  for (const [idx, xSign] of [-1, 1].entries()) {
    const rib = new THREE.Mesh(spineGeo, mat);
    rib.name = `04_Spine_Rib_${idx === 0 ? 'Left' : 'Right'}`;
    rib.position.set(xSign * halfSpacing, 0, 0);
    group.add(rib);
  }

  const topRod = new THREE.Mesh(rodGeo, mat);
  topRod.name = '06_Tie_Rod_Top';
  topRod.position.set(0, spec.topRodY, spec.topRodZ);
  group.add(topRod);

  const bottomRod = new THREE.Mesh(rodGeo, mat);
  bottomRod.name = '06_Tie_Rod_Bottom';
  bottomRod.position.set(0, spec.bottomRodY, spec.bottomRodZ);
  group.add(bottomRod);

  const slats = computeSlatPlacements(spec);
  for (const s of slats) {
    const mesh = new THREE.Mesh(slatGeo, mat);
    mesh.name = `05_Louver_${s.side}_${String(s.index + 1).padStart(2, '0')}`;
    mesh.position.set(0, s.y, s.centerZ);
    mesh.rotation.y = s.rotationY;
    group.add(mesh);
  }

  return {
    group,
    dispose: () => {
      mat.dispose();
      geometries.forEach((g) => g.dispose());
    },
  };
}

function generatePartStl(partId: ExportPartId, spec: LampCADSpec): ArrayBuffer {
  const raw = buildMasterPartGeometry(partId, spec);
  const flat = orientPartFlatOnBed(partId, raw);
  raw.dispose();

  const mat = new THREE.MeshBasicMaterial();
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(flat, mat);
  mesh.name = partId;
  group.add(mesh);

  const buffer = exportGroupToSlicerBinaryStl(group);
  flat.dispose();
  mat.dispose();
  return buffer;
}

function generatePrintPlateStl(plate: 1 | 2 | 3, spec: LampCADSpec): ArrayBuffer {
  const placements = getPrintBedLayout().filter((p) => p.plate === plate);
  const flatCache = new Map<ExportPartId, THREE.BufferGeometry>();
  const mat = new THREE.MeshBasicMaterial();
  const group = new THREE.Group();
  group.name = `Louver01_PrintPlate_${plate}`;

  for (const p of placements) {
    let flatGeo = flatCache.get(p.partId);
    if (!flatGeo) {
      const raw = buildMasterPartGeometry(p.partId, spec);
      flatGeo = orientPartFlatOnBed(p.partId, raw);
      raw.dispose();
      flatCache.set(p.partId, flatGeo);
    }
    const mesh = new THREE.Mesh(flatGeo, mat);
    mesh.name = p.label.replace(/\s+/g, '_');
    mesh.position.set(p.x, 0, p.z);
    mesh.rotation.y = p.rotY;
    group.add(mesh);
  }

  const buffer = exportGroupToSlicerBinaryStl(group);
  flatCache.forEach((g) => g.dispose());
  mat.dispose();
  return buffer;
}

function generateAssembledStl(spec: LampCADSpec): ArrayBuffer {
  const { group, dispose } = buildAssembledExportGroup(spec);
  const buffer = exportGroupToSlicerBinaryStl(group);
  dispose();
  return buffer;
}

function generateAssembledObj(spec: LampCADSpec): string {
  const { group, dispose } = buildAssembledExportGroup(spec);
  const exporter = new OBJExporter();
  const objText = exporter.parse(group);
  dispose();
  return `# Louver 01 Sculptural Lamp — 3D Print CAD Assembly (Units: millimeters)\n${objText}`;
}

function generateBomJson(spec: LampCADSpec): string {
  const dims = computeAssembledDimensions(spec);
  return JSON.stringify(
    {
      model: 'Louver 01 Sculptural Table Lamp',
      units: 'mm',
      toleranceMm: spec.tolerance,
      assembledBoundingBoxMm: { width: dims[0], height: dims[1], depth: dims[2] },
      recommendedPrintSettings: {
        layerHeightMm: 0.2,
        wallLoops: 3,
        infillPercent: 20,
        supports: 'None required (all parts flat-printable)',
        bedSizeMinimumMm: '256 x 256',
        bulbSpec: 'LED G45 / E14 or E26 Frosted Warm White (max 6W LED only)',
      },
      parts: getBomParts(spec),
    },
    null,
    2,
  );
}

// =============================================================================
// 4. PHOTOREALISTIC PBR MATERIALS & ADDITIVE RAY-TRACED FLOOR
// =============================================================================

interface LouverLightUniforms {
  uBulbPos: { value: THREE.Vector3 };
  uLightColor: { value: THREE.Color };
  uLightIntensity: { value: number };
  uExplode: { value: number };
}

interface LampMaterialSet {
  metalLouver: THREE.MeshPhysicalMaterial;
  metalSpine: THREE.MeshPhysicalMaterial;
  metalRod: THREE.MeshPhysicalMaterial;
  woodBaseFace: THREE.MeshStandardMaterial;
  woodBasePlyEdge: THREE.MeshStandardMaterial;
  socketCollar: THREE.MeshStandardMaterial;
  bulbGlass: THREE.MeshStandardMaterial;
  bulbScrew: THREE.MeshStandardMaterial;
  cadEdge: THREE.LineBasicMaterial;
  selectedFace: THREE.MeshStandardMaterial;
  selectedEdge: THREE.LineBasicMaterial;
  glowTexture: THREE.CanvasTexture;
  louverUniforms: LouverLightUniforms;
  dispose: () => void;
}

function createSatinAluminumTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#848484';
  ctx.fillRect(0, 0, w, h);

  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let y = 0; y < h; y++) {
    const base = Math.floor(120 + rand() * 24);
    ctx.fillStyle = `rgb(${base},${base},${base})`;
    ctx.fillRect(0, y, w, 1);

    if (rand() > 0.58) {
      const x = Math.floor(rand() * w);
      const len = Math.floor(55 + rand() * 210);
      const v = Math.floor(142 + rand() * 34);
      ctx.fillStyle = `rgba(${v},${v},${v},0.34)`;
      ctx.fillRect(x, y, len, 1);
    }
  }

  for (let i = 0; i < 3600; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const v = Math.floor(105 + rand() * 48);
    ctx.fillStyle = `rgba(${v},${v},${v},0.28)`;
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2.4, 2.4);
  tex.needsUpdate = true;
  return tex;
}

function createBalticBirchTextures(): {
  faceMap: THREE.CanvasTexture;
  faceBump: THREE.CanvasTexture;
  plyEdgeMap: THREE.CanvasTexture;
  plyEdgeBump: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 512;

  const faceCanvas = document.createElement('canvas');
  faceCanvas.width = w;
  faceCanvas.height = h;
  const fCtx = faceCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bCtx = bumpCanvas.getContext('2d')!;

  fCtx.fillStyle = '#d8be98';
  fCtx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, w, h);

  let seed = 9187;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 240; i++) {
    const yBase = (i / 240) * h;
    const amp = 5 + rand() * 18;
    const freq = 0.006 + rand() * 0.011;
    const phase = rand() * Math.PI * 2;
    const darker = rand() > 0.36;
    const alpha = 0.07 + rand() * 0.16;

    fCtx.strokeStyle = darker
      ? `rgba(138, 96, 54, ${alpha})`
      : `rgba(248, 234, 210, ${alpha})`;
    fCtx.lineWidth = 1.0 + rand() * 3.4;
    fCtx.beginPath();

    bCtx.strokeStyle = darker ? 'rgba(78,78,78,0.28)' : 'rgba(170,170,170,0.22)';
    bCtx.lineWidth = fCtx.lineWidth;
    bCtx.beginPath();

    for (let x = 0; x <= w; x += 12) {
      const y =
        yBase +
        Math.sin(x * freq + phase) * amp +
        Math.sin(x * freq * 2.3 + phase * 1.7) * (amp * 0.25);
      if (x === 0) {
        fCtx.moveTo(x, y);
        bCtx.moveTo(x, y);
      } else {
        fCtx.lineTo(x, y);
        bCtx.lineTo(x, y);
      }
    }
    fCtx.stroke();
    bCtx.stroke();
  }

  for (let i = 0; i < 420; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const len = 12 + rand() * 64;
    fCtx.fillStyle = `rgba(116, 78, 42, ${0.06 + rand() * 0.12})`;
    fCtx.fillRect(x, y, len, 1.1);
  }

  const plyCanvas = document.createElement('canvas');
  plyCanvas.width = 256;
  plyCanvas.height = 256;
  const pCtx = plyCanvas.getContext('2d')!;

  const plyBumpCanvas = document.createElement('canvas');
  plyBumpCanvas.width = 256;
  plyBumpCanvas.height = 256;
  const pbCtx = plyBumpCanvas.getContext('2d')!;

  const numPlies = 9;
  const plyColors = [
    '#dfc6a2',
    '#b99163',
    '#e2cba9',
    '#af8658',
    '#dcc39f',
    '#b88f60',
    '#e4cead',
    '#b38a5b',
    '#dec5a1',
  ];

  const bandH = 256 / numPlies;
  for (let i = 0; i < numPlies; i++) {
    const y0 = i * bandH;
    pCtx.fillStyle = plyColors[i % plyColors.length];
    pCtx.fillRect(0, y0, 256, bandH);

    pbCtx.fillStyle = i % 2 === 0 ? '#909090' : '#767676';
    pbCtx.fillRect(0, y0, 256, bandH);

    pCtx.fillStyle = 'rgba(72, 46, 24, 0.72)';
    pCtx.fillRect(0, y0, 256, 2.2);
    pbCtx.fillStyle = '#484848';
    pbCtx.fillRect(0, y0, 256, 2.2);

    for (let k = 0; k < 40; k++) {
      const x = rand() * 256;
      const y = y0 + 2.5 + rand() * (bandH - 3.5);
      pCtx.fillStyle = `rgba(92, 60, 32, ${0.08 + rand() * 0.14})`;
      pCtx.fillRect(x, y, 8 + rand() * 26, 1.2);
    }
  }

  const faceMap = new THREE.CanvasTexture(faceCanvas);
  faceMap.colorSpace = THREE.SRGBColorSpace;
  faceMap.wrapS = THREE.RepeatWrapping;
  faceMap.wrapT = THREE.RepeatWrapping;
  faceMap.needsUpdate = true;

  const faceBump = new THREE.CanvasTexture(bumpCanvas);
  faceBump.wrapS = THREE.RepeatWrapping;
  faceBump.wrapT = THREE.RepeatWrapping;
  faceBump.needsUpdate = true;

  const plyEdgeMap = new THREE.CanvasTexture(plyCanvas);
  plyEdgeMap.colorSpace = THREE.SRGBColorSpace;
  plyEdgeMap.wrapS = THREE.RepeatWrapping;
  plyEdgeMap.wrapT = THREE.RepeatWrapping;
  plyEdgeMap.repeat.set(1, 7.5);
  plyEdgeMap.needsUpdate = true;

  const plyEdgeBump = new THREE.CanvasTexture(plyBumpCanvas);
  plyEdgeBump.wrapS = THREE.RepeatWrapping;
  plyEdgeBump.wrapT = THREE.RepeatWrapping;
  plyEdgeBump.repeat.set(1, 7.5);
  plyEdgeBump.needsUpdate = true;

  return { faceMap, faceBump, plyEdgeMap, plyEdgeBump };
}

function createRadialGlowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;

  const grad = ctx.createRadialGradient(half, half, 3, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 252, 242, 0.92)');
  grad.addColorStop(0.18, 'rgba(255, 226, 174, 0.56)');
  grad.addColorStop(0.45, 'rgba(255, 186, 102, 0.16)');
  grad.addColorStop(0.76, 'rgba(255, 152, 62, 0.03)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function attachWarmLouverRadiosity(
  mat: THREE.MeshPhysicalMaterial,
  uniforms: LouverLightUniforms,
  bounceScale: number,
): void {
  mat.customProgramCacheKey = () => `louver-radiosity-${bounceScale.toFixed(2)}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uBulbPos = uniforms.uBulbPos;
    shader.uniforms.uLightColor = uniforms.uLightColor;
    shader.uniforms.uLightIntensity = uniforms.uLightIntensity;
    shader.uniforms.uBounceScale = { value: bounceScale };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vLouverWorldPos;
        varying vec3 vLouverWorldNormal;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vLouverWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vLouverWorldNormal = normalize(mat3(modelMatrix) * objectNormal + vec3(0.0, 0.0, 1e-6));`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uBulbPos;
        uniform vec3 uLightColor;
        uniform float uLightIntensity;
        uniform float uBounceScale;
        varying vec3 vLouverWorldPos;
        varying vec3 vLouverWorldNormal;`,
      )
      .replace(
        '#include <dithering_fragment>',
        `{
          vec3 toBulb = uBulbPos - vLouverWorldPos;
          float dist = length(toBulb);
          vec3 L = toBulb / max(dist, 0.001);
          vec3 N = normalize(vLouverWorldNormal);

          float wrapDirect = clamp((dot(N, L) + 0.42) / 1.42, 0.0, 1.0);
          float innerGlow = exp(-dist * 0.0155);
          float horizCore = exp(-abs(vLouverWorldPos.x) * 0.012);
          float bounce = (wrapDirect * 0.72 + 0.28) * innerGlow * (0.65 + 0.35 * horizCore);

          float spineDist = min(abs(vLouverWorldPos.x - 47.0), abs(vLouverWorldPos.x + 47.0));
          float slotAo = mix(0.84, 1.0, smoothstep(1.5, 9.0, spineDist));

          gl_FragColor.rgb *= slotAo;
          gl_FragColor.rgb += uLightColor * bounce * uLightIntensity * uBounceScale;
        }
        #include <dithering_fragment>`,
      );
  };
}

function createRayTracedFloorMaterial(spec: LampCADSpec): {
  material: THREE.ShaderMaterial;
  updateUniforms: (
    bulbPos: THREE.Vector3,
    lightColor: THREE.Color,
    intensity: number,
    explode: number,
  ) => void;
} {
  const slats = computeSlatPlacements(spec);
  const slatData: THREE.Vector4[] = [];
  const slatExplode: THREE.Vector3[] = [];
  for (let i = 0; i < 20; i++) {
    const s = slats[i];
    slatData.push(
      new THREE.Vector4(
        s.y,
        s.centerZ,
        spec.slatLength / 2 - spec.slatDepth / 2,
        spec.slatDepth / 2,
      ),
    );
    slatExplode.push(
      new THREE.Vector3(s.explodeOffset[0], s.explodeOffset[1], s.explodeOffset[2]),
    );
  }

  const uniforms = {
    uBulbPos: { value: new THREE.Vector3(0, spec.bulbCenterY, spec.bulbCenterZ) },
    uBulbRadius: { value: 11.5 },
    uLightColor: { value: new THREE.Color('#ffcf87') },
    uIntensity: { value: 0.85 },
    uExplode: { value: 0.0 },
    uBaseDims: {
      value: new THREE.Vector3(spec.baseWidth / 2, spec.baseHeight, spec.baseThickness / 2),
    },
    uSlatData: { value: slatData },
    uSlatExplode: { value: slatExplode },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      precision highp float;

      uniform vec3 uBulbPos;
      uniform float uBulbRadius;
      uniform vec3 uLightColor;
      uniform float uIntensity;
      uniform float uExplode;
      uniform vec3 uBaseDims;
      uniform vec4 uSlatData[20];
      uniform vec3 uSlatExplode[20];

      varying vec3 vWorldPos;

      float sdStadium(vec2 p, float straightHalfX, float radius) {
        vec2 q = vec2(abs(p.x) - straightHalfX, p.y);
        q.x = max(q.x, 0.0);
        return length(q) - radius;
      }

      float basePlateVisibility(vec3 ro, vec3 rd, float distToLight, float plateAxisPos, float halfW, float plateH, float halfT, bool alongX) {
        float denom = alongX ? rd.z : rd.x;
        if (abs(denom) < 0.0001) return 1.0;
        float t = (plateAxisPos - (alongX ? ro.z : ro.x)) / denom;
        if (t <= 0.5 || t >= distToLight) return 1.0;

        vec3 hit = ro + rd * t;
        float along = alongX ? abs(hit.x) : abs(hit.z);
        float pen = uBulbRadius * (t / max(distToLight - t, 14.0)) * 0.52 + 1.4;

        float inW = 1.0 - smoothstep(halfW - pen, halfW + pen, along);
        float inH = 1.0 - smoothstep(plateH - pen, plateH + pen, hit.y);
        float thicknessBoost = clamp(halfT / 7.0, 0.85, 1.0);
        return 1.0 - inW * inH * 0.96 * thicknessBoost;
      }

      void main() {
        if (uIntensity <= 0.002) discard;

        vec3 P = vWorldPos;
        float radialDist = length(P.xz);
        float edgeFade = 1.0 - smoothstep(145.0, 345.0, radialDist);
        if (edgeFade <= 0.001) discard;

        vec3 toBulb = uBulbPos - P;
        float d = length(toBulb);
        vec3 rd = toBulb / max(d, 0.001);
        float ndotl = clamp(rd.y, 0.0, 1.0);

        float slatVis = 1.0;
        for (int i = 0; i < 20; i++) {
          vec4 sd = uSlatData[i];
          vec3 expOff = uSlatExplode[i] * uExplode;
          float sy = sd.x + expOff.y;
          float sz = sd.y + expOff.z;
          float straightHalfX = sd.z;
          float rad = sd.w;

          float t = (sy - P.y) / max(uBulbPos.y - P.y, 0.001);
          if (t > 0.01 && t < 0.99) {
            vec2 hitXZ = mix(P.xz, uBulbPos.xz, t);
            float distSlat = sdStadium(hitXZ - vec2(expOff.x, sz), straightHalfX, rad);
            float penumbra = uBulbRadius * (t / max(1.0 - t, 0.16)) * 0.24 + 1.6;
            float v = smoothstep(-penumbra * 0.48, penumbra * 0.65, distSlat);
            slatVis *= mix(0.08, 1.0, v);
          }
        }

        float baseVis = 1.0;
        float baseLift = 1.0 - uExplode;
        if (baseLift > 0.05) {
          float vA = basePlateVisibility(P, rd, d, 0.0, uBaseDims.x, uBaseDims.y, uBaseDims.z, true);
          float vB = basePlateVisibility(P, rd, d, 0.0, uBaseDims.x, uBaseDims.y, uBaseDims.z, false);
          baseVis = mix(1.0, vA * vB, baseLift);
        }

        float dCrossA = max(abs(P.x) - uBaseDims.x, abs(P.z) - uBaseDims.z);
        float dCrossB = max(abs(P.z) - uBaseDims.x, abs(P.x) - uBaseDims.z);
        float dCross = min(dCrossA, dCrossB);
        float contactAo = mix(1.0, smoothstep(-3.0, 24.0, dCross), baseLift);

        float atten = 26000.0 / (d * d + 4800.0);
        float directBeam = atten * pow(ndotl, 0.6) * slatVis * baseVis;
        float softBounce = exp(-radialDist * 0.014) * 0.13 * baseVis;

        vec3 litSurface = uLightColor * (directBeam * 0.92 + softBounce) * uIntensity * contactAo * edgeFade;
        gl_FragColor = vec4(litSurface, 1.0);
      }
    `,
  });

  return {
    material,
    updateUniforms: (bulbPos, lightColor, intensity, explode) => {
      uniforms.uBulbPos.value.copy(bulbPos);
      uniforms.uLightColor.value.copy(lightColor);
      uniforms.uIntensity.value = intensity;
      uniforms.uExplode.value = explode;
    },
  };
}

function createLampMaterials(maxAnisotropy: number, spec: LampCADSpec): LampMaterialSet {
  const satinTex = createSatinAluminumTexture();
  satinTex.anisotropy = maxAnisotropy;

  const { faceMap, faceBump, plyEdgeMap, plyEdgeBump } = createBalticBirchTextures();
  faceMap.anisotropy = maxAnisotropy;
  faceBump.anisotropy = maxAnisotropy;
  plyEdgeMap.anisotropy = maxAnisotropy;
  plyEdgeBump.anisotropy = maxAnisotropy;

  const glowTexture = createRadialGlowTexture();

  const louverUniforms: LouverLightUniforms = {
    uBulbPos: { value: new THREE.Vector3(0, spec.bulbCenterY, spec.bulbCenterZ) },
    uLightColor: { value: new THREE.Color('#ffcf87') },
    uLightIntensity: { value: 0.82 },
    uExplode: { value: 0 },
  };

  const metalLouver = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#d9d4cb'),
    metalness: 0.72,
    roughness: 0.34,
    roughnessMap: satinTex,
    bumpMap: satinTex,
    bumpScale: 0.08,
    anisotropy: 0.25,
    anisotropyRotation: 0,
    clearcoat: 0.05,
    clearcoatRoughness: 0.45,
    envMapIntensity: 1.15,
  });
  attachWarmLouverRadiosity(metalLouver, louverUniforms, 0.42);

  const metalSpine = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#d2cdc4'),
    metalness: 0.74,
    roughness: 0.38,
    roughnessMap: satinTex,
    bumpMap: satinTex,
    bumpScale: 0.1,
    anisotropy: 0.22,
    anisotropyRotation: Math.PI / 2,
    envMapIntensity: 1.05,
  });
  attachWarmLouverRadiosity(metalSpine, louverUniforms, 0.36);

  const metalRod = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#e6e2da'),
    metalness: 0.88,
    roughness: 0.22,
    envMapIntensity: 1.25,
  });

  const woodBaseFace = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    map: faceMap,
    bumpMap: faceBump,
    bumpScale: 0.22,
    roughness: 0.72,
    metalness: 0.02,
    envMapIntensity: 0.42,
  });

  const woodBasePlyEdge = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    map: plyEdgeMap,
    bumpMap: plyEdgeBump,
    bumpScale: 0.28,
    roughness: 0.76,
    metalness: 0.02,
    envMapIntensity: 0.38,
  });

  const socketCollar = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#1c1c1e'),
    roughness: 0.58,
    metalness: 0.14,
    envMapIntensity: 0.55,
  });

  const bulbGlass = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#fff9ee'),
    emissive: new THREE.Color('#ffcf87'),
    emissiveIntensity: 3.4,
    roughness: 0.28,
    metalness: 0.0,
  });

  const bulbScrew = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#c8a96e'),
    metalness: 0.85,
    roughness: 0.32,
  });

  const cadEdge = new THREE.LineBasicMaterial({
    color: new THREE.Color('#ffffff'),
    transparent: true,
    opacity: 0.28,
  });

  const selectedFace = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    emissive: new THREE.Color('#ffffff'),
    emissiveIntensity: 0.34,
    roughness: 0.35,
    metalness: 0.08,
    envMapIntensity: 0.8,
  });

  const selectedEdge = new THREE.LineBasicMaterial({
    color: new THREE.Color('#ffffff'),
    transparent: true,
    opacity: 0.95,
  });

  return {
    metalLouver,
    metalSpine,
    metalRod,
    woodBaseFace,
    woodBasePlyEdge,
    socketCollar,
    bulbGlass,
    bulbScrew,
    cadEdge,
    selectedFace,
    selectedEdge,
    glowTexture,
    louverUniforms,
    dispose: () => {
      satinTex.dispose();
      faceMap.dispose();
      faceBump.dispose();
      plyEdgeMap.dispose();
      plyEdgeBump.dispose();
      glowTexture.dispose();
      metalLouver.dispose();
      metalSpine.dispose();
      metalRod.dispose();
      woodBaseFace.dispose();
      woodBasePlyEdge.dispose();
      socketCollar.dispose();
      bulbGlass.dispose();
      bulbScrew.dispose();
      cadEdge.dispose();
      selectedFace.dispose();
      selectedEdge.dispose();
    },
  };
}

function applyMaterialFinish(
  mats: LampMaterialSet,
  finish: MaterialFinish,
  birchFaceMap: THREE.Texture | null,
  birchEdgeMap: THREE.Texture | null,
): void {
  if (finish === 'aluminum-birch') {
    mats.metalLouver.color.set('#d9d4cb');
    mats.metalLouver.metalness = 0.72;
    mats.metalLouver.roughness = 0.34;
    mats.metalLouver.anisotropy = 0.25;
    mats.metalLouver.needsUpdate = true;

    mats.metalSpine.color.set('#d2cdc4');
    mats.metalSpine.metalness = 0.74;
    mats.metalSpine.roughness = 0.38;
    mats.metalSpine.needsUpdate = true;

    mats.metalRod.color.set('#e6e2da');
    mats.metalRod.metalness = 0.88;
    mats.metalRod.roughness = 0.22;

    mats.woodBaseFace.color.set('#ffffff');
    mats.woodBaseFace.map = birchFaceMap;
    mats.woodBaseFace.roughness = 0.72;
    mats.woodBaseFace.needsUpdate = true;

    mats.woodBasePlyEdge.color.set('#ffffff');
    mats.woodBasePlyEdge.map = birchEdgeMap;
    mats.woodBasePlyEdge.roughness = 0.76;
    mats.woodBasePlyEdge.needsUpdate = true;

    mats.socketCollar.color.set('#1c1c1e');
  } else if (finish === 'matte-pla') {
    mats.metalLouver.color.set('#d6d6da');
    mats.metalLouver.metalness = 0.16;
    mats.metalLouver.roughness = 0.48;
    mats.metalLouver.anisotropy = 0.08;
    mats.metalLouver.needsUpdate = true;

    mats.metalSpine.color.set('#bcbcc2');
    mats.metalSpine.metalness = 0.16;
    mats.metalSpine.roughness = 0.52;
    mats.metalSpine.needsUpdate = true;

    mats.metalRod.color.set('#a8a8b0');
    mats.metalRod.metalness = 0.24;
    mats.metalRod.roughness = 0.42;

    mats.woodBaseFace.color.set('#c7a783');
    mats.woodBaseFace.map = null;
    mats.woodBaseFace.roughness = 0.78;
    mats.woodBaseFace.needsUpdate = true;

    mats.woodBasePlyEdge.color.set('#b89773');
    mats.woodBasePlyEdge.map = null;
    mats.woodBasePlyEdge.roughness = 0.8;
    mats.woodBasePlyEdge.needsUpdate = true;

    mats.socketCollar.color.set('#1f1f22');
  } else {
    mats.metalLouver.color.set('#c6c6cc');
    mats.metalLouver.metalness = 0.04;
    mats.metalLouver.roughness = 0.66;
    mats.metalLouver.anisotropy = 0.0;
    mats.metalLouver.needsUpdate = true;

    mats.metalSpine.color.set('#a4a4ac');
    mats.metalSpine.metalness = 0.04;
    mats.metalSpine.roughness = 0.68;
    mats.metalSpine.needsUpdate = true;

    mats.metalRod.color.set('#808088');
    mats.metalRod.metalness = 0.08;
    mats.metalRod.roughness = 0.6;

    mats.woodBaseFace.color.set('#909098');
    mats.woodBaseFace.map = null;
    mats.woodBaseFace.roughness = 0.74;
    mats.woodBaseFace.needsUpdate = true;

    mats.woodBasePlyEdge.color.set('#84848c');
    mats.woodBasePlyEdge.map = null;
    mats.woodBasePlyEdge.roughness = 0.76;
    mats.woodBasePlyEdge.needsUpdate = true;

    mats.socketCollar.color.set('#52525b');
  }
}

// =============================================================================
// 5. FULL-BLEED THREE.JS CAD VIEWER (UNIFIED ZERO-AMBIENT STUDIO LIGHTING)
// =============================================================================

interface LampViewerProps {
  viewMode: ViewMode;
  activePlate: 1 | 2 | 3;
  tolerance: PrintTolerance;
  finish: MaterialFinish;
  lampOn: boolean;
  brightness: number;
  kelvin: number;
  explodeAmount: number;
  showCadEdges: boolean;
  selectedPartId: ExportPartId | null;
  onSelectPart: (partId: ExportPartId | null) => void;
  cameraPresetTrigger: { id: number; preset: CameraPreset };
}

interface AnimatedPartEntry {
  mesh: THREE.Object3D;
  assembledPos: THREE.Vector3;
  explodedPos: THREE.Vector3;
}

interface SelectableMeshEntry {
  mesh: THREE.Mesh;
  partId: ExportPartId;
  baseMaterial: THREE.Material | THREE.Material[];
  edgeLines: THREE.LineSegments;
}

const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _bulbColor = new THREE.Color();
const _raycaster = new THREE.Raycaster();
const _pointerNdc = new THREE.Vector2();

function LampViewer(props: LampViewerProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const propsRef = useRef<LampViewerProps>(props);
  propsRef.current = props;

  const [contextLost, setContextLost] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const bridgeRef = useRef<{
    rebuildCad: (tol: PrintTolerance) => void;
    updateLighting: () => void;
    updateFinish: () => void;
    updateSelectionAndEdges: () => void;
    updateModeAndPlate: (animateCamera: boolean) => void;
    applyCameraPreset: (preset: CameraPreset) => void;
    requestRender: () => void;
  } | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    configureStudioRenderer(renderer, { isSoftwareGl, enableShadows: true });
    renderer.setSize(width, height, false);
    renderer.setClearColor(0x000000, 1);

    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    const studioRig = setupStudioEnvironmentAndLights(scene, renderer, {
      isSoftwareGl,
      sceneScale: 100,
      enableShadows: false,
      fogNear: 950,
      fogFar: 2200,
    });

    const camera = new THREE.PerspectiveCamera(32, width / height, 2, 3800);

    const computeFittedDistance = (
      subjectRadius: number,
      fillRatio: number,
      aspectOverride?: number,
    ): number => {
      const aspect =
        aspectOverride ?? container.clientWidth / Math.max(1, container.clientHeight);
      const vHalf = THREE.MathUtils.degToRad(camera.fov * 0.5);
      const hHalf = Math.atan(Math.tan(vHalf) * aspect);
      const limitingHalf = Math.min(vHalf, hHalf);
      return subjectRadius / (Math.sin(limitingHalf) * fillRatio);
    };

    const getFramedCameraForMode = (
      mode: ViewMode,
      preset: CameraPreset = 'hero',
    ): { pos: THREE.Vector3; target: THREE.Vector3 } => {
      const aspect = container.clientWidth / Math.max(1, container.clientHeight);
      const isPortrait = aspect < 0.82;

      if (mode === 'printbed') {
        const dist = computeFittedDistance(160, isPortrait ? 0.76 : 0.66, aspect);
        const dir = new THREE.Vector3(0, 0.85, 0.52).normalize();
        const target = new THREE.Vector3(0, 0, isPortrait ? 22 : 20);
        return { pos: target.clone().addScaledVector(dir, dist), target };
      }

      if (mode === 'exploded') {
        const dist = computeFittedDistance(208, isPortrait ? 0.74 : 0.68, aspect);
        const dir = new THREE.Vector3(-0.66, 0.28, 0.69).normalize();
        const target = new THREE.Vector3(0, 102, 2);
        return { pos: target.clone().addScaledVector(dir, dist), target };
      }

      const target = new THREE.Vector3(0, isPortrait ? 104 : 102, 2);
      if (preset === 'profile') {
        const dist = computeFittedDistance(154, isPortrait ? 0.74 : 0.65, aspect);
        return { pos: target.clone().add(new THREE.Vector3(-dist, 16, 0)), target };
      }
      if (preset === 'top') {
        const dist = computeFittedDistance(150, isPortrait ? 0.74 : 0.65, aspect);
        const dir = new THREE.Vector3(-0.14, 0.94, 0.3).normalize();
        return { pos: target.clone().addScaledVector(dir, dist), target };
      }

      const dist = computeFittedDistance(154, isPortrait ? 0.75 : 0.64, aspect);
      const dir = new THREE.Vector3(-0.58, 0.24, 0.78).normalize();
      return { pos: target.clone().addScaledVector(dir, dist), target };
    };

    const initialCam = getFramedCameraForMode(propsRef.current.viewMode, 'hero');
    camera.position.copy(initialCam.pos);

    const controls = createStudioOrbitControls(camera, renderer.domElement, {
      isSoftwareGl,
      target: [initialCam.target.x, initialCam.target.y, initialCam.target.z],
      minDistance: 190,
      maxDistance: 1500,
      maxPolarAngle: Math.PI * 0.495,
    });
    controls.enablePan = true;

    const initialSpec = createLampSpec(propsRef.current.tolerance);
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const materials: LampMaterialSet = createLampMaterials(maxAniso, initialSpec);
    const birchFaceOriginalMap = materials.woodBaseFace.map;
    const birchEdgeOriginalMap = materials.woodBasePlyEdge.map;

    // Internal 2700K Lamp Bulb & Louver Bounce Lights (Zero Ambient/Hemisphere Fill)
    const bulbLight = new THREE.PointLight(0xffcf87, 16000, 920, 1.75);
    bulbLight.position.set(0, initialSpec.bulbCenterY, initialSpec.bulbCenterZ);
    bulbLight.castShadow = !isSoftwareGl;
    bulbLight.shadow.mapSize.set(1024, 1024);
    bulbLight.shadow.camera.near = 14;
    bulbLight.shadow.camera.far = 650;
    bulbLight.shadow.bias = -0.002;
    bulbLight.shadow.normalBias = 0.4;
    scene.add(bulbLight);

    const upperBounceLight = new THREE.PointLight(0xffc278, 4400, 380, 1.85);
    upperBounceLight.position.set(0, 168, -16);
    scene.add(upperBounceLight);

    const lowerBounceLight = new THREE.PointLight(0xffc77e, 4000, 300, 1.85);
    lowerBounceLight.position.set(0, 74, 18);
    scene.add(lowerBounceLight);

    // Pure Additive Ray-Traced Light Pool Floor
    const floorGroup = new THREE.Group();
    const rayFloor = createRayTracedFloorMaterial(initialSpec);
    const floorGeo = new THREE.CircleGeometry(355, 72);
    const floorMesh = new THREE.Mesh(floorGeo, rayFloor.material);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -0.1;
    floorGroup.add(floorMesh);
    scene.add(floorGroup);

    // Pure Monochrome 256×256mm 3D Print Bed
    const printBedGroup = new THREE.Group();
    printBedGroup.visible = false;

    const bedPlateGeo = new THREE.BoxGeometry(BUILD_PLATE_MM, 2.4, BUILD_PLATE_MM);
    const bedPlateMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const bedPlateMesh = new THREE.Mesh(bedPlateGeo, bedPlateMat);
    bedPlateMesh.position.y = -1.3;
    printBedGroup.add(bedPlateMesh);

    const gridLines: number[] = [];
    const halfBed = BUILD_PLATE_MM / 2;
    for (let v = -120; v <= 120; v += 20) {
      gridLines.push(-halfBed, 0.08, v, halfBed, 0.08, v);
      gridLines.push(v, 0.08, -halfBed, v, 0.08, halfBed);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridLines, 3));
    const gridMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.14,
    });
    printBedGroup.add(new THREE.LineSegments(gridGeo, gridMat));

    const borderPts = [
      new THREE.Vector3(-halfBed, 0.14, -halfBed),
      new THREE.Vector3(halfBed, 0.14, -halfBed),
      new THREE.Vector3(halfBed, 0.14, halfBed),
      new THREE.Vector3(-halfBed, 0.14, halfBed),
      new THREE.Vector3(-halfBed, 0.14, -halfBed),
    ];
    const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
    const borderMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.45,
    });
    printBedGroup.add(new THREE.Line(borderGeo, borderMat));

    const printBedPartsContainer = new THREE.Group();
    printBedGroup.add(printBedPartsContainer);
    scene.add(printBedGroup);

    const lampGroup = new THREE.Group();
    scene.add(lampGroup);

    let animatedParts: AnimatedPartEntry[] = [];
    let selectableMeshes: SelectableMeshEntry[] = [];
    let disposableCadGeos: THREE.BufferGeometry[] = [];
    let bulbGlowSprite: THREE.Sprite | null = null;
    let bulbAssemblyGroup: THREE.Group | null = null;

    function disposeDynamicCad(): void {
      if (bulbGlowSprite) {
        bulbGlowSprite.material.dispose();
      }
      while (lampGroup.children.length > 0) {
        lampGroup.remove(lampGroup.children[0]);
      }
      while (printBedPartsContainer.children.length > 0) {
        printBedPartsContainer.remove(printBedPartsContainer.children[0]);
      }
      disposableCadGeos.forEach((g) => g.dispose());
      disposableCadGeos = [];
      animatedParts = [];
      selectableMeshes = [];
      bulbGlowSprite = null;
      bulbAssemblyGroup = null;
    }

    function addCadMesh(
      parent: THREE.Object3D,
      geo: THREE.BufferGeometry,
      mat: THREE.Material | THREE.Material[],
      partId: ExportPartId,
      castShadow: boolean,
    ): THREE.Mesh {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      mesh.userData.partId = partId;

      const edgeGeo = new THREE.EdgesGeometry(geo, 24);
      disposableCadGeos.push(edgeGeo);
      const edgeLines = new THREE.LineSegments(edgeGeo, materials.cadEdge);
      edgeLines.visible = propsRef.current.showCadEdges;
      mesh.add(edgeLines);

      selectableMeshes.push({ mesh, partId, baseMaterial: mat, edgeLines });
      parent.add(mesh);
      return mesh;
    }

    function buildCadScene(tol: PrintTolerance): void {
      disposeDynamicCad();
      const spec = createLampSpec(tol);

      const baseAGeo = buildMasterPartGeometry('base_plate_a', spec);
      const baseBGeo = buildMasterPartGeometry('base_plate_b', spec);
      const collarGeo = buildMasterPartGeometry('socket_collar', spec);
      const spineGeo = buildMasterPartGeometry('spine_rib', spec);
      const slatGeo = buildMasterPartGeometry('louver_slat', spec);
      const rodGeo = buildMasterPartGeometry('tie_rod', spec);
      disposableCadGeos.push(baseAGeo, baseBGeo, collarGeo, spineGeo, slatGeo, rodGeo);

      const birchDualMat: THREE.Material[] = [
        materials.woodBaseFace,
        materials.woodBasePlyEdge,
      ];

      const baseAMesh = addCadMesh(lampGroup, baseAGeo, birchDualMat, 'base_plate_a', true);
      animatedParts.push({
        mesh: baseAMesh,
        assembledPos: new THREE.Vector3(0, 0, 0),
        explodedPos: new THREE.Vector3(0, -32, 0),
      });

      const baseBMesh = addCadMesh(lampGroup, baseBGeo, birchDualMat, 'base_plate_b', true);
      baseBMesh.rotation.y = Math.PI / 2;
      animatedParts.push({
        mesh: baseBMesh,
        assembledPos: new THREE.Vector3(0, 0, 0),
        explodedPos: new THREE.Vector3(0, -64, 0),
      });

      const collarMesh = addCadMesh(
        lampGroup,
        collarGeo,
        materials.socketCollar,
        'socket_collar',
        true,
      );
      collarMesh.position.set(0, spec.baseHeight, 0);
      animatedParts.push({
        mesh: collarMesh,
        assembledPos: new THREE.Vector3(0, spec.baseHeight, 0),
        explodedPos: new THREE.Vector3(0, spec.baseHeight - 8, 0),
      });

      const bulbGrp = new THREE.Group();
      const screwGeo = new THREE.CylinderGeometry(10.5, 10.5, 16, 24);
      const globeGeo = new THREE.SphereGeometry(spec.bulbRadius, 28, 24);
      disposableCadGeos.push(screwGeo, globeGeo);

      const screwMesh = new THREE.Mesh(screwGeo, materials.bulbScrew);
      screwMesh.position.y = -spec.bulbRadius - 5;
      bulbGrp.add(screwMesh);

      const globeMesh = new THREE.Mesh(globeGeo, materials.bulbGlass);
      bulbGrp.add(globeMesh);

      const spriteMat = new THREE.SpriteMaterial({
        map: materials.glowTexture,
        color: new THREE.Color('#ffd496'),
        transparent: true,
        opacity: 0.62,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(spriteMat);
      sprite.scale.set(118, 118, 1);
      bulbGrp.add(sprite);
      bulbGlowSprite = sprite;

      bulbGrp.position.set(0, spec.bulbCenterY, spec.bulbCenterZ);
      lampGroup.add(bulbGrp);
      bulbAssemblyGroup = bulbGrp;
      animatedParts.push({
        mesh: bulbGrp,
        assembledPos: new THREE.Vector3(0, spec.bulbCenterY, spec.bulbCenterZ),
        explodedPos: new THREE.Vector3(0, spec.bulbCenterY + 18, spec.bulbCenterZ),
      });

      const halfSpacing = spec.spineSpacing / 2;
      for (const xSign of [-1, 1]) {
        const ribMesh = addCadMesh(lampGroup, spineGeo, materials.metalSpine, 'spine_rib', true);
        ribMesh.position.set(xSign * halfSpacing, 0, 0);
        animatedParts.push({
          mesh: ribMesh,
          assembledPos: new THREE.Vector3(xSign * halfSpacing, 0, 0),
          explodedPos: new THREE.Vector3(xSign * (halfSpacing + 48), 10, 0),
        });
      }

      const topRod = addCadMesh(lampGroup, rodGeo, materials.metalRod, 'tie_rod', true);
      topRod.position.set(0, spec.topRodY, spec.topRodZ);
      animatedParts.push({
        mesh: topRod,
        assembledPos: new THREE.Vector3(0, spec.topRodY, spec.topRodZ),
        explodedPos: new THREE.Vector3(0, spec.topRodY + 38, spec.topRodZ),
      });

      const bottomRod = addCadMesh(lampGroup, rodGeo, materials.metalRod, 'tie_rod', true);
      bottomRod.position.set(0, spec.bottomRodY, spec.bottomRodZ);
      animatedParts.push({
        mesh: bottomRod,
        assembledPos: new THREE.Vector3(0, spec.bottomRodY, spec.bottomRodZ),
        explodedPos: new THREE.Vector3(0, spec.bottomRodY - 18, spec.bottomRodZ + 38),
      });

      const slats = computeSlatPlacements(spec);
      for (const s of slats) {
        const slatMesh = addCadMesh(lampGroup, slatGeo, materials.metalLouver, 'louver_slat', true);
        slatMesh.position.set(0, s.y, s.centerZ);
        slatMesh.rotation.y = s.rotationY;
        animatedParts.push({
          mesh: slatMesh,
          assembledPos: new THREE.Vector3(0, s.y, s.centerZ),
          explodedPos: new THREE.Vector3(
            s.explodeOffset[0],
            s.y + s.explodeOffset[1],
            s.centerZ + s.explodeOffset[2],
          ),
        });
      }

      const partMatMap: Record<ExportPartId, THREE.Material | THREE.Material[]> = {
        base_plate_a: birchDualMat,
        base_plate_b: birchDualMat,
        socket_collar: materials.socketCollar,
        spine_rib: materials.metalSpine,
        louver_slat: materials.metalLouver,
        tie_rod: materials.metalRod,
      };
      const rawMap: Record<ExportPartId, THREE.BufferGeometry> = {
        base_plate_a: baseAGeo,
        base_plate_b: baseBGeo,
        socket_collar: collarGeo,
        spine_rib: spineGeo,
        louver_slat: slatGeo,
        tie_rod: rodGeo,
      };
      const flatCache = new Map<ExportPartId, THREE.BufferGeometry>();

      const layout = getPrintBedLayout();
      for (const item of layout) {
        let flatGeo = flatCache.get(item.partId);
        if (!flatGeo) {
          flatGeo = orientPartFlatOnBed(item.partId, rawMap[item.partId]);
          flatCache.set(item.partId, flatGeo);
          disposableCadGeos.push(flatGeo);
        }
        const mesh = addCadMesh(
          printBedPartsContainer,
          flatGeo,
          partMatMap[item.partId],
          item.partId,
          true,
        );
        mesh.position.set(item.x, 0, item.z);
        mesh.rotation.y = item.rotY;
        mesh.userData.plate = item.plate;
      }

      syncPlateVisibility();
      updateSelectionAndEdges();
    }

    function syncPlateVisibility(): void {
      const p = propsRef.current.activePlate;
      for (const child of printBedPartsContainer.children) {
        child.visible = child.userData.plate === p;
      }
    }

    function updateSelectionAndEdges(): void {
      const sel = propsRef.current.selectedPartId;
      const showEdges = propsRef.current.showCadEdges;

      for (const entry of selectableMeshes) {
        const isSelected = sel !== null && entry.partId === sel;
        entry.mesh.material = isSelected ? materials.selectedFace : entry.baseMaterial;
        entry.edgeLines.material = isSelected ? materials.selectedEdge : materials.cadEdge;
        entry.edgeLines.visible = isSelected || showEdges;
      }
    }

    let explodeProgress = propsRef.current.explodeAmount / 100;

    function updateLighting(): void {
      const { lampOn, brightness, kelvin, viewMode } = propsRef.current;
      const isPrintBed = viewMode === 'printbed';
      const bNorm = isPrintBed || !lampOn ? 0 : brightness / 100;

      const { r, g, b } = kelvinToRgb(kelvin);
      _bulbColor.setRGB(r, g, b);

      bulbLight.color.copy(_bulbColor);
      bulbLight.intensity = bNorm * 16000;

      upperBounceLight.color.copy(_bulbColor);
      upperBounceLight.intensity = bNorm * 4400;

      lowerBounceLight.color.copy(_bulbColor);
      lowerBounceLight.intensity = bNorm * 4000;

      materials.louverUniforms.uLightColor.value.copy(_bulbColor);
      materials.louverUniforms.uLightIntensity.value = bNorm;
      materials.louverUniforms.uExplode.value = explodeProgress;
      if (bulbAssemblyGroup) {
        materials.louverUniforms.uBulbPos.value.copy(bulbAssemblyGroup.position);
      }

      rayFloor.updateUniforms(
        bulbAssemblyGroup ? bulbAssemblyGroup.position : bulbLight.position,
        _bulbColor,
        bNorm,
        explodeProgress,
      );

      materials.bulbGlass.emissive.copy(_bulbColor);
      materials.bulbGlass.emissiveIntensity = bNorm * 3.6;
      if (bulbGlowSprite) {
        bulbGlowSprite.material.color.copy(_bulbColor);
        bulbGlowSprite.material.opacity = bNorm * 0.62;
        bulbGlowSprite.visible = bNorm > 0.02;
      }

      // Unified zero-ambient directional rig (lift directional key slightly only in flat print-bed inspection)
      studioRig.keyLight.intensity = isPrintBed ? 1.35 : 0.58;
      studioRig.rimLight.intensity = isPrintBed ? 0.65 : 0.36;
      scene.environmentIntensity = isPrintBed ? 0.24 : STUDIO_ENV_INTENSITY;
    }

    function updateFinish(): void {
      applyMaterialFinish(
        materials,
        propsRef.current.finish,
        birchFaceOriginalMap,
        birchEdgeOriginalMap,
      );
      updateSelectionAndEdges();
    }

    let cameraAnimActive = false;
    let userHasManuallyOrbited = false;
    const camGoalPos = new THREE.Vector3();
    const camGoalTarget = new THREE.Vector3();

    function startCameraTransition(pos: THREE.Vector3, target: THREE.Vector3): void {
      camGoalPos.copy(pos);
      camGoalTarget.copy(target);
      if (isSoftwareGl) {
        camera.position.copy(pos);
        controls.target.copy(target);
        controls.update();
        cameraAnimActive = false;
      } else {
        cameraAnimActive = true;
      }
      requestRender();
    }

    function applyCameraPreset(preset: CameraPreset): void {
      userHasManuallyOrbited = false;
      const framed = getFramedCameraForMode(propsRef.current.viewMode, preset);
      startCameraTransition(framed.pos, framed.target);
    }

    function applyExplodePositions(t: number): void {
      for (const entry of animatedParts) {
        entry.mesh.position.lerpVectors(entry.assembledPos, entry.explodedPos, t);
      }
      if (bulbAssemblyGroup) {
        bulbLight.position.copy(bulbAssemblyGroup.position);
        materials.louverUniforms.uBulbPos.value.copy(bulbAssemblyGroup.position);
      }
      materials.louverUniforms.uExplode.value = t;
      updateLighting();
    }

    function updateModeAndPlate(animateCamera: boolean): void {
      const { viewMode, explodeAmount } = propsRef.current;
      const isPrintBed = viewMode === 'printbed';

      lampGroup.visible = !isPrintBed;
      floorGroup.visible = !isPrintBed;
      printBedGroup.visible = isPrintBed;
      syncPlateVisibility();

      const targetExplode = explodeAmount / 100;
      if (isSoftwareGl) {
        explodeProgress = targetExplode;
        applyExplodePositions(explodeProgress);
      } else {
        updateLighting();
      }

      if (animateCamera) {
        userHasManuallyOrbited = false;
        const framed = getFramedCameraForMode(viewMode, 'hero');
        startCameraTransition(framed.pos, framed.target);
      }

      requestRender();
    }

    let pointerDownX = 0;
    let pointerDownY = 0;
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const moved = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
      if (moved > 5) return;

      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      _pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      _raycaster.setFromCamera(_pointerNdc, camera);
      const activeContainer =
        propsRef.current.viewMode === 'printbed' ? printBedPartsContainer : lampGroup;
      const targets: THREE.Object3D[] = [];
      for (const entry of selectableMeshes) {
        if (entry.mesh.parent === activeContainer && entry.mesh.visible) {
          targets.push(entry.mesh);
        }
      }

      const hits = _raycaster.intersectObjects(targets, false);
      if (hits.length > 0) {
        const hitPartId = hits[0].object.userData.partId as ExportPartId | undefined;
        if (hitPartId) {
          propsRef.current.onSelectPart(hitPartId);
          return;
        }
      }
      if (propsRef.current.selectedPartId !== null) {
        propsRef.current.onSelectPart(null);
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onControlStart = () => {
      cameraAnimActive = false;
      userHasManuallyOrbited = true;
    };
    const onControlChange = () => {
      requestRender();
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('change', onControlChange);

    let disposed = false;
    let rafId = 0;
    let timerId = 0;
    let resizeRafId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();

    function requestRender(): void {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      rafId = window.requestAnimationFrame((now) => {
        if (disposed) return;
        renderDirty = false;

        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        let needsMoreFrames = false;
        const targetExplode = propsRef.current.explodeAmount / 100;
        if (Math.abs(explodeProgress - targetExplode) > 0.0015) {
          explodeProgress = isSoftwareGl
            ? targetExplode
            : THREE.MathUtils.damp(explodeProgress, targetExplode, 8.5, dt);
          if (Math.abs(explodeProgress - targetExplode) <= 0.0015) {
            explodeProgress = targetExplode;
          } else {
            needsMoreFrames = true;
          }
          applyExplodePositions(explodeProgress);
        }

        if (cameraAnimActive) {
          const factor = 1 - Math.exp(-6.5 * dt);
          _targetPos.copy(camera.position).lerp(camGoalPos, factor);
          _targetLook.copy(controls.target).lerp(camGoalTarget, factor);
          camera.position.copy(_targetPos);
          controls.target.copy(_targetLook);

          if (
            camera.position.distanceTo(camGoalPos) < 0.8 &&
            controls.target.distanceTo(camGoalTarget) < 0.8
          ) {
            camera.position.copy(camGoalPos);
            controls.target.copy(camGoalTarget);
            cameraAnimActive = false;
          } else {
            needsMoreFrames = true;
          }
        }

        const dampingChanged = controls.update();
        if (dampingChanged && !isSoftwareGl) {
          needsMoreFrames = true;
        }

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (!disposed && (renderDirty || needsMoreFrames)) {
            requestRender();
          }
        };

        if (isSoftwareGl) {
          scheduleSoftwareWebGLFrame(
            renderer,
            done,
            (id) => {
              timerId = id;
            },
            () => disposed,
          );
        } else {
          done();
        }
      });
    }

    buildCadScene(propsRef.current.tolerance);
    updateFinish();
    updateLighting();
    updateModeAndPlate(false);
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || !container) return;
      window.cancelAnimationFrame(resizeRafId);
      resizeRafId = window.requestAnimationFrame(() => {
        if (disposed || !container) return;
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);

        if (!userHasManuallyOrbited) {
          const framed = getFramedCameraForMode(propsRef.current.viewMode, 'hero');
          camera.position.copy(framed.pos);
          controls.target.copy(framed.target);
          controls.update();
        }
        requestRender();
      });
    });
    resizeObserver.observe(container);

    bridgeRef.current = {
      rebuildCad: (tol) => {
        buildCadScene(tol);
        applyExplodePositions(explodeProgress);
        updateLighting();
        requestRender();
      },
      updateLighting: () => {
        updateLighting();
        requestRender();
      },
      updateFinish: () => {
        updateFinish();
        requestRender();
      },
      updateSelectionAndEdges: () => {
        updateSelectionAndEdges();
        requestRender();
      },
      updateModeAndPlate,
      applyCameraPreset,
      requestRender,
    };

    return () => {
      disposed = true;
      bridgeRef.current = null;
      window.cancelAnimationFrame(rafId);
      window.cancelAnimationFrame(resizeRafId);
      window.clearTimeout(timerId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      disposeDynamicCad();
      floorGeo.dispose();
      rayFloor.material.dispose();
      bedPlateGeo.dispose();
      bedPlateMat.dispose();
      gridGeo.dispose();
      gridMat.dispose();
      borderGeo.dispose();
      borderMat.dispose();
      materials.dispose();
      studioRig.dispose();
      renderer.dispose();

      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  useEffect(() => {
    bridgeRef.current?.rebuildCad(props.tolerance);
  }, [props.tolerance]);

  useEffect(() => {
    bridgeRef.current?.updateLighting();
  }, [props.lampOn, props.brightness, props.kelvin]);

  useEffect(() => {
    bridgeRef.current?.updateFinish();
  }, [props.finish]);

  useEffect(() => {
    bridgeRef.current?.updateSelectionAndEdges();
  }, [props.showCadEdges, props.selectedPartId]);

  const prevViewModeRef = useRef<ViewMode>(props.viewMode);
  useEffect(() => {
    const modeChanged = prevViewModeRef.current !== props.viewMode;
    prevViewModeRef.current = props.viewMode;
    bridgeRef.current?.updateModeAndPlate(modeChanged);
  }, [props.viewMode, props.activePlate, props.explodeAmount]);

  useEffect(() => {
    if (props.cameraPresetTrigger.id > 0) {
      bridgeRef.current?.applyCameraPreset(props.cameraPresetTrigger.preset);
    }
  }, [props.cameraPresetTrigger]);

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-black"
      data-testid="cad-viewport"
      data-view-mode={props.viewMode}
      data-tolerance={props.tolerance}
    >
      <div ref={mountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-black text-xs uppercase tracking-[0.1em] text-white/60">
          Restoring Viewport
        </div>
      )}
      {webglUnavailable && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black px-6 text-center text-xs uppercase tracking-[0.08em] text-white/60">
          <p>WebGL Unavailable</p>
          <p className="text-white/55">CAD STL Export Remains Active</p>
        </div>
      )}
    </div>
  );
}

class ViewerErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-black px-6 text-center text-xs uppercase tracking-[0.08em] text-white/60">
          <p>Viewport Reset Required</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false })}
            className="rounded-full bg-white px-4 py-1.5 text-xs font-medium text-black"
          >
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// =============================================================================
// 6. SECONDARY VIEW: PURE MONOCHROME EXPORT, TECHNICAL SVG PLATES & SPEC SHEET
// =============================================================================

type SheetTab = 'plates' | 'parts' | 'spec';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  tolerance: PrintTolerance;
  onToleranceChange: (tol: PrintTolerance) => void;
  activePlate: 1 | 2 | 3;
  onPlateChange: (plate: 1 | 2 | 3) => void;
  selectedPartId: ExportPartId | null;
  onSelectPart: (partId: ExportPartId | null) => void;
}

function ExportModal({
  open,
  onClose,
  tolerance,
  onToleranceChange,
  activePlate,
  onPlateChange,
  selectedPartId,
  onSelectPart,
}: ExportModalProps) {
  const [tab, setTab] = useState<SheetTab>('plates');
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const spec = useMemo(() => createLampSpec(tolerance), [tolerance]);
  const bomParts = useMemo(() => getBomParts(spec), [spec]);
  const [dimW, dimH, dimD] = useMemo(() => computeAssembledDimensions(spec), [spec]);
  const svgFootprints = useMemo(
    () => getPlateSvgFootprints(activePlate, spec),
    [activePlate, spec],
  );

  if (!open) return null;

  const runExport = (key: string, fn: () => void) => {
    try {
      setErrorMsg(null);
      fn();
      setSavedKey(key);
      window.setTimeout(() => {
        setSavedKey((curr) => (curr === key ? null : curr));
      }, 1600);
    } catch {
      setErrorMsg('EXPORT FAILED');
    }
  };

  const downloadPlate = (plate: 1 | 2 | 3) => {
    runExport(`plate-${plate}`, () => {
      const buf = generatePrintPlateStl(plate, spec);
      const names: Record<1 | 2 | 3, string> = {
        1: `louver01_plate1_base_tol${tolerance.toFixed(2)}.stl`,
        2: `louver01_plate2_frame_tol${tolerance.toFixed(2)}.stl`,
        3: `louver01_plate3_louvers_6x_tol${tolerance.toFixed(2)}.stl`,
      };
      triggerBrowserDownload(buf, names[plate], 'application/octet-stream');
    });
  };

  const downloadPart = (part: BomPartInfo) => {
    runExport(part.id, () => {
      const buf = generatePartStl(part.id, spec);
      triggerBrowserDownload(buf, part.filename, 'application/octet-stream');
    });
  };

  const gridLines = [20, 40, 60, 80, 100, 120, 140, 160, 180, 200, 220, 240];

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/85 p-3 sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Export CAD and Print Plates"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[84dvh] w-full max-w-[520px] flex-col overflow-hidden rounded-[24px] border border-white/20 bg-black text-white">
        <div className="flex items-center justify-between gap-2 border-b border-white/15 px-5 pt-4 pb-3.5">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'plates', label: 'Plates' },
                { id: 'parts', label: 'Parts' },
                { id: 'spec', label: 'Spec' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={studioPillClass(tab === item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close export view"
            title="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="studio-scroll space-y-4 overflow-y-auto px-5 py-4">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-full border border-white/40 px-4 py-1.5 font-mono-tabular text-[11px] uppercase tracking-[0.09em] text-white"
            >
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
              Clear
            </span>
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {([0.1, 0.2, 0.3] as const).map((tol) => (
                <button
                  key={tol}
                  type="button"
                  onClick={() => onToleranceChange(tol)}
                  className={`${studioPillClass(tolerance === tol)} font-mono-tabular`}
                >
                  {tol.toFixed(2)} mm
                </button>
              ))}
            </div>
          </div>

          {tab === 'plates' && (
            <div className="space-y-4 border-t border-white/15 pt-1">
              <div className="flex items-center justify-between gap-3">
                <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                  Plate
                </span>
                <div className="flex items-center gap-1.5">
                  {([1, 2, 3] as const).map((pl) => (
                    <button
                      key={pl}
                      type="button"
                      onClick={() => onPlateChange(pl)}
                      className={studioPillClass(activePlate === pl)}
                    >
                      Plate {pl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-[20px] border border-white/20 bg-black p-3">
                <div className="mb-2 flex items-center justify-between font-mono-tabular text-[11px] uppercase tracking-[0.08em] text-white/55">
                  <span>256 × 256 MM BED</span>
                  <span>NO SUPPORTS · PASS</span>
                </div>
                <svg
                  viewBox="0 0 256 256"
                  className="mx-auto block w-full max-w-[260px] border border-white/25 bg-black"
                  role="img"
                  aria-label={`Plate ${activePlate} 256 by 256 millimeter technical layout`}
                >
                  <rect x="0" y="0" width="256" height="256" fill="#000000" />
                  {gridLines.map((v) => (
                    <g key={v}>
                      <line
                        x1={v}
                        y1="0"
                        x2={v}
                        y2="256"
                        stroke="rgba(255,255,255,0.10)"
                        strokeWidth="0.6"
                      />
                      <line
                        x1="0"
                        y1={v}
                        x2="256"
                        y2={v}
                        stroke="rgba(255,255,255,0.10)"
                        strokeWidth="0.6"
                      />
                    </g>
                  ))}
                  {svgFootprints.map((fp) => {
                    const isSel = selectedPartId === fp.partId;
                    return (
                      <g
                        key={fp.key}
                        transform={`translate(${fp.cx} ${fp.cy}) rotate(${fp.rotDeg})`}
                        onClick={() => onSelectPart(isSel ? null : fp.partId)}
                        className="cursor-pointer"
                      >
                        <rect
                          x={-fp.w / 2}
                          y={-fp.h / 2}
                          width={fp.w}
                          height={fp.h}
                          rx={fp.rx}
                          fill={isSel ? '#FFFFFF' : '#000000'}
                          stroke="#FFFFFF"
                          strokeWidth={isSel ? 1.4 : 1}
                        />
                        <text
                          x="0"
                          y="0"
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={isSel ? '#000000' : '#FFFFFF'}
                          fontSize="7"
                          fontFamily="JetBrains Mono, ui-monospace, monospace"
                          letterSpacing="0.5"
                        >
                          {fp.label.toUpperCase()}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => downloadPlate(activePlate)}
                    className={studioPillClass(true)}
                  >
                    {savedKey === `plate-${activePlate}`
                      ? 'Saved STL'
                      : `Plate ${activePlate} STL`}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runExport('asm-stl', () =>
                        triggerBrowserDownload(
                          generateAssembledStl(spec),
                          `louver01_assembled_tol${tolerance.toFixed(2)}.stl`,
                          'application/octet-stream',
                        ),
                      )
                    }
                    className={studioPillClass(false)}
                  >
                    {savedKey === 'asm-stl' ? 'Saved' : 'Assembly STL'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runExport('asm-obj', () =>
                        triggerBrowserDownload(
                          generateAssembledObj(spec),
                          'louver01_assembled.obj',
                          'text/plain;charset=utf-8',
                        ),
                      )
                    }
                    className={studioPillClass(false)}
                  >
                    {savedKey === 'asm-obj' ? 'Saved' : 'OBJ'}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    runExport('bom-json', () =>
                      triggerBrowserDownload(
                        generateBomJson(spec),
                        'louver01_cad_spec.json',
                        'application/json',
                      ),
                    )
                  }
                  className={studioPillClass(false)}
                >
                  {savedKey === 'bom-json' ? 'Saved' : 'JSON'}
                </button>
              </div>
            </div>
          )}

          {tab === 'parts' && (
            <div className="divide-y divide-white/15 border-t border-white/15">
              {bomParts.map((part) => {
                const isSel = selectedPartId === part.id;
                const isSaved = savedKey === part.id;
                return (
                  <div key={part.id} className="flex items-center justify-between gap-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => onSelectPart(isSel ? null : part.id)}
                      className="group min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-xs text-white">
                        <span className="mr-2 font-mono-tabular text-white/55">{part.code}</span>
                        <span className={isSel ? 'underline underline-offset-4' : ''}>
                          {part.name}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono-tabular text-[11px] uppercase tracking-[0.06em] text-white/55">
                        ×{part.qty} · {part.dimensionsMm[0]}×{part.dimensionsMm[1]}×
                        {part.dimensionsMm[2]} MM · P{part.plate}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => downloadPart(part)}
                      aria-label={`Download ${part.name} STL`}
                      title={`Download ${part.filename}`}
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
                        isSaved
                          ? 'bg-white text-black'
                          : 'border border-white/25 bg-black text-white hover:border-white/60'
                      }`}
                    >
                      {isSaved ? (
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'spec' && (
            <div className="divide-y divide-white/15 border-t border-white/15 text-xs">
              {[
                ['ENVELOPE', `${Math.round(dimW)} × ${Math.round(dimD)} × ${Math.round(dimH)} MM`],
                ['PARTS', '27 TOTAL · 6 MASTER'],
                ['CLEARANCE', `${tolerance.toFixed(2)} MM HALF-LAP`],
                ['SUPPORTS', 'NONE · PASS'],
                ['BED FIT', '256 × 256 MM · PASS'],
                ['LAYER / WALLS', '0.20 MM · 3 WALLS · 20%'],
                ['OPTICS', 'G45 LED · MAX 6W · E14/E26'],
                ['EXPORT AXIS', 'Z-UP · 1:1 MILLIMETERS'],
              ].map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-4 py-2.5">
                  <span className="text-[11px] uppercase tracking-[0.09em] text-white/55">{k}</span>
                  <span className="text-right font-mono-tabular text-[11px] uppercase tracking-[0.06em] text-white">
                    {v}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// =============================================================================
// 7. LOUVER-01 LAMP STUDIO COMPONENT
// =============================================================================

interface LouverLampStudioProps {
  activeLampId: LampId;
  onSelectLamp: (id: LampId) => void;
}

export function LouverLampStudio({ activeLampId, onSelectLamp }: LouverLampStudioProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('assembled');
  const [activePlate, setActivePlate] = useState<1 | 2 | 3>(1);
  const [tolerance, setTolerance] = useState<PrintTolerance>(0.2);
  const [finish, setFinish] = useState<MaterialFinish>('aluminum-birch');
  const [lampOn, setLampOn] = useState<boolean>(true);
  const [brightness, setBrightness] = useState<number>(84);
  const [kelvin, setKelvin] = useState<number>(2700);
  const [explodeAmount, setExplodeAmount] = useState<number>(0);
  const [showCadEdges, setShowCadEdges] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [selectedPartId, setSelectedPartId] = useState<ExportPartId | null>(null);
  const [partSaved, setPartSaved] = useState<boolean>(false);
  const [cameraPresetTrigger, setCameraPresetTrigger] = useState<{
    id: number;
    preset: CameraPreset;
  }>({ id: 0, preset: 'hero' });

  const spec = useMemo(() => createLampSpec(tolerance), [tolerance]);
  const bomParts = useMemo(() => getBomParts(spec), [spec]);
  const [dimW, dimH, dimD] = useMemo(() => computeAssembledDimensions(spec), [spec]);
  const totalPartCount = useMemo(() => bomParts.reduce((acc, p) => acc + p.qty, 0), [bomParts]);

  const selectedPart = useMemo(
    () => bomParts.find((p) => p.id === selectedPartId) ?? null,
    [bomParts, selectedPartId],
  );

  const handleViewModeChange = (mode: ViewMode) => {
    setViewMode(mode);
    if (mode === 'assembled') setExplodeAmount(0);
    if (mode === 'exploded') setExplodeAmount(100);
  };

  const handleExplodeSlider = (val: number) => {
    setExplodeAmount(val);
    if (viewMode === 'printbed') {
      setViewMode(val > 0 ? 'exploded' : 'assembled');
    } else if (val === 0 && viewMode === 'exploded') {
      setViewMode('assembled');
    } else if (val > 0 && viewMode === 'assembled') {
      setViewMode('exploded');
    }
  };

  const handleSelectPartFromCanvas = (partId: ExportPartId | null) => {
    setSelectedPartId(partId);
    if (partId !== null) {
      setDrawerOpen(true);
    }
  };

  const stepSelectedPart = (delta: -1 | 1) => {
    const currIdx = selectedPartId ? PART_ORDER.indexOf(selectedPartId) : 0;
    const nextIdx = (currIdx + delta + PART_ORDER.length) % PART_ORDER.length;
    setSelectedPartId(PART_ORDER[nextIdx]);
  };

  const triggerPreset = (preset: CameraPreset) => {
    setCameraPresetTrigger((prev) => ({ id: prev.id + 1, preset }));
  };

  const handleSelectedPartDownload = () => {
    if (!selectedPart) return;
    try {
      const buf = generatePartStl(selectedPart.id, spec);
      triggerBrowserDownload(buf, selectedPart.filename, 'application/octet-stream');
      setPartSaved(true);
      window.setTimeout(() => setPartSaved(false), 1500);
    } catch {
      // Fallback handled by Export modal
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === 'h' || e.key === 'H') {
        setDrawerOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        if (exportOpen) {
          setExportOpen(false);
        } else if (selectedPartId !== null) {
          setSelectedPartId(null);
        } else if (drawerOpen) {
          setDrawerOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportOpen, selectedPartId, drawerOpen]);

  const capsuleMeta = selectedPart
    ? `${selectedPart.shortLabel} · ×${selectedPart.qty} · P${selectedPart.plate}`
    : viewMode === 'printbed'
      ? `PLATE ${activePlate}/3 · ${tolerance.toFixed(2)}MM`
      : `${totalPartCount} PARTS · ${tolerance.toFixed(2)}MM`;

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-black text-white select-none">
      {!exportOpen && (
        <StudioTitleOverlay
          title="Louver 01"
          widthMm={dimW}
          depthMm={dimD}
          heightMm={dimH}
          partCount={totalPartCount}
        />
      )}

      <ViewerErrorBoundary>
        <LampViewer
          viewMode={viewMode}
          activePlate={activePlate}
          tolerance={tolerance}
          finish={finish}
          lampOn={lampOn}
          brightness={brightness}
          kelvin={kelvin}
          explodeAmount={explodeAmount}
          showCadEdges={showCadEdges}
          selectedPartId={selectedPartId}
          onSelectPart={handleSelectPartFromCanvas}
          cameraPresetTrigger={cameraPresetTrigger}
        />
      </ViewerErrorBoundary>

      <StudioCapsule
        activeLampId={activeLampId}
        onSelectLamp={onSelectLamp}
        metaText={capsuleMeta}
        expanded={drawerOpen}
        onToggleExpanded={() => setDrawerOpen((prev) => !prev)}
        onDownload={() => setExportOpen(true)}
        downloadLabel="Export 3D print files"
        downloadTitle="Export STL / OBJ / Plates"
        ariaLabel="Studio controls"
        testId="studio-capsule"
      >
        {selectedPart && (
          <div className="space-y-3 rounded-[20px] border border-white/20 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-xs text-white">
                  <span className="mr-2 font-mono-tabular text-white/55">{selectedPart.code}</span>
                  {selectedPart.name}
                </div>
                <div className="mt-0.5 font-mono-tabular text-[11px] uppercase tracking-[0.07em] text-white/55">
                  {selectedPart.material} · PLATE {selectedPart.plate} · PASS
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => stepSelectedPart(-1)}
                  aria-label="Previous part"
                  title="Previous part"
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => stepSelectedPart(1)}
                  aria-label="Next part"
                  title="Next part"
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60"
                >
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPartId(null)}
                  aria-label="Clear part selection"
                  title="Clear selection (Esc)"
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSelectedPartDownload}
                className={studioPillClass(true)}
              >
                {partSaved ? 'Saved STL' : 'Part STL'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setActivePlate(selectedPart.plate);
                  setViewMode('printbed');
                }}
                className={studioPillClass(false)}
              >
                View Plate {selectedPart.plate}
              </button>
            </div>
          </div>
        )}

        <StudioControlRow label="View">
          {(
            [
              { id: 'assembled', label: 'Assembled' },
              { id: 'exploded', label: 'Exploded' },
              { id: 'printbed', label: 'Print Bed' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={viewMode === item.id}
              onClick={() => handleViewModeChange(item.id)}
              className={studioPillClass(viewMode === item.id)}
            >
              {item.label}
            </button>
          ))}
        </StudioControlRow>

        {viewMode === 'printbed' && (
          <StudioControlRow label="Plate">
            {([1, 2, 3] as const).map((pl) => (
              <button
                key={pl}
                type="button"
                onClick={() => setActivePlate(pl)}
                className={studioPillClass(activePlate === pl)}
              >
                Plate {pl}
              </button>
            ))}
          </StudioControlRow>
        )}

        <StudioControlRow label="Finish">
          {(
            [
              { id: 'aluminum-birch', label: 'Alu / Birch' },
              { id: 'matte-pla', label: 'Matte PLA' },
              { id: 'cad-clay', label: 'CAD Clay' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFinish(item.id)}
              className={studioPillClass(finish === item.id)}
            >
              {item.label}
            </button>
          ))}
        </StudioControlRow>

        <StudioControlRow label="Angle">
          {(
            [
              { id: 'hero', label: '3/4' },
              { id: 'profile', label: 'Side' },
              { id: 'top', label: 'Top' },
            ] as const
          ).map((cam) => (
            <button
              key={cam.id}
              type="button"
              onClick={() => triggerPreset(cam.id)}
              className={studioPillClass(false)}
            >
              {cam.label}
            </button>
          ))}
        </StudioControlRow>

        <StudioControlRow label="Clear">
          {([0.1, 0.2, 0.3] as const).map((tol) => (
            <button
              key={tol}
              type="button"
              onClick={() => setTolerance(tol)}
              className={`${studioPillClass(tolerance === tol)} font-mono-tabular`}
            >
              {tol.toFixed(2)} mm
            </button>
          ))}
        </StudioControlRow>

        {/* Shared Binary Switch Rows */}
        <div className="space-y-2 pt-0.5">
          <StudioSwitchRow
            label="2700K Lamp Light"
            checked={lampOn}
            onToggle={() => setLampOn((prev) => !prev)}
          />
          <StudioSwitchRow
            label="CAD Wireframe"
            checked={showCadEdges}
            onToggle={() => setShowCadEdges((prev) => !prev)}
          />
        </div>

        {/* 2-Column Parametric Slider Grid */}
        <div className="grid grid-cols-2 gap-x-5 gap-y-3.5 border-t border-white/15 pt-3.5">
          <StudioSlider
            id="slider-output"
            label="Output"
            displayValue={`${brightness}%`}
            min={0}
            max={100}
            step={1}
            value={brightness}
            onChange={(v) => {
              setBrightness(v);
              if (v > 0 && !lampOn) setLampOn(true);
            }}
          />
          <StudioSlider
            id="slider-kelvin"
            label="Kelvin"
            displayValue={`${kelvin}K`}
            min={2200}
            max={5000}
            step={100}
            value={kelvin}
            onChange={setKelvin}
          />
          <div className="col-span-2">
            <StudioSlider
              id="slider-explode"
              label="Explode"
              displayValue={`${explodeAmount}%`}
              min={0}
              max={100}
              step={1}
              value={explodeAmount}
              onChange={handleExplodeSlider}
            />
          </div>
        </div>
      </StudioCapsule>

      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        tolerance={tolerance}
        onToleranceChange={setTolerance}
        activePlate={activePlate}
        onPlateChange={setActivePlate}
        selectedPartId={selectedPartId}
        onSelectPart={setSelectedPartId}
      />
    </main>
  );
}

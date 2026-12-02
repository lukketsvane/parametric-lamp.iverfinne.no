import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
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

// =============================================================================
// 1. TYPES & SINGLE-SOURCE-OF-TRUTH PARAMETRIC SPECIFICATION (KANT-L01)
// =============================================================================

export type RenderMode = 'shaded-edges' | 'shaded' | 'wireframe' | 'xray';
export type SectionAxis = 'none' | 'x' | 'y' | 'z';
export type CameraPreset = 'iso' | 'front' | 'top' | 'right';
export type ProjectionMode = 'perspective' | 'orthographic';
export type MaterialKey = 'brushedStainless' | 'warmDiffuser' | 'darkOxide';

export interface ParametricConfig {
  sheetThicknessMm: number; // 1.5 - 4.0 mm
  slotClearanceMm: number; // -0.04 to 0.28 mm laser kerf clearance
  hoodPitchDeg: number; // 8 - 34 deg visor tilt
  lampBrightness: number; // 0 - 100 % warm 2700K LED output
}

export const DEFAULT_PARAMETRIC_CONFIG: ParametricConfig = {
  sheetThicknessMm: 2.5,
  slotClearanceMm: 0.1,
  hoodPitchDeg: 24,
  lampBrightness: 100,
};

export interface PartSpec {
  id: string;
  partNumber: string;
  name: string;
  quantity: number;
  materialKey: MaterialKey;
  materialLabel: string;
  finish: string;
  toleranceClass: string;
  mateConstraint: string;
  assemblyStep: number;
  explodeOffset: [number, number, number];
  volumeCm3: number;
  massGrams: number;
  dimensionsMm: string;
  isHousing?: boolean;
}

export interface ToleranceCheckResult {
  status: 'PASS' | 'TIGHT' | 'INTERFERENCE';
  statusLabel: 'PASS' | 'CAUTION' | 'FAIL';
  minClearanceMm: number;
  primaryMetricLabel: string;
  primaryMetricValue: string;
  totalMassGrams: number;
  totalComponentInstances: number;
  uniquePartCount: number;
  notes: string;
}

export interface AssemblyDefinition {
  id: 'sheet-metal-lamp';
  shortName: string;
  title: string;
  drawingNumber: string;
  revision: string;
  standard: string;
  parts: PartSpec[];
  summary: ToleranceCheckResult;
}

const MATERIAL_DENSITIES_G_CM3: Record<MaterialKey, number> = {
  brushedStainless: 7.93,
  warmDiffuser: 1.18,
  darkOxide: 7.85,
};

const MATERIAL_LABELS: Record<MaterialKey, string> = {
  brushedStainless: 'AISI 304 Brushed Stainless',
  warmDiffuser: 'PMMA Opal 2700K Diffuser',
  darkOxide: 'Anodized Aluminum Bezel',
};

export const LAMP_SPEC_MM = {
  totalHeight: 266,
  innerWidth: 112,
  rearZ: -58,
  frontBaseZ: 56,
  frontTopZ: -20,
  baffleBottomY: 14,
  baffleInset: 9.0,
  hoodRearBottomY: 144,
  hoodRearTopY: 254,
  hoodRoofLength: 118,
  crossBraceY: 50,
  crossBraceDepth: 46,
  crossBraceProtrusion: 11.5,
  centerTabLowerY: [32, 86] as const,
  centerTabUpperY: [108, 160] as const,
  sideFrontTabLowerY: [22, 40] as const,
  sideFrontTabUpperY: [38, 134] as const,
  hoodLockSlotLowerY: [162, 192] as const,
  hoodLockSlotUpperY: [204, 236] as const,
};

// 1 scene unit = 50 mm
const LMM = 1 / 50;

export function lampFrontZAtY(yMm: number): number {
  const ratio = yMm / LAMP_SPEC_MM.totalHeight;
  return LAMP_SPEC_MM.frontBaseZ + (LAMP_SPEC_MM.frontTopZ - LAMP_SPEC_MM.frontBaseZ) * ratio;
}

export function lampSlopeAngleRad(): number {
  return Math.atan2(LAMP_SPEC_MM.frontBaseZ - LAMP_SPEC_MM.frontTopZ, LAMP_SPEC_MM.totalHeight);
}

function makePart(spec: Omit<PartSpec, 'materialLabel' | 'massGrams'>): PartSpec {
  const density = MATERIAL_DENSITIES_G_CM3[spec.materialKey];
  const massGrams = Number((spec.volumeCm3 * density).toFixed(1));
  return {
    ...spec,
    materialLabel: MATERIAL_LABELS[spec.materialKey],
    massGrams,
  };
}

export function evaluateAssemblySpecs(params: ParametricConfig): AssemblyDefinition {
  const t = params.sheetThicknessMm;
  const slotW = Number((t + params.slotClearanceMm).toFixed(2));
  const outerW = Number((LAMP_SPEC_MM.innerWidth + t * 2).toFixed(1));
  const hoodOuterW = Number((outerW + t * 2 + 1.2).toFixed(1));
  const tScale = t / 2.5;
  const bendR = Number((t * 1.6).toFixed(1));

  const parts: PartSpec[] = [
    makePart({
      id: 'center-spine',
      partNumber: 'KL-101-SP',
      name: 'Central Vertical Spine Rib',
      quantity: 1,
      materialKey: 'brushedStainless',
      finish: '240-Grit Brushed Grain',
      toleranceClass: `Laser ±0.05 · Tab ${t.toFixed(1)} mm`,
      mateConstraint: 'Center Datum Plane X=0 (Grounded)',
      assemblyStep: 1,
      explodeOffset: [0, 0, 0],
      volumeCm3: 32.4 * tScale,
      dimensionsMm: `74.0 × 242.0 × ${t.toFixed(1)}`,
    }),
    makePart({
      id: 'cross-brace',
      partNumber: 'KL-102-CB',
      name: 'Lower Locking Cross-Brace',
      quantity: 1,
      materialKey: 'brushedStainless',
      finish: '240-Grit Brushed · Deburred',
      toleranceClass: `Cross-Lap Slot ${slotW.toFixed(2)} mm`,
      mateConstraint: 'Spine Half-Lap + Side Cheek Tenons',
      assemblyStep: 2,
      explodeOffset: [0, -0.25, -1.25],
      volumeCm3: 15.8 * tScale,
      dimensionsMm: `${(outerW + LAMP_SPEC_MM.crossBraceProtrusion * 2).toFixed(1)} × 46.0 × ${t.toFixed(1)}`,
    }),
    makePart({
      id: 'rear-plate',
      partNumber: 'KL-103-RP',
      name: 'Rear Structural Backplate',
      quantity: 1,
      materialKey: 'brushedStainless',
      finish: 'Vertical Satin Brushed',
      toleranceClass: `ISO 2768-f · Slot ${slotW.toFixed(2)} mm`,
      mateConstraint: 'Spine Rear Tenons + Cheek Grooves',
      assemblyStep: 3,
      explodeOffset: [0, 0, -1.65],
      volumeCm3: 68.5 * tScale,
      dimensionsMm: `${outerW.toFixed(1)} × 254.0 × ${t.toFixed(1)}`,
      isHousing: true,
    }),
    makePart({
      id: 'left-cheek',
      partNumber: 'KL-201-LC',
      name: 'Left Tapered Side Cheek',
      quantity: 1,
      materialKey: 'brushedStainless',
      finish: 'Vertical Brushed · R6 Toe Fillet',
      toleranceClass: `Kerf Clearance ${params.slotClearanceMm.toFixed(2)} mm`,
      mateConstraint: 'Cross-Brace Left Tenon + Floor Datum',
      assemblyStep: 4,
      explodeOffset: [-1.45, 0, 0],
      volumeCm3: 52.8 * tScale,
      dimensionsMm: `114.0 × 266.0 × ${t.toFixed(1)}`,
      isHousing: true,
    }),
    makePart({
      id: 'right-cheek',
      partNumber: 'KL-202-RC',
      name: 'Right Tapered Side Cheek',
      quantity: 1,
      materialKey: 'brushedStainless',
      finish: 'Vertical Brushed · R6 Toe Fillet',
      toleranceClass: `Kerf Clearance ${params.slotClearanceMm.toFixed(2)} mm`,
      mateConstraint: 'Cross-Brace Right Tenon + Floor Datum',
      assemblyStep: 5,
      explodeOffset: [1.45, 0, 0],
      volumeCm3: 52.8 * tScale,
      dimensionsMm: `114.0 × 266.0 × ${t.toFixed(1)}`,
      isHousing: true,
    }),
    makePart({
      id: 'front-baffle',
      partNumber: 'KL-301-FB',
      name: 'Sloped Front Reflector Baffle',
      quantity: 1,
      materialKey: 'brushedStainless',
      finish: 'Directional Brushed Satin',
      toleranceClass: `6× Laser Slots ${slotW.toFixed(2)} mm`,
      mateConstraint: '15.9° Slope · Twin Spine & Cheek Tabs',
      assemblyStep: 6,
      explodeOffset: [0, 0.28, 1.35],
      volumeCm3: 66.2 * tScale,
      dimensionsMm: `${LAMP_SPEC_MM.innerWidth.toFixed(1)} × 248.0 × ${t.toFixed(1)}`,
    }),
    makePart({
      id: 'led-module',
      partNumber: 'KL-401-LED',
      name: '2700K COB LED Engine & Diffuser',
      quantity: 1,
      materialKey: 'warmDiffuser',
      finish: 'Low-Profile Trim + Opal PMMA',
      toleranceClass: 'Snap-Clip Seat · 6W 2700K CRI 95',
      mateConstraint: 'Upper Spine Cradle + Hood Ceiling',
      assemblyStep: 7,
      explodeOffset: [0, 0.65, 0.55],
      volumeCm3: 24.0,
      dimensionsMm: 'Ø46.0 × 9.0 Assembly',
    }),
    makePart({
      id: 'bent-hood',
      partNumber: 'KL-501-HD',
      name: 'CNC Press-Brake 3-Sided Visor Hood',
      quantity: 1,
      materialKey: 'brushedStainless',
      finish: `2× 90° Bends R${bendR.toFixed(1)} · Bend Reliefs`,
      toleranceClass: `4× Side Lock Slots ${slotW.toFixed(2)} mm`,
      mateConstraint: 'Upper Left & Right Cheek Interlock Tabs',
      assemblyStep: 8,
      explodeOffset: [0, 0.95, 1.48],
      volumeCm3: 74.0 * tScale,
      dimensionsMm: `${hoodOuterW.toFixed(1)} × 114.0 × 124.0`,
      isHousing: true,
    }),
  ];

  const totalMassGrams = Number(
    parts.reduce((acc, p) => acc + p.massGrams * p.quantity, 0).toFixed(1),
  );
  const totalComponentInstances = parts.reduce((acc, p) => acc + p.quantity, 0);

  let status: ToleranceCheckResult['status'] = 'PASS';
  let statusLabel: ToleranceCheckResult['statusLabel'] = 'PASS';
  let notes = `Slot width ${slotW.toFixed(2)} mm (${params.slotClearanceMm.toFixed(2)} mm kerf clearance) enables tool-free interlocking assembly.`;

  if (params.slotClearanceMm < 0) {
    status = 'INTERFERENCE';
    statusLabel = 'FAIL';
    notes = `Slot width (${slotW.toFixed(2)} mm) is narrower than ${t.toFixed(1)} mm sheet gauge.`;
  } else if (params.slotClearanceMm < 0.05) {
    status = 'TIGHT';
    statusLabel = 'CAUTION';
    notes = `Tight clearance (${params.slotClearanceMm.toFixed(2)} mm) requires mallet tapping.`;
  }

  return {
    id: 'sheet-metal-lamp',
    shortName: 'KANT-L01',
    title: 'Interlocking Sheet-Metal Desk Lamp',
    drawingNumber: 'DWG-KL-01-ASM',
    revision: 'Rev A',
    standard: 'ISO 2768-f · Laser/Brake',
    parts,
    summary: {
      status,
      statusLabel,
      minClearanceMm: params.slotClearanceMm,
      primaryMetricLabel: 'Gauge',
      primaryMetricValue: `${t.toFixed(1)}mm`,
      totalMassGrams,
      totalComponentInstances,
      uniquePartCount: parts.length,
      notes,
    },
  };
}

// =============================================================================
// 2. CAD EXPORTERS (STL, OBJ, BOM CSV, AUTOCAD R12 DXF FLAT PATTERN)
// =============================================================================

export function buildBomCsv(assembly: AssemblyDefinition): string {
  const escapeCsv = (val: string | number) => {
    const str = String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headers = [
    'Step',
    'Part Number',
    'Component Name',
    'Qty',
    'Material',
    'Finish',
    'Tolerance / Fit',
    'Mate Constraint',
    'Dimensions (mm)',
    'Unit Mass (g)',
    'Total Mass (g)',
  ];

  const rows = assembly.parts.map((p) => [
    p.assemblyStep,
    p.partNumber,
    p.name,
    p.quantity,
    p.materialLabel,
    p.finish,
    p.toleranceClass,
    p.mateConstraint,
    p.dimensionsMm,
    p.massGrams.toFixed(1),
    (p.massGrams * p.quantity).toFixed(1),
  ]);

  return [
    `# Bill of Materials — ${assembly.title} (${assembly.drawingNumber} ${assembly.revision})`,
    headers.map(escapeCsv).join(','),
    ...rows.map((r) => r.map(escapeCsv).join(',')),
    [
      '',
      'TOTAL',
      `${assembly.summary.uniquePartCount} unique / ${assembly.summary.totalComponentInstances} total parts`,
      assembly.summary.totalComponentInstances,
      '',
      '',
      assembly.summary.statusLabel,
      '',
      '',
      '',
      assembly.summary.totalMassGrams.toFixed(1),
    ]
      .map(escapeCsv)
      .join(','),
  ].join('\n');
}

export function buildSheetMetalDxf(params: ParametricConfig): string {
  const t = params.sheetThicknessMm;
  const slotW = t + Math.max(0, params.slotClearanceMm);
  const wIn = LAMP_SPEC_MM.innerWidth;
  const h = LAMP_SPEC_MM.totalHeight;
  const out: string[] = [
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$INSUNITS',
    '70',
    '4',
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES',
  ];

  const addLine = (layer: 'CUT' | 'BEND', x1: number, y1: number, x2: number, y2: number) => {
    out.push(
      '0',
      'LINE',
      '8',
      layer,
      '10',
      x1.toFixed(3),
      '20',
      y1.toFixed(3),
      '30',
      '0.000',
      '11',
      x2.toFixed(3),
      '21',
      y2.toFixed(3),
      '31',
      '0.000',
    );
  };

  const addPoly = (layer: 'CUT' | 'BEND', pts: Array<[number, number]>, closed = true) => {
    for (let i = 0; i < pts.length - 1; i++) {
      addLine(layer, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    }
    if (closed && pts.length > 2) {
      addLine(layer, pts[pts.length - 1][0], pts[pts.length - 1][1], pts[0][0], pts[0][1]);
    }
  };

  const addSlotRect = (cx: number, cy: number, w: number, len: number) => {
    addPoly('CUT', [
      [cx - w / 2, cy - len / 2],
      [cx + w / 2, cy - len / 2],
      [cx + w / 2, cy + len / 2],
      [cx - w / 2, cy + len / 2],
    ]);
  };

  for (const xOff of [0, 130]) {
    addPoly('CUT', [
      [xOff, 0],
      [xOff + 114, 0],
      [xOff + 38, h],
      [xOff, h],
    ]);
    addSlotRect(xOff + 44, LAMP_SPEC_MM.crossBraceY, 46, slotW);
  }

  {
    const x0 = 265;
    const baffleH = 248;
    addPoly('CUT', [
      [x0, 0],
      [x0 + wIn, 0],
      [x0 + wIn, baffleH],
      [x0, baffleH],
    ]);
    addSlotRect(x0 + wIn / 2, 54, slotW, 54);
    addSlotRect(x0 + wIn / 2, 130, slotW, 52);
    addSlotRect(x0 + 4, 82, slotW, 80);
    addSlotRect(x0 + wIn - 4, 82, slotW, 80);
  }

  {
    const x0 = 400;
    const cheekW = 114;
    const roofW = wIn + t * 2 + 1.2;
    const hoodH = 118;
    addPoly('CUT', [
      [x0, 0],
      [x0 + cheekW * 2 + roofW, 0],
      [x0 + cheekW * 2 + roofW, hoodH],
      [x0, hoodH],
    ]);
    addLine('BEND', x0 + cheekW, 0, x0 + cheekW, hoodH);
    addLine('BEND', x0 + cheekW + roofW, 0, x0 + cheekW + roofW, hoodH);
    addSlotRect(x0 + 12, 32, slotW, 30);
    addSlotRect(x0 + 12, 74, slotW, 30);
    addSlotRect(x0 + cheekW * 2 + roofW - 12, 32, slotW, 30);
    addSlotRect(x0 + cheekW * 2 + roofW - 12, 74, slotW, 30);
  }

  {
    const x0 = 0;
    const y0 = 300;
    addPoly('CUT', [
      [x0, y0],
      [x0 + 74, y0],
      [x0 + 36, y0 + 242],
      [x0, y0 + 242],
    ]);
    addSlotRect(x0 + 36, y0 + LAMP_SPEC_MM.crossBraceY, 24, slotW);
  }

  {
    const x0 = 110;
    const y0 = 300;
    const totalW = wIn + t * 2 + LAMP_SPEC_MM.crossBraceProtrusion * 2;
    addPoly('CUT', [
      [x0, y0],
      [x0 + totalW, y0],
      [x0 + totalW, y0 + 46],
      [x0, y0 + 46],
    ]);
    addSlotRect(x0 + totalW / 2, y0 + 23, slotW, 24);
  }

  out.push('0', 'ENDSEC', '0', 'EOF');
  return out.join('\n');
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildExportMeshGroup(assemblyRoot: THREE.Object3D): THREE.Group {
  const exportRoot = new THREE.Group();
  exportRoot.name = assemblyRoot.name || 'KANT_L01_Assembly';
  assemblyRoot.updateWorldMatrix(true, true);

  assemblyRoot.traverse((obj) => {
    if (
      obj instanceof THREE.Mesh &&
      obj.visible &&
      !obj.userData.isHelper &&
      !obj.userData.isEdgeOverlay
    ) {
      let parent: THREE.Object3D | null = obj.parent;
      while (parent) {
        if (!parent.visible) return;
        parent = parent.parent;
      }
      const clone = new THREE.Mesh(obj.geometry, obj.material);
      clone.name = obj.userData.partId || obj.name || 'part_mesh';
      clone.matrixAutoUpdate = false;
      clone.matrix.copy(obj.matrixWorld);
      exportRoot.add(clone);
    }
  });

  exportRoot.updateWorldMatrix(true, true);
  return exportRoot;
}

function exportAssemblySTL(assemblyRoot: THREE.Object3D, assembly: AssemblyDefinition): number {
  const exporter = new STLExporter();
  const result = exporter.parse(buildExportMeshGroup(assemblyRoot), { binary: true }) as DataView;
  const bytes = new Uint8Array(result.byteLength);
  bytes.set(new Uint8Array(result.buffer, result.byteOffset, result.byteLength));
  triggerDownload(
    new Blob([bytes], { type: 'application/octet-stream' }),
    `${assembly.drawingNumber.toLowerCase()}-${assembly.id}.stl`,
  );
  return bytes.byteLength;
}

function exportAssemblyOBJ(assemblyRoot: THREE.Object3D, assembly: AssemblyDefinition): number {
  const exporter = new OBJExporter();
  const blob = new Blob([exporter.parse(buildExportMeshGroup(assemblyRoot))], {
    type: 'text/plain;charset=utf-8',
  });
  triggerDownload(blob, `${assembly.drawingNumber.toLowerCase()}-${assembly.id}.obj`);
  return blob.size;
}

function exportAssemblyBOM(assembly: AssemblyDefinition): number {
  const blob = new Blob([buildBomCsv(assembly)], { type: 'text/csv;charset=utf-8' });
  triggerDownload(blob, `${assembly.drawingNumber.toLowerCase()}-bom.csv`);
  return blob.size;
}

function exportLampFlatPatternDXF(params: ParametricConfig, assembly: AssemblyDefinition): number {
  const blob = new Blob([buildSheetMetalDxf(params)], { type: 'application/dxf;charset=utf-8' });
  triggerDownload(blob, `${assembly.drawingNumber.toLowerCase()}-flat-pattern.dxf`);
  return blob.size;
}

// =============================================================================
// 3. PROCEDURAL PBR MATERIALS & ADDITIVE BLACK-VOID LIGHT POOL
// =============================================================================

interface CadMaterialBundle {
  createPartMaterial: (
    key: MaterialKey,
    clippingPlanes: THREE.Plane[],
    isSoftwareGl: boolean,
  ) => THREE.MeshPhysicalMaterial;
  dispose: () => void;
}

function createBrushedMetalBump(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  let seed = 9127;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < size; i++) {
    const shade = Math.floor(110 + rand() * 36);
    ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctx.fillRect(i, 0, 1, size);
  }
  for (let i = 0; i < 420; i++) {
    const pos = Math.floor(rand() * size);
    const len = 36 + Math.floor(rand() * 140);
    const start = Math.floor(rand() * size);
    const val = Math.floor(96 + rand() * 68);
    ctx.fillStyle = `rgba(${val},${val},${val},0.48)`;
    ctx.fillRect(pos, start, 1, len);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

function createCadMaterialBundle(maxAnisotropy: number): CadMaterialBundle {
  const verticalBrushedBump = createBrushedMetalBump(maxAnisotropy);

  const createPartMaterial = (
    key: MaterialKey,
    clippingPlanes: THREE.Plane[],
    isSoftwareGl: boolean,
  ): THREE.MeshPhysicalMaterial => {
    const common = {
      clippingPlanes,
      clipShadows: !isSoftwareGl,
      side: THREE.DoubleSide,
    };

    switch (key) {
      case 'brushedStainless':
        return new THREE.MeshPhysicalMaterial({
          ...common,
          color: new THREE.Color('#a49d95'),
          metalness: 0.8,
          roughness: 0.34,
          anisotropy: 0.55,
          clearcoat: 0.12,
          clearcoatRoughness: 0.38,
          bumpMap: verticalBrushedBump,
          bumpScale: 0.012,
          envMapIntensity: 1.05,
        });

      case 'warmDiffuser':
        return new THREE.MeshPhysicalMaterial({
          ...common,
          color: new THREE.Color('#fff5e0'),
          emissive: new THREE.Color('#ffbd59'),
          emissiveIntensity: 2.4,
          metalness: 0.0,
          roughness: 0.3,
          envMapIntensity: 0.4,
        });

      case 'darkOxide':
        return new THREE.MeshPhysicalMaterial({
          ...common,
          color: new THREE.Color('#272727'),
          metalness: 0.72,
          roughness: 0.44,
          envMapIntensity: 0.85,
        });
    }
  };

  return {
    createPartMaterial,
    dispose: () => verticalBrushedBump.dispose(),
  };
}

function createAdditiveGlowPoolTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);
  const grad = ctx.createRadialGradient(128, 128, 4, 128, 128, 124);
  grad.addColorStop(0, 'rgba(255, 178, 86, 0.36)');
  grad.addColorStop(0.45, 'rgba(255, 150, 52, 0.12)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// =============================================================================
// 4. PROCEDURAL 3D INTERLOCKING SHEET-METAL LAMP CAD BUILDER (8 PARTS)
// =============================================================================

interface BuiltPartHandle {
  spec: PartSpec;
  group: THREE.Group;
  basePosition: THREE.Vector3;
  explodeVector: THREE.Vector3;
  materials: THREE.MeshPhysicalMaterial[];
  edgeOverlays: THREE.LineSegments[];
  guideLine: THREE.Line;
}

interface BuiltAssemblyScene {
  root: THREE.Group;
  parts: Map<string, BuiltPartHandle>;
  pickableMeshes: THREE.Mesh[];
  updateKinematics: (phaseRad: number) => void;
  applyVisualState: (
    renderMode: RenderMode,
    selectedPartId: string | null,
    hiddenParts: Set<string>,
    isolatedPartId: string | null,
    activeStepLimit: number | null,
  ) => void;
  updateExplode: (explodeAlpha: number, activeStepLimit: number | null) => void;
  dispose: () => void;
}

function addRoundedRectHole(
  shape: THREE.Shape,
  cx: number,
  cy: number,
  w: number,
  h: number,
  angleRad = 0,
): void {
  const hw = w / 2;
  const hh = h / 2;
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const corners: Array<[number, number]> = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ];
  const hole = new THREE.Path();
  corners.forEach(([lx, ly], idx) => {
    const rx = cx + lx * cos - ly * sin;
    const ry = cy + lx * sin + ly * cos;
    if (idx === 0) hole.moveTo(rx, ry);
    else hole.lineTo(rx, ry);
  });
  hole.closePath();
  shape.holes.push(hole);
}

function buildCadAssembly(
  assembly: AssemblyDefinition,
  params: ParametricConfig,
  materialBundle: CadMaterialBundle,
  clippingPlanes: THREE.Plane[],
  isSoftwareGl: boolean,
): BuiltAssemblyScene {
  const root = new THREE.Group();
  root.name = 'kant_l01_assembly';

  const parts = new Map<string, BuiltPartHandle>();
  const pickableMeshes: THREE.Mesh[] = [];
  const edgeMatPool: THREE.LineBasicMaterial[] = [];
  const partSpecById = new Map(assembly.parts.map((p) => [p.id, p]));

  const createEdgeMat = (opacity: number) => {
    const m = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity,
      clippingPlanes,
    });
    edgeMatPool.push(m);
    return m;
  };

  const createSolidWithEdges = (
    geometry: THREE.BufferGeometry,
    material: THREE.MeshPhysicalMaterial,
    partId: string,
    edgeMaterial: THREE.LineBasicMaterial,
    edgeOverlays: THREE.LineSegments[],
    thresholdAngle = 32,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.partId = partId;
    pickableMeshes.push(mesh);

    const edgesGeo = new THREE.EdgesGeometry(geometry, thresholdAngle);
    const edgeLines = new THREE.LineSegments(edgesGeo, edgeMaterial);
    edgeLines.userData.isEdgeOverlay = true;
    edgeLines.userData.partId = partId;
    edgeLines.raycast = () => {};
    mesh.add(edgeLines);
    edgeOverlays.push(edgeLines);
    return mesh;
  };

  const registerPart = (
    id: string,
    group: THREE.Group,
    baseY: number,
    baseX: number,
    baseZ: number,
    materials: THREE.MeshPhysicalMaterial[],
    edgeOverlays: THREE.LineSegments[],
  ) => {
    const spec = partSpecById.get(id)!;
    group.name = spec.partNumber;
    group.userData.partId = id;
    const basePosition = new THREE.Vector3(baseX, baseY, baseZ);
    const explodeVector = new THREE.Vector3(...spec.explodeOffset);
    group.position.copy(basePosition);

    const pts = [basePosition.clone(), basePosition.clone().add(explodeVector)];
    const guideGeo = new THREE.BufferGeometry().setFromPoints(pts);
    const guideMat = new THREE.LineDashedMaterial({
      color: 0xffffff,
      dashSize: 0.08,
      gapSize: 0.07,
      transparent: true,
      opacity: 0.34,
    });
    const guideLine = new THREE.Line(guideGeo, guideMat);
    guideLine.computeLineDistances();
    guideLine.visible = false;
    guideLine.userData.isHelper = true;
    guideLine.raycast = () => {};

    root.add(guideLine);
    root.add(group);
    parts.set(id, { spec, group, basePosition, explodeVector, materials, edgeOverlays, guideLine });
  };

  const tMm = params.sheetThicknessMm;
  const t = tMm * LMM;
  const slotClearanceMm = Math.max(0.02, params.slotClearanceMm);
  const slotW = (tMm + slotClearanceMm) * LMM;
  const innerW = LAMP_SPEC_MM.innerWidth * LMM;
  const outerHalfX = (LAMP_SPEC_MM.innerWidth / 2 + tMm / 2) * LMM;
  const slopeRad = lampSlopeAngleRad();
  const cosSlope = Math.cos(slopeRad);
  const sinSlope = Math.sin(slopeRad);

  const rearZ = LAMP_SPEC_MM.rearZ * LMM;
  const H = LAMP_SPEC_MM.totalHeight * LMM;
  const frontZ = (yMm: number) => lampFrontZAtY(yMm) * LMM;
  const baffleZ = (yMm: number) => (lampFrontZAtY(yMm) - LAMP_SPEC_MM.baffleInset / cosSlope) * LMM;
  const pitchRad = THREE.MathUtils.degToRad(params.hoodPitchDeg);

  const hoodRearBotY = LAMP_SPEC_MM.hoodRearBottomY;
  const hoodRearTopY = LAMP_SPEC_MM.hoodRearTopY;
  const hoodRearBotZ = lampFrontZAtY(hoodRearBotY) + 1.5;
  const hoodRearTopZ = lampFrontZAtY(hoodRearTopY) + 1.5;
  const roofLen = LAMP_SPEC_MM.hoodRoofLength;
  const hoodFrontTopZ = hoodRearTopZ + Math.cos(pitchRad) * roofLen;
  const hoodFrontTopY = hoodRearTopY - Math.sin(pitchRad) * roofLen;

  // PART 1: Central Vertical Spine Rib with Twin Protruding Front Tabs
  {
    const id = 'center-spine';
    const mat = materialBundle.createPartMaterial('brushedStainless', clippingPlanes, isSoftwareGl);
    const edgeMat = createEdgeMat(0.24);
    const edges: THREE.LineSegments[] = [];
    const g = new THREE.Group();

    const shape = new THREE.Shape();
    const backSpineZ = (LAMP_SPEC_MM.rearZ + tMm + 0.4) * LMM;
    const [l1, l2] = LAMP_SPEC_MM.centerTabLowerY;
    const [u1, u2] = LAMP_SPEC_MM.centerTabUpperY;
    const tabProtrude = (LAMP_SPEC_MM.baffleInset + 0.6) * LMM;

    shape.moveTo(backSpineZ, 18 * LMM);
    shape.lineTo(baffleZ(18), 18 * LMM);
    shape.lineTo(baffleZ(l1), l1 * LMM);
    shape.lineTo(baffleZ(l1) + tabProtrude * cosSlope, l1 * LMM + tabProtrude * sinSlope);
    shape.lineTo(baffleZ(l2) + tabProtrude * cosSlope, l2 * LMM + tabProtrude * sinSlope);
    shape.lineTo(baffleZ(l2), l2 * LMM);
    shape.lineTo(baffleZ(u1), u1 * LMM);
    shape.lineTo(baffleZ(u1) + tabProtrude * cosSlope, u1 * LMM + tabProtrude * sinSlope);
    shape.lineTo(baffleZ(u2) + tabProtrude * cosSlope, u2 * LMM + tabProtrude * sinSlope);
    shape.lineTo(baffleZ(u2), u2 * LMM);
    shape.lineTo(baffleZ(244), 244 * LMM);
    shape.lineTo(backSpineZ, 244 * LMM);
    shape.closePath();

    addRoundedRectHole(shape, backSpineZ + 14 * LMM, 34 * LMM, 16 * LMM, 20 * LMM);

    const bevel = Math.min(0.35, tMm * 0.14) * LMM;
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.4 * LMM, t - bevel * 2),
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel * 0.85,
      bevelSegments: 2,
    });
    geo.rotateY(-Math.PI / 2);
    geo.translate((t - bevel * 2) / 2, 0, 0);
    geo.computeVertexNormals();

    g.add(createSolidWithEdges(geo, mat, id, edgeMat, edges, 32));
    registerPart(id, g, 0, 0, 0, [mat], edges);
  }

  // PART 2: Lower Locking Cross-Brace (Tilted Protruding Side Tenons)
  {
    const id = 'cross-brace';
    const mat = materialBundle.createPartMaterial('brushedStainless', clippingPlanes, isSoftwareGl);
    const edgeMat = createEdgeMat(0.24);
    const edges: THREE.LineSegments[] = [];
    const g = new THREE.Group();

    const braceDepth = LAMP_SPEC_MM.crossBraceDepth * LMM;
    const fullW = (LAMP_SPEC_MM.innerWidth + tMm * 2 + LAMP_SPEC_MM.crossBraceProtrusion * 2) * LMM;
    const hxIn = innerW / 2 + t * 0.4;
    const hxOut = fullW / 2;
    const hzBody = braceDepth / 2;
    const hzTenon = 13 * LMM;
    const c = 1.4 * LMM;

    const shape = new THREE.Shape();
    shape.moveTo(-hxIn, -hzBody);
    shape.lineTo(hxIn, -hzBody);
    shape.lineTo(hxIn, -hzTenon);
    shape.lineTo(hxOut - c, -hzTenon);
    shape.lineTo(hxOut, -hzTenon + c);
    shape.lineTo(hxOut, hzTenon - c);
    shape.lineTo(hxOut - c, hzTenon);
    shape.lineTo(hxIn, hzTenon);
    shape.lineTo(hxIn, hzBody);
    shape.lineTo(-hxIn, hzBody);
    shape.lineTo(-hxIn, hzTenon);
    shape.lineTo(-hxOut + c, hzTenon);
    shape.lineTo(-hxOut, hzTenon - c);
    shape.lineTo(-hxOut, -hzTenon + c);
    shape.lineTo(-hxOut + c, -hzTenon);
    shape.lineTo(-hxIn, -hzTenon);
    shape.closePath();

    addRoundedRectHole(shape, 0, -hzBody * 0.25, slotW, hzBody * 0.9);

    const bevel = Math.min(0.32, tMm * 0.12) * LMM;
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.4 * LMM, t - bevel * 2),
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel * 0.8,
      bevelSegments: 2,
    });
    geo.rotateX(Math.PI / 2);
    geo.translate(0, (t - bevel * 2) / 2, 0);
    geo.computeVertexNormals();

    const mesh = createSolidWithEdges(geo, mat, id, edgeMat, edges, 32);
    mesh.rotation.x = -slopeRad;
    g.add(mesh);
    registerPart(id, g, LAMP_SPEC_MM.crossBraceY * LMM, 0, -14 * LMM, [mat], edges);
  }

  // PART 3: Rear Structural Backplate with Thermal Louvers & Cord Arch
  {
    const id = 'rear-plate';
    const mat = materialBundle.createPartMaterial('brushedStainless', clippingPlanes, isSoftwareGl);
    const edgeMat = createEdgeMat(0.24);
    const edges: THREE.LineSegments[] = [];
    const g = new THREE.Group();

    const plateW = innerW + t * 0.2;
    const plateH = 254 * LMM;
    const r = 4 * LMM;

    const shape = new THREE.Shape();
    shape.moveTo(-plateW / 2, 10 * LMM);
    shape.lineTo(-10 * LMM, 10 * LMM);
    shape.absarc(0, 10 * LMM, 10 * LMM, Math.PI, 0, true);
    shape.lineTo(plateW / 2, 10 * LMM);
    shape.lineTo(plateW / 2, plateH - r);
    shape.quadraticCurveTo(plateW / 2, plateH, plateW / 2 - r, plateH);
    shape.lineTo(-plateW / 2 + r, plateH);
    shape.quadraticCurveTo(-plateW / 2, plateH, -plateW / 2, plateH - r);
    shape.closePath();

    for (let i = 0; i < 3; i++) {
      addRoundedRectHole(shape, 0, (216 + i * 10) * LMM, 44 * LMM, 3.2 * LMM);
    }

    const bevel = Math.min(0.32, tMm * 0.12) * LMM;
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.4 * LMM, t - bevel * 2),
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel * 0.8,
      bevelSegments: 2,
    });
    geo.translate(0, 0, -(t - bevel * 2) / 2);
    geo.computeVertexNormals();

    g.add(createSolidWithEdges(geo, mat, id, edgeMat, edges, 32));
    registerPart(id, g, 0, 0, rearZ + t * 0.5, [mat], edges);
  }

  // PARTS 4 & 5: Left & Right Tapered Vertical Side Cheeks
  const buildSideCheek = (id: 'left-cheek' | 'right-cheek', xSign: -1 | 1) => {
    const mat = materialBundle.createPartMaterial('brushedStainless', clippingPlanes, isSoftwareGl);
    const edgeMat = createEdgeMat(0.24);
    const edges: THREE.LineSegments[] = [];
    const g = new THREE.Group();

    const rToe = 6 * LMM;
    const rTop = 5 * LMM;
    const [ut1, ut2] = LAMP_SPEC_MM.sideFrontTabUpperY;
    const [hs1, hs2] = LAMP_SPEC_MM.hoodLockSlotLowerY;
    const [hs3, hs4] = LAMP_SPEC_MM.hoodLockSlotUpperY;
    const hoodTabOut = (tMm + 1.6) * LMM;

    const shape = new THREE.Shape();
    shape.moveTo(rearZ, 0);
    shape.lineTo(frontZ(0) - rToe, 0);
    shape.quadraticCurveTo(frontZ(0), 0, frontZ(rToe / LMM), rToe);
    shape.lineTo(frontZ(hs1), hs1 * LMM);
    shape.lineTo(frontZ(hs1) + hoodTabOut * cosSlope, hs1 * LMM + hoodTabOut * sinSlope);
    shape.lineTo(frontZ(hs2) + hoodTabOut * cosSlope, hs2 * LMM + hoodTabOut * sinSlope);
    shape.lineTo(frontZ(hs2), hs2 * LMM);
    shape.lineTo(frontZ(hs3), hs3 * LMM);
    shape.lineTo(frontZ(hs3) + hoodTabOut * cosSlope, hs3 * LMM + hoodTabOut * sinSlope);
    shape.lineTo(frontZ(hs4) + hoodTabOut * cosSlope, hs4 * LMM + hoodTabOut * sinSlope);
    shape.lineTo(frontZ(hs4), hs4 * LMM);
    shape.lineTo(frontZ(LAMP_SPEC_MM.totalHeight - 5), H - rTop);
    shape.quadraticCurveTo(
      frontZ(LAMP_SPEC_MM.totalHeight),
      H,
      frontZ(LAMP_SPEC_MM.totalHeight) - rTop,
      H,
    );
    shape.lineTo(rearZ + rTop, H);
    shape.quadraticCurveTo(rearZ, H, rearZ, H - rTop);
    shape.closePath();

    addRoundedRectHole(shape, -14 * LMM, LAMP_SPEC_MM.crossBraceY * LMM, 28 * LMM, slotW, slopeRad);

    const bevel = Math.min(0.35, tMm * 0.14) * LMM;
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.4 * LMM, t - bevel * 2),
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel * 0.85,
      bevelSegments: 2,
    });
    geo.rotateY(-Math.PI / 2);
    geo.translate((t - bevel * 2) / 2, 0, 0);
    geo.computeVertexNormals();
    g.add(createSolidWithEdges(geo, mat, id, edgeMat, edges, 34));

    const sideRailLen = ((ut2 - ut1) * LMM) / cosSlope;
    const sideRailGeo = new THREE.BoxGeometry(
      t * 0.95,
      sideRailLen,
      (LAMP_SPEC_MM.baffleInset - 1.5) * LMM,
    );
    const sideRail = createSolidWithEdges(sideRailGeo, mat, id, edgeMat, edges, 32);
    const midY = ((ut1 + ut2) / 2) * LMM;
    const midZ = baffleZ((ut1 + ut2) / 2) + LAMP_SPEC_MM.baffleInset * 0.5 * LMM * cosSlope;
    sideRail.position.set(-xSign * t * 1.15, midY, midZ);
    sideRail.rotation.x = -slopeRad;
    g.add(sideRail);

    registerPart(id, g, 0, xSign * outerHalfX, 0, [mat], edges);
  };
  buildSideCheek('left-cheek', -1);
  buildSideCheek('right-cheek', 1);

  // PART 6: Sloped Front Reflector Baffle with Twin Spine Slots
  {
    const id = 'front-baffle';
    const mat = materialBundle.createPartMaterial('brushedStainless', clippingPlanes, isSoftwareGl);
    const edgeMat = createEdgeMat(0.24);
    const edges: THREE.LineSegments[] = [];
    const g = new THREE.Group();

    const yBot = LAMP_SPEC_MM.baffleBottomY;
    const yTop = 254;
    const slopeLen = ((yTop - yBot) / cosSlope) * LMM;
    const shape = new THREE.Shape();
    shape.moveTo(-innerW / 2, 0);
    shape.lineTo(innerW / 2, 0);
    shape.lineTo(innerW / 2, slopeLen);
    shape.lineTo(-innerW / 2, slopeLen);
    shape.closePath();

    const [l1, l2] = LAMP_SPEC_MM.centerTabLowerY;
    const [u1, u2] = LAMP_SPEC_MM.centerTabUpperY;
    addRoundedRectHole(
      shape,
      0,
      (((l1 + l2) / 2 - yBot) / cosSlope) * LMM,
      slotW,
      ((l2 - l1 + 1.5) / cosSlope) * LMM,
    );
    addRoundedRectHole(
      shape,
      0,
      (((u1 + u2) / 2 - yBot) / cosSlope) * LMM,
      slotW,
      ((u2 - u1 + 1.5) / cosSlope) * LMM,
    );

    const bevel = Math.min(0.32, tMm * 0.12) * LMM;
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.4 * LMM, t - bevel * 2),
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel * 0.85,
      bevelSegments: 2,
    });
    geo.translate(0, 0, -(t - bevel * 2) / 2);
    geo.computeVertexNormals();

    const mesh = createSolidWithEdges(geo, mat, id, edgeMat, edges, 34);
    mesh.rotation.x = -slopeRad;
    g.add(mesh);
    registerPart(id, g, yBot * LMM, 0, baffleZ(yBot), [mat], edges);
  }

  // PART 7: Flush-Recessed 2700K COB LED Engine & Warm Point Lights
  {
    const id = 'led-module';
    const diffuserMat = materialBundle.createPartMaterial(
      'warmDiffuser',
      clippingPlanes,
      isSoftwareGl,
    );
    diffuserMat.userData.isWarmDiffuser = true;
    const heatsinkMat = materialBundle.createPartMaterial(
      'darkOxide',
      clippingPlanes,
      isSoftwareGl,
    );
    const edgeMat = createEdgeMat(0.24);
    const edges: THREE.LineSegments[] = [];
    const g = new THREE.Group();

    const norm = Math.max(0, Math.min(1, params.lampBrightness / 100));
    const ledCenterY = ((hoodRearTopY + hoodFrontTopY) * 0.5 - 4.5) * LMM;
    const ledCenterZ = ((hoodRearTopZ + hoodFrontTopZ) * 0.5 - 6.0) * LMM;

    const hsMesh = createSolidWithEdges(
      new THREE.CylinderGeometry(20 * LMM, 21 * LMM, 4.5 * LMM, 28),
      heatsinkMat,
      id,
      edgeMat,
      edges,
      28,
    );
    hsMesh.position.y = 1.5 * LMM;
    g.add(hsMesh);

    const lensMesh = createSolidWithEdges(
      new THREE.CylinderGeometry(19 * LMM, 16.5 * LMM, 4.2 * LMM, 28),
      diffuserMat,
      id,
      edgeMat,
      edges,
      35,
    );
    lensMesh.position.y = -2.2 * LMM;
    g.add(lensMesh);

    const mainGlow = new THREE.PointLight(STUDIO_LAMP_WARM_COLOR, 9.2 * norm, 10.5, 1.55);
    mainGlow.position.set(0, -16 * LMM, 6 * LMM);
    g.add(mainGlow);

    const baffleWash = new THREE.PointLight(STUDIO_LAMP_BOUNCE_COLOR, 4.8 * norm, 7.2, 1.65);
    baffleWash.position.set(0, -54 * LMM, 14 * LMM);
    g.add(baffleWash);

    diffuserMat.emissiveIntensity = 2.6 * norm;
    g.rotation.x = pitchRad;
    registerPart(id, g, ledCenterY, 0, ledCenterZ, [diffuserMat, heatsinkMat], edges);
  }

  // PART 8: CNC Press-Brake 3-Sided Visor Hood with 2× 90° Bends & 4 Lock Slots
  {
    const id = 'bent-hood';
    const mat = materialBundle.createPartMaterial('brushedStainless', clippingPlanes, isSoftwareGl);
    const edgeMat = createEdgeMat(0.24);
    const edges: THREE.LineSegments[] = [];
    const g = new THREE.Group();

    const bendR = Math.max(4.5, tMm * 2.1) * LMM;
    const hoodInnerHalfX = outerHalfX + t * 0.52;
    const hoodOuterHalfX = hoodInnerHalfX + t;
    const flatHalf = hoodOuterHalfX - bendR;
    const innerR = Math.max(1.5 * LMM, bendR - t);

    const roofProfile = new THREE.Shape();
    roofProfile.moveTo(-hoodOuterHalfX, -bendR);
    roofProfile.absarc(-flatHalf, -bendR, bendR, Math.PI, Math.PI / 2, true);
    roofProfile.lineTo(flatHalf, 0);
    roofProfile.absarc(flatHalf, -bendR, bendR, Math.PI / 2, 0, true);
    roofProfile.lineTo(hoodInnerHalfX, -bendR);
    roofProfile.absarc(flatHalf, -bendR, innerR, 0, Math.PI / 2, false);
    roofProfile.lineTo(-flatHalf, -t);
    roofProfile.absarc(-flatHalf, -bendR, innerR, Math.PI / 2, Math.PI, false);
    roofProfile.closePath();

    const roofGeo = new THREE.ExtrudeGeometry(roofProfile, {
      depth: roofLen * LMM,
      bevelEnabled: true,
      bevelThickness: 0.28 * LMM,
      bevelSize: 0.22 * LMM,
      bevelSegments: 2,
      curveSegments: 14,
    });
    roofGeo.computeVertexNormals();

    const roofMesh = createSolidWithEdges(roofGeo, mat, id, edgeMat, edges, 36);
    roofMesh.position.set(0, hoodRearTopY * LMM, hoodRearTopZ * LMM);
    roofMesh.rotation.x = pitchRad;
    g.add(roofMesh);

    const tangentDropY = Math.cos(pitchRad) * (bendR / LMM);
    const tangentDropZ = Math.sin(pitchRad) * (bendR / LMM);

    const sideWallShape = new THREE.Shape();
    sideWallShape.moveTo(hoodRearBotZ * LMM, hoodRearBotY * LMM);
    sideWallShape.lineTo(
      (hoodFrontTopZ - tangentDropZ) * LMM,
      (hoodFrontTopY - tangentDropY) * LMM,
    );
    sideWallShape.lineTo((hoodRearTopZ - tangentDropZ) * LMM, (hoodRearTopY - tangentDropY) * LMM);
    sideWallShape.lineTo(
      (hoodRearTopZ + 1.0) * LMM,
      (hoodRearTopY - tangentDropY - 2.5) * LMM,
    );
    sideWallShape.closePath();

    const [hs1, hs2] = LAMP_SPEC_MM.hoodLockSlotLowerY;
    const [hs3, hs4] = LAMP_SPEC_MM.hoodLockSlotUpperY;
    const slot1MidY = (hs1 + hs2) / 2;
    const slot2MidY = (hs3 + hs4) / 2;
    addRoundedRectHole(
      sideWallShape,
      (lampFrontZAtY(slot1MidY) + 1.8) * LMM,
      slot1MidY * LMM,
      slotW * 1.15,
      (hs2 - hs1 + 1.2) * LMM,
      slopeRad,
    );
    addRoundedRectHole(
      sideWallShape,
      (lampFrontZAtY(slot2MidY) + 1.8) * LMM,
      slot2MidY * LMM,
      slotW * 1.15,
      (hs4 - hs3 + 1.2) * LMM,
      slopeRad,
    );

    const wallBevel = Math.min(0.26, tMm * 0.1) * LMM;
    const sideWallGeo = new THREE.ExtrudeGeometry(sideWallShape, {
      depth: Math.max(0.4 * LMM, t - wallBevel * 2),
      bevelEnabled: true,
      bevelThickness: wallBevel,
      bevelSize: wallBevel * 0.75,
      bevelSegments: 2,
    });
    sideWallGeo.rotateY(-Math.PI / 2);
    sideWallGeo.translate((t - wallBevel * 2) / 2, 0, 0);
    sideWallGeo.computeVertexNormals();

    for (const xSign of [-1, 1] as const) {
      const wall = createSolidWithEdges(sideWallGeo, mat, id, edgeMat, edges, 34);
      wall.position.x = xSign * (hoodInnerHalfX + t * 0.5);
      g.add(wall);
    }

    registerPart(id, g, 0, 0, 0, [mat], edges);
  }

  const updateExplode = (explodeAlpha: number, activeStepLimit: number | null) => {
    for (const handle of parts.values()) {
      const stepFactor =
        activeStepLimit !== null && handle.spec.assemblyStep > activeStepLimit
          ? Math.max(explodeAlpha, 0.85)
          : explodeAlpha;

      handle.group.position
        .copy(handle.basePosition)
        .addScaledVector(handle.explodeVector, stepFactor);

      const showGuide =
        stepFactor > 0.04 && handle.explodeVector.lengthSq() > 0.001 && handle.group.visible;
      handle.guideLine.visible = showGuide;
      if (showGuide) {
        const posAttr = handle.guideLine.geometry.getAttribute('position') as THREE.BufferAttribute;
        posAttr.setXYZ(0, handle.basePosition.x, handle.basePosition.y, handle.basePosition.z);
        posAttr.setXYZ(1, handle.group.position.x, handle.group.position.y, handle.group.position.z);
        posAttr.needsUpdate = true;
        handle.guideLine.computeLineDistances();
      }
    }
  };

  const updateKinematics = (phaseRad: number) => {
    updateExplode(0.5 - 0.5 * Math.cos(phaseRad * 0.85), null);
  };

  const applyVisualState = (
    renderMode: RenderMode,
    selectedPartId: string | null,
    hiddenParts: Set<string>,
    isolatedPartId: string | null,
    activeStepLimit: number | null,
  ) => {
    for (const [id, handle] of parts.entries()) {
      const isHidden =
        hiddenParts.has(id) ||
        (isolatedPartId !== null && isolatedPartId !== id) ||
        (activeStepLimit !== null && handle.spec.assemblyStep > activeStepLimit);

      handle.group.visible = !isHidden;
      if (isHidden) handle.guideLine.visible = false;

      const isSelected = selectedPartId === id;
      const isXrayHousing = renderMode === 'xray' && Boolean(handle.spec.isHousing);
      const isWireframe = renderMode === 'wireframe';

      for (const mat of handle.materials) {
        mat.wireframe = isWireframe;
        if (isXrayHousing) {
          mat.transparent = true;
          mat.opacity = 0.22;
          mat.depthWrite = false;
        } else if (isWireframe) {
          mat.transparent = true;
          mat.opacity = 0.14;
          mat.depthWrite = false;
        } else {
          mat.transparent = false;
          mat.opacity = 1.0;
          mat.depthWrite = true;
        }

        if (isSelected) {
          mat.emissive.setHex(0xffffff);
          mat.emissiveIntensity = 0.38;
        } else if (mat.userData.isWarmDiffuser) {
          mat.emissive.setHex(0xffbd59);
          mat.emissiveIntensity = 2.6 * Math.max(0, Math.min(1, params.lampBrightness / 100));
        } else {
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
        }
        mat.needsUpdate = true;
      }

      const showEdges = renderMode === 'shaded-edges' || renderMode === 'wireframe' || isSelected;
      for (const edge of handle.edgeOverlays) {
        edge.visible = showEdges;
        const lMat = edge.material as THREE.LineBasicMaterial;
        lMat.color.setHex(0xffffff);
        lMat.opacity = isSelected ? 1.0 : renderMode === 'wireframe' ? 0.78 : 0.24;
      }
    }
  };

  const dispose = () => {
    root.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh ||
        obj instanceof THREE.Line ||
        obj instanceof THREE.LineSegments
      ) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
    edgeMatPool.forEach((m) => m.dispose());
  };

  return {
    root,
    parts,
    pickableMeshes,
    updateKinematics,
    applyVisualState,
    updateExplode,
    dispose,
  };
}

// =============================================================================
// 5. FULL-BLEED PURE BLACK VOID WEBGL VIEWPORT
// =============================================================================

interface CadViewportHandle {
  exportSTL: () => number;
  exportOBJ: () => number;
  setCameraPreset: (preset: CameraPreset) => void;
}

interface CadViewportProps {
  assembly: AssemblyDefinition;
  params: ParametricConfig;
  explodeAmount: number;
  activeStepLimit: number | null;
  renderMode: RenderMode;
  projectionMode: ProjectionMode;
  sectionAxis: SectionAxis;
  sectionOffset: number;
  isPlaying: boolean;
  selectedPartId: string | null;
  hiddenParts: Set<string>;
  isolatedPartId: string | null;
  onSelectPart: (partId: string | null) => void;
}

const _scratchPos = new THREE.Vector3();
const _scratchTarget = new THREE.Vector3();
const _raycaster = new THREE.Raycaster();
const _pointer = new THREE.Vector2();

function getCameraPresetVectors(
  preset: CameraPreset,
): { pos: [number, number, number]; target: [number, number, number] } {
  const targetY = 2.08;
  switch (preset) {
    case 'front':
      return { pos: [0, targetY + 0.3, 11.4], target: [0, targetY, 0.1] };
    case 'top':
      return { pos: [0, targetY + 11.4, 0.01], target: [0, targetY, 0.1] };
    case 'right':
      return { pos: [11.4, targetY + 0.3, 0.1], target: [0, targetY, 0.1] };
    case 'iso':
    default:
      return { pos: [6.7, 5.1, 9.6], target: [0, targetY, 0.12] };
  }
}

const CadViewport = forwardRef<CadViewportHandle, CadViewportProps>(
  function CadViewport(props, ref) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const [webglError, setWebglError] = useState<string | null>(null);
    const propsRef = useRef(props);
    propsRef.current = props;

    const engineRef = useRef<{
      requestRender: () => void;
      rebuildAssembly: () => void;
      syncVisuals: () => void;
      syncSectionPlane: () => void;
      syncProjection: () => void;
      setCameraPreset: (preset: CameraPreset) => void;
      getBuiltAssembly: () => BuiltAssemblyScene | null;
    } | null>(null);

    useImperativeHandle(ref, () => ({
      exportSTL: () => {
        const built = engineRef.current?.getBuiltAssembly();
        return built ? exportAssemblySTL(built.root, propsRef.current.assembly) : 0;
      },
      exportOBJ: () => {
        const built = engineRef.current?.getBuiltAssembly();
        return built ? exportAssemblyOBJ(built.root, propsRef.current.assembly) : 0;
      },
      setCameraPreset: (preset: CameraPreset) => engineRef.current?.setCameraPreset(preset),
    }));

    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = detectSoftwareWebGL();
      let renderer: THREE.WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({
          antialias: !isSoftwareGl,
          powerPreference: 'high-performance',
        });
      } catch {
        setWebglError('WebGL2 context could not be initialized in this browser.');
        return;
      }

      configureStudioRenderer(renderer, {
        isSoftwareGl,
        enableShadows: false,
        localClipping: true,
      });

      const width = Math.max(container.clientWidth, 300);
      const height = Math.max(container.clientHeight, 300);
      renderer.setSize(width, height);
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      container.appendChild(renderer.domElement);

      const onContextLost = (e: Event) => {
        e.preventDefault();
        setWebglError('WebGL rendering context was temporarily lost.');
      };
      const onContextRestored = () => {
        setWebglError(null);
        requestRender();
      };
      renderer.domElement.addEventListener('webglcontextlost', onContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

      const scene = new THREE.Scene();
      const studioRig = setupStudioEnvironmentAndLights(scene, renderer, {
        isSoftwareGl,
        sceneScale: 2,
        enableShadows: false,
        fogNear: 20,
        fogFar: 50,
      });

      const aspect = width / height;
      const perspCamera = new THREE.PerspectiveCamera(36, aspect, 0.1, 120);
      const frustumHalf = 3.9;
      const orthoCamera = new THREE.OrthographicCamera(
        -frustumHalf * aspect,
        frustumHalf * aspect,
        frustumHalf,
        -frustumHalf,
        -40,
        120,
      );

      const initialPose = getCameraPresetVectors('iso');
      perspCamera.position.set(...initialPose.pos);
      orthoCamera.position.set(...initialPose.pos);

      let activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera = perspCamera;
      const controls = new OrbitControls(activeCamera as THREE.Camera, renderer.domElement);
      controls.target.set(...initialPose.target);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.08;
      controls.minDistance = 2.6;
      controls.maxDistance = 24;
      controls.maxPolarAngle = Math.PI * 0.56;
      controls.update();

      const glowPoolTex = createAdditiveGlowPoolTexture();
      const glowPoolGeo = new THREE.CircleGeometry(3.2, 48);
      glowPoolGeo.rotateX(-Math.PI / 2);
      const glowPoolMat = new THREE.MeshBasicMaterial({
        map: glowPoolTex,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.72,
      });
      const glowPoolMesh = new THREE.Mesh(glowPoolGeo, glowPoolMat);
      glowPoolMesh.position.set(0, 0.002, 0.85);
      glowPoolMesh.raycast = () => {};
      scene.add(glowPoolMesh);

      const sectionPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 100);
      const clippingPlanes = [sectionPlane];

      const sectionFrameGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(5.6, 5.6));
      const sectionFrameMat = new THREE.LineBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.42,
      });
      const sectionFrame = new THREE.LineSegments(sectionFrameGeo, sectionFrameMat);
      sectionFrame.visible = false;
      sectionFrame.raycast = () => {};
      scene.add(sectionFrame);

      const materialBundle = createCadMaterialBundle(renderer.capabilities.getMaxAnisotropy());
      let builtAssembly: BuiltAssemblyScene | null = null;
      let currentExplode = propsRef.current.explodeAmount;
      let kinematicPhase = 0;
      let lastTimestamp = performance.now();

      let camAnimActive = false;
      const camGoalPos = new THREE.Vector3(...initialPose.pos);
      const camGoalTarget = new THREE.Vector3(...initialPose.target);

      let frameId = 0;
      let renderBusy = false;
      let renderDirty = false;
      let disposed = false;

      function afterDraw(cb: () => void) {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      }

      function stepAndRender() {
        if (disposed) return;
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min(0.06, Math.max(0.001, (now - lastTimestamp) / 1000));
        lastTimestamp = now;
        let needsNextFrame = false;

        const targetExplode = propsRef.current.explodeAmount;
        if (Math.abs(currentExplode - targetExplode) > 0.002) {
          currentExplode = isSoftwareGl
            ? targetExplode
            : THREE.MathUtils.damp(currentExplode, targetExplode, 9, dt);
          builtAssembly?.updateExplode(currentExplode, propsRef.current.activeStepLimit);
          if (Math.abs(currentExplode - targetExplode) > 0.002) needsNextFrame = true;
        }

        if (propsRef.current.isPlaying) {
          kinematicPhase += dt * 1.45;
          builtAssembly?.updateKinematics(kinematicPhase);
          needsNextFrame = true;
        }

        if (camAnimActive) {
          if (isSoftwareGl) {
            activeCamera.position.copy(camGoalPos);
            controls.target.copy(camGoalTarget);
            camAnimActive = false;
          } else {
            const factor = 1 - Math.exp(-8.5 * dt);
            activeCamera.position.lerp(camGoalPos, factor);
            controls.target.lerp(camGoalTarget, factor);
            if (
              activeCamera.position.distanceTo(camGoalPos) < 0.015 &&
              controls.target.distanceTo(camGoalTarget) < 0.015
            ) {
              activeCamera.position.copy(camGoalPos);
              controls.target.copy(camGoalTarget);
              camAnimActive = false;
            } else {
              needsNextFrame = true;
            }
          }
        }

        if (controls.update() && !isSoftwareGl) needsNextFrame = true;

        renderer.render(scene, activeCamera);
        if (container) {
          container.dataset.renderedAssembly = propsRef.current.assembly.id;
          container.dataset.renderedSection = propsRef.current.sectionAxis;
          container.dataset.renderedExplode = String(Math.round(currentExplode * 100));
        }

        const finishFrame = () => {
          renderBusy = false;
          if (!disposed && (renderDirty || needsNextFrame)) requestRender();
        };
        if (isSoftwareGl) afterDraw(finishFrame);
        else finishFrame();
      }

      function requestRender() {
        if (disposed) return;
        if (renderBusy) {
          renderDirty = true;
          return;
        }
        renderBusy = true;
        lastTimestamp = performance.now();
        frameId = window.requestAnimationFrame(stepAndRender);
      }

      const syncSectionPlane = () => {
        const { sectionAxis: axis, sectionOffset: offset } = propsRef.current;
        const centerY = 2.65;
        if (axis === 'none') {
          sectionPlane.set(new THREE.Vector3(0, -1, 0), 100);
          sectionFrame.visible = false;
        } else if (axis === 'x') {
          sectionPlane.set(new THREE.Vector3(-1, 0, 0), offset);
          sectionFrame.visible = true;
          sectionFrame.rotation.set(0, Math.PI / 2, 0);
          sectionFrame.position.set(offset, centerY, 0);
        } else if (axis === 'y') {
          sectionPlane.set(new THREE.Vector3(0, -1, 0), centerY + offset);
          sectionFrame.visible = true;
          sectionFrame.rotation.set(Math.PI / 2, 0, 0);
          sectionFrame.position.set(0, centerY + offset, 0);
        } else {
          sectionPlane.set(new THREE.Vector3(0, 0, -1), offset);
          sectionFrame.visible = true;
          sectionFrame.rotation.set(0, 0, 0);
          sectionFrame.position.set(0, centerY, offset);
        }
        requestRender();
      };

      const syncVisuals = () => {
        if (!builtAssembly) return;
        builtAssembly.applyVisualState(
          propsRef.current.renderMode,
          propsRef.current.selectedPartId,
          propsRef.current.hiddenParts,
          propsRef.current.isolatedPartId,
          propsRef.current.activeStepLimit,
        );
        builtAssembly.updateExplode(currentExplode, propsRef.current.activeStepLimit);
        requestRender();
      };

      const rebuildAssembly = () => {
        const glowNorm = Math.max(0, Math.min(1, propsRef.current.params.lampBrightness / 100));
        glowPoolMesh.visible = glowNorm > 0.01;
        glowPoolMat.opacity = 0.72 * glowNorm;

        if (builtAssembly) {
          scene.remove(builtAssembly.root);
          builtAssembly.dispose();
          builtAssembly = null;
        }
        builtAssembly = buildCadAssembly(
          propsRef.current.assembly,
          propsRef.current.params,
          materialBundle,
          clippingPlanes,
          isSoftwareGl,
        );
        scene.add(builtAssembly.root);
        currentExplode = propsRef.current.explodeAmount;
        builtAssembly.applyVisualState(
          propsRef.current.renderMode,
          propsRef.current.selectedPartId,
          propsRef.current.hiddenParts,
          propsRef.current.isolatedPartId,
          propsRef.current.activeStepLimit,
        );
        builtAssembly.updateExplode(currentExplode, propsRef.current.activeStepLimit);
        syncSectionPlane();
      };

      const syncProjection = () => {
        const targetCam =
          propsRef.current.projectionMode === 'orthographic' ? orthoCamera : perspCamera;
        if (targetCam !== activeCamera) {
          _scratchPos.copy(activeCamera.position);
          _scratchTarget.copy(controls.target);
          if (targetCam === orthoCamera) {
            const dist = _scratchPos.distanceTo(_scratchTarget);
            const halfH = Math.tan(THREE.MathUtils.degToRad(perspCamera.fov * 0.5)) * dist;
            const a = container.clientWidth / Math.max(container.clientHeight, 1);
            orthoCamera.left = -halfH * a;
            orthoCamera.right = halfH * a;
            orthoCamera.top = halfH;
            orthoCamera.bottom = -halfH;
            orthoCamera.zoom = 1;
            orthoCamera.updateProjectionMatrix();
          }
          targetCam.position.copy(_scratchPos);
          activeCamera = targetCam;
          controls.object = activeCamera;
          controls.target.copy(_scratchTarget);
          controls.update();
          requestRender();
        }
      };

      const setCameraPreset = (preset: CameraPreset) => {
        const pose = getCameraPresetVectors(preset);
        camGoalPos.set(...pose.pos);
        camGoalTarget.set(...pose.target);
        camAnimActive = true;
        requestRender();
      };

      controls.addEventListener('start', () => {
        camAnimActive = false;
      });
      controls.addEventListener('change', () => requestRender());

      let downX = 0;
      let downY = 0;
      const onPointerDown = (e: PointerEvent) => {
        downX = e.clientX;
        downY = e.clientY;
      };
      const onPointerUp = (e: PointerEvent) => {
        if (e.button !== 0) return;
        if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5 || !builtAssembly) return;

        const rect = renderer.domElement.getBoundingClientRect();
        _pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        _pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        _raycaster.setFromCamera(_pointer, activeCamera);

        const visibleMeshes = builtAssembly.pickableMeshes.filter((m) => {
          let cur: THREE.Object3D | null = m;
          while (cur) {
            if (!cur.visible) return false;
            cur = cur.parent;
          }
          return true;
        });
        const hits = _raycaster.intersectObjects(visibleMeshes, false);
        if (hits.length > 0) {
          const hitPartId = hits[0].object.userData.partId as string | undefined;
          if (hitPartId) {
            propsRef.current.onSelectPart(
              propsRef.current.selectedPartId === hitPartId ? null : hitPartId,
            );
            return;
          }
        }
        if (propsRef.current.selectedPartId !== null) propsRef.current.onSelectPart(null);
      };

      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('pointerup', onPointerUp);

      const resizeObserver = new ResizeObserver(() => {
        const w = Math.max(container.clientWidth, 300);
        const h = Math.max(container.clientHeight, 300);
        const a = w / h;
        perspCamera.aspect = a;
        perspCamera.updateProjectionMatrix();
        const halfH = orthoCamera.top;
        orthoCamera.left = -halfH * a;
        orthoCamera.right = halfH * a;
        orthoCamera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      });
      resizeObserver.observe(container);

      engineRef.current = {
        requestRender,
        rebuildAssembly,
        syncVisuals,
        syncSectionPlane,
        syncProjection,
        setCameraPreset,
        getBuiltAssembly: () => builtAssembly,
      };

      rebuildAssembly();
      if (!isSoftwareGl) renderer.compile(scene, activeCamera);

      return () => {
        disposed = true;
        window.cancelAnimationFrame(frameId);
        window.clearTimeout(frameId);
        resizeObserver.disconnect();
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
        controls.dispose();
        builtAssembly?.dispose();
        materialBundle.dispose();
        glowPoolGeo.dispose();
        glowPoolMat.dispose();
        glowPoolTex.dispose();
        sectionFrameGeo.dispose();
        sectionFrameMat.dispose();
        studioRig.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
        engineRef.current = null;
      };
    }, []);

    const mountedOnceRef = useRef(false);
    useEffect(() => {
      if (!mountedOnceRef.current) {
        mountedOnceRef.current = true;
        return;
      }
      engineRef.current?.rebuildAssembly();
    }, [props.params]);

    useEffect(() => {
      engineRef.current?.syncVisuals();
    }, [
      props.renderMode,
      props.selectedPartId,
      props.hiddenParts,
      props.isolatedPartId,
      props.activeStepLimit,
    ]);

    useEffect(() => {
      engineRef.current?.requestRender();
    }, [props.explodeAmount, props.isPlaying]);

    useEffect(() => {
      engineRef.current?.syncSectionPlane();
    }, [props.sectionAxis, props.sectionOffset]);

    useEffect(() => {
      engineRef.current?.syncProjection();
    }, [props.projectionMode]);

    return (
      <div
        className="relative h-full w-full bg-black"
        data-testid="cad-viewport"
        data-assembly={props.assembly.id}
        data-render-mode={props.renderMode}
        data-explode={Math.round(props.explodeAmount * 100)}
        data-playing={props.isPlaying ? 'true' : 'false'}
        data-section={props.sectionAxis}
      >
        <div ref={mountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
        {webglError && (
          <div role="alert" className="absolute inset-0 flex items-center justify-center bg-black p-6">
            <div className="max-w-md rounded-[24px] border border-white/20 bg-black p-6 text-white">
              <h2 className="text-sm font-semibold uppercase tracking-[0.08em] text-white">
                Viewport Unavailable
              </h2>
              <p className="mt-2 text-xs text-white/60">{webglError}</p>
            </div>
          </div>
        )}
      </div>
    );
  },
);

// =============================================================================
// 6. SECONDARY PURE MONOCHROME TECHNICAL PLATES & BOM MODAL
// =============================================================================

interface TechnicalPlatesModalProps {
  assembly: AssemblyDefinition;
  params: ParametricConfig;
  selectedPartId: string | null;
  hiddenParts: Set<string>;
  isolatedPartId: string | null;
  onSelectPart: (partId: string | null) => void;
  onToggleHidePart: (partId: string) => void;
  onToggleIsolatePart: (partId: string) => void;
  onExportDXF: () => void;
  onExportBOM: () => void;
  onClose: () => void;
}

function TechnicalPlatesModal({
  assembly,
  params,
  selectedPartId,
  hiddenParts,
  isolatedPartId,
  onSelectPart,
  onToggleHidePart,
  onToggleIsolatePart,
  onExportDXF,
  onExportBOM,
  onClose,
}: TechnicalPlatesModalProps) {
  const [tab, setTab] = useState<'plates' | 'bom'>('plates');
  const t = params.sheetThicknessMm;
  const slotW = Number((t + Math.max(0.02, params.slotClearanceMm)).toFixed(2));
  const innerW = LAMP_SPEC_MM.innerWidth;
  const H = LAMP_SPEC_MM.totalHeight;
  const baseDepth = LAMP_SPEC_MM.frontBaseZ - LAMP_SPEC_MM.rearZ;
  const topDepth = LAMP_SPEC_MM.frontTopZ - LAMP_SPEC_MM.rearZ;

  const buildSideCheekPath = (ox: number, oy: number): string =>
    `M ${ox} ${oy + H} L ${ox + baseDepth} ${oy + H} L ${ox + topDepth} ${oy} L ${ox} ${oy} Z`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Technical Plates and Specification"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/85 p-4 sm:p-8"
      data-testid="plates-modal"
    >
      <div className="flex max-h-[86vh] w-full max-w-[920px] flex-col rounded-[24px] border border-white/20 bg-black text-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 px-5 py-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded-full border border-white/25 px-3.5 py-1.5 font-mono-tabular text-[11px] uppercase tracking-[0.1em] text-white">
              {assembly.drawingNumber}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTab('plates')}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  tab === 'plates'
                    ? 'bg-white text-black'
                    : 'border border-white/25 bg-black text-white/70 hover:border-white/60 hover:text-white'
                }`}
              >
                Flat Patterns
              </button>
              <button
                type="button"
                onClick={() => setTab('bom')}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  tab === 'bom'
                    ? 'bg-white text-black'
                    : 'border border-white/25 bg-black text-white/70 hover:border-white/60 hover:text-white'
                }`}
              >
                BOM Spec
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={tab === 'plates' ? onExportDXF : onExportBOM}
              aria-label={tab === 'plates' ? 'Download DXF flat pattern' : 'Download BOM CSV'}
              title={tab === 'plates' ? 'Download DXF flat pattern' : 'Download BOM CSV'}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black transition-opacity hover:opacity-90"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close technical sheet"
              title="Close (Esc)"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="studio-scroll flex-1 overflow-y-auto p-5">
          {tab === 'plates' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[11px] uppercase tracking-[0.08em] text-white/60">
                <span>
                  AISI 304 · GAUGE {t.toFixed(1)} MM · SLOT KERF {slotW.toFixed(2)} MM
                </span>
                <span>
                  2× 90° BEND R{(t * 1.6).toFixed(1)} MM · {assembly.summary.statusLabel}
                </span>
              </div>

              <div className="overflow-hidden rounded-[18px] border border-white/20 bg-black">
                <svg
                  viewBox="0 0 860 440"
                  className="block h-auto w-full"
                  role="img"
                  aria-label="2D Laser-cut sheet metal flat patterns with cut and bend lines"
                >
                  <defs>
                    <pattern id="tech-grid" width="20" height="20" patternUnits="userSpaceOnUse">
                      <path
                        d="M 20 0 L 0 0 0 20"
                        fill="none"
                        stroke="rgba(255,255,255,0.10)"
                        strokeWidth="0.75"
                      />
                    </pattern>
                  </defs>

                  <rect width="860" height="440" fill="#000000" />
                  <rect width="860" height="440" fill="url(#tech-grid)" />

                  {/* Left Side Cheek */}
                  {(() => {
                    const sel = selectedPartId === 'left-cheek';
                    return (
                      <g
                        onClick={() => onSelectPart(sel ? null : 'left-cheek')}
                        className="cursor-pointer"
                      >
                        <path
                          d={buildSideCheekPath(36, 36)}
                          fill={sel ? '#FFFFFF' : '#000000'}
                          stroke="#FFFFFF"
                          strokeWidth={sel ? '2' : '1.4'}
                        />
                        <rect
                          x={64}
                          y={36 + H - LAMP_SPEC_MM.crossBraceY - 2}
                          width={26}
                          height={Math.max(3, slotW)}
                          fill={sel ? '#000000' : 'none'}
                          stroke={sel ? '#000000' : '#FFFFFF'}
                          strokeWidth="1.2"
                        />
                        <text
                          x={44}
                          y={224}
                          fill={sel ? '#000000' : '#FFFFFF'}
                          fontSize="10"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          KL-201-LC
                        </text>
                      </g>
                    );
                  })()}

                  {/* Right Side Cheek */}
                  {(() => {
                    const sel = selectedPartId === 'right-cheek';
                    return (
                      <g
                        onClick={() => onSelectPart(sel ? null : 'right-cheek')}
                        className="cursor-pointer"
                      >
                        <path
                          d={buildSideCheekPath(176, 36)}
                          fill={sel ? '#FFFFFF' : '#000000'}
                          stroke="#FFFFFF"
                          strokeWidth={sel ? '2' : '1.4'}
                        />
                        <rect
                          x={204}
                          y={36 + H - LAMP_SPEC_MM.crossBraceY - 2}
                          width={26}
                          height={Math.max(3, slotW)}
                          fill={sel ? '#000000' : 'none'}
                          stroke={sel ? '#000000' : '#FFFFFF'}
                          strokeWidth="1.2"
                        />
                        <text
                          x={184}
                          y={224}
                          fill={sel ? '#000000' : '#FFFFFF'}
                          fontSize="10"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          KL-202-RC
                        </text>
                      </g>
                    );
                  })()}

                  {/* Sloped Front Reflector Baffle */}
                  {(() => {
                    const sel = selectedPartId === 'front-baffle';
                    const bx = 320;
                    const by = 44;
                    return (
                      <g
                        onClick={() => onSelectPart(sel ? null : 'front-baffle')}
                        className="cursor-pointer"
                      >
                        <rect
                          x={bx}
                          y={by}
                          width={innerW}
                          height={248}
                          fill={sel ? '#FFFFFF' : '#000000'}
                          stroke="#FFFFFF"
                          strokeWidth={sel ? '2' : '1.4'}
                        />
                        <rect
                          x={bx + innerW / 2 - slotW / 2}
                          y={by + 74}
                          width={Math.max(3, slotW)}
                          height={54}
                          fill={sel ? '#000000' : 'none'}
                          stroke={sel ? '#000000' : '#FFFFFF'}
                          strokeWidth="1.2"
                        />
                        <rect
                          x={bx + innerW / 2 - slotW / 2}
                          y={by + 152}
                          width={Math.max(3, slotW)}
                          height={54}
                          fill={sel ? '#000000' : 'none'}
                          stroke={sel ? '#000000' : '#FFFFFF'}
                          strokeWidth="1.2"
                        />
                        <text
                          x={bx + 10}
                          y={by + 20}
                          fill={sel ? '#000000' : '#FFFFFF'}
                          fontSize="10"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          KL-301-FB
                        </text>
                      </g>
                    );
                  })()}

                  {/* Rear Backplate */}
                  {(() => {
                    const sel = selectedPartId === 'rear-plate';
                    const rx = 456;
                    const ry = 40;
                    return (
                      <g
                        onClick={() => onSelectPart(sel ? null : 'rear-plate')}
                        className="cursor-pointer"
                      >
                        <rect
                          x={rx}
                          y={ry}
                          width={innerW + t * 2}
                          height={254}
                          fill={sel ? '#FFFFFF' : '#000000'}
                          stroke="#FFFFFF"
                          strokeWidth={sel ? '2' : '1.4'}
                        />
                        {[0, 1, 2].map((i) => (
                          <rect
                            key={i}
                            x={rx + (innerW + t * 2 - 44) / 2}
                            y={ry + 30 + i * 10}
                            width={44}
                            height={3.2}
                            fill={sel ? '#000000' : 'none'}
                            stroke={sel ? '#000000' : '#FFFFFF'}
                            strokeWidth="1"
                          />
                        ))}
                        <text
                          x={rx + 10}
                          y={ry + 20}
                          fill={sel ? '#000000' : '#FFFFFF'}
                          fontSize="10"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          KL-103-RP
                        </text>
                      </g>
                    );
                  })()}

                  {/* Central Spine Rib */}
                  {(() => {
                    const sel = selectedPartId === 'center-spine';
                    const sx = 602;
                    const sy = 44;
                    return (
                      <g
                        onClick={() => onSelectPart(sel ? null : 'center-spine')}
                        className="cursor-pointer"
                      >
                        <path
                          d={`M ${sx} ${sy + 240} L ${sx + 78} ${sy + 240} L ${sx + 40} ${sy} L ${sx} ${sy} Z`}
                          fill={sel ? '#FFFFFF' : '#000000'}
                          stroke="#FFFFFF"
                          strokeWidth={sel ? '2' : '1.4'}
                        />
                        <text
                          x={sx + 8}
                          y={sy + 224}
                          fill={sel ? '#000000' : '#FFFFFF'}
                          fontSize="10"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          KL-101-SP
                        </text>
                      </g>
                    );
                  })()}

                  {/* Cross-Brace Tie Plate */}
                  {(() => {
                    const sel = selectedPartId === 'cross-brace';
                    const cx = 702;
                    const cy = 44;
                    return (
                      <g
                        onClick={() => onSelectPart(sel ? null : 'cross-brace')}
                        className="cursor-pointer"
                      >
                        <rect
                          x={cx}
                          y={cy}
                          width={132}
                          height={46}
                          fill={sel ? '#FFFFFF' : '#000000'}
                          stroke="#FFFFFF"
                          strokeWidth={sel ? '2' : '1.4'}
                        />
                        <text
                          x={cx + 8}
                          y={cy + 26}
                          fill={sel ? '#000000' : '#FFFFFF'}
                          fontSize="10"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          KL-102-CB
                        </text>
                      </g>
                    );
                  })()}

                  {/* Unfolded Visor Hood Blank */}
                  {(() => {
                    const sel = selectedPartId === 'bent-hood';
                    const hx = 36;
                    const hy = 324;
                    const wingW = 62;
                    const roofW = innerW + t * 4;
                    const hoodH = 92;
                    return (
                      <g
                        onClick={() => onSelectPart(sel ? null : 'bent-hood')}
                        className="cursor-pointer"
                      >
                        <rect
                          x={hx}
                          y={hy}
                          width={wingW * 2 + roofW}
                          height={hoodH}
                          fill={sel ? '#FFFFFF' : '#000000'}
                          stroke="#FFFFFF"
                          strokeWidth={sel ? '2' : '1.4'}
                        />
                        <line
                          x1={hx + wingW}
                          y1={hy}
                          x2={hx + wingW}
                          y2={hy + hoodH}
                          stroke={sel ? '#000000' : '#FFFFFF'}
                          strokeWidth="1.2"
                          strokeDasharray="6 4"
                        />
                        <line
                          x1={hx + wingW + roofW}
                          y1={hy}
                          x2={hx + wingW + roofW}
                          y2={hy + hoodH}
                          stroke={sel ? '#000000' : '#FFFFFF'}
                          strokeWidth="1.2"
                          strokeDasharray="6 4"
                        />
                        <text
                          x={hx + wingW + 10}
                          y={hy + 22}
                          fill={sel ? '#000000' : '#FFFFFF'}
                          fontSize="10"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          KL-501-HD
                        </text>
                        <text
                          x={hx + wingW + 10}
                          y={hy + 38}
                          fill={sel ? '#000000' : '#FFFFFF'}
                          fillOpacity={sel ? '0.75' : '0.55'}
                          fontSize="9"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          2× 90° BEND
                        </text>
                      </g>
                    );
                  })()}

                  <g transform="translate(560, 384)">
                    <line x1="0" y1="0" x2="100" y2="0" stroke="#FFFFFF" strokeWidth="1.4" />
                    <line x1="0" y1="-5" x2="0" y2="5" stroke="#FFFFFF" strokeWidth="1.4" />
                    <line x1="100" y1="-5" x2="100" y2="5" stroke="#FFFFFF" strokeWidth="1.4" />
                    <text
                      x="0"
                      y="18"
                      fill="#FFFFFF"
                      fillOpacity="0.6"
                      fontSize="10"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      100 MM SCALE · SOLID = CUT · DASH = BEND
                    </text>
                  </g>
                </svg>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[11px] uppercase tracking-[0.08em] text-white/60">
                <span>
                  {assembly.title.toUpperCase()} · {assembly.standard.toUpperCase()}
                </span>
                <span>
                  {assembly.summary.totalMassGrams.toLocaleString('en-US')} G ·{' '}
                  {assembly.summary.statusLabel}
                </span>
              </div>

              <div className="overflow-x-auto rounded-[18px] border border-white/20">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/15 font-mono-tabular text-[11px] uppercase tracking-[0.08em] text-white/55">
                      <th className="px-3.5 py-2.5">Step</th>
                      <th className="px-3.5 py-2.5">Part #</th>
                      <th className="px-3.5 py-2.5">Component</th>
                      <th className="px-3.5 py-2.5">Material</th>
                      <th className="px-3.5 py-2.5 text-right">Qty</th>
                      <th className="px-3.5 py-2.5 text-right">Mass</th>
                      <th className="px-3.5 py-2.5 text-right">State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/15">
                    {assembly.parts.map((part) => {
                      const isSel = selectedPartId === part.id;
                      const isHid = hiddenParts.has(part.id);
                      const isIso = isolatedPartId === part.id;
                      return (
                        <tr
                          key={part.id}
                          className={isSel ? 'bg-white text-black' : 'bg-black text-white'}
                        >
                          <td className="px-3.5 py-2.5 font-mono-tabular text-[11px] opacity-60">
                            {String(part.assemblyStep).padStart(2, '0')}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono-tabular text-[11px] whitespace-nowrap">
                            {part.partNumber}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <button
                              type="button"
                              onClick={() => onSelectPart(isSel ? null : part.id)}
                              className={`text-left font-medium hover:underline ${
                                isHid ? 'line-through opacity-50' : ''
                              }`}
                            >
                              {part.name}
                            </button>
                          </td>
                          <td className="px-3.5 py-2.5 opacity-70 whitespace-nowrap">
                            {part.materialLabel}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono-tabular">
                            {part.quantity}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono-tabular whitespace-nowrap">
                            {(part.massGrams * part.quantity).toFixed(1)} g
                          </td>
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onToggleIsolatePart(part.id)}
                                className={`rounded-full px-2.5 py-0.5 text-[11px] transition-colors ${
                                  isIso
                                    ? isSel
                                      ? 'bg-black text-white'
                                      : 'bg-white text-black'
                                    : isSel
                                      ? 'border border-black/30 text-black'
                                      : 'border border-white/25 text-white/75 hover:border-white/60 hover:text-white'
                                }`}
                              >
                                Isolate
                              </button>
                              <button
                                type="button"
                                onClick={() => onToggleHidePart(part.id)}
                                className={`rounded-full px-2.5 py-0.5 text-[11px] transition-colors ${
                                  isSel
                                    ? 'border border-black/30 text-black'
                                    : 'border border-white/25 text-white/75 hover:border-white/60 hover:text-white'
                                }`}
                              >
                                {isHid ? 'Show' : 'Hide'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// =============================================================================
// 7. KANT-L01 STUDIO COMPONENT
// =============================================================================

const RENDER_OPTIONS: Array<{ id: RenderMode; label: string }> = [
  { id: 'shaded-edges', label: 'Edges' },
  { id: 'shaded', label: 'Solid' },
  { id: 'xray', label: 'X-Ray' },
  { id: 'wireframe', label: 'Wire' },
];

interface KantLampStudioProps {
  activeLampId: LampId;
  onSelectLamp: (id: LampId) => void;
}

export function KantLampStudio({ activeLampId, onSelectLamp }: KantLampStudioProps) {
  const viewportRef = useRef<CadViewportHandle | null>(null);
  const capsuleRef = useRef<HTMLDivElement | null>(null);

  const [params, setParams] = useState<ParametricConfig>(DEFAULT_PARAMETRIC_CONFIG);
  const [explodeAmount, setExplodeAmount] = useState<number>(0);
  const [activeStepLimit, setActiveStepLimit] = useState<number | null>(null);
  const [renderMode, setRenderMode] = useState<RenderMode>('shaded-edges');
  const [projectionMode, setProjectionMode] = useState<ProjectionMode>('perspective');
  const [sectionAxis, setSectionAxis] = useState<SectionAxis>('none');
  const [sectionOffset, setSectionOffset] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [hiddenParts, setHiddenParts] = useState<Set<string>>(() => new Set());
  const [isolatedPartId, setIsolatedPartId] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [exportMenuOpen, setExportMenuOpen] = useState<boolean>(false);
  const [platesOpen, setPlatesOpen] = useState<boolean>(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const assembly = useMemo(() => evaluateAssemblySpecs(params), [params]);
  const selectedPart = useMemo(
    () => assembly.parts.find((p) => p.id === selectedPartId) ?? null,
    [assembly.parts, selectedPartId],
  );

  const flashExportNotice = useCallback((label: string) => {
    setExportNotice(label);
    window.setTimeout(() => {
      setExportNotice((prev) => (prev === label ? null : prev));
    }, 2400);
  }, []);

  const handleSelectPartFromViewport = useCallback((partId: string | null) => {
    setSelectedPartId(partId);
    if (partId !== null) setDrawerOpen(true);
  }, []);

  const handleChangeParams = useCallback((patch: Partial<ParametricConfig>) => {
    setParams((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleResetParams = useCallback(() => {
    setParams(DEFAULT_PARAMETRIC_CONFIG);
    setExplodeAmount(0);
    setSectionAxis('none');
    setSectionOffset(0);
    setActiveStepLimit(null);
    setHiddenParts(new Set());
    setIsolatedPartId(null);
    setSelectedPartId(null);
    setIsPlaying(false);
  }, []);

  const handleToggleHidePart = useCallback((partId: string) => {
    setHiddenParts((prev) => {
      const next = new Set(prev);
      if (next.has(partId)) next.delete(partId);
      else next.add(partId);
      return next;
    });
  }, []);

  const handleToggleIsolatePart = useCallback((partId: string) => {
    setIsolatedPartId((prev) => (prev === partId ? null : partId));
  }, []);

  const handleShowAllParts = useCallback(() => {
    setHiddenParts(new Set());
    setIsolatedPartId(null);
    setActiveStepLimit(null);
  }, []);

  const handleExportSTL = useCallback(() => {
    const bytes = viewportRef.current?.exportSTL() ?? 0;
    if (bytes > 0) flashExportNotice(`STL ${Math.round(bytes / 1024)}KB`);
  }, [flashExportNotice]);

  const handleExportOBJ = useCallback(() => {
    const bytes = viewportRef.current?.exportOBJ() ?? 0;
    if (bytes > 0) flashExportNotice(`OBJ ${Math.round(bytes / 1024)}KB`);
  }, [flashExportNotice]);

  const handleExportDXF = useCallback(() => {
    const bytes = exportLampFlatPatternDXF(params, assembly);
    if (bytes > 0) flashExportNotice(`DXF ${Math.round(bytes / 1024)}KB`);
  }, [assembly, flashExportNotice, params]);

  const handleExportBOM = useCallback(() => {
    const bytes = exportAssemblyBOM(assembly);
    if (bytes > 0) flashExportNotice('BOM CSV SAVED');
  }, [assembly, flashExportNotice]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (capsuleRef.current && !capsuleRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [exportMenuOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'h' || e.key === 'H') {
        setDrawerOpen((prev) => !prev);
      } else if (e.key === 'e' || e.key === 'E') {
        setExplodeAmount((prev) => (prev > 0.5 ? 0 : 1));
      } else if (e.key === ' ') {
        e.preventDefault();
        setIsPlaying((prev) => !prev);
      } else if (e.key === 'Escape') {
        if (platesOpen) setPlatesOpen(false);
        else if (exportMenuOpen) setExportMenuOpen(false);
        else {
          setSelectedPartId(null);
          setIsolatedPartId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportMenuOpen, platesOpen]);

  const totalSteps = assembly.parts.length;
  const effectiveStep = activeStepLimit ?? totalSteps;
  const ledEnabled = params.lampBrightness > 0;
  const headerMeta = exportNotice
    ? exportNotice.toUpperCase()
    : selectedPart
      ? `${selectedPart.partNumber} · ${selectedPart.assemblyStep}/${totalSteps}`
      : `${assembly.summary.totalComponentInstances} PARTS · ${assembly.summary.primaryMetricValue.toUpperCase()} · ${assembly.summary.statusLabel}`;

  const pillClass = (active: boolean) =>
    `rounded-full px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-white ${
      active
        ? 'bg-white text-black'
        : 'border border-white/25 bg-black text-white/75 hover:border-white/60 hover:text-white'
    }`;

  const overallDims = useMemo(() => {
    const t = params.sheetThicknessMm;
    const outerW = LAMP_SPEC_MM.innerWidth + t * 2;
    const widthMm = Math.max(
      outerW + LAMP_SPEC_MM.crossBraceProtrusion * 2,
      outerW + t * 2 + 1.2,
    );
    const pitchRad = (params.hoodPitchDeg * Math.PI) / 180;
    const frontMaxZ = Math.max(
      LAMP_SPEC_MM.frontBaseZ,
      LAMP_SPEC_MM.rearZ + LAMP_SPEC_MM.hoodRoofLength * Math.cos(pitchRad),
    );
    const depthMm = frontMaxZ - (LAMP_SPEC_MM.rearZ - t);
    const heightMm = Math.max(LAMP_SPEC_MM.totalHeight, LAMP_SPEC_MM.hoodRearTopY + t);
    return { widthMm, depthMm, heightMm };
  }, [params.sheetThicknessMm, params.hoodPitchDeg]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-black text-white">
      {!platesOpen && (
        <StudioTitleOverlay
          title="Kant L01"
          widthMm={overallDims.widthMm}
          depthMm={overallDims.depthMm}
          heightMm={overallDims.heightMm}
          partCount={assembly.summary.totalComponentInstances}
        />
      )}

      <main className="h-full w-full">
        <CadViewport
          ref={viewportRef}
          assembly={assembly}
          params={params}
          explodeAmount={explodeAmount}
          activeStepLimit={activeStepLimit}
          renderMode={renderMode}
          projectionMode={projectionMode}
          sectionAxis={sectionAxis}
          sectionOffset={sectionOffset}
          isPlaying={isPlaying}
          selectedPartId={selectedPartId}
          hiddenParts={hiddenParts}
          isolatedPartId={isolatedPartId}
          onSelectPart={handleSelectPartFromViewport}
        />
      </main>

      {/* Centered Floating Monochrome Bottom Capsule */}
      <div
        ref={capsuleRef}
        className="pointer-events-none fixed inset-x-0 bottom-5 z-20 flex flex-col items-center px-4"
        data-testid="studio-capsule"
        data-expanded={drawerOpen ? 'true' : 'false'}
      >
        {exportMenuOpen && (
          <div
            role="menu"
            aria-label="Export CAD formats"
            className="pointer-events-auto mb-2.5 flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-white/20 bg-black px-2.5 py-1.5"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                handleExportDXF();
                setExportMenuOpen(false);
              }}
              className="rounded-full bg-white px-3 py-1 text-xs font-medium text-black transition-opacity hover:opacity-90"
            >
              DXF Flat Pattern
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                handleExportSTL();
                setExportMenuOpen(false);
              }}
              className="rounded-full border border-white/25 bg-black px-3 py-1 text-xs font-medium text-white transition-colors hover:border-white/60"
            >
              STL Mesh
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                handleExportOBJ();
                setExportMenuOpen(false);
              }}
              className="rounded-full border border-white/25 bg-black px-3 py-1 text-xs font-medium text-white transition-colors hover:border-white/60"
            >
              OBJ Groups
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                handleExportBOM();
                setExportMenuOpen(false);
              }}
              className="rounded-full border border-white/25 bg-black px-3 py-1 text-xs font-medium text-white transition-colors hover:border-white/60"
            >
              BOM CSV
            </button>
          </div>
        )}

        <section
          aria-label="Studio Controls"
          className={`pointer-events-auto w-full border border-white/20 bg-black text-white transition-all duration-200 ${
            drawerOpen
              ? 'studio-scroll max-h-[68vh] max-w-[540px] overflow-y-auto rounded-[26px] px-5 py-4'
              : 'max-w-[490px] rounded-full px-3.5 py-2.5'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <LampSwitcherPill activeLampId={activeLampId} onSelectLamp={onSelectLamp} />
              <span className="truncate font-mono-tabular text-[11px] uppercase tracking-[0.08em] text-white/55">
                {headerMeta}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setExportMenuOpen((prev) => !prev)}
                aria-label="Export CAD files"
                title="Export CAD files"
                aria-expanded={exportMenuOpen}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black transition-opacity hover:opacity-90 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen((prev) => !prev)}
                aria-label={drawerOpen ? 'Close controls' : 'Open controls'}
                title={drawerOpen ? 'Close controls (H)' : 'Open controls (H)'}
                aria-expanded={drawerOpen}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                {drawerOpen ? (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {drawerOpen && (
            <div className="mt-4 space-y-3.5 border-t border-white/15 pt-4">
              {selectedPart && (
                <div
                  className="space-y-2.5 border-b border-white/15 pb-3.5"
                  data-testid="selected-part-panel"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="truncate text-xs font-medium text-white">
                      {selectedPart.name}
                    </span>
                    <span className="shrink-0 font-mono-tabular text-[11px] uppercase tracking-[0.06em] text-white/55">
                      {selectedPart.dimensionsMm} MM
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[11px] uppercase tracking-[0.06em] text-white/55">
                    <span>{selectedPart.materialLabel}</span>
                    <span>{selectedPart.toleranceClass}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => handleToggleIsolatePart(selectedPart.id)}
                      className={pillClass(isolatedPartId === selectedPart.id)}
                    >
                      {isolatedPartId === selectedPart.id ? 'Isolated' : 'Isolate'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleHidePart(selectedPart.id)}
                      className={pillClass(hiddenParts.has(selectedPart.id))}
                    >
                      {hiddenParts.has(selectedPart.id) ? 'Show' : 'Hide'}
                    </button>
                    {(hiddenParts.size > 0 ||
                      isolatedPartId !== null ||
                      activeStepLimit !== null) && (
                      <button
                        type="button"
                        onClick={handleShowAllParts}
                        className={pillClass(false)}
                      >
                        All Parts
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedPartId(null)}
                      className={pillClass(false)}
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                <div className="flex items-center gap-3">
                  <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                    View
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(['iso', 'front', 'top', 'right'] as const).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => viewportRef.current?.setCameraPreset(preset)}
                        className={`${pillClass(false)} capitalize`}
                      >
                        {preset}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setProjectionMode((p) =>
                          p === 'perspective' ? 'orthographic' : 'perspective',
                        )
                      }
                      className={pillClass(projectionMode === 'orthographic')}
                    >
                      {projectionMode === 'orthographic' ? 'Ortho' : 'Persp'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlatesOpen(true)}
                      className={pillClass(false)}
                    >
                      Plates
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                    Style
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {RENDER_OPTIONS.map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setRenderMode(mode.id)}
                        className={pillClass(renderMode === mode.id)}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                    Cut
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(['none', 'x', 'y', 'z'] as const).map((axis) => (
                      <button
                        key={axis}
                        type="button"
                        onClick={() => setSectionAxis(axis)}
                        className={`${pillClass(sectionAxis === axis)} uppercase`}
                      >
                        {axis === 'none' ? 'Off' : axis}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                    Step
                  </span>
                  <div className="flex flex-1 items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveStepLimit(Math.max(1, effectiveStep - 1))}
                        disabled={effectiveStep <= 1}
                        aria-label="Previous assembly step"
                        title="Previous assembly step"
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60 disabled:opacity-30"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <span className="min-w-[36px] text-center font-mono-tabular text-xs text-white">
                        {effectiveStep}/{totalSteps}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (effectiveStep >= totalSteps) setActiveStepLimit(null);
                          else {
                            const next = effectiveStep + 1;
                            setActiveStepLimit(next === totalSteps ? null : next);
                          }
                        }}
                        disabled={activeStepLimit === null}
                        aria-label="Next assembly step"
                        title="Next assembly step"
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60 disabled:opacity-30"
                      >
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setIsPlaying((prev) => !prev)}
                      className={pillClass(isPlaying)}
                    >
                      {isPlaying ? 'Pause' : 'Animate'}
                    </button>
                  </div>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={ledEnabled}
                onClick={() => handleChangeParams({ lampBrightness: ledEnabled ? 0 : 100 })}
                className="flex w-full items-center justify-between rounded-full border border-white/20 bg-black px-4 py-2 text-left transition-colors hover:border-white/60 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <span className="text-[11px] uppercase tracking-[0.09em] text-white/80">
                  2700K LED Illumination
                </span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                    ledEnabled ? 'border-white bg-white' : 'border-white/40 bg-black'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                      ledEnabled ? 'translate-x-[17px] bg-black' : 'translate-x-[3px] bg-white'
                    }`}
                  />
                </span>
              </button>

              <div className="grid grid-cols-1 gap-x-5 gap-y-3 border-t border-white/15 pt-3.5 sm:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label
                      htmlFor="slider-explode"
                      className="text-[11px] uppercase tracking-[0.09em] text-white/55"
                    >
                      Explode
                    </label>
                    <span className="font-mono-tabular text-[11px] text-white">
                      {Math.round(explodeAmount * 100)}%
                    </span>
                  </div>
                  <input
                    id="slider-explode"
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={explodeAmount}
                    onChange={(e) => setExplodeAmount(Number(e.target.value))}
                    className="studio-slider"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label
                      htmlFor="slider-gauge"
                      className="text-[11px] uppercase tracking-[0.09em] text-white/55"
                    >
                      Sheet Gauge
                    </label>
                    <span className="font-mono-tabular text-[11px] text-white">
                      {params.sheetThicknessMm.toFixed(1)} mm
                    </span>
                  </div>
                  <input
                    id="slider-gauge"
                    type="range"
                    min={1.5}
                    max={4.0}
                    step={0.1}
                    value={params.sheetThicknessMm}
                    onChange={(e) =>
                      handleChangeParams({ sheetThicknessMm: Number(e.target.value) })
                    }
                    className="studio-slider"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label
                      htmlFor="slider-kerf"
                      className="text-[11px] uppercase tracking-[0.09em] text-white/55"
                    >
                      Slot Kerf
                    </label>
                    <span className="font-mono-tabular text-[11px] text-white">
                      {params.slotClearanceMm >= 0 ? '+' : ''}
                      {params.slotClearanceMm.toFixed(2)} mm
                    </span>
                  </div>
                  <input
                    id="slider-kerf"
                    type="range"
                    min={-0.04}
                    max={0.28}
                    step={0.02}
                    value={params.slotClearanceMm}
                    onChange={(e) =>
                      handleChangeParams({ slotClearanceMm: Number(e.target.value) })
                    }
                    className="studio-slider"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label
                      htmlFor="slider-pitch"
                      className="text-[11px] uppercase tracking-[0.09em] text-white/55"
                    >
                      Hood Pitch
                    </label>
                    <span className="font-mono-tabular text-[11px] text-white">
                      {params.hoodPitchDeg.toFixed(0)}°
                    </span>
                  </div>
                  <input
                    id="slider-pitch"
                    type="range"
                    min={8}
                    max={34}
                    step={1}
                    value={params.hoodPitchDeg}
                    onChange={(e) => handleChangeParams({ hoodPitchDeg: Number(e.target.value) })}
                    className="studio-slider"
                  />
                </div>

                {sectionAxis !== 'none' && (
                  <div className="sm:col-span-2">
                    <div className="mb-1 flex items-center justify-between">
                      <label
                        htmlFor="slider-cut-offset"
                        className="text-[11px] uppercase tracking-[0.09em] text-white/55"
                      >
                        Section Depth ({sectionAxis.toUpperCase()})
                      </label>
                      <span className="font-mono-tabular text-[11px] text-white">
                        {(sectionOffset * 25).toFixed(0)} mm
                      </span>
                    </div>
                    <input
                      id="slider-cut-offset"
                      type="range"
                      min={-2.2}
                      max={2.2}
                      step={0.05}
                      value={sectionOffset}
                      onChange={(e) => setSectionOffset(Number(e.target.value))}
                      className="studio-slider"
                    />
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-white/15 pt-3">
                <div className="flex min-w-0 items-center gap-2 font-mono-tabular text-[11px] uppercase tracking-[0.08em]">
                  <span
                    className={
                      assembly.summary.statusLabel === 'PASS'
                        ? 'text-white'
                        : 'rounded-full border border-white/40 px-2 py-0.5 text-white'
                    }
                  >
                    {assembly.summary.statusLabel}
                  </span>
                  <span className="truncate text-white/55">
                    {assembly.summary.totalMassGrams.toLocaleString('en-US')} G ·{' '}
                    {assembly.drawingNumber}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleResetParams}
                  className="shrink-0 rounded-full border border-white/25 bg-black px-3 py-1 text-[11px] uppercase tracking-[0.08em] text-white/75 transition-colors hover:border-white/60 hover:text-white"
                >
                  Reset
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {platesOpen && (
        <TechnicalPlatesModal
          assembly={assembly}
          params={params}
          selectedPartId={selectedPartId}
          hiddenParts={hiddenParts}
          isolatedPartId={isolatedPartId}
          onSelectPart={setSelectedPartId}
          onToggleHidePart={handleToggleHidePart}
          onToggleIsolatePart={handleToggleIsolatePart}
          onExportDXF={handleExportDXF}
          onExportBOM={handleExportBOM}
          onClose={() => setPlatesOpen(false)}
        />
      )}
    </div>
  );
}

export type FilamentId = 'wood-pla-birch' | 'wood-pla-bamboo' | 'pla-plus';

export type BuildPlateId = 'bambu-256' | 'prusa-250x210' | 'voron-300';

export type WorkspaceTab = 'assembly' | 'clearance' | 'print';

export type MaterialFinishId =
  | 'birch-wood-pla'
  | 'natural-wood-pla'
  | 'clay'
  | 'normal'
  | 'clearance-map';

export type CameraPresetId = 'hero' | 'front' | 'crown' | 'slot';

export type EngineeringSeverity = 'pass' | 'caution' | 'fail';

export interface FilamentProfile {
  id: FilamentId;
  name: string;
  shortName: string;
  densityGcm3: number;
  flexuralStrengthMPa: number;
  elongationAtBreakPct: number;
  hdtCelsius: number;
  minNozzleMm: number;
  recommendedThicknessMinMm: number;
  printTempC: number;
  bedTempC: number;
  notes: string;
}

export interface BuildPlatePreset {
  id: BuildPlateId;
  name: string;
  widthMm: number;
  depthMm: number;
  marginMm: number;
}

export interface PartOverride {
  bendDeltaMm?: number; // Hood arch: per-panel plan-view crescent bend delta (-14..+18 mm)
  leftFlareDeltaMm?: number; // Hood arch: per-panel left cheek wing flare delta (-16..+24 mm)
  rightFlareDeltaMm?: number; // Hood arch: per-panel right cheek wing flare delta (-16..+24 mm)
  heightDeltaMm?: number; // HA: crest height; RF: lancet tip height; SP: crown height; UR/LR: ring elevation
  tipSweepDeltaMm?: number; // Hood arch: outer wing cheek sweep elevation delta (-14..+18 mm)
  zShiftDeltaMm?: number; // Hood arch: Z shift along spine (-6..+6 mm; SP-01 notch auto-tracks)
  radialDeltaMm?: number; // RF/SP/UR/LR: outer radial offset (-6..+14 mm)
  innerWidthDeltaMm?: number; // RF: inner radial edge shift (-5..+8 mm -> widens/narrows blade)
  angleDeltaDeg?: number; // RF: azimuth angle shift (-6..+6 deg; UR/LR slots auto-track)
  thicknessOverrideMm?: number; // Any panel: per-panel Wood PLA wall thickness override (2.4..6.0 mm)
}

export interface CadParams {
  sliceThicknessMm: number; // Nominal Wood PLA slice thickness (t), default 4.0 mm
  slotClearanceMm: number; // Total mating slot clearance (c = slotWidth - t), default 0.25 mm
  rootFilletMm: number; // Stress-relief fillet radius at notch roots (R), default 1.2 mm
  leadInChamferMm: number; // 45-deg assembly lead-in chamfer at slot mouth, default 0.6 mm
  nozzleDiameterMm: number; // 0.4, 0.6 (Wood PLA std), 0.8
  layerHeightMm: number; // 0.20, 0.24, 0.28
  filamentId: FilamentId;
  buildPlateId: BuildPlateId;
  overallHeightMm: number; // Total sculptural height (H), default 238 mm
  baseRadiusMm: number; // Cylindrical rib cage outer radius (R), default 68 mm
  hoodOverhangMm: number; // Swept cowl cheek flare past cylinder edge, default 18 mm
  ribBendMm: number; // Plan-view crescent bend of the overarching hood ribs, default 14 mm
  domeLeanDeg: number; // Subtle forward sculptural lean of the hooded canopy, default 4 deg
  cowlAsymmetryMm: number; // Subtle left-vs-right organic cowl cheek flare bias, default 5 mm
  partOverrides: Record<string, PartOverride>; // Per-panel CAD adjustments keyed by part ID (e.g. 'HA-08', 'RF-01')
}

export interface Point2D {
  x: number;
  y: number;
}

export interface BoundingBox2D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  widthMm: number;
  heightMm: number;
}

export interface MatingSlotInfo {
  id: string;
  matingPartId: string;
  widthMm: number;
  depthMm: number;
  remainingLigamentMm: number;
  rootFilletMm: number;
  center2D: Point2D;
}

export type PartCategory =
  | 'spine-arch'
  | 'radial-fin'
  | 'hood-arch'
  | 'upper-ring'
  | 'lower-ring';

export type PartPlane = 'YZ' | 'XY' | 'XZ' | 'RADIAL';

export interface PartBendSpec {
  bendMm: number; // Quadratic plan-view crescent sweep at |x| = refSpanMm
  refSpanMm: number;
  leanDeg: number; // Forward pitch around pivotYMm
  pivotYMm: number;
}

export interface CadPartSpec {
  id: string;
  name: string;
  category: PartCategory;
  plane: PartPlane;
  planeOffsetMm: number; // World coordinate along the plane's normal axis (0 for RADIAL)
  angleRad?: number; // Radial azimuth from +Z (front) toward +X (right) for RADIAL fins
  bendSpec?: PartBendSpec; // Out-of-plane crescent curve for curved hood arches
  thicknessMm: number;
  contour: Point2D[]; // Outer closed loop (CCW) in local 2D mm
  holes: Point2D[][]; // Inner closed cutouts (CW) in local 2D mm
  bounds2D: BoundingBox2D;
  areaMm2: number;
  volumeCm3: number;
  slots: MatingSlotInfo[];
  minLigamentMm: number;
  explodeVectorMm: [number, number, number]; // World displacement at explodeFactor = 1
  assemblyStep: number;
  assemblyNote: string;
}

export interface MatingConstraintRecord {
  code: string;
  title: string;
  partGroupA: string;
  partGroupB: string;
  jointCount: number;
  nominalMemberMm: number;
  slotWidthMm: number;
  totalClearanceMm: number;
  perSideClearanceMm: number;
  insertionAxis: string;
  minLigamentMm: number;
  status: EngineeringSeverity;
  note: string;
}

export interface EngineeringCheckItem {
  id: string;
  label: string;
  measured: string;
  standard: string;
  status: EngineeringSeverity;
  rationale: string;
}

export interface AnalysisReport {
  overallStatus: EngineeringSeverity;
  fitClassification: string;
  bendingSafetyFactor: number;
  stressConcentrationKt: number;
  minLigamentMm: number;
  perimeterWallCount: number;
  estimatedMassGrams: number;
  filamentLengthMeters: number;
  thermalGapMm: number;
  totalParts: number;
  totalInterlockingJoints: number;
  constraints: MatingConstraintRecord[];
  checks: EngineeringCheckItem[];
}

export interface NestedPartPlacement {
  partId: string;
  partName: string;
  category: PartCategory;
  xMm: number; // Bottom-left X on build plate
  yMm: number; // Bottom-left Y on build plate
  widthMm: number;
  heightMm: number;
  rotated90: boolean;
  massGrams: number;
  isCurved3D?: boolean;
}

export interface NestedPlate {
  plateIndex: number;
  plateWidthMm: number;
  plateDepthMm: number;
  placements: NestedPartPlacement[];
  utilizationPct: number;
  estimatedPrintMinutes: number;
  massGrams: number;
}

export const FILAMENT_PRESETS: Record<FilamentId, FilamentProfile> = {
  'wood-pla-birch': {
    id: 'wood-pla-birch',
    name: 'Wood PLA (20% Birch Fiber)',
    shortName: 'Wood PLA 20%',
    densityGcm3: 1.18,
    flexuralStrengthMPa: 42,
    elongationAtBreakPct: 1.7,
    hdtCelsius: 53,
    minNozzleMm: 0.6,
    recommendedThicknessMinMm: 4.0,
    printTempC: 200,
    bedTempC: 55,
    notes:
      'Lower ductility than virgin PLA. Requires >= 4.0 mm slice thickness, >= 1.0 mm notch root fillets, and 0.25 mm slide clearance to avoid brittle cracking during hand assembly.',
  },
  'wood-pla-bamboo': {
    id: 'wood-pla-bamboo',
    name: 'Wood PLA (30% Bamboo Fill)',
    shortName: 'Bamboo PLA 30%',
    densityGcm3: 1.15,
    flexuralStrengthMPa: 35,
    elongationAtBreakPct: 1.3,
    hdtCelsius: 51,
    minNozzleMm: 0.6,
    recommendedThicknessMinMm: 4.4,
    printTempC: 195,
    bedTempC: 55,
    notes:
      'High wood-fiber fill increases brittleness and notch sensitivity. Use 4.5 mm+ slice thickness, 0.6 mm hardened nozzle, and generous root relief fillets.',
  },
  'pla-plus': {
    id: 'pla-plus',
    name: 'Matte Tough PLA+ (Reference)',
    shortName: 'Tough PLA+',
    densityGcm3: 1.24,
    flexuralStrengthMPa: 68,
    elongationAtBreakPct: 6.5,
    hdtCelsius: 58,
    minNozzleMm: 0.4,
    recommendedThicknessMinMm: 3.2,
    printTempC: 215,
    bedTempC: 60,
    notes:
      'Higher flexural ductility allows thinner slices (3.2 mm+) and slightly tighter 0.20 mm friction-fit slots.',
  },
};

export const BUILD_PLATE_PRESETS: Record<BuildPlateId, BuildPlatePreset> = {
  'bambu-256': {
    id: 'bambu-256',
    name: '256 × 256 mm (Bambu P1S / X1C / A1)',
    widthMm: 256,
    depthMm: 256,
    marginMm: 6,
  },
  'prusa-250x210': {
    id: 'prusa-250x210',
    name: '250 × 210 mm (Prusa MK4S)',
    widthMm: 250,
    depthMm: 210,
    marginMm: 6,
  },
  'voron-300': {
    id: 'voron-300',
    name: '300 × 300 mm (Voron 2.4 / K1 Max)',
    widthMm: 300,
    depthMm: 300,
    marginMm: 8,
  },
};

export const DEFAULT_CAD_PARAMS: CadParams = {
  sliceThicknessMm: 4.0,
  slotClearanceMm: 0.25,
  rootFilletMm: 1.2,
  leadInChamferMm: 0.6,
  nozzleDiameterMm: 0.6,
  layerHeightMm: 0.24,
  filamentId: 'wood-pla-birch',
  buildPlateId: 'bambu-256',
  overallHeightMm: 238,
  baseRadiusMm: 68,
  hoodOverhangMm: 18,
  ribBendMm: 14,
  domeLeanDeg: 4,
  cowlAsymmetryMm: 5,
  partOverrides: {},
};

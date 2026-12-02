import * as THREE from 'three';
import { triggerDataDownload } from '../utils/studioUtils';

// ============================================================================
// 1. ENGINEERING DATA, BOM & PARAMETRIC PRESETS (ELYTRA K-01)
// ============================================================================

export interface BomPart {
  id: string;
  partNumber: string;
  name: string;
  subsystem: 'Base' | 'Joint J1' | 'Cantilever Arm' | 'Joint J2' | 'Head & Optics' | 'Electrical';
  qty: number;
  unitMassGrams: number;
  material: string;
  process: string;
  finish: string;
  tolerance: string;
  dimensionsMm: string;
  unitCostUsd: number;
  notes: string;
  explodeVector: [number, number, number];
}

export interface JointState {
  j1BasePitchDeg: number;
  j2HeadPitchDeg: number;
  j3WingSpreadDeg: number;
  asymmetricTrimDeg: number;
}

export interface OpticsState {
  powerOn: boolean;
  dimmerPercent: number;
  cctKelvin: number;
  showLightCone: boolean;
}

export interface FinishPreset {
  id: string;
  shortLabel: string;
  name: string;
  anodizeCode: string;
  bodyHex: string;
  bodyRoughness: number;
  bodyMetalness: number;
  bushingHex: string;
  fastenerHex: string;
  cordHex: string;
}

export interface KinematicPreset {
  id: string;
  shortLabel: string;
  label: string;
  summary: string;
  joints: JointState;
}

export const FINISH_PRESETS: FinishPreset[] = [
  {
    id: 'terracotta-copper',
    shortLabel: 'Copper',
    name: 'Red-Copper Oxide',
    anodizeCode: 'MIL-A-8625 Type II · Terracotta',
    bodyHex: '#B63822',
    bodyRoughness: 0.36,
    bodyMetalness: 0.58,
    bushingHex: '#A27545',
    fastenerHex: '#262423',
    cordHex: '#282320',
  },
  {
    id: 'raw-alu',
    shortLabel: 'Silver',
    name: 'Natural Bead-Blast',
    anodizeCode: 'MIL-A-8625 Type II · Clear Satin',
    bodyHex: '#C9C7C3',
    bodyRoughness: 0.30,
    bodyMetalness: 0.84,
    bushingHex: '#9A7142',
    fastenerHex: '#222224',
    cordHex: '#33302E',
  },
  {
    id: 'cobalt-oxide',
    shortLabel: 'Cobalt',
    name: 'Signal Ultramarine',
    anodizeCode: 'MIL-A-8625 Type II · Cobalt',
    bodyHex: '#284B7A',
    bodyRoughness: 0.34,
    bodyMetalness: 0.66,
    bushingHex: '#9C7346',
    fastenerHex: '#1F2022',
    cordHex: '#1E1E20',
  },
  {
    id: 'obsidian-hardcoat',
    shortLabel: 'Graphite',
    name: 'Hardcoat Graphite',
    anodizeCode: 'MIL-A-8625 Type III · Hard Anodize',
    bodyHex: '#3A3938',
    bodyRoughness: 0.36,
    bodyMetalness: 0.72,
    bushingHex: '#A87C4B',
    fastenerHex: '#1A1A1A',
    cordHex: '#4A251D',
  },
];

export const KINEMATIC_PRESETS: KinematicPreset[] = [
  {
    id: 'studio-reference',
    shortLabel: 'Ref',
    label: 'Reference Pose',
    summary: 'Matches original studio concept photo (J1 75°, Head -28°)',
    joints: {
      j1BasePitchDeg: 75,
      j2HeadPitchDeg: -103,
      j3WingSpreadDeg: 3,
      asymmetricTrimDeg: 0,
    },
  },
  {
    id: 'wide-task',
    shortLabel: 'Task',
    label: 'Wide Desk Task',
    summary: 'Extended forward reach with 28° split-wing beam spread',
    joints: {
      j1BasePitchDeg: 58,
      j2HeadPitchDeg: -62,
      j3WingSpreadDeg: 28,
      asymmetricTrimDeg: 0,
    },
  },
  {
    id: 'focused-reading',
    shortLabel: 'Read',
    label: 'Reading Pool',
    summary: 'Low glare intimate pool with inward-converged wings',
    joints: {
      j1BasePitchDeg: 82,
      j2HeadPitchDeg: -108,
      j3WingSpreadDeg: -10,
      asymmetricTrimDeg: 6,
    },
  },
  {
    id: 'fold-flat',
    shortLabel: 'Fold',
    label: 'Fold-Flat Stow',
    summary: 'Collapses arm parallel to slotted fork base for 58 mm flat-pack box',
    joints: {
      j1BasePitchDeg: 11,
      j2HeadPitchDeg: -14,
      j3WingSpreadDeg: 0,
      asymmetricTrimDeg: 0,
    },
  },
];

export const BOM_PARTS: BomPart[] = [
  {
    id: 'sub-base-puck',
    partNumber: 'ELY-101-A',
    name: 'Weighted Sub-Base Foot & Steel Ballast',
    subsystem: 'Base',
    qty: 1,
    unitMassGrams: 560,
    material: 'AL-6061-T6 + S235JR Steel Core + Silicone 55A',
    process: '3-Axis CNC Pocket + Laser-Cut Ballast Insert',
    finish: 'Bead-Blast 120# + Type II Satin Anodize',
    tolerance: 'ISO 2768-mK (±0.10 mm)',
    dimensionsMm: '112 × 80 × 9.0 mm',
    unitCostUsd: 11.4,
    notes: 'Concealed 420 g zinc-plated steel mass stabilizes forward cantilever up to 15° desk incline.',
    explodeVector: [0, 0, 0],
  },
  {
    id: 'fork-base-rail',
    partNumber: 'ELY-102-B',
    name: 'Slotted Fork Base Rail & Rear Clevis',
    subsystem: 'Base',
    qty: 1,
    unitMassGrams: 385,
    material: 'AL-6061-T6 Plate / Extrusion',
    process: '5-Axis CNC Mill + Precision Bore H7',
    finish: 'Bead-Blast 120# + Type II Satin Anodize',
    tolerance: 'ISO 2768-fH (Bore Ø14.00 +0.018/-0)',
    dimensionsMm: '295 × 68 × 38.5 mm',
    unitCostUsd: 18.8,
    notes: '218 × 28 mm open tuning-fork slot receives twin-strut arm silhouette and reduces visual mass.',
    explodeVector: [0, 0.34, 0],
  },
  {
    id: 'j1-bronze-hub',
    partNumber: 'ELY-201-C',
    name: 'Lower Stepped Friction Barrel (J1)',
    subsystem: 'Joint J1',
    qty: 1,
    unitMassGrams: 94,
    material: 'C51000 Phosphor Bronze + Glass-Filled PTFE',
    process: 'Swiss CNC Lathe Turning + Reaming',
    finish: 'Fine Radial Turn Ra 0.8 + Clear Micro-Wax',
    tolerance: 'Shaft g6 / Bore H7 (±0.009 mm)',
    dimensionsMm: 'Ø28.0 × 38.0 mm',
    unitCostUsd: 7.6,
    notes: 'Self-lubricating phosphor-bronze/PTFE interface rated for 25,000 zero-backlash articulation cycles.',
    explodeVector: [0, 0.24, 0.45],
  },
  {
    id: 'j1-fastener-stack',
    partNumber: 'ELY-202-A',
    name: 'Lower M6 Cap Screw & Belleville Preload Stack',
    subsystem: 'Joint J1',
    qty: 2,
    unitMassGrams: 24,
    material: '12.9 Alloy Steel + 51CrV4 Spring Steel (DIN 2093)',
    process: 'Cold Forged + CNC Turned Flange Collar',
    finish: 'MIL-DTL-13924D Black Oxide',
    tolerance: 'ISO 4762 M6×0.75 Fine Pitch',
    dimensionsMm: 'Ø25.0 Cap × M6 × 36 mm',
    unitCostUsd: 2.15,
    notes: '4× stacked Belleville disc springs in series-parallel maintain 410 N constant clamp preload.',
    explodeVector: [0, 0.24, 0.92],
  },
  {
    id: 'twin-strut-arm',
    partNumber: 'ELY-301-B',
    name: 'Twin-Strut Slotted Cantilever Stem',
    subsystem: 'Cantilever Arm',
    qty: 1,
    unitMassGrams: 224,
    material: 'AL-6061-T6 Billet',
    process: '3-Axis CNC Contour + Dual-Side Chamfer',
    finish: 'Bead-Blast 120# + Type II Satin Anodize',
    tolerance: 'Center-to-Center 285.0 ±0.05 mm',
    dimensionsMm: '317 × 50 × 9.0 mm (Slot 222 × 16 mm)',
    unitCostUsd: 15.2,
    notes: 'Dual 17 mm × 9 mm parallel webs resist torsional twist while framing central negative space.',
    explodeVector: [-0.32, 0.12, 0],
  },
  {
    id: 'j2-bronze-hub',
    partNumber: 'ELY-401-C',
    name: 'Upper Multi-Groove Torsion Hub (J2)',
    subsystem: 'Joint J2',
    qty: 1,
    unitMassGrams: 86,
    material: 'C51000 Phosphor Bronze + PEEK Thrust Washers',
    process: 'Swiss CNC Turning + Axial Wire Routing Bore',
    finish: 'Fine Radial Turn Ra 0.8 + Passivated',
    tolerance: 'Shaft g6 / Bore H7 (±0.009 mm)',
    dimensionsMm: 'Ø30.0 × 42.0 mm',
    unitCostUsd: 8.4,
    notes: 'Stepped triple-collar geometry dissipates head heat and isolates pitch friction from wing roll.',
    explodeVector: [0, 0, -0.58],
  },
  {
    id: 'j2-fastener-stack',
    partNumber: 'ELY-402-A',
    name: 'Upper M6 Black-Oxide Cap & Spring Pack',
    subsystem: 'Joint J2',
    qty: 2,
    unitMassGrams: 21,
    material: '12.9 Alloy Steel + 51CrV4 Disc Springs',
    process: 'CNC Turned Cap + Broached 5 mm Hex Socket',
    finish: 'MIL-DTL-13924D Black Oxide',
    tolerance: 'ISO 4762 M6×0.75 Fine Pitch',
    dimensionsMm: 'Ø24.0 Cap × M6 × 38 mm',
    unitCostUsd: 2.1,
    notes: 'Factory-calibrated to 2.1 N·m assembly torque yielding 1.65 N·m smooth fingertip head tilt.',
    explodeVector: [0, 0, -1.08],
  },
  {
    id: 'rear-cowl-driver',
    partNumber: 'ELY-501-B',
    name: 'Curved Rear Ballast Cowl & CC Driver Module',
    subsystem: 'Head & Optics',
    qty: 1,
    unitMassGrams: 162,
    material: 'AL-6063-T5 Extruded Shell + FR4 24V Dimmer PCB',
    process: 'Profile Extrusion + CNC End-Milling',
    finish: 'Bead-Blast 120# + Type II Satin Anodize',
    tolerance: 'ISO 2768-mK (±0.15 mm)',
    dimensionsMm: 'R44.0 × 68 × 54 mm',
    unitCostUsd: 14.9,
    notes: 'Houses 12W 24V constant-current high-frequency (>25 kHz IEEE 1789 flicker-free) dimming driver.',
    explodeVector: [-0.55, 0.25, 0],
  },
  {
    id: 'wing-shade-left',
    partNumber: 'ELY-601L-B',
    name: 'Port Elytra Wing Shade (Stepped Keyway Cutout)',
    subsystem: 'Head & Optics',
    qty: 1,
    unitMassGrams: 112,
    material: 'AL-6061-T6 Sheet/Plate 4.5 mm',
    process: 'CNC Routing + Stepped Aperture Pocket + Micro-Knuckle',
    finish: 'Bead-Blast 120# + Type II Satin Anodize',
    tolerance: 'ISO 2768-f (±0.08 mm)',
    dimensionsMm: '190 × 68 × 4.5 mm',
    unitCostUsd: 9.8,
    notes: 'Signature CNC stepped-cross aperture serves as capacitive touch-dimmer bezel & convection vent.',
    explodeVector: [0.15, 0.62, 0.52],
  },
  {
    id: 'wing-shade-right',
    partNumber: 'ELY-601R-B',
    name: 'Starboard Elytra Wing Shade',
    subsystem: 'Head & Optics',
    qty: 1,
    unitMassGrams: 118,
    material: 'AL-6061-T6 Sheet/Plate 4.5 mm',
    process: 'CNC Routing + Peripheral R2.2 Bullnose Fillet',
    finish: 'Bead-Blast 120# + Type II Satin Anodize',
    tolerance: 'ISO 2768-f (±0.08 mm)',
    dimensionsMm: '190 × 68 × 4.5 mm',
    unitCostUsd: 9.4,
    notes: 'Articulates -20° to +38° on longitudinal friction pin to sculpt dual-lobe asymmetric task beam.',
    explodeVector: [0.15, 0.62, -0.52],
  },
  {
    id: 'opal-diffusers-mcpcb',
    partNumber: 'ELY-701-D',
    name: 'Molded Opal PMMA Diffuser Bowls & CRI 97 MCPCBs',
    subsystem: 'Head & Optics',
    qty: 2,
    unitMassGrams: 48,
    material: 'Optical PMMA V825T Frost + 1.6 mm Cu-MCPCB',
    process: 'Injection Molding (SPI B-1 Matte) + SMT Reflow',
    finish: 'Satin Opal 82% Transmittance / UGR < 16',
    tolerance: 'Snap-Lip ±0.05 mm',
    dimensionsMm: '132 × 52 × 22 mm (per pod)',
    unitCostUsd: 8.6,
    notes: '48× Bridgelux Thrive SMD2835 LEDs per wing (CRI Ra 97, R9 > 94, 880 lm total luminous flux).',
    explodeVector: [0.1, -0.42, 0],
  },
  {
    id: 'textile-cord-assembly',
    partNumber: 'ELY-801-A',
    name: 'Braided Rayon Service Loop & Viton Grommet',
    subsystem: 'Electrical',
    qty: 1,
    unitMassGrams: 42,
    material: '2×0.75 mm² Silicone-FEP Core + Rayon Overbraid',
    process: 'Overmolded Strain Relief + Ultrasonic Termination',
    finish: 'Charcoal Espresso Herringbone Weave',
    tolerance: 'Min Dynamic Bend Radius R22 mm',
    dimensionsMm: 'Ø4.8 mm × 2100 mm (USB-C PD 20V / Barrel)',
    unitCostUsd: 4.5,
    notes: 'Controlled catenary slack loop accommodates full 107° J1 + 135° J2 sweep without cord tension.',
    explodeVector: [-0.48, -0.15, 0],
  },
];

// ============================================================================
// 2. PURE KINEMATICS, STABILITY, FRICTION TORQUE & PHOTOMETRICS SOLVERS
// ============================================================================

export interface Vec3Mm {
  x: number;
  y: number;
  z: number;
}

export interface KinematicSolution {
  clampedJoints: JointState;
  collisionClamped: boolean;
  j1OriginMm: Vec3Mm;
  j2OriginMm: Vec3Mm;
  cowlCenterMm: Vec3Mm;
  headSpineMidMm: Vec3Mm;
  headTipMm: Vec3Mm;
  leftWingCenterMm: Vec3Mm;
  rightWingCenterMm: Vec3Mm;
  leftEmitterNormal: Vec3Mm;
  rightEmitterNormal: Vec3Mm;
  armWorldPitchRad: number;
  headWorldPitchRad: number;
  leftWingRollRad: number;
  rightWingRollRad: number;
  overallHeightMm: number;
  forwardReachMm: number;
  headClearanceMm: number;
  cordBendRadiusMm: number;
}

export interface StabilityReport {
  totalMassGrams: number;
  centerOfMassMm: Vec3Mm;
  supportPolygonXRangeMm: [number, number];
  supportPolygonZRangeMm: [number, number];
  rearMarginMm: number;
  frontMarginMm: number;
  lateralMarginMm: number;
  minMarginMm: number;
  criticalTipAngleDeg: number;
  passesUl153EightDeg: boolean;
}

export interface TorqueSpecReport {
  j1CurrentMomentNm: number;
  j1PeakMomentNm: number;
  j1DesignHoldTorqueNm: number;
  j1BellevillePreloadN: number;
  j1SafetyFactor: number;
  j2CurrentMomentNm: number;
  j2PeakMomentNm: number;
  j2DesignHoldTorqueNm: number;
  j2BellevillePreloadN: number;
  j2SafetyFactor: number;
}

export interface PhotometricReport {
  totalLumens: number;
  peakDeskLux: number;
  beamSpreadWidthMm: number;
  beamForwardCenterMm: number;
  leftHotspotXMmm: [number, number];
  rightHotspotXZMmm: [number, number];
  ugrGlareIndex: number;
  powerWatts: number;
}

export const GEOM_MM = {
  subBaseThickness: 9,
  baseRailThickness: 11,
  baseRailLengthForward: 268,
  baseRearOverhang: 56,
  baseWidthZ: 68,
  subBaseWidthZ: 80,
  j1PivotX: 0,
  j1PivotY: 42,
  armLengthCtoC: 285,
  armWidthZ: 50,
  armStrutThickness: 9,
  wingLength: 190,
  wingWidth: 68,
  wingThickness: 4.5,
  wingSpineGap: 10,
  wingForwardOffsetFromJ2: 46,
  diffuserDropMm: 22,
};

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function clampJoints(input: JointState): { joints: JointState; collisionClamped: boolean } {
  const j1 = Math.max(10, Math.min(112, input.j1BasePitchDeg));
  let j2 = Math.max(-128, Math.min(24, input.j2HeadPitchDeg));
  const j3 = Math.max(-18, Math.min(38, input.j3WingSpreadDeg));
  const trim = Math.max(-15, Math.min(15, input.asymmetricTrimDeg));

  let collisionClamped = false;

  const armRad = j1 * DEG2RAD;
  const j2Y = GEOM_MM.j1PivotY + GEOM_MM.armLengthCtoC * Math.sin(armRad);
  const headTipReachFromJ2 = 142;

  const checkMinY = (candidateJ2Deg: number) => {
    const headWorldRad = (j1 + candidateJ2Deg) * DEG2RAD;
    const tipY =
      j2Y +
      headTipReachFromJ2 * Math.sin(headWorldRad) -
      GEOM_MM.diffuserDropMm * Math.cos(headWorldRad);
    const rearCowlY = j2Y - 46 * Math.cos(headWorldRad);
    return Math.min(tipY, rearCowlY);
  };

  if (checkMinY(j2) < 16) {
    collisionClamped = true;
    for (let step = j2; step <= 24; step += 0.5) {
      if (checkMinY(step) >= 16) {
        j2 = Math.round(step * 10) / 10;
        break;
      }
    }
  }

  return {
    joints: {
      j1BasePitchDeg: j1,
      j2HeadPitchDeg: j2,
      j3WingSpreadDeg: j3,
      asymmetricTrimDeg: trim,
    },
    collisionClamped,
  };
}

export function computeForwardKinematics(rawJoints: JointState): KinematicSolution {
  const { joints, collisionClamped } = clampJoints(rawJoints);

  const armRad = joints.j1BasePitchDeg * DEG2RAD;
  const headWorldRad = (joints.j1BasePitchDeg + joints.j2HeadPitchDeg) * DEG2RAD;

  const j1OriginMm: Vec3Mm = { x: GEOM_MM.j1PivotX, y: GEOM_MM.j1PivotY, z: 0 };
  const j2OriginMm: Vec3Mm = {
    x: j1OriginMm.x + GEOM_MM.armLengthCtoC * Math.cos(armRad),
    y: j1OriginMm.y + GEOM_MM.armLengthCtoC * Math.sin(armRad),
    z: 0,
  };

  const ux = Math.cos(headWorldRad);
  const uy = Math.sin(headWorldRad);
  const vx = -Math.sin(headWorldRad);
  const vy = Math.cos(headWorldRad);

  const spineDeckOffsetV = 20;
  const wingCenterOffsetU = GEOM_MM.wingForwardOffsetFromJ2;
  const headSpineMidMm: Vec3Mm = {
    x: j2OriginMm.x + wingCenterOffsetU * ux + spineDeckOffsetV * vx,
    y: j2OriginMm.y + wingCenterOffsetU * uy + spineDeckOffsetV * vy,
    z: 0,
  };

  const headTipMm: Vec3Mm = {
    x: j2OriginMm.x + 142 * ux + spineDeckOffsetV * vx,
    y: j2OriginMm.y + 142 * uy + spineDeckOffsetV * vy,
    z: 0,
  };

  const cowlCenterMm: Vec3Mm = {
    x: j2OriginMm.x - 24 * ux - 6 * vx,
    y: j2OriginMm.y - 24 * uy - 6 * vy,
    z: 0,
  };

  const leftRollDeg = joints.j3WingSpreadDeg + joints.asymmetricTrimDeg;
  const rightRollDeg = joints.j3WingSpreadDeg - joints.asymmetricTrimDeg;
  const leftWingRollRad = leftRollDeg * DEG2RAD;
  const rightWingRollRad = rightRollDeg * DEG2RAD;

  const leftWingCenterMm: Vec3Mm = {
    x: headSpineMidMm.x + (GEOM_MM.wingWidth / 2) * Math.sin(leftWingRollRad) * vx,
    y: headSpineMidMm.y + (GEOM_MM.wingWidth / 2) * Math.sin(leftWingRollRad) * vy,
    z: GEOM_MM.wingSpineGap / 2 + (GEOM_MM.wingWidth / 2) * Math.cos(leftWingRollRad),
  };

  const rightWingCenterMm: Vec3Mm = {
    x: headSpineMidMm.x + (GEOM_MM.wingWidth / 2) * Math.sin(rightWingRollRad) * vx,
    y: headSpineMidMm.y + (GEOM_MM.wingWidth / 2) * Math.sin(rightWingRollRad) * vy,
    z: -(GEOM_MM.wingSpineGap / 2 + (GEOM_MM.wingWidth / 2) * Math.cos(rightWingRollRad)),
  };

  const baseDownX = -vx;
  const baseDownY = -vy;

  const leftEmitterNormal: Vec3Mm = {
    x: baseDownX * Math.cos(leftWingRollRad),
    y: baseDownY * Math.cos(leftWingRollRad),
    z: Math.sin(leftWingRollRad),
  };

  const rightEmitterNormal: Vec3Mm = {
    x: baseDownX * Math.cos(rightWingRollRad),
    y: baseDownY * Math.cos(rightWingRollRad),
    z: -Math.sin(rightWingRollRad),
  };

  const rearHeadTopY = j2OriginMm.y - 48 * uy + (spineDeckOffsetV + 6) * vy;
  const overallHeightMm = Math.round(
    Math.max(
      j2OriginMm.y + 28,
      headTipMm.y + 6,
      rearHeadTopY,
      leftWingCenterMm.y + 12,
      rightWingCenterMm.y + 12
    )
  );

  const forwardReachMm = Math.round(
    Math.max(GEOM_MM.baseRailLengthForward, headTipMm.x, j2OriginMm.x + 28) +
      GEOM_MM.baseRearOverhang
  );

  const headClearanceMm = Math.max(
    0,
    Math.round(Math.min(headTipMm.y - GEOM_MM.diffuserDropMm, j2OriginMm.y - 36))
  );

  const flexionFactor = Math.abs(joints.j2HeadPitchDeg) / 130;
  const cordBendRadiusMm = Math.round((36 - flexionFactor * 11) * 10) / 10;

  return {
    clampedJoints: joints,
    collisionClamped,
    j1OriginMm,
    j2OriginMm,
    cowlCenterMm,
    headSpineMidMm,
    headTipMm,
    leftWingCenterMm,
    rightWingCenterMm,
    leftEmitterNormal,
    rightEmitterNormal,
    armWorldPitchRad: armRad,
    headWorldPitchRad: headWorldRad,
    leftWingRollRad,
    rightWingRollRad,
    overallHeightMm,
    forwardReachMm,
    headClearanceMm,
    cordBendRadiusMm,
  };
}

export function computeStabilityAnalysis(
  kin: KinematicSolution,
  parts: BomPart[] = BOM_PARTS
): StabilityReport {
  let totalMass = 0;
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;

  const armMidX = (kin.j1OriginMm.x + kin.j2OriginMm.x) * 0.5;
  const armMidY = (kin.j1OriginMm.y + kin.j2OriginMm.y) * 0.5;

  for (const part of parts) {
    const m = part.unitMassGrams * part.qty;
    let pos: Vec3Mm = { x: 0, y: 10, z: 0 };

    switch (part.id) {
      case 'sub-base-puck':
        pos = { x: -4, y: 4.5, z: 0 };
        break;
      case 'fork-base-rail':
        pos = { x: 98, y: 12, z: 0 };
        break;
      case 'j1-bronze-hub':
      case 'j1-fastener-stack':
        pos = kin.j1OriginMm;
        break;
      case 'twin-strut-arm':
        pos = { x: armMidX, y: armMidY, z: 0 };
        break;
      case 'j2-bronze-hub':
      case 'j2-fastener-stack':
        pos = kin.j2OriginMm;
        break;
      case 'rear-cowl-driver':
        pos = kin.cowlCenterMm;
        break;
      case 'wing-shade-left':
        pos = kin.leftWingCenterMm;
        break;
      case 'wing-shade-right':
        pos = kin.rightWingCenterMm;
        break;
      case 'opal-diffusers-mcpcb':
        pos = {
          x: (kin.leftWingCenterMm.x + kin.rightWingCenterMm.x) * 0.5,
          y: (kin.leftWingCenterMm.y + kin.rightWingCenterMm.y) * 0.5 - 12,
          z: (kin.leftWingCenterMm.z + kin.rightWingCenterMm.z) * 0.5,
        };
        break;
      case 'textile-cord-assembly':
        pos = { x: kin.j2OriginMm.x - 28, y: kin.j2OriginMm.y - 45, z: 0 };
        break;
    }

    totalMass += m;
    sumX += m * pos.x;
    sumY += m * pos.y;
    sumZ += m * pos.z;
  }

  const com: Vec3Mm = {
    x: Math.round((sumX / totalMass) * 10) / 10,
    y: Math.round((sumY / totalMass) * 10) / 10,
    z: Math.round((sumZ / totalMass) * 10) / 10,
  };

  const supportX: [number, number] = [-GEOM_MM.baseRearOverhang, GEOM_MM.baseRailLengthForward];
  const supportZ: [number, number] = [-38, 38];

  const rearMarginMm = Math.round((com.x - supportX[0]) * 10) / 10;
  const frontMarginMm = Math.round((supportX[1] - com.x) * 10) / 10;
  const lateralMarginMm = Math.round((supportZ[1] - Math.abs(com.z)) * 10) / 10;
  const minMarginMm = Math.min(rearMarginMm, frontMarginMm, lateralMarginMm);

  const criticalTipAngleDeg =
    minMarginMm > 0
      ? Math.round(Math.atan2(minMarginMm, Math.max(com.y, 1)) * RAD2DEG * 10) / 10
      : 0;

  return {
    totalMassGrams: totalMass,
    centerOfMassMm: com,
    supportPolygonXRangeMm: supportX,
    supportPolygonZRangeMm: supportZ,
    rearMarginMm,
    frontMarginMm,
    lateralMarginMm,
    minMarginMm,
    criticalTipAngleDeg,
    passesUl153EightDeg: criticalTipAngleDeg >= 8.0,
  };
}

export function computeFrictionTorqueSpec(
  kin: KinematicSolution,
  parts: BomPart[] = BOM_PARTS
): TorqueSpecReport {
  const g = 9.80665;
  const getMassKg = (id: string) => {
    const found = parts.find((p) => p.id === id);
    return found ? (found.unitMassGrams * found.qty) / 1000 : 0;
  };

  const armMassKg = getMassKg('twin-strut-arm');
  const j2MassKg = getMassKg('j2-bronze-hub') + getMassKg('j2-fastener-stack');
  const headAssemblyMassKg =
    getMassKg('rear-cowl-driver') +
    getMassKg('wing-shade-left') +
    getMassKg('wing-shade-right') +
    getMassKg('opal-diffusers-mcpcb') +
    getMassKg('textile-cord-assembly') * 0.5;

  const headComX =
    kin.cowlCenterMm.x * 0.28 +
    kin.leftWingCenterMm.x * 0.36 +
    kin.rightWingCenterMm.x * 0.36;
  const j2LeverArmM = Math.abs(headComX - kin.j2OriginMm.x) / 1000;
  const j2CurrentMomentNm = headAssemblyMassKg * g * j2LeverArmM;
  const j2PeakMomentNm = headAssemblyMassKg * g * 0.052;

  const armComXM = Math.abs((kin.j1OriginMm.x + kin.j2OriginMm.x) * 0.5 - kin.j1OriginMm.x) / 1000;
  const j2XM = Math.abs(kin.j2OriginMm.x - kin.j1OriginMm.x) / 1000;
  const headXM = Math.abs(headComX - kin.j1OriginMm.x) / 1000;

  const j1CurrentMomentNm =
    armMassKg * g * armComXM + j2MassKg * g * j2XM + headAssemblyMassKg * g * headXM;

  const j1PeakMomentNm =
    armMassKg * g * ((GEOM_MM.armLengthCtoC * 0.5) / 1000) +
    j2MassKg * g * (GEOM_MM.armLengthCtoC / 1000) +
    headAssemblyMassKg * g * ((GEOM_MM.armLengthCtoC + 46) / 1000);

  const mu = 0.18;
  const nFaces = 4;
  const rEffJ1 = 0.0115;
  const rEffJ2 = 0.011;

  const j1BellevillePreloadN = 410;
  const j2BellevillePreloadN = 245;

  const j1DesignHoldTorqueNm = nFaces * mu * j1BellevillePreloadN * rEffJ1;
  const j2DesignHoldTorqueNm = nFaces * mu * j2BellevillePreloadN * rEffJ2;

  return {
    j1CurrentMomentNm: Math.round(j1CurrentMomentNm * 100) / 100,
    j1PeakMomentNm: Math.round(j1PeakMomentNm * 100) / 100,
    j1DesignHoldTorqueNm: Math.round(j1DesignHoldTorqueNm * 100) / 100,
    j1BellevillePreloadN,
    j1SafetyFactor: Math.round((j1DesignHoldTorqueNm / Math.max(j1PeakMomentNm, 0.01)) * 100) / 100,
    j2CurrentMomentNm: Math.round(j2CurrentMomentNm * 100) / 100,
    j2PeakMomentNm: Math.round(j2PeakMomentNm * 100) / 100,
    j2DesignHoldTorqueNm: Math.round(j2DesignHoldTorqueNm * 100) / 100,
    j2BellevillePreloadN,
    j2SafetyFactor: Math.round((j2DesignHoldTorqueNm / Math.max(j2PeakMomentNm, 0.01)) * 100) / 100,
  };
}

export function computePhotometrics(
  kin: KinematicSolution,
  optics: OpticsState
): PhotometricReport {
  if (!optics.powerOn || optics.dimmerPercent <= 0) {
    return {
      totalLumens: 0,
      peakDeskLux: 0,
      beamSpreadWidthMm: 0,
      beamForwardCenterMm: Math.round(kin.headSpineMidMm.x),
      leftHotspotXMmm: [Math.round(kin.leftWingCenterMm.x), Math.round(kin.leftWingCenterMm.z)],
      rightHotspotXZMmm: [Math.round(kin.rightWingCenterMm.x), Math.round(kin.rightWingCenterMm.z)],
      ugrGlareIndex: 10,
      powerWatts: 0.2,
    };
  }

  const dimFactor = Math.max(0, Math.min(1, optics.dimmerPercent / 100));
  const ratedLumens = 880;
  const totalLumens = Math.round(ratedLumens * dimFactor);
  const powerWatts = Math.round((0.4 + 11.6 * dimFactor) * 10) / 10;

  const projectToDesk = (origin: Vec3Mm, normal: Vec3Mm): [number, number] => {
    const ny = Math.min(-0.18, normal.y);
    const t = -origin.y / ny;
    const hitX = origin.x + normal.x * t;
    const hitZ = origin.z + normal.z * t;
    return [Math.round(hitX), Math.round(hitZ)];
  };

  const leftHotspot = projectToDesk(kin.leftWingCenterMm, kin.leftEmitterNormal);
  const rightHotspot = projectToDesk(kin.rightWingCenterMm, kin.rightEmitterNormal);

  const heightM = Math.max(0.12, (kin.headSpineMidMm.y - 16) / 1000);
  const candlepowerPerWing = (totalLumens * 0.5) / (Math.PI * 0.88);
  const spreadSeparationM = Math.abs(leftHotspot[1] - rightHotspot[1]) / 1000;

  const overlapFactor = 1 / (1 + Math.pow(spreadSeparationM / (heightM * 1.4), 2));
  const singleLobePeak = candlepowerPerWing / (heightM * heightM);
  const peakDeskLux = Math.round(singleLobePeak * (1 + 0.85 * overlapFactor));

  const lobeHalfWidthMm = heightM * 1000 * 1.15;
  const beamSpreadWidthMm = Math.round(
    Math.abs(leftHotspot[1] - rightHotspot[1]) + lobeHalfWidthMm * 2
  );
  const beamForwardCenterMm = Math.round((leftHotspot[0] + rightHotspot[0]) * 0.5);

  const headPitchDeg = kin.headWorldPitchRad * RAD2DEG;
  const rawUgr =
    13.5 +
    Math.max(0, (headPitchDeg + 35) * 0.08) +
    Math.max(0, kin.clampedJoints.j3WingSpreadDeg * 0.06);
  const ugrGlareIndex = Math.round(Math.min(22, Math.max(11, rawUgr)) * 10) / 10;

  return {
    totalLumens,
    peakDeskLux,
    beamSpreadWidthMm,
    beamForwardCenterMm,
    leftHotspotXMmm: leftHotspot,
    rightHotspotXZMmm: rightHotspot,
    ugrGlareIndex,
    powerWatts,
  };
}

// ============================================================================
// 3. PURE STAGGERED AUTO-ASSEMBLE ANIMATION TIMELINE
// ============================================================================

export type AssemblyAnimPhase = 'idle' | 'expanding' | 'holding' | 'assembling';

export interface AutoAssembleConfig {
  initialExplode: number;
  expandDurationSec: number;
  holdDurationSec: number;
  assembleDurationSec: number;
}

export interface AutoAssembleFrame {
  phase: AssemblyAnimPhase;
  overallExplode: number;
  partExplodeFactors: Record<string, number>;
  stageLabel: string;
  done: boolean;
}

export const PART_ASSEMBLY_WINDOWS: Record<string, [number, number]> = {
  'sub-base-puck': [0.0, 0.28],
  'fork-base-rail': [0.04, 0.32],
  'j1-bronze-hub': [0.16, 0.46],
  'twin-strut-arm': [0.22, 0.54],
  'j1-fastener-stack': [0.32, 0.6],
  'j2-bronze-hub': [0.38, 0.66],
  'rear-cowl-driver': [0.44, 0.74],
  'textile-cord-assembly': [0.48, 0.78],
  'j2-fastener-stack': [0.54, 0.82],
  'opal-diffusers-mcpcb': [0.62, 0.9],
  'wing-shade-left': [0.68, 1.0],
  'wing-shade-right': [0.7, 1.0],
};

export function createAutoAssembleConfig(currentExplode: number): AutoAssembleConfig {
  const clamped = Math.max(0, Math.min(1, currentExplode));
  const needsExpand = clamped < 0.15;
  return {
    initialExplode: clamped,
    expandDurationSec: needsExpand ? 0.75 : 0,
    holdDurationSec: needsExpand ? 0.25 : 0,
    assembleDurationSec: needsExpand ? 3.2 : Math.max(1.6, 3.2 * clamped),
  };
}

export function easeInOutQuint(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 16 * x * x * x * x * x : 1 - Math.pow(-2 * x + 2, 5) / 2;
}

export function easeOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - x, 3);
}

export function evaluateAutoAssembleTimeline(
  elapsedSec: number,
  config: AutoAssembleConfig
): AutoAssembleFrame {
  const t = Math.max(0, elapsedSec);
  const peakExplode = config.expandDurationSec > 0 ? 1.0 : config.initialExplode;
  const partExplodeFactors: Record<string, number> = {};

  if (config.expandDurationSec > 0 && t < config.expandDurationSec) {
    const u = easeOutCubic(t / config.expandDurationSec);
    const overall = config.initialExplode + (peakExplode - config.initialExplode) * u;
    for (const part of BOM_PARTS) {
      partExplodeFactors[part.id] = overall;
    }
    return {
      phase: 'expanding',
      overallExplode: overall,
      partExplodeFactors,
      stageLabel: 'EXPANDING',
      done: false,
    };
  }

  const assembleStartSec = config.expandDurationSec + config.holdDurationSec;
  if (t < assembleStartSec) {
    for (const part of BOM_PARTS) {
      partExplodeFactors[part.id] = peakExplode;
    }
    return {
      phase: 'holding',
      overallExplode: peakExplode,
      partExplodeFactors,
      stageLabel: 'EXPLODED',
      done: false,
    };
  }

  const assembleElapsed = t - assembleStartSec;
  const rawProgress =
    config.assembleDurationSec > 0 ? Math.min(1, assembleElapsed / config.assembleDurationSec) : 1;

  if (rawProgress >= 1) {
    for (const part of BOM_PARTS) {
      partExplodeFactors[part.id] = 0;
    }
    return {
      phase: 'idle',
      overallExplode: 0,
      partExplodeFactors,
      stageLabel: 'ASSEMBLED',
      done: true,
    };
  }

  let sumFactor = 0;
  for (const part of BOM_PARTS) {
    const [winStart, winEnd] = PART_ASSEMBLY_WINDOWS[part.id] ?? [0, 1];
    const span = Math.max(0.001, winEnd - winStart);
    const localProgress = Math.max(0, Math.min(1, (rawProgress - winStart) / span));
    const factor = peakExplode * (1 - easeInOutQuint(localProgress));
    partExplodeFactors[part.id] = factor;
    sumFactor += factor;
  }

  return {
    phase: 'assembling',
    overallExplode: sumFactor / BOM_PARTS.length,
    partExplodeFactors,
    stageLabel: 'ASSEMBLING',
    done: false,
  };
}

// ============================================================================
// 4. CAD EXPORTERS (BINARY 1:1 MM STL, PKZIP, R12 DXF, BOM CSV, SPEC JSON)
// ============================================================================

export interface StlPartSummary {
  partId: string;
  partNumber: string;
  partName: string;
  filename: string;
  triangleCount: number;
  boundingBoxMm: [number, number, number];
  byteLength: number;
}

export interface GeneratedStlFile extends StlPartSummary {
  buffer: ArrayBuffer;
}

const SCENE_TO_MM = 100;

function sanitizeFilename(raw: string): string {
  return raw
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

export function serializeObjectsToMillimeterSTL(options: {
  partId: string;
  partNumber: string;
  partName: string;
  roots: THREE.Object3D[];
  localPartFrame: boolean;
}): GeneratedStlFile {
  const { partId, partNumber, partName, roots, localPartFrame } = options;

  const triangles: {
    ax: number;
    ay: number;
    az: number;
    bx: number;
    by: number;
    bz: number;
    cx: number;
    cy: number;
    cz: number;
  }[] = [];

  const rootInverse = new THREE.Matrix4();
  const relMatrix = new THREE.Matrix4();
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();

  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;

  const pushTri = (p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3) => {
    const ax = p0.x * SCENE_TO_MM;
    const ay = -p0.z * SCENE_TO_MM;
    const az = p0.y * SCENE_TO_MM;

    const bx = p1.x * SCENE_TO_MM;
    const by = -p1.z * SCENE_TO_MM;
    const bz = p1.y * SCENE_TO_MM;

    const cx = p2.x * SCENE_TO_MM;
    const cy = -p2.z * SCENE_TO_MM;
    const cz = p2.y * SCENE_TO_MM;

    const ux = bx - ax,
      uy = by - ay,
      uz = bz - az;
    const vx = cx - ax,
      vy = cy - ay,
      vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-12) return;

    minX = Math.min(minX, ax, bx, cx);
    minY = Math.min(minY, ay, by, cy);
    minZ = Math.min(minZ, az, bz, cz);
    maxX = Math.max(maxX, ax, bx, cx);
    maxY = Math.max(maxY, ay, by, cy);
    maxZ = Math.max(maxZ, az, bz, cz);

    triangles.push({ ax, ay, az, bx, by, bz, cx, cy, cz });
  };

  for (let rIdx = 0; rIdx < roots.length; rIdx++) {
    const root = roots[rIdx];
    root.updateWorldMatrix(true, true);

    if (localPartFrame) {
      rootInverse.copy(root.matrixWorld).invert();
    } else {
      rootInverse.identity();
    }

    const pairOffsetZScene =
      localPartFrame && roots.length > 1 ? (rIdx - (roots.length - 1) / 2) * 0.65 : 0;

    root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      const geom = mesh.geometry;
      const posAttr = geom.getAttribute('position');
      if (!posAttr) return;

      relMatrix.multiplyMatrices(rootInverse, mesh.matrixWorld);
      if (pairOffsetZScene !== 0) {
        relMatrix.elements[14] += pairOffsetZScene;
      }

      const indexAttr = geom.getIndex();
      if (indexAttr) {
        for (let i = 0; i < indexAttr.count; i += 3) {
          vA.fromBufferAttribute(posAttr, indexAttr.getX(i)).applyMatrix4(relMatrix);
          vB.fromBufferAttribute(posAttr, indexAttr.getX(i + 1)).applyMatrix4(relMatrix);
          vC.fromBufferAttribute(posAttr, indexAttr.getX(i + 2)).applyMatrix4(relMatrix);
          pushTri(vA, vB, vC);
        }
      } else {
        for (let i = 0; i < posAttr.count; i += 3) {
          vA.fromBufferAttribute(posAttr, i).applyMatrix4(relMatrix);
          vB.fromBufferAttribute(posAttr, i + 1).applyMatrix4(relMatrix);
          vC.fromBufferAttribute(posAttr, i + 2).applyMatrix4(relMatrix);
          pushTri(vA, vB, vC);
        }
      }
    });
  }

  if (triangles.length === 0) {
    minX = minY = minZ = maxX = maxY = maxZ = 0;
  }

  const shiftX = triangles.length > 0 ? -(minX + maxX) * 0.5 : 0;
  const shiftY = triangles.length > 0 ? -(minY + maxY) * 0.5 : 0;
  const shiftZ = triangles.length > 0 ? -minZ : 0;

  const sizeX = Math.round((maxX - minX) * 10) / 10;
  const sizeY = Math.round((maxY - minY) * 10) / 10;
  const sizeZ = Math.round((maxZ - minZ) * 10) / 10;

  const triCount = triangles.length;
  const byteLength = 84 + triCount * 50;
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);
  const headerBytes = new Uint8Array(buffer, 0, 80);

  const headerText = `ELYTRA K-01 CAD | ${partNumber} | UNITS: MM | Z-UP`.slice(0, 79);
  for (let i = 0; i < headerText.length; i++) {
    headerBytes[i] = headerText.charCodeAt(i) & 0x7f;
  }

  view.setUint32(80, triCount, true);

  let offset = 84;
  for (let i = 0; i < triCount; i++) {
    const t = triangles[i];
    const ax = t.ax + shiftX,
      ay = t.ay + shiftY,
      az = t.az + shiftZ;
    const bx = t.bx + shiftX,
      by = t.by + shiftY,
      bz = t.bz + shiftZ;
    const cx = t.cx + shiftX,
      cy = t.cy + shiftY,
      cz = t.cz + shiftZ;

    const ux = bx - ax,
      uy = by - ay,
      uz = bz - az;
    const vx = cx - ax,
      vy = cy - ay,
      vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;

    view.setFloat32(offset, nx, true);
    view.setFloat32(offset + 4, ny, true);
    view.setFloat32(offset + 8, nz, true);

    view.setFloat32(offset + 12, ax, true);
    view.setFloat32(offset + 16, ay, true);
    view.setFloat32(offset + 20, az, true);

    view.setFloat32(offset + 24, bx, true);
    view.setFloat32(offset + 28, by, true);
    view.setFloat32(offset + 32, bz, true);

    view.setFloat32(offset + 36, cx, true);
    view.setFloat32(offset + 40, cy, true);
    view.setFloat32(offset + 44, cz, true);

    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }

  const filename = `${sanitizeFilename(partNumber)}_${sanitizeFilename(partName)}.stl`;

  return {
    partId,
    partNumber,
    partName,
    filename,
    triangleCount: triCount,
    boundingBoxMm: [sizeX, sizeY, sizeZ],
    byteLength,
    buffer,
  };
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function createStoreZipArchive(
  entries: { filename: string; data: Uint8Array }[]
): ArrayBuffer {
  const encoder = new TextEncoder();
  const prepared = entries.map((e) => {
    const nameBytes = encoder.encode(e.filename);
    const crc = computeCrc32(e.data);
    return { nameBytes, data: e.data, crc };
  });

  let localSectionBytes = 0;
  let centralDirBytes = 0;
  for (const item of prepared) {
    localSectionBytes += 30 + item.nameBytes.length + item.data.byteLength;
    centralDirBytes += 46 + item.nameBytes.length;
  }

  const totalBytes = localSectionBytes + centralDirBytes + 22;
  const outBuffer = new ArrayBuffer(totalBytes);
  const outBytes = new Uint8Array(outBuffer);
  const view = new DataView(outBuffer);

  const dosTime = (12 << 11) | (0 << 5) | 0;
  const dosDate = ((2026 - 1980) << 9) | (12 << 5) | 1;

  let localOffset = 0;
  const localHeaderOffsets: number[] = [];

  for (const item of prepared) {
    localHeaderOffsets.push(localOffset);
    view.setUint32(localOffset, 0x04034b50, true);
    view.setUint16(localOffset + 4, 20, true);
    view.setUint16(localOffset + 6, 0x0800, true);
    view.setUint16(localOffset + 8, 0, true);
    view.setUint16(localOffset + 10, dosTime, true);
    view.setUint16(localOffset + 12, dosDate, true);
    view.setUint32(localOffset + 14, item.crc, true);
    view.setUint32(localOffset + 18, item.data.byteLength, true);
    view.setUint32(localOffset + 22, item.data.byteLength, true);
    view.setUint16(localOffset + 26, item.nameBytes.length, true);
    view.setUint16(localOffset + 28, 0, true);

    outBytes.set(item.nameBytes, localOffset + 30);
    outBytes.set(item.data, localOffset + 30 + item.nameBytes.length);
    localOffset += 30 + item.nameBytes.length + item.data.byteLength;
  }

  const centralStart = localOffset;
  let cdOffset = centralStart;

  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i];
    view.setUint32(cdOffset, 0x02014b50, true);
    view.setUint16(cdOffset + 4, 20, true);
    view.setUint16(cdOffset + 6, 20, true);
    view.setUint16(cdOffset + 8, 0x0800, true);
    view.setUint16(cdOffset + 10, 0, true);
    view.setUint16(cdOffset + 12, dosTime, true);
    view.setUint16(cdOffset + 14, dosDate, true);
    view.setUint32(cdOffset + 16, item.crc, true);
    view.setUint32(cdOffset + 20, item.data.byteLength, true);
    view.setUint32(cdOffset + 24, item.data.byteLength, true);
    view.setUint16(cdOffset + 28, item.nameBytes.length, true);
    view.setUint16(cdOffset + 30, 0, true);
    view.setUint16(cdOffset + 32, 0, true);
    view.setUint16(cdOffset + 34, 0, true);
    view.setUint16(cdOffset + 36, 0, true);
    view.setUint32(cdOffset + 38, 0, true);
    view.setUint32(cdOffset + 42, localHeaderOffsets[i], true);

    outBytes.set(item.nameBytes, cdOffset + 46);
    cdOffset += 46 + item.nameBytes.length;
  }

  view.setUint32(cdOffset, 0x06054b50, true);
  view.setUint16(cdOffset + 4, 0, true);
  view.setUint16(cdOffset + 6, 0, true);
  view.setUint16(cdOffset + 8, prepared.length, true);
  view.setUint16(cdOffset + 10, prepared.length, true);
  view.setUint32(cdOffset + 12, centralDirBytes, true);
  view.setUint32(cdOffset + 16, centralStart, true);
  view.setUint16(cdOffset + 20, 0, true);

  return outBuffer;
}

export function generateFlatPatternDXF(): string {
  const lines: string[] = [];
  const pushPair = (code: number, value: string | number) => {
    lines.push(String(code), String(value));
  };

  const addLine = (layer: string, x1: number, y1: number, x2: number, y2: number) => {
    pushPair(0, 'LINE');
    pushPair(8, layer);
    pushPair(10, x1.toFixed(3));
    pushPair(20, y1.toFixed(3));
    pushPair(30, '0.0');
    pushPair(11, x2.toFixed(3));
    pushPair(21, y2.toFixed(3));
    pushPair(31, '0.0');
  };

  const addCircle = (layer: string, cx: number, cy: number, r: number) => {
    pushPair(0, 'CIRCLE');
    pushPair(8, layer);
    pushPair(10, cx.toFixed(3));
    pushPair(20, cy.toFixed(3));
    pushPair(30, '0.0');
    pushPair(40, r.toFixed(3));
  };

  const addRectLoop = (layer: string, x: number, y: number, w: number, h: number) => {
    addLine(layer, x, y, x + w, y);
    addLine(layer, x + w, y, x + w, y + h);
    addLine(layer, x + w, y + h, x, y + h);
    addLine(layer, x, y + h, x, y);
  };

  const addSteppedAperture = (layer: string, cx: number, cy: number) => {
    const pts: [number, number][] = [
      [-17, -5],
      [-10, -5],
      [-10, -10],
      [10, -10],
      [10, -5],
      [17, -5],
      [17, 5],
      [10, 5],
      [10, 10],
      [-10, 10],
      [-10, 5],
      [-17, 5],
    ];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      addLine(layer, cx + x1, cy + y1, cx + x2, cy + y2);
    }
  };

  pushPair(0, 'SECTION');
  pushPair(2, 'HEADER');
  pushPair(9, '$ACADVER');
  pushPair(1, 'AC1009');
  pushPair(9, '$INSUNITS');
  pushPair(70, 4);
  pushPair(0, 'ENDSEC');

  pushPair(0, 'SECTION');
  pushPair(2, 'ENTITIES');

  const armL = GEOM_MM.armLengthCtoC;
  const armHalfW = GEOM_MM.armWidthZ / 2;
  addLine('CUT_OUTER', 0, -armHalfW, armL, -armHalfW);
  addLine('CUT_OUTER', 0, armHalfW, armL, armHalfW);
  addCircle('CUT_OUTER', 0, 0, armHalfW);
  addCircle('CUT_OUTER', armL, 0, armHalfW);
  addCircle('BORE_H7', 0, 0, 7.0);
  addCircle('BORE_H7', armL, 0, 7.0);
  addRectLoop('CUT_INNER_SLOT', 31.5, -8, 222, 16);

  const baseY = 110;
  const baseHalfW = GEOM_MM.baseWidthZ / 2;
  addRectLoop('CUT_OUTER', -27, baseY - baseHalfW, 295, GEOM_MM.baseWidthZ);
  addLine('CUT_INNER_SLOT', 50, baseY - 14, 268, baseY - 14);
  addLine('CUT_INNER_SLOT', 50, baseY + 14, 268, baseY + 14);
  addLine('CUT_INNER_SLOT', 50, baseY - 14, 50, baseY + 14);
  addCircle('BORE_M5', -5, baseY - 20, 2.75);
  addCircle('BORE_M5', -5, baseY + 20, 2.75);
  addCircle('BORE_M5', 28, baseY, 2.75);

  const wingLY = 220;
  addRectLoop('CUT_OUTER', 0, wingLY - 34, GEOM_MM.wingLength, GEOM_MM.wingWidth);
  addSteppedAperture('CUT_INNER_SLOT', 88, wingLY);
  addCircle('HINGE_PIN_M3', 38, wingLY - 31, 1.6);
  addCircle('HINGE_PIN_M3', 148, wingLY - 31, 1.6);

  const wingRY = 315;
  addRectLoop('CUT_OUTER', 0, wingRY - 34, GEOM_MM.wingLength, GEOM_MM.wingWidth);
  addCircle('HINGE_PIN_M3', 38, wingRY + 31, 1.6);
  addCircle('HINGE_PIN_M3', 148, wingRY + 31, 1.6);

  pushPair(0, 'ENDSEC');
  pushPair(0, 'EOF');

  return lines.join('\n');
}

export function generateBomCSV(parts: BomPart[] = BOM_PARTS): string {
  const headers = [
    'Part Number',
    'Component Name',
    'Subsystem',
    'Qty',
    'Unit Mass (g)',
    'Ext Mass (g)',
    'Material Specification',
    'Manufacturing Process',
    'Surface Finish',
    'Critical Tolerance',
    'Envelope (mm)',
    'Unit Cost (USD)',
    'Ext Cost (USD)',
    'Engineering Notes',
  ];

  const escapeCsv = (val: string | number) => {
    const str = String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = parts.map((p) => [
    p.partNumber,
    p.name,
    p.subsystem,
    p.qty,
    p.unitMassGrams,
    p.unitMassGrams * p.qty,
    p.material,
    p.process,
    p.finish,
    p.tolerance,
    p.dimensionsMm,
    p.unitCostUsd.toFixed(2),
    (p.unitCostUsd * p.qty).toFixed(2),
    p.notes,
  ]);

  const totalMass = parts.reduce((acc, p) => acc + p.unitMassGrams * p.qty, 0);
  const totalQty = parts.reduce((acc, p) => acc + p.qty, 0);
  const totalCost = parts.reduce((acc, p) => acc + p.unitCostUsd * p.qty, 0);

  rows.push([
    'TOTAL',
    'ELYTRA K-01 COMPLETE PRODUCTION ASSEMBLY',
    'All Subsystems',
    totalQty,
    '',
    totalMass,
    'RoHS 3 / REACH Compliant',
    'CNC + Swiss Turn + Injection Mold',
    'Type II Anodize + Black Oxide',
    'UL 153 / IEC 60598-1 Verified',
    '295 × 146 × 368 mm',
    '',
    totalCost.toFixed(2),
    'Ex-works BOM rollup at 1,000-unit production batch.',
  ]);

  return [headers.map(escapeCsv).join(','), ...rows.map((r) => r.map(escapeCsv).join(','))].join(
    '\n'
  );
}

export function generateEngineeringSpecJSON(
  joints: JointState,
  optics: OpticsState,
  finish: FinishPreset
): string {
  const kin = computeForwardKinematics(joints);
  const stability = computeStabilityAnalysis(kin, BOM_PARTS);
  const torque = computeFrictionTorqueSpec(kin, BOM_PARTS);
  const photometrics = computePhotometrics(kin, optics);

  return JSON.stringify(
    {
      productCode: 'ELYTRA-K01-REV-C',
      productTitle: 'Elytra K-01 Split-Head Articulated Task Lamp',
      standardCompliance: [
        'UL 153 Portable Luminaires',
        'IEC 60598-2-4',
        'IEEE 1789 Flicker-Free',
        'ISO 2768-fH',
      ],
      finishSpecification: finish,
      articulatedJointPose: kin.clampedJoints,
      envelopeDimensionsMm: {
        overallHeightMm: kin.overallHeightMm,
        forwardReachMm: kin.forwardReachMm,
        headClearanceMm: kin.headClearanceMm,
        cordDynamicBendRadiusMm: kin.cordBendRadiusMm,
      },
      stabilityVerification: stability,
      frictionJointEngineering: torque,
      photometricPerformance: {
        cctKelvin: optics.cctKelvin,
        dimmerPercent: optics.dimmerPercent,
        ...photometrics,
      },
      billOfMaterialsCount: BOM_PARTS.length,
    },
    null,
    2
  );
}

export function triggerFileDownload(
  filename: string,
  content: string | ArrayBuffer,
  mimeType: string
): void {
  triggerDataDownload(content, filename, mimeType);
}

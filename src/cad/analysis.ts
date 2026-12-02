import { getLayoutMetrics } from './lampGeometry';
import {
  FILAMENT_PRESETS,
  type AnalysisReport,
  type CadParams,
  type CadPartSpec,
  type EngineeringCheckItem,
  type EngineeringSeverity,
  type MatingConstraintRecord,
} from './types';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function classifyMatingFit(
  clearanceMm: number,
  isWoodPla: boolean,
): { label: string; status: EngineeringSeverity; note: string } {
  if (clearanceMm < 0.12) {
    return {
      label: 'Interference / Press-Lock (Fracture Risk)',
      status: 'fail',
      note: isWoodPla
        ? 'Total clearance < 0.12 mm generates high hoop tension at slot roots; brittle wood-fiber PLA will crack on insertion.'
        : 'Excessive press-fit interference requires sanding or risks splitting layer lines.',
    };
  }
  if (isWoodPla && clearanceMm < 0.2) {
    return {
      label: 'Tight Press Fit (Caution for Wood PLA)',
      status: 'caution',
      note: 'Wood PLA exhibits 1.3-1.9% elongation at break. Increase clearance to 0.22-0.30 mm to seat parts cleanly by hand.',
    };
  }
  if (clearanceMm <= (isWoodPla ? 0.32 : 0.28)) {
    return {
      label: isWoodPla ? 'Snug Slide Fit (Wood PLA Optimal)' : 'Precision Snug Fit',
      status: 'pass',
      note: 'Allows hand-press dry assembly without prying stress while keeping zero visible wobble across the radial & hood joints.',
    };
  }
  if (clearanceMm <= 0.42) {
    return {
      label: 'Loose Clearance Fit (Glue Required)',
      status: 'caution',
      note: 'Assembles effortlessly even on uncalibrated printers, but requires CA or wood glue at ring joints to prevent play.',
    };
  }
  return {
    label: 'Excessive Clearance (Sloppy Joint)',
    status: 'fail',
    note: 'Clearance > 0.42 mm causes angular sag across cantilevered curved hood arches.',
  };
}

/**
 * Pure mechanical engineering & Wood PLA printability analyzer for the 25-part radial + bent-hood lamp.
 */
export function analyzeAssembly(params: CadParams, parts: CadPartSpec[]): AnalysisReport {
  const filament = FILAMENT_PRESETS[params.filamentId];
  const isWoodPla = filament.id !== 'pla-plus';
  const layout = getLayoutMetrics(params);
  const t = params.sliceThicknessMm;
  const c = params.slotClearanceMm;
  const r = params.rootFilletMm;
  const slotW = round2(t + c);
  const perSideC = round2(c * 0.5);

  const lineWidth = params.nozzleDiameterMm * 1.05;
  const perimeterWallCount = Math.floor(t / lineWidth);

  const minLigamentMm = round2(
    parts.reduce((acc, p) => Math.min(acc, p.minLigamentMm), Infinity),
  );
  const recommendedMinLigamentMm = round2(Math.max(9.5, t * 2.2));

  // Peterson bending U-notch stress concentration Kt
  const rEffective = Math.max(r, params.nozzleDiameterMm * 0.35);
  const rOverH = Math.max(0.018, rEffective / Math.max(8.0, minLigamentMm));
  const rawKt = 1.0 + 0.3 * Math.sqrt(1.0 / rOverH);
  const stressConcentrationKt = round2(Math.min(3.5, Math.max(1.3, rawKt)));

  // 15 N hand-insertion bending safety factor
  const assemblyForceN = 15.0;
  const momentArmMm = 28.0;
  const bendingMomentNmm = assemblyForceN * momentArmMm;
  const sectionModulusMm3 = (t * minLigamentMm * minLigamentMm) / 6.0;
  const nominalStressMPa = bendingMomentNmm / Math.max(1, sectionModulusMm3);
  const effectiveStrengthMPa = filament.flexuralStrengthMPa * 0.82;
  const peakStressMPa = nominalStressMPa * stressConcentrationKt;
  const bendingSafetyFactor = round2(effectiveStrengthMPa / Math.max(0.1, peakStressMPa));

  // Thermal radial air gap around Ø60 mm LED bulb
  const ledBulbRadiusMm = 30.0;
  const thermalGapMm = round2(layout.finInnerRadius - ledBulbRadiusMm);

  // Material mass & length estimates
  const totalVolumeCm3 = round2(parts.reduce((acc, p) => acc + p.volumeCm3, 0));
  const effectiveFillFactor = t <= params.nozzleDiameterMm * 6 ? 0.92 : 0.72;
  const estimatedMassGrams = round2(totalVolumeCm3 * filament.densityGcm3 * effectiveFillFactor);
  const filamentLengthMeters = round2((totalVolumeCm3 * effectiveFillFactor) / 2.405);

  const fit = classifyMatingFit(c, isWoodPla);

  const lowerRingSlots = parts
    .filter((p) => p.category === 'lower-ring')
    .reduce((acc, p) => acc + p.slots.length, 0);
  const upperRingSlots = parts
    .filter((p) => p.category === 'upper-ring')
    .reduce((acc, p) => acc + p.slots.length, 0);
  const hoodArchSlots = parts
    .filter((p) => p.category === 'hood-arch')
    .reduce((acc, p) => acc + p.slots.length, 0);

  const radialMinLig = round2(
    parts
      .filter((p) => p.category === 'radial-fin' || p.category === 'lower-ring')
      .reduce((m, p) => Math.min(m, p.minLigamentMm), Infinity),
  );
  const upperMinLig = round2(
    parts
      .filter((p) => p.category === 'radial-fin' || p.category === 'upper-ring')
      .reduce((m, p) => Math.min(m, p.minLigamentMm), Infinity),
  );
  const hoodMinLig = round2(
    parts
      .filter((p) => p.category === 'hood-arch' || p.category === 'spine-arch')
      .reduce((m, p) => Math.min(m, p.minLigamentMm), Infinity),
  );

  const constraints: MatingConstraintRecord[] = [
    {
      code: 'MC-01',
      title: 'Radial Fins & Spine to Lower Split Ring',
      partGroupA: 'SP-01 + RF-01..12',
      partGroupB: 'LR-F / LR-B',
      jointCount: lowerRingSlots,
      nominalMemberMm: t,
      slotWidthMm: slotW,
      totalClearanceMm: c,
      perSideClearanceMm: perSideC,
      insertionAxis: 'Radial Linear Slide',
      minLigamentMm: radialMinLig,
      status: fit.status,
      note: '14 radial perimeter slots lock every standing leg rigidly without flexing brittle Wood PLA.',
    },
    {
      code: 'MC-02',
      title: 'Radial Fins & Spine to Upper Socket Ring',
      partGroupA: 'SP-01 + RF-01..12',
      partGroupB: 'UR-F / UR-B',
      jointCount: upperRingSlots,
      nominalMemberMm: t,
      slotWidthMm: slotW,
      totalClearanceMm: c,
      perSideClearanceMm: perSideC,
      insertionAxis: 'Radial Slide + E27 Nut Clamp',
      minLigamentMm: upperMinLig,
      status: fit.status,
      note: 'Split ring halves key together along Z = 0 and lock permanently under the threaded E27 collar.',
    },
    {
      code: 'MC-03',
      title: 'Curved Hood Arches to Central Spine Arch',
      partGroupA: 'HA-01 .. HA-08',
      partGroupB: 'SP-01',
      jointCount: hoodArchSlots,
      nominalMemberMm: t,
      slotWidthMm: slotW,
      totalClearanceMm: c,
      perSideClearanceMm: perSideC,
      insertionAxis: '-Y Orthogonal Drop',
      minLigamentMm: hoodMinLig,
      status: hoodMinLig < recommendedMinLigamentMm ? 'caution' : fit.status,
      note: `Curved ribs cross SP-01 at exact 90° (dz/dx = 0 at X = 0), keeping zero slot twist at ${params.ribBendMm.toFixed(0)} mm bend.`,
    },
    {
      code: 'MC-04',
      title: 'E27 Lamp Holder Collar to Upper Ring Bore',
      partGroupA: 'E27 Threaded Sleeve (Ø40.0 mm)',
      partGroupB: 'UR-F / UR-B Bore (Ø40.6 mm)',
      jointCount: 1,
      nominalMemberMm: 40.0,
      slotWidthMm: 40.6,
      totalClearanceMm: 0.6,
      perSideClearanceMm: 0.3,
      insertionAxis: '+Y Axial Clamp',
      minLigamentMm: round2(layout.ringSlotRootRadius - layout.e27BoreRadius),
      status: thermalGapMm >= 18 ? 'pass' : 'caution',
      note: 'LED-only (max 9W, < 45 °C surface) with 6 radial kidney convection vents around socket.',
    },
    {
      code: 'MC-05',
      title: 'Braided Power Cord Strain-Relief Bore',
      partGroupA: 'Braided Textile Cord (Ø6.2 mm)',
      partGroupB: `${layout.cordFinId} Foot Bore (Ø7.2 mm)`,
      jointCount: 1,
      nominalMemberMm: 6.2,
      slotWidthMm: 7.2,
      totalClearanceMm: 1.0,
      perSideClearanceMm: 0.5,
      insertionAxis: 'Radial Grommet Exit',
      minLigamentMm: round2(Math.max(6.8, (layout.yLower - slotW * 0.5) * 0.48 - 3.6)),
      status: 'pass',
      note: `Seated in front-right radial foot ${layout.cordFinId} with rubber strain-relief grommet.`,
    },
  ];

  const thicknessStatus: EngineeringSeverity =
    t < filament.recommendedThicknessMinMm - 0.6
      ? 'fail'
      : t < filament.recommendedThicknessMinMm
        ? 'caution'
        : 'pass';

  const filletStatus: EngineeringSeverity =
    r < 0.5 ? 'fail' : r < 1.0 ? 'caution' : 'pass';

  const sfStatus: EngineeringSeverity =
    bendingSafetyFactor < 1.5 ? 'fail' : bendingSafetyFactor < 2.2 ? 'caution' : 'pass';

  const nozzleStatus: EngineeringSeverity =
    isWoodPla && params.nozzleDiameterMm < 0.6 ? 'caution' : 'pass';

  const wallStatus: EngineeringSeverity =
    perimeterWallCount < 4 ? 'fail' : perimeterWallCount < 6 ? 'caution' : 'pass';

  const checks: EngineeringCheckItem[] = [
    {
      id: 'slice-thickness',
      label: 'Slice Thickness vs. Filament Brittleness',
      measured: `${t.toFixed(1)} mm`,
      standard: `>= ${filament.recommendedThicknessMinMm.toFixed(1)} mm (${filament.shortName})`,
      status: thicknessStatus,
      rationale:
        thicknessStatus === 'pass'
          ? 'Meets industry thickness standard for wood-filled FDM ribs without snapping under assembly torsion.'
          : 'Too thin for wood-fiber PLA; increase to >= 4.0 mm to resist brittle fracture at notch throats.',
    },
    {
      id: 'slot-clearance',
      label: 'Mating Slot Clearance & Fit Class',
      measured: `+${c.toFixed(2)} mm (${perSideC.toFixed(3)} mm/side)`,
      standard: isWoodPla ? '0.20–0.32 mm (Wood PLA Slide)' : '0.15–0.28 mm (Snug Fit)',
      status: fit.status,
      rationale: fit.note,
    },
    {
      id: 'notch-fillet',
      label: 'Notch Root Stress Relief (Kt)',
      measured: `R${r.toFixed(1)} mm (Kt = ${stressConcentrationKt.toFixed(2)})`,
      standard: 'R >= 1.0 mm (Kt <= 2.2)',
      status: filletStatus,
      rationale:
        filletStatus === 'pass'
          ? 'Rounded root relief eliminates FDM corner-rounding interference and cuts stress concentration in half.'
          : 'Sharp interior corners concentrate stress in brittle Wood PLA and prevent ribs from seating flush.',
    },
    {
      id: 'bending-sf',
      label: 'Notch Ligament Bending Safety Factor',
      measured: `SF ${bendingSafetyFactor.toFixed(2)}x (ligament ${minLigamentMm.toFixed(1)} mm)`,
      standard: 'SF >= 2.2x under 15 N assembly load',
      status: sfStatus,
      rationale:
        sfStatus === 'pass'
          ? 'Ample structural margin during hand insertion and cantilevered curved hood support.'
          : 'Marginal bending resistance at minimum notch throat; increase slice thickness or root fillet radius.',
    },
    {
      id: 'nozzle-walls',
      label: 'Nozzle Bore & Continuous Wall Shells',
      measured: `${params.nozzleDiameterMm.toFixed(1)} mm nozzle (${perimeterWallCount} solid shells)`,
      standard: isWoodPla ? '>= 0.6 mm hardened nozzle, >= 6 walls' : '>= 4 solid walls',
      status:
        wallStatus === 'fail'
          ? 'fail'
          : nozzleStatus === 'caution' || wallStatus === 'caution'
            ? 'caution'
            : 'pass',
      rationale:
        isWoodPla && params.nozzleDiameterMm < 0.6
          ? '0.4 mm nozzles clog frequently with wood fibers. Switch to a 0.6 mm hardened steel nozzle.'
          : 'Uniform wall offset along curved hood arches and flat XY cage fins preserves continuous Wood PLA fibers.',
    },
    {
      id: 'thermal-hdt',
      label: 'LED Thermal Margin vs. Wood PLA HDT',
      measured: `${thermalGapMm.toFixed(1)} mm radial air gap (HDT ${filament.hdtCelsius} °C)`,
      standard: '>= 18 mm air gap + 6W LED max',
      status: thermalGapMm >= 18 ? 'pass' : 'caution',
      rationale:
        'Upper ring kidney vents + open radial fin cage drive passive chimney airflow well below Wood PLA softening temperature.',
    },
  ];

  let overallStatus: EngineeringSeverity = 'pass';
  if (checks.some((ch) => ch.status === 'fail')) {
    overallStatus = 'fail';
  } else if (checks.some((ch) => ch.status === 'caution')) {
    overallStatus = 'caution';
  }

  return {
    overallStatus,
    fitClassification: fit.label,
    stressConcentrationKt,
    bendingSafetyFactor,
    perimeterWallCount,
    minLigamentMm,
    thermalGapMm,
    totalParts: parts.length,
    totalInterlockingJoints: lowerRingSlots + upperRingSlots + hoodArchSlots + 2,
    estimatedMassGrams,
    filamentLengthMeters,
    constraints,
    checks,
  };
}

import {
  BUILD_PLATE_PRESETS,
  FILAMENT_PRESETS,
  type CadParams,
  type CadPartSpec,
  type NestedPartPlacement,
  type NestedPlate,
} from './types';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

interface Shelf {
  yMm: number;
  heightMm: number;
  cursorXMm: number;
}

/**
 * Deterministic 2D shelf-packing nester for laying all 25 Wood PLA parts onto build plates.
 */
export function nestPartsOnPlates(parts: CadPartSpec[], params: CadParams): NestedPlate[] {
  const platePreset = BUILD_PLATE_PRESETS[params.buildPlateId];
  const filament = FILAMENT_PRESETS[params.filamentId];
  const usableW = platePreset.widthMm - 2 * platePreset.marginMm;
  const usableD = platePreset.depthMm - 2 * platePreset.marginMm;
  const gap = 5.0;

  const effectiveFillFactor = params.sliceThicknessMm <= params.nozzleDiameterMm * 6 ? 0.92 : 0.72;

  const sorted = [...parts].sort((a, b) => {
    const aMax = Math.max(a.bounds2D.widthMm, a.bounds2D.heightMm);
    const bMax = Math.max(b.bounds2D.widthMm, b.bounds2D.heightMm);
    if (Math.abs(bMax - aMax) > 1) return bMax - aMax;
    return b.areaMm2 - a.areaMm2;
  });

  interface MutablePlate {
    shelves: Shelf[];
    placements: NestedPartPlacement[];
    usedAreaMm2: number;
    massGrams: number;
    volumeCm3: number;
  }

  const plates: MutablePlate[] = [];

  const createPlate = (): MutablePlate => {
    const plate: MutablePlate = {
      shelves: [],
      placements: [],
      usedAreaMm2: 0,
      massGrams: 0,
      volumeCm3: 0,
    };
    plates.push(plate);
    return plate;
  };

  for (const part of sorted) {
    const rawW = part.bounds2D.widthMm;
    const rawH = part.bounds2D.heightMm;
    const partMass = round2(part.volumeCm3 * filament.densityGcm3 * effectiveFillFactor);
    const isCurved3D = Boolean(part.bendSpec && Math.abs(part.bendSpec.bendMm) > 0.5);

    const orientations: { w: number; h: number; rotated: boolean }[] = [];
    if (rawW <= rawH) {
      if (rawH <= usableW && rawW <= usableD) {
        orientations.push({ w: rawH, h: rawW, rotated: true });
      }
      if (rawW <= usableW && rawH <= usableD) {
        orientations.push({ w: rawW, h: rawH, rotated: false });
      }
    } else {
      if (rawW <= usableW && rawH <= usableD) {
        orientations.push({ w: rawW, h: rawH, rotated: false });
      }
      if (rawH <= usableW && rawW <= usableD) {
        orientations.push({ w: rawH, h: rawW, rotated: true });
      }
    }

    if (orientations.length === 0) {
      orientations.push({ w: rawW, h: rawH, rotated: false });
    }

    let placed = false;

    for (let pIdx = 0; pIdx < plates.length && !placed; pIdx++) {
      const plate = plates[pIdx];
      for (const shelf of plate.shelves) {
        for (const orient of orientations) {
          const nextX = shelf.cursorXMm === 0 ? 0 : shelf.cursorXMm + gap;
          if (nextX + orient.w <= usableW && orient.h <= shelf.heightMm) {
            plate.placements.push({
              partId: part.id,
              partName: part.name,
              category: part.category,
              xMm: round2(platePreset.marginMm + nextX),
              yMm: round2(platePreset.marginMm + shelf.yMm),
              widthMm: round2(orient.w),
              heightMm: round2(orient.h),
              rotated90: orient.rotated,
              massGrams: partMass,
              isCurved3D,
            });
            shelf.cursorXMm = nextX + orient.w;
            plate.usedAreaMm2 += part.areaMm2;
            plate.massGrams += partMass;
            plate.volumeCm3 += part.volumeCm3;
            placed = true;
            break;
          }
        }
        if (placed) break;
      }

      if (!placed) {
        const currentTop = plate.shelves.reduce(
          (acc, s) => Math.max(acc, s.yMm + s.heightMm),
          0,
        );
        const startY = currentTop === 0 ? 0 : currentTop + gap;
        for (const orient of orientations) {
          if (startY + orient.h <= usableD && orient.w <= usableW) {
            plate.shelves.push({
              yMm: startY,
              heightMm: orient.h,
              cursorXMm: orient.w,
            });
            plate.placements.push({
              partId: part.id,
              partName: part.name,
              category: part.category,
              xMm: round2(platePreset.marginMm),
              yMm: round2(platePreset.marginMm + startY),
              widthMm: round2(orient.w),
              heightMm: round2(orient.h),
              rotated90: orient.rotated,
              massGrams: partMass,
              isCurved3D,
            });
            plate.usedAreaMm2 += part.areaMm2;
            plate.massGrams += partMass;
            plate.volumeCm3 += part.volumeCm3;
            placed = true;
            break;
          }
        }
      }
    }

    if (!placed) {
      const plate = createPlate();
      const orient = orientations[0];
      plate.shelves.push({
        yMm: 0,
        heightMm: orient.h,
        cursorXMm: orient.w,
      });
      plate.placements.push({
        partId: part.id,
        partName: part.name,
        category: part.category,
        xMm: round2(platePreset.marginMm),
        yMm: round2(platePreset.marginMm),
        widthMm: round2(orient.w),
        heightMm: round2(orient.h),
        rotated90: orient.rotated,
        massGrams: partMass,
        isCurved3D,
      });
      plate.usedAreaMm2 += part.areaMm2;
      plate.massGrams += partMass;
      plate.volumeCm3 += part.volumeCm3;
    }
  }

  const flowRateMm3PerSec =
    params.nozzleDiameterMm >= 0.8 ? 10.5 : params.nozzleDiameterMm >= 0.6 ? 7.5 : 4.8;
  const layerFactor = 0.24 / Math.max(0.12, params.layerHeightMm);

  return plates.map((p, idx) => {
    const usableArea = usableW * usableD;
    const utilizationPct = round2(Math.min(100, (p.usedAreaMm2 / Math.max(1, usableArea)) * 100));
    const extrudedVolumeMm3 = p.volumeCm3 * 1000 * effectiveFillFactor;
    const printSec = (extrudedVolumeMm3 / flowRateMm3PerSec) * layerFactor * 1.35 + 420;
    return {
      plateIndex: idx,
      plateWidthMm: platePreset.widthMm,
      plateDepthMm: platePreset.depthMm,
      placements: p.placements,
      utilizationPct,
      massGrams: round2(p.massGrams),
      estimatedPrintMinutes: Math.round(printSec / 60),
    };
  });
}

export function formatMinutes(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

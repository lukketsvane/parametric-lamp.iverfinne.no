import { strToU8, zipSync } from 'fflate';
import * as THREE from 'three';
import {
  extractMonotoneCurvedColumns,
  mapLocalPointToWorldMm,
} from './lampGeometry';
import type {
  AnalysisReport,
  CadParams,
  CadPartSpec,
  NestedPartPlacement,
  NestedPlate,
  Point2D,
} from './types';

interface Triangle3D {
  a: [number, number, number];
  b: [number, number, number];
  c: [number, number, number];
}

function quantize3(p: [number, number, number]): [number, number, number] {
  return [Math.fround(p[0]), Math.fround(p[1]), Math.fround(p[2])];
}

/**
 * Maps a local 2D point (u, v) + extrusion depth w in [0, t] into flat-pack print bed coordinates (Z-up for slicers).
 */
function localToFlatPack3D(
  part: CadPartSpec,
  placement: NestedPartPlacement,
  u: number,
  v: number,
  wZeroToT: number,
): [number, number, number] {
  const relU = u - part.bounds2D.minX;
  const relV = v - part.bounds2D.minY;
  // Preserve 3D crescent bend on curved hood arches even on plate STL if bendMm > 0
  let zBendExtra = 0;
  if (part.bendSpec && Math.abs(part.bendSpec.bendMm) > 0.05) {
    const nx = u / Math.max(1, part.bendSpec.refSpanMm);
    zBendExtra = Math.max(0, part.bendSpec.bendMm * nx * nx);
  }
  if (placement.rotated90) {
    const px = placement.xMm + relV;
    const py = placement.yMm + (part.bounds2D.widthMm - relU);
    return [px, py, wZeroToT + zBendExtra];
  }
  return [placement.xMm + relU, placement.yMm + relV, wZeroToT + zBendExtra];
}

/**
 * Triangulates a single CAD part (flat or curved-bend) into a 100% watertight, 2-manifold solid
 * (zero open edges, bit-identical float32 shared vertices, strictly outward-facing normals).
 */
function triangulatePart(
  part: CadPartSpec,
  transform: (u: number, v: number, w: number) => [number, number, number],
  wBottom: number,
  wTop: number,
): Triangle3D[] {
  const triangles: Triangle3D[] = [];
  const hasBend = Boolean(part.bendSpec && Math.abs(part.bendSpec.bendMm) > 0.05);

  // Curved hood arches (x-monotone, no holes): emit ONE watertight closed 6-surface prism from shared column vertices!
  if (hasBend && part.holes.length === 0) {
    const cols = extractMonotoneCurvedColumns(part.contour, 2.8);
    if (cols.length >= 2) {
      const fTop = cols.map((c) => quantize3(transform(c.u, c.yTop, wTop)));
      const fBot = cols.map((c) => quantize3(transform(c.u, c.yBot, wTop)));
      const bTop = cols.map((c) => quantize3(transform(c.u, c.yTop, wBottom)));
      const bBot = cols.map((c) => quantize3(transform(c.u, c.yBot, wBottom)));
      const last = cols.length - 1;

      for (let k = 0; k < last; k++) {
        // 1. Front curved face (+w outward)
        triangles.push({ a: fBot[k], b: fBot[k + 1], c: fTop[k + 1] });
        triangles.push({ a: fBot[k], b: fTop[k + 1], c: fTop[k] });

        // 2. Back curved face (-w outward)
        triangles.push({ a: bBot[k], b: bTop[k + 1], c: bBot[k + 1] });
        triangles.push({ a: bBot[k], b: bTop[k], c: bTop[k + 1] });

        // 3. Top dome perimeter wall (+v outward)
        triangles.push({ a: fTop[k], b: fTop[k + 1], c: bTop[k + 1] });
        triangles.push({ a: fTop[k], b: bTop[k + 1], c: bTop[k] });

        // 4. Bottom vault & SP-01 notch wall (-v outward)
        triangles.push({ a: bBot[k], b: bBot[k + 1], c: fBot[k + 1] });
        triangles.push({ a: bBot[k], b: fBot[k + 1], c: fBot[k] });
      }

      // 5. Left wing tip cap (-u outward)
      triangles.push({ a: bBot[0], b: fBot[0], c: fTop[0] });
      triangles.push({ a: bBot[0], b: fTop[0], c: bTop[0] });

      // 6. Right wing tip cap (+u outward)
      triangles.push({ a: fBot[last], b: bBot[last], c: bTop[last] });
      triangles.push({ a: fBot[last], b: bTop[last], c: fTop[last] });

      return triangles;
    }
  }

  // Planar parts (SP-01, RF-01..RF-12, UR/LR split rings): exact shared-vertex extruded 2-manifold solid
  const outerLoop = part.contour;
  const contourVecs = outerLoop.map((p) => new THREE.Vector2(p.x, p.y));
  const holeVecs = part.holes.map((h) => h.map((p) => new THREE.Vector2(p.x, p.y)));
  const faces = THREE.ShapeUtils.triangulateShape(contourVecs, holeVecs);
  const allPts: Point2D[] = [...outerLoop, ...part.holes.flat()];

  // Precompute bit-identical quantized top & bottom vertices for every contour & hole point
  const topVerts = allPts.map((p) => quantize3(transform(p.x, p.y, wTop)));
  const botVerts = allPts.map((p) => quantize3(transform(p.x, p.y, wBottom)));

  // Front cap (w = wTop, strictly CCW -> +w outward) and Back cap (w = wBottom, strictly CW -> -w outward).
  // Track directed half-edges on the top cap so side walls seal the EXACT triangulated boundary (zero T-junctions!).
  const topHalfEdges = new Map<string, [number, number]>();
  const toggleTopEdge = (u: number, v: number) => {
    const twinKey = `${v}->${u}`;
    if (topHalfEdges.has(twinKey)) {
      topHalfEdges.delete(twinKey);
    } else {
      topHalfEdges.set(`${u}->${v}`, [u, v]);
    }
  };

  for (const [i0, i1, i2] of faces) {
    const p0 = allPts[i0];
    const p1 = allPts[i1];
    const p2 = allPts[i2];
    if (!p0 || !p1 || !p2) continue;
    const cross2D = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
    if (Math.abs(cross2D) < 1e-8) continue;
    const aIdx = i0;
    const bIdx = cross2D > 0 ? i1 : i2;
    const cIdx = cross2D > 0 ? i2 : i1;

    triangles.push({ a: topVerts[aIdx], b: topVerts[bIdx], c: topVerts[cIdx] });
    triangles.push({ a: botVerts[aIdx], b: botVerts[cIdx], c: botVerts[bIdx] });
    toggleTopEdge(aIdx, bIdx);
    toggleTopEdge(bIdx, cIdx);
    toggleTopEdge(cIdx, aIdx);
  }

  // Emit side wall quads strictly along every unpaired boundary half-edge (outer + all holes)
  for (const [idx0, idx1] of topHalfEdges.values()) {
    const b0 = botVerts[idx0];
    const b1 = botVerts[idx1];
    const t0 = topVerts[idx0];
    const t1 = topVerts[idx1];
    triangles.push({ a: b0, b: b1, c: t1 });
    triangles.push({ a: b0, b: t1, c: t0 });
  }

  return triangles;
}

function serializeBinarySTL(triangles: Triangle3D[], headerLabel: string): ArrayBuffer {
  const triCount = triangles.length;
  const buffer = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const label = headerLabel.slice(0, 79);
  for (let i = 0; i < label.length; i++) {
    bytes[i] = label.charCodeAt(i);
  }
  view.setUint32(80, triCount, true);

  let offset = 84;
  for (const tri of triangles) {
    const ux = tri.b[0] - tri.a[0];
    const uy = tri.b[1] - tri.a[1];
    const uz = tri.b[2] - tri.a[2];
    const vx = tri.c[0] - tri.a[0];
    const vy = tri.c[1] - tri.a[1];
    const vz = tri.c[2] - tri.a[2];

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

    view.setFloat32(offset + 12, tri.a[0], true);
    view.setFloat32(offset + 16, tri.a[1], true);
    view.setFloat32(offset + 20, tri.a[2], true);

    view.setFloat32(offset + 24, tri.b[0], true);
    view.setFloat32(offset + 28, tri.b[1], true);
    view.setFloat32(offset + 32, tri.b[2], true);

    view.setFloat32(offset + 36, tri.c[0], true);
    view.setFloat32(offset + 40, tri.c[1], true);
    view.setFloat32(offset + 44, tri.c[2], true);

    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }

  return buffer;
}

/**
 * Generates a Binary STL for either the full assembled lamp (with curved hood bends & radial fins in mm)
 * or a single part oriented for bed printing.
 */
export function buildAssembledOrSingleSTL(
  parts: CadPartSpec[],
  flatOnBed = false,
): { buffer: ArrayBuffer; triangleCount: number } {
  const triangles: Triangle3D[] = [];
  for (const part of parts) {
    const halfT = part.thicknessMm * 0.5;
    if (flatOnBed) {
      const tris = triangulatePart(
        part,
        (u, v, w) => {
          let zBend = 0;
          if (part.bendSpec && Math.abs(part.bendSpec.bendMm) > 0.05) {
            const nx = u / Math.max(1, part.bendSpec.refSpanMm);
            zBend = Math.max(0, part.bendSpec.bendMm * nx * nx);
          }
          return [u - part.bounds2D.minX, v - part.bounds2D.minY, w + zBend];
        },
        0,
        part.thicknessMm,
      );
      triangles.push(...tris);
    } else {
      const tris = triangulatePart(
        part,
        (u, v, w) => {
          const [x, y, z] = mapLocalPointToWorldMm(u, v, w, part);
          // Convert Three.js Y-up to standard CAD/Slicer Z-up (X, -Z, Y)
          return [x, -z, y];
        },
        -halfT,
        halfT,
      );
      triangles.push(...tris);
    }
  }
  return {
    buffer: serializeBinarySTL(triangles, 'Cowl Waffle Lamp CAD - Units: mm'),
    triangleCount: triangles.length,
  };
}

/**
 * Generates a Binary STL for one nested build plate ready to drop into Bambu Studio / PrusaSlicer.
 */
export function buildNestedPlateSTL(
  plate: NestedPlate,
  parts: CadPartSpec[],
): { buffer: ArrayBuffer; triangleCount: number } {
  const partById = new Map(parts.map((p) => [p.id, p]));
  const triangles: Triangle3D[] = [];
  for (const placement of plate.placements) {
    const part = partById.get(placement.partId);
    if (!part) continue;
    const tris = triangulatePart(
      part,
      (u, v, w) => localToFlatPack3D(part, placement, u, v, w),
      0,
      part.thicknessMm,
    );
    triangles.push(...tris);
  }
  return {
    buffer: serializeBinarySTL(
      triangles,
      `Cowl Waffle Lamp Plate ${plate.plateIndex + 1} - Units: mm`,
    ),
    triangleCount: triangles.length,
  };
}

interface NamedMesh3D {
  name: string;
  triangles: Triangle3D[];
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function fmtMm(v: number): string {
  const n = Math.abs(v) < 1e-6 ? 0 : v;
  return Number(n.toFixed(4)).toString();
}

/**
 * Packages one or more named watertight 3D solids into a standard 3MF Core Spec 1.2.3 OPC ZIP archive.
 * Every CAD part is stored as its own named indexed <object> with unit="millimeter" so Bambu Studio /
 * OrcaSlicer / PrusaSlicer import every part already separated, named, and manifold (zero Repair or Split needed).
 */
function serialize3MFArchive(
  meshes: NamedMesh3D[],
  title: string,
  globalShift: [number, number, number] = [0, 0, 0],
): { buffer: ArrayBuffer; objectCount: number; triangleCount: number } {
  const resourceChunks: string[] = [];
  const buildChunks: string[] = [];
  let totalTriangles = 0;

  meshes.forEach((mesh, idx) => {
    const objectId = idx + 1;
    const vertIndexByKey = new Map<string, number>();
    const rawVerts: Array<[number, number, number]> = [];
    const faces: Array<[number, number, number]> = [];

    const getVertIdx = (p: [number, number, number]): number => {
      const x = p[0] === 0 ? 0 : p[0];
      const y = p[1] === 0 ? 0 : p[1];
      const z = p[2] === 0 ? 0 : p[2];
      const key = `${x}|${y}|${z}`;
      const existing = vertIndexByKey.get(key);
      if (existing !== undefined) return existing;
      const id = rawVerts.length;
      rawVerts.push([x, y, z]);
      vertIndexByKey.set(key, id);
      return id;
    };

    for (const tri of mesh.triangles) {
      const a = getVertIdx(tri.a);
      const b = getVertIdx(tri.b);
      const c = getVertIdx(tri.c);
      if (a === b || b === c || c === a) continue;
      faces.push([a, b, c]);
    }
    if (faces.length === 0) return;

    // Localize vertices around object XY center & Z base so Bambu Studio pivots each part cleanly around its center
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    for (const [x, y, z] of rawVerts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
    }
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;

    const vertLines = rawVerts.map(
      ([x, y, z]) =>
        `          <vertex x="${fmtMm(x - cx)}" y="${fmtMm(y - cy)}" z="${fmtMm(z - minZ)}" />`,
    );
    const triLines = faces.map(
      ([a, b, c]) => `          <triangle v1="${a}" v2="${b}" v3="${c}" />`,
    );

    resourceChunks.push(
      `    <object id="${objectId}" name="${escapeXml(mesh.name)}" type="model">
      <mesh>
        <vertices>
${vertLines.join('\n')}
        </vertices>
        <triangles>
${triLines.join('\n')}
        </triangles>
      </mesh>
    </object>`,
    );

    const tx = fmtMm(cx + globalShift[0]);
    const ty = fmtMm(cy + globalShift[1]);
    const tz = fmtMm(minZ + globalShift[2]);
    buildChunks.push(
      `    <item objectid="${objectId}" transform="1 0 0 0 1 0 0 0 1 ${tx} ${ty} ${tz}" />`,
    );
    totalTriangles += faces.length;
  });

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml" />
</Types>
`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" />
</Relationships>
`;

  const modelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <metadata name="Title">${escapeXml(title)}</metadata>
  <metadata name="Application">Cowl Waffle Lamp Parametric CAD</metadata>
  <resources>
${resourceChunks.join('\n')}
  </resources>
  <build>
${buildChunks.join('\n')}
  </build>
</model>
`;

  const zipped = zipSync(
    {
      '[Content_Types].xml': strToU8(contentTypesXml),
      '_rels/.rels': strToU8(relsXml),
      '3D/3dmodel.model': strToU8(modelXml),
    },
    { level: 6 },
  );

  const exactBuffer = zipped.buffer.slice(
    zipped.byteOffset,
    zipped.byteOffset + zipped.byteLength,
  ) as ArrayBuffer;

  return {
    buffer: exactBuffer,
    objectCount: buildChunks.length,
    triangleCount: totalTriangles,
  };
}

/**
 * Generates a multi-object 3MF file containing every part as an independent named watertight solid
 * (either in assembled 3D coordinates centered on a 256 mm Bambu plate, or flat on Z = 0).
 */
export function buildAssembledOrSingle3MF(
  parts: CadPartSpec[],
  flatOnBed = false,
): { buffer: ArrayBuffer; objectCount: number; triangleCount: number } {
  const meshes: NamedMesh3D[] = [];
  let minZGlobal = Infinity;

  for (const part of parts) {
    const halfT = part.thicknessMm * 0.5;
    const tris = flatOnBed
      ? triangulatePart(
          part,
          (u, v, w) => {
            let zBend = 0;
            if (part.bendSpec && Math.abs(part.bendSpec.bendMm) > 0.05) {
              const nx = u / Math.max(1, part.bendSpec.refSpanMm);
              zBend = Math.max(0, part.bendSpec.bendMm * nx * nx);
            }
            return [u - part.bounds2D.minX, v - part.bounds2D.minY, w + zBend];
          },
          0,
          part.thicknessMm,
        )
      : triangulatePart(
          part,
          (u, v, w) => {
            const [x, y, z] = mapLocalPointToWorldMm(u, v, w, part);
            return [x, -z, y];
          },
          -halfT,
          halfT,
        );

    for (const tri of tris) {
      if (tri.a[2] < minZGlobal) minZGlobal = tri.a[2];
      if (tri.b[2] < minZGlobal) minZGlobal = tri.b[2];
      if (tri.c[2] < minZGlobal) minZGlobal = tri.c[2];
    }

    meshes.push({
      name: `${part.id} - ${part.name}`,
      triangles: tris,
    });
  }

  const zShift = Number.isFinite(minZGlobal) ? -minZGlobal : 0;
  let globalShift: [number, number, number] = [128, 128, zShift];
  if (flatOnBed && parts.length === 1) {
    globalShift = [
      128 - parts[0].bounds2D.widthMm * 0.5,
      128 - parts[0].bounds2D.heightMm * 0.5,
      zShift,
    ];
  }

  return serialize3MFArchive(
    meshes,
    parts.length === 1
      ? `Cowl Waffle Lamp ${parts[0].id}`
      : 'Cowl Waffle Lamp — 25-Part Assembly',
    globalShift,
  );
}

/**
 * Generates a ready-to-slice multi-object 3MF for one nested build plate.
 * Every part on the plate imports as its own named watertight object already laid flat on Z = 0 inside bed bounds.
 */
export function buildNestedPlate3MF(
  plate: NestedPlate,
  parts: CadPartSpec[],
): { buffer: ArrayBuffer; objectCount: number; triangleCount: number } {
  const partById = new Map(parts.map((p) => [p.id, p]));
  const meshes: NamedMesh3D[] = [];

  for (const placement of plate.placements) {
    const part = partById.get(placement.partId);
    if (!part) continue;
    const tris = triangulatePart(
      part,
      (u, v, w) => localToFlatPack3D(part, placement, u, v, w),
      0,
      part.thicknessMm,
    );
    meshes.push({
      name: `${part.id} - ${part.name}`,
      triangles: tris,
    });
  }

  return serialize3MFArchive(
    meshes,
    `Cowl Waffle Lamp — Plate ${plate.plateIndex + 1} (${plate.plateWidthMm}x${plate.plateDepthMm}mm)`,
    [0, 0, 0],
  );
}

function loopToSvgPath(
  pts: Point2D[],
  part: CadPartSpec,
  placement: NestedPartPlacement,
  plateDepthMm: number,
): string {
  if (pts.length === 0) return '';
  return (
    pts
      .map((p, idx) => {
        const [x, y] = localToFlatPack3D(part, placement, p.x, p.y, 0);
        const svgY = (plateDepthMm - y).toFixed(2);
        return `${idx === 0 ? 'M' : 'L'}${x.toFixed(2)},${svgY}`;
      })
      .join(' ') + ' Z'
  );
}

/**
 * Generates a 1:1 millimeter-scaled SVG blueprint for a nested build plate.
 */
export function buildNestingSVG(
  plate: NestedPlate,
  parts: CadPartSpec[],
  params: CadParams,
): string {
  const partById = new Map(parts.map((p) => [p.id, p]));
  const W = plate.plateWidthMm;
  const H = plate.plateDepthMm;

  const paths: string[] = [];
  const labels: string[] = [];

  for (const pl of plate.placements) {
    const part = partById.get(pl.partId);
    if (!part) continue;
    const dOuter = loopToSvgPath(part.contour, part, pl, H);
    const dHoles = part.holes.map((h) => loopToSvgPath(h, part, pl, H)).join(' ');
    paths.push(
      `<path d="${dOuter} ${dHoles}" fill="#ECE9E0" fill-rule="evenodd" stroke="#18181B" stroke-width="0.35" />`,
    );
    const cx = pl.xMm + pl.widthMm * 0.5;
    const cy = H - (pl.yMm + pl.heightMm * 0.5);
    labels.push(
      `<text x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-family="monospace" font-size="4.2" fill="#1F4E3D">${part.id}</text>`,
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">
  <rect x="0" y="0" width="${W}" height="${H}" fill="#FFFFFF" stroke="#9CA3AF" stroke-width="0.6" />
  <g id="parts-plate-${plate.plateIndex + 1}">
    ${paths.join('\n    ')}
  </g>
  <g id="labels-plate-${plate.plateIndex + 1}">
    ${labels.join('\n    ')}
  </g>
  <text x="8" y="${H - 4}" font-family="monospace" font-size="3.6" fill="#52525B">
    Cowl Waffle Lamp | Plate ${plate.plateIndex + 1} (${W}x${H} mm) | t=${params.sliceThicknessMm.toFixed(1)}mm | slot=${(params.sliceThicknessMm + params.slotClearanceMm).toFixed(2)}mm | bend=${params.ribBendMm}mm
  </text>
</svg>`;
}

export function buildEngineeringSpecJSON(
  params: CadParams,
  parts: CadPartSpec[],
  analysis: AnalysisReport,
  plates: NestedPlate[],
): string {
  const spec = {
    model: 'Cowl Sculptural Waffle Lamp (Radial Cage + Curved Hood)',
    units: 'millimeters (mm)',
    parameters: params,
    structuralSummary: {
      overallStatus: analysis.overallStatus,
      fitClassification: analysis.fitClassification,
      bendingSafetyFactor: analysis.bendingSafetyFactor,
      stressConcentrationKt: analysis.stressConcentrationKt,
      perimeterWallCount: analysis.perimeterWallCount,
      minLigamentMm: analysis.minLigamentMm,
      thermalGapMm: analysis.thermalGapMm,
      estimatedMassGrams: analysis.estimatedMassGrams,
      filamentLengthMeters: analysis.filamentLengthMeters,
    },
    matingConstraints: analysis.constraints,
    buildPlates: plates.map((pl) => ({
      plateNumber: pl.plateIndex + 1,
      dimensionsMm: `${pl.plateWidthMm}x${pl.plateDepthMm}`,
      partIds: pl.placements.map((p) => p.partId),
      utilizationPct: pl.utilizationPct,
      massGrams: pl.massGrams,
      estimatedPrintMinutes: pl.estimatedPrintMinutes,
    })),
    billOfMaterials: parts.map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      thicknessMm: p.thicknessMm,
      curvedBendMm: p.bendSpec?.bendMm ?? 0,
      boundingBoxMm: `${p.bounds2D.widthMm.toFixed(1)} x ${p.bounds2D.heightMm.toFixed(1)}`,
      slotCount: p.slots.length,
      minLigamentMm: p.minLigamentMm,
      volumeCm3: p.volumeCm3,
      assemblyStep: p.assemblyStep,
    })),
  };
  return JSON.stringify(spec, null, 2);
}

export function triggerBrowserDownload(
  content: BlobPart,
  filename: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CAD_PARAMS, type CadParams } from './types';
import {
  computePolygonArea,
  generateLampParts,
  getHoodApexYAt,
  getLayoutMetrics,
  getSpineTopYAt,
  mapLocalPointToWorldMm,
} from './lampGeometry';
import { analyzeAssembly } from './analysis';
import { nestPartsOnPlates } from './nesting';
import { strFromU8, unzipSync } from 'fflate';
import {
  buildAssembledOrSingle3MF,
  buildAssembledOrSingleSTL,
  buildNestedPlate3MF,
  buildNestedPlateSTL,
  buildNestingSVG,
} from './exporters';

test('curved hood arches cross central spine SP-01 at exact 90-degree orthogonality with matching apex height', () => {
  const params = DEFAULT_CAD_PARAMS;
  const layout = getLayoutMetrics(params);
  const parts = generateLampParts(params);
  const hoodArches = parts.filter((p) => p.category === 'hood-arch');
  assert.equal(hoodArches.length, 8, 'Expected 8 curved transverse hood arches');

  for (let i = 0; i < hoodArches.length; i++) {
    const arch = hoodArches[i];
    const z0 = layout.hoodArchZs[i];
    const ySpine = getSpineTopYAt(z0, params);
    const yHood = getHoodApexYAt(z0, params);
    assert.ok(ySpine !== null && yHood !== null);
    assert.ok(Math.abs(ySpine - yHood) < 0.05, `${arch.id} apex disagrees with SP-01`);

    // At u = 0 (mating plane with SP-01), dz/du must equal 0 so thickness offset lies purely along Z
    const pFront = mapLocalPointToWorldMm(0, layout.yUpper + 40, arch.thicknessMm * 0.5, arch);
    const pBack = mapLocalPointToWorldMm(0, layout.yUpper + 40, -arch.thicknessMm * 0.5, arch);
    assert.ok(Math.abs(pFront[0] - pBack[0]) < 0.001, `${arch.id} must be strictly orthogonal at X = 0`);
    assert.ok(
      Math.abs(pFront[2] - pBack[2] - arch.thicknessMm) < 0.01,
      `${arch.id} wall thickness must stay exact at X = 0`,
    );

    // At outer cheeks (u = ±R), plan-view crescent bend must sweep forward (+Z) when ribBendMm > 0
    const pCenter = mapLocalPointToWorldMm(0, layout.yUpper + 40, 0, arch);
    const pOuter = mapLocalPointToWorldMm(params.baseRadiusMm, layout.yUpper + 40, 0, arch);
    assert.ok(
      pOuter[2] > pCenter[2] + 5.0,
      `${arch.id} should curve forward by bendSpec at outer wings`,
    );
  }

  // Verify adjacent curved arches never collide/cross at any u even at maximum Rib Bend (24 mm)
  const maxBendParts = generateLampParts({ ...params, ribBendMm: 24 }).filter(
    (p) => p.category === 'hood-arch',
  );
  for (let i = 0; i < maxBendParts.length - 1; i++) {
    const a = maxBendParts[i];
    const b = maxBendParts[i + 1];
    for (const u of [-75, -45, 0, 45, 75]) {
      const zA = mapLocalPointToWorldMm(u, layout.yUpper + 35, a.thicknessMm * 0.5, a)[2];
      const zB = mapLocalPointToWorldMm(u, layout.yUpper + 35, -b.thicknessMm * 0.5, b)[2];
      assert.ok(
        zB - zA > 3.0,
        `Adjacent curved arches ${a.id} and ${b.id} must maintain clear air gap at u=${u} (gap=${(zB - zA).toFixed(2)} mm)`,
      );
    }
  }
});

test('generates all 25 interlocking Wood PLA parts with valid closed CCW contours and slots', () => {
  const parts = generateLampParts(DEFAULT_CAD_PARAMS);
  assert.equal(parts.length, 25, 'Expected 1 SP + 12 RF + 8 HA + 2 UR + 2 LR = 25 parts');

  const ids = new Set(parts.map((p) => p.id));
  assert.equal(ids.size, 25, 'Every part ID must be unique');
  assert.ok(ids.has('SP-01'), 'Central spine arch SP-01 must exist');
  assert.ok(ids.has('RF-02'), 'Cord strain-relief radial fin RF-02 must exist');
  assert.ok(ids.has('UR-F') && ids.has('UR-B'), 'Split upper socket ring halves must exist');
  assert.ok(ids.has('LR-F') && ids.has('LR-B'), 'Split lower base ring halves must exist');

  for (const part of parts) {
    assert.ok(part.contour.length >= 12, `${part.id} contour too sparse`);
    assert.ok(computePolygonArea(part.contour) > 0, `${part.id} contour must be CCW`);
    assert.ok(part.areaMm2 > 100, `${part.id} net area unexpectedly small`);
    assert.ok(part.slots.length >= 1, `${part.id} must have at least one mating slot`);
    assert.ok(part.minLigamentMm >= 9.5, `${part.id} ligament too thin: ${part.minLigamentMm}`);
  }

  const rf02 = parts.find((p) => p.id === 'RF-02')!;
  assert.equal(rf02.holes.length, 1, 'RF-02 should contain the Ø7.2 mm cord pass-through hole');

  const urF = parts.find((p) => p.id === 'UR-F')!;
  assert.equal(urF.holes.length, 3, 'UR-F should contain 3 thermal ventilation cutouts');
});

test('default Wood PLA parameters pass all structural and mechanical clearance checks', () => {
  const parts = generateLampParts(DEFAULT_CAD_PARAMS);
  const report = analyzeAssembly(DEFAULT_CAD_PARAMS, parts);

  assert.equal(report.overallStatus, 'pass', 'Default 4.0mm Wood PLA spec should pass all checks');
  assert.ok(report.bendingSafetyFactor >= 2.2, `Expected SF >= 2.2, got ${report.bendingSafetyFactor}`);
  assert.ok(report.perimeterWallCount >= 6, `Expected >= 6 solid wall shells, got ${report.perimeterWallCount}`);
  assert.equal(report.constraints.length, 5, 'Must report all 5 mating constraint groups');
});

test('thin brittle Wood PLA slices or tight press-fit clearance trigger failure warnings', () => {
  const brittleParams: CadParams = {
    ...DEFAULT_CAD_PARAMS,
    sliceThicknessMm: 2.2,
    slotClearanceMm: 0.06,
    rootFilletMm: 0.0,
  };
  const parts = generateLampParts(brittleParams);
  const report = analyzeAssembly(brittleParams, parts);

  assert.equal(report.overallStatus, 'fail', 'Brittle 2.2mm + 0.06mm press-fit must fail Wood PLA audit');
  assert.equal(report.checks.find((c) => c.id === 'slice-thickness')?.status, 'fail');
  assert.equal(report.checks.find((c) => c.id === 'slot-clearance')?.status, 'fail');
  assert.equal(report.checks.find((c) => c.id === 'notch-fillet')?.status, 'fail');
  assert.ok(report.stressConcentrationKt >= 2.4, 'Zero-fillet notch must show elevated Kt');
});

test('build-plate nesting packs all 25 parts inside plate bounds with zero overlap', () => {
  const parts = generateLampParts(DEFAULT_CAD_PARAMS);
  const plates = nestPartsOnPlates(parts, DEFAULT_CAD_PARAMS);

  const totalPlaced = plates.reduce((acc, pl) => acc + pl.placements.length, 0);
  assert.equal(totalPlaced, 25, 'All 25 parts must be nested across plates');

  for (const plate of plates) {
    assert.ok(plate.utilizationPct > 0 && plate.utilizationPct <= 100);
    assert.ok(plate.estimatedPrintMinutes >= 20);

    for (let i = 0; i < plate.placements.length; i++) {
      const a = plate.placements[i];
      assert.ok(a.xMm >= 0 && a.yMm >= 0);
      assert.ok(a.xMm + a.widthMm <= plate.plateWidthMm + 0.1, `${a.partId} overflows plate width`);
      assert.ok(a.yMm + a.heightMm <= plate.plateDepthMm + 0.1, `${a.partId} overflows plate depth`);

      for (let j = i + 1; j < plate.placements.length; j++) {
        const b = plate.placements[j];
        const overlapX = a.xMm < b.xMm + b.widthMm - 0.1 && a.xMm + a.widthMm > b.xMm + 0.1;
        const overlapY = a.yMm < b.yMm + b.heightMm - 0.1 && a.yMm + a.heightMm > b.yMm + 0.1;
        assert.ok(
          !(overlapX && overlapY),
          `Nested parts ${a.partId} and ${b.partId} overlap on plate ${plate.plateIndex}`,
        );
      }
    }
  }
});

test('binary STL and 1:1 mm SVG exporters produce valid manufacturing payloads', () => {
  const parts = generateLampParts(DEFAULT_CAD_PARAMS);
  const plates = nestPartsOnPlates(parts, DEFAULT_CAD_PARAMS);

  const assembledStl = buildAssembledOrSingleSTL(parts, false);
  assert.ok(assembledStl.triangleCount > 3000, 'Assembled STL should contain rich curved-rib manifold mesh');
  assert.equal(
    assembledStl.buffer.byteLength,
    84 + assembledStl.triangleCount * 50,
    'Binary STL byte length must equal 84 + 50 * triangleCount',
  );

  const plateStl = buildNestedPlateSTL(plates[0], parts);
  assert.ok(plateStl.triangleCount > 500);
  assert.equal(plateStl.buffer.byteLength, 84 + plateStl.triangleCount * 50);

  const svg = buildNestingSVG(plates[0], parts, DEFAULT_CAD_PARAMS);
  assert.ok(svg.includes('<svg') && svg.includes('mm"'), 'SVG must declare millimeter dimensions');
  assert.ok(svg.includes('fill-rule="evenodd"'));
});

test('back-half split circular rings UR-B and LR-B have clean non-crossing monotonic bore arcs', () => {
  const parts = generateLampParts(DEFAULT_CAD_PARAMS);
  for (const ringId of ['UR-B', 'LR-B']) {
    const ring = parts.find((p) => p.id === ringId);
    assert.ok(ring, `Expected ${ringId} to exist`);
    const pts = ring.contour;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      assert.ok(
        dist <= 26,
        `${ringId} has an unexpected chord jump of ${dist.toFixed(1)} mm between (${a.x.toFixed(1)}, ${a.y.toFixed(1)}) and (${b.x.toFixed(1)}, ${b.y.toFixed(1)})`,
      );
    }
  }
});

test('curved hood arches align flush with SP-01 crest notches (zero lean offset at X=0) and rear/side radial fins stay below hood', () => {
  const params = DEFAULT_CAD_PARAMS;
  const layout = getLayoutMetrics(params);
  const parts = generateLampParts(params);
  const spine = parts.find((p) => p.id === 'SP-01')!;
  const hoodArches = parts.filter((p) => p.category === 'hood-arch');

  for (const arch of hoodArches) {
    const spSlot = spine.slots.find((s) => s.matingPartId === arch.id);
    assert.ok(spSlot, `SP-01 must contain a mating crest slot for ${arch.id}`);
    // At u = 0, arch's world Z at crest MUST match SP-01's slot center2D.x within 0.05 mm (no gap/offset!)
    const crestWorld = mapLocalPointToWorldMm(0, arch.bounds2D.maxY, 0, arch);
    assert.ok(
      Math.abs(crestWorld[2] - spSlot.center2D.x) < 0.05,
      `${arch.id} crest Z (${crestWorld[2].toFixed(2)}) must lock dead-center into SP-01 slot Z (${spSlot.center2D.x.toFixed(2)})`,
    );
  }

  // Side & rear radial fins (RF-03..RF-10) must terminate cleanly below the dome hood arches
  for (const id of ['RF-03', 'RF-04', 'RF-05', 'RF-06', 'RF-07', 'RF-08', 'RF-09', 'RF-10']) {
    const fin = parts.find((p) => p.id === id)!;
    assert.ok(
      fin.bounds2D.maxY <= layout.yUpper + 12,
      `${id} side/rear radial fin (${fin.bounds2D.maxY.toFixed(1)} mm) must stay cleanly below overarching hood arches`,
    );
  }
});

test('per-panel overrides customize individual hood arches and radial fins while automatically synchronizing mating slots', () => {
  const customParams: CadParams = {
    ...DEFAULT_CAD_PARAMS,
    partOverrides: {
      'HA-08': {
        bendDeltaMm: 8,
        leftFlareDeltaMm: 14,
        zShiftDeltaMm: -3,
        thicknessOverrideMm: 5.0,
      },
      'RF-03': {
        heightDeltaMm: 22,
        angleDeltaDeg: 4,
        thicknessOverrideMm: 4.8,
      },
    },
  };

  const baseParts = generateLampParts(DEFAULT_CAD_PARAMS);
  const customParts = generateLampParts(customParams);

  const baseHa8 = baseParts.find((p) => p.id === 'HA-08')!;
  const customHa8 = customParts.find((p) => p.id === 'HA-08')!;
  const customHa7 = customParts.find((p) => p.id === 'HA-07')!;
  const baseHa7 = baseParts.find((p) => p.id === 'HA-07')!;
  const customSpine = customParts.find((p) => p.id === 'SP-01')!;

  // HA-08 changed independently; HA-07 stayed untouched
  assert.equal(customHa8.thicknessMm, 5.0);
  assert.equal(customHa7.thicknessMm, baseHa7.thicknessMm);
  assert.ok(
    (customHa8.bendSpec?.bendMm ?? 0) === (baseHa8.bendSpec?.bendMm ?? 0) + 8,
    'HA-08 bend should increase by +8 mm',
  );
  assert.ok(
    customHa8.bounds2D.minX < baseHa8.bounds2D.minX - 12,
    'HA-08 left cheek wing should flare outward by +14 mm',
  );
  assert.ok(
    Math.abs(customHa8.planeOffsetMm - (baseHa8.planeOffsetMm - 3)) < 0.05,
    'HA-08 Z plane should shift by -3 mm',
  );

  // SP-01 mating slot for HA-08 automatically synchronized both Z position and slot width!
  const spSlotHa8 = customSpine.slots.find((s) => s.matingPartId === 'HA-08')!;
  assert.ok(
    Math.abs(spSlotHa8.center2D.x - customHa8.planeOffsetMm) < 0.05,
    'SP-01 mating slot Z must auto-track HA-08 zShiftDeltaMm',
  );
  assert.ok(
    Math.abs(spSlotHa8.widthMm - (5.0 + customParams.slotClearanceMm)) < 0.01,
    'SP-01 mating slot width must auto-track HA-08 custom thickness',
  );

  // RF-03 changed independently AND UR-F / LR-F radial slots auto-tracked its thickness & angle!
  const baseRf3 = baseParts.find((p) => p.id === 'RF-03')!;
  const customRf3 = customParts.find((p) => p.id === 'RF-03')!;
  const customUrF = customParts.find((p) => p.id === 'UR-F')!;
  const urSlotRf3 = customUrF.slots.find((s) => s.matingPartId === 'RF-03')!;

  assert.ok(customRf3.bounds2D.maxY > baseRf3.bounds2D.maxY + 18, 'RF-03 tip height should increase');
  assert.ok(
    Math.abs((customRf3.angleRad ?? 0) - ((baseRf3.angleRad ?? 0) + (4 * Math.PI) / 180)) < 0.001,
    'RF-03 angle should shift by +4 deg',
  );
  assert.ok(
    Math.abs(urSlotRf3.widthMm - (4.8 + customParams.slotClearanceMm)) < 0.01,
    'UR-F radial slot width must auto-track RF-03 custom thickness',
  );
});

interface StlTopologyAudit {
  triangleCount: number;
  degenerateTriangles: number;
  openEdges: number;
  nonManifoldEdges: number;
  componentCount: number;
  componentVolumesMm3: number[];
}

/**
 * Parses a raw Binary STL buffer identically to Bambu Studio / PrusaSlicer,
 * building a float32 vertex-welded half-edge graph and connected components ("Split to Objects").
 */
function auditBinaryStlTopology(buffer: ArrayBuffer): StlTopologyAudit {
  const view = new DataView(buffer);
  const triCount = view.getUint32(80, true);
  assert.equal(buffer.byteLength, 84 + triCount * 50, 'STL byte length mismatch');

  const vertIdByKey = new Map<string, number>();
  const verts: Array<[number, number, number]> = [];
  const getVertId = (x: number, y: number, z: number): number => {
    // Normalize -0 to +0 to match IEEE-754 vertex welding
    const nx = x === 0 ? 0 : x;
    const ny = y === 0 ? 0 : y;
    const nz = z === 0 ? 0 : z;
    const key = `${nx}|${ny}|${nz}`;
    const existing = vertIdByKey.get(key);
    if (existing !== undefined) return existing;
    const id = verts.length;
    verts.push([nx, ny, nz]);
    vertIdByKey.set(key, id);
    return id;
  };

  const triVerts: Array<[number, number, number]> = [];
  const directedEdgeCounts = new Map<string, number>();
  let degenerateTriangles = 0;

  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    const ax = view.getFloat32(offset + 12, true);
    const ay = view.getFloat32(offset + 16, true);
    const az = view.getFloat32(offset + 20, true);
    const bx = view.getFloat32(offset + 24, true);
    const by = view.getFloat32(offset + 28, true);
    const bz = view.getFloat32(offset + 32, true);
    const cx = view.getFloat32(offset + 36, true);
    const cy = view.getFloat32(offset + 40, true);
    const cz = view.getFloat32(offset + 44, true);
    offset += 50;

    const a = getVertId(ax, ay, az);
    const b = getVertId(bx, by, bz);
    const c = getVertId(cx, cy, cz);
    if (a === b || b === c || c === a) {
      degenerateTriangles++;
      continue;
    }
    triVerts.push([a, b, c]);

    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const eKey = `${u}->${v}`;
      directedEdgeCounts.set(eKey, (directedEdgeCounts.get(eKey) ?? 0) + 1);
    }
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  for (const [eKey, count] of directedEdgeCounts) {
    if (count > 1) nonManifoldEdges++;
    const [uStr, vStr] = eKey.split('->');
    const twinKey = `${vStr}->${uStr}`;
    const twinCount = directedEdgeCounts.get(twinKey) ?? 0;
    if (twinCount === 0) openEdges++;
    else if (twinCount > 1) nonManifoldEdges++;
  }

  // Union-Find over shared float32 vertices (exact Bambu Studio "Split to Objects" algorithm)
  const parent = new Int32Array(verts.length);
  for (let i = 0; i < verts.length; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (x: number, y: number): void => {
    const rx = find(x);
    const ry = find(y);
    if (rx !== ry) parent[rx] = ry;
  };

  for (const [a, b, c] of triVerts) {
    union(a, b);
    union(b, c);
  }

  const volumeByRoot = new Map<number, number>();
  for (const [aIdx, bIdx, cIdx] of triVerts) {
    const root = find(aIdx);
    const a = verts[aIdx];
    const b = verts[bIdx];
    const c = verts[cIdx];
    const signed6Vol =
      a[0] * (b[1] * c[2] - b[2] * c[1]) +
      a[1] * (b[2] * c[0] - b[0] * c[2]) +
      a[2] * (b[0] * c[1] - b[1] * c[0]);
    volumeByRoot.set(root, (volumeByRoot.get(root) ?? 0) + signed6Vol / 6);
  }

  return {
    triangleCount: triCount,
    degenerateTriangles,
    openEdges,
    nonManifoldEdges,
    componentCount: volumeByRoot.size,
    componentVolumesMm3: [...volumeByRoot.values()].sort((x, y) => x - y),
  };
}

test('all exported Binary STLs are 100% watertight 2-manifold and split into exact part counts in Bambu Studio', () => {
  const scenarios: Array<{ label: string; params: CadParams }> = [
    { label: 'default curved bend', params: DEFAULT_CAD_PARAMS },
    { label: 'zero bend (flat arches)', params: { ...DEFAULT_CAD_PARAMS, ribBendMm: 0 } },
    { label: 'max bend (24 mm)', params: { ...DEFAULT_CAD_PARAMS, ribBendMm: 24 } },
    {
      label: 'custom per-panel overrides',
      params: {
        ...DEFAULT_CAD_PARAMS,
        partOverrides: {
          'HA-08': { bendDeltaMm: 8, leftFlareDeltaMm: 14, zShiftDeltaMm: -3, thicknessOverrideMm: 5.0 },
          'HA-01': { bendDeltaMm: -6, rightFlareDeltaMm: 10 },
          'RF-03': { heightDeltaMm: 20, angleDeltaDeg: 4, thicknessOverrideMm: 4.8 },
        },
      },
    },
  ];

  for (const { label, params } of scenarios) {
    const parts = generateLampParts(params);

    // 1. Assembled 25-part STL must be 100% watertight and split into EXACTLY 25 solid parts
    const assembled = buildAssembledOrSingleSTL(parts, false);
    const audit = auditBinaryStlTopology(assembled.buffer);
    assert.equal(audit.degenerateTriangles, 0, `[${label}] assembled STL has degenerate triangles`);
    assert.equal(audit.openEdges, 0, `[${label}] assembled STL has ${audit.openEdges} open edges`);
    assert.equal(
      audit.nonManifoldEdges,
      0,
      `[${label}] assembled STL has ${audit.nonManifoldEdges} non-manifold edges`,
    );
    assert.equal(
      audit.componentCount,
      25,
      `[${label}] Bambu Split-to-Objects must yield exactly 25 solid parts, got ${audit.componentCount}`,
    );
    assert.ok(
      audit.componentVolumesMm3[0] > 500,
      `[${label}] smallest part signed volume (${audit.componentVolumesMm3[0]?.toFixed(1)} mm³) must be positive & solid`,
    );

    // 2. Single curved hood arch HA-08 flat-on-bed STL must be 1 single watertight solid
    const ha8 = parts.find((p) => p.id === 'HA-08')!;
    const singleAudit = auditBinaryStlTopology(buildAssembledOrSingleSTL([ha8], true).buffer);
    assert.equal(singleAudit.openEdges, 0, `[${label}] HA-08 STL has open edges`);
    assert.equal(singleAudit.nonManifoldEdges, 0, `[${label}] HA-08 STL has non-manifold edges`);
    assert.equal(singleAudit.componentCount, 1, `[${label}] HA-08 STL must be 1 single solid shell`);
    assert.ok(singleAudit.componentVolumesMm3[0] > 1000, `[${label}] HA-08 volume must be > 1000 mm³`);

    // 3. Every nested build-plate STL must be 100% watertight and split into exact plate part count
    const plates = nestPartsOnPlates(parts, params);
    for (const plate of plates) {
      const plateAudit = auditBinaryStlTopology(buildNestedPlateSTL(plate, parts).buffer);
      assert.equal(
        plateAudit.openEdges,
        0,
        `[${label}] Plate ${plate.plateIndex + 1} STL has ${plateAudit.openEdges} open edges`,
      );
      assert.equal(
        plateAudit.nonManifoldEdges,
        0,
        `[${label}] Plate ${plate.plateIndex + 1} STL has ${plateAudit.nonManifoldEdges} non-manifold edges`,
      );
      assert.equal(
        plateAudit.componentCount,
        plate.placements.length,
        `[${label}] Plate ${plate.plateIndex + 1} must split into ${plate.placements.length} solid parts, got ${plateAudit.componentCount}`,
      );
      assert.ok(
        plateAudit.componentVolumesMm3[0] > 500,
        `[${label}] Plate ${plate.plateIndex + 1} has inverted or micro-fragment component`,
      );
    }
  }
});

test('3MF archives are valid compressed OPC packages with pre-split named watertight objects for Bambu Studio', () => {
  const parts = generateLampParts(DEFAULT_CAD_PARAMS);
  const plates = nestPartsOnPlates(parts, DEFAULT_CAD_PARAMS);

  const audit3MF = (buffer: ArrayBuffer, expectedObjects: number, label: string) => {
    const files = unzipSync(new Uint8Array(buffer));
    assert.ok(files['[Content_Types].xml'], `[${label}] missing [Content_Types].xml`);
    assert.ok(files['_rels/.rels'], `[${label}] missing _rels/.rels`);
    assert.ok(files['3D/3dmodel.model'], `[${label}] missing 3D/3dmodel.model`);

    const modelXml = strFromU8(files['3D/3dmodel.model']);
    assert.ok(modelXml.includes('unit="millimeter"'), `[${label}] 3MF must declare millimeter units`);

    const objectMatches = [...modelXml.matchAll(/<object id="(\d+)" name="([^"]+)" type="model">([\s\S]*?)<\/object>/g)];
    assert.equal(
      objectMatches.length,
      expectedObjects,
      `[${label}] expected ${expectedObjects} named <object> solids, got ${objectMatches.length}`,
    );

    const itemMatches = [...modelXml.matchAll(/<item objectid="(\d+)" transform="([^"]+)" \/>/g)];
    assert.equal(itemMatches.length, expectedObjects, `[${label}] <build> item count mismatch`);

    for (const match of objectMatches) {
      const objName = match[2];
      const body = match[3];
      const verts: Array<[number, number, number]> = [];
      for (const vm of body.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)" \/>/g)) {
        verts.push([Number(vm[1]), Number(vm[2]), Number(vm[3])]);
      }
      const edges = new Map<string, number>();
      let signedVol = 0;
      let triCount = 0;
      for (const tm of body.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)" \/>/g)) {
        const a = Number(tm[1]);
        const b = Number(tm[2]);
        const c = Number(tm[3]);
        assert.ok(a < verts.length && b < verts.length && c < verts.length, `${objName} index out of bounds`);
        for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
          edges.set(`${u}->${v}`, (edges.get(`${u}->${v}`) ?? 0) + 1);
        }
        const pa = verts[a];
        const pb = verts[b];
        const pc = verts[c];
        signedVol +=
          (pa[0] * (pb[1] * pc[2] - pb[2] * pc[1]) +
            pa[1] * (pb[2] * pc[0] - pb[0] * pc[2]) +
            pa[2] * (pb[0] * pc[1] - pb[1] * pc[0])) /
          6;
        triCount++;
      }
      assert.ok(triCount >= 12, `[${label}] ${objName} has too few triangles`);
      for (const [key, count] of edges) {
        const [u, v] = key.split('->');
        assert.equal(count, 1, `[${label}] ${objName} has non-manifold edge ${key}`);
        assert.equal(edges.get(`${v}->${u}`), 1, `[${label}] ${objName} has open edge ${key}`);
      }
      assert.ok(signedVol > 500, `[${label}] ${objName} signed volume (${signedVol.toFixed(1)}) must be positive`);
    }
  };

  // 1. Full 25-part assembled 3MF
  const assembled3mf = buildAssembledOrSingle3MF(parts, false);
  assert.equal(assembled3mf.objectCount, 25);
  audit3MF(assembled3mf.buffer, 25, 'assembled 3MF');

  // 2. Every nested build plate 3MF
  for (const plate of plates) {
    const plate3mf = buildNestedPlate3MF(plate, parts);
    assert.equal(plate3mf.objectCount, plate.placements.length);
    audit3MF(plate3mf.buffer, plate.placements.length, `Plate ${plate.plateIndex + 1} 3MF`);
  }

  // 3. Single curved hood arch HA-08 3MF
  const ha8 = parts.find((p) => p.id === 'HA-08')!;
  const single3mf = buildAssembledOrSingle3MF([ha8], true);
  assert.equal(single3mf.objectCount, 1);
  audit3MF(single3mf.buffer, 1, 'HA-08 single 3MF');
});


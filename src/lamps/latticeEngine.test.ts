import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LATTICE_CAD_PARAMS,
  buildLattice3MFPackage,
  buildLatticeFlatPackDXF,
  buildLatticeSinglePartSTL,
  generateLatticeAssembly,
  kelvinToRgb,
  packLatticePrintBeds,
} from './latticeEngine';

test('generateLatticeAssembly builds 32 interlocking cobalt and frosted parts grounded at y=0', () => {
  const assembly = generateLatticeAssembly(DEFAULT_LATTICE_CAD_PARAMS);
  assert.equal(assembly.parts.length, 32);
  assert.equal(assembly.minWorldYMm, 0);

  const cobaltCount = assembly.parts.filter((p) => p.material === 'cobalt').length;
  const frostedCount = assembly.parts.filter((p) => p.material === 'frosted').length;
  assert.ok(cobaltCount > 0 && frostedCount > 0);
  assert.equal(cobaltCount + frostedCount, 32);

  const core = assembly.parts.find((p) => p.id === 'CORE-01');
  assert.ok(core, 'E14 core carrier CORE-01 must exist');
  assert.equal(core.holes.length, 1);

  assert.ok(assembly.overallDimensionsMm.width > 160 && assembly.overallDimensionsMm.width < 200);
  assert.ok(assembly.overallDimensionsMm.depth > 130 && assembly.overallDimensionsMm.depth < 175);
  assert.ok(assembly.overallDimensionsMm.height > 250 && assembly.overallDimensionsMm.height < 285);
});

test('packLatticePrintBeds packs all 32 parts cleanly onto 256x256 mm beds without overlaps', () => {
  const assembly = generateLatticeAssembly();
  const beds = packLatticePrintBeds(assembly.parts, 256, 6, 8);
  assert.ok(beds.length >= 2);

  const placedIds = new Set<string>();
  for (const bed of beds) {
    for (let i = 0; i < bed.placements.length; i++) {
      const a = bed.placements[i];
      placedIds.add(a.partId);
      assert.ok(a.placedMinX >= 0 && a.placedMaxX <= bed.bedSizeMm + 0.05);
      assert.ok(a.placedMinY >= 0 && a.placedMaxY <= bed.bedSizeMm + 0.05);
      for (let j = i + 1; j < bed.placements.length; j++) {
        const b = bed.placements[j];
        const overlapX = a.placedMinX < b.placedMaxX - 0.1 && a.placedMaxX > b.placedMinX + 0.1;
        const overlapY = a.placedMinY < b.placedMaxY - 0.1 && a.placedMaxY > b.placedMinY + 0.1;
        assert.equal(overlapX && overlapY, false, `Parts ${a.partId} and ${b.partId} overlapped`);
      }
    }
  }
  assert.equal(placedIds.size, assembly.parts.length);
});

test('Lattice exporters produce valid STL, 3MF ZIP, and R12 DXF payloads and valid Kelvin RGB', () => {
  const assembly = generateLatticeAssembly();
  const beds = packLatticePrintBeds(assembly.parts, 256, 6, 8);

  const stl = buildLatticeSinglePartSTL(assembly.parts[0]);
  assert.ok(stl.byteLength > 84);
  const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
  const triCount = view.getUint32(80, true);
  assert.equal(stl.byteLength, 84 + triCount * 50);

  const pkg3mf = buildLattice3MFPackage(assembly, beds);
  assert.equal(pkg3mf[0], 0x50); // 'P'
  assert.equal(pkg3mf[1], 0x4b); // 'K'
  assert.equal(pkg3mf[2], 0x03);
  assert.equal(pkg3mf[3], 0x04);

  const dxf = buildLatticeFlatPackDXF(assembly, beds);
  assert.ok(dxf.includes('ENTITIES') && dxf.includes('POLYLINE') && dxf.endsWith('EOF'));

  const warm = kelvinToRgb(2200);
  const cool = kelvinToRgb(4500);
  assert.ok(warm.r >= warm.b && cool.b > warm.b);
});

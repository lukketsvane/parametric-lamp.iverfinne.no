import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOM_PARTS,
  FINISH_PRESETS,
  KINEMATIC_PRESETS,
  computeForwardKinematics,
  computeFrictionTorqueSpec,
  computePhotometrics,
  computeStabilityAnalysis,
  createAutoAssembleConfig,
  createStoreZipArchive,
  evaluateAutoAssembleTimeline,
  generateBomCSV,
  generateEngineeringSpecJSON,
  generateFlatPatternDXF,
} from './elytraEngine';

test('Elytra K-01 reference pose passes UL 153 8-degree stability and torque safety factors', () => {
  const kin = computeForwardKinematics(KINEMATIC_PRESETS[0].joints);
  const stability = computeStabilityAnalysis(kin, BOM_PARTS);
  const torque = computeFrictionTorqueSpec(kin, BOM_PARTS);

  assert.equal(BOM_PARTS.length, 12);
  assert.equal(stability.passesUl153EightDeg, true);
  assert.ok(stability.criticalTipAngleDeg >= 8.0);
  assert.ok(torque.j1SafetyFactor >= 1.2);
  assert.ok(torque.j2SafetyFactor >= 1.2);
  assert.ok(kin.overallHeightMm > 250 && kin.overallHeightMm < 450);
});

test('Elytra K-01 collision clamp keeps head clearance above desk plane', () => {
  const extreme = computeForwardKinematics({
    j1BasePitchDeg: 10,
    j2HeadPitchDeg: -120,
    j3WingSpreadDeg: 0,
    asymmetricTrimDeg: 0,
  });

  assert.equal(extreme.collisionClamped, true);
  assert.ok(extreme.headClearanceMm >= 0);
});

test('Elytra K-01 auto-assemble timeline transitions smoothly from exploded to assembled', () => {
  const cfg = createAutoAssembleConfig(0);
  const start = evaluateAutoAssembleTimeline(0.3, cfg);
  const hold = evaluateAutoAssembleTimeline(0.85, cfg);
  const mid = evaluateAutoAssembleTimeline(2.4, cfg);
  const end = evaluateAutoAssembleTimeline(10, cfg);

  assert.equal(start.phase, 'expanding');
  assert.equal(hold.phase, 'holding');
  assert.equal(mid.phase, 'assembling');
  assert.equal(end.phase, 'idle');
  assert.equal(end.done, true);
  assert.equal(end.overallExplode, 0);
});

test('Elytra K-01 photometrics and CAD exporters produce valid payloads', () => {
  const kin = computeForwardKinematics(KINEMATIC_PRESETS[0].joints);
  const photo = computePhotometrics(kin, {
    powerOn: true,
    dimmerPercent: 90,
    cctKelvin: 2800,
    showLightCone: false,
  });
  assert.ok(photo.totalLumens > 700);
  assert.ok(photo.peakDeskLux > 300);

  const dxf = generateFlatPatternDXF();
  assert.ok(dxf.includes('SECTION') && dxf.includes('CUT_OUTER') && dxf.includes('EOF'));

  const csv = generateBomCSV(BOM_PARTS);
  assert.ok(csv.includes('ELY-101-A') && csv.includes('TOTAL'));

  const specJson = JSON.parse(
    generateEngineeringSpecJSON(
      kin.clampedJoints,
      { powerOn: true, dimmerPercent: 90, cctKelvin: 2800, showLightCone: false },
      FINISH_PRESETS[0]
    )
  );
  assert.equal(specJson.productCode, 'ELYTRA-K01-REV-C');

  const zip = createStoreZipArchive([
    { filename: 'test.txt', data: new TextEncoder().encode('hello') },
  ]);
  const sig = new DataView(zip).getUint32(0, true);
  assert.equal(sig, 0x04034b50);
});

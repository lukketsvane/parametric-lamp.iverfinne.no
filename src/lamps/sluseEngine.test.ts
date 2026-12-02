import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  SLUSE_E_FULL_CM,
  SLUSE_E_MOOD_CM,
  computeSluseEnvelopeMm,
  computeSlusePose,
  serializeSluseLampToStl,
} from './sluseEngine';

test('Sluse × Uttrekk timeline steps cleanly through Off, Mood, Column, Extend, and Task phases', () => {
  const off = computeSlusePose(0);
  assert.equal(off.phaseLabel, 'OFF');
  assert.equal(off.eCm, 0);
  assert.equal(off.mood, 0);
  assert.equal(off.task, 0);

  const mood = computeSlusePose(0.25);
  assert.equal(mood.phaseLabel, 'MOOD');
  assert.equal(mood.eCm, SLUSE_E_MOOD_CM);
  assert.equal(mood.thetaDeg, 0);
  assert.equal(mood.mood, 1);
  assert.equal(mood.task, 0);

  const col = computeSlusePose(0.55);
  assert.equal(col.phaseLabel, 'SLIDE');
  assert.equal(col.thetaDeg, 90);
  assert.equal(col.phiDeg, 0);

  const ext = computeSlusePose(0.78);
  assert.equal(ext.phaseLabel, 'SWING');
  assert.equal(ext.eCm, SLUSE_E_FULL_CM);
  assert.equal(ext.thetaDeg, 90);
  assert.equal(ext.phiDeg, 0);

  const task = computeSlusePose(1.0);
  assert.equal(task.phaseLabel, 'TASK');
  assert.equal(task.thetaDeg, 90);
  assert.equal(task.phiDeg, 90);
  assert.equal(task.mood, 0);
  assert.equal(task.task, 1);
});

test('Sluse × Uttrekk live envelope expands vertically when sleeve tilts upright', () => {
  const low = computeSluseEnvelopeMm(0.25);
  const high = computeSluseEnvelopeMm(1.0);

  assert.equal(low.depthMm, 90);
  assert.ok(low.widthMm >= 440 && low.widthMm <= 470);
  assert.ok(low.heightMm >= 90 && low.heightMm <= 120);

  assert.ok(high.heightMm >= 400 && high.heightMm <= 520);
  assert.ok(high.heightMm > low.heightMm * 3);
});

test('Sluse × Uttrekk STL serializer produces valid binary STL payload in mm', () => {
  const group = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(10, 5, 4));
  group.add(box);
  const buf = serializeSluseLampToStl(group);
  const view = new DataView(buf);
  const triCount = view.getUint32(80, true);
  assert.equal(triCount, 12);
  assert.equal(buf.byteLength, 84 + 12 * 50);
});

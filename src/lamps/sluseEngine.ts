import * as THREE from 'three';

// ============================================================================
// 1. SLUSE × UTTREKK KINETIC TIMELINE, PRESETS & ENVELOPE MATH
// ============================================================================

export const SLUSE_E_MOOD_CM = 5.0;
export const SLUSE_E_FULL_CM = 34.8;
export const SLUSE_PART_COUNT = 16;

export interface SlusePose {
  s: number;
  /** Drawer/carriage slide extension along sleeve axis (cm) */
  eCm: number;
  /** Sleeve tilt angle around rear knuckle hinge (degrees, 0..90) */
  thetaDeg: number;
  /** Swivel arm pitch relative to sleeve axis (degrees, 0..90) */
  phiDeg: number;
  /** Warm opal end-cap mood light factor (0..1) */
  mood: number;
  /** Downward desk task strip light factor (0..1) */
  task: number;
  /** Short monochrome status label */
  phaseLabel: 'OFF' | 'MOOD' | 'TILT' | 'SLIDE' | 'SWING' | 'TASK';
}

export interface SluseEnvelopeMm {
  widthMm: number;
  depthMm: number;
  heightMm: number;
}

export interface SlusePosePreset {
  id: string;
  label: string;
  s: number;
}

export interface SluseLacquerPreset {
  id: string;
  label: string;
  sleeveHex: number;
  plinthHex: number;
}

export const SLUSE_POSE_PRESETS: readonly SlusePosePreset[] = [
  { id: 'off', label: 'Off', s: 0.0 },
  { id: 'mood', label: 'Mood', s: 0.25 },
  { id: 'column', label: 'Column', s: 0.55 },
  { id: 'extend', label: 'Extend', s: 0.78 },
  { id: 'task', label: 'Task', s: 1.0 },
];

export const SLUSE_LACQUER_PRESETS: readonly SluseLacquerPreset[] = [
  { id: 'oxblood', label: 'Oxblood', sleeveHex: 0x5a1216, plinthHex: 0x4a0f13 },
  { id: 'obsidian', label: 'Obsidian', sleeveHex: 0x161618, plinthHex: 0x101012 },
  { id: 'forest', label: 'Forest', sleeveHex: 0x163226, plinthHex: 0x10251c },
  { id: 'cobalt', label: 'Cobalt', sleeveHex: 0x1a2e52, plinthHex: 0x13223e },
];

function smoothSeg(s: number, a: number, b: number): number {
  const t = Math.min(1, Math.max(0, (s - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function computeSlusePose(rawS: number): SlusePose {
  const s = Math.min(1, Math.max(0, rawS));
  const eCm =
    smoothSeg(s, 0, 0.2) * SLUSE_E_MOOD_CM +
    smoothSeg(s, 0.55, 0.78) * (SLUSE_E_FULL_CM - SLUSE_E_MOOD_CM);
  const thetaDeg = smoothSeg(s, 0.3, 0.55) * 90;
  const phiN = smoothSeg(s, 0.78, 1);
  const mood = Math.min(1, eCm / SLUSE_E_MOOD_CM) * (1 - phiN);
  const task = smoothSeg(s, 0.84, 1);

  let phaseLabel: SlusePose['phaseLabel'] = 'TASK';
  if (s < 0.015) phaseLabel = 'OFF';
  else if (s <= 0.3) phaseLabel = 'MOOD';
  else if (s < 0.55) phaseLabel = 'TILT';
  else if (s < 0.78) phaseLabel = 'SLIDE';
  else if (s < 0.995) phaseLabel = 'SWING';

  return {
    s,
    eCm,
    thetaDeg,
    phiDeg: phiN * 90,
    mood,
    task,
    phaseLabel,
  };
}

/**
 * Computes exact live overall bounding envelope (W × D × H in mm) for any timeline value `s`.
 * Units in Sluse geometry: 1 scene unit = 1 cm = 10 mm.
 */
export function computeSluseEnvelopeMm(rawS: number): SluseEnvelopeMm {
  const pose = computeSlusePose(rawS);
  const th = (pose.thetaDeg * Math.PI) / 180;
  const armWorld = ((pose.thetaDeg - pose.phiDeg) * Math.PI) / 180;

  // Plinth spans x in [0, 37] cm, y in [0, 0.8] cm
  let minX = 0;
  let maxX = 37;
  let minY = 0;
  let maxY = 0.8;

  const includePt = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  // Sleeve local box corners: x in [-0.8, 40], y in [0, 9] around hinge at (0, 0.8)
  const cosT = Math.cos(th);
  const sinT = Math.sin(th);
  const sleevePts: [number, number][] = [
    [-0.8, 0],
    [40, 0],
    [40, 9],
    [-0.8, 9],
  ];
  for (const [lx, ly] of sleevePts) {
    includePt(lx * cosT - ly * sinT, 0.8 + lx * sinT + ly * cosT);
  }

  // Swivel pivot in world coords: local (5.5 + e, 2) in sleeve frame
  const swX = (5.5 + pose.eCm) * cosT - 2 * sinT;
  const swY = 0.8 + (5.5 + pose.eCm) * sinT + 2 * cosT;

  // Swivel arm local box: x in [0, 34.2], y in [0, 5] rotated by armWorld
  const cosA = Math.cos(armWorld);
  const sinA = Math.sin(armWorld);
  const armPts: [number, number][] = [
    [0, 0],
    [34.2, 0],
    [34.2, 5],
    [0, 5],
  ];
  for (const [lx, ly] of armPts) {
    includePt(swX + lx * cosA - ly * sinA, swY + lx * sinA + ly * cosA);
  }

  return {
    widthMm: Math.round((maxX - minX) * 10),
    depthMm: 90,
    heightMm: Math.round((maxY - minY) * 10),
  };
}

// ============================================================================
// 2. BINARY 1:1 MM Z-UP STL EXPORTER (1 SCENE UNIT = 1 CM = 10 MM)
// ============================================================================

const CM_TO_MM = 10;

export function serializeSluseLampToStl(root: THREE.Object3D): ArrayBuffer {
  root.updateWorldMatrix(true, true);

  const tris: number[] = [];
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const pushTri = (p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3) => {
    const ax = p0.x * CM_TO_MM;
    const ay = -p0.z * CM_TO_MM;
    const az = p0.y * CM_TO_MM;
    const bx = p1.x * CM_TO_MM;
    const by = -p1.z * CM_TO_MM;
    const bz = p1.y * CM_TO_MM;
    const cx = p2.x * CM_TO_MM;
    const cy = -p2.z * CM_TO_MM;
    const cz = p2.y * CM_TO_MM;

    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-10) return;

    minX = Math.min(minX, ax, bx, cx);
    maxX = Math.max(maxX, ax, bx, cx);
    minY = Math.min(minY, ay, by, cy);
    maxY = Math.max(maxY, ay, by, cy);
    minZ = Math.min(minZ, az, bz, cz);

    tris.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    if (!mesh.visible || mesh.userData.skipExport) return;
    const posAttr = mesh.geometry.getAttribute('position');
    if (!posAttr) return;

    const indexAttr = mesh.geometry.getIndex();
    if (indexAttr) {
      for (let i = 0; i < indexAttr.count; i += 3) {
        vA.fromBufferAttribute(posAttr, indexAttr.getX(i)).applyMatrix4(mesh.matrixWorld);
        vB.fromBufferAttribute(posAttr, indexAttr.getX(i + 1)).applyMatrix4(mesh.matrixWorld);
        vC.fromBufferAttribute(posAttr, indexAttr.getX(i + 2)).applyMatrix4(mesh.matrixWorld);
        pushTri(vA, vB, vC);
      }
    } else {
      for (let i = 0; i < posAttr.count; i += 3) {
        vA.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
        vB.fromBufferAttribute(posAttr, i + 1).applyMatrix4(mesh.matrixWorld);
        vC.fromBufferAttribute(posAttr, i + 2).applyMatrix4(mesh.matrixWorld);
        pushTri(vA, vB, vC);
      }
    }
  });

  const triCount = tris.length / 9;
  const shiftX = triCount > 0 ? -(minX + maxX) * 0.5 : 0;
  const shiftY = triCount > 0 ? -(minY + maxY) * 0.5 : 0;
  const shiftZ = triCount > 0 ? -minZ : 0;

  const buffer = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buffer);
  const header = 'SLUSE x UTTREKK CAD | UNITS: MM | Z-UP';
  const hdrBytes = new Uint8Array(buffer, 0, 80);
  for (let i = 0; i < header.length; i++) hdrBytes[i] = header.charCodeAt(i) & 0x7f;
  view.setUint32(80, triCount, true);

  let offset = 84;
  for (let i = 0; i < triCount; i++) {
    const base = i * 9;
    const ax = tris[base] + shiftX;
    const ay = tris[base + 1] + shiftY;
    const az = tris[base + 2] + shiftZ;
    const bx = tris[base + 3] + shiftX;
    const by = tris[base + 4] + shiftY;
    const bz = tris[base + 5] + shiftZ;
    const cx = tris[base + 6] + shiftX;
    const cy = tris[base + 7] + shiftY;
    const cz = tris[base + 8] + shiftZ;

    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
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

  return buffer;
}

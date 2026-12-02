import * as THREE from 'three';
import type { EngineeringSeverity, MaterialFinishId } from '../cad/types';

export interface CadMaterialLibrary {
  birchFace: THREE.MeshStandardMaterial;
  birchEdge: THREE.MeshStandardMaterial;
  naturalFace: THREE.MeshStandardMaterial;
  naturalEdge: THREE.MeshStandardMaterial;
  selectedFace: THREE.MeshStandardMaterial;
  selectedEdge: THREE.MeshStandardMaterial;
  clearancePass: THREE.MeshStandardMaterial;
  clearanceCaution: THREE.MeshStandardMaterial;
  clearanceFail: THREE.MeshStandardMaterial;
  clayMat: THREE.MeshStandardMaterial;
  normalMat: THREE.MeshNormalMaterial;
  cadEdgeLine: THREE.LineBasicMaterial;
  socketCeramic: THREE.MeshStandardMaterial;
  brassCollar: THREE.MeshStandardMaterial;
  grommetRubber: THREE.MeshStandardMaterial;
  bulbGlassOn: THREE.MeshStandardMaterial;
  bulbGlassOff: THREE.MeshStandardMaterial;
  cordFabric: THREE.MeshStandardMaterial;
  tableSurface: THREE.MeshBasicMaterial;
  shadowDisc: THREE.MeshBasicMaterial;
  warmPoolDisc: THREE.MeshBasicMaterial;
  textures: THREE.Texture[];
  dispose: () => void;
}

/**
 * Generates a tileable grayscale procedural Wood PLA micro-grain + fine FDM extrusion bump texture.
 */
function createWoodPlaBumpTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  // Subtle wood fiber striations + deterministic micro-speckles
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let y = 0; y < size; y += 2) {
    const shade = 122 + Math.floor(Math.sin(y * 0.25) * 6 + (rand() - 0.5) * 8);
    ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctx.fillRect(0, y, size, 2);
  }

  for (let i = 0; i < 650; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 6 + rand() * 24;
    const v = rand() > 0.5 ? 148 : 102;
    ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
    ctx.fillRect(x, y, len, 1.3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2.5, 2.5);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Generates a subtle warm natural Wood PLA color albedo map (birch/oak wood-flour fiber speckles).
 */
function createNaturalWoodAlbedoTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#D9BE98';
  ctx.fillRect(0, 0, size, size);

  let seed = 4242;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let y = 0; y < size; y += 3) {
    const delta = Math.sin(y * 0.14) * 7 + (rand() - 0.5) * 6;
    const r = Math.min(255, Math.max(0, 217 + delta));
    const g = Math.min(255, Math.max(0, 190 + delta * 0.88));
    const b = Math.min(255, Math.max(0, 152 + delta * 0.75));
    ctx.fillStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
    ctx.fillRect(0, y, size, 3);
  }

  for (let i = 0; i < 900; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 3 + rand() * 14;
    ctx.fillStyle = rand() > 0.35 ? 'rgba(138, 96, 56, 0.22)' : 'rgba(246, 232, 208, 0.28)';
    ctx.fillRect(x, y, w, 1.4);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Generates a forest-green woven herringbone braided textile cord texture matching the reference photo.
 */
function createBraidedCordTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#1E4631';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = '#2F6447';
  ctx.lineWidth = 3;
  for (let i = -size; i < size * 2; i += 10) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();
  }
  ctx.strokeStyle = '#122E1F';
  ctx.lineWidth = 2;
  for (let i = -size; i < size * 2; i += 10) {
    ctx.beginPath();
    ctx.moveTo(i + size, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 2);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Generates the radial soft contact shadow + spoke shadow pattern cast onto the tabletop.
 */
function createRadialShadowTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size * 0.5;
  const cy = size * 0.5;

  // Base soft ambient occlusion ring under the lamp feet for dark tabletop
  const grad = ctx.createRadialGradient(cx, cy, size * 0.08, cx, cy, size * 0.46);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.42, 'rgba(0, 0, 0, 0.65)');
  grad.addColorStop(0.72, 'rgba(0, 0, 0, 0.30)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle radial spoke shadows cast by the 9 vertical ribs
  ctx.save();
  ctx.translate(cx, cy);
  const spokeCount = 18;
  for (let i = 0; i < spokeCount; i++) {
    const a = (i / spokeCount) * Math.PI * 2;
    ctx.save();
    ctx.rotate(a);
    const sg = ctx.createLinearGradient(size * 0.18, 0, size * 0.48, 0);
    sg.addColorStop(0, 'rgba(0, 0, 0, 0.56)');
    sg.addColorStop(0.6, 'rgba(0, 0, 0, 0.28)');
    sg.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.moveTo(size * 0.17, -4);
    ctx.lineTo(size * 0.48, -11);
    ctx.lineTo(size * 0.48, 11);
    ctx.lineTo(size * 0.17, 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates the warm amber tabletop light pool glowing through the vertical rib slats on a dark desk.
 */
function createWarmPoolTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size * 0.5;
  const cy = size * 0.5;

  const grad = ctx.createRadialGradient(cx, cy, size * 0.02, cx, cy, size * 0.45);
  grad.addColorStop(0, 'rgba(255, 178, 72, 0.42)');
  grad.addColorStop(0.28, 'rgba(255, 146, 44, 0.20)');
  grad.addColorStop(0.62, 'rgba(255, 128, 32, 0.06)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Carve subtle radial rib shadow spokes out of the warm pool so light rays fan naturally onto pure black
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.translate(cx, cy);
  const spokeCount = 18;
  for (let i = 0; i < spokeCount; i++) {
    const a = (i / spokeCount) * Math.PI * 2;
    ctx.save();
    ctx.rotate(a);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
    ctx.beginPath();
    ctx.moveTo(size * 0.16, -3);
    ctx.lineTo(size * 0.48, -9);
    ctx.lineTo(size * 0.48, 9);
    ctx.lineTo(size * 0.16, 3);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createCadMaterialLibrary(maxAnisotropy: number): CadMaterialLibrary {
  const bumpTex = createWoodPlaBumpTexture(maxAnisotropy);
  const naturalTex = createNaturalWoodAlbedoTexture(maxAnisotropy);
  const cordTex = createBraidedCordTexture(maxAnisotropy);
  const shadowTex = createRadialShadowTexture();
  const warmPoolTex = createWarmPoolTexture();

  // Finish 1: Birch Matte White Wood PLA + Deep Toasted Wood Edge (matches reference photo!)
  const birchFace = new THREE.MeshStandardMaterial({
    color: 0xece8df,
    roughness: 0.78,
    metalness: 0.01,
    bumpMap: bumpTex,
    bumpScale: 0.004,
  });

  const birchEdge = new THREE.MeshStandardMaterial({
    color: 0x332217,
    roughness: 0.84,
    metalness: 0.02,
    bumpMap: bumpTex,
    bumpScale: 0.008,
  });

  // Finish 2: Raw Natural Wood PLA
  const naturalFace = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: naturalTex,
    roughness: 0.78,
    metalness: 0.01,
    bumpMap: bumpTex,
    bumpScale: 0.007,
  });

  const naturalEdge = new THREE.MeshStandardMaterial({
    color: 0x6b4b2f,
    roughness: 0.86,
    metalness: 0.02,
    bumpMap: bumpTex,
    bumpScale: 0.009,
  });

  // Selected part accent — crisp pure-white monochrome highlight
  const selectedFace = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0x3b3b3b,
    roughness: 0.45,
    metalness: 0.02,
    bumpMap: bumpTex,
    bumpScale: 0.003,
  });

  const selectedEdge = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0x262626,
    roughness: 0.55,
    metalness: 0.02,
  });

  // Clearance / Structural Map finishes
  const clearancePass = new THREE.MeshStandardMaterial({
    color: 0x2f7d5f,
    roughness: 0.58,
    metalness: 0.05,
  });

  const clearanceCaution = new THREE.MeshStandardMaterial({
    color: 0xd08224,
    roughness: 0.58,
    metalness: 0.05,
  });

  const clearanceFail = new THREE.MeshStandardMaterial({
    color: 0xc93b32,
    roughness: 0.58,
    metalness: 0.05,
  });

  const clayMat = new THREE.MeshStandardMaterial({
    color: 0xd2d0cc,
    roughness: 0.72,
    metalness: 0.02,
  });

  const normalMat = new THREE.MeshNormalMaterial({
    flatShading: false,
  });

  const cadEdgeLine = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.72,
  });

  // Hardware sub-assembly materials
  const socketCeramic = new THREE.MeshStandardMaterial({
    color: 0xe6e1d7,
    roughness: 0.34,
    metalness: 0.04,
  });

  const brassCollar = new THREE.MeshStandardMaterial({
    color: 0xc29e57,
    roughness: 0.28,
    metalness: 0.85,
  });

  const grommetRubber = new THREE.MeshStandardMaterial({
    color: 0x1b1b1e,
    roughness: 0.85,
    metalness: 0.05,
  });

  const bulbGlassOn = new THREE.MeshStandardMaterial({
    color: 0xfff4dd,
    emissive: 0xffb24c,
    emissiveIntensity: 3.1,
    roughness: 0.28,
    metalness: 0.0,
  });

  const bulbGlassOff = new THREE.MeshStandardMaterial({
    color: 0xf4f1ea,
    emissive: 0x000000,
    emissiveIntensity: 0,
    roughness: 0.28,
    metalness: 0.02,
  });

  const cordFabric = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: cordTex,
    roughness: 0.88,
    metalness: 0.0,
    bumpMap: bumpTex,
    bumpScale: 0.01,
  });

  const tableSurface = new THREE.MeshBasicMaterial({
    color: 0x000000,
  });

  const shadowDisc = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });

  const warmPoolDisc = new THREE.MeshBasicMaterial({
    map: warmPoolTex,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const textures = [bumpTex, naturalTex, cordTex, shadowTex, warmPoolTex];
  const materials = [
    birchFace,
    birchEdge,
    naturalFace,
    naturalEdge,
    selectedFace,
    selectedEdge,
    clearancePass,
    clearanceCaution,
    clearanceFail,
    clayMat,
    normalMat,
    cadEdgeLine,
    socketCeramic,
    brassCollar,
    grommetRubber,
    bulbGlassOn,
    bulbGlassOff,
    cordFabric,
    tableSurface,
    shadowDisc,
    warmPoolDisc,
  ];

  return {
    birchFace,
    birchEdge,
    naturalFace,
    naturalEdge,
    selectedFace,
    selectedEdge,
    clearancePass,
    clearanceCaution,
    clearanceFail,
    clayMat,
    normalMat,
    cadEdgeLine,
    socketCeramic,
    brassCollar,
    grommetRubber,
    bulbGlassOn,
    bulbGlassOff,
    cordFabric,
    tableSurface,
    shadowDisc,
    warmPoolDisc,
    textures,
    dispose: () => {
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}

export function resolvePartMaterials(
  lib: CadMaterialLibrary,
  finish: MaterialFinishId,
  isSelected: boolean,
  partStatus: EngineeringSeverity,
): [THREE.Material, THREE.Material] {
  if (isSelected) {
    return [lib.selectedFace, lib.selectedEdge];
  }
  if (finish === 'clay') {
    return [lib.clayMat, lib.clayMat];
  }
  if (finish === 'normal') {
    return [lib.normalMat, lib.normalMat];
  }
  if (finish === 'natural-wood-pla') {
    return [lib.naturalFace, lib.naturalEdge];
  }
  if (finish === 'clearance-map') {
    const face =
      partStatus === 'fail'
        ? lib.clearanceFail
        : partStatus === 'caution'
          ? lib.clearanceCaution
          : lib.clearancePass;
    return [face, lib.birchEdge];
  }
  return [lib.birchFace, lib.birchEdge];
}

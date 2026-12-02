import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  StudioCapsule,
  StudioControlRow,
  StudioSlider,
  StudioSwitchRow,
  studioPillClass,
} from '../components/StudioCapsule';
import { StudioTitleOverlay } from '../components/StudioTitleOverlay';
import {
  configureStudioRenderer,
  createStudioOrbitControls,
  detectSoftwareWebGL,
  scheduleSoftwareWebGLFrame,
  setupStudioEnvironmentAndLights,
} from '../scene/studioLighting';
import type { LampId } from './types';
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
  serializeObjectsToMillimeterSTL,
  triggerFileDownload,
  type AssemblyAnimPhase,
  type AutoAssembleConfig,
  type FinishPreset,
  type JointState,
  type KinematicPreset,
  type KinematicSolution,
  type OpticsState,
  type PhotometricReport,
  type StabilityReport,
  type StlPartSummary,
  type TorqueSpecReport,
} from './elytraEngine';

// ============================================================================
// 1. THREE.JS PBR MATERIAL LIBRARY (NO GREY FLOOR PLINTH)
// ============================================================================

interface LampMaterialLibrary {
  anodizedBody: THREE.MeshPhysicalMaterial;
  phosphorBronze: THREE.MeshPhysicalMaterial;
  blackOxide: THREE.MeshStandardMaterial;
  springSteel: THREE.MeshStandardMaterial;
  ptfeWasher: THREE.MeshStandardMaterial;
  opalDiffuser: THREE.MeshPhysicalMaterial;
  ledMcpcb: THREE.MeshStandardMaterial;
  braidedCord: THREE.MeshStandardMaterial;
  siliconePad: THREE.MeshStandardMaterial;
  updateFinish: (finish: FinishPreset) => void;
  updateOptics: (powerOn: boolean, dimmerPercent: number, cctKelvin: number) => void;
  dispose: () => void;
}

function cctToRgbHex(kelvin: number): THREE.Color {
  const t = Math.max(0, Math.min(1, (kelvin - 2700) / (4500 - 2700)));
  const warm = new THREE.Color('#F5A347');
  const neutral = new THREE.Color('#FCE8CE');
  return warm.lerp(neutral, t);
}

function createBeadBlastBumpTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.createImageData(size, size);
  const data = imgData.data;

  let seed = 42197;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let i = 0; i < data.length; i += 4) {
    const v = Math.floor(116 + nextRand() * 26);
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createRadialTurnedBronzeTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  for (let y = 0; y < size; y++) {
    const wave = Math.sin(y * 0.9) * 14 + Math.cos(y * 2.3) * 8;
    const g = Math.max(90, Math.min(175, Math.round(132 + wave)));
    ctx.fillStyle = `rgb(${g},${g},${g})`;
    ctx.fillRect(0, y, size, 1);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 3);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createBraidedCordTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#707070';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = '#A8A8A8';
  ctx.lineWidth = 3;
  for (let i = -size; i < size * 2; i += 8) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i + size, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 18);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createAdditiveLightPoolTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
  grad.addColorStop(0.38, 'rgba(255, 255, 255, 0.13)');
  grad.addColorStop(0.75, 'rgba(255, 255, 255, 0.03)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLampMaterialLibrary(
  maxAnisotropy: number,
  initialFinish: FinishPreset
): LampMaterialLibrary {
  const beadBlastTex = createBeadBlastBumpTexture(maxAnisotropy);
  const radialBronzeTex = createRadialTurnedBronzeTexture(maxAnisotropy);
  const braidedTex = createBraidedCordTexture(maxAnisotropy);

  const anodizedBody = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(initialFinish.bodyHex),
    roughness: initialFinish.bodyRoughness,
    metalness: initialFinish.bodyMetalness,
    clearcoat: 0.24,
    clearcoatRoughness: 0.36,
    bumpMap: beadBlastTex,
    bumpScale: 0.0025,
    envMapIntensity: 1.4,
  });

  const phosphorBronze = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(initialFinish.bushingHex),
    roughness: 0.24,
    metalness: 0.88,
    anisotropy: 0.65,
    anisotropyRotation: Math.PI / 2,
    bumpMap: radialBronzeTex,
    bumpScale: 0.003,
    envMapIntensity: 1.6,
  });

  const blackOxide = new THREE.MeshStandardMaterial({
    color: new THREE.Color(initialFinish.fastenerHex),
    roughness: 0.34,
    metalness: 0.78,
    bumpMap: radialBronzeTex,
    bumpScale: 0.0015,
    envMapIntensity: 1.2,
  });

  const springSteel = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#7C8085'),
    roughness: 0.28,
    metalness: 0.86,
  });

  const ptfeWasher = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#D8D3CA'),
    roughness: 0.65,
    metalness: 0.05,
  });

  const opalDiffuser = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#FFE4B8'),
    roughness: 0.34,
    metalness: 0.0,
    clearcoat: 0.25,
    clearcoatRoughness: 0.3,
    emissive: new THREE.Color('#F59E3D'),
    emissiveIntensity: 0.85,
  });

  const ledMcpcb = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#F2EFE9'),
    roughness: 0.42,
    metalness: 0.25,
    emissive: new THREE.Color('#FFA947'),
    emissiveIntensity: 1.25,
  });

  const braidedCord = new THREE.MeshStandardMaterial({
    color: new THREE.Color(initialFinish.cordHex),
    roughness: 0.78,
    metalness: 0.12,
    bumpMap: braidedTex,
    bumpScale: 0.008,
  });

  const siliconePad = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#232120'),
    roughness: 0.9,
    metalness: 0.02,
  });

  const updateFinish = (finish: FinishPreset) => {
    anodizedBody.color.set(finish.bodyHex);
    anodizedBody.roughness = finish.bodyRoughness;
    anodizedBody.metalness = finish.bodyMetalness;
    phosphorBronze.color.set(finish.bushingHex);
    blackOxide.color.set(finish.fastenerHex);
    braidedCord.color.set(finish.cordHex);
  };

  const updateOptics = (powerOn: boolean, dimmerPercent: number, cctKelvin: number) => {
    const emitColor = cctToRgbHex(cctKelvin);
    const level = powerOn ? Math.max(0.05, dimmerPercent / 100) : 0;
    opalDiffuser.emissive.copy(emitColor);
    opalDiffuser.emissiveIntensity = powerOn ? 0.28 + level * 0.72 : 0.0;
    opalDiffuser.color.set(powerOn ? '#FFE3B3' : '#C8C2BA');
    ledMcpcb.emissive.copy(emitColor);
    ledMcpcb.emissiveIntensity = powerOn ? 0.45 + level * 1.15 : 0.0;
  };

  const dispose = () => {
    beadBlastTex.dispose();
    radialBronzeTex.dispose();
    braidedTex.dispose();
    anodizedBody.dispose();
    phosphorBronze.dispose();
    blackOxide.dispose();
    springSteel.dispose();
    ptfeWasher.dispose();
    opalDiffuser.dispose();
    ledMcpcb.dispose();
    braidedCord.dispose();
    siliconePad.dispose();
  };

  return {
    anodizedBody,
    phosphorBronze,
    blackOxide,
    springSteel,
    ptfeWasher,
    opalDiffuser,
    ledMcpcb,
    braidedCord,
    siliconePad,
    updateFinish,
    updateOptics,
    dispose,
  };
}

// ============================================================================
// 2. PROCEDURAL 12-PART ARTICULATED LAMP RIG (MONOCHROME SELECTION HIGHLIGHT)
// ============================================================================

const MM = 0.01;

interface BuiltLampRig {
  rootGroup: THREE.Group;
  exportableMeshGroup: THREE.Group;
  interactableMeshes: THREE.Mesh[];
  partGroups: Map<string, THREE.Group>;
  partExportRoots: Map<string, THREE.Object3D[]>;
  taskSpotLight: THREE.SpotLight;
  taskFillPointLight: THREE.PointLight;
  updateRig: (params: {
    joints: JointState;
    explodeAmount: number;
    partExplodeFactors?: Record<string, number> | null;
    optics: OpticsState;
    selectedPartId: string | null;
    hoveredPartId: string | null;
    showCadGizmos: boolean;
    wireframeMode: boolean;
  }) => void;
  dispose: () => void;
}

function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  const x = -width / 2;
  const y = -height / 2;
  const r = Math.min(radius, width / 2, height / 2);

  shape.moveTo(x + r, y);
  shape.lineTo(x + width - r, y);
  shape.absarc(x + width - r, y + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(x + width, y + height - r);
  shape.absarc(x + width - r, y + height - r, r, 0, Math.PI / 2, false);
  shape.lineTo(x + r, y + height);
  shape.absarc(x + r, y + height - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(x, y + r);
  shape.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
}

function createStadiumShape(xMin: number, xMax: number, halfWidth: number): THREE.Shape {
  const shape = new THREE.Shape();
  const r = halfWidth;
  const cxLeft = xMin + r;
  const cxRight = xMax - r;

  shape.moveTo(cxLeft, -r);
  shape.lineTo(cxRight, -r);
  shape.absarc(cxRight, 0, r, -Math.PI / 2, Math.PI / 2, false);
  shape.lineTo(cxLeft, r);
  shape.absarc(cxLeft, 0, r, Math.PI / 2, Math.PI * 1.5, false);
  return shape;
}

function createStadiumHolePath(xMin: number, xMax: number, halfWidth: number): THREE.Path {
  const path = new THREE.Path();
  const r = halfWidth;
  const cxLeft = xMin + r;
  const cxRight = xMax - r;

  path.moveTo(cxLeft, r);
  path.lineTo(cxRight, r);
  path.absarc(cxRight, 0, r, Math.PI / 2, -Math.PI / 2, true);
  path.lineTo(cxLeft, -r);
  path.absarc(cxLeft, 0, r, -Math.PI / 2, -Math.PI * 1.5, true);
  return path;
}

function createHexSocketCapBolt(
  capRadius: number,
  capThickness: number,
  hexRadius: number,
  blackOxideMat: THREE.Material,
  springSteelMat: THREE.Material,
  includeBellevilleStack: boolean,
  directionZ: 1 | -1
): THREE.Group {
  const g = new THREE.Group();

  const capShape = new THREE.Shape();
  capShape.absarc(0, 0, capRadius, 0, Math.PI * 2, false);

  const hexHole = new THREE.Path();
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    const hx = Math.cos(angle) * hexRadius;
    const hy = Math.sin(angle) * hexRadius;
    if (i === 0) hexHole.moveTo(hx, hy);
    else hexHole.lineTo(hx, hy);
  }
  hexHole.closePath();
  capShape.holes.push(hexHole);

  const capExtrude = new THREE.ExtrudeGeometry(capShape, {
    depth: capThickness * 0.65,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 2,
    curveSegments: 32,
  });
  capExtrude.translate(0, 0, -capThickness * 0.325);
  g.add(new THREE.Mesh(capExtrude, blackOxideMat));

  const backDiscGeo = new THREE.CylinderGeometry(
    capRadius * 0.96,
    capRadius * 0.96,
    capThickness * 0.45,
    32
  );
  backDiscGeo.rotateX(Math.PI / 2);
  backDiscGeo.translate(0, 0, -directionZ * capThickness * 0.28);
  g.add(new THREE.Mesh(backDiscGeo, blackOxideMat));

  if (includeBellevilleStack) {
    const shankGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.24, 16);
    shankGeo.rotateX(Math.PI / 2);
    shankGeo.translate(0, 0, -directionZ * 0.14);
    g.add(new THREE.Mesh(shankGeo, blackOxideMat));

    for (let s = 0; s < 3; s++) {
      const springGeo = new THREE.ConeGeometry(0.088, 0.022, 24, 1, true);
      springGeo.rotateX(s % 2 === 0 ? Math.PI / 2 : -Math.PI / 2);
      springGeo.translate(0, 0, -directionZ * (0.065 + s * 0.028));
      g.add(new THREE.Mesh(springGeo, springSteelMat));
    }
  }

  return g;
}

function createSteppedBronzeBarrel(
  outerRadius: number,
  totalWidthZ: number,
  bronzeMat: THREE.Material,
  ptfeMat: THREE.Material
): THREE.Group {
  const g = new THREE.Group();
  const halfW = totalWidthZ / 2;
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.055, -halfW),
    new THREE.Vector2(outerRadius * 0.9, -halfW),
    new THREE.Vector2(outerRadius * 0.96, -halfW + 0.016),
    new THREE.Vector2(outerRadius * 0.96, -halfW * 0.46),
    new THREE.Vector2(outerRadius * 0.76, -halfW * 0.4),
    new THREE.Vector2(outerRadius * 0.76, -halfW * 0.22),
    new THREE.Vector2(outerRadius * 1.04, -halfW * 0.16),
    new THREE.Vector2(outerRadius * 1.04, halfW * 0.16),
    new THREE.Vector2(outerRadius * 0.76, halfW * 0.22),
    new THREE.Vector2(outerRadius * 0.76, halfW * 0.4),
    new THREE.Vector2(outerRadius * 0.96, halfW * 0.46),
    new THREE.Vector2(outerRadius * 0.96, halfW - 0.016),
    new THREE.Vector2(outerRadius * 0.9, halfW),
    new THREE.Vector2(0.055, halfW),
  ];

  const latheGeo = new THREE.LatheGeometry(pts, 40);
  latheGeo.rotateX(Math.PI / 2);
  g.add(new THREE.Mesh(latheGeo, bronzeMat));

  for (const sign of [-1, 1]) {
    const washerGeo = new THREE.RingGeometry(0.065, outerRadius * 0.86, 28);
    const washerMesh = new THREE.Mesh(washerGeo, ptfeMat);
    washerMesh.position.z = sign * (halfW + 0.006);
    if (sign < 0) washerMesh.rotation.y = Math.PI;
    g.add(washerMesh);
  }

  return g;
}

function buildArticulatedLampRig(
  materials: LampMaterialLibrary,
  enableShadows: boolean
): BuiltLampRig {
  const rootGroup = new THREE.Group();
  const exportableMeshGroup = new THREE.Group();
  rootGroup.add(exportableMeshGroup);

  const partGroups = new Map<string, THREE.Group>();
  const partExportRoots = new Map<string, THREE.Object3D[]>();
  const partBasePositions = new Map<string, THREE.Vector3>();
  const interactableMeshes: THREE.Mesh[] = [];
  const partMaterials = new Map<string, THREE.Material[]>();
  const partEdgeLines = new Map<string, THREE.LineSegments[]>();

  const selectedEdgeMat = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.92,
  });
  const hoveredEdgeMat = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.42,
  });

  const registerPartGroup = (
    partId: string,
    parent: THREE.Object3D,
    basePos = new THREE.Vector3()
  ): THREE.Group => {
    const g = new THREE.Group();
    g.name = partId;
    g.position.copy(basePos);
    parent.add(g);
    partGroups.set(partId, g);
    partExportRoots.set(partId, [g]);
    partBasePositions.set(partId, basePos.clone());
    return g;
  };

  const attachMonochromeEdges = (mesh: THREE.Mesh, edgesList: THREE.LineSegments[]) => {
    const edgesGeo = new THREE.EdgesGeometry(mesh.geometry, 26);
    const lines = new THREE.LineSegments(edgesGeo, selectedEdgeMat);
    lines.visible = false;
    lines.renderOrder = 5;
    lines.userData.isSelectionEdge = true;
    mesh.add(lines);
    edgesList.push(lines);
  };

  const finalizePartMeshes = (partId: string, group: THREE.Group) => {
    const mats: THREE.Material[] = [];
    const edges: THREE.LineSegments[] = [];
    const meshesToProcess: THREE.Mesh[] = [];
    group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        meshesToProcess.push(child as THREE.Mesh);
      }
    });
    for (const mesh of meshesToProcess) {
      const clonedMat = (mesh.material as THREE.Material).clone();
      clonedMat.userData.sourceMaterial = mesh.material;
      mesh.material = clonedMat;
      mats.push(clonedMat);

      mesh.userData.partId = partId;
      mesh.castShadow = enableShadows;
      mesh.receiveShadow = enableShadows;
      interactableMeshes.push(mesh);
      attachMonochromeEdges(mesh, edges);
    }
    partMaterials.set(partId, mats);
    partEdgeLines.set(partId, edges);
  };

  // 1. ELY-101-A: Weighted Sub-Base Puck
  const subBaseGroup = registerPartGroup('sub-base-puck', exportableMeshGroup, new THREE.Vector3(0, 0, 0));
  {
    const puckShape = createStadiumShape(-0.54, 0.58, 0.4);
    const puckGeo = new THREE.ExtrudeGeometry(puckShape, {
      depth: 0.074,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 3,
      curveSegments: 32,
    });
    puckGeo.rotateX(-Math.PI / 2);
    puckGeo.translate(0, 0.012, 0);
    subBaseGroup.add(new THREE.Mesh(puckGeo, materials.anodizedBody));

    const ballastGeo = new THREE.CylinderGeometry(0.31, 0.31, 0.045, 32);
    ballastGeo.translate(0.02, 0.045, 0);
    subBaseGroup.add(new THREE.Mesh(ballastGeo, materials.springSteel));

    const padShape = createStadiumShape(-0.5, 0.54, 0.36);
    const padGeo = new THREE.ExtrudeGeometry(padShape, {
      depth: 0.012,
      bevelEnabled: false,
      curveSegments: 24,
    });
    padGeo.rotateX(-Math.PI / 2);
    padGeo.translate(0, 0.002, 0);
    subBaseGroup.add(new THREE.Mesh(padGeo, materials.siliconePad));
  }
  finalizePartMeshes('sub-base-puck', subBaseGroup);

  // 2. ELY-102-B: Slotted Fork Base Rail & Upturned Rear Clevis
  const forkBaseGroup = registerPartGroup('fork-base-rail', exportableMeshGroup, new THREE.Vector3(0, 0, 0));
  {
    const forkShape = new THREE.Shape();
    const xRear = -0.26;
    const xFront = 2.68;
    const zHalf = 0.34;
    const zSlotHalf = 0.14;
    const xSlotStart = 0.42;
    const tipR = 0.04;

    forkShape.moveTo(xRear + 0.18, -zHalf);
    forkShape.lineTo(xFront - tipR, -zHalf);
    forkShape.absarc(xFront - tipR, -zHalf + tipR, tipR, -Math.PI / 2, 0, false);
    forkShape.lineTo(xFront, -zSlotHalf - tipR);
    forkShape.absarc(xFront - tipR, -zSlotHalf - tipR, tipR, 0, Math.PI / 2, false);
    forkShape.lineTo(xSlotStart + zSlotHalf, -zSlotHalf);
    forkShape.absarc(xSlotStart + zSlotHalf, 0, zSlotHalf, -Math.PI / 2, Math.PI / 2, true);
    forkShape.lineTo(xFront - tipR, zSlotHalf);
    forkShape.absarc(xFront - tipR, zSlotHalf + tipR, tipR, -Math.PI / 2, 0, false);
    forkShape.lineTo(xFront, zHalf - tipR);
    forkShape.absarc(xFront - tipR, zHalf - tipR, tipR, 0, Math.PI / 2, false);
    forkShape.lineTo(xRear + 0.18, zHalf);
    forkShape.absarc(xRear + 0.18, zHalf - 0.18, 0.18, Math.PI / 2, Math.PI, false);
    forkShape.lineTo(xRear, -zHalf + 0.18);
    forkShape.absarc(xRear + 0.18, -zHalf + 0.18, 0.18, Math.PI, Math.PI * 1.5, false);

    const forkGeo = new THREE.ExtrudeGeometry(forkShape, {
      depth: 0.095,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 3,
      curveSegments: 24,
    });
    forkGeo.rotateX(-Math.PI / 2);
    forkGeo.translate(0, 0.092, 0);
    forkBaseGroup.add(new THREE.Mesh(forkGeo, materials.anodizedBody));

    for (const zSign of [-1, 1]) {
      const runnerShape = createStadiumShape(0.56, 2.66, 0.095);
      const runnerGeo = new THREE.ExtrudeGeometry(runnerShape, {
        depth: 0.088,
        bevelEnabled: true,
        bevelThickness: 0.005,
        bevelSize: 0.005,
        bevelSegments: 2,
        curveSegments: 16,
      });
      runnerGeo.rotateX(-Math.PI / 2);
      runnerGeo.translate(0, 0.004, zSign * 0.24);
      forkBaseGroup.add(new THREE.Mesh(runnerGeo, materials.anodizedBody));
    }

    const lugShape = new THREE.Shape();
    lugShape.moveTo(-0.19, 0.08);
    lugShape.lineTo(0.28, 0.08);
    lugShape.quadraticCurveTo(0.19, 0.14, 0.19, 0.26);
    lugShape.lineTo(0.19, 0.42);
    lugShape.absarc(0, 0.42, 0.19, 0, Math.PI, false);
    lugShape.lineTo(-0.19, 0.08);

    const boreHole = new THREE.Path();
    boreHole.absarc(0, 0.42, 0.068, 0, Math.PI * 2, true);
    lugShape.holes.push(boreHole);

    const lugGeo = new THREE.ExtrudeGeometry(lugShape, {
      depth: 0.13,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 3,
      curveSegments: 32,
    });
    lugGeo.translate(0, 0, -0.17);
    forkBaseGroup.add(new THREE.Mesh(lugGeo, materials.anodizedBody));
  }
  finalizePartMeshes('fork-base-rail', forkBaseGroup);

  // J1 PIVOT ORIGIN
  const j1Anchor = new THREE.Group();
  j1Anchor.position.set(0, 42 * MM, 0);
  exportableMeshGroup.add(j1Anchor);

  // 3. ELY-201-C: Lower Stepped Phosphor-Bronze Friction Barrel
  const j1BronzeGroup = registerPartGroup('j1-bronze-hub', j1Anchor, new THREE.Vector3(0, 0, 0.04));
  j1BronzeGroup.add(
    createSteppedBronzeBarrel(0.168, 0.44, materials.phosphorBronze, materials.ptfeWasher)
  );
  finalizePartMeshes('j1-bronze-hub', j1BronzeGroup);

  // 4. ELY-202-A: Lower M6 Black-Oxide Cap Screw & Belleville Stack
  const j1FastenerGroup = registerPartGroup('j1-fastener-stack', j1Anchor, new THREE.Vector3(0, 0, 0));
  {
    const leftCap = createHexSocketCapBolt(
      0.142,
      0.044,
      0.036,
      materials.blackOxide,
      materials.springSteel,
      true,
      1
    );
    leftCap.position.z = 0.325;
    j1FastenerGroup.add(leftCap);

    const rightCap = createHexSocketCapBolt(
      0.136,
      0.04,
      0.034,
      materials.blackOxide,
      materials.springSteel,
      false,
      -1
    );
    rightCap.position.z = -0.215;
    j1FastenerGroup.add(rightCap);
  }
  finalizePartMeshes('j1-fastener-stack', j1FastenerGroup);

  // ARTICULATED ARM KINEMATIC FRAME
  const armKinematicNode = new THREE.Group();
  j1Anchor.add(armKinematicNode);

  // 5. ELY-301-B: Twin-Strut Slotted Cantilever Stem
  const armGroup = registerPartGroup('twin-strut-arm', armKinematicNode, new THREE.Vector3(0, 0, 0.185));
  {
    const armL = 2.85;
    const bossR = 0.195;
    const strutOuterHalfW = 0.178;

    const armShape = new THREE.Shape();
    armShape.absarc(0, 0, bossR, Math.PI * 0.58, Math.PI * 1.42, false);
    armShape.quadraticCurveTo(0.16, -strutOuterHalfW, 0.26, -strutOuterHalfW);
    armShape.lineTo(armL - 0.26, -strutOuterHalfW);
    armShape.quadraticCurveTo(
      armL - 0.16,
      -strutOuterHalfW,
      armL + Math.cos(-Math.PI * 0.58) * bossR,
      Math.sin(-Math.PI * 0.58) * bossR
    );
    armShape.absarc(armL, 0, bossR, -Math.PI * 0.58, Math.PI * 0.58, false);
    armShape.quadraticCurveTo(armL - 0.16, strutOuterHalfW, armL - 0.26, strutOuterHalfW);
    armShape.lineTo(0.26, strutOuterHalfW);
    armShape.quadraticCurveTo(
      0.16,
      strutOuterHalfW,
      Math.cos(Math.PI * 0.58) * bossR,
      Math.sin(Math.PI * 0.58) * bossR
    );

    armShape.holes.push(createStadiumHolePath(0.28, armL - 0.28, 0.044));

    const j1Hole = new THREE.Path();
    j1Hole.absarc(0, 0, 0.095, 0, Math.PI * 2, true);
    armShape.holes.push(j1Hole);

    const j2Hole = new THREE.Path();
    j2Hole.absarc(armL, 0, 0.095, 0, Math.PI * 2, true);
    armShape.holes.push(j2Hole);

    const armGeo = new THREE.ExtrudeGeometry(armShape, {
      depth: 0.115,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 3,
      curveSegments: 36,
    });
    armGroup.add(new THREE.Mesh(armGeo, materials.anodizedBody));
  }
  finalizePartMeshes('twin-strut-arm', armGroup);

  // J2 UPPER PIVOT ORIGIN
  const j2Anchor = new THREE.Group();
  j2Anchor.position.set(2.85, 0, 0);
  armKinematicNode.add(j2Anchor);

  // 6. ELY-401-C: Upper Stepped Multi-Groove Phosphor-Bronze Torsion Hub
  const j2BronzeGroup = registerPartGroup('j2-bronze-hub', j2Anchor, new THREE.Vector3(0, 0, 0.035));
  j2BronzeGroup.add(
    createSteppedBronzeBarrel(0.176, 0.46, materials.phosphorBronze, materials.ptfeWasher)
  );
  finalizePartMeshes('j2-bronze-hub', j2BronzeGroup);

  // 7. ELY-402-A: Upper M6 Black-Oxide Cap & Preload Stack
  const j2FastenerGroup = registerPartGroup('j2-fastener-stack', j2Anchor, new THREE.Vector3(0, 0, 0));
  {
    const leftCap = createHexSocketCapBolt(
      0.14,
      0.044,
      0.035,
      materials.blackOxide,
      materials.springSteel,
      true,
      1
    );
    leftCap.position.z = 0.325;
    j2FastenerGroup.add(leftCap);

    const rightCap = createHexSocketCapBolt(
      0.134,
      0.04,
      0.034,
      materials.blackOxide,
      materials.springSteel,
      false,
      -1
    );
    rightCap.position.z = -0.225;
    j2FastenerGroup.add(rightCap);
  }
  finalizePartMeshes('j2-fastener-stack', j2FastenerGroup);

  // HEAD KINEMATIC NODE
  const headKinematicNode = new THREE.Group();
  j2Anchor.add(headKinematicNode);

  // 8. ELY-501-B: Curved Rear Ballast Cowl & Constant-Current Driver Chassis
  const rearCowlGroup = registerPartGroup('rear-cowl-driver', headKinematicNode, new THREE.Vector3(0, 0, 0));
  {
    const neckShape = new THREE.Shape();
    neckShape.absarc(0, 0, 0.19, Math.PI, Math.PI * 2, false);
    neckShape.lineTo(0.95, 0.14);
    neckShape.lineTo(0.95, 0.205);
    neckShape.lineTo(-0.48, 0.205);
    neckShape.quadraticCurveTo(-0.48, -0.18, -0.19, -0.15);
    const neckHole = new THREE.Path();
    neckHole.absarc(0, 0, 0.075, 0, Math.PI * 2, true);
    neckShape.holes.push(neckHole);

    const neckGeo = new THREE.ExtrudeGeometry(neckShape, {
      depth: 0.11,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.006,
      bevelSegments: 2,
      curveSegments: 28,
    });
    neckGeo.translate(0, 0, -0.2);
    rearCowlGroup.add(new THREE.Mesh(neckGeo, materials.anodizedBody));

    const scoopShape = new THREE.Shape();
    scoopShape.moveTo(-0.54, 0.2);
    scoopShape.lineTo(-0.08, 0.2);
    scoopShape.lineTo(-0.14, -0.26);
    scoopShape.absarc(-0.1, 0.18, 0.44, Math.PI * 1.46, Math.PI * 0.98, true);
    scoopShape.closePath();

    const scoopGeo = new THREE.ExtrudeGeometry(scoopShape, {
      depth: 0.68,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 3,
      curveSegments: 32,
    });
    scoopGeo.translate(0, 0, -0.34);
    rearCowlGroup.add(new THREE.Mesh(scoopGeo, materials.anodizedBody));

    const pcbGeo = new THREE.BoxGeometry(0.32, 0.025, 0.48);
    pcbGeo.translate(-0.28, 0.08, 0);
    rearCowlGroup.add(new THREE.Mesh(pcbGeo, materials.springSteel));

    const spinePinGeo = new THREE.CylinderGeometry(0.024, 0.024, 1.48, 16);
    spinePinGeo.rotateZ(Math.PI / 2);
    spinePinGeo.translate(0.42, 0.185, 0);
    rearCowlGroup.add(new THREE.Mesh(spinePinGeo, materials.phosphorBronze));
  }
  finalizePartMeshes('rear-cowl-driver', rearCowlGroup);

  // SPLIT ELYTRA WING ARTICULATION NODES
  const leftWingHinge = new THREE.Group();
  leftWingHinge.position.set(0.46, 0.2, 0.05);
  headKinematicNode.add(leftWingHinge);

  const rightWingHinge = new THREE.Group();
  rightWingHinge.position.set(0.46, 0.2, -0.05);
  headKinematicNode.add(rightWingHinge);

  const buildWingPlateShape = (isPortLeftWing: boolean): THREE.Shape => {
    const shape = new THREE.Shape();
    const halfL = 0.96;
    const w = 0.68;
    const innerR = 0.1;

    if (isPortLeftWing) {
      shape.moveTo(-halfL + innerR, 0);
      shape.lineTo(halfL - innerR, 0);
      shape.quadraticCurveTo(halfL, 0, halfL, innerR);
      shape.bezierCurveTo(halfL, w * 0.72, halfL * 0.58, w, 0, w);
      shape.bezierCurveTo(-halfL * 0.58, w, -halfL, w * 0.72, -halfL, innerR);
      shape.quadraticCurveTo(-halfL, 0, -halfL + innerR, 0);

      const hole = new THREE.Path();
      const cx = -0.04;
      const cy = w * 0.48;
      const pts: [number, number][] = [
        [-0.17, 0.048],
        [-0.095, 0.048],
        [-0.095, 0.098],
        [0.095, 0.098],
        [0.095, 0.048],
        [0.17, 0.048],
        [0.17, -0.048],
        [0.095, -0.048],
        [0.095, -0.098],
        [-0.095, -0.098],
        [-0.095, -0.048],
        [-0.17, -0.048],
      ];
      pts.forEach(([px, py], idx) => {
        if (idx === 0) hole.moveTo(cx + px, cy + py);
        else hole.lineTo(cx + px, cy + py);
      });
      hole.closePath();
      shape.holes.push(hole);
    } else {
      shape.moveTo(-halfL + innerR, 0);
      shape.lineTo(halfL - innerR, 0);
      shape.quadraticCurveTo(halfL, 0, halfL, -innerR);
      shape.bezierCurveTo(halfL, -w * 0.72, halfL * 0.58, -w, 0, -w);
      shape.bezierCurveTo(-halfL * 0.58, -w, -halfL, -w * 0.72, -halfL, -innerR);
      shape.quadraticCurveTo(-halfL, 0, -halfL + innerR, 0);
    }

    return shape;
  };

  // 9. ELY-601L-B: Port Elytra Wing Shade
  const leftWingGroup = registerPartGroup('wing-shade-left', leftWingHinge, new THREE.Vector3(0, 0, 0));
  {
    const wingShape = buildWingPlateShape(true);
    const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
      depth: 0.042,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.006,
      bevelSegments: 3,
      curveSegments: 36,
    });
    wingGeo.rotateX(Math.PI / 2);
    wingGeo.translate(0, 0.042, 0);
    leftWingGroup.add(new THREE.Mesh(wingGeo, materials.anodizedBody));

    const bezelShape = createRoundedRectShape(0.36, 0.22, 0.02);
    const bezelHole = new THREE.Path();
    bezelHole.moveTo(-0.15, 0.04);
    bezelHole.lineTo(0.15, 0.04);
    bezelHole.lineTo(0.15, -0.04);
    bezelHole.lineTo(-0.15, -0.04);
    bezelHole.closePath();
    bezelShape.holes.push(bezelHole);
    const bezelGeo = new THREE.ExtrudeGeometry(bezelShape, { depth: 0.015, bevelEnabled: false });
    bezelGeo.rotateX(Math.PI / 2);
    bezelGeo.translate(-0.04, 0.002, 0.326);
    leftWingGroup.add(new THREE.Mesh(bezelGeo, materials.blackOxide));
  }
  finalizePartMeshes('wing-shade-left', leftWingGroup);

  // 10. ELY-601R-B: Starboard Elytra Wing Shade
  const rightWingGroup = registerPartGroup('wing-shade-right', rightWingHinge, new THREE.Vector3(0, 0, 0));
  {
    const wingShape = buildWingPlateShape(false);
    const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
      depth: 0.042,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.006,
      bevelSegments: 3,
      curveSegments: 36,
    });
    wingGeo.rotateX(Math.PI / 2);
    wingGeo.translate(0, 0.042, 0);
    rightWingGroup.add(new THREE.Mesh(wingGeo, materials.anodizedBody));
  }
  finalizePartMeshes('wing-shade-right', rightWingGroup);

  // 11. ELY-701-D: Dual Molded Opal PMMA Diffuser Bowls & SMD2835 MCPCBs
  const leftDiffuserSub = new THREE.Group();
  leftWingHinge.add(leftDiffuserSub);
  const rightDiffuserSub = new THREE.Group();
  rightWingHinge.add(rightDiffuserSub);

  const buildDiffuserPod = (zOffset: number): THREE.Group => {
    const pod = new THREE.Group();

    const domeGeo = new THREE.SphereGeometry(1, 36, 24, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5);
    domeGeo.scale(0.66, 0.23, 0.25);
    domeGeo.translate(0.08, -0.002, zOffset);
    pod.add(new THREE.Mesh(domeGeo, materials.opalDiffuser));

    const mcpcbGeo = new THREE.BoxGeometry(1.08, 0.016, 0.36);
    mcpcbGeo.translate(0.08, 0.02, zOffset);
    pod.add(new THREE.Mesh(mcpcbGeo, materials.ledMcpcb));

    return pod;
  };

  const leftPod = buildDiffuserPod(0.3);
  const rightPod = buildDiffuserPod(-0.3);
  leftDiffuserSub.add(leftPod);
  rightDiffuserSub.add(rightPod);

  registerPartGroup('opal-diffusers-mcpcb', headKinematicNode, new THREE.Vector3(0, 0, 0));
  partExportRoots.set('opal-diffusers-mcpcb', [leftPod, rightPod]);

  const diffuserMats: THREE.Material[] = [];
  const diffuserEdges: THREE.LineSegments[] = [];
  for (const pod of [leftPod, rightPod]) {
    const meshes: THREE.Mesh[] = [];
    pod.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) meshes.push(child as THREE.Mesh);
    });
    for (const mesh of meshes) {
      mesh.userData.partId = 'opal-diffusers-mcpcb';
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      diffuserMats.push(mesh.material as THREE.Material);
      interactableMeshes.push(mesh);
      attachMonochromeEdges(mesh, diffuserEdges);
    }
  }
  partMaterials.set('opal-diffusers-mcpcb', diffuserMats);
  partEdgeLines.set('opal-diffusers-mcpcb', diffuserEdges);

  // 12. ELY-801-A: Dynamic Braided Textile Power Loop & Strain Relief
  const cordGroup = registerPartGroup('textile-cord-assembly', exportableMeshGroup, new THREE.Vector3(0, 0, 0));
  const cordCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 2.8, 0),
    new THREE.Vector3(-0.3, 2.3, 0.04),
    new THREE.Vector3(-0.1, 1.8, 0.08),
  ]);
  const cordMesh = new THREE.Mesh(
    new THREE.TubeGeometry(cordCurve, 28, 0.028, 12, false),
    materials.braidedCord
  );
  const grommetMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.048, 0.038, 0.09, 16),
    materials.blackOxide
  );
  cordGroup.add(cordMesh, grommetMesh);
  finalizePartMeshes('textile-cord-assembly', cordGroup);

  // LAMP INTERNAL ILLUMINATION + ADDITIVE FLOOR LIGHT POOL (ZERO GREY DISC, ZERO AMBIENT)
  const taskSpotLight = new THREE.SpotLight(0xffcb80, 5.2, 11.0, Math.PI * 0.42, 0.72, 1.3);
  taskSpotLight.castShadow = false;
  rootGroup.add(taskSpotLight);
  rootGroup.add(taskSpotLight.target);

  const taskFillPointLight = new THREE.PointLight(0xffbe6b, 2.2, 4.5, 1.6);
  rootGroup.add(taskFillPointLight);

  const lightPoolTex = createAdditiveLightPoolTexture();
  const lightPoolGeo = new THREE.PlaneGeometry(4.6, 3.4);
  lightPoolGeo.rotateX(-Math.PI / 2);
  const lightPoolMat = new THREE.MeshBasicMaterial({
    map: lightPoolTex,
    color: 0xffd298,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const lightPoolMesh = new THREE.Mesh(lightPoolGeo, lightPoolMat);
  lightPoolMesh.position.set(1.25, 0.001, 0);
  rootGroup.add(lightPoolMesh);

  // PURE MONOCHROME WHITE CAD GIZMOS
  const cadGizmoGroup = new THREE.Group();
  rootGroup.add(cadGizmoGroup);

  const axisLineMat = new THREE.LineDashedMaterial({
    color: 0xffffff,
    dashSize: 0.06,
    gapSize: 0.04,
    transparent: true,
    opacity: 0.72,
  });

  const makeAxisLine = (len: number) => {
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, -len),
      new THREE.Vector3(0, 0, len),
    ]);
    const ln = new THREE.Line(geo, axisLineMat);
    ln.computeLineDistances();
    return ln;
  };

  const j1AxisGizmo = makeAxisLine(0.65);
  j1AxisGizmo.position.set(0, 0.42, 0);
  const j2AxisGizmo = makeAxisLine(0.65);

  const j1ArcPts: THREE.Vector3[] = [];
  for (let deg = 10; deg <= 112; deg += 4) {
    const rad = (deg * Math.PI) / 180;
    j1ArcPts.push(new THREE.Vector3(Math.cos(rad) * 0.52, 0.42 + Math.sin(rad) * 0.52, 0.32));
  }
  const j1ArcMat = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.5,
  });
  const j1ArcLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(j1ArcPts), j1ArcMat);

  const comLineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 1.5, 0),
    new THREE.Vector3(0, 0.01, 0),
  ]);
  const comPlumbMat = new THREE.LineDashedMaterial({
    color: 0xffffff,
    dashSize: 0.05,
    gapSize: 0.04,
    transparent: true,
    opacity: 0.75,
  });
  const comPlumbLine = new THREE.Line(comLineGeo, comPlumbMat);
  comPlumbLine.computeLineDistances();

  const comFloorMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.85,
  });
  const comFloorRing = new THREE.Mesh(new THREE.RingGeometry(0.055, 0.075, 28), comFloorMat);
  comFloorRing.rotation.x = -Math.PI / 2;
  comFloorRing.position.y = 0.008;

  cadGizmoGroup.add(j1AxisGizmo, j2AxisGizmo, j1ArcLine, comPlumbLine, comFloorRing);

  const monoGrid = new THREE.GridHelper(6, 12, 0xffffff, 0xffffff);
  monoGrid.position.set(1.0, 0.002, 0);
  const gridMats = Array.isArray(monoGrid.material) ? monoGrid.material : [monoGrid.material];
  for (const gm of gridMats) {
    gm.transparent = true;
    gm.opacity = 0.14;
  }
  cadGizmoGroup.add(monoGrid);

  let lastCordSig = '';

  const updateRig: BuiltLampRig['updateRig'] = ({
    joints,
    explodeAmount,
    partExplodeFactors,
    optics,
    selectedPartId,
    hoveredPartId,
    showCadGizmos,
    wireframeMode,
  }) => {
    const kin = computeForwardKinematics(joints);
    const stability = computeStabilityAnalysis(kin, BOM_PARTS);

    armKinematicNode.rotation.z = kin.armWorldPitchRad;
    headKinematicNode.rotation.z = (kin.clampedJoints.j2HeadPitchDeg * Math.PI) / 180;
    leftWingHinge.rotation.x = -kin.leftWingRollRad;
    rightWingHinge.rotation.x = kin.rightWingRollRad;

    for (const part of BOM_PARTS) {
      const partFactor = partExplodeFactors?.[part.id] ?? explodeAmount;
      if (part.id === 'opal-diffusers-mcpcb') {
        const dy = part.explodeVector[1] * partFactor;
        const dx = part.explodeVector[0] * partFactor;
        leftDiffuserSub.position.set(dx, dy, 0);
        rightDiffuserSub.position.set(dx, dy, 0);
        continue;
      }
      const grp = partGroups.get(part.id);
      const basePos = partBasePositions.get(part.id);
      if (grp && basePos) {
        grp.position.set(
          basePos.x + part.explodeVector[0] * partFactor,
          basePos.y + part.explodeVector[1] * partFactor,
          basePos.z + part.explodeVector[2] * partFactor
        );
      }
    }

    const cordSig = `${kin.armWorldPitchRad.toFixed(3)}_${kin.headWorldPitchRad.toFixed(3)}_${explodeAmount.toFixed(3)}`;
    if (cordSig !== lastCordSig) {
      lastCordSig = cordSig;
      const ux = Math.cos(kin.headWorldPitchRad);
      const uy = Math.sin(kin.headWorldPitchRad);
      const vx = -Math.sin(kin.headWorldPitchRad);
      const vy = Math.cos(kin.headWorldPitchRad);

      const j2x = kin.j2OriginMm.x * MM;
      const j2y = kin.j2OriginMm.y * MM;

      const p0 = new THREE.Vector3(j2x - 0.3 * ux - 0.22 * vx, j2y - 0.3 * uy - 0.22 * vy, -0.05);
      const armCos = Math.cos(kin.armWorldPitchRad);
      const armSin = Math.sin(kin.armWorldPitchRad);
      const armBackNormalX = -armSin;
      const armBackNormalY = armCos;

      const p1 = new THREE.Vector3(
        p0.x + 0.14 * armBackNormalX - 0.08 * armCos,
        p0.y - 0.22,
        0.04
      );
      const p2 = new THREE.Vector3(
        2.15 * armCos + 0.1 * armBackNormalX,
        0.42 + 2.15 * armSin + 0.1 * armBackNormalY,
        0.14
      );
      const p3 = new THREE.Vector3(
        1.65 * armCos + 0.02 * armBackNormalX,
        0.42 + 1.65 * armSin + 0.02 * armBackNormalY,
        0.18
      );

      const nextCurve = new THREE.CatmullRomCurve3([p0, p1, p2, p3]);
      cordMesh.geometry.dispose();
      cordMesh.geometry = new THREE.TubeGeometry(nextCurve, 24, 0.027, 10, false);

      const cordEdges = partEdgeLines.get('textile-cord-assembly');
      if (cordEdges && cordEdges[0]) {
        cordEdges[0].geometry.dispose();
        cordEdges[0].geometry = new THREE.EdgesGeometry(cordMesh.geometry, 30);
      }

      grommetMesh.position.copy(p0);
      grommetMesh.rotation.z = kin.headWorldPitchRad;
    }

    for (const [partId, mats] of partMaterials.entries()) {
      const isSelected = partId === selectedPartId;
      const isHovered = partId === hoveredPartId;
      const isDiffuser = partId === 'opal-diffusers-mcpcb';

      for (const mat of mats) {
        const std = mat as THREE.MeshPhysicalMaterial;
        const src = std.userData.sourceMaterial as THREE.MeshPhysicalMaterial | undefined;
        if (src && !isDiffuser) {
          std.color.copy(src.color);
          std.roughness = src.roughness;
          std.metalness = src.metalness;
        }
        std.wireframe = wireframeMode;

        if (!isDiffuser) {
          if (isSelected) {
            std.emissive.setHex(0xffffff);
            std.emissiveIntensity = 0.42;
          } else if (isHovered) {
            std.emissive.setHex(0xffffff);
            std.emissiveIntensity = 0.16;
          } else {
            std.emissive.setHex(0x000000);
            std.emissiveIntensity = 0;
          }
        }
      }

      const edges = partEdgeLines.get(partId);
      if (edges) {
        for (const edgeLine of edges) {
          edgeLine.visible = isSelected || isHovered;
          edgeLine.material = isSelected ? selectedEdgeMat : hoveredEdgeMat;
        }
      }
    }

    const emitCol = cctToRgbHex(optics.cctKelvin);
    const dimLevel = optics.powerOn ? optics.dimmerPercent / 100 : 0;

    const headMidX = kin.headSpineMidMm.x * MM;
    const headMidY = kin.headSpineMidMm.y * MM;
    const avgNormX = (kin.leftEmitterNormal.x + kin.rightEmitterNormal.x) * 0.5;
    const avgNormY = (kin.leftEmitterNormal.y + kin.rightEmitterNormal.y) * 0.5;

    taskSpotLight.color.copy(emitCol);
    taskSpotLight.intensity = optics.powerOn ? 0.9 + dimLevel * 5.6 : 0;
    taskSpotLight.angle = Math.min(
      Math.PI * 0.48,
      Math.PI * 0.32 + Math.abs(kin.leftWingRollRad) * 0.65
    );
    taskSpotLight.position.set(headMidX, Math.max(0.25, headMidY - 0.12), 0);
    taskSpotLight.target.position.set(headMidX + avgNormX * 3.0, headMidY + avgNormY * 3.0, 0);

    taskFillPointLight.color.copy(emitCol);
    taskFillPointLight.intensity = optics.powerOn ? 0.45 + dimLevel * 2.1 : 0;
    taskFillPointLight.position.set(headMidX - 0.08, headMidY - 0.05, 0);

    lightPoolMesh.visible = optics.powerOn && dimLevel > 0.02;
    if (lightPoolMesh.visible) {
      const ny = Math.min(-0.2, avgNormY);
      const tHit = -headMidY / ny;
      const poolX = Math.max(-0.5, Math.min(4.2, headMidX + avgNormX * tHit));
      lightPoolMesh.position.set(poolX, 0.001, 0);
      const spreadScale = 1 + Math.max(0, kin.clampedJoints.j3WingSpreadDeg) * 0.02;
      lightPoolMesh.scale.set(1.05, 1, spreadScale);
      lightPoolMat.color.copy(emitCol);
      lightPoolMat.opacity = 0.14 + dimLevel * 0.38;
    }

    cadGizmoGroup.visible = showCadGizmos;
    if (showCadGizmos) {
      j2AxisGizmo.position.set(kin.j2OriginMm.x * MM, kin.j2OriginMm.y * MM, 0);
      const comX = stability.centerOfMassMm.x * MM;
      const comY = stability.centerOfMassMm.y * MM;
      const comZ = stability.centerOfMassMm.z * MM;

      const posAttr = comPlumbLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      posAttr.setXYZ(0, comX, comY, comZ);
      posAttr.setXYZ(1, comX, 0.008, comZ);
      posAttr.needsUpdate = true;
      comPlumbLine.computeLineDistances();

      comFloorRing.position.set(comX, 0.008, comZ);
    }
  };

  const dispose = () => {
    rootGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh || (obj as THREE.LineSegments).isLineSegments) {
        (obj as THREE.Mesh).geometry.dispose();
      }
    });
    for (const mats of partMaterials.values()) {
      for (const m of mats) m.dispose();
    }
    selectedEdgeMat.dispose();
    hoveredEdgeMat.dispose();
    lightPoolGeo.dispose();
    lightPoolMat.dispose();
    lightPoolTex.dispose();
    axisLineMat.dispose();
    j1ArcMat.dispose();
    comPlumbMat.dispose();
    comFloorMat.dispose();
  };

  return {
    rootGroup,
    exportableMeshGroup,
    interactableMeshes,
    partGroups,
    partExportRoots,
    taskSpotLight,
    taskFillPointLight,
    updateRig,
    dispose,
  };
}

// ============================================================================
// 3. 3D STUDIO VIEWPORT COMPONENT (UNIFIED ZERO-AMBIENT STUDIO LIGHTING)
// ============================================================================

type CameraPresetId = 'hero' | 'side' | 'j2' | 'top' | 'low';

interface LampViewportHandle {
  setCameraPreset: (preset: CameraPresetId) => void;
  startAutoAssemble: () => void;
  cancelAutoAssemble: () => void;
  exportBinarySTL: () => void;
  exportPartSTL: (partId: string) => StlPartSummary | null;
  exportAllPartsZip: () => number;
}

interface LampViewport3DProps {
  joints: JointState;
  explodeAmount: number;
  optics: OpticsState;
  finish: FinishPreset;
  selectedPartId: string | null;
  onSelectPart: (partId: string | null) => void;
  showCadGizmos: boolean;
  wireframeMode: boolean;
  activeCameraPreset: CameraPresetId;
  onAssemblyStateChange?: (phase: AssemblyAnimPhase, overallExplode: number) => void;
}

const CAMERA_PRESETS: Record<
  CameraPresetId,
  { label: string; pos: [number, number, number]; target: [number, number, number] }
> = {
  hero: {
    label: 'Hero',
    pos: [5.0, 4.45, 8.65],
    target: [0.95, 1.52, 0.0],
  },
  side: {
    label: 'Side',
    pos: [1.05, 2.25, 9.2],
    target: [1.05, 1.48, 0.0],
  },
  j2: {
    label: 'J2',
    pos: [2.75, 4.15, 3.45],
    target: [0.78, 2.75, 0.02],
  },
  top: {
    label: 'Top',
    pos: [1.15, 8.6, 0.65],
    target: [1.1, 1.35, 0.0],
  },
  low: {
    label: 'Low',
    pos: [4.6, 1.45, 5.1],
    target: [1.05, 1.85, 0.0],
  },
};

const ElytraViewport3D = React.forwardRef<LampViewportHandle, LampViewport3DProps>(
  function ElytraViewport3D(
    {
      joints,
      explodeAmount,
      optics,
      finish,
      selectedPartId,
      onSelectPart,
      showCadGizmos,
      wireframeMode,
      activeCameraPreset,
      onAssemblyStateChange,
    },
    ref
  ) {
    const canvasMountRef = useRef<HTMLDivElement | null>(null);
    const [hoveredPartId, setHoveredPartId] = useState<string | null>(null);
    const [webglLost, setWebglLost] = useState(false);

    const latestPropsRef = useRef({
      joints,
      explodeAmount,
      optics,
      finish,
      selectedPartId,
      hoveredPartId,
      showCadGizmos,
      wireframeMode,
      onSelectPart,
      onAssemblyStateChange,
    });
    latestPropsRef.current = {
      joints,
      explodeAmount,
      optics,
      finish,
      selectedPartId,
      hoveredPartId,
      showCadGizmos,
      wireframeMode,
      onSelectPart,
      onAssemblyStateChange,
    };

    const sceneApiRef = useRef<{
      requestRender: () => void;
      flyToPreset: (preset: CameraPresetId) => void;
      startAutoAssemble: () => void;
      cancelAutoAssemble: () => void;
      exportSTL: () => void;
      exportPartSTL: (partId: string) => StlPartSummary | null;
      exportAllPartsZip: () => number;
      syncImmediateProps: () => void;
    } | null>(null);

    useImperativeHandle(ref, () => ({
      setCameraPreset: (preset: CameraPresetId) => {
        sceneApiRef.current?.flyToPreset(preset);
      },
      startAutoAssemble: () => {
        sceneApiRef.current?.startAutoAssemble();
      },
      cancelAutoAssemble: () => {
        sceneApiRef.current?.cancelAutoAssemble();
      },
      exportBinarySTL: () => {
        sceneApiRef.current?.exportSTL();
      },
      exportPartSTL: (partId: string) => {
        return sceneApiRef.current?.exportPartSTL(partId) ?? null;
      },
      exportAllPartsZip: () => {
        return sceneApiRef.current?.exportAllPartsZip() ?? 0;
      },
    }));

    useEffect(() => {
      const container = canvasMountRef.current;
      if (!container) return;

      const isSoftwareGl = detectSoftwareWebGL();

      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
      configureStudioRenderer(renderer, { isSoftwareGl, enableShadows: false });

      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;
      renderer.setSize(width, height);
      renderer.domElement.className = 'block w-full h-full outline-none cursor-grab active:cursor-grabbing';
      renderer.domElement.setAttribute('data-testid', 'lamp-3d-canvas');
      container.appendChild(renderer.domElement);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setWebglLost(true);
      };
      const handleContextRestored = () => {
        setWebglLost(false);
        requestRender();
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

      const scene = new THREE.Scene();
      const lightingRig = setupStudioEnvironmentAndLights(scene, renderer, {
        isSoftwareGl,
        sceneScale: 1,
        enableShadows: false,
        fogNear: 14,
        fogFar: 34,
      });

      const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 60);
      const initPreset = CAMERA_PRESETS.hero;
      camera.position.set(...initPreset.pos);

      const controls = createStudioOrbitControls(camera, renderer.domElement, {
        isSoftwareGl,
        target: initPreset.target,
        minDistance: 2.2,
        maxDistance: 15.0,
        maxPolarAngle: Math.PI * 0.495,
      });

      const maxAniso = renderer.capabilities.getMaxAnisotropy();
      const matLib = createLampMaterialLibrary(maxAniso, latestPropsRef.current.finish);
      matLib.updateOptics(
        latestPropsRef.current.optics.powerOn,
        latestPropsRef.current.optics.dimmerPercent,
        latestPropsRef.current.optics.cctKelvin
      );

      const lampRig = buildArticulatedLampRig(matLib, false);
      scene.add(lampRig.rootGroup);

      const currentJoints: JointState = { ...latestPropsRef.current.joints };
      let currentExplode = latestPropsRef.current.explodeAmount;
      let targetExplode = currentExplode;
      let prevPropExplode = currentExplode;
      let activeAssembleCfg: AutoAssembleConfig | null = null;
      let assembleStartMs = 0;
      let lastReportedPhase: AssemblyAnimPhase = 'idle';
      let lastReportMs = 0;
      let cameraGlideActive = false;
      const targetCamPos = new THREE.Vector3(...initPreset.pos);
      const targetCamLook = new THREE.Vector3(...initPreset.target);

      lampRig.updateRig({
        joints: currentJoints,
        explodeAmount: currentExplode,
        optics: latestPropsRef.current.optics,
        selectedPartId: latestPropsRef.current.selectedPartId,
        hoveredPartId: latestPropsRef.current.hoveredPartId,
        showCadGizmos: latestPropsRef.current.showCadGizmos,
        wireframeMode: latestPropsRef.current.wireframeMode,
      });

      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }

      let disposed = false;
      let frameId = 0;
      let renderBusy = false;
      let renderDirty = false;
      let lastFrameTime = performance.now();

      function stepDampedKinematics(dt: number, now: number): boolean {
        const p = latestPropsRef.current;
        const lambda = isSoftwareGl ? 18 : 11;
        let moving = false;

        if (p.explodeAmount !== prevPropExplode) {
          prevPropExplode = p.explodeAmount;
          if (!activeAssembleCfg) {
            targetExplode = p.explodeAmount;
          }
        }

        const dampVal = (curr: number, targ: number, eps = 0.015): number => {
          if (Math.abs(curr - targ) <= eps) return targ;
          moving = true;
          return THREE.MathUtils.damp(curr, targ, lambda, dt);
        };

        currentJoints.j1BasePitchDeg = dampVal(currentJoints.j1BasePitchDeg, p.joints.j1BasePitchDeg);
        currentJoints.j2HeadPitchDeg = dampVal(currentJoints.j2HeadPitchDeg, p.joints.j2HeadPitchDeg);
        currentJoints.j3WingSpreadDeg = dampVal(currentJoints.j3WingSpreadDeg, p.joints.j3WingSpreadDeg);
        currentJoints.asymmetricTrimDeg = dampVal(
          currentJoints.asymmetricTrimDeg,
          p.joints.asymmetricTrimDeg
        );

        let activePartFactors: Record<string, number> | null = null;
        if (activeAssembleCfg) {
          const elapsedSec = Math.max(0, (now - assembleStartMs) / 1000);
          const frame = evaluateAutoAssembleTimeline(elapsedSec, activeAssembleCfg);
          currentExplode = frame.overallExplode;
          activePartFactors = frame.done ? null : frame.partExplodeFactors;

          if (frame.done) {
            activeAssembleCfg = null;
            currentExplode = 0;
            targetExplode = 0;
            lastReportedPhase = 'idle';
            lastReportMs = now;
            p.onAssemblyStateChange?.('idle', 0);
          } else {
            moving = true;
            if (frame.phase !== lastReportedPhase || now - lastReportMs >= 125) {
              lastReportedPhase = frame.phase;
              lastReportMs = now;
              p.onAssemblyStateChange?.(frame.phase, frame.overallExplode);
            }
          }
        } else {
          currentExplode = dampVal(currentExplode, targetExplode, 0.002);
        }

        if (cameraGlideActive) {
          camera.position.x = THREE.MathUtils.damp(camera.position.x, targetCamPos.x, lambda, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, targetCamPos.y, lambda, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, targetCamPos.z, lambda, dt);

          controls.target.x = THREE.MathUtils.damp(controls.target.x, targetCamLook.x, lambda, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, targetCamLook.y, lambda, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, targetCamLook.z, lambda, dt);

          if (
            camera.position.distanceTo(targetCamPos) < 0.01 &&
            controls.target.distanceTo(targetCamLook) < 0.01
          ) {
            camera.position.copy(targetCamPos);
            controls.target.copy(targetCamLook);
            cameraGlideActive = false;
          } else {
            moving = true;
          }
        }

        lampRig.updateRig({
          joints: currentJoints,
          explodeAmount: currentExplode,
          partExplodeFactors: activePartFactors,
          optics: p.optics,
          selectedPartId: p.selectedPartId,
          hoveredPartId: p.hoveredPartId,
          showCadGizmos: p.showCadGizmos,
          wireframeMode: p.wireframeMode,
        });

        return moving;
      }

      function requestRender() {
        if (disposed) return;
        if (renderBusy) {
          renderDirty = true;
          return;
        }
        renderBusy = true;
        frameId = requestAnimationFrame((now) => {
          if (disposed) return;
          renderDirty = false;
          const dt = Math.min(0.1, Math.max(0.008, (now - lastFrameTime) / 1000));
          lastFrameTime = now;

          const stillAnimating = stepDampedKinematics(dt, now);
          const controlsMoving = controls.update();
          renderer.render(scene, camera);

          const done = () => {
            renderBusy = false;
            if (!disposed && (renderDirty || stillAnimating || (controls.enableDamping && controlsMoving))) {
              requestRender();
            }
          };

          if (isSoftwareGl) {
            scheduleSoftwareWebGLFrame(
              renderer,
              done,
              (id) => {
                frameId = id;
              },
              () => disposed,
            );
          } else {
            done();
          }
        });
      }

      const handleControlsStart = () => {
        cameraGlideActive = false;
      };
      const handleControlsChange = () => {
        requestRender();
      };
      controls.addEventListener('start', handleControlsStart);
      controls.addEventListener('change', handleControlsChange);

      const raycaster = new THREE.Raycaster();
      const pointerNdc = new THREE.Vector2();
      let downPos = { x: 0, y: 0 };
      let lastHoverCheck = 0;

      const updatePointerNdc = (ev: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      };

      const handlePointerDown = (ev: PointerEvent) => {
        if (ev.button !== 0) return;
        downPos = { x: ev.clientX, y: ev.clientY };
      };

      const handlePointerMove = (ev: PointerEvent) => {
        const now = performance.now();
        if (now - lastHoverCheck < 55) return;
        lastHoverCheck = now;

        updatePointerNdc(ev);
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObjects(lampRig.interactableMeshes, false);
        const hitPart = hits.length > 0 ? (hits[0].object.userData.partId as string) : null;
        if (hitPart !== latestPropsRef.current.hoveredPartId) {
          renderer.domElement.style.cursor = hitPart ? 'pointer' : 'grab';
          setHoveredPartId(hitPart);
        }
      };

      const handlePointerUp = (ev: PointerEvent) => {
        if (ev.button !== 0) return;
        const dist = Math.hypot(ev.clientX - downPos.x, ev.clientY - downPos.y);
        if (dist > 6) return;

        updatePointerNdc(ev);
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObjects(lampRig.interactableMeshes, false);
        const hitPart = hits.length > 0 ? (hits[0].object.userData.partId as string) : null;
        latestPropsRef.current.onSelectPart(
          hitPart === latestPropsRef.current.selectedPartId ? null : hitPart
        );
      };

      renderer.domElement.addEventListener('pointerdown', handlePointerDown);
      renderer.domElement.addEventListener('pointermove', handlePointerMove);
      renderer.domElement.addEventListener('pointerup', handlePointerUp);

      const resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = Math.max(1, entry.contentRect.width);
          const h = Math.max(1, entry.contentRect.height);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
          requestRender();
        }
      });
      resizeObserver.observe(container);

      const buildPartStl = (partId: string) => {
        const partMeta = BOM_PARTS.find((p) => p.id === partId);
        const roots = lampRig.partExportRoots.get(partId);
        if (!partMeta || !roots || roots.length === 0) return null;
        return serializeObjectsToMillimeterSTL({
          partId: partMeta.id,
          partNumber: partMeta.partNumber,
          partName: partMeta.name,
          roots,
          localPartFrame: true,
        });
      };

      sceneApiRef.current = {
        requestRender,
        flyToPreset: (preset: CameraPresetId) => {
          const cfg = CAMERA_PRESETS[preset];
          targetCamPos.set(...cfg.pos);
          targetCamLook.set(...cfg.target);
          cameraGlideActive = true;
          lastFrameTime = performance.now();
          requestRender();
        },
        startAutoAssemble: () => {
          activeAssembleCfg = createAutoAssembleConfig(currentExplode);
          assembleStartMs = performance.now();
          lastFrameTime = assembleStartMs;
          const initialFrame = evaluateAutoAssembleTimeline(0, activeAssembleCfg);
          lastReportedPhase = initialFrame.phase;
          lastReportMs = assembleStartMs;
          latestPropsRef.current.onAssemblyStateChange?.(
            initialFrame.phase,
            initialFrame.overallExplode
          );
          requestRender();
        },
        cancelAutoAssemble: () => {
          if (!activeAssembleCfg) return;
          activeAssembleCfg = null;
          targetExplode = currentExplode;
          lastReportedPhase = 'idle';
          latestPropsRef.current.onAssemblyStateChange?.('idle', currentExplode);
          requestRender();
        },
        exportSTL: () => {
          const fullStl = serializeObjectsToMillimeterSTL({
            partId: 'full-assembly',
            partNumber: 'ELY-K01-ASM',
            partName: 'Articulated_Complete_Assembly_mm',
            roots: [lampRig.exportableMeshGroup],
            localPartFrame: false,
          });
          triggerFileDownload(fullStl.filename, fullStl.buffer, 'application/octet-stream');
        },
        exportPartSTL: (partId: string) => {
          const generated = buildPartStl(partId);
          if (!generated) return null;
          triggerFileDownload(generated.filename, generated.buffer, 'application/octet-stream');
          const { buffer: _buf, ...summary } = generated;
          void _buf;
          return summary;
        },
        exportAllPartsZip: () => {
          const entries: { filename: string; data: Uint8Array }[] = [];
          const manifestLines: string[] = [
            'ELYTRA K-01 SPLIT-HEAD ARTICULATED LAMP — PER-PART 3D STL MANUFACTURING PACK',
            'Units: Millimeters (1.0 = 1.00 mm) | Coordinate System: Z-Up (Zeroed to Z=0.00 mm Build Plate)',
            '---------------------------------------------------------------------------------------------',
            '',
          ];

          for (const part of BOM_PARTS) {
            const stl = buildPartStl(part.id);
            if (!stl) continue;
            entries.push({
              filename: `stl_parts/${stl.filename}`,
              data: new Uint8Array(stl.buffer),
            });
            manifestLines.push(
              `${part.partNumber.padEnd(12)} | Qty ${String(part.qty).padEnd(2)} | ${stl.boundingBoxMm.join(' x ').padEnd(22)} mm | ${String(stl.triangleCount).padStart(5)} tris | ${stl.filename}`
            );
          }

          const encoder = new TextEncoder();
          entries.push({
            filename: '00_STL_PRINT_AND_CAM_MANIFEST.txt',
            data: encoder.encode(manifestLines.join('\n')),
          });
          entries.push({
            filename: 'Elytra_K01_Production_BOM.csv',
            data: encoder.encode(generateBomCSV(BOM_PARTS)),
          });

          const zipBuffer = createStoreZipArchive(entries);
          triggerFileDownload(
            'Elytra_K01_All_12_Parts_STL_Pack.zip',
            zipBuffer,
            'application/zip'
          );
          return entries.length - 2;
        },
        syncImmediateProps: () => {
          matLib.updateFinish(latestPropsRef.current.finish);
          matLib.updateOptics(
            latestPropsRef.current.optics.powerOn,
            latestPropsRef.current.optics.dimmerPercent,
            latestPropsRef.current.optics.cctKelvin
          );
          lastFrameTime = performance.now();
          requestRender();
        },
      };

      requestRender();

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        resizeObserver.disconnect();
        controls.removeEventListener('start', handleControlsStart);
        controls.removeEventListener('change', handleControlsChange);
        renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
        renderer.domElement.removeEventListener('pointermove', handlePointerMove);
        renderer.domElement.removeEventListener('pointerup', handlePointerUp);
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
        controls.dispose();
        lampRig.dispose();
        matLib.dispose();
        lightingRig.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
      };
    }, []);

    useEffect(() => {
      sceneApiRef.current?.syncImmediateProps();
    }, [
      joints,
      explodeAmount,
      optics,
      finish,
      selectedPartId,
      hoveredPartId,
      showCadGizmos,
      wireframeMode,
    ]);

    useEffect(() => {
      sceneApiRef.current?.flyToPreset(activeCameraPreset);
    }, [activeCameraPreset]);

    return (
      <div className="relative w-full h-full select-none bg-black">
        <div ref={canvasMountRef} className="w-full h-full" />
        {webglLost && (
          <div className="absolute inset-0 flex items-center justify-center bg-black p-6 z-20">
            <div className="max-w-sm rounded-[24px] border border-white/20 bg-black p-6 text-center text-white">
              <div className="text-xs font-mono-tabular uppercase tracking-[0.12em]">
                WEBGL PAUSED
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
);

// ============================================================================
// 4. SECONDARY VIEW: PURE MONOCHROME ORTHOGRAPHIC CAD PLATES
// ============================================================================

type PlateFilter = 'all' | 'side' | 'plan';

function TechnicalPlatesView({
  kinematics,
  stability,
  torque,
  selectedPartId,
  onSelectPart,
  onExportDXF,
}: {
  kinematics: KinematicSolution;
  stability: StabilityReport;
  torque: TorqueSpecReport;
  selectedPartId: string | null;
  onSelectPart: (partId: string | null) => void;
  onExportDXF: () => void;
}) {
  const [plateFilter, setPlateFilter] = useState<PlateFilter>('all');

  const S = 1.05;
  const ox = 195;
  const oy = 425;
  const sx = (mm: number) => ox + mm * S;
  const sy = (mm: number) => oy - mm * S;

  const j1x = sx(kinematics.j1OriginMm.x);
  const j1y = sy(kinematics.j1OriginMm.y);
  const j2x = sx(kinematics.j2OriginMm.x);
  const j2y = sy(kinematics.j2OriginMm.y);
  const headUx = Math.cos(kinematics.headWorldPitchRad);
  const headUy = Math.sin(kinematics.headWorldPitchRad);
  const headVx = -Math.sin(kinematics.headWorldPitchRad);
  const headVy = Math.cos(kinematics.headWorldPitchRad);

  const wingRearX = sx(kinematics.j2OriginMm.x - 48 * headUx + 20 * headVx);
  const wingRearY = sy(kinematics.j2OriginMm.y - 48 * headUy + 20 * headVy);
  const wingTipX = sx(kinematics.j2OriginMm.x + 142 * headUx + 20 * headVx);
  const wingTipY = sy(kinematics.j2OriginMm.y + 142 * headUy + 20 * headVy);
  const cowlX = sx(kinematics.cowlCenterMm.x);
  const cowlY = sy(kinematics.cowlCenterMm.y);
  const comX = sx(stability.centerOfMassMm.x);
  const comY = sy(stability.centerOfMassMm.y);

  const px0 = 640;
  const pz0 = 240;
  const ps = 0.72;
  const px = (mm: number) => px0 + mm * ps;
  const pz = (mm: number) => pz0 + mm * ps;

  const isSel = (id: string) => selectedPartId === id;

  const gridLines: React.ReactNode[] = [];
  for (let gx = 0; gx <= 960; gx += 32) {
    gridLines.push(
      <line
        key={`gx-${gx}`}
        x1={gx}
        y1={0}
        x2={gx}
        y2={500}
        stroke="rgba(255,255,255,0.10)"
        strokeWidth={1}
      />
    );
  }
  for (let gy = 0; gy <= 500; gy += 32) {
    gridLines.push(
      <line
        key={`gy-${gy}`}
        x1={0}
        y1={gy}
        x2={960}
        y2={gy}
        stroke="rgba(255,255,255,0.10)"
        strokeWidth={1}
      />
    );
  }

  const viewBox =
    plateFilter === 'side' ? '0 0 560 500' : plateFilter === 'plan' ? '520 0 440 500' : '0 0 960 500';

  return (
    <section
      aria-label="Orthographic Technical Plates"
      className="fixed inset-x-0 top-14 bottom-24 z-10 flex justify-center px-4 sm:px-6 pointer-events-none"
    >
      <div className="pointer-events-auto w-full max-w-5xl h-full rounded-[24px] border border-white/20 bg-black p-5 flex flex-col gap-4 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-3">
          <div className="flex items-center gap-3">
            <span className="rounded-full border border-white/25 px-3 py-1 text-[11px] font-mono-tabular uppercase tracking-[0.1em]">
              ISO 128 PLATES
            </span>
            <span className="text-[11px] font-mono-tabular uppercase tracking-[0.08em] text-white/55">
              H {kinematics.overallHeightMm}MM · REACH {kinematics.forwardReachMm}MM · TILT{' '}
              {stability.criticalTipAngleDeg}° {stability.passesUl153EightDeg ? 'PASS' : 'FAIL'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {(['all', 'side', 'plan'] as PlateFilter[]).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setPlateFilter(f)}
                className={studioPillClass(plateFilter === f)}
              >
                {f.toUpperCase()}
              </button>
            ))}
            <button
              type="button"
              onClick={onExportDXF}
              className={studioPillClass(false)}
            >
              DXF
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 rounded-[18px] border border-white/15 bg-black overflow-hidden">
          <svg
            viewBox={viewBox}
            className="w-full h-full block"
            role="img"
            aria-label="Elytra K-01 orthographic elevation and plan CAD drawings"
          >
            <rect
              x="0.5"
              y="0.5"
              width="959"
              height="499"
              fill="#000000"
              stroke="rgba(255,255,255,0.18)"
              strokeWidth={1}
            />
            {gridLines}

            {plateFilter === 'all' && (
              <line
                x1={550}
                y1={24}
                x2={550}
                y2={476}
                stroke="rgba(255,255,255,0.20)"
                strokeDasharray="4 4"
              />
            )}

            <g>
              <text
                x={28}
                y={34}
                fill="#FFFFFF"
                fontSize="11"
                fontFamily="JetBrains Mono, monospace"
                letterSpacing="1.2"
              >
                FIG 01 · SIDE ELEVATION (1:1 MM)
              </text>

              <line
                x1={60}
                y1={oy}
                x2={520}
                y2={oy}
                stroke="rgba(255,255,255,0.45)"
                strokeWidth={1}
              />

              <rect
                x={sx(-56)}
                y={sy(9)}
                width={112 * S}
                height={9 * S}
                rx={4}
                fill={isSel('sub-base-puck') ? '#FFFFFF' : '#000000'}
                stroke="#FFFFFF"
                strokeWidth={1.6}
                className="cursor-pointer"
                onClick={() => onSelectPart(isSel('sub-base-puck') ? null : 'sub-base-puck')}
              />

              <rect
                x={sx(-26)}
                y={sy(20)}
                width={294 * S}
                height={11 * S}
                rx={3}
                fill={isSel('fork-base-rail') ? '#FFFFFF' : '#000000'}
                stroke="#FFFFFF"
                strokeWidth={1.6}
                className="cursor-pointer"
                onClick={() => onSelectPart(isSel('fork-base-rail') ? null : 'fork-base-rail')}
              />

              <line
                x1={j1x}
                y1={j1y}
                x2={j2x}
                y2={j2y}
                stroke="#FFFFFF"
                strokeWidth={isSel('twin-strut-arm') ? 22 : 18}
                strokeLinecap="round"
                className="cursor-pointer"
                onClick={() => onSelectPart(isSel('twin-strut-arm') ? null : 'twin-strut-arm')}
              />
              {!isSel('twin-strut-arm') && (
                <line
                  x1={j1x}
                  y1={j1y}
                  x2={j2x}
                  y2={j2y}
                  stroke="#000000"
                  strokeWidth={14}
                  strokeLinecap="round"
                  className="pointer-events-none"
                />
              )}
              <line
                x1={j1x + (j2x - j1x) * 0.14}
                y1={j1y + (j2y - j1y) * 0.14}
                x2={j1x + (j2x - j1x) * 0.86}
                y2={j1y + (j2y - j1y) * 0.86}
                stroke={isSel('twin-strut-arm') ? '#000000' : 'rgba(255,255,255,0.65)'}
                strokeWidth={2}
                strokeLinecap="round"
                className="pointer-events-none"
              />

              <circle
                cx={cowlX}
                cy={cowlY}
                r={26}
                fill={isSel('rear-cowl-driver') ? '#FFFFFF' : '#000000'}
                stroke="#FFFFFF"
                strokeWidth={1.6}
                className="cursor-pointer"
                onClick={() => onSelectPart(isSel('rear-cowl-driver') ? null : 'rear-cowl-driver')}
              />

              <line
                x1={wingRearX}
                y1={wingRearY}
                x2={wingTipX}
                y2={wingTipY}
                stroke="#FFFFFF"
                strokeWidth={isSel('wing-shade-left') || isSel('wing-shade-right') ? 10 : 6}
                strokeLinecap="round"
                className="cursor-pointer"
                onClick={() => onSelectPart(isSel('wing-shade-left') ? null : 'wing-shade-left')}
              />

              <line
                x1={wingRearX + (wingTipX - wingRearX) * 0.25}
                y1={wingRearY + (wingTipY - wingRearY) * 0.25 + 10}
                x2={wingRearX + (wingTipX - wingRearX) * 0.82}
                y2={wingRearY + (wingTipY - wingRearY) * 0.82 + 10}
                stroke="#FFFFFF"
                strokeWidth={isSel('opal-diffusers-mcpcb') ? 12 : 8}
                strokeDasharray={isSel('opal-diffusers-mcpcb') ? undefined : '5 3'}
                strokeLinecap="round"
                className="cursor-pointer"
                onClick={() =>
                  onSelectPart(isSel('opal-diffusers-mcpcb') ? null : 'opal-diffusers-mcpcb')
                }
              />

              <circle
                cx={j1x}
                cy={j1y}
                r={15}
                fill={isSel('j1-bronze-hub') ? '#FFFFFF' : '#000000'}
                stroke="#FFFFFF"
                strokeWidth={1.8}
                className="cursor-pointer"
                onClick={() => onSelectPart(isSel('j1-bronze-hub') ? null : 'j1-bronze-hub')}
              />
              <circle
                cx={j2x}
                cy={j2y}
                r={16}
                fill={isSel('j2-bronze-hub') ? '#FFFFFF' : '#000000'}
                stroke="#FFFFFF"
                strokeWidth={1.8}
                className="cursor-pointer"
                onClick={() => onSelectPart(isSel('j2-bronze-hub') ? null : 'j2-bronze-hub')}
              />

              <line
                x1={comX}
                y1={comY}
                x2={comX}
                y2={oy}
                stroke="rgba(255,255,255,0.55)"
                strokeDasharray="3 3"
              />
              <circle cx={comX} cy={comY} r={4} fill="#FFFFFF" />

              <line
                x1={84}
                y1={sy(kinematics.overallHeightMm)}
                x2={84}
                y2={oy}
                stroke="rgba(255,255,255,0.55)"
              />
              <line
                x1={78}
                y1={sy(kinematics.overallHeightMm)}
                x2={90}
                y2={sy(kinematics.overallHeightMm)}
                stroke="#FFFFFF"
              />
              <line x1={78} y1={oy} x2={90} y2={oy} stroke="#FFFFFF" />
              <text
                x={34}
                y={(oy + sy(kinematics.overallHeightMm)) / 2}
                fill="#FFFFFF"
                fontSize="11"
                fontFamily="JetBrains Mono, monospace"
              >
                {kinematics.overallHeightMm}
              </text>

              <text
                x={28}
                y={474}
                fill="rgba(255,255,255,0.65)"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                J1 {kinematics.clampedJoints.j1BasePitchDeg.toFixed(0)}° ({torque.j1DesignHoldTorqueNm}
                N·M) · J2 {kinematics.clampedJoints.j2HeadPitchDeg.toFixed(0)}° (
                {torque.j2DesignHoldTorqueNm}N·M) · CoM ({stability.centerOfMassMm.x},{' '}
                {stability.centerOfMassMm.y})MM
              </text>
            </g>

            <g>
              <text
                x={576}
                y={34}
                fill="#FFFFFF"
                fontSize="11"
                fontFamily="JetBrains Mono, monospace"
                letterSpacing="1.2"
              >
                FIG 02 · TOP PLAN &amp; KEYWAY
              </text>

              <rect
                x={px(-26)}
                y={pz(-34)}
                width={294 * ps}
                height={68 * ps}
                rx={8}
                fill={isSel('fork-base-rail') ? '#FFFFFF' : '#000000'}
                stroke="#FFFFFF"
                strokeWidth={1.4}
                className="cursor-pointer"
                onClick={() => onSelectPart(isSel('fork-base-rail') ? null : 'fork-base-rail')}
              />
              <rect
                x={px(46)}
                y={pz(-14)}
                width={222 * ps}
                height={28 * ps}
                rx={6}
                fill="#000000"
                stroke="#FFFFFF"
                strokeWidth={1.1}
              />

              <rect
                x={px(kinematics.j2OriginMm.x - 48)}
                y={pz(5)}
                width={190 * ps}
                height={68 * ps}
                rx={22}
                fill={isSel('wing-shade-left') ? '#FFFFFF' : '#000000'}
                stroke="#FFFFFF"
                strokeWidth={1.6}
                className="cursor-pointer"
                onClick={() => onSelectPart(isSel('wing-shade-left') ? null : 'wing-shade-left')}
              />
              <rect
                x={px(kinematics.j2OriginMm.x + 28)}
                y={pz(30)}
                width={34 * ps}
                height={18 * ps}
                fill={isSel('wing-shade-left') ? '#000000' : '#FFFFFF'}
              />

              <rect
                x={px(kinematics.j2OriginMm.x - 48)}
                y={pz(-73)}
                width={190 * ps}
                height={68 * ps}
                rx={22}
                fill={isSel('wing-shade-right') ? '#FFFFFF' : '#000000'}
                stroke="#FFFFFF"
                strokeWidth={1.6}
                className="cursor-pointer"
                onClick={() => onSelectPart(isSel('wing-shade-right') ? null : 'wing-shade-right')}
              />

              {selectedPartId && (
                <g transform="translate(576, 434)">
                  <rect x={0} y={0} width={356} height={32} rx={16} fill="#FFFFFF" />
                  <text
                    x={16}
                    y={20}
                    fill="#000000"
                    fontSize="11"
                    fontFamily="JetBrains Mono, monospace"
                    fontWeight="600"
                  >
                    {BOM_PARTS.find((b) => b.id === selectedPartId)?.partNumber} ·{' '}
                    {BOM_PARTS.find((b) => b.id === selectedPartId)?.dimensionsMm}
                  </text>
                </g>
              )}
            </g>
          </svg>
        </div>
      </div>
    </section>
  );
}

// ============================================================================
// 5. SECONDARY VIEW: PURE MONOCHROME BOM & ENGINEERING SPECS
// ============================================================================

function EngineeringSpecsView({
  stability,
  torque,
  photometrics,
  selectedPartId,
  onSelectPart,
  onInspectIn3D,
  onExportPartSTL,
  onExportAllZip,
  onExportBomCsv,
  onExportSpecJson,
}: {
  stability: StabilityReport;
  torque: TorqueSpecReport;
  photometrics: PhotometricReport;
  selectedPartId: string | null;
  onSelectPart: (partId: string | null) => void;
  onInspectIn3D: (partId: string) => void;
  onExportPartSTL: (partId: string) => void;
  onExportAllZip: () => void;
  onExportBomCsv: () => void;
  onExportSpecJson: () => void;
}) {
  const totalCost = useMemo(
    () => BOM_PARTS.reduce((acc, p) => acc + p.unitCostUsd * p.qty, 0),
    []
  );

  return (
    <section
      aria-label="Engineering Specifications and Bill of Materials"
      className="fixed inset-x-0 top-14 bottom-24 z-10 flex justify-center px-4 sm:px-6 pointer-events-none"
    >
      <div className="pointer-events-auto w-full max-w-5xl h-full rounded-[24px] border border-white/20 bg-black p-5 flex flex-col gap-4 overflow-hidden">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-b border-white/15 pb-4">
          <div className="rounded-[16px] border border-white/15 px-3.5 py-2.5">
            <div className="text-[10px] font-mono-tabular uppercase tracking-[0.1em] text-white/55">
              TOTAL MASS / BOM
            </div>
            <div className="mt-1 text-sm font-mono-tabular text-white">
              {(stability.totalMassGrams / 1000).toFixed(2)} KG · ${totalCost.toFixed(0)}
            </div>
          </div>
          <div className="rounded-[16px] border border-white/15 px-3.5 py-2.5">
            <div className="text-[10px] font-mono-tabular uppercase tracking-[0.1em] text-white/55">
              UL 153 8° TILT
            </div>
            <div className="mt-1 text-sm font-mono-tabular text-white">
              {stability.criticalTipAngleDeg}° · {stability.passesUl153EightDeg ? 'PASS' : 'FAIL'}
            </div>
          </div>
          <div className="rounded-[16px] border border-white/15 px-3.5 py-2.5">
            <div className="text-[10px] font-mono-tabular uppercase tracking-[0.1em] text-white/55">
              FRICTION TORQUE SF
            </div>
            <div className="mt-1 text-sm font-mono-tabular text-white">
              J1 {torque.j1SafetyFactor}× · J2 {torque.j2SafetyFactor}×
            </div>
          </div>
          <div className="rounded-[16px] border border-white/15 px-3.5 py-2.5">
            <div className="text-[10px] font-mono-tabular uppercase tracking-[0.1em] text-white/55">
              OPTICS / GLARE
            </div>
            <div className="mt-1 text-sm font-mono-tabular text-white">
              {photometrics.peakDeskLux} LX · UGR {photometrics.ugrGlareIndex}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] font-mono-tabular uppercase tracking-[0.1em] text-white/55">
            12 PRODUCTION SUB-ASSEMBLIES · 1:1 MM Z-UP STL
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onExportAllZip} className={studioPillClass(true)}>
              ZIP 12 STL
            </button>
            <button type="button" onClick={onExportBomCsv} className={studioPillClass(false)}>
              BOM CSV
            </button>
            <button type="button" onClick={onExportSpecJson} className={studioPillClass(false)}>
              SPEC JSON
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto studio-scroll divide-y divide-white/15 border-t border-white/15">
          {BOM_PARTS.map((part) => {
            const active = selectedPartId === part.id;
            return (
              <div
                key={part.id}
                onClick={() => onSelectPart(active ? null : part.id)}
                className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 py-2.5 px-3 transition-colors cursor-pointer ${
                  active ? 'bg-white text-black' : 'bg-black text-white hover:bg-white/5'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono-tabular text-[11px] uppercase tracking-[0.08em] shrink-0">
                      {part.partNumber}
                    </span>
                    <span className="text-xs font-medium truncate">{part.name}</span>
                  </div>
                  <div
                    className={`mt-0.5 text-[11px] font-mono-tabular truncate ${
                      active ? 'text-black/70' : 'text-white/55'
                    }`}
                  >
                    {part.material} · {part.dimensionsMm} · {part.qty}× ·{' '}
                    {part.unitMassGrams * part.qty}G
                  </div>
                </div>
                <div
                  className="flex items-center gap-1.5 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => onInspectIn3D(part.id)}
                    className={`rounded-full px-3 py-1 text-[11px] font-mono-tabular uppercase tracking-[0.08em] transition-colors cursor-pointer ${
                      active
                        ? 'border border-black/30 bg-white text-black hover:border-black'
                        : 'border border-white/25 bg-black text-white hover:border-white/60'
                    }`}
                  >
                    3D
                  </button>
                  <button
                    type="button"
                    onClick={() => onExportPartSTL(part.id)}
                    className={`rounded-full px-3 py-1 text-[11px] font-mono-tabular uppercase tracking-[0.08em] transition-colors cursor-pointer ${
                      active
                        ? 'bg-black text-white'
                        : 'border border-white/25 bg-black text-white hover:border-white/60'
                    }`}
                  >
                    STL
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

// ============================================================================
// 6. MAIN ELYTRA K-01 STUDIO COMPONENT (UNIFIED WITH MULTI-LAMP STUDIO)
// ============================================================================

type WorkspaceMode = 'studio' | 'plates' | 'specs';

interface ElytraLampStudioProps {
  activeLampId: LampId;
  onSelectLamp: (id: LampId) => void;
}

export function ElytraLampStudio({ activeLampId, onSelectLamp }: ElytraLampStudioProps) {
  const viewportRef = useRef<LampViewportHandle | null>(null);

  const [mode, setMode] = useState<WorkspaceMode>('studio');
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [joints, setJoints] = useState<JointState>({ ...KINEMATIC_PRESETS[0].joints });
  const [activePoseId, setActivePoseId] = useState<string>(KINEMATIC_PRESETS[0].id);
  const [explodeAmount, setExplodeAmount] = useState<number>(0);
  const [assemblyPhase, setAssemblyPhase] = useState<AssemblyAnimPhase>('idle');
  const [optics, setOptics] = useState<OpticsState>({
    powerOn: true,
    dimmerPercent: 90,
    cctKelvin: 2800,
    showLightCone: false,
  });
  const [finish, setFinish] = useState<FinishPreset>(FINISH_PRESETS[0]);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [activeCamera, setActiveCamera] = useState<CameraPresetId>('hero');
  const [cadWireMode, setCadWireMode] = useState<boolean>(false);

  const kinematics = useMemo(() => computeForwardKinematics(joints), [joints]);
  const stability = useMemo(() => computeStabilityAnalysis(kinematics, BOM_PARTS), [kinematics]);
  const torque = useMemo(() => computeFrictionTorqueSpec(kinematics, BOM_PARTS), [kinematics]);
  const photometrics = useMemo(
    () => computePhotometrics(kinematics, optics),
    [kinematics, optics]
  );

  const selectedPartIndex = useMemo(
    () => (selectedPartId ? BOM_PARTS.findIndex((p) => p.id === selectedPartId) : -1),
    [selectedPartId]
  );
  const selectedPart = selectedPartIndex >= 0 ? BOM_PARTS[selectedPartIndex] : null;

  const handleSelectPartFrom3D = useCallback((partId: string | null) => {
    setSelectedPartId(partId);
    if (partId) {
      setDrawerOpen(true);
    }
  }, []);

  const handleStepPart = useCallback(
    (delta: -1 | 1) => {
      const idx = selectedPartIndex >= 0 ? selectedPartIndex : 0;
      const next = (idx + delta + BOM_PARTS.length) % BOM_PARTS.length;
      setSelectedPartId(BOM_PARTS[next].id);
    },
    [selectedPartIndex]
  );

  const handleAssemblyStateChange = useCallback(
    (phase: AssemblyAnimPhase, overallExplode: number) => {
      setAssemblyPhase((prev) => (prev === phase ? prev : phase));
      if (phase === 'idle') {
        setExplodeAmount(overallExplode);
      }
    },
    []
  );

  const handleAutoAssemble = useCallback(() => {
    setMode('studio');
    viewportRef.current?.startAutoAssemble();
  }, []);

  const handleSelectPreset = useCallback((preset: KinematicPreset) => {
    setActivePoseId(preset.id);
    setJoints({ ...preset.joints });
  }, []);

  const handleUpdateJoint = useCallback((patch: Partial<JointState>) => {
    setActivePoseId('custom');
    setJoints((prev) => ({ ...prev, ...patch }));
  }, []);

  const handlePrimaryDownload = useCallback(() => {
    if (selectedPartId) {
      viewportRef.current?.exportPartSTL(selectedPartId);
    } else {
      viewportRef.current?.exportAllPartsZip();
    }
  }, [selectedPartId]);

  const handleExportDXF = useCallback(() => {
    triggerFileDownload(
      'Elytra_K01_CNC_FlatPattern_mm.dxf',
      generateFlatPatternDXF(),
      'application/dxf'
    );
  }, []);

  const handleExportBomCsv = useCallback(() => {
    triggerFileDownload('Elytra_K01_Production_BOM.csv', generateBomCSV(BOM_PARTS), 'text/csv');
  }, []);

  const handleExportSpecJson = useCallback(() => {
    triggerFileDownload(
      'Elytra_K01_Engineering_Spec.json',
      generateEngineeringSpecJSON(kinematics.clampedJoints, optics, finish),
      'application/json'
    );
  }, [kinematics.clampedJoints, optics, finish]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'h' || e.key === 'H') {
        setDrawerOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        if (selectedPartId) {
          setSelectedPartId(null);
        } else if (mode !== 'studio') {
          setMode('studio');
        } else if (drawerOpen) {
          setDrawerOpen(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedPartId, mode, drawerOpen]);

  const isAnimating = assemblyPhase !== 'idle';
  const statusTag = stability.passesUl153EightDeg ? 'PASS' : 'FAIL';
  const metaText = selectedPart
    ? `${selectedPart.partNumber} · ${selectedPart.unitMassGrams * selectedPart.qty}G`
    : isAnimating
      ? assemblyPhase.toUpperCase()
      : `${BOM_PARTS.length} PARTS · ${statusTag}`;

  return (
    <main
      className="relative w-screen h-screen overflow-hidden bg-black text-white"
      data-mode={mode}
      data-assembly-state={assemblyPhase}
      data-drawer-open={drawerOpen ? 'true' : 'false'}
    >
      {mode === 'studio' && (
        <StudioTitleOverlay
          title="Elytra K01"
          widthMm={kinematics.forwardReachMm}
          depthMm={146}
          heightMm={kinematics.overallHeightMm}
          partCount={BOM_PARTS.length}
        />
      )}

      <div
        className={
          mode === 'studio'
            ? 'w-full h-full'
            : 'invisible pointer-events-none absolute inset-0 -z-10'
        }
      >
        <ElytraViewport3D
          ref={viewportRef}
          joints={kinematics.clampedJoints}
          explodeAmount={explodeAmount}
          optics={optics}
          finish={finish}
          selectedPartId={selectedPartId}
          onSelectPart={handleSelectPartFrom3D}
          showCadGizmos={cadWireMode}
          wireframeMode={cadWireMode}
          activeCameraPreset={activeCamera}
          onAssemblyStateChange={handleAssemblyStateChange}
        />
      </div>

      {mode === 'plates' && (
        <TechnicalPlatesView
          kinematics={kinematics}
          stability={stability}
          torque={torque}
          selectedPartId={selectedPartId}
          onSelectPart={setSelectedPartId}
          onExportDXF={handleExportDXF}
        />
      )}

      {mode === 'specs' && (
        <EngineeringSpecsView
          stability={stability}
          torque={torque}
          photometrics={photometrics}
          selectedPartId={selectedPartId}
          onSelectPart={setSelectedPartId}
          onInspectIn3D={(partId) => {
            setSelectedPartId(partId);
            setMode('studio');
            setDrawerOpen(true);
            if (explodeAmount < 0.35) {
              setExplodeAmount(0.45);
            }
          }}
          onExportPartSTL={(partId) => {
            viewportRef.current?.exportPartSTL(partId);
          }}
          onExportAllZip={() => {
            viewportRef.current?.exportAllPartsZip();
          }}
          onExportBomCsv={handleExportBomCsv}
          onExportSpecJson={handleExportSpecJson}
        />
      )}

      <StudioCapsule
        activeLampId={activeLampId}
        onSelectLamp={onSelectLamp}
        metaText={metaText}
        expanded={drawerOpen}
        onToggleExpanded={() => setDrawerOpen((prev) => !prev)}
        onDownload={handlePrimaryDownload}
        downloadLabel={
          selectedPart
            ? `Download ${selectedPart.partNumber} STL`
            : 'Download all 12 STL parts ZIP'
        }
        downloadTitle={
          selectedPart
            ? `Download ${selectedPart.partNumber} STL`
            : 'Download all 12 STL parts ZIP'
        }
      >
        {selectedPart ? (
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-white">{selectedPart.name}</div>
                <div className="text-[11px] font-mono-tabular text-white/55 mt-0.5">
                  {selectedPart.subsystem.toUpperCase()} · QTY {selectedPart.qty} ·{' '}
                  {selectedPart.unitMassGrams * selectedPart.qty}G · $
                  {(selectedPart.unitCostUsd * selectedPart.qty).toFixed(2)}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleStepPart(-1)}
                  aria-label="Previous part"
                  title="Previous part"
                  className="h-7 w-7 rounded-full border border-white/25 bg-black text-white flex items-center justify-center hover:border-white/60 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" strokeWidth={1.8} />
                </button>
                <button
                  type="button"
                  onClick={() => handleStepPart(1)}
                  aria-label="Next part"
                  title="Next part"
                  className="h-7 w-7 rounded-full border border-white/25 bg-black text-white flex items-center justify-center hover:border-white/60 cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.8} />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPartId(null)}
                  aria-label="Clear selected part"
                  title="Clear selected part (Esc)"
                  className="h-7 w-7 rounded-full border border-white/25 bg-black text-white flex items-center justify-center hover:border-white/60 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.8} />
                </button>
              </div>
            </div>

            <div className="space-y-1.5 border-t border-white/15 pt-2.5 text-[11px] font-mono-tabular">
              <div className="flex items-baseline gap-3">
                <span className="w-16 shrink-0 uppercase tracking-[0.09em] text-white/55">
                  ALLOY
                </span>
                <span className="text-white truncate">{selectedPart.material}</span>
              </div>
              <div className="flex items-baseline gap-3">
                <span className="w-16 shrink-0 uppercase tracking-[0.09em] text-white/55">
                  PROCESS
                </span>
                <span className="text-white truncate">{selectedPart.process}</span>
              </div>
              <div className="flex items-baseline gap-3">
                <span className="w-16 shrink-0 uppercase tracking-[0.09em] text-white/55">TOL</span>
                <span className="text-white truncate">{selectedPart.tolerance}</span>
              </div>
            </div>

            <div className="pt-2.5 border-t border-white/15">
              <StudioSlider
                id="elytra-part-explode"
                label="Explode"
                displayValue={`${Math.round(explodeAmount * 100)}%`}
                min={0}
                max={100}
                step={1}
                value={Math.round(explodeAmount * 100)}
                onChange={(v) => {
                  viewportRef.current?.cancelAutoAssemble();
                  setExplodeAmount(v / 100);
                }}
              />
            </div>

            <div className="pt-2.5 border-t border-white/15 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => viewportRef.current?.exportPartSTL(selectedPart.id)}
                  className={studioPillClass(true)}
                >
                  Export STL
                </button>
                <button
                  type="button"
                  onClick={handleAutoAssemble}
                  disabled={isAnimating}
                  className={`${studioPillClass(false)} disabled:opacity-50`}
                >
                  Assemble
                </button>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPartId(null)}
                className={studioPillClass(false)}
              >
                All Controls
              </button>
            </div>
          </div>
        ) : (
          <>
            <StudioControlRow label="View">
              {(
                [
                  ['studio', 'Studio'],
                  ['plates', 'Plates'],
                  ['specs', 'Specs'],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={studioPillClass(mode === m)}
                >
                  {label}
                </button>
              ))}
            </StudioControlRow>

            <StudioControlRow label="Pose">
              {KINEMATIC_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset)}
                  className={studioPillClass(activePoseId === preset.id)}
                >
                  {preset.shortLabel}
                </button>
              ))}
              <button
                type="button"
                onClick={handleAutoAssemble}
                disabled={isAnimating}
                className={`${studioPillClass(isAnimating)} disabled:opacity-70`}
              >
                Assemble
              </button>
            </StudioControlRow>

            <StudioControlRow label="Cam">
              {(Object.keys(CAMERA_PRESETS) as CameraPresetId[]).map((camId) => (
                <button
                  key={camId}
                  type="button"
                  onClick={() => {
                    setMode('studio');
                    setActiveCamera(camId);
                    viewportRef.current?.setCameraPreset(camId);
                  }}
                  className={studioPillClass(activeCamera === camId)}
                >
                  {CAMERA_PRESETS[camId].label}
                </button>
              ))}
            </StudioControlRow>

            <StudioControlRow label="Finish">
              {FINISH_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setFinish(preset)}
                  className={studioPillClass(finish.id === preset.id)}
                >
                  {preset.shortLabel}
                </button>
              ))}
            </StudioControlRow>

            <div className="space-y-2">
              <StudioSwitchRow
                label="Lamp Light"
                checked={optics.powerOn}
                onToggle={() => setOptics((prev) => ({ ...prev, powerOn: !prev.powerOn }))}
              />
              <StudioSwitchRow
                label="CAD Wireframe"
                checked={cadWireMode}
                onToggle={() => setCadWireMode((prev) => !prev)}
              />
            </div>

            <div className="grid grid-cols-2 gap-x-5 gap-y-3 border-t border-white/15 pt-3.5">
              <StudioSlider
                id="elytra-explode"
                label="Explode"
                displayValue={`${Math.round(explodeAmount * 100)}%`}
                min={0}
                max={100}
                step={1}
                value={Math.round(explodeAmount * 100)}
                onChange={(v) => {
                  viewportRef.current?.cancelAutoAssemble();
                  setExplodeAmount(v / 100);
                }}
              />

              <StudioSlider
                id="elytra-j1"
                label="J1 Pitch"
                displayValue={`${Math.round(kinematics.clampedJoints.j1BasePitchDeg)}°`}
                min={10}
                max={112}
                step={1}
                value={Math.round(kinematics.clampedJoints.j1BasePitchDeg)}
                onChange={(v) => handleUpdateJoint({ j1BasePitchDeg: v })}
              />

              <StudioSlider
                id="elytra-j2"
                label="J2 Head"
                displayValue={`${Math.round(kinematics.clampedJoints.j2HeadPitchDeg)}°`}
                min={-128}
                max={24}
                step={1}
                value={Math.round(kinematics.clampedJoints.j2HeadPitchDeg)}
                onChange={(v) => handleUpdateJoint({ j2HeadPitchDeg: v })}
              />

              <StudioSlider
                id="elytra-wings"
                label="Wings"
                displayValue={`${Math.round(kinematics.clampedJoints.j3WingSpreadDeg)}°`}
                min={-18}
                max={38}
                step={1}
                value={Math.round(kinematics.clampedJoints.j3WingSpreadDeg)}
                onChange={(v) => handleUpdateJoint({ j3WingSpreadDeg: v })}
              />

              <StudioSlider
                id="elytra-dimmer"
                label="Dimmer"
                displayValue={`${optics.dimmerPercent}%`}
                min={5}
                max={100}
                step={1}
                value={optics.dimmerPercent}
                onChange={(v) =>
                  setOptics((prev) => ({
                    ...prev,
                    powerOn: true,
                    dimmerPercent: v,
                  }))
                }
              />

              <StudioSlider
                id="elytra-cct"
                label="CCT"
                displayValue={`${optics.cctKelvin}K`}
                min={2700}
                max={4500}
                step={100}
                value={optics.cctKelvin}
                onChange={(v) =>
                  setOptics((prev) => ({
                    ...prev,
                    cctKelvin: v,
                  }))
                }
              />
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-white/15 pt-3">
              <span className="text-[11px] uppercase tracking-[0.09em] text-white/55">Export</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => viewportRef.current?.exportAllPartsZip()}
                  className={studioPillClass(true)}
                >
                  ZIP 12 STL
                </button>
                <button
                  type="button"
                  onClick={() => viewportRef.current?.exportBinarySTL()}
                  className={studioPillClass(false)}
                >
                  Full STL
                </button>
                <button type="button" onClick={handleExportDXF} className={studioPillClass(false)}>
                  DXF
                </button>
                <button
                  type="button"
                  onClick={handleExportBomCsv}
                  className={studioPillClass(false)}
                >
                  BOM
                </button>
                <button
                  type="button"
                  onClick={handleExportSpecJson}
                  className={studioPillClass(false)}
                >
                  JSON
                </button>
              </div>
            </div>
          </>
        )}
      </StudioCapsule>
    </main>
  );
}

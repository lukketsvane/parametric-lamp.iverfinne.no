import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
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
import { triggerDataDownload } from '../utils/studioUtils';
import type { LampId } from './types';
import {
  SLUSE_LACQUER_PRESETS,
  SLUSE_PART_COUNT,
  SLUSE_POSE_PRESETS,
  computeSluseEnvelopeMm,
  computeSlusePose,
  serializeSluseLampToStl,
  type SluseLacquerPreset,
} from './sluseEngine';

// ============================================================================
// 1. PROCEDURAL TEXTURES & GEOMETRY HELPERS (SLUSE × UTTREKK)
// ============================================================================

function makeCanvas(
  w: number,
  h: number,
  draw: (g: CanvasRenderingContext2D, w: number, h: number) => void
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (ctx) draw(ctx, w, h);
  return c;
}

function makeCanvasTexture(
  c: HTMLCanvasElement,
  srgb: boolean,
  maxAnisotropy: number,
  rep?: [number, number]
): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, maxAnisotropy);
  if (rep) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rep[0], rep[1]);
  }
  return t;
}

function rrPath<T extends THREE.Path>(
  P: T,
  w: number,
  h: number,
  r: number,
  cx: number,
  cy: number
): T {
  const x = cx - w / 2;
  const y = cy - h / 2;
  P.moveTo(x + r, y);
  P.lineTo(x + w - r, y);
  P.quadraticCurveTo(x + w, y, x + w, y + r);
  P.lineTo(x + w, y + h - r);
  P.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  P.lineTo(x + r, y + h);
  P.quadraticCurveTo(x, y + h, x, y + h - r);
  P.lineTo(x, y + r);
  P.quadraticCurveTo(x, y, x + r, y);
  return P;
}

function smoothSides(g: THREE.ExtrudeGeometry, creaseDeg: number): THREE.ExtrudeGeometry {
  const grp = g.groups && g.groups[1];
  if (!grp) return g;
  const posAttr = g.getAttribute('position');
  const nrmAttr = g.getAttribute('normal');
  if (!posAttr || !nrmAttr) return g;
  const pos = posAttr.array as Float32Array;
  const nrm = nrmAttr.array as Float32Array;
  const src = nrm.slice();
  const cosC = Math.cos((creaseDeg * Math.PI) / 180);
  const map: Record<string, number[]> = {};

  for (let i = grp.start; i < grp.start + grp.count; i++) {
    const key = `${Math.round(pos[3 * i] * 1000)},${Math.round(pos[3 * i + 1] * 1000)},${Math.round(pos[3 * i + 2] * 1000)}`;
    if (!map[key]) map[key] = [];
    map[key].push(i);
  }

  for (const key in map) {
    const ids = map[key];
    for (let i = 0; i < ids.length; i++) {
      const a = ids[i];
      const ax = src[3 * a];
      const ay = src[3 * a + 1];
      const az = src[3 * a + 2];
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let j = 0; j < ids.length; j++) {
        const c = ids[j];
        const cx = src[3 * c];
        const cy = src[3 * c + 1];
        const cz = src[3 * c + 2];
        if (ax * cx + ay * cy + az * cz >= cosC) {
          sx += cx;
          sy += cy;
          sz += cz;
        }
      }
      const l = Math.hypot(sx, sy, sz) || 1;
      nrm[3 * a] = sx / l;
      nrm[3 * a + 1] = sy / l;
      nrm[3 * a + 2] = sz / l;
    }
  }
  nrmAttr.needsUpdate = true;
  return g;
}

function barX(
  w: number,
  h: number,
  r: number,
  cy: number,
  x0: number,
  len: number,
  bevel: number,
  holeInset?: number
): THREE.ExtrudeGeometry {
  const sh = rrPath(new THREE.Shape(), w, h, r, 0, cy);
  if (holeInset) {
    sh.holes.push(
      rrPath(
        new THREE.Path(),
        w - 2 * holeInset,
        h - 2 * holeInset,
        Math.max(0.05, r - holeInset),
        0,
        cy
      )
    );
  }
  const b = bevel || 0;
  const g = new THREE.ExtrudeGeometry(sh, {
    depth: len - 2 * b,
    bevelEnabled: b > 0,
    bevelThickness: b,
    bevelSize: b * 0.8,
    bevelOffset: -b * 0.8,
    bevelSegments: 3,
    curveSegments: 10,
  });
  g.translate(0, 0, b);
  g.rotateY(Math.PI / 2);
  g.translate(x0, 0, 0);
  return smoothSides(g, 42);
}

function plateY(
  len: number,
  wz: number,
  r: number,
  x0: number,
  y0: number,
  t: number,
  bevel: number
): THREE.ExtrudeGeometry {
  const sh = rrPath(new THREE.Shape(), len, wz, r, x0 + len / 2, 0);
  const b = bevel || 0;
  const g = new THREE.ExtrudeGeometry(sh, {
    depth: t - 2 * b,
    bevelEnabled: b > 0,
    bevelThickness: b,
    bevelSize: b * 0.8,
    bevelOffset: -b * 0.8,
    bevelSegments: 3,
    curveSegments: 12,
  });
  g.translate(0, 0, b);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  return smoothSides(g, 42);
}

type SluseCameraPreset = 'hero' | 'side' | 'front' | 'top';

const SLUSE_CAMERA_PRESETS: Record<
  SluseCameraPreset,
  { label: string; yaw: number; pitch: number; distMul: number }
> = {
  hero: { label: 'Hero', yaw: 0.62, pitch: 0.22, distMul: 1.0 },
  side: { label: 'Side', yaw: 0.0, pitch: 0.14, distMul: 1.0 },
  front: { label: 'Front', yaw: 1.48, pitch: 0.18, distMul: 0.95 },
  top: { label: 'Top', yaw: 0.45, pitch: 1.08, distMul: 1.05 },
};

// ============================================================================
// 2. MAIN SLUSE × UTTREKK STUDIO COMPONENT (PURE BLACK VOID)
// ============================================================================

interface SluseLampStudioProps {
  activeLampId: LampId;
  onSelectLamp: (id: LampId) => void;
}

export function SluseLampStudio({ activeLampId, onSelectLamp }: SluseLampStudioProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [travel, setTravel] = useState(0.25);
  const [lacquer, setLacquer] = useState<SluseLacquerPreset>(SLUSE_LACQUER_PRESETS[0]);
  const [cameraPreset, setCameraPreset] = useState<SluseCameraPreset>('hero');
  const [outputPct, setOutputPct] = useState(100);
  const [wireframe, setWireframe] = useState(false);

  const pose = useMemo(() => computeSlusePose(travel), [travel]);
  const envelope = useMemo(() => computeSluseEnvelopeMm(travel), [travel]);

  const latestRef = useRef({
    travel,
    lacquer,
    outputPct,
    wireframe,
  });
  latestRef.current = { travel, lacquer, outputPct, wireframe };

  const sceneApiRef = useRef<{
    syncState: () => void;
    flyToPreset: (preset: SluseCameraPreset) => void;
    exportStl: () => void;
  } | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    configureStudioRenderer(renderer, { isSoftwareGl, enableShadows: true });

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    renderer.setSize(width, height);
    renderer.domElement.className = 'block h-full w-full outline-none cursor-grab active:cursor-grabbing';
    renderer.domElement.setAttribute('data-testid', 'lamp-3d-canvas');
    container.appendChild(renderer.domElement);

    // Unified zero-ambient studio lighting rig at cm scale (1 unit = 10 mm -> sceneScale = 10)
    const scene = new THREE.Scene();
    const lightingRig = setupStudioEnvironmentAndLights(scene, renderer, {
      isSoftwareGl,
      sceneScale: 10,
      enableShadows: false,
      fogNear: 185,
      fogFar: 420,
    });

    const camera = new THREE.PerspectiveCamera(28, width / height, 1, 2000);
    const controls = createStudioOrbitControls(camera, renderer.domElement, {
      isSoftwareGl,
      target: [6, 10, 0],
      minDistance: 45,
      maxDistance: 360,
      maxPolarAngle: Math.PI * 0.492,
    });

    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    let texSeed = 11;
    const rnd = () => {
      texSeed = (texSeed * 16807) % 2147483647;
      return (texSeed - 1) / 2147483646;
    };

    const brushedTex = makeCanvasTexture(
      makeCanvas(512, 64, (g, w, h) => {
        for (let x = 0; x < w; x++) {
          const v = Math.floor(118 + (rnd() - 0.5) * 70);
          g.fillStyle = `rgb(${v},${v},${v})`;
          g.fillRect(x, 0, 1, h);
        }
      }),
      false,
      maxAniso,
      [0.35, 0.02]
    );

    const opalGlowTex = makeCanvasTexture(
      makeCanvas(256, 256, (g, w, h) => {
        const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w * 0.62);
        gr.addColorStop(0, '#ffffff');
        gr.addColorStop(0.55, '#d6cdbf');
        gr.addColorStop(1, '#7d7468');
        g.fillStyle = gr;
        g.fillRect(0, 0, w, h);
      }),
      true,
      maxAniso
    );

    const haloTex = makeCanvasTexture(
      makeCanvas(256, 256, (g, w, h) => {
        const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
        gr.addColorStop(0, 'rgba(255,210,150,0.85)');
        gr.addColorStop(0.16, 'rgba(255,176,104,0.32)');
        gr.addColorStop(0.5, 'rgba(255,146,76,0.07)');
        gr.addColorStop(1, 'rgba(255,140,70,0)');
        g.fillStyle = gr;
        g.fillRect(0, 0, w, h);
      }),
      true,
      maxAniso
    );

    const floorPoolTex = makeCanvasTexture(
      makeCanvas(256, 256, (g, w, h) => {
        const gr = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
        gr.addColorStop(0, 'rgba(255, 204, 140, 0.42)');
        gr.addColorStop(0.35, 'rgba(255, 166, 86, 0.16)');
        gr.addColorStop(0.75, 'rgba(255, 130, 52, 0.03)');
        gr.addColorStop(1, 'rgba(255, 120, 40, 0)');
        g.fillStyle = gr;
        g.fillRect(0, 0, w, h);
      }),
      true,
      maxAniso
    );

    // Materials
    const M = {
      lacquer: new THREE.MeshPhysicalMaterial({
        color: latestRef.current.lacquer.sleeveHex,
        roughness: 0.34,
        metalness: 0.04,
        clearcoat: 1,
        clearcoatRoughness: 0.08,
        envMapIntensity: 1.5,
      }),
      plinth: new THREE.MeshPhysicalMaterial({
        color: latestRef.current.lacquer.plinthHex,
        roughness: 0.42,
        metalness: 0.04,
        clearcoat: 0.8,
        clearcoatRoughness: 0.14,
        envMapIntensity: 1.4,
      }),
      alu: new THREE.MeshStandardMaterial({
        color: 0xd9d7d1,
        metalness: 0.88,
        roughness: 0.62,
        roughnessMap: brushedTex,
        envMapIntensity: 1.6,
      }),
      rail: new THREE.MeshStandardMaterial({
        color: 0xb4b3ae,
        metalness: 0.92,
        roughness: 0.24,
        envMapIntensity: 1.4,
      }),
      steel: new THREE.MeshStandardMaterial({
        color: 0x9c9a95,
        metalness: 0.94,
        roughness: 0.2,
        envMapIntensity: 1.5,
      }),
      rubber: new THREE.MeshStandardMaterial({
        color: 0x100f0e,
        roughness: 0.92,
        envMapIntensity: 0.4,
      }),
      opalEnd: new THREE.MeshStandardMaterial({
        color: 0xefe9df,
        roughness: 0.35,
        emissive: 0xffb06a,
        emissiveMap: opalGlowTex,
        emissiveIntensity: 0,
        envMapIntensity: 0.3,
      }),
      opalRim: new THREE.MeshStandardMaterial({
        color: 0xd8d2c8,
        roughness: 0.4,
        emissive: 0xffa860,
        emissiveIntensity: 0,
        envMapIntensity: 0.3,
      }),
      opalBottom: new THREE.MeshStandardMaterial({
        color: 0xefe9df,
        roughness: 0.35,
        emissive: 0xffcf98,
        emissiveMap: opalGlowTex,
        emissiveIntensity: 0,
        envMapIntensity: 0.3,
      }),
    };

    const lampMaterials: THREE.Material[] = Object.values(M);

    const addMesh = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      parent: THREE.Object3D,
      cast = true,
      receive = true
    ) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast && !isSoftwareGl;
      m.receiveShadow = receive && !isSoftwareGl;
      parent.add(m);
      return m;
    };

    const addCyl = (
      r: number,
      len: number,
      mat: THREE.Material,
      parent: THREE.Object3D
    ) => {
      const m = addMesh(new THREE.CylinderGeometry(r, r, len, 24), mat, parent);
      m.rotation.x = Math.PI / 2;
      return m;
    };

    // Additive warm floor glow pool on pure #000000 void
    const voidPoolGeo = new THREE.PlaneGeometry(90, 90);
    voidPoolGeo.rotateX(-Math.PI / 2);
    const voidPoolMat = new THREE.MeshBasicMaterial({
      map: floorPoolTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const voidPool = new THREE.Mesh(voidPoolGeo, voidPoolMat);
    voidPool.position.set(14, 0.04, 0);
    voidPool.userData.skipExport = true;
    scene.add(voidPool);

    const lampGroup = new THREE.Group();
    lampGroup.position.set(-14, 0, 0);
    scene.add(lampGroup);

    // Plinth & 5-knuckle steel hinge
    addMesh(plateY(37, 8, 1.1, 0, 0, 0.8, 0.12), M.plinth, lampGroup);
    for (let k = 0; k < 5; k++) {
      const kn = addCyl(0.5, 1.48, M.steel, lampGroup);
      kn.position.set(0, 0.8, -3.8 + 1.5 * k + 0.75);
    }
    addCyl(0.22, 7.9, M.steel, lampGroup).position.set(0, 0.8, 0);

    // Hinged outer lacquered sleeve
    const sleeve = new THREE.Group();
    sleeve.position.set(0, 0.8, 0);
    lampGroup.add(sleeve);

    addMesh(barX(9, 9, 1.0, 4.5, 0, 40, 0.1, 0.26), M.lacquer, sleeve);
    addMesh(barX(8.6, 8.6, 0.8, 4.5, 0, 0.3, 0), M.lacquer, sleeve);
    addMesh(barX(7.4, 7.4, 0.9, 4.5, -0.8, 0.8, 0.12), M.rubber, sleeve);
    addMesh(barX(0.3, 1.0, 0.1, 4.5, 0.5, 39, 0), M.rail, sleeve, false).position.z = 4.02;
    addMesh(barX(0.3, 1.0, 0.1, 4.5, 0.5, 39, 0), M.rail, sleeve, false).position.z = -4.02;

    const railL = addMesh(barX(0.16, 0.8, 0.06, 4.5, 0, 30, 0), M.alu, sleeve, false);
    railL.position.z = 3.9;
    const railR = addMesh(barX(0.16, 0.8, 0.06, 4.5, 0, 30, 0), M.alu, sleeve, false);
    railR.position.z = -3.9;

    addMesh(barX(8.3, 1.1, 0.3, 8.15, 39.2, 0.8, 0), M.lacquer, sleeve);
    addMesh(barX(8.3, 1.1, 0.3, 0.85, 39.2, 0.8, 0), M.lacquer, sleeve);

    // Telescoping carriage
    const carriage = new THREE.Group();
    sleeve.add(carriage);
    addMesh(barX(7.4, 4.6, 0.5, 4.5, -4, 4, 0.06), M.rail, carriage);
    addMesh(barX(0.14, 2.4, 0.06, 2.7, -3.2, 3.8, 0), M.rail, carriage).position.z = 4.02;
    addMesh(barX(0.14, 2.4, 0.06, 2.7, -3.2, 3.8, 0), M.rail, carriage).position.z = -4.02;

    // Swivel brushed aluminum drawer/arm + opal diffusers
    const swivel = new THREE.Group();
    swivel.position.set(0, 2, 0);
    carriage.add(swivel);
    addCyl(0.42, 0.35, M.steel, swivel).position.set(0, 0, 3.95);
    addCyl(0.42, 0.35, M.steel, swivel).position.set(0, 0, -3.95);
    addMesh(barX(7.6, 5, 0.6, 2.5, 0, 34, 0.12), M.alu, swivel);
    addMesh(barX(6.9, 4.3, 0.45, 2.5, 33.96, 0.22, 0.05), M.opalRim, swivel, false);

    const opalFace = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 4.0), M.opalEnd);
    opalFace.rotation.y = Math.PI / 2;
    opalFace.position.set(34.19, 2.5, 0);
    swivel.add(opalFace);

    const opalBottom = new THREE.Mesh(new THREE.PlaneGeometry(28, 6.2), M.opalBottom);
    opalBottom.rotation.x = Math.PI / 2;
    opalBottom.position.set(17, -0.02, 0);
    swivel.add(opalBottom);

    // Lamp's internal optical lights (zero AmbientLight / zero HemisphereLight)
    const moodLight = new THREE.SpotLight(0xffa760, 0, 0, 1.45, 1, 2);
    moodLight.position.set(34.4, 2.5, 0);
    swivel.add(moodLight);
    const moodTarget = new THREE.Object3D();
    moodTarget.position.set(60, 2.5, 0);
    swivel.add(moodTarget);
    moodLight.target = moodTarget;

    const taskLight = new THREE.SpotLight(0xffc68c, 0, 0, 0.82, 1, 2);
    taskLight.position.set(17, -0.6, 0);
    swivel.add(taskLight);
    const taskTarget = new THREE.Object3D();
    taskTarget.position.set(17, -40, 0);
    swivel.add(taskTarget);
    taskLight.target = taskTarget;

    const bounceLight = new THREE.PointLight(0xff9450, 0, 0, 2);
    scene.add(bounceLight);

    const haloMat = new THREE.SpriteMaterial({
      map: haloTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      opacity: 0,
      fog: false,
    });
    const haloEnd = new THREE.Sprite(haloMat);
    haloEnd.position.set(34.6, 2.5, 0);
    swivel.add(haloEnd);

    const DEG = Math.PI / 180;
    const bbox = new THREE.Box3();
    const boxTmp = new THREE.Box3();
    const frameCenter = new THREE.Vector3(6, 10, 0);
    const frameSize = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    const tmp2 = new THREE.Vector3();
    const hNorm = new THREE.Vector3();
    const hPos = new THREE.Vector3();
    const hCam = new THREE.Vector3();

    let curTravel = latestRef.current.travel;
    let curMood = 0;
    let cameraGlideActive = false;
    const targetCamPos = new THREE.Vector3();
    const targetCamLook = new THREE.Vector3(6, 10, 0);
    let currentCamPreset: SluseCameraPreset = 'hero';

    const computeFraming = () => {
      bbox.makeEmpty();
      lampGroup.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = o as THREE.Mesh;
          if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
          if (m.geometry.boundingBox) {
            boxTmp.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
            bbox.union(boxTmp);
          }
        }
      });
      bbox.getCenter(frameCenter);
      bbox.getSize(frameSize);
      const fov = camera.fov * DEG;
      const fitH = Math.max(frameSize.y, 18) * 1.35 + 12;
      const fitW = Math.max(frameSize.x, frameSize.z) * 1.35 + 16;
      const fitDist = Math.max(
        fitH / (2 * Math.tan(fov / 2)),
        fitW / (2 * Math.tan(fov / 2) * Math.max(0.5, camera.aspect))
      );
      return {
        look: new THREE.Vector3(frameCenter.x, Math.max(7, frameCenter.y), 0),
        dist: Math.max(125, fitDist + 36),
      };
    };

    const applyPose = (sVal: number, autoReframe: boolean) => {
      const p = computeSlusePose(sVal);
      const outMul = latestRef.current.outputPct / 100;

      sleeve.rotation.z = p.thetaDeg * DEG;
      carriage.position.set(5.5 + p.eCm, 0, 0);
      const r = 0.5 + 0.27 * p.eCm;
      railL.position.x = r;
      railR.position.x = r;
      swivel.rotation.z = -p.phiDeg * DEG;

      M.opalEnd.emissiveIntensity = (0.02 + 2.2 * p.mood) * outMul;
      M.opalRim.emissiveIntensity = 0.3 * p.mood * outMul;
      M.opalBottom.emissiveIntensity = 6.2 * p.task * outMul;

      moodLight.intensity = 1500 * p.mood * outMul;
      taskLight.intensity = 17500 * p.task * outMul;
      haloEnd.scale.setScalar(10 + 8 * p.mood);
      curMood = p.mood * outMul;

      lampGroup.updateMatrixWorld(true);

      const src = p.task >= p.mood ? taskTarget : moodLight;
      src.getWorldPosition(tmp);
      if (p.task >= p.mood) {
        taskLight.getWorldPosition(tmp2);
        tmp.set(tmp2.x, -4, tmp2.z);
      } else {
        tmp.set(tmp.x + 6, -4, tmp.z);
      }
      bounceLight.position.copy(tmp);
      bounceLight.intensity = (80 * p.mood + 460 * p.task) * outMul;

      voidPool.visible = (p.mood > 0.01 || p.task > 0.01) && outMul > 0.01;
      voidPool.position.set(tmp.x, 0.04, 0);
      const poolScale = p.task >= p.mood ? 1.15 : 0.72;
      voidPool.scale.set(poolScale, 1, poolScale * 0.85);
      voidPoolMat.opacity = Math.min(0.9, (0.68 * p.mood + 0.85 * p.task) * outMul);

      M.lacquer.color.setHex(latestRef.current.lacquer.sleeveHex);
      M.plinth.color.setHex(latestRef.current.lacquer.plinthHex);
      const wf = latestRef.current.wireframe;
      for (const mat of lampMaterials) {
        (mat as THREE.MeshStandardMaterial).wireframe = wf;
      }

      if (autoReframe) {
        const framing = computeFraming();
        const cp = SLUSE_CAMERA_PRESETS[currentCamPreset];
        const d = framing.dist * cp.distMul;
        const cosP = Math.cos(cp.pitch);
        targetCamLook.copy(framing.look);
        targetCamPos.set(
          framing.look.x + d * Math.sin(cp.yaw) * cosP,
          framing.look.y + d * Math.sin(cp.pitch),
          framing.look.z + d * Math.cos(cp.yaw) * cosP
        );
      }
    };

    applyPose(curTravel, true);
    camera.position.copy(targetCamPos);
    controls.target.copy(targetCamLook);
    controls.update();

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();

    const afterDraw = (cb: () => void) =>
      scheduleSoftwareWebGLFrame(renderer, cb, (id) => {
        frameId = id;
      });

    function requestRender() {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        renderDirty = false;
        const dt = Math.min(0.1, Math.max(0.008, (now - lastTime) / 1000));
        lastTime = now;
        const lambda = isSoftwareGl ? 18 : 10;
        let moving = false;

        const goalS = latestRef.current.travel;
        if (isSoftwareGl) {
          curTravel = goalS;
        } else if (Math.abs(goalS - curTravel) > 0.0008) {
          curTravel = THREE.MathUtils.damp(curTravel, goalS, lambda, dt);
          moving = true;
        } else if (curTravel !== goalS) {
          curTravel = goalS;
        }

        applyPose(curTravel, cameraGlideActive);

        if (cameraGlideActive) {
          if (isSoftwareGl) {
            camera.position.copy(targetCamPos);
            controls.target.copy(targetCamLook);
            cameraGlideActive = false;
          } else {
            camera.position.x = THREE.MathUtils.damp(camera.position.x, targetCamPos.x, lambda, dt);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, targetCamPos.y, lambda, dt);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, targetCamPos.z, lambda, dt);
            controls.target.x = THREE.MathUtils.damp(controls.target.x, targetCamLook.x, lambda, dt);
            controls.target.y = THREE.MathUtils.damp(controls.target.y, targetCamLook.y, lambda, dt);
            controls.target.z = THREE.MathUtils.damp(controls.target.z, targetCamLook.z, lambda, dt);
            if (
              camera.position.distanceTo(targetCamPos) < 0.2 &&
              controls.target.distanceTo(targetCamLook) < 0.2
            ) {
              camera.position.copy(targetCamPos);
              controls.target.copy(targetCamLook);
              cameraGlideActive = false;
            } else {
              moving = true;
            }
          }
        }

        const controlsMoving = controls.update();

        hNorm.set(1, 0, 0).transformDirection(swivel.matrixWorld);
        haloEnd.getWorldPosition(hPos);
        const facing = Math.max(0, hNorm.dot(hCam.subVectors(camera.position, hPos).normalize()));
        haloMat.opacity = 0.72 * curMood * Math.min(1, facing * 2.2);

        const camDist = camera.position.distanceTo(controls.target);
        if (scene.fog instanceof THREE.Fog) {
          scene.fog.near = camDist + 55;
          scene.fog.far = camDist + 320;
        }

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || moving || (controls.enableDamping && controlsMoving)) {
            requestRender();
          }
        };

        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    const onControlStart = () => {
      cameraGlideActive = false;
    };
    const onControlChange = () => {
      requestRender();
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('change', onControlChange);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(1, entry.contentRect.width);
        const h = Math.max(1, entry.contentRect.height);
        camera.aspect = w / h;
        camera.fov = camera.aspect < 0.8 ? 40 : 28;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      }
    });
    resizeObserver.observe(container);

    sceneApiRef.current = {
      syncState: () => {
        applyPose(curTravel, true);
        cameraGlideActive = true;
        lastTime = performance.now();
        requestRender();
      },
      flyToPreset: (preset: SluseCameraPreset) => {
        currentCamPreset = preset;
        applyPose(curTravel, true);
        cameraGlideActive = true;
        lastTime = performance.now();
        requestRender();
      },
      exportStl: () => {
        const stlBuf = serializeSluseLampToStl(lampGroup);
        triggerDataDownload(
          stlBuf,
          `Sluse_Uttrekk_${computeSlusePose(latestRef.current.travel).phaseLabel.toLowerCase()}_mm.stl`,
          'application/octet-stream',
        );
      },
    };

    requestRender();

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      lightingRig.dispose();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
      for (const mat of Object.values(M)) mat.dispose();
      haloMat.dispose();
      voidPoolMat.dispose();
      brushedTex.dispose();
      opalGlowTex.dispose();
      haloTex.dispose();
      floorPoolTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  useEffect(() => {
    sceneApiRef.current?.syncState();
  }, [travel, lacquer, outputPct, wireframe]);

  const handleDownloadStl = useCallback(() => {
    sceneApiRef.current?.exportStl();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'h' || e.key === 'H') {
        setDrawerOpen((prev) => !prev);
      } else if (e.key === 'Escape' && drawerOpen) {
        setDrawerOpen(false);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setTravel((prev) => Math.min(1, Math.round((prev + 0.05) * 100) / 100));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setTravel((prev) => Math.max(0, Math.round((prev - 0.05) * 100) / 100));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  const activePosePresetId = useMemo(() => {
    const match = SLUSE_POSE_PRESETS.find((p) => Math.abs(p.s - travel) < 0.015);
    return match ? match.id : null;
  }, [travel]);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-black text-white">
      <StudioTitleOverlay
        title="Sluse 01"
        widthMm={envelope.widthMm}
        depthMm={envelope.depthMm}
        heightMm={envelope.heightMm}
        partCount={SLUSE_PART_COUNT}
      />

      <div ref={mountRef} className="h-full w-full" />

      <StudioCapsule
        activeLampId={activeLampId}
        onSelectLamp={onSelectLamp}
        metaText={`${pose.phaseLabel} · ${Math.round(travel * 100)}%`}
        expanded={drawerOpen}
        onToggleExpanded={() => setDrawerOpen((prev) => !prev)}
        onDownload={handleDownloadStl}
        downloadLabel="Download Sluse STL"
        downloadTitle="Download Sluse 1:1 mm STL"
      >
        <StudioControlRow label="Pose">
          {SLUSE_POSE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setTravel(preset.s)}
              className={studioPillClass(activePosePresetId === preset.id)}
            >
              {preset.label}
            </button>
          ))}
        </StudioControlRow>

        <StudioControlRow label="Finish">
          {SLUSE_LACQUER_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setLacquer(preset)}
              className={studioPillClass(lacquer.id === preset.id)}
            >
              {preset.label}
            </button>
          ))}
        </StudioControlRow>

        <StudioControlRow label="Cam">
          {(Object.keys(SLUSE_CAMERA_PRESETS) as SluseCameraPreset[]).map((camId) => (
            <button
              key={camId}
              type="button"
              onClick={() => {
                setCameraPreset(camId);
                sceneApiRef.current?.flyToPreset(camId);
              }}
              className={studioPillClass(cameraPreset === camId)}
            >
              {SLUSE_CAMERA_PRESETS[camId].label}
            </button>
          ))}
        </StudioControlRow>

        <StudioSwitchRow
          label="CAD Wireframe"
          checked={wireframe}
          onToggle={() => setWireframe((prev) => !prev)}
        />

        <div className="grid grid-cols-2 gap-x-5 gap-y-3 border-t border-white/15 pt-3.5">
          <StudioSlider
            id="sluse-travel"
            label="Travel"
            displayValue={`${Math.round(travel * 100)}%`}
            min={0}
            max={100}
            step={1}
            value={Math.round(travel * 100)}
            onChange={(v) => setTravel(v / 100)}
          />

          <StudioSlider
            id="sluse-output"
            label="Output"
            displayValue={`${outputPct}%`}
            min={0}
            max={150}
            step={5}
            value={outputPct}
            onChange={setOutputPct}
          />
        </div>
      </StudioCapsule>
    </main>
  );
}

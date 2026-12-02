import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  extractMonotoneCurvedColumns,
  getLayoutMetrics,
  mapLocalPointToWorldMm,
} from '../cad/lampGeometry';
import type {
  AnalysisReport,
  CadParams,
  CadPartSpec,
  CameraPresetId,
  EngineeringSeverity,
  MaterialFinishId,
} from '../cad/types';
import {
  createCadMaterialLibrary,
  resolvePartMaterials,
  type CadMaterialLibrary,
} from './materials';

const MM_TO_WORLD = 0.01; // 100 mm = 1.0 world unit (~2.35 units tall lamp)

interface LampViewportProps {
  params: CadParams;
  parts: CadPartSpec[];
  analysis: AnalysisReport;
  explodeFactor: number; // 0..1
  materialFinish: MaterialFinishId;
  cameraPreset: CameraPresetId;
  cameraPresetSeq: number;
  ledOn: boolean;
  selectedPartId: string | null;
  onSelectPart: (partId: string | null) => void;
}

interface PartMeshEntry {
  spec: CadPartSpec;
  mesh: THREE.Mesh;
  edges: THREE.LineSegments;
  basePos: THREE.Vector3;
  explodeVec: THREE.Vector3;
}

const CAMERA_PRESETS: Record<
  CameraPresetId,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  // Balanced gallery 3/4 framing keeping entire lamp centered above the minimal bottom capsule
  hero: { pos: [2.15, 2.05, 4.95], target: [0.0, 0.96, 0.0] },
  // High 3/4 view matching reference upper arch + flared cowl cheeks + tapered radial lancet fins
  front: { pos: [1.55, 3.35, 4.45], target: [0.0, 0.96, 0.02] },
  // Top-down bend inspection view matching reference top-down curved rib sweep cleanly above dock
  crown: { pos: [0.0, 5.45, 1.15], target: [0.0, 1.05, 0.14] },
  // Macro close-up on curved hood arch + central spine orthogonal half-lap joint
  slot: { pos: [1.15, 2.25, 1.55], target: [0.0, 1.72, 0.15] },
};

const _scratchPos = new THREE.Vector3();
const _scratchTarget = new THREE.Vector3();
const _pointerNdc = new THREE.Vector2();

function detectSoftwareGl(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function buildCurvedPartGeometry(part: CadPartSpec): THREE.BufferGeometry {
  const cols = extractMonotoneCurvedColumns(part.contour, 2.8);
  const halfT = part.thicknessMm * 0.5;
  // Offset z by -planeOffsetMm because mesh.position holds basePos.z = planeOffsetMm * MM_TO_WORLD
  const toLocalWorld = (u: number, v: number, w: number): [number, number, number] => {
    const [wx, wy, wz] = mapLocalPointToWorldMm(u, v, w, part);
    return [wx * MM_TO_WORLD, wy * MM_TO_WORLD, (wz - part.planeOffsetMm) * MM_TO_WORLD];
  };

  const positions: number[] = [];
  const uvs: number[] = [];

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    ua: [number, number],
    ub: [number, number],
    uc: [number, number],
  ) => {
    positions.push(...a, ...b, ...c);
    uvs.push(...ua, ...ub, ...uc);
  };

  const fTop = cols.map((c) => toLocalWorld(c.u, c.yTop, halfT));
  const fBot = cols.map((c) => toLocalWorld(c.u, c.yBot, halfT));
  const bTop = cols.map((c) => toLocalWorld(c.u, c.yTop, -halfT));
  const bBot = cols.map((c) => toLocalWorld(c.u, c.yBot, -halfT));
  const last = cols.length - 1;

  // Group 0: Watertight curved front & back faces (face material)
  for (let k = 0; k < last; k++) {
    const cL = cols[k];
    const cR = cols[k + 1];
    const uvBL: [number, number] = [cL.u * 0.01, cL.yBot * 0.01];
    const uvBR: [number, number] = [cR.u * 0.01, cR.yBot * 0.01];
    const uvTR: [number, number] = [cR.u * 0.01, cR.yTop * 0.01];
    const uvTL: [number, number] = [cL.u * 0.01, cL.yTop * 0.01];

    // Front face (+halfT)
    pushTri(fBot[k], fBot[k + 1], fTop[k + 1], uvBL, uvBR, uvTR);
    pushTri(fBot[k], fTop[k + 1], fTop[k], uvBL, uvTR, uvTL);

    // Back face (-halfT)
    pushTri(bBot[k], bTop[k + 1], bBot[k + 1], uvBL, uvTR, uvBR);
    pushTri(bBot[k], bTop[k], bTop[k + 1], uvBL, uvTL, uvTR);
  }
  const faceVertCount = positions.length / 3;

  // Group 1: Watertight sealed perimeter walls (top crest, bottom vault & notch, left & right tip caps)
  for (let k = 0; k < last; k++) {
    // Top wall
    pushTri(fTop[k], fTop[k + 1], bTop[k + 1], [0, 0], [0.1, 0], [0.1, 0.1]);
    pushTri(fTop[k], bTop[k + 1], bTop[k], [0, 0], [0.1, 0.1], [0, 0.1]);
    // Bottom wall
    pushTri(bBot[k], bBot[k + 1], fBot[k + 1], [0, 0], [0.1, 0], [0.1, 0.1]);
    pushTri(bBot[k], fBot[k + 1], fBot[k], [0, 0], [0.1, 0.1], [0, 0.1]);
  }
  if (cols.length >= 2) {
    // Left cap
    pushTri(bBot[0], fBot[0], fTop[0], [0, 0], [0.1, 0], [0.1, 0.1]);
    pushTri(bBot[0], fTop[0], bTop[0], [0, 0], [0.1, 0.1], [0, 0.1]);
    // Right cap
    pushTri(fBot[last], bBot[last], bTop[last], [0, 0], [0.1, 0], [0.1, 0.1]);
    pushTri(fBot[last], bTop[last], fTop[last], [0, 0], [0.1, 0.1], [0, 0.1]);
  }
  const edgeVertCount = positions.length / 3 - faceVertCount;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.addGroup(0, faceVertCount, 0);
  geo.addGroup(faceVertCount, edgeVertCount, 1);
  geo.computeVertexNormals();
  return geo;
}

function buildPartGeometry(part: CadPartSpec): THREE.BufferGeometry {
  if (
    part.plane === 'XY' &&
    part.bendSpec &&
    (Math.abs(part.bendSpec.bendMm) > 0.05 || Math.abs(part.bendSpec.leanDeg) > 0.05)
  ) {
    return buildCurvedPartGeometry(part);
  }

  const shape = new THREE.Shape();
  part.contour.forEach((p, idx) => {
    const x = p.x * MM_TO_WORLD;
    const y = p.y * MM_TO_WORLD;
    if (idx === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  });
  shape.closePath();

  for (const holePts of part.holes) {
    const path = new THREE.Path();
    holePts.forEach((p, idx) => {
      const x = p.x * MM_TO_WORLD;
      const y = p.y * MM_TO_WORLD;
      if (idx === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    });
    path.closePath();
    shape.holes.push(path);
  }

  const depth = part.thicknessMm * MM_TO_WORLD;
  const bevel = Math.min(0.0022, depth * 0.06);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.85,
    bevelSegments: 1,
    curveSegments: 12,
  });

  // Center extrusion along local Z = 0 so part sits symmetrically on its nominal plane
  geo.translate(0, 0, -depth * 0.5);

  if (part.plane === 'RADIAL') {
    const theta = part.angleRad ?? 0;
    const s = Math.sin(theta);
    const c = Math.cos(theta);
    // Exact right-handed radial basis: local X -> (sin θ, 0, cos θ), Y -> (0,1,0), Z -> (-cos θ, 0, sin θ)
    const basis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(s, 0, c),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(-c, 0, s),
    );
    geo.applyMatrix4(basis);
  } else if (part.plane === 'YZ') {
    const basis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(-1, 0, 0),
    );
    geo.applyMatrix4(basis);
  } else if (part.plane === 'XZ') {
    const basis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, -1, 0),
    );
    geo.applyMatrix4(basis);
  }

  geo.computeVertexNormals();
  return geo;
}

export function LampViewport({
  params,
  parts,
  analysis,
  explodeFactor,
  materialFinish,
  cameraPreset,
  cameraPresetSeq,
  ledOn,
  selectedPartId,
  onSelectPart,
}: LampViewportProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onSelectPartRef = useRef(onSelectPart);
  onSelectPartRef.current = onSelectPart;

  // Mutable scene state shared between React props and Three.js renderer without remounting WebGL
  const sceneStateRef = useRef<{
    isSoftwareGl: boolean;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    materials: CadMaterialLibrary;
    partsGroup: THREE.Group;
    hardwareGroup: THREE.Group;
    cordGroup: THREE.Group;
    bulbMesh: THREE.Mesh | null;
    bulbRingMesh: THREE.Mesh | null;
    bulbLight: THREE.PointLight;
    warmBounceLight: THREE.PointLight;
    warmPoolMesh: THREE.Mesh;
    entries: PartMeshEntry[];
    raycastTargets: THREE.Object3D[];
    targetExplode: number;
    currentExplode: number;
    targetCamPos: THREE.Vector3 | null;
    targetCamLook: THREE.Vector3 | null;
    requestRender: () => void;
  } | null>(null);

  // Latest visual props ref for material updates
  const latestPropsRef = useRef({
    materialFinish,
    selectedPartId,
    overallStatus: analysis.overallStatus,
    ledOn,
  });
  latestPropsRef.current = {
    materialFinish,
    selectedPartId,
    overallStatus: analysis.overallStatus,
    ledOn,
  };

  // 1. Mount WebGLRenderer & Studio Scene ONCE
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    scene.fog = new THREE.FogExp2(0x000000, 0.06);

    const camera = new THREE.PerspectiveCamera(35, width / height, 0.08, 45);
    camera.position.set(...CAMERA_PRESETS.hero.pos);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    // Studio PMREM Environment Map tuned for dark studio contrast
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.22;
    pmremGenerator.dispose();

    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const materials = createCadMaterialLibrary(maxAnisotropy);

    // Three-point dark studio lighting: subtle overhead fill, crisp key, cool rim, luminous 2700K interior bulb
    const hemiLight = new THREE.HemisphereLight(0x9fb2ce, 0x241d17, 0.30);
    hemiLight.position.set(0, 8, 0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff0dc, 0.72);
    keyLight.position.set(3.2, 5.2, 4.0);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 16;
    const d = 2.6;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x88b0e4, 0.48);
    rimLight.position.set(-4.2, 3.0, -3.5);
    scene.add(rimLight);

    // Interior warm 2700K LED bulb point light + warm lower interior bounce
    const bulbLight = new THREE.PointLight(0xff9226, 9.4, 7.6, 1.35);
    bulbLight.position.set(0, 1.18, 0);
    scene.add(bulbLight);

    const warmBounceLight = new THREE.PointLight(0xff9f38, 3.8, 4.2, 1.45);
    warmBounceLight.position.set(0, 0.48, 0);
    scene.add(warmBounceLight);

    // Seamless architectural studio tabletop grounded at y = 0
    const tableGeo = new THREE.CircleGeometry(14, 64);
    tableGeo.rotateX(-Math.PI / 2);
    const tableMesh = new THREE.Mesh(tableGeo, materials.tableSurface);
    tableMesh.position.y = -0.002;
    tableMesh.receiveShadow = true;
    scene.add(tableMesh);

    // Contact shadow + spoke shadow grounding disc (y = +0.002 -> zero Z-fighting)
    const shadowGeo = new THREE.PlaneGeometry(3.5, 3.5);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMesh = new THREE.Mesh(shadowGeo, materials.shadowDisc);
    shadowMesh.position.y = 0.002;
    shadowMesh.renderOrder = 1;
    scene.add(shadowMesh);

    // Warm tabletop glow pool (y = +0.004)
    const poolGeo = new THREE.PlaneGeometry(3.1, 3.1);
    poolGeo.rotateX(-Math.PI / 2);
    const warmPoolMesh = new THREE.Mesh(poolGeo, materials.warmPoolDisc);
    warmPoolMesh.position.y = 0.004;
    warmPoolMesh.renderOrder = 2;
    scene.add(warmPoolMesh);

    const partsGroup = new THREE.Group();
    const hardwareGroup = new THREE.Group();
    const cordGroup = new THREE.Group();
    scene.add(partsGroup);
    scene.add(hardwareGroup);
    scene.add(cordGroup);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.hero.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 1.15;
    controls.maxDistance = 8.5;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.update();

    // On-demand rendering with afterDraw() pacing on software WebGL
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;
    let lastTime = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    function applyTransforms(dt: number): boolean {
      const st = sceneStateRef.current;
      if (!st) return false;
      let stillAnimating = false;

      // Smoothly damp exploded view (instant settle on software WebGL to avoid long multi-frame stalls)
      if (Math.abs(st.currentExplode - st.targetExplode) > 0.001) {
        if (st.isSoftwareGl) {
          st.currentExplode = st.targetExplode;
        } else {
          st.currentExplode = THREE.MathUtils.damp(st.currentExplode, st.targetExplode, 9, dt);
          if (Math.abs(st.currentExplode - st.targetExplode) <= 0.0015) {
            st.currentExplode = st.targetExplode;
          } else {
            stillAnimating = true;
          }
        }
      }

      const ef = st.currentExplode;
      for (const entry of st.entries) {
        entry.mesh.position.set(
          entry.basePos.x + entry.explodeVec.x * ef,
          entry.basePos.y + entry.explodeVec.y * ef,
          entry.basePos.z + entry.explodeVec.z * ef,
        );
      }
      st.hardwareGroup.position.set(0, ef * 0.42, 0);
      st.cordGroup.position.set(ef * 0.35, 0, 0);

      // Smooth camera preset transition
      if (st.targetCamPos && st.targetCamLook) {
        if (st.isSoftwareGl) {
          camera.position.copy(st.targetCamPos);
          controls.target.copy(st.targetCamLook);
          st.targetCamPos = null;
          st.targetCamLook = null;
        } else {
          const factor = 1 - Math.exp(-8 * dt);
          camera.position.lerp(st.targetCamPos, factor);
          controls.target.lerp(st.targetCamLook, factor);
          if (
            camera.position.distanceTo(st.targetCamPos) < 0.01 &&
            controls.target.distanceTo(st.targetCamLook) < 0.01
          ) {
            camera.position.copy(st.targetCamPos);
            controls.target.copy(st.targetCamLook);
            st.targetCamPos = null;
            st.targetCamLook = null;
          } else {
            stillAnimating = true;
          }
        }
      }

      return stillAnimating;
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        const keepGoing = applyTransforms(dt);
        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (disposed) return;
          if (renderDirty || keepGoing) {
            requestRender();
          }
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    // Cancel camera preset transitions whenever user starts manual orbit
    const handleControlStart = () => {
      const st = sceneStateRef.current;
      if (st) {
        st.targetCamPos = null;
        st.targetCamLook = null;
      }
    };
    controls.addEventListener('start', handleControlStart);
    controls.addEventListener('change', requestRender);

    // Click-to-select CAD part via raycasting (distinguishes click vs orbit drag)
    const raycaster = new THREE.Raycaster();
    let downX = 0;
    let downY = 0;

    const handlePointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const st = sceneStateRef.current;
      if (!st) return;
      const rect = renderer.domElement.getBoundingClientRect();
      _pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(_pointerNdc, camera);
      const hits = raycaster.intersectObjects(st.raycastTargets, false);
      if (hits.length > 0) {
        const hitId = String(hits[0].object.userData.partId || '');
        onSelectPartRef.current(hitId || null);
      } else {
        onSelectPartRef.current(null);
      }
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);

    // WebGL context loss safety
    const handleContextLost = (e: Event) => {
      e.preventDefault();
    };
    const handleContextRestored = () => {
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    // ResizeObserver for crisp container-fit rendering
    const resizeObserver = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    sceneStateRef.current = {
      isSoftwareGl,
      scene,
      camera,
      renderer,
      controls,
      materials,
      partsGroup,
      hardwareGroup,
      cordGroup,
      bulbMesh: null,
      bulbRingMesh: null,
      bulbLight,
      warmBounceLight,
      warmPoolMesh,
      entries: [],
      raycastTargets: [],
      targetExplode: 0,
      currentExplode: 0,
      targetCamPos: null,
      targetCamLook: null,
      requestRender,
    };

    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', handleControlStart);
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      // Dispose all geometries
      partsGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      });
      hardwareGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      });
      cordGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      });
      tableGeo.dispose();
      shadowGeo.dispose();
      poolGeo.dispose();
      envTarget.dispose();
      materials.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneStateRef.current = null;
    };
  }, []);

  // 2. Rebuild parametric 3D CAD meshes & hardware when `parts` or `params` change
  useEffect(() => {
    const st = sceneStateRef.current;
    if (!st) return;

    // Clear previous part meshes & dispose geometries
    for (const entry of st.entries) {
      entry.mesh.geometry.dispose();
      entry.edges.geometry.dispose();
      st.partsGroup.remove(entry.mesh);
    }
    st.entries = [];
    st.raycastTargets = [];

    const { materialFinish: finish, selectedPartId: selId, overallStatus, ledOn: isLit } =
      latestPropsRef.current;

    for (const part of parts) {
      const geo = buildPartGeometry(part);
      const partStatus: EngineeringSeverity =
        overallStatus === 'fail' && part.minLigamentMm < 10.2 ? 'fail' : overallStatus;
      const mats = resolvePartMaterials(st.materials, finish, part.id === selId, partStatus);
      const mesh = new THREE.Mesh(geo, mats);
      mesh.castShadow = !st.isSoftwareGl;
      mesh.receiveShadow = !st.isSoftwareGl;
      mesh.userData.partId = part.id;

      const basePos = new THREE.Vector3(
        part.plane === 'YZ' ? part.planeOffsetMm * MM_TO_WORLD : 0,
        part.plane === 'XZ' ? part.planeOffsetMm * MM_TO_WORLD : 0,
        part.plane === 'XY' ? part.planeOffsetMm * MM_TO_WORLD : 0,
      );
      const explodeVec = new THREE.Vector3(
        part.explodeVectorMm[0] * MM_TO_WORLD,
        part.explodeVectorMm[1] * MM_TO_WORLD,
        part.explodeVectorMm[2] * MM_TO_WORLD,
      );

      mesh.position.set(
        basePos.x + explodeVec.x * st.currentExplode,
        basePos.y + explodeVec.y * st.currentExplode,
        basePos.z + explodeVec.z * st.currentExplode,
      );

      const edgesGeo = new THREE.EdgesGeometry(geo, 32);
      const edges = new THREE.LineSegments(edgesGeo, st.materials.cadEdgeLine);
      edges.visible = finish === 'clearance-map' || part.id === selId;
      mesh.add(edges);

      st.partsGroup.add(mesh);
      st.raycastTargets.push(mesh);
      st.entries.push({ spec: part, mesh, edges, basePos, explodeVec });
    }

    // Rebuild E27 Lamp Socket, Frosted LED Bulb & Braided Cord to match parametric dimensions
    while (st.hardwareGroup.children.length > 0) {
      const child = st.hardwareGroup.children[0];
      st.hardwareGroup.remove(child);
      if ((child as THREE.Mesh).geometry) (child as THREE.Mesh).geometry.dispose();
    }
    while (st.cordGroup.children.length > 0) {
      const child = st.cordGroup.children[0];
      st.cordGroup.remove(child);
      if ((child as THREE.Mesh).geometry) (child as THREE.Mesh).geometry.dispose();
    }

    const layout = getLayoutMetrics(params);
    const yUpperW = layout.yUpper * MM_TO_WORLD;
    const yLowerW = layout.yLower * MM_TO_WORLD;
    const tW = params.sliceThicknessMm * MM_TO_WORLD;

    // Upper E27 socket body + threaded clamping collars above & below UR-F/UR-B
    const socketBodyGeo = new THREE.CylinderGeometry(0.195, 0.195, 0.36, 24);
    const socketBody = new THREE.Mesh(socketBodyGeo, st.materials.socketCeramic);
    socketBody.position.y = yUpperW + 0.11;
    st.hardwareGroup.add(socketBody);

    const collarUpperGeo = new THREE.CylinderGeometry(0.245, 0.245, 0.045, 24);
    const collarUpper = new THREE.Mesh(collarUpperGeo, st.materials.brassCollar);
    collarUpper.position.y = yUpperW + tW * 0.5 + 0.024;
    st.hardwareGroup.add(collarUpper);

    const collarLowerGeo = new THREE.CylinderGeometry(0.245, 0.245, 0.045, 24);
    const collarLower = new THREE.Mesh(collarLowerGeo, st.materials.brassCollar);
    collarLower.position.y = yUpperW - tW * 0.5 - 0.024;
    st.hardwareGroup.add(collarLower);

    // Sculpted frosted LED A60 globe + luminous warm LED ring diffuser collar visible inside the upper arched window
    const bulbPoints = [
      new THREE.Vector2(0.001, -0.32),
      new THREE.Vector2(0.14, -0.31),
      new THREE.Vector2(0.25, -0.23),
      new THREE.Vector2(0.29, -0.12),
      new THREE.Vector2(0.27, 0.0),
      new THREE.Vector2(0.19, 0.11),
      new THREE.Vector2(0.155, 0.16),
    ];
    const bulbGeo = new THREE.LatheGeometry(bulbPoints, 28);
    const bulbMesh = new THREE.Mesh(
      bulbGeo,
      isLit ? st.materials.bulbGlassOn : st.materials.bulbGlassOff,
    );
    bulbMesh.position.y = yUpperW - 0.14;
    st.hardwareGroup.add(bulbMesh);
    st.bulbMesh = bulbMesh;

    const bulbRingGeo = new THREE.TorusGeometry(0.18, 0.032, 12, 32);
    bulbRingGeo.rotateX(Math.PI / 2);
    const bulbRingMesh = new THREE.Mesh(
      bulbRingGeo,
      isLit ? st.materials.bulbGlassOn : st.materials.bulbGlassOff,
    );
    bulbRingMesh.position.y = yUpperW + 0.055;
    st.hardwareGroup.add(bulbRingMesh);
    st.bulbRingMesh = bulbRingMesh;

    st.bulbLight.position.set(0, yUpperW - 0.24, 0);

    // Forest-green braided textile cord exiting cleanly through front-right radial foot RF-02 with black rubber grommet
    const cordTheta = layout.cordAngleRad;
    const sCord = Math.sin(cordTheta);
    const cCord = Math.cos(cordTheta);
    const rHoleW = ((layout.finInnerRadius + params.baseRadiusMm) * 0.5 + 1.5) * MM_TO_WORLD;
    const cordY = Math.max(0.105, (yLowerW - tW * 0.5) * 0.48);
    // Hole center in world space
    const hX = rHoleW * sCord;
    const hZ = rHoleW * cCord;
    // Fin normal pointing outward toward +X side of RF-02: (+cos θ, 0, -sin θ)
    const nX = cCord;
    const nZ = -sCord;

    // Tuck internal tail neatly behind RF-02 foot (never looping visibly across the hollow lower ring center!)
    const cordCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(hX - nX * 0.08, cordY, hZ - nZ * 0.08),
      new THREE.Vector3(hX, cordY, hZ),
      new THREE.Vector3(hX + nX * 0.14 + sCord * 0.18, cordY - 0.035, hZ + nZ * 0.14 + cCord * 0.18),
      new THREE.Vector3(hX + 0.65, 0.035, hZ + 0.36),
      new THREE.Vector3(hX + 1.45, 0.032, hZ + 0.62),
      new THREE.Vector3(hX + 2.45, 0.032, hZ + 0.85),
    ]);
    const cordGeo = new THREE.TubeGeometry(cordCurve, 44, 0.029, 12, false);
    const cordMesh = new THREE.Mesh(cordGeo, st.materials.cordFabric);
    cordMesh.castShadow = !st.isSoftwareGl;
    st.cordGroup.add(cordMesh);

    // Matte black strain-relief rubber grommet seated flush on RF-02's cord bore
    const grommetGeo = new THREE.TorusGeometry(0.038, 0.012, 10, 20);
    grommetGeo.rotateY(Math.PI / 2 - cordTheta);
    const grommetMesh = new THREE.Mesh(grommetGeo, st.materials.grommetRubber);
    grommetMesh.position.set(hX + nX * tW * 0.5, cordY, hZ + nZ * tW * 0.5);
    st.cordGroup.add(grommetMesh);

    if (!st.isSoftwareGl) {
      st.renderer.compile(st.scene, st.camera);
    }
    st.requestRender();
  }, [parts, params]);

  // 3. Update materials, selection highlight & LED illumination without rebuilding geometry
  useEffect(() => {
    const st = sceneStateRef.current;
    if (!st) return;

    for (const entry of st.entries) {
      const partStatus: EngineeringSeverity =
        analysis.overallStatus === 'fail' && entry.spec.minLigamentMm < 10.2
          ? 'fail'
          : analysis.overallStatus;
      const isSelected = entry.spec.id === selectedPartId;
      entry.mesh.material = resolvePartMaterials(
        st.materials,
        materialFinish,
        isSelected,
        partStatus,
      );
      entry.edges.visible = materialFinish === 'clearance-map' || isSelected;
    }

    if (st.bulbMesh) {
      st.bulbMesh.material = ledOn ? st.materials.bulbGlassOn : st.materials.bulbGlassOff;
    }
    if (st.bulbRingMesh) {
      st.bulbRingMesh.material = ledOn ? st.materials.bulbGlassOn : st.materials.bulbGlassOff;
    }
    st.bulbLight.intensity = ledOn ? 9.4 : 0.0;
    st.warmBounceLight.intensity = ledOn ? 3.8 : 0.0;
    st.warmPoolMesh.visible = ledOn;

    st.requestRender();
  }, [materialFinish, selectedPartId, ledOn, analysis.overallStatus]);

  // 4. Smoothly animate Exploded View factor
  useEffect(() => {
    const st = sceneStateRef.current;
    if (!st) return;
    st.targetExplode = explodeFactor;
    st.requestRender();
  }, [explodeFactor]);

  // 5. Smoothly animate Camera Presets
  useEffect(() => {
    const st = sceneStateRef.current;
    if (!st || cameraPresetSeq === 0) return;
    const preset = CAMERA_PRESETS[cameraPreset];
    _scratchPos.set(...preset.pos);
    _scratchTarget.set(...preset.target);
    st.targetCamPos = _scratchPos.clone();
    st.targetCamLook = _scratchTarget.clone();
    st.requestRender();
  }, [cameraPreset, cameraPresetSeq]);

  return (
    <div
      ref={mountRef}
      data-testid="cad-3d-viewport"
      className="relative h-full w-full cursor-grab active:cursor-grabbing select-none"
      aria-label="Interactive 3D CAD assembly viewport for Cowl Waffle Lamp"
    />
  );
}

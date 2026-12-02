import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const STUDIO_VOID_BG = 0x000000;
export const STUDIO_EXPOSURE = 1.04;
/** Minimal dark-room specular IBL only (no ambient fill wash on diffuse surfaces). */
export const STUDIO_ENV_INTENSITY = 0.06;
export const STUDIO_LAMP_WARM_COLOR = 0xff9f38;
export const STUDIO_LAMP_BOUNCE_COLOR = 0xff9226;

const controlsByCanvas = new WeakMap<HTMLElement, OrbitControls>();

// Default spherical angles matching (3.4, 5.4, 4.4)
const DEFAULT_KEY_RADIUS_UNIT = Math.hypot(3.4, 5.4, 4.4);
export const DEFAULT_STUDIO_LIGHT_AZ = Math.atan2(3.4, 4.4);
export const DEFAULT_STUDIO_LIGHT_EL = Math.asin(5.4 / DEFAULT_KEY_RADIUS_UNIT);

// Shared across all 7 lamps so middle-mouse directional light steering persists as you switch lamps
const sharedLightAngles = {
  azimuth: DEFAULT_STUDIO_LIGHT_AZ,
  elevation: DEFAULT_STUDIO_LIGHT_EL,
};
const activeLightSyncCallbacks = new Set<() => void>();

/** Resets the studio directional key & rim light to the default architectural angle across active lamps. */
export function resetStudioDirectionalLight(): void {
  sharedLightAngles.azimuth = DEFAULT_STUDIO_LIGHT_AZ;
  sharedLightAngles.elevation = DEFAULT_STUDIO_LIGHT_EL;
  for (const sync of activeLightSyncCallbacks) {
    sync();
  }
}

/**
 * Shared software-WebGL (SwiftShader/llvmpipe) frame pacing using WebGL2 fenceSync so
 * headless browsers and low-end CPUs never starve the UI thread.
 */
export function scheduleSoftwareWebGLFrame(
  renderer: THREE.WebGLRenderer,
  onReady: () => void,
  onTimerId: (id: number) => void,
  isDisposed?: () => boolean,
): void {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  if (!gl || typeof gl.fenceSync !== 'function') {
    onTimerId(window.setTimeout(onReady, 80));
    return;
  }
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  if (!sync) {
    onTimerId(window.setTimeout(onReady, 80));
    return;
  }
  const poll = () => {
    if (isDisposed?.()) {
      gl.deleteSync(sync);
      return;
    }
    const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
    if (state === gl.UNSIGNALED) {
      onTimerId(window.setTimeout(poll, 5));
    } else {
      gl.deleteSync(sync);
      onTimerId(window.setTimeout(onReady, 80));
    }
  };
  onTimerId(window.setTimeout(poll, 5));
}

export interface StudioRendererOptions {
  isSoftwareGl: boolean;
  enableShadows?: boolean;
  localClipping?: boolean;
}

export interface StudioLightingOptions {
  isSoftwareGl: boolean;
  /** World scale multiplier relative to 1 unit = 100mm (use 2 for 1 unit = 50mm scenes). */
  sceneScale?: number;
  enableShadows?: boolean;
  shadowExtent?: number;
  fogNear?: number;
  fogFar?: number;
}

export interface StudioLightingRig {
  envTarget: THREE.WebGLRenderTarget;
  keyLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
  dispose: () => void;
}

export interface StudioOrbitOptions {
  isSoftwareGl: boolean;
  target: [number, number, number];
  minDistance: number;
  maxDistance: number;
  maxPolarAngle?: number;
}

export interface StudioFloorRig {
  mesh: THREE.Mesh;
  dispose: () => void;
}

export function detectSoftwareWebGL(): boolean {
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

export function configureStudioRenderer(
  renderer: THREE.WebGLRenderer,
  { isSoftwareGl, enableShadows = true, localClipping = false }: StudioRendererOptions,
): void {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = STUDIO_EXPOSURE;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = enableShadows && !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.localClippingEnabled = localClipping;
}

/**
 * Unified dark-void lighting rig shared across all lamps.
 * Strictly zero AmbientLight / HemisphereLight so each lamp's internal 2700K bulb
 * drives dramatic sculptural chiaroscuro while subtle directional key/rim edges keep
 * silhouettes legible against the pure #000000 void.
 * Middle-mouse drag steers the directional key & rim lights (persisted across lamp switches);
 * double-middle-click or pressing 0 resets to the default studio angle.
 */
export function setupStudioEnvironmentAndLights(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  {
    isSoftwareGl,
    sceneScale = 1,
    enableShadows = true,
    shadowExtent = 3.2,
    fogNear = 12,
    fogFar = 28,
  }: StudioLightingOptions,
): StudioLightingRig {
  scene.background = new THREE.Color(STUDIO_VOID_BG);
  scene.fog = new THREE.Fog(STUDIO_VOID_BG, fogNear, fogFar);

  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = STUDIO_ENV_INTENSITY;
  pmremGenerator.dispose();

  const keyRadius = DEFAULT_KEY_RADIUS_UNIT * sceneScale;
  const rimRadius = Math.hypot(-4.4 * sceneScale, 3.4 * sceneScale, -3.6 * sceneScale);

  // Low-key architectural grazing key light (no ambient wash)
  const keyLight = new THREE.DirectionalLight(0xfff7ed, 0.58);
  if (enableShadows && !isSoftwareGl) {
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5 * sceneScale;
    keyLight.shadow.camera.far = 16 * sceneScale;
    keyLight.shadow.camera.left = -shadowExtent;
    keyLight.shadow.camera.right = shadowExtent;
    keyLight.shadow.camera.top = shadowExtent * 1.25;
    keyLight.shadow.camera.bottom = -shadowExtent * 0.65;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
  }
  scene.add(keyLight);

  // Subtle rear-left edge rim separating dark lamp form from pure black void
  const rimLight = new THREE.DirectionalLight(0xf5f8ff, 0.36);
  scene.add(rimLight);

  const dom = renderer.domElement;

  const notifyControlsRender = () => {
    const controls = controlsByCanvas.get(dom);
    if (controls) {
      (controls as unknown as { dispatchEvent: (event: { type: string }) => void }).dispatchEvent({
        type: 'change',
      });
    }
  };

  const syncLightPositions = (triggerRender = false) => {
    const az = sharedLightAngles.azimuth;
    const el = sharedLightAngles.elevation;
    const cosEl = Math.cos(el);
    keyLight.position.set(
      keyRadius * cosEl * Math.sin(az),
      keyRadius * Math.sin(el),
      keyRadius * cosEl * Math.cos(az),
    );
    const rimAz = az + Math.PI;
    const rimEl = THREE.MathUtils.clamp(el * 0.65, 0.12, Math.PI * 0.42);
    const cosRim = Math.cos(rimEl);
    rimLight.position.set(
      rimRadius * cosRim * Math.sin(rimAz),
      rimRadius * Math.sin(rimEl),
      rimRadius * cosRim * Math.cos(rimAz),
    );
    dom.dataset.lightAz = az.toFixed(3);
    dom.dataset.lightEl = el.toFixed(3);
    if (renderer.shadowMap.enabled) {
      renderer.shadowMap.needsUpdate = true;
    }
    if (triggerRender) {
      notifyControlsRender();
    }
  };

  const onGlobalSync = () => syncLightPositions(true);
  activeLightSyncCallbacks.add(onGlobalSync);
  syncLightPositions(false);

  // Middle-mouse-button drag steers the studio directional light instead of OrbitControls pan/dolly
  let draggingLight = false;
  let activePointerId: number | null = null;
  let lastX = 0;
  let lastY = 0;
  let downX = 0;
  let downY = 0;
  let lastMiddleClickTime = 0;
  let prevCursor = '';

  const onMouseDownCapture = (ev: MouseEvent) => {
    if (ev.button === 1) {
      ev.preventDefault();
    }
  };

  const onAuxClick = (ev: MouseEvent) => {
    if (ev.button === 1) {
      ev.preventDefault();
    }
  };

  const onPointerDownCapture = (ev: PointerEvent) => {
    if (ev.button !== 1) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    draggingLight = true;
    activePointerId = ev.pointerId;
    lastX = ev.clientX;
    lastY = ev.clientY;
    downX = ev.clientX;
    downY = ev.clientY;
    prevCursor = dom.style.cursor;
    dom.style.cursor = 'move';
    try {
      dom.setPointerCapture(ev.pointerId);
    } catch {
      // Ignore capture failure in synthetic pointer tests
    }
  };

  const onPointerMove = (ev: PointerEvent) => {
    if (!draggingLight) return;
    if (activePointerId !== null && ev.pointerId !== activePointerId) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    const dx = ev.clientX - lastX;
    const dy = ev.clientY - lastY;
    lastX = ev.clientX;
    lastY = ev.clientY;

    sharedLightAngles.azimuth -= dx * 0.01;
    sharedLightAngles.elevation = THREE.MathUtils.clamp(
      sharedLightAngles.elevation - dy * 0.009,
      -0.25,
      Math.PI * 0.48,
    );
    syncLightPositions(true);
  };

  const finishLightDrag = (ev: PointerEvent) => {
    if (!draggingLight) return;
    if (activePointerId !== null && ev.pointerId !== activePointerId) return;
    draggingLight = false;
    activePointerId = null;
    dom.style.cursor = prevCursor;
    try {
      if (dom.hasPointerCapture(ev.pointerId)) {
        dom.releasePointerCapture(ev.pointerId);
      }
    } catch {
      // Ignore release errors
    }

    // Double middle-click (without drag) resets the directional light to default studio angle
    if (Math.hypot(ev.clientX - downX, ev.clientY - downY) <= 5) {
      const now = performance.now();
      if (now - lastMiddleClickTime < 360) {
        lastMiddleClickTime = 0;
        resetStudioDirectionalLight();
      } else {
        lastMiddleClickTime = now;
      }
    }
  };

  dom.addEventListener('mousedown', onMouseDownCapture, { capture: true });
  dom.addEventListener('auxclick', onAuxClick, { capture: true });
  dom.addEventListener('pointerdown', onPointerDownCapture, { capture: true });
  window.addEventListener('pointermove', onPointerMove, { capture: true });
  window.addEventListener('pointerup', finishLightDrag, { capture: true });
  window.addEventListener('pointercancel', finishLightDrag, { capture: true });

  return {
    envTarget,
    keyLight,
    rimLight,
    dispose: () => {
      activeLightSyncCallbacks.delete(onGlobalSync);
      dom.removeEventListener('mousedown', onMouseDownCapture, { capture: true });
      dom.removeEventListener('auxclick', onAuxClick, { capture: true });
      dom.removeEventListener('pointerdown', onPointerDownCapture, { capture: true });
      window.removeEventListener('pointermove', onPointerMove, { capture: true });
      window.removeEventListener('pointerup', finishLightDrag, { capture: true });
      window.removeEventListener('pointercancel', finishLightDrag, { capture: true });
      scene.environment = null;
      envTarget.dispose();
    },
  };
}

/**
 * Shared OrbitControls setup with consistent damping and polar bounds across all lamps.
 * Middle mouse button is reserved for steering the studio directional light.
 */
export function createStudioOrbitControls(
  camera: THREE.Camera,
  domElement: HTMLElement,
  {
    isSoftwareGl,
    target,
    minDistance,
    maxDistance,
    maxPolarAngle = Math.PI * 0.495,
  }: StudioOrbitOptions,
): OrbitControls {
  const controls = new OrbitControls(camera, domElement);
  controls.target.set(target[0], target[1], target[2]);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.08;
  controls.minDistance = minDistance;
  controls.maxDistance = maxDistance;
  controls.maxPolarAngle = maxPolarAngle;
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: null as unknown as THREE.MOUSE,
    RIGHT: THREE.MOUSE.PAN,
  };
  controlsByCanvas.set(domElement, controls);
  controls.update();
  return controls;
}

/**
 * Unlit pure #000000 floor plane (zero dielectric Fresnel horizon band).
 */
export function createStudioVoidFloor(
  scene: THREE.Scene,
  options?: { size?: number; y?: number },
): StudioFloorRig {
  const size = options?.size ?? 36;
  const y = options?.y ?? 0;
  const geo = new THREE.PlaneGeometry(size, size);
  const mat = new THREE.MeshBasicMaterial({ color: STUDIO_VOID_BG });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  mesh.raycast = () => {};
  scene.add(mesh);
  return {
    mesh,
    dispose: () => {
      scene.remove(mesh);
      geo.dispose();
      mat.dispose();
    },
  };
}

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const STUDIO_VOID_BG = 0x000000;
export const STUDIO_EXPOSURE = 1.06;
export const STUDIO_ENV_INTENSITY = 0.48;
export const STUDIO_LAMP_WARM_COLOR = 0xff9f38;
export const STUDIO_LAMP_BOUNCE_COLOR = 0xff9226;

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
  hemiLight: THREE.HemisphereLight;
  keyLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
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
 * Unified dark-void architectural gallery environment and neutral three-point
 * studio lighting rig shared across all lamp models (COWL-01, KANT-L01, HELIO-01).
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

  // Neutral dark-void ambient balance
  const hemiLight = new THREE.HemisphereLight(0xffffff, 0x181818, 0.56);
  hemiLight.position.set(0, 8 * sceneScale, 0);
  scene.add(hemiLight);

  // Soft warm-neutral front-right architectural gallery key light
  const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.38);
  keyLight.position.set(3.4 * sceneScale, 5.4 * sceneScale, 4.4 * sceneScale);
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

  // Crisp cool-neutral rear-left silhouette rim separating form from pure black void
  const rimLight = new THREE.DirectionalLight(0xf5f8ff, 0.88);
  rimLight.position.set(-4.4 * sceneScale, 3.4 * sceneScale, -3.6 * sceneScale);
  scene.add(rimLight);

  return {
    envTarget,
    hemiLight,
    keyLight,
    rimLight,
    dispose: () => {
      scene.environment = null;
      envTarget.dispose();
    },
  };
}

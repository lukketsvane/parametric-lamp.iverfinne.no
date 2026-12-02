import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ChevronLeft, ChevronRight } from 'lucide-react';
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
  type StudioLightingRig,
} from '../scene/studioLighting';
import { triggerDataDownload } from '../utils/studioUtils';
import type { LampId } from './types';
import {
  DEFAULT_LATTICE_CAD_PARAMS,
  DEFAULT_LATTICE_LIGHT_SETTINGS,
  LATTICE_KELVIN_PRESETS,
  buildLattice3MFPackage,
  buildLatticeAssembledSTL,
  buildLatticeFlatPackDXF,
  buildLatticePlateGeometry,
  buildLatticePrintBedSTL,
  buildLatticeSinglePartSTL,
  generateLatticeAssembly,
  kelvinToRgb,
  packLatticePrintBeds,
  type LatticeAssembly,
  type LatticeCadParams,
  type LatticeExportKind,
  type LatticeLightSettings,
  type LatticePackedPlacement,
  type LatticePlateSpec,
  type LatticePrintBed,
  type LatticeViewMode,
} from './latticeEngine';

const MM_TO_UNIT = 0.01;

interface PlateMeshEntry {
  spec: LatticePlateSpec;
  mesh: THREE.Mesh;
  edgeLines: THREE.LineSegments;
  assembledPos: THREE.Vector3;
  assembledQuat: THREE.Quaternion;
  explodedPos: THREE.Vector3;
  bedPos: THREE.Vector3;
  bedQuat: THREE.Quaternion;
  curPos: THREE.Vector3;
  curQuat: THREE.Quaternion;
}

interface LampOpticalUniforms {
  uBulbPos: { value: THREE.Vector3 };
  uLightColor: { value: THREE.Color };
  uLightPower: { value: number };
}

interface LatticeSceneCallbacks {
  onSelectPart?: (partId: string | null) => void;
  onWebglError?: (message: string) => void;
}

const _targetPos = new THREE.Vector3();
const _targetQuat = new THREE.Quaternion();
const _rayMouse = new THREE.Vector2();
const _tmpColor = new THREE.Color();

function createMicroGrainTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  let seed = 4271;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let y = 0; y < size; y++) {
    const microLine = Math.sin((y / size) * Math.PI * 48) * 3.5;
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const noise = (rand() - 0.5) * 20;
      const v = Math.max(0, Math.min(255, Math.round(128 + noise + microLine)));
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 5);
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createGlowSpriteTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(255,254,248,1.0)');
  grad.addColorStop(0.16, 'rgba(255,242,216,0.85)');
  grad.addColorStop(0.38, 'rgba(255,214,154,0.34)');
  grad.addColorStop(0.70, 'rgba(255,180,104,0.08)');
  grad.addColorStop(1.0, 'rgba(0,0,0,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Pure monochrome #000000 / #FFFFFF technical 256x256 mm print-bed texture. */
function createBuildPlateTexture(
  label: string,
  primaryBorder: boolean,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);

  const cells = 16;
  const step = size / cells;
  ctx.lineWidth = 1;
  for (let i = 0; i <= cells; i++) {
    const p = Math.round(i * step) + 0.5;
    ctx.strokeStyle = i % 4 === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  ctx.strokeStyle = primaryBorder ? '#FFFFFF' : 'rgba(255,255,255,0.45)';
  ctx.lineWidth = primaryBorder ? 3 : 2;
  ctx.strokeRect(2, 2, size - 4, size - 4);

  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.font = '500 18px "JetBrains Mono", monospace';
  ctx.fillText(`${label.toUpperCase()} · 256×256 MM`, 16, size - 16);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function enhanceOpticalMaterial(
  material: THREE.MeshPhysicalMaterial,
  uniforms: LampOpticalUniforms,
  kind: 'cobalt-face' | 'cobalt-edge' | 'frosted-face' | 'frosted-edge',
) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uBulbPos = uniforms.uBulbPos;
    shader.uniforms.uLightColor = uniforms.uLightColor;
    shader.uniforms.uLightPower = uniforms.uLightPower;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vLampWorldPos;
        varying vec3 vLampWorldNormal;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vLampWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vLampWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    let emissionCode = '';
    if (kind === 'cobalt-face') {
      emissionCode = `
        vec3 toBulb = uBulbPos - vLampWorldPos;
        float dist = length(toBulb);
        vec3 L = toBulb / max(dist, 0.0001);
        vec3 N = normalize(vLampWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        float ndl = max(dot(N, L), 0.0);
        float wrap = max(0.0, (dot(N, L) + 0.38) / 1.38);
        float atten = 1.0 / (1.0 + pow(dist * 1.48, 2.15));
        float hotBounce = exp(-dist * dist * 3.8) * (0.25 + 0.75 * ndl);
        float warmBounce = uLightPower * (atten * (0.04 + 1.25 * ndl + 0.24 * wrap) + hotBounce * 0.75);
        vec3 warmTint = mix(uLightColor * vec3(1.0, 0.88, 0.68), vec3(1.0, 0.96, 0.86), hotBounce * 0.55);
        totalEmissiveRadiance += warmTint * warmBounce;
      `;
    } else if (kind === 'cobalt-edge') {
      emissionCode = `
        float dist = distance(vLampWorldPos, uBulbPos);
        float atten = 1.0 / (1.0 + pow(dist * 1.55, 2.0));
        vec3 V = normalize(cameraPosition - vLampWorldPos);
        vec3 N = normalize(vLampWorldNormal);
        float rim = 0.08 + 0.16 * pow(1.0 - abs(dot(N, V)), 1.7);
        totalEmissiveRadiance += uLightColor * (uLightPower * atten * 0.72) + vec3(0.48, 0.62, 0.84) * rim * (0.42 + 0.48 * uLightPower);
      `;
    } else if (kind === 'frosted-face') {
      emissionCode = `
        vec3 toBulb = uBulbPos - vLampWorldPos;
        float dist = length(toBulb);
        vec3 L = toBulb / max(dist, 0.0001);
        vec3 V = normalize(cameraPosition - vLampWorldPos);
        vec3 N = normalize(vLampWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        float coreAtten = 1.0 / (1.0 + pow(dist * 1.12, 2.05));
        float hotCore = exp(-dist * dist * 2.25);
        float backlit = pow(max(dot(-V, L), 0.0), 2.0) * 0.62;
        float ndlBoost = 0.22 * max(dot(N, L), 0.0);
        float fresnel = pow(1.0 - abs(dot(N, V)), 2.2);
        vec3 warmScatter = mix(uLightColor * vec3(1.0, 0.90, 0.74), vec3(1.0, 0.98, 0.92), clamp(hotCore * 0.85, 0.0, 1.0));
        totalEmissiveRadiance += warmScatter * (uLightPower * (coreAtten * (2.35 + backlit + ndlBoost) + hotCore * 1.65));
        totalEmissiveRadiance += vec3(0.76, 0.84, 0.94) * (fresnel * 0.22 + 0.07);
      `;
    } else {
      emissionCode = `
        float dist = distance(vLampWorldPos, uBulbPos);
        float atten = 1.0 / (1.0 + pow(dist * 1.15, 1.95));
        float hotCore = exp(-dist * dist * 2.1);
        vec3 warmEdge = mix(uLightColor, vec3(1.0, 0.98, 0.92), hotCore * 0.72);
        totalEmissiveRadiance += warmEdge * (uLightPower * (atten * 2.65 + hotCore * 1.35)) + vec3(0.78, 0.86, 0.95) * 0.20;
      `;
    }

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uBulbPos;
        uniform vec3 uLightColor;
        uniform float uLightPower;
        varying vec3 vLampWorldPos;
        varying vec3 vLampWorldNormal;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        ${emissionCode}`,
      );
  };
  material.customProgramCacheKey = () => `lattice-optical-v4-${kind}`;
}

/** Pure additive warm light pool over #000000 void — zero grey horizon band. */
function createWarmStageFloorMaterial(uniforms: LampOpticalUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uBulbPos: uniforms.uBulbPos,
      uLightColor: uniforms.uLightColor,
      uLightPower: uniforms.uLightPower,
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uBulbPos;
      uniform vec3 uLightColor;
      uniform float uLightPower;
      varying vec3 vWorldPos;

      void main() {
        vec2 dHead = vWorldPos.xz - vec2(uBulbPos.x - 0.10, uBulbPos.z + 0.16);
        float r = length(dHead);
        float angle = atan(dHead.y, dHead.x);
        float waffleRays = 0.86 + 0.14 * cos(angle * 6.0 + 0.65) * smoothstep(0.18, 0.85, r);

        vec2 dFoot = vWorldPos.xz - vec2(0.12, -0.02);
        float footOcclusion = smoothstep(0.16, 0.68, length(dFoot * vec2(1.15, 1.15)));

        float falloff = exp(-r * r * 1.08) * smoothstep(2.45, 0.12, r);
        float energy = uLightPower * falloff * waffleRays * (0.26 + 0.74 * footOcclusion) * 0.28;

        vec3 warmFloor = uLightColor * vec3(1.0, 0.85, 0.64) * energy;
        gl_FragColor = vec4(warmFloor, 1.0);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}

class LatticeSceneController {
  private container: HTMLElement;
  private callbacks: LatticeSceneCallbacks;
  private isSoftwareGl: boolean;
  private renderer!: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private controls!: OrbitControls;
  private studioRig!: StudioLightingRig;

  private assemblyGroup = new THREE.Group();
  private bulbGroup = new THREE.Group();
  private bedGroup = new THREE.Group();
  private floorMesh!: THREE.Mesh;
  private floorMat!: THREE.ShaderMaterial;

  private microGrainTex!: THREE.CanvasTexture;
  private glowSpriteTex!: THREE.CanvasTexture;
  private cobaltFaceMat!: THREE.MeshPhysicalMaterial;
  private cobaltEdgeMat!: THREE.MeshPhysicalMaterial;
  private frostedFaceMat!: THREE.MeshPhysicalMaterial;
  private frostedEdgeMat!: THREE.MeshPhysicalMaterial;
  private cobaltMaterials!: THREE.MeshPhysicalMaterial[];
  private frostedMaterials!: THREE.MeshPhysicalMaterial[];
  private selectedMat!: THREE.MeshPhysicalMaterial;
  private dimmedCobaltMat!: THREE.MeshPhysicalMaterial;
  private dimmedFrostedMat!: THREE.MeshPhysicalMaterial;
  private edgeLineMat!: THREE.LineBasicMaterial;
  private selectedEdgeMat!: THREE.LineBasicMaterial;
  private bulbGlassMat!: THREE.MeshStandardMaterial;
  private glowSpriteCore!: THREE.Sprite;
  private glowSpriteHalo!: THREE.Sprite;

  private corePointLight!: THREE.PointLight;
  private irisFillLight!: THREE.PointLight;
  private topEdgeLight!: THREE.DirectionalLight;

  private lightUniforms: LampOpticalUniforms = {
    uBulbPos: { value: new THREE.Vector3(-0.12, 1.78, 0.12) },
    uLightColor: { value: new THREE.Color(0xffcd86) },
    uLightPower: { value: 0.92 },
  };

  private plateEntries: PlateMeshEntry[] = [];
  private bedMeshes: THREE.Mesh[] = [];
  private currentAssembly: LatticeAssembly | null = null;
  private currentBeds: LatticePrintBed[] = [];
  private viewMode: LatticeViewMode = 'lamp';
  private explodeFactor = 1.0;
  private showEdges = false;
  private selectedPartId: string | null = null;
  private isolated = false;
  private lightSettings: LatticeLightSettings = { ...DEFAULT_LATTICE_LIGHT_SETTINGS };

  private camGoalPos: THREE.Vector3 | null = null;
  private camGoalTarget: THREE.Vector3 | null = null;

  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private lastTickTime = 0;
  private disposed = false;

  private raycaster = new THREE.Raycaster();
  private pointerDownPos = { x: 0, y: 0, time: 0, button: -1 };
  private lastAspectPortrait: boolean | null = null;

  private resizeObserver: ResizeObserver | null = null;
  private onContextLostBound: (e: Event) => void;
  private onContextRestoredBound: () => void;
  private onPointerDownBound: (e: PointerEvent) => void;
  private onPointerUpBound: (e: PointerEvent) => void;

  constructor(container: HTMLElement, callbacks: LatticeSceneCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      this.callbacks.onWebglError?.('WebGL context lost');
    };
    this.onContextRestoredBound = () => this.requestRender();
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);

    this.initRendererAndScene();
  }

  private initRendererAndScene() {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);

    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: !this.isSoftwareGl,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      this.callbacks.onWebglError?.('WebGL is unavailable on this device.');
      return;
    }

    configureStudioRenderer(this.renderer, { isSoftwareGl: this.isSoftwareGl, enableShadows: true });
    const pixelRatio = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setSize(width, height, false);

    const canvas = this.renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.touchAction = 'none';
    canvas.setAttribute('data-testid', 'lamp-3d-canvas');
    this.container.innerHTML = '';
    this.container.appendChild(canvas);

    canvas.addEventListener('webglcontextlost', this.onContextLostBound);
    canvas.addEventListener('webglcontextrestored', this.onContextRestoredBound);
    canvas.addEventListener('pointerdown', this.onPointerDownBound);
    canvas.addEventListener('pointerup', this.onPointerUpBound);

    this.scene = new THREE.Scene();
    // Unified zero-ambient studio lighting rig + middle-mouse directional light steering
    this.studioRig = setupStudioEnvironmentAndLights(this.scene, this.renderer, {
      isSoftwareGl: this.isSoftwareGl,
      sceneScale: 1,
      enableShadows: false,
      fogNear: 14,
      fogFar: 32,
    });
    this.studioRig.keyLight.color.setHex(0xdcebff);
    this.studioRig.rimLight.color.setHex(0x8ec0ff);

    this.camera = new THREE.PerspectiveCamera(34, width / height, 0.05, 80);

    if (!this.isSoftwareGl) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.setPixelRatio(pixelRatio);
      this.composer.setSize(width, height);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.34,
        0.58,
        0.92,
      );
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
    }

    this.controls = createStudioOrbitControls(this.camera, canvas, {
      isSoftwareGl: this.isSoftwareGl,
      target: [-0.02, 1.14, 0.04],
      minDistance: 1.4,
      maxDistance: 16.0,
      maxPolarAngle: Math.PI * 0.495,
    });
    this.controls.dampingFactor = 0.065;
    this.controls.rotateSpeed = 0.85;
    this.controls.zoomSpeed = 0.9;
    this.controls.panSpeed = 0.7;
    this.controls.addEventListener('change', () => this.requestRender());
    this.controls.addEventListener('start', () => {
      this.camGoalPos = null;
      this.camGoalTarget = null;
    });

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.microGrainTex = createMicroGrainTexture(maxAniso);
    this.glowSpriteTex = createGlowSpriteTexture();

    this.initMaterials();
    this.initOpticalLightsAndFloor();

    this.scene.add(this.assemblyGroup);
    this.scene.add(this.bulbGroup);
    this.scene.add(this.bedGroup);

    this.resizeObserver = new ResizeObserver(() => {
      if (this.disposed) return;
      const w = Math.max(1, this.container.clientWidth);
      const h = Math.max(1, this.container.clientHeight);
      const aspect = w / h;
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
      if (this.composer) {
        this.composer.setSize(w, h);
        this.bloomPass?.resolution.set(w, h);
      }

      const isPortrait = aspect < 0.92;
      if (this.lastAspectPortrait !== null && this.lastAspectPortrait !== isPortrait) {
        this.snapCameraForMode(this.viewMode);
      }
      this.lastAspectPortrait = isPortrait;
      this.requestRender();
    });
    this.resizeObserver.observe(this.container);
  }

  private initMaterials() {
    this.cobaltFaceMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x0445a6),
      roughness: 0.38,
      metalness: 0.16,
      clearcoat: 0.14,
      clearcoatRoughness: 0.42,
      bumpMap: this.microGrainTex,
      bumpScale: 0.0014,
      envMapIntensity: 0.44,
    });
    enhanceOpticalMaterial(this.cobaltFaceMat, this.lightUniforms, 'cobalt-face');

    this.cobaltEdgeMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xd2e2f4),
      roughness: 0.24,
      metalness: 0.58,
      clearcoat: 0.18,
      clearcoatRoughness: 0.26,
      envMapIntensity: 1.05,
    });
    enhanceOpticalMaterial(this.cobaltEdgeMat, this.lightUniforms, 'cobalt-edge');
    this.cobaltMaterials = [this.cobaltFaceMat, this.cobaltEdgeMat];

    this.frostedFaceMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xdce6f2),
      roughness: 0.46,
      metalness: 0.0,
      clearcoat: 0.12,
      clearcoatRoughness: 0.44,
      transmission: this.isSoftwareGl ? 0 : 0.48,
      thickness: 0.06,
      ior: 1.49,
      attenuationColor: new THREE.Color(0xffe5b8),
      attenuationDistance: 0.36,
      transparent: true,
      opacity: this.isSoftwareGl ? 0.72 : 0.92,
      depthWrite: true,
      bumpMap: this.microGrainTex,
      bumpScale: 0.0012,
      envMapIntensity: 0.42,
    });
    enhanceOpticalMaterial(this.frostedFaceMat, this.lightUniforms, 'frosted-face');

    this.frostedEdgeMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xf4f8fc),
      roughness: 0.32,
      metalness: 0.0,
      transparent: true,
      opacity: 0.94,
      depthWrite: true,
      envMapIntensity: 0.65,
    });
    enhanceOpticalMaterial(this.frostedEdgeMat, this.lightUniforms, 'frosted-edge');
    this.frostedMaterials = [this.frostedFaceMat, this.frostedEdgeMat];

    this.selectedMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xffffff),
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.28,
      roughness: 0.25,
      metalness: 0.05,
    });

    this.dimmedCobaltMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x092446),
      roughness: 0.55,
      metalness: 0.1,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    });
    this.dimmedFrostedMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xffffff),
      roughness: 0.6,
      metalness: 0.0,
      transparent: true,
      opacity: 0.10,
      depthWrite: false,
    });

    this.edgeLineMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.28,
    });
    this.selectedEdgeMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1.0,
    });

    this.bulbGlassMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xfffaf0),
      emissive: new THREE.Color(0xffd28c),
      emissiveIntensity: 4.5,
      roughness: 0.25,
      metalness: 0.0,
    });
  }

  private initOpticalLightsAndFloor() {
    this.corePointLight = new THREE.PointLight(0xffcb80, 5.2, 6.5, 1.9);
    this.corePointLight.castShadow = !this.isSoftwareGl;
    if (this.corePointLight.castShadow) {
      this.corePointLight.shadow.mapSize.set(1024, 1024);
      this.corePointLight.shadow.camera.near = 0.06;
      this.corePointLight.shadow.camera.far = 5.5;
      this.corePointLight.shadow.bias = -0.0007;
      this.corePointLight.shadow.normalBias = 0.012;
    }
    this.scene.add(this.corePointLight);

    this.irisFillLight = new THREE.PointLight(0xffd490, 2.1, 3.6, 2.0);
    this.scene.add(this.irisFillLight);

    this.topEdgeLight = new THREE.DirectionalLight(0xeef6ff, 0.75);
    this.topEdgeLight.position.set(-1.5, 6.2, 2.0);
    this.scene.add(this.topEdgeLight);

    const floorGeom = new THREE.CircleGeometry(2.6, 64);
    floorGeom.rotateX(-Math.PI / 2);
    this.floorMat = createWarmStageFloorMaterial(this.lightUniforms);
    this.floorMesh = new THREE.Mesh(floorGeom, this.floorMat);
    this.floorMesh.position.y = -0.002;
    this.scene.add(this.floorMesh);

    const coreSpriteMat = new THREE.SpriteMaterial({
      map: this.glowSpriteTex,
      color: new THREE.Color(0xfff6e2),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    });
    this.glowSpriteCore = new THREE.Sprite(coreSpriteMat);
    this.glowSpriteCore.scale.set(1.15, 1.15, 1);
    this.bulbGroup.add(this.glowSpriteCore);

    const haloSpriteMat = new THREE.SpriteMaterial({
      map: this.glowSpriteTex,
      color: new THREE.Color(0xffcc7e),
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    });
    this.glowSpriteHalo = new THREE.Sprite(haloSpriteMat);
    this.glowSpriteHalo.scale.set(1.75, 1.75, 1);
    this.glowSpriteHalo.renderOrder = 20;
    this.bulbGroup.add(this.glowSpriteHalo);
  }

  public setAssembly(assembly: LatticeAssembly, beds: LatticePrintBed[], resetCamera = false) {
    if (!this.renderer || this.disposed) return;

    this.currentAssembly = assembly;
    this.currentBeds = beds;

    for (const entry of this.plateEntries) {
      this.assemblyGroup.remove(entry.mesh);
      entry.mesh.geometry.dispose();
      entry.edgeLines.geometry.dispose();
    }
    this.plateEntries = [];

    for (const bm of this.bedMeshes) {
      this.bedGroup.remove(bm);
      bm.geometry.dispose();
      const mat = bm.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    this.bedMeshes = [];

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const bedSpacingUnit = (256 + 26) * MM_TO_UNIT;
    const cols = beds.length <= 3 ? beds.length : Math.min(4, Math.ceil(beds.length / 2));
    const rows = Math.ceil(beds.length / cols);
    const bedOrigins = beds.map((_, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      return {
        x: (col - (cols - 1) * 0.5) * bedSpacingUnit,
        z: (row - (rows - 1) * 0.5) * bedSpacingUnit,
      };
    });

    beds.forEach((bed, i) => {
      const sizeU = bed.bedSizeMm * MM_TO_UNIT;
      const tex = createBuildPlateTexture(bed.label, bed.material === 'cobalt', maxAniso);
      const planeGeom = new THREE.PlaneGeometry(sizeU, sizeU);
      planeGeom.rotateX(-Math.PI / 2);
      const planeMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.98 });
      const bedMesh = new THREE.Mesh(planeGeom, planeMat);
      bedMesh.position.set(bedOrigins[i].x, 0.002, bedOrigins[i].z);
      this.bedGroup.add(bedMesh);
      this.bedMeshes.push(bedMesh);
    });

    const placementMap = new Map<
      string,
      { placement: LatticePackedPlacement; bedOriginX: number; bedOriginZ: number; bedSize: number }
    >();
    beds.forEach((bed, i) => {
      for (const pl of bed.placements) {
        placementMap.set(pl.partId, {
          placement: pl,
          bedOriginX: bedOrigins[i].x,
          bedOriginZ: bedOrigins[i].z,
          bedSize: bed.bedSizeMm,
        });
      }
    });

    const flatBaseQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      -Math.PI / 2,
    );
    const rotZ90 = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 0, 1),
      Math.PI / 2,
    );
    const flatRot90Quat = flatBaseQuat.clone().multiply(rotZ90);

    for (const part of assembly.parts) {
      const geom = buildLatticePlateGeometry(part, { chamfer: true });
      geom.scale(MM_TO_UNIT, MM_TO_UNIT, MM_TO_UNIT);

      const mats = part.material === 'cobalt' ? this.cobaltMaterials : this.frostedMaterials;
      const mesh = new THREE.Mesh(geom, mats);
      mesh.castShadow = !this.isSoftwareGl;
      mesh.receiveShadow = !this.isSoftwareGl;
      mesh.userData.partId = part.id;

      const edgesGeom = new THREE.EdgesGeometry(geom, 28);
      const edgeLines = new THREE.LineSegments(edgesGeom, this.edgeLineMat);
      edgeLines.visible = this.showEdges;
      mesh.add(edgeLines);

      const assembledPos = new THREE.Vector3(
        part.assembledPosition.x * MM_TO_UNIT,
        part.assembledPosition.y * MM_TO_UNIT,
        part.assembledPosition.z * MM_TO_UNIT,
      );
      const assembledQuat = new THREE.Quaternion(
        part.assembledQuaternion.x,
        part.assembledQuaternion.y,
        part.assembledQuaternion.z,
        part.assembledQuaternion.w,
      );
      const explodedPos = assembledPos.clone().add(
        new THREE.Vector3(
          part.explodeOffset.x * MM_TO_UNIT,
          part.explodeOffset.y * MM_TO_UNIT,
          part.explodeOffset.z * MM_TO_UNIT,
        ),
      );

      const packInfo = placementMap.get(part.id);
      const bedPos = new THREE.Vector3(0, part.thicknessMm * 0.5 * MM_TO_UNIT, 0);
      let bedQuat = flatBaseQuat.clone();
      if (packInfo) {
        const { placement, bedOriginX, bedOriginZ, bedSize } = packInfo;
        const halfBed = bedSize * 0.5 * MM_TO_UNIT;
        bedPos.set(
          bedOriginX - halfBed + placement.x * MM_TO_UNIT,
          part.thicknessMm * 0.5 * MM_TO_UNIT + 0.005,
          bedOriginZ + halfBed - placement.y * MM_TO_UNIT,
        );
        if (placement.rotated90) bedQuat = flatRot90Quat.clone();
      }

      const initPos =
        this.viewMode === 'bed'
          ? bedPos.clone()
          : this.viewMode === 'explode'
            ? assembledPos.clone().lerp(explodedPos, this.explodeFactor)
            : assembledPos.clone();
      const initQuat = this.viewMode === 'bed' ? bedQuat.clone() : assembledQuat.clone();

      mesh.position.copy(initPos);
      mesh.quaternion.copy(initQuat);
      this.assemblyGroup.add(mesh);

      this.plateEntries.push({
        spec: part,
        mesh,
        edgeLines,
        assembledPos,
        assembledQuat,
        explodedPos,
        bedPos,
        bedQuat,
        curPos: initPos,
        curQuat: initQuat,
      });
    }

    this.rebuildBulbAndCord(assembly);
    this.applyLightSettings(this.lightSettings);
    this.updateSelectionVisuals();
    this.bedGroup.visible = this.viewMode === 'bed';
    this.bulbGroup.visible = this.viewMode !== 'bed';
    this.floorMesh.visible = this.viewMode !== 'bed';

    if (resetCamera) this.snapCameraForMode(this.viewMode);
    if (!this.isSoftwareGl) this.renderer.compile(this.scene, this.camera);
    this.requestRender();
  }

  private rebuildBulbAndCord(assembly: LatticeAssembly) {
    const keep = new Set<THREE.Object3D>([this.glowSpriteCore, this.glowSpriteHalo]);
    const toRemove = this.bulbGroup.children.filter((c) => !keep.has(c));
    for (const obj of toRemove) {
      this.bulbGroup.remove(obj);
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
    }

    const bx = assembly.bulbCenterMm.x * MM_TO_UNIT;
    const by = assembly.bulbCenterMm.y * MM_TO_UNIT;
    const bz = assembly.bulbCenterMm.z * MM_TO_UNIT;
    const r = assembly.bulbRadiusMm * MM_TO_UNIT;

    const bulbMesh = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 20), this.bulbGlassMat);
    bulbMesh.position.set(bx, by, bz);
    this.bulbGroup.add(bulbMesh);

    const sockGeom = new THREE.CylinderGeometry(r * 0.78, r * 0.74, r * 1.35, 24);
    sockGeom.rotateX(Math.PI / 2);
    const socketMesh = new THREE.Mesh(
      sockGeom,
      new THREE.MeshStandardMaterial({ color: 0x16181e, roughness: 0.45, metalness: 0.65 }),
    );
    socketMesh.position.set(bx, by, bz - r * 1.3);
    this.bulbGroup.add(socketMesh);

    const S = assembly.params.scale;
    const cordCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(bx, by, bz - r * 1.7),
      new THREE.Vector3(bx - 0.06 * S, by - 0.65 * S, bz - 0.34 * S),
      new THREE.Vector3(bx - 0.16 * S, 0.24 * S, -0.28 * S),
      new THREE.Vector3(-0.48 * S, 0.022 * S, -0.30 * S),
      new THREE.Vector3(-1.45 * S, 0.020 * S, -0.16 * S),
    ]);
    const cordMesh = new THREE.Mesh(
      new THREE.TubeGeometry(cordCurve, 32, 0.020 * S, 8, false),
      new THREE.MeshStandardMaterial({ color: 0x121317, roughness: 0.85, metalness: 0.04 }),
    );
    this.bulbGroup.add(cordMesh);

    this.glowSpriteCore.position.set(bx, by, bz + 0.08 * S);
    this.glowSpriteHalo.position.set(bx, by, bz + 0.04 * S);
    this.corePointLight.position.set(bx, by, bz);
    this.irisFillLight.position.set(bx, by, bz + 0.38 * S);
    this.lightUniforms.uBulbPos.value.set(bx, by, bz);
  }

  public setViewMode(mode: LatticeViewMode) {
    this.viewMode = mode;
    this.bedGroup.visible = mode === 'bed';
    this.bulbGroup.visible = mode !== 'bed';
    this.floorMesh.visible = mode !== 'bed';
    this.updateCameraGoalForMode(mode);
    this.requestRender();
  }

  public setExplodeFactor(factor: number) {
    this.explodeFactor = Math.max(0, Math.min(1, factor));
    this.requestRender();
  }

  public setShowEdges(show: boolean) {
    this.showEdges = show;
    this.updateSelectionVisuals();
    this.requestRender();
  }

  public setSelectedPart(partId: string | null, isolated = false) {
    this.selectedPartId = partId;
    this.isolated = partId ? isolated : false;
    this.updateSelectionVisuals();
    this.requestRender();
  }

  public applyLightSettings(settings: LatticeLightSettings) {
    this.lightSettings = { ...settings };
    const rgb = kelvinToRgb(settings.kelvin);
    _tmpColor.setRGB(rgb.r, rgb.g, rgb.b);
    const power = settings.enabled ? settings.intensity : 0;

    this.corePointLight.color.copy(_tmpColor);
    this.corePointLight.intensity = power * 5.6;
    this.irisFillLight.color.copy(_tmpColor);
    this.irisFillLight.intensity = power * 2.25;

    this.bulbGlassMat.emissive.copy(_tmpColor);
    this.bulbGlassMat.emissiveIntensity = power > 0.01 ? 1.5 + power * 4.2 : 0;
    this.bulbGlassMat.color.setHex(power > 0.01 ? 0xfffaf2 : 0x30333b);

    const coreMat = this.glowSpriteCore.material as THREE.SpriteMaterial;
    coreMat.color.copy(_tmpColor).lerp(new THREE.Color(0xffffff), 0.42);
    coreMat.opacity = power * 0.95;
    this.glowSpriteCore.visible = power > 0.02 && this.viewMode !== 'bed';

    const haloMat = this.glowSpriteHalo.material as THREE.SpriteMaterial;
    haloMat.color.copy(_tmpColor);
    haloMat.opacity = power * 0.22;
    this.glowSpriteHalo.visible = power > 0.02 && this.viewMode !== 'bed';

    if (this.bloomPass) this.bloomPass.strength = 0.12 + power * 0.28;

    this.lightUniforms.uLightColor.value.copy(_tmpColor);
    this.lightUniforms.uLightPower.value = power;

    const rim = settings.rimFill;
    this.studioRig.keyLight.intensity = 0.34 + rim * 1.05;
    this.topEdgeLight.intensity = 0.32 + rim * 1.1;
    this.studioRig.rimLight.intensity = 0.42 + rim * 1.3;
    this.scene.environmentIntensity = 0.06 + rim * 0.24;

    this.requestRender();
  }

  public resetCamera() {
    this.updateCameraGoalForMode(this.viewMode);
    this.requestRender();
  }

  private getFramedCameraPose(mode: LatticeViewMode): { pos: THREE.Vector3; target: THREE.Vector3 } {
    const aspect = this.camera ? this.camera.aspect : 1.5;
    const isPortrait = aspect < 0.95;
    const S = this.currentAssembly?.params.scale ?? 1.0;
    const portraitScale = isPortrait ? Math.min(2.15, 0.96 / Math.max(0.44, aspect)) : 1.0;

    if (mode === 'bed') {
      const count = Math.max(2, this.currentBeds.length);
      const cols = count <= 3 ? count : Math.min(4, Math.ceil(count / 2));
      const rows = Math.ceil(count / cols);
      const bedSpanX = cols * 2.84;
      const bedSpanZ = rows * 2.84;
      const vFovRad = (this.camera.fov * Math.PI) / 180;
      const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * aspect);
      const fitZ = (bedSpanZ * 0.64) / Math.tan(vFovRad / 2);
      const fitX = (bedSpanX * 0.60) / Math.tan(hFovRad / 2);
      const dist = Math.max(fitX, fitZ, 4.8);
      return {
        pos: new THREE.Vector3(0, dist * 0.98, dist * 0.48),
        target: new THREE.Vector3(0, 0.0, 0.22),
      };
    }

    if (mode === 'explode') {
      const d = 1.24 * portraitScale;
      return {
        pos: new THREE.Vector3(3.65 * S * d, 2.25 * S * d, 5.15 * S * d),
        target: new THREE.Vector3(0.02 * S, 1.20 * S, 0.25 * S),
      };
    }

    const d = portraitScale * 1.12;
    return {
      pos: new THREE.Vector3(2.74 * S * d, 1.62 * S * d, 4.52 * S * d),
      target: new THREE.Vector3(-0.02 * S, 1.14 * S, 0.04 * S),
    };
  }

  private snapCameraForMode(mode: LatticeViewMode) {
    const { pos, target } = this.getFramedCameraPose(mode);
    this.camera.position.copy(pos);
    this.controls.target.copy(target);
    this.controls.update();
    this.camGoalPos = null;
    this.camGoalTarget = null;
  }

  private updateCameraGoalForMode(mode: LatticeViewMode) {
    const { pos, target } = this.getFramedCameraPose(mode);
    if (this.isSoftwareGl) {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.update();
      this.camGoalPos = null;
      this.camGoalTarget = null;
    } else {
      this.camGoalPos = pos;
      this.camGoalTarget = target;
    }
  }

  private updateSelectionVisuals() {
    for (const entry of this.plateEntries) {
      const isSelected = entry.spec.id === this.selectedPartId;
      const shouldDim = this.isolated && this.selectedPartId !== null && !isSelected;

      if (isSelected) {
        entry.mesh.material = this.selectedMat;
      } else if (shouldDim) {
        entry.mesh.material =
          entry.spec.material === 'cobalt' ? this.dimmedCobaltMat : this.dimmedFrostedMat;
      } else {
        entry.mesh.material =
          entry.spec.material === 'cobalt' ? this.cobaltMaterials : this.frostedMaterials;
      }

      entry.edgeLines.material = isSelected ? this.selectedEdgeMat : this.edgeLineMat;
      entry.edgeLines.visible = this.showEdges || isSelected;
    }
  }

  private handlePointerDown(e: PointerEvent) {
    this.pointerDownPos = { x: e.clientX, y: e.clientY, time: performance.now(), button: e.button };
  }

  private handlePointerUp(e: PointerEvent) {
    if (e.button !== 0 || this.pointerDownPos.button !== 0) return;
    const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
    const dt = performance.now() - this.pointerDownPos.time;
    if (dist > 7 || dt > 400) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    _rayMouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    _rayMouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(_rayMouse, this.camera);
    const hits = this.raycaster.intersectObjects(this.plateEntries.map((p) => p.mesh), false);

    if (hits.length > 0) {
      const partId = hits[0].object.userData.partId as string;
      this.callbacks.onSelectPart?.(partId === this.selectedPartId ? null : partId);
    } else if (this.selectedPartId !== null) {
      this.callbacks.onSelectPart?.(null);
    }
  }

  private stepTransitions(dt: number): boolean {
    let stillMoving = false;
    const lambda = this.isSoftwareGl ? 60 : 8.5;
    const alpha = this.isSoftwareGl ? 1 : 1 - Math.exp(-lambda * dt);

    for (const entry of this.plateEntries) {
      if (this.viewMode === 'bed') {
        _targetPos.copy(entry.bedPos);
        _targetQuat.copy(entry.bedQuat);
      } else if (this.viewMode === 'explode') {
        _targetPos.lerpVectors(entry.assembledPos, entry.explodedPos, this.explodeFactor);
        _targetQuat.copy(entry.assembledQuat);
      } else {
        _targetPos.copy(entry.assembledPos);
        _targetQuat.copy(entry.assembledQuat);
      }

      if (alpha >= 0.999) {
        entry.curPos.copy(_targetPos);
        entry.curQuat.copy(_targetQuat);
      } else {
        entry.curPos.lerp(_targetPos, alpha);
        entry.curQuat.slerp(_targetQuat, alpha);
        if (
          entry.curPos.distanceToSquared(_targetPos) > 1e-6 ||
          1 - Math.abs(entry.curQuat.dot(_targetQuat)) > 1e-5
        ) {
          stillMoving = true;
        }
      }

      entry.mesh.position.copy(entry.curPos);
      entry.mesh.quaternion.copy(entry.curQuat);
    }

    if (this.camGoalPos && this.camGoalTarget) {
      const camAlpha = 1 - Math.exp(-6.5 * dt);
      this.camera.position.lerp(this.camGoalPos, camAlpha);
      this.controls.target.lerp(this.camGoalTarget, camAlpha);
      if (
        this.camera.position.distanceToSquared(this.camGoalPos) < 1e-4 &&
        this.controls.target.distanceToSquared(this.camGoalTarget) < 1e-4
      ) {
        this.camera.position.copy(this.camGoalPos);
        this.controls.target.copy(this.camGoalTarget);
        this.camGoalPos = null;
        this.camGoalTarget = null;
      } else {
        stillMoving = true;
      }
    }

    return stillMoving;
  }

  private afterDraw(cb: () => void) {
    scheduleSoftwareWebGLFrame(
      this.renderer,
      cb,
      (id) => {
        this.frameId = id;
      },
      () => this.disposed,
    );
  }

  public requestRender() {
    if (this.disposed || !this.renderer) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;
    this.frameId = requestAnimationFrame((now) => {
      if (this.disposed) return;
      this.renderDirty = false;
      const dt = this.lastTickTime ? Math.min(0.06, (now - this.lastTickTime) / 1000) : 0.016;
      this.lastTickTime = now;

      const moving = this.stepTransitions(dt);
      const controlsMoved = this.controls.update();

      if (this.composer && !this.isSoftwareGl) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }

      const done = () => {
        this.renderBusy = false;
        if (this.renderDirty || moving || controlsMoved) this.requestRender();
      };

      if (this.isSoftwareGl) this.afterDraw(done);
      else done();
    });
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver?.disconnect();

    if (this.renderer) {
      const canvas = this.renderer.domElement;
      canvas.removeEventListener('webglcontextlost', this.onContextLostBound);
      canvas.removeEventListener('webglcontextrestored', this.onContextRestoredBound);
      canvas.removeEventListener('pointerdown', this.onPointerDownBound);
      canvas.removeEventListener('pointerup', this.onPointerUpBound);
      this.controls?.dispose();
      this.studioRig?.dispose();

      for (const entry of this.plateEntries) {
        entry.mesh.geometry.dispose();
        entry.edgeLines.geometry.dispose();
      }
      for (const bm of this.bedMeshes) {
        bm.geometry.dispose();
        const mat = bm.material as THREE.MeshBasicMaterial;
        mat.map?.dispose();
        mat.dispose();
      }
      this.floorMesh?.geometry.dispose();
      this.floorMat?.dispose();
      this.cobaltFaceMat?.dispose();
      this.cobaltEdgeMat?.dispose();
      this.frostedFaceMat?.dispose();
      this.frostedEdgeMat?.dispose();
      this.selectedMat?.dispose();
      this.dimmedCobaltMat?.dispose();
      this.dimmedFrostedMat?.dispose();
      this.edgeLineMat?.dispose();
      this.selectedEdgeMat?.dispose();
      this.bulbGlassMat?.dispose();
      this.microGrainTex?.dispose();
      this.glowSpriteTex?.dispose();
      this.composer?.dispose();
      this.renderer.dispose();
    }
  }
}

interface LatticeLampStudioProps {
  activeLampId: LampId;
  onSelectLamp: (id: LampId) => void;
}

export function LatticeLampStudio({ activeLampId, onSelectLamp }: LatticeLampStudioProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<LatticeSceneController | null>(null);

  const [cadParams, setCadParams] = useState<LatticeCadParams>(DEFAULT_LATTICE_CAD_PARAMS);
  const [lightSettings, setLightSettings] = useState<LatticeLightSettings>(
    DEFAULT_LATTICE_LIGHT_SETTINGS,
  );
  const [viewMode, setViewMode] = useState<LatticeViewMode>('lamp');
  const [explodeFactor, setExplodeFactor] = useState<number>(1.0);
  const [showEdges, setShowEdges] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [isolated, setIsolated] = useState<boolean>(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [lastExportLabel, setLastExportLabel] = useState<string | null>(null);

  const assembly = useMemo(() => generateLatticeAssembly(cadParams), [cadParams]);
  const beds = useMemo(() => packLatticePrintBeds(assembly.parts, 256, 6, 8), [assembly]);

  const selectedPart = useMemo(
    () => assembly.parts.find((p) => p.id === selectedPartId) ?? null,
    [assembly, selectedPartId],
  );

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const controller = new LatticeSceneController(el, {
      onSelectPart: (partId) => {
        setSelectedPartId(partId);
        if (partId) {
          setDrawerOpen(true);
        } else {
          setIsolated(false);
        }
      },
      onWebglError: (msg) => setWebglError(msg),
    });
    controllerRef.current = controller;

    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  const initialCameraSnappedRef = useRef(false);
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.setAssembly(assembly, beds, !initialCameraSnappedRef.current);
    initialCameraSnappedRef.current = true;
  }, [assembly, beds]);

  useEffect(() => {
    controllerRef.current?.setViewMode(viewMode);
  }, [viewMode]);

  useEffect(() => {
    controllerRef.current?.setExplodeFactor(explodeFactor);
  }, [explodeFactor]);

  useEffect(() => {
    controllerRef.current?.setShowEdges(showEdges);
  }, [showEdges]);

  useEffect(() => {
    controllerRef.current?.applyLightSettings(lightSettings);
  }, [lightSettings]);

  useEffect(() => {
    controllerRef.current?.setSelectedPart(selectedPartId, isolated);
  }, [selectedPartId, isolated]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'h' || e.key === 'H') {
        setDrawerOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        if (selectedPartId) {
          setSelectedPartId(null);
          setIsolated(false);
        } else {
          setDrawerOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedPartId]);

  const flashExport = useCallback((label: string) => {
    setLastExportLabel(label);
    window.setTimeout(() => {
      setLastExportLabel((cur) => (cur === label ? null : cur));
    }, 3200);
  }, []);

  const handleExport = useCallback(
    (kind: LatticeExportKind) => {
      const tStr = cadParams.thicknessMm.toFixed(1).replace('.', 'p');
      const tolStr = cadParams.toleranceMm.toFixed(2).replace('.', 'p');

      if (kind === '3mf-kit') {
        const bytes = buildLattice3MFPackage(assembly, beds);
        triggerDataDownload(bytes, `lattice01-kit-${tStr}mm-tol${tolStr}.3mf`, 'model/3mf');
        flashExport('SAVED .3MF KIT');
      } else if (kind === 'stl-bed-cobalt') {
        const bytes = buildLatticePrintBedSTL(assembly, beds, 'cobalt');
        triggerDataDownload(bytes, `lattice01-cobalt-bed-${tStr}mm.stl`, 'application/octet-stream');
        flashExport('SAVED COBALT .STL');
      } else if (kind === 'stl-bed-frosted') {
        const bytes = buildLatticePrintBedSTL(assembly, beds, 'frosted');
        triggerDataDownload(bytes, `lattice01-frosted-bed-${tStr}mm.stl`, 'application/octet-stream');
        flashExport('SAVED FROSTED .STL');
      } else if (kind === 'stl-assembled') {
        const bytes = buildLatticeAssembledSTL(assembly);
        triggerDataDownload(bytes, `lattice01-assembled-${tStr}mm.stl`, 'application/octet-stream');
        flashExport('SAVED MASTER .STL');
      } else if (kind === 'dxf-flat') {
        const dxf = buildLatticeFlatPackDXF(assembly, beds);
        triggerDataDownload(dxf, `lattice01-flatpack-${tStr}mm.dxf`, 'application/dxf');
        flashExport('SAVED .DXF SHEET');
      }
    },
    [assembly, beds, cadParams.thicknessMm, cadParams.toleranceMm, flashExport],
  );

  const handleExportSinglePart = useCallback(
    (part: LatticePlateSpec) => {
      const bytes = buildLatticeSinglePartSTL(part);
      triggerDataDownload(bytes, `lattice01-${part.id.toLowerCase()}.stl`, 'application/octet-stream');
      flashExport(`SAVED ${part.id} .STL`);
    },
    [flashExport],
  );

  const handleStepPart = useCallback(
    (delta: number) => {
      const list = assembly.parts;
      if (list.length === 0) return;
      const curIdx = selectedPartId ? list.findIndex((p) => p.id === selectedPartId) : -1;
      const nextIdx = (curIdx + delta + list.length) % list.length;
      setSelectedPartId(list[nextIdx].id);
    },
    [assembly.parts, selectedPartId],
  );

  const dims = assembly.overallDimensionsMm;
  const capsuleMeta = lastExportLabel
    ? lastExportLabel
    : selectedPart
      ? `${selectedPart.id} · ${Math.round(selectedPart.bounds2D.width)}×${Math.round(selectedPart.bounds2D.height)} MM`
      : `${Math.round(dims.width)}×${Math.round(dims.depth)}×${Math.round(dims.height)} MM · ${assembly.parts.length} PARTS`;

  return (
    <main
      className="relative h-screen w-screen overflow-hidden bg-black text-white"
      data-view-mode={viewMode}
      data-part-count={assembly.parts.length}
      data-bed-count={beds.length}
    >
      <StudioTitleOverlay
        title="Lattice 01"
        widthMm={dims.width}
        depthMm={dims.depth}
        heightMm={dims.height}
        partCount={assembly.parts.length}
      />

      <div ref={mountRef} className="h-full w-full bg-black" />

      {webglError && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black px-6 text-center">
          <div className="max-w-sm rounded-[24px] border border-white/20 bg-black p-6">
            <h2 className="text-xs uppercase tracking-[0.1em] text-white">WEBGL UNAVAILABLE</h2>
            <p className="mt-2 text-xs text-white/55">{webglError}</p>
            <button
              type="button"
              onClick={() => handleExport('3mf-kit')}
              className="mt-4 rounded-full bg-white px-4 py-1.5 text-xs uppercase tracking-[0.08em] text-black"
            >
              DOWNLOAD 3MF
            </button>
          </div>
        </div>
      )}

      <StudioCapsule
        activeLampId={activeLampId}
        onSelectLamp={onSelectLamp}
        metaText={capsuleMeta}
        expanded={drawerOpen}
        onToggleExpanded={() => setDrawerOpen((prev) => !prev)}
        onDownload={() =>
          selectedPart ? handleExportSinglePart(selectedPart) : handleExport('3mf-kit')
        }
        downloadLabel={
          selectedPart ? `Download ${selectedPart.id} STL` : 'Download Lattice 3MF Print Kit'
        }
        downloadTitle={
          selectedPart ? `Download ${selectedPart.id} STL` : 'Download Lattice 3MF Print Kit'
        }
      >
        {selectedPart && (
          <StudioControlRow label="Part">
            <button
              type="button"
              onClick={() => handleStepPart(-1)}
              aria-label="Previous part"
              title="Previous part"
              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => handleStepPart(1)}
              aria-label="Next part"
              title="Next part"
              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60"
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setIsolated((prev) => !prev)}
              className={studioPillClass(isolated)}
            >
              {isolated ? 'Show All' : 'Isolate'}
            </button>
            <button
              type="button"
              onClick={() => handleExportSinglePart(selectedPart)}
              className={studioPillClass(false)}
            >
              STL
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedPartId(null);
                setIsolated(false);
              }}
              className={studioPillClass(false)}
            >
              Clear
            </button>
          </StudioControlRow>
        )}

        <StudioControlRow label="View">
          {(['lamp', 'explode', 'bed'] as LatticeViewMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              aria-pressed={viewMode === mode}
              className={studioPillClass(viewMode === mode)}
            >
              {mode === 'lamp' ? 'Lamp' : mode === 'explode' ? 'Explode' : 'Bed'}
            </button>
          ))}
          <button
            type="button"
            onClick={() => controllerRef.current?.resetCamera()}
            className={studioPillClass(false)}
          >
            Reset
          </button>
        </StudioControlRow>

        <StudioControlRow label="Kelvin">
          {LATTICE_KELVIN_PRESETS.map((k) => {
            const active = Math.abs(lightSettings.kelvin - k) < 120;
            return (
              <button
                key={k}
                type="button"
                onClick={() =>
                  setLightSettings((prev) => ({ ...prev, enabled: true, kelvin: k }))
                }
                aria-pressed={active}
                className={studioPillClass(active)}
              >
                {k}K
              </button>
            );
          })}
        </StudioControlRow>

        <StudioControlRow label="Export">
          <button
            type="button"
            onClick={() => handleExport('3mf-kit')}
            className={studioPillClass(true)}
          >
            3MF Kit
          </button>
          <button
            type="button"
            onClick={() => handleExport('stl-bed-cobalt')}
            className={studioPillClass(false)}
          >
            Cobalt STL
          </button>
          <button
            type="button"
            onClick={() => handleExport('stl-bed-frosted')}
            className={studioPillClass(false)}
          >
            Frost STL
          </button>
          <button
            type="button"
            onClick={() => handleExport('stl-assembled')}
            className={studioPillClass(false)}
          >
            Master STL
          </button>
          <button
            type="button"
            onClick={() => handleExport('dxf-flat')}
            className={studioPillClass(false)}
          >
            DXF
          </button>
        </StudioControlRow>

        <div className="grid grid-cols-2 gap-2">
          <StudioSwitchRow
            label="Light"
            checked={lightSettings.enabled}
            onToggle={() =>
              setLightSettings((prev) => ({ ...prev, enabled: !prev.enabled }))
            }
          />
          <StudioSwitchRow
            label="Edges"
            checked={showEdges}
            onToggle={() => setShowEdges((prev) => !prev)}
          />
        </div>

        <div className="grid grid-cols-2 gap-x-5 gap-y-3 border-t border-white/15 pt-3.5">
          <StudioSlider
            id="lattice-output"
            label="Output"
            displayValue={`${Math.round(lightSettings.intensity * 100)}%`}
            min={5}
            max={100}
            step={1}
            value={Math.round(lightSettings.intensity * 100)}
            onChange={(v) =>
              setLightSettings((prev) => ({
                ...prev,
                enabled: true,
                intensity: v / 100,
              }))
            }
          />

          <StudioSlider
            id="lattice-rim"
            label="Rim Fill"
            displayValue={`${Math.round(lightSettings.rimFill * 100)}%`}
            min={0}
            max={100}
            step={2}
            value={Math.round(lightSettings.rimFill * 100)}
            onChange={(v) =>
              setLightSettings((prev) => ({
                ...prev,
                rimFill: v / 100,
              }))
            }
          />

          <StudioSlider
            id="lattice-thickness"
            label="Thickness"
            displayValue={`${cadParams.thicknessMm.toFixed(1)} mm`}
            min={2.0}
            max={4.0}
            step={0.2}
            value={cadParams.thicknessMm}
            onChange={(v) =>
              setCadParams((prev) => ({
                ...prev,
                thicknessMm: v,
              }))
            }
          />

          <StudioSlider
            id="lattice-kerf"
            label="Kerf Fit"
            displayValue={`+${cadParams.toleranceMm.toFixed(2)} mm`}
            min={0.05}
            max={0.35}
            step={0.05}
            value={cadParams.toleranceMm}
            onChange={(v) =>
              setCadParams((prev) => ({
                ...prev,
                toleranceMm: v,
              }))
            }
          />

          {viewMode === 'explode' && (
            <div className="col-span-2">
              <StudioSlider
                id="lattice-explode"
                label="Explode"
                displayValue={`${Math.round(explodeFactor * 100)}%`}
                min={0}
                max={100}
                step={2}
                value={Math.round(explodeFactor * 100)}
                onChange={(v) => setExplodeFactor(v / 100)}
              />
            </div>
          )}
        </div>
      </StudioCapsule>
    </main>
  );
}

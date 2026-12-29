import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

import {
  CompassMarker,
  DEFAULT_WAVE_DEFORM,
  DEFAULT_WAVE_HEIGHT,
  DEFAULT_WAVE_IRREGULARITY,
  InteractKind,
  MAX_MISSION_DURATION,
  MAX_WAVE_DEFORM,
  MAX_WAVE_HEIGHT,
  MAX_WAVE_IRREGULARITY,
  MIN_MISSION_DURATION,
  MIN_WAVE_DEFORM,
  MIN_WAVE_HEIGHT,
  MIN_WAVE_IRREGULARITY,
  MissionPhase,
  PART_DEFINITIONS,
  PartId,
  PartRuntimeState,
  QualityTier,
  TOTAL_MISSION_TIME,
  TouchModePref,
  SEABED_Y,
  RANGER_POS,
  RANGER_YAW,
} from './types';
import { createTextureLibrary } from './utils/textures';
import { WorldWetnessUniforms } from './utils/wetness';
import { SkyGargantua, SKY_HORIZON_COLOR, GARGANTUA_DIR, computeEclipsedHorizonColor } from './world/SkyGargantua';
import { WaterSimulation } from './world/WaterSimulation';
import { UnifiedOceanWave } from './world/UnifiedOceanWave';
import { DebrisField } from './world/DebrisField';
import { RangerModel } from './models/RangerModel';
import { loadAstronautAssets, AstronautRig } from './models/AstronautModel';
import {
  buildSalvagePartMesh,
  createWorldSalvageObjects,
  loadSalvageTemplates,
  WorldSalvageObject,
} from './models/SalvagePartModels';
import { ParticleSystem } from './systems/ParticleSystem';
import { WaterSplashSystem } from './systems/WaterSplashSystem';
import { AstronautController } from './systems/AstronautController';
import { CameraController } from './systems/CameraController';
import { GameplayDirector, GameplayEventHooks } from './systems/GameplayDirector';
import { TouchControls } from './systems/TouchControls';
import { AudioEngine } from './audio/AudioEngine';
import { HUD } from './ui/HUD';

/**
 * Cinema-grade IMAX 65mm optical post pass:
 *  - Luminance-weighted tri-channel silver-halide film grain
 *  - Subtle radial lens chromatic aberration
 *  - Filmic contrast & cool slate shadow grading
 *  - First-person EVA helmet visor refracting sliding water droplets + gasket rim + breath mist
 */
const CINEMATIC_GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uMist: { value: 0 },
    uWaveShadow: { value: 0 },
    uEclipse: { value: 0 },
    uFirstPerson: { value: 0 },
    uVisorWetness: { value: 0.45 },
    uExertion: { value: 0 },
    uResolution: { value: new THREE.Vector2(1920, 1080) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uMist;
    uniform float uWaveShadow;
    uniform float uEclipse;
    uniform float uFirstPerson;
    uniform float uVisorWetness;
    uniform float uExertion;
    uniform vec2 uResolution;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    vec2 hash22(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.xx + p3.yz) * p3.zy);
    }

    // Physically convincing optical visor droplet beads (strictly circular/teardrop, rim meniscus + pinpoint catchlight!)
    vec4 visorDroplets(vec2 uv, float time, float aspect) {
      vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
      vec2 offset = vec2(0.0);
      float rimDark = 0.0;
      float glint = 0.0;

      // Strong perimeter bias so center line of sight stays crystal-clear IMAX glass (ZERO confetti flecks!)
      float edgeBias = smoothstep(0.38, 0.78, length(p));
      if (edgeBias < 0.02) return vec4(0.0);

      for (int layer = 0; layer < 2; layer++) {
        float scale = layer == 0 ? 5.6 : 9.8;
        float speed = layer == 0 ? 0.042 : 0.018;
        vec2 gp = p * scale;
        gp.y += time * speed;
        vec2 cell = floor(gp);
        vec2 f = fract(gp) - 0.5;
        vec2 rnd = hash22(cell + float(layer) * 41.7);

        float thresh = layer == 0 ? 0.86 : 0.90;
        if (rnd.x + edgeBias * 0.22 > thresh) {
          vec2 dc = (rnd - 0.5) * 0.48;
          vec2 d = f - dc;
          float dropR = layer == 0 ? (0.095 + rnd.y * 0.065) : (0.048 + rnd.y * 0.032);
          vec2 dm = vec2(d.x, d.y * 0.80);
          float dist = length(dm);
          if (dist < dropR) {
            float nd = dist / dropR;
            float h = sqrt(max(0.0, 1.0 - nd * nd));
            vec2 grad = (dm / max(dropR, 0.0001)) * (1.0 - h);
            offset += grad * (layer == 0 ? 0.018 : 0.010);
            // Subtle dark Fresnel meniscus rim around real curved water bead
            rimDark = max(rimDark, smoothstep(0.68, 0.94, nd) * (1.0 - smoothstep(0.94, 1.0, nd)) * 0.22);
            // Tiny pin-sharp upper specular catchlight (NOT a flat diagonal half-disc!)
            vec2 specPt = dm - vec2(dropR * 0.26, dropR * 0.30);
            glint += exp(-dot(specPt, specPt) / max(0.0001, dropR * dropR * 0.055)) * 0.52;
          }
        }
      }
      return vec4(offset, rimDark, glint);
    }

    void main() {
      vec2 uv = vUv;
      vec2 centered = uv - 0.5;
      float r = length(centered);
      float aspect = uResolution.x / max(1.0, uResolution.y);

      float visorGlint = 0.0;
      float visorRim = 0.0;
      if (uFirstPerson > 0.5 && uVisorWetness > 0.01) {
        vec4 drop = visorDroplets(uv, uTime, aspect);
        uv = clamp(uv + drop.xy * uVisorWetness, 0.001, 0.999);
        visorRim = drop.z * uVisorWetness;
        visorGlint = drop.w * uVisorWetness;
      }

      // Subtle optical lens radial chromatic aberration (authentic 65mm glass!)
      vec2 caDir = centered * (r * r * 0.0014);
      float colR = texture2D(tDiffuse, clamp(uv + caDir, 0.001, 0.999)).r;
      float colG = texture2D(tDiffuse, uv).g;
      float colB = texture2D(tDiffuse, clamp(uv - caDir, 0.001, 0.999)).b;
      vec3 col = vec3(colR, colG, colB);

      // Subtle refractive dark meniscus rim + crisp pinpoint specular catchlight on visor droplets
      col = mix(col, col * 0.80, visorRim);
      col += vec3(0.94, 0.97, 1.0) * visorGlint;

      // Refined editorial IMAX split-tone color grade (Prussian-Cerulean shadows x Warm Champagne-Gold highlights):
      float lum0 = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float shadowMask = 1.0 - smoothstep(0.02, 0.44, lum0);
      float highMask = smoothstep(0.40, 0.95, lum0);

      // Clean velvety toe lift (prevents muddy black crush without washing out contrast)
      vec3 shadowLift = vec3(0.004, 0.011, 0.020) * (1.0 + uEclipse * 0.40);
      col += shadowLift * shadowMask;
      // Editorial Kodak-style split-tone: deep cool sapphire-teal shadows <-> warm champagne-gold highlights
      vec3 shadowTone = mix(vec3(0.92, 0.98, 1.07), vec3(0.90, 0.98, 1.09), uEclipse);
      vec3 highTone = vec3(1.055, 1.012, 0.945);
      col *= mix(vec3(1.0), shadowTone, shadowMask * 0.56);
      col *= mix(vec3(1.0), highTone, highMask * 0.50);

      // Gentle filmic S-curve for sculptural luxury contrast (safe clamped)
      vec3 sc = clamp(col, 0.0, 1.0);
      col = mix(col, sc * sc * (3.0 - 2.0 * sc), 0.08);

      // Subtle selective vibrance: lifts muted grays into crisp refined cinema color without clipping
      float cMax = max(col.r, max(col.g, col.b));
      float cMin = min(col.r, min(col.g, col.b));
      float sat = (cMax - cMin) / max(cMax, 0.001);
      float vibAmt = (1.0 - sat) * 0.14;
      float lum1 = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(lum1), col, 1.0 + vibAmt);

      // Clean airy vignette (preserves open frame brightness)
      float vig = 1.0 - smoothstep(0.40, 1.02, r);
      col *= mix(0.86, 1.0, vig);

      // Subtle curved inner EVA helmet gasket edge + breath condensation at bottom rim in FP mode
      if (uFirstPerson > 0.5) {
        float helmetCurve = length(vec2(centered.x * 0.88, centered.y * 1.08));
        float gasket = smoothstep(0.60, 0.78, helmetCurve);
        col = mix(col, col * 0.34 + vec3(0.018, 0.028, 0.040), gasket * 0.72);
        // Subtle breath fog condensation along bottom edge when sprinting/exerted
        float breathWave = 0.65 + 0.35 * sin(uTime * 1.55);
        float breathMask = (1.0 - smoothstep(0.0, 0.22, uv.y)) * (0.28 + uExertion * 0.55) * breathWave;
        col = mix(col, vec3(0.82, 0.89, 0.94), breathMask * 0.16);
      }

      // Airy glacial sea-mist lens wash when wave draws very close
      vec3 lensMistCol = mix(vec3(0.76, 0.85, 0.92), vec3(0.58, 0.73, 0.85), uWaveShadow);
      col = mix(col, lensMistCol, uMist * (0.03 + (1.0 - vig) * 0.07));

      // Silky fine 65mm silver-halide film grain (clean & refined — zero muddy noise!)
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float grainMask = clamp(0.92 - lum * 0.55, 0.22, 0.88);
      vec2 gCoord = uv * uResolution * 0.58 + fract(uTime * 13.71) * 197.3;
      float gR = (hash12(gCoord + vec2(11.3, 47.1)) + hash12(gCoord * 0.5 + 3.1) - 1.0);
      float gG = (hash12(gCoord + vec2(83.7, 19.4)) + hash12(gCoord * 0.5 + 7.9) - 1.0);
      float gB = (hash12(gCoord + vec2(29.1, 71.8)) + hash12(gCoord * 0.5 + 13.7) - 1.0);
      float mono = (gR + gG + gB) * 0.3333;
      vec3 grain = mix(vec3(mono), vec3(gR, gG, gB), 0.20);
      col += grain * (0.011 * grainMask);

      gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
    }
  `,
};

class GameApp {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly reflectionCamera: THREE.PerspectiveCamera;
  private reflectionTarget: THREE.WebGLRenderTarget;
  private refractionTarget: THREE.WebGLRenderTarget;
  private readonly waterClipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.0);
  private readonly underwaterClipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0.06);
  private readonly reflBiasMatrix = new THREE.Matrix4().set(
    0.5, 0.0, 0.0, 0.5,
    0.0, 0.5, 0.0, 0.5,
    0.0, 0.0, 0.5, 0.5,
    0.0, 0.0, 0.0, 1.0
  );
  private readonly reflMatrixTmp = new THREE.Matrix4();
  private readonly composer: EffectComposer;
  private readonly gtaoPass: GTAOPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly gradePass: ShaderPass;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly tmpFogColor = new THREE.Color();
  private readonly sunClearColor = new THREE.Color(0xffe4be);
  private readonly sunEclipseColor = new THREE.Color(0xffc984);
  private readonly sunDiffusedColor = new THREE.Color(0xd4e6fa);
  private readonly hemiSkyClear = new THREE.Color(0xd2e6fb);
  private readonly hemiSkyDark = new THREE.Color(0xb6d6f4);
  private readonly hemiGroundClear = new THREE.Color(0x1e3f58);
  private readonly hemiGroundDark = new THREE.Color(0x1a3a52);

  private readonly textures;
  private readonly worldWetness: WorldWetnessUniforms = {
    uTime: { value: 0 },
    uWaterLevel: { value: 0.03 },
    uSplashHeight: { value: 0.0 },
  };
  private readonly sky: SkyGargantua;
  private readonly waterSim: WaterSimulation;
  private readonly oceanWave: UnifiedOceanWave;
  private debris!: DebrisField;
  private ranger!: RangerModel;
  private astronautRig!: AstronautRig;
  private astronautCtrl!: AstronautController;
  private readonly cameraCtrl: CameraController;
  private readonly director = new GameplayDirector();
  private readonly gameplayHooks: GameplayEventHooks;
  private readonly particles: ParticleSystem;
  private readonly waterSplashes: WaterSplashSystem;
  private salvageObjects: WorldSalvageObject[] = [];
  private readonly carriedMeshes = new Map<PartId, THREE.Group>();
  private readonly audio = new AudioEngine();
  private readonly hud: HUD;
  private readonly touchControls: TouchControls;
  private readonly isInitialTouchDevice: boolean;
  private readonly isCompactMobile: boolean;
  private promptInteractHeld = false;
  private lastTouchEventMs = 0;
  private ready = false;
  private visorWetness = 0.42;
  private suitSurgeWetness = 0.14;

  private phase: MissionPhase = 'title';
  private paused = false;
  private quality: QualityTier = 'ultra';
  private wireframe = false;
  private readonly wireframeBg = new THREE.Color(0x060b10);
  private savedBackground: THREE.Color | THREE.Texture | THREE.CubeTexture | null = null;
  private savedFog: THREE.Fog | THREE.FogExp2 | null = null;
  private readonly meshWireMaterial = new THREE.MeshBasicMaterial({
    color: 0xd0dce6,
    wireframe: true,
    fog: false,
  });
  private readonly savedMeshMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private readonly savedHiddenForWireframe: THREE.Object3D[] = [];
  private savedShadowAutoUpdate = true;
  private missionDuration = TOTAL_MISSION_TIME;
  private baseWaveHeight = DEFAULT_WAVE_HEIGHT;
  private waveDeform = DEFAULT_WAVE_DEFORM;
  private waveIrregularity = DEFAULT_WAVE_IRREGULARITY;
  private timeRemaining = TOTAL_MISSION_TIME;
  private elapsedTime = 0;
  private missionElapsed = 0;
  private launchTime = 0;
  private carriedPartId: PartId | null = null;
  private repairHoldTime = 0;
  private repairDuration = 2.4;
  private repairingPartId: PartId | null = null;
  private forceDebugRepair = false;
  private subtitleText: string | null = 'CASE: Five Ranger modules separated on splashdown. Recover them before the wall arrives.';
  private subtitleTimer = 9;
  private showTelemetry = false;
  private pointerLocked = false;
  private isDragging = false;
  private lastDragX = 0;
  private lastDragY = 0;

  private keys = new Set<string>();
  private lastFrameMs = performance.now();
  private fpsAccum = 0;
  private fpsFrames = 0;
  private currentFps = 60;
  private currentFrameMs = 16.6;
  private lastDrawCalls = 0;
  private lastTriangles = 0;
  private frameIndex = 0;
  private smokeTick = 0;
  private sparkTick = 0;
  private lastWarnedMinute = 5;

  constructor() {
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.isInitialTouchDevice =
      'ontouchstart' in window ||
      (navigator.maxTouchPoints ?? 0) > 0 ||
      (window.matchMedia?.('(pointer: coarse)').matches ?? false);
    this.isCompactMobile = this.isInitialTouchDevice && Math.min(window.innerWidth, window.innerHeight) < 640;
    this.quality = this.isInitialTouchDevice ? 'high' : 'ultra';

    const initW = window.innerWidth;
    const initH = window.innerHeight;
    const initPr =
      this.quality === 'ultra'
        ? Math.min(window.devicePixelRatio || 1, 2)
        : Math.min(window.devicePixelRatio || 1, this.isCompactMobile ? 1.5 : 1.35);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: !this.isCompactMobile,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(initPr);
    this.renderer.setSize(initW, initH);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.localClippingEnabled = false;

    this.scene = new THREE.Scene();
    this.scene.background = SKY_HORIZON_COLOR.clone();
    this.scene.fog = new THREE.FogExp2(SKY_HORIZON_COLOR.getHex(), 0.00034);

    this.camera = new THREE.PerspectiveCamera(this.computeResponsiveFov(initW, initH), initW / Math.max(1, initH), 0.04, 32000);
    this.reflectionCamera = this.camera.clone();
    this.cameraCtrl = new CameraController(this.camera);
    this.scene.add(this.camera);

    // Real-time planar reflection & underwater-clipped refraction targets (adaptive scale for mobile GPUs!)
    const reflScale = this.quality === 'ultra' ? 0.55 : 0.42;
    const refrScale = this.quality === 'ultra' ? 0.60 : 0.46;
    const rw = Math.max(1, Math.floor(initW * reflScale));
    const rh = Math.max(1, Math.floor(initH * reflScale));
    this.reflectionTarget = new THREE.WebGLRenderTarget(rw, rh, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true,
    });
    const fw = Math.max(1, Math.floor(initW * refrScale));
    const fh = Math.max(1, Math.floor(initH * refrScale));
    const depthTex = new THREE.DepthTexture(fw, fh);
    depthTex.format = THREE.DepthFormat;
    depthTex.type = THREE.UnsignedIntType;
    this.refractionTarget = new THREE.WebGLRenderTarget(fw, fh, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true,
      depthTexture: depthTex,
    });

    // High-resolution procedural PBR textures
    this.textures = createTextureLibrary(this.renderer.capabilities.getMaxAnisotropy());

    // Sky dome + Gargantua + real PMREM environment reflections (upgrades seamlessly if /env/overcast_ocean.hdr exists)
    this.sky = new SkyGargantua();
    this.scene.add(this.sky.mesh);
    this.scene.environment = this.sky.buildEnvironmentMap(this.renderer);
    void this.sky.tryLoadHDRI(this.renderer).then((hdriEnv) => {
      if (hdriEnv) this.scene.environment = hdriEnv;
    });

    // Luminous high-altitude glacial daylight with Gargantua warm-champagne key + open sky canopy fill
    this.hemiLight = new THREE.HemisphereLight(0xd2e6fb, 0x1e3f58, 0.98);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffe4be, 3.25);
    this.sunLight.position.copy(GARGANTUA_DIR).multiplyScalar(140);
    this.sunLight.castShadow = true;
    const initShadowSize = this.quality === 'ultra' ? 2048 : 1024;
    this.sunLight.shadow.mapSize.set(initShadowSize, initShadowSize);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 280;
    // Wide 84m x 84m shadow frustum (~4.1cm/texel) covering Ranger, astronaut & surrounding wreckage
    const sc = 42;
    this.sunLight.shadow.camera.left = -sc;
    this.sunLight.shadow.camera.right = sc;
    this.sunLight.shadow.camera.top = sc;
    this.sunLight.shadow.camera.bottom = -sc;
    this.sunLight.shadow.bias = -0.00032;
    this.sunLight.shadow.normalBias = 0.024;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Luminous cool sky-canopy fill from the open sky opposite the wave so Ranger & EVA suit stay sculptural even during eclipse
    this.fillLight = new THREE.DirectionalLight(0xc6e2fb, 0.68);
    this.fillLight.position.set(-38, 36, 75);
    this.scene.add(this.fillLight);

    // Real-time 512x512 GPU ripple solver + Single Unified Ocean & Mega-Wave Mesh/Shader + Debris
    this.waterSim = new WaterSimulation(this.renderer);
    this.oceanWave = new UnifiedOceanWave(this.textures, this.waterSim);
    this.oceanWave.bindRenderTargets(
      this.reflectionTarget.texture,
      this.refractionTarget.texture,
      this.refractionTarget.depthTexture!,
      this.camera
    );
    this.scene.add(this.oceanWave.group);

    // Photorealistic ballistic water droplets & fine spray mist (zero flat cardboard sheets!)
    this.waterSplashes = new WaterSplashSystem(SKY_HORIZON_COLOR, GARGANTUA_DIR);
    this.scene.add(this.waterSplashes.group);

    // Particles (HDR arc-welding sparks + wreckage smoke + launch mist)
    this.particles = new ParticleSystem(this.textures);
    this.scene.add(this.particles.group);

    // Post-processing pipeline (WebGL2 MSAA + GTAO contact shading + selective bloom + IMAX film grade)
    const msaaSamples = !this.renderer.capabilities.isWebGL2
      ? 0
      : this.isCompactMobile
        ? 0
        : this.isInitialTouchDevice
          ? 2
          : 4;
    const msaaTarget = new THREE.WebGLRenderTarget(initW, initH, {
      type: THREE.HalfFloatType,
      samples: msaaSamples,
    });
    this.composer = new EffectComposer(this.renderer, msaaTarget);
    this.composer.setPixelRatio(initPr);
    this.composer.setSize(initW, initH);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.gtaoPass = new GTAOPass(this.scene, this.camera, window.innerWidth, window.innerHeight);
    this.gtaoPass.updateGtaoMaterial({
      radius: 0.42,
      distanceExponent: 1.8,
      thickness: 1.0,
      scale: 1.0,
      samples: 12,
      distanceFallOff: 0.9,
    });
    this.gtaoPass.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 6,
      radiusExponent: 2,
      rings: 2,
      samples: 8,
    });
    this.gtaoPass.output = GTAOPass.OUTPUT.Default;
    this.gtaoPass.blendIntensity = 0.52;
    // Exclude custom vertex-shader & transparent VFX meshes from GTAO's overrideMaterial G-Buffer pass!
    // Otherwise Three.js renders MegaWave's raw un-displaced 18km x 350m quad at z=0, sky dome,
    // and instanced splash/mist quads into GTAO depth/normals, creating a giant dark slab across the screen.
    const origGtaoRender = this.gtaoPass.render.bind(this.gtaoPass);
    this.gtaoPass.render = (renderer, writeBuffer, readBuffer, deltaTime, maskActive) => {
      const hidden: THREE.Object3D[] = [];
      const hideIfVisible = (obj: THREE.Object3D | undefined) => {
        if (obj && obj.visible) {
          obj.visible = false;
          hidden.push(obj);
        }
      };
      hideIfVisible(this.sky.mesh);
      hideIfVisible(this.oceanWave.mesh);
      hideIfVisible(this.oceanWave.mistMesh);
      hideIfVisible(this.waterSplashes.group);
      hideIfVisible(this.particles.group);
      if (this.ranger) {
        for (const pm of this.ranger.plumeMeshes) hideIfVisible(pm);
        for (const fc of this.ranger.floodCones) hideIfVisible(fc);
      }
      for (const s of this.salvageObjects) {
        hideIfVisible(s.flareSprite);
        hideIfVisible(s.beaconBeam);
      }
      try {
        origGtaoRender(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
      } finally {
        for (const obj of hidden) obj.visible = true;
      }
    };
    this.gtaoPass.enabled = this.quality === 'ultra';
    this.composer.addPass(this.gtaoPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.floor(initW * 0.5), Math.floor(initH * 0.5)),
      0.20,
      0.34,
      1.05
    );
    this.composer.addPass(this.bloomPass);
    this.gradePass = new ShaderPass(CINEMATIC_GRADE_SHADER);
    this.gradePass.uniforms.uResolution.value.set(initW, initH);
    this.composer.addPass(this.gradePass);
    this.composer.addPass(new OutputPass());

    const hudRoot = document.getElementById('hud-root')!;

    // HUD
    this.hud = new HUD(hudRoot, {
      onStart: () => this.startGame(),
      onRetry: () => this.resetGame(true),
      onReturnTitle: () => this.resetGame(false),
      onTogglePause: () => this.togglePause(),
      onSetDuration: (sec) => this.setMissionDuration(sec),
      onSetWaveHeight: (meters) => this.setWaveHeight(meters),
      onSetWaveDeform: (amount) => this.setWaveDeform(amount),
      onSetWaveIrregularity: (amount) => this.setWaveIrregularity(amount),
      onToggleQuality: (q) => this.setQuality(q),
      onToggleWireframe: () => this.toggleWireframe(),
      onToggleMute: () => this.toggleMute(),
      onTogglePerspective: () => {
        this.cameraCtrl.firstPerson = !this.cameraCtrl.firstPerson;
      },
      onSetTouchModePref: (pref: TouchModePref) => this.touchControls.setPref(pref),
      onSetTouchSensitivity: (sens: number) => this.touchControls.setSensitivity(sens),
      onWeldTap: () => {
        this.audio.unlock();
        if (this.phase === 'playing' && !this.paused && this.astronautCtrl?.isRepairing) {
          this.fireWeldStrike();
        }
      },
      onPromptPress: () => {
        this.audio.unlock();
        if (this.phase !== 'playing' || this.paused) return;
        this.promptInteractHeld = true;
        this.handleQuickInteract();
      },
      onPromptRelease: () => {
        this.promptInteractHeld = false;
        this.releaseInteractHold();
      },
    });

    // Multi-touch controls for mobile phones & tablets
    this.touchControls = new TouchControls(hudRoot, this.canvas, {
      onLookDelta: (dx, dy) => {
        if (this.phase === 'playing' && !this.paused) {
          this.cameraCtrl.addLookDelta(dx, dy);
        }
      },
      onZoomDelta: (deltaY) => {
        if (this.phase === 'playing' && !this.paused) {
          this.cameraCtrl.addZoomDelta(deltaY);
        }
      },
      onInteractDown: () => {
        if (this.phase === 'playing' && !this.paused) {
          this.handleQuickInteract();
        }
      },
      onInteractUp: () => {
        this.releaseInteractHold();
      },
      onBraceDown: () => {
        if (this.phase === 'playing' && !this.paused && !this.astronautCtrl.isBracing) {
          this.astronautCtrl.isBracing = true;
          this.audio.playBootLock(true);
        }
      },
      onBraceUp: () => {
        if (this.astronautCtrl?.isBracing) {
          this.astronautCtrl.isBracing = false;
          this.audio.playBootLock(false);
        }
      },
      onQuench: () => {
        if (this.phase === 'playing' && !this.paused) {
          this.director.quenchIgniter(this.gameplayHooks);
        }
      },
      onWeldStrike: () => {
        if (this.phase === 'playing' && !this.paused && this.astronautCtrl?.isRepairing) {
          this.fireWeldStrike();
        }
      },
      onSonar: () => {
        if (this.phase === 'playing' && !this.paused) {
          this.director.triggerSonar(this.astronautCtrl.position.x, this.astronautCtrl.position.z, this.gameplayHooks);
        }
      },
      onDash: () => {
        if (this.phase === 'playing' && !this.paused) {
          this.tryTriggerHydroDash(true);
        }
      },
      onToss: () => {
        if (this.phase === 'playing' && !this.paused) {
          this.throwCarriedPart();
        }
      },
      onModeChanged: () => {
        // HUD picks up touchMode automatically on next frame
      },
      onUserGesture: () => {
        this.lastTouchEventMs = performance.now();
        this.audio.unlock();
      },
    });

    this.gameplayHooks = {
      onSonarPing: () => {
        this.audio.playSonarPing();
        const px = this.astronautCtrl.position.x;
        const pz = this.astronautCtrl.position.z;
        this.waterSim.addDrop(px, pz, 1.4, -0.32, 0.65);
        // Report nearest unrecovered module via CASE telemetry
        let best: WorldSalvageObject | null = null;
        let bestD = Infinity;
        for (const s of this.salvageObjects) {
          if (s.installed || s.carried) continue;
          const d = Math.hypot(px - s.group.position.x, pz - s.group.position.z);
          if (d < bestD) {
            bestD = d;
            best = s;
          }
        }
        if (best) {
          this.subtitleText = `CASE: Sonar sweep locked — ${best.def.name} (${best.def.code}) at ${Math.round(bestD)}m.`;
          this.subtitleTimer = 4.2;
        } else {
          this.subtitleText = 'CASE: Sonar sweep clear — all remaining signals accounted for.';
          this.subtitleTimer = 3.5;
        }
      },
      onSurgeWarn: (msg) => {
        this.audio.playSurgeWarn();
        this.subtitleText = msg;
        this.subtitleTimer = 5.5;
        this.cameraCtrl.addShake(0.22);
      },
      onSurgeHit: (bracedOrSheltered, pushZ, fumble) => {
        this.audio.playSurgeImpact(bracedOrSheltered);
        const px = this.astronautCtrl.position.x;
        const pz = this.astronautCtrl.position.z;
        this.waterSplashes.spawnFootSplash(px, pz, 0, 1, bracedOrSheltered ? 1.55 : 2.1, (ix, iz, r, s, f) =>
          this.waterSim.addDrop(ix, iz, r, s, f)
        );
        this.visorWetness = Math.min(1, this.visorWetness + (bracedOrSheltered ? 0.42 : 0.68));
        this.suitSurgeWetness = Math.min(1, this.suitSurgeWetness + (bracedOrSheltered ? 0.55 : 0.95));
        this.cameraCtrl.addShake(bracedOrSheltered ? 0.34 : 0.75);
        if (!bracedOrSheltered) {
          this.astronautCtrl.applyKnockback(0, pushZ);
          this.astronautCtrl.stamina = Math.max(0, this.astronautCtrl.stamina - 0.22);
          if (fumble && this.carriedPartId) {
            this.dropCarriedPart();
            this.subtitleText = 'CASE: Undertow tore the module loose! Lock mag-boots [SPACE] before surges hit!';
            this.subtitleTimer = 5.0;
          }
        } else {
          this.subtitleText = 'CASE: Good brace! Precursor bore deflected — keep moving!';
          this.subtitleTimer = 3.5;
        }
      },
      onPerfectWeld: () => {
        this.audio.playPerfectWeld();
        const tipPos = new THREE.Vector3();
        this.astronautRig.torchTip.getWorldPosition(tipPos);
        this.particles.spawnSparks(tipPos, 40, true);
        this.cameraCtrl.addShake(0.16);
      },
      onWeldMiss: () => {
        this.audio.playWeldSputter();
        const tipPos = new THREE.Vector3();
        this.astronautRig.torchTip.getWorldPosition(tipPos);
        this.particles.spawnSparks(tipPos, 6, false);
      },
      onIgniterOverheat: () => {
        this.audio.playWeldSputter();
        this.dropCarriedPart();
        this.subtitleText = 'CASE: Thermal lockout! Igniter dropped to cool — tap [SPACE] to dip-quench next time!';
        this.subtitleTimer = 5.5;
      },
      onIgniterQuench: () => {
        this.audio.playQuench();
        const px = this.astronautCtrl.position.x;
        const pz = this.astronautCtrl.position.z;
        this.waterSim.addDrop(px, pz, 1.15, -0.4, 0.78);
        this.waterSplashes.spawnFootSplash(px, pz, 0, 1, 1.15);
        this.subtitleText = 'CASE: Igniter core quenched in seawater — thermal load stabilized.';
        this.subtitleTimer = 3.2;
      },
      onModuleLanded: (id, x, z) => {
        const obj = this.salvageObjects.find((s) => s.def.id === id);
        if (obj) {
          obj.carried = false;
          obj.group.visible = true;
          obj.group.position.set(x, SEABED_Y + 0.34, z);
        }
        this.waterSim.addDrop(x, z, 1.4, -0.58, 0.88);
        this.waterSplashes.spawnFootSplash(x, z, 0, 1, 1.45);
        this.audio.playModuleLand();
      },
    };

    this.bindEvents();

    // Load sculpted Blender 5.3 SOMA-77 Astronaut & Hero FP Hands asynchronously
    void this.initAstronautAndStart();
  }

  private async initAstronautAndStart(): Promise<void> {
    // Load all Blender 5.3 sculpted GLB assets concurrently (astronaut, FP hands, salvage modules, debris, Ranger)!
    await loadSalvageTemplates(this.textures, this.worldWetness);

    const [astronautRig, ranger, debris] = await Promise.all([
      loadAstronautAssets(this.textures),
      RangerModel.load(this.textures, this.worldWetness),
      DebrisField.load(this.textures, this.worldWetness),
    ]);

    this.astronautRig = astronautRig;
    this.ranger = ranger;
    this.debris = debris;

    this.scene.add(this.debris.group);
    this.waterSim.setObstacles(RANGER_POS, RANGER_YAW, this.debris.colliders);
    this.scene.add(this.ranger.root);

    // 5 Scattered Salvage Modules (using sculpted Blender templates!)
    this.salvageObjects = createWorldSalvageObjects(this.textures);
    for (const s of this.salvageObjects) {
      this.scene.add(s.group);
    }

    this.scene.add(this.astronautRig.root);
    this.astronautCtrl = new AstronautController(this.astronautRig);

    for (const def of PART_DEFINITIONS) {
      const m = buildSalvagePartMesh(def.id, this.textures);
      m.scale.setScalar(0.68);
      m.visible = false;
      this.astronautRig.carryAnchor.add(m);
      this.carriedMeshes.set(def.id, m);
    }

    this.installDebugBridge();
    this.oceanWave.update(0, this.timeRemaining, new THREE.Vector3(0, 1.6, 0), this.missionDuration, this.waterSim, 0, this.ranger.exhaustWorldPos);
    this.ranger.update(0, 0, 0);
    this.ready = true;
    this.loop(performance.now());
  }

  private computeResponsiveFov(width: number, height: number): number {
    const aspect = width / Math.max(1, height);
    if (aspect >= 1.05) return 58;
    // Gently widen vertical FOV on portrait phones/tablets so horizontal view doesn't feel cramped
    const t = THREE.MathUtils.clamp((1.05 - aspect) / 0.62, 0, 1);
    return 58 + t * 18;
  }

  private handleViewportResize(): void {
    const w = Math.max(1, Math.round(window.visualViewport?.width ?? window.innerWidth));
    const h = Math.max(1, Math.round(window.visualViewport?.height ?? window.innerHeight));
    this.camera.fov = this.computeResponsiveFov(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.reflectionCamera.fov = this.camera.fov;
    this.reflectionCamera.aspect = this.camera.aspect;
    this.reflectionCamera.updateProjectionMatrix();
    const reflScale = this.quality === 'ultra' ? 0.55 : 0.42;
    const refrScale = this.quality === 'ultra' ? 0.60 : 0.46;
    this.reflectionTarget.setSize(Math.max(1, Math.floor(w * reflScale)), Math.max(1, Math.floor(h * reflScale)));
    this.refractionTarget.setSize(Math.max(1, Math.floor(w * refrScale)), Math.max(1, Math.floor(h * refrScale)));
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloomPass.resolution.set(Math.floor(w * 0.5), Math.floor(h * 0.5));
    this.gradePass.uniforms.uResolution.value.set(w, h);
  }

  private setQuality(q: QualityTier): void {
    this.quality = q;
    const pr =
      q === 'ultra'
        ? Math.min(window.devicePixelRatio || 1, 2)
        : Math.min(window.devicePixelRatio || 1, this.isCompactMobile ? 1.5 : 1.35);
    const shadowSize = q === 'ultra' ? 2048 : 1024;
    if (this.sunLight.shadow.mapSize.x !== shadowSize) {
      this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
    this.renderer.setPixelRatio(pr);
    this.composer.setPixelRatio(pr);
    this.gtaoPass.enabled = q === 'ultra';
    this.bloomPass.enabled = true;
    this.handleViewportResize();
  }

  public toggleWireframe(): void {
    this.setWireframe(!this.wireframe);
  }

  public setWireframe(enabled: boolean): void {
    if (this.wireframe === enabled) return;
    this.wireframe = enabled;

    if (enabled) {
      this.savedBackground = this.scene.background;
      this.savedFog = this.scene.fog;
      this.scene.background = this.wireframeBg;
      this.scene.fog = null;

      this.savedHiddenForWireframe.length = 0;
      const hideIfVisible = (obj: THREE.Object3D | undefined) => {
        if (obj && obj.visible) {
          obj.visible = false;
          this.savedHiddenForWireframe.push(obj);
        }
      };

      hideIfVisible(this.sky.mesh);
      hideIfVisible(this.oceanWave.mistMesh);
      hideIfVisible(this.waterSplashes.group);
      hideIfVisible(this.particles.group);
      if (this.ranger) {
        for (const pm of this.ranger.plumeMeshes) hideIfVisible(pm);
        for (const fc of this.ranger.floodCones) hideIfVisible(fc);
      }
      for (const s of this.salvageObjects) {
        hideIfVisible(s.flareSprite);
        hideIfVisible(s.beaconBeam);
      }

      this.savedShadowAutoUpdate = this.renderer.shadowMap.autoUpdate;
      this.renderer.shadowMap.autoUpdate = false;

      this.savedMeshMaterials.clear();
      this.scene.traverse((obj) => {
        if (obj instanceof THREE.Sprite || obj instanceof THREE.Points) {
          hideIfVisible(obj);
          return;
        }
        if (!(obj instanceof THREE.Mesh)) return;
        this.savedMeshMaterials.set(obj, obj.material);
        if (obj === this.oceanWave.mesh) {
          obj.material = this.oceanWave.wireMaterial;
        } else {
          obj.material = this.meshWireMaterial;
        }
      });
    } else {
      this.scene.background = this.savedBackground;
      this.scene.fog = this.savedFog;
      this.renderer.shadowMap.autoUpdate = this.savedShadowAutoUpdate;
      for (const [mesh, prevMat] of this.savedMeshMaterials.entries()) {
        mesh.material = prevMat;
      }
      this.savedMeshMaterials.clear();
      for (const obj of this.savedHiddenForWireframe) {
        obj.visible = true;
      }
      this.savedHiddenForWireframe.length = 0;
    }
  }

  private toggleMute(): void {
    this.audio.unlock();
    this.audio.setMuted(!this.audio.isMuted());
  }

  public setPaused(p: boolean): void {
    if (p && this.phase !== 'playing' && this.phase !== 'launching') return;
    if (this.paused === p) return;
    this.paused = p;
    this.audio.setPaused(p);
    if (p) {
      this.keys.clear();
      this.isDragging = false;
      this.promptInteractHeld = false;
      this.touchControls.resetInputs();
      if (document.pointerLockElement === this.canvas) {
        document.exitPointerLock?.();
      }
    } else {
      this.lastFrameMs = performance.now();
    }
  }

  public togglePause(): void {
    if (this.phase !== 'playing' && this.phase !== 'launching') return;
    this.setPaused(!this.paused);
  }

  public setMissionDuration(seconds: number): void {
    const clamped = THREE.MathUtils.clamp(Math.round(seconds), MIN_MISSION_DURATION, MAX_MISSION_DURATION);
    this.missionDuration = clamped;
    if (this.phase === 'title') {
      this.timeRemaining = clamped;
      this.lastWarnedMinute = Math.ceil(clamped / 60);
      if (this.ready) {
        this.oceanWave.update(this.elapsedTime, clamped * (235 / 300), this.astronautCtrl?.position ?? new THREE.Vector3(0, 1.6, 0), clamped, this.waterSim, 0, this.ranger.exhaustWorldPos);
      }
    } else if (this.phase === 'playing') {
      this.timeRemaining = THREE.MathUtils.clamp(clamped - this.missionElapsed, 10, clamped);
      this.lastWarnedMinute = Math.ceil(this.timeRemaining / 60);
      if (this.ready) {
        this.oceanWave.update(this.elapsedTime, this.timeRemaining, this.astronautCtrl?.position ?? new THREE.Vector3(0, 1.6, 0), clamped, this.waterSim, 0, this.ranger.exhaustWorldPos);
      }
    }
  }

  public setWaveHeight(heightMeters: number): void {
    const clamped = THREE.MathUtils.clamp(Math.round(heightMeters), MIN_WAVE_HEIGHT, MAX_WAVE_HEIGHT);
    this.baseWaveHeight = clamped;
    this.oceanWave.setBaseHeight(clamped);
    if (this.ready) {
      const waveTimeRef = this.phase === 'title' ? this.missionDuration * (235 / 300) : this.timeRemaining;
      this.oceanWave.update(this.elapsedTime, waveTimeRef, this.astronautCtrl?.position ?? new THREE.Vector3(0, 1.6, 0), this.missionDuration, this.waterSim, 0, this.ranger.exhaustWorldPos);
    }
  }

  public setWaveDeform(amount: number): void {
    const clamped = THREE.MathUtils.clamp(Math.round(amount * 20) / 20, MIN_WAVE_DEFORM, MAX_WAVE_DEFORM);
    this.waveDeform = clamped;
    this.oceanWave.setDeformAmount(clamped);
    if (this.ready) {
      const waveTimeRef = this.phase === 'title' ? this.missionDuration * (235 / 300) : this.timeRemaining;
      this.oceanWave.update(this.elapsedTime, waveTimeRef, this.astronautCtrl?.position ?? new THREE.Vector3(0, 1.6, 0), this.missionDuration, this.waterSim, 0, this.ranger.exhaustWorldPos);
    }
  }

  public setWaveIrregularity(amount: number): void {
    const clamped = THREE.MathUtils.clamp(Math.round(amount * 20) / 20, MIN_WAVE_IRREGULARITY, MAX_WAVE_IRREGULARITY);
    this.waveIrregularity = clamped;
    this.oceanWave.setIrregularity(clamped);
    if (this.ready) {
      const waveTimeRef = this.phase === 'title' ? this.missionDuration * (235 / 300) : this.timeRemaining;
      this.oceanWave.update(this.elapsedTime, waveTimeRef, this.astronautCtrl?.position ?? new THREE.Vector3(0, 1.6, 0), this.missionDuration, this.waterSim, 0, this.ranger.exhaustWorldPos);
    }
  }

  public startGame(): void {
    this.audio.unlock();
    this.paused = false;
    this.audio.setPaused(false);
    this.timeRemaining = this.missionDuration;
    this.lastWarnedMinute = Math.ceil(this.missionDuration / 60);
    this.phase = 'playing';
    this.subtitleText = 'CASE: Five Ranger modules separated on splashdown. Recover them before the wall arrives.';
    this.subtitleTimer = 8.5;
    // Slight friendly initial ripples under astronaut boots
    this.waterSim.addDrop(this.astronautCtrl.position.x, this.astronautCtrl.position.z, 0.8, -0.3);
  }

  public resetGame(autoStart = false): void {
    this.paused = false;
    this.promptInteractHeld = false;
    this.touchControls.resetInputs();
    this.audio.setPaused(false);
    this.timeRemaining = this.missionDuration;
    this.missionElapsed = 0;
    this.launchTime = 0;
    this.carriedPartId = null;
    this.repairHoldTime = 0;
    this.repairingPartId = null;
    this.lastWarnedMinute = Math.ceil(this.missionDuration / 60);
    this.forceDebugRepair = false;
    this.director.reset();
    this.astronautCtrl.isCarrying = false;
    this.astronautCtrl.carryHeavy = false;
    this.astronautCtrl.coolantBoost = false;
    this.astronautCtrl.isRepairing = false;
    this.astronautCtrl.isBracing = false;
    this.astronautCtrl.stamina = 1;
    this.astronautCtrl.dashCharge = 1;
    this.astronautCtrl.setForcedWadingSpeed(0);
    this.astronautCtrl.teleport(-4.5, 15.5, Math.PI);
    this.cameraCtrl.yaw = 0.08;
    this.cameraCtrl.pitch = 0.06;
    this.cameraCtrl.clearOverride();
    this.astronautRig.root.visible = true;

    for (const s of this.salvageObjects) {
      s.installed = false;
      s.carried = false;
      s.group.visible = true;
      s.group.position.set(s.def.worldPos[0], SEABED_Y + 0.34, s.def.worldPos[1]);
      this.ranger.setBayInstalled(s.def.id, false);
    }
    for (const m of this.carriedMeshes.values()) m.visible = false;
    this.particles.clear();
    this.waterSplashes.clear();
    this.visorWetness = 0.42;

    this.ranger.update(this.elapsedTime, 0, 0);
    this.phase = autoStart ? 'playing' : 'title';
    this.subtitleText = 'CASE: Five Ranger modules separated on splashdown. Recover them before the wall arrives.';
    this.subtitleTimer = 8;
  }

  private getInstalledCount(): number {
    let n = 0;
    for (const s of this.salvageObjects) if (s.installed) n++;
    return n;
  }

  private setCarriedPart(id: PartId | null): void {
    if (this.carriedPartId) {
      const oldM = this.carriedMeshes.get(this.carriedPartId);
      if (oldM) oldM.visible = false;
      const oldObj = this.salvageObjects.find((s) => s.def.id === this.carriedPartId);
      if (oldObj && !oldObj.installed) {
        oldObj.carried = false;
      }
    }
    this.carriedPartId = id;
    this.astronautCtrl.isCarrying = id !== null;
    if (id) {
      const m = this.carriedMeshes.get(id);
      if (m) m.visible = true;
      const obj = this.salvageObjects.find((s) => s.def.id === id);
      if (obj) {
        obj.carried = true;
        obj.group.visible = false;
      }
    }
  }

  private dropCarriedPart(): void {
    if (!this.carriedPartId) return;
    const obj = this.salvageObjects.find((s) => s.def.id === this.carriedPartId);
    if (obj) {
      obj.carried = false;
      obj.group.visible = true;
      const fx = this.astronautCtrl.position.x + Math.sin(this.astronautCtrl.yaw) * 1.1;
      const fz = this.astronautCtrl.position.z + Math.cos(this.astronautCtrl.yaw) * 1.1;
      obj.group.position.set(fx, SEABED_Y + 0.34, fz);
      this.waterSim.addDrop(fx, fz, 1.1, -0.45, 0.72);
      this.waterSplashes.spawnFootSplash(fx, fz, 0, 1, 1.25);
      this.audio.playModuleLand();
    }
    this.setCarriedPart(null);
  }

  private throwCarriedPart(): void {
    if (!this.carriedPartId) return;
    const id = this.carriedPartId;
    const obj = this.salvageObjects.find((s) => s.def.id === id);
    const dirX = -Math.sin(this.cameraCtrl.yaw);
    const dirZ = -Math.cos(this.cameraCtrl.yaw);
    this.setCarriedPart(null);
    if (obj) {
      obj.carried = false;
      obj.group.visible = true;
      obj.group.position.set(
        this.astronautCtrl.position.x + dirX * 0.9,
        1.05,
        this.astronautCtrl.position.z + dirZ * 0.9
      );
    }
    this.director.startModuleThrow(id, this.astronautCtrl.position.x, this.astronautCtrl.position.z, dirX, dirZ);
    this.audio.playModuleThrow();
  }

  private fireWeldStrike(): boolean {
    if (!this.astronautCtrl.isRepairing || !this.carriedPartId) return false;
    const res = this.director.attemptWeldStrike(this.gameplayHooks);
    if (res.bonus !== 0) {
      this.repairHoldTime = Math.max(0, this.repairHoldTime + res.bonus * this.repairDuration);
    }
    return res.hit;
  }

  private releaseInteractHold(): void {
    if (this.keys.has('KeyE') || this.touchControls.interactHeld || this.promptInteractHeld) return;
    this.repairHoldTime = 0;
    this.repairingPartId = null;
    this.director.cutHoldProgress = 0;
    if (this.astronautCtrl) {
      this.astronautCtrl.isRepairing = false;
    }
  }

  private tryTriggerHydroDash(allowForwardFallback: boolean): void {
    const keyFwd = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const keyRight = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    let fwd = THREE.MathUtils.clamp(keyFwd + this.touchControls.fwd, -1, 1);
    const right = THREE.MathUtils.clamp(keyRight + this.touchControls.right, -1, 1);
    if (Math.abs(fwd) <= 0.01 && Math.abs(right) <= 0.01) {
      if (!allowForwardFallback) return;
      fwd = 1;
    }
    const sinY = Math.sin(this.cameraCtrl.yaw);
    const cosY = Math.cos(this.cameraCtrl.yaw);
    let dx = -sinY * fwd + cosY * right;
    let dz = -cosY * fwd - sinY * right;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    if (this.astronautCtrl.triggerHydroDash(dx, dz)) {
      this.audio.playDashBurst();
      this.waterSplashes.spawnFootSplash(this.astronautCtrl.position.x, this.astronautCtrl.position.z, dx, dz, 1.65, (ix, iz, r, s, f) =>
        this.waterSim.addDrop(ix, iz, r, s, f)
      );
      this.suitSurgeWetness = Math.min(1, this.suitSurgeWetness + 0.32);
      this.cameraCtrl.addShake(0.20);
    }
  }

  private bindEvents(): void {
    window.addEventListener('resize', () => this.handleViewportResize());
    window.addEventListener('orientationchange', () => {
      window.setTimeout(() => this.handleViewportResize(), 120);
    });
    window.visualViewport?.addEventListener('resize', () => this.handleViewportResize());

    window.addEventListener(
      'touchstart',
      () => {
        this.lastTouchEventMs = performance.now();
        this.audio.unlock();
      },
      { passive: true, capture: true }
    );

    window.addEventListener('keydown', (e) => {
      if ((e.code === 'KeyP' || e.code === 'Escape') && !e.repeat && (this.phase === 'playing' || this.phase === 'launching')) {
        e.preventDefault();
        this.togglePause();
        return;
      }
      if (e.code === 'KeyM') this.toggleMute();
      if (e.code === 'F3') {
        e.preventDefault();
        this.showTelemetry = !this.showTelemetry;
      }
      if (this.paused) return;

      this.keys.add(e.code);
      if (e.code === 'KeyV') this.cameraCtrl.firstPerson = !this.cameraCtrl.firstPerson;
      if (e.code === 'KeyQ' && this.phase === 'playing') {
        this.throwCarriedPart();
      }
      if (e.code === 'KeyF' && this.phase === 'playing') {
        this.director.triggerSonar(this.astronautCtrl.position.x, this.astronautCtrl.position.z, this.gameplayHooks);
      }
      if (e.code === 'Space' && (this.phase === 'playing' || this.phase === 'launching')) {
        e.preventDefault();
        if (this.phase === 'playing' && !e.repeat) {
          if (this.astronautCtrl.isRepairing) {
            this.fireWeldStrike();
          } else if (this.carriedPartId === 'igniter' && this.director.igniterHeat > 0.22 && !this.director.surgeActive) {
            this.director.quenchIgniter(this.gameplayHooks);
          } else if (!this.astronautCtrl.isBracing) {
            this.astronautCtrl.isBracing = true;
            this.audio.playBootLock(true);
          }
        }
      }
      if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && this.phase === 'playing' && !e.repeat) {
        this.tryTriggerHydroDash(false);
      }
      if (e.code === 'KeyE' && this.phase === 'playing' && !e.repeat) {
        this.handleQuickInteract();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (this.paused) return;
      if (e.code === 'KeyE') {
        this.releaseInteractHold();
      }
      if (e.code === 'Space' && this.astronautCtrl.isBracing) {
        this.astronautCtrl.isBracing = false;
        this.audio.playBootLock(false);
      }
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('mousedown', (e) => {
      // Ignore synthetic compatibility mouse events fired right after touch gestures
      if (performance.now() - this.lastTouchEventMs < 650) return;
      this.audio.unlock();
      if (this.phase !== 'playing' || this.paused) return;
      if (e.button === 2) {
        this.director.triggerSonar(this.astronautCtrl.position.x, this.astronautCtrl.position.z, this.gameplayHooks);
        return;
      }
      if (e.button === 0 && this.astronautCtrl.isRepairing) {
        this.fireWeldStrike();
      }
      if (!this.touchControls.isActive() && document.pointerLockElement !== this.canvas && e.button === 0) {
        try {
          this.canvas.requestPointerLock?.();
        } catch {
          // Fallback to drag-look seamlessly
        }
      }
      this.isDragging = true;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
    });

    window.addEventListener('mouseup', () => {
      this.isDragging = false;
    });

    window.addEventListener('mousemove', (e) => {
      if (this.phase !== 'playing' || this.paused) return;
      if (document.pointerLockElement === this.canvas) {
        this.cameraCtrl.addLookDelta(e.movementX, e.movementY);
      } else if (this.isDragging) {
        this.cameraCtrl.addLookDelta(e.clientX - this.lastDragX, e.clientY - this.lastDragY);
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
      }
    });

    this.canvas.addEventListener('wheel', (e) => {
      if (this.phase === 'playing' && !this.paused) this.cameraCtrl.addZoomDelta(e.deltaY);
    }, { passive: true });

    document.addEventListener('pointerlockchange', () => {
      const wasLocked = this.pointerLocked;
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (wasLocked && !this.pointerLocked && (this.phase === 'playing' || this.phase === 'launching') && !this.paused) {
        this.setPaused(true);
      }
    });
  }

  private handleQuickInteract(): void {
    const px = this.astronautCtrl.position.x;
    const pz = this.astronautCtrl.position.z;

    // 1. If all 5 installed (or Emergency 4/5 Override in final 45s) & near boarding ramp -> IGNITE & LAUNCH!
    const installedCount = this.getInstalledCount();
    const emergencyThreshold = Math.min(45, this.missionDuration * 0.25);
    const canLaunch = installedCount === 5 || (installedCount >= 4 && this.timeRemaining <= emergencyThreshold);
    if (canLaunch && !this.carriedPartId) {
      const rampPos = this.ranger.getBoardingWorldPos();
      if (Math.hypot(px - rampPos.x, pz - rampPos.z) < 6.8) {
        this.triggerLaunch();
        return;
      }
    }

    // 2. If not carrying anything -> pick up nearest scattered part within 4.2m (unless clamped avionics)
    if (!this.carriedPartId) {
      let best: WorldSalvageObject | null = null;
      let bestD = 4.2;
      for (const s of this.salvageObjects) {
        if (s.installed || s.carried) continue;
        const d = Math.hypot(px - s.group.position.x, pz - s.group.position.z);
        if (d < bestD) {
          bestD = d;
          best = s;
        }
      }
      if (best) {
        if (best.def.needsCut && !this.director.avionicsFreed) {
          // Handled smoothly by holding E in updateGameplay!
          return;
        }
        this.setCarriedPart(best.def.id);
        this.audio.playPickup();
        this.waterSim.addDrop(best.group.position.x, best.group.position.z, 0.9, -0.35);
        this.subtitleText = `CASE: ${best.def.name} secured. ${best.def.traitHint}`;
        this.subtitleTimer = 5.5;
      }
    }
  }

  public triggerLaunch(): void {
    if (this.phase === 'launching' || this.phase === 'escaped') return;
    this.phase = 'launching';
    this.launchTime = 0;
    this.astronautRig.root.visible = false;
    this.audio.playLaunchIgnition();
    this.subtitleText = 'CASE: Main aerospikes firing. Hold on — climbing out of gravity well!';
    this.subtitleTimer = 8;
  }

  private updateGameplay(dt: number): { promptText: string | null; promptSub: string | null; interactKind: InteractKind } {
    if (this.phase !== 'playing') {
      return { promptText: null, promptSub: null, interactKind: 'none' };
    }

    this.timeRemaining = Math.max(0, this.timeRemaining - dt);
    this.missionElapsed += dt;

    if (this.subtitleTimer > 0) {
      this.subtitleTimer -= dt;
      if (this.subtitleTimer <= 0) this.subtitleText = null;
    }

    // Dramatic CASE milestone warnings
    const minsLeft = Math.ceil(this.timeRemaining / 60);
    if (minsLeft < this.lastWarnedMinute && minsLeft > 0) {
      this.lastWarnedMinute = minsLeft;
      if (minsLeft === 3) {
        this.subtitleText = 'CASE: Three minutes to impact. That wall is moving faster than projected.';
        this.subtitleTimer = 6;
      } else if (minsLeft === 1) {
        this.subtitleText = 'CASE: Sixty seconds! Forget the checklist — get the last module welded now!';
        this.subtitleTimer = 6;
      }
    }

    // Wave impact check!
    if (this.timeRemaining <= 0) {
      this.phase = 'wiped_out';
      this.audio.playWaveWipeout();
      return { promptText: null, promptSub: null, interactKind: 'none' };
    }

    const px = this.astronautCtrl.position.x;
    const pz = this.astronautCtrl.position.z;
    let promptText: string | null = null;
    let promptSub: string | null = null;
    let interactKind: InteractKind = 'none';
    const isTouch = this.touchControls.isActive();

    // Sync unique module physical traits onto AstronautController
    this.astronautCtrl.carryHeavy = this.carriedPartId === 'fuel_cell';
    this.astronautCtrl.coolantBoost = this.carriedPartId === 'coolant';

    // Sync airborne parabolic thrown module visual position
    if (this.director.thrownModule && this.director.thrownModule.active) {
      const tm = this.director.thrownModule;
      const obj = this.salvageObjects.find((s) => s.def.id === tm.id);
      if (obj) {
        obj.group.visible = true;
        obj.group.position.copy(tm.pos);
        obj.group.rotation.y += dt * 4.5;
      }
    }

    const installedCount = this.getInstalledCount();
    const relayInstalled = this.salvageObjects.some((s) => s.def.id === 'relay' && s.installed);
    const emergencyThreshold = Math.min(45, this.missionDuration * 0.25);
    const emergencyLaunchReady = installedCount === 4 && this.timeRemaining <= emergencyThreshold;
    const holdingE = this.keys.has('KeyE') || this.touchControls.interactHeld || this.promptInteractHeld;

    if ((installedCount === 5 || emergencyLaunchReady) && !this.carriedPartId) {
      const rampPos = this.ranger.getBoardingWorldPos();
      const dRamp = Math.hypot(px - rampPos.x, pz - rampPos.z);
      if (dRamp < 6.8) {
        interactKind = emergencyLaunchReady ? 'override' : 'launch';
        promptText = emergencyLaunchReady
          ? isTouch
            ? 'TAP LAUNCH — EMERGENCY OVERRIDE (4/5)'
            : '[E] EMERGENCY OVERRIDE LAUNCH (4/5)'
          : isTouch
            ? 'TAP LAUNCH — BOARD RANGER & IGNITE'
            : '[E] BOARD RANGER & IGNITE';
        promptSub = emergencyLaunchReady
          ? 'CRITICAL WAVE DISTANCE — SCRUB FINAL MODULE & LAUNCH NOW'
          : 'ALL 5 SUBSYSTEMS ONLINE — LAUNCH IMMEDIATELY';
      }
    } else if (this.carriedPartId) {
      // Allow player to weld carried part at its matching bay (or within Ranger flank for smooth play)
      const bay = this.ranger.bays.get(this.carriedPartId);
      const dBay = bay ? Math.hypot(px - bay.worldAnchor.x, pz - bay.worldAnchor.z) : 99;
      const dHull = Math.hypot(px - this.ranger.root.position.x, pz - this.ranger.root.position.z);

      if (bay && (dBay < 5.6 || dHull < 10.2)) {
        const def = PART_DEFINITIONS.find((d) => d.id === this.carriedPartId)!;
        interactKind = 'weld';
        if (holdingE) {
          this.astronautCtrl.isRepairing = true;
          this.repairingPartId = this.carriedPartId;
          const weldRate = relayInstalled ? 1.22 : 1.0;
          this.repairHoldTime += dt * weldRate;

          // Emit sizzling arc-welding sparks + light right at unified RightHand torch tip!
          const tipPos = new THREE.Vector3();
          this.astronautRig.torchTip.getWorldPosition(tipPos);
          this.particles.spawnSparks(tipPos, 5, true);

          promptText = `WELDING ${def.shortName}... ${Math.min(100, Math.round((this.repairHoldTime / this.repairDuration) * 100))}%`;
          promptSub = isTouch
            ? `${def.bayName} · TAP ARC LOCK ON GOLD ZONE (+38%)`
            : `${def.bayName} · TAP [SPACE / CLICK] ON GOLD ZONE (+38%)`;

          if (this.repairHoldTime >= this.repairDuration) {
            this.completeInstall(this.carriedPartId);
          }
        } else {
          if (!this.forceDebugRepair) this.astronautCtrl.isRepairing = false;
          this.repairingPartId = null;
          this.repairHoldTime = Math.max(0, this.repairHoldTime - dt * 1.5);
          promptText = isTouch ? `HOLD WELD — ${def.shortName}` : `[HOLD E] WELD ${def.shortName}`;
          promptSub = `${def.bayName}${relayInstalled ? ' · CASE+ SPEED BOOST ACTIVE' : ''}`;
        }
      } else {
        if (!this.forceDebugRepair) this.astronautCtrl.isRepairing = false;
        this.repairHoldTime = 0;
      }
    } else {
      if (!this.forceDebugRepair) this.astronautCtrl.isRepairing = false;
      this.repairHoldTime = 0;
      // Check nearest scattered part
      let best: WorldSalvageObject | null = null;
      let bestD = 4.2;
      for (const s of this.salvageObjects) {
        if (s.installed || s.carried) continue;
        const d = Math.hypot(px - s.group.position.x, pz - s.group.position.z);
        if (d < bestD) {
          bestD = d;
          best = s;
        }
      }
      if (best) {
        if (best.def.needsCut && !this.director.avionicsFreed) {
          interactKind = 'cut';
          if (holdingE) {
            this.astronautCtrl.isRepairing = true;
            this.director.cutHoldProgress += dt / 1.05;
            const tipPos = new THREE.Vector3();
            this.astronautRig.torchTip.getWorldPosition(tipPos);
            this.particles.spawnSparks(tipPos, 5, true);
            promptText = `CUTTING HULL CLAMP... ${Math.min(100, Math.round(this.director.cutHoldProgress * 100))}%`;
            promptSub = best.def.name;
            if (this.director.cutHoldProgress >= 1.0) {
              this.director.avionicsFreed = true;
              this.director.cutHoldProgress = 0;
              this.astronautCtrl.isRepairing = false;
              this.setCarriedPart(best.def.id);
              this.audio.playClampCutComplete();
              this.subtitleText = 'CASE: Structural clamp sheared! Avionics Gyro free — bring it to Port Forward Bay.';
              this.subtitleTimer = 5.0;
            }
          } else {
            this.director.cutHoldProgress = Math.max(0, this.director.cutHoldProgress - dt * 1.4);
            promptText = isTouch
              ? `HOLD CUT — CLAMPED ${best.def.shortName}`
              : `[HOLD E] PLASMA-CUT CLAMPED ${best.def.shortName}`;
            promptSub = best.def.traitHint;
          }
        } else {
          interactKind = 'pickup';
          promptText = isTouch
            ? `TAP PICK UP — ${best.def.name.toUpperCase()}`
            : `[E] PICK UP ${best.def.name.toUpperCase()}`;
          promptSub = `${best.def.traitTag} · ${best.def.description}`;
        }
      }
    }

    return { promptText, promptSub, interactKind };
  }

  private completeInstall(id: PartId): void {
    const obj = this.salvageObjects.find((s) => s.def.id === id);
    if (obj) {
      obj.installed = true;
      obj.carried = false;
      obj.group.visible = false;
    }
    this.ranger.setBayInstalled(id, true);
    this.setCarriedPart(null);
    this.repairHoldTime = 0;
    this.repairingPartId = null;
    this.astronautCtrl.isRepairing = false;
    this.audio.playInstallComplete();

    const count = this.getInstalledCount();
    if (count === 5) {
      this.subtitleText = 'CASE: All systems green! Get to the aft boarding ramp — ignition ready!';
      this.subtitleTimer = 9;
    } else {
      this.subtitleText = `CASE: Bay sealed (${count}/5 online). Locate the next transponder signal.`;
      this.subtitleTimer = 5;
    }
  }

  private buildCompassMarkers(): CompassMarker[] {
    const markers: CompassMarker[] = [];
    const px = this.astronautCtrl.position.x;
    const pz = this.astronautCtrl.position.z;
    const camFwdX = -Math.sin(this.cameraCtrl.yaw);
    const camFwdZ = -Math.cos(this.cameraCtrl.yaw);

    const addMarker = (id: string, label: string, tx: number, tz: number, color: string, kind: CompassMarker['kind'], clarity: number) => {
      const dx = tx - px;
      const dz = tz - pz;
      const dist = Math.hypot(dx, dz);
      const targetAngle = Math.atan2(-dx, -dz);
      let offset = targetAngle - this.cameraCtrl.yaw;
      while (offset > Math.PI) offset -= Math.PI * 2;
      while (offset < -Math.PI) offset += Math.PI * 2;
      markers.push({ id, label, angleOffset: offset, distance: dist, color, kind, clarity });
    };

    // Suppress unused warning
    void camFwdX; void camFwdZ;

    // Ranger marker
    const rampPos = this.ranger.getBoardingWorldPos();
    const installed = this.getInstalledCount();
    const emergencyThreshold = Math.min(45, this.missionDuration * 0.25);
    const canBoard = installed === 5 || (installed >= 4 && this.timeRemaining <= emergencyThreshold);
    addMarker(
      'ranger',
      canBoard ? 'BOARD' : 'RANGER',
      canBoard ? rampPos.x : this.ranger.root.position.x,
      canBoard ? rampPos.z : this.ranger.root.position.z,
      canBoard ? '#38e59b' : '#ffffff',
      'ranger',
      1.0
    );

    // Remaining parts (crystal clear right after Hydro-Sonar ping; fades into ocean static over time!)
    const partClarity = THREE.MathUtils.clamp(this.director.sonarLockTimer / 10, 0.22, 1.0);
    for (const s of this.salvageObjects) {
      if (s.installed || s.carried) continue;
      addMarker(s.def.id, s.def.code, s.group.position.x, s.group.position.z, s.def.accentCss, 'part', partClarity);
    }

    // Mega-wave direction (bright legible coral red)
    addMarker('wave', 'WALL', px, this.oceanWave.waveZ, '#ff988a', 'wave', 1.0);

    return markers;
  }

  private loop = (now: number): void => {
    if (!this.ready) return;
    requestAnimationFrame(this.loop);
    const rawDt = (now - this.lastFrameMs) / 1000;
    this.lastFrameMs = now;

    // Live FPS tracking
    this.fpsAccum += rawDt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.4) {
      this.currentFps = this.fpsFrames / this.fpsAccum;
      this.currentFrameMs = (this.fpsAccum / this.fpsFrames) * 1000;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    // Freeze simulation, timers, physics, and audio while paused
    if (this.paused && (this.phase === 'playing' || this.phase === 'launching')) {
      if (this.wireframe) {
        this.renderer.render(this.scene, this.camera);
      } else {
        this.composer.render();
      }
      this.syncHud(false, this.oceanWave.getWaveDistance(this.astronautCtrl.position.z), null, null, 'none');
      return;
    }

    const dt = Math.min(rawDt, 0.05);
    this.elapsedTime += dt;

    // Gather WASD + Shift + Touch Virtual Joystick input
    const keyFwd = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const keyRight = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const input = {
      fwd: THREE.MathUtils.clamp(keyFwd + this.touchControls.fwd, -1, 1),
      right: THREE.MathUtils.clamp(keyRight + this.touchControls.right, -1, 1),
      sprint: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchControls.sprint,
    };

    const { promptText, promptSub, interactKind } = this.updateGameplay(dt);

    // Advance interactive launch sequence (hold SPACE/W or touch FULL THRUST to spool thrust fast; CASE auto-spools after 1.4s!)
    let launchProgress = 0;
    let launchGlow = 0;
    if (this.phase === 'launching') {
      const manualThrust = this.keys.has('Space') || this.keys.has('KeyW') || this.touchControls.thrustHeld;
      if (manualThrust) {
        this.director.launchSpool = Math.min(1, this.director.launchSpool + dt * 0.72);
      } else if (this.launchTime > 1.4) {
        this.director.launchSpool = Math.min(1, this.director.launchSpool + dt * 0.48);
      }
      const spoolBoost = 0.55 + this.director.launchSpool * 0.75;
      this.launchTime += dt * spoolBoost;
      launchProgress = Math.min(1, this.launchTime / 6.5);
      launchGlow = Math.max(0, 1 - Math.max(0, launchProgress - 0.35) * 1.45);
      if (launchProgress < 0.72) {
        const intensity = (0.75 + this.director.launchSpool * 0.45) + Math.sin(this.elapsedTime * 15) * 0.25;
        this.particles.spawnLaunchSteam(this.ranger.exhaustWorldPos, intensity);
        this.waterSplashes.spawnLaunchSplashRing(this.ranger.exhaustWorldPos, intensity * 0.9);
        this.waterSim.addDrop(this.ranger.exhaustWorldPos.x, this.ranger.exhaustWorldPos.z, 3.6, -0.60, 0.95);
      }
      if (this.launchTime >= 6.8) {
        this.phase = 'escaped';
      }
    }

    // Update GameplayDirector (Hydro-Sonar, Precursor Tidal Surges, Arc-Welding Minigame, Module Traits!)
    const sheltered = this.director.isPlayerSheltered(
      this.astronautCtrl.position.x,
      this.astronautCtrl.position.z,
      this.debris.colliders
    );
    this.director.update(
      dt,
      this.elapsedTime,
      this.phase === 'playing',
      this.astronautCtrl.position.x,
      this.astronautCtrl.position.z,
      this.astronautCtrl.isBracing,
      sheltered,
      this.astronautCtrl.isRepairing && this.carriedPartId !== null,
      this.carriedPartId,
      this.timeRemaining,
      this.gameplayHooks,
      this.missionDuration
    );

    // Update world wave state before motion so waveShadow & geometric Gargantua eclipse drive lighting/tension
    const waveTimeRef = this.phase === 'title' ? this.missionDuration * (235 / 300) : this.timeRemaining;
    this.oceanWave.update(
      this.elapsedTime,
      waveTimeRef,
      this.astronautCtrl.position,
      this.missionDuration,
      this.waterSim,
      launchGlow,
      this.ranger.exhaustWorldPos,
      {
        originX: this.director.sonarOriginX,
        originZ: this.director.sonarOriginZ,
        radius: this.director.sonarRadius,
        alpha: this.director.sonarAlpha,
      },
      {
        z: this.director.surgeZ,
        strength: this.director.surgeStrength,
      }
    );
    const waveShadow = this.oceanWave.shadowFactor; // exact sin^2(waveSubtendAngle) ∈ [0, 1]
    const eclipse = this.oceanWave.eclipseFactor;
    const eclipseRim = this.oceanWave.eclipseRim;
    // High-altitude daylight ambient with natural IMAX auto-exposure adaptation (>=0.82 even during full eclipse!)
    const ambientFactor = THREE.MathUtils.clamp((1 - waveShadow * 0.12) * (1 - eclipse * 0.06), 0.82, 1.0);
    const atmosShadow = 1.0 - ambientFactor;
    const drawDown = this.oceanWave.getDrawDownFactor();

    // Update Astronaut Kimodo SOMA-77 physics, contralateral gait, & continuous dual-ankle wakes!
    this.astronautCtrl.update(
      dt,
      this.elapsedTime,
      input,
      this.cameraCtrl.yaw,
      this.debris.colliders,
      {
        onFootstep: (wx, wz, dx, dz, spd, isKick) => {
          const intensity = Math.min(1.5, 0.62 + spd * 0.14);
          this.waterSplashes.spawnFootSplash(
            wx,
            wz,
            dx,
            dz,
            intensity,
            (ix, iz, rad, str, foam) => this.waterSim.addDrop(ix, iz, rad, str, foam)
          );
          if (spd > 5.5) this.suitSurgeWetness = Math.min(1, this.suitSurgeWetness + 0.06);
          this.audio.playFootstep(spd, isKick);
        },
        onLegMove: (lx, lz, lvx, lvz, rx, rz, rvx, rvz, spd) => {
          const lSpd = Math.hypot(lvx, lvz);
          const rSpd = Math.hypot(rvx, rvz);
          const lFoam = Math.min(0.28, lSpd * 0.036);
          const rFoam = Math.min(0.28, rSpd * 0.036);
          const lStr = Math.min(0.15, 0.024 + lSpd * 0.016);
          const rStr = Math.min(0.15, 0.024 + rSpd * 0.016);
          if (lSpd > 0.35) {
            this.waterSim.addDirectionalWake(lx, lz, lvx, lvz, 0.42, lStr, lFoam);
            this.waterSplashes.spawnShinSpray(lx, lz, lvx, lvz, lSpd);
          }
          if (rSpd > 0.35) {
            this.waterSim.addDirectionalWake(rx, rz, rvx, rvz, 0.42, rStr, rFoam);
            this.waterSplashes.spawnShinSpray(rx, rz, rvx, rvz, rSpd);
          }
          void spd;
        },
      },
      this.phase === 'playing',
      this.cameraCtrl.firstPerson,
      waveShadow,
      !this.cameraCtrl.hasOverride()
    );

    // Adaptive luminous cinema lighting:
    // Source A — Gargantua Key Light transitions gracefully from warm champagne direct sun to soft diffused crest-spill light (NEVER drops to 0!)
    const gargVis = Math.max(0, 1 - eclipse);
    this.sunLight.intensity = THREE.MathUtils.lerp(0.95, 3.25, gargVis);
    this.sunLight.shadow.intensity = gargVis * 0.88;
    this.sunLight.color
      .copy(this.sunDiffusedColor)
      .lerp(this.sunClearColor, gargVis)
      .lerp(this.sunEclipseColor, eclipseRim * 0.72);

    // Source B — Luminous Glacial Sky Canopy + Pelagic Water Bounce (lifts gently during eclipse so Ranger & astronaut stay crisp & bright!)
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.98, 1.18, eclipse) * ambientFactor;
    this.hemiLight.color.copy(this.hemiSkyClear).lerp(this.hemiSkyDark, eclipse * 0.42 + waveShadow * 0.15);
    this.hemiLight.groundColor.copy(this.hemiGroundClear).lerp(this.hemiGroundDark, eclipse * 0.25 + waveShadow * 0.15);
    // Open-sky opposite-side fill strengthens subtly during eclipse as the bright open sky behind the player becomes primary key!
    this.fillLight.intensity = THREE.MathUtils.lerp(0.54, 1.02, eclipse) * ambientFactor;
    this.scene.environmentIntensity = Math.max(0.92, 1.02 * ambientFactor);
    // Subtle IMAX iris exposure compensation when the mega-wave eclipses Gargantua (+0.11 EV)
    this.renderer.toneMappingExposure = 1.06 + eclipse * 0.09 + waveShadow * 0.03;
    if (this.scene.fog instanceof THREE.FogExp2) {
      computeEclipsedHorizonColor(waveShadow, eclipse, this.tmpFogColor);
      this.scene.fog.color.copy(this.tmpFogColor);
    }

    // Texel-snapped shadow camera centered on player/ship area
    const snap = 1.0;
    const sx = Math.round(this.astronautCtrl.position.x / snap) * snap;
    const sz = Math.round(this.astronautCtrl.position.z / snap) * snap;
    this.sunLight.target.position.set(sx, 0, sz);
    this.sunLight.position.copy(GARGANTUA_DIR).multiplyScalar(140).add(this.sunLight.target.position);

    // Update salvage beacons & flares
    for (let i = 0; i < this.salvageObjects.length; i++) {
      const s = this.salvageObjects[i];
      if (!s.group.visible) continue;
      const blink = 0.5 + 0.5 * Math.sin(this.elapsedTime * 5.2 + i * 1.4);
      const sharp = blink > 0.72 ? 1.0 : 0.25;
      s.beaconLight.intensity = 2.0 + sharp * 4.5;
      s.flareSprite.material.opacity = 0.25 + sharp * 0.65;
      const dist = this.camera.position.distanceTo(s.group.position);
      const sc = THREE.MathUtils.clamp(dist * 0.030, 0.55, 2.8);
      s.flareSprite.scale.set(sc, sc, 1);
      s.beaconBeam.visible = false;
    }

    // Occasional ambient sparks from damaged Ranger bays & smoke wisps from wreckage
    this.sparkTick += dt;
    if (this.sparkTick > 0.42 && this.ranger.baySparkPositions.length > 0 && this.phase !== 'launching') {
      this.sparkTick = 0;
      const bp = this.ranger.baySparkPositions[Math.floor(Math.random() * this.ranger.baySparkPositions.length)];
      this.particles.spawnSparks(bp, 3, Math.random() < 0.35);
    }
    this.smokeTick += dt;
    if (this.smokeTick > 0.28) {
      this.smokeTick = 0;
      for (const sp of this.debris.smokeEmitters) {
        this.particles.spawnSmoke(sp);
      }
    }

    this.ranger.update(this.elapsedTime, this.getInstalledCount(), launchProgress);
    this.particles.update(dt);
    this.waterSplashes.update(this.elapsedTime, atmosShadow, eclipse);

    // Accumulate gentle helmet visor droplet wetness + dynamic EVA suit wetness from wading & surges
    const targetWet = Math.max(0.32, this.waterSplashes.visorWetnessImpulse * 0.95 + waveShadow * 0.55);
    this.visorWetness = THREE.MathUtils.lerp(this.visorWetness, targetWet, Math.min(1, dt * 1.6));
    this.suitSurgeWetness = Math.max(0.10 + waveShadow * 0.18, this.suitSurgeWetness - dt * 0.085);
    const localSurgeDz = this.astronautCtrl.position.z - this.director.surgeZ;
    const localSurgeH = this.director.surgeStrength > 0.01 ? this.director.surgeStrength * 0.72 * Math.exp(-Math.pow(localSurgeDz / 3.8, 2)) : 0;
    this.astronautRig.wetnessUniforms.uTime.value = this.elapsedTime;
    this.astronautRig.wetnessUniforms.uWaterLevel.value = 0.04 + localSurgeH;
    this.astronautRig.wetnessUniforms.uSurgeWetness.value = this.suitSurgeWetness;
    this.worldWetness.uTime.value = this.elapsedTime;
    this.worldWetness.uWaterLevel.value = 0.03 + localSurgeH * 0.5;
    this.worldWetness.uSplashHeight.value = Math.max(0, drawDown * 0.14 + (this.director.surgeStrength * 0.35));

    // Update GPU water simulation centered on player (skipped in wireframe mode)
    if (!this.wireframe) {
      this.waterSim.update(this.renderer, this.astronautCtrl.position.x, this.astronautCtrl.position.z, dt);
    }

    // Camera update (True First-Person eye position synced with real body crouch/brace/weld!)
    this.cameraCtrl.update(
      dt,
      this.elapsedTime,
      this.phase,
      this.astronautCtrl.position,
      this.astronautCtrl.yaw,
      this.ranger.root.position,
      this.oceanWave.waveZ,
      waveShadow,
      launchProgress,
      this.astronautCtrl.moveSpeed,
      this.astronautCtrl.gaitPhase,
      this.astronautCtrl.isBracing,
      this.astronautCtrl.isRepairing
    );

    // Full-body astronaut & helmet stay 100% VISIBLE during planar reflection & 3P mode!
    const inFP = this.cameraCtrl.firstPerson && this.phase === 'playing' && !this.cameraCtrl.hasOverride();
    for (const m of this.astronautRig.headMeshes) m.visible = true;
    for (const m of this.carriedMeshes.values()) {
      m.visible = this.carriedPartId !== null && !this.astronautCtrl.isRepairing && m === this.carriedMeshes.get(this.carriedPartId);
    }

    this.sky.update(this.elapsedTime, waveShadow, this.camera.position, eclipse, eclipseRim);

    // Ensure camera matrixWorld is strictly current BEFORE planar reflection & refraction!
    this.camera.updateMatrixWorld(true);

    this.frameIndex++;

    // Pure wireframe view: skip planar reflection/refraction & post-processing so only wireframe lines render!
    if (this.wireframe) {
      if (inFP) {
        for (const m of this.astronautRig.headMeshes) m.visible = false;
      }
      const waveDistW = this.oceanWave.getWaveDistance(this.astronautCtrl.position.z);
      const waveProxW = THREE.MathUtils.clamp(1 - waveDistW / 1600, 0, 1);
      this.audio.update(waveProxW, this.phase === 'playing', this.astronautCtrl.isRepairing, {
        playerX: this.astronautCtrl.position.x,
        playerZ: this.astronautCtrl.position.z,
        waveDistance: waveDistW,
        waveShadow,
        sheltered,
        firstPerson: this.cameraCtrl.firstPerson,
        debrisColliders: this.debris.colliders,
      });

      this.renderer.setRenderTarget(null);
      this.renderer.clippingPlanes = [];
      this.renderer.info.autoReset = false;
      this.renderer.info.reset();
      this.renderer.render(this.scene, this.camera);
      this.lastDrawCalls = this.renderer.info.render.calls;
      this.lastTriangles = this.renderer.info.render.triangles;
      this.renderer.info.autoReset = true;

      this.syncHud(sheltered, waveDistW, promptText, promptSub, interactKind);
      return;
    }

    // --- PASS A: SYNCHRONOUS REAL-TIME PLANAR REFLECTION (exact matrix projection, zero waterline clipping!) ---
    const oldTarget = this.renderer.getRenderTarget();
    const oldShadowAuto = this.renderer.shadowMap.autoUpdate;
    const prevParticlesVis = this.particles.group.visible;
    const prevSplashesVis = this.waterSplashes.group.visible;

    // Keep unified mesh visible in Pass A; shader discards flat ocean (vWaveS < 0.004) so water reflects ONLY the wave wall!
    this.oceanWave.seabed.visible = false;
    this.particles.group.visible = false;
    this.waterSplashes.group.visible = false;
    this.renderer.shadowMap.autoUpdate = false;

    // Mirror camera cleanly across y = 0 water plane (preserving exact frustum & mirrored roll!)
    this.reflectionCamera.fov = this.camera.fov;
    this.reflectionCamera.aspect = this.camera.aspect;
    this.reflectionCamera.near = this.camera.near;
    this.reflectionCamera.far = this.camera.far;
    this.reflectionCamera.position.set(this.camera.position.x, -this.camera.position.y, this.camera.position.z);
    const lookDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    lookDir.y = -lookDir.y;
    const rightDir = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    rightDir.y = -rightDir.y;
    const reflUp = new THREE.Vector3().crossVectors(rightDir, lookDir).normalize();
    const targetRefl = this.reflectionCamera.position.clone().add(lookDir);
    this.reflectionCamera.up.copy(reflUp);
    this.reflectionCamera.lookAt(targetRefl);
    this.reflectionCamera.updateProjectionMatrix();
    this.reflectionCamera.updateMatrixWorld(true);

    // Exact reflection texture matrix mapping world (x, 0, z) -> reflectionTarget UV [0..1]
    this.reflMatrixTmp.multiplyMatrices(
      this.reflectionCamera.projectionMatrix,
      this.reflectionCamera.matrixWorldInverse
    );
    this.oceanWave.uniforms.uReflMatrix.value.multiplyMatrices(this.reflBiasMatrix, this.reflMatrixTmp);

    // Keep sky dome centered on mirrored camera & strictly clip y < 0
    // CRITICAL: Unbind uReflectionTex while rendering INTO reflectionTarget to avoid WebGL2/Metal feedback loop!
    this.sky.mesh.position.copy(this.reflectionCamera.position);
    this.oceanWave.uniforms.uClipWater.value = 1.0;
    this.oceanWave.uniforms.uReflectionTex.value = null;
    this.oceanWave.uniforms.uHasReflTex.value = 0;
    this.renderer.clippingPlanes = [this.waterClipPlane];
    this.renderer.setRenderTarget(this.reflectionTarget);
    this.renderer.clear();
    this.renderer.render(this.scene, this.reflectionCamera);
    this.oceanWave.uniforms.uClipWater.value = 0.0;
    this.oceanWave.uniforms.uReflectionTex.value = this.reflectionTarget.texture;
    this.oceanWave.uniforms.uHasReflTex.value = 1;

    // --- PASS B: UNDERWATER-CLIPPED DEPTH REFRACTION (strictly clips y > 0.06 -> ZERO above-water bleed!) ---
    this.sky.mesh.position.copy(this.camera.position);
    this.oceanWave.mesh.visible = false;
    this.oceanWave.seabed.visible = true;
    if (inFP) {
      for (const m of this.astronautRig.headMeshes) m.visible = false;
    }
    this.renderer.clippingPlanes = [this.underwaterClipPlane];
    this.renderer.setRenderTarget(this.refractionTarget);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.clippingPlanes = [];

    // Restore main render state — True First-Person hides ONLY helmet/neck/PLSS, keeping the EXACT SAME real arms & hands!
    this.renderer.setRenderTarget(oldTarget);
    this.oceanWave.mesh.visible = true;
    this.particles.group.visible = prevParticlesVis;
    this.waterSplashes.group.visible = prevSplashesVis;
    this.renderer.shadowMap.autoUpdate = oldShadowAuto;

    if (inFP) {
      for (const m of this.astronautRig.headMeshes) m.visible = false;
    }

    // Post-grade & optical EVA helmet visor update
    const waveDist = this.oceanWave.getWaveDistance(this.astronautCtrl.position.z);
    this.gradePass.uniforms.uTime.value = this.elapsedTime;
    this.gradePass.uniforms.uWaveShadow.value = atmosShadow;
    this.gradePass.uniforms.uEclipse.value = eclipse;
    this.gradePass.uniforms.uMist.value = THREE.MathUtils.clamp((420 - waveDist) / 360, 0, 1);
    this.gradePass.uniforms.uFirstPerson.value = inFP ? 1.0 : 0.0;
    this.gradePass.uniforms.uVisorWetness.value = this.visorWetness;
    this.gradePass.uniforms.uExertion.value = 1.0 - this.astronautCtrl.stamina;

    // Audio mix (with real-time location-dependent acoustic space echo!)
    const waveProx = THREE.MathUtils.clamp(1 - waveDist / 1600, 0, 1);
    this.audio.update(waveProx, this.phase === 'playing', this.astronautCtrl.isRepairing, {
      playerX: this.astronautCtrl.position.x,
      playerZ: this.astronautCtrl.position.z,
      waveDistance: waveDist,
      waveShadow,
      sheltered,
      firstPerson: this.cameraCtrl.firstPerson,
      debrisColliders: this.debris.colliders,
    });

    // Render frame through post-processing composer and capture accurate scene draw stats
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    this.composer.render();
    this.lastDrawCalls = this.renderer.info.render.calls;
    this.lastTriangles = this.renderer.info.render.triangles;
    this.renderer.info.autoReset = true;

    this.syncHud(sheltered, waveDist, promptText, promptSub, interactKind);
  };

  private syncHud(
    sheltered: boolean,
    waveDist: number,
    promptText: string | null,
    promptSub: string | null,
    interactKind: InteractKind
  ): void {
    // Sync HUD (1 hour on Miller's Planet = 7 years on Earth -> 1 minute = 0.1167 Earth years, displayed dramatically at 7.0 yrs/hr = ~0.117 yrs/min)
    const installedCountNow = this.getInstalledCount();
    const earthYearsLost = (this.missionElapsed / 3600) * 7.0;
    const isCuttingAvionics = this.astronautCtrl.isRepairing && !this.carriedPartId && this.director.cutHoldProgress > 0;
    const activeRepairProgress = isCuttingAvionics
      ? this.director.cutHoldProgress
      : this.repairHoldTime / this.repairDuration;
    const emergencyThreshold = Math.min(45, this.missionDuration * 0.25);
    const warnWin = Math.max(1, Math.min(65, this.missionDuration * 0.35));

    const hudState = {
      phase: this.phase,
      paused: this.paused,
      missionDuration: this.missionDuration,
      timeRemaining: this.timeRemaining,
      earthYearsLost,
      waveDistance: waveDist,
      waveHeight: this.oceanWave.currentHeight,
      baseWaveHeight: this.baseWaveHeight,
      waveDeform: this.waveDeform,
      waveIrregularity: this.waveIrregularity,
      installedCount: installedCountNow,
      carriedPartId: this.carriedPartId,
      parts: this.salvageObjects.map((s) => ({
        id: s.def.id,
        status: s.installed ? ('installed' as const) : s.carried ? ('carried' as const) : ('scattered' as const),
        x: s.group.position.x,
        y: s.group.position.y,
        z: s.group.position.z,
        rotY: s.group.rotation.y,
        freed: !s.def.needsCut || this.director.avionicsFreed,
      })),
      stamina: this.astronautCtrl.stamina,
      dashCharge: this.astronautCtrl.dashCharge,
      sonarCooldown: this.director.sonarCooldown,
      sonarActiveFrac: THREE.MathUtils.clamp(this.director.sonarLockTimer / 18, 0, 1),
      bracing: this.astronautCtrl.isBracing,
      sheltered,
      surgeWarning: this.director.surgeWarning,
      surgeDistance: this.director.surgeDistance,
      igniterHeat: this.director.igniterHeat,
      emStatic: this.director.emStatic,
      weldGame: this.director.getWeldState(this.astronautCtrl.isRepairing && this.carriedPartId !== null),
      launchSpool: this.director.launchSpool,
      emergencyLaunchReady: installedCountNow === 4 && this.timeRemaining <= emergencyThreshold,
      perfectWelds: this.director.perfectWelds,
      surgesSurvived: this.director.surgesSurvived,
      missionRank: this.director.computeRank(this.missionElapsed, installedCountNow, this.missionDuration),
      promptText,
      promptSubtext: promptSub,
      interactKind,
      repairProgress: activeRepairProgress,
      subtitle: this.subtitleText,
      compassYaw: this.cameraCtrl.yaw,
      markers: this.phase === 'playing' ? this.buildCompassMarkers() : [],
      firstPerson: this.cameraCtrl.firstPerson,
      touchMode: this.touchControls.isActive(),
      touchModePref: this.touchControls.getPref(),
      touchSensitivity: this.touchControls.getSensitivity(),
      quality: this.quality,
      wireframe: this.wireframe,
      muted: this.audio.isMuted(),
      fps: this.currentFps,
      frameTimeMs: this.currentFrameMs,
      drawCalls: this.lastDrawCalls,
      triangles: this.lastTriangles,
      pointerLocked: this.pointerLocked,
      showTelemetry: this.showTelemetry,
      finalElapsed: this.missionElapsed,
      escapeAltitude: this.ranger.root.position.y,
      waveWarningLevel: THREE.MathUtils.clamp((warnWin - this.timeRemaining) / warnWin, 0, 1),
    };

    this.hud.update(hudState);
    this.touchControls.syncState(hudState);
  }

  private installDebugBridge(): void {
    window.__GAME_DEBUG__ = {
      startGame: () => this.startGame(),
      resetGame: () => this.resetGame(false),
      setPaused: (paused: boolean) => this.setPaused(paused),
      togglePause: () => this.togglePause(),
      setMissionDuration: (seconds: number) => this.setMissionDuration(seconds),
      setWaveHeight: (heightMeters: number) => this.setWaveHeight(heightMeters),
      setWaveDeform: (amount: number) => this.setWaveDeform(amount),
      setWaveIrregularity: (amount: number) => this.setWaveIrregularity(amount),
      setWireframe: (enabled: boolean) => this.setWireframe(enabled),
      setTimeRemaining: (seconds: number) => {
        this.timeRemaining = THREE.MathUtils.clamp(seconds, 0, this.missionDuration);
        this.oceanWave.update(this.elapsedTime, this.timeRemaining, this.astronautCtrl.position, this.missionDuration, this.waterSim, 0, this.ranger.exhaustWorldPos);
      },
      setCameraOverride: (pos, lookAt) => this.cameraCtrl.setOverride(pos, lookAt),
      clearCameraOverride: () => this.cameraCtrl.clearOverride(),
      teleportPlayer: (x, z, yaw) => {
        this.astronautCtrl.teleport(x, z, yaw);
        this.waterSim.addDrop(x, z, 0.7, -0.25);
      },
      setPlayerState: (opts) => {
        if (opts.x !== undefined || opts.z !== undefined) {
          this.astronautCtrl.teleport(
            opts.x ?? this.astronautCtrl.position.x,
            opts.z ?? this.astronautCtrl.position.z,
            opts.yaw
          );
        }
        if (opts.carryPart !== undefined) this.setCarriedPart(opts.carryPart);
        if (opts.repairing !== undefined) {
          this.forceDebugRepair = opts.repairing;
          this.astronautCtrl.isRepairing = opts.repairing;
          if (opts.repairing) {
            this.astronautRig.root.updateMatrixWorld(true);
            const tip = new THREE.Vector3();
            this.astronautRig.torchTip.getWorldPosition(tip);
            this.particles.spawnSparks(tip, 36, true);
          }
        }
        if (opts.wadingSpeed !== undefined) {
          this.astronautCtrl.setForcedWadingSpeed(opts.wadingSpeed);
        }
        if (opts.bracing !== undefined) {
          this.astronautCtrl.isBracing = opts.bracing;
        }
      },
      triggerSonar: () => {
        this.director.sonarCooldown = 0;
        this.director.triggerSonar(this.astronautCtrl.position.x, this.astronautCtrl.position.z, this.gameplayHooks);
      },
      triggerPrecursorSurge: () => {
        this.director.triggerPrecursorSurge(this.astronautCtrl.position.z, this.gameplayHooks);
        // Position bore wave visibly right in front of the player for cinematic inspection!
        this.director.surgeZ = this.astronautCtrl.position.z - 22;
      },
      triggerWeldStrike: () => {
        // Align needle squarely in sweet spot when called via debug bridge unless already sweeping
        if (this.director.weldNeedle < this.director.weldZoneStart || this.director.weldNeedle > this.director.weldZoneEnd) {
          this.director.weldNeedle = (this.director.weldZoneStart + this.director.weldZoneEnd) * 0.5;
        }
        return this.fireWeldStrike();
      },
      installParts: (count: number) => {
        for (let i = 0; i < this.salvageObjects.length; i++) {
          const s = this.salvageObjects[i];
          const inst = i < count;
          s.installed = inst;
          s.carried = false;
          s.group.visible = !inst;
          this.ranger.setBayInstalled(s.def.id, inst);
        }
        if (count > 0 && this.carriedPartId) this.setCarriedPart(null);
      },
      triggerLaunch: () => this.triggerLaunch(),
      triggerWipeout: () => {
        this.timeRemaining = 0;
        this.phase = 'wiped_out';
        this.audio.playWaveWipeout();
        this.oceanWave.update(this.elapsedTime, 0, this.astronautCtrl.position, this.missionDuration, this.waterSim, 0, this.ranger.exhaustWorldPos);
      },
      setLaunchTime: (seconds: number) => {
        this.phase = 'launching';
        this.launchTime = seconds;
        this.astronautRig.root.visible = false;
        this.ranger.update(this.elapsedTime, 5, Math.min(1, seconds / 6.5));
        this.particles.spawnLaunchSteam(this.ranger.exhaustWorldPos, 1.5);
        this.waterSplashes.spawnLaunchSplashRing(this.ranger.exhaustWorldPos, 1.6);
      },
      setHudVisible: (v: boolean) => this.hud.setVisible(v),
      setFirstPerson: (fp: boolean) => {
        this.cameraCtrl.firstPerson = fp;
      },
      setTouchMode: (enabled: boolean) => {
        this.touchControls.setForceActive(enabled);
      },
      getGaitTelemetry: () => this.astronautCtrl.getGaitTelemetry(),
      getNearestPartPos: () => {
        let best: WorldSalvageObject | null = null;
        let bestD = Infinity;
        for (const s of this.salvageObjects) {
          if (s.installed || s.carried) continue;
          const d = Math.hypot(
            this.astronautCtrl.position.x - s.group.position.x,
            this.astronautCtrl.position.z - s.group.position.z
          );
          if (d < bestD) {
            bestD = d;
            best = s;
          }
        }
        return best ? { id: best.def.id, x: best.group.position.x, z: best.group.position.z } : null;
      },
      getRangerPos: () => ({
        x: this.ranger.root.position.x,
        y: this.ranger.root.position.y,
        z: this.ranger.root.position.z,
      }),
      getPlayerPos: () => ({
        x: this.astronautCtrl.position.x,
        y: this.astronautCtrl.position.y,
        z: this.astronautCtrl.position.z,
        yaw: this.astronautCtrl.yaw,
      }),
      getMetrics: () => ({
        phase: this.phase,
        paused: this.paused,
        missionDuration: this.missionDuration,
        fps: Number(this.currentFps.toFixed(1)),
        frameTimeMs: Number(this.currentFrameMs.toFixed(2)),
        drawCalls: this.lastDrawCalls,
        triangles: this.lastTriangles,
        installedCount: this.getInstalledCount(),
        carriedPartId: this.carriedPartId,
        timeRemaining: Number(this.timeRemaining.toFixed(2)),
        earthYearsLost: Number(((this.missionElapsed / 3600) * 7.0).toFixed(3)),
        waveDistance: Number(this.oceanWave.getWaveDistance(this.astronautCtrl.position.z).toFixed(1)),
        eclipseFactor: Number(this.oceanWave.eclipseFactor.toFixed(3)),
        playerX: Number(this.astronautCtrl.position.x.toFixed(2)),
        playerZ: Number(this.astronautCtrl.position.z.toFixed(2)),
        playerY: Number(this.astronautCtrl.position.y.toFixed(2)),
        waterSimType: this.waterSim.typeLabel,
        pixelRatio: this.renderer.getPixelRatio(),
        sonarActive: this.director.sonarAlpha > 0.01,
        surgeActive: this.director.surgeActive,
        bracing: this.astronautCtrl.isBracing,
        perfectWelds: this.director.perfectWelds,
        surgesSurvived: this.director.surgesSurvived,
      }),
    };
  }
}

new GameApp();

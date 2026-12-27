import * as THREE from 'three';
import { SEABED_Y } from '../types';
import { SKY_HORIZON_COLOR, GARGANTUA_DIR, SHARED_FOG_DENSITY } from './SkyGargantua';
import { TextureLibrary } from '../utils/textures';
import { WaterSimulation } from './WaterSimulation';

const WATER_VERT = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uDrawDown;
uniform float uWaveZ;
uniform float uSurgeZ;
uniform float uSurgeStrength;
uniform vec2 uSimCenter;
uniform float uSimSpan;
uniform float uSimPacked;
uniform sampler2D uSimTex;

varying vec3 vWorldPos;
varying vec2 vSimUv;
varying vec4 vClipPos;
varying float vWaveH;

float sampleSimH(vec2 uv) {
  if (uv.x < 0.01 || uv.x > 0.99 || uv.y < 0.01 || uv.y > 0.99) return 0.0;
  float h = texture2D(uSimTex, uv).r;
  return uSimPacked > 0.5 ? (h - 0.5) * 2.0 : h;
}

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec2 xz = wp.xz;

  // Layered non-commensurate physical mineral swells
  float s1 = sin(dot(xz, vec2(0.19, 0.27)) - uTime * 1.12) * 0.020;
  float s2 = sin(dot(xz, vec2(-0.41, 0.31)) + uTime * 1.48) * 0.011;
  float s3 = sin(dot(xz, vec2(0.08, 0.14)) - uTime * 0.85) * 0.028;

  // Gentle suction ramp merging seamlessly into Mega-Wave leading tangent!
  float distToWave = max(0.0, wp.z - uWaveZ);
  float toeRamp = exp(-distToWave * 0.014) * 0.65;
  float drawdownDip = -uDrawDown * 0.06 * smoothstep(25.0, 220.0, distToWave);

  vec2 simUv = (xz - uSimCenter) / uSimSpan + 0.5;
  float simH = sampleSimH(simUv) * 0.14;

  // Rolling 3D Precursor Tidal Surge Bore Wave sweeping across shallow ocean!
  float surgeBore = 0.0;
  if (uSurgeStrength > 0.005) {
    float surgeDz = wp.z - uSurgeZ;
    float chop = 0.72 + 0.28 * sin(wp.x * 0.24 + uTime * 2.8) * cos(wp.x * 0.11 - uTime * 1.4);
    // Asymmetric steep leading face (+Z) and gentle trailing back (-Z) like a real hydraulic bore!
    float width = surgeDz > 0.0 ? 2.4 : 6.8;
    surgeBore = uSurgeStrength * 0.92 * exp(-pow(surgeDz / width, 2.0)) * chop;
  }

  float h = s1 + s2 + s3 + toeRamp + drawdownDip + simH + surgeBore;
  wp.y += h;

  vWorldPos = wp.xyz;
  vSimUv = simUv;
  vWaveH = h;
  vClipPos = projectionMatrix * viewMatrix * wp;

  gl_Position = vClipPos;
}
`;

const WATER_FRAG = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uDrawDown;
uniform float uWaveZ;
uniform float uWaveShadow;
uniform float uFogDensity;
uniform float uCameraNear;
uniform float uCameraFar;
uniform vec2 uSimCenter;
uniform float uSimSpan;
uniform float uSimPacked;
uniform sampler2D uSimTex;
uniform sampler2D uReflectionTex;
uniform sampler2D uRefractionTex;
uniform sampler2D uRefractionDepthTex;
uniform vec3 uHorizonColor;
uniform vec3 uGargantuaDir;
uniform float uLaunchGlow;
uniform vec3 uLaunchPos;
uniform vec2 uSonarOrigin;
uniform float uSonarRadius;
uniform float uSonarAlpha;
uniform float uSurgeZ;
uniform float uSurgeStrength;

varying vec3 vWorldPos;
varying vec2 vSimUv;
varying vec4 vClipPos;
varying float vWaveH;

// Pure analytic 2D gradient noise — ZERO repeating tileable wallpaper grid!
vec2 hash22(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}

float gnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(dot(hash22(i), f), dot(hash22(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
    mix(dot(hash22(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), dot(hash22(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float sampleSimH(vec2 uv) {
  if (uv.x < 0.01 || uv.x > 0.99 || uv.y < 0.01 || uv.y > 0.99) return 0.0;
  float h = texture2D(uSimTex, uv).r;
  return uSimPacked > 0.5 ? (h - 0.5) * 2.0 : h;
}

float linearizeDepth(float depthSample) {
  float zNdc = depthSample * 2.0 - 1.0;
  return (2.0 * uCameraNear * uCameraFar) / max(0.0001, (uCameraFar + uCameraNear - zNdc * (uCameraFar - uCameraNear)));
}

// Crisp high-frequency wind-whipped micro-capillary mineral ocean height!
float waveHeightAnalytic(vec2 xz, float dist) {
  float pull = uTime * (0.16 + uDrawDown * 0.65);
  vec2 flow = vec2(0.0, -pull);
  float h = 0.0;
  h += sin(dot(xz, vec2(0.31, 0.43)) + uTime * 1.15) * 0.036;
  h += sin(dot(xz, vec2(-0.67, 0.29)) - uTime * 1.52) * 0.022;
  h += gnoise(xz * 0.48 + flow * 0.45 + vec2(uTime * 0.09, 0.0)) * 0.072;
  h += gnoise(xz * 1.25 - flow * 0.75 - vec2(uTime * 0.16, uTime * 0.12)) * 0.046;
  float nearFade = 1.0 - smoothstep(14.0, 130.0, dist);
  h += gnoise(xz * 3.4 + vec2(uTime * 0.34, -uTime * 0.52)) * 0.028 * nearFade;
  h += gnoise(xz * 7.8 - vec2(uTime * 0.55, uTime * 0.68)) * 0.016 * nearFade;
  h += gnoise(xz * 15.5 + vec2(-uTime * 0.72, uTime * 0.85)) * 0.008 * nearFade;
  return h;
}

vec3 computeNormal(vec2 xz, vec2 simUv, float dist) {
  float e = 0.05 + dist * 0.0014;
  float hC = waveHeightAnalytic(xz, dist);
  float hR = waveHeightAnalytic(xz + vec2(e, 0.0), dist);
  float hU = waveHeightAnalytic(xz + vec2(0.0, e), dist);

  float nx = (hC - hR) / e;
  float nz = (hC - hU) / e;

  // Calibrated 512x512 GPU ripple gradient (NO chrome mercury blisters or black crescents!)
  if (simUv.x > 0.015 && simUv.x < 0.985 && simUv.y > 0.015 && simUv.y < 0.985) {
    float eps = 1.0 / 512.0;
    float sL = sampleSimH(simUv - vec2(eps, 0.0));
    float sR = sampleSimH(simUv + vec2(eps, 0.0));
    float sD = sampleSimH(simUv - vec2(0.0, eps));
    float sU = sampleSimH(simUv + vec2(0.0, eps));
    nx += (sL - sR) * 2.4;
    nz += (sD - sU) * 2.4;
  }

  vec2 grad = vec2(nx, nz) * 0.68;
  float gl = length(grad);
  if (gl > 0.50) grad = grad * (0.50 / gl);
  return normalize(vec3(grad.x, 1.0, grad.y));
}

void main() {
  vec3 toCam = cameraPosition - vWorldPos;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 0.001);
  vec2 ndc = (vClipPos.xy / vClipPos.w) * 0.5 + 0.5;

  vec3 N = computeNormal(vWorldPos.xz, vSimUv, dist);

  // True physical Schlick Fresnel (F0 = 0.02 for clear mineral water)
  float NdotV = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = clamp(0.025 + 0.975 * pow(1.0 - NdotV, 4.4), 0.03, 0.95);

  // --- REAL-TIME DEPTH-BASED UNDERWATER REFRACTION ---
  float rawBgDepth = texture2D(uRefractionDepthTex, clamp(ndc, 0.002, 0.998)).r;
  float bgLin = linearizeDepth(rawBgDepth);
  float waterLin = linearizeDepth(gl_FragCoord.z);
  float rawThickness = max(0.0, bgLin - waterLin);

  // Offset refraction screen UV proportionally to water thickness, preventing dry above-water ghosting!
  vec2 refrOffset = N.xz * clamp(rawThickness * 0.09, 0.0, 0.032) / max(1.0, dist * 0.04);
  vec2 refrUv = clamp(ndc + refrOffset, 0.002, 0.998);
  float refrBgLin = linearizeDepth(texture2D(uRefractionDepthTex, refrUv).r);
  if (refrBgLin < waterLin) {
    refrUv = clamp(ndc, 0.002, 0.998);
    refrBgLin = bgLin;
  }
  float thickness = max(0.0, refrBgLin - waterLin);
  vec3 refrCol = texture2D(uRefractionTex, refrUv).rgb;

  // Subtle animated shallow underwater mineral caustics
  float cFade = (1.0 - smoothstep(14.0, 72.0, dist)) * smoothstep(0.02, 0.25, thickness) * (1.0 - smoothstep(1.2, 3.5, thickness));
  float caustA = gnoise(vWorldPos.xz * 1.45 + N.xz * 1.2 + vec2(uTime * 0.35, -uTime * 0.24));
  float caustB = gnoise(vWorldPos.xz * 2.65 - N.xz * 0.9 - vec2(uTime * 0.28, uTime * 0.38));
  float caustics = pow(clamp(1.0 - abs(caustA + caustB) * 1.05, 0.0, 1.0), 4.6);
  refrCol += vec3(0.048, 0.072, 0.085) * caustics * cFade * (1.0 - uWaveShadow * 0.55);

  // Cold desaturated brooding steel-slate mineral water (Interstellar palette, NOT pastel cyan!)
  vec3 scatterTint = mix(vec3(0.022, 0.032, 0.040), vec3(0.010, 0.018, 0.024), uWaveShadow * 0.58);
  vec3 transmittance = exp(-thickness * vec3(1.45, 1.08, 0.94));
  vec3 underWater = mix(scatterTint, refrCol, transmittance);

  // --- REAL-TIME PLANAR REFLECTION (gentle distortion!) ---
  vec2 reflUv = vec2(ndc.x, 1.0 - ndc.y);
  vec2 reflOffset = N.xz * mix(0.020, 0.008, clamp(dist / 120.0, 0.0, 1.0));
  reflUv = clamp(reflUv + reflOffset, 0.002, 0.998);
  vec3 reflCol = texture2D(uReflectionTex, reflUv).rgb;

  // Combine refracted underwater world & real planar reflection via physical Fresnel
  vec3 col = mix(underWater, reflCol, fresnel);

  // Crisp overcast specular glints from Gargantua's direction
  vec3 L = normalize(uGargantuaDir + vec3(0.0, 0.22, 0.0));
  vec3 H = normalize(L + V);
  float spec = pow(max(0.0, dot(N, H)), 190.0) * 0.58 * (1.0 - uWaveShadow * 0.62);
  col += vec3(1.0, 0.96, 0.90) * spec;

  // --- AUTOMATIC PHYSICAL CONTACT MENISCUS FOAM (boots, struts, hull, ramp, debris!) ---
  float fNoise1 = gnoise(vWorldPos.xz * 2.4 + vec2(uTime * 0.12, -uTime * 0.22)) * 0.5 + 0.5;
  float fNoise2 = gnoise(vWorldPos.xz * 6.8 - vec2(uTime * 0.25, uTime * 0.18)) * 0.5 + 0.5;
  float lacy = smoothstep(0.34, 0.82, fNoise1 * 0.6 + fNoise2 * 0.45);

  float foamMask = 0.0;
  // Delicate subtle contact meniscus (NO glowing white sneaker rings around ankles!)
  float contactFade = 1.0 - smoothstep(20.0, 44.0, dist);
  float contactEdge = (1.0 - smoothstep(0.0, 0.052, thickness)) * step(0.002, rawThickness) * contactFade;
  foamMask = max(foamMask, contactEdge * lacy * 0.34);

  // GPU wake ripple crests + persistent B-channel aerated whitewater foam trail!
  float simCrest = abs(sampleSimH(vSimUv));
  float simFoam = (vSimUv.x > 0.015 && vSimUv.x < 0.985 && vSimUv.y > 0.015 && vSimUv.y < 0.985)
    ? texture2D(uSimTex, vSimUv).b : 0.0;
  float wakeLace = smoothstep(0.24, 0.80, fNoise1 * 0.42 + fNoise2 * fNoise2 * 0.78);
  foamMask = max(foamMask, smoothstep(0.30, 0.70, simCrest) * lacy * 0.44);
  foamMask = max(foamMask, smoothstep(0.10, 0.72, simFoam) * wakeLace * 0.48);

  // Domain-warped organic tidal draw-down currents racing toward oncoming wave
  if (uDrawDown > 0.01) {
    float warp = gnoise(vWorldPos.xz * 0.055 + vec2(0.0, uTime * 0.18));
    float st = gnoise(vec2(vWorldPos.x * 0.14 + warp * 1.4, vWorldPos.z * 0.04 + uTime * (0.45 + uDrawDown * 1.4))) * 0.5 + 0.5;
    foamMask = max(foamMask, smoothstep(0.68, 0.90, st) * uDrawDown * 0.32 * (1.0 - smoothstep(14.0, 240.0, dist)));
  }

  // Wide organic noisy surf apron synced to gentle planetary wave arc (ZERO straight 1px white horizon laser!)
  float waveR = max(2800.0, abs(uWaveZ) + 2800.0);
  float zCenter = uWaveZ + waveR;
  float arcDist = length(vWorldPos.xz - vec2(0.0, zCenter));
  float distToWave = max(0.0, waveR - arcDist) + gnoise(vWorldPos.xz * 0.018) * 36.0;
  float toeNoise = gnoise(vec2(vWorldPos.x * 0.045, distToWave * 0.065 - uTime * 0.65)) * 0.5 + 0.5;
  float toeFoam = smoothstep(0.0, 26.0, distToWave) * exp(-distToWave * 0.014) * smoothstep(0.34, 0.82, toeNoise) * 0.52;
  foamMask = max(foamMask, toeFoam);

  // Rolling 3D Precursor Surge Bore — dark turbulent wave face + lacy breaking whitewater ridge (reuses fNoise1/fNoise2 for max GPU occupancy!)
  if (uSurgeStrength > 0.01) {
    float sDz = vWorldPos.z - uSurgeZ + (fNoise1 - 0.5) * 3.2;
    float wallDark = exp(-pow((sDz - 1.2) / 3.4, 2.0)) * uSurgeStrength;
    col = mix(col, col * vec3(0.46, 0.56, 0.64), wallDark * 0.68);
    float fineBreakup = fNoise1 * 0.52 + fNoise2 * 0.48;
    float boreLip = exp(-pow((sDz - 0.3) / 1.55, 2.0)) * uSurgeStrength;
    float boreTrail = smoothstep(-14.0, -0.5, sDz) * (1.0 - smoothstep(-0.5, 2.2, sDz)) * uSurgeStrength * 0.36;
    float lacyFoam = smoothstep(0.36, 0.78, fineBreakup) * (boreLip * 0.82 + boreTrail);
    foamMask = max(foamMask, clamp(lacyFoam, 0.0, 0.66));
  }

  vec3 foamCol = mix(vec3(0.72, 0.78, 0.82), vec3(0.42, 0.49, 0.56), uWaveShadow * 0.52);
  col = mix(col, foamCol, clamp(foamMask, 0.0, 0.82));

  // Expanding 3D Tactical Hydro-Sonar Acoustic Wave Ring (crisp dual-harmonic cyan pulse!)
  if (uSonarAlpha > 0.005) {
    float sDist = length(vWorldPos.xz - uSonarOrigin);
    float ringDelta = sDist - uSonarRadius;
    float leadEdge = exp(-pow(ringDelta / 1.35, 2.0));
    float echoRing = exp(-pow((ringDelta + 6.5) / 0.85, 2.0)) * 0.55;
    float trailGlow = smoothstep(-16.0, 0.0, ringDelta) * (1.0 - smoothstep(0.0, 2.0, ringDelta)) * 0.28;
    float rippleGrid = 0.78 + 0.22 * sin(sDist * 2.4 - uTime * 9.0);
    col += vec3(0.28, 0.88, 1.0) * (leadEdge * 1.35 + echoRing + trailGlow) * rippleGrid * uSonarAlpha;
  }

  // Violent radial plasma blast illumination & vapor ring during Ranger launch!
  if (uLaunchGlow > 0.01) {
    float lDist = length(vWorldPos.xz - uLaunchPos.xz);
    float glow = exp(-lDist * 0.075) * uLaunchGlow * 0.92;
    col += vec3(0.42, 0.72, 0.95) * glow * (0.55 + 0.85 * fNoise2);
    float ringR = 4.5 + (1.0 - uLaunchGlow) * 30.0;
    float ring = exp(-pow((lDist - ringR) / 2.2, 2.0)) * uLaunchGlow * 0.65;
    col = mix(col, vec3(0.86, 0.92, 0.96), ring * (0.45 + 0.55 * fNoise1));
  }

  // EXACT unified horizon fog matching SkyGargantua & MegaWave identically
  vec3 horizonFog = mix(uHorizonColor, uHorizonColor * vec3(0.68, 0.74, 0.81), uWaveShadow * 0.52);
  float fogAmt = 1.0 - exp(-pow(dist * uFogDensity, 1.38));
  col = mix(col, horizonFog, clamp(fogAmt, 0.0, 1.0));

  gl_FragColor = vec4(col, 1.0);
}
`;

// Helper inserted via string patch? No, let's declare warp0 directly before main!
const WATER_FRAG_FIXED = WATER_FRAG.replace(
  'float toeNoise = gnoise(vec2(vWorldPos.x * 0.08 + warp0(vWorldPos.z),',
  'float toeNoise = gnoise(vec2(vWorldPos.x * 0.08 + gnoise(vWorldPos.xz * 0.025) * 1.5,'
);

export class ShallowOcean {
  public readonly group = new THREE.Group();
  public readonly seabed: THREE.Mesh;
  public readonly waterMesh: THREE.Mesh;
  public readonly uniforms: Record<string, THREE.IUniform>;

  constructor(textures: TextureLibrary, waterSim: WaterSimulation) {
    // 1. Dark wet basalt seabed at y = SEABED_Y
    const bedGeo = new THREE.PlaneGeometry(4200, 4200, 1, 1);
    bedGeo.rotateX(-Math.PI / 2);
    const bedMat = new THREE.MeshStandardMaterial({
      color: 0x2a353d,
      map: textures.seabed.map,
      normalMap: textures.seabed.normalMap,
      roughnessMap: textures.seabed.roughnessMap,
      roughness: 0.92,
      metalness: 0.06,
    });
    this.seabed = new THREE.Mesh(bedGeo, bedMat);
    this.seabed.position.y = SEABED_Y;
    this.seabed.receiveShadow = true;
    this.group.add(this.seabed);

    // 2. High-density adaptive polar ring ocean mesh
    const waterGeo = this.buildAdaptiveOceanGeometry();

    this.uniforms = {
      uTime: { value: 0 },
      uDrawDown: { value: 0 },
      uWaveZ: { value: -2400 },
      uWaveShadow: { value: 0 },
      uFogDensity: { value: SHARED_FOG_DENSITY },
      uCameraNear: { value: 0.25 },
      uCameraFar: { value: 5000 },
      uSimCenter: { value: new THREE.Vector2(0, 0) },
      uSimSpan: { value: waterSim.worldSpan },
      uSimPacked: { value: waterSim.isPacked ? 1 : 0 },
      uSimTex: { value: waterSim.getTexture() },
      uReflectionTex: { value: null },
      uRefractionTex: { value: null },
      uRefractionDepthTex: { value: null },
      uHorizonColor: { value: SKY_HORIZON_COLOR.clone() },
      uGargantuaDir: { value: GARGANTUA_DIR.clone() },
      uLaunchGlow: { value: 0 },
      uLaunchPos: { value: new THREE.Vector3(0, 0, 0) },
      uSonarOrigin: { value: new THREE.Vector2(0, 0) },
      uSonarRadius: { value: 0 },
      uSonarAlpha: { value: 0 },
      uSurgeZ: { value: -9999 },
      uSurgeStrength: { value: 0 },
    };

    const waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG_FIXED,
      uniforms: this.uniforms,
      transparent: false,
      depthWrite: true,
      fog: false,
    });

    this.waterMesh = new THREE.Mesh(waterGeo, waterMat);
    this.waterMesh.frustumCulled = false;
    this.waterMesh.renderOrder = 1;
    this.group.add(this.waterMesh);
  }

  private buildAdaptiveOceanGeometry(): THREE.BufferGeometry {
    const radialSegments = 96;
    const angularSegments = 140;
    const maxRadius = 4200;

    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    positions.push(0, 0, 0);
    uvs.push(0.5, 0.5);

    for (let r = 1; r <= radialSegments; r++) {
      const t = r / radialSegments;
      const radius = maxRadius * Math.pow(t, 3.05);
      for (let a = 0; a < angularSegments; a++) {
        const theta = (a / angularSegments) * Math.PI * 2;
        const x = Math.cos(theta) * radius;
        const z = Math.sin(theta) * radius;
        positions.push(x, 0, z);
        uvs.push(x / maxRadius + 0.5, z / maxRadius + 0.5);
      }
    }

    for (let a = 0; a < angularSegments; a++) {
      const next = (a + 1) % angularSegments;
      indices.push(0, 1 + next, 1 + a);
    }

    for (let r = 0; r < radialSegments - 1; r++) {
      const rowA = 1 + r * angularSegments;
      const rowB = 1 + (r + 1) * angularSegments;
      for (let a = 0; a < angularSegments; a++) {
        const next = (a + 1) % angularSegments;
        indices.push(rowA + a, rowA + next, rowB + a);
        indices.push(rowA + next, rowB + next, rowB + a);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  public bindRenderTargets(
    reflectionTex: THREE.Texture,
    refractionTex: THREE.Texture,
    refractionDepthTex: THREE.DepthTexture,
    camera: THREE.PerspectiveCamera
  ): void {
    this.uniforms.uReflectionTex.value = reflectionTex;
    this.uniforms.uRefractionTex.value = refractionTex;
    this.uniforms.uRefractionDepthTex.value = refractionDepthTex;
    this.uniforms.uCameraNear.value = camera.near;
    this.uniforms.uCameraFar.value = camera.far;
  }

  public update(
    time: number,
    waveZ: number,
    drawDown: number,
    waveShadow: number,
    waterSim: WaterSimulation,
    launchGlow: number,
    launchPos: THREE.Vector3,
    sonar?: { originX: number; originZ: number; radius: number; alpha: number },
    surge?: { z: number; strength: number }
  ): void {
    this.uniforms.uTime.value = time;
    this.uniforms.uWaveZ.value = waveZ;
    this.uniforms.uDrawDown.value = drawDown;
    this.uniforms.uWaveShadow.value = waveShadow;
    this.uniforms.uSimCenter.value.copy(waterSim.center);
    this.uniforms.uSimTex.value = waterSim.getTexture();
    this.uniforms.uLaunchGlow.value = launchGlow;
    this.uniforms.uLaunchPos.value.copy(launchPos);
    if (sonar) {
      this.uniforms.uSonarOrigin.value.set(sonar.originX, sonar.originZ);
      this.uniforms.uSonarRadius.value = sonar.radius;
      this.uniforms.uSonarAlpha.value = sonar.alpha;
    }
    if (surge) {
      this.uniforms.uSurgeZ.value = surge.z;
      this.uniforms.uSurgeStrength.value = surge.strength;
    }
  }

  public dispose(): void {
    this.seabed.geometry.dispose();
    (this.seabed.material as THREE.Material).dispose();
    this.waterMesh.geometry.dispose();
    (this.waterMesh.material as THREE.Material).dispose();
  }
}

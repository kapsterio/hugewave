import * as THREE from 'three';
import { SeededRandom, clamp, smoothstep } from '../utils/noise';
import { SKY_HORIZON_COLOR, GARGANTUA_DIR, SHARED_FOG_DENSITY } from './SkyGargantua';
import { WAVE_START_Z, WAVE_IMPACT_Z, TOTAL_MISSION_TIME } from '../types';

/** Pure analytic GLSL gradient noise — ZERO tiled textures anywhere on the mega-wave! */
const GLSL_NOISE = /* glsl */ `
vec2 wHash22(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}
float wGnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(dot(wHash22(i), f), dot(wHash22(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
    mix(dot(wHash22(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), dot(wHash22(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x),
    u.y
  ) * 0.5 + 0.5;
}
float wFbm2(vec2 p) {
  float v = 0.5 * wGnoise(p);
  p = mat2(0.80, 0.60, -0.60, 0.80) * p * 2.09 + vec2(3.1, 7.4);
  return v + 0.5 * wGnoise(p);
}
float wRidged3(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    float n = 1.0 - abs(2.0 * wGnoise(p) - 1.0);
    v += a * n * n;
    p = rot * p * 2.13 + vec2(5.7, 1.9);
    a *= 0.48;
  }
  return v;
}
`;

const WAVE_VERT = /* glsl */ `
precision highp float;

attribute vec2 aGrid; // x: -1..1 across 240° wrap arc, y: 0..1 leading toe to crest/back

uniform float uTime;
uniform float uHeight;
uniform float uCurl;
uniform float uWaveZ;

varying vec2 vGrid;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vFaceFrac;
varying float vArcAngle;

// Organic asymmetric monumental tidal mountain wall (NOT a ruler-straight barcode slab!)
float ridgeHeightMod(float ang, float t) {
  float r = 1.0;
  r += 0.045 * sin(ang * 3.2 + 0.5 + t * 0.02);
  r += 0.026 * sin(ang * 7.8 - 1.3 - t * 0.035);
  r += 0.014 * sin(ang * 16.4 + 2.1 + t * 0.055);
  r += 0.008 * cos(ang * 31.0 - t * 0.09);
  return r;
}

vec3 evalWave(vec2 g) {
  // Vast gentle planetary wave front (~±67° around -Z, >3.2km flanks fading into horizon mist)
  float theta = g.x * 1.18;
  float arcRadius = max(2800.0, abs(uWaveZ) + 2800.0);
  float zCenter = uWaveZ + arcRadius;
  float s = g.y;
  float endTaper = 1.0 - smoothstep(0.76, 0.99, abs(g.x));
  float localH = uHeight * ridgeHeightMod(theta * 2.0, uTime) * endTaper;

  // Monumental sweeping concave ski-slope profile (smooth crest without inverted overhang ceiling!)
  float rOffset = 0.0;
  float y = 0.0;
  if (s <= 0.80) {
    float f = s / 0.80;
    y = mix(-14.0, localH, pow(f, 0.92));
    float skiSlope = f * 260.0;
    float curlForward = pow(max(0.0, (f - 0.58) / 0.42), 2.2) * uCurl * 62.0;
    rOffset = skiSlope - curlForward;
  } else {
    float b = (s - 0.80) / 0.20;
    float crestR = 260.0 - uCurl * 62.0;
    // Drop steeply behind crest so back-slope NEVER pokes up behind ridge dips as a straight line!
    y = mix(localH, -24.0, pow(b, 0.34));
    rOffset = crestR + b * 420.0;
  }

  // Subtle organic rolling swells
  float swell =
    sin(theta * 22.0 + uTime * 0.28 + s * 3.0) * 3.2 +
    cos(theta * 46.0 - uTime * 0.42 - s * 5.0) * 1.6;
  rOffset -= swell * smoothstep(0.08, 0.30, s) * (1.0 - smoothstep(0.76, 0.94, s)) * endTaper;

  float totalR = arcRadius + rOffset;
  float x = sin(theta) * totalR;
  float z = zCenter - cos(theta) * totalR;

  return vec3(x, y, z);
}

void main() {
  vec3 pos = evalWave(aGrid);
  vec3 pX = evalWave(aGrid + vec2(0.0022, 0.0));
  vec3 pY = evalWave(aGrid + vec2(0.0, 0.005));
  vec3 n = normalize(cross(pX - pos, pY - pos));
  // Ensure front face points roughly inward toward player (+Z / center)
  float arcRadius = max(2800.0, abs(uWaveZ) + 2800.0);
  float zCenter = uWaveZ + arcRadius;
  vec3 toCenter = normalize(vec3(0.0, 0.0, zCenter) - pos);
  if (dot(n, toCenter) < 0.0 && aGrid.y <= 0.80) n = -n;

  vGrid = aGrid;
  vWorldPos = pos;
  vNormal = n;
  vFaceFrac = clamp(aGrid.y / 0.80, 0.0, 1.0);
  vArcAngle = aGrid.x * 1.18;

  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
}
`;

const WAVE_FRAG = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uCurl;
uniform float uWaveShadow;
uniform float uProgress;
uniform float uFogDensity;
uniform float uClipWater;
uniform vec3 uHorizonColor;
uniform vec3 uGargantuaDir;

varying vec2 vGrid;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vFaceFrac;
varying float vArcAngle;

${GLSL_NOISE}

void main() {
  // Strictly clip submerged wave skirt during planar reflection pass so reflection never clips!
  if (uClipWater > 0.5 && vWorldPos.y < 0.0) discard;

  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float dist = length(cameraPosition - vWorldPos);

  // Multi-scale turbulent oceanic mass: sweeping horizontal swell ribs + cascading vertical chutes + fine wet facets
  float arcX = vArcAngle * 26.0;
  float climbY = vWorldPos.y * 0.0135 - uTime * (0.12 + uProgress * 0.18);

  float warp = wGnoise(vec2(arcX * 0.52, climbY * 0.52));
  float swellHoriz = wFbm2(vec2(arcX * 0.42 + warp * 0.45, climbY * 2.65));
  float chuteRidge = wRidged3(vec2(arcX * 1.35 + warp * 0.52, climbY * 0.88));
  float fineRidge  = wRidged3(vec2(arcX * 3.10 - swellHoriz * 0.48, climbY * 2.10 - uTime * 0.10));
  float micro      = wGnoise(vec2(arcX * 9.2, climbY * 7.8 - uTime * 0.24));

  // Stronger multi-scale normal perturbation for genuinely liquid sculpted wave volume (NOT flat grey fog!)
  float eL = 0.048;
  float eF = 0.022;
  float nLx = (wFbm2(vec2((arcX + eL) * 0.42 + warp * 0.45, climbY * 2.65)) - swellHoriz) * 4.4;
  float nLy = (wFbm2(vec2(arcX * 0.42 + warp * 0.45, (climbY + eL) * 2.65)) - swellHoriz) * 3.8;
  float nFx = (wRidged3(vec2((arcX + eF) * 1.35 + warp * 0.52, climbY * 0.88)) - chuteRidge) * 3.6;
  float nFy = (wRidged3(vec2(arcX * 1.35 + warp * 0.52, (climbY + eF) * 0.88)) - chuteRidge) * 2.6;
  N = normalize(N + vec3((nLx + nFx) * 0.95, (nLy + nFy) * 0.78, 0.0));

  // Deep brooding oceanic blue-black -> cold storm petrol -> backlit translucent emerald-slate crest
  vec3 abyssCol  = vec3(0.004, 0.012, 0.022);
  vec3 midCol    = vec3(0.016, 0.038, 0.056);
  vec3 crestCol  = vec3(0.044, 0.088, 0.112);

  vec3 col = mix(abyssCol, midCol, smoothstep(0.0, 0.62, vFaceFrac));
  col = mix(col, crestCol, smoothstep(0.52, 0.96, vFaceFrac) * (0.30 + 0.70 * chuteRidge));

  // High-contrast rolling liquid ridges & shadow troughs
  float flowTone = mix(0.56, 1.48, swellHoriz * 0.34 + chuteRidge * 0.42 + fineRidge * 0.24);
  col *= flowTone;

  float diff = clamp(dot(N, normalize(vec3(0.28, 0.68, 0.68))), 0.16, 1.0);
  col *= mix(0.54, 1.42, diff);

  // Wet sky Fresnel sheen across vertical face
  float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.4);
  vec3 skyRefl = mix(vec3(0.18, 0.27, 0.35), uHorizonColor, 0.32);
  col = mix(col, skyRefl, fresnel * 0.36);

  // Crisp cold wet specular glints along sculpted ridges
  vec3 H = normalize(normalize(uGargantuaDir + vec3(0.0, 0.35, 0.85)) + V);
  float spec = pow(max(0.0, dot(N, H)), 88.0) * (0.18 + fineRidge * 0.56);
  col += vec3(0.84, 0.91, 0.97) * spec * smoothstep(0.08, 0.96, vFaceFrac);

  // Dramatic cold turquoise subsurface backlighting through thin curling crest lip!
  float sssBand = smoothstep(0.72, 0.97, vFaceFrac) * (1.0 - smoothstep(0.80, 0.92, vGrid.y));
  col += vec3(0.038, 0.165, 0.185) * sssBand * (0.35 + chuteRidge * 0.65) * (0.55 + uProgress * 0.45);

  // Crisp cascading crest whitewater & vertical spindrift chutes tearing down the wall face
  float isFront = 1.0 - smoothstep(0.79, 0.84, vGrid.y);
  float crestEdge = smoothstep(0.85, 0.995, vFaceFrac) * isFront;
  float froth = smoothstep(0.22, 0.76, fineRidge * 0.58 + micro * 0.42);
  float spindrift = pow(clamp(chuteRidge * (0.6 + 0.4 * fineRidge), 0.0, 1.0), 2.8) * smoothstep(0.42, 0.98, vFaceFrac) * 0.44 * isFront;
  float baseBoil = (1.0 - smoothstep(0.0, 0.13, vFaceFrac)) * smoothstep(0.26, 0.76, fineRidge * 0.6 + micro * 0.4) * 0.46;

  float totalFoam = clamp(crestEdge * froth * 0.90 + spindrift + baseBoil, 0.0, 0.90);
  vec3 foamCol = mix(vec3(0.86, 0.90, 0.94), vec3(0.50, 0.57, 0.64), uWaveShadow * 0.46);
  col = mix(col, foamCol, totalFoam);

  // Calibrated atmospheric perspective keeping close towering waves deeply contrasting & liquid (not flat grey fog!)
  vec3 fogCol = mix(uHorizonColor, uHorizonColor * vec3(0.66, 0.73, 0.80), uWaveShadow * 0.52);
  float distFog = 1.0 - exp(-pow(dist * uFogDensity * 0.44, 1.45));
  col = mix(col, fogCol, clamp(distFog, 0.0, 0.68));

  gl_FragColor = vec4(col, 1.0);
}
`;

// Volumetric lit mist & wind-sheared breaking spindrift billows (replaces barcode curtain!)
const MIST_VERT = /* glsl */ `
attribute vec4 aInstance; // x: arcNorm, y: isCrest, z: phase, w: spread
uniform float uTime;
uniform float uHeight;
uniform float uCurl;
uniform float uWaveZ;
uniform float uProgress;
varying vec2 vUv;
varying float vAlpha;

float ridgeHeightMod(float ang, float t) {
  return 1.0
    + 0.045 * sin(ang * 3.2 + 0.5 + t * 0.02)
    + 0.026 * sin(ang * 7.8 - 1.3 - t * 0.035)
    + 0.014 * sin(ang * 16.4 + 2.1 + t * 0.055);
}

void main() {
  vUv = uv;
  float arcNorm = aInstance.x;
  float isCrest = aInstance.y;
  float phase = aInstance.z;
  float spread = aInstance.w;

  float theta = arcNorm * 0.95;
  float arcRadius = max(2800.0, abs(uWaveZ) + 2800.0);
  float zCenter = uWaveZ + arcRadius;
  float cycle = fract(phase + uTime * (isCrest > 0.5 ? 0.06 : 0.11));
  float fadeLife = sin(cycle * 3.14159);
  float endTaper = 1.0 - smoothstep(0.76, 0.99, abs(arcNorm));
  float ridge = ridgeHeightMod(theta * 2.0, uTime) * endTaper;

  vec3 center;
  float scale;
  if (isCrest > 0.5) {
    float rCrest = arcRadius + 260.0 - uCurl * 62.0 + cycle * 90.0;
    center = vec3(
      sin(theta) * rCrest,
      uHeight * ridge * (0.94 + spread * 0.08) + cycle * 28.0,
      zCenter - cos(theta) * rCrest
    );
    scale = 80.0 + spread * 130.0 + cycle * 45.0;
    vAlpha = fadeLife * endTaper * (0.08 + uProgress * 0.08);
  } else {
    float rBase = arcRadius - 25.0 + spread * 70.0 - cycle * 35.0;
    center = vec3(
      sin(theta) * rBase,
      14.0 + spread * (28.0 + uProgress * 32.0) + cycle * 18.0,
      zCenter - cos(theta) * rBase
    );
    scale = 95.0 + spread * 125.0 + cycle * 40.0;
    vAlpha = fadeLife * endTaper * (0.048 + uProgress * 0.055);
  }

  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float stretchX = isCrest > 0.5 ? 1.8 : 2.6;
  vec3 wp = center + (right * position.x * stretchX + up * position.y) * scale;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const MIST_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uHorizonColor;
uniform float uWaveShadow;
varying vec2 vUv;
varying float vAlpha;

${GLSL_NOISE}

void main() {
  vec2 c = vUv - 0.5;
  float d = length(c);
  if (d > 0.5) discard;
  float radial = pow(1.0 - smoothstep(0.04, 0.49, d), 2.4);
  float cloud = wFbm2(vUv * 4.5 + vec2(0.7, 1.3));
  float alpha = radial * smoothstep(0.28, 0.80, cloud) * vAlpha;

  vec3 botCol = mix(vec3(0.42, 0.49, 0.56), vec3(0.26, 0.32, 0.38), uWaveShadow * 0.5);
  vec3 topCol = mix(vec3(0.84, 0.89, 0.92), uHorizonColor, 0.35);
  vec3 col = mix(botCol, topCol, smoothstep(0.15, 0.85, vUv.y));
  gl_FragColor = vec4(col, alpha);
}
`;

export class MegaWave {
  public readonly group = new THREE.Group();
  public readonly mainMesh: THREE.Mesh;
  public readonly mistMesh: THREE.InstancedMesh;
  public readonly uniforms: Record<string, THREE.IUniform>;
  public waveZ = WAVE_START_Z;
  public currentHeight = 320;
  public shadowFactor = 0;

  constructor() {
    const geo = this.buildWaveGrid(360, 96);

    this.uniforms = {
      uTime: { value: 0 },
      uHeight: { value: this.currentHeight },
      uCurl: { value: 0.28 },
      uWaveZ: { value: this.waveZ },
      uWaveShadow: { value: 0 },
      uProgress: { value: 0 },
      uFogDensity: { value: SHARED_FOG_DENSITY },
      uClipWater: { value: 0 },
      uHorizonColor: { value: SKY_HORIZON_COLOR.clone() },
      uGargantuaDir: { value: GARGANTUA_DIR.clone() },
    };

    const mat = new THREE.ShaderMaterial({
      vertexShader: WAVE_VERT,
      fragmentShader: WAVE_FRAG,
      uniforms: this.uniforms,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.mainMesh = new THREE.Mesh(geo, mat);
    this.mainMesh.frustumCulled = false;
    this.mainMesh.renderOrder = 2;
    this.group.add(this.mainMesh);

    // 110 delicate wind-sheared mist & spindrift billboards (fast overdraw, zero giant grey discs!)
    const mistCount = 110;
    const baseQuad = new THREE.PlaneGeometry(1, 1);
    const instAttr = new Float32Array(mistCount * 4);
    const rng = new SeededRandom(9001);
    for (let i = 0; i < mistCount; i++) {
      instAttr[i * 4] = rng.range(-0.92, 0.92);
      instAttr[i * 4 + 1] = i > mistCount * 0.45 ? 1.0 : 0.0;
      instAttr[i * 4 + 2] = rng.next();
      instAttr[i * 4 + 3] = rng.next();
    }
    baseQuad.setAttribute('aInstance', new THREE.InstancedBufferAttribute(instAttr, 4));
    const mistMat = new THREE.ShaderMaterial({
      vertexShader: MIST_VERT,
      fragmentShader: MIST_FRAG,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      fog: false,
    });
    this.mistMesh = new THREE.InstancedMesh(baseQuad, mistMat, mistCount);
    this.mistMesh.frustumCulled = false;
    this.mistMesh.renderOrder = 3;
    this.group.add(this.mistMesh);
  }

  private buildWaveGrid(segX: number, segY: number): THREE.BufferGeometry {
    const vertCount = (segX + 1) * (segY + 1);
    const positions = new Float32Array(vertCount * 3);
    const grid = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    let p = 0;
    let g = 0;
    for (let j = 0; j <= segY; j++) {
      const v = j / segY;
      for (let i = 0; i <= segX; i++) {
        const u = (i / segX) * 2 - 1;
        positions[p++] = u * 9000;
        positions[p++] = v * 350;
        positions[p++] = 0;
        grid[g++] = u;
        grid[g++] = v;
      }
    }

    const row = segX + 1;
    for (let j = 0; j < segY; j++) {
      for (let i = 0; i < segX; i++) {
        const a = j * row + i;
        const b = a + 1;
        const c = a + row;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('aGrid', new THREE.Float32BufferAttribute(grid, 2));
    geo.setIndex(indices);
    return geo;
  }

  public getWaveDistance(targetZ = 0): number {
    return Math.max(0, targetZ - this.waveZ);
  }

  public getDrawDownFactor(): number {
    return clamp(1 - this.getWaveDistance(0) / 1350, 0, 1);
  }

  public update(time: number, timeRemaining: number): void {
    const elapsedFrac = clamp(1 - timeRemaining / TOTAL_MISSION_TIME, 0, 1);
    const accelCurve = Math.pow(elapsedFrac, 1.38);
    this.waveZ = WAVE_START_Z + (WAVE_IMPACT_Z - WAVE_START_Z) * accelCurve;

    const progress = accelCurve;
    this.currentHeight = 320 + progress * 255;
    const curl = 0.26 + smoothstep(0.18, 0.96, progress) * 0.78;
    const dist = this.getWaveDistance(0);
    this.shadowFactor = clamp(smoothstep(950, 60, dist), 0, 1);

    this.uniforms.uTime.value = time;
    this.uniforms.uWaveZ.value = this.waveZ;
    this.uniforms.uHeight.value = this.currentHeight;
    this.uniforms.uCurl.value = curl;
    this.uniforms.uWaveShadow.value = this.shadowFactor;
    this.uniforms.uProgress.value = progress;
  }

  public dispose(): void {
    this.mainMesh.geometry.dispose();
    (this.mainMesh.material as THREE.Material).dispose();
    this.mistMesh.geometry.dispose();
    (this.mistMesh.material as THREE.Material).dispose();
  }
}

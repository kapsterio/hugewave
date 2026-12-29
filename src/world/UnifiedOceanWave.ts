import * as THREE from 'three';
import { SeededRandom, clamp, smoothstep } from '../utils/noise';
import { SKY_HORIZON_COLOR, SKY_ZENITH_COLOR, GARGANTUA_DIR, SHARED_FOG_DENSITY } from './SkyGargantua';
import { TextureLibrary } from '../utils/textures';
import { WaterSimulation } from './WaterSimulation';
import {
  DEFAULT_WAVE_DEFORM,
  DEFAULT_WAVE_HEIGHT,
  DEFAULT_WAVE_IRREGULARITY,
  MAX_WAVE_DEFORM,
  MAX_WAVE_HEIGHT,
  MAX_WAVE_IRREGULARITY,
  MIN_WAVE_DEFORM,
  MIN_WAVE_HEIGHT,
  MIN_WAVE_IRREGULARITY,
  SEABED_Y,
  TOTAL_MISSION_TIME,
  WAVE_IMPACT_Z,
  WAVE_START_Z,
} from '../types';

/** Exact grid split points along gy ∈ [0, 1] for one continuous watertight ocean+wave sheet */
const SPLIT_OCEAN_NEAR = 0.42; // gy = 0.00..0.42 -> z = +4200 .. 0 (ultra-dense at player/Ranger)
const SPLIT_WAVE_TOE = 0.62;   // gy = 0.42..0.62 -> z = 0 .. uWaveZ (ultra-dense at z = 0, exact weld at uWaveZ)
const WAVE_CREST_S = 0.88;     // s = (gy - 0.62) / 0.38: 0..0.88 rises to crest, 0.88..1.0 closes back to y = 0

/** Pure analytic GLSL gradient noise — shared by both flat ocean & towering mega-wave wall */
const UNIFIED_NOISE_GLSL = /* glsl */ `
vec2 uHash22(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}
float uGnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(dot(uHash22(i), f), dot(uHash22(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
    mix(dot(uHash22(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), dot(uHash22(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float uGnoise01(vec2 p) {
  return uGnoise(p) * 0.5 + 0.5;
}
vec3 uGnoiseGrad(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

  vec2 ga = uHash22(i + vec2(0.0, 0.0));
  vec2 gb = uHash22(i + vec2(1.0, 0.0));
  vec2 gc = uHash22(i + vec2(0.0, 1.0));
  vec2 gd = uHash22(i + vec2(1.0, 1.0));

  float va = dot(ga, f - vec2(0.0, 0.0));
  float vb = dot(gb, f - vec2(1.0, 0.0));
  float vc = dot(gc, f - vec2(0.0, 1.0));
  float vd = dot(gd, f - vec2(1.0, 1.0));

  float val = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * (va - vb - vc + vd);
  vec2 grad = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd)
            + du * (u.yx * (va - vb - vc + vd) + vec2(vb, vc) - va);
  return vec3(val, grad);
}
float uFbm3(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * uGnoise01(p);
    p = rot * p * 2.07 + vec2(3.1, 7.4);
    a *= 0.48;
  }
  return v;
}
float uFbm4(vec2 p) {
  float v = 0.0;
  float a = 0.50;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * uGnoise01(p);
    p = rot * p * 2.09 + vec2(4.3, 2.7);
    a *= 0.50;
  }
  return v;
}
float uRidged3(vec2 p) {
  float v = 0.0;
  float a = 0.54;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    float n = 1.0 - abs(2.0 * uGnoise01(p) - 1.0);
    v += a * n * n;
    p = rot * p * 2.11 + vec2(5.7, 1.9);
    a *= 0.46;
  }
  return v;
}
`;

const RIDGE_MOD_GLSL = /* glsl */ `
float ridgeHeightMod(float ang, float t, float irregularity, float deformAmount) {
  float p1 = ang * 1.80 + 0.75;
  float p2 = ang * 3.85 - 1.35;
  float p3 = ang * 8.00 + 2.10;
  float p4 = ang * 16.2 - 0.85;
  float p5 = ang * 31.5 + 1.45;

  float baseDev = 0.092 * sin(p1)
                + 0.058 * cos(p2)
                + 0.034 * sin(p3)
                + 0.020 * cos(p4)
                + 0.012 * sin(p5);
  float nowDev  = 0.092 * sin(p1 + t * 0.075)
                + 0.058 * cos(p2 - t * 0.125)
                + 0.034 * sin(p3 + t * 0.195)
                + 0.020 * cos(p4 - t * 0.280)
                + 0.012 * sin(p5 + t * 0.390);
  float r = 0.97 + baseDev * irregularity + (nowDev - baseDev) * deformAmount;
  float span = 0.25 * max(1.0, max(irregularity, deformAmount));
  return clamp(r, max(0.35, 0.97 - span), min(1.85, 0.97 + span));
}
`;

const UNIFIED_EVAL_VERT_GLSL = /* glsl */ `
float evalLocalWaveZ(float x, float waveZ, float irregularity) {
  float theta = x / 2800.0;
  // Gentle organic planetary undulation along the wave front so the sea-to-wave base is NEVER a ruler-straight line
  float undul = sin(theta * 3.6 + 0.75) * 72.0
              + cos(theta * 7.7 - 1.35) * 38.0
              + sin(theta * 16.0 + 2.10) * 18.0;
  return waveZ + undul * irregularity * smoothstep(20.0, 280.0, abs(waveZ));
}

float gridXToWorld(float gx, float approxDist) {
  float sx = gx < 0.0 ? -1.0 : 1.0;
  float ax = abs(gx);
  // Dense around x = 0 near player/Ranger (z ≈ 0) for interactive ripples, smoothly fanning out
  // to an even horizontal distribution on the distant ocean & mega-wave so columns never bunch at center
  float nearX = ax * 85.0 + pow(max(1e-5, ax), 2.4) * 1400.0 + pow(max(1e-5, ax), 5.0) * 26515.0;
  float farX  = ax * 3600.0 + ax * ax * ax * 24400.0;
  float spread = smoothstep(25.0, 480.0, approxDist);
  return sx * mix(nearX, farX, spread);
}

float evalOceanSwellY(vec2 xz) {
  float p1 = dot(xz, vec2(0.11, 0.994)) * 0.65 - uTime * 1.25;
  float p2 = dot(xz, vec2(-0.29, 0.957)) * 1.15 - uTime * 1.65;
  float p3 = dot(xz, vec2(0.38, 0.925)) * 1.85 - uTime * 2.15;
  return (exp(sin(p1) - 1.0) - 0.52) * 0.011
       + (exp(sin(p2) - 1.0) - 0.52) * 0.007
       + (exp(sin(p3) - 1.0) - 0.52) * 0.004;
}

float sampleSimHVert(vec2 uv) {
  if (uv.x < 0.01 || uv.x > 0.99 || uv.y < 0.01 || uv.y > 0.99) return 0.0;
  float h = texture2D(uSimTex, uv).r;
  return uSimPacked > 0.5 ? (h - 0.5) * 2.0 : h;
}

vec4 evalUnifiedPos(vec2 g) {
  float gy = clamp(g.y, 0.0, 1.0);
  float approxDist;
  if (gy <= ${SPLIT_OCEAN_NEAR.toFixed(2)}) {
    float tBack = 1.0 - gy / ${SPLIT_OCEAN_NEAR.toFixed(2)};
    approxDist = 4200.0 * pow(max(0.0, tBack), 2.65);
  } else if (gy <= ${SPLIT_WAVE_TOE.toFixed(2)}) {
    float tFwd = (gy - ${SPLIT_OCEAN_NEAR.toFixed(2)}) / ${(SPLIT_WAVE_TOE - SPLIT_OCEAN_NEAR).toFixed(2)};
    approxDist = abs(uWaveZ) * pow(max(0.0, tFwd), 1.85);
  } else {
    approxDist = abs(uWaveZ);
  }
  float x = gridXToWorld(g.x, approxDist);
  float localWaveZ = evalLocalWaveZ(x, uWaveZ, uIrregularity);

  if (gy <= ${SPLIT_WAVE_TOE.toFixed(2)}) {
    // --- FLAT SHALLOW OCEAN ZONE (single continuous mesh connected to undulating wave toe at gy = 0.62) ---
    float z;
    if (gy <= ${SPLIT_OCEAN_NEAR.toFixed(2)}) {
      float t = gy / ${SPLIT_OCEAN_NEAR.toFixed(2)};
      z = 4200.0 * pow(max(0.0, 1.0 - t), 2.65);
    } else {
      float t = (gy - ${SPLIT_OCEAN_NEAR.toFixed(2)}) / ${(SPLIT_WAVE_TOE - SPLIT_OCEAN_NEAR).toFixed(2)};
      z = localWaveZ * pow(max(0.0, t), 1.85);
    }

    vec2 xz = vec2(x, z);
    float swellY = evalOceanSwellY(xz);
    float distToWave = max(0.0, z - localWaveZ);
    float drawdownDip = -uDrawDown * 0.05 * smoothstep(25.0, 220.0, distToWave);

    vec2 simUv = (xz - uSimCenter) / uSimSpan + 0.5;
    float simH = sampleSimHVert(simUv) * 0.115;

    float surgeBore = 0.0;
    if (uSurgeStrength > 0.005) {
      float surgeDz = z - uSurgeZ;
      float chop = 0.72 + 0.28 * sin(x * 0.24 + uTime * 2.8) * cos(x * 0.11 - uTime * 1.4);
      float width = surgeDz > 0.0 ? 2.4 : 6.8;
      surgeBore = uSurgeStrength * 0.92 * exp(-pow(surgeDz / width, 2.0)) * chop;
    }

    // Fade sim/drawdown/surge to 0 smoothly in the final few meters before localWaveZ so the toe row welds identically!
    float toeMask = smoothstep(0.0, 2.5, distToWave);
    float y = swellY + (drawdownDip + simH + surgeBore) * toeMask;
    return vec4(x, y, z, 0.0); // w = waveS (0 on flat ocean)
  }

  // --- TOWERING MEGA-WAVE ZONE (exact same vertex row at s = 0 -> ZERO seam!) ---
  float s = (gy - ${SPLIT_WAVE_TOE.toFixed(2)}) / ${(1.0 - SPLIT_WAVE_TOE).toFixed(2)};
  float theta = x / 2800.0;
  float ridgeMod = ridgeHeightMod(theta * 2.0, uTime, uIrregularity, uDeformAmount);
  float localH = uHeight * ridgeMod;

  float jAmp = 6.5 + 7.5 * clamp(uCurl, 0.0, 1.2);
  float jBase = (
    sin(theta * 42.0) * 0.45 +
    cos(theta * 84.0) * 0.35 +
    sin(theta * 140.0) * 0.20
  ) * jAmp;
  float jNow = (
    sin(theta * 42.0 + uTime * 0.75) * 0.45 +
    cos(theta * 84.0 - uTime * 1.15) * 0.35 +
    sin(theta * 140.0 + uTime * 1.55) * 0.20
  ) * jAmp;
  float crestJagged = jBase * uIrregularity + (jNow - jBase) * uDeformAmount;
  float peakH = localH + crestJagged;

  float f = clamp(s / ${WAVE_CREST_S.toFixed(2)}, 0.0, 1.0);
  float backT = clamp((s - ${WAVE_CREST_S.toFixed(2)}) / ${(1.0 - WAVE_CREST_S).toFixed(2)}, 0.0, 1.0);

  float oceanSwellY = evalOceanSwellY(vec2(x, localWaveZ));
  float sinF = max(1e-5, sin(f * 1.5707963));
  // Self-similar hydrodynamic concave ramp scaled proportionally to uHeight (works cleanly from 120m to 900m!)
  float riseCurve = pow(sinF, 2.85);
  float y = oceanSwellY * (1.0 - smoothstep(0.0, 0.12, f)) + peakH * riseCurve;

  // Horizontal sweep proportional to wave height H so even 120m waves cast real forward shadows onto the sea!
  float baseSweep = uHeight * (f * 1.05 + pow(max(1e-5, f), 1.45) * 0.22);
  float curlT = max(0.0, (f - 0.44) / 0.56);
  float curlForward = pow(max(1e-5, curlT), 2.05) * uCurl * uHeight * 0.35;
  float rOffset = baseSweep - curlForward + backT * (uHeight * 0.35);

  float lipDroop = pow(max(1e-5, (f - 0.76) / 0.24), 2.4) * uCurl * 10.0;
  y -= lipDroop;

  float shBase = sin(theta * 14.0 - f * 4.2) * 22.0
               + cos(theta * 29.0 + f * 6.0) * 12.0
               + sin(theta * 58.0 - f * 8.5) * 6.0;
  float shNow  = sin(theta * 14.0 - f * 4.2 + uTime * 0.42) * 22.0
               + cos(theta * 29.0 + f * 6.0 - uTime * 0.68) * 12.0
               + sin(theta * 58.0 - f * 8.5 + uTime * 0.95) * 6.0;
  float faceEnv = smoothstep(0.18, 0.42, f) * (1.0 - smoothstep(0.82, 0.98, f)) * (1.0 - backT);
  rOffset -= (shBase * uIrregularity + (shNow - shBase) * uDeformAmount) * faceEnv;

  float vsBase = sin(theta * 10.0 + f * 5.2) * 16.0 + cos(theta * 23.0 - f * 7.8) * 8.5;
  float vsNow  = sin(theta * 10.0 + f * 5.2 - uTime * 0.52) * 16.0 + cos(theta * 23.0 - f * 7.8 + uTime * 0.84) * 8.5;
  float verticalSurge = (vsBase * uIrregularity + (vsNow - vsBase) * uDeformAmount) * faceEnv;
  y += verticalSurge;

  // Exact back-slope closure to sea level (y = 0.0) at backT = 1.0 for every wave height
  if (backT > 0.0) {
    float backClose = pow(max(1e-5, backT), 1.05);
    y = mix(y, 0.0, backClose);
  }

  float z = localWaveZ - rOffset;
  return vec4(x, y, z, s);
}
`;

const UNIFIED_VERT = /* glsl */ `
precision highp float;

#include <common>
#include <shadowmap_pars_vertex>

attribute vec2 aGrid;

uniform float uTime;
uniform float uDrawDown;
uniform float uHeight;
uniform float uCurl;
uniform float uDeformAmount;
uniform float uIrregularity;
uniform float uWaveZ;
uniform float uClipWater;
uniform float uSurgeZ;
uniform float uSurgeStrength;
uniform vec2 uSimCenter;
uniform float uSimSpan;
uniform float uSimPacked;
uniform sampler2D uSimTex;
uniform mat4 uReflMatrix;

varying vec2 vGrid;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vSimUv;
varying vec4 vClipPos;
varying vec4 vReflProj;
varying float vWaveS;
varying float vFaceFrac;
varying float vArcAngle;
varying float vRidgePeak;

${RIDGE_MOD_GLSL}
${UNIFIED_EVAL_VERT_GLSL}

void main() {
  vec4 res = evalUnifiedPos(aGrid);
  vec3 pos = res.xyz;
  float waveS = res.w;

  vec3 n = vec3(0.0, 1.0, 0.0);
  if (waveS > 0.0) {
    vec3 pX = evalUnifiedPos(aGrid + vec2(0.0018, 0.0)).xyz;
    vec3 dY;
    if (waveS > ${(WAVE_CREST_S - 0.012).toFixed(3)} && waveS <= ${WAVE_CREST_S.toFixed(2)}) {
      dY = pos - evalUnifiedPos(aGrid - vec2(0.0, 0.0015)).xyz;
    } else {
      dY = evalUnifiedPos(aGrid + vec2(0.0, 0.0015)).xyz - pos;
    }
    vec3 rawCross = cross(pX - pos, dY);
    n = length(rawCross) > 1e-5 ? normalize(rawCross) : vec3(0.0, 0.8, 0.6);
    float fEst = clamp(waveS / ${WAVE_CREST_S.toFixed(2)}, 0.0, 1.0);
    vec3 expectDir = normalize(mix(vec3(0.0, 1.0, 0.0), vec3(0.0, 0.0, 1.0), smoothstep(0.02, 0.35, fEst)));
    if (dot(n, expectDir) < 0.0 && waveS <= ${WAVE_CREST_S.toFixed(2)}) n = -n;
  }

  vec4 wp = vec4(pos, 1.0);
  vGrid = aGrid;
  vWorldPos = pos;
  vNormal = n;
  vSimUv = (pos.xz - uSimCenter) / uSimSpan + 0.5;
  // In Pass A (planar reflection), seal the entire wave toe (INCLUDING the exact weld row aGrid.y == SPLIT_WAVE_TOE!)
  // cleanly below y=0 WITHOUT distorting vWorldPos or vNormal, so reflection blur/offset NEVER leaks bright sky!
  vec3 clipWorldPos = pos;
  if (uClipWater > 0.5 && aGrid.y >= ${(SPLIT_WAVE_TOE - 0.0005).toFixed(4)} && waveS < 0.14) {
    float skirtDepth = max(60.0, length(cameraPosition - pos) * 0.12);
    clipWorldPos.y -= (1.0 - smoothstep(0.0, 0.14, waveS)) * skirtDepth;
  }
  vClipPos = projectionMatrix * viewMatrix * vec4(clipWorldPos, 1.0);
  vReflProj = uReflMatrix * vec4(pos.x, 0.0, pos.z, 1.0);
  vWaveS = waveS;
  vFaceFrac = clamp(waveS / ${WAVE_CREST_S.toFixed(2)}, 0.0, 1.0);
  vArcAngle = pos.x / 2800.0;
  vRidgePeak = smoothstep(0.96, 1.10, ridgeHeightMod(vArcAngle * 2.0, uTime, uIrregularity, uDeformAmount));

  vec4 worldPosition = wp;
  vec3 transformedNormal = normalize(normalMatrix * n);
  #include <shadowmap_vertex>

  gl_Position = vClipPos;
}
`;

const UNIFIED_FRAG = /* glsl */ `
precision highp float;

#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>

uniform float uTime;
uniform float uDrawDown;
uniform float uHeight;
uniform float uCurl;
uniform float uDeformAmount;
uniform float uIrregularity;
uniform float uWaveZ;
uniform float uWaveShadow;
uniform float uEclipse;
uniform float uEclipseRim;
uniform float uProgress;
uniform float uFogDensity;
uniform float uClipWater;
uniform float uHasReflTex;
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
uniform vec3 uZenithColor;
uniform vec3 uGargantuaDir;
uniform float uLaunchGlow;
uniform vec3 uLaunchPos;
uniform vec2 uSonarOrigin;
uniform float uSonarRadius;
uniform float uSonarAlpha;
uniform float uSurgeZ;
uniform float uSurgeStrength;

varying vec2 vGrid;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vSimUv;
varying vec4 vClipPos;
varying vec4 vReflProj;
varying float vWaveS;
varying float vFaceFrac;
varying float vArcAngle;
varying float vRidgePeak;

${RIDGE_MOD_GLSL}
${UNIFIED_NOISE_GLSL}

// Exact per-pixel Gargantua ray vs. giant wave crest shadow (casts a real advancing shadow edge across the sea!)
float evalLocalWaveZFrag(float x) {
  float theta = x / 2800.0;
  float undul = sin(theta * 3.6 + 0.75) * 72.0
              + cos(theta * 7.7 - 1.35) * 38.0
              + sin(theta * 16.0 + 2.10) * 18.0;
  return uWaveZ + undul * uIrregularity * smoothstep(20.0, 280.0, abs(uWaveZ));
}

float evalWaveCastShadow(vec3 worldPos) {
  float localWaveZ = evalLocalWaveZFrag(worldPos.x);
  float rOffset = uHeight * (1.27 - uCurl * 0.35);
  float crestZ = localWaveZ - rOffset;
  float dz = worldPos.z - crestZ;
  if (dz <= 1.0) return 1.0;
  float gHorizLen = max(0.001, length(uGargantuaDir.xz));
  float gUx = uGargantuaDir.x / gHorizLen;
  float gUz = uGargantuaDir.z / gHorizLen;
  if (gUz >= -0.001) return 0.0;
  float horizDist = dz / (-gUz);
  float hitX = worldPos.x + gUx * horizDist;
  float theta = hitX / 2800.0;
  float ridgeMod = ridgeHeightMod(theta * 2.0, uTime, uIrregularity, uDeformAmount);
  float crestY = 0.04 + uHeight * ridgeMod;
  float crestElev = atan(crestY - worldPos.y, horizDist);
  float gargElev = asin(clamp(uGargantuaDir.y, -0.999, 0.999));
  // Soft penumbra matching Gargantua's luminous accretion disk + atmospheric scattering halo
  return smoothstep(gargElev - 0.075, gargElev + 0.055, crestElev);
}

// Per-pixel exact cosine-weighted open sky fraction AO_sky = 1 - 0.5 * sin^2(wallElev) ∈ [0.5, 1.0]
float evalWaveSkyAO(vec3 worldPos, float localWaveZ, out float outWallElev) {
  float wallDist = max(12.0, worldPos.z - (localWaveZ - uHeight * 0.72));
  float wallElev = atan(uHeight, wallDist);
  outWallElev = wallElev;
  float s = sin(clamp(wallElev, 0.0, 1.55));
  return 1.0 - 0.5 * s * s;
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

float ggxSpec(vec3 N, vec3 V, vec3 L, float rough) {
  vec3 H = normalize(L + V);
  float NdotH = max(dot(N, H), 0.0);
  float NdotV = max(dot(N, V), 0.001);
  float NdotL = max(dot(N, L), 0.001);
  float a = rough * rough;
  float a2 = a * a;
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159265 * denom * denom);
  float k = (rough + 1.0);
  k = (k * k) * 0.125;
  float Gv = NdotV / (NdotV * (1.0 - k) + k);
  float Gl = NdotL / (NdotL * (1.0 - k) + k);
  return (D * Gv * Gl) / max(4.0 * NdotV * NdotL, 0.001);
}

struct WaveSample {
  vec2 grad;
  vec2 microGrad;
  float height;
  float filteredVar;
  float crestMask;
};

void addWaveOctave(
  inout vec2 p,
  vec2 dir,
  float freq,
  float amp,
  float speed,
  float phaseOff,
  float warpAmt,
  vec2 dPdx,
  vec2 dPdy,
  float gustMod,
  inout vec2 grad,
  inout float height,
  inout float filteredVar,
  inout float crestSum
) {
  float fpX = abs(dot(dPdx, dir));
  float fpY = abs(dot(dPdy, dir));
  float dirFootprint = max(fpX, fpY * 0.78);
  float nyq = exp(-pow(max(1e-5, dirFootprint * freq * 0.36), 1.55));
  float effSlope = freq * amp * gustMod;
  filteredVar += (1.0 - nyq) * effSlope * effSlope;
  if (nyq < 0.015) return;

  float ph = dot(p, dir) * freq - uTime * speed + phaseOff;
  float s = sin(ph);
  float c = cos(ph);
  float w = exp(s - 1.0);
  float w2 = w * w;
  float shape = mix(w, w2, 0.35);
  float dShape = c * mix(w, 2.0 * w2, 0.35);

  float wAmp = amp * gustMod * nyq;
  height += (shape - 0.42) * wAmp;
  grad += dir * (dShape * freq * wAmp);
  crestSum += smoothstep(0.58, 0.96, shape) * wAmp * freq;
  p -= dir * (dShape * warpAmt * nyq);
}

WaveSample evalMillerOcean(vec2 xz, vec2 simUv, float dist, vec2 dPdx, vec2 dPdy) {
  WaveSample ws;
  ws.grad = vec2(0.0);
  ws.microGrad = vec2(0.0);
  ws.height = 0.0;
  ws.filteredVar = 0.0;
  ws.crestMask = 0.0;

  float drawDrift = uTime * (0.16 + uDrawDown * 0.60);
  vec2 flow = vec2(uTime * 0.04, -drawDrift);
  float gustRaw = uGnoise(xz * 0.055 + vec2(uTime * 0.03, -uTime * 0.06));
  float gustFine = uGnoise(xz * 0.19 - vec2(uTime * 0.06, uTime * 0.09));
  float gustMod = clamp(0.86 + gustRaw * 0.26 + gustFine * 0.15, 0.56, 1.32);

  vec2 macroWarp = vec2(
    uGnoise(xz * 0.22 + vec2(1.7, -uTime * 0.08)),
    uGnoise(xz * 0.22 + vec2(-4.3, uTime * 0.07))
  );
  vec2 p = xz + flow + macroWarp * 0.96;

  float crestSum = 0.0;
  // Mid & short shallow-water wind-chop spectrum (λ = 0.23m..6.2m)
  addWaveOctave(p, normalize(vec2( 0.22,  0.975)),  1.02, 0.040, 1.38, 0.4, 0.20, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2(-0.42,  0.908)),  1.72, 0.035, 1.85, 2.1, 0.18, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2( 0.54,  0.842)),  2.78, 0.031, 2.40, 4.7, 0.15, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2(-0.24,  0.971)),  4.20, 0.026, 2.98, 1.3, 0.13, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2( 0.68,  0.733)),  6.25, 0.020, 3.65, 5.2, 0.10, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2(-0.62,  0.785)),  9.15, 0.0155, 4.38, 3.6, 0.08, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2( 0.34,  0.940)), 13.40, 0.0112, 5.18, 0.9, 0.05, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2(-0.74,  0.673)), 19.20, 0.0078, 6.10, 2.8, 0.03, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2( 0.45,  0.893)), 27.50, 0.0055, 7.20, 4.1, 0.02, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);

  // Non-periodic, domain-warped organic distant ocean swell breakup (ZERO repeating stripes or grid patterns!)
  float farSwellEnv = smoothstep(35.0, 260.0, dist);
  if (farSwellEnv > 0.005) {
    vec2 farWarp = vec2(
      uGnoise(xz * 0.014 + vec2(3.1, -uTime * 0.025)),
      uGnoise(xz * 0.014 + vec2(-7.4, uTime * 0.020))
    ) * 18.0;
    vec2 wpFar = xz + farWarp;
    mat2 rotA = mat2(0.86, 0.51, -0.51, 0.86);
    mat2 rotB = mat2(0.74, -0.67, 0.67, 0.74);

    // Layer 1: mid-far organic chop breakup (~10m-25m)
    vec2 sA = vec2(0.16, 0.34);
    float fpA = max(length(dPdx * sA), length(dPdy * sA) * 0.72);
    float nyqA = exp(-pow(max(1e-5, fpA * 0.25), 1.45));
    if (nyqA > 0.015) {
      vec3 nA = uGnoiseGrad((rotA * wpFar) * sA + vec2(uTime * 0.14, -uTime * 0.42));
      vec2 gA = (transpose(rotA) * (nA.yz * sA)) * (0.19 * gustMod * nyqA * farSwellEnv);
      ws.grad += gA;
      ws.height += nA.x * 0.022 * nyqA * farSwellEnv;
    }

    // Layer 2: broad organic wind-gust swell patches (~35m-90m)
    vec2 sB = vec2(0.048, 0.105);
    float fpB = max(length(dPdx * sB), length(dPdy * sB) * 0.72);
    float nyqB = exp(-pow(max(1e-5, fpB * 0.25), 1.45));
    if (nyqB > 0.015) {
      vec3 nB = uGnoiseGrad((rotB * wpFar) * sB + vec2(-uTime * 0.08, -uTime * 0.22));
      vec2 gB = (transpose(rotB) * (nB.yz * sB)) * (0.22 * gustMod * nyqB * farSwellEnv);
      ws.grad += gB;
      ws.height += nB.x * 0.018 * nyqB * farSwellEnv;
    }
  }

  float fpAniso1 = max(length(dPdx * vec2(1.25, 2.65)), length(dPdy * vec2(1.25, 2.65)) * 0.72);
  float nyqCap1 = exp(-pow(max(1e-5, fpAniso1 * 0.25), 1.45));
  if (nyqCap1 > 0.015) {
    vec2 s1 = vec2(1.25, 2.65);
    vec3 n1 = uGnoiseGrad(xz * s1 + vec2(uTime * 0.28, -uTime * 0.88) + ws.grad * 0.30);
    float ridgeSign = n1.x >= 0.0 ? 1.0 : -1.0;
    ws.grad += n1.yz * s1 * (0.125 * gustMod * nyqCap1) - ridgeSign * n1.yz * s1 * (0.048 * gustMod * nyqCap1);
    ws.height += n1.x * 0.036 * nyqCap1;
  }
  ws.filteredVar += (1.0 - nyqCap1) * 0.046;

  float fpAniso2 = max(length(dPdx * vec2(3.1, 6.2)), length(dPdy * vec2(3.1, 6.2)) * 0.72);
  float nyqCap2 = exp(-pow(max(1e-5, fpAniso2 * 0.27), 1.45));
  if (nyqCap2 > 0.015) {
    vec2 s2 = vec2(3.1, 6.2);
    vec3 n2 = uGnoiseGrad(xz * s2 + vec2(-uTime * 0.52, -uTime * 1.45));
    vec2 g2 = n2.yz * s2 * (0.046 * gustMod * nyqCap2);
    ws.grad += g2 * 0.82;
    ws.microGrad += g2 * 1.35;
    ws.height += n2.x * 0.015 * nyqCap2;
  }
  ws.filteredVar += (1.0 - nyqCap2) * 0.040;

  float fpAniso3 = max(length(dPdx * vec2(7.5, 13.8)), length(dPdy * vec2(7.5, 13.8)) * 0.72);
  float nyqCap3 = exp(-pow(max(1e-5, fpAniso3 * 0.28), 1.45)) * (1.0 - smoothstep(10.0, 72.0, dist));
  if (nyqCap3 > 0.015) {
    vec2 s3 = vec2(7.5, 13.8);
    vec3 n3 = uGnoiseGrad(xz * s3 + vec2(uTime * 0.88, -uTime * 2.15));
    ws.grad += n3.yz * s3 * (0.016 * gustMod * nyqCap3);
    ws.microGrad += n3.yz * s3 * (0.034 * gustMod * nyqCap3);
  }
  ws.filteredVar += (1.0 - nyqCap3) * 0.025;

  if (simUv.x > 0.015 && simUv.x < 0.985 && simUv.y > 0.015 && simUv.y < 0.985) {
    float eps = 1.0 / 512.0;
    float sL = sampleSimH(simUv - vec2(eps, 0.0));
    float sR = sampleSimH(simUv + vec2(eps, 0.0));
    float sD = sampleSimH(simUv - vec2(0.0, eps));
    float sU = sampleSimH(simUv + vec2(0.0, eps));
    vec2 simGrad = vec2(sL - sR, sD - sU) * 3.2;
    ws.grad += simGrad;
    ws.microGrad += simGrad * 0.50;
  }

  float gl = length(ws.grad);
  if (gl > 0.92) ws.grad *= (0.92 / gl);
  ws.crestMask = clamp(crestSum * 0.62, 0.0, 1.0);
  return ws;
}

// Henyey-Greenstein forward scattering phase function for backlit wave crest SSS
float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(0.05, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
}

// First-principles sky + wave environment radiance along reflected ray R
vec3 evalPhysicalEnv(
  vec3 R,
  vec3 horizBase,
  vec3 zenithBase,
  vec3 gargDir,
  float gargVis,
  float eclipseRim,
  float localWallElev,
  vec3 waveBaseReflCol
) {
  float elev = clamp(R.y, 0.0, 1.0);
  vec3 sky = mix(horizBase * 0.96, zenithBase, pow(max(1e-5, elev), 0.44));

  vec3 gDir = normalize(gargDir);
  float cosG = clamp(dot(R, gDir), 1e-5, 1.0);
  vec3 rHoriz = normalize(vec3(R.x, 0.0, R.z) + vec3(0.0, 0.0, 1e-5));
  vec3 gHoriz = normalize(vec3(gDir.x, 0.0, gDir.z));
  float cosAz = clamp(dot(rHoriz, gHoriz), 1e-5, 1.0);
  float wideGlow = pow(cosG, 4.2) * 0.50 + pow(cosG, 16.0) * 0.60 + pow(cosAz, 6.0) * exp(-abs(R.y - 0.14) * 4.0) * 0.42;
  // Keep warm champagne horizon glow reflected on water even when disk is occluded behind the wave
  float warmVis = mix(0.32, 1.0, gargVis);
  sky += vec3(1.00, 0.84, 0.60) * wideGlow * warmVis * smoothstep(-0.04, 0.12, R.y);

  // Physical wave-silhouette occlusion: reflected rays heading toward the wave (-Z) below crest elevation
  // intersect the deep Prussian-sapphire water wall instead of open horizon sky!
  float towardWave = smoothstep(0.32, -0.18, R.z);
  float wallHit = towardWave * (1.0 - smoothstep(localWallElev * 0.84, localWallElev * 1.12 + 0.03, R.y));
  vec3 reflWall = waveBaseReflCol;
  float crestBandRefl = exp(-pow((R.y - localWallElev) / max(0.04, localWallElev * 0.24), 2.0)) * towardWave;
  reflWall += vec3(0.22, 0.16, 0.09) * crestBandRefl * pow(cosAz, 3.2) * max(eclipseRim, 0.35);
  return mix(sky, reflWall, wallHit);
}

void main() {
  // Pass A (planar reflection): discard flat ocean strictly BEFORE the weld row so 100% of the wave & skirt seal watertightly!
  if (uClipWater > 0.5 && vGrid.y < ${(SPLIT_WAVE_TOE - 0.0005).toFixed(4)}) discard;
  // Never draw the hidden back-slope flap behind the crest peak in any pass
  if (vWaveS > ${(WAVE_CREST_S - 0.002).toFixed(3)}) discard;

  vec3 toCam = cameraPosition - vWorldPos;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 0.001);
  // In Pass A (mirrored underwater reflection camera), flip V.y upward for shading/Fresnel so the low wave apron
  // is shaded from above-water perspective rather than triggering inverted grazing Fresnel F=0.985 from underneath!
  vec3 Vshade = uClipWater > 0.5 ? normalize(vec3(V.x, abs(V.y) + 0.025, V.z)) : V;
  vec2 ndc = (vClipPos.xy / vClipPos.w) * 0.5 + 0.5;

  float farFade = vWaveS > 0.001 ? (1.0 - smoothstep(4800.0, 15500.0, dist)) : 1.0;
  float endEdgeFade = vWaveS > 0.001 ? (1.0 - smoothstep(0.72, 0.985, abs(vGrid.x))) : 1.0;
  float finalAlpha = farFade * endEdgeFade;
  if (finalAlpha < 0.006) discard;

  vec3 geomN = normalize(vNormal);
  vec3 L_G = normalize(uGargantuaDir);
  float localWaveZ = evalLocalWaveZFrag(vWorldPos.x);

  // =========================================================================
  // 1. TWO PHYSICAL LIGHT SOURCES AT THIS WORLD POINT P = vWorldPos
  // =========================================================================
  // Source A: Gargantua direct visibility V_wave(P) ∈ [0, 1] (per-pixel ray vs undulating crest!)
  float waveEntry = smoothstep(0.0, 0.06, vWaveS);
  float pixelWaveEclipse = mix(evalWaveCastShadow(vWorldPos), 1.0, waveEntry);
  float gargVisPixel = clamp(1.0 - pixelWaveEclipse, 0.0, 1.0);
  float gargVisGlobal = clamp(1.0 - uEclipse, 0.0, 1.0);
  float rawShadowMap = getShadowMask();
  // Local object shadows only exist when Gargantua is actually visible at P!
  float directGargVis = gargVisPixel * rawShadowMap;
  float localObjShadow = mix(rawShadowMap, 1.0, pixelWaveEclipse);

  // Source B: Overcast Sky Dome irradiance with exact cosine-weighted sky AO = 1 - 0.5*sin^2(beta)
  float localWallElev = 0.0;
  float skyAOPixel = evalWaveSkyAO(vWorldPos, localWaveZ, localWallElev);
  // On the rising wave face itself, hemisphere visibility is governed smoothly by (0.5 + 0.5 * N.y),
  // so blend skyAOPixel smoothly toward 1.0 as surface curves upward to avoid double-counting sky occlusion!
  float steep = clamp(1.0 - geomN.y, 0.0, 1.0);
  float effectiveSkyAO = mix(skyAOPixel, 1.0, smoothstep(0.08, 0.45, steep));

  // Global luminous high-altitude sky dome brightness (exact match to SkyGargantua.ts -> >=0.82 even during eclipse!)
  float skyAmbient = clamp((1.0 - uWaveShadow * 0.12) * (1.0 - uEclipse * 0.06), 0.82, 1.0);
  vec3 coolTint = vec3(1.0 - uEclipse * 0.055, 1.0, 1.0 + uEclipse * 0.075);
  vec3 horizBase = uHorizonColor * skyAmbient * coolTint;
  vec3 zenithBase = uZenithColor * skyAmbient * coolTint;
  vec3 skyIrradCol = mix(vec3(0.76, 0.89, 1.02), vec3(0.88, 0.94, 0.99), gargVisGlobal) * skyAmbient * coolTint;
  vec3 gargLightCol = mix(vec3(1.00, 0.84, 0.60), vec3(1.00, 0.76, 0.46), uEclipseRim * 0.72);

  // =========================================================================
  // 2. SINGLE CONTINUOUS WATER SURFACE NORMAL N (ZERO SEA/WAVE BOUNDARY!)
  // =========================================================================
  // Tangent frame aligned with wave front (+X) and upslope (B)
  vec3 T = vec3(1.0, 0.0, 0.0);
  vec3 rawB = cross(geomN, T);
  vec3 B = length(rawB) > 1e-4 ? normalize(rawB) : vec3(0.0, 1.0, 0.0);
  T = normalize(cross(B, geomN));

  // Smooth slope-driven weights: strictly continuous across vWaveS = 0 (where geomN.y == 1.0, steep == 0.0)
  float oceanW = smoothstep(0.72, 0.02, steep);
  float waveW  = smoothstep(0.015, 0.36, steep);

  vec2 oceanGrad = vec2(0.0);
  vec2 oceanMicroGrad = vec2(0.0);
  float oceanH = 0.0;
  float subRough = 0.0;
  float oceanCrestMask = 0.0;
  if (oceanW > 0.004) {
    vec2 dPdx = clamp(vec2(dFdx(vWorldPos.x), max(abs(dFdx(vWorldPos.z)), abs(dFdx(vWorldPos.y)) * 0.85)), vec2(-18.0), vec2(18.0));
    vec2 dPdy = clamp(vec2(dFdy(vWorldPos.x), max(abs(dFdy(vWorldPos.z)), abs(dFdy(vWorldPos.y)) * 0.85)), vec2(-18.0), vec2(18.0));
    WaveSample ws = evalMillerOcean(vWorldPos.xz, vSimUv, dist, dPdx, dPdy);
    oceanGrad = ws.grad * oceanW;
    oceanMicroGrad = ws.microGrad * oceanW;
    oceanH = ws.height * oceanW;
    subRough = clamp(sqrt(ws.filteredVar) * 0.36, 0.0, 0.32) * oceanW;
    oceanCrestMask = ws.crestMask * oceanW;
  }

  // Macro churning water folds & chutes on the rising wave (smoothly fades in with waveW)
  float macroFold = 0.5;
  float wallChop1 = 0.5;
  float wallChop2 = 0.5;
  float primaryChute = 0.5;
  float fineVeins = 0.0;
  float microChop = 0.0;
  float warpA = 0.0;
  vec2 waveSlope = vec2(0.0);
  if (waveW > 0.004) {
    float archLean = pow(max(1e-5, vFaceFrac), 1.25) * 4.2 + sin(vArcAngle * 5.2 + 0.6) * 1.2;
    float flowU = vArcAngle * 40.0 - archLean;
    float flowV = vFaceFrac * 4.2 - uTime * (0.045 + uProgress * 0.090);

    warpA = uFbm3(vec2(flowU * 0.24, flowV * 0.45 + 1.3)) - 0.5;
    float warpB = uFbm3(vec2(vArcAngle * 42.0 + 3.7, vFaceFrac * 6.5 - uTime * 0.05)) - 0.5;
    vec2 warpedFlow = vec2(flowU + warpA * 2.2 + warpB * 0.62, flowV + warpA * 0.48 + warpB * 0.22);

    macroFold = uFbm3(vec2(warpedFlow.x * 0.24, warpedFlow.y * 0.72));
    vec2 chopCoord = vec2(vArcAngle * 74.0 + warpA * 4.6, vFaceFrac * 22.0 - uTime * (0.14 + uProgress * 0.20));
    wallChop1 = uFbm4(chopCoord);
    wallChop2 = uRidged3(chopCoord * vec2(1.55, 1.55) + vec2(warpB * 2.2, -uTime * 0.08));
    primaryChute = uRidged3(vec2(warpedFlow.x * 1.18, warpedFlow.y * 0.50));
    fineVeins    = uRidged3(vec2(warpedFlow.x * 3.10 + warpB * 1.1, warpedFlow.y * 0.78 - uTime * 0.03));

    float nearFade = 1.0 - smoothstep(650.0, 2600.0, dist);
    microChop = uRidged3(vec2(vArcAngle * 195.0 + warpB * 4.2, vFaceFrac * 56.0 - uTime * 0.24));

    float mU = (uFbm3(vec2((warpedFlow.x + 0.048) * 0.24, warpedFlow.y * 0.72)) - macroFold) * 4.8;
    float mV = (uFbm3(vec2(warpedFlow.x * 0.24, (warpedFlow.y + 0.036) * 0.72)) - macroFold) * 3.5;
    float chU = (uFbm4(chopCoord + vec2(0.065, 0.0)) - wallChop1) * 5.8;
    float chV = (uFbm4(chopCoord + vec2(0.0, 0.065)) - wallChop1) * 5.4;
    float crU = (uRidged3(chopCoord * vec2(1.55, 1.55) + vec2(warpB * 2.2 + 0.05, -uTime * 0.08)) - wallChop2) * 3.0;
    float crV = (uRidged3(chopCoord * vec2(1.55, 1.55) + vec2(warpB * 2.2, -uTime * 0.08 + 0.05)) - wallChop2) * 2.8;

    float detailGain = mix(0.66, 1.02, nearFade);
    waveSlope = vec2((mU + (chU + crU) * detailGain) * 0.42, (mV + (chV + crV) * detailGain) * 0.36) * waveW;
  }

  vec3 N = normalize(geomN + vec3(-oceanGrad.x, 0.0, -oceanGrad.y) + T * waveSlope.x + B * waveSlope.y);
  vec3 Nmicro = normalize(N + vec3(-oceanMicroGrad.x * 0.85, 0.0, -oceanMicroGrad.y * 0.85));
  float NdotV = clamp(dot(N, Vshade), 0.001, 0.9999);
  float distToWave = max(0.0, vWorldPos.z - localWaveZ);

  // =========================================================================
  // 3. SINGLE PHYSICAL WATER BODY RADIANCE L_body (BEER-LAMBERT + SKY + SSS)
  // =========================================================================
  // Unified deep Nordic Prussian-sapphire albedo (100% identical at sea-to-wave weld -> ZERO base albedo jump!)
  vec3 oceanAlbedo     = vec3(0.020, 0.066, 0.106);
  vec3 waveBaseAlbedo  = vec3(0.020, 0.066, 0.106);
  vec3 waveMidAlbedo   = vec3(0.026, 0.095, 0.134);
  vec3 waveUpperAlbedo = vec3(0.044, 0.146, 0.168);
  vec3 waveAlbedo = mix(waveBaseAlbedo, waveMidAlbedo, smoothstep(0.14, 0.60, vFaceFrac));
  waveAlbedo = mix(waveAlbedo, waveUpperAlbedo, smoothstep(0.54, 0.92, vFaceFrac) * (0.42 + 0.58 * macroFold));
  vec3 waterAlbedo = mix(oceanAlbedo, waveAlbedo, waveW);

  // Rich sculptural relief in churning liquid folds & ripple troughs (fades smoothly from flat sea into wave!)
  float rippleAO = clamp(1.0 + oceanH * 3.6, 0.70, 1.18);
  float foldRelief = mix(1.0, mix(0.56, 1.48, macroFold * 0.36 + wallChop1 * 0.32 + wallChop2 * 0.20 + primaryChute * 0.12), waveW * smoothstep(0.04, 0.24, vFaceFrac));
  float hemiVis = clamp(0.46 + 0.54 * max(N.y, -0.25), 0.38, 1.0);
  float curlDeep = smoothstep(0.32, 1.0, uCurl);
  float concaveAO = 1.0 - smoothstep(0.16, 0.52, vFaceFrac) * (1.0 - smoothstep(0.74, 0.96, vFaceFrac)) * (0.12 + curlDeep * 0.14) * waveW;
  float softSkyAO = mix(0.82, 1.0, (effectiveSkyAO - 0.5) * 2.0);

  // Irradiance into water volume from our light sources + directional open-sky canopy facing the wave (+Z)
  float NdotL = max(dot(N, L_G), 0.0);
  vec3 L_openSky = normalize(vec3(-L_G.x * 0.25, 0.72, 0.65));
  float openSkyFace = max(dot(N, L_openSky), 0.0) * waveW;
  vec3 volIrrad = skyIrradCol * softSkyAO * hemiVis * concaveAO
                + skyIrradCol * vec3(0.82, 0.92, 1.04) * openSkyFace * (0.18 + 0.16 * uEclipse)
                + gargLightCol * directGargVis * NdotL * 0.58;
  vec3 L_body = waterAlbedo * volIrrad * rippleAO * foldRelief;

  // Backlit Beer-Lambert + Henyey-Greenstein Subsurface Scattering through thin upper crest & chop crests:
  vec3 viewHoriz = normalize(vec3(-V.x, 0.0, -V.z) + vec3(0.0, 0.0, 1e-5));
  vec3 gargHoriz = normalize(vec3(L_G.x, 0.0, L_G.z));
  float gargAlign = pow(clamp(dot(viewHoriz, gargHoriz), 1e-5, 1.0), 2.2);
  float gargCoronaAlign = pow(clamp(dot(viewHoriz, gargHoriz), 1e-5, 1.0), 14.0);

  // Small ocean chop crest SSS (close to camera)
  float chopSSS = pow(clamp(dot(V, -L_G + N * 0.45), 1e-5, 1.0), 3.0) * oceanCrestMask * (1.0 - smoothstep(8.0, 85.0, dist));
  L_body += vec3(0.018, 0.048, 0.058) * chopSSS * mix(0.30, 1.0, directGargVis);

  // Giant wave thin-crest backlit SSS: strictly concentrated in the thin upper 35% so the massive body stays deep sapphire!
  if (waveW > 0.01) {
    float thinness = smoothstep(0.56, 0.94, vFaceFrac) * (1.0 - smoothstep(0.955, 1.0, vFaceFrac));
    float eclipseBacklit = max(uEclipseRim, uEclipse * 0.65);
    // Deep jewel emerald-jade spectral transmission (rich & luminous, never pale pastel!)
    vec3 jadeTrans = mix(vec3(0.022, 0.138, 0.155), vec3(0.095, 0.235, 0.205), gargAlign * (0.45 + 0.55 * eclipseBacklit));
    float forwardPhase = hgPhase(dot(-V, L_G), 0.52);
    float sssGarg = (0.36 * gargVisGlobal + 0.42 * uEclipse + 1.08 * uEclipseRim) * (0.46 + 0.85 * gargAlign) * clamp(forwardPhase * 1.35, 0.40, 1.75);
    float sssSky  = 0.18 * skyAmbient;
    L_body += jadeTrans * thinness * (0.36 + wallChop1 * 0.34 + primaryChute * 0.30) * (sssGarg + sssSky) * waveW;

    // Luminous warm golden-champagne backlit diffraction rim crowning the breaking lip!
    float lipRim = smoothstep(0.84, 0.985, vFaceFrac) * (1.0 - smoothstep(0.988, 1.0, vFaceFrac));
    float rimIntensity = max(uEclipseRim * 1.30, uEclipse * 0.58);
    L_body += gargLightCol * lipRim * (0.36 * gargAlign + 1.00 * gargCoronaAlign) * rimIntensity * waveW;
  }

  // Shallow-water real-time seabed refraction STRICTLY near the camera (< 85m) so horizon depth precision
  // NEVER collapses to thickness=0 and leaks bright sky along the distant wave base!
  float rawThickness = 0.0;
  float thickness = 0.0;
  float contactMask = 1.0;
  if (vWaveS < 0.02 && uClipWater < 0.5 && dist < 85.0) {
    float rawBgDepth = texture2D(uRefractionDepthTex, clamp(ndc, 0.002, 0.998)).r;
    if (rawBgDepth < 0.9995) {
      float bgLin = linearizeDepth(rawBgDepth);
      float waterLin = linearizeDepth(gl_FragCoord.z);
      rawThickness = max(0.0, bgLin - waterLin);
      contactMask = smoothstep(0.015, 0.22, rawThickness);
      vec2 refrOffset = N.xz * clamp(rawThickness * 0.058, 0.0, 0.022) * contactMask / max(1.0, dist * 0.05);
      vec2 refrUv = clamp(ndc + refrOffset, 0.002, 0.998);
      float refrBgDepth = texture2D(uRefractionDepthTex, refrUv).r;
      float refrBgLin = linearizeDepth(refrBgDepth);
      if (refrBgDepth >= 0.9995 || refrBgLin < waterLin + 0.005) {
        refrUv = clamp(ndc, 0.002, 0.998);
        refrBgLin = bgLin;
      }
      thickness = max(0.0, refrBgLin - waterLin);
      vec3 refrCol = texture2D(uRefractionTex, refrUv).rgb;

      float cFade = (1.0 - smoothstep(8.0, 38.0, dist)) * smoothstep(0.02, 0.20, thickness) * (1.0 - smoothstep(0.95, 2.6, thickness));
      float caustA = uGnoise(vWorldPos.xz * 2.15 + N.xz * 1.15 + vec2(uTime * 0.34, -uTime * 0.24));
      float caustB = uGnoise(vWorldPos.xz * 3.85 - N.xz * 0.90 - vec2(uTime * 0.28, uTime * 0.36));
      float caustics = pow(clamp(1.0 - abs(caustA + caustB) * 1.10, 1e-5, 1.0), 5.4);
      refrCol += vec3(0.032, 0.042, 0.048) * caustics * cFade * directGargVis;

      float refrDistFade = 1.0 - smoothstep(26.0, 80.0, dist);
      vec3 transmittance = exp(-thickness * vec3(2.15, 1.60, 1.38));
      L_body = mix(L_body, refrCol * rippleAO, transmittance * refrDistFade * (1.0 - waveW));
    }
  }

  // =========================================================================
  // 4. SINGLE PHYSICAL REFLECTION L_refl + SCHLICK FRESNEL (H2O F0 = 0.020)
  // =========================================================================
  vec3 R = reflect(-Vshade, N);
  if (R.y < 0.012) {
    R.y = abs(R.y) * 0.35 + 0.018;
    R = normalize(R);
  }
  // Exact UN-FOGGED lower wave-wall radiance matching L_body at the wave base (Section 7 applies single-scattering
  // aerial perspective ONCE -> mathematically eliminates double-fog bright bands at EVERY distance!)
  vec3 waveWallBaseRefl = waveBaseAlbedo * skyIrradCol * softSkyAO * 0.86;
  vec3 envRefl = evalPhysicalEnv(R, horizBase, zenithBase, L_G, gargVisPixel, uEclipseRim, localWallElev, waveWallBaseRefl);

  vec3 L_refl = envRefl;
  float planarWeightUsed = 0.0;
  // Use planar reflection ONLY on the flat ocean plane (smoothly handing off to envRefl right across the toe
  // so rising wave pixels NEVER sample mis-projected y=0 coordinates from uReflectionTex!)
  float horizPlanarW = smoothstep(0.56, 0.95, geomN.y) * (1.0 - smoothstep(0.0, 0.035, vWaveS));
  if (uClipWater < 0.5 && uHasReflTex > 0.5 && horizPlanarW > 0.005) {
    vec2 baseReflUv = vReflProj.xy / max(vReflProj.w, 0.0001);
    float nearContactAtten = mix(mix(0.22, 1.0, contactMask), 1.0, smoothstep(12.0, 32.0, dist));
    float distChop = mix(1.0, 0.88, smoothstep(25.0, 260.0, dist));
    // Smoothly tighten vertical reflection offset & blur as the sea meets the wave base (zero sky/crest bleed across waterline!)
    float toeReflAtten = smoothstep(0.0, 260.0, distToWave);
    vec2 reflOffset = vec2(
      -oceanGrad.x * 0.040 * mix(0.25, 1.0, toeReflAtten),
      -oceanGrad.y * 0.105 * mix(0.06, 1.0, toeReflAtten)
    ) * nearContactAtten * distChop * horizPlanarW;
    vec2 reflCenter = clamp(baseReflUv + reflOffset, 0.003, 0.997);
    float blurY = (0.004 + subRough * 0.028 + smoothstep(28.0, 220.0, dist) * 0.014) * nearContactAtten * mix(0.14, 1.0, toeReflAtten);
    vec3 rC = texture2D(uReflectionTex, reflCenter).rgb;
    vec3 rU = texture2D(uReflectionTex, clamp(reflCenter + vec2(0.0, blurY), 0.003, 0.997)).rgb;
    vec3 rD = texture2D(uReflectionTex, clamp(reflCenter - vec2(0.0, blurY), 0.003, 0.997)).rgb;
    vec3 planarRefl = rC * 0.44 + (rU + rD) * 0.28;

    // On horizontal water, trust the real-time planar reflection (which already contains exact fogged wave wall,
    // sky, Ranger & debris!) and only blend a touch of analytic envRefl on steep close-up sky-facing facets.
    float planarLum = dot(planarRefl, vec3(0.2126, 0.7152, 0.0722));
    float envLum = dot(envRefl, vec3(0.2126, 0.7152, 0.0722));
    float inBhVoidCone = pow(clamp(dot(R, L_G), 1e-5, 1.0), 18.0) * gargVisPixel;
    float darkObjectMask = (1.0 - smoothstep(6.0, 68.0, dist)) * smoothstep(envLum * 0.78, envLum * 0.16, planarLum) * (1.0 - inBhVoidCone * 0.85);
    float envBlend = clamp(smoothstep(0.10, 0.42, R.y) * 0.28 * (1.0 - smoothstep(40.0, 260.0, dist)) + inBhVoidCone * 0.42, 0.0, 0.45);
    envBlend *= (1.0 - darkObjectMask * 0.90);
    envBlend *= toeReflAtten;
    vec3 horizRefl = mix(planarRefl, envRefl, envBlend);
    L_refl = mix(envRefl, horizRefl, horizPlanarW);
    planarWeightUsed = (1.0 - envBlend) * horizPlanarW;
  }
  // Zero-mean wavelet modulation (converges strictly to 1.0 in the distance -> ZERO darkening of distant sea!)
  L_refl *= clamp(1.0 + oceanH * 2.6, 0.74, 1.18);

  // Single physical Schlick Fresnel for H2O (F0 = 0.020); preserve full grazing reflection at horizon!
  float F = clamp(0.020 + 0.980 * pow(max(1e-5, 1.0 - NdotV), 5.0), 0.020, 0.985);
  F *= mix(1.0, 0.92, subRough * 1.4 * smoothstep(0.02, 0.25, NdotV));
  // In Pass A (reflection render), keep the sealed toe skirt strictly matched to the deep lower wave body (no bright grazing sky sheen!)
  if (uClipWater > 0.5) {
    F *= smoothstep(0.04, 0.20, vWaveS);
  }

  // Energy-conserving water surface radiance: (1 - F) * L_body + F * L_refl
  vec3 col = mix(L_body, L_refl, F);

  // =========================================================================
  // 5. SINGLE PHYSICAL DIRECT SPECULAR (GGX — GARGANTUA + OVERCAST ZENITH)
  // =========================================================================
  // True grazing wave-crest self-masking (smoothly goes to 0.0 at horizon, NO artificial 0.35 floor!)
  // + exact atmospheric transmittance T(dist) for direct specular (since Main Pass skips double-fogging planarRefl!)
  float grazingMask = smoothstep(0.010, 0.095, NdotV);
  float specAltThin = exp(-max(0.0, vWorldPos.y) / 720.0);
  float specTransmittance = exp(-pow(max(1e-5, dist * uFogDensity * 0.42 * mix(0.65, 1.0, specAltThin)), 1.32));

  float rBroad = clamp(0.22 + subRough * 0.58 + waveW * 0.08, 0.18, 0.52);
  float rMid   = clamp(0.075 + subRough * 0.36 + waveW * 0.06, 0.060, 0.30);
  float rSharp = clamp(0.022 + subRough * 0.20, 0.018, 0.14);

  // Direct Gargantua GGX glitter: crisp & sparkling on sunlit near/mid sea, smoothly tapering via grazing self-masking
  // + atmospheric extinction + wave shadow penumbra BEFORE reaching the distant wave base!
  vec3 Lcorridor = normalize(vec3(L_G.x, max(L_G.y * 0.94, 0.15), L_G.z));
  float farSpecTaper = 1.0 - smoothstep(110.0, 560.0, dist);
  float specGate = smoothstep(0.0, 0.08, dot(N, Lcorridor)) * directGargVis * grazingMask * specTransmittance;
  float specBroad = min(ggxSpec(N, V, Lcorridor, rBroad), 2.4) * 0.115 * (0.18 + 0.82 * farSpecTaper);
  float specMid   = min(ggxSpec(N, V, Lcorridor, rMid),   10.0) * 0.120 * (0.22 + 0.78 * farSpecTaper);
  float specMicro = min(ggxSpec(Nmicro, V, Lcorridor, rSharp), 32.0) * 0.105 * (1.0 - smoothstep(22.0, 210.0, dist)) * oceanW;
  col += (gargLightCol * (specBroad + specMid * 0.80) + vec3(1.00, 0.97, 0.90) * (specMid * 0.20 + specMicro))
       * (0.25 + 0.75 * F) * specGate;

  // Cerulean zenith sky specular sheen on horizontal wavelets (tapers smoothly right under the towering wave shadow!)
  vec3 Lzenith = normalize(vec3(L_G.x * 0.12, 0.94, 0.24));
  float eclipseSheenBoost = 1.0 + uEclipse * 0.42;
  float toeSpecFade = smoothstep(0.0, 280.0, distToWave);
  float zSpec = min(ggxSpec(N, Vshade, Lzenith, clamp(0.18 + subRough * 0.40, 0.16, 0.44)), 4.6) * 0.058 * oceanW * eclipseSheenBoost * toeSpecFade;
  float zMicro = min(ggxSpec(Nmicro, Vshade, Lzenith, clamp(0.042 + subRough * 0.22, 0.038, 0.22)), 18.0) * 0.030 * (1.0 - smoothstep(14.0, 150.0, dist)) * oceanW * eclipseSheenBoost * toeSpecFade;
  col += skyIrradCol * (zSpec + zMicro) * softSkyAO * (0.28 + 0.72 * F) * grazingMask * specTransmittance;

  // Open-sky canopy liquid specular glints on the towering wave wall folds (keeps the wave sculptural & glistening during eclipse!)
  if (waveW > 0.01) {
    vec3 LwallSky = normalize(vec3(-L_G.x * 0.20, 0.78, 0.58));
    float wSpec = min(ggxSpec(N, V, LwallSky, 0.24), 3.6) * (0.040 + wallChop2 * 0.055) * waveW;
    col += skyIrradCol * vec3(0.88, 0.96, 1.06) * wSpec * (0.35 + 0.65 * F) * specTransmittance;
  }

  // =========================================================================
  // 6. SINGLE PHYSICAL FOAM LAYER (LIT BY THE EXACT SAME TWO LIGHT SOURCES!)
  // =========================================================================
  float foamMask = 0.0;
  float crestBandMask = 0.0;

  if (vWaveS < 0.02) {
    float fNoise1 = uGnoise01(vWorldPos.xz * 2.6 + vec2(uTime * 0.12, -uTime * 0.22));
    float fNoise2 = uGnoise01(vWorldPos.xz * 8.4 - vec2(uTime * 0.25, uTime * 0.18));
    float fNoise3 = uGnoise01(vWorldPos.xz * 22.0 + vec2(uTime * 0.18, uTime * 0.31));
    float lacy = smoothstep(0.32, 0.82, fNoise1 * 0.42 + fNoise2 * 0.36 + fNoise3 * 0.26);
    float webLine = 1.0 - abs(fNoise2 * 2.0 - 1.0);
    float bubbles = smoothstep(0.40, 0.86, fNoise3);
    float cellular = clamp(pow(webLine, 2.1) * 0.72 + bubbles * 0.48, 0.0, 1.0);

    float contactFade = 1.0 - smoothstep(22.0, 56.0, dist);
    float contactEdge = (1.0 - smoothstep(0.0, 0.085, thickness)) * step(0.002, rawThickness) * contactFade;
    foamMask = max(foamMask, contactEdge * (lacy * 0.48 + cellular * 0.56) * 0.56);

    float simCrest = abs(sampleSimH(vSimUv));
    float simFoam = (vSimUv.x > 0.015 && vSimUv.x < 0.985 && vSimUv.y > 0.015 && vSimUv.y < 0.985)
      ? texture2D(uSimTex, vSimUv).b : 0.0;
    float wakeBreakup = smoothstep(0.16, 0.84, fNoise1 * 0.36 + cellular * 0.84);
    foamMask = max(foamMask, smoothstep(0.24, 0.68, simCrest) * lacy * 0.38);
    foamMask = max(foamMask, smoothstep(0.08, 0.74, simFoam) * wakeBreakup * 0.52);

    if (uDrawDown > 0.01) {
      float warp = uGnoise(vWorldPos.xz * 0.055 + vec2(0.0, uTime * 0.18));
      float st = uGnoise01(vec2(vWorldPos.x * 0.14 + warp * 1.4, vWorldPos.z * 0.04 + uTime * (0.45 + uDrawDown * 1.4)));
      foamMask = max(foamMask, smoothstep(0.68, 0.90, st) * uDrawDown * 0.30 * (1.0 - smoothstep(14.0, 240.0, dist)));
    }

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

    if (uSonarAlpha > 0.005) {
      float sDist = length(vWorldPos.xz - uSonarOrigin);
      float ringDelta = sDist - uSonarRadius;
      float leadEdge = exp(-pow(ringDelta / 1.35, 2.0));
      float echoRing = exp(-pow((ringDelta + 6.5) / 0.85, 2.0)) * 0.55;
      float trailGlow = smoothstep(-16.0, 0.0, ringDelta) * (1.0 - smoothstep(0.0, 2.0, ringDelta)) * 0.28;
      float rippleGrid = 0.78 + 0.22 * sin(sDist * 2.4 - uTime * 9.0);
      col += vec3(0.28, 0.88, 1.0) * (leadEdge * 1.35 + echoRing + trailGlow) * rippleGrid * uSonarAlpha;
    }

    if (uLaunchGlow > 0.01) {
      float lDist = length(vWorldPos.xz - uLaunchPos.xz);
      float glow = exp(-lDist * 0.075) * uLaunchGlow * 0.92;
      col += vec3(0.42, 0.72, 0.95) * glow * (0.55 + 0.85 * fNoise2);
      float ringR = 4.5 + (1.0 - uLaunchGlow) * 30.0;
      float ring = exp(-pow((lDist - ringR) / 2.2, 2.0)) * uLaunchGlow * 0.65;
      col = mix(col, vec3(0.86, 0.92, 0.96), ring * (0.45 + 0.55 * fNoise1));
    }
  }

  if (waveW > 0.01) {
    float lacyBreakup = smoothstep(0.36, 0.86, wallChop1 * 0.44 + wallChop2 * 0.32 + microChop * 0.30);
    float veinCore = pow(clamp(fineVeins * (0.50 + 0.50 * primaryChute), 1e-5, 1.0), 4.4);
    float veinEnv = smoothstep(0.24, 0.50, vFaceFrac) * (1.0 - smoothstep(0.86, 0.99, vFaceFrac));
    float sweepVeins = smoothstep(0.22, 0.76, veinCore) * lacyBreakup * veinEnv * (0.16 + 0.14 * wallChop2);

    float crestTurb = uFbm4(vec2(vArcAngle * 46.0 + warpA * 2.8, vFaceFrac * 12.0 - uTime * 0.08));
    crestBandMask = smoothstep(0.72 + (crestTurb - 0.5) * 0.16, 0.96, vFaceFrac);
    float crestFroth = crestBandMask * smoothstep(0.26, 0.78, crestTurb * 0.46 + wallChop2 * 0.34 + microChop * 0.28) * (0.54 + 0.22 * vRidgePeak + uProgress * 0.18);
    float spindrift = pow(clamp(wallChop2 * fineVeins, 1e-5, 1.0), 2.8) * smoothstep(0.46, 0.95, vFaceFrac) * lacyBreakup * (0.15 + uProgress * 0.26);

    foamMask = max(foamMask, clamp(sweepVeins + crestFroth + spindrift, 0.0, 0.86) * waveW);
  }

  if (foamMask > 0.004) {
    // Crisp luminous glacial sea-foam lit by sky canopy + Gargantua + backlit crest rim
    vec3 foamLit = vec3(0.93, 0.96, 0.99) * (
      skyIrradCol * softSkyAO * mix(0.68, 1.0, hemiVis) * mix(0.75, 1.0, localObjShadow)
      + gargLightCol * directGargVis * (0.25 + 0.75 * NdotL) * 0.45
    );
    // Warm champagne backlit glow on breaking crest foam during both partial and full eclipse
    foamLit += gargLightCol * 0.36 * gargAlign * crestBandMask * (0.28 * gargVisGlobal + max(1.10 * uEclipseRim, 0.42 * uEclipse));
    col = mix(col, foamLit, clamp(foamMask, 0.0, 0.86));
  }

  // =========================================================================
  // 7. SINGLE-SCATTERING ATMOSPHERIC AERIAL PERSPECTIVE (CLEAN, AIRY DEPTH!)
  // =========================================================================
  float altThin = exp(-max(0.0, vWorldPos.y) / 720.0);
  float effFogDens = uFogDensity * 0.34 * mix(0.65, 1.0, altThin);
  float distFog = 1.0 - exp(-pow(max(1e-5, dist * effFogDens), 1.32));
  if (uClipWater < 0.5) {
    distFog *= (1.0 - F * planarWeightUsed);
  }

  // Elevation-matched crisp azure-mist sky in-scattering (eliminates muddy gray wash!)
  float viewElev = clamp(-V.y, 0.0, 1.0);
  vec3 skyScatterBase = mix(horizBase * 0.90, zenithBase, pow(max(1e-5, viewElev), 0.46));
  float azimGlowFog = pow(clamp(dot(viewHoriz, gargHoriz), 1e-5, 1.0), 2.8);
  vec3 inscatterCol = skyScatterBase + vec3(0.17, 0.112, 0.056) * azimGlowFog * mix(0.42, 1.0, gargVisPixel);
  // Warm golden backlit Mie halo crowning the breaking crest along Gargantua's azimuth
  inscatterCol += vec3(0.24, 0.155, 0.075) * gargAlign * smoothstep(0.66, 0.98, vFaceFrac) * max(uEclipseRim, uEclipse * 0.50) * waveW;
  col = mix(col, inscatterCol, clamp(distFog, 0.0, 1.0));

  gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(10.0)), finalAlpha);
}
`;

const UNIFIED_WIRE_VERT = /* glsl */ `
precision highp float;

attribute vec2 aGrid;

uniform float uTime;
uniform float uDrawDown;
uniform float uHeight;
uniform float uCurl;
uniform float uDeformAmount;
uniform float uIrregularity;
uniform float uWaveZ;
uniform float uClipWater;
uniform float uSurgeZ;
uniform float uSurgeStrength;
uniform vec2 uSimCenter;
uniform float uSimSpan;
uniform float uSimPacked;
uniform sampler2D uSimTex;

varying float vWaveS;

${RIDGE_MOD_GLSL}
${UNIFIED_EVAL_VERT_GLSL}

void main() {
  vec4 res = evalUnifiedPos(aGrid);
  vWaveS = res.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(res.xyz, 1.0);
}
`;

const UNIFIED_WIRE_FRAG = /* glsl */ `
precision highp float;
varying float vWaveS;
void main() {
  // Subtle single-mesh color transition from steel-blue ocean to cyan-green mega-wave
  vec3 oceanWire = vec3(0.36, 0.68, 0.98);
  vec3 waveWire = vec3(0.32, 0.90, 0.78);
  gl_FragColor = vec4(mix(oceanWire, waveWire, smoothstep(0.0, 0.08, vWaveS)), 1.0);
}
`;

const MIST_VERT = /* glsl */ `
attribute vec4 aInstance;
uniform float uTime;
uniform float uHeight;
uniform float uCurl;
uniform float uDeformAmount;
uniform float uIrregularity;
uniform float uWaveZ;
uniform float uProgress;
varying vec2 vUv;
varying float vAlpha;
varying float vIsCrest;
varying float vSeed;
varying float vArcAngle;

${RIDGE_MOD_GLSL}

void main() {
  vUv = uv;
  float arcNorm = aInstance.x;
  float isCrest = aInstance.y;
  float phase = aInstance.z;
  float spread = aInstance.w;

  vIsCrest = isCrest;
  vSeed = phase;

  float xPos = arcNorm * 10500.0;
  float theta = xPos / 2800.0;
  vArcAngle = theta;
  float cycle = fract(phase + uTime * (isCrest > 0.5 ? 0.045 : 0.065));
  float fadeLife = sin(cycle * 3.14159);
  float ridge = ridgeHeightMod(theta * 2.0, uTime, uIrregularity, uDeformAmount);

  vec3 center;
  float scale;
  if (isCrest > 0.5) {
    float zCrest = uWaveZ - (uHeight * (1.27 - uCurl * 0.35) + cycle * 110.0);
    float peakBoost = smoothstep(0.96, 1.10, ridge);
    center = vec3(xPos, uHeight * ridge * (0.94 + spread * 0.08) + cycle * 34.0, zCrest);
    scale = 110.0 + spread * 155.0 + cycle * 50.0;
    vAlpha = fadeLife * (0.042 + peakBoost * 0.070 + uProgress * 0.058);
  } else {
    float zBase = uWaveZ - (-25.0 + spread * 75.0 - cycle * 20.0);
    center = vec3(xPos, 6.0 + spread * 22.0 + cycle * 10.0, zBase);
    scale = 75.0 + spread * 100.0 + cycle * 24.0;
    vAlpha = fadeLife * 0.010 * (1.0 - smoothstep(0.15, 0.60, uProgress));
  }

  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float stretchX = isCrest > 0.5 ? 2.4 : 4.8;
  vec3 wp = center + (right * position.x * stretchX + up * position.y) * scale;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const MIST_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uHorizonColor;
uniform vec3 uZenithColor;
uniform vec3 uGargantuaDir;
uniform float uWaveShadow;
uniform float uEclipse;
uniform float uEclipseRim;
varying vec2 vUv;
varying float vAlpha;
varying float vIsCrest;
varying float vSeed;
varying float vArcAngle;

${UNIFIED_NOISE_GLSL}

void main() {
  vec2 c = vUv - 0.5;
  float d = length(c);
  if (d >= 0.485) discard;
  float radial = pow(max(1e-5, 1.0 - smoothstep(0.02, 0.49, d)), 2.6);
  float cloud = uFbm3(vUv * vec2(3.6, 2.8) + vec2(vSeed * 7.3, vSeed * 4.1));
  float alpha = radial * smoothstep(0.26, 0.82, cloud) * vAlpha;

  float gargTheta = atan(uGargantuaDir.x, -uGargantuaDir.z);
  float gargDelta = (vArcAngle - gargTheta) / 0.28;
  float gargMatch = exp(-(gargDelta * gargDelta));
  float mistShade = clamp(uWaveShadow * 0.55 + uEclipse * 0.45, 0.0, 1.0);

  vec3 baseMist = mix(uHorizonColor * 0.92, uHorizonColor * vec3(0.76, 0.87, 0.98), mistShade * 0.48);
  vec3 crestMist = mix(uHorizonColor * 1.00, uHorizonColor * vec3(0.84, 0.92, 1.00), mistShade * 0.42);
  vec3 col = mix(baseMist, crestMist, vIsCrest * 0.65 + smoothstep(0.20, 0.85, vUv.y) * 0.35);
  col += vec3(0.56, 0.36, 0.16) * gargMatch * vIsCrest * max(uEclipseRim, uEclipse * 0.48);
  gl_FragColor = vec4(col, alpha);
}
`;

function ridgeHeightModJs(ang: number, t: number, irregularity: number, deformAmount: number): number {
  const p1 = ang * 1.80 + 0.75;
  const p2 = ang * 3.85 - 1.35;
  const p3 = ang * 8.00 + 2.10;
  const p4 = ang * 16.2 - 0.85;
  const p5 = ang * 31.5 + 1.45;
  const baseDev =
    0.092 * Math.sin(p1) +
    0.058 * Math.cos(p2) +
    0.034 * Math.sin(p3) +
    0.020 * Math.cos(p4) +
    0.012 * Math.sin(p5);
  const nowDev =
    0.092 * Math.sin(p1 + t * 0.075) +
    0.058 * Math.cos(p2 - t * 0.125) +
    0.034 * Math.sin(p3 + t * 0.195) +
    0.020 * Math.cos(p4 - t * 0.280) +
    0.012 * Math.sin(p5 + t * 0.390);
  const r = 0.97 + baseDev * irregularity + (nowDev - baseDev) * deformAmount;
  const span = 0.25 * Math.max(1.0, Math.max(irregularity, deformAmount));
  return clamp(r, Math.max(0.35, 0.97 - span), Math.min(1.85, 0.97 + span));
}

const GARG_ELEV_RAD = Math.asin(GARGANTUA_DIR.y);
const GARG_HORIZ_LEN = Math.hypot(GARGANTUA_DIR.x, GARGANTUA_DIR.z);
const GARG_UX = GARGANTUA_DIR.x / GARG_HORIZ_LEN;
const GARG_UZ = GARGANTUA_DIR.z / GARG_HORIZ_LEN;

export class UnifiedOceanWave {
  public readonly group = new THREE.Group();
  public readonly seabed: THREE.Mesh;
  public readonly mesh: THREE.Mesh;
  public readonly wireMaterial: THREE.ShaderMaterial;
  public readonly mistMesh: THREE.InstancedMesh;
  public readonly uniforms: Record<string, THREE.IUniform>;

  public waveZ = WAVE_START_Z;
  public baseHeight = DEFAULT_WAVE_HEIGHT;
  public currentHeight = DEFAULT_WAVE_HEIGHT;
  public deformAmount = DEFAULT_WAVE_DEFORM;
  public irregularity = DEFAULT_WAVE_IRREGULARITY;
  public shadowFactor = 0;
  public eclipseFactor = 0;
  public eclipseRim = 0;
  private currentCurl = 0.28;

  constructor(textures: TextureLibrary, waterSim: WaterSimulation) {
    // 1. Dark wet basalt seabed at y = SEABED_Y
    const bedGeo = new THREE.PlaneGeometry(4200, 4200, 1, 1);
    bedGeo.rotateX(-Math.PI / 2);
    const bedMat = new THREE.MeshStandardMaterial({
      color: 0x3c5262,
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

    // 2. Single continuous unified ocean + mega-wave sheet (1 mesh, 1 ShaderMaterial, ZERO seam!)
    const geo = this.buildUnifiedGrid(320, 216);

    this.uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.lights,
      {
        uTime: { value: 0 },
        uDrawDown: { value: 0 },
        uHeight: { value: this.currentHeight },
        uCurl: { value: 0.28 },
        uDeformAmount: { value: this.deformAmount },
        uIrregularity: { value: this.irregularity },
        uWaveZ: { value: this.waveZ },
        uWaveShadow: { value: 0 },
        uEclipse: { value: 0 },
        uEclipseRim: { value: 0 },
        uProgress: { value: 0 },
        uFogDensity: { value: SHARED_FOG_DENSITY },
        uClipWater: { value: 0 },
        uHasReflTex: { value: 0 },
        uCameraNear: { value: 0.04 },
        uCameraFar: { value: 32000 },
        uSimCenter: { value: new THREE.Vector2(0, 0) },
        uSimSpan: { value: waterSim.worldSpan },
        uSimPacked: { value: waterSim.isPacked ? 1 : 0 },
        uSimTex: { value: null },
        uReflMatrix: { value: new THREE.Matrix4() },
        uReflectionTex: { value: null },
        uRefractionTex: { value: null },
        uRefractionDepthTex: { value: null },
        uHorizonColor: { value: SKY_HORIZON_COLOR.clone() },
        uZenithColor: { value: SKY_ZENITH_COLOR.clone() },
        uGargantuaDir: { value: GARGANTUA_DIR.clone() },
        uLaunchGlow: { value: 0 },
        uLaunchPos: { value: new THREE.Vector3(0, 0, 0) },
        uSonarOrigin: { value: new THREE.Vector2(0, 0) },
        uSonarRadius: { value: 0 },
        uSonarAlpha: { value: 0 },
        uSurgeZ: { value: -9999 },
        uSurgeStrength: { value: 0 },
      },
    ]);
    this.uniforms.uSimTex.value = waterSim.getTexture();

    const mat = new THREE.ShaderMaterial({
      vertexShader: UNIFIED_VERT,
      fragmentShader: UNIFIED_FRAG,
      uniforms: this.uniforms,
      lights: true,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: true,
      fog: false,
    });
    this.wireMaterial = new THREE.ShaderMaterial({
      vertexShader: UNIFIED_WIRE_VERT,
      fragmentShader: UNIFIED_WIRE_FRAG,
      uniforms: this.uniforms,
      lights: false,
      side: THREE.DoubleSide,
      wireframe: true,
      transparent: false,
      depthWrite: true,
      fog: false,
    });

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.group.add(this.mesh);

    // 3. Crest spindrift mist plumes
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

  private buildUnifiedGrid(segX: number, segY: number): THREE.BufferGeometry {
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
        positions[p++] = u * 4000;
        positions[p++] = 0;
        positions[p++] = (v - 0.5) * 4000;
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
    this.uniforms.uHasReflTex.value = 1;
  }

  public setBaseHeight(heightMeters: number): void {
    this.baseHeight = clamp(Math.round(heightMeters), MIN_WAVE_HEIGHT, MAX_WAVE_HEIGHT);
  }

  public setDeformAmount(amount: number): void {
    this.deformAmount = clamp(amount, MIN_WAVE_DEFORM, MAX_WAVE_DEFORM);
    this.uniforms.uDeformAmount.value = this.deformAmount;
  }

  public setIrregularity(amount: number): void {
    this.irregularity = clamp(amount, MIN_WAVE_IRREGULARITY, MAX_WAVE_IRREGULARITY);
    this.uniforms.uIrregularity.value = this.irregularity;
  }

  public getWaveDistance(targetZ = 0): number {
    return Math.max(0, targetZ - this.waveZ);
  }

  public getDrawDownFactor(): number {
    return clamp(1 - this.getWaveDistance(0) / 1350, 0, 1);
  }

  private computeGargantuaEclipse(observerPos: THREE.Vector3, time: number): void {
    const rOffset = this.currentHeight * (1.27 - this.currentCurl * 0.35);
    const crestZ = this.waveZ - rOffset;
    const dz = crestZ - observerPos.z;

    if (dz >= 0 || Math.abs(GARG_UZ) < 1e-4) {
      this.eclipseFactor = 1;
      this.eclipseRim = 0;
      return;
    }

    const horizDist = dz / GARG_UZ;
    if (horizDist <= 1) {
      this.eclipseFactor = 1;
      this.eclipseRim = 0;
      return;
    }

    const hitX = observerPos.x + GARG_UX * horizDist;
    const theta = hitX / 2800;
    const ridgeMod = ridgeHeightModJs(theta * 2.0, time, this.irregularity, this.deformAmount);
    const crestY = 0.04 + this.currentHeight * ridgeMod;

    const crestElev = Math.atan2(crestY - observerPos.y, horizDist);
    this.eclipseFactor = clamp(smoothstep(GARG_ELEV_RAD - 0.056, GARG_ELEV_RAD + 0.044, crestElev), 0, 1);
    const rimDelta = (crestElev - (GARG_ELEV_RAD - 0.006)) / 0.052;
    this.eclipseRim = Math.exp(-rimDelta * rimDelta);
  }

  public update(
    time: number,
    timeRemaining: number,
    observerPos: THREE.Vector3,
    totalDuration: number,
    waterSim: WaterSimulation,
    launchGlow: number,
    launchPos: THREE.Vector3,
    sonar?: { originX: number; originZ: number; radius: number; alpha: number },
    surge?: { z: number; strength: number }
  ): void {
    const elapsedFrac = clamp(1 - timeRemaining / Math.max(1, totalDuration), 0, 1);
    const accelCurve = Math.pow(elapsedFrac, 1.38);
    this.waveZ = WAVE_START_Z + (WAVE_IMPACT_Z - WAVE_START_Z) * accelCurve;

    const progress = accelCurve;
    this.currentHeight = this.baseHeight + progress * (this.baseHeight * (255 / 320));
    const curl = 0.28 + smoothstep(0.08, 0.94, progress) * 0.87;
    this.currentCurl = curl;
    const dist = this.getWaveDistance(observerPos.z);
    // Exact cosine-weighted sky-hemisphere occlusion: 0.5 * sin^2(subtendElev) ∈ [0, 0.5]
    const rOffset = this.currentHeight * (1.27 - curl * 0.35);
    const crestDist = Math.max(15, observerPos.z - (this.waveZ - rOffset));
    const subtendElev = Math.atan2(this.currentHeight - observerPos.y, crestDist);
    const sinB = Math.sin(clamp(subtendElev, 0, 1.55));
    this.shadowFactor = clamp(sinB * sinB, 0, 1); // 0..1 normalized (0.5 * sin^2 is applied in lighting)
    const drawDown = this.getDrawDownFactor();

    this.computeGargantuaEclipse(observerPos, time);

    this.uniforms.uTime.value = time;
    this.uniforms.uWaveZ.value = this.waveZ;
    this.uniforms.uHeight.value = this.currentHeight;
    this.uniforms.uCurl.value = curl;
    this.uniforms.uDeformAmount.value = this.deformAmount;
    this.uniforms.uIrregularity.value = this.irregularity;
    this.uniforms.uDrawDown.value = drawDown;
    this.uniforms.uWaveShadow.value = this.shadowFactor;
    this.uniforms.uEclipse.value = this.eclipseFactor;
    this.uniforms.uEclipseRim.value = this.eclipseRim;
    this.uniforms.uProgress.value = progress;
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
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.wireMaterial.dispose();
    this.mistMesh.geometry.dispose();
    (this.mistMesh.material as THREE.Material).dispose();
  }
}

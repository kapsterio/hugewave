import * as THREE from 'three';
import { SeededRandom, clamp, smoothstep } from '../utils/noise';
import { SKY_HORIZON_COLOR, GARGANTUA_DIR, SHARED_FOG_DENSITY } from './SkyGargantua';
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
float gridXToWorld(float gx) {
  // Ultra-dense around x = 0 (player/Ranger) smoothly flaring to ±28km horizon flanks
  float sx = gx < 0.0 ? -1.0 : 1.0;
  float ax = abs(gx);
  return sx * (ax * 85.0 + pow(max(1e-5, ax), 2.4) * 1400.0 + pow(max(1e-5, ax), 5.0) * 26515.0);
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
  float x = gridXToWorld(g.x);
  float gy = clamp(g.y, 0.0, 1.0);

  if (gy <= ${SPLIT_WAVE_TOE.toFixed(2)}) {
    // --- FLAT SHALLOW OCEAN ZONE (single continuous mesh connected to wave toe at gy = 0.62) ---
    float z;
    if (gy <= ${SPLIT_OCEAN_NEAR.toFixed(2)}) {
      float t = gy / ${SPLIT_OCEAN_NEAR.toFixed(2)};
      z = 4200.0 * pow(max(0.0, 1.0 - t), 2.65);
    } else {
      float t = (gy - ${SPLIT_OCEAN_NEAR.toFixed(2)}) / ${(SPLIT_WAVE_TOE - SPLIT_OCEAN_NEAR).toFixed(2)};
      z = uWaveZ * pow(max(0.0, t), 1.85);
    }

    vec2 xz = vec2(x, z);
    float swellY = evalOceanSwellY(xz);
    float distToWave = max(0.0, z - uWaveZ);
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

    // Fade sim/drawdown/surge to 0 smoothly in the final few meters before uWaveZ so the toe row welds identically!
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

  float oceanSwellY = evalOceanSwellY(vec2(x, uWaveZ));
  float sinF = max(1e-5, sin(f * 1.5707963));
  float riseCurve = pow(sinF, 2.55);
  float y = oceanSwellY * (1.0 - smoothstep(0.0, 0.12, f)) + peakH * riseCurve;

  // In planar reflection pass, extend the toe skirt below y=0 so reflection blur never leaks bright sky
  if (uClipWater > 0.5) {
    float reflSkirt = max(28.0, abs(uWaveZ) * 0.075);
    y -= (1.0 - smoothstep(0.0, 0.08, f)) * reflSkirt;
  }

  float baseSweep = f * 290.0 + pow(max(1e-5, f), 1.55) * 65.0;
  float curlT = max(0.0, (f - 0.44) / 0.56);
  float curlForward = pow(max(1e-5, curlT), 2.05) * uCurl * 155.0;
  float rOffset = baseSweep - curlForward + backT * 145.0;

  float lipDroop = pow(max(1e-5, (f - 0.76) / 0.24), 2.4) * uCurl * 10.0;
  y -= lipDroop;

  float shBase = sin(theta * 14.0 - f * 4.2) * 22.0
               + cos(theta * 29.0 + f * 6.0) * 12.0
               + sin(theta * 58.0 - f * 8.5) * 6.0;
  float shNow  = sin(theta * 14.0 - f * 4.2 + uTime * 0.42) * 22.0
               + cos(theta * 29.0 + f * 6.0 - uTime * 0.68) * 12.0
               + sin(theta * 58.0 - f * 8.5 + uTime * 0.95) * 6.0;
  float faceEnv = smoothstep(0.14, 0.36, f) * (1.0 - smoothstep(0.82, 0.98, f)) * (1.0 - backT);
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

  float z = uWaveZ - rOffset;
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
  vClipPos = projectionMatrix * viewMatrix * wp;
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
uniform float uCurl;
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

${UNIFIED_NOISE_GLSL}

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
  float dirFootprint = max(fpX, fpY * 0.72);
  float nyq = exp(-pow(max(1e-5, dirFootprint * freq * 0.21), 1.55));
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
  addWaveOctave(p, normalize(vec2( 0.22,  0.975)),  1.02, 0.040, 1.38, 0.4, 0.20, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2(-0.42,  0.908)),  1.72, 0.035, 1.85, 2.1, 0.18, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2( 0.54,  0.842)),  2.78, 0.031, 2.40, 4.7, 0.15, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2(-0.24,  0.971)),  4.20, 0.026, 2.98, 1.3, 0.13, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2( 0.68,  0.733)),  6.25, 0.020, 3.65, 5.2, 0.10, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2(-0.62,  0.785)),  9.15, 0.0155, 4.38, 3.6, 0.08, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2( 0.34,  0.940)), 13.40, 0.0112, 5.18, 0.9, 0.05, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2(-0.74,  0.673)), 19.20, 0.0078, 6.10, 2.8, 0.03, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2( 0.45,  0.893)), 27.50, 0.0055, 7.20, 4.1, 0.02, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);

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

vec3 evalOvercastSkyRefl(vec3 R, vec3 horizonCol, vec3 gargDir, float waveShadow, float eclipse) {
  float elev = clamp(R.y, 0.0, 1.0);
  vec3 zenithCol = vec3(0.055, 0.078, 0.098);
  vec3 horizLin = mix(horizonCol, horizonCol * vec3(0.68, 0.74, 0.81), waveShadow * 0.52);
  vec3 sky = mix(horizLin * 0.98, zenithCol, pow(max(1e-5, elev), 0.48));

  vec3 gDir = normalize(gargDir);
  float cosG = clamp(dot(R, gDir), 1e-5, 1.0);
  vec3 rHoriz = normalize(vec3(R.x, 0.0, R.z) + vec3(0.0, 0.0, 1e-5));
  vec3 gHoriz = normalize(vec3(gDir.x, 0.0, gDir.z));
  float cosAz = clamp(dot(rHoriz, gHoriz), 1e-5, 1.0);
  float wideGlow = pow(cosG, 4.5) * 0.52 + pow(cosG, 18.0) * 0.62 + pow(cosAz, 10.0) * exp(-abs(R.y - 0.14) * 4.5) * 0.42;
  float gargVisible = clamp(1.0 - eclipse, 0.0, 1.0);
  sky += vec3(1.00, 0.94, 0.82) * wideGlow * (1.0 - waveShadow * 0.56) * gargVisible * smoothstep(-0.04, 0.12, R.y);
  return sky;
}

void main() {
  // Pass A (planar reflection): discard flat ocean so it reflects ONLY the mega-wave wall without self-feedback
  if (uClipWater > 0.5 && vWaveS < 0.004) discard;
  // Never draw the hidden back-slope flap behind the crest peak in any pass (prevents bright white "ice wall" ribbon)
  if (vWaveS > ${(WAVE_CREST_S - 0.002).toFixed(3)}) discard;

  vec3 toCam = cameraPosition - vWorldPos;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 0.001);
  vec2 ndc = (vClipPos.xy / vClipPos.w) * 0.5 + 0.5;

  float farFade = vWaveS > 0.001 ? (1.0 - smoothstep(4800.0, 15500.0, dist)) : 1.0;
  float endEdgeFade = vWaveS > 0.001 ? (1.0 - smoothstep(0.72, 0.985, abs(vGrid.x))) : 1.0;
  float finalAlpha = farFade * endEdgeFade;
  if (finalAlpha < 0.006) discard;

  vec3 geomN = normalize(vNormal);
  float gargVis = clamp(1.0 - uEclipse, 0.0, 1.0);
  float wallEclipseState = clamp(uEclipse * 0.65 + uWaveShadow * 0.35, 0.0, 1.0);
  float curlDeep = smoothstep(0.32, 1.0, uCurl);

  // Smooth continuous blend weight from flat shallow ocean (0.0) into towering mega-wave wall (1.0)
  float slopeUp = 1.0 - smoothstep(0.55, 0.96, geomN.y);
  float wallBlend = max(smoothstep(0.01, 0.48, vFaceFrac), slopeUp * smoothstep(0.0, 0.14, vFaceFrac));
  float rippleFade = (vWaveS > 0.001)
    ? (1.0 - smoothstep(0.01, 0.24, vFaceFrac)) * smoothstep(0.55, 0.92, geomN.y)
    : 1.0;

  // --- SHARED OCEAN RIPPLE & REFRACTION EVALUATION (for flat ocean & concave apron) ---
  vec3 oceanCol = vec3(0.0);
  vec2 apronGrad = vec2(0.0);
  vec2 apronMicroGrad = vec2(0.0);
  float apronH = 0.0;
  float subRough = 0.0;
  float oceanFresnel = 0.05;

  if (wallBlend < 0.996 || vWaveS < 0.004) {
    vec2 dPdx = clamp(vec2(dFdx(vWorldPos.x), max(abs(dFdx(vWorldPos.z)), abs(dFdx(vWorldPos.y)) * 0.85)), vec2(-18.0), vec2(18.0));
    vec2 dPdy = clamp(vec2(dFdy(vWorldPos.x), max(abs(dFdy(vWorldPos.z)), abs(dFdy(vWorldPos.y)) * 0.85)), vec2(-18.0), vec2(18.0));

    WaveSample ws = evalMillerOcean(vWorldPos.xz, vSimUv, dist, dPdx, dPdy);
    float distAntialias = vWaveS > 0.001 ? (1.0 - smoothstep(90.0, 420.0, dist)) : 1.0;
    float rippleScale = distAntialias * rippleFade;
    apronGrad = ws.grad * rippleScale;
    apronMicroGrad = ws.microGrad * rippleScale;
    apronH = ws.height * rippleScale;
    subRough = clamp(sqrt(ws.filteredVar) * 0.36, 0.0, 0.32);

    vec3 baseN = normalize(mix(vec3(0.0, 1.0, 0.0), geomN, smoothstep(0.0, 0.28, vFaceFrac)));
    vec3 N = normalize(baseN + vec3(-apronGrad.x, 0.0, -apronGrad.y));
    vec3 Nmicro = normalize(baseN + vec3(-(apronGrad.x + apronMicroGrad.x * 0.85), 0.0, -(apronGrad.y + apronMicroGrad.y * 0.85)));

    float NdotV = clamp(dot(N, V), 0.001, 0.9999);
    float apronFresnelDamp = mix(1.0, 0.58, wallBlend);
    oceanFresnel = clamp(0.022 + 0.96 * pow(max(1e-5, 1.0 - NdotV), 4.4), 0.022, 0.975);
    oceanFresnel *= mix(1.0, 0.88, subRough * 2.0) * apronFresnelDamp;

    float rawThickness = 0.0;
    float thickness = 0.0;
    float contactMask = 1.0;
    vec3 refrCol = mix(vec3(0.011, 0.022, 0.032), vec3(0.006, 0.013, 0.019), uWaveShadow * 0.60);

    if (vWaveS < 0.02 && uClipWater < 0.5) {
      float rawBgDepth = texture2D(uRefractionDepthTex, clamp(ndc, 0.002, 0.998)).r;
      float bgLin = linearizeDepth(rawBgDepth);
      float waterLin = linearizeDepth(gl_FragCoord.z);
      rawThickness = max(0.0, bgLin - waterLin);
      contactMask = smoothstep(0.015, 0.22, rawThickness);
      vec2 refrOffset = N.xz * clamp(rawThickness * 0.058, 0.0, 0.022) * contactMask / max(1.0, dist * 0.05);
      vec2 refrUv = clamp(ndc + refrOffset, 0.002, 0.998);
      float refrBgLin = linearizeDepth(texture2D(uRefractionDepthTex, refrUv).r);
      if (refrBgLin < waterLin + 0.005) {
        refrUv = clamp(ndc, 0.002, 0.998);
        refrBgLin = bgLin;
      }
      thickness = max(0.0, refrBgLin - waterLin);
      refrCol = texture2D(uRefractionTex, refrUv).rgb;

      float cFade = (1.0 - smoothstep(8.0, 38.0, dist)) * smoothstep(0.02, 0.20, thickness) * (1.0 - smoothstep(0.95, 2.6, thickness));
      float caustA = uGnoise(vWorldPos.xz * 2.15 + N.xz * 1.15 + vec2(uTime * 0.34, -uTime * 0.24));
      float caustB = uGnoise(vWorldPos.xz * 3.85 - N.xz * 0.90 - vec2(uTime * 0.28, uTime * 0.36));
      float caustics = pow(clamp(1.0 - abs(caustA + caustB) * 1.10, 1e-5, 1.0), 5.4);
      refrCol += vec3(0.028, 0.038, 0.044) * caustics * cFade * (1.0 - uWaveShadow * 0.58);
    }

    float troughAO = mix(0.56, 1.15, smoothstep(-0.075, 0.085, apronH));
    vec3 scatterTint = mix(vec3(0.011, 0.022, 0.032), vec3(0.006, 0.013, 0.019), uWaveShadow * 0.60);
    vec3 L = normalize(uGargantuaDir + vec3(0.0, 0.12, 0.0));
    float sss = pow(clamp(dot(V, -L + N * 0.45), 1e-5, 1.0), 3.0) * ws.crestMask * (1.0 - smoothstep(8.0, 85.0, dist));
    scatterTint += vec3(0.014, 0.024, 0.028) * sss * (1.0 - uWaveShadow * 0.65);
    vec3 transmittance = exp(-thickness * vec3(2.15, 1.60, 1.38));
    vec3 underWater = (vWaveS < 0.02 ? mix(scatterTint, refrCol, transmittance) : scatterTint) * troughAO;

    vec3 R = reflect(-V, N);
    if (R.y < 0.012) {
      R.y = abs(R.y) * 0.35 + 0.018;
      R = normalize(R);
    }
    vec3 skyRefl = evalOvercastSkyRefl(R, uHorizonColor, uGargantuaDir, uWaveShadow, uEclipse);

    float distToWaveRaw = max(0.0, vWorldPos.z - uWaveZ);
    float waveFootProx = exp(-distToWaveRaw / 340.0);
    vec3 reflCol = skyRefl;

    if (uClipWater < 0.5 && uHasReflTex > 0.5) {
      vec2 baseReflUv = vReflProj.xy / max(vReflProj.w, 0.0001);
      float nearContactAtten = mix(mix(0.22, 1.0, contactMask), 1.0, smoothstep(12.0, 32.0, dist));
      float distChop = mix(1.0, 0.90, smoothstep(25.0, 260.0, dist));
      vec2 reflOffset = vec2(N.x * 0.042, N.z * 0.115) * nearContactAtten * distChop;
      vec2 reflCenter = clamp(baseReflUv + reflOffset, 0.003, 0.997);
      float blurY = (0.004 + subRough * 0.032 + smoothstep(28.0, 220.0, dist) * 0.016) * nearContactAtten;
      vec3 rC = texture2D(uReflectionTex, reflCenter).rgb;
      vec3 rU = texture2D(uReflectionTex, clamp(reflCenter + vec2(0.0, blurY), 0.003, 0.997)).rgb;
      vec3 rD = texture2D(uReflectionTex, clamp(reflCenter - vec2(0.0, blurY), 0.003, 0.997)).rgb;
      vec3 planarRefl = rC * 0.44 + (rU + rD) * 0.28;

      float planarLum = dot(planarRefl, vec3(0.2126, 0.7152, 0.0722));
      float skyLum = dot(skyRefl, vec3(0.2126, 0.7152, 0.0722));
      vec3 gDirN = normalize(uGargantuaDir);
      float inBhVoidCone = pow(clamp(dot(R, gDirN), 1e-5, 1.0), 18.0) * gargVis;
      float darkObjectMask = (1.0 - smoothstep(6.0, 68.0, dist)) * smoothstep(skyLum * 0.78, skyLum * 0.16, planarLum) * (1.0 - inBhVoidCone * 0.85);
      float waveReflDark = smoothstep(skyLum * 0.85, skyLum * 0.35, planarLum) * waveFootProx * (1.0 - inBhVoidCone * 0.65);
      float skyFacetBlend = clamp(0.38 + smoothstep(0.06, 0.36, R.y) * 0.28 + smoothstep(42.0, 220.0, dist) * 0.24 + inBhVoidCone * 0.42, 0.0, 0.84);
      skyFacetBlend *= (1.0 - darkObjectMask * 0.82);
      skyFacetBlend *= (1.0 - waveFootProx * 0.94);
      skyFacetBlend *= (1.0 - waveReflDark * 0.75);
      reflCol = mix(planarRefl, skyRefl, skyFacetBlend);
    }

    reflCol *= mix(1.0, 0.90, waveFootProx * (0.45 + 0.55 * uWaveShadow));
    reflCol *= mix(0.68, 1.16, smoothstep(-0.08, 0.08, apronH));

    float rawGargShadow = getShadowMask();
    float gargShadow = mix(rawGargShadow, 1.0, uEclipse);
    oceanCol = mix(underWater * mix(0.36, 1.0, gargShadow), reflCol, oceanFresnel);
    oceanCol *= mix(0.56, 1.0, gargShadow);

    float grazingDamp = smoothstep(0.004, 0.048, NdotV);
    float eclipseClear = pow(gargVis, 1.35);
    float sunVis = (1.0 - uWaveShadow * 0.65) * (1.0 - waveFootProx * (0.55 + 0.42 * uWaveShadow)) * rawGargShadow * eclipseClear;
    float rBroad = clamp(0.24 + subRough * 0.62, 0.18, 0.50);
    float rMid   = clamp(0.078 + subRough * 0.38, 0.062, 0.28);
    float rSharp = clamp(0.022 + subRough * 0.20, 0.018, 0.14);
    float toeSparkleFade = vWaveS > 0.001 ? (1.0 - smoothstep(0.02, 0.12, vFaceFrac)) : 1.0;

    vec3 Lcorridor = normalize(vec3(uGargantuaDir.x, max(uGargantuaDir.y * 0.92, 0.15), uGargantuaDir.z));
    float specBroad = min(ggxSpec(N, V, Lcorridor, rBroad), 3.4) * 0.155;
    float specMid   = min(ggxSpec(N, V, Lcorridor, rMid),   11.0) * 0.125;
    float specMicro = min(ggxSpec(Nmicro, V, Lcorridor, rSharp), 32.0) * 0.105 * (1.0 - smoothstep(22.0, 210.0, dist)) * toeSparkleFade;
    vec3 glintChampagne = vec3(1.00, 0.91, 0.74);
    vec3 glintSparkle   = vec3(1.00, 0.97, 0.90);
    oceanCol += (glintChampagne * (specBroad + specMid * 0.80) + glintSparkle * (specMid * 0.20 + specMicro)) * (0.28 + 0.72 * oceanFresnel) * sunVis * mix(0.35, 1.0, grazingDamp);

    vec3 Lsky = normalize(vec3(uGargantuaDir.x * 0.30, 0.44, uGargantuaDir.z * 0.72));
    float skyGlint = min(ggxSpec(N, V, Lsky, clamp(0.14 + subRough * 0.42, 0.12, 0.40)), 4.8) * 0.052;
    float skyMicro = min(ggxSpec(Nmicro, V, Lsky, clamp(0.036 + subRough * 0.22, 0.032, 0.20)), 18.0) * 0.032 * (1.0 - smoothstep(14.0, 130.0, dist)) * toeSparkleFade;
    float skyOccl = (1.0 - waveFootProx * 0.92) * grazingDamp * eclipseClear;
    oceanCol += vec3(0.84, 0.90, 0.94) * (skyGlint + skyMicro) * (0.30 + 0.70 * oceanFresnel) * (1.0 - uWaveShadow * 0.42) * skyOccl;

    if (vWaveS < 0.02) {
      float fNoise1 = uGnoise01(vWorldPos.xz * 2.6 + vec2(uTime * 0.12, -uTime * 0.22));
      float fNoise2 = uGnoise01(vWorldPos.xz * 8.4 - vec2(uTime * 0.25, uTime * 0.18));
      float fNoise3 = uGnoise01(vWorldPos.xz * 22.0 + vec2(uTime * 0.18, uTime * 0.31));
      float lacy = smoothstep(0.32, 0.82, fNoise1 * 0.42 + fNoise2 * 0.36 + fNoise3 * 0.26);
      float webLine = 1.0 - abs(fNoise2 * 2.0 - 1.0);
      float bubbles = smoothstep(0.40, 0.86, fNoise3);
      float cellular = clamp(pow(webLine, 2.1) * 0.72 + bubbles * 0.48, 0.0, 1.0);

      float foamMask = 0.0;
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
        oceanCol = mix(oceanCol, oceanCol * vec3(0.46, 0.56, 0.64), wallDark * 0.68);
        float fineBreakup = fNoise1 * 0.52 + fNoise2 * 0.48;
        float boreLip = exp(-pow((sDz - 0.3) / 1.55, 2.0)) * uSurgeStrength;
        float boreTrail = smoothstep(-14.0, -0.5, sDz) * (1.0 - smoothstep(-0.5, 2.2, sDz)) * uSurgeStrength * 0.36;
        float lacyFoam = smoothstep(0.36, 0.78, fineBreakup) * (boreLip * 0.82 + boreTrail);
        foamMask = max(foamMask, clamp(lacyFoam, 0.0, 0.66));
      }

      vec3 foamCol = mix(vec3(0.76, 0.80, 0.83), vec3(0.42, 0.49, 0.56), uWaveShadow * 0.52) * mix(0.54, 1.0, gargShadow);
      oceanCol = mix(oceanCol, foamCol, clamp(foamMask, 0.0, 0.84));

      if (uSonarAlpha > 0.005) {
        float sDist = length(vWorldPos.xz - uSonarOrigin);
        float ringDelta = sDist - uSonarRadius;
        float leadEdge = exp(-pow(ringDelta / 1.35, 2.0));
        float echoRing = exp(-pow((ringDelta + 6.5) / 0.85, 2.0)) * 0.55;
        float trailGlow = smoothstep(-16.0, 0.0, ringDelta) * (1.0 - smoothstep(0.0, 2.0, ringDelta)) * 0.28;
        float rippleGrid = 0.78 + 0.22 * sin(sDist * 2.4 - uTime * 9.0);
        oceanCol += vec3(0.28, 0.88, 1.0) * (leadEdge * 1.35 + echoRing + trailGlow) * rippleGrid * uSonarAlpha;
      }

      if (uLaunchGlow > 0.01) {
        float lDist = length(vWorldPos.xz - uLaunchPos.xz);
        float glow = exp(-lDist * 0.075) * uLaunchGlow * 0.92;
        oceanCol += vec3(0.42, 0.72, 0.95) * glow * (0.55 + 0.85 * fNoise2);
        float ringR = 4.5 + (1.0 - uLaunchGlow) * 30.0;
        float ring = exp(-pow((lDist - ringR) / 2.2, 2.0)) * uLaunchGlow * 0.65;
        oceanCol = mix(oceanCol, vec3(0.86, 0.92, 0.96), ring * (0.45 + 0.55 * fNoise1));
      }
    }
  }

  // --- TOWERING MEGA-WAVE WALL SHADING (seamlessly blended into oceanCol on the exact same mesh!) ---
  vec3 wallCol = oceanCol;
  vec3 viewHoriz = normalize(vec3(-V.x, 0.0, -V.z) + vec3(0.0, 0.0, 1e-5));
  vec3 gargHoriz = normalize(vec3(uGargantuaDir.x, 0.0, uGargantuaDir.z));
  float gargAlign = pow(clamp(dot(viewHoriz, gargHoriz), 1e-5, 1.0), 2.5);
  float gargCoronaAlign = pow(clamp(dot(viewHoriz, gargHoriz), 1e-5, 1.0), 16.0);
  float azimGlowFog = pow(clamp(dot(viewHoriz, gargHoriz), 1e-5, 1.0), 4.0);

  vec3 fogCol = mix(uHorizonColor, uHorizonColor * vec3(0.68, 0.74, 0.81), uWaveShadow * 0.52);
  fogCol += vec3(0.10, 0.085, 0.062) * azimGlowFog * (1.0 - uWaveShadow * 0.55) * gargVis;

  if (vWaveS > 0.001 && wallBlend > 0.004) {
    vec3 T = vec3(1.0, 0.0, 0.0);
    vec3 rawB = cross(geomN, T);
    vec3 B = length(rawB) > 1e-4 ? normalize(rawB) : vec3(0.0, 1.0, 0.0);
    T = normalize(cross(B, geomN));

    float archLean = pow(max(1e-5, vFaceFrac), 1.25) * 4.2 + sin(vArcAngle * 5.2 + 0.6) * 1.2;
    float flowU = vArcAngle * 40.0 - archLean;
    float flowV = vFaceFrac * 4.2 - uTime * (0.045 + uProgress * 0.090);

    float warpA = uFbm3(vec2(flowU * 0.24, flowV * 0.45 + 1.3)) - 0.5;
    float warpB = uFbm3(vec2(vArcAngle * 42.0 + 3.7, vFaceFrac * 6.5 - uTime * 0.05)) - 0.5;
    vec2 warpedFlow = vec2(flowU + warpA * 2.2 + warpB * 0.62, flowV + warpA * 0.48 + warpB * 0.22);

    float macroFold = uFbm3(vec2(warpedFlow.x * 0.24, warpedFlow.y * 0.72));
    vec2 chopCoord = vec2(vArcAngle * 74.0 + warpA * 4.6, vFaceFrac * 22.0 - uTime * (0.14 + uProgress * 0.20));
    float wallChop1 = uFbm4(chopCoord);
    float wallChop2 = uRidged3(chopCoord * vec2(1.55, 1.55) + vec2(warpB * 2.2, -uTime * 0.08));
    float primaryChute = uRidged3(vec2(warpedFlow.x * 1.18, warpedFlow.y * 0.50));
    float fineVeins    = uRidged3(vec2(warpedFlow.x * 3.10 + warpB * 1.1, warpedFlow.y * 0.78 - uTime * 0.03));

    float nearFade = 1.0 - smoothstep(650.0, 2600.0, dist);
    float microChop = uRidged3(vec2(vArcAngle * 195.0 + warpB * 4.2, vFaceFrac * 56.0 - uTime * 0.24));

    float mU = (uFbm3(vec2((warpedFlow.x + 0.048) * 0.24, warpedFlow.y * 0.72)) - macroFold) * 4.8;
    float mV = (uFbm3(vec2(warpedFlow.x * 0.24, (warpedFlow.y + 0.036) * 0.72)) - macroFold) * 3.5;
    float chU = (uFbm4(chopCoord + vec2(0.065, 0.0)) - wallChop1) * 5.8;
    float chV = (uFbm4(chopCoord + vec2(0.0, 0.065)) - wallChop1) * 5.4;
    float crU = (uRidged3(chopCoord * vec2(1.55, 1.55) + vec2(warpB * 2.2 + 0.05, -uTime * 0.08)) - wallChop2) * 3.0;
    float crV = (uRidged3(chopCoord * vec2(1.55, 1.55) + vec2(warpB * 2.2, -uTime * 0.08 + 0.05)) - wallChop2) * 2.8;

    float detailGain = mix(0.66, 1.02, nearFade);
    vec3 Nwall = normalize(geomN + T * ((mU + (chU + crU) * detailGain) * 0.40) + B * ((mV + (chV + crV) * detailGain) * 0.34));

    vec3 abyssTeal  = mix(vec3(0.012, 0.030, 0.038), vec3(0.005, 0.014, 0.022), wallEclipseState);
    vec3 midPelagic = mix(vec3(0.030, 0.062, 0.070), vec3(0.011, 0.028, 0.038), wallEclipseState);
    vec3 upperSunlit  = vec3(0.070, 0.120, 0.122);
    vec3 upperBacklit = vec3(0.048, 0.132, 0.124);
    vec3 upperLooming = vec3(0.028, 0.064, 0.076);
    vec3 upperTrans = mix(upperSunlit, upperLooming, wallEclipseState);
    upperTrans = mix(upperTrans, upperBacklit, uEclipseRim * 0.72);

    vec3 wallBody = mix(abyssTeal, midPelagic, smoothstep(0.12, 0.58, vFaceFrac));
    wallBody = mix(wallBody, upperTrans, smoothstep(0.46, 0.92, vFaceFrac) * (0.34 + 0.66 * macroFold));
    float wallRelief = mix(0.54, 1.44, macroFold * 0.34 + wallChop1 * 0.34 + wallChop2 * 0.20 + primaryChute * 0.12);
    wallCol = wallBody * wallRelief;

    vec3 LskyWall = normalize(vec3(uGargantuaDir.x * 0.45, 0.72, 0.62));
    float diff = clamp(dot(Nwall, LskyWall), 0.14, 1.0);
    float litContrast = mix(mix(0.62, 1.45, diff), mix(0.38, 1.12, diff), wallEclipseState);
    float hollowBand = smoothstep(0.18, 0.46, vFaceFrac) * (1.0 - smoothstep(0.74, 0.95, vFaceFrac));
    float overhangShadow = 1.0 - hollowBand * (uEclipse * 0.40 + curlDeep * 0.24);
    wallCol *= litContrast * overhangShadow;

    float frontWarmMask = smoothstep(0.34, 0.90, vFaceFrac) * diff * gargVis;
    wallCol += vec3(0.042, 0.036, 0.025) * frontWarmMask * (0.45 + 0.55 * gargAlign);

    float NdotVw = clamp(dot(Nwall, V), 0.001, 0.9999);
    float wallFresnel = pow(max(1e-5, 1.0 - NdotVw), 3.0) * (0.18 + 0.20 * vFaceFrac);
    vec3 wallReflClear   = mix(vec3(0.16, 0.24, 0.28), uHorizonColor * 0.92, 0.38);
    vec3 wallReflEclipse = mix(vec3(0.065, 0.120, 0.155), uHorizonColor * 0.54, 0.26);
    vec3 wallSkyRefl = mix(wallReflClear, wallReflEclipse, wallEclipseState);
    wallSkyRefl = mix(wallSkyRefl, vec3(0.16, 0.23, 0.27), smoothstep(0.76, 0.98, vFaceFrac) * 0.35);
    wallCol = mix(wallCol, wallSkyRefl, wallFresnel);

    vec3 Lspec = normalize(uGargantuaDir + vec3(0.0, 0.26, 0.74));
    vec3 H = normalize(Lspec + V);
    float NdotH = max(1e-5, dot(Nwall, H));
    float specBroad = pow(NdotH, 24.0) * (0.07 + wallChop1 * 0.14);
    float specCrisp = pow(NdotH, 64.0) * (0.12 + wallChop2 * 0.28 + microChop * 0.14 * nearFade * smoothstep(0.24, 0.56, vFaceFrac));
    vec3 wallSpecCol = mix(vec3(0.68, 0.80, 0.88), vec3(0.92, 0.93, 0.90), gargVis);
    wallCol += wallSpecCol * (specBroad + specCrisp) * smoothstep(0.18, 0.95, vFaceFrac) * (1.0 - uWaveShadow * 0.40) * mix(0.16, 1.0, gargVis);

    float sssLowEdge = mix(0.54, 0.72, uEclipse * (1.0 - uEclipseRim * 0.65));
    float sssBand = smoothstep(sssLowEdge, 0.94, vFaceFrac) * (1.0 - smoothstep(0.94, 1.0, vFaceFrac));
    vec3 sssCol = mix(vec3(0.032, 0.135, 0.138), vec3(0.095, 0.215, 0.185), gargAlign);
    float sssStrength = (0.52 + uProgress * 0.42) * mix(0.45, 1.0, gargVis) + uEclipseRim * (0.95 + 0.85 * gargAlign);
    wallCol += sssCol * sssBand * (0.35 + wallChop1 * 0.35 + primaryChute * 0.30) * sssStrength;

    float eclipseRimBand = smoothstep(0.84, 0.985, vFaceFrac) * (1.0 - smoothstep(0.985, 1.0, vFaceFrac));
    wallCol += vec3(1.00, 0.89, 0.68) * eclipseRimBand * (0.28 * gargAlign + 0.92 * gargCoronaAlign) * uEclipseRim * 0.95;

    float lacyBreakup = smoothstep(0.36, 0.86, wallChop1 * 0.44 + wallChop2 * 0.32 + microChop * 0.30);
    float veinCore = pow(clamp(fineVeins * (0.50 + 0.50 * primaryChute), 1e-5, 1.0), 4.4);
    float veinEnv = smoothstep(0.24, 0.50, vFaceFrac) * (1.0 - smoothstep(0.86, 0.99, vFaceFrac));
    float sweepVeins = smoothstep(0.22, 0.76, veinCore) * lacyBreakup * veinEnv * (0.16 + 0.14 * wallChop2);

    float crestTurb = uFbm4(vec2(vArcAngle * 46.0 + warpA * 2.8, vFaceFrac * 12.0 - uTime * 0.08));
    float crestBand = smoothstep(0.72 + (crestTurb - 0.5) * 0.16, 0.96, vFaceFrac);
    float crestFroth = crestBand * smoothstep(0.26, 0.78, crestTurb * 0.46 + wallChop2 * 0.34 + microChop * 0.28) * (0.54 + 0.22 * vRidgePeak + uProgress * 0.18);
    float spindrift = pow(clamp(wallChop2 * fineVeins, 1e-5, 1.0), 2.8) * smoothstep(0.46, 0.95, vFaceFrac) * lacyBreakup * (0.15 + uProgress * 0.26);

    float totalFoam = clamp(sweepVeins + crestFroth + spindrift, 0.0, 0.86);
    float foamEclipseShade = wallEclipseState * mix(0.68, 0.34, crestBand);
    vec3 foamCol = mix(vec3(0.82, 0.86, 0.88), vec3(0.34, 0.43, 0.52), foamEclipseShade);
    foamCol += vec3(0.16, 0.13, 0.085) * gargAlign * crestBand * (gargVis * 0.65 + uEclipseRim * 1.15);
    wallCol = mix(wallCol, foamCol, totalFoam);

    float crestMistRim = smoothstep(0.86 - (crestTurb - 0.5) * 0.10, 1.0, vFaceFrac);
    float crestBreakup = smoothstep(0.20, 0.85, crestTurb * 0.62 + wallChop1 * 0.38);
    float crestSkyBlend = crestMistRim * crestBreakup * mix(0.24, 0.06, smoothstep(0.15, 0.85, uProgress));
    vec3 crestRimMist = mix(fogCol * 0.88, fogCol + vec3(0.10, 0.085, 0.065) * (gargVis * 0.45 + uEclipseRim * 0.85), gargAlign);
    wallCol = mix(wallCol, crestRimMist, clamp(crestSkyBlend, 0.0, 0.26));
  }

  vec3 col = mix(oceanCol, wallCol, wallBlend);

  // Unified aerial perspective across ocean AND wave on the exact same formula
  float oceanFogAmt = 1.0 - exp(-pow(max(1e-5, dist * uFogDensity), 1.38));
  float fogScale = mix(0.48, 0.28, smoothstep(0.40, 0.95, uProgress));
  float farBoost = mix(1.0, 1.95, smoothstep(3200.0, 9500.0, dist));
  float wallFogAmt = 1.0 - exp(-pow(max(1e-5, dist * uFogDensity * fogScale * farBoost), 1.42));
  float distCap = mix(0.78, 1.0, smoothstep(3000.0, 7200.0, dist));
  float distFog = mix(oceanFogAmt, clamp(wallFogAmt, 0.0, distCap), smoothstep(0.14, 0.58, vFaceFrac));
  if (uClipWater > 0.5) {
    float reflFogKeep = smoothstep(2200.0, 6200.0, dist);
    distFog *= mix(0.12, 1.0, reflFogKeep);
  }
  col = mix(col, fogCol, clamp(distFog, 0.0, 1.0));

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
    float zCrest = uWaveZ - (355.0 - uCurl * 155.0 + cycle * 110.0);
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
  float mistShade = clamp(uWaveShadow * 0.62 + uEclipse * 0.38, 0.0, 1.0);

  vec3 baseMist = mix(uHorizonColor * 0.94, uHorizonColor * vec3(0.60, 0.68, 0.77), mistShade * 0.55);
  vec3 crestMist = mix(uHorizonColor * 1.05, uHorizonColor * vec3(0.66, 0.74, 0.82), mistShade * 0.50);
  vec3 col = mix(baseMist, crestMist, vIsCrest * 0.65 + smoothstep(0.20, 0.85, vUv.y) * 0.35);
  col += vec3(0.28, 0.22, 0.14) * gargMatch * vIsCrest * uEclipseRim;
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
    const rOffset = 355 - this.currentCurl * 155;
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
    this.eclipseFactor = clamp(smoothstep(GARG_ELEV_RAD - 0.052, GARG_ELEV_RAD + 0.036, crestElev), 0, 1);
    const rimDelta = (crestElev - (GARG_ELEV_RAD - 0.008)) / 0.046;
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
    const dist = this.getWaveDistance(0);
    this.shadowFactor = clamp(smoothstep(950, 60, dist), 0, 1);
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

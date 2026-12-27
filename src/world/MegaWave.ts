import * as THREE from 'three';
import { SeededRandom, clamp, smoothstep } from '../utils/noise';
import { SKY_HORIZON_COLOR, GARGANTUA_DIR, SHARED_FOG_DENSITY } from './SkyGargantua';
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
  TOTAL_MISSION_TIME,
  WAVE_IMPACT_Z,
  WAVE_START_Z,
} from '../types';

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
vec3 wGnoiseGrad(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

  vec2 ga = wHash22(i + vec2(0.0, 0.0));
  vec2 gb = wHash22(i + vec2(1.0, 0.0));
  vec2 gc = wHash22(i + vec2(0.0, 1.0));
  vec2 gd = wHash22(i + vec2(1.0, 1.0));

  float va = dot(ga, f - vec2(0.0, 0.0));
  float vb = dot(gb, f - vec2(1.0, 0.0));
  float vc = dot(gc, f - vec2(0.0, 1.0));
  float vd = dot(gd, f - vec2(1.0, 1.0));

  float val = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * (va - vb - vc + vd);
  vec2 grad = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd)
            + du * (u.yx * (va - vb - vc + vd) + vec2(vb, vc) - va);
  return vec3(val, grad);
}
float wFbm3(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * wGnoise(p);
    p = rot * p * 2.07 + vec2(3.1, 7.4);
    a *= 0.48;
  }
  return v;
}
float wFbm4(vec2 p) {
  float v = 0.0;
  float a = 0.50;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * wGnoise(p);
    p = rot * p * 2.09 + vec2(4.3, 2.7);
    a *= 0.50;
  }
  return v;
}
float wRidged3(vec2 p) {
  float v = 0.0;
  float a = 0.54;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    float n = 1.0 - abs(2.0 * wGnoise(p) - 1.0);
    v += a * n * n;
    p = rot * p * 2.11 + vec2(5.7, 1.9);
    a *= 0.46;
  }
  return v;
}
`;

/** Shared organic monumental crest silhouette used by BOTH wave mesh & crest spindrift mist! */
const RIDGE_MOD_GLSL = /* glsl */ `
float ridgeHeightMod(float ang, float t, float irregularity, float deformAmount) {
  // Monumental planetary tidal ridge split into static initial irregularity + time-varying deformation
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

const WAVE_VERT = /* glsl */ `
precision highp float;

attribute vec2 aGrid; // x: -1..1 across planetary wrap arc, y: 0..1 leading toe to crest/back

uniform float uTime;
uniform float uHeight;
uniform float uCurl;
uniform float uDeformAmount;
uniform float uIrregularity;
uniform float uWaveZ;
uniform float uClipWater;
uniform mat4 uReflMatrix;

varying vec2 vGrid;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec4 vReflProj;
varying float vFaceFrac;
varying float vArcAngle;
varying float vRidgePeak;

${RIDGE_MOD_GLSL}

float gridXToWorld(float gx) {
  // Non-linear horizontal span: dense near player center, stretching endlessly to ±28km on both flanks
  float sx = gx < 0.0 ? -1.0 : 1.0;
  float ax = abs(gx);
  return sx * (ax * 4500.0 + ax * ax * ax * 23500.0);
}

vec3 evalWave(vec2 g) {
  float x = gridXToWorld(g.x);
  // Horizontal coordinate normalized to original 2.8km scale so noise frequencies & wave proportions stay consistent
  float theta = x / 2800.0;
  float s = g.y;
  // NO endTaper: wave keeps full monumental height all the way to both horizon vanishing points
  float ridgeMod = ridgeHeightMod(theta * 2.0, uTime, uIrregularity, uDeformAmount);
  float localH = uHeight * ridgeMod;

  // Dynamic breaking crest irregularity split into static initial shape + time deformation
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

  // f rises 0..1 from C1-tangent ocean apron up to the rolling crest peak at s = 0.90, then tucks down behind the lip
  float f = clamp(s / 0.90, 0.0, 1.0);
  float backT = clamp((s - 0.90) / 0.10, 0.0, 1.0);

  // Exact shallow-water swell height mirror of ShallowOcean.ts so f=0 welds seamlessly with zero vertical step!
  float wpZ0 = uWaveZ;
  float sp1 = dot(vec2(x, wpZ0), vec2(0.11, 0.994)) * 0.65 - uTime * 1.25;
  float sp2 = dot(vec2(x, wpZ0), vec2(-0.29, 0.957)) * 1.15 - uTime * 1.65;
  float sp3 = dot(vec2(x, wpZ0), vec2(0.38, 0.925)) * 1.85 - uTime * 2.15;
  float oceanSwellY = (exp(sin(sp1) - 1.0) - 0.52) * 0.011
                    + (exp(sin(sp2) - 1.0) - 0.52) * 0.007
                    + (exp(sin(sp3) - 1.0) - 0.52) * 0.004;

  // True concave hydrodynamic tidal profile: starts tangent (0° slope!) flush with ocean at f=0,
  // sweeping smoothly upward through an ultra-gradual concave ski-ramp into the towering wall and rolling crest!
  float sinF = max(1e-5, sin(f * 1.5707963));
  float riseCurve = pow(sinF, 2.55);
  float y = oceanSwellY * (1.0 - smoothstep(0.0, 0.12, f)) + peakH * riseCurve;
  // In planar reflection pass, extend the leading toe well below y=0 (scaled with distance!)
  // so ShallowOcean's vertical reflection blur (blurY) NEVER samples bright SkyGargantua underneath the wave base!
  if (uClipWater > 0.5) {
    float reflSkirt = max(28.0, abs(uWaveZ) * 0.075);
    y -= (1.0 - smoothstep(0.0, 0.08, f)) * reflSkirt;
  }
  // Broad sweeping concave apron extending cleanly from uWaveZ back into the curling wall
  float baseSweep = f * 290.0 + pow(max(1e-5, f), 1.55) * 65.0;
  float curlT = max(0.0, (f - 0.44) / 0.56);
  float curlForward = pow(max(1e-5, curlT), 2.05) * uCurl * 155.0;
  float rOffset = baseSweep - curlForward + backT * 145.0;

  // Gentle hooking lip droop at the very crest (kept subtle so the curling edge never folds behind the top ridge)
  float lipDroop = pow(max(1e-5, (f - 0.76) / 0.24), 2.4) * uCurl * 10.0;
  y -= lipDroop;

  // Dynamic 3D liquid shoulders & travelling ridges across the mid-upper wave face (strictly 0 near welded base f < 0.14!)
  float shBase = sin(theta * 14.0 - f * 4.2) * 22.0
               + cos(theta * 29.0 + f * 6.0) * 12.0
               + sin(theta * 58.0 - f * 8.5) * 6.0;
  float shNow  = sin(theta * 14.0 - f * 4.2 + uTime * 0.42) * 22.0
               + cos(theta * 29.0 + f * 6.0 - uTime * 0.68) * 12.0
               + sin(theta * 58.0 - f * 8.5 + uTime * 0.95) * 6.0;
  float faceEnv = smoothstep(0.14, 0.36, f) * (1.0 - smoothstep(0.82, 0.98, f)) * (1.0 - backT);
  rOffset -= (shBase * uIrregularity + (shNow - shBase) * uDeformAmount) * faceEnv;

  // Vertical rolling surge heave across the mid-upper face so deformation reads clearly even head-on
  float vsBase = sin(theta * 10.0 + f * 5.2) * 16.0 + cos(theta * 23.0 - f * 7.8) * 8.5;
  float vsNow  = sin(theta * 10.0 + f * 5.2 - uTime * 0.52) * 16.0 + cos(theta * 23.0 - f * 7.8 + uTime * 0.84) * 8.5;
  float verticalSurge = (vsBase * uIrregularity + (vsNow - vsBase) * uDeformAmount) * faceEnv;
  y += verticalSurge;

  // Continuous back-slope tuck that closes EXACTLY to sea level (y = 0.0) at backT = 1.0 for every wave height
  if (backT > 0.0) {
    float backClose = pow(max(1e-5, backT), 1.05);
    y = mix(y, 0.0, backClose);
  }

  float z = uWaveZ - rOffset;

  return vec3(x, y, z);
}

void main() {
  vec3 pos = evalWave(aGrid);
  vec3 pX = evalWave(aGrid + vec2(0.0018, 0.0));
  vec3 pY = evalWave(aGrid + vec2(0.0, 0.0038));
  vec3 rawCross = cross(pX - pos, pY - pos);
  vec3 n = length(rawCross) > 1e-5 ? normalize(rawCross) : vec3(0.0, 0.8, 0.6);
  // Ensure front face points upward/forward toward player (+Y / +Z)
  vec3 expectDir = normalize(mix(vec3(0.0, 1.0, 0.0), vec3(0.0, 0.0, 1.0), smoothstep(0.02, 0.35, aGrid.y / 0.90)));
  if (dot(n, expectDir) < 0.0 && aGrid.y <= 0.90) n = -n;

  vGrid = aGrid;
  vWorldPos = pos;
  vNormal = n;
  vFaceFrac = clamp(aGrid.y / 0.90, 0.0, 1.0);
  vArcAngle = pos.x / 2800.0;
  vRidgePeak = smoothstep(0.96, 1.10, ridgeHeightMod(vArcAngle * 2.0, uTime, uIrregularity, uDeformAmount));
  vReflProj = uReflMatrix * vec4(pos.x, 0.0, pos.z, 1.0);

  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
}
`;

const WAVE_FRAG = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uCurl;
uniform float uWaveShadow;
uniform float uEclipse;
uniform float uEclipseRim;
uniform float uProgress;
uniform float uFogDensity;
uniform float uClipWater;
uniform float uHasReflTex;
uniform sampler2D uReflectionTex;
uniform vec3 uHorizonColor;
uniform vec3 uGargantuaDir;

varying vec2 vGrid;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec4 vReflProj;
varying float vFaceFrac;
varying float vArcAngle;
varying float vRidgePeak;

${GLSL_NOISE}

// Physically-based GGX microfacet specular (identical to ShallowOcean for seamless ripple glints!)
float wGgxSpec(vec3 N, vec3 V, vec3 L, float rough) {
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

// Identical trochoidal wind-wavelet octave to ShallowOcean so ocean ripples flow seamlessly UP the mega-wave apron!
void addApronWaveOctave(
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
  inout float filteredVar
) {
  float fpX = abs(dot(dPdx, dir));
  float fpY = abs(dot(dPdy, dir));
  float dirFootprint = max(fpX, fpY * 0.85);
  float nyq = exp(-pow(max(1e-5, dirFootprint * freq * 0.38), 1.65));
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
  p -= dir * (dShape * warpAmt * nyq);
}

// Analytic overcast Miller's Planet sky reflection matching ShallowOcean.ts identically
vec3 evalWaveSkyRefl(vec3 R, vec3 horizonCol, vec3 gargDir, float waveShadow, float eclipse) {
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
  // Never draw the hidden back-face flap behind the crest peak (prevents white vertical ribbon above crest)
  if (vGrid.y > 0.902) discard;

  // Option 4 true geometric weld: leading toe is 100% opaque and vertex-locked to ShallowOcean at z = uWaveZ,
  // eliminating the noisy translucent alpha ribbon completely (far flanks still dissolve via farFade/endEdgeFade).
  float edgeAlpha = 1.0;
  vec3 N = normalize(vNormal);
  vec3 toCam = cameraPosition - vWorldPos;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 0.001);

  // Smooth distance & far-flank alpha dissolution in BOTH main pass and planar reflection pass!
  // (Keep edgeAlpha = 1.0 in reflection pass so the near waterline never leaks sky, while far flanks fade smoothly!)
  float farFade = 1.0 - smoothstep(4800.0, 15500.0, dist);
  float endEdgeFade = 1.0 - smoothstep(0.72, 0.985, abs(vGrid.x));
  float finalAlpha = edgeAlpha * farFade * endEdgeFade;
  if (finalAlpha < 0.006) discard;

  // Straight planetary wall tangent frame aligned with +X
  vec3 T = vec3(1.0, 0.0, 0.0);
  vec3 rawB = cross(N, T);
  vec3 B = length(rawB) > 1e-4 ? normalize(rawB) : vec3(0.0, 1.0, 0.0);
  T = normalize(cross(B, N));

  // Smooth apron-to-wall transition masks driven by BOTH face fraction and geometric slope (N.y):
  // Once the wave tilts upward off the flat ocean plane, xz-mapped shallow wavelets compress vertically
  // and cause bright horizontal Fresnel flecks — so fade them out smoothly with slope!
  float slopeFlat = smoothstep(0.68, 0.97, N.y);
  float wallBlend = smoothstep(0.04, 0.32, vFaceFrac);
  float apronMask = (1.0 - smoothstep(0.03, 0.22, vFaceFrac)) * slopeFlat;

  // --- IDENTICAL SHALLOW-OCEAN TROCHOIDAL RIPPLES & BREAKUP FLOWING CONTINUOUSLY UP THE CONCAVE APRON! ---
  vec2 apronGrad = vec2(0.0);
  vec2 apronMicroGrad = vec2(0.0);
  float apronH = 0.0;
  float apronVar = 0.0;
  if (apronMask > 0.005) {
    // Include vertical dY change so Nyquist anti-aliasing does NOT underestimate footprint on the rising wall!
    vec2 dPdx = clamp(vec2(dFdx(vWorldPos.x), max(abs(dFdx(vWorldPos.z)), abs(dFdx(vWorldPos.y)) * 0.85)), vec2(-18.0), vec2(18.0));
    vec2 dPdy = clamp(vec2(dFdy(vWorldPos.x), max(abs(dFdy(vWorldPos.z)), abs(dFdy(vWorldPos.y)) * 0.85)), vec2(-18.0), vec2(18.0));
    float drawDrift = uTime * (0.16 + uProgress * 0.60);
    vec2 flow = vec2(uTime * 0.04, -drawDrift);
    float gustRaw = (wGnoise(vWorldPos.xz * 0.055 + vec2(uTime * 0.03, -uTime * 0.06)) - 0.5) * 2.0;
    float gustFine = (wGnoise(vWorldPos.xz * 0.19 - vec2(uTime * 0.06, uTime * 0.09)) - 0.5) * 2.0;
    float gustMod = clamp(0.86 + gustRaw * 0.26 + gustFine * 0.15, 0.56, 1.32);
    vec2 macroWarp = vec2(
      (wGnoise(vWorldPos.xz * 0.22 + vec2(1.7, -uTime * 0.08)) - 0.5) * 2.0,
      (wGnoise(vWorldPos.xz * 0.22 + vec2(-4.3, uTime * 0.07)) - 0.5) * 2.0
    );
    vec2 p = vWorldPos.xz + flow + macroWarp * 0.96;

    // All 9 wavelets matching ShallowOcean.ts -> ripples continue uninterrupted up the wave!
    addApronWaveOctave(p, normalize(vec2( 0.22,  0.975)),  1.02, 0.040, 1.38, 0.4, 0.20, dPdx, dPdy, gustMod, apronGrad, apronH, apronVar);
    addApronWaveOctave(p, normalize(vec2(-0.42,  0.908)),  1.72, 0.035, 1.85, 2.1, 0.18, dPdx, dPdy, gustMod, apronGrad, apronH, apronVar);
    addApronWaveOctave(p, normalize(vec2( 0.54,  0.842)),  2.78, 0.031, 2.40, 4.7, 0.15, dPdx, dPdy, gustMod, apronGrad, apronH, apronVar);
    addApronWaveOctave(p, normalize(vec2(-0.24,  0.971)),  4.20, 0.026, 2.98, 1.3, 0.13, dPdx, dPdy, gustMod, apronGrad, apronH, apronVar);
    addApronWaveOctave(p, normalize(vec2( 0.68,  0.733)),  6.25, 0.020, 3.65, 5.2, 0.10, dPdx, dPdy, gustMod, apronGrad, apronH, apronVar);
    addApronWaveOctave(p, normalize(vec2(-0.62,  0.785)),  9.15, 0.0155, 4.38, 3.6, 0.08, dPdx, dPdy, gustMod, apronGrad, apronH, apronVar);
    addApronWaveOctave(p, normalize(vec2( 0.34,  0.940)), 13.40, 0.0112, 5.18, 0.9, 0.05, dPdx, dPdy, gustMod, apronGrad, apronH, apronVar);
    addApronWaveOctave(p, normalize(vec2(-0.74,  0.673)), 19.20, 0.0078, 6.10, 2.8, 0.03, dPdx, dPdy, gustMod, apronGrad, apronH, apronVar);
    addApronWaveOctave(p, normalize(vec2( 0.45,  0.893)), 27.50, 0.0055, 7.20, 4.1, 0.02, dPdx, dPdy, gustMod, apronGrad, apronH, apronVar);

    // Anisotropic choppy wavelet breakup matching ShallowOcean.ts
    float fpAniso1 = max(length(dPdx * vec2(1.25, 2.65)), length(dPdy * vec2(1.25, 2.65)) * 0.72);
    float nyqCap1 = exp(-pow(max(1e-5, fpAniso1 * 0.25), 1.45));
    if (nyqCap1 > 0.015) {
      vec2 s1 = vec2(1.25, 2.65);
      vec3 n1 = wGnoiseGrad(vWorldPos.xz * s1 + vec2(uTime * 0.28, -uTime * 0.88) + apronGrad * 0.30);
      float ridgeSign = n1.x >= 0.0 ? 1.0 : -1.0;
      apronGrad += n1.yz * s1 * (0.125 * gustMod * nyqCap1) - ridgeSign * n1.yz * s1 * (0.048 * gustMod * nyqCap1);
      apronH += n1.x * 0.036 * nyqCap1;
    }
    apronVar += (1.0 - nyqCap1) * 0.046;

    float fpAniso2 = max(length(dPdx * vec2(3.1, 6.2)), length(dPdy * vec2(3.1, 6.2)) * 0.72);
    float nyqCap2 = exp(-pow(max(1e-5, fpAniso2 * 0.27), 1.45));
    if (nyqCap2 > 0.015) {
      vec2 s2 = vec2(3.1, 6.2);
      vec3 n2 = wGnoiseGrad(vWorldPos.xz * s2 + vec2(-uTime * 0.52, -uTime * 1.45));
      vec2 g2 = n2.yz * s2 * (0.046 * gustMod * nyqCap2);
      float microFade = 1.0 - smoothstep(0.03, 0.14, vFaceFrac);
      apronGrad += g2 * 0.82 * microFade;
      apronMicroGrad += g2 * 1.15 * microFade;
      apronH += n2.x * 0.015 * nyqCap2;
    }
    apronVar += (1.0 - nyqCap2) * 0.040;

    float gl = length(apronGrad);
    if (gl > 0.92) apronGrad *= (0.92 / gl);
    // Distance & slope anti-aliasing fade prevents distant horizontal wavelet stippling
    float distAntialias = 1.0 - smoothstep(90.0, 420.0, dist);
    apronGrad *= distAntialias * apronMask;
    apronMicroGrad *= distAntialias * apronMask;
    apronH *= distAntialias * apronMask;
  }
  float subRough = clamp(sqrt(apronVar) * 0.42, 0.0, 0.38);

  // --- MULTI-SCALE CHURNING OCEAN WALL TEXTURE ---
  float archLean = pow(max(1e-5, vFaceFrac), 1.25) * 4.2 + sin(vArcAngle * 5.2 + 0.6) * 1.2;
  float flowU = vArcAngle * 40.0 - archLean;
  float flowV = vFaceFrac * 4.2 - uTime * (0.045 + uProgress * 0.090);

  float warpA = wFbm3(vec2(flowU * 0.24, flowV * 0.45 + 1.3)) - 0.5;
  float warpB = wFbm3(vec2(vArcAngle * 42.0 + 3.7, vFaceFrac * 6.5 - uTime * 0.05)) - 0.5;
  vec2 warpedFlow = vec2(flowU + warpA * 2.2 + warpB * 0.62, flowV + warpA * 0.48 + warpB * 0.22);

  float macroFold = wFbm3(vec2(warpedFlow.x * 0.24, warpedFlow.y * 0.72));

  vec2 chopCoord = vec2(vArcAngle * 74.0 + warpA * 4.6, vFaceFrac * 22.0 - uTime * (0.14 + uProgress * 0.20));
  float wallChop1 = wFbm4(chopCoord);
  float wallChop2 = wRidged3(chopCoord * vec2(1.55, 1.55) + vec2(warpB * 2.2, -uTime * 0.08));

  float primaryChute = wRidged3(vec2(warpedFlow.x * 1.18, warpedFlow.y * 0.50));
  float fineVeins    = wRidged3(vec2(warpedFlow.x * 3.10 + warpB * 1.1, warpedFlow.y * 0.78 - uTime * 0.03));

  float nearFade = 1.0 - smoothstep(650.0, 2600.0, dist);
  float microChop = wRidged3(vec2(vArcAngle * 195.0 + warpB * 4.2, vFaceFrac * 56.0 - uTime * 0.24));

  float eX = 0.048;
  float eY = 0.036;
  float mU = (wFbm3(vec2((warpedFlow.x + eX) * 0.24, warpedFlow.y * 0.72)) - macroFold) * 4.8;
  float mV = (wFbm3(vec2(warpedFlow.x * 0.24, (warpedFlow.y + eY) * 0.72)) - macroFold) * 3.5;
  float chU = (wFbm4(chopCoord + vec2(0.065, 0.0)) - wallChop1) * 5.8;
  float chV = (wFbm4(chopCoord + vec2(0.0, 0.065)) - wallChop1) * 5.4;
  float crU = (wRidged3(chopCoord * vec2(1.55, 1.55) + vec2(warpB * 2.2 + 0.05, -uTime * 0.08)) - wallChop2) * 3.0;
  float crV = (wRidged3(chopCoord * vec2(1.55, 1.55) + vec2(warpB * 2.2, -uTime * 0.08 + 0.05)) - wallChop2) * 2.8;

  float detailGain = mix(0.66, 1.02, nearFade);
  // Apply ShallowOcean's exact gradient (-grad.x along T, -grad.y along B) on the concave apron,
  // smoothly morphing into colossal wall normals as the slope steepens!
  float wallNT = (mU + (chU + crU) * detailGain) * 0.40 * wallBlend - apronGrad.x * apronMask;
  float wallNB = (mV + (chV + crV) * detailGain) * 0.34 * wallBlend + apronGrad.y * apronMask;
  N = normalize(N + T * wallNT + B * wallNB);

  // --- DYNAMIC PELAGIC WAVE WALL PALETTE (approaching sunlit teal -> backlit emerald-jade -> looming abyssal shadow) ---
  // Note: oceanBase (vFaceFrac < 0.12) stays 100% identical to ShallowOcean.ts so the waterline seam is invisible!
  float gargVis = clamp(1.0 - uEclipse, 0.0, 1.0);
  float wallEclipseState = clamp(uEclipse * 0.65 + uWaveShadow * 0.35, 0.0, 1.0);
  float curlDeep = smoothstep(0.32, 1.0, uCurl);

  vec3 oceanBase  = mix(vec3(0.011, 0.022, 0.032), vec3(0.006, 0.013, 0.019), uWaveShadow * 0.60);
  vec3 abyssTeal  = mix(vec3(0.012, 0.030, 0.038), vec3(0.005, 0.014, 0.022), wallEclipseState);
  vec3 midPelagic = mix(vec3(0.030, 0.062, 0.070), vec3(0.011, 0.028, 0.038), wallEclipseState);
  vec3 upperSunlit  = vec3(0.070, 0.120, 0.122);
  vec3 upperBacklit = vec3(0.048, 0.132, 0.124);
  vec3 upperLooming = vec3(0.028, 0.064, 0.076);
  vec3 upperTrans = mix(upperSunlit, upperLooming, wallEclipseState);
  upperTrans = mix(upperTrans, upperBacklit, uEclipseRim * 0.72);

  vec3 wallBody = mix(abyssTeal, midPelagic, smoothstep(0.12, 0.58, vFaceFrac));
  wallBody = mix(wallBody, upperTrans, smoothstep(0.46, 0.92, vFaceFrac) * (0.34 + 0.66 * macroFold));

  // Matching trough AO on apron (identical to ShallowOcean!) -> sculptural liquid relief on wall
  float apronTroughAO = mix(0.56, 1.15, smoothstep(-0.075, 0.085, apronH));
  float wallRelief = mix(0.54, 1.44, macroFold * 0.34 + wallChop1 * 0.34 + wallChop2 * 0.20 + primaryChute * 0.12);
  vec3 col = mix(oceanBase * apronTroughAO, wallBody * wallRelief, wallBlend);

  // Dynamic directional lighting & curling-overhang self-shadowing across the steep wave wall
  vec3 LskyWall = normalize(vec3(uGargantuaDir.x * 0.45, 0.72, 0.62));
  float diff = clamp(dot(N, LskyWall), 0.14, 1.0);
  float litContrast = mix(mix(0.62, 1.45, diff), mix(0.38, 1.12, diff), wallEclipseState);
  // Concave hollow under the forward-curling lip plunges into deeper self-shadow as the wave towers overhead & eclipses Gargantua
  float hollowBand = smoothstep(0.18, 0.46, vFaceFrac) * (1.0 - smoothstep(0.74, 0.95, vFaceFrac));
  float overhangShadow = 1.0 - hollowBand * (uEclipse * 0.40 + curlDeep * 0.24);
  col *= mix(1.0, litContrast * overhangShadow, wallBlend);

  // Subtle warm top-grazing Gargantua scatter on the distant/unoccluded front face — vanishes cleanly on eclipse!
  vec3 viewHoriz = normalize(vec3(-V.x, 0.0, -V.z) + vec3(0.0, 0.0, 1e-5));
  vec3 gargHoriz = normalize(vec3(uGargantuaDir.x, 0.0, uGargantuaDir.z));
  float gargAlign = pow(clamp(dot(viewHoriz, gargHoriz), 1e-5, 1.0), 2.5);
  float gargCoronaAlign = pow(clamp(dot(viewHoriz, gargHoriz), 1e-5, 1.0), 16.0);
  float azimGlowFog = pow(clamp(dot(viewHoriz, gargHoriz), 1e-5, 1.0), 4.0);

  float frontWarmMask = smoothstep(0.34, 0.90, vFaceFrac) * diff * gargVis;
  col += vec3(0.042, 0.036, 0.025) * frontWarmMask * (0.45 + 0.55 * gargAlign) * wallBlend;

  // --- UNIFIED PHYSICAL FRESNEL REFLECTION (ZERO BRIGHT HORIZON LEAK AT WAVE BASE!) ---
  float NdotV = clamp(dot(N, V), 0.001, 0.9999);
  vec3 R = reflect(-V, N);
  if (R.y < 0.012) {
    R.y = abs(R.y) * 0.35 + 0.018;
    R = normalize(R);
  }
  // Sample the exact same real-time planar reflection & analytic sky reflection as ShallowOcean.ts!
  // Guard against sampling uReflectionTex during the reflection pass (uClipWater > 0.5) to avoid feedback loops.
  vec3 skyReflApron = evalWaveSkyRefl(R, uHorizonColor, uGargantuaDir, uWaveShadow, uEclipse);
  vec3 apronRefl = skyReflApron;
  if (uClipWater < 0.5 && uHasReflTex > 0.5 && apronMask > 0.005) {
    // Use ONLY the smooth apron wavelet normal (NEVER noisy wallChop N!) to avoid salt-and-pepper UV jitter!
    vec2 baseReflUv = vReflProj.xy / max(vReflProj.w, 0.0001);
    float distChop = mix(1.0, 0.90, smoothstep(25.0, 260.0, dist));
    float reflApronW = 1.0 - smoothstep(0.02, 0.20, vFaceFrac);
    vec2 smoothNxz = clamp(-apronGrad * 0.55, vec2(-0.28), vec2(0.28));
    vec2 reflOffset = vec2(smoothNxz.x * 0.042, smoothNxz.y * 0.115) * distChop * reflApronW;
    vec2 reflCenter = clamp(baseReflUv + reflOffset, 0.003, 0.997);
    float blurY = (0.006 + subRough * 0.040 + smoothstep(28.0, 220.0, dist) * 0.020);
    vec3 rC = texture2D(uReflectionTex, reflCenter).rgb;
    vec3 rU = texture2D(uReflectionTex, clamp(reflCenter + vec2(0.0, blurY), 0.003, 0.997)).rgb;
    vec3 rD = texture2D(uReflectionTex, clamp(reflCenter - vec2(0.0, blurY), 0.003, 0.997)).rgb;
    vec3 planarRefl = rC * 0.44 + (rU + rD) * 0.28;

    // Exact same foot blend weights as ShallowOcean.ts at distToWave = 0 (waveFootProx = 1.0),
    // smoothly handing off to skyReflApron as the wall curves upward out of the y=0 plane.
    float planarLum = dot(planarRefl, vec3(0.2126, 0.7152, 0.0722));
    float skyLum = dot(skyReflApron, vec3(0.2126, 0.7152, 0.0722));
    vec3 gDirN = normalize(uGargantuaDir);
    float inBhVoidCone = pow(clamp(dot(R, gDirN), 1e-5, 1.0), 18.0) * gargVis;
    float waveReflDark = smoothstep(skyLum * 0.85, skyLum * 0.35, planarLum) * (1.0 - inBhVoidCone * 0.65);
    float skyFacetBlend = clamp(0.38 + smoothstep(0.06, 0.36, R.y) * 0.28 + smoothstep(42.0, 220.0, dist) * 0.24 + inBhVoidCone * 0.42, 0.0, 0.84);
    skyFacetBlend *= 0.06 * (1.0 - waveReflDark * 0.75);
    vec3 toeRefl = mix(planarRefl, skyReflApron, skyFacetBlend);
    apronRefl = mix(skyReflApron, toeRefl, reflApronW);
    apronRefl *= mix(1.0, 0.90, (0.45 + 0.55 * uWaveShadow) * reflApronW);
  } else {
    vec3 darkWallRefl = mix(vec3(0.015, 0.034, 0.042), vec3(0.030, 0.056, 0.064), smoothstep(0.05, 0.60, R.y));
    vec3 zenithMuted = mix(vec3(0.055, 0.078, 0.098), vec3(0.035, 0.052, 0.068), uWaveShadow * 0.55);
    apronRefl = mix(darkWallRefl, zenithMuted, smoothstep(0.32, 0.85, R.y) * 0.55);
  }
  // Identical wavelet-crest exposure modulation right at the toe, smoothly neutralized as wall climbs!
  apronRefl *= mix(1.0, mix(0.68, 1.16, smoothstep(-0.08, 0.08, apronH)), apronMask);

  float oceanFresnel = clamp(0.022 + 0.96 * pow(max(1e-5, 1.0 - NdotV), 4.4), 0.022, 0.975);
  oceanFresnel *= mix(1.0, 0.88, subRough * 2.0);

  float wallFresnel = pow(max(1e-5, 1.0 - NdotV), 3.0) * (0.18 + 0.20 * vFaceFrac);
  vec3 wallReflClear   = mix(vec3(0.16, 0.24, 0.28), uHorizonColor * 0.92, 0.38);
  vec3 wallReflEclipse = mix(vec3(0.065, 0.120, 0.155), uHorizonColor * 0.54, 0.26);
  vec3 wallSkyRefl = mix(wallReflClear, wallReflEclipse, wallEclipseState);
  // Keep very top rolling lip catching cool zenith overcast sheen even during total eclipse
  wallSkyRefl = mix(wallSkyRefl, vec3(0.16, 0.23, 0.27), smoothstep(0.76, 0.98, vFaceFrac) * 0.35);

  vec3 reflCol = mix(apronRefl, wallSkyRefl, wallBlend);
  float reflAmt = mix(oceanFresnel, wallFresnel, wallBlend);
  col = mix(col, reflCol, reflAmt);

  // --- IDENTICAL GGX RIPPLE SPECULAR FLOWING FROM OCEAN RIGHT UP THE CONCAVE APRON! ---
  vec3 Nmicro = normalize(N - T * (apronMicroGrad.x * 0.85 * apronMask) + B * (apronMicroGrad.y * 0.85 * apronMask));
  float grazingDamp = smoothstep(0.004, 0.048, NdotV);
  float eclipseClear = pow(gargVis, 1.35);
  float rBroad = clamp(0.24 + subRough * 0.62, 0.18, 0.50);
  float rMid   = clamp(0.078 + subRough * 0.38, 0.062, 0.28);
  float toeSparkleFade = 1.0 - smoothstep(0.02, 0.12, vFaceFrac);
  float rSharp = clamp(0.075 + subRough * 0.45, 0.068, 0.28);
  vec3 Lcorridor = normalize(vec3(uGargantuaDir.x, max(uGargantuaDir.y * 0.92, 0.15), uGargantuaDir.z));
  // Matches ShallowOcean's sunVis right at distToWave = 0, then fades naturally as wall curves steep!
  float apronSunVis = (1.0 - uWaveShadow * 0.65) * (1.0 - (0.55 + 0.42 * uWaveShadow)) * apronMask * mix(0.35, 1.0, grazingDamp) * eclipseClear;
  float corrBroad = min(wGgxSpec(N, V, Lcorridor, rBroad), 3.4) * 0.155;
  float corrMid   = min(wGgxSpec(N, V, Lcorridor, rMid), 6.0) * 0.115;
  float corrMicro = min(wGgxSpec(Nmicro, V, Lcorridor, rSharp), 10.0) * 0.060 * (1.0 - smoothstep(22.0, 210.0, dist)) * toeSparkleFade;
  vec3 glintChampagne = vec3(1.00, 0.91, 0.74);
  vec3 glintSparkle   = vec3(1.00, 0.97, 0.90);
  col += (glintChampagne * (corrBroad + corrMid * 0.80) + glintSparkle * (corrMid * 0.20 + corrMicro)) * (0.28 + 0.72 * oceanFresnel) * apronSunVis;

  vec3 LskyOcean = normalize(vec3(uGargantuaDir.x * 0.30, 0.44, uGargantuaDir.z * 0.72));
  float skyGlint = min(wGgxSpec(N, V, LskyOcean, clamp(0.16 + subRough * 0.44, 0.14, 0.42)), 4.2) * 0.050;
  float skyMicro = min(wGgxSpec(Nmicro, V, LskyOcean, clamp(0.085 + subRough * 0.35, 0.075, 0.28)), 8.0) * 0.024 * (1.0 - smoothstep(14.0, 130.0, dist)) * toeSparkleFade;
  col += vec3(0.84, 0.90, 0.94) * (skyGlint + skyMicro) * (0.30 + 0.70 * oceanFresnel) * (1.0 - uWaveShadow * 0.42) * 0.08 * grazingDamp * apronMask * eclipseClear;

  // Wet crisp specular glints dancing across choppy wave-face ridges & breaking chutes (fades when eclipsed)
  vec3 Lspec = normalize(uGargantuaDir + vec3(0.0, 0.26, 0.74));
  vec3 H = normalize(Lspec + V);
  float NdotH = max(1e-5, dot(N, H));
  float specBroad = pow(NdotH, 24.0) * (0.07 + wallChop1 * 0.14);
  float specCrisp = pow(NdotH, 64.0) * (0.12 + wallChop2 * 0.28 + microChop * 0.14 * nearFade * smoothstep(0.24, 0.56, vFaceFrac));
  vec3 wallSpecCol = mix(vec3(0.68, 0.80, 0.88), vec3(0.92, 0.93, 0.90), gargVis);
  col += wallSpecCol * (specBroad + specCrisp) * smoothstep(0.18, 0.95, vFaceFrac) * (1.0 - uWaveShadow * 0.40) * mix(0.16, 1.0, gargVis);

  // Translucent emerald-jade subsurface backlighting through the thin upper crest:
  // Peaks vividly when Gargantua passes behind the upper wall (uEclipseRim), then narrows to the thin tip once deeply eclipsed!
  float sssLowEdge = mix(0.54, 0.72, uEclipse * (1.0 - uEclipseRim * 0.65));
  float sssBand = smoothstep(sssLowEdge, 0.94, vFaceFrac) * (1.0 - smoothstep(0.94, 1.0, vFaceFrac));
  vec3 sssCol = mix(vec3(0.032, 0.135, 0.138), vec3(0.095, 0.215, 0.185), gargAlign);
  float sssStrength = (0.52 + uProgress * 0.42) * mix(0.45, 1.0, gargVis) + uEclipseRim * (0.95 + 0.85 * gargAlign);
  col += sssCol * sssBand * (0.35 + wallChop1 * 0.35 + primaryChute * 0.30) * sssStrength;

  // Dramatic backlit silver-champagne eclipse corona rim along the breaking lip right where Gargantua is grazed
  float eclipseRimBand = smoothstep(0.84, 0.985, vFaceFrac) * (1.0 - smoothstep(0.985, 1.0, vFaceFrac));
  col += vec3(1.00, 0.89, 0.68) * eclipseRimBand * (0.28 * gargAlign + 0.92 * gargCoronaAlign) * uEclipseRim * 0.95;

  // --- ORGANIC BROKEN CURVED FOAM VEINS & RAGGED BREAKING CREST FROTH ---
  float lacyBreakup = smoothstep(0.36, 0.86, wallChop1 * 0.44 + wallChop2 * 0.32 + microChop * 0.30);
  float veinCore = pow(clamp(fineVeins * (0.50 + 0.50 * primaryChute), 1e-5, 1.0), 4.4);
  float veinEnv = smoothstep(0.24, 0.50, vFaceFrac) * (1.0 - smoothstep(0.86, 0.99, vFaceFrac));
  float sweepVeins = smoothstep(0.22, 0.76, veinCore) * lacyBreakup * veinEnv * (0.16 + 0.14 * wallChop2);

  // Turbulent frothy breaking whitewater crest
  float crestTurb = wFbm4(vec2(vArcAngle * 46.0 + warpA * 2.8, vFaceFrac * 12.0 - uTime * 0.08));
  float crestBand = smoothstep(0.72 + (crestTurb - 0.5) * 0.16, 0.96, vFaceFrac);
  float crestFroth = crestBand * smoothstep(0.26, 0.78, crestTurb * 0.46 + wallChop2 * 0.34 + microChop * 0.28) * (0.54 + 0.22 * vRidgePeak + uProgress * 0.18);

  // Cascading spindrift whitewater tongues tearing down the upper-mid face
  float spindrift = pow(clamp(wallChop2 * fineVeins, 1e-5, 1.0), 2.8) * smoothstep(0.46, 0.95, vFaceFrac) * lacyBreakup * (0.15 + uProgress * 0.26);

  float totalFoam = clamp(sweepVeins + crestFroth + spindrift, 0.0, 0.86);
  // Mid-wall foam darkens into shadowed slate once eclipsed/curling, while the top breaking lip catches zenith & eclipse rim light
  float foamEclipseShade = wallEclipseState * mix(0.68, 0.34, crestBand);
  vec3 foamCol = mix(vec3(0.82, 0.86, 0.88), vec3(0.34, 0.43, 0.52), foamEclipseShade);
  foamCol += vec3(0.16, 0.13, 0.085) * gargAlign * crestBand * (gargVis * 0.65 + uEclipseRim * 1.15);
  col = mix(col, foamCol, totalFoam);

  // --- EXACT ATMOSPHERIC PERSPECTIVE (IDENTICAL TO ShallowOcean.ts -> SEAMLESS WATERLINE!) ---
  vec3 fogCol = mix(uHorizonColor, uHorizonColor * vec3(0.68, 0.74, 0.81), uWaveShadow * 0.52);
  fogCol += vec3(0.10, 0.085, 0.062) * azimGlowFog * (1.0 - uWaveShadow * 0.55) * gargVis;

  // Soft backlit misty feathering along the breaking crest rim (broken by turbulence to avoid flat white band)
  float crestMistRim = smoothstep(0.86 - (crestTurb - 0.5) * 0.10, 1.0, vFaceFrac);
  float crestBreakup = smoothstep(0.20, 0.85, crestTurb * 0.62 + wallChop1 * 0.38);
  float crestSkyBlend = crestMistRim * crestBreakup * mix(0.24, 0.06, smoothstep(0.15, 0.85, uProgress));
  vec3 crestRimMist = mix(fogCol * 0.88, fogCol + vec3(0.10, 0.085, 0.065) * (gargVis * 0.45 + uEclipseRim * 0.85), gargAlign);
  col = mix(col, crestRimMist, clamp(crestSkyBlend, 0.0, 0.26));

  // Distance-accurate aerial perspective:
  // Concave ocean apron matches ShallowOcean's EXACT fog density (100% seamless RGB handoff!)
  // In the planar reflection pass (uClipWater > 0.5), skip double-fogging since ShallowOcean applies horizonFog!
  float oceanFogAmt = 1.0 - exp(-pow(max(1e-5, dist * uFogDensity), 1.38));
  float fogScale = mix(0.48, 0.28, smoothstep(0.40, 0.95, uProgress));
  // Boost aerial perspective smoothly past 3.2km so far flanks fade deeply into horizon haze before reaching mesh edge
  float farBoost = mix(1.0, 1.95, smoothstep(3200.0, 9500.0, dist));
  float wallFogAmt = 1.0 - exp(-pow(max(1e-5, dist * uFogDensity * fogScale * farBoost), 1.42));
  float distCap = mix(0.78, 1.0, smoothstep(3000.0, 7200.0, dist));
  float distFog = mix(oceanFogAmt, clamp(wallFogAmt, 0.0, distCap), smoothstep(0.14, 0.58, vFaceFrac));
  if (uClipWater > 0.5) {
    // Near-center reflection stays dark (ShallowOcean applies foreground fog),
    // while far flanks fog naturally so foreground water never reflects an un-fogged distant cliff!
    float reflFogKeep = smoothstep(2200.0, 6200.0, dist);
    distFog *= mix(0.12, 1.0, reflFogKeep);
  }
  col = mix(col, fogCol, clamp(distFog, 0.0, 1.0));

  gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(8.0)), finalAlpha);
}
`;

// Volumetric wind-sheared crest spindrift plumes & delicate low-lying base sea-spray wisps
const MIST_VERT = /* glsl */ `
attribute vec4 aInstance; // x: arcNorm, y: isCrest, z: phase, w: spread
uniform float uTime;
uniform float uHeight;
uniform float uCurl;
uniform float uDeformAmount;
uniform float uIrregularity;
uniform float uWaveZ;
uniform float uClipWater;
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
    // Wind-blown spindrift mist plumes drifting softly off the monumental wave crest
    float zCrest = uWaveZ - (355.0 - uCurl * 72.0 + cycle * 110.0);
    float peakBoost = smoothstep(0.96, 1.10, ridge);
    center = vec3(
      xPos,
      uHeight * ridge * (0.94 + spread * 0.08) + cycle * 34.0,
      zCrest
    );
    scale = 110.0 + spread * 155.0 + cycle * 50.0;
    vAlpha = fadeLife * (0.042 + peakBoost * 0.070 + uProgress * 0.058);
  } else {
    // Distant-only delicate horizon wisps — completely faded out when wave is close so ZERO pale seam band forms!
    float zBase = uWaveZ - (-25.0 + spread * 75.0 - cycle * 20.0);
    center = vec3(
      xPos,
      6.0 + spread * 22.0 + cycle * 10.0,
      zBase
    );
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

${GLSL_NOISE}

void main() {
  vec2 c = vUv - 0.5;
  float d = length(c);
  if (d >= 0.485) discard;
  float radial = pow(max(1e-5, 1.0 - smoothstep(0.02, 0.49, d)), 2.6);
  float cloud = wFbm3(vUv * vec2(3.6, 2.8) + vec2(vSeed * 7.3, vSeed * 4.1));
  float alpha = radial * smoothstep(0.26, 0.82, cloud) * vAlpha;

  float gargTheta = atan(uGargantuaDir.x, -uGargantuaDir.z);
  float gargDelta = (vArcAngle - gargTheta) / 0.28;
  float gargMatch = exp(-(gargDelta * gargDelta));
  float mistShade = clamp(uWaveShadow * 0.62 + uEclipse * 0.38, 0.0, 1.0);

  // Harmonized luminous spindrift mist that catches golden backlit corona during partial eclipse
  // and cools into brooding storm mist once Gargantua is buried behind the wave wall
  vec3 baseMist = mix(uHorizonColor * 0.94, uHorizonColor * vec3(0.60, 0.68, 0.77), mistShade * 0.55);
  vec3 crestMist = mix(uHorizonColor * 1.05, uHorizonColor * vec3(0.66, 0.74, 0.82), mistShade * 0.50);
  vec3 col = mix(baseMist, crestMist, vIsCrest * 0.65 + smoothstep(0.20, 0.85, vUv.y) * 0.35);
  col += vec3(0.28, 0.22, 0.14) * gargMatch * vIsCrest * uEclipseRim;
  gl_FragColor = vec4(col, alpha);
}
`;

/** Exact JS mirror of RIDGE_MOD_GLSL so geometric Gargantua eclipse matches the rendered crest pixel-for-pixel. */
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

const WAVE_WIRE_FRAG = /* glsl */ `
precision lowp float;
void main() {
  gl_FragColor = vec4(0.32, 0.90, 0.78, 1.0);
}
`;

export class MegaWave {
  public readonly group = new THREE.Group();
  public readonly mainMesh: THREE.Mesh;
  public readonly wireMaterial: THREE.ShaderMaterial;
  public readonly mistMesh: THREE.InstancedMesh;
  public readonly uniforms: Record<string, THREE.IUniform>;
  public waveZ = WAVE_START_Z;
  public baseHeight = DEFAULT_WAVE_HEIGHT;
  public currentHeight = DEFAULT_WAVE_HEIGHT;
  public deformAmount = DEFAULT_WAVE_DEFORM;
  public irregularity = DEFAULT_WAVE_IRREGULARITY;
  public shadowFactor = 0;
  /** 0 = Gargantua fully visible above wave crest, 1 = wave crest completely eclipses Gargantua */
  public eclipseFactor = 0;
  /** 0..1 grazing corona rim intensity peaking during partial eclipse */
  public eclipseRim = 0;
  private currentCurl = 0.28;

  constructor() {
    const geo = this.buildWaveGrid(420, 128);

    this.uniforms = {
      uTime: { value: 0 },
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
      uReflectionTex: { value: null },
      uReflMatrix: { value: new THREE.Matrix4() },
      uHorizonColor: { value: SKY_HORIZON_COLOR.clone() },
      uGargantuaDir: { value: GARGANTUA_DIR.clone() },
    };

    const mat = new THREE.ShaderMaterial({
      vertexShader: WAVE_VERT,
      fragmentShader: WAVE_FRAG,
      uniforms: this.uniforms,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: true,
      fog: false,
    });
    this.wireMaterial = new THREE.ShaderMaterial({
      vertexShader: WAVE_VERT,
      fragmentShader: WAVE_WIRE_FRAG,
      uniforms: this.uniforms,
      side: THREE.DoubleSide,
      wireframe: true,
      transparent: false,
      depthWrite: true,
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
      // Gently concentrate vertical subdivisions near the concave ocean apron for silky curvature
      const t = j / segY;
      const v = Math.pow(t, 1.15);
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

  public bindReflection(reflectionTex: THREE.Texture, reflMatrix: THREE.Matrix4): void {
    this.uniforms.uReflectionTex.value = reflectionTex;
    this.uniforms.uReflMatrix.value = reflMatrix;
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

  /**
   * Exact geometric line-of-sight eclipse test:
   * Intersects the ray from observerPos toward GARGANTUA_DIR with the curved wave crest arc,
   * evaluates the exact ridge height at that azimuth, and compares elevation angles against
   * Gargantua's luminous disk angular span.
   */
  private computeGargantuaEclipse(observerPos: THREE.Vector3, time: number): void {
    // Crest peak sits at f = 1.0 (s = 0.90) in WAVE_VERT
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
    // Gargantua luminous accretion ring spans roughly [GARG_ELEV - 0.052, GARG_ELEV + 0.036] rad
    this.eclipseFactor = clamp(smoothstep(GARG_ELEV_RAD - 0.052, GARG_ELEV_RAD + 0.036, crestElev), 0, 1);
    // Corona rim glow peaks sharply during partial eclipse as crest grazes the bright lensed ring
    const rimDelta = (crestElev - (GARG_ELEV_RAD - 0.008)) / 0.046;
    this.eclipseRim = Math.exp(-rimDelta * rimDelta);
  }

  public update(
    time: number,
    timeRemaining: number,
    observerPos?: THREE.Vector3,
    totalDuration = TOTAL_MISSION_TIME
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

    this.computeGargantuaEclipse(observerPos ?? new THREE.Vector3(0, 1.6, 0), time);

    this.uniforms.uTime.value = time;
    this.uniforms.uWaveZ.value = this.waveZ;
    this.uniforms.uHeight.value = this.currentHeight;
    this.uniforms.uCurl.value = curl;
    this.uniforms.uDeformAmount.value = this.deformAmount;
    this.uniforms.uIrregularity.value = this.irregularity;
    this.uniforms.uWaveShadow.value = this.shadowFactor;
    this.uniforms.uEclipse.value = this.eclipseFactor;
    this.uniforms.uEclipseRim.value = this.eclipseRim;
    this.uniforms.uProgress.value = progress;
  }

  public dispose(): void {
    this.mainMesh.geometry.dispose();
    (this.mainMesh.material as THREE.Material).dispose();
    this.wireMaterial.dispose();
    this.mistMesh.geometry.dispose();
    (this.mistMesh.material as THREE.Material).dispose();
  }
}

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
float ridgeHeightMod(float ang, float t) {
  // Monumental planetary tidal ridge with balanced, natural low-amplitude undulation
  // (organic sweeping silhouette without excessive roller-coaster humps or flat pipe edges)
  float r = 0.97;
  r += 0.064 * sin(ang * 1.80 + 0.75 + t * 0.010);
  r += 0.036 * cos(ang * 3.85 - 1.35 - t * 0.016);
  r += 0.021 * sin(ang * 8.00 + 2.10 + t * 0.026);
  r += 0.012 * cos(ang * 16.2 - 0.85 - t * 0.040);
  r += 0.007 * sin(ang * 31.5 + 1.45 + t * 0.058);
  return clamp(r, 0.82, 1.14);
}
`;

const WAVE_VERT = /* glsl */ `
precision highp float;

attribute vec2 aGrid; // x: -1..1 across planetary wrap arc, y: 0..1 leading toe to crest/back

uniform float uTime;
uniform float uHeight;
uniform float uCurl;
uniform float uWaveZ;
uniform float uClipWater;

varying vec2 vGrid;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vFaceFrac;
varying float vArcAngle;
varying float vRidgePeak;

${RIDGE_MOD_GLSL}

vec3 evalWave(vec2 g) {
  // Vast gentle planetary wave front (~±67° around -Z, >3.2km flanks dissolving into horizon mist)
  float theta = g.x * 1.18;
  float arcRadius = max(2800.0, abs(uWaveZ) + 2800.0);
  float zCenter = uWaveZ + arcRadius;
  float s = g.y;
  float endTaper = 1.0 - smoothstep(0.74, 0.99, abs(g.x));
  float ridgeMod = ridgeHeightMod(theta * 2.0, uTime);
  float localH = uHeight * ridgeMod * endTaper;

  // Restrained micro-crest irregularity along the breaking lip
  float crestJagged = (sin(theta * 68.0 + uTime * 0.22) * 0.5 + cos(theta * 118.0 - uTime * 0.34) * 0.5) * 1.65;
  float peakH = localH + crestJagged * endTaper;

  // f rises 0..1 from C1-tangent ocean apron up to the rolling crest peak at s = 0.90, then tucks down behind the lip
  float f = clamp(s / 0.90, 0.0, 1.0);
  float backT = clamp((s - 0.90) / 0.10, 0.0, 1.0);

  // True concave hydrodynamic tidal profile: starts tangent (0° slope!) flush with ocean at f=0,
  // sweeping smoothly upward through a concave ski-ramp into the towering vertical wall and rolling crest!
  float sinF = max(1e-5, sin(f * 1.5707963));
  float riseCurve = pow(sinF, 2.35);
  float y = 0.04 + peakH * riseCurve;
  // In planar reflection pass, extend the leading toe slightly below y=0 so vertical reflection blur
  // NEVER samples bright horizon sky leaking underneath the wave base!
  if (uClipWater > 0.5) {
    y -= (1.0 - smoothstep(0.0, 0.08, f)) * 4.0;
  }
  // Smooth continuous tuck downward behind crest lip (matches exact peakH at backT = 0 -> ZERO cliff!)
  y -= pow(max(1e-5, backT), 1.15) * (peakH * 0.42 + 80.0);

  // Broad sweeping concave apron extending cleanly from uWaveZ back into the curling wall
  float baseSweep = f * 265.0 + pow(max(1e-5, f), 1.55) * 65.0;
  float curlForward = pow(max(1e-5, (f - 0.50) / 0.50), 2.25) * uCurl * 72.0;
  float rOffset = baseSweep - curlForward + backT * 145.0;

  // Subtle 3D physical water shoulders across the mid-upper wave face (kept smooth near base & crest)
  float shoulder1 = sin(theta * 14.0 - f * 3.0 + uTime * 0.12) * 8.0;
  float shoulder2 = cos(theta * 29.0 + f * 4.5 - uTime * 0.20) * 4.2;
  float shoulder3 = sin(theta * 58.0 - f * 7.0 + uTime * 0.30) * 2.0;
  float faceEnv = smoothstep(0.14, 0.36, f) * (1.0 - smoothstep(0.80, 0.98, f)) * (1.0 - backT);
  rOffset -= (shoulder1 + shoulder2 + shoulder3) * faceEnv * endTaper;

  float totalR = arcRadius + rOffset;
  float x = sin(theta) * totalR;
  float z = zCenter - cos(theta) * totalR;

  return vec3(x, y, z);
}

void main() {
  vec3 pos = evalWave(aGrid);
  vec3 pX = evalWave(aGrid + vec2(0.0022, 0.0));
  vec3 pY = evalWave(aGrid + vec2(0.0, 0.0038));
  vec3 rawCross = cross(pX - pos, pY - pos);
  vec3 n = length(rawCross) > 1e-5 ? normalize(rawCross) : vec3(0.0, 0.8, 0.6);
  // Ensure front face points upward/inward toward player (+Y / +Z / center)
  float arcRadius = max(2800.0, abs(uWaveZ) + 2800.0);
  float zCenter = uWaveZ + arcRadius;
  vec3 toCenter = normalize(vec3(0.0, 0.0, zCenter) - pos);
  vec3 expectDir = normalize(mix(vec3(0.0, 1.0, 0.0), toCenter, smoothstep(0.02, 0.35, aGrid.y / 0.90)));
  if (dot(n, expectDir) < 0.0 && aGrid.y <= 0.90) n = -n;

  vGrid = aGrid;
  vWorldPos = pos;
  vNormal = n;
  vFaceFrac = clamp(aGrid.y / 0.90, 0.0, 1.0);
  vArcAngle = aGrid.x * 1.18;
  vRidgePeak = smoothstep(0.96, 1.10, ridgeHeightMod(vArcAngle * 2.0, uTime));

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
varying float vRidgePeak;

${GLSL_NOISE}

// Matching overcast Miller's Planet sky reflection for seamless sea-to-wave concave foot continuity
vec3 evalWaveSkyRefl(vec3 R, vec3 horizonCol, vec3 gargDir, float waveShadow) {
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
  sky += vec3(1.00, 0.94, 0.82) * wideGlow * (1.0 - waveShadow * 0.56) * smoothstep(-0.04, 0.12, R.y);
  return sky;
}

void main() {
  // Smooth organic feathered leading edge STRICTLY below eye height (y < camera.y),
  // so ONLY ShallowOcean is ever behind the feathered skirt — NEVER SkyGargantua!
  // In the planar reflection pass (uClipWater > 0.5), stay 100% opaque so zero sky leaks into reflections.
  float edgeNoise = wFbm3(vec2(vArcAngle * 34.0 + uTime * 0.02, vFaceFrac * 18.0 - uTime * 0.05)) - 0.5;
  float featherTop = clamp(cameraPosition.y * 0.42, 0.35, 1.85);
  float edgeAlpha = uClipWater > 0.5
    ? 1.0
    : smoothstep(0.05, featherTop, vWorldPos.y + edgeNoise * (featherTop * 0.38));
  float flankAlpha = 1.0 - smoothstep(0.86, 0.995, abs(vGrid.x));
  float finalAlpha = edgeAlpha * flankAlpha;
  if (finalAlpha < 0.008) discard;

  vec3 N = normalize(vNormal);
  vec3 toCam = cameraPosition - vWorldPos;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 0.001);

  // NaN-PROOF analytic tangent frame around the curved planetary wave arc!
  vec3 T = normalize(vec3(cos(vArcAngle), 0.0, sin(vArcAngle)));
  vec3 rawB = cross(N, T);
  vec3 B = length(rawB) > 1e-4 ? normalize(rawB) : vec3(0.0, 1.0, 0.0);
  T = normalize(cross(B, N));

  // Smooth apron-to-wall transition masks:
  // apronMask = 1 near flat ocean toe (horizontal ocean ripples & grazing sky reflection),
  // wallBlend = 1 on steep mid/upper face (churning pelagic wall & sweeping arched chutes)
  float wallBlend = smoothstep(0.06, 0.34, vFaceFrac);
  float apronMask = 1.0 - smoothstep(0.02, 0.36, vFaceFrac);

  // --- HORIZONTAL OCEAN-SWELL RIPPLES ON THE CONCAVE APRON (seamless handoff from ShallowOcean!) ---
  vec2 apronCoord = vec2(vWorldPos.x * 0.045, vWorldPos.z * 0.115 - uTime * (0.42 + uProgress * 0.55));
  float apronSwell1 = wFbm3(apronCoord);
  float apronSwell2 = wFbm3(apronCoord * vec2(2.3, 2.8) + vec2(uTime * 0.12, -uTime * 0.35));
  float aU = (wFbm3(apronCoord + vec2(0.08, 0.0)) - apronSwell1) * 1.4
           + (wFbm3(apronCoord * vec2(2.3, 2.8) + vec2(uTime * 0.12 + 0.08, -uTime * 0.35)) - apronSwell2) * 0.9;
  float aV = (wFbm3(apronCoord + vec2(0.0, 0.08)) - apronSwell1) * 2.8
           + (wFbm3(apronCoord * vec2(2.3, 2.8) + vec2(uTime * 0.12, -uTime * 0.35 + 0.08)) - apronSwell2) * 1.8;

  // --- MULTI-SCALE CHURNING OCEAN WALL TEXTURE ---
  // 1. Sweeping concave upward flow coordinates
  float archLean = pow(max(1e-5, vFaceFrac), 1.25) * 4.2 + sin(vArcAngle * 5.2 + 0.6) * 1.2;
  float flowU = vArcAngle * 40.0 - archLean;
  float flowV = vFaceFrac * 4.2 - uTime * (0.045 + uProgress * 0.090);

  // Domain turbulence bends chutes organically into graceful sweeping water currents
  float warpA = wFbm3(vec2(flowU * 0.24, flowV * 0.45 + 1.3)) - 0.5;
  float warpB = wFbm3(vec2(vArcAngle * 42.0 + 3.7, vFaceFrac * 6.5 - uTime * 0.05)) - 0.5;
  vec2 warpedFlow = vec2(flowU + warpA * 2.2 + warpB * 0.62, flowV + warpA * 0.48 + warpB * 0.22);

  // Scale A: Colossal billowing volumetric water hollows & ridges
  float macroFold = wFbm3(vec2(warpedFlow.x * 0.24, warpedFlow.y * 0.72));

  // Scale B: Dense choppy secondary wave swells across the wall face (more horizontal aspect so ZERO vertical teeth!)
  vec2 chopCoord = vec2(vArcAngle * 74.0 + warpA * 4.6, vFaceFrac * 22.0 - uTime * (0.14 + uProgress * 0.20));
  float wallChop1 = wFbm4(chopCoord);
  float wallChop2 = wRidged3(chopCoord * vec2(1.55, 1.55) + vec2(warpB * 2.2, -uTime * 0.08));

  // Scale C: Sweeping arched liquid chutes & delicate lacy foam veins (only on mid-upper wall, NEVER poking into ocean base!)
  float primaryChute = wRidged3(vec2(warpedFlow.x * 1.18, warpedFlow.y * 0.50));
  float fineVeins    = wRidged3(vec2(warpedFlow.x * 3.10 + warpB * 1.1, warpedFlow.y * 0.78 - uTime * 0.03));

  // Scale D: Fine churning ocean micro-ripples & breaking froth grain
  float nearFade = 1.0 - smoothstep(650.0, 2600.0, dist);
  float microChop = wRidged3(vec2(vArcAngle * 195.0 + warpB * 4.2, vFaceFrac * 56.0 - uTime * 0.24));

  // Rich multi-scale sculpted liquid normal perturbation (horizontal swells on apron -> churning liquid facets on steep wall)
  float eX = 0.048;
  float eY = 0.036;
  float mU = (wFbm3(vec2((warpedFlow.x + eX) * 0.24, warpedFlow.y * 0.72)) - macroFold) * 4.8;
  float mV = (wFbm3(vec2(warpedFlow.x * 0.24, (warpedFlow.y + eY) * 0.72)) - macroFold) * 3.5;
  float chU = (wFbm4(chopCoord + vec2(0.065, 0.0)) - wallChop1) * 5.8;
  float chV = (wFbm4(chopCoord + vec2(0.0, 0.065)) - wallChop1) * 5.4;
  float crU = (wRidged3(chopCoord * vec2(1.55, 1.55) + vec2(warpB * 2.2 + 0.05, -uTime * 0.08)) - wallChop2) * 3.0;
  float crV = (wRidged3(chopCoord * vec2(1.55, 1.55) + vec2(warpB * 2.2, -uTime * 0.08 + 0.05)) - wallChop2) * 2.8;

  float detailGain = mix(0.66, 1.02, nearFade);
  float wallNT = (mU + (chU + crU) * detailGain) * 0.40 * wallBlend + aU * 0.14 * apronMask;
  float wallNB = (mV + (chV + crV) * detailGain) * 0.34 * wallBlend + aV * 0.18 * apronMask;
  N = normalize(N + T * wallNT + B * wallNB);

  // --- DEEP PELAGIC OCEANIC SEA-GREEN / DARK TEAL-SLATE PALETTE ---
  vec3 oceanBase  = mix(vec3(0.011, 0.022, 0.032), vec3(0.006, 0.013, 0.019), uWaveShadow * 0.60);
  vec3 abyssTeal  = vec3(0.008, 0.023, 0.030);
  vec3 midPelagic = vec3(0.022, 0.049, 0.056);
  vec3 upperTrans = vec3(0.054, 0.104, 0.108);

  vec3 col = mix(abyssTeal, midPelagic, smoothstep(0.12, 0.58, vFaceFrac));
  col = mix(col, upperTrans, smoothstep(0.46, 0.92, vFaceFrac) * (0.34 + 0.66 * macroFold));
  col = mix(oceanBase, col, wallBlend);

  // High-contrast churning liquid relief (gentle swell shading on apron, sculptural relief on wall)
  float apronRelief = mix(0.82, 1.18, apronSwell1 * 0.6 + apronSwell2 * 0.4);
  float wallRelief = mix(0.54, 1.44, macroFold * 0.34 + wallChop1 * 0.34 + wallChop2 * 0.20 + primaryChute * 0.12);
  col *= mix(apronRelief, wallRelief, wallBlend);

  // Dramatic overcast directional shading across sculpted turbulent water wall
  vec3 Lsky = normalize(vec3(uGargantuaDir.x * 0.45, 0.72, 0.62));
  float diff = clamp(dot(N, Lsky), 0.16, 1.0);
  col *= mix(1.0, mix(0.54, 1.36, diff), wallBlend);

  // Physical Fresnel reflection with REAL concave wave-wall occlusion:
  // A flat/gently curving apron at the foot of a 400m wall reflects the DARK rising wave mass
  // and muted zenith sky (NOT bright open horizon sky!), eliminating any artificial bright seam band!
  float NdotV = clamp(dot(N, V), 0.001, 0.9999);
  vec3 R = reflect(-V, N);
  if (R.y < 0.012) {
    R.y = abs(R.y) * 0.35 + 0.018;
    R = normalize(R);
  }
  vec3 oceanSkyRefl = evalWaveSkyRefl(R, uHorizonColor, uGargantuaDir, uWaveShadow);
  // Dark self-reflected wave trough color (what the concave apron actually sees in the mirror direction!)
  vec3 waveSelfRefl = mix(vec3(0.014, 0.032, 0.040), vec3(0.028, 0.052, 0.060), smoothstep(0.05, 0.45, R.y));
  // Occlude bright horizon reflection inside the concave trough directly underneath the towering wall
  float wallOccl = (1.0 - smoothstep(0.22, 0.62, R.y)) * (0.84 + 0.14 * smoothstep(0.08, 0.75, uProgress));
  vec3 occludedApronRefl = mix(oceanSkyRefl, waveSelfRefl, wallOccl);
  float oceanFresnel = clamp(0.022 + 0.96 * pow(max(1e-5, 1.0 - NdotV), 4.2), 0.022, 0.84) * 0.68;

  float wallFresnel = pow(max(1e-5, 1.0 - NdotV), 3.0) * (0.20 + 0.18 * vFaceFrac);
  vec3 wallSkyRefl = mix(vec3(0.14, 0.22, 0.26), uHorizonColor * 0.85, 0.34);

  vec3 reflCol = mix(occludedApronRefl, wallSkyRefl, wallBlend);
  float reflAmt = mix(oceanFresnel, wallFresnel, wallBlend);
  col = mix(col, reflCol, reflAmt);

  // Restrained Gargantua shimmer fading gracefully into the shadowed concave trough
  vec3 Lcorridor = normalize(vec3(uGargantuaDir.x, max(uGargantuaDir.y * 0.92, 0.15), uGargantuaDir.z));
  vec3 Hcorr = normalize(Lcorridor + V);
  float NdotHcorr = max(1e-5, dot(N, Hcorr));
  float troughSunVis = (1.0 - uWaveShadow * 0.85) * (1.0 - smoothstep(0.04, 0.22, vFaceFrac) * 0.75);
  float apronSheen = (pow(NdotHcorr, 18.0) * 0.12 + pow(NdotHcorr, 64.0) * 0.16) * (0.55 + 0.45 * apronSwell2) * apronMask * troughSunVis;
  col += vec3(1.00, 0.92, 0.78) * apronSheen * (0.30 + 0.70 * oceanFresnel);

  // Wet crisp specular glints dancing across choppy wave-face ridges & breaking chutes
  vec3 Lspec = normalize(uGargantuaDir + vec3(0.0, 0.26, 0.74));
  vec3 H = normalize(Lspec + V);
  float NdotH = max(1e-5, dot(N, H));
  float specBroad = pow(NdotH, 24.0) * (0.07 + wallChop1 * 0.14);
  float specCrisp = pow(NdotH, 84.0) * (0.14 + wallChop2 * 0.36 + microChop * 0.24 * nearFade);
  col += vec3(0.84, 0.91, 0.94) * (specBroad + specCrisp) * smoothstep(0.14, 0.95, vFaceFrac) * (1.0 - uWaveShadow * 0.40);

  // Translucent emerald-teal subsurface backlighting along thin upper crest + Gargantua azimuth boost
  vec3 viewHoriz = normalize(vec3(-V.x, 0.0, -V.z) + vec3(0.0, 0.0, 1e-5));
  vec3 gargHoriz = normalize(vec3(uGargantuaDir.x, 0.0, uGargantuaDir.z));
  float gargAlign = pow(clamp(dot(viewHoriz, gargHoriz), 1e-5, 1.0), 2.5);
  float azimGlowFog = pow(clamp(dot(viewHoriz, gargHoriz), 1e-5, 1.0), 4.0);

  float sssBand = smoothstep(0.54, 0.94, vFaceFrac) * (1.0 - smoothstep(0.93, 1.0, vFaceFrac));
  vec3 sssCol = mix(vec3(0.036, 0.128, 0.132), vec3(0.078, 0.162, 0.155), gargAlign);
  col += sssCol * sssBand * (0.35 + wallChop1 * 0.35 + primaryChute * 0.30) * (0.68 + uProgress * 0.55);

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

  // Subtle horizontal aerated drawdown streaks across the lower concave apron (zero vertical teeth!)
  float apronFoamNoise = wFbm3(vec2(vWorldPos.x * 0.06, vWorldPos.z * 0.16 - uTime * 0.55));
  float apronFoamBand = smoothstep(0.03, 0.14, vFaceFrac) * (1.0 - smoothstep(0.14, 0.30, vFaceFrac));
  float apronFoam = apronFoamBand * smoothstep(0.54, 0.82, apronFoamNoise) * smoothstep(0.20, 0.80, uProgress) * 0.24;

  float totalFoam = clamp(sweepVeins + crestFroth + spindrift + apronFoam, 0.0, 0.86);
  vec3 foamCol = mix(vec3(0.79, 0.84, 0.86), vec3(0.45, 0.53, 0.59), uWaveShadow * 0.45);
  foamCol += vec3(0.09, 0.075, 0.052) * gargAlign * crestBand * (1.0 - uWaveShadow * 0.55);
  col = mix(col, foamCol, totalFoam);

  // --- EXACT ATMOSPHERIC PERSPECTIVE & SUBTLE SEA-SPRAY INTEGRATION (ZERO HARD HORIZON CUT!) ---
  vec3 fogCol = mix(uHorizonColor, uHorizonColor * vec3(0.68, 0.74, 0.81), uWaveShadow * 0.52);
  fogCol += vec3(0.10, 0.085, 0.062) * azimGlowFog * (1.0 - uWaveShadow * 0.55);

  // 1. Very delicate, wispy, translucent sea-spray haze hovering above the concave trough (zero solid white bar!)
  float sprayBillow = wFbm3(vec2(vArcAngle * 18.0 + uTime * 0.025, vFaceFrac * 8.0 - uTime * 0.04));
  float sprayEnv = smoothstep(0.03, 0.14, vFaceFrac) * (1.0 - smoothstep(0.14, 0.34, vFaceFrac));
  float baseSpray = sprayEnv * smoothstep(0.34, 0.84, sprayBillow) * mix(0.11, 0.07, smoothstep(0.25, 0.85, uProgress));
  col = mix(col, fogCol * 0.92, baseSpray);

  // 2. Soft backlit misty feathering along the breaking crest rim
  float crestMistRim = smoothstep(0.87 - (crestTurb - 0.5) * 0.08, 1.0, vFaceFrac);
  float crestSkyBlend = crestMistRim * mix(0.48, 0.14, smoothstep(0.15, 0.85, uProgress)) * (0.55 + 0.45 * crestTurb);
  vec3 crestRimMist = mix(fogCol * 1.02, fogCol + vec3(0.08, 0.075, 0.065), gargAlign);
  col = mix(col, crestRimMist, clamp(crestSkyBlend, 0.0, 0.60));

  // 3. Distance-accurate aerial perspective:
  //    - Concave ocean apron matches ShallowOcean's EXACT fog density (100% seamless RGB handoff!)
  //    - Towering upper wall transitions smoothly over a wide gradient so no horizontal brightness step forms!
  float oceanFogAmt = 1.0 - exp(-pow(max(1e-5, dist * uFogDensity), 1.38));
  float flankHaze = smoothstep(0.45, 1.08, abs(vArcAngle)) * 0.28 * (1.0 - smoothstep(0.15, 0.75, uProgress));
  float fogScale = mix(0.46, 0.24, smoothstep(0.40, 0.95, uProgress));
  float wallFogAmt = 1.0 - exp(-pow(max(1e-5, dist * uFogDensity * fogScale), 1.42));
  float distFog = mix(oceanFogAmt, clamp(wallFogAmt * 0.82 + flankHaze, 0.0, 0.78), smoothstep(0.0, 0.48, vFaceFrac));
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
uniform float uWaveZ;
uniform float uClipWater;
uniform float uProgress;
varying vec2 vUv;
varying float vAlpha;
varying float vIsCrest;
varying float vSeed;

${RIDGE_MOD_GLSL}

void main() {
  vUv = uv;
  float arcNorm = aInstance.x;
  float isCrest = aInstance.y;
  float phase = aInstance.z;
  float spread = aInstance.w;

  vIsCrest = isCrest;
  vSeed = phase;

  float theta = arcNorm * 0.96;
  float arcRadius = max(2800.0, abs(uWaveZ) + 2800.0);
  float zCenter = uWaveZ + arcRadius;
  float cycle = fract(phase + uTime * (isCrest > 0.5 ? 0.045 : 0.065));
  float fadeLife = sin(cycle * 3.14159);
  float endTaper = 1.0 - smoothstep(0.74, 0.99, abs(arcNorm));
  float ridge = ridgeHeightMod(theta * 2.0, uTime) * endTaper;

  vec3 center;
  float scale;
  if (isCrest > 0.5) {
    // Wind-blown spindrift mist plumes drifting softly off the monumental wave crest
    float rCrest = arcRadius + 330.0 - uCurl * 72.0 + cycle * 110.0;
    float peakBoost = smoothstep(0.96, 1.10, ridge);
    center = vec3(
      sin(theta) * rCrest,
      uHeight * ridge * (0.94 + spread * 0.08) + cycle * 34.0,
      zCenter - cos(theta) * rCrest
    );
    scale = 110.0 + spread * 155.0 + cycle * 50.0;
    vAlpha = fadeLife * endTaper * (0.042 + peakBoost * 0.070 + uProgress * 0.058);
  } else {
    // Ultra-delicate sparse sea-spray wisps drifting softly above the concave trough
    float rBase = arcRadius - 25.0 + spread * 75.0 - cycle * 20.0;
    center = vec3(
      sin(theta) * rBase,
      6.0 + spread * (22.0 + uProgress * 24.0) + cycle * 10.0,
      zCenter - cos(theta) * rBase
    );
    scale = 80.0 + spread * 110.0 + cycle * 26.0;
    vAlpha = fadeLife * endTaper * (0.010 + uProgress * 0.018);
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
uniform float uWaveShadow;
varying vec2 vUv;
varying float vAlpha;
varying float vIsCrest;
varying float vSeed;

${GLSL_NOISE}

void main() {
  vec2 c = vUv - 0.5;
  float d = length(c);
  if (d >= 0.485) discard;
  float radial = pow(max(1e-5, 1.0 - smoothstep(0.02, 0.49, d)), 2.6);
  float cloud = wFbm3(vUv * vec2(3.6, 2.8) + vec2(vSeed * 7.3, vSeed * 4.1));
  float alpha = radial * smoothstep(0.26, 0.82, cloud) * vAlpha;

  // Harmonized pale luminous mist matching sky/horizon fog identically (NEVER dark grey smudge puffs!)
  vec3 baseMist = mix(uHorizonColor * 0.94, uHorizonColor * vec3(0.66, 0.72, 0.79), uWaveShadow * 0.50);
  vec3 crestMist = mix(uHorizonColor * 1.05, uHorizonColor * vec3(0.76, 0.82, 0.86), uWaveShadow * 0.45);
  vec3 col = mix(baseMist, crestMist, vIsCrest * 0.65 + smoothstep(0.20, 0.85, vUv.y) * 0.35);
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
    const geo = this.buildWaveGrid(360, 128);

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
      transparent: true,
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

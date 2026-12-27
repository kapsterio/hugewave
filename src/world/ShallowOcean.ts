import * as THREE from 'three';
import { SEABED_Y } from '../types';
import { SKY_HORIZON_COLOR, GARGANTUA_DIR, SHARED_FOG_DENSITY } from './SkyGargantua';
import { TextureLibrary } from '../utils/textures';
import { WaterSimulation } from './WaterSimulation';

const WATER_VERT = /* glsl */ `
precision highp float;

#include <common>
#include <shadowmap_pars_vertex>

uniform float uTime;
uniform float uDrawDown;
uniform float uWaveZ;
uniform float uSurgeZ;
uniform float uSurgeStrength;
uniform vec2 uSimCenter;
uniform float uSimSpan;
uniform float uSimPacked;
uniform sampler2D uSimTex;
uniform mat4 uReflMatrix;

varying vec3 vWorldPos;
varying vec2 vSimUv;
varying vec4 vClipPos;
varying vec4 vReflProj;
varying float vWaveH;

float sampleSimH(vec2 uv) {
  if (uv.x < 0.01 || uv.x > 0.99 || uv.y < 0.01 || uv.y > 0.99) return 0.0;
  float h = texture2D(uSimTex, uv).r;
  return uSimPacked > 0.5 ? (h - 0.5) * 2.0 : h;
}

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec2 xz = wp.xz;

  // Subtle depth-limited shallow swells (keeps 35cm knee-deep water plane authentic without oily hills)
  float p1 = dot(xz, vec2(0.11, 0.994)) * 0.65 - uTime * 1.25;
  float p2 = dot(xz, vec2(-0.29, 0.957)) * 1.15 - uTime * 1.65;
  float p3 = dot(xz, vec2(0.38, 0.925)) * 1.85 - uTime * 2.15;
  float s1 = (exp(sin(p1) - 1.0) - 0.52) * 0.011;
  float s2 = (exp(sin(p2) - 1.0) - 0.52) * 0.007;
  float s3 = (exp(sin(p3) - 1.0) - 0.52) * 0.004;

  // Straight-front tidal drawdown in front of MegaWave (keeps ocean cleanly flush under wave's concave apron!)
  float distToWave = max(0.0, wp.z - uWaveZ);
  float drawdownDip = -uDrawDown * 0.05 * smoothstep(25.0, 220.0, distToWave);

  vec2 simUv = (xz - uSimCenter) / uSimSpan + 0.5;
  float simH = sampleSimH(simUv) * 0.115;

  // Rolling 3D Precursor Tidal Surge Bore Wave sweeping across shallow ocean!
  float surgeBore = 0.0;
  if (uSurgeStrength > 0.005) {
    float surgeDz = wp.z - uSurgeZ;
    float chop = 0.72 + 0.28 * sin(wp.x * 0.24 + uTime * 2.8) * cos(wp.x * 0.11 - uTime * 1.4);
    float width = surgeDz > 0.0 ? 2.4 : 6.8;
    surgeBore = uSurgeStrength * 0.92 * exp(-pow(surgeDz / width, 2.0)) * chop;
  }

  float behindToe = smoothstep(0.0, 0.35, uWaveZ - wp.z);
  float h = s1 + s2 + s3 + drawdownDip + simH + surgeBore - behindToe * 0.025;
  wp.y += h;

  vWorldPos = wp.xyz;
  vSimUv = simUv;
  vWaveH = h;
  vClipPos = projectionMatrix * viewMatrix * wp;
  // Project exact flat reflection-plane coordinate (y = 0) through mirrored reflection camera matrix
  // so reflections NEVER detach, shift, or clip through objects at the waterline!
  vReflProj = uReflMatrix * vec4(wp.x, 0.0, wp.z, 1.0);

  vec4 worldPosition = wp;
  vec3 transformedNormal = normalize(normalMatrix * vec3(0.0, 1.0, 0.0));
  #include <shadowmap_vertex>

  gl_Position = vClipPos;
}
`;

const WATER_FRAG = /* glsl */ `
precision highp float;

#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>

uniform float uTime;
uniform float uDrawDown;
uniform float uWaveZ;
uniform float uWaveShadow;
uniform float uEclipse;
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
varying vec4 vReflProj;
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

// Analytic value + gradient for 2D gradient noise (fast, crisp, zero finite-difference blur!)
vec3 gnoiseGrad(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

  vec2 ga = hash22(i + vec2(0.0, 0.0));
  vec2 gb = hash22(i + vec2(1.0, 0.0));
  vec2 gc = hash22(i + vec2(0.0, 1.0));
  vec2 gd = hash22(i + vec2(1.0, 1.0));

  float va = dot(ga, f - vec2(0.0, 0.0));
  float vb = dot(gb, f - vec2(1.0, 0.0));
  float vc = dot(gc, f - vec2(0.0, 1.0));
  float vd = dot(gd, f - vec2(1.0, 1.0));

  float val = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * (va - vb - vc + vd);
  vec2 grad = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd)
            + du * (u.yx * (va - vb - vc + vd) + vec2(vb, vc) - va);
  return vec3(val, grad);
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

// Physically-based GGX microfacet specular lobe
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
  vec2 grad;          // primary ocean slope (dh/dx, dh/dz)
  vec2 microGrad;     // extra high-freq capillary slope for micro-glitter
  float height;       // normalized crest/trough height [-1..1] for trough AO
  float filteredVar;  // Nyquist-filtered subpixel slope variance -> drives GGX roughness!
  float crestMask;    // sharp wavelet crest intensity [0..1]
};

// Accumulate one trochoidal exponential-sine wind wavelet octave with directional Nyquist anti-aliasing
// Directional footprint preserves crisp horizontal ripples far into the mid-ground without grazing shimmer!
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
  // Directional Nyquist footprint projected onto wavevector (critical for grazing-angle crispness!)
  float fpX = abs(dot(dPdx, dir));
  float fpY = abs(dot(dPdy, dir));
  float dirFootprint = max(fpX, fpY * 0.72);
  float nyq = exp(-pow(max(1e-5, dirFootprint * freq * 0.21), 1.55));
  float effSlope = freq * amp * gustMod;
  // Energy conservation: filtered subpixel wave variance smoothly widens GGX specular roughness
  filteredVar += (1.0 - nyq) * effSlope * effSlope;

  if (nyq < 0.015) return;

  float ph = dot(p, dir) * freq - uTime * speed + phaseOff;
  float s = sin(ph);
  float c = cos(ph);
  // Steepened trochoidal shallow-chop profile: sharp pinched crests & crisp concave troughs
  float w = exp(s - 1.0);
  float w2 = w * w;
  // Blend exp(sin-1) with sharpened crest peak for authentic wind-driven shallow wavelets
  float shape = mix(w, w2, 0.35);
  float dShape = c * mix(w, 2.0 * w2, 0.35);

  float wAmp = amp * gustMod * nyq;
  height += (shape - 0.42) * wAmp;
  grad += dir * (dShape * freq * wAmp);
  crestSum += smoothstep(0.58, 0.96, shape) * wAmp * freq;

  // Iterative domain advection: fine chop bunches physically along wave crests!
  p -= dir * (dShape * warpAmt * nyq);
}

WaveSample evalMillerOcean(vec2 xz, vec2 simUv, float dist, vec2 dPdx, vec2 dPdy) {
  WaveSample ws;
  ws.grad = vec2(0.0);
  ws.microGrad = vec2(0.0);
  ws.height = 0.0;
  ws.filteredVar = 0.0;
  ws.crestMask = 0.0;

  // Organic wind-gust patches ("cat's paws") giving natural darker choppy & sleeker bright lanes
  float drawDrift = uTime * (0.16 + uDrawDown * 0.60);
  vec2 flow = vec2(uTime * 0.04, -drawDrift);
  float gustRaw = gnoise(xz * 0.055 + vec2(uTime * 0.03, -uTime * 0.06));
  float gustFine = gnoise(xz * 0.19 - vec2(uTime * 0.06, uTime * 0.09));
  float gustMod = clamp(0.86 + gustRaw * 0.26 + gustFine * 0.15, 0.56, 1.32);

  // Organic domain warp breaks wave trains into short diamond/lens-shaped choppy wavelets (ZERO parallel stripes!)
  vec2 macroWarp = vec2(
    gnoise(xz * 0.22 + vec2(1.7, -uTime * 0.08)),
    gnoise(xz * 0.22 + vec2(-4.3, uTime * 0.07))
  );
  vec2 p = xz + flow + macroWarp * 0.96;

  float crestSum = 0.0;

  // Shallow-water wind-chop spectrum with organic cross-chop directional spread (±14°..±62°):
  // creates short, overlapping, criss-crossing choppy wavelets instead of long parallel lines!
  addWaveOctave(p, normalize(vec2( 0.22,  0.975)),  1.02, 0.040, 1.38, 0.4, 0.20, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2(-0.42,  0.908)),  1.72, 0.035, 1.85, 2.1, 0.18, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2( 0.54,  0.842)),  2.78, 0.031, 2.40, 4.7, 0.15, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2(-0.24,  0.971)),  4.20, 0.026, 2.98, 1.3, 0.13, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2( 0.68,  0.733)),  6.25, 0.020, 3.65, 5.2, 0.10, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2(-0.62,  0.785)),  9.15, 0.0155, 4.38, 3.6, 0.08, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2( 0.34,  0.940)), 13.40, 0.0112, 5.18, 0.9, 0.05, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2(-0.74,  0.673)), 19.20, 0.0078, 6.10, 2.8, 0.03, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);
  addWaveOctave(p, normalize(vec2( 0.45,  0.893)), 27.50, 0.0055, 7.20, 4.1, 0.02, dPdx, dPdy, gustMod, ws.grad, ws.height, ws.filteredVar, crestSum);

  // Anisotropic choppy wavelet breakup via analytic gradient noise (~2.1:1 horizontal lens aspect ratio — organic, never striped!)
  float fpAniso1 = max(length(dPdx * vec2(1.25, 2.65)), length(dPdy * vec2(1.25, 2.65)) * 0.72);
  float nyqCap1 = exp(-pow(max(1e-5, fpAniso1 * 0.25), 1.45));
  if (nyqCap1 > 0.015) {
    vec2 s1 = vec2(1.25, 2.65);
    vec3 n1 = gnoiseGrad(xz * s1 + vec2(uTime * 0.28, -uTime * 0.88) + ws.grad * 0.30);
    float ridgeSign = n1.x >= 0.0 ? 1.0 : -1.0;
    vec2 g1 = n1.yz * s1 * (0.125 * gustMod * nyqCap1);
    vec2 gRidge = -ridgeSign * n1.yz * s1 * (0.048 * gustMod * nyqCap1);
    ws.grad += g1 + gRidge;
    ws.height += n1.x * 0.036 * nyqCap1;
  }
  ws.filteredVar += (1.0 - nyqCap1) * 0.046;

  float fpAniso2 = max(length(dPdx * vec2(3.1, 6.2)), length(dPdy * vec2(3.1, 6.2)) * 0.72);
  float nyqCap2 = exp(-pow(max(1e-5, fpAniso2 * 0.27), 1.45));
  if (nyqCap2 > 0.015) {
    vec2 s2 = vec2(3.1, 6.2);
    vec3 n2 = gnoiseGrad(xz * s2 + vec2(-uTime * 0.52, -uTime * 1.45));
    vec2 g2 = n2.yz * s2 * (0.046 * gustMod * nyqCap2);
    ws.grad += g2 * 0.82;
    ws.microGrad += g2 * 1.35;
    ws.height += n2.x * 0.015 * nyqCap2;
  }
  ws.filteredVar += (1.0 - nyqCap2) * 0.040;

  // Razor-sharp foreground micro-capillary facets for crisp close-up ripples & sparkling pinpoint glints!
  float fpAniso3 = max(length(dPdx * vec2(7.5, 13.8)), length(dPdy * vec2(7.5, 13.8)) * 0.72);
  float nyqCap3 = exp(-pow(max(1e-5, fpAniso3 * 0.28), 1.45)) * (1.0 - smoothstep(10.0, 72.0, dist));
  if (nyqCap3 > 0.015) {
    vec2 s3 = vec2(7.5, 13.8);
    vec3 n3 = gnoiseGrad(xz * s3 + vec2(uTime * 0.88, -uTime * 2.15));
    ws.grad += n3.yz * s3 * (0.016 * gustMod * nyqCap3);
    ws.microGrad += n3.yz * s3 * (0.034 * gustMod * nyqCap3);
  }
  ws.filteredVar += (1.0 - nyqCap3) * 0.025;

  // Crisp 512x512 GPU shallow-water ripple & Kelvin wake normal gradient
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

  // Allow crisp steep wavelet slopes so every foreground & mid-ground ripple pops with dark-trough / bright-crest contrast!
  float gl = length(ws.grad);
  if (gl > 0.92) ws.grad *= (0.92 / gl);

  ws.crestMask = clamp(crestSum * 0.62, 0.0, 1.0);
  return ws;
}

// Analytic overcast Miller's Planet sky reflection matching SkyGargantua atmosphere
vec3 evalOvercastSkyRefl(vec3 R, vec3 horizonCol, vec3 gargDir, float waveShadow, float eclipse) {
  float elev = clamp(R.y, 0.0, 1.0);
  vec3 zenithCol = vec3(0.055, 0.078, 0.098);
  vec3 horizLin = mix(horizonCol, horizonCol * vec3(0.68, 0.74, 0.81), waveShadow * 0.52);

  // Luminous pale misty overcast sky near horizon -> cool slate overhead
  vec3 sky = mix(horizLin * 0.98, zenithCol, pow(max(1e-5, elev), 0.48));

  // Broad warm-champagne atmospheric scattering glow around Gargantua's sky break (completely blocked during eclipse!)
  vec3 gDir = normalize(gargDir);
  float cosG = clamp(dot(R, gDir), 1e-5, 1.0);
  // Azimuthal horizon glow spread so the reflected sheen stretches gracefully across the water
  vec3 rHoriz = normalize(vec3(R.x, 0.0, R.z) + vec3(0.0, 0.0, 1e-5));
  vec3 gHoriz = normalize(vec3(gDir.x, 0.0, gDir.z));
  float cosAz = clamp(dot(rHoriz, gHoriz), 1e-5, 1.0);
  float wideGlow = pow(cosG, 4.5) * 0.52 + pow(cosG, 18.0) * 0.62 + pow(cosAz, 10.0) * exp(-abs(R.y - 0.14) * 4.5) * 0.42;
  float gargVisible = clamp(1.0 - eclipse, 0.0, 1.0);
  sky += vec3(1.00, 0.94, 0.82) * wideGlow * (1.0 - waveShadow * 0.56) * gargVisible * smoothstep(-0.04, 0.12, R.y);
  return sky;
}

void main() {
  // Option 4 true geometric weld: discard flat ocean strictly behind MegaWave's welded toe
  // (keeping a 0.35m tucked skirt so grazing angles never expose a 1-pixel crack).
  if (vWorldPos.z < uWaveZ - 0.35) discard;

  vec3 toCam = cameraPosition - vWorldPos;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 0.001);
  vec2 ndc = (vClipPos.xy / vClipPos.w) * 0.5 + 0.5;

  // Directional screen-space world derivatives for artifact-free grazing-angle Nyquist filtering!
  vec2 dPdx = clamp(dFdx(vWorldPos.xz), vec2(-18.0), vec2(18.0));
  vec2 dPdy = clamp(dFdy(vWorldPos.xz), vec2(-18.0), vec2(18.0));

  WaveSample ws = evalMillerOcean(vWorldPos.xz, vSimUv, dist, dPdx, dPdy);
  vec3 N = normalize(vec3(-ws.grad.x, 1.0, -ws.grad.y));
  vec3 Nmicro = normalize(vec3(-(ws.grad.x + ws.microGrad.x * 0.85), 1.0, -(ws.grad.y + ws.microGrad.y * 0.85)));

  // Effective microfacet roughness from Nyquist-filtered subpixel wave variance
  float subRough = clamp(sqrt(ws.filteredVar) * 0.36, 0.0, 0.32);

  // Physical Schlick Fresnel (F0 = 0.022 for mineral seawater) with crisp two-tone wavelet contrast:
  // Near-facing back slopes (larger NdotV) -> LOW Fresnel -> deep dark slate troughs!
  // Far/sky-facing front slopes (small NdotV) -> HIGH Fresnel -> bright silver-ivory sky highlights!
  float rawNdotV = dot(N, V);
  float NdotV = clamp(rawNdotV, 0.001, 0.9999);
  float fresnel = clamp(0.022 + 0.96 * pow(max(1e-5, 1.0 - NdotV), 4.4), 0.022, 0.975);
  fresnel *= mix(1.0, 0.88, subRough * 2.0);

  // --- REAL-TIME DEPTH-BASED UNDERWATER REFRACTION (underwater-clipped pass -> ZERO above-water bleed!) ---
  float rawBgDepth = texture2D(uRefractionDepthTex, clamp(ndc, 0.002, 0.998)).r;
  float bgLin = linearizeDepth(rawBgDepth);
  float waterLin = linearizeDepth(gl_FragCoord.z);
  float rawThickness = max(0.0, bgLin - waterLin);

  // Smooth contact-edge attenuation so refraction never smears across boot/strut/hull seams
  float contactMask = smoothstep(0.015, 0.22, rawThickness);
  vec2 refrOffset = N.xz * clamp(rawThickness * 0.058, 0.0, 0.022) * contactMask / max(1.0, dist * 0.05);
  vec2 refrUv = clamp(ndc + refrOffset, 0.002, 0.998);
  float refrBgLin = linearizeDepth(texture2D(uRefractionDepthTex, refrUv).r);
  if (refrBgLin < waterLin + 0.005) {
    refrUv = clamp(ndc, 0.002, 0.998);
    refrBgLin = bgLin;
  }
  float thickness = max(0.0, refrBgLin - waterLin);
  vec3 refrCol = texture2D(uRefractionTex, refrUv).rgb;

  // Delicate desaturated cold mineral caustics visible only up close in clear shallow water
  float cFade = (1.0 - smoothstep(8.0, 38.0, dist)) * smoothstep(0.02, 0.20, thickness) * (1.0 - smoothstep(0.95, 2.6, thickness));
  float caustA = gnoise(vWorldPos.xz * 2.15 + N.xz * 1.15 + vec2(uTime * 0.34, -uTime * 0.24));
  float caustB = gnoise(vWorldPos.xz * 3.85 - N.xz * 0.90 - vec2(uTime * 0.28, uTime * 0.36));
  float caustics = pow(clamp(1.0 - abs(caustA + caustB) * 1.10, 1e-5, 1.0), 5.4);
  refrCol += vec3(0.028, 0.038, 0.044) * caustics * cFade * (1.0 - uWaveShadow * 0.58);

  // Deep cold Interstellar slate-steel water body + Beer-Lambert absorption + crisp trough self-shadowing
  float troughAO = mix(0.56, 1.15, smoothstep(-0.075, 0.085, ws.height));
  vec3 scatterTint = mix(vec3(0.011, 0.022, 0.032), vec3(0.006, 0.013, 0.019), uWaveShadow * 0.60);
  vec3 L = normalize(uGargantuaDir + vec3(0.0, 0.12, 0.0));
  float sss = pow(clamp(dot(V, -L + N * 0.45), 1e-5, 1.0), 3.0) * ws.crestMask * (1.0 - smoothstep(8.0, 85.0, dist));
  scatterTint += vec3(0.014, 0.024, 0.028) * sss * (1.0 - uWaveShadow * 0.65);

  vec3 transmittance = exp(-thickness * vec3(2.15, 1.60, 1.38));
  vec3 underWater = mix(scatterTint, refrCol, transmittance) * troughAO;

  // --- PHYSICALLY-SHREDDED ANISOTROPIC PLANAR REFLECTION (breaks mirror floor & shatters black hole disc!) ---
  vec2 baseReflUv = vReflProj.xy / max(vReflProj.w, 0.0001);
  // Tight anchor right at object-water contact seams; stronger choppy horizontal slicing across open sea!
  float nearContactAtten = mix(mix(0.22, 1.0, contactMask), 1.0, smoothstep(12.0, 32.0, dist));
  float distChop = mix(1.0, 0.90, smoothstep(25.0, 260.0, dist));
  // Stronger vertical reflection stretch (N.z) turns mirror reflections into choppy horizontal wave ribbons!
  vec2 reflOffset = vec2(N.x * 0.042, N.z * 0.115) * nearContactAtten * distChop;
  vec2 reflCenter = clamp(baseReflUv + reflOffset, 0.003, 0.997);

  // Fast 3-tap vertical choppy reflection filter: dissolves distant sharp wave-crest stripes & black-hole disc edges
  // while preserving crisp grounded horizontal-sliced reflections of Ranger, debris & astronaut!
  float blurY = (0.004 + subRough * 0.032 + smoothstep(28.0, 220.0, dist) * 0.016) * nearContactAtten;
  vec3 rC = texture2D(uReflectionTex, reflCenter).rgb;
  vec3 rU = texture2D(uReflectionTex, clamp(reflCenter + vec2(0.0, blurY), 0.003, 0.997)).rgb;
  vec3 rD = texture2D(uReflectionTex, clamp(reflCenter - vec2(0.0, blurY), 0.003, 0.997)).rgb;
  vec3 planarRefl = rC * 0.44 + (rU + rD) * 0.28;

  // Analytic overcast sky reflection along true wave-tilted reflected ray R
  vec3 R = reflect(-V, N);
  if (R.y < 0.012) {
    R.y = abs(R.y) * 0.35 + 0.018;
    R = normalize(R);
  }
  vec3 skyRefl = evalOvercastSkyRefl(R, uHorizonColor, uGargantuaDir, uWaveShadow, uEclipse);

  // Distance to straight planetary MegaWave front (used to preserve real dark wave reflections & trough occlusion!)
  float distToWaveRaw = max(0.0, vWorldPos.z - uWaveZ);
  // Smooth proximity weight approaching the foot of the towering MegaWave wall
  float waveFootProx = exp(-distToWaveRaw / 340.0);

  // Preserve grounded dark reflections of Ranger hull, debris & astronaut boots up close,
  // AND preserve the real dark planar reflection of the looming MegaWave near its foot
  // (instead of overwriting it with bright open horizon sky, which caused a fake bright strip at the wave base!)
  float planarLum = dot(planarRefl, vec3(0.2126, 0.7152, 0.0722));
  float skyLum = dot(skyRefl, vec3(0.2126, 0.7152, 0.0722));
  vec3 gDirN = normalize(uGargantuaDir);
  float gargVis = clamp(1.0 - uEclipse, 0.0, 1.0);
  float inBhVoidCone = pow(clamp(dot(R, gDirN), 1e-5, 1.0), 18.0) * gargVis;
  float darkObjectMask = (1.0 - smoothstep(6.0, 68.0, dist)) * smoothstep(skyLum * 0.78, skyLum * 0.16, planarLum) * (1.0 - inBhVoidCone * 0.85);
  // Detect when the reflected ray actually hits the dark looming MegaWave wall rather than bright sky
  float waveReflDark = smoothstep(skyLum * 0.85, skyLum * 0.35, planarLum) * waveFootProx * (1.0 - inBhVoidCone * 0.65);
  float skyFacetBlend = clamp(0.38 + smoothstep(0.06, 0.36, R.y) * 0.28 + smoothstep(42.0, 220.0, dist) * 0.24 + inBhVoidCone * 0.42, 0.0, 0.84);
  skyFacetBlend *= (1.0 - darkObjectMask * 0.82);
  skyFacetBlend *= (1.0 - waveFootProx * 0.94);
  skyFacetBlend *= (1.0 - waveReflDark * 0.75);
  vec3 reflCol = mix(planarRefl, skyRefl, skyFacetBlend);

  // Keep wave-trough shading gentle so ShallowOcean's planarRefl matches MegaWave's base luminance cleanly!
  float waveTroughShade = mix(1.0, 0.90, waveFootProx * (0.45 + 0.55 * uWaveShadow));
  reflCol *= waveTroughShade;

  // Wavelet-crest sky exposure vs dark shadowed troughs (high-contrast metallic-slate liquid texture!)
  reflCol *= mix(0.68, 1.16, smoothstep(-0.08, 0.08, ws.height));

  // Real-time directional shadow cast by Gargantua across the shallow ocean & seabed.
  // When the mega-wave eclipses Gargantua (uEclipse -> 1), ONLY the directional cast shadow fades away;
  // ambient ocean & diffuse environment brightness remain untouched so ocean blends seamlessly into the wave base.
  float rawGargShadow = getShadowMask();
  float gargShadow = mix(rawGargShadow, 1.0, uEclipse);

  // Combine refracted shallow underwater world & choppy reflection via physical Fresnel
  vec3 col = mix(underWater * mix(0.36, 1.0, gargShadow), reflCol, fresnel);
  col *= mix(0.56, 1.0, gargShadow);

  // --- ICONIC MILLER'S PLANET GARGANTUA SHIMMERING SILVER-GOLD GLITTER CORRIDOR ---
  // Multi-lobe GGX microfacet glitter: completely extinguished when Gargantua is eclipsed by the wave!
  float grazingDamp = smoothstep(0.004, 0.048, NdotV);
  float eclipseClear = pow(gargVis, 1.35);
  float sunVis = (1.0 - uWaveShadow * 0.65) * (1.0 - waveFootProx * (0.55 + 0.42 * uWaveShadow)) * rawGargShadow * eclipseClear;
  float rBroad = clamp(0.24 + subRough * 0.62, 0.18, 0.50);
  float rMid   = clamp(0.078 + subRough * 0.38, 0.062, 0.28);
  float rSharp = clamp(0.022 + subRough * 0.20, 0.018, 0.14);

  // Broad luminous overcast sky-break light aligned with Gargantua
  vec3 Lcorridor = normalize(vec3(uGargantuaDir.x, max(uGargantuaDir.y * 0.92, 0.15), uGargantuaDir.z));
  float specBroad = min(ggxSpec(N, V, Lcorridor, rBroad), 3.4) * 0.155;
  float specMid   = min(ggxSpec(N, V, Lcorridor, rMid),   11.0) * 0.125;
  float specMicro = min(ggxSpec(Nmicro, V, Lcorridor, rSharp), 32.0) * 0.105 * (1.0 - smoothstep(22.0, 210.0, dist));

  // Warm pale champagne-gold glitter column -> bright sparkling pearlescent micro-crest glints!
  vec3 glintChampagne = vec3(1.00, 0.91, 0.74);
  vec3 glintSparkle   = vec3(1.00, 0.97, 0.90);
  col += (glintChampagne * (specBroad + specMid * 0.80) + glintSparkle * (specMid * 0.20 + specMicro)) * (0.28 + 0.72 * fresnel) * sunVis * mix(0.35, 1.0, grazingDamp);

  // Gargantua-azimuth sky-break sheen (also vanishes when eclipsed so no bright lane points toward the blocked black hole!)
  vec3 Lsky = normalize(vec3(uGargantuaDir.x * 0.30, 0.44, uGargantuaDir.z * 0.72));
  float skyGlint = min(ggxSpec(N, V, Lsky, clamp(0.14 + subRough * 0.42, 0.12, 0.40)), 4.8) * 0.052;
  float skyMicro = min(ggxSpec(Nmicro, V, Lsky, clamp(0.036 + subRough * 0.22, 0.032, 0.20)), 18.0) * 0.032 * (1.0 - smoothstep(14.0, 130.0, dist));
  float skyOccl = (1.0 - waveFootProx * 0.92) * grazingDamp * eclipseClear;
  col += vec3(0.84, 0.90, 0.94) * (skyGlint + skyMicro) * (0.30 + 0.70 * fresnel) * (1.0 - uWaveShadow * 0.42) * skyOccl;

  // --- AUTOMATIC PHYSICAL CONTACT MENISCUS FOAM & DELICATE CELLULAR WAKE TRAILS ---
  float fNoise1 = gnoise(vWorldPos.xz * 2.6 + vec2(uTime * 0.12, -uTime * 0.22)) * 0.5 + 0.5;
  float fNoise2 = gnoise(vWorldPos.xz * 8.4 - vec2(uTime * 0.25, uTime * 0.18)) * 0.5 + 0.5;
  float fNoise3 = gnoise(vWorldPos.xz * 22.0 + vec2(uTime * 0.18, uTime * 0.31)) * 0.5 + 0.5;
  float lacy = smoothstep(0.32, 0.82, fNoise1 * 0.42 + fNoise2 * 0.36 + fNoise3 * 0.26);
  // Crisp broken cellular froth web (NEVER a solid white paint blob!)
  float webLine = 1.0 - abs(fNoise2 * 2.0 - 1.0);
  float bubbles = smoothstep(0.40, 0.86, fNoise3);
  float cellular = clamp(pow(webLine, 2.1) * 0.72 + bubbles * 0.48, 0.0, 1.0);

  float foamMask = 0.0;
  // Crisp delicate physical contact meniscus where boots, struts, hull, and debris pierce the ocean
  float contactFade = 1.0 - smoothstep(22.0, 56.0, dist);
  float contactEdge = (1.0 - smoothstep(0.0, 0.085, thickness)) * step(0.002, rawThickness) * contactFade;
  foamMask = max(foamMask, contactEdge * (lacy * 0.48 + cellular * 0.56) * 0.56);

  // GPU wake ripple crests + delicate broken cellular whitewater foam trail
  float simCrest = abs(sampleSimH(vSimUv));
  float simFoam = (vSimUv.x > 0.015 && vSimUv.x < 0.985 && vSimUv.y > 0.015 && vSimUv.y < 0.985)
    ? texture2D(uSimTex, vSimUv).b : 0.0;
  float wakeBreakup = smoothstep(0.16, 0.84, fNoise1 * 0.36 + cellular * 0.84);
  foamMask = max(foamMask, smoothstep(0.24, 0.68, simCrest) * lacy * 0.38);
  foamMask = max(foamMask, smoothstep(0.08, 0.74, simFoam) * wakeBreakup * 0.52);

  // Domain-warped organic tidal draw-down currents racing toward oncoming wave
  if (uDrawDown > 0.01) {
    float warp = gnoise(vWorldPos.xz * 0.055 + vec2(0.0, uTime * 0.18));
    float st = gnoise(vec2(vWorldPos.x * 0.14 + warp * 1.4, vWorldPos.z * 0.04 + uTime * (0.45 + uDrawDown * 1.4))) * 0.5 + 0.5;
    foamMask = max(foamMask, smoothstep(0.68, 0.90, st) * uDrawDown * 0.30 * (1.0 - smoothstep(14.0, 240.0, dist)));
  }

  // Keep tidal-suction foam extremely sparse & broken near the foot so ZERO horizontal white band forms!
  float distToWave = distToWaveRaw + gnoise(vWorldPos.xz * 0.025) * 48.0;
  float toeNoise = gnoise(vec2(vWorldPos.x * 0.075, distToWave * 0.065 - uTime * 0.60)) * 0.5 + 0.5;
  float toeBreakup = gnoise(vWorldPos.xz * 0.032 + vec2(3.1, -uTime * 0.15)) * 0.5 + 0.5;
  float toeDistFade = 1.0 - smoothstep(90.0, 260.0, dist);
  float toeFoam = smoothstep(0.0, 40.0, distToWave) * exp(-distToWave * 0.012) * smoothstep(0.62, 0.92, toeNoise * 0.65 + toeBreakup * 0.35) * 0.14 * toeDistFade;
  foamMask = max(foamMask, toeFoam);

  // Rolling 3D Precursor Surge Bore — dark turbulent wave face + lacy breaking whitewater ridge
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

  vec3 foamCol = mix(vec3(0.76, 0.80, 0.83), vec3(0.42, 0.49, 0.56), uWaveShadow * 0.52) * mix(0.54, 1.0, gargShadow);
  col = mix(col, foamCol, clamp(foamMask, 0.0, 0.84));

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

  // EXACT unified horizon fog matching SkyGargantua & MegaWave identically, with subtle warm atmospheric scatter along Gargantua azimuth.
  // CRITICAL: For ocean pixels tucked BEHIND the MegaWave leading arc (arcDist > waveR, seen through the wave's feathered skirt),
  // clamp fog distance to the wave toe so distant 3km horizon fog NEVER bleeds through as a bright 2px seam line!
  vec3 viewHoriz = normalize(vec3(-V.x, 0.0, -V.z) + vec3(0.0, 0.0, 1e-5));
  vec3 gargHoriz = normalize(vec3(uGargantuaDir.x, 0.0, uGargantuaDir.z));
  float azimGlow = pow(clamp(dot(viewHoriz, gargHoriz), 1e-5, 1.0), 4.0) * (1.0 - uWaveShadow * 0.55) * gargVis;
  vec3 horizonFog = mix(uHorizonColor, uHorizonColor * vec3(0.68, 0.74, 0.81), uWaveShadow * 0.52);
  horizonFog += vec3(0.10, 0.085, 0.062) * azimGlow;
  float behindWave = max(0.0, uWaveZ - vWorldPos.z);
  float fogDist = max(0.0, dist - behindWave);
  float fogAmt = 1.0 - exp(-pow(max(1e-5, fogDist * uFogDensity), 1.38));
  col = mix(col, horizonFog, clamp(fogAmt, 0.0, 1.0));

  gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(10.0)), 1.0);
}
`;

const WATER_WIRE_VERT = /* glsl */ `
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

varying float vWorldZ;

float sampleSimH(vec2 uv) {
  if (uv.x < 0.01 || uv.x > 0.99 || uv.y < 0.01 || uv.y > 0.99) return 0.0;
  float h = texture2D(uSimTex, uv).r;
  return uSimPacked > 0.5 ? (h - 0.5) * 2.0 : h;
}

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec2 xz = wp.xz;
  float p1 = dot(xz, vec2(0.11, 0.994)) * 0.65 - uTime * 1.25;
  float p2 = dot(xz, vec2(-0.29, 0.957)) * 1.15 - uTime * 1.65;
  float p3 = dot(xz, vec2(0.38, 0.925)) * 1.85 - uTime * 2.15;
  float s1 = (exp(sin(p1) - 1.0) - 0.52) * 0.011;
  float s2 = (exp(sin(p2) - 1.0) - 0.52) * 0.007;
  float s3 = (exp(sin(p3) - 1.0) - 0.52) * 0.004;
  float distToWave = max(0.0, wp.z - uWaveZ);
  float drawdownDip = -uDrawDown * 0.05 * smoothstep(25.0, 220.0, distToWave);
  vec2 simUv = (xz - uSimCenter) / uSimSpan + 0.5;
  float simH = sampleSimH(simUv) * 0.115;
  float surgeBore = 0.0;
  if (uSurgeStrength > 0.005) {
    float surgeDz = wp.z - uSurgeZ;
    float chop = 0.72 + 0.28 * sin(wp.x * 0.24 + uTime * 2.8) * cos(wp.x * 0.11 - uTime * 1.4);
    float width = surgeDz > 0.0 ? 2.4 : 6.8;
    surgeBore = uSurgeStrength * 0.92 * exp(-pow(surgeDz / width, 2.0)) * chop;
  }
  float behindToe = smoothstep(0.0, 0.35, uWaveZ - wp.z);
  wp.y += s1 + s2 + s3 + drawdownDip + simH + surgeBore - behindToe * 0.025;
  vWorldZ = wp.z;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WATER_WIRE_FRAG = /* glsl */ `
precision highp float;
uniform float uWaveZ;
varying float vWorldZ;
void main() {
  if (vWorldZ < uWaveZ - 0.35) discard;
  gl_FragColor = vec4(0.36, 0.68, 0.98, 1.0);
}
`;

export class ShallowOcean {
  public readonly group = new THREE.Group();
  public readonly seabed: THREE.Mesh;
  public readonly waterMesh: THREE.Mesh;
  public readonly wireMaterial: THREE.ShaderMaterial;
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

    this.uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.lights,
      {
        uTime: { value: 0 },
        uDrawDown: { value: 0 },
        uWaveZ: { value: -2400 },
        uWaveShadow: { value: 0 },
        uEclipse: { value: 0 },
        uFogDensity: { value: SHARED_FOG_DENSITY },
        uCameraNear: { value: 0.25 },
        uCameraFar: { value: 5000 },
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

    const waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      uniforms: this.uniforms,
      lights: true,
      transparent: false,
      depthWrite: true,
      fog: false,
    });

    this.wireMaterial = new THREE.ShaderMaterial({
      vertexShader: WATER_WIRE_VERT,
      fragmentShader: WATER_WIRE_FRAG,
      uniforms: this.uniforms,
      lights: false,
      wireframe: true,
      transparent: false,
      depthWrite: true,
      fog: false,
    });

    this.waterMesh = new THREE.Mesh(waterGeo, waterMat);
    this.waterMesh.receiveShadow = true;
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
    eclipse: number,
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
    this.uniforms.uEclipse.value = eclipse;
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
    this.wireMaterial.dispose();
  }
}

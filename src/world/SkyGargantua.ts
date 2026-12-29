import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

/** Shared atmosphere & fog constants so sky, ocean, and mega-wave fuse seamlessly with ZERO gap. */
export const SKY_HORIZON_COLOR = new THREE.Color('#b4cadb');
export const SKY_ZENITH_COLOR = new THREE.Color('#1d4b7d');
export const SHARED_FOG_DENSITY = 0.00034;
/** Iconic Miller's Planet elevation (~18.4°) high in the upper-right sky, well above the horizon & wave. */
export const GARGANTUA_DIR = new THREE.Vector3(0.165, 0.315, -0.935).normalize();

/**
 * First-principles horizon in-scattering color:
 *  - Stays luminous, crisp sapphire-silver even during full eclipse (subtle IMAX exposure adaptation,
 *    shifting mood toward refined deep twilight-cerulean rather than gloomy muddy gray!)
 */
export function computeEclipsedHorizonColor(
  skyOcclusion: number,
  eclipse: number,
  target: THREE.Color
): THREE.Color {
  const ambient = Math.max(0.82, Math.min(1.0, (1.0 - skyOcclusion * 0.12) * (1.0 - eclipse * 0.06)));
  const coolR = ambient * (1.0 - eclipse * 0.055);
  const coolG = ambient * (1.0 + eclipse * 0.000);
  const coolB = ambient * (1.0 + eclipse * 0.075);
  target.setRGB(
    SKY_HORIZON_COLOR.r * coolR,
    SKY_HORIZON_COLOR.g * coolG,
    SKY_HORIZON_COLOR.b * coolB
  );
  return target;
}

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec3 vWorldDir;
uniform float uTime;
uniform vec3 uHorizonColor;
uniform vec3 uZenithColor;
uniform vec3 uGargantuaDir;
uniform float uWaveShadow;
uniform float uEclipse;
uniform float uEclipseRim;

vec2 hash22(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}

float gnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(dot(hash22(i + vec2(0.0, 0.0)), f - vec2(0.0, 0.0)),
        dot(hash22(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
    mix(dot(hash22(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)),
        dot(hash22(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x),
    u.y
  ) * 0.5 + 0.5;
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 6; i++) {
    v += a * gnoise(p);
    p = rot * p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

float evalDiskProfile(float rHit, float phiHit, float time) {
  float rIn = 1.78;
  float rOut = 10.2;

  // Smooth inner ramp & graceful outer wisp taper
  float innerFade = smoothstep(rIn, rIn + 0.32, rHit);
  float outerT = smoothstep(rOut, rOut - 2.8, rHit);
  float outerFade = exp(-max(0.0, rHit - 2.3) * 0.31) * outerT;

  // Gentle Keplerian differential rotation so plasma filaments slowly drift in real time
  float phi = phiHit - time * (0.22 / pow(rHit, 0.75));

  // Anti-aliased concentric luminous filaments (authentic Interstellar Gargantua bands)
  float swirl1 = sin(phi * 2.0 + rHit * 1.15);
  float swirl2 = sin(phi * 3.0 - rHit * 1.85);
  float swirl3 = sin(phi * 1.0 + rHit * 2.60);
  float rings = clamp(
    0.58
    + 0.22 * sin(rHit * 8.2 + 0.42 * swirl1)
    + 0.14 * sin(rHit * 15.8 + 0.32 * swirl2)
    + 0.07 * sin(rHit * 24.5 + 0.25 * swirl3),
    0.24,
    1.15
  );

  // Distinct luminous bands: bright inner ring + mid halo + wide wispy outer arcs
  float dIn = (rHit - 2.15) / 0.62;
  float dMid = (rHit - 3.65) / 1.15;
  float dOut = (rHit - 6.1) / 2.0;
  float innerBand = exp(-dIn * dIn) * 1.12;
  float midBand = exp(-dMid * dMid) * 0.70;
  float outerWisp = exp(-dOut * dOut) * 0.38 * (0.62 + 0.38 * sin(rHit * 11.5 + 0.5 * swirl1));

  // Subtle symmetric-leaning relativistic Doppler beaming (left side gently brighter)
  float doppler = 0.95 + 0.09 * (-cos(phiHit));

  float val = innerFade * (outerFade * rings * 1.10 + (innerBand + midBand) * rings + outerWisp) * doppler;
  return clamp(val, 0.0, 2.8);
}

void main() {
  vec3 dir = normalize(vWorldDir);
  float elev = clamp(dir.y, 0.0, 1.0);

  // Crisp high-altitude Prussian-cerulean to pale glacier-mist sky dome (rich editorial color depth!)
  float ambient = clamp((1.0 - uWaveShadow * 0.12) * (1.0 - uEclipse * 0.06), 0.82, 1.0);
  vec3 coolTint = vec3(1.0 - uEclipse * 0.055, 1.0, 1.0 + uEclipse * 0.075);
  vec3 horizBase = uHorizonColor * ambient * coolTint;
  vec3 zenithBase = uZenithColor * ambient * coolTint;
  vec3 col = mix(horizBase, zenithBase, pow(elev, 0.39));

  // Luminous warm champagne-amber atmospheric scatter along Gargantua's horizon band (signature warm/cool cinema contrast!)
  vec3 gFwd = normalize(uGargantuaDir);
  vec3 dirHoriz = normalize(vec3(dir.x, 0.0, dir.z) + vec3(0.0, 0.0, 1e-5));
  vec3 gargHoriz = normalize(vec3(gFwd.x, 0.0, gFwd.z));
  float azimMatch = clamp(dot(dirHoriz, gargHoriz), 0.0, 1.0);
  float horizonWarmBand = exp(-elev * 4.0) * pow(azimMatch, 1.7) * (1.0 - uEclipse * 0.16 + uEclipseRim * 0.50);
  col += vec3(0.27, 0.165, 0.075) * horizonWarmBand;

  // Very gentle atmospheric deepening toward oncoming wave (preserves luminous cerulean clarity, zero gloomy mud)
  float waveSide = (1.0 - smoothstep(-1.0, 0.4, dir.z)) * (1.0 - elev * 0.55);
  col = mix(col, col * vec3(0.93, 0.96, 1.02), waveSide * (0.14 + uWaveShadow * 0.10));

  // Compute sculptural high-altitude stratocumulus & cirrus veils
  float cloudDensity = 0.0;
  float cloudLight = 0.5;
  if (dir.y > 0.005) {
    vec2 p1 = dir.xz / (dir.y + 0.145);
    vec2 drift1 = vec2(uTime * 0.0036, uTime * 0.0018);
    vec2 drift2 = vec2(-uTime * 0.006, uTime * 0.0022);
    float warp = fbm(p1 * 0.62 + drift1);
    float deck = fbm(p1 * 1.12 + warp * 0.55 + drift1 * 1.3);
    float wisps = fbm(p1 * 2.55 - warp * 0.35 + drift2);

    vec2 sunStep = normalize(uGargantuaDir.xz) * 0.16;
    float deckLight = fbm((p1 + sunStep) * 1.12 + warp * 0.55 + drift1 * 1.3);
    cloudLight = clamp(0.54 + (deck - deckLight) * 3.3 + (wisps - 0.5) * 0.48, 0.0, 1.0);
    cloudDensity = smoothstep(0.32, 0.84, deck * 0.72 + wisps * 0.34);
  }

  // Natural cloud parting around Gargantua so deep cerulean sky frames the accretion disk cleanly
  float gAng = acos(clamp(dot(dir, gFwd), -1.0, 1.0));
  float cloudClearMask = smoothstep(0.05, 0.25, gAng);
  cloudDensity *= mix(0.14, 1.0, cloudClearMask);

  // Layer sculptural silver-lined cloudscape (velvety Nordic blue-slate bellies & warm champagne-ivory sunlit edges!)
  if (dir.y > 0.005) {
    float horizonBlend = smoothstep(0.025, 0.24, dir.y);
    vec3 bellyDark = vec3(0.14, 0.25, 0.39) * ambient * coolTint;
    vec3 edgeLight = vec3(0.84, 0.89, 0.94) * ambient * coolTint;
    // Warm golden-apricot cloud rim around Gargantua (glows majestically over the wave crest even during eclipse!)
    float gargCloudRim = exp(-gAng * 3.0) * (1.0 - uEclipse * 0.16 + uEclipseRim * 0.68);
    edgeLight += vec3(0.46, 0.28, 0.12) * gargCloudRim;
    vec3 cloudCol = mix(bellyDark, edgeLight, cloudLight);
    col = mix(col, cloudCol, cloudDensity * 0.46 * horizonBlend);
  }

  // Relativistic Schwarzschild Geodesic Black Hole — Gargantua (Interstellar Miller's Planet look)
  // True screen-right & screen-up basis so tilt tilts cleanly lower-left -> upper-right (/)
  vec3 gRight = normalize(cross(gFwd, vec3(0.0, 1.0, 0.0)));
  vec3 gUp = normalize(cross(gRight, gFwd));

  float gz = dot(dir, gFwd);
  if (gz > 0.30) {
    float invGz = 1.0 / max(gz, 0.35);
    float tx = dot(dir, gRight) * invGz;
    float ty = dot(dir, gUp) * invGz;

    // Tilt ~15.5 deg counter-clockwise (lower-left to upper-right)
    float tilt = 0.27;
    float ct = cos(tilt), st = sin(tilt);
    vec2 p = vec2(tx * ct + ty * st, -tx * st + ty * ct);

    float rScr = length(p);
    float atmosFade = smoothstep(0.03, 0.16, dir.y) * (1.0 - uWaveShadow * 0.10);

    // Luminous golden-champagne atmospheric corona (radiates majestically over the wave crest even during eclipse!)
    float wideClear = clamp(1.0 - uEclipse * 0.38, 0.48, 1.0);
    float coronaBoost = 1.0 + uEclipseRim * 0.75 + uEclipse * 0.32;
    float mistBreak = exp(-rScr * 4.5) * 0.14 * wideClear;
    float halo = exp(-rScr * 12.5) * 0.42 * coronaBoost + exp(-rScr * 3.8) * 0.20 * wideClear;
    col += (vec3(1.0, 0.96, 0.88) * mistBreak + vec3(1.0, 0.79, 0.52) * halo) * atmosFade;

    // Tight elliptical bounding box so 98%+ of skybox pixels skip geodesic integration
    if (abs(p.x) < 0.16 && abs(p.y) < 0.10) {
      // Geodesic camera setup: ~4.6 deg above equatorial plane; scale = 4.55 for distant celestial scale
      float scale = 4.55;
      vec2 s = p * scale;
      float D = 22.0;
      float inc = 0.0803; // ~4.6 degrees
      vec3 camPos = vec3(0.0, D * sin(inc), D * cos(inc));
      vec3 cFwd = normalize(-camPos);
      vec3 cRight = vec3(1.0, 0.0, 0.0);
      vec3 cUp = cross(cRight, cFwd);

      vec3 pos = camPos;
      vec3 vel = normalize(cFwd + s.x * cRight + s.y * cUp);

      // Conserved specific angular momentum squared h^2 = |p x v|^2
      vec3 hVec = cross(pos, vel);
      float h2 = dot(hVec, hVec);

      float rs = 1.0;
      float diskAccum = 0.0;
      float diskWarm = 0.0;
      float minR = 100.0;
      bool hitHorizon = false;

      for (int i = 0; i < 52; i++) {
        float r2 = dot(pos, pos);
        float r = sqrt(r2);
        minR = min(minR, r);

        if (r < rs * 1.04) {
          hitHorizon = true;
          break;
        }
        if (r > 26.0 && dot(pos, vel) > 0.0) {
          break;
        }

        // Adaptive step size: fine near photon sphere, fast far away
        float dt = clamp(r * 0.115, 0.075, 1.35);
        // Exact Schwarzschild null geodesic acceleration: a = -1.5 * rs * h^2 * pos / r^5
        vec3 acc = (-1.5 * rs * h2 / (r2 * r2 * r + 1e-6)) * pos;

        vec3 prevPos = pos;
        vel = normalize(vel + acc * dt);
        pos += vel * dt;

        // Equatorial accretion disk plane crossing (y = 0)
        if (prevPos.y * pos.y <= 0.0 && abs(pos.y - prevPos.y) > 1e-6) {
          float t = -prevPos.y / (pos.y - prevPos.y);
          vec3 hitP = prevPos + t * (pos - prevPos);
          float rHit = length(hitP.xz);
          if (rHit >= 1.78 && rHit <= 10.2) {
            float phiHit = atan(hitP.z, hitP.x);
            float val = evalDiskProfile(rHit, phiHit, uTime);
            float atten = exp(-diskAccum * 0.48);
            diskAccum += val * atten;
            float warmth = clamp((rHit - 1.78) / 4.2, 0.0, 1.0);
            diskWarm = max(diskWarm, warmth);
          }
        }
      }

      // Deep slate-navy event horizon void veiled gracefully by high-altitude atmosphere
      float shadowMask = hitHorizon ? 1.0 : smoothstep(1.535, 1.47, minR);
      vec3 veilCol = col * vec3(0.22, 0.25, 0.31);
      col = mix(col, veilCol, shadowMask * atmosFade);

      // Razor-crisp Einstein photon ring hugging the shadow rim
      float dPh = (minR - 1.545) / 0.052;
      float photonRing = exp(-dPh * dPh) * (1.0 - shadowMask * 0.82) * 1.18;

      // Rich warm amber-champagne outer filaments -> luminous cream-ivory core
      vec3 champagneOuter = vec3(1.00, 0.66, 0.32);
      vec3 champagneMid = vec3(1.00, 0.84, 0.58);
      vec3 ivoryCore = vec3(1.00, 0.96, 0.88);

      vec3 diskCol = mix(champagneMid, champagneOuter, clamp(diskWarm, 0.0, 1.0));
      diskCol = mix(diskCol, ivoryCore, clamp((diskAccum - 0.55) * 0.80, 0.0, 1.0));

      col += (diskCol * clamp(diskAccum, 0.0, 2.6) * 1.12 + ivoryCore * photonRing * 0.88) * atmosFade;
    }
  }

  // Horizon haze lock matching ocean/wave fog color identically above horizon;
  // below horizon (dir.y < 0, only sampled by reflection blur/perturbation beneath y=0)
  // transition to deep water tone so planar reflection NEVER leaks bright sky at the wave base!
  float mistLock = 1.0 - smoothstep(-0.005, 0.075, dir.y);
  col = mix(col, horizBase + vec3(0.16, 0.105, 0.052) * pow(azimMatch, 1.8) * (1.0 - uEclipse * 0.22), mistLock);
  float subHorizon = 1.0 - smoothstep(-0.020, 0.002, dir.y);
  vec3 deepWaterFloor = vec3(0.015, 0.044, 0.072) * ambient * coolTint;
  col = mix(col, deepWaterFloor, subHorizon);

  gl_FragColor = vec4(col, 1.0);
}
`;

export class SkyGargantua {
  public readonly mesh: THREE.Mesh;
  public readonly uniforms: {
    uTime: { value: number };
    uHorizonColor: { value: THREE.Color };
    uZenithColor: { value: THREE.Color };
    uGargantuaDir: { value: THREE.Vector3 };
    uWaveShadow: { value: number };
    uEclipse: { value: number };
    uEclipseRim: { value: number };
  };
  private envTarget: THREE.WebGLRenderTarget | null = null;

  constructor() {
    this.uniforms = {
      uTime: { value: 0 },
      uHorizonColor: { value: SKY_HORIZON_COLOR.clone() },
      uZenithColor: { value: SKY_ZENITH_COLOR.clone() },
      uGargantuaDir: { value: GARGANTUA_DIR.clone() },
      uWaveShadow: { value: 0 },
      uEclipse: { value: 0 },
      uEclipseRim: { value: 0 },
    };

    const geo = new THREE.SphereGeometry(4800, 48, 32);
    const mat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }

  public buildEnvironmentMap(renderer: THREE.WebGLRenderer): THREE.Texture {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    const envGeo = new THREE.SphereGeometry(100, 32, 20);
    const envMat = (this.mesh.material as THREE.ShaderMaterial).clone();
    const envMesh = new THREE.Mesh(envGeo, envMat);
    envScene.add(envMesh);

    const groundGeo = new THREE.CircleGeometry(98, 24);
    const groundMat = new THREE.MeshBasicMaterial({ color: 0x1d3c52 });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -2;
    envScene.add(ground);

    this.envTarget = pmrem.fromScene(envScene, 0.015);
    envGeo.dispose();
    envMat.dispose();
    groundGeo.dispose();
    groundMat.dispose();
    pmrem.dispose();

    return this.envTarget.texture;
  }

  /**
   * Optionally upgrades scene.environment from a 32-bit HDRI at /env/overcast_ocean.hdr
   * while keeping the procedural PMREM sky as an instant zero-latency fallback.
   */
  public async tryLoadHDRI(renderer: THREE.WebGLRenderer, url = '/env/overcast_ocean.hdr'): Promise<THREE.Texture | null> {
    try {
      const head = await fetch(url, { method: 'HEAD' });
      const ct = head.headers.get('content-type') || '';
      // Reject Vite SPA HTML fallback so RGBELoader never parses index.html!
      if (!head.ok || ct.includes('text/html')) return null;
      const loader = new RGBELoader();
      const hdrTex = await loader.loadAsync(url);
      hdrTex.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      const rt = pmrem.fromEquirectangular(hdrTex);
      hdrTex.dispose();
      pmrem.dispose();
      this.envTarget?.dispose();
      this.envTarget = rt;
      return rt.texture;
    } catch {
      return null;
    }
  }

  public update(
    time: number,
    waveShadow: number,
    cameraPos: THREE.Vector3,
    eclipse = 0,
    eclipseRim = 0
  ): void {
    this.uniforms.uTime.value = time;
    this.uniforms.uWaveShadow.value = waveShadow;
    this.uniforms.uEclipse.value = eclipse;
    this.uniforms.uEclipseRim.value = eclipseRim;
    this.mesh.position.copy(cameraPos);
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.envTarget?.dispose();
  }
}

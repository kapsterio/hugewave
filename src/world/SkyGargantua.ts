import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

/** Shared atmosphere & fog constants so sky, ocean, and mega-wave fuse seamlessly with ZERO gap. */
export const SKY_HORIZON_COLOR = new THREE.Color('#a4b2bc');
export const SKY_ZENITH_COLOR = new THREE.Color('#2c3a46');
export const SHARED_FOG_DENSITY = 0.00044;
/** Iconic Miller's Planet elevation (~17°) framed clearly right of title typography. */
export const GARGANTUA_DIR = new THREE.Vector3(0.11, 0.225, -0.968).normalize();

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

void main() {
  vec3 dir = normalize(vWorldDir);
  float elev = clamp(dir.y, 0.0, 1.0);

  // Moody IMAX overcast gradient: luminous pale steel horizon -> dark brooding storm zenith
  vec3 col = mix(uHorizonColor, uZenithColor, pow(elev, 0.50));

  // Directional storm gloom toward the oncoming mega-wave (-Z)
  float waveSide = (1.0 - smoothstep(-1.0, 0.4, dir.z)) * (1.0 - elev * 0.55);
  col = mix(col, col * vec3(0.74, 0.80, 0.87), waveSide * (0.36 + uWaveShadow * 0.45));

  // Compute volumetric storm clouds first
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
    cloudLight = clamp(0.54 + (deck - deckLight) * 3.0 + (wisps - 0.5) * 0.45, 0.0, 1.0);
    cloudDensity = smoothstep(0.28, 0.82, deck * 0.72 + wisps * 0.34);
  }

  // Natural storm-deck parting around Gargantua so clouds frame it instead of smearing flat over the black hole!
  vec3 gFwd = normalize(uGargantuaDir);
  float gAng = acos(clamp(dot(dir, gFwd), -1.0, 1.0));
  float cloudClearMask = smoothstep(0.10, 0.38, gAng);
  cloudDensity *= mix(0.18, 1.0, cloudClearMask);

  // Layer the brooding storm cloudscape FIRST (BEHIND Gargantua's foreground atmospheric veil!)
  if (dir.y > 0.005) {
    float horizonBlend = smoothstep(0.025, 0.24, dir.y);
    vec3 bellyDark = mix(vec3(0.19, 0.25, 0.31), vec3(0.10, 0.15, 0.20), uWaveShadow * 0.68);
    vec3 edgeLight = mix(vec3(0.76, 0.82, 0.86), vec3(0.44, 0.51, 0.58), uWaveShadow * 0.58);
    vec3 cloudCol = mix(bellyDark, edgeLight, cloudLight);
    col = mix(col, cloudCol, cloudDensity * 0.72 * horizonBlend);
  }

  // Iconic Relativistic Kerr Black Hole — Gargantua (clear, awe-inspiring, NOT a grey soap bubble!)
  vec3 gRight = normalize(cross(vec3(0.0, 1.0, 0.0), gFwd));
  vec3 gUp = normalize(cross(gFwd, gRight));

  float gz = dot(dir, gFwd);
  if (gz > 0.20) {
    float tx = dot(dir, gRight);
    float ty = dot(dir, gUp);
    float tilt = -0.17;
    float ct = cos(tilt), st = sin(tilt);
    vec2 p = vec2(tx * ct - ty * st, tx * st + ty * ct) / max(gz, 0.35);

    float r = length(p);
    float Rs = 0.074; // Grand awe-inspiring Interstellar scale framed inside sky break!

    // Tighter warm-ivory atmospheric glow so event horizon void stays ominously pitch-black!
    float halo = exp(-r * 3.4) * 0.26;
    col += vec3(1.0, 0.88, 0.68) * halo * (1.0 - uWaveShadow * 0.48);

    // Doppler beaming: blinding warm-ivory left approaching side -> amber-gold right receding side
    float doppler = mix(0.55, 1.68, 1.0 - smoothstep(-0.24, 0.24, p.x));
    float ang = atan(p.y, p.x);

    // Gravitationally lensed upper & lower warped accretion arches
    float archR = (r - Rs * 1.15) / (0.020 + 0.010 * smoothstep(-0.1, 0.1, p.y));
    float archBand = exp(-archR * archR);
    float archFibers = 0.48 + 0.52 * fbm(vec2(ang * 6.0 + uTime * 0.03, r * 44.0));
    float upperMask = smoothstep(-0.012, 0.035, p.y);
    float lowerMask = (1.0 - smoothstep(-0.035, 0.012, p.y)) * 0.78;
    float archGlow = archBand * (upperMask + lowerMask) * archFibers * doppler;

    // Horizontal relativistic multi-filament accretion disk crossing IN FRONT of event horizon
    float diskThick = 0.0068 + 0.016 * smoothstep(Rs * 0.42, Rs * 2.5, abs(p.x));
    float diskBand = exp(-pow(p.y / diskThick, 2.0));
    float diskRadial = smoothstep(Rs * 0.35, Rs * 0.94, abs(p.x)) * exp(-max(0.0, abs(p.x) - Rs * 1.02) * 4.4);
    float diskBands = 0.38 + 0.62 * fbm(vec2(p.x * 26.0 - uTime * 0.18, p.y * 120.0));
    float diskGlow = diskBand * diskRadial * diskBands * doppler * 2.1;

    // Razor-crisp Einstein photon ring
    float photonRing = exp(-pow((r - Rs * 1.012) / 0.0028, 2.0)) * 1.35 * doppler;

    float atmosFade = smoothstep(0.03, 0.16, dir.y) * (1.0 - uWaveShadow * 0.38);
    float bhShadow = smoothstep(Rs * 0.95, Rs * 1.025, r);

    // True deep pitch-black event horizon void (NO washed-out grey inside!)
    vec3 voidCore = mix(col, vec3(0.002, 0.004, 0.007), 0.985 * atmosFade);
    col = mix(voidCore, col, bhShadow);

    vec3 warmGold = vec3(1.0, 0.74, 0.42);
    vec3 ivoryHot = vec3(1.0, 0.98, 0.92);
    vec3 diskCol = mix(warmGold, ivoryHot, clamp(diskGlow * 0.55, 0.0, 1.0));
    col += diskCol * (archGlow * 0.85 + diskGlow * 1.25 + photonRing * 0.78) * atmosFade;
  }

  // Horizon haze lock matching ocean/wave fog color identically
  float mistLock = 1.0 - smoothstep(-0.02, 0.075, dir.y);
  vec3 finalHorizon = mix(uHorizonColor, uHorizonColor * vec3(0.68, 0.74, 0.81), uWaveShadow * 0.52);
  col = mix(col, finalHorizon, mistLock);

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
  };
  private envTarget: THREE.WebGLRenderTarget | null = null;

  constructor() {
    this.uniforms = {
      uTime: { value: 0 },
      uHorizonColor: { value: SKY_HORIZON_COLOR.clone() },
      uZenithColor: { value: SKY_ZENITH_COLOR.clone() },
      uGargantuaDir: { value: GARGANTUA_DIR.clone() },
      uWaveShadow: { value: 0 },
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
    const groundMat = new THREE.MeshBasicMaterial({ color: 0x162028 });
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

  public update(time: number, waveShadow: number, cameraPos: THREE.Vector3): void {
    this.uniforms.uTime.value = time;
    this.uniforms.uWaveShadow.value = waveShadow;
    this.mesh.position.copy(cameraPos);
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.envTarget?.dispose();
  }
}

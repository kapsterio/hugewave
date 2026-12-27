import * as THREE from 'three';

const SHEET_VERT = /* glsl */ `
precision highp float;

attribute vec4 aOrigin; // xyz: world spawn, w: birthTime
attribute vec4 aVel;    // xyz: launch vel, w: scale
attribute vec2 aMeta;   // x: maxLife, y: seed

uniform float uTime;

varying vec2 vUv;
varying float vAge;
varying float vSeed;
varying vec3 vWorldPos;
varying vec3 vNormal;

void main() {
  vUv = uv;
  float age = (uTime - aOrigin.w) / max(0.001, aMeta.x);
  vAge = age;
  vSeed = aMeta.y;

  if (age < 0.0 || age >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 0.0);
    return;
  }

  float t = age * aMeta.x;
  vec3 vel = aVel.xyz;
  float drag = 1.65;
  float expD = (1.0 - exp(-drag * t)) / drag;
  vec3 basePos = aOrigin.xyz + vel * expD + vec3(0.0, -5.8 * t * t, 0.0);

  // Align fan sheet outward along horizontal launch direction
  vec2 hd = normalize(vel.xz + vec2(0.0001, 0.0001));
  vec3 right = vec3(-hd.y, 0.0, hd.x);
  vec3 fwd = vec3(hd.x, 0.0, hd.y);
  vec3 up = vec3(0.0, 1.0, 0.0);

  float spreadX = aVel.w * (0.65 + age * 1.65);
  float spreadY = aVel.w * (0.55 + age * 1.10);
  // Curl lip outward & droop downward with gravity as sheet arcs!
  float archOut = position.y * spreadY * (0.45 + age * 0.72) + pow(position.y, 2.0) * 0.25 * aVel.w;
  float droopY = position.y * spreadY * (1.0 - age * 0.42) - position.y * position.y * age * 0.28 * aVel.w;
  float cup = -abs(position.x) * position.x * 0.14;

  vec3 localOff = right * (position.x * spreadX) + fwd * (archOut + cup) + up * max(-basePos.y + 0.02, droopY);
  vec3 wp = basePos + localOff;
  wp.y = max(0.015, wp.y);

  vWorldPos = wp;
  // Approximate outward cupped liquid normal
  vNormal = normalize(fwd * 0.8 + up * (0.5 - position.y * 0.4) + right * (position.x * 0.55));

  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const SHEET_FRAG = /* glsl */ `
precision highp float;

uniform vec3 uHorizonColor;
uniform vec3 uGargantuaDir;
uniform float uWaveShadow;

varying vec2 vUv;
varying float vAge;
varying float vSeed;
varying vec3 vWorldPos;
varying vec3 vNormal;

vec2 sHash22(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}
float sNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(dot(sHash22(i), f), dot(sHash22(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
    mix(dot(sHash22(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), dot(sHash22(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x),
    u.y
  ) * 0.5 + 0.5;
}
float sFbm(vec2 p) {
  float v = 0.55 * sNoise(p);
  p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.15 + vec2(3.7, 1.9);
  v += 0.30 * sNoise(p);
  p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.25 + vec2(1.1, 5.3);
  return v + 0.15 * sNoise(p);
}

void main() {
  if (vAge < 0.0 || vAge >= 1.0) discard;

  // Stretch upward coordinates so liquid sheet tears into authentic vertical ribbons & filaments!
  vec2 np = vec2(vUv.x * 4.8 + vSeed * 17.3, vUv.y * 2.2 - vAge * 1.45 + vSeed * 9.1);
  float n1 = sFbm(np);
  float n2 = sNoise(np * 2.6 + vec2(n1 * 1.4, -vAge * 2.2));
  float tearField = n1 * 0.66 + n2 * 0.34;

  // Taper edges softly into serrated liquid crown fingers
  float sideMask = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
  float botMask = smoothstep(0.0, 0.14, vUv.y);
  float topMask = smoothstep(1.0, 0.62, vUv.y + (n1 - 0.5) * 0.42);
  float density = tearField * sideMask * botMask * topMask;

  // Domain-warped alpha erosion: liquid sheet visibly tears into holes & filaments over lifetime!
  float threshold = mix(0.18, 0.72, pow(vAge, 0.88));
  float alpha = smoothstep(threshold, threshold + 0.22, density);
  alpha *= (1.0 - smoothstep(0.75, 1.0, vAge)) * smoothstep(0.0, 0.06, vAge);
  if (alpha < 0.04) discard;

  vec3 N = normalize(vNormal + vec3((n2 - 0.5) * 0.55, (n1 - 0.5) * 0.45, 0.0));
  vec3 V = normalize(cameraPosition - vWorldPos);
  float fresnel = pow(1.0 - abs(dot(N, V)), 2.4);

  // Sunlit aerated sea-glass core -> crisp white froth (eliminates dark muddy grey blast chunks!)
  vec3 coreWater = mix(vec3(0.24, 0.34, 0.40), uHorizonColor * 0.96, fresnel * 0.85);
  float rimFoam = smoothstep(0.22, 0.82, vUv.y) * smoothstep(0.28, 0.72, n2);
  vec3 foamCol = mix(vec3(0.89, 0.93, 0.96), vec3(0.62, 0.68, 0.74), uWaveShadow * 0.40);
  vec3 col = mix(coreWater, foamCol, clamp(rimFoam * 0.85 + fresnel * 0.48, 0.0, 0.95));

  // Crisp Gargantua specular glint on glistening wet liquid ribbon
  vec3 H = normalize(normalize(uGargantuaDir + vec3(0.0, 0.3, 0.0)) + V);
  float spec = pow(max(0.0, dot(N, H)), 64.0) * 0.95;
  col += vec3(1.0, 0.95, 0.86) * spec;

  gl_FragColor = vec4(col, alpha * 0.88);
}
`;

const DROP_VERT = /* glsl */ `
precision highp float;

attribute vec4 aDropOrigin; // xyz: pos, w: birthTime
attribute vec4 aDropVel;    // xyz: vel, w: size

uniform float uTime;

varying vec2 vUv;
varying float vAge;
varying float vSpeed;

void main() {
  vUv = uv;
  float maxLife = 0.78;
  float age = (uTime - aDropOrigin.w) / maxLife;
  vAge = age;
  if (age < 0.0 || age >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 0.0);
    return;
  }

  float t = age * maxLife;
  float drag = 1.45;
  float expD = (1.0 - exp(-drag * t)) / drag;
  vec3 pos = aDropOrigin.xyz + aDropVel.xyz * expD + vec3(0.0, -6.38 * t * t, 0.0);
  if (pos.y < 0.01) {
    gl_Position = vec4(2.0, 2.0, 2.0, 0.0);
    return;
  }

  // Instantaneous velocity vector for true anisotropic motion-streak alignment!
  vec3 instVel = aDropVel.xyz * exp(-drag * t) + vec3(0.0, -12.76 * t, 0.0);
  float spd = length(instVel);
  vSpeed = spd;

  vec3 toCam = normalize(cameraPosition - pos);
  vec3 vDir = instVel / max(spd, 0.001);
  vec3 side = normalize(cross(toCam, vDir) + vec3(0.0001));

  float width = aDropVel.w;
  float lengthStretch = aDropVel.w * clamp(1.0 + spd * 0.24, 1.0, 2.6);
  vec3 wp = pos + side * (position.x * width) + vDir * (position.y * lengthStretch);

  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const DROP_FRAG = /* glsl */ `
precision highp float;

uniform vec3 uHorizonColor;
uniform float uWaveShadow;

varying vec2 vUv;
varying float vAge;
varying float vSpeed;

void main() {
  if (vAge < 0.0 || vAge >= 1.0) discard;
  vec2 c = vUv - 0.5;
  // Tapered teardrop streak shape
  float rx = c.x / 0.42;
  float ry = c.y / 0.48;
  float d = rx * rx + ry * ry;
  if (d > 1.0) discard;

  float edge = pow(1.0 - d, 1.6);
  float brightCore = pow(max(0.0, 1.0 - d * 2.2), 2.5);
  vec3 base = mix(uHorizonColor * 0.75, vec3(0.95, 0.98, 1.0), brightCore * 0.88 + 0.15);
  base *= mix(1.0, 0.65, uWaveShadow * 0.5);
  float alpha = edge * (1.0 - smoothstep(0.68, 1.0, vAge)) * clamp(0.45 + vSpeed * 0.06, 0.45, 0.88);
  gl_FragColor = vec4(base, alpha);
}
`;

export interface SplashImpactCallback {
  (wx: number, wz: number, radius: number, strength: number, foam: number): void;
}

/**
 * 4-Layer Photorealistic Fluid Splash System:
 *   1. 3D deforming tearing liquid fan sheets (InstancedMesh, domain-warped alpha erosion + Fresnel)
 *   2. Anisotropic velocity-stretched glistening ballistic droplet streaks (1.3G gravity + air drag)
 *   3. Secondary ripple/foam callback into 512x512 GPU WaterSimulation
 *   4. Radial launch blast splash sheets + first-person visor wetness impulse
 */
export class WaterSplashSystem {
  public readonly group = new THREE.Group();
  public visorWetnessImpulse = 0;

  private readonly maxSheets = 220;
  private readonly sheetMesh: THREE.InstancedMesh;
  private readonly sheetOrigin: Float32Array;
  private readonly sheetVel: Float32Array;
  private readonly sheetMeta: Float32Array;
  private sheetCursor = 0;

  private readonly maxDrops = 560;
  private readonly dropMesh: THREE.InstancedMesh;
  private readonly dropOrigin: Float32Array;
  private readonly dropVel: Float32Array;
  private dropCursor = 0;

  private readonly sheetUniforms: Record<string, THREE.IUniform>;
  private readonly dropUniforms: Record<string, THREE.IUniform>;
  private currentTime = 0;

  constructor(horizonColor: THREE.Color, gargantuaDir: THREE.Vector3) {
    // --- Layer A: Subdivided cupped 3D liquid fan-sheet ---
    const sGeo = new THREE.PlaneGeometry(1, 1, 5, 5);
    sGeo.translate(0, 0.5, 0); // pivot at water contact bottom edge!

    this.sheetOrigin = new Float32Array(this.maxSheets * 4);
    this.sheetVel = new Float32Array(this.maxSheets * 4);
    this.sheetMeta = new Float32Array(this.maxSheets * 2);
    for (let i = 0; i < this.maxSheets; i++) {
      this.sheetOrigin[i * 4 + 3] = -999;
    }
    sGeo.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(this.sheetOrigin, 4));
    sGeo.setAttribute('aVel', new THREE.InstancedBufferAttribute(this.sheetVel, 4));
    sGeo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(this.sheetMeta, 2));

    this.sheetUniforms = {
      uTime: { value: 0 },
      uHorizonColor: { value: horizonColor.clone() },
      uGargantuaDir: { value: gargantuaDir.clone() },
      uWaveShadow: { value: 0 },
    };
    const sMat = new THREE.ShaderMaterial({
      vertexShader: SHEET_VERT,
      fragmentShader: SHEET_FRAG,
      uniforms: this.sheetUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.sheetMesh = new THREE.InstancedMesh(sGeo, sMat, this.maxSheets);
    this.sheetMesh.frustumCulled = false;
    this.sheetMesh.renderOrder = 4;
    this.group.add(this.sheetMesh);

    // --- Layer B: Velocity-stretched glistening ballistic droplet streaks ---
    const dGeo = new THREE.PlaneGeometry(1, 1);
    this.dropOrigin = new Float32Array(this.maxDrops * 4);
    this.dropVel = new Float32Array(this.maxDrops * 4);
    for (let i = 0; i < this.maxDrops; i++) {
      this.dropOrigin[i * 4 + 3] = -999;
    }
    dGeo.setAttribute('aDropOrigin', new THREE.InstancedBufferAttribute(this.dropOrigin, 4));
    dGeo.setAttribute('aDropVel', new THREE.InstancedBufferAttribute(this.dropVel, 4));

    this.dropUniforms = {
      uTime: { value: 0 },
      uHorizonColor: { value: horizonColor.clone() },
      uWaveShadow: { value: 0 },
    };
    const dMat = new THREE.ShaderMaterial({
      vertexShader: DROP_VERT,
      fragmentShader: DROP_FRAG,
      uniforms: this.dropUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.dropMesh = new THREE.InstancedMesh(dGeo, dMat, this.maxDrops);
    this.dropMesh.frustumCulled = false;
    this.dropMesh.renderOrder = 5;
    this.group.add(this.dropMesh);
  }

  private emitSheet(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    scale: number, maxLife: number
  ): void {
    const i = this.sheetCursor;
    this.sheetCursor = (this.sheetCursor + 1) % this.maxSheets;
    this.sheetOrigin[i * 4] = x;
    this.sheetOrigin[i * 4 + 1] = y;
    this.sheetOrigin[i * 4 + 2] = z;
    this.sheetOrigin[i * 4 + 3] = this.currentTime;
    this.sheetVel[i * 4] = vx;
    this.sheetVel[i * 4 + 1] = vy;
    this.sheetVel[i * 4 + 2] = vz;
    this.sheetVel[i * 4 + 3] = scale;
    this.sheetMeta[i * 2] = maxLife;
    this.sheetMeta[i * 2 + 1] = Math.random();
  }

  private emitDrop(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    size: number
  ): void {
    const i = this.dropCursor;
    this.dropCursor = (this.dropCursor + 1) % this.maxDrops;
    this.dropOrigin[i * 4] = x;
    this.dropOrigin[i * 4 + 1] = y;
    this.dropOrigin[i * 4 + 2] = z;
    this.dropOrigin[i * 4 + 3] = this.currentTime;
    this.dropVel[i * 4] = vx;
    this.dropVel[i * 4 + 1] = vy;
    this.dropVel[i * 4 + 2] = vz;
    this.dropVel[i * 4 + 3] = size;
  }

  /** Erupts a realistic boot-wading liquid crown fan + ballistic droplet arc! */
  public spawnFootSplash(
    wx: number,
    wz: number,
    dirX: number,
    dirZ: number,
    intensity = 1.0,
    onImpact?: SplashImpactCallback
  ): void {
    const sheetCount = Math.round(4 + intensity * 3);
    const baseAngle = Math.atan2(dirZ, dirX);
    for (let k = 0; k < sheetCount; k++) {
      const ang = baseAngle + ((k / sheetCount) - 0.5) * Math.PI * 1.9 + (Math.random() - 0.5) * 0.45;
      const hSpd = (1.1 + Math.random() * 1.8) * intensity;
      const vy = (1.4 + Math.random() * 1.1) * intensity;
      this.emitSheet(
        wx + Math.cos(ang) * 0.14,
        0.02,
        wz + Math.sin(ang) * 0.14,
        Math.cos(ang) * hSpd,
        vy,
        Math.sin(ang) * hSpd,
        (0.20 + Math.random() * 0.16) * Math.min(1.25, 0.72 + intensity * 0.28),
        0.38 + Math.random() * 0.20
      );
    }

    const dropCount = Math.round(14 + intensity * 14);
    for (let k = 0; k < dropCount; k++) {
      const ang = Math.random() * Math.PI * 2;
      const hSpd = (1.2 + Math.random() * 3.8) * intensity;
      const vy = (2.1 + Math.random() * 3.9) * intensity;
      this.emitDrop(
        wx + Math.cos(ang) * 0.12,
        0.05,
        wz + Math.sin(ang) * 0.12,
        Math.cos(ang) * hSpd,
        vy,
        Math.sin(ang) * hSpd,
        0.020 + Math.random() * 0.026
      );
    }

    if (onImpact) {
      onImpact(wx, wz, 0.65 * Math.min(1.4, intensity), -0.26 - intensity * 0.12, 0.62 * Math.min(1.3, intensity));
    }

    // Subtle visor spray accumulation on heavy wading kicks
    this.visorWetnessImpulse = Math.min(1, this.visorWetnessImpulse + 0.08 * intensity);
    this.markDirty();
  }

  /** Erupts an explosive radial liquid splash wall around the Ranger during ignition! */
  public spawnLaunchSplashRing(pos: THREE.Vector3, intensity = 1.0): void {
    const sheets = Math.round(12 * intensity);
    for (let k = 0; k < sheets; k++) {
      const ang = (k / sheets) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
      const rad = 3.2 + Math.random() * 2.8;
      const spd = (14.0 + Math.random() * 16.0) * intensity;
      this.emitSheet(
        pos.x + Math.cos(ang) * rad,
        0.04,
        pos.z + Math.sin(ang) * rad,
        Math.cos(ang) * spd,
        (3.8 + Math.random() * 4.4) * intensity,
        Math.sin(ang) * spd,
        1.85 + Math.random() * 1.45,
        0.55 + Math.random() * 0.35
      );
    }

    const drops = Math.round(28 * intensity);
    for (let k = 0; k < drops; k++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 2.6 + Math.random() * 3.8;
      const spd = (12.0 + Math.random() * 26.0) * intensity;
      this.emitDrop(
        pos.x + Math.cos(ang) * rad,
        0.12,
        pos.z + Math.sin(ang) * rad,
        Math.cos(ang) * spd,
        (3.2 + Math.random() * 7.5) * intensity,
        Math.sin(ang) * spd,
        0.055 + Math.random() * 0.065
      );
    }

    this.markDirty();
  }

  public clear(): void {
    for (let i = 0; i < this.maxSheets; i++) this.sheetOrigin[i * 4 + 3] = -999;
    for (let i = 0; i < this.maxDrops; i++) this.dropOrigin[i * 4 + 3] = -999;
    this.visorWetnessImpulse = 0;
    this.markDirty();
  }

  private markDirty(): void {
    (this.sheetMesh.geometry.attributes.aOrigin as THREE.InstancedBufferAttribute).needsUpdate = true;
    (this.sheetMesh.geometry.attributes.aVel as THREE.InstancedBufferAttribute).needsUpdate = true;
    (this.sheetMesh.geometry.attributes.aMeta as THREE.InstancedBufferAttribute).needsUpdate = true;
    (this.dropMesh.geometry.attributes.aDropOrigin as THREE.InstancedBufferAttribute).needsUpdate = true;
    (this.dropMesh.geometry.attributes.aDropVel as THREE.InstancedBufferAttribute).needsUpdate = true;
  }

  public update(time: number, waveShadow: number): void {
    this.currentTime = time;
    this.sheetUniforms.uTime.value = time;
    this.sheetUniforms.uWaveShadow.value = waveShadow;
    this.dropUniforms.uTime.value = time;
    this.dropUniforms.uWaveShadow.value = waveShadow;
    this.visorWetnessImpulse = Math.max(0, this.visorWetnessImpulse - 0.008);
  }

  public dispose(): void {
    this.sheetMesh.geometry.dispose();
    (this.sheetMesh.material as THREE.Material).dispose();
    this.dropMesh.geometry.dispose();
    (this.dropMesh.material as THREE.Material).dispose();
  }
}

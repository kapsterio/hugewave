import * as THREE from 'three';

/**
 * Photorealistic Fine Water Spray & Mist System (NO fake floating rectangular cards!):
 *   1. Crisp glistening ballistic micro-droplet arcs (960 instanced teardrops under 1.3G gravity + air drag)
 *   2. Soft radial-feathered low-hugging sea-mist / aerated spray wisps (zero hard polygon edges!)
 *   3. Secondary ripple & foam callback into the 512x512 GPU WaterSimulation heightfield
 *   4. Launch blast radial spray ring + visor wetness impulse
 */

const MIST_VERT = /* glsl */ `
precision highp float;

attribute vec4 aOrigin; // xyz: world spawn, w: birthTime
attribute vec4 aVel;    // xyz: initial velocity, w: baseRadius
attribute vec3 aMeta;   // x: maxLife, y: seed, z: maxAlpha

uniform float uTime;

varying vec2 vUv;
varying float vAge;
varying float vSeed;
varying float vMaxAlpha;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  float age = (uTime - aOrigin.w) / max(0.001, aMeta.x);
  vAge = age;
  vSeed = aMeta.y;
  vMaxAlpha = aMeta.z;

  if (age < 0.0 || age >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 0.0);
    return;
  }

  float t = age * aMeta.x;
  float drag = 2.8;
  float expD = (1.0 - exp(-drag * t)) / drag;
  // Low-hugging sea mist arc under 1.3G gravity + rapid air drag
  vec3 center = aOrigin.xyz + aVel.xyz * expD + vec3(0.0, -3.2 * t * t, 0.0);
  center.y = max(0.03, center.y);

  // Softly expand as fine mist disperses into air
  float radius = aVel.w * (0.55 + pow(age, 0.65) * 1.45);

  // Camera-facing billboard with slight random roll so puffs never align like cards
  float ang = vSeed * 6.28318 + age * (vSeed - 0.5) * 1.2;
  float c = cos(ang);
  float s = sin(ang);
  vec2 rotPos = vec2(position.x * c - position.y * s, position.x * s + position.y * c);

  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 wp = center + (right * rotPos.x + up * rotPos.y) * radius;
  wp.y = max(0.01, wp.y);

  vWorldPos = wp;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const MIST_FRAG = /* glsl */ `
precision highp float;

uniform vec3 uHorizonColor;
uniform vec3 uGargantuaDir;
uniform float uWaveShadow;
uniform float uEclipse;

varying vec2 vUv;
varying float vAge;
varying float vSeed;
varying float vMaxAlpha;
varying vec3 vWorldPos;

vec2 mHash(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}
float mNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(dot(mHash(i), f), dot(mHash(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
    mix(dot(mHash(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), dot(mHash(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x),
    u.y
  ) * 0.5 + 0.5;
}
float mFbm(vec2 p) {
  float v = 0.55 * mNoise(p);
  p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.1 + vec2(3.1, 1.7);
  v += 0.30 * mNoise(p);
  p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.2 + vec2(1.4, 4.9);
  return v + 0.15 * mNoise(p);
}

void main() {
  if (vAge < 0.0 || vAge >= 1.0) discard;

  // Strictly circular feathered falloff -> ZERO hard card edges ever!
  vec2 c = vUv - 0.5;
  float r = length(c) * 2.0;
  if (r >= 1.0) discard;

  float radial = pow(1.0 - r * r, 2.3);
  float cloud = mFbm(vUv * 4.2 + vec2(vSeed * 13.7, vSeed * 7.3 - vAge * 0.8));
  float fine  = mNoise(vUv * 9.5 - vec2(vSeed * 5.1, vAge * 1.4));
  float wisp = smoothstep(0.26, 0.78, cloud * 0.68 + fine * 0.32);

  float lifeEnv = smoothstep(0.0, 0.14, vAge) * pow(1.0 - vAge, 1.55);
  float alpha = radial * wisp * lifeEnv * vMaxAlpha;
  if (alpha < 0.008) discard;

  // Luminous glacial ocean-mist shading matching sky atmosphere & eclipse adaptation
  vec3 V = normalize(cameraPosition - vWorldPos);
  float sunBack = pow(max(0.0, dot(-V, normalize(uGargantuaDir))), 3.0) * 0.28 * mix(0.35, 1.0, clamp(1.0 - uEclipse, 0.0, 1.0));
  vec3 mistBase = mix(vec3(0.84, 0.91, 0.96), uHorizonColor * 1.12, 0.48);
  mistBase *= mix(1.0, 0.88, uWaveShadow * 0.55);
  vec3 col = mistBase + vec3(1.00, 0.93, 0.82) * sunBack;

  gl_FragColor = vec4(col, alpha);
}
`;

const DROP_VERT = /* glsl */ `
precision highp float;

attribute vec4 aDropOrigin; // xyz: pos, w: birthTime
attribute vec4 aDropVel;    // xyz: vel, w: radius
attribute vec2 aDropMeta;   // x: maxLife, y: seed

uniform float uTime;

varying vec2 vUv;
varying float vAge;
varying float vSpeed;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  float maxLife = max(0.05, aDropMeta.x);
  float age = (uTime - aDropOrigin.w) / maxLife;
  vAge = age;
  if (age < 0.0 || age >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 0.0);
    return;
  }

  float t = age * maxLife;
  float drag = 1.65;
  float expD = (1.0 - exp(-drag * t)) / drag;
  // True 1.3G Miller's Planet gravity (12.74 m/s^2 -> -6.37 * t^2)
  vec3 pos = aDropOrigin.xyz + aDropVel.xyz * expD + vec3(0.0, -6.37 * t * t, 0.0);
  if (pos.y < 0.005) {
    gl_Position = vec4(2.0, 2.0, 2.0, 0.0);
    return;
  }

  vec3 instVel = aDropVel.xyz * exp(-drag * t) + vec3(0.0, -12.74 * t, 0.0);
  float spd = length(instVel);
  vSpeed = spd;

  vec3 toCam = normalize(cameraPosition - pos);
  vec3 vDir = instVel / max(spd, 0.001);
  vec3 side = normalize(cross(toCam, vDir) + vec3(0.0001));

  // Crisp micro-beads that subtly elongate only at high speeds (never chunky bars!)
  float w = aDropVel.w * (1.0 - age * 0.25);
  float l = w * clamp(1.0 + spd * 0.16, 1.0, 2.15);
  vec3 wp = pos + side * (position.x * w) + vDir * (position.y * l);

  vWorldPos = wp;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const DROP_FRAG = /* glsl */ `
precision highp float;

uniform vec3 uHorizonColor;
uniform vec3 uGargantuaDir;
uniform float uWaveShadow;
uniform float uEclipse;

varying vec2 vUv;
varying float vAge;
varying float vSpeed;
varying vec3 vWorldPos;

void main() {
  if (vAge < 0.0 || vAge >= 1.0) discard;
  vec2 c = (vUv - 0.5) * 2.0;
  float r2 = dot(c, c);
  if (r2 > 1.0) discard;

  // Physically inspired refractive water bead: crisp bright catchlight + cool translucent body + dark rim meniscus
  float h = sqrt(max(0.0, 1.0 - r2));
  float rim = smoothstep(0.55, 0.96, sqrt(r2));
  vec2 glintOff = c - vec2(-0.28, 0.30);
  float glint = exp(-dot(glintOff, glintOff) * 9.5);

  vec3 waterBody = mix(uHorizonColor * 0.76, vec3(0.90, 0.96, 1.00), h * 0.65 + 0.24);
  waterBody = mix(waterBody, vec3(0.34, 0.48, 0.58), rim * 0.36);
  waterBody += vec3(1.0, 0.97, 0.89) * glint * 0.90 * mix(0.55, 1.0, clamp(1.0 - uEclipse, 0.0, 1.0));
  waterBody *= mix(1.0, 0.88, uWaveShadow * 0.55);

  float alpha = pow(1.0 - r2, 1.15) * (1.0 - smoothstep(0.70, 1.0, vAge)) * clamp(0.42 + vSpeed * 0.05, 0.42, 0.84);
  gl_FragColor = vec4(waterBody, alpha);
}
`;

export interface SplashImpactCallback {
  (wx: number, wz: number, radius: number, strength: number, foam: number): void;
}

export class WaterSplashSystem {
  public readonly group = new THREE.Group();
  public visorWetnessImpulse = 0;

  private readonly maxMist = 200;
  private readonly mistMesh: THREE.InstancedMesh;
  private readonly mistOrigin: Float32Array;
  private readonly mistVel: Float32Array;
  private readonly mistMeta: Float32Array;
  private mistCursor = 0;

  private readonly maxDrops = 960;
  private readonly dropMesh: THREE.InstancedMesh;
  private readonly dropOrigin: Float32Array;
  private readonly dropVel: Float32Array;
  private readonly dropMeta: Float32Array;
  private dropCursor = 0;

  private readonly mistUniforms: Record<string, THREE.IUniform>;
  private readonly dropUniforms: Record<string, THREE.IUniform>;
  private currentTime = 0;
  private dirty = false;

  constructor(horizonColor: THREE.Color, gargantuaDir: THREE.Vector3) {
    // --- Layer 1: Soft low-hugging aerated sea-mist spray wisps ---
    const mGeo = new THREE.PlaneGeometry(1, 1);
    this.mistOrigin = new Float32Array(this.maxMist * 4);
    this.mistVel = new Float32Array(this.maxMist * 4);
    this.mistMeta = new Float32Array(this.maxMist * 3);
    for (let i = 0; i < this.maxMist; i++) {
      this.mistOrigin[i * 4 + 3] = -999;
    }
    mGeo.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(this.mistOrigin, 4));
    mGeo.setAttribute('aVel', new THREE.InstancedBufferAttribute(this.mistVel, 4));
    mGeo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(this.mistMeta, 3));

    this.mistUniforms = {
      uTime: { value: 0 },
      uHorizonColor: { value: horizonColor.clone() },
      uGargantuaDir: { value: gargantuaDir.clone() },
      uWaveShadow: { value: 0 },
      uEclipse: { value: 0 },
    };
    const mMat = new THREE.ShaderMaterial({
      vertexShader: MIST_VERT,
      fragmentShader: MIST_FRAG,
      uniforms: this.mistUniforms,
      transparent: true,
      depthWrite: false,
    });
    this.mistMesh = new THREE.InstancedMesh(mGeo, mMat, this.maxMist);
    this.mistMesh.frustumCulled = false;
    this.mistMesh.renderOrder = 4;
    this.group.add(this.mistMesh);

    // --- Layer 2: Crisp glistening ballistic micro-droplets ---
    const dGeo = new THREE.PlaneGeometry(1, 1);
    this.dropOrigin = new Float32Array(this.maxDrops * 4);
    this.dropVel = new Float32Array(this.maxDrops * 4);
    this.dropMeta = new Float32Array(this.maxDrops * 2);
    for (let i = 0; i < this.maxDrops; i++) {
      this.dropOrigin[i * 4 + 3] = -999;
    }
    dGeo.setAttribute('aDropOrigin', new THREE.InstancedBufferAttribute(this.dropOrigin, 4));
    dGeo.setAttribute('aDropVel', new THREE.InstancedBufferAttribute(this.dropVel, 4));
    dGeo.setAttribute('aDropMeta', new THREE.InstancedBufferAttribute(this.dropMeta, 2));

    this.dropUniforms = {
      uTime: { value: 0 },
      uHorizonColor: { value: horizonColor.clone() },
      uGargantuaDir: { value: gargantuaDir.clone() },
      uWaveShadow: { value: 0 },
      uEclipse: { value: 0 },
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

  private emitMist(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    radius: number, maxLife: number, maxAlpha: number
  ): void {
    const i = this.mistCursor;
    this.mistCursor = (this.mistCursor + 1) % this.maxMist;
    this.mistOrigin[i * 4] = x;
    this.mistOrigin[i * 4 + 1] = y;
    this.mistOrigin[i * 4 + 2] = z;
    this.mistOrigin[i * 4 + 3] = this.currentTime;
    this.mistVel[i * 4] = vx;
    this.mistVel[i * 4 + 1] = vy;
    this.mistVel[i * 4 + 2] = vz;
    this.mistVel[i * 4 + 3] = radius;
    this.mistMeta[i * 3] = maxLife;
    this.mistMeta[i * 3 + 1] = Math.random();
    this.mistMeta[i * 3 + 2] = maxAlpha;
    this.dirty = true;
  }

  private emitDrop(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    size: number, maxLife = 0.65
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
    this.dropMeta[i * 2] = maxLife;
    this.dropMeta[i * 2 + 1] = Math.random();
    this.dirty = true;
  }

  /**
   * Subtle continuous fine micro-droplets kicked off a shin slicing through shallow water!
   */
  public spawnShinSpray(
    wx: number,
    wz: number,
    velX: number,
    velZ: number,
    speed: number
  ): void {
    if (speed < 1.6) return;
    const norm = Math.min(1.0, (speed - 1.4) / 6.5);
    const baseAngle = Math.atan2(velZ, velX);
    const count = Math.random() < norm * 0.85 ? (speed > 5.0 ? 3 : 2) : 1;

    for (let k = 0; k < count; k++) {
      // Spray fans forward & laterally outward from shin bow-wave
      const sideSign = Math.random() < 0.5 ? -1 : 1;
      const ang = baseAngle + sideSign * (0.28 + Math.random() * 0.88);
      const hSpd = (0.75 + Math.random() * 1.65) * (0.55 + norm * 0.75);
      const vy = (0.95 + Math.random() * 1.55) * (0.55 + norm * 0.75);
      this.emitDrop(
        wx + Math.cos(ang) * 0.08,
        0.03 + Math.random() * 0.05,
        wz + Math.sin(ang) * 0.08,
        Math.cos(ang) * hSpd,
        vy,
        Math.sin(ang) * hSpd,
        0.010 + Math.random() * 0.012,
        0.42 + Math.random() * 0.25
      );
    }

    if (speed > 4.2 && Math.random() < 0.28) {
      const ang = baseAngle + (Math.random() - 0.5) * 1.4;
      this.emitMist(
        wx + Math.cos(ang) * 0.12,
        0.05,
        wz + Math.sin(ang) * 0.12,
        Math.cos(ang) * 0.85,
        0.55 + Math.random() * 0.45,
        Math.sin(ang) * 0.85,
        0.18 + Math.random() * 0.12,
        0.42 + Math.random() * 0.20,
        0.14
      );
    }
  }

  /**
   * Realistic boot-strike water burst: low feathered sea-mist collar + crisp directional micro-droplet arc!
   */
  public spawnFootSplash(
    wx: number,
    wz: number,
    dirX: number,
    dirZ: number,
    intensity = 1.0,
    onImpact?: SplashImpactCallback
  ): void {
    const baseAngle = Math.atan2(dirZ, dirX);
    const clampedI = Math.min(2.0, Math.max(0.4, intensity));

    // Soft low-hugging spray mist puffs (low opacity, strictly circular, zero cardboard silhouette!)
    const mistCount = Math.round(3 + clampedI * 2.5);
    for (let k = 0; k < mistCount; k++) {
      const ang = baseAngle + (Math.random() - 0.5) * 2.4;
      const hSpd = (0.65 + Math.random() * 1.35) * clampedI;
      const vy = (0.55 + Math.random() * 0.75) * clampedI;
      this.emitMist(
        wx + Math.cos(ang) * 0.12,
        0.04,
        wz + Math.sin(ang) * 0.12,
        Math.cos(ang) * hSpd,
        vy,
        Math.sin(ang) * hSpd,
        (0.20 + Math.random() * 0.16) * Math.min(1.4, 0.7 + clampedI * 0.35),
        0.42 + Math.random() * 0.24,
        0.18
      );
    }

    // Crisp fine glistening ballistic droplet fan (mostly forward-outward wedge along wading kick!)
    const dropCount = Math.round(18 + clampedI * 18);
    for (let k = 0; k < dropCount; k++) {
      const spread = k < dropCount * 0.72 ? (Math.random() - 0.5) * 2.1 : (Math.random() - 0.5) * Math.PI * 2;
      const ang = baseAngle + spread;
      const hSpd = (0.9 + Math.random() * 2.6) * clampedI;
      const vy = (1.35 + Math.random() * 2.45) * clampedI;
      this.emitDrop(
        wx + Math.cos(ang) * 0.10,
        0.04,
        wz + Math.sin(ang) * 0.10,
        Math.cos(ang) * hSpd,
        vy,
        Math.sin(ang) * hSpd,
        0.009 + Math.random() * 0.015,
        0.45 + Math.random() * 0.30
      );
    }

    if (onImpact) {
      onImpact(wx, wz, 0.62 * Math.min(1.4, clampedI), -0.28 - clampedI * 0.12, 0.68 * Math.min(1.35, clampedI));
    }

    this.visorWetnessImpulse = Math.min(1, this.visorWetnessImpulse + 0.07 * clampedI);
  }

  /** Erupts an explosive radial mist wall + fine high-speed spray droplets during Ranger ignition! */
  public spawnLaunchSplashRing(pos: THREE.Vector3, intensity = 1.0): void {
    const mists = Math.round(14 * intensity);
    for (let k = 0; k < mists; k++) {
      const ang = (k / mists) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
      const rad = 3.4 + Math.random() * 2.8;
      const spd = (14.0 + Math.random() * 14.0) * intensity;
      this.emitMist(
        pos.x + Math.cos(ang) * rad,
        0.25,
        pos.z + Math.sin(ang) * rad,
        Math.cos(ang) * spd,
        (2.2 + Math.random() * 2.8) * intensity,
        Math.sin(ang) * spd,
        2.2 + Math.random() * 1.8,
        0.75 + Math.random() * 0.45,
        0.24
      );
    }

    const drops = Math.round(40 * intensity);
    for (let k = 0; k < drops; k++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 2.8 + Math.random() * 3.8;
      const spd = (12.0 + Math.random() * 24.0) * intensity;
      this.emitDrop(
        pos.x + Math.cos(ang) * rad,
        0.15,
        pos.z + Math.sin(ang) * rad,
        Math.cos(ang) * spd,
        (3.0 + Math.random() * 6.8) * intensity,
        Math.sin(ang) * spd,
        0.025 + Math.random() * 0.032,
        0.75 + Math.random() * 0.35
      );
    }
  }

  public clear(): void {
    for (let i = 0; i < this.maxMist; i++) this.mistOrigin[i * 4 + 3] = -999;
    for (let i = 0; i < this.maxDrops; i++) this.dropOrigin[i * 4 + 3] = -999;
    this.visorWetnessImpulse = 0;
    this.dirty = true;
    this.flushAttributes();
  }

  private flushAttributes(): void {
    if (!this.dirty) return;
    this.dirty = false;
    (this.mistMesh.geometry.attributes.aOrigin as THREE.InstancedBufferAttribute).needsUpdate = true;
    (this.mistMesh.geometry.attributes.aVel as THREE.InstancedBufferAttribute).needsUpdate = true;
    (this.mistMesh.geometry.attributes.aMeta as THREE.InstancedBufferAttribute).needsUpdate = true;
    (this.dropMesh.geometry.attributes.aDropOrigin as THREE.InstancedBufferAttribute).needsUpdate = true;
    (this.dropMesh.geometry.attributes.aDropVel as THREE.InstancedBufferAttribute).needsUpdate = true;
    (this.dropMesh.geometry.attributes.aDropMeta as THREE.InstancedBufferAttribute).needsUpdate = true;
  }

  public update(time: number, waveShadow: number, eclipse = 0): void {
    this.currentTime = time;
    this.mistUniforms.uTime.value = time;
    this.mistUniforms.uWaveShadow.value = waveShadow;
    this.mistUniforms.uEclipse.value = eclipse;
    this.dropUniforms.uTime.value = time;
    this.dropUniforms.uWaveShadow.value = waveShadow;
    this.dropUniforms.uEclipse.value = eclipse;
    this.visorWetnessImpulse = Math.max(0, this.visorWetnessImpulse - 0.008);
    this.flushAttributes();
  }

  public dispose(): void {
    this.mistMesh.geometry.dispose();
    (this.mistMesh.material as THREE.Material).dispose();
    this.dropMesh.geometry.dispose();
    (this.dropMesh.material as THREE.Material).dispose();
  }
}

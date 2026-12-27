import * as THREE from 'three';
import { TextureLibrary } from '../utils/textures';

interface ParticlePool {
  points: THREE.Points;
  pos: Float32Array;
  vel: Float32Array;
  life: Float32Array;
  maxLife: Float32Array;
  cursor: number;
  count: number;
  gravity: number;
}

function createPool(
  count: number,
  texture: THREE.Texture,
  size: number,
  color: number,
  opacity: number,
  gravity: number,
  blending: THREE.Blending = THREE.NormalBlending
): ParticlePool {
  const pos = new Float32Array(count * 3);
  const vel = new Float32Array(count * 3);
  const life = new Float32Array(count);
  const maxLife = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3 + 1] = -9999;
    life[i] = -1;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    map: texture,
    color,
    size,
    sizeAttenuation: true,
    transparent: true,
    opacity,
    depthWrite: false,
    blending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  return { points, pos, vel, life, maxLife, cursor: 0, count, gravity };
}

function emit(
  pool: ParticlePool,
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  maxLife: number
): void {
  const i = pool.cursor;
  pool.cursor = (pool.cursor + 1) % pool.count;
  pool.pos[i * 3] = x;
  pool.pos[i * 3 + 1] = y;
  pool.pos[i * 3 + 2] = z;
  pool.vel[i * 3] = vx;
  pool.vel[i * 3 + 1] = vy;
  pool.vel[i * 3 + 2] = vz;
  pool.life[i] = maxLife;
  pool.maxLife[i] = maxLife;
}

function stepPool(pool: ParticlePool, dt: number, floorY = 0.0): void {
  const { pos, vel, life, count, gravity } = pool;
  for (let i = 0; i < count; i++) {
    if (life[i] <= 0) continue;
    life[i] -= dt;
    if (life[i] <= 0) {
      pos[i * 3 + 1] = -9999;
      continue;
    }
    vel[i * 3 + 1] += gravity * dt;
    pos[i * 3] += vel[i * 3] * dt;
    pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
    pos[i * 3 + 2] += vel[i * 3 + 2] * dt;

    if (gravity < -1 && pos[i * 3 + 1] < floorY) {
      pos[i * 3 + 1] = floorY;
      vel[i * 3 + 1] = -vel[i * 3 + 1] * 0.25;
      vel[i * 3] *= 0.55;
      vel[i * 3 + 2] *= 0.55;
    }
  }
  (pool.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
}

/** Instanced velocity-stretched HDR spark quad ribbons + blazing electric arc-flash core! */
export class ParticleSystem {
  public readonly group = new THREE.Group();
  public readonly weldLight: THREE.PointLight;

  private readonly smoke: ParticlePool;
  private readonly steam: ParticlePool;

  private readonly sparkCount = 120;
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparkPos: Float32Array;
  private readonly sparkVel: Float32Array;
  private readonly sparkLife: Float32Array;
  private sparkCursor = 0;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpDir = new THREE.Vector3();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly arcCoreSprite: THREE.Sprite;

  constructor(textures: TextureLibrary) {
    // Water splashes are now handled by 3D liquid tearing crowns in WaterSplashSystem!
    this.smoke = createPool(140, textures.mistSprite, 3.0, 0x4b5660, 0.16, 0.85);
    this.steam = createPool(260, textures.mistSprite, 6.8, 0xd8e4ec, 0.12, 1.2);
    this.group.add(this.smoke.points, this.steam.points);

    // Slender incandescent velocity-stretched spark filaments (crisp even close to FP visor!)
    const ribbonGeo = new THREE.PlaneGeometry(0.009, 0.14);
    const ribbonMat = new THREE.MeshBasicMaterial({
      map: textures.glowSprite,
      color: 0xffc670,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.sparkMesh = new THREE.InstancedMesh(ribbonGeo, ribbonMat, this.sparkCount);
    this.sparkMesh.frustumCulled = false;
    this.group.add(this.sparkMesh);

    this.sparkPos = new Float32Array(this.sparkCount * 3);
    this.sparkVel = new Float32Array(this.sparkCount * 3);
    this.sparkLife = new Float32Array(this.sparkCount);
    this.sparkLife.fill(-1);

    // Blinding blue-white electric arc welding flash core sprite
    const arcMat = new THREE.SpriteMaterial({
      map: textures.glowSprite,
      color: 0xd8eeff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.arcCoreSprite = new THREE.Sprite(arcMat);
    this.arcCoreSprite.scale.set(1.15, 1.15, 1);
    this.group.add(this.arcCoreSprite);

    this.weldLight = new THREE.PointLight(0xaad8ff, 0, 10, 2.0);
    this.group.add(this.weldLight);
  }

  public spawnSplash(_x: number, _z: number, _intensity = 1): void {
    // Delegated to WaterSplashSystem (3D tearing liquid sheets + ballistic droplets!)
  }

  public spawnSparks(pos: THREE.Vector3, count = 12, withLight = false): void {
    for (let i = 0; i < count; i++) {
      const idx = this.sparkCursor;
      this.sparkCursor = (this.sparkCursor + 1) % this.sparkCount;
      this.sparkPos[idx * 3] = pos.x + (Math.random() - 0.5) * 0.08;
      this.sparkPos[idx * 3 + 1] = pos.y + (Math.random() - 0.5) * 0.08;
      this.sparkPos[idx * 3 + 2] = pos.z + (Math.random() - 0.5) * 0.08;
      this.sparkVel[idx * 3] = (Math.random() - 0.5) * 7.2;
      this.sparkVel[idx * 3 + 1] = 1.6 + Math.random() * 4.8;
      this.sparkVel[idx * 3 + 2] = (Math.random() - 0.5) * 7.2;
      this.sparkLife[idx] = 0.28 + Math.random() * 0.38;
    }
    if (withLight) {
      this.weldLight.position.copy(pos);
      this.weldLight.intensity = 9.5 + Math.random() * 5.5;
      this.arcCoreSprite.position.copy(pos);
      this.arcCoreSprite.material.opacity = 0.72 + Math.random() * 0.24;
      const sc = 0.36 + Math.random() * 0.20;
      this.arcCoreSprite.scale.set(sc, sc, 1);
    }
  }

  public spawnSmoke(pos: THREE.Vector3): void {
    emit(
      this.smoke,
      pos.x + (Math.random() - 0.5) * 1.1,
      pos.y,
      pos.z + (Math.random() - 0.5) * 1.1,
      0.35 + (Math.random() - 0.5) * 0.35,
      1.0 + Math.random() * 0.65,
      -0.8 + (Math.random() - 0.5) * 0.35,
      3.4 + Math.random() * 2.0
    );
  }

  public spawnLaunchSteam(pos: THREE.Vector3, intensity = 1): void {
    // Explosive low-hugging radial spray sheet + crisp perimeter water droplets!
    const n = Math.round(16 * intensity);
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (20 + Math.random() * 22) * intensity;
      emit(
        this.steam,
        pos.x + Math.cos(ang) * 3.0,
        0.35 + Math.random() * 0.55,
        pos.z + Math.sin(ang) * 3.0,
        Math.cos(ang) * spd,
        0.4 + Math.random() * 1.6,
        Math.sin(ang) * spd,
        1.1 + Math.random() * 0.9
      );
    }
    const ringDrops = 10;
    for (let i = 0; i < ringDrops; i++) {
      const ang = (i / ringDrops) * Math.PI * 2 + Math.random() * 0.4;
      const r = 4.2 + Math.random() * 5.0;
      this.spawnSplash(pos.x + Math.cos(ang) * r, pos.z + Math.sin(ang) * r, 0.85 * intensity);
    }
  }

  public clear(): void {
    for (const pool of [this.smoke, this.steam]) {
      for (let i = 0; i < pool.count; i++) {
        pool.life[i] = -1;
        pool.pos[i * 3 + 1] = -9999;
      }
      (pool.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
    this.sparkLife.fill(-1);
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.sparkCount; i++) this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.arcCoreSprite.material.opacity = 0;
    this.weldLight.intensity = 0;
  }

  public update(dt: number): void {
    stepPool(this.smoke, dt, 0.1);
    stepPool(this.steam, dt, 0.2);

    for (let i = 0; i < this.sparkCount; i++) {
      if (this.sparkLife[i] <= 0) {
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      this.sparkLife[i] -= dt;
      const p3 = i * 3;
      this.sparkVel[p3 + 1] -= 13.5 * dt;
      this.sparkPos[p3] += this.sparkVel[p3] * dt;
      this.sparkPos[p3 + 1] += this.sparkVel[p3 + 1] * dt;
      this.sparkPos[p3 + 2] += this.sparkVel[p3 + 2] * dt;

      if (this.sparkPos[p3 + 1] < 0.02) {
        this.sparkPos[p3 + 1] = 0.02;
        this.sparkVel[p3 + 1] = -this.sparkVel[p3 + 1] * 0.38;
        this.sparkVel[p3] *= 0.6;
        this.sparkVel[p3 + 2] *= 0.6;
      }

      const vx = this.sparkVel[p3];
      const vy = this.sparkVel[p3 + 1];
      const vz = this.sparkVel[p3 + 2];
      const speed = Math.hypot(vx, vy, vz) || 1;
      this.tmpDir.set(vx / speed, vy / speed, vz / speed);

      this.dummy.position.set(this.sparkPos[p3], this.sparkPos[p3 + 1], this.sparkPos[p3 + 2]);
      this.dummy.quaternion.setFromUnitVectors(this.upAxis, this.tmpDir);
      const fade = Math.min(1, this.sparkLife[i] * 3.5);
      this.dummy.scale.set(fade * 0.85, Math.min(1.6, 0.35 + speed * 0.14) * fade, 1);
      this.dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;

    this.arcCoreSprite.material.opacity = Math.max(0, this.arcCoreSprite.material.opacity - dt * 6.5);
    this.weldLight.intensity = Math.max(0, this.weldLight.intensity - dt * 145);
  }

  public dispose(): void {
    for (const pool of [this.smoke, this.steam]) {
      pool.points.geometry.dispose();
      (pool.points.material as THREE.Material).dispose();
    }
    this.sparkMesh.geometry.dispose();
    (this.sparkMesh.material as THREE.Material).dispose();
    this.arcCoreSprite.material.dispose();
  }
}

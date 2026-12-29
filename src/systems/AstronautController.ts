import * as THREE from 'three';
import { AstronautRig } from '../models/AstronautModel';
import { RANGER_POS, RANGER_YAW, SEABED_Y } from '../types';
import { WreckCollider } from '../world/DebrisField';
import { KimodoMotionEngine, KimodoMotionClip } from './KimodoMotionEngine';

export interface AstronautEvents {
  onFootstep: (worldX: number, worldZ: number, dirX: number, dirZ: number, speed: number, isKick: boolean) => void;
  onLegMove?: (
    leftX: number, leftZ: number, leftVx: number, leftVz: number,
    rightX: number, rightZ: number, rightVx: number, rightVz: number,
    speed: number
  ) => void;
}

export class AstronautController {
  public readonly position = new THREE.Vector3(-4.5, SEABED_Y, 15.5);
  public readonly velocity = new THREE.Vector3();
  public yaw = Math.PI;
  public stamina = 1.0;
  public dashCharge = 1.0;
  public isCarrying = false;
  public carryHeavy = false;
  public coolantBoost = false;
  public isRepairing = false;
  public isBracing = false;
  public moveSpeed = 0;

  public readonly motionEngine = new KimodoMotionEngine();
  public gaitPhase = 0;
  private dashTimer = 0;
  private knockbackVel = new THREE.Vector3();
  private lastStepSign = 1;
  private lastCamYaw = 0;
  private forcedWadingSpeed = 0;
  private lastFwdInput = 0;
  private lastRightInput = 0;
  private prevLeftFoot = new THREE.Vector3();
  private prevRightFoot = new THREE.Vector3();
  private hasPrevFeet = false;

  constructor(private readonly rig: AstronautRig) {
    this.syncRigTransform();
  }

  public loadKimodoClip(clip: KimodoMotionClip | null): void {
    this.motionEngine.loadKimodoClip(clip);
  }

  public setForcedWadingSpeed(speed: number): void {
    this.forcedWadingSpeed = speed;
  }

  public applyKnockback(vx: number, vz: number): void {
    this.knockbackVel.set(vx, 0, vz);
  }

  public triggerHydroDash(dirX: number, dirZ: number): boolean {
    if (this.dashCharge < 0.65 || this.isBracing || this.isRepairing) return false;
    this.dashCharge = Math.max(0, this.dashCharge - 0.65);
    this.dashTimer = 0.72;
    this.velocity.x = dirX * 11.4;
    this.velocity.z = dirZ * 11.4;
    return true;
  }

  public teleport(x: number, z: number, yaw?: number): void {
    this.position.set(x, SEABED_Y, z);
    this.velocity.set(0, 0, 0);
    if (yaw !== undefined) this.yaw = yaw;
    this.syncRigTransform();
  }

  public syncRigTransform(): void {
    this.rig.root.position.copy(this.position);
    this.rig.root.rotation.y = this.yaw;
  }

  /** Returns live limb forward offsets in character space so tests mathematically assert contralateral swing! */
  public getGaitTelemetry() {
    this.rig.root.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(this.rig.root.matrixWorld).invert();
    const lf = this.rig.leftFootWorld.clone().applyMatrix4(invRoot);
    const rf = this.rig.rightFootWorld.clone().applyMatrix4(invRoot);
    const lh = this.rig.leftHandWorld.clone().applyMatrix4(invRoot);
    const rh = this.rig.rightHandWorld.clone().applyMatrix4(invRoot);
    return {
      leftFootFwd: Number(lf.z.toFixed(4)),
      rightFootFwd: Number(rf.z.toFixed(4)),
      leftHandFwd: Number(lh.z.toFixed(4)),
      rightHandFwd: Number(rh.z.toFixed(4)),
      leftFootY: Number(this.rig.leftFootWorld.y.toFixed(4)),
      rightFootY: Number(this.rig.rightFootWorld.y.toFixed(4)),
      moveSpeed: Number(this.moveSpeed.toFixed(3)),
      gaitPhase: Number(this.gaitPhase.toFixed(3)),
    };
  }

  public update(
    dt: number,
    time: number,
    input: { fwd: number; right: number; sprint: boolean },
    cameraYaw: number,
    wreckColliders: WreckCollider[],
    events: AstronautEvents,
    enabled = true,
    firstPerson = true,
    waveShadow = 0,
    alignYawToCamera = true
  ): void {
    this.lastFwdInput = input.fwd;
    this.lastRightInput = input.right;

    let turnVelYaw = 0;
    if (dt > 0.0001) {
      let dCam = cameraYaw - this.lastCamYaw;
      while (dCam > Math.PI) dCam -= Math.PI * 2;
      while (dCam < -Math.PI) dCam += Math.PI * 2;
      turnVelYaw = THREE.MathUtils.clamp(dCam / dt, -8, 8);
    }
    this.lastCamYaw = cameraYaw;

    const regenMult = this.coolantBoost ? 1.65 : 1.0;
    this.dashCharge = Math.min(1, this.dashCharge + dt * (this.carryHeavy ? 0.26 : 0.16) * regenMult);
    if (this.dashTimer > 0) this.dashTimer = Math.max(0, this.dashTimer - dt);

    // Decay external surge knockback smoothly
    if (this.knockbackVel.lengthSq() > 0.01) {
      this.position.x += this.knockbackVel.x * dt;
      this.position.z += this.knockbackVel.z * dt;
      this.knockbackVel.multiplyScalar(Math.max(0, 1 - dt * 4.2));
    }

    if (enabled && (Math.abs(input.fwd) > 0.01 || Math.abs(input.right) > 0.01) && !this.isRepairing && !this.isBracing) {
      const sinY = Math.sin(cameraYaw);
      const cosY = Math.cos(cameraYaw);
      let dirX = -sinY * input.fwd + cosY * input.right;
      let dirZ = -cosY * input.fwd - sinY * input.right;
      const len = Math.hypot(dirX, dirZ) || 1;
      dirX /= len;
      dirZ /= len;

      const sprinting = input.sprint && this.stamina > 0.08 && !this.carryHeavy;
      const carryMax = this.carryHeavy ? 3.55 : this.coolantBoost ? 5.55 : 4.55;
      const inputMag = Math.min(1, Math.hypot(input.fwd, input.right));
      const baseSpd = this.isCarrying ? carryMax : sprinting ? 8.2 : 5.3;
      const maxSpd = this.dashTimer > 0 ? 11.0 : baseSpd * (0.28 + 0.72 * inputMag);

      if (sprinting && this.dashTimer <= 0) this.stamina = Math.max(0, this.stamina - dt * 0.22);
      else this.stamina = Math.min(1, this.stamina + dt * 0.18 * regenMult);

      const accel = this.dashTimer > 0 ? 6.0 : 15.0;
      this.velocity.x += (dirX * maxSpd - this.velocity.x) * Math.min(1, accel * dt);
      this.velocity.z += (dirZ * maxSpd - this.velocity.z) * Math.min(1, accel * dt);

      if (firstPerson && alignYawToCamera) {
        // Tight yaw alignment in True First-Person so torso/shoulders always match view cleanly
        this.yaw = cameraYaw + Math.PI;
      } else {
        const targetYaw = Math.atan2(dirX, dirZ);
        let dYaw = targetYaw - this.yaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        this.yaw += dYaw * Math.min(1, dt * 10.5);
      }
    } else {
      const drag = this.isBracing ? 22.0 : 10.5;
      this.velocity.x -= this.velocity.x * Math.min(1, drag * dt);
      this.velocity.z -= this.velocity.z * Math.min(1, drag * dt);
      this.stamina = Math.min(1, this.stamina + dt * 0.20 * regenMult);

      if (firstPerson && enabled && alignYawToCamera) {
        this.yaw = cameraYaw + Math.PI;
      }
    }

    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    this.resolveCollisions(wreckColliders);

    const maxDist = 185;
    const distFromOrigin = Math.hypot(this.position.x, this.position.z);
    if (distFromOrigin > maxDist) {
      const s = maxDist / distFromOrigin;
      this.position.x *= s;
      this.position.z *= s;
    }

    this.moveSpeed = this.forcedWadingSpeed > 0 ? this.forcedWadingSpeed : Math.hypot(this.velocity.x, this.velocity.z);
    const moveFactor = THREE.MathUtils.clamp(this.moveSpeed / 5.2, 0, 1);
    const sprintBoost = Math.max(0, (this.moveSpeed - 5.2) / 2.8);

    // Advance gait phase smoothly proportional to wading velocity (prevents foot skating!)
    if (moveFactor > 0.04 && !this.isRepairing) {
      const freq = 4.9 + sprintBoost * 2.4;
      this.gaitPhase += dt * freq;

      const sinL = Math.sin(this.gaitPhase);
      const sign = sinL >= 0 ? 1 : -1;
      if (sign !== this.lastStepSign) {
        this.lastStepSign = sign;
        const footPos = sign > 0 ? this.rig.leftFootWorld : this.rig.rightFootWorld;
        const fx = Number.isFinite(footPos.x) ? footPos.x : this.position.x;
        const fz = Number.isFinite(footPos.z) ? footPos.z : this.position.z;
        const dx = Math.sin(this.yaw);
        const dz = Math.cos(this.yaw);
        events.onFootstep(fx, fz, dx, dz, this.moveSpeed, sign > 0);
      }
    }

    // Update PLSS status LED
    this.rig.backpackLedMat.color.setHex(
      this.stamina < 0.25 ? 0xff9238 : this.isRepairing ? 0xffc84a : 0x38e59b
    );
    this.rig.backpackLedMat.emissive.copy(this.rig.backpackLedMat.color);

    this.syncRigTransform();
    this.motionEngine.update(this.rig, {
      dt,
      time,
      moveSpeed: this.moveSpeed,
      fwdLocal: this.lastFwdInput,
      rightLocal: this.lastRightInput,
      sprint: input.sprint,
      isCarrying: this.isCarrying,
      isRepairing: this.isRepairing,
      isBracing: this.isBracing,
      waveShadow,
      turnVelYaw,
      firstPerson,
      gaitPhase: this.gaitPhase,
    });

    if (events.onLegMove && this.moveSpeed > 0.15) {
      const invDt = dt > 0.001 ? 1 / dt : 60;
      const hasVel = Math.abs(this.velocity.x) + Math.abs(this.velocity.z) > 0.05;
      const baseVx = hasVel ? this.velocity.x : Math.sin(this.yaw) * this.moveSpeed;
      const baseVz = hasVel ? this.velocity.z : Math.cos(this.yaw) * this.moveSpeed;

      let lvx = baseVx;
      let lvz = baseVz;
      let rvx = baseVx;
      let rvz = baseVz;
      if (this.hasPrevFeet) {
        const dlx = (this.rig.leftFootWorld.x - this.prevLeftFoot.x) * invDt;
        const dlz = (this.rig.leftFootWorld.z - this.prevLeftFoot.z) * invDt;
        const drx = (this.rig.rightFootWorld.x - this.prevRightFoot.x) * invDt;
        const drz = (this.rig.rightFootWorld.z - this.prevRightFoot.z) * invDt;
        // Blend true foot kinematic velocity (clamped against teleports) so the swinging shin carves a crisp wake!
        if (Math.hypot(dlx, dlz) < 25) {
          lvx = dlx * 0.72 + baseVx * 0.28;
          lvz = dlz * 0.72 + baseVz * 0.28;
        }
        if (Math.hypot(drx, drz) < 25) {
          rvx = drx * 0.72 + baseVx * 0.28;
          rvz = drz * 0.72 + baseVz * 0.28;
        }
      }
      events.onLegMove(
        this.rig.leftFootWorld.x,
        this.rig.leftFootWorld.z,
        lvx,
        lvz,
        this.rig.rightFootWorld.x,
        this.rig.rightFootWorld.z,
        rvx,
        rvz,
        this.moveSpeed
      );
    }
    this.prevLeftFoot.copy(this.rig.leftFootWorld);
    this.prevRightFoot.copy(this.rig.rightFootWorld);
    this.hasPrevFeet = true;
  }

  private resolveCollisions(wreckColliders: WreckCollider[]): void {
    const rx = this.position.x - RANGER_POS[0];
    const rz = this.position.z - RANGER_POS[2];
    const c = Math.cos(-RANGER_YAW);
    const s = Math.sin(-RANGER_YAW);
    let lx = rx * c - rz * s;
    let lz = rx * s + rz * c;

    const halfW = lz > 4.5 ? 2.6 : 4.15;
    const halfL = 8.95;
    if (Math.abs(lx) < halfW && Math.abs(lz) < halfL) {
      const penX = halfW - Math.abs(lx);
      const penZ = halfL - Math.abs(lz);
      if (penX < penZ) lx = Math.sign(lx || 1) * halfW;
      else lz = Math.sign(lz || 1) * halfL;
      const c2 = Math.cos(RANGER_YAW);
      const s2 = Math.sin(RANGER_YAW);
      this.position.x = RANGER_POS[0] + lx * c2 - lz * s2;
      this.position.z = RANGER_POS[2] + lx * s2 + lz * c2;
    }

    for (const col of wreckColliders) {
      const dx = this.position.x - col.x;
      const dz = this.position.z - col.z;
      const d = Math.hypot(dx, dz);
      const minD = col.radius + 0.55;
      if (d < minD && d > 0.001) {
        const push = (minD - d) / d;
        this.position.x += dx * push;
        this.position.z += dz * push;
      }
    }
  }
}

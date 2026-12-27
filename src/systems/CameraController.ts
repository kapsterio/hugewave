import * as THREE from 'three';
import { MissionPhase } from '../types';

export class CameraController {
  public yaw = 0.08;
  public pitch = 0.06;
  public distance = 5.4;
  /** Default FIRST-PERSON EVA helmet perspective (toggle with V)! */
  public firstPerson = true;

  private overridePos: THREE.Vector3 | null = null;
  private overrideLook: THREE.Vector3 | null = null;
  private smoothPos = new THREE.Vector3(-4.5, 1.58, 15.5);
  private smoothLook = new THREE.Vector3(-4.5, 1.58, 5.5);
  private shakeIntensity = 0;
  private rollSmooth = 0;

  constructor(private readonly camera: THREE.PerspectiveCamera) {}

  public addLookDelta(dx: number, dy: number): void {
    const sens = 0.0024;
    this.yaw -= dx * sens;
    const minP = this.firstPerson ? -0.82 : -0.35;
    const maxP = this.firstPerson ? 0.90 : 0.85;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * sens, minP, maxP);
  }

  public addZoomDelta(deltaY: number): void {
    this.distance = THREE.MathUtils.clamp(this.distance + deltaY * 0.004, 2.8, 9.5);
  }

  public setOverride(pos: [number, number, number], lookAt: [number, number, number]): void {
    this.overridePos = new THREE.Vector3(...pos);
    this.overrideLook = new THREE.Vector3(...lookAt);
  }

  public clearOverride(): void {
    this.overridePos = null;
    this.overrideLook = null;
  }

  public hasOverride(): boolean {
    return this.overridePos !== null;
  }

  public addShake(amount: number): void {
    this.shakeIntensity = Math.min(1.0, this.shakeIntensity + amount);
  }

  public update(
    dt: number,
    time: number,
    phase: MissionPhase,
    playerPos: THREE.Vector3,
    _playerYaw: number,
    rangerPos: THREE.Vector3,
    waveZ: number,
    waveShadow: number,
    launchProgress: number,
    moveSpeed = 0,
    gaitPhase = 0,
    isBracing = false,
    isRepairing = false
  ): void {
    if (this.overridePos && this.overrideLook) {
      this.camera.position.copy(this.overridePos);
      this.camera.lookAt(this.overrideLook);
      return;
    }

    const desiredPos = new THREE.Vector3();
    const desiredLook = new THREE.Vector3();
    let desiredRoll = 0;

    if (phase === 'title') {
      const angle = 0.56 + Math.sin(time * 0.11) * 0.24;
      desiredPos.set(Math.sin(angle) * 21.5, 2.9 + Math.sin(time * 0.18) * 0.35, Math.cos(angle) * 20.5);
      desiredLook.set(-1.5, 2.2, -5.0);
    } else if (phase === 'launching' || phase === 'escaped') {
      const pull = Math.min(1, launchProgress);
      desiredPos.set(-16 - pull * 6, 3.2 + pull * 1.8, 32 + pull * 12);
      desiredLook.copy(rangerPos).add(new THREE.Vector3(0, 1.5, -18.0));
      this.addShake(0.08 * (1 - pull * 0.4));
    } else if (phase === 'wiped_out') {
      desiredPos.set(playerPos.x + 8, 2.8, waveZ + 145);
      desiredLook.set(playerPos.x, 95, waveZ - 35);
      this.addShake(0.28);
    } else if (this.firstPerson) {
      // Rock-steady AAA first-person EVA camera: zero jarring world bounce or horizon tilt!
      // Subtle organic wading weight is expressed through the first-person hands & audio,
      // while the horizon stays steady to prevent motion sickness.
      const moveFactor = THREE.MathUtils.clamp(moveSpeed / 5.2, 0, 1);
      const breathe = Math.sin(time * 1.35) * 0.004;
      const microStepY = Math.sin(gaitPhase * 2.0) * 0.0045 * moveFactor;
      const swayLocalX = -Math.sin(gaitPhase) * 0.006 * moveFactor;
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);

      const crouchDrop = isBracing ? -0.18 : isRepairing ? -0.14 : 0.0;
      desiredPos.set(
        playerPos.x + rightX * swayLocalX - Math.sin(this.yaw) * 0.13,
        playerPos.y + 1.66 + microStepY + breathe + crouchDrop,
        playerPos.z + rightZ * swayLocalX - Math.cos(this.yaw) * 0.13
      );
      desiredRoll = 0;

      if (waveShadow > 0.12) {
        this.shakeIntensity = Math.max(this.shakeIntensity, (waveShadow - 0.12) * 0.09);
      }
    } else {
      const horiz = Math.cos(this.pitch) * this.distance;
      const vert = Math.sin(this.pitch) * this.distance + 1.95;
      const shoulderX = Math.cos(this.yaw) * 0.62;
      const shoulderZ = -Math.sin(this.yaw) * 0.62;
      desiredPos.set(
        playerPos.x + Math.sin(this.yaw) * horiz + shoulderX,
        Math.max(0.58, playerPos.y + vert),
        playerPos.z + Math.cos(this.yaw) * horiz + shoulderZ
      );
      desiredLook.set(
        playerPos.x + shoulderX * 0.4 - Math.sin(this.yaw) * 3.0,
        playerPos.y + 1.48,
        playerPos.z + shoulderZ * 0.4 - Math.cos(this.yaw) * 3.0
      );
      if (waveShadow > 0.12) {
        this.shakeIntensity = Math.max(this.shakeIntensity, (waveShadow - 0.12) * 0.10);
      }
    }

    const smoothRate = phase === 'title' ? 3.5 : phase === 'launching' ? 6.0 : this.firstPerson ? 24.0 : 11.0;
    this.smoothPos.lerp(desiredPos, Math.min(1, dt * smoothRate));
    if (this.smoothPos.y < 0.48) this.smoothPos.y = 0.48;

    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.2);
    const sAmt = this.shakeIntensity * (this.firstPerson ? 0.08 : 0.18);
    // Smooth low-frequency rumble instead of random per-frame white noise jitter
    const shakeX = Math.sin(time * 31.7) * sAmt;
    const shakeY = Math.cos(time * 27.3) * sAmt * 0.65;
    const shakeZ = Math.sin(time * 23.9) * sAmt * 0.5;

    this.camera.position.set(
      this.smoothPos.x + shakeX,
      this.smoothPos.y + shakeY,
      this.smoothPos.z + shakeZ
    );

    if (phase === 'playing' && this.firstPerson) {
      // Exact orientation directly from yaw/pitch — ZERO pos/look lerp desync or vertical horizon drift!
      const fx = -Math.sin(this.yaw) * Math.cos(this.pitch);
      const fy = -Math.sin(this.pitch);
      const fz = -Math.cos(this.yaw) * Math.cos(this.pitch);
      this.smoothLook.set(
        this.camera.position.x + fx * 12,
        this.camera.position.y + fy * 12,
        this.camera.position.z + fz * 12
      );
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.smoothLook);
    } else {
      this.smoothLook.lerp(desiredLook, Math.min(1, dt * smoothRate));
      this.rollSmooth = THREE.MathUtils.lerp(this.rollSmooth, desiredRoll, Math.min(1, dt * 10));
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.smoothLook);
      if (Math.abs(this.rollSmooth) > 0.0001) {
        this.camera.rotateZ(this.rollSmooth);
      }
    }
  }
}

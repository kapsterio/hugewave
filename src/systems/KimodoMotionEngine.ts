import * as THREE from 'three';
import { AstronautRig } from '../models/AstronautModel';

/**
 * Standard SOMA-77 Kimodo motion clip format compatible with offline exports from
 * NVIDIA Research's `nv-tlabs/kimodo` (`SOMASkeleton77` local quaternions + root positions).
 */
export interface KimodoMotionClip {
  name: string;
  fps: number;
  jointNames: string[];
  /** Root translations per frame [x, y, z] in meters (Three.js Y-up). */
  rootPositions: Array<[number, number, number]>;
  /** Local bone quaternions per frame per joint [x, y, z, w]. */
  localRotations: Array<Array<[number, number, number, number]>>;
}

export interface MotionInputState {
  dt: number;
  time: number;
  moveSpeed: number;
  fwdLocal: number;    // -1..1 forward/backward component in character frame
  rightLocal: number;  // -1..1 strafe component in character frame
  sprint: boolean;
  isCarrying: boolean;
  isRepairing: boolean;
  isBracing: boolean;
  waveShadow: number;  // 0..1 brace tension when tidal wall looms close
  turnVelYaw: number;  // rad/s camera turn lag for FP hands inertia
  firstPerson: boolean;
  gaitPhase: number;
}

const THIGH_LEN = 0.43;
const CALF_LEN = 0.40;

const _qWorldParent = new THREE.Quaternion();
const _qRootInv = new THREE.Quaternion();
const _qCharDelta = new THREE.Quaternion();
const _qLocalAxis = new THREE.Vector3();
const _qTmp = new THREE.Quaternion();
const _qEuler = new THREE.Euler();

const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

/**
 * Applies a rotation specified in the character root's anatomical frame (+X Left, +Y Up, +Z Forward)
 * cleanly onto ANY bone regardless of Blender's internal glTF bone roll!
 */
function rotateBoneInCharFrame(
  rootObj: THREE.Object3D,
  bone: THREE.Bone,
  charAxis: THREE.Vector3,
  angle: number
): void {
  if (Math.abs(angle) < 1e-6) return;
  rootObj.updateMatrixWorld(true);
  rootObj.getWorldQuaternion(_qRootInv).invert();
  if (bone.parent) {
    bone.parent.getWorldQuaternion(_qWorldParent);
    _qTmp.multiplyQuaternions(_qRootInv, _qWorldParent); // parent rotation in char frame
  } else {
    _qTmp.identity();
  }
  // Convert character-space axis into bone's parent space, then left-multiply
  _qLocalAxis.copy(charAxis).applyQuaternion(_qTmp.clone().invert()).normalize();
  _qCharDelta.setFromAxisAngle(_qLocalAxis, angle);
  bone.quaternion.premultiply(_qCharDelta);
}

/**
 * Analytic 2-bone human leg IK solved directly in character anatomical sagittal plane (+Z forward, -Y down).
 * Guarantees zero backward knee bending and planted stance boots glued to the seabed!
 */
function solveSomaLegIK(
  rootObj: THREE.Object3D,
  hipBone: THREE.Bone | undefined,
  shinBone: THREE.Bone | undefined,
  footBone: THREE.Bone | undefined,
  toeBone: THREE.Bone | undefined,
  targetY: number, // relative to hip socket (negative down)
  targetZ: number, // relative to hip socket (+Z forward)
  toePitch: number
): void {
  if (!hipBone || !shinBone) return;

  const distSq = targetY * targetY + targetZ * targetZ;
  const maxReach = THIGH_LEN + CALF_LEN - 0.008;
  const minReach = 0.28;
  const dist = THREE.MathUtils.clamp(Math.sqrt(distSq), minReach, maxReach);

  // Law of cosines for knee flexion (strictly >= 0, bends shin BACKWARD toward -Z!)
  const cosKnee = THREE.MathUtils.clamp(
    (THIGH_LEN * THIGH_LEN + CALF_LEN * CALF_LEN - dist * dist) / (2 * THIGH_LEN * CALF_LEN),
    -1,
    1
  );
  const kneeBend = Math.PI - Math.acos(cosKnee);

  const dirAngle = Math.atan2(targetZ, -targetY);
  const cosHip = THREE.MathUtils.clamp(
    (THIGH_LEN * THIGH_LEN + dist * dist - CALF_LEN * CALF_LEN) / (2 * THIGH_LEN * dist),
    -1,
    1
  );
  const hipOffset = Math.acos(cosHip);

  // Right-hand rule around +X (Left): NEGATIVE swings hanging leg FORWARD (+Z); POSITIVE bends shin BACKWARD (-Z)!
  const hipPitch = -(dirAngle + hipOffset);
  rotateBoneInCharFrame(rootObj, hipBone, AXIS_X, hipPitch);
  rotateBoneInCharFrame(rootObj, shinBone, AXIS_X, kneeBend);
  if (footBone) {
    rotateBoneInCharFrame(rootObj, footBone, AXIS_X, -(hipPitch + kneeBend) + toePitch * 0.55);
  }
  if (toeBone) {
    rotateBoneInCharFrame(rootObj, toeBone, AXIS_X, -toePitch * 0.7);
  }
}

/**
 * Kimodo-Architecture SOMA-77 Biomechanical Motion Engine.
 * Decouples root motion from local joint manifold with strict contralateral arm/leg swing,
 * pelvic/thoracic anti-phase counter-rotation, articulated 30-DOF finger posing, and FP inertia rig.
 * Also supports direct playback of offline exported Kimodo `.json` motion clips.
 */
export class KimodoMotionEngine {
  private activeClip: KimodoMotionClip | null = null;
  private clipTime = 0;

  // Smoothly damped FP hand inertia states
  private fpLagX = 0;
  private fpLagY = 0;
  private fpBobSmooth = 0;
  private fpCarryBlend = 0;
  private fpWeldBlend = 0;
  private fpBraceBlend = 0;

  public loadKimodoClip(clip: KimodoMotionClip | null): void {
    this.activeClip = clip;
    this.clipTime = 0;
  }

  public resetToRest(rig: AstronautRig): void {
    for (const [name, bone] of Object.entries(rig.bones)) {
      const rq = rig.restQuats[name];
      if (rq) bone.quaternion.copy(rq);
    }
    if (rig.bones.Hips) {
      rig.bones.Hips.position.copy(rig.restHipsPos);
    }
  }

  private resetFPRest(rig: AstronautRig): void {
    for (const [name, bone] of Object.entries(rig.fpBones)) {
      const rq = rig.fpRestQuats[name];
      if (rq) bone.quaternion.copy(rq);
    }
  }

  /** Applies anatomical curl to all 15 finger bones of one hand (negative local X curls palm-ward!). */
  private applyFingerPose(
    bones: Record<string, THREE.Bone>,
    side: 'Left' | 'Right',
    curls: {
      index: [number, number, number];
      middle: [number, number, number];
      ring: [number, number, number];
      pinky: [number, number, number];
      thumb: [number, number, number];
    },
    breathMicro = 0
  ): void {
    const names = ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb'] as const;
    for (const fn of names) {
      const arr = curls[fn.toLowerCase() as keyof typeof curls];
      for (let p = 0; p < 3; p++) {
        const b = bones[`${side}${fn}${p + 1}`];
        if (!b) continue;
        const rad = -(arr[p] + breathMicro);
        _qEuler.set(rad, 0, 0, 'XYZ');
        _qTmp.setFromEuler(_qEuler);
        b.quaternion.multiply(_qTmp);
      }
    }
  }

  public update(rig: AstronautRig, s: MotionInputState): void {
    // 1. Optional direct Kimodo offline clip playback override
    if (this.activeClip && this.activeClip.localRotations.length > 0 && !s.isRepairing) {
      this.clipTime += s.dt;
      const dur = this.activeClip.localRotations.length / this.activeClip.fps;
      const frame = Math.floor(((this.clipTime % dur) / dur) * this.activeClip.localRotations.length);
      const rots = this.activeClip.localRotations[frame];
      for (let i = 0; i < this.activeClip.jointNames.length; i++) {
        const jn = this.activeClip.jointNames[i];
        const b = rig.bones[jn];
        const q = rots[i];
        if (b && q) b.quaternion.set(q[0], q[1], q[2], q[3]);
      }
      const rp = this.activeClip.rootPositions[frame];
      if (rp && rig.bones.Hips) rig.bones.Hips.position.set(rp[0], rp[1], rp[2]);
      this.updateFirstPersonHands(rig, s);
      return;
    }

    // 2. Real-time SOMA-77 decoupled kinematic manifold solver
    this.resetToRest(rig);
    const b = rig.bones;
    const speed = s.moveSpeed;
    const moveFactor = THREE.MathUtils.clamp(speed / 5.2, 0, 1);
    const sprintBoost = Math.max(0, (speed - 5.2) / 2.8);
    const breathe = Math.sin(s.time * 1.45);
    const floorRelY = 0.04; // boot sole rests flush on seabed when foot bone sits here

    if (s.isBracing) {
      // Wide magnetic-boot locked brace stance resisting incoming tidal bore wave!
      const hipY = 0.76;
      if (b.Hips) b.Hips.position.set(0, hipY, 0);
      if (b.Spine1) rotateBoneInCharFrame(rig.root, b.Spine1, AXIS_X, 0.28);
      if (b.Chest) rotateBoneInCharFrame(rig.root, b.Chest, AXIS_X, 0.16);
      if (b.Head) rotateBoneInCharFrame(rig.root, b.Head, AXIS_X, -0.22);
      solveSomaLegIK(rig.root, b.LeftLeg, b.LeftShin, b.LeftFoot, b.LeftToeBase, floorRelY - hipY, 0.24, 0);
      solveSomaLegIK(rig.root, b.RightLeg, b.RightShin, b.RightFoot, b.RightToeBase, floorRelY - hipY, -0.22, 0);
      if (b.LeftArm) rotateBoneInCharFrame(rig.root, b.LeftArm, AXIS_X, -1.15);
      if (b.LeftForeArm) rotateBoneInCharFrame(rig.root, b.LeftForeArm, AXIS_X, -0.85);
      if (b.RightArm) rotateBoneInCharFrame(rig.root, b.RightArm, AXIS_X, -0.65);
      if (b.RightForeArm) rotateBoneInCharFrame(rig.root, b.RightForeArm, AXIS_X, -0.70);
    } else if (s.isBracing) {
      // Wide magnetic-boot locked brace stance resisting incoming tidal bore wave!
      const hipY = 0.76;
      if (b.Hips) b.Hips.position.set(0, hipY, 0);
      if (b.Spine1) rotateBoneInCharFrame(rig.root, b.Spine1, AXIS_X, 0.28);
      if (b.Chest) rotateBoneInCharFrame(rig.root, b.Chest, AXIS_X, 0.16);
      if (b.Head) rotateBoneInCharFrame(rig.root, b.Head, AXIS_X, -0.22);

      solveSomaLegIK(rig.root, b.LeftLeg, b.LeftShin, b.LeftFoot, b.LeftToeBase, floorRelY - hipY, 0.24, 0);
      solveSomaLegIK(rig.root, b.RightLeg, b.RightShin, b.RightFoot, b.RightToeBase, floorRelY - hipY, -0.22, 0);

      if (b.LeftArm) rotateBoneInCharFrame(rig.root, b.LeftArm, AXIS_X, -1.15);
      if (b.LeftForeArm) rotateBoneInCharFrame(rig.root, b.LeftForeArm, AXIS_X, -0.85);
      if (b.RightArm) rotateBoneInCharFrame(rig.root, b.RightArm, AXIS_X, -0.65);
      if (b.RightForeArm) rotateBoneInCharFrame(rig.root, b.RightForeArm, AXIS_X, -0.70);
    } else if (s.isRepairing) {
      // Braced crouching welding stance
      const hipY = 0.80;
      if (b.Hips) b.Hips.position.set(0, hipY, 0);
      if (b.Spine1) rotateBoneInCharFrame(rig.root, b.Spine1, AXIS_X, 0.22);
      if (b.Chest) rotateBoneInCharFrame(rig.root, b.Chest, AXIS_X, 0.14);
      if (b.Head) rotateBoneInCharFrame(rig.root, b.Head, AXIS_X, -0.18);

      solveSomaLegIK(rig.root, b.LeftLeg, b.LeftShin, b.LeftFoot, b.LeftToeBase, floorRelY - hipY, 0.22, 0);
      solveSomaLegIK(rig.root, b.RightLeg, b.RightShin, b.RightFoot, b.RightToeBase, floorRelY - hipY, -0.16, 0);

      if (b.RightArm) rotateBoneInCharFrame(rig.root, b.RightArm, AXIS_X, -1.28 + Math.sin(s.time * 24) * 0.02);
      if (b.RightForeArm) rotateBoneInCharFrame(rig.root, b.RightForeArm, AXIS_X, -0.35);
      if (b.LeftArm) rotateBoneInCharFrame(rig.root, b.LeftArm, AXIS_X, -0.96);
      if (b.LeftForeArm) rotateBoneInCharFrame(rig.root, b.LeftForeArm, AXIS_X, -0.68);
    } else if (moveFactor > 0.04) {
      const pL = s.gaitPhase;
      const pR = s.gaitPhase + Math.PI;
      const cL = Math.cos(pL); // +1 = LeftFoot MAX FORWARD (+Z)
      const sL = Math.sin(pL); // >0 = LeftFoot SWING UP, <=0 = LeftFoot PLANTED STANCE
      const sR = Math.sin(pR);

      const strideLen = (0.37 + sprintBoost * 0.14) * moveFactor;
      const liftHeight = (0.21 + sprintBoost * 0.06) * moveFactor;
      const dirSign = s.fwdLocal < -0.25 ? -1 : 1;

      // Ground-coupled pelvic vertical bob (lowest at mid-double-support, highest at mid-stance) + lateral weight shift
      const hipDip = Math.abs(cL) * 0.036 * moveFactor;
      const hipSway = -sL * 0.028 * moveFactor; // shift weight toward planted stance foot
      const hipY = 0.90 + hipDip;
      if (b.Hips) b.Hips.position.set(hipSway, hipY, 0);

      // Anti-phase pelvic & thoracic counter-rotation:
      // Left leg forward (cL > 0) -> Left hip swings forward (-Y yaw), Chest counter-rotates Right shoulder forward (+Y yaw)!
      const pelvisYaw = -cL * 0.095 * moveFactor;
      const pelvisRoll = sL * 0.035 * moveFactor;
      if (b.Hips) {
        rotateBoneInCharFrame(rig.root, b.Hips, AXIS_Y, pelvisYaw);
        rotateBoneInCharFrame(rig.root, b.Hips, AXIS_Z, pelvisRoll);
      }

      const forwardLean = (0.14 + sprintBoost * 0.12) * moveFactor * dirSign;
      const chestCounterYaw = cL * 0.15 * moveFactor;
      if (b.Spine1) {
        rotateBoneInCharFrame(rig.root, b.Spine1, AXIS_X, forwardLean * 0.55);
        rotateBoneInCharFrame(rig.root, b.Spine1, AXIS_Y, chestCounterYaw * 0.45);
      }
      if (b.Spine2) {
        rotateBoneInCharFrame(rig.root, b.Spine2, AXIS_X, forwardLean * 0.45);
        rotateBoneInCharFrame(rig.root, b.Spine2, AXIS_Y, chestCounterYaw * 0.35);
      }
      if (b.Chest) {
        rotateBoneInCharFrame(rig.root, b.Chest, AXIS_Y, chestCounterYaw * 0.40);
      }
      if (b.Head) {
        rotateBoneInCharFrame(rig.root, b.Head, AXIS_X, -forwardLean * 0.72);
        rotateBoneInCharFrame(rig.root, b.Head, AXIS_Y, -chestCounterYaw * 0.65);
      }

      // Multi-harmonic foot trajectory: flat planted stance on seabed + high-knee wading clearance!
      const evalFoot = (phase: number, sinP: number) => {
        const c = Math.cos(phase);
        const z = c * strideLen * dirSign;
        // Double-harmonic lift curve: rapid toe-off peak clearing shallow water drag
        const yLift = sinP > 0 ? Math.pow(sinP, 0.78) * liftHeight : 0.0;
        // Toe pitch: heel-strike dorsiflexion when c > 0, push-off plantarflexion when c < 0 & lifting
        const toePitch = sinP > 0 ? -0.18 * sinP + 0.16 * c : 0.10 * c;
        return { y: floorRelY + yLift - hipY, z, toePitch };
      };
      const fL = evalFoot(pL, sL);
      const fR = evalFoot(pR, sR);

      solveSomaLegIK(rig.root, b.LeftLeg, b.LeftShin, b.LeftFoot, b.LeftToeBase, fL.y, fL.z, fL.toePitch);
      solveSomaLegIK(rig.root, b.RightLeg, b.RightShin, b.RightFoot, b.RightToeBase, fR.y, fR.z, fR.toePitch);

      // STRICT CONTRALATERAL ARM SWING (ZERO 同手同脚!):
      // When LeftFoot is FORWARD (cL > 0):
      //   - RightArm swings FORWARD (-angle around +X!) with bent elbow
      //   - LeftArm swings BACKWARD (+angle around +X!) with relaxed softer elbow
      if (s.isCarrying) {
        const bob = Math.cos(pL * 2) * 0.03 * moveFactor;
        if (b.LeftArm) rotateBoneInCharFrame(rig.root, b.LeftArm, AXIS_X, -0.78 + bob);
        if (b.RightArm) rotateBoneInCharFrame(rig.root, b.RightArm, AXIS_X, -0.78 + bob);
        if (b.LeftForeArm) rotateBoneInCharFrame(rig.root, b.LeftForeArm, AXIS_X, -0.82);
        if (b.RightForeArm) rotateBoneInCharFrame(rig.root, b.RightForeArm, AXIS_X, -0.82);
      } else {
        const armSwingAmp = (0.48 + sprintBoost * 0.24) * moveFactor * dirSign;
        const leftArmPitch = cL * armSwingAmp;   // POSITIVE = swings BACK when LeftFoot is FORWARD (cL>0)!
        const rightArmPitch = -cL * armSwingAmp; // NEGATIVE = swings FORWARD when LeftFoot is FORWARD (cL>0)!

        // Natural clavicle/shoulder protraction-retraction synced with contralateral arm swing
        if (b.LeftShoulder) rotateBoneInCharFrame(rig.root, b.LeftShoulder, AXIS_Y, -cL * 0.08 * moveFactor);
        if (b.RightShoulder) rotateBoneInCharFrame(rig.root, b.RightShoulder, AXIS_Y, -cL * 0.08 * moveFactor);

        if (b.LeftArm) {
          rotateBoneInCharFrame(rig.root, b.LeftArm, AXIS_X, leftArmPitch);
          rotateBoneInCharFrame(rig.root, b.LeftArm, AXIS_Z, 0.025);
        }
        if (b.RightArm) {
          rotateBoneInCharFrame(rig.root, b.RightArm, AXIS_X, rightArmPitch);
          rotateBoneInCharFrame(rig.root, b.RightArm, AXIS_Z, -0.025);
        }
        // Soft natural pendulum elbow lag behind shoulder swing!
        const cLag = Math.cos(pL - 0.35);
        if (b.LeftForeArm) {
          const flexL = 0.22 + Math.max(0, -cLag) * 0.38 * moveFactor + sprintBoost * 0.18;
          rotateBoneInCharFrame(rig.root, b.LeftForeArm, AXIS_X, -flexL);
        }
        if (b.RightForeArm) {
          const flexR = 0.22 + Math.max(0, cLag) * 0.38 * moveFactor + sprintBoost * 0.18;
          rotateBoneInCharFrame(rig.root, b.RightForeArm, AXIS_X, -flexR);
        }
      }
    } else {
      // Natural grounded breathing idle stance
      const hipY = 0.94 + breathe * 0.008;
      if (b.Hips) {
        b.Hips.position.set(0, hipY, 0);
        rotateBoneInCharFrame(rig.root, b.Hips, AXIS_Z, Math.sin(s.time * 0.55) * 0.015);
      }
      if (b.Spine1) rotateBoneInCharFrame(rig.root, b.Spine1, AXIS_X, 0.02 + breathe * 0.016);
      if (b.Head) {
        rotateBoneInCharFrame(rig.root, b.Head, AXIS_Y, Math.sin(s.time * 0.42) * 0.08);
        rotateBoneInCharFrame(rig.root, b.Head, AXIS_X, Math.sin(s.time * 0.72) * 0.025);
      }

      solveSomaLegIK(rig.root, b.LeftLeg, b.LeftShin, b.LeftFoot, b.LeftToeBase, floorRelY - hipY, 0.05, 0);
      solveSomaLegIK(rig.root, b.RightLeg, b.RightShin, b.RightFoot, b.RightToeBase, floorRelY - hipY, -0.05, 0);

      if (s.isCarrying) {
        if (b.LeftArm) rotateBoneInCharFrame(rig.root, b.LeftArm, AXIS_X, -0.78);
        if (b.RightArm) rotateBoneInCharFrame(rig.root, b.RightArm, AXIS_X, -0.78);
        if (b.LeftForeArm) rotateBoneInCharFrame(rig.root, b.LeftForeArm, AXIS_X, -0.82);
        if (b.RightForeArm) rotateBoneInCharFrame(rig.root, b.RightForeArm, AXIS_X, -0.82);
      } else {
        if (b.LeftArm) rotateBoneInCharFrame(rig.root, b.LeftArm, AXIS_X, -0.04 + breathe * 0.02);
        if (b.RightArm) rotateBoneInCharFrame(rig.root, b.RightArm, AXIS_X, -0.04 + breathe * 0.02);
        if (b.LeftForeArm) rotateBoneInCharFrame(rig.root, b.LeftForeArm, AXIS_X, -0.18);
        if (b.RightForeArm) rotateBoneInCharFrame(rig.root, b.RightForeArm, AXIS_X, -0.18);
      }
    }

    // Apply natural relaxed / carrying / welding poses to full-body 30 finger bones
    const relaxed = {
      index: [0.16, 0.22, 0.14] as [number, number, number],
      middle: [0.22, 0.28, 0.18] as [number, number, number],
      ring: [0.28, 0.34, 0.22] as [number, number, number],
      pinky: [0.34, 0.38, 0.26] as [number, number, number],
      thumb: [0.18, 0.16, 0.10] as [number, number, number],
    };
    const carryGrip = {
      index: [0.46, 0.62, 0.34] as [number, number, number],
      middle: [0.52, 0.66, 0.38] as [number, number, number],
      ring: [0.54, 0.68, 0.38] as [number, number, number],
      pinky: [0.58, 0.68, 0.38] as [number, number, number],
      thumb: [0.36, 0.34, 0.24] as [number, number, number],
    };
    const pose = s.isCarrying ? carryGrip : relaxed;
    this.applyFingerPose(b, 'Left', pose, breathe * 0.025);
    this.applyFingerPose(b, 'Right', pose, breathe * 0.025);

    // Track live world positions for water wakes & gait telemetry assertions
    rig.root.updateMatrixWorld(true);
    if (b.LeftFoot) b.LeftFoot.getWorldPosition(rig.leftFootWorld);
    if (b.RightFoot) b.RightFoot.getWorldPosition(rig.rightFootWorld);
    if (b.LeftHand) b.LeftHand.getWorldPosition(rig.leftHandWorld);
    if (b.RightHand) b.RightHand.getWorldPosition(rig.rightHandWorld);

    // 3. Drive dedicated Hero First-Person EVA gloved hands rig
    this.updateFirstPersonHands(rig, s);
  }

  private updateFirstPersonHands(rig: AstronautRig, s: MotionInputState): void {
    this.resetFPRest(rig);
    const fb = rig.fpBones;
    const moveFactor = THREE.MathUtils.clamp(s.moveSpeed / 5.2, 0, 1);
    const breathe = Math.sin(s.time * 1.45);

    // Smooth blend states
    const blendRate = Math.min(1, s.dt * 10);
    this.fpCarryBlend = THREE.MathUtils.lerp(this.fpCarryBlend, s.isCarrying ? 1 : 0, blendRate);
    this.fpWeldBlend = THREE.MathUtils.lerp(this.fpWeldBlend, s.isRepairing ? 1 : 0, blendRate);
    this.fpBraceBlend = THREE.MathUtils.lerp(this.fpBraceBlend, s.isBracing ? 1 : 0, blendRate);
    this.fpBobSmooth = THREE.MathUtils.lerp(this.fpBobSmooth, moveFactor, blendRate);

    // Camera turn inertia lag (subtle weighted spacesuit arm feel!)
    const targetLagX = THREE.MathUtils.clamp(s.turnVelYaw * 0.018, -0.045, 0.045);
    this.fpLagX = THREE.MathUtils.lerp(this.fpLagX, targetLagX, Math.min(1, s.dt * 9));
    this.fpLagY = THREE.MathUtils.lerp(this.fpLagY, -moveFactor * 0.018, Math.min(1, s.dt * 7));

    // Toggle ergonomic plasma torch on RightHand during welding
    const showTorch = s.isRepairing;
    for (const tm of rig.fpWelderTorchMeshes) tm.visible = showTorch;

    const pL = s.gaitPhase;
    const swayX = Math.sin(pL) * 0.016 * this.fpBobSmooth;
    const swayY = Math.abs(Math.cos(pL)) * 0.018 * this.fpBobSmooth + breathe * 0.005;
    const weldJitter = s.isRepairing ? Math.sin(s.time * 38) * 0.003 : 0;

    // Position fpRoot cleanly inside camera view
    rig.fpScene.position.set(
      this.fpLagX + swayX + weldJitter,
      -0.025 + this.fpLagY + swayY + this.fpCarryBlend * 0.04 + this.fpWeldBlend * 0.03 + this.fpBraceBlend * 0.08,
      -0.06 - this.fpCarryBlend * 0.03 + this.fpBraceBlend * 0.04 + weldJitter
    );

    // Apply contralateral forearm pumping in camera view while wading!
    const lArm = fb.LeftForeArm;
    const rArm = fb.RightForeArm;
    const cL = Math.cos(pL);
    if (lArm && rArm) {
      const pump = 0.095 * this.fpBobSmooth;
      // Right hand pumps forward when Left foot steps forward (cL > 0)!
      const lPitch = (-cL * pump) * (1 - this.fpCarryBlend) * (1 - this.fpWeldBlend) * (1 - this.fpBraceBlend)
        + 0.14 * this.fpCarryBlend
        + 0.06 * this.fpWeldBlend
        + 0.28 * this.fpBraceBlend;
      const rPitch = (cL * pump) * (1 - this.fpCarryBlend) * (1 - this.fpWeldBlend) * (1 - this.fpBraceBlend)
        + 0.14 * this.fpCarryBlend
        + 0.24 * this.fpWeldBlend
        + 0.18 * this.fpBraceBlend;

      rotateBoneInCharFrame(rig.fpRoot, lArm, AXIS_X, lPitch + breathe * 0.014);
      rotateBoneInCharFrame(rig.fpRoot, rArm, AXIS_X, rPitch + breathe * 0.014 + (s.isRepairing ? Math.sin(s.time * 32) * 0.012 : 0));

      // Gently frame Left wrist telemetry chrono slightly inward when idle/wading
      rotateBoneInCharFrame(rig.fpRoot, lArm, AXIS_Y, -0.08 * (1 - this.fpCarryBlend) + this.fpCarryBlend * 0.16);
      rotateBoneInCharFrame(rig.fpRoot, rArm, AXIS_Y, 0.08 * (1 - this.fpCarryBlend) - this.fpCarryBlend * 0.16 + this.fpWeldBlend * 0.30);
    }

    // Subtle organic wrist pitch
    if (fb.LeftHand) rotateBoneInCharFrame(rig.fpRoot, fb.LeftHand, AXIS_X, -0.06 + breathe * 0.018);
    if (fb.RightHand) rotateBoneInCharFrame(rig.fpRoot, fb.RightHand, AXIS_X, -0.06 + breathe * 0.018 - this.fpWeldBlend * 0.12);

    // Expressive articulated 30-finger poses for First-Person close-up!
    const relaxedFP = {
      index: [0.18, 0.24, 0.16] as [number, number, number],
      middle: [0.24, 0.30, 0.20] as [number, number, number],
      ring: [0.30, 0.36, 0.24] as [number, number, number],
      pinky: [0.36, 0.42, 0.28] as [number, number, number],
      thumb: [0.18, 0.18, 0.12] as [number, number, number],
    };
    const carryFP = {
      index: [0.48, 0.64, 0.36] as [number, number, number],
      middle: [0.54, 0.68, 0.40] as [number, number, number],
      ring: [0.56, 0.70, 0.40] as [number, number, number],
      pinky: [0.58, 0.70, 0.40] as [number, number, number],
      thumb: [0.40, 0.36, 0.26] as [number, number, number],
    };
    const torchGripRight = {
      index: [0.68, 0.85, 0.45] as [number, number, number], // squeezed on trigger!
      middle: [0.78, 0.92, 0.55] as [number, number, number],
      ring: [0.82, 0.96, 0.58] as [number, number, number],
      pinky: [0.86, 0.98, 0.60] as [number, number, number],
      thumb: [0.48, 0.42, 0.30] as [number, number, number],
    };
    const braceLeft = {
      index: [0.10, 0.14, 0.08] as [number, number, number],
      middle: [0.12, 0.16, 0.10] as [number, number, number],
      ring: [0.16, 0.20, 0.12] as [number, number, number],
      pinky: [0.22, 0.26, 0.16] as [number, number, number],
      thumb: [0.12, 0.12, 0.08] as [number, number, number],
    };

    if (s.isBracing) {
      this.applyFingerPose(fb, 'Left', braceLeft, breathe * 0.015);
      this.applyFingerPose(fb, 'Right', braceLeft, breathe * 0.015);
    } else if (s.isRepairing) {
      this.applyFingerPose(fb, 'Left', braceLeft, breathe * 0.015);
      this.applyFingerPose(fb, 'Right', torchGripRight, Math.sin(s.time * 28) * 0.012);
    } else if (s.isCarrying) {
      this.applyFingerPose(fb, 'Left', carryFP, breathe * 0.012);
      this.applyFingerPose(fb, 'Right', carryFP, breathe * 0.012);
    } else {
      this.applyFingerPose(fb, 'Left', relaxedFP, breathe * 0.02);
      this.applyFingerPose(fb, 'Right', relaxedFP, breathe * 0.02);
    }
  }
}

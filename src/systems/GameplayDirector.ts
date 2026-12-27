import * as THREE from 'three';
import { PartId, SEABED_Y, WeldMinigameState, RANGER_POS } from '../types';
import { WreckCollider } from '../world/DebrisField';

export interface ThrownModuleState {
  id: PartId;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  active: boolean;
}

export interface GameplayEventHooks {
  onSonarPing: () => void;
  onSurgeWarn: (msg: string) => void;
  onSurgeHit: (bracedOrSheltered: boolean, pushZ: number, fumble: boolean) => void;
  onPerfectWeld: () => void;
  onWeldMiss: () => void;
  onIgniterOverheat: () => void;
  onIgniterQuench: () => void;
  onModuleLanded: (id: PartId, x: number, z: number) => void;
}

/**
 * Orchestrates Miller's Planet's active survival-action gameplay systems:
 *   1. Tactical Hydro-Sonar Pulse (F / Right-Click) revealing crisp telemetry across the shallow ocean
 *   2. Periodic Rolling Precursor Tidal Surge Bore Waves + Mag-Lock Brace / Wreckage Cover
 *   3. Skill-based Active Plasma Arc-Welding Sweet-Spot Minigame
 *   4. 5 Distinct Physical Module Traits (Thermal Igniter, Cryo O2 Boost, Heavy RCS Fuel Cell, Clamped Avionics, EM Bus Relay)
 *   5. Parabolic Module Toss physics & Interactive Launch Thrust Spool
 */
export class GameplayDirector {
  // Hydro-Sonar state
  public sonarOriginX = 0;
  public sonarOriginZ = 0;
  public sonarRadius = 0;
  public sonarAlpha = 0;
  public sonarCooldown = 0;
  /** Remaining seconds of crystal-clear compass telemetry lock (decays back to coarse static!) */
  public sonarLockTimer = 14;

  // Precursor Tidal Surge state
  public surgeActive = false;
  public surgeZ = -9999;
  public surgeStrength = 0;
  public surgeWarning: string | null = null;
  public surgeDistance: number | null = null;
  public surgesSurvived = 0;
  private nextSurgeTimer = 28;
  private surgePassedPlayer = false;
  private surgeWarningLead = 0;

  // Skill-based Arc Welding Minigame
  public weldNeedle = 0;
  public weldDir = 1;
  public weldZoneStart = 0.38;
  public weldZoneEnd = 0.62;
  public weldFeedbackText: string | null = null;
  public weldFeedbackKind: 'perfect' | 'miss' | null = null;
  public weldFeedbackTimer = 0;
  public perfectWelds = 0;
  private weldStrikeCooldown = 0;

  // Unique Module Trait States
  public igniterHeat = 0;
  public emStatic = 0;
  public avionicsFreed = false;
  public cutHoldProgress = 0;
  public thrownModule: ThrownModuleState | null = null;

  // Interactive Launch Ignition Spool
  public launchSpool = 0;

  public reset(): void {
    this.sonarRadius = 0;
    this.sonarAlpha = 0;
    this.sonarCooldown = 0;
    this.sonarLockTimer = 16;

    this.surgeActive = false;
    this.surgeZ = -9999;
    this.surgeStrength = 0;
    this.surgeWarning = null;
    this.surgeDistance = null;
    this.surgesSurvived = 0;
    this.nextSurgeTimer = 28;
    this.surgePassedPlayer = false;
    this.surgeWarningLead = 0;

    this.weldNeedle = 0.15;
    this.weldDir = 1;
    this.randomizeWeldZone();
    this.weldFeedbackText = null;
    this.weldFeedbackKind = null;
    this.weldFeedbackTimer = 0;
    this.perfectWelds = 0;
    this.weldStrikeCooldown = 0;

    this.igniterHeat = 0;
    this.emStatic = 0;
    this.avionicsFreed = false;
    this.cutHoldProgress = 0;
    this.thrownModule = null;
    this.launchSpool = 0;
  }

  private randomizeWeldZone(): void {
    const start = 0.22 + Math.random() * 0.46;
    this.weldZoneStart = start;
    this.weldZoneEnd = start + 0.24;
  }

  public triggerSonar(px: number, pz: number, hooks: GameplayEventHooks): boolean {
    if (this.sonarCooldown > 0) return false;
    this.sonarOriginX = px;
    this.sonarOriginZ = pz;
    this.sonarRadius = 1.0;
    this.sonarAlpha = 1.0;
    this.sonarCooldown = 4.5;
    this.sonarLockTimer = 18.0;
    hooks.onSonarPing();
    return true;
  }

  public triggerPrecursorSurge(playerZ: number, hooks: GameplayEventHooks): void {
    this.surgeActive = true;
    this.surgeZ = playerZ - 115;
    this.surgeStrength = 1.0;
    this.surgePassedPlayer = false;
    this.surgeWarningLead = 4.2;
    this.surgeWarning = 'PRECURSOR SURGE INCOMING — [SPACE] MAG-LOCK OR TAKE COVER!';
    hooks.onSurgeWarn('CASE: Precursor tidal bore incoming! Lock magnetic boots [SPACE] or shelter behind the Ranger!');
  }

  public isPlayerSheltered(px: number, pz: number, colliders: WreckCollider[]): boolean {
    // Sheltered if standing directly south (+Z) of the Ranger hull (in its lee against a -Z->+Z surge!)
    const dxR = px - RANGER_POS[0];
    const dzR = pz - RANGER_POS[2];
    if (dzR > 1.5 && dzR < 15.5 && Math.abs(dxR) < 5.6) return true;

    for (const c of colliders) {
      const dx = px - c.x;
      const dz = pz - c.z;
      if (dz > 0.5 && dz < c.radius + 4.5 && Math.abs(dx) < c.radius + 1.4) return true;
    }
    return false;
  }

  public startModuleThrow(id: PartId, px: number, pz: number, dirX: number, dirZ: number): void {
    this.thrownModule = {
      id,
      pos: new THREE.Vector3(px + dirX * 0.9, 1.05, pz + dirZ * 0.9),
      vel: new THREE.Vector3(dirX * 9.5, 3.6, dirZ * 9.5),
      active: true,
    };
  }

  public quenchIgniter(hooks: GameplayEventHooks): boolean {
    if (this.igniterHeat > 0.08) {
      this.igniterHeat = Math.max(0, this.igniterHeat - 0.52);
      hooks.onIgniterQuench();
      return true;
    }
    return false;
  }

  /**
   * Executes a precision plasma arc strike while welding!
   * Returns bonus weld progress (0.38 on PERFECT, -0.04 sputter on MISS, 0 on cooldown).
   */
  public attemptWeldStrike(hooks: GameplayEventHooks): { hit: boolean; bonus: number } {
    if (this.weldStrikeCooldown > 0) return { hit: false, bonus: 0 };
    this.weldStrikeCooldown = 0.28;

    const inZone = this.weldNeedle >= this.weldZoneStart && this.weldNeedle <= this.weldZoneEnd;
    if (inZone) {
      this.perfectWelds++;
      this.weldFeedbackText = 'PERFECT ARC LOCK  +38%';
      this.weldFeedbackKind = 'perfect';
      this.weldFeedbackTimer = 0.85;
      this.randomizeWeldZone();
      hooks.onPerfectWeld();
      return { hit: true, bonus: 0.38 };
    } else {
      this.weldFeedbackText = 'ARC SPUTTER';
      this.weldFeedbackKind = 'miss';
      this.weldFeedbackTimer = 0.55;
      hooks.onWeldMiss();
      return { hit: false, bonus: -0.04 };
    }
  }

  public getWeldState(isRepairing: boolean): WeldMinigameState {
    return {
      active: isRepairing,
      needle: this.weldNeedle,
      zoneStart: this.weldZoneStart,
      zoneEnd: this.weldZoneEnd,
      feedbackText: this.weldFeedbackTimer > 0 ? this.weldFeedbackText : null,
      feedbackKind: this.weldFeedbackTimer > 0 ? this.weldFeedbackKind : null,
    };
  }

  public computeRank(elapsedSec: number, installedCount: number, totalDuration = 300): 'S' | 'A' | 'B' | 'C' {
    const dur = Math.max(60, totalDuration);
    if (installedCount >= 5 && elapsedSec < dur * 0.58 && this.perfectWelds >= 3) return 'S';
    if (installedCount >= 5 && elapsedSec < dur * 0.78) return 'A';
    if (installedCount >= 5) return 'B';
    return 'C';
  }

  public update(
    dt: number,
    time: number,
    isPlaying: boolean,
    px: number,
    pz: number,
    isBracing: boolean,
    isSheltered: boolean,
    isRepairing: boolean,
    carriedPartId: PartId | null,
    timeRemaining: number,
    hooks: GameplayEventHooks,
    totalDuration = 300
  ): void {
    // 1. Hydro-Sonar ring expansion & signal lock timer
    if (this.sonarCooldown > 0) this.sonarCooldown = Math.max(0, this.sonarCooldown - dt);
    if (this.sonarAlpha > 0) {
      this.sonarRadius += dt * 62.0;
      this.sonarAlpha = Math.max(0, 1.0 - this.sonarRadius / 155.0);
    }
    if (isPlaying && this.sonarLockTimer > 0) {
      this.sonarLockTimer = Math.max(0, this.sonarLockTimer - dt);
    }

    // 2. Parabolic Thrown Module flight
    if (this.thrownModule && this.thrownModule.active) {
      const tm = this.thrownModule;
      tm.vel.y -= 12.75 * dt; // Miller's Planet 1.3G!
      tm.pos.addScaledVector(tm.vel, dt);
      if (tm.pos.y <= SEABED_Y + 0.34) {
        tm.pos.y = SEABED_Y + 0.34;
        tm.active = false;
        hooks.onModuleLanded(tm.id, tm.pos.x, tm.pos.z);
        this.thrownModule = null;
      }
    }

    if (!isPlaying) return;

    // 3. Precursor Tidal Surge scheduling & bore wave travel
    if (!this.surgeActive) {
      this.nextSurgeTimer -= dt;
      if (this.nextSurgeTimer <= 0 && timeRemaining > 22) {
        this.triggerPrecursorSurge(pz, hooks);
        // Surges accelerate as the mega-wave draws closer!
        const urgency = THREE.MathUtils.clamp(timeRemaining / Math.max(1, totalDuration), 0.35, 1.0);
        this.nextSurgeTimer = 24 + urgency * 18;
      }
    } else {
      const surgeSpeed = 29.0;
      this.surgeZ += surgeSpeed * dt;
      const dist = pz - this.surgeZ;
      this.surgeDistance = dist > -4 ? Math.max(0, dist) : null;

      if (this.surgeWarningLead > 0) this.surgeWarningLead -= dt;

      // Impact moment as rolling bore crest sweeps over the player!
      if (!this.surgePassedPlayer && this.surgeZ >= pz - 1.2) {
        this.surgePassedPlayer = true;
        const protectedByPlayer = isBracing || isSheltered;
        if (protectedByPlayer) {
          this.surgesSurvived++;
          this.surgeWarning = isSheltered ? 'SHELTERED — SURGE DEFLECTED' : 'MAG-LOCK HELD — SURGE SURVIVED!';
          hooks.onSurgeHit(true, 0, false);
        } else {
          const fumble = carriedPartId !== null && (carriedPartId === 'igniter' || carriedPartId === 'fuel_cell');
          this.surgeWarning = fumble ? 'UNDERTOW HIT — MODULE FUMBLED!' : 'UNDERTOW HIT — PUSHED OFF COURSE!';
          hooks.onSurgeHit(false, 13.5, fumble);
        }
      }

      if (this.surgeZ > pz + 65) {
        this.surgeActive = false;
        this.surgeStrength = 0;
        this.surgeWarning = null;
        this.surgeDistance = null;
      } else if (this.surgeZ > pz + 28) {
        this.surgeStrength = THREE.MathUtils.clamp(1.0 - (this.surgeZ - (pz + 28)) / 37, 0, 1);
      }
    }

    // 4. Skill-based Arc Welding needle oscillation
    if (this.weldStrikeCooldown > 0) this.weldStrikeCooldown = Math.max(0, this.weldStrikeCooldown - dt);
    if (this.weldFeedbackTimer > 0) this.weldFeedbackTimer = Math.max(0, this.weldFeedbackTimer - dt);

    if (isRepairing) {
      const needleSpeed = 1.28;
      this.weldNeedle += this.weldDir * needleSpeed * dt;
      if (this.weldNeedle >= 1.0) {
        this.weldNeedle = 1.0;
        this.weldDir = -1;
      } else if (this.weldNeedle <= 0.0) {
        this.weldNeedle = 0.0;
        this.weldDir = 1;
      }
    }

    // 5. Unique Module Traits
    if (carriedPartId === 'igniter') {
      this.igniterHeat = Math.min(1.0, this.igniterHeat + dt * 0.085);
      if (this.igniterHeat >= 1.0) {
        this.igniterHeat = 0.25;
        hooks.onIgniterOverheat();
      }
    } else {
      this.igniterHeat = Math.max(0, this.igniterHeat - dt * 0.35);
    }

    if (carriedPartId === 'relay') {
      const pulse = Math.sin(time * 3.2) > 0.72 ? 0.65 : 0.14;
      this.emStatic = THREE.MathUtils.lerp(this.emStatic, pulse, Math.min(1, dt * 8));
    } else {
      this.emStatic = Math.max(0, this.emStatic - dt * 2.5);
    }
  }
}

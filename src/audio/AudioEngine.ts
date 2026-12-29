import {
  ACOUSTIC_ZONE_IDS,
  ACOUSTIC_ZONES,
  AcousticZoneId,
  AcousticZoneWeights,
  SpatialAudioContext,
  computeAcousticZoneWeights,
} from './AcousticSpaces';
import {
  ALL_LAYERS_ON,
  AllSoundId,
  ContinuousAmbientGraph,
  ContinuousWeldGraph,
  FAR_SOUND_CATALOG,
  FarSoundId,
  LayerMask,
  SOUND_CATALOG,
  SfxId,
  SharedNoiseBuffers,
  SynthBuses,
  createAmbientBedGraph,
  createSharedNoiseBuffers,
  createSynthBusGraph,
  createWeldLoopGraph,
  triggerLayeredSound,
} from './SoundRecipes';

interface AudioManifest {
  provider: 'webaudio' | 'elevenlabs+webaudio';
  samples: Partial<Record<SfxId, { url: string; mix?: number }>>;
}

/**
 * Shuffle-bag variation picker guaranteeing we cycle through all variations
 * without ever playing the exact same variation twice in a row.
 */
class VariationDeck {
  private bag: number[] = [];
  private last = -1;

  constructor(private readonly count: number) {}

  public next(): number {
    if (this.count <= 1) return 0;
    if (this.bag.length === 0) {
      for (let i = 0; i < this.count; i++) this.bag.push(i);
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = this.bag[i];
        this.bag[i] = this.bag[j];
        this.bag[j] = tmp;
      }
      // Prevent back-to-back repeat across bag refill boundary
      if (this.bag[this.bag.length - 1] === this.last && this.bag.length > 1) {
        const swap = this.bag[0];
        this.bag[0] = this.bag[this.bag.length - 1];
        this.bag[this.bag.length - 1] = swap;
      }
    }
    const picked = this.bag.pop()!;
    this.last = picked;
    return picked;
  }
}

export interface AudioEngineOptions {
  withAnalyser?: boolean;
  startAmbientOnUnlock?: boolean;
  masterLevel?: number;
}

/**
 * Layered, spatially-reactive Web Audio engine for Miller's Planet — Tidal Escape.
 * Every sound combines 4 layers (click, body, low end, location-aware convolution echo),
 * draws from >= 4 authored variations, and rides atop a living bed of glacial wind and
 * sparse far-away horizon sounds.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private buses: SynthBuses | null = null;
  private noise: SharedNoiseBuffers | null = null;
  private ambient: ContinuousAmbientGraph | null = null;
  private weldLoop: ContinuousWeldGraph | null = null;

  private readonly decks = new Map<AllSoundId, VariationDeck>();
  private readonly externalSamples = new Map<SfxId, { buffer: AudioBuffer; mix: number }>();
  private readonly options: Required<AudioEngineOptions>;

  private muted = false;
  private paused = false;
  private started = false;
  private ambientEnabled = true;
  private lastTickTime = 0;
  private nextFarSoundTime = 0;
  private lastFarSoundIdx = -1;

  private layerMask: LayerMask = { ...ALL_LAYERS_ON };
  private forcedZone: AcousticZoneId | null = null;
  private dominantZone: AcousticZoneId = 'open_ocean';
  private zoneWeights: AcousticZoneWeights = {
    open_ocean: 1,
    ranger_hull: 0,
    debris_field: 0,
    wave_shadow: 0,
  };

  constructor(opts: AudioEngineOptions = {}) {
    this.options = {
      withAnalyser: opts.withAnalyser ?? false,
      startAmbientOnUnlock: opts.startAmbientOnUnlock ?? true,
      masterLevel: opts.masterLevel ?? 0.88,
    };

    for (const entry of SOUND_CATALOG) {
      this.decks.set(entry.id, new VariationDeck(entry.variations));
    }
    for (const entry of FAR_SOUND_CATALOG) {
      this.decks.set(entry.id, new VariationDeck(entry.variations));
    }
  }

  public unlock(): void {
    if (this.started) {
      if (!this.paused && this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;

      const ctx = new AC();
      this.ctx = ctx;

      const buses = createSynthBusGraph(ctx, this.dominantZone, this.options.withAnalyser);
      buses.masterOut.gain.value = this.muted ? 0 : this.options.masterLevel;
      this.buses = buses;

      const noise = createSharedNoiseBuffers(ctx);
      this.noise = noise;

      this.ambient = createAmbientBedGraph(ctx, buses, noise, ctx.currentTime);
      this.ambientEnabled = this.options.startAmbientOnUnlock;
      this.ambient.bedMasterGain.gain.value = this.ambientEnabled ? 1.0 : 0.0;

      this.weldLoop = createWeldLoopGraph(ctx, buses, noise, ctx.currentTime);

      this.lastTickTime = ctx.currentTime;
      this.nextFarSoundTime = ctx.currentTime + 3.2 + Math.random() * 3.5;
      this.started = true;

      this.applyLayerMaskToBuses();
      this.applyZoneWeightsToBuses(0.02);
      void this.loadOptionalExternalSamples();
    } catch {
      // Headless or restricted audio environments fail cleanly
    }
  }

  private async loadOptionalExternalSamples(): Promise<void> {
    if (!this.ctx) return;
    try {
      const res = await fetch('/audio/manifest.json', { cache: 'no-cache' });
      if (!res.ok) return;
      const manifest = (await res.json()) as AudioManifest;
      if (!manifest.samples) return;

      const entries = Object.entries(manifest.samples) as Array<
        [SfxId, { url: string; mix?: number }]
      >;
      await Promise.all(
        entries.map(async ([id, info]) => {
          if (!info?.url || !this.ctx) return;
          try {
            const audioRes = await fetch(info.url);
            if (!audioRes.ok) return;
            const arr = await audioRes.arrayBuffer();
            const decoded = await this.ctx.decodeAudioData(arr);
            this.externalSamples.set(id, { buffer: decoded, mix: info.mix ?? 0.45 });
          } catch {
            // Fall back smoothly to WebAudio layer
          }
        })
      );
    } catch {
      // Pure WebAudio mode
    }
  }

  public getLoadedExternalSamples(): SfxId[] {
    return Array.from(this.externalSamples.keys());
  }

  public getAnalyser(): AnalyserNode | null {
    return this.buses?.analyser ?? null;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.buses && this.ctx) {
      this.buses.masterOut.gain.setTargetAtTime(
        m ? 0 : this.options.masterLevel,
        this.ctx.currentTime,
        0.04
      );
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setPaused(p: boolean): void {
    this.paused = p;
    if (!this.ctx) return;
    if (p) {
      if (this.ctx.state === 'running') {
        void this.ctx.suspend();
      }
    } else if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public setLayerMask(mask: Partial<LayerMask>): void {
    this.layerMask = { ...this.layerMask, ...mask };
    this.applyLayerMaskToBuses();
  }

  public getLayerMask(): LayerMask {
    return { ...this.layerMask };
  }

  private applyLayerMaskToBuses(): void {
    if (!this.buses || !this.ctx) return;
    const now = this.ctx.currentTime;
    const dryEnabled = this.layerMask.click || this.layerMask.body || this.layerMask.low;
    this.buses.dryBus.gain.setTargetAtTime(dryEnabled ? 1.0 : 0.0, now, 0.015);
    this.buses.reverbReturn.gain.setTargetAtTime(this.layerMask.echo ? 1.0 : 0.0, now, 0.015);
  }

  public setForcedAcousticZone(zone: AcousticZoneId | null): void {
    this.forcedZone = zone;
    if (zone) {
      this.dominantZone = zone;
      for (const zid of ACOUSTIC_ZONE_IDS) {
        this.zoneWeights[zid] = zid === zone ? 1 : 0;
      }
      this.applyZoneWeightsToBuses(0.06);
    }
  }

  public getActiveZone(): AcousticZoneId {
    return this.dominantZone;
  }

  public getZoneWeights(): AcousticZoneWeights {
    return { ...this.zoneWeights };
  }

  private applyZoneWeightsToBuses(timeConstant = 0.16): void {
    if (!this.buses || !this.ctx) return;
    const now = this.ctx.currentTime;
    for (const zid of ACOUSTIC_ZONE_IDS) {
      const targetGain = this.zoneWeights[zid] * ACOUSTIC_ZONES[zid].wetGain;
      this.buses.zoneGains[zid].gain.setTargetAtTime(targetGain, now, timeConstant);
    }
  }

  public setAmbientEnabled(enabled: boolean): void {
    this.ambientEnabled = enabled;
    if (this.ambient && this.ctx) {
      this.ambient.bedMasterGain.gain.setTargetAtTime(enabled ? 1.0 : 0.0, this.ctx.currentTime, 0.12);
    }
  }

  public setAmbientParameters(waveProximity: number, isPlaying = true, sheltered = false): void {
    if (!this.ambient || !this.ctx) return;
    const now = this.ctx.currentTime;
    const prox = Math.max(0, Math.min(1, waveProximity));
    const windShelterScale = sheltered ? 0.62 : 1.0;

    // Quiet living wind swells subtly with wave pressure, softens when sheltered behind Ranger/debris
    this.ambient.windGain.gain.setTargetAtTime(
      (0.036 + prox * 0.042) * windShelterScale,
      now,
      0.22
    );
    this.ambient.windFilter.frequency.setTargetAtTime(
      360 + prox * 380 + (sheltered ? -90 : 0),
      now,
      0.25
    );
    this.ambient.whistleGain.gain.setTargetAtTime(
      (0.008 + prox * 0.014) * windShelterScale,
      now,
      0.25
    );

    // Distant ocean surf + approaching mega-wave low rumble
    this.ambient.oceanGain.gain.setTargetAtTime(0.046 + prox * 0.145, now, 0.18);
    this.ambient.oceanFilter.frequency.setTargetAtTime(140 + prox * 155, now, 0.22);

    // Subtle C-minor pipe-organ tension drone
    this.ambient.droneGain.gain.setTargetAtTime(
      isPlaying ? 0.010 + prox * 0.024 : 0.008,
      now,
      0.35
    );
  }

  public setWeldLoopActive(active: boolean): void {
    if (!this.weldLoop || !this.ctx) return;
    this.weldLoop.setActive(active, this.ctx.currentTime);
  }

  /**
   * Per-frame audio update: updates location-aware echo crossfade, living wind/ocean bed,
   * welding arc loop, 1.25s Miller's Planet chrono tick, and sparse far-away horizon sounds.
   */
  public update(
    waveProximity: number,
    isPlaying: boolean,
    isWelding: boolean,
    spatial?: SpatialAudioContext
  ): void {
    if (this.paused || !this.ctx || !this.buses || !this.ambient || !this.weldLoop) return;
    const now = this.ctx.currentTime;

    // 1. Update location-based acoustic space echo weights
    if (spatial && !this.forcedZone) {
      const { weights, dominant } = computeAcousticZoneWeights(spatial);
      this.zoneWeights = weights;
      this.dominantZone = dominant;
      this.applyZoneWeightsToBuses(0.18);
    }

    // 2. Update living wind / ocean / drone bed + continuous weld loop
    this.setAmbientParameters(waveProximity, isPlaying, spatial?.sheltered ?? false);
    this.weldLoop.setActive(isWelding, now);

    // 3. Iconic 1.25-second Miller's Planet time-dilation tick
    if (isPlaying && now - this.lastTickTime >= 1.25) {
      this.lastTickTime = now;
      this.playById('tick');
    }

    // 4. Sparse far-away horizon sounds so silence never sounds broken
    if (this.ambientEnabled && now >= this.nextFarSoundTime) {
      this.nextFarSoundTime = now + 4.4 + Math.random() * 5.8;
      this.triggerRandomFarSound(waveProximity);
    }
  }

  private triggerRandomFarSound(waveProximity: number): void {
    const ids: FarSoundId[] = ['far_creak', 'far_spark', 'far_lap', 'far_groan', 'far_beacon'];
    // Weight horizon groan slightly higher when wave is closer
    let idx = Math.floor(Math.random() * ids.length);
    if (waveProximity > 0.55 && Math.random() < 0.35) {
      idx = 3; // far_groan
    }
    if (idx === this.lastFarSoundIdx) {
      idx = (idx + 1 + Math.floor(Math.random() * (ids.length - 1))) % ids.length;
    }
    this.lastFarSoundIdx = idx;
    const pan = (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.52);
    this.playFarSound(ids[idx], undefined, pan);
  }

  /**
   * Direct play by catalog sound ID (used by gameplay wrappers & soundboard).
   * Picks the next variation from the no-repeat shuffle deck unless explicitly overridden.
   */
  public playById(
    id: SfxId,
    variationIndex?: number,
    extra: { intensity?: number; pan?: number } = {}
  ): number {
    if (!this.ctx || !this.buses || !this.noise) return -1;
    if (this.ctx.state === 'suspended' && !this.paused) {
      void this.ctx.resume();
    }
    const deck = this.decks.get(id);
    const vIdx = variationIndex !== undefined ? variationIndex : (deck?.next() ?? 0);
    const ext = this.externalSamples.get(id);

    // If user isolated ONLY the echo layer on the soundboard, still drive the source layers
    // into echoSend while keeping dryBus muted!
    const effectiveMask: LayerMask =
      !this.layerMask.click && !this.layerMask.body && !this.layerMask.low && this.layerMask.echo
        ? ALL_LAYERS_ON
        : this.layerMask;

    triggerLayeredSound(this.ctx, this.buses, this.noise, id, this.ctx.currentTime, {
      variationIndex: vIdx,
      intensity: extra.intensity,
      pan: extra.pan,
      layerMask: effectiveMask,
      externalSample: ext?.buffer ?? null,
      externalMix: ext?.mix,
    });
    return vIdx;
  }

  public playFarSound(id: FarSoundId, variationIndex?: number, pan?: number): number {
    if (!this.ctx || !this.buses || !this.noise) return -1;
    const deck = this.decks.get(id);
    const vIdx = variationIndex !== undefined ? variationIndex : (deck?.next() ?? 0);
    triggerLayeredSound(this.ctx, this.buses, this.noise, id, this.ctx.currentTime, {
      variationIndex: vIdx,
      pan,
      layerMask:
        !this.layerMask.click && !this.layerMask.body && !this.layerMask.low && this.layerMask.echo
          ? ALL_LAYERS_ON
          : this.layerMask,
    });
    return vIdx;
  }

  // --- Gameplay Event Methods (exact-frame synchronous triggers!) ---

  public playFootstep(speed: number, isLeftFoot?: boolean): void {
    const intensity = Math.max(0.25, Math.min(1.0, speed / 7.8));
    const pan = isLeftFoot === undefined ? undefined : isLeftFoot ? -0.14 : 0.14;
    this.playById('footstep', undefined, { intensity, pan });
  }

  public playPickup(): void {
    this.playById('pickup');
  }

  public playInstallComplete(): void {
    this.playById('install_complete');
  }

  public playClampCutComplete(): void {
    this.playById('clamp_cut_complete');
  }

  public playLaunchIgnition(): void {
    this.playById('launch_ignition');
  }

  public playWaveWipeout(): void {
    this.playById('wave_wipeout');
  }

  public playSonarPing(): void {
    this.playById('sonar_ping');
  }

  public playBootLock(locked: boolean): void {
    this.playById(locked ? 'boot_lock' : 'boot_unlock');
  }

  public playSurgeWarn(): void {
    this.playById('surge_warn');
  }

  public playSurgeImpact(braced: boolean): void {
    this.playById(braced ? 'surge_impact_braced' : 'surge_impact_hit');
  }

  public playPerfectWeld(): void {
    this.playById('weld_perfect');
  }

  public playWeldSputter(): void {
    this.playById('weld_sputter');
  }

  public playDashBurst(): void {
    this.playById('dash_burst');
  }

  public playModuleThrow(): void {
    this.playById('module_throw');
  }

  public playModuleLand(): void {
    this.playById('module_land');
  }

  public playQuench(): void {
    this.playById('quench');
  }
}

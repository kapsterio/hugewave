/** Procedural Web Audio API soundscape honoring Interstellar's iconic Miller's Planet tension. */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private oceanGain: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private weldGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private lastTickTime = 0;
  private muted = false;
  private paused = false;
  private started = false;

  public unlock(): void {
    if (this.started) {
      if (!this.paused && this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.48;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Create reusable white/pink-ish noise buffer
      const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.96 * b0 + white * 0.04;
        data[i] = b0 * 6.5;
      }
      this.noiseBuffer = buf;

      // 1. Continuous distant mega-wave rumble & mineral surf
      const oceanSrc = ctx.createBufferSource();
      oceanSrc.buffer = buf;
      oceanSrc.loop = true;
      const oceanFilter = ctx.createBiquadFilter();
      oceanFilter.type = 'lowpass';
      oceanFilter.frequency.value = 180;
      const oceanGain = ctx.createGain();
      oceanGain.gain.value = 0.14;
      oceanSrc.connect(oceanFilter).connect(oceanGain).connect(master);
      oceanSrc.start();
      this.oceanGain = oceanGain;

      // 2. Subtle C-minor pipe-organ tension drone
      const droneGain = ctx.createGain();
      droneGain.gain.value = 0.035;
      droneGain.connect(master);
      for (const freq of [65.41, 98.0, 155.56]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        const filt = ctx.createBiquadFilter();
        filt.type = 'lowpass';
        filt.frequency.value = 240;
        osc.connect(filt).connect(droneGain);
        osc.start();
      }
      this.droneGain = droneGain;

      // 3. Continuous arc-welding sizzle bed (muted unless welding)
      const weldSrc = ctx.createBufferSource();
      weldSrc.buffer = buf;
      weldSrc.loop = true;
      const weldFilter = ctx.createBiquadFilter();
      weldFilter.type = 'bandpass';
      weldFilter.frequency.value = 2600;
      weldFilter.Q.value = 1.4;
      const weldGain = ctx.createGain();
      weldGain.gain.value = 0;
      weldSrc.connect(weldFilter).connect(weldGain).connect(master);
      weldSrc.start();
      this.weldGain = weldGain;

      this.started = true;
    } catch {
      // Headless or restricted audio environments fail silently
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 0.48, this.ctx.currentTime, 0.05);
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

  public update(waveProximity: number, isPlaying: boolean, isWelding: boolean): void {
    if (this.paused || !this.ctx || !this.oceanGain || !this.droneGain || !this.weldGain) return;
    const now = this.ctx.currentTime;

    this.oceanGain.gain.setTargetAtTime(0.12 + waveProximity * 0.58, now, 0.15);
    this.droneGain.gain.setTargetAtTime(isPlaying ? 0.03 + waveProximity * 0.095 : 0.025, now, 0.35);
    this.weldGain.gain.setTargetAtTime(isWelding ? 0.24 + Math.random() * 0.12 : 0, now, 0.03);

    // Iconic 1.25-second Miller's Planet time-dilation tick
    if (isPlaying && now - this.lastTickTime >= 1.25) {
      this.lastTickTime = now;
      this.playTick();
    }
  }

  private playTick(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1450, now);
    osc.frequency.exponentialRampToValueAtTime(180, now + 0.04);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playFootstep(speed: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 480 + Math.random() * 340;
    f.Q.value = 1.1;
    const g = this.ctx.createGain();
    const amp = Math.min(0.24, 0.06 + speed * 0.02);
    g.gain.setValueAtTime(amp, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    src.connect(f).connect(g).connect(this.masterGain);
    src.start(now, Math.random() * 1.4, 0.2);
  }

  public playPickup(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.14);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playInstallComplete(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    for (const [freq, delay] of [[523.25, 0], [659.25, 0.09], [783.99, 0.18]] as const) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.001, now + delay);
      g.gain.linearRampToValueAtTime(0.16, now + delay + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.36);
      osc.connect(g).connect(this.masterGain);
      osc.start(now + delay);
      osc.stop(now + delay + 0.4);
    }
  }

  public playLaunchIgnition(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(160, now);
    f.frequency.exponentialRampToValueAtTime(1400, now + 3.0);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.05, now);
    g.gain.linearRampToValueAtTime(0.75, now + 1.2);
    g.gain.exponentialRampToValueAtTime(0.02, now + 8.5);
    src.connect(f).connect(g).connect(this.masterGain);
    src.start(now);
    src.stop(now + 8.6);
  }

  /** Crisp underwater hydro-sonar acoustic ping + harmonic return echo. */
  public playSonarPing(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    for (const [freq, delay, amp] of [[1180, 0, 0.20], [1760, 0.04, 0.09], [880, 0.34, 0.08]] as const) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + delay);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.92, now + delay + 0.55);
      g.gain.setValueAtTime(0.001, now + delay);
      g.gain.linearRampToValueAtTime(amp, now + delay + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.62);
      osc.connect(g).connect(this.masterGain);
      osc.start(now + delay);
      osc.stop(now + delay + 0.65);
    }
  }

  /** Heavy metallic EVA magnetic boot clamp locking into mineral seabed. */
  public playBootLock(locked: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(locked ? 190 : 125, now);
    osc.frequency.exponentialRampToValueAtTime(locked ? 68 : 220, now + 0.09);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  /** Deep roaring undertow wave bore impact. */
  public playSurgeImpact(braced: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(braced ? 360 : 540, now);
    f.frequency.exponentialRampToValueAtTime(95, now + 0.9);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(braced ? 0.34 : 0.52, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
    src.connect(f).connect(g).connect(this.masterGain);
    src.start(now, 0, 1.0);
  }

  /** Crisp high-voltage plasma arc lock strike during skill-based welding! */
  public playPerfectWeld(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    for (const [freq, delay] of [[680, 0], [1020, 0.055], [1360, 0.11]] as const) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + delay);
      g.gain.setValueAtTime(0.18, now + delay);
      g.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.22);
      osc.connect(g).connect(this.masterGain);
      osc.start(now + delay);
      osc.stop(now + delay + 0.25);
    }
  }

  /** Dull arc sputter when missing the sweet spot. */
  public playWeldSputter(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.16);
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.20);
  }

  /** Pressurized RCS suit thruster hydro-dash hiss! */
  public playDashBurst(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(1250, now);
    f.frequency.exponentialRampToValueAtTime(420, now + 0.45);
    f.Q.value = 0.9;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    src.connect(f).connect(g).connect(this.masterGain);
    src.start(now, 0.2, 0.5);
  }

  /** Heavy metallic throw / quench hiss. */
  public playModuleThrow(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 720;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    src.connect(f).connect(g).connect(this.masterGain);
    src.start(now, 0.4, 0.26);
  }
}

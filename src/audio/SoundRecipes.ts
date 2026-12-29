import {
  ACOUSTIC_ZONE_IDS,
  ACOUSTIC_ZONES,
  AcousticZoneId,
  buildAcousticImpulseResponse,
  createPrng,
} from './AcousticSpaces';

export type SfxId =
  | 'footstep'
  | 'tick'
  | 'pickup'
  | 'boot_lock'
  | 'boot_unlock'
  | 'sonar_ping'
  | 'weld_perfect'
  | 'weld_sputter'
  | 'dash_burst'
  | 'module_throw'
  | 'module_land'
  | 'quench'
  | 'install_complete'
  | 'clamp_cut_complete'
  | 'surge_warn'
  | 'surge_impact_braced'
  | 'surge_impact_hit'
  | 'launch_ignition'
  | 'wave_wipeout';

export type FarSoundId =
  | 'far_creak'
  | 'far_spark'
  | 'far_lap'
  | 'far_groan'
  | 'far_beacon';

export type AllSoundId = SfxId | FarSoundId;

export type SoundCategory = 'frequent' | 'action' | 'hazard' | 'climax' | 'far_ambient';

export interface LayerMask {
  click: boolean;
  body: boolean;
  low: boolean;
  echo: boolean;
}

export const ALL_LAYERS_ON: LayerMask = {
  click: true,
  body: true,
  low: true,
  echo: true,
};

export interface SoundCatalogEntry {
  id: SfxId;
  name: string;
  category: SoundCategory;
  variations: number;
  renderDurationSec: number;
  description: string;
  triggerSource: string;
  isBigMoment?: boolean;
  isFrequent?: boolean;
  supportsElevenLabs?: boolean;
}

export interface FarSoundCatalogEntry {
  id: FarSoundId;
  name: string;
  variations: number;
  renderDurationSec: number;
  description: string;
}

export const SOUND_CATALOG: SoundCatalogEntry[] = [
  // Frequent sounds (>= 4 variations each)
  {
    id: 'footstep',
    name: 'EVA Boot Wading Step',
    category: 'frequent',
    variations: 6,
    renderDurationSec: 1.35,
    description: 'Mineral seabed boot crunch + shallow water slosh + submerged heel thump + place echo.',
    triggerSource: 'Astronaut gait zero-crossing',
    isFrequent: true,
  },
  {
    id: 'tick',
    name: 'Time-Dilation Chrono Tick',
    category: 'frequent',
    variations: 4,
    renderDurationSec: 0.9,
    description: 'Iconic 1.25s Miller\'s Planet gravity-well pulse: sharp quartz snap + wood/metallic body + subtle sub tick.',
    triggerSource: 'Every 1.25s while playing',
    isFrequent: true,
  },
  {
    id: 'pickup',
    name: 'Salvage Module Pickup',
    category: 'frequent',
    variations: 4,
    renderDurationSec: 1.4,
    description: 'Glove clasp click + wet water-suction lift & telemetry chirp + chassis weight thump.',
    triggerSource: 'Press [E] near module',
    isFrequent: true,
  },
  {
    id: 'boot_lock',
    name: 'Mag-Boot Clamp Lock',
    category: 'frequent',
    variations: 4,
    renderDurationSec: 1.25,
    description: 'Solenoid snap click + magnetic coil latch body + mineral seabed bass lock thud.',
    triggerSource: 'Hold [SPACE] to brace',
    isFrequent: true,
  },
  {
    id: 'boot_unlock',
    name: 'Mag-Boot Clamp Release',
    category: 'frequent',
    variations: 4,
    renderDurationSec: 1.1,
    description: 'Detent unlatch click + pneumatic spring release body + low recoil thump.',
    triggerSource: 'Release [SPACE] brace',
    isFrequent: true,
  },
  {
    id: 'sonar_ping',
    name: 'Hydro-Sonar Acoustic Pulse',
    category: 'action',
    variations: 4,
    renderDurationSec: 2.1,
    description: 'Piezo transducer snap + underwater resonant harmonic sweep + sub-aquatic pressure pulse.',
    triggerSource: 'Press [F] or Right-Click',
    isFrequent: true,
  },
  {
    id: 'weld_perfect',
    name: 'Perfect Plasma Arc Lock',
    category: 'action',
    variations: 4,
    renderDurationSec: 1.5,
    description: 'High-voltage plasma crack + harmonic sweet-spot chime + electromagnetic punch.',
    triggerSource: 'Hit gold zone while welding',
    isFrequent: true,
  },
  {
    id: 'weld_sputter',
    name: 'Plasma Arc Sputter / Fault',
    category: 'action',
    variations: 4,
    renderDurationSec: 1.25,
    description: 'Brittle spark pop + ragged arc misfire body + low transformer stall groan.',
    triggerSource: 'Miss weld zone or igniter overheat',
    isFrequent: true,
  },
  {
    id: 'dash_burst',
    name: 'RCS Hydro-Dash Thruster',
    category: 'action',
    variations: 4,
    renderDurationSec: 1.7,
    description: 'Pressurized valve pop + cold-gas nitrogen jet & spray wake + chesty thruster low kick.',
    triggerSource: 'Tap [SHIFT] to dash',
    isFrequent: true,
  },
  {
    id: 'module_throw',
    name: 'Module Heave / Toss',
    category: 'action',
    variations: 4,
    renderDurationSec: 1.2,
    description: 'Glove latch release click + heavy servo air-whoosh + shoulder heave low thump.',
    triggerSource: 'Press [Q] while carrying',
    isFrequent: true,
  },
  {
    id: 'module_land',
    name: 'Module Water Splashdown',
    category: 'action',
    variations: 4,
    renderDurationSec: 1.75,
    description: 'Metal-on-water slap transient + dense splash plume body + submerged seabed crash.',
    triggerSource: 'Thrown or dropped module lands',
    isFrequent: true,
    supportsElevenLabs: true,
  },
  {
    id: 'quench',
    name: 'Igniter Seawater Quench',
    category: 'action',
    variations: 4,
    renderDurationSec: 1.85,
    description: 'Boiling crackle flash + violent pressurized steam hiss + thermal cavitation low rumble.',
    triggerSource: 'Tap [SPACE] carrying hot Igniter',
    isFrequent: true,
  },
  {
    id: 'clamp_cut_complete',
    name: 'Hull Clamp Sheared Free',
    category: 'action',
    variations: 4,
    renderDurationSec: 1.65,
    description: 'Titanium bolt snap crack + metallic stress twang & release + structural low thud.',
    triggerSource: 'Finish plasma-cutting Avionics clamp',
    isFrequent: true,
  },
  {
    id: 'install_complete',
    name: 'Ranger Bay Sealed Online',
    category: 'action',
    variations: 4,
    renderDurationSec: 2.1,
    description: 'Pneumatic bulkhead latch click + rising triad system-online chime + hull resonance bass.',
    triggerSource: 'Complete welding a module',
    isFrequent: true,
  },
  // Hazard cues
  {
    id: 'surge_warn',
    name: 'Precursor Bore Warning',
    category: 'hazard',
    variations: 4,
    renderDurationSec: 2.3,
    description: 'CASE telemetry alert click + resonant hull-warning brass horn + distant bore sub-rumble.',
    triggerSource: 'Incoming precursor surge warning',
    isFrequent: true,
    supportsElevenLabs: true,
  },
  {
    id: 'surge_impact_braced',
    name: 'Tidal Surge Deflected (Braced)',
    category: 'hazard',
    variations: 4,
    renderDurationSec: 2.2,
    description: 'Sharp visor water-sheet slap + dense crashing bore surf + heavy braced low-end push.',
    triggerSource: 'Surge hits while mag-locked/sheltered',
    isFrequent: true,
    supportsElevenLabs: true,
  },
  {
    id: 'surge_impact_hit',
    name: 'Tidal Undertow Slam (Unbraced)',
    category: 'hazard',
    variations: 4,
    renderDurationSec: 2.5,
    description: 'Violent hydro-slap impact + tumbling water/suit crunch + massive sub-bass undertow slam.',
    triggerSource: 'Surge slams unbraced astronaut',
    isFrequent: true,
    supportsElevenLabs: true,
  },
  // THE BIG MOMENTS (loudest things in the game!)
  {
    id: 'launch_ignition',
    name: 'Ranger Aerospike Ignition (BIG MOMENT)',
    category: 'climax',
    variations: 4,
    renderDurationSec: 6.0,
    description: 'Pyro igniter crack + roaring supersonic aerospike burn + tectonic 36–90Hz launch shockwave + vast ocean echo.',
    triggerSource: 'Board Ranger & ignite engines',
    isBigMoment: true,
    supportsElevenLabs: true,
  },
  {
    id: 'wave_wipeout',
    name: '500m Mega-Wave Impact (BIG MOMENT)',
    category: 'climax',
    variations: 4,
    renderDurationSec: 5.5,
    description: 'Hull-crush & crest-break transient + overwhelming wall-of-water avalanche + abyssal 30–75Hz sub shockwave.',
    triggerSource: 'Mega-wave reaches the Ranger',
    isBigMoment: true,
    supportsElevenLabs: true,
  },
];

export const FAR_SOUND_CATALOG: FarSoundCatalogEntry[] = [
  {
    id: 'far_creak',
    name: 'Distant Wreckage Hull Creak',
    variations: 4,
    renderDurationSec: 2.4,
    description: 'Far-off twisted metal groaning under tidal pressure, panned across the water.',
  },
  {
    id: 'far_spark',
    name: 'Distant Bay Electrical Arc',
    variations: 4,
    renderDurationSec: 1.5,
    description: 'Faint distant short-circuit crackle drifting across the shallow sea.',
  },
  {
    id: 'far_lap',
    name: 'Distant Debris Water Slosh',
    variations: 4,
    renderDurationSec: 1.8,
    description: 'Small far-away wave crest slapping against submerged fuselage panels.',
  },
  {
    id: 'far_groan',
    name: 'Horizon Tidal Wall Groan',
    variations: 4,
    renderDurationSec: 3.2,
    description: 'Subtle deep oceanic pressure shift rolling in from the distant mountain-wave.',
  },
  {
    id: 'far_beacon',
    name: 'Distant Salvage Transponder',
    variations: 4,
    renderDurationSec: 1.6,
    description: 'Faint far-away distress transponder ping echoing softly off the water.',
  },
];

export interface SharedNoiseBuffers {
  white: AudioBuffer;
  pink: AudioBuffer;
  brown: AudioBuffer;
  crackle: AudioBuffer;
}

export function createSharedNoiseBuffers(ctx: BaseAudioContext): SharedNoiseBuffers {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * 3.0);
  const rng = createPrng(9001337);

  const white = ctx.createBuffer(1, len, sr);
  const pink = ctx.createBuffer(1, len, sr);
  const brown = ctx.createBuffer(1, len, sr);
  const crackle = ctx.createBuffer(1, len, sr);

  const wD = white.getChannelData(0);
  const pD = pink.getChannelData(0);
  const bD = brown.getChannelData(0);
  const cD = crackle.getChannelData(0);

  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  let brownAcc = 0;

  for (let i = 0; i < len; i++) {
    const w = rng() * 2 - 1;
    wD[i] = w;

    // Paul Kellet pink noise filter
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    const p = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
    pD[i] = Math.max(-1, Math.min(1, p));

    // Smooth brown noise with gentle leak
    brownAcc = brownAcc * 0.992 + w * 0.085;
    bD[i] = Math.max(-1, Math.min(1, brownAcc * 1.45));

    // Dense spark/grit crackle texture (always energetic on short slices!)
    const r = rng();
    cD[i] = r > 0.94 ? (rng() * 2 - 1) * 0.95 : r < 0.06 ? (rng() * 2 - 1) * 0.65 : w * 0.22;
  }

  return { white, pink, brown, crackle };
}

/**
 * Transparent soft ceiling curve: linear up to ~0.78 (-2.1 dBFS), then smooth knee
 * asymptotically approaching 0.94 (-0.54 dBFS) so hard digital clipping (>= 1.0) never occurs.
 */
export function createSoftCeilingCurve(): Float32Array<ArrayBuffer> {
  const n = 2048;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const knee = 0.76;
  const ceiling = 0.915;
  const span = ceiling - knee;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    const ax = Math.abs(x);
    let y: number;
    if (ax <= knee) {
      y = ax;
    } else {
      y = knee + span * Math.tanh((ax - knee) / span);
    }
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

export interface SynthBuses {
  click: GainNode;
  body: GainNode;
  low: GainNode;
  echoSend: GainNode;
  dryBus: GainNode;
  reverbReturn: GainNode;
  zoneGains: Record<AcousticZoneId, GainNode>;
  masterIn: GainNode;
  masterOut: GainNode;
  analyser?: AnalyserNode;
}

/**
 * Constructs the full 4-layer bus + 4-zone parallel convolution reverb + master limiter chain.
 * Works identically on real-time AudioContext and OfflineAudioContext!
 */
export function createSynthBusGraph(
  ctx: BaseAudioContext,
  initialZone: AcousticZoneId = 'open_ocean',
  withAnalyser = false
): SynthBuses {
  const dryBus = ctx.createGain();
  dryBus.gain.value = 1.0;

  const echoSend = ctx.createGain();
  echoSend.gain.value = 1.0;

  // High-pass reverb send at 115 Hz so sub-bass stays tight and punchy rather than muddy
  const echoHp = ctx.createBiquadFilter();
  echoHp.type = 'highpass';
  echoHp.frequency.value = 115;
  echoSend.connect(echoHp);

  const reverbReturn = ctx.createGain();
  reverbReturn.gain.value = 1.0;

  const zoneGains = {} as Record<AcousticZoneId, GainNode>;
  for (const zid of ACOUSTIC_ZONE_IDS) {
    const conv = ctx.createConvolver();
    conv.normalize = false;
    conv.buffer = buildAcousticImpulseResponse(ctx, zid);

    const g = ctx.createGain();
    g.gain.value = zid === initialZone ? ACOUSTIC_ZONES[zid].wetGain : 0;
    echoHp.connect(conv);
    conv.connect(g);
    g.connect(reverbReturn);
    zoneGains[zid] = g;
  }

  // Layer buses
  const click = ctx.createGain();
  const body = ctx.createGain();
  const low = ctx.createGain();

  // Click goes crisp to dry + small send to echo (keeps transient up-close!)
  const clickEchoTap = ctx.createGain();
  clickEchoTap.gain.value = 0.24;
  click.connect(dryBus);
  click.connect(clickEchoTap).connect(echoSend);

  // Body goes full to dry + full to echo
  const bodyEchoTap = ctx.createGain();
  bodyEchoTap.gain.value = 0.92;
  body.connect(dryBus);
  body.connect(bodyEchoTap).connect(echoSend);

  // Low end stays weighty & tight in dry + controlled send to echo (HPF'd at 115 Hz)
  const lowEchoTap = ctx.createGain();
  lowEchoTap.gain.value = 0.35;
  low.connect(dryBus);
  low.connect(lowEchoTap).connect(echoSend);

  const masterIn = ctx.createGain();
  masterIn.gain.value = 1.0;

  dryBus.connect(masterIn);
  reverbReturn.connect(masterIn);

  // DC-blocking subsonic filter (prevents DC offset accumulation)
  const dcBlock = ctx.createBiquadFilter();
  dcBlock.type = 'highpass';
  dcBlock.frequency.value = 24;
  dcBlock.Q.value = 0.707;

  // Zero-latency transparent soft ceiling shaper (NO DynamicsCompressor lookahead latency -> <3ms onset!)
  // Linear up to -2.1 dBFS, smooth tanh knee guaranteeing 0 clipped samples (peak <= -0.45 dBFS).
  const shaper = ctx.createWaveShaper();
  shaper.curve = createSoftCeilingCurve();
  shaper.oversample = '2x';

  const masterOut = ctx.createGain();
  masterOut.gain.value = 1.0;

  masterIn.connect(dcBlock);
  dcBlock.connect(shaper);
  shaper.connect(masterOut);

  let analyser: AnalyserNode | undefined;
  if (withAnalyser && 'createAnalyser' in ctx) {
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.72;
    masterOut.connect(analyser);
    analyser.connect(ctx.destination);
  } else {
    masterOut.connect(ctx.destination);
  }

  return {
    click,
    body,
    low,
    echoSend,
    dryBus,
    reverbReturn,
    zoneGains,
    masterIn,
    masterOut,
    analyser,
  };
}

export interface TriggerOptions {
  variationIndex?: number;
  seed?: number;
  intensity?: number; // e.g., footstep speed normalized 0..1
  pan?: number; // -1..1
  layerMask?: LayerMask;
  externalSample?: AudioBuffer | null;
  externalMix?: number;
}

/** Helper to route a source through an optional StereoPanner into a destination bus. */
function connectPanned(
  ctx: BaseAudioContext,
  node: AudioNode,
  dest: AudioNode,
  pan: number
): void {
  if (Math.abs(pan) > 0.01 && typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    node.connect(p);
    p.connect(dest);
  } else {
    node.connect(dest);
  }
}

/** Schedules a filtered noise burst with immediate crisp attack (within 1-3ms!). */
function addNoiseBurst(
  ctx: BaseAudioContext,
  buffer: AudioBuffer,
  dest: AudioNode,
  t0: number,
  opts: {
    offset: number;
    duration: number;
    attack?: number;
    peak: number;
    filterType: BiquadFilterType;
    freqStart: number;
    freqEnd?: number;
    Q?: number;
    pan?: number;
  }
): void {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;

  const filt = ctx.createBiquadFilter();
  filt.type = opts.filterType;
  filt.frequency.setValueAtTime(Math.max(25, opts.freqStart), t0);
  if (opts.freqEnd && opts.freqEnd !== opts.freqStart) {
    filt.frequency.exponentialRampToValueAtTime(Math.max(25, opts.freqEnd), t0 + opts.duration);
  }
  if (opts.Q !== undefined) filt.Q.value = opts.Q;

  const g = ctx.createGain();
  const atk = opts.attack ?? 0.0015;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(opts.peak, t0 + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.duration);

  src.connect(filt).connect(g);
  connectPanned(ctx, g, dest, opts.pan ?? 0);

  const safeOffset = Math.abs(opts.offset) % Math.max(0.1, buffer.duration - 0.05);
  src.start(t0, safeOffset);
  src.stop(t0 + opts.duration + 0.02);
}

/** Schedules a pitch-enveloped oscillator with immediate attack. */
function addTone(
  ctx: BaseAudioContext,
  dest: AudioNode,
  t0: number,
  opts: {
    type: OscillatorType;
    freqStart: number;
    freqEnd?: number;
    freqRampSec?: number;
    attack?: number;
    peak: number;
    duration: number;
    filterFreq?: number;
    filterType?: BiquadFilterType;
    pan?: number;
  }
): void {
  const osc = ctx.createOscillator();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(Math.max(20, opts.freqStart), t0);
  if (opts.freqEnd && opts.freqEnd !== opts.freqStart) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(20, opts.freqEnd),
      t0 + (opts.freqRampSec ?? opts.duration)
    );
  }

  const g = ctx.createGain();
  const atk = opts.attack ?? 0.0015;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(opts.peak, t0 + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.duration);

  let tail: AudioNode = osc;
  if (opts.filterFreq) {
    const f = ctx.createBiquadFilter();
    f.type = opts.filterType ?? 'lowpass';
    f.frequency.value = opts.filterFreq;
    tail.connect(f);
    tail = f;
  }
  tail.connect(g);
  connectPanned(ctx, g, dest, opts.pan ?? 0);

  osc.start(t0);
  osc.stop(t0 + opts.duration + 0.02);
}

/** Optional ElevenLabs external sample mixer into the body bus. */
function mixExternalSample(
  ctx: BaseAudioContext,
  sample: AudioBuffer,
  dest: AudioNode,
  t0: number,
  gainValue: number,
  rate: number,
  pan: number
): void {
  const src = ctx.createBufferSource();
  src.buffer = sample;
  src.playbackRate.value = rate;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(gainValue, t0 + 0.003);
  src.connect(g);
  connectPanned(ctx, g, dest, pan);
  src.start(t0);
}

/**
 * Triggers ANY game sound (19 gameplay SFX + 5 far-away ambient one-shots) with
 * explicit 4-layer architecture (click, body, low, echo) and rich authored variations.
 */
export function triggerLayeredSound(
  ctx: BaseAudioContext,
  buses: SynthBuses,
  noise: SharedNoiseBuffers,
  id: AllSoundId,
  startTime: number,
  options: TriggerOptions = {}
): void {
  const mask = options.layerMask ?? ALL_LAYERS_ON;
  const vIdx = Math.max(0, options.variationIndex ?? 0);
  const rng = createPrng(
    options.seed ?? ((vIdx + 1) * 7919 + Math.floor(startTime * 10000) + id.length * 997)
  );
  const jitter = (amount: number) => 1 + (rng() * 2 - 1) * amount;
  const pan = options.pan ?? (rng() * 2 - 1) * 0.08;
  const intensity = options.intensity ?? 0.65;

  // Apply layer mask dynamically if isolating layers (offline audit or soundboard solo)
  const clickBus = mask.click ? buses.click : null;
  const bodyBus = mask.body ? buses.body : null;
  const lowBus = mask.low ? buses.low : null;

  // Optional external ElevenLabs sample mixed into body layer
  if (bodyBus && options.externalSample) {
    mixExternalSample(
      ctx,
      options.externalSample,
      bodyBus,
      startTime,
      options.externalMix ?? 0.42,
      jitter(0.03),
      pan
    );
  }

  switch (id) {
    // -------------------------------------------------------------------------
    // 1. EVA BOOT WADING FOOTSTEP (6 authored variations: seabed grit + slosh)
    // -------------------------------------------------------------------------
    case 'footstep': {
      const profiles = [
        { clickHz: 3400, sloshA: 520, sloshB: 960, lowHz: 94, gritDelay: 0.012, panBias: -0.14 },
        { clickHz: 4200, sloshA: 640, sloshB: 1180, lowHz: 84, gritDelay: 0.018, panBias: 0.14 },
        { clickHz: 2950, sloshA: 460, sloshB: 820, lowHz: 102, gritDelay: 0.009, panBias: -0.11 },
        { clickHz: 4850, sloshA: 720, sloshB: 1320, lowHz: 78, gritDelay: 0.022, panBias: 0.12 },
        { clickHz: 3750, sloshA: 580, sloshB: 1050, lowHz: 88, gritDelay: 0.015, panBias: -0.16 },
        { clickHz: 4500, sloshA: 690, sloshB: 1240, lowHz: 96, gritDelay: 0.011, panBias: 0.16 },
      ];
      const p = profiles[vIdx % profiles.length];
      const ampScale = 0.68 + Math.min(1, intensity) * 0.42;
      const stepPan = Math.max(-0.4, Math.min(0.4, p.panBias + pan * 0.5));

      // CLICK: crisp boot-sole water surface break + mineral grit tick right at t0
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.37 + rng() * 0.25,
          duration: 0.022,
          attack: 0.0008,
          peak: 0.52 * ampScale,
          filterType: 'bandpass',
          freqStart: p.clickHz * jitter(0.05),
          freqEnd: p.clickHz * 0.62,
          Q: 1.6,
          pan: stepPan,
        });
        addNoiseBurst(ctx, noise.crackle, clickBus, startTime + p.gritDelay, {
          offset: vIdx * 0.51 + rng() * 0.2,
          duration: 0.035,
          attack: 0.001,
          peak: 0.34 * ampScale,
          filterType: 'highpass',
          freqStart: 2800 * jitter(0.07),
          pan: stepPan,
        });
      }

      // BODY: knee-deep shallow ocean slosh & splashing water crown
      if (bodyBus) {
        addNoiseBurst(ctx, noise.pink, bodyBus, startTime + 0.002, {
          offset: vIdx * 0.43 + rng() * 0.3,
          duration: 0.24 * jitter(0.08),
          attack: 0.004,
          peak: 0.64 * ampScale,
          filterType: 'bandpass',
          freqStart: p.sloshA * jitter(0.06),
          freqEnd: p.sloshB * jitter(0.06),
          Q: 1.15,
          pan: stepPan,
        });
        // Secondary droplet splash scatter
        addNoiseBurst(ctx, noise.white, bodyBus, startTime + 0.032, {
          offset: vIdx * 0.67 + rng() * 0.2,
          duration: 0.16,
          attack: 0.006,
          peak: 0.26 * ampScale,
          filterType: 'bandpass',
          freqStart: 1950 * jitter(0.08),
          freqEnd: 920,
          Q: 1.4,
          pan: stepPan * 0.7,
        });
      }

      // LOW: submerged EVA boot heel planting into rocky mineral seabed
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: p.lowHz * jitter(0.04),
          freqEnd: 40,
          freqRampSec: 0.085,
          attack: 0.0015,
          peak: 0.24 * ampScale,
          duration: 0.13,
          pan: stepPan * 0.3,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 2. TIME-DILATION CHRONO TICK (4 authored variations, iconic 1.25s pulse)
    // -------------------------------------------------------------------------
    case 'tick': {
      const profiles = [
        { clickHz: 5200, bodyHz: 1380, overtone: 2.12, lowHz: 145 },
        { clickHz: 4650, bodyHz: 1290, overtone: 1.98, lowHz: 134 },
        { clickHz: 5600, bodyHz: 1460, overtone: 2.24, lowHz: 152 },
        { clickHz: 4950, bodyHz: 1335, overtone: 2.05, lowHz: 140 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: ultra-crisp escapement impulse snap
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.31,
          duration: 0.014,
          attack: 0.0005,
          peak: 0.48,
          filterType: 'bandpass',
          freqStart: p.clickHz * jitter(0.03),
          Q: 1.8,
          pan: pan * 0.2,
        });
      }

      // BODY: hollow wood-and-titanium chrono woodblock resonance
      if (bodyBus) {
        addTone(ctx, bodyBus, startTime, {
          type: 'triangle',
          freqStart: p.bodyHz * jitter(0.015),
          freqEnd: 310,
          freqRampSec: 0.032,
          attack: 0.0008,
          peak: 0.19,
          duration: 0.058,
          pan: pan * 0.2,
        });
        addTone(ctx, bodyBus, startTime, {
          type: 'sine',
          freqStart: p.bodyHz * p.overtone,
          freqEnd: p.bodyHz * 0.72,
          freqRampSec: 0.025,
          attack: 0.0008,
          peak: 0.075,
          duration: 0.038,
        });
      }

      // LOW: subtle deep gravity-well heartbeat pulse underneath the tick
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: 52,
          freqRampSec: 0.065,
          attack: 0.002,
          peak: 0.14,
          duration: 0.095,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 3. SALVAGE MODULE PICKUP (4 variations)
    // -------------------------------------------------------------------------
    case 'pickup': {
      const profiles = [
        { clickHz: 3900, f1: 310, f2: 560, chime: 880, lowHz: 118 },
        { clickHz: 4400, f1: 330, f2: 610, chime: 940, lowHz: 108 },
        { clickHz: 3500, f1: 290, f2: 520, chime: 820, lowHz: 126 },
        { clickHz: 4750, f1: 345, f2: 645, chime: 990, lowHz: 114 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: EVA glove grab latch + metallic handle clink
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.44,
          duration: 0.022,
          attack: 0.0008,
          peak: 0.56,
          filterType: 'bandpass',
          freqStart: p.clickHz,
          Q: 1.8,
          pan,
        });
        addTone(ctx, clickBus, startTime, {
          type: 'triangle',
          freqStart: p.clickHz * 0.55,
          freqEnd: p.clickHz * 0.32,
          attack: 0.0006,
          peak: 0.18,
          duration: 0.024,
        });
      }

      // BODY: wet suction water-pull + positive suit telemetry lock chirp
      if (bodyBus) {
        addNoiseBurst(ctx, noise.pink, bodyBus, startTime + 0.005, {
          offset: vIdx * 0.52,
          duration: 0.20,
          attack: 0.008,
          peak: 0.18,
          filterType: 'bandpass',
          freqStart: 420,
          freqEnd: 1380,
          Q: 1.5,
          pan,
        });
        addTone(ctx, bodyBus, startTime + 0.015, {
          type: 'sine',
          freqStart: p.f1,
          freqEnd: p.f2,
          freqRampSec: 0.14,
          attack: 0.004,
          peak: 0.22,
          duration: 0.21,
          pan,
        });
        addTone(ctx, bodyBus, startTime + 0.075, {
          type: 'triangle',
          freqStart: p.chime,
          freqEnd: p.chime * 1.04,
          attack: 0.005,
          peak: 0.11,
          duration: 0.19,
        });
      }

      // LOW: heavy 1.3G module heft thump into chest carry harness
      if (lowBus) {
        addTone(ctx, lowBus, startTime + 0.002, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: 46,
          freqRampSec: 0.11,
          attack: 0.002,
          peak: 0.27,
          duration: 0.16,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 4. MAG-BOOT CLAMP LOCK (4 variations)
    // -------------------------------------------------------------------------
    case 'boot_lock': {
      const profiles = [
        { clickHz: 4200, bodyHz: 240, coilHz: 620, lowHz: 112 },
        { clickHz: 4750, bodyHz: 215, coilHz: 560, lowHz: 102 },
        { clickHz: 3650, bodyHz: 265, coilHz: 680, lowHz: 120 },
        { clickHz: 5100, bodyHz: 230, coilHz: 590, lowHz: 96 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: crisp hardened-steel solenoid bolt engagement
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.29,
          duration: 0.018,
          attack: 0.0007,
          peak: 0.34,
          filterType: 'bandpass',
          freqStart: p.clickHz,
          freqEnd: 1800,
          Q: 2.2,
          pan,
        });
        addTone(ctx, clickBus, startTime + 0.016, {
          type: 'square',
          freqStart: p.clickHz * 0.42,
          freqEnd: 780,
          attack: 0.0008,
          peak: 0.12,
          duration: 0.022,
          filterFreq: 3200,
        });
      }

      // BODY: electromagnetic actuator hum + metallic clamp resonance
      if (bodyBus) {
        addTone(ctx, bodyBus, startTime + 0.003, {
          type: 'sawtooth',
          freqStart: p.bodyHz,
          freqEnd: p.bodyHz * 0.45,
          freqRampSec: 0.12,
          attack: 0.002,
          peak: 0.20,
          duration: 0.17,
          filterFreq: 1100,
        });
        addTone(ctx, bodyBus, startTime + 0.018, {
          type: 'sine',
          freqStart: p.coilHz,
          freqEnd: p.coilHz * 0.68,
          attack: 0.004,
          peak: 0.14,
          duration: 0.14,
        });
      }

      // LOW: solid magnetic anchor thud into seabed rock
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: 38,
          freqRampSec: 0.12,
          attack: 0.0015,
          peak: 0.34,
          duration: 0.18,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 5. MAG-BOOT CLAMP RELEASE (4 variations)
    // -------------------------------------------------------------------------
    case 'boot_unlock': {
      const profiles = [
        { clickHz: 3800, bodyA: 155, bodyB: 310, hissHz: 2400, lowHz: 74 },
        { clickHz: 4350, bodyA: 170, bodyB: 350, hissHz: 2750, lowHz: 82 },
        { clickHz: 3350, bodyA: 145, bodyB: 285, hissHz: 2100, lowHz: 68 },
        { clickHz: 4650, bodyA: 185, bodyB: 380, hissHz: 3000, lowHz: 78 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: spring detent release click
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.36,
          duration: 0.018,
          attack: 0.0006,
          peak: 0.56,
          filterType: 'bandpass',
          freqStart: p.clickHz,
          Q: 1.7,
          pan,
        });
      }

      // BODY: upward pneumatic release hiss + coil power-down sweep
      if (bodyBus) {
        addTone(ctx, bodyBus, startTime + 0.002, {
          type: 'triangle',
          freqStart: p.bodyA,
          freqEnd: p.bodyB,
          freqRampSec: 0.095,
          attack: 0.002,
          peak: 0.19,
          duration: 0.13,
          filterFreq: 1600,
        });
        addNoiseBurst(ctx, noise.pink, bodyBus, startTime + 0.006, {
          offset: vIdx * 0.48,
          duration: 0.12,
          attack: 0.004,
          peak: 0.13,
          filterType: 'bandpass',
          freqStart: p.hissHz,
          freqEnd: 900,
          Q: 1.6,
        });
      }

      // LOW: quick mechanical recoil thump
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: 48,
          freqRampSec: 0.08,
          attack: 0.002,
          peak: 0.22,
          duration: 0.11,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 6. HYDRO-SONAR PING (4 variations)
    // -------------------------------------------------------------------------
    case 'sonar_ping': {
      const profiles = [
        { clickHz: 5600, f1: 1180, f2: 1760, f3: 880, lowHz: 96 },
        { clickHz: 6100, f1: 1245, f2: 1865, f3: 932, lowHz: 104 },
        { clickHz: 5100, f1: 1110, f2: 1665, f3: 830, lowHz: 88 },
        { clickHz: 5850, f1: 1215, f2: 1820, f3: 910, lowHz: 98 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: sharp piezo hydro-transducer excitation snap at t0
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.41,
          duration: 0.015,
          attack: 0.0007,
          peak: 0.30,
          filterType: 'bandpass',
          freqStart: p.clickHz,
          Q: 3.0,
        });
        addTone(ctx, clickBus, startTime, {
          type: 'sine',
          freqStart: p.f2 * 1.6,
          freqEnd: p.f1,
          freqRampSec: 0.018,
          attack: 0.0006,
          peak: 0.16,
          duration: 0.025,
        });
      }

      // BODY: luminous underwater crystalline ping + harmonic return sweep
      if (bodyBus) {
        addTone(ctx, bodyBus, startTime + 0.001, {
          type: 'sine',
          freqStart: p.f1,
          freqEnd: p.f1 * 0.91,
          freqRampSec: 0.72,
          attack: 0.002,
          peak: 0.25,
          duration: 0.85,
        });
        addTone(ctx, bodyBus, startTime + 0.028, {
          type: 'sine',
          freqStart: p.f2,
          freqEnd: p.f2 * 0.93,
          freqRampSec: 0.58,
          attack: 0.005,
          peak: 0.11,
          duration: 0.65,
          pan: -0.22,
        });
        // Distant sonar return ping
        addTone(ctx, bodyBus, startTime + 0.32, {
          type: 'sine',
          freqStart: p.f3,
          freqEnd: p.f3 * 0.89,
          freqRampSec: 0.65,
          attack: 0.012,
          peak: 0.10,
          duration: 0.78,
          pan: 0.26,
        });
      }

      // LOW: sub-aquatic pressure wave ring pulsing through shallow water
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: 42,
          freqRampSec: 0.35,
          attack: 0.003,
          peak: 0.30,
          duration: 0.48,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 7. PERFECT PLASMA ARC LOCK (4 variations)
    // -------------------------------------------------------------------------
    case 'weld_perfect': {
      const profiles = [
        { clickHz: 6200, triad: [680, 1020, 1360], lowHz: 128 },
        { clickHz: 6800, triad: [720, 1080, 1440], lowHz: 136 },
        { clickHz: 5600, triad: [640, 960, 1280], lowHz: 118 },
        { clickHz: 6500, triad: [700, 1050, 1500], lowHz: 124 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: sizzling high-voltage arc discharge snap
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.55,
          duration: 0.026,
          attack: 0.0006,
          peak: 0.46,
          filterType: 'highpass',
          freqStart: 3200,
          pan,
        });
      }

      // BODY: crystalline harmonic lock-in triad + crisp plasma ring
      if (bodyBus) {
        p.triad.forEach((freq, idx) => {
          addTone(ctx, bodyBus, startTime + idx * 0.048, {
            type: idx === 0 ? 'triangle' : 'sine',
            freqStart: freq,
            freqEnd: freq * 1.01,
            attack: 0.0015,
            peak: idx === 0 ? 0.21 : 0.16,
            duration: 0.28 + idx * 0.06,
            pan: (idx - 1) * 0.16,
          });
        });
      }

      // LOW: electromagnetic arc-strike punch
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: 48,
          freqRampSec: 0.12,
          attack: 0.0015,
          peak: 0.30,
          duration: 0.18,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 8. PLASMA ARC SPUTTER / FAULT (4 variations)
    // -------------------------------------------------------------------------
    case 'weld_sputter': {
      const profiles = [
        { clickHz: 4100, buzzA: 185, buzzB: 66, lowHz: 92 },
        { clickHz: 3500, buzzA: 162, buzzB: 58, lowHz: 84 },
        { clickHz: 4700, buzzA: 205, buzzB: 72, lowHz: 102 },
        { clickHz: 3850, buzzA: 175, buzzB: 62, lowHz: 88 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: brittle short-circuit pop
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.47,
          duration: 0.028,
          attack: 0.0006,
          peak: 0.54,
          filterType: 'bandpass',
          freqStart: p.clickHz,
          Q: 1.6,
          pan,
        });
      }

      // BODY: jagged sawtooth stall sputter + choking hiss
      if (bodyBus) {
        addTone(ctx, bodyBus, startTime + 0.002, {
          type: 'sawtooth',
          freqStart: p.buzzA,
          freqEnd: p.buzzB,
          freqRampSec: 0.18,
          attack: 0.002,
          peak: 0.19,
          duration: 0.22,
          filterFreq: 950,
          pan,
        });
        addNoiseBurst(ctx, noise.crackle, bodyBus, startTime + 0.045, {
          offset: vIdx * 0.62,
          duration: 0.14,
          attack: 0.003,
          peak: 0.14,
          filterType: 'bandpass',
          freqStart: 1600,
          freqEnd: 520,
          Q: 1.4,
        });
      }

      // LOW: dull transformer droop thump
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'triangle',
          freqStart: p.lowHz,
          freqEnd: 38,
          freqRampSec: 0.16,
          attack: 0.002,
          peak: 0.24,
          duration: 0.21,
          filterFreq: 180,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 9. RCS HYDRO-DASH THRUSTER BURST (4 variations)
    // -------------------------------------------------------------------------
    case 'dash_burst': {
      const profiles = [
        { clickHz: 4600, jetA: 1550, jetB: 420, lowHz: 118 },
        { clickHz: 5200, jetA: 1750, jetB: 490, lowHz: 108 },
        { clickHz: 4100, jetA: 1380, jetB: 380, lowHz: 126 },
        { clickHz: 4900, jetA: 1650, jetB: 450, lowHz: 114 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: pressurized nitrogen solenoid valve crack open
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.33,
          duration: 0.022,
          attack: 0.0008,
          peak: 0.35,
          filterType: 'highpass',
          freqStart: p.clickHz * 0.65,
        });
      }

      // BODY: pressurized cold-gas jet stream + water spray roar
      if (bodyBus) {
        addNoiseBurst(ctx, noise.white, bodyBus, startTime + 0.002, {
          offset: vIdx * 0.59,
          duration: 0.52,
          attack: 0.005,
          peak: 0.30,
          filterType: 'bandpass',
          freqStart: p.jetA,
          freqEnd: p.jetB,
          Q: 0.85,
        });
        addNoiseBurst(ctx, noise.pink, bodyBus, startTime + 0.015, {
          offset: vIdx * 0.71,
          duration: 0.45,
          attack: 0.01,
          peak: 0.22,
          filterType: 'bandpass',
          freqStart: 780,
          freqEnd: 280,
          Q: 1.0,
        });
      }

      // LOW: chesty backpack thruster kick + wake surge
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: 38,
          freqRampSec: 0.28,
          attack: 0.002,
          peak: 0.36,
          duration: 0.38,
        });
        addNoiseBurst(ctx, noise.brown, lowBus, startTime + 0.004, {
          offset: vIdx * 0.4,
          duration: 0.42,
          attack: 0.008,
          peak: 0.26,
          filterType: 'lowpass',
          freqStart: 190,
          freqEnd: 75,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 10. MODULE HEAVE / THROW (4 variations)
    // -------------------------------------------------------------------------
    case 'module_throw': {
      const profiles = [
        { clickHz: 3200, whooshA: 920, whooshB: 320, lowHz: 136, lowEnd: 48, lowDelay: 0.0, clankHz: 620 },
        { clickHz: 4100, whooshA: 1240, whooshB: 410, lowHz: 94, lowEnd: 36, lowDelay: 0.008, clankHz: 840 },
        { clickHz: 2650, whooshA: 740, whooshB: 255, lowHz: 158, lowEnd: 56, lowDelay: 0.004, clankHz: 510 },
        { clickHz: 3650, whooshA: 1080, whooshB: 360, lowHz: 82, lowEnd: 33, lowDelay: 0.012, clankHz: 730 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: glove clamp unhook clank
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.41,
          duration: 0.022,
          attack: 0.0007,
          peak: 0.54,
          filterType: 'bandpass',
          freqStart: p.clickHz,
          Q: 1.6,
          pan,
        });
      }

      // BODY: heavy metallic mass cutting through humid air + handle latch ring
      if (bodyBus) {
        addNoiseBurst(ctx, noise.pink, bodyBus, startTime + 0.004, {
          offset: vIdx * 0.63,
          duration: 0.28,
          attack: 0.010,
          peak: 0.34,
          filterType: 'bandpass',
          freqStart: p.whooshA,
          freqEnd: p.whooshB,
          Q: 1.1,
          pan,
        });
        addTone(ctx, bodyBus, startTime + 0.002, {
          type: 'triangle',
          freqStart: p.clankHz,
          freqEnd: p.clankHz * 0.72,
          freqRampSec: 0.075,
          attack: 0.001,
          peak: 0.14,
          duration: 0.095,
          pan,
        });
      }

      // LOW: EVA suit shoulder heave thump
      if (lowBus) {
        addTone(ctx, lowBus, startTime + p.lowDelay, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: p.lowEnd,
          freqRampSec: 0.14,
          attack: 0.002,
          peak: 0.26,
          duration: 0.18,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 11. MODULE WATER SPLASHDOWN (4 variations)
    // -------------------------------------------------------------------------
    case 'module_land': {
      const profiles = [
        { clickHz: 3800, clangHz: 540, splashHz: 1280, lowHz: 118 },
        { clickHz: 4300, clangHz: 485, splashHz: 1450, lowHz: 104 },
        { clickHz: 3400, clangHz: 615, splashHz: 1120, lowHz: 128 },
        { clickHz: 4050, clangHz: 515, splashHz: 1360, lowHz: 110 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: sharp water-surface slap + metallic housing impact
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.39,
          duration: 0.028,
          attack: 0.0008,
          peak: 0.38,
          filterType: 'bandpass',
          freqStart: p.clickHz,
          freqEnd: 1400,
          Q: 1.5,
          pan,
        });
      }

      // BODY: metallic module ring + towering shallow splash plume
      if (bodyBus) {
        addTone(ctx, bodyBus, startTime + 0.002, {
          type: 'triangle',
          freqStart: p.clangHz,
          freqEnd: p.clangHz * 0.84,
          attack: 0.001,
          peak: 0.18,
          duration: 0.24,
          pan,
        });
        addNoiseBurst(ctx, noise.pink, bodyBus, startTime + 0.004, {
          offset: vIdx * 0.53,
          duration: 0.56,
          attack: 0.006,
          peak: 0.34,
          filterType: 'bandpass',
          freqStart: p.splashHz,
          freqEnd: 340,
          Q: 0.9,
          pan,
        });
        // Secondary splash droplets raining back onto water
        addNoiseBurst(ctx, noise.crackle, bodyBus, startTime + 0.11, {
          offset: vIdx * 0.77,
          duration: 0.42,
          attack: 0.02,
          peak: 0.15,
          filterType: 'highpass',
          freqStart: 1850,
          pan: -pan * 0.5,
        });
      }

      // LOW: heavy seabed rock impact + water cavity collapse
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: 34,
          freqRampSec: 0.22,
          attack: 0.0015,
          peak: 0.42,
          duration: 0.30,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 12. IGNITER SEAWATER QUENCH (4 variations)
    // -------------------------------------------------------------------------
    case 'quench': {
      const profiles = [
        { clickHz: 5800, steamA: 3400, steamB: 920, lowHz: 96 },
        { clickHz: 6400, steamA: 3900, steamB: 1080, lowHz: 88 },
        { clickHz: 5200, steamA: 2950, steamB: 820, lowHz: 104 },
        { clickHz: 6100, steamA: 3650, steamB: 980, lowHz: 92 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: immediate Leidenfrost flash-boil crackle
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.41,
          duration: 0.042,
          attack: 0.0007,
          peak: 0.48,
          filterType: 'highpass',
          freqStart: p.clickHz * 0.65,
          pan,
        });
      }

      // BODY: violent boiling steam plume hiss
      if (bodyBus) {
        addNoiseBurst(ctx, noise.white, bodyBus, startTime + 0.003, {
          offset: vIdx * 0.64,
          duration: 0.85,
          attack: 0.008,
          peak: 0.30,
          filterType: 'bandpass',
          freqStart: p.steamA,
          freqEnd: p.steamB,
          Q: 0.85,
          pan,
        });
        addNoiseBurst(ctx, noise.crackle, bodyBus, startTime + 0.04, {
          offset: vIdx * 0.88,
          duration: 0.65,
          attack: 0.015,
          peak: 0.17,
          filterType: 'bandpass',
          freqStart: 2400,
          freqEnd: 1100,
          Q: 1.4,
        });
      }

      // LOW: underwater vapor bubble collapse cavitation rumble
      if (lowBus) {
        addNoiseBurst(ctx, noise.brown, lowBus, startTime, {
          offset: vIdx * 0.33,
          duration: 0.55,
          attack: 0.006,
          peak: 0.32,
          filterType: 'lowpass',
          freqStart: 210,
          freqEnd: 72,
        });
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: 40,
          freqRampSec: 0.24,
          attack: 0.002,
          peak: 0.24,
          duration: 0.32,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 13. HULL CLAMP SHEARED FREE (4 variations)
    // -------------------------------------------------------------------------
    case 'clamp_cut_complete': {
      const profiles = [
        { clickHz: 5200, twangA: 460, twangB: 790, lowHz: 122 },
        { clickHz: 5800, twangA: 510, twangB: 860, lowHz: 112 },
        { clickHz: 4700, twangA: 420, twangB: 720, lowHz: 132 },
        { clickHz: 5500, twangA: 485, twangB: 825, lowHz: 118 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: sharp sheared titanium bolt snap
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.37,
          duration: 0.022,
          attack: 0.0007,
          peak: 0.39,
          filterType: 'bandpass',
          freqStart: p.clickHz,
          Q: 2.2,
          pan,
        });
      }

      // BODY: metal spring tension release twang + hot spark scatter
      if (bodyBus) {
        addTone(ctx, bodyBus, startTime + 0.002, {
          type: 'sawtooth',
          freqStart: p.twangA,
          freqEnd: p.twangB,
          freqRampSec: 0.14,
          attack: 0.001,
          peak: 0.20,
          duration: 0.32,
          filterFreq: 2100,
          pan: -0.15,
        });
        addTone(ctx, bodyBus, startTime + 0.006, {
          type: 'triangle',
          freqStart: p.twangB * 1.48,
          freqEnd: p.twangB * 1.32,
          attack: 0.002,
          peak: 0.14,
          duration: 0.42,
          pan: 0.18,
        });
        addNoiseBurst(ctx, noise.crackle, bodyBus, startTime + 0.012, {
          offset: vIdx * 0.51,
          duration: 0.24,
          attack: 0.004,
          peak: 0.16,
          filterType: 'highpass',
          freqStart: 2400,
        });
      }

      // LOW: structural frame tension drop thud
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: 38,
          freqRampSec: 0.18,
          attack: 0.0015,
          peak: 0.36,
          duration: 0.26,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 14. RANGER BAY SEALED ONLINE (4 variations)
    // -------------------------------------------------------------------------
    case 'install_complete': {
      const profiles = [
        { clickHz: 4600, notes: [523.25, 659.25, 783.99], lowHz: 110 },
        { clickHz: 5100, notes: [523.25, 659.25, 987.77], lowHz: 104 },
        { clickHz: 4200, notes: [493.88, 659.25, 783.99], lowHz: 116 },
        { clickHz: 4850, notes: [523.25, 783.99, 1046.5], lowHz: 108 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: pneumatic bulkhead hatch slam-lock
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.43,
          duration: 0.022,
          attack: 0.0008,
          peak: 0.34,
          filterType: 'bandpass',
          freqStart: p.clickHz,
          Q: 2.1,
        });
      }

      // BODY: pressurized bay seal + glowing NASA/Interstellar rising triad chime
      if (bodyBus) {
        addNoiseBurst(ctx, noise.pink, bodyBus, startTime + 0.005, {
          offset: vIdx * 0.56,
          duration: 0.18,
          attack: 0.005,
          peak: 0.16,
          filterType: 'bandpass',
          freqStart: 1450,
          freqEnd: 560,
          Q: 1.5,
        });
        p.notes.forEach((freq, idx) => {
          const d = 0.025 + idx * 0.088;
          addTone(ctx, bodyBus, startTime + d, {
            type: 'sine',
            freqStart: freq,
            attack: 0.004,
            peak: 0.21,
            duration: 0.52,
            pan: (idx - 1) * 0.18,
          });
          addTone(ctx, bodyBus, startTime + d, {
            type: 'triangle',
            freqStart: freq * 2,
            attack: 0.005,
            peak: 0.06,
            duration: 0.36,
          });
        });
      }

      // LOW: deep Ranger fuselage resonance confirming subsystem power-up
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: 52,
          freqRampSec: 0.24,
          attack: 0.002,
          peak: 0.35,
          duration: 0.42,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 15. PRECURSOR BORE WARNING (4 variations)
    // -------------------------------------------------------------------------
    case 'surge_warn': {
      const profiles = [
        { clickHz: 4900, hornHz: 146.83, chirpHz: 1320, lowHz: 68 },
        { clickHz: 5300, hornHz: 138.59, chirpHz: 1410, lowHz: 64 },
        { clickHz: 4500, hornHz: 155.56, chirpHz: 1240, lowHz: 72 },
        { clickHz: 5100, hornHz: 130.81, chirpHz: 1360, lowHz: 62 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: urgent CASE helmet comm alert transient
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.34,
          duration: 0.016,
          attack: 0.0008,
          peak: 0.30,
          filterType: 'bandpass',
          freqStart: p.clickHz,
          Q: 2.8,
        });
        addTone(ctx, clickBus, startTime, {
          type: 'sine',
          freqStart: p.chirpHz,
          freqEnd: p.chirpHz * 0.85,
          attack: 0.001,
          peak: 0.17,
          duration: 0.085,
        });
      }

      // BODY: ominous Interstellar-style brassy hazard swell + secondary telemetry beep
      if (bodyBus) {
        addTone(ctx, bodyBus, startTime + 0.004, {
          type: 'sawtooth',
          freqStart: p.hornHz,
          freqEnd: p.hornHz * 0.94,
          freqRampSec: 1.15,
          attack: 0.025,
          peak: 0.22,
          duration: 1.25,
          filterFreq: 640,
        });
        addTone(ctx, bodyBus, startTime + 0.15, {
          type: 'sine',
          freqStart: p.chirpHz * 0.75,
          attack: 0.002,
          peak: 0.14,
          duration: 0.10,
        });
      }

      // LOW: approaching bore wave sub-rumble beneath boots
      if (lowBus) {
        addNoiseBurst(ctx, noise.brown, lowBus, startTime + 0.005, {
          offset: vIdx * 0.45,
          duration: 1.35,
          attack: 0.04,
          peak: 0.34,
          filterType: 'lowpass',
          freqStart: 120,
          freqEnd: 210,
        });
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: 42,
          freqRampSec: 0.9,
          attack: 0.006,
          peak: 0.30,
          duration: 1.1,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 16. TIDAL SURGE DEFLECTED — BRACED / SHELTERED (4 variations)
    // -------------------------------------------------------------------------
    case 'surge_impact_braced': {
      const profiles = [
        { clickHz: 3900, surfA: 980, surfB: 220, lowHz: 96 },
        { clickHz: 4450, surfA: 1120, surfB: 260, lowHz: 88 },
        { clickHz: 3500, surfA: 880, surfB: 195, lowHz: 104 },
        { clickHz: 4150, surfA: 1040, surfB: 240, lowHz: 92 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: crisp sheet of seawater slapping helmet visor & mag-locked suit
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.41,
          duration: 0.032,
          attack: 0.0009,
          peak: 0.36,
          filterType: 'bandpass',
          freqStart: p.clickHz,
          freqEnd: 1300,
          Q: 1.4,
        });
      }

      // BODY: dense crashing whitewater bore rushing past the braced suit
      if (bodyBus) {
        addNoiseBurst(ctx, noise.pink, bodyBus, startTime + 0.002, {
          offset: vIdx * 0.58,
          duration: 1.05,
          attack: 0.006,
          peak: 0.32,
          filterType: 'bandpass',
          freqStart: p.surfA,
          freqEnd: p.surfB,
          Q: 0.8,
        });
        addNoiseBurst(ctx, noise.white, bodyBus, startTime + 0.02, {
          offset: vIdx * 0.72,
          duration: 0.65,
          attack: 0.012,
          peak: 0.14,
          filterType: 'bandpass',
          freqStart: 2200,
          freqEnd: 740,
          Q: 1.1,
        });
      }

      // LOW: firm braced bass shudder against locked boots
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: 36,
          freqRampSec: 0.36,
          attack: 0.002,
          peak: 0.34,
          duration: 0.55,
        });
        addNoiseBurst(ctx, noise.brown, lowBus, startTime + 0.004, {
          offset: vIdx * 0.25,
          duration: 0.95,
          attack: 0.01,
          peak: 0.28,
          filterType: 'lowpass',
          freqStart: 185,
          freqEnd: 62,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 17. TIDAL UNDERTOW SLAM — UNBRACED HIT (4 variations)
    // -------------------------------------------------------------------------
    case 'surge_impact_hit': {
      const profiles = [
        { clickHz: 4200, roarA: 1280, roarB: 190, lowHz: 110 },
        { clickHz: 4700, roarA: 1420, roarB: 225, lowHz: 98 },
        { clickHz: 3700, roarA: 1150, roarB: 175, lowHz: 118 },
        { clickHz: 4400, roarA: 1340, roarB: 205, lowHz: 104 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: violent helmet & chest plate water-wall impact slap
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.36,
          duration: 0.038,
          attack: 0.0008,
          peak: 0.38,
          filterType: 'bandpass',
          freqStart: p.clickHz,
          freqEnd: 1100,
          Q: 1.2,
        });
      }

      // BODY: chaotic roaring undertow surge & tumbling spray
      if (bodyBus) {
        addNoiseBurst(ctx, noise.pink, bodyBus, startTime + 0.002, {
          offset: vIdx * 0.61,
          duration: 1.35,
          attack: 0.005,
          peak: 0.36,
          filterType: 'lowpass',
          freqStart: p.roarA,
          freqEnd: p.roarB,
        });
        addNoiseBurst(ctx, noise.white, bodyBus, startTime + 0.015, {
          offset: vIdx * 0.82,
          duration: 0.85,
          attack: 0.008,
          peak: 0.17,
          filterType: 'bandpass',
          freqStart: 2500,
          freqEnd: 620,
          Q: 0.9,
        });
      }

      // LOW: massive chest-slamming sub-bass undertow shock
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: p.lowHz,
          freqEnd: 30,
          freqRampSec: 0.42,
          attack: 0.0015,
          peak: 0.38,
          duration: 0.72,
        });
        addNoiseBurst(ctx, noise.brown, lowBus, startTime + 0.003, {
          offset: vIdx * 0.29,
          duration: 1.25,
          attack: 0.008,
          peak: 0.32,
          filterType: 'lowpass',
          freqStart: 220,
          freqEnd: 58,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 18. BIG MOMENT #1: RANGER AEROSPIKE LAUNCH IGNITION (LOUDEST TIER!)
    // -------------------------------------------------------------------------
    case 'launch_ignition': {
      const profiles = [
        { clickHz: 5200, burnMid: 1350, turbineHz: 215, subHz: 66 },
        { clickHz: 5600, burnMid: 1480, turbineHz: 230, subHz: 62 },
        { clickHz: 4800, burnMid: 1240, turbineHz: 205, subHz: 70 },
        { clickHz: 5400, burnMid: 1410, turbineHz: 222, subHz: 64 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: immediate frame-0 pyro-igniter detonation & airlock blast transient
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.31,
          duration: 0.06,
          attack: 0.0008,
          peak: 1.15,
          filterType: 'bandpass',
          freqStart: p.clickHz,
          freqEnd: 1200,
          Q: 0.9,
        });
        addNoiseBurst(ctx, noise.crackle, clickBus, startTime + 0.012, {
          offset: vIdx * 0.53,
          duration: 0.32,
          attack: 0.003,
          peak: 0.72,
          filterType: 'highpass',
          freqStart: 2600,
        });
      }

      // BODY: thunderous multi-band supersonic aerospike combustion roar + turbine climb
      if (bodyBus) {
        // Immediate ignition flash into sustained full-throttle roar
        const roarSrc = ctx.createBufferSource();
        roarSrc.buffer = noise.pink;
        roarSrc.loop = true;
        const roarFilt = ctx.createBiquadFilter();
        roarFilt.type = 'bandpass';
        roarFilt.frequency.setValueAtTime(340, startTime);
        roarFilt.frequency.exponentialRampToValueAtTime(p.burnMid, startTime + 1.4);
        roarFilt.frequency.exponentialRampToValueAtTime(680, startTime + 5.2);
        roarFilt.Q.value = 0.5;
        const roarGain = ctx.createGain();
        roarGain.gain.setValueAtTime(0.001, startTime);
        roarGain.gain.linearRampToValueAtTime(0.95, startTime + 0.012);
        roarGain.gain.linearRampToValueAtTime(1.45, startTime + 0.95);
        roarGain.gain.setValueAtTime(1.38, startTime + 2.4);
        roarGain.gain.exponentialRampToValueAtTime(0.001, startTime + 5.5);
        roarSrc.connect(roarFilt).connect(roarGain).connect(bodyBus);
        roarSrc.start(startTime, vIdx * 0.35);
        roarSrc.stop(startTime + 5.6);

        // Supersonic rocket crackle upper band (distinctive NASA Saturn/Ranger texture!)
        const crackSrc = ctx.createBufferSource();
        crackSrc.buffer = noise.crackle;
        crackSrc.loop = true;
        const crackFilt = ctx.createBiquadFilter();
        crackFilt.type = 'bandpass';
        crackFilt.frequency.setValueAtTime(2200, startTime);
        crackFilt.frequency.exponentialRampToValueAtTime(3600, startTime + 1.6);
        crackFilt.frequency.exponentialRampToValueAtTime(1100, startTime + 5.0);
        crackFilt.Q.value = 0.75;
        const crackGain = ctx.createGain();
        crackGain.gain.setValueAtTime(0.001, startTime);
        crackGain.gain.linearRampToValueAtTime(0.55, startTime + 0.08);
        crackGain.gain.linearRampToValueAtTime(0.85, startTime + 1.1);
        crackGain.gain.exponentialRampToValueAtTime(0.001, startTime + 5.1);
        crackSrc.connect(crackFilt).connect(crackGain).connect(bodyBus);
        crackSrc.start(startTime, vIdx * 0.49);
        crackSrc.stop(startTime + 5.2);

        // Rising aerospike turbine harmonic whine
        addTone(ctx, bodyBus, startTime + 0.01, {
          type: 'sawtooth',
          freqStart: p.turbineHz,
          freqEnd: p.turbineHz * 2.6,
          freqRampSec: 2.6,
          attack: 0.06,
          peak: 0.28,
          duration: 4.2,
          filterFreq: 1400,
        });
      }

      // LOW: monumental sub-harmonic thrust wave (35-90Hz) clearly loudest in game!
      if (lowBus) {
        // Immediate ignition shockwave thump
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: 120,
          freqEnd: 34,
          freqRampSec: 0.48,
          attack: 0.0015,
          peak: 0.78,
          duration: 1.1,
        });
        // Sustained boiling rocket sub-rumble
        const subNoise = ctx.createBufferSource();
        subNoise.buffer = noise.brown;
        subNoise.loop = true;
        const subFilt = ctx.createBiquadFilter();
        subFilt.type = 'lowpass';
        subFilt.frequency.setValueAtTime(175, startTime);
        subFilt.frequency.linearRampToValueAtTime(260, startTime + 1.2);
        subFilt.frequency.exponentialRampToValueAtTime(80, startTime + 5.4);
        const subGain = ctx.createGain();
        subGain.gain.setValueAtTime(0.001, startTime);
        subGain.gain.linearRampToValueAtTime(0.95, startTime + 0.03);
        subGain.gain.linearRampToValueAtTime(1.38, startTime + 1.0);
        subGain.gain.setValueAtTime(1.28, startTime + 2.5);
        subGain.gain.exponentialRampToValueAtTime(0.001, startTime + 5.5);
        subNoise.connect(subFilt).connect(subGain).connect(lowBus);
        subNoise.start(startTime, vIdx * 0.27);
        subNoise.stop(startTime + 5.6);

        // Deep C-minor tectonic organ/engine fundamental drone underneath lift-off
        const oscSub = ctx.createOscillator();
        oscSub.type = 'triangle';
        oscSub.frequency.setValueAtTime(p.subHz, startTime);
        oscSub.frequency.exponentialRampToValueAtTime(p.subHz * 1.45, startTime + 3.0);
        const oscSubG = ctx.createGain();
        oscSubG.gain.setValueAtTime(0.001, startTime);
        oscSubG.gain.linearRampToValueAtTime(0.46, startTime + 0.45);
        oscSubG.gain.exponentialRampToValueAtTime(0.001, startTime + 5.0);
        oscSub.connect(oscSubG).connect(lowBus);
        oscSub.start(startTime);
        oscSub.stop(startTime + 5.1);
      }
      break;
    }

    // -------------------------------------------------------------------------
    // 19. BIG MOMENT #2: 500M MEGA-WAVE CATASTROPHIC IMPACT (LOUDEST TIER!)
    // -------------------------------------------------------------------------
    case 'wave_wipeout': {
      const profiles = [
        { clickHz: 3900, crestHz: 1150, subHz: 54 },
        { clickHz: 4300, crestHz: 1280, subHz: 50 },
        { clickHz: 3550, crestHz: 1020, subHz: 58 },
        { clickHz: 4100, crestHz: 1200, subHz: 52 },
      ];
      const p = profiles[vIdx % profiles.length];

      // CLICK: catastrophic hull-crush & 500m breaking crest impact right at t0
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.43,
          duration: 0.07,
          attack: 0.0008,
          peak: 1.2,
          filterType: 'bandpass',
          freqStart: p.clickHz,
          freqEnd: 780,
          Q: 0.85,
        });
        addNoiseBurst(ctx, noise.crackle, clickBus, startTime + 0.015, {
          offset: vIdx * 0.67,
          duration: 0.35,
          attack: 0.003,
          peak: 0.78,
          filterType: 'bandpass',
          freqStart: 2400,
          freqEnd: 950,
          Q: 1.0,
        });
      }

      // BODY: overwhelming apocalyptic wall-of-water avalanche sweeping over everything
      if (bodyBus) {
        const avalSrc = ctx.createBufferSource();
        avalSrc.buffer = noise.pink;
        avalSrc.loop = true;
        const avalFilt = ctx.createBiquadFilter();
        avalFilt.type = 'lowpass';
        avalFilt.frequency.setValueAtTime(p.crestHz * 1.4, startTime);
        avalFilt.frequency.exponentialRampToValueAtTime(420, startTime + 2.2);
        avalFilt.frequency.exponentialRampToValueAtTime(140, startTime + 4.9);
        const avalGain = ctx.createGain();
        avalGain.gain.setValueAtTime(0.001, startTime);
        avalGain.gain.linearRampToValueAtTime(1.35, startTime + 0.015);
        avalGain.gain.linearRampToValueAtTime(1.48, startTime + 0.65);
        avalGain.gain.setValueAtTime(1.25, startTime + 1.85);
        avalGain.gain.exponentialRampToValueAtTime(0.001, startTime + 5.1);
        avalSrc.connect(avalFilt).connect(avalGain).connect(bodyBus);
        avalSrc.start(startTime, vIdx * 0.29);
        avalSrc.stop(startTime + 5.2);

        // Metal hull groaning / buckling under millions of tons of water
        addTone(ctx, bodyBus, startTime + 0.04, {
          type: 'sawtooth',
          freqStart: 165,
          freqEnd: 74,
          freqRampSec: 1.8,
          attack: 0.03,
          peak: 0.30,
          duration: 2.3,
          filterFreq: 520,
        });
      }

      // LOW: abyssal tectonic shockwave (28-75Hz) submerging the world
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: 105,
          freqEnd: 28,
          freqRampSec: 0.72,
          attack: 0.0015,
          peak: 0.85,
          duration: 1.65,
        });
        const abyssSrc = ctx.createBufferSource();
        abyssSrc.buffer = noise.brown;
        abyssSrc.loop = true;
        const abyssFilt = ctx.createBiquadFilter();
        abyssFilt.type = 'lowpass';
        abyssFilt.frequency.setValueAtTime(220, startTime);
        abyssFilt.frequency.exponentialRampToValueAtTime(55, startTime + 4.8);
        const abyssGain = ctx.createGain();
        abyssGain.gain.setValueAtTime(0.001, startTime);
        abyssGain.gain.linearRampToValueAtTime(1.45, startTime + 0.02);
        abyssGain.gain.setValueAtTime(1.32, startTime + 1.9);
        abyssGain.gain.exponentialRampToValueAtTime(0.001, startTime + 5.1);
        abyssSrc.connect(abyssFilt).connect(abyssGain).connect(lowBus);
        abyssSrc.start(startTime, vIdx * 0.44);
        abyssSrc.stop(startTime + 5.2);

        addTone(ctx, lowBus, startTime + 0.12, {
          type: 'triangle',
          freqStart: p.subHz,
          freqEnd: 29,
          freqRampSec: 3.2,
          attack: 0.06,
          peak: 0.48,
          duration: 4.0,
        });
      }
      break;
    }

    // -------------------------------------------------------------------------
    // FAR-AWAY AMBIENT MICRO-SOUNDS (Quiet living horizon world!)
    // -------------------------------------------------------------------------
    case 'far_creak': {
      const fStart = [245, 290, 215, 320][vIdx % 4] * jitter(0.04);
      const farPan = options.pan ?? (vIdx % 2 === 0 ? -0.68 : 0.68);
      if (clickBus) {
        addNoiseBurst(ctx, noise.crackle, clickBus, startTime, {
          offset: vIdx * 0.51,
          duration: 0.022,
          attack: 0.003,
          peak: 0.045,
          filterType: 'bandpass',
          freqStart: 2200,
          Q: 2.0,
          pan: farPan,
        });
      }
      if (bodyBus) {
        addTone(ctx, bodyBus, startTime + 0.01, {
          type: 'sawtooth',
          freqStart: fStart,
          freqEnd: fStart * 0.62,
          freqRampSec: 0.95,
          attack: 0.06,
          peak: 0.055,
          duration: 1.15,
          filterFreq: 760,
          pan: farPan,
        });
      }
      if (lowBus) {
        addTone(ctx, lowBus, startTime + 0.01, {
          type: 'sine',
          freqStart: 88,
          freqEnd: 56,
          freqRampSec: 0.8,
          attack: 0.04,
          peak: 0.05,
          duration: 0.95,
          pan: farPan * 0.5,
        });
      }
      break;
    }

    case 'far_spark': {
      const farPan = options.pan ?? (vIdx % 2 === 0 ? 0.55 : -0.55);
      const hz = [3600, 4200, 3100, 4600][vIdx % 4];
      if (clickBus) {
        addNoiseBurst(ctx, noise.crackle, clickBus, startTime, {
          offset: vIdx * 0.37,
          duration: 0.035,
          attack: 0.001,
          peak: 0.075,
          filterType: 'highpass',
          freqStart: 2600,
          pan: farPan,
        });
      }
      if (bodyBus) {
        addNoiseBurst(ctx, noise.crackle, bodyBus, startTime + 0.04, {
          offset: vIdx * 0.61,
          duration: 0.22,
          attack: 0.005,
          peak: 0.062,
          filterType: 'bandpass',
          freqStart: hz,
          freqEnd: 1200,
          Q: 1.8,
          pan: farPan,
        });
      }
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: 120,
          freqEnd: 65,
          attack: 0.003,
          peak: 0.04,
          duration: 0.14,
          pan: farPan * 0.4,
        });
      }
      break;
    }

    case 'far_lap': {
      const farPan = options.pan ?? (vIdx % 2 === 0 ? -0.74 : 0.74);
      const lapHz = [640, 780, 540, 860][vIdx % 4];
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.44,
          duration: 0.024,
          attack: 0.002,
          peak: 0.055,
          filterType: 'bandpass',
          freqStart: 2800,
          Q: 1.8,
          pan: farPan,
        });
      }
      if (bodyBus) {
        addNoiseBurst(ctx, noise.pink, bodyBus, startTime + 0.006, {
          offset: vIdx * 0.58,
          duration: 0.48,
          attack: 0.035,
          peak: 0.075,
          filterType: 'bandpass',
          freqStart: lapHz,
          freqEnd: lapHz * 0.42,
          Q: 1.3,
          pan: farPan,
        });
      }
      if (lowBus) {
        addTone(ctx, lowBus, startTime + 0.01, {
          type: 'sine',
          freqStart: 86,
          freqEnd: 46,
          attack: 0.015,
          peak: 0.06,
          duration: 0.28,
          pan: farPan * 0.4,
        });
      }
      break;
    }

    case 'far_groan': {
      const farPan = options.pan ?? (vIdx % 2 === 0 ? -0.45 : 0.45);
      const f = [65.41, 73.42, 61.74, 58.27][vIdx % 4];
      if (clickBus) {
        addNoiseBurst(ctx, noise.pink, clickBus, startTime, {
          offset: vIdx * 0.29,
          duration: 0.04,
          attack: 0.008,
          peak: 0.035,
          filterType: 'bandpass',
          freqStart: 1900,
          Q: 1.4,
          pan: farPan,
        });
      }
      if (bodyBus) {
        addTone(ctx, bodyBus, startTime + 0.02, {
          type: 'triangle',
          freqStart: f * 2,
          freqEnd: f * 1.78,
          freqRampSec: 1.8,
          attack: 0.25,
          peak: 0.055,
          duration: 2.1,
          filterFreq: 320,
          pan: farPan,
        });
      }
      if (lowBus) {
        addNoiseBurst(ctx, noise.brown, lowBus, startTime + 0.01, {
          offset: vIdx * 0.73,
          duration: 2.2,
          attack: 0.22,
          peak: 0.095,
          filterType: 'lowpass',
          freqStart: 115,
          freqEnd: 65,
          pan: farPan * 0.3,
        });
      }
      break;
    }

    case 'far_beacon': {
      const farPan = options.pan ?? (vIdx % 2 === 0 ? 0.78 : -0.78);
      const hz = [1480, 1660, 1320, 1760][vIdx % 4];
      if (clickBus) {
        addNoiseBurst(ctx, noise.white, clickBus, startTime, {
          offset: vIdx * 0.32,
          duration: 0.012,
          attack: 0.001,
          peak: 0.05,
          filterType: 'bandpass',
          freqStart: 4200,
          Q: 3.0,
          pan: farPan,
        });
      }
      if (bodyBus) {
        addTone(ctx, bodyBus, startTime + 0.002, {
          type: 'sine',
          freqStart: hz,
          freqEnd: hz * 0.99,
          attack: 0.004,
          peak: 0.06,
          duration: 0.32,
          pan: farPan,
        });
      }
      if (lowBus) {
        addTone(ctx, lowBus, startTime, {
          type: 'sine',
          freqStart: 110,
          freqEnd: 82,
          attack: 0.005,
          peak: 0.035,
          duration: 0.16,
          pan: farPan * 0.4,
        });
      }
      break;
    }
  }
}

export interface ContinuousAmbientGraph {
  windGain: GainNode;
  windFilter: BiquadFilterNode;
  whistleGain: GainNode;
  oceanGain: GainNode;
  oceanFilter: BiquadFilterNode;
  droneGain: GainNode;
  bedMasterGain: GainNode;
  stop: () => void;
}

/**
 * Creates the living, quiet environmental bed so silence NEVER sounds broken:
 * - Dual-band breathing glacial ocean wind (low-mid shelf air + subtle high visor whistle)
 * - Continuous shallow mineral surf & approaching mega-wave rumble
 * - Subtle Interstellar C-minor pipe-organ tension drone
 * Works on both AudioContext and OfflineAudioContext!
 */
export function createAmbientBedGraph(
  ctx: BaseAudioContext,
  buses: SynthBuses,
  noise: SharedNoiseBuffers,
  startTime = 0
): ContinuousAmbientGraph {
  const stops: Array<() => void> = [];

  const bedMasterGain = ctx.createGain();
  bedMasterGain.gain.value = 1.0;

  // Route ambient bed into both dry and subtle echo so the world feels cohesive
  bedMasterGain.connect(buses.dryBus);
  const bedEcho = ctx.createGain();
  bedEcho.gain.value = 0.25;
  bedMasterGain.connect(bedEcho).connect(buses.echoSend);

  // 1A. Quiet glacial wind bed (pink noise sculpted by slowly drifting bandpass + LFO)
  const windSrc = ctx.createBufferSource();
  windSrc.buffer = noise.pink;
  windSrc.loop = true;
  const windFilter = ctx.createBiquadFilter();
  windFilter.type = 'bandpass';
  windFilter.frequency.value = 440;
  windFilter.Q.value = 1.1;

  const windLfo = ctx.createOscillator();
  windLfo.type = 'sine';
  windLfo.frequency.value = 0.14;
  const windLfoDepth = ctx.createGain();
  windLfoDepth.gain.value = 175;
  windLfo.connect(windLfoDepth).connect(windFilter.frequency);

  const windGain = ctx.createGain();
  windGain.gain.value = 0.085;
  windSrc.connect(windFilter).connect(windGain).connect(bedMasterGain);
  windSrc.start(startTime, 0.2);
  windLfo.start(startTime);
  stops.push(() => {
    try { windSrc.stop(); windLfo.stop(); } catch { /* ignore */ }
  });

  // 1B. Delicate high air/visor whistle breeze (gives airy openness across flat sea)
  const whistleSrc = ctx.createBufferSource();
  whistleSrc.buffer = noise.white;
  whistleSrc.loop = true;
  const whistleFilter = ctx.createBiquadFilter();
  whistleFilter.type = 'bandpass';
  whistleFilter.frequency.value = 1850;
  whistleFilter.Q.value = 4.2;

  const whistleLfo = ctx.createOscillator();
  whistleLfo.type = 'sine';
  whistleLfo.frequency.value = 0.09;
  const whistleLfoDepth = ctx.createGain();
  whistleLfoDepth.gain.value = 420;
  whistleLfo.connect(whistleLfoDepth).connect(whistleFilter.frequency);

  const whistleGain = ctx.createGain();
  whistleGain.gain.value = 0.018;
  whistleSrc.connect(whistleFilter).connect(whistleGain).connect(bedMasterGain);
  whistleSrc.start(startTime, 1.1);
  whistleLfo.start(startTime);
  stops.push(() => {
    try { whistleSrc.stop(); whistleLfo.stop(); } catch { /* ignore */ }
  });

  // 2. Distant mega-wave rumble & shallow mineral ocean surf
  const oceanSrc = ctx.createBufferSource();
  oceanSrc.buffer = noise.brown;
  oceanSrc.loop = true;
  const oceanFilter = ctx.createBiquadFilter();
  oceanFilter.type = 'lowpass';
  oceanFilter.frequency.value = 165;
  const oceanGain = ctx.createGain();
  oceanGain.gain.value = 0.11;
  oceanSrc.connect(oceanFilter).connect(oceanGain).connect(bedMasterGain);
  oceanSrc.start(startTime, 0.5);
  stops.push(() => {
    try { oceanSrc.stop(); } catch { /* ignore */ }
  });

  // 3. Subtle C-minor pipe-organ tension drone
  const droneGain = ctx.createGain();
  droneGain.gain.value = 0.022;
  droneGain.connect(bedMasterGain);
  for (const [freq, detune] of [[65.41, -3], [98.0, 2], [155.56, -2]] as const) {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = freq;
    osc.detune.value = detune;
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 215;
    osc.connect(filt).connect(droneGain);
    osc.start(startTime);
    stops.push(() => {
      try { osc.stop(); } catch { /* ignore */ }
    });
  }

  return {
    windGain,
    windFilter,
    whistleGain,
    oceanGain,
    oceanFilter,
    droneGain,
    bedMasterGain,
    stop: () => stops.forEach((s) => s()),
  };
}

export interface ContinuousWeldGraph {
  weldMasterGain: GainNode;
  setActive: (active: boolean, now: number) => void;
  stop: () => void;
}

/**
 * 4-layer continuous plasma arc-welding / hull-cutting loop:
 * - Click layer: sharp crackling spark impulses
 * - Body layer: sizzling plasma hiss
 * - Low layer: 120Hz electromagnetic transformer hum
 * - Echo layer: fed into current acoustic zone!
 */
export function createWeldLoopGraph(
  ctx: BaseAudioContext,
  buses: SynthBuses,
  noise: SharedNoiseBuffers,
  startTime = 0
): ContinuousWeldGraph {
  const stops: Array<() => void> = [];
  const weldMasterGain = ctx.createGain();
  weldMasterGain.gain.value = 0;

  // Click: crackling arc sparks
  const crackSrc = ctx.createBufferSource();
  crackSrc.buffer = noise.crackle;
  crackSrc.loop = true;
  const crackFilt = ctx.createBiquadFilter();
  crackFilt.type = 'highpass';
  crackFilt.frequency.value = 3100;
  const crackGain = ctx.createGain();
  crackGain.gain.value = 0.24;
  crackSrc.connect(crackFilt).connect(crackGain).connect(weldMasterGain);
  crackSrc.start(startTime, 0.3);
  stops.push(() => { try { crackSrc.stop(); } catch { /* ignore */ } });

  // Body: sizzling plasma arc hiss
  const hissSrc = ctx.createBufferSource();
  hissSrc.buffer = noise.white;
  hissSrc.loop = true;
  const hissFilt = ctx.createBiquadFilter();
  hissFilt.type = 'bandpass';
  hissFilt.frequency.value = 2350;
  hissFilt.Q.value = 1.1;
  const hissGain = ctx.createGain();
  hissGain.gain.value = 0.22;
  hissSrc.connect(hissFilt).connect(hissGain).connect(weldMasterGain);
  hissSrc.start(startTime, 0.8);
  stops.push(() => { try { hissSrc.stop(); } catch { /* ignore */ } });

  // Low: 120Hz welding transformer hum
  const humOsc = ctx.createOscillator();
  humOsc.type = 'sawtooth';
  humOsc.frequency.value = 120;
  const humFilt = ctx.createBiquadFilter();
  humFilt.type = 'lowpass';
  humFilt.frequency.value = 220;
  const humGain = ctx.createGain();
  humGain.gain.value = 0.14;
  humOsc.connect(humFilt).connect(humGain).connect(weldMasterGain);
  humOsc.start(startTime);
  stops.push(() => { try { humOsc.stop(); } catch { /* ignore */ } });

  // Route into body + echo so the welding arc echoes differently beside the Ranger hull vs open sea!
  weldMasterGain.connect(buses.body);

  return {
    weldMasterGain,
    setActive: (active: boolean, now: number) => {
      const target = active ? 0.72 + Math.random() * 0.16 : 0;
      weldMasterGain.gain.setTargetAtTime(target, now, active ? 0.015 : 0.03);
    },
    stop: () => stops.forEach((s) => s()),
  };
}

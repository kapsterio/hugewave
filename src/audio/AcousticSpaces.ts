import { RANGER_POS } from '../types';
import type { WreckCollider } from '../world/DebrisField';

export type AcousticZoneId = 'open_ocean' | 'ranger_hull' | 'debris_field' | 'wave_shadow';

export interface AcousticZoneMeta {
  id: AcousticZoneId;
  label: string;
  shortLabel: string;
  description: string;
  rt60Seconds: number;
  preDelayMs: number;
  wetGain: number;
  highDampHz: number;
  lowCutHz: number;
  color: string;
}

export const ACOUSTIC_ZONES: Record<AcousticZoneId, AcousticZoneMeta> = {
  open_ocean: {
    id: 'open_ocean',
    label: 'Open Shallow Sea',
    shortLabel: 'OPEN SEA',
    description: 'Glassy knee-deep water slap + wide airy horizon dispersion across endless flat ocean.',
    rt60Seconds: 1.55,
    preDelayMs: 14,
    wetGain: 0.42,
    highDampHz: 7200,
    lowCutHz: 180,
    color: '#58d4ff',
  },
  ranger_hull: {
    id: 'ranger_hull',
    label: 'Ranger Hull Lee',
    shortLabel: 'RANGER HULL',
    description: 'Tight bright metallic slapback reflections off the composite spacecraft fuselage and open engine bays.',
    rt60Seconds: 0.78,
    preDelayMs: 5,
    wetGain: 0.52,
    highDampHz: 11500,
    lowCutHz: 280,
    color: '#ffc84a',
  },
  debris_field: {
    id: 'debris_field',
    label: 'Wreckage Debris Field',
    shortLabel: 'DEBRIS FIELD',
    description: 'Asymmetric jagged metallic flutter echoes bouncing off twisted hull plates and submerged bulkheads.',
    rt60Seconds: 1.18,
    preDelayMs: 11,
    wetGain: 0.48,
    highDampHz: 4400,
    lowCutHz: 210,
    color: '#ff9238',
  },
  wave_shadow: {
    id: 'wave_shadow',
    label: 'Mega-Wave Wall Shadow',
    shortLabel: 'WAVE SHADOW',
    description: 'Vast dark canyon-like reflection off the towering 500m liquid wall with long pre-delay and heavy low-mid swell.',
    rt60Seconds: 2.65,
    preDelayMs: 44,
    wetGain: 0.62,
    highDampHz: 1150,
    lowCutHz: 85,
    color: '#7aa8e8',
  },
};

export const ACOUSTIC_ZONE_IDS: AcousticZoneId[] = [
  'open_ocean',
  'ranger_hull',
  'debris_field',
  'wave_shadow',
];

export type AcousticZoneWeights = Record<AcousticZoneId, number>;

export interface SpatialAudioContext {
  playerX: number;
  playerZ: number;
  waveDistance: number;
  waveShadow: number;
  sheltered: boolean;
  firstPerson: boolean;
  debrisColliders?: readonly WreckCollider[];
}

/** Fast deterministic PRNG (Mulberry32) so offline renders and IRs are bit-reproducible. */
export function createPrng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface EarlyTap {
  timeMs: number;
  gainL: number;
  gainR: number;
  metallicSign?: number;
}

const ZONE_EARLY_TAPS: Record<AcousticZoneId, EarlyTap[]> = {
  // Open water: crisp flat surface bounce + distant faint horizon shimmer
  open_ocean: [
    { timeMs: 13.5, gainL: 0.34, gainR: 0.32 },
    { timeMs: 28.0, gainL: 0.16, gainR: 0.19 },
    { timeMs: 54.0, gainL: 0.11, gainR: 0.09 },
    { timeMs: 92.0, gainL: 0.07, gainR: 0.08 },
    { timeMs: 145.0, gainL: 0.05, gainR: 0.05 },
  ],
  // Ranger hull: tight hard composite/titanium slapbacks with alternating polarity comb character
  ranger_hull: [
    { timeMs: 5.8, gainL: 0.62, gainR: 0.44, metallicSign: 1 },
    { timeMs: 11.4, gainL: -0.46, gainR: 0.56, metallicSign: -1 },
    { timeMs: 18.2, gainL: 0.38, gainR: -0.42, metallicSign: 1 },
    { timeMs: 26.5, gainL: -0.32, gainR: 0.29, metallicSign: -1 },
    { timeMs: 37.0, gainL: 0.24, gainR: 0.26, metallicSign: 1 },
    { timeMs: 52.0, gainL: 0.17, gainR: -0.18, metallicSign: -1 },
    { timeMs: 71.0, gainL: 0.11, gainR: 0.12, metallicSign: 1 },
  ],
  // Debris field: jagged asymmetric flutter echoes off bent fuselage & ribs
  debris_field: [
    { timeMs: 10.5, gainL: 0.52, gainR: 0.22 },
    { timeMs: 22.8, gainL: -0.25, gainR: 0.48 },
    { timeMs: 39.4, gainL: 0.38, gainR: -0.29 },
    { timeMs: 58.6, gainL: -0.24, gainR: 0.33 },
    { timeMs: 84.2, gainL: 0.22, gainR: 0.16 },
    { timeMs: 118.0, gainL: -0.14, gainR: 0.19 },
    { timeMs: 162.0, gainL: 0.11, gainR: -0.12 },
  ],
  // Towering Mega-Wave Wall: distinct delayed slapback off the 500m water face + deep rolling canyon returns
  wave_shadow: [
    { timeMs: 42.0, gainL: 0.46, gainR: 0.48 },
    { timeMs: 68.0, gainL: 0.42, gainR: 0.39 },
    { timeMs: 104.0, gainL: 0.35, gainR: 0.38 },
    { timeMs: 148.0, gainL: 0.31, gainR: 0.29 },
    { timeMs: 205.0, gainL: 0.25, gainR: 0.27 },
    { timeMs: 278.0, gainL: 0.19, gainR: 0.21 },
    { timeMs: 365.0, gainL: 0.15, gainR: 0.14 },
  ],
};

/**
 * Generates a physically-inspired stereo impulse response for one of Miller's Planet's
 * four acoustic environments. Uses early reflection taps + dual-band exponentially decaying
 * diffuse tails (high frequencies decay faster than lows, just like real water/air/metal).
 */
export function buildAcousticImpulseResponse(
  ctx: BaseAudioContext,
  zoneId: AcousticZoneId
): AudioBuffer {
  const meta = ACOUSTIC_ZONES[zoneId];
  const sr = ctx.sampleRate;
  const duration = Math.min(3.2, meta.rt60Seconds * 1.15 + 0.18);
  const length = Math.max(1024, Math.floor(sr * duration));
  const buffer = ctx.createBuffer(2, length, sr);
  const chL = buffer.getChannelData(0);
  const chR = buffer.getChannelData(1);

  const seedMap: Record<AcousticZoneId, number> = {
    open_ocean: 10173,
    ranger_hull: 20489,
    debris_field: 30917,
    wave_shadow: 41233,
  };
  const rng = createPrng(seedMap[zoneId]);

  // 1. Place early reflection taps with slight low-pass smearing per zone
  const taps = ZONE_EARLY_TAPS[zoneId];
  const smearSamples = zoneId === 'wave_shadow' ? 28 : zoneId === 'open_ocean' ? 10 : 4;
  for (const tap of taps) {
    const idx = Math.floor((tap.timeMs / 1000) * sr);
    for (let k = 0; k < smearSamples; k++) {
      const pos = idx + k;
      if (pos >= 0 && pos < length) {
        const w = Math.exp(-k / Math.max(1, smearSamples * 0.42)) / Math.sqrt(smearSamples);
        const micro = k === 0 ? 1.0 : (rng() * 0.6 + 0.4);
        chL[pos] += tap.gainL * w * micro * 0.52;
        chR[pos] += tap.gainR * w * micro * 0.52;
      }
    }
  }

  // 2. Diffuse late tail with frequency-dependent decay (high band decays faster than low band)
  const preDelaySamples = Math.floor((meta.preDelayMs / 1000) * sr);
  const tauLow = meta.rt60Seconds / 6.9078; // -60 dB at RT60
  const highDecayFactor =
    zoneId === 'wave_shadow' ? 0.34 : zoneId === 'open_ocean' ? 0.58 : zoneId === 'debris_field' ? 0.50 : 0.68;
  const tauHigh = tauLow * highDecayFactor;

  // One-pole lowpass coefficient for splitting low/mid vs airy high diffuse energy
  const fcSplit = meta.highDampHz * 0.38;
  const alpha = Math.exp((-2 * Math.PI * fcSplit) / sr);
  let lpL = 0;
  let lpR = 0;

  // Optional metallic modal sheen for Ranger hull and debris field
  const modalFreqs =
    zoneId === 'ranger_hull'
      ? [640, 1180, 2140, 3420]
      : zoneId === 'debris_field'
        ? [380, 690, 1180, 1890]
        : [];
  const modalGain = zoneId === 'ranger_hull' ? 0.14 : zoneId === 'debris_field' ? 0.08 : 0;

  // Optional low-pass smoothing on the entire IR to match zone highDampHz
  const dampAlpha = Math.exp((-2 * Math.PI * meta.highDampHz) / sr);
  // Subtle DC/sub-rumble high-pass to match zone lowCutHz
  const hpAlpha = Math.exp((-2 * Math.PI * meta.lowCutHz) / sr);

  let dampL = 0;
  let dampR = 0;
  let hpStateL = 0;
  let hpStateR = 0;

  const diffuseLevel =
    zoneId === 'wave_shadow' ? 0.28 : zoneId === 'ranger_hull' ? 0.24 : zoneId === 'debris_field' ? 0.25 : 0.22;

  for (let i = 0; i < length; i++) {
    let rawL = chL[i];
    let rawR = chR[i];

    if (i >= preDelaySamples) {
      const t = (i - preDelaySamples) / sr;
      // Smooth 20ms velvet attack into diffuse tail so early taps stay legible
      const attack = Math.min(1, t / 0.022);
      const envLow = Math.exp(-t / tauLow) * attack;
      const envHigh = Math.exp(-t / tauHigh) * attack;

      const nL = rng() * 2 - 1;
      const nR = rng() * 2 - 1;
      lpL = alpha * lpL + (1 - alpha) * nL;
      lpR = alpha * lpR + (1 - alpha) * nR;
      const hpL = nL - lpL;
      const hpR = nR - lpR;

      // Cross-couple slight L/R correlation in lows, decorrelated in highs for natural stereo width
      const lowMixL = (lpL * 0.82 + lpR * 0.18) * envLow;
      const lowMixR = (lpR * 0.82 + lpL * 0.18) * envLow;
      const highMixL = hpL * envHigh * 0.65;
      const highMixR = hpR * envHigh * 0.65;

      rawL += (lowMixL + highMixL) * diffuseLevel;
      rawR += (lowMixR + highMixR) * diffuseLevel;

      if (modalFreqs.length > 0 && t < 0.75) {
        const modalEnv = Math.exp(-t / (tauLow * 0.48)) * attack * modalGain;
        let mL = 0;
        let mR = 0;
        for (let m = 0; m < modalFreqs.length; m++) {
          const ph = 2 * Math.PI * modalFreqs[m] * t;
          mL += Math.sin(ph + m * 0.7);
          mR += Math.sin(ph * 1.003 + m * 1.9);
        }
        rawL += (mL / modalFreqs.length) * modalEnv;
        rawR += (mR / modalFreqs.length) * modalEnv;
      }
    }

    // Apply zone high-frequency air/water absorption low-pass
    dampL = dampAlpha * dampL + (1 - dampAlpha) * rawL;
    dampR = dampAlpha * dampR + (1 - dampAlpha) * rawR;

    // Apply zone low-cut high-pass
    hpStateL = hpAlpha * hpStateL + (1 - hpAlpha) * dampL;
    hpStateR = hpAlpha * hpStateR + (1 - hpAlpha) * dampR;

    chL[i] = dampL - hpStateL;
    chR[i] = dampR - hpStateR;
  }

  // Normalize IR by total L2 energy (sqrt(sum(h^2))) so convolution gain is strictly controlled
  // and independent of IR duration! (Avoids +25dB RMS-normalization blowup.)
  let sumSq = 0;
  for (let i = 0; i < length; i++) {
    sumSq += chL[i] * chL[i] + chR[i] * chR[i];
  }
  const l2Energy = Math.sqrt(sumSq / 2) || 1;
  const normGain = 0.88 / l2Energy;
  for (let i = 0; i < length; i++) {
    chL[i] = Math.max(-0.95, Math.min(0.95, chL[i] * normGain));
    chR[i] = Math.max(-0.95, Math.min(0.95, chR[i] * normGain));
  }

  return buffer;
}

/**
 * Computes continuous acoustic zone weights based on where the astronaut is standing:
 * - Near Ranger hull / engine bays -> `ranger_hull`
 * - Near hero twisted wreckage chunks -> `debris_field`
 * - Under the approaching mega-wave shadow / close to wall -> `wave_shadow`
 * - Otherwise out on the endless shallow water -> `open_ocean`
 */
export function computeAcousticZoneWeights(spatial: SpatialAudioContext): {
  weights: AcousticZoneWeights;
  dominant: AcousticZoneId;
} {
  const { playerX, playerZ, waveDistance, waveShadow, sheltered, debrisColliders } = spatial;

  // 1. Ranger Hull proximity (centered at RANGER_POS [0, 0.36, 0], fuselage spans ~18m x 9m)
  const dRanger = Math.hypot(playerX - RANGER_POS[0], playerZ - RANGER_POS[2]);
  let wRanger = Math.max(0, Math.min(1, (19.0 - dRanger) / 11.5));
  if (sheltered && dRanger < 17) {
    wRanger = Math.min(1, wRanger + 0.35);
  }

  // 2. Debris Field proximity (hero wreckage chunks + salvage wreckage pockets)
  let minDebrisDist = Infinity;
  if (debrisColliders && debrisColliders.length > 0) {
    for (const c of debrisColliders) {
      const d = Math.hypot(playerX - c.x, playerZ - c.z) - c.radius;
      if (d < minDebrisDist) minDebrisDist = d;
    }
  } else {
    // Fallback to known hero wreck coordinates
    const fallbackWrecks: ReadonlyArray<[number, number]> = [
      [-14, -22],
      [18, -32],
      [34, 8],
      [-32, 16],
    ];
    for (const [wx, wz] of fallbackWrecks) {
      const d = Math.hypot(playerX - wx, playerZ - wz) - 1.95;
      if (d < minDebrisDist) minDebrisDist = d;
    }
  }
  const wDebris = Math.max(0, Math.min(1, (14.0 - minDebrisDist) / 9.5));

  // 3. Towering Mega-Wave Wall acoustic shadow (reflects off the approaching 300-575m liquid wall!)
  const distFactor = Math.max(0, Math.min(1, (560 - waveDistance) / 420));
  const wWave = Math.max(0, Math.min(1, Math.max(waveShadow * 1.15, distFactor * 0.92)));

  // 4. Open shallow ocean fills the remaining acoustic space
  const enclosedSum = wRanger * 0.88 + wDebris * 0.82 + wWave * 0.78;
  const wOpen = Math.max(0.12, 1.0 - enclosedSum);

  const total = wOpen + wRanger + wDebris + wWave || 1;
  const weights: AcousticZoneWeights = {
    open_ocean: wOpen / total,
    ranger_hull: wRanger / total,
    debris_field: wDebris / total,
    wave_shadow: wWave / total,
  };

  let dominant: AcousticZoneId = 'open_ocean';
  let bestW = -1;
  for (const id of ACOUSTIC_ZONE_IDS) {
    if (weights[id] > bestW) {
      bestW = weights[id];
      dominant = id;
    }
  }

  return { weights, dominant };
}

import {
  ACOUSTIC_ZONE_IDS,
  ACOUSTIC_ZONES,
  AcousticZoneId,
  buildAcousticImpulseResponse,
} from './AcousticSpaces';
import {
  ALL_LAYERS_ON,
  AllSoundId,
  FAR_SOUND_CATALOG,
  LayerMask,
  SOUND_CATALOG,
  createAmbientBedGraph,
  createSharedNoiseBuffers,
  createSynthBusGraph,
  createWeldLoopGraph,
  triggerLayeredSound,
} from './SoundRecipes';

export interface RenderedPcmResult {
  sampleRate: number;
  channels: number;
  length: number;
  leftBase64: string;
  rightBase64: string;
}

function float32ToBase64(arr: Float32Array): string {
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunk)));
  }
  return btoa(bin);
}

function packBuffer(buf: AudioBuffer): RenderedPcmResult {
  const left = buf.getChannelData(0);
  const right = buf.numberOfChannels > 1 ? buf.getChannelData(1) : left;
  return {
    sampleRate: buf.sampleRate,
    channels: 2,
    length: buf.length,
    leftBase64: float32ToBase64(left),
    rightBase64: float32ToBase64(right),
  };
}

export async function renderOneShotOffline(params: {
  id: AllSoundId;
  variationIndex: number;
  zoneId?: AcousticZoneId;
  layerMask?: LayerMask;
  durationSec?: number;
  intensity?: number;
  sampleRate?: number;
}): Promise<RenderedPcmResult> {
  const sr = params.sampleRate ?? 48000;
  const catalogEntry =
    SOUND_CATALOG.find((s) => s.id === params.id) ??
    FAR_SOUND_CATALOG.find((s) => s.id === params.id);
  const dur = params.durationSec ?? catalogEntry?.renderDurationSec ?? 1.6;
  const zoneId = params.zoneId ?? 'open_ocean';
  const mask = params.layerMask ?? ALL_LAYERS_ON;

  const ctx = new OfflineAudioContext(2, Math.ceil(sr * dur), sr);
  const buses = createSynthBusGraph(ctx, zoneId, false);
  const noise = createSharedNoiseBuffers(ctx);

  const dryOn = mask.click || mask.body || mask.low;
  buses.dryBus.gain.value = dryOn ? 1.0 : 0.0;
  buses.reverbReturn.gain.value = mask.echo ? 1.0 : 0.0;

  // When isolating ONLY echo, still excite the convolver with the full source while dryBus=0!
  const effectiveMask: LayerMask = !dryOn && mask.echo ? ALL_LAYERS_ON : mask;

  triggerLayeredSound(ctx, buses, noise, params.id, 0, {
    variationIndex: params.variationIndex,
    seed: (params.variationIndex + 1) * 13397 + params.id.length * 733,
    intensity: params.intensity ?? 0.72,
    layerMask: effectiveMask,
  });

  const rendered = await ctx.startRendering();
  return packBuffer(rendered);
}

export async function renderAmbientBedOffline(params: {
  zoneId?: AcousticZoneId;
  waveProximity?: number;
  durationSec?: number;
  sampleRate?: number;
}): Promise<RenderedPcmResult> {
  const sr = params.sampleRate ?? 48000;
  const dur = params.durationSec ?? 8.0;
  const zoneId = params.zoneId ?? 'open_ocean';
  const prox = params.waveProximity ?? 0.28;

  const ctx = new OfflineAudioContext(2, Math.ceil(sr * dur), sr);
  const buses = createSynthBusGraph(ctx, zoneId, false);
  const noise = createSharedNoiseBuffers(ctx);
  const amb = createAmbientBedGraph(ctx, buses, noise, 0);

  amb.windGain.gain.value = 0.036 + prox * 0.042;
  amb.windFilter.frequency.value = 360 + prox * 380;
  amb.whistleGain.gain.value = 0.008 + prox * 0.014;
  amb.oceanGain.gain.value = 0.046 + prox * 0.145;
  amb.oceanFilter.frequency.value = 140 + prox * 155;
  amb.droneGain.gain.value = 0.010 + prox * 0.024;

  // Include two subtle far-away horizon events so the ambient WAV reflects the living world
  triggerLayeredSound(ctx, buses, noise, 'far_creak', 1.4, {
    variationIndex: 0,
    seed: 55101,
    pan: -0.65,
  });
  triggerLayeredSound(ctx, buses, noise, 'far_lap', 4.6, {
    variationIndex: 1,
    seed: 55202,
    pan: 0.7,
  });

  const rendered = await ctx.startRendering();
  return packBuffer(rendered);
}

export async function renderWeldLoopOffline(params: {
  zoneId?: AcousticZoneId;
  durationSec?: number;
  sampleRate?: number;
}): Promise<RenderedPcmResult> {
  const sr = params.sampleRate ?? 48000;
  const dur = params.durationSec ?? 2.8;
  const zoneId = params.zoneId ?? 'ranger_hull';

  const ctx = new OfflineAudioContext(2, Math.ceil(sr * dur), sr);
  const buses = createSynthBusGraph(ctx, zoneId, false);
  const noise = createSharedNoiseBuffers(ctx);
  const weld = createWeldLoopGraph(ctx, buses, noise, 0);

  weld.weldMasterGain.gain.setValueAtTime(0.0001, 0);
  weld.weldMasterGain.gain.linearRampToValueAtTime(0.78, 0.004);
  weld.weldMasterGain.gain.setValueAtTime(0.78, dur - 0.15);
  weld.weldMasterGain.gain.linearRampToValueAtTime(0.0001, dur - 0.01);

  const rendered = await ctx.startRendering();
  return packBuffer(rendered);
}

export async function renderZoneImpulseOffline(zoneId: AcousticZoneId, sampleRate = 48000): Promise<RenderedPcmResult> {
  const ctx = new OfflineAudioContext(2, Math.ceil(sampleRate * 3.2), sampleRate);
  const ir = buildAcousticImpulseResponse(ctx, zoneId);
  return packBuffer(ir);
}

export function installAudioAuditHarness(): void {
  (window as unknown as { __AUDIO_AUDIT__: unknown }).__AUDIO_AUDIT__ = {
    catalog: SOUND_CATALOG,
    farCatalog: FAR_SOUND_CATALOG,
    zones: ACOUSTIC_ZONES,
    zoneIds: ACOUSTIC_ZONE_IDS,
    renderOneShotOffline,
    renderAmbientBedOffline,
    renderWeldLoopOffline,
    renderZoneImpulseOffline,
  };
}

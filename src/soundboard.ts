import {
  ACOUSTIC_ZONE_IDS,
  ACOUSTIC_ZONES,
  AcousticZoneId,
} from './audio/AcousticSpaces';
import { AudioEngine } from './audio/AudioEngine';
import {
  FAR_SOUND_CATALOG,
  LayerMask,
  SOUND_CATALOG,
  SfxId,
  SoundCatalogEntry,
} from './audio/SoundRecipes';
import { installAudioAuditHarness } from './audio/OfflineAuditHarness';

installAudioAuditHarness();

interface AuditSummaryEntry {
  id: string;
  peakDbfs: number;
  maxMomentaryRmsDbfs: number;
  onsetMs: number;
  clippedSamples: number;
  pass: boolean;
}

interface AuditSummary {
  generatedAt: string;
  sounds: Record<string, AuditSummaryEntry>;
}

const engine = new AudioEngine({
  withAnalyser: true,
  startAmbientOnUnlock: false,
  masterLevel: 1.0,
});

let currentZone: AcousticZoneId = 'open_ocean';
let ambientOn = false;
let weldOn = false;
let auditData: AuditSummary | null = null;
const cardMap = new Map<SfxId, HTMLElement>();

const zoneButtonsRoot = document.getElementById('zone-buttons')!;
const zoneDescEl = document.getElementById('zone-desc')!;
const zoneReadoutEl = document.getElementById('zone-readout')!;
const activeSpaceLabel = document.getElementById('active-space-label')!;
const layerTogglesRoot = document.getElementById('layer-toggles')!;
const layersResetBtn = document.getElementById('layers-reset-btn')!;
const muteBtn = document.getElementById('mute-btn')!;
const engineModeBadge = document.getElementById('engine-mode-badge')!;
const ambientToggleBtn = document.getElementById('ambient-toggle-btn')!;
const weldToggleBtn = document.getElementById('weld-toggle-btn')!;
const waveProxSlider = document.getElementById('wave-prox-slider') as HTMLInputElement;
const waveProxVal = document.getElementById('wave-prox-val')!;
const shelteredCheckbox = document.getElementById('sheltered-checkbox') as HTMLInputElement;
const farChipsRoot = document.getElementById('far-chips')!;
const catalogRoot = document.getElementById('catalog-root')!;
const lastPlayedLabel = document.getElementById('last-played-label')!;
const livePeakDbEl = document.getElementById('live-peak-db')!;
const liveMeterFill = document.getElementById('live-meter-fill')!;
const scopeCanvas = document.getElementById('scope-canvas') as HTMLCanvasElement;
const scopeCtx = scopeCanvas.getContext('2d')!;

function ensureUnlocked(): void {
  engine.unlock();
  engine.setForcedAcousticZone(currentZone);
  const loaded = engine.getLoadedExternalSamples();
  engineModeBadge.textContent =
    loaded.length > 0 ? `ELEVENLABS + WEBAUDIO (${loaded.length})` : 'PURE WEBAUDIO ENGINE';
}

function selectZone(zid: AcousticZoneId): void {
  currentZone = zid;
  const meta = ACOUSTIC_ZONES[zid];
  engine.setForcedAcousticZone(zid);
  zoneDescEl.textContent = meta.description;
  zoneReadoutEl.textContent = `RT60 ${meta.rt60Seconds.toFixed(2)}s · ${meta.preDelayMs}ms pre-delay · wet ${Math.round(meta.wetGain * 100)}%`;
  activeSpaceLabel.textContent = meta.shortLabel;

  zoneButtonsRoot.querySelectorAll<HTMLButtonElement>('.zone-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.zone === zid);
  });
}

function renderZoneButtons(): void {
  zoneButtonsRoot.innerHTML = '';
  for (const zid of ACOUSTIC_ZONE_IDS) {
    const meta = ACOUSTIC_ZONES[zid];
    const btn = document.createElement('button');
    btn.className = 'zone-btn';
    btn.dataset.zone = zid;
    btn.innerHTML = `<span class="z-name">${meta.shortLabel}</span><span class="z-meta">RT60 ${meta.rt60Seconds.toFixed(2)}s · ${meta.preDelayMs}ms</span>`;
    btn.addEventListener('click', () => {
      ensureUnlocked();
      selectZone(zid);
      // Audition subtle click/ping feedback or let user click sound cards
    });
    zoneButtonsRoot.appendChild(btn);
  }
  selectZone('open_ocean');
}

function renderLayerToggles(): void {
  const keys: Array<{ key: keyof LayerMask; label: string }> = [
    { key: 'click', label: 'CLICK' },
    { key: 'body', label: 'BODY' },
    { key: 'low', label: 'LOW END' },
    { key: 'echo', label: 'ECHO' },
  ];

  const syncUi = () => {
    const mask = engine.getLayerMask();
    layerTogglesRoot.querySelectorAll<HTMLButtonElement>('.layer-btn').forEach((b) => {
      const k = b.dataset.layer as keyof LayerMask;
      b.classList.toggle('on', Boolean(mask[k]));
    });
  };

  layerTogglesRoot.innerHTML = '';
  for (const item of keys) {
    const btn = document.createElement('button');
    btn.className = 'layer-btn on';
    btn.dataset.layer = item.key;
    btn.textContent = item.label;
    btn.addEventListener('click', () => {
      ensureUnlocked();
      const mask = engine.getLayerMask();
      engine.setLayerMask({ [item.key]: !mask[item.key] });
      syncUi();
    });
    layerTogglesRoot.appendChild(btn);
  }

  layersResetBtn.addEventListener('click', () => {
    ensureUnlocked();
    engine.setLayerMask({ click: true, body: true, low: true, echo: true });
    syncUi();
  });
}

function renderFarSoundChips(): void {
  farChipsRoot.innerHTML = '';
  for (const entry of FAR_SOUND_CATALOG) {
    const btn = document.createElement('button');
    btn.className = 'far-chip';
    btn.title = entry.description;
    btn.textContent = `Far: ${entry.name}`;
    btn.addEventListener('click', () => {
      ensureUnlocked();
      const v = engine.playFarSound(entry.id);
      lastPlayedLabel.textContent = `${entry.id} (V${v + 1})`;
    });
    farChipsRoot.appendChild(btn);
  }
}

function formatCardMetrics(id: SfxId): string {
  const m = auditData?.sounds?.[id];
  if (!m) return '<span>4 layers · Click / Body / Low / Echo</span>';
  return `
    <span>Peak <strong>${m.peakDbfs.toFixed(1)} dBFS</strong></span>
    <span>RMS <strong>${m.maxMomentaryRmsDbfs.toFixed(1)} dBFS</strong></span>
    <span>Start <strong>${m.onsetMs.toFixed(1)} ms</strong></span>
    <span class="ok">${m.pass ? 'MEASURED OK' : 'CHECK'}</span>
  `;
}

function triggerCard(entry: SoundCatalogEntry, explicitVar?: number): void {
  ensureUnlocked();
  const playedVar = engine.playById(entry.id, explicitVar);
  lastPlayedLabel.textContent = `${entry.name} (V${playedVar + 1})`;

  const card = cardMap.get(entry.id);
  if (card) {
    card.classList.add('playing');
    card.querySelectorAll<HTMLButtonElement>('.var-btn').forEach((b) => {
      b.classList.toggle('last-played', Number(b.dataset.var) === playedVar);
    });
    window.setTimeout(() => card.classList.remove('playing'), Math.min(900, entry.renderDurationSec * 400));
  }
}

function renderCatalog(): void {
  catalogRoot.innerHTML = '';
  cardMap.clear();

  const sections: Array<{
    title: string;
    subtitle: string;
    climax?: boolean;
    items: SoundCatalogEntry[];
  }> = [
    {
      title: 'Big Moments — Loudest in the Game',
      subtitle: 'Climax headroom tier (-1.8 to -0.5 dBFS peak, highest momentary RMS)',
      climax: true,
      items: SOUND_CATALOG.filter((s) => s.category === 'climax'),
    },
    {
      title: 'Frequent Gameplay Sounds (4–6 Variations Each)',
      subtitle: 'No-repeat shuffle deck + micro-variation so nothing plays identically twice',
      items: SOUND_CATALOG.filter((s) => s.category === 'frequent'),
    },
    {
      title: 'Tactical & Repair Actions (4 Variations Each)',
      subtitle: 'Hydro-sonar, plasma welding sweet-spot, RCS dash, module toss/splashdown, quench & bay seal',
      items: SOUND_CATALOG.filter((s) => s.category === 'action'),
    },
    {
      title: 'Tidal Surge & Hazard Cues (4 Variations Each)',
      subtitle: 'Precursor bore warning, braced deflection, and unbraced undertow slam',
      items: SOUND_CATALOG.filter((s) => s.category === 'hazard'),
    },
  ];

  for (const sec of sections) {
    const secEl = document.createElement('section');
    secEl.innerHTML = `
      <div class="section-heading ${sec.climax ? 'climax' : ''}">
        <h2>${sec.title}</h2>
        <span>${sec.subtitle}</span>
      </div>
    `;
    const grid = document.createElement('div');
    grid.className = 'cards-grid';

    for (const entry of sec.items) {
      const card = document.createElement('div');
      card.className = `sfx-card ${entry.isBigMoment ? 'climax' : ''}`;
      card.innerHTML = `
        <div class="card-top">
          <div>
            <div class="card-title">${entry.name}</div>
            <div class="card-id">${entry.id} · ${entry.triggerSource}</div>
          </div>
          <button class="play-main" data-action="cycle">Play Next</button>
        </div>
        <p class="card-desc">${entry.description}</p>
        <div class="var-row"></div>
        <div class="metrics-line" data-metrics="${entry.id}">${formatCardMetrics(entry.id)}</div>
      `;

      const cycleBtn = card.querySelector<HTMLButtonElement>('[data-action="cycle"]')!;
      cycleBtn.addEventListener('click', () => triggerCard(entry));

      const varRow = card.querySelector<HTMLElement>('.var-row')!;
      for (let v = 0; v < entry.variations; v++) {
        const vb = document.createElement('button');
        vb.className = 'var-btn';
        vb.dataset.var = String(v);
        vb.textContent = `V${v + 1}`;
        vb.addEventListener('click', () => triggerCard(entry, v));
        varRow.appendChild(vb);
      }

      grid.appendChild(card);
      cardMap.set(entry.id, card);
    }

    secEl.appendChild(grid);
    catalogRoot.appendChild(secEl);
  }
}

function updateAmbientUi(): void {
  const prox = Number(waveProxSlider.value) / 100;
  waveProxVal.textContent = `${waveProxSlider.value}%`;
  engine.setAmbientParameters(prox, true, shelteredCheckbox.checked);
}

muteBtn.addEventListener('click', () => {
  ensureUnlocked();
  const next = !engine.isMuted();
  engine.setMuted(next);
  muteBtn.textContent = next ? 'Mute: ON' : 'Mute: Off';
  muteBtn.classList.toggle('active', next);
});

ambientToggleBtn.addEventListener('click', () => {
  ensureUnlocked();
  ambientOn = !ambientOn;
  engine.setAmbientEnabled(ambientOn);
  updateAmbientUi();
  ambientToggleBtn.textContent = ambientOn ? 'Ambient Bed: ON' : 'Ambient Bed: OFF';
  ambientToggleBtn.classList.toggle('active', ambientOn);
});

weldToggleBtn.addEventListener('click', () => {
  ensureUnlocked();
  weldOn = !weldOn;
  engine.setWeldLoopActive(weldOn);
  weldToggleBtn.textContent = weldOn ? 'Arc Weld Loop: ON' : 'Arc Weld Loop: OFF';
  weldToggleBtn.classList.toggle('active', weldOn);
});

waveProxSlider.addEventListener('input', () => {
  ensureUnlocked();
  updateAmbientUi();
});

shelteredCheckbox.addEventListener('change', () => {
  ensureUnlocked();
  updateAmbientUi();
});

// Live Oscilloscope + Spectrum Visualizer
const timeBuf = new Float32Array(2048);
const freqBuf = new Uint8Array(1024);

function drawScope(): void {
  requestAnimationFrame(drawScope);
  const w = scopeCanvas.width;
  const h = scopeCanvas.height;
  scopeCtx.fillStyle = '#050a0f';
  scopeCtx.fillRect(0, 0, w, h);

  // Subtle grid lines
  scopeCtx.strokeStyle = 'rgba(88, 212, 255, 0.08)';
  scopeCtx.lineWidth = 1;
  scopeCtx.beginPath();
  scopeCtx.moveTo(0, h / 2);
  scopeCtx.lineTo(w, h / 2);
  scopeCtx.stroke();

  const analyser = engine.getAnalyser();
  if (!analyser) return;

  analyser.getFloatTimeDomainData(timeBuf);
  analyser.getByteFrequencyData(freqBuf);

  // Background FFT bars
  const barCount = 72;
  const barW = w / barCount;
  for (let i = 0; i < barCount; i++) {
    // Log-ish bin spacing
    const bin = Math.min(freqBuf.length - 1, Math.floor(Math.pow(i / barCount, 1.8) * 420));
    const mag = freqBuf[bin] / 255;
    const bh = mag * (h * 0.85);
    scopeCtx.fillStyle = 'rgba(88, 212, 255, 0.16)';
    scopeCtx.fillRect(i * barW, h - bh, Math.max(1, barW - 2), bh);
  }

  // Waveform trace + peak calculation
  let peak = 0;
  scopeCtx.strokeStyle = '#58d4ff';
  scopeCtx.lineWidth = 1.8;
  scopeCtx.beginPath();
  for (let i = 0; i < timeBuf.length; i++) {
    const v = timeBuf[i];
    const av = Math.abs(v);
    if (av > peak) peak = av;
    const x = (i / (timeBuf.length - 1)) * w;
    const y = h * 0.5 - v * (h * 0.44);
    if (i === 0) scopeCtx.moveTo(x, y);
    else scopeCtx.lineTo(x, y);
  }
  scopeCtx.stroke();

  const peakDb = peak > 1e-5 ? 20 * Math.log10(peak) : -96;
  livePeakDbEl.textContent = peakDb <= -90 ? '-inf dBFS' : `${peakDb.toFixed(1)} dBFS`;
  const pct = Math.max(0, Math.min(100, ((peakDb + 60) / 60) * 100));
  liveMeterFill.style.width = `${pct.toFixed(1)}%`;
}

async function loadAuditSummary(): Promise<void> {
  try {
    const res = await fetch('/audio/audit-summary.json', { cache: 'no-cache' });
    if (!res.ok) return;
    auditData = (await res.json()) as AuditSummary;
    document.querySelectorAll<HTMLElement>('[data-metrics]').forEach((el) => {
      const id = el.dataset.metrics as SfxId;
      el.innerHTML = formatCardMetrics(id);
    });
  } catch {
    // Summary file optional until measurement script runs
  }
}

renderZoneButtons();
renderLayerToggles();
renderFarSoundChips();
renderCatalog();
void loadAuditSummary();
drawScope();

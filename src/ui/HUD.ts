import {
  DEFAULT_WAVE_DEFORM,
  DEFAULT_WAVE_HEIGHT,
  DEFAULT_WAVE_IRREGULARITY,
  HudState,
  MAX_MISSION_DURATION,
  MAX_WAVE_DEFORM,
  MAX_WAVE_HEIGHT,
  MAX_WAVE_IRREGULARITY,
  MIN_MISSION_DURATION,
  MIN_WAVE_DEFORM,
  MIN_WAVE_HEIGHT,
  MIN_WAVE_IRREGULARITY,
  MISSION_DURATION_PRESETS,
  PART_DEFINITIONS,
  QualityTier,
  TOTAL_MISSION_TIME,
  TouchModePref,
  WAVE_HEIGHT_PRESETS,
} from '../types';

export interface HUDCallbacks {
  onStart: () => void;
  onRetry: () => void;
  onReturnTitle: () => void;
  onTogglePause: () => void;
  onSetDuration: (seconds: number) => void;
  onSetWaveHeight: (meters: number) => void;
  onSetWaveDeform: (amount: number) => void;
  onSetWaveIrregularity: (amount: number) => void;
  onToggleQuality: (q: QualityTier) => void;
  onToggleWireframe: () => void;
  onToggleMute: () => void;
  onTogglePerspective: () => void;
  onSetTouchModePref: (pref: TouchModePref) => void;
  onSetTouchSensitivity: (sens: number) => void;
  onWeldTap: () => void;
  onPromptPress: () => void;
  onPromptRelease: () => void;
}

function formatDurationClock(seconds: number): string {
  const clamped = Math.max(0, Math.round(seconds));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export class HUD {
  private readonly root: HTMLElement;
  private titleEl: HTMLElement;
  private playingEl: HTMLElement;
  private pauseEl: HTMLElement;
  private endEl: HTMLElement;
  private timerValEl!: HTMLElement;
  private timerCardEl!: HTMLElement;
  private earthYearsEl!: HTMLElement;
  private waveDistEl!: HTMLElement;
  private waveHeightEl!: HTMLElement;
  private compassBarEl!: HTMLElement;
  private compassMarkersEl!: HTMLElement;
  private systemsListEl!: HTMLElement;
  private staminaFillEl!: HTMLElement;
  private dashFillEl!: HTMLElement;
  private sonarPillEl!: HTMLElement;
  private bracePillEl!: HTMLElement;
  private surgeBannerEl!: HTMLElement;
  private heatWrapEl!: HTMLElement;
  private heatFillEl!: HTMLElement;
  private weldWrapEl!: HTMLElement;
  private weldZoneEl!: HTMLElement;
  private weldNeedleEl!: HTMLElement;
  private weldFeedbackEl!: HTMLElement;
  private spoolWrapEl!: HTMLElement;
  private spoolFillEl!: HTMLElement;
  private promptWrapEl!: HTMLElement;
  private promptMainEl!: HTMLElement;
  private promptSubEl!: HTMLElement;
  private ringFgEl!: SVGCircleElement;
  private subtitleEl!: HTMLElement;
  private telemetryEl!: HTMLElement;
  private muteBtnEl!: HTMLElement;
  private pauseBtnEl!: HTMLElement;
  private viewBtnEl!: HTMLButtonElement;
  private sysToggleBtnEl!: HTMLButtonElement;
  private sysToggleCountEl!: HTMLElement;
  private sysToggleDotsEl!: HTMLElement;
  private systemsCardEl!: HTMLElement;
  private touchO2FillEl!: HTMLElement;
  private heatHintEl!: HTMLElement;
  private weldHintEl!: HTMLElement;
  private spoolHintEl!: HTMLElement;
  private titleSettingsBtnEl!: HTMLButtonElement;
  private titleSettingsWrapEl!: HTMLElement;
  private pauseMetaEl!: HTMLElement;
  private carriedPillEl!: HTMLElement;
  private endTitleEl!: HTMLElement;
  private endSubEl!: HTMLElement;
  private endStatsEl!: HTMLElement;
  private warnVignetteEl!: HTMLElement;
  private durationReadouts: HTMLElement[] = [];
  private durationSliders: HTMLInputElement[] = [];
  private durationPresetBtns: HTMLButtonElement[] = [];
  private waveHeightReadouts: HTMLElement[] = [];
  private waveHeightSliders: HTMLInputElement[] = [];
  private waveHeightPresetBtns: HTMLButtonElement[] = [];
  private deformReadouts: HTMLElement[] = [];
  private deformSliders: HTMLInputElement[] = [];
  private irregReadouts: HTMLElement[] = [];
  private irregSliders: HTMLInputElement[] = [];
  private wireBtns: HTMLButtonElement[] = [];
  private touchPrefBtns: HTMLButtonElement[] = [];
  private touchSensSlider!: HTMLInputElement;
  private touchSensReadout!: HTMLElement;
  private lastQuality: QualityTier | '' = '';
  private lastWireframe = false;
  private lastFirstPerson: boolean | null = null;
  private lastTouchMode: boolean | null = null;
  private lastTouchPref: TouchModePref | '' = '';
  private lastTouchSens = -1;
  private sysDrawerOpen = false;
  private titleSettingsOpen = false;
  private promptPointerId: number | null = null;
  private lastDuration = -1;
  private lastWaveHeight = -1;
  private lastDeform = -1;
  private lastIrreg = -1;
  private lastPhase = '';

  constructor(root: HTMLElement, private readonly cb: HUDCallbacks) {
    this.root = root;
    this.root.innerHTML = this.buildMarkup();
    this.injectStyles();

    this.titleEl = this.root.querySelector('#mp-title')!;
    this.playingEl = this.root.querySelector('#mp-playing')!;
    this.pauseEl = this.root.querySelector('#mp-pause')!;
    this.endEl = this.root.querySelector('#mp-end')!;
    this.timerValEl = this.root.querySelector('#mp-timer-val')!;
    this.timerCardEl = this.root.querySelector('#mp-timer-card')!;
    this.earthYearsEl = this.root.querySelector('#mp-earth-years')!;
    this.waveDistEl = this.root.querySelector('#mp-wave-dist')!;
    this.waveHeightEl = this.root.querySelector('#mp-wave-height')!;
    this.compassBarEl = this.root.querySelector('.mp-compass-bar')!;
    this.compassMarkersEl = this.root.querySelector('#mp-compass-markers')!;
    this.systemsListEl = this.root.querySelector('#mp-systems-list')!;
    this.staminaFillEl = this.root.querySelector('#mp-stamina-fill')!;
    this.dashFillEl = this.root.querySelector('#mp-dash-fill')!;
    this.sonarPillEl = this.root.querySelector('#mp-sonar-pill')!;
    this.bracePillEl = this.root.querySelector('#mp-brace-pill')!;
    this.surgeBannerEl = this.root.querySelector('#mp-surge-banner')!;
    this.heatWrapEl = this.root.querySelector('#mp-heat-wrap')!;
    this.heatFillEl = this.root.querySelector('#mp-heat-fill')!;
    this.weldWrapEl = this.root.querySelector('#mp-weld-wrap')!;
    this.weldZoneEl = this.root.querySelector('#mp-weld-zone')!;
    this.weldNeedleEl = this.root.querySelector('#mp-weld-needle')!;
    this.weldFeedbackEl = this.root.querySelector('#mp-weld-feedback')!;
    this.spoolWrapEl = this.root.querySelector('#mp-spool-wrap')!;
    this.spoolFillEl = this.root.querySelector('#mp-spool-fill')!;
    this.promptWrapEl = this.root.querySelector('#mp-prompt-wrap')!;
    this.promptMainEl = this.root.querySelector('#mp-prompt-main')!;
    this.promptSubEl = this.root.querySelector('#mp-prompt-sub')!;
    this.ringFgEl = this.root.querySelector('#mp-ring-fg')!;
    this.subtitleEl = this.root.querySelector('#mp-subtitle')!;
    this.telemetryEl = this.root.querySelector('#mp-telemetry')!;
    this.muteBtnEl = this.root.querySelector('#mp-mute-btn')!;
    this.pauseBtnEl = this.root.querySelector('#mp-pause-btn')!;
    this.viewBtnEl = this.root.querySelector('#mp-view-btn')!;
    this.sysToggleBtnEl = this.root.querySelector('#mp-sys-toggle-btn')!;
    this.sysToggleCountEl = this.root.querySelector('#mp-sys-toggle-count')!;
    this.sysToggleDotsEl = this.root.querySelector('#mp-sys-toggle-dots')!;
    this.systemsCardEl = this.root.querySelector('.mp-systems-card')!;
    this.touchO2FillEl = this.root.querySelector('#mp-touch-o2-fill')!;
    this.heatHintEl = this.root.querySelector('#mp-heat-hint')!;
    this.weldHintEl = this.root.querySelector('#mp-weld-hint')!;
    this.spoolHintEl = this.root.querySelector('#mp-spool-hint')!;
    this.titleSettingsBtnEl = this.root.querySelector('#mp-title-settings-btn')!;
    this.titleSettingsWrapEl = this.root.querySelector('#mp-title-settings-wrap')!;
    this.pauseMetaEl = this.root.querySelector('#mp-pause-meta')!;
    this.carriedPillEl = this.root.querySelector('#mp-carried-pill')!;
    this.endTitleEl = this.root.querySelector('#mp-end-title')!;
    this.endSubEl = this.root.querySelector('#mp-end-sub')!;
    this.endStatsEl = this.root.querySelector('#mp-end-stats')!;
    this.warnVignetteEl = this.root.querySelector('#mp-warn-vignette')!;
    this.durationReadouts = Array.from(this.root.querySelectorAll<HTMLElement>('.mp-dur-readout:not(.mp-wave-readout):not(.mp-deform-readout):not(.mp-irreg-readout):not(.mp-touch-sens-readout)'));
    this.durationSliders = Array.from(this.root.querySelectorAll<HTMLInputElement>('.mp-dur-slider:not(.mp-wave-slider):not(.mp-deform-slider):not(.mp-irreg-slider):not(.mp-touch-sens-slider)'));
    this.durationPresetBtns = Array.from(this.root.querySelectorAll<HTMLButtonElement>('.mp-dur-btn[data-dur]'));
    this.waveHeightReadouts = Array.from(this.root.querySelectorAll<HTMLElement>('.mp-wave-readout'));
    this.waveHeightSliders = Array.from(this.root.querySelectorAll<HTMLInputElement>('.mp-wave-slider'));
    this.waveHeightPresetBtns = Array.from(this.root.querySelectorAll<HTMLButtonElement>('.mp-wave-btn'));
    this.deformReadouts = Array.from(this.root.querySelectorAll<HTMLElement>('.mp-deform-readout'));
    this.deformSliders = Array.from(this.root.querySelectorAll<HTMLInputElement>('.mp-deform-slider'));
    this.irregReadouts = Array.from(this.root.querySelectorAll<HTMLElement>('.mp-irreg-readout'));
    this.irregSliders = Array.from(this.root.querySelectorAll<HTMLInputElement>('.mp-irreg-slider'));
    this.touchPrefBtns = Array.from(this.root.querySelectorAll<HTMLButtonElement>('.mp-touch-pref-btn'));
    this.touchSensSlider = this.root.querySelector('#mp-touch-sens-slider')!;
    this.touchSensReadout = this.root.querySelector('#mp-touch-sens-readout')!;

    this.root.querySelector('#mp-start-btn')!.addEventListener('click', () => this.cb.onStart());
    this.root.querySelector('#mp-retry-btn')!.addEventListener('click', () => this.cb.onRetry());
    this.root.querySelector('#mp-resume-btn')!.addEventListener('click', () => this.cb.onTogglePause());
    this.root.querySelector('#mp-pause-restart-btn')!.addEventListener('click', () => this.cb.onRetry());
    this.root.querySelector('#mp-pause-title-btn')!.addEventListener('click', () => this.cb.onReturnTitle());
    this.muteBtnEl.addEventListener('click', () => this.cb.onToggleMute());
    this.pauseBtnEl.addEventListener('click', () => this.cb.onTogglePause());
    this.viewBtnEl.addEventListener('click', () => this.cb.onTogglePerspective());
    this.sysToggleBtnEl.addEventListener('click', () => {
      this.sysDrawerOpen = !this.sysDrawerOpen;
      this.systemsCardEl.classList.toggle('open', this.sysDrawerOpen);
      this.sysToggleBtnEl.classList.toggle('active', this.sysDrawerOpen);
    });
    this.titleSettingsBtnEl.addEventListener('click', () => {
      this.titleSettingsOpen = !this.titleSettingsOpen;
      this.titleSettingsWrapEl.classList.toggle('open', this.titleSettingsOpen);
      this.titleSettingsBtnEl.textContent = this.titleSettingsOpen ? 'HIDE SETTINGS' : 'MISSION SETTINGS';
    });

    // Make Weld Minigame bar & Prompt bar directly tappable/holdable on touch screens!
    this.weldWrapEl.addEventListener('pointerdown', (e) => {
      if (!this.lastTouchMode) return;
      e.preventDefault();
      e.stopPropagation();
      this.cb.onWeldTap();
    });
    this.promptWrapEl.addEventListener('pointerdown', (e) => {
      if (!this.lastTouchMode) return;
      e.preventDefault();
      e.stopPropagation();
      this.promptPointerId = e.pointerId;
      try {
        this.promptWrapEl.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore synthetic or ended pointers
      }
      this.cb.onPromptPress();
    });
    const releasePrompt = (e: PointerEvent) => {
      if (e.pointerId !== this.promptPointerId) return;
      this.promptPointerId = null;
      this.cb.onPromptRelease();
    };
    this.promptWrapEl.addEventListener('pointerup', releasePrompt);
    this.promptWrapEl.addEventListener('pointercancel', releasePrompt);

    this.wireBtns = Array.from(this.root.querySelectorAll<HTMLButtonElement>('.mp-wire-btn'));
    for (const btn of this.wireBtns) {
      btn.addEventListener('click', () => this.cb.onToggleWireframe());
    }

    this.root.querySelectorAll<HTMLButtonElement>('.mp-q-btn[data-q]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = btn.dataset.q as QualityTier;
        this.cb.onToggleQuality(q);
      });
    });

    for (const btn of this.touchPrefBtns) {
      btn.addEventListener('click', () => {
        const pref = btn.dataset.touch as TouchModePref;
        if (pref === 'auto' || pref === 'on' || pref === 'off') {
          this.cb.onSetTouchModePref(pref);
        }
      });
    }
    this.touchSensSlider.addEventListener('input', () => {
      const val = Number(this.touchSensSlider.value);
      if (Number.isFinite(val)) this.cb.onSetTouchSensitivity(val);
    });

    for (const btn of this.durationPresetBtns) {
      btn.addEventListener('click', () => {
        const sec = Number(btn.dataset.dur);
        if (Number.isFinite(sec)) this.cb.onSetDuration(sec);
      });
    }
    for (const slider of this.durationSliders) {
      slider.addEventListener('input', () => {
        const sec = Number(slider.value);
        if (Number.isFinite(sec)) this.cb.onSetDuration(sec);
      });
    }
    for (const btn of this.waveHeightPresetBtns) {
      btn.addEventListener('click', () => {
        const meters = Number(btn.dataset.wave);
        if (Number.isFinite(meters)) this.cb.onSetWaveHeight(meters);
      });
    }
    for (const slider of this.waveHeightSliders) {
      slider.addEventListener('input', () => {
        const meters = Number(slider.value);
        if (Number.isFinite(meters)) this.cb.onSetWaveHeight(meters);
      });
    }
    for (const slider of this.deformSliders) {
      slider.addEventListener('input', () => {
        const val = Number(slider.value);
        if (Number.isFinite(val)) this.cb.onSetWaveDeform(val);
      });
    }
    for (const slider of this.irregSliders) {
      slider.addEventListener('input', () => {
        const val = Number(slider.value);
        if (Number.isFinite(val)) this.cb.onSetWaveIrregularity(val);
      });
    }
  }

  public setVisible(v: boolean): void {
    this.root.style.display = v ? 'block' : 'none';
  }

  private buildDurationControlMarkup(): string {
    const presetBtns = MISSION_DURATION_PRESETS.map(
      (sec) => `<button class="mp-dur-btn${sec === TOTAL_MISSION_TIME ? ' active' : ''}" data-dur="${sec}">${Math.round(sec / 60)}M</button>`
    ).join('');
    return `
      <div class="mp-dur-panel">
        <div class="mp-dur-hdr">
          <span class="mp-dur-label">MISSION DURATION</span>
          <span class="mp-dur-readout">${formatDurationClock(TOTAL_MISSION_TIME)}</span>
        </div>
        <div class="mp-dur-row">
          <div class="mp-dur-presets">${presetBtns}</div>
          <input class="mp-dur-slider" type="range" min="${MIN_MISSION_DURATION}" max="${MAX_MISSION_DURATION}" step="30" value="${TOTAL_MISSION_TIME}" aria-label="Mission duration in seconds" />
        </div>
      </div>
    `;
  }

  private buildWaveHeightControlMarkup(): string {
    const presetBtns = WAVE_HEIGHT_PRESETS.map(
      (m) => `<button class="mp-dur-btn mp-wave-btn${m === DEFAULT_WAVE_HEIGHT ? ' active' : ''}" data-wave="${m}">${m}M</button>`
    ).join('');
    return `
      <div class="mp-dur-panel mp-wave-panel">
        <div class="mp-dur-hdr">
          <span class="mp-dur-label">WAVE HEIGHT (BASE)</span>
          <span class="mp-dur-readout mp-wave-readout">${DEFAULT_WAVE_HEIGHT}m</span>
        </div>
        <div class="mp-dur-row">
          <div class="mp-dur-presets">${presetBtns}</div>
          <input class="mp-dur-slider mp-wave-slider" type="range" min="${MIN_WAVE_HEIGHT}" max="${MAX_WAVE_HEIGHT}" step="10" value="${DEFAULT_WAVE_HEIGHT}" aria-label="Base wave height in meters" />
        </div>
      </div>
    `;
  }

  private buildWaveTuneControlMarkup(compact = false): string {
    const cls = compact ? 'mp-tune-panel mp-tune-compact' : 'mp-dur-panel mp-tune-panel';
    return `
      <div class="${cls}">
        <div class="mp-tune-item">
          <div class="mp-dur-hdr">
            <span class="mp-dur-label">WAVE DEFORMATION</span>
            <span class="mp-dur-readout mp-deform-readout">${DEFAULT_WAVE_DEFORM.toFixed(2)}x</span>
          </div>
          <input class="mp-dur-slider mp-deform-slider" type="range" min="${MIN_WAVE_DEFORM}" max="${MAX_WAVE_DEFORM}" step="0.05" value="${DEFAULT_WAVE_DEFORM}" aria-label="Wave deformation over time" />
        </div>
        <div class="mp-tune-item">
          <div class="mp-dur-hdr">
            <span class="mp-dur-label">MESH IRREGULARITY</span>
            <span class="mp-dur-readout mp-irreg-readout">${DEFAULT_WAVE_IRREGULARITY.toFixed(2)}x</span>
          </div>
          <input class="mp-dur-slider mp-irreg-slider" type="range" min="${MIN_WAVE_IRREGULARITY}" max="${MAX_WAVE_IRREGULARITY}" step="0.05" value="${DEFAULT_WAVE_IRREGULARITY}" aria-label="Initial wave mesh irregularity" />
        </div>
      </div>
    `;
  }

  private buildTouchControlMarkup(): string {
    return `
      <div class="mp-dur-panel mp-touch-panel">
        <div class="mp-dur-hdr">
          <span class="mp-dur-label">TOUCH CONTROLS &amp; LOOK SENSITIVITY</span>
          <span id="mp-touch-sens-readout" class="mp-dur-readout mp-touch-sens-readout">1.00x</span>
        </div>
        <div class="mp-dur-row">
          <div class="mp-dur-presets">
            <button class="mp-dur-btn mp-touch-pref-btn active" data-touch="auto" type="button">AUTO</button>
            <button class="mp-dur-btn mp-touch-pref-btn" data-touch="on" type="button">ON</button>
            <button class="mp-dur-btn mp-touch-pref-btn" data-touch="off" type="button">OFF</button>
          </div>
          <input id="mp-touch-sens-slider" class="mp-dur-slider mp-touch-sens-slider" type="range" min="0.5" max="2.2" step="0.05" value="1.0" aria-label="Touch look sensitivity" />
        </div>
      </div>
    `;
  }

  private buildMarkup(): string {
    const sysRows = PART_DEFINITIONS.map(
      (d) => `
      <div class="mp-sys-row" data-part="${d.id}">
        <span class="mp-sys-dot" style="--acc:${d.accentCss}"></span>
        <span class="mp-sys-name">${d.shortName}</span>
        <span class="mp-sys-trait">${d.traitTag}</span>
        <span class="mp-sys-state">OFFLINE</span>
      </div>`
    ).join('');
    const sysMiniDots = PART_DEFINITIONS.map(
      (d) => `<span class="mp-mini-dot" data-mini-part="${d.id}" style="--acc:${d.accentCss}"></span>`
    ).join('');
    const durationMarkup = this.buildDurationControlMarkup();
    const waveHeightMarkup = this.buildWaveHeightControlMarkup();
    const waveTuneMarkup = this.buildWaveTuneControlMarkup(false);
    const waveTuneCompactMarkup = this.buildWaveTuneControlMarkup(true);
    const touchControlMarkup = this.buildTouchControlMarkup();

    return `
      <div id="mp-warn-vignette"></div>

      <!-- TITLE OVERLAY -->
      <section id="mp-title" class="mp-screen">
        <div class="mp-title-top">
          <span class="mp-eyebrow">GARGANTUA SYSTEM  //  PLANET MILLER  //  1.30 G  //  1 HR = 7 EARTH YRS</span>
          <h1 class="mp-h1">MILLER'S PLANET</h1>
          <div class="mp-sub">TIDAL ESCAPE</div>
        </div>
        <div class="mp-title-center">
          <p class="mp-brief">
            Ping hydro-sonar to locate five unique Ranger subsystems, lock magnetic boots against incoming precursor surges,
            precision-weld each bay, and spool the main aerospikes before the 575m tidal wall arrives.
          </p>
          <div class="mp-cta-row">
            <button id="mp-start-btn" class="mp-btn-primary">LAUNCH MISSION</button>
            <div class="mp-quality-toggle">
              <button class="mp-q-btn" data-q="high">HIGH</button>
              <button class="mp-q-btn active" data-q="ultra">ULTRA</button>
            </div>
            <button class="mp-q-btn mp-wire-btn mp-wire-title-btn" type="button">WIREFRAME: OFF</button>
            <button id="mp-title-settings-btn" class="mp-q-btn mp-title-settings-btn" type="button">MISSION SETTINGS</button>
          </div>
          <div id="mp-title-settings-wrap" class="mp-title-settings-wrap">
            ${durationMarkup}
            ${waveHeightMarkup}
            ${waveTuneMarkup}
          </div>
          <div class="mp-controls-strip mp-controls-desktop">
            <span><b>WASD</b> WADE</span>
            <span><b>SHIFT</b> SURGE / RCS DASH</span>
            <span><b>F / RMB</b> HYDRO-SONAR</span>
            <span><b>SPACE</b> MAG-LOCK / WELD LOCK</span>
            <span><b>E</b> CUT / PICKUP / WELD</span>
            <span><b>Q</b> TOSS MODULE</span>
            <span><b>V</b> 1P / 3P</span>
            <span><b>P / ESC</b> PAUSE</span>
            <span><b>M</b> AUDIO</span>
          </div>
          <div class="mp-controls-strip mp-controls-touch">
            <span><b>LEFT STICK</b> WADE / EDGE SPRINT</span>
            <span><b>DRAG</b> LOOK AROUND</span>
            <span><b>PINCH</b> 3P ZOOM</span>
            <span><b>RIGHT PAD</b> ACT · MAG-LOCK · DASH · SONAR</span>
          </div>
        </div>
      </section>

      <!-- ACTIVE GAMEPLAY HUD -->
      <section id="mp-playing" class="mp-screen" style="display:none;">
        <!-- Top Compass Tape -->
        <div class="mp-compass-wrap">
          <div class="mp-compass-bar">
            <div class="mp-compass-center-tick"></div>
            <div id="mp-compass-markers"></div>
          </div>
          <div id="mp-surge-banner" class="mp-surge-banner" style="display:none;"></div>
        </div>

        <!-- Top-Right Countdown, Relativistic Earth Years & Wave Telemetry -->
        <div id="mp-timer-card" class="mp-card mp-timer-card">
          <div class="mp-card-label">IMPACT COUNTDOWN</div>
          <div id="mp-timer-val" class="mp-timer-val">05:00.00</div>
          <div class="mp-earth-row">
            <span class="mp-k">EARTH TIME LOST</span>
            <b id="mp-earth-years">+0.00 YRS</b>
          </div>
          <div class="mp-wave-meta">
            <div><span class="mp-k">WALL</span> <b id="mp-wave-dist">2400m</b></div>
            <div><span class="mp-k">CREST</span> <b id="mp-wave-height">320m</b></div>
          </div>
        </div>

        <!-- Top-Left Controls Utility -->
        <div class="mp-util-row">
          <button id="mp-pause-btn" class="mp-pill-btn">[P] PAUSE</button>
          <button id="mp-mute-btn" class="mp-pill-btn">AUDIO ON</button>
          <button id="mp-view-btn" class="mp-pill-btn" type="button">1P VIEW</button>
          <button id="mp-wire-btn" class="mp-pill-btn mp-wire-btn mp-wire-hud-btn" type="button">WIREFRAME: OFF</button>
          <button id="mp-sys-toggle-btn" class="mp-pill-btn mp-sys-toggle-btn" type="button">
            <span id="mp-sys-toggle-count">SYS 0/5</span>
            <span id="mp-sys-toggle-dots" class="mp-sys-toggle-dots">${sysMiniDots}</span>
          </button>
          <div id="mp-sonar-pill" class="mp-tact-pill mp-kb-only ready">[F] SONAR READY</div>
          <div id="mp-brace-pill" class="mp-tact-pill mp-kb-only">[SPACE] MAG-LOCK</div>
          <div id="mp-carried-pill" class="mp-carried-pill" style="display:none;"></div>
          <div class="mp-touch-o2-wrap">
            <span class="mp-k">O2</span>
            <div class="mp-touch-o2-track"><div id="mp-touch-o2-fill"></div></div>
          </div>
          ${waveTuneCompactMarkup}
        </div>

        <!-- Bottom-Left (Desktop) / Collapsible Top-Left Drawer (Touch) Systems Checklist + O2 / RCS Bars -->
        <div class="mp-card mp-systems-card">
          <div class="mp-card-label">RANGER 01 SUBSYSTEMS</div>
          <div id="mp-systems-list">${sysRows}</div>
          <div class="mp-stamina-wrap">
            <div class="mp-bar-row"><span class="mp-k">SUIT O2 / EXERTION</span></div>
            <div class="mp-stamina-track"><div id="mp-stamina-fill"></div></div>
            <div class="mp-bar-row" style="margin-top:6px;"><span class="mp-k">RCS HYDRO-DASH</span></div>
            <div class="mp-stamina-track"><div id="mp-dash-fill"></div></div>
          </div>
        </div>

        <!-- Active Igniter Thermal Gauge (only while carrying Igniter) -->
        <div id="mp-heat-wrap" class="mp-heat-wrap" style="display:none;">
          <div class="mp-heat-hdr">
            <span>IGNITER THERMAL CORE</span>
            <span id="mp-heat-hint" class="mp-heat-hint">[SPACE] DIP-QUENCH</span>
          </div>
          <div class="mp-heat-track"><div id="mp-heat-fill"></div></div>
        </div>

        <!-- Active Skill-Based Plasma Arc Welding Sweet-Spot Gauge -->
        <div id="mp-weld-wrap" class="mp-weld-wrap" style="display:none;">
          <div class="mp-weld-hdr">
            <span>PLASMA ARC LOCK</span>
            <span id="mp-weld-hint" class="mp-weld-hint">TAP [SPACE] OR [CLICK] IN SWEET SPOT</span>
          </div>
          <div class="mp-weld-track">
            <div id="mp-weld-zone" class="mp-weld-zone"></div>
            <div id="mp-weld-needle" class="mp-weld-needle"></div>
          </div>
          <div id="mp-weld-feedback" class="mp-weld-feedback"></div>
        </div>

        <!-- Interactive Launch Thrust Spool Bar -->
        <div id="mp-spool-wrap" class="mp-spool-wrap" style="display:none;">
          <div class="mp-weld-hdr">
            <span>MAIN AEROSPIKE IGNITION</span>
            <span id="mp-spool-hint" class="mp-weld-hint">HOLD [SPACE] / [W] — FULL THRUST!</span>
          </div>
          <div class="mp-spool-track"><div id="mp-spool-fill"></div></div>
        </div>

        <!-- Center-Bottom Interaction Prompt + Repair Ring -->
        <div id="mp-prompt-wrap" class="mp-prompt-wrap" style="display:none;">
          <svg class="mp-ring" viewBox="0 0 64 64">
            <circle class="mp-ring-bg" cx="32" cy="32" r="26" />
            <circle id="mp-ring-fg" class="mp-ring-fg" cx="32" cy="32" r="26" stroke-dasharray="163.36" stroke-dashoffset="163.36" />
          </svg>
          <div class="mp-prompt-text">
            <div id="mp-prompt-main"></div>
            <div id="mp-prompt-sub"></div>
          </div>
        </div>

        <!-- Radio Subtitle -->
        <div id="mp-subtitle" class="mp-subtitle"></div>

        <!-- Optional Telemetry -->
        <div id="mp-telemetry" class="mp-telemetry" style="display:none;"></div>
      </section>

      <!-- PAUSE OVERLAY -->
      <section id="mp-pause" class="mp-screen mp-pause-overlay" style="display:none;">
        <div class="mp-pause-box">
          <div class="mp-eyebrow">MISSION SUSPENDED</div>
          <h2 class="mp-pause-title">PAUSED</h2>
          <div id="mp-pause-meta" class="mp-pause-meta">REMAINING 05:00.00  //  SYSTEMS 0/5</div>
          ${touchControlMarkup}
          ${durationMarkup}
          ${waveHeightMarkup}
          ${waveTuneMarkup}
          <div class="mp-pause-actions">
            <button id="mp-resume-btn" class="mp-btn-primary">RESUME</button>
            <button id="mp-pause-restart-btn" class="mp-btn-secondary">RESTART</button>
            <button class="mp-btn-secondary mp-wire-btn" type="button">WIREFRAME: OFF</button>
            <button id="mp-pause-title-btn" class="mp-btn-secondary">TITLE</button>
          </div>
        </div>
      </section>

      <!-- END SCREEN (ESCAPED / WIPED OUT) -->
      <section id="mp-end" class="mp-screen mp-end-overlay" style="display:none;">
        <div class="mp-end-box">
          <div class="mp-eyebrow" id="mp-end-eyebrow">MISSION DEBRIEF</div>
          <h2 id="mp-end-title" class="mp-end-title">ORBIT ACHIEVED</h2>
          <p id="mp-end-sub" class="mp-end-sub"></p>
          <div id="mp-end-stats" class="mp-end-stats"></div>
          <button id="mp-retry-btn" class="mp-btn-primary">PLAY AGAIN</button>
        </div>
      </section>
    `;
  }

  private injectStyles(): void {
    const style = document.createElement('style');
    style.textContent = `
      .mp-screen { position: fixed; inset: 0; pointer-events: none; }
      #mp-warn-vignette {
        position: fixed; inset: 0; pointer-events: none; opacity: 0;
        background: radial-gradient(circle at 50% 50%, transparent 56%, rgba(168, 42, 34, 0.42) 100%);
        transition: opacity 0.25s ease;
      }

      /* TITLE */
      #mp-title {
        display: flex; flex-direction: column; justify-content: space-between;
        padding: 36px 52px 38px;
        background: linear-gradient(180deg, rgba(16, 26, 34, 0.42) 0%, rgba(16, 26, 34, 0.04) 40%, rgba(10, 18, 25, 0.56) 100%);
      }
      .mp-title-top { display: flex; flex-direction: column; gap: 6px; }
      .mp-eyebrow {
        font-family: 'SF Mono', 'Menlo', monospace;
        font-size: 11px; letter-spacing: 0.26em; color: rgba(232, 240, 246, 0.85);
      }
      .mp-title-center { max-width: 760px; }
      .mp-h1 {
        font-size: clamp(38px, 6vw, 68px); font-weight: 300; letter-spacing: 0.2em;
        color: #f4f8fb; text-shadow: 0 4px 28px rgba(8, 16, 24, 0.48);
        line-height: 1.05;
      }
      .mp-sub {
        font-family: 'SF Mono', 'Menlo', monospace;
        font-size: 14px; letter-spacing: 0.48em; color: rgba(255, 198, 128, 0.92);
        margin-top: 8px; text-shadow: 0 2px 12px rgba(0,0,0,0.4);
      }
      .mp-brief {
        margin-top: 18px; font-size: 13.5px; line-height: 1.65;
        color: rgba(230, 238, 244, 0.88); max-width: 580px;
        text-shadow: 0 1px 10px rgba(0,0,0,0.45);
      }
      .mp-cta-row {
        display: flex; align-items: center; gap: 18px; margin-top: 24px; pointer-events: auto;
      }
      .mp-btn-primary {
        border: 1px solid rgba(255, 255, 255, 0.58);
        background: rgba(15, 25, 34, 0.62); backdrop-filter: blur(10px);
        color: #f5f9fc; font-family: 'SF Mono', 'Menlo', monospace;
        font-size: 12px; letter-spacing: 0.26em; padding: 14px 30px;
        cursor: pointer; transition: all 0.2s ease;
      }
      .mp-btn-primary:hover {
        background: rgba(240, 247, 252, 0.92); color: #0c161e; border-color: #fff;
      }
      .mp-quality-toggle {
        display: inline-flex; border: 1px solid rgba(255,255,255,0.28);
        background: rgba(14, 22, 30, 0.45); backdrop-filter: blur(8px);
      }
      .mp-q-btn {
        border: none; background: transparent; color: rgba(220, 232, 240, 0.7);
        font-family: 'SF Mono', 'Menlo', monospace; font-size: 10px;
        letter-spacing: 0.18em; padding: 10px 14px; cursor: pointer;
      }
      .mp-q-btn.active { background: rgba(242, 248, 252, 0.92); color: #0c161e; font-weight: 700; }
      .mp-wire-title-btn {
        border: 1px solid rgba(255,255,255,0.28);
        background: rgba(14, 22, 30, 0.45); backdrop-filter: blur(8px);
      }
      .mp-wire-btn.active {
        background: rgba(20, 74, 58, 0.88);
        border-color: rgba(74, 235, 168, 0.86);
        color: #8dffcf;
        font-weight: 700;
      }
      .mp-controls-strip {
        margin-top: 22px; display: flex; flex-wrap: wrap; gap: 12px 16px;
        font-family: 'SF Mono', 'Menlo', monospace; font-size: 9.5px;
        letter-spacing: 0.12em; color: rgba(222, 232, 238, 0.80);
      }
      .mp-controls-strip b {
        color: #fff; border: 1px solid rgba(255,255,255,0.26);
        padding: 2px 6px; margin-right: 5px; font-weight: 600;
      }

      /* CARDS */
      .mp-card {
        position: fixed;
        background: rgba(10, 17, 24, 0.72);
        border: 1px solid rgba(215, 230, 240, 0.22);
        padding: 12px 16px;
      }
      .mp-card-label {
        font-family: 'SF Mono', 'Menlo', monospace;
        font-size: 9px; letter-spacing: 0.24em; color: rgba(190, 210, 224, 0.72);
        margin-bottom: 6px;
      }

      /* COMPASS + SURGE BANNER */
      .mp-compass-wrap {
        position: fixed; top: 18px; left: 50%; transform: translateX(-50%);
        width: min(620px, 56vw);
        display: flex; flex-direction: column; align-items: center; gap: 8px;
      }
      .mp-compass-bar {
        position: relative; width: 100%; height: 64px; overflow: hidden;
        background: linear-gradient(90deg, transparent, rgba(10,18,25,0.54) 14%, rgba(10,18,25,0.54) 86%, transparent);
        border-bottom: 1px solid rgba(215, 230, 240, 0.22);
        transition: filter 0.12s ease;
      }
      .mp-compass-center-tick {
        position: absolute; left: 50%; bottom: 0; width: 1px; height: 10px;
        background: rgba(255,255,255,0.85); transform: translateX(-50%);
      }
      .mp-cm {
        position: absolute; transform: translateX(-50%);
        display: inline-flex; align-items: center; gap: 5px;
        padding: 2px 6px; border-radius: 2px;
        background: rgba(8, 14, 20, 0.56);
        font-family: 'SF Mono', 'Menlo', monospace; font-size: 9.5px;
        font-weight: 600; letter-spacing: 0.08em; white-space: nowrap;
        text-shadow: 0 1px 4px rgba(0,0,0,0.95);
      }
      .mp-cm-dist { font-size: 8.5px; opacity: 0.86; font-weight: 400; }

      .mp-surge-banner {
        padding: 6px 18px;
        background: rgba(135, 34, 26, 0.86);
        border: 1px solid rgba(255, 138, 118, 0.78);
        color: #fff2ee; font-family: 'SF Mono', 'Menlo', monospace;
        font-size: 10.5px; font-weight: 600; letter-spacing: 0.16em;
        text-shadow: 0 1px 6px rgba(0,0,0,0.8);
      }
      .mp-surge-banner.safe {
        background: rgba(16, 78, 58, 0.78);
        border-color: rgba(82, 235, 174, 0.75);
        color: #d6fff0;
      }

      /* TIMER & EARTH YEARS */
      .mp-timer-card { top: 20px; right: 24px; min-width: 214px; text-align: right; }
      .mp-timer-card.danger { border-color: rgba(255, 92, 74, 0.72); }
      .mp-timer-val {
        font-family: 'SF Mono', 'Menlo', monospace;
        font-size: 26px; font-weight: 500; letter-spacing: 0.08em; color: #f6f9fc;
        font-variant-numeric: tabular-nums;
      }
      .mp-timer-card.danger .mp-timer-val { color: #ff7766; }
      .mp-earth-row {
        display: flex; justify-content: space-between; align-items: baseline; gap: 12px;
        margin-top: 5px; padding: 4px 0; border-top: 1px solid rgba(255,255,255,0.10);
        border-bottom: 1px solid rgba(255,255,255,0.10);
        font-family: 'SF Mono', 'Menlo', monospace; font-size: 10px;
      }
      #mp-earth-years { color: #ffd180; letter-spacing: 0.08em; font-variant-numeric: tabular-nums; }
      .mp-wave-meta {
        display: flex; justify-content: flex-end; gap: 14px; margin-top: 6px;
        font-family: 'SF Mono', 'Menlo', monospace; font-size: 10px;
      }
      .mp-k { color: rgba(182, 200, 214, 0.72); letter-spacing: 0.14em; }

      /* UTILITY PILLS */
      .mp-util-row {
        position: fixed; top: 20px; left: 24px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; max-width: 34vw;
      }
      .mp-pill-btn {
        pointer-events: auto; cursor: pointer;
        background: rgba(11, 19, 26, 0.74);
        border: 1px solid rgba(215, 230, 240, 0.26);
        color: #dce6ee; font-family: 'SF Mono', 'Menlo', monospace;
        font-size: 9px; letter-spacing: 0.16em; padding: 6px 11px;
      }
      .mp-tact-pill {
        background: rgba(10, 18, 25, 0.72);
        border: 1px solid rgba(180, 210, 230, 0.24);
        color: rgba(200, 218, 230, 0.80); font-family: 'SF Mono', 'Menlo', monospace;
        font-size: 9px; letter-spacing: 0.14em; padding: 6px 10px;
      }
      .mp-tact-pill.ready { border-color: rgba(90, 218, 255, 0.58); color: #8be6ff; }
      .mp-tact-pill.active {
        background: rgba(20, 74, 58, 0.86); border-color: rgba(74, 235, 168, 0.82); color: #8dffcf;
      }
      .mp-carried-pill {
        background: rgba(24, 38, 50, 0.86);
        border: 1px solid rgba(255, 200, 100, 0.62);
        color: #ffd98a; font-family: 'SF Mono', 'Menlo', monospace;
        font-size: 9.5px; letter-spacing: 0.14em; padding: 6px 11px;
      }

      /* SYSTEMS */
      .mp-systems-card { bottom: 24px; left: 24px; width: 276px; }
      .mp-sys-row {
        display: grid; grid-template-columns: 10px 76px 1fr auto; align-items: center;
        gap: 6px; padding: 3px 0;
        font-family: 'SF Mono', 'Menlo', monospace; font-size: 10px; letter-spacing: 0.06em;
      }
      .mp-sys-dot {
        width: 6px; height: 6px; border-radius: 50%;
        background: rgba(255,255,255,0.22);
      }
      .mp-sys-row.scattered .mp-sys-dot { background: var(--acc); box-shadow: 0 0 8px var(--acc); }
      .mp-sys-row.carried .mp-sys-dot { background: #ffd166; box-shadow: 0 0 8px #ffd166; }
      .mp-sys-row.installed .mp-sys-dot { background: #38e59b; box-shadow: 0 0 8px #38e59b; }
      .mp-sys-trait { color: rgba(164, 198, 218, 0.68); font-size: 8.5px; letter-spacing: 0.08em; }
      .mp-sys-state { font-size: 8.5px; color: rgba(255, 118, 98, 0.85); }
      .mp-sys-row.carried .mp-sys-state { color: #ffd166; }
      .mp-sys-row.installed .mp-sys-state { color: #38e59b; }

      .mp-stamina-wrap { margin-top: 10px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,0.12); }
      .mp-bar-row { display: flex; justify-content: space-between; }
      .mp-stamina-wrap .mp-k { font-size: 8.5px; font-family: 'SF Mono', 'Menlo', monospace; color: rgba(218, 232, 242, 0.88); }
      .mp-stamina-track {
        height: 4px; background: rgba(255,255,255,0.14); margin-top: 4px; overflow: hidden;
      }
      #mp-stamina-fill {
        height: 100%; width: 100%; background: linear-gradient(90deg, #58d4ff, #d4f4ff);
        transition: width 0.08s linear;
      }
      #mp-dash-fill {
        height: 100%; width: 100%; background: linear-gradient(90deg, #ff9e44, #ffe08a);
        transition: width 0.08s linear;
      }

      /* IGNITER THERMAL & WELD MINIGAME & SPOOL */
      .mp-heat-wrap, .mp-weld-wrap, .mp-spool-wrap {
        position: fixed; bottom: 178px; left: 50%; transform: translateX(-50%);
        width: 340px; padding: 10px 16px;
        background: rgba(10, 18, 25, 0.86);
        border: 1px solid rgba(215, 234, 248, 0.36);
        font-family: 'SF Mono', 'Menlo', monospace;
      }
      .mp-heat-hdr, .mp-weld-hdr {
        display: flex; justify-content: space-between; align-items: center;
        font-size: 9.5px; letter-spacing: 0.14em; color: #e4f2fb; margin-bottom: 7px;
      }
      .mp-heat-hint, .mp-weld-hint { color: #ffd180; font-size: 8.5px; letter-spacing: 0.1em; }
      .mp-heat-track, .mp-spool-track {
        height: 7px; background: rgba(255,255,255,0.14); overflow: hidden;
      }
      #mp-heat-fill {
        height: 100%; width: 0%; background: linear-gradient(90deg, #ffb74d, #ff5238);
      }
      #mp-spool-fill {
        height: 100%; width: 0%; background: linear-gradient(90deg, #42b8ff, #d6f6ff);
      }
      .mp-weld-track {
        position: relative; height: 14px; background: rgba(255,255,255,0.12);
        border: 1px solid rgba(255,255,255,0.22); overflow: hidden;
      }
      .mp-weld-zone {
        position: absolute; top: 0; bottom: 0;
        background: linear-gradient(90deg, rgba(64, 224, 208, 0.35), rgba(255, 214, 102, 0.72), rgba(64, 224, 208, 0.35));
        border-left: 1px solid #ffd166; border-right: 1px solid #ffd166;
      }
      .mp-weld-needle {
        position: absolute; top: -2px; bottom: -2px; width: 4px;
        background: #ffffff; box-shadow: 0 0 10px #7ce8ff;
        transform: translateX(-50%);
      }
      .mp-weld-feedback {
        margin-top: 6px; min-height: 13px; text-align: center;
        font-size: 10px; font-weight: 700; letter-spacing: 0.18em;
      }
      .mp-weld-feedback.perfect { color: #4ef0a8; }
      .mp-weld-feedback.miss { color: #ff7e6b; }

      /* PROMPT + REPAIR RING */
      .mp-prompt-wrap {
        position: fixed; bottom: 104px; left: 50%; transform: translateX(-50%);
        display: flex; align-items: center; gap: 14px;
        background: rgba(10, 18, 25, 0.82);
        border: 1px solid rgba(220, 236, 248, 0.36);
        padding: 10px 20px 10px 12px;
      }
      .mp-ring { width: 42px; height: 42px; transform: rotate(-90deg); }
      .mp-ring-bg { fill: none; stroke: rgba(255,255,255,0.16); stroke-width: 4; }
      .mp-ring-fg { fill: none; stroke: #ffd166; stroke-width: 4; stroke-linecap: round; }
      #mp-prompt-main {
        font-family: 'SF Mono', 'Menlo', monospace; font-size: 12px;
        letter-spacing: 0.16em; color: #f6f9fc;
      }
      #mp-prompt-sub {
        font-family: 'SF Mono', 'Menlo', monospace; font-size: 9px;
        letter-spacing: 0.12em; color: rgba(200, 218, 230, 0.78); margin-top: 3px;
      }

      /* SUBTITLE */
      .mp-subtitle {
        position: fixed; bottom: 32px; left: 50%; transform: translateX(-50%);
        font-family: 'SF Mono', 'Menlo', monospace; font-size: 11px;
        letter-spacing: 0.14em; color: rgba(246, 250, 252, 0.96);
        background: rgba(8, 14, 20, 0.72);
        padding: 6px 16px; border-radius: 2px;
        text-shadow: 0 1px 6px rgba(0,0,0,0.9);
        max-width: 62vw; text-align: center;
      }

      /* TELEMETRY */
      .mp-telemetry {
        position: fixed; bottom: 24px; right: 24px;
        font-family: 'SF Mono', 'Menlo', monospace; font-size: 10px;
        color: rgba(220, 236, 246, 0.78);
        background: rgba(10, 18, 25, 0.56); padding: 6px 10px;
        border: 1px solid rgba(255,255,255,0.14);
      }

      /* DURATION CONTROL */
      .mp-dur-panel {
        margin-top: 16px; padding: 12px 14px; max-width: 470px;
        background: rgba(12, 21, 29, 0.64); backdrop-filter: blur(8px);
        border: 1px solid rgba(215, 230, 240, 0.24);
        pointer-events: auto;
      }
      .mp-dur-hdr {
        display: flex; justify-content: space-between; align-items: baseline;
        font-family: 'SF Mono', 'Menlo', monospace; font-size: 10px; letter-spacing: 0.2em;
        margin-bottom: 9px;
      }
      .mp-dur-label { color: rgba(196, 214, 228, 0.80); }
      .mp-dur-readout { color: #ffd180; font-size: 13px; font-weight: 600; letter-spacing: 0.12em; font-variant-numeric: tabular-nums; }
      .mp-dur-row {
        display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
      }
      .mp-dur-presets {
        display: inline-flex; border: 1px solid rgba(255,255,255,0.24);
        background: rgba(8, 15, 22, 0.56);
      }
      .mp-dur-btn {
        border: none; background: transparent; color: rgba(215, 228, 238, 0.76);
        font-family: 'SF Mono', 'Menlo', monospace; font-size: 10px; letter-spacing: 0.14em;
        padding: 7px 10px; cursor: pointer; transition: all 0.15s ease;
      }
      .mp-dur-btn:hover { color: #fff; background: rgba(255,255,255,0.08); }
      .mp-dur-btn.active { background: rgba(242, 248, 252, 0.92); color: #0c161e; font-weight: 700; }
      .mp-dur-slider {
        flex: 1; min-width: 140px; accent-color: #ffd180; cursor: pointer;
      }

      /* PAUSE OVERLAY */
      .mp-pause-overlay {
        display: flex; align-items: center; justify-content: center;
        background: rgba(8, 14, 20, 0.52); backdrop-filter: blur(4px);
        pointer-events: auto; z-index: 20;
      }
      .mp-pause-box {
        text-align: center; padding: 36px 46px; min-width: min(460px, 90vw);
        background: rgba(11, 20, 28, 0.88);
        border: 1px solid rgba(220, 236, 248, 0.30);
      }
      .mp-pause-title {
        font-size: 34px; font-weight: 300; letter-spacing: 0.28em; margin: 10px 0 8px;
        color: #f4f8fb;
      }
      .mp-pause-meta {
        font-family: 'SF Mono', 'Menlo', monospace; font-size: 11px; letter-spacing: 0.16em;
        color: rgba(206, 224, 236, 0.82); margin-bottom: 16px; font-variant-numeric: tabular-nums;
      }
      .mp-pause-box .mp-dur-panel {
        margin: 0 auto 12px; text-align: left;
      }
      .mp-pause-box .mp-wave-panel {
        margin-bottom: 12px;
      }
      .mp-tune-panel {
        display: grid; grid-template-columns: 1fr 1fr; gap: 12px 16px;
      }
      .mp-tune-item { display: flex; flex-direction: column; }
      .mp-tune-item .mp-dur-hdr { margin-bottom: 5px; gap: 8px; }
      .mp-tune-item .mp-dur-slider { min-width: 100px; width: 100%; }
      .mp-tune-compact {
        width: 268px; margin-top: 4px; padding: 9px 11px;
        grid-template-columns: 1fr; gap: 8px;
        background: rgba(10, 18, 25, 0.72);
        border: 1px solid rgba(215, 230, 240, 0.22);
        pointer-events: auto;
      }
      .mp-tune-compact .mp-dur-hdr { font-size: 9px; letter-spacing: 0.14em; margin-bottom: 3px; }
      .mp-tune-compact .mp-dur-readout { font-size: 11px; }
      .mp-pause-box .mp-tune-panel {
        margin-bottom: 22px;
      }
      .mp-pause-actions {
        display: flex; justify-content: center; flex-wrap: wrap; gap: 12px;
      }
      .mp-btn-secondary {
        border: 1px solid rgba(215, 230, 240, 0.34);
        background: rgba(15, 25, 34, 0.52);
        color: #dce6ee; font-family: 'SF Mono', 'Menlo', monospace;
        font-size: 11px; letter-spacing: 0.22em; padding: 13px 20px;
        cursor: pointer; transition: all 0.2s ease;
      }
      .mp-btn-secondary:hover {
        background: rgba(220, 236, 248, 0.16); color: #fff; border-color: rgba(255,255,255,0.68);
      }

      /* END SCREEN */
      .mp-end-overlay {
        display: flex; align-items: center; justify-content: center;
        background: rgba(8, 14, 20, 0.26); backdrop-filter: blur(1.5px);
        pointer-events: auto;
      }
      .mp-end-box {
        text-align: center; padding: 44px 56px;
        background: rgba(12, 22, 30, 0.80);
        border: 1px solid rgba(220, 236, 248, 0.28);
      }
      .mp-end-title {
        font-size: 38px; font-weight: 300; letter-spacing: 0.24em; margin: 12px 0;
      }
      .mp-end-sub {
        font-size: 13px; color: rgba(215, 228, 236, 0.85); margin-bottom: 22px;
      }
      .mp-end-stats {
        display: flex; flex-wrap: wrap; justify-content: center; gap: 22px; margin-bottom: 28px;
        font-family: 'SF Mono', 'Menlo', monospace; font-size: 11px; color: #dbe8f2;
      }
      .mp-rank-badge { color: #ffd166; font-size: 15px; }

      /* TOUCH & MOBILE/TABLET ADAPTATIONS */
      .mp-controls-touch { display: none; }
      .mp-title-settings-btn {
        display: none;
        border: 1px solid rgba(255,255,255,0.28);
        background: rgba(14, 22, 30, 0.56);
        backdrop-filter: blur(8px);
      }
      .mp-sys-toggle-btn {
        display: none;
        align-items: center;
        gap: 7px;
      }
      .mp-sys-toggle-btn.active {
        border-color: rgba(125, 240, 184, 0.78);
        color: #caffea;
        background: rgba(16, 48, 38, 0.84);
      }
      .mp-sys-toggle-dots {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .mp-mini-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: rgba(255, 255, 255, 0.25);
      }
      .mp-mini-dot.scattered { background: var(--acc); box-shadow: 0 0 6px var(--acc); }
      .mp-mini-dot.carried { background: #ffd166; box-shadow: 0 0 6px #ffd166; }
      .mp-mini-dot.installed { background: #38e59b; box-shadow: 0 0 6px #38e59b; }

      .mp-touch-o2-wrap {
        display: none;
        align-items: center;
        gap: 6px;
        background: rgba(10, 18, 25, 0.72);
        border: 1px solid rgba(215, 230, 240, 0.22);
        padding: 5px 8px;
        font-family: 'SF Mono', 'Menlo', monospace;
        font-size: 8.5px;
      }
      .mp-touch-o2-track {
        width: 64px;
        height: 5px;
        background: rgba(255, 255, 255, 0.16);
        overflow: hidden;
      }
      #mp-touch-o2-fill {
        height: 100%;
        width: 100%;
        background: linear-gradient(90deg, #58d4ff, #d4f4ff);
        transition: width 0.08s linear;
      }

      /* Active Touch Mode (Phones & Tablets) */
      html.mp-touch-active .mp-controls-desktop { display: none; }
      html.mp-touch-active .mp-controls-touch { display: flex; }
      html.mp-touch-active .mp-kb-only,
      html.mp-touch-active #mp-sonar-pill,
      html.mp-touch-active #mp-brace-pill,
      html.mp-touch-active .mp-wire-hud-btn { display: none !important; }
      html.mp-touch-active .mp-tune-compact { display: none !important; }
      html.mp-touch-active .mp-sys-toggle-btn { display: inline-flex; }
      html.mp-touch-active .mp-touch-o2-wrap { display: inline-flex; }
      html.mp-touch-active .mp-pill-btn {
        min-height: 34px;
        padding: 7px 11px;
        font-size: 9.5px;
      }
      html.mp-touch-active .mp-systems-card {
        display: none;
        top: calc(max(12px, env(safe-area-inset-top, 0px)) + 84px);
        left: max(12px, env(safe-area-inset-left, 0px));
        bottom: auto;
        width: min(268px, calc(100vw - 24px));
        z-index: 16;
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
      }
      html.mp-touch-active .mp-systems-card.open {
        display: block;
      }
      html.mp-touch-active .mp-weld-wrap,
      html.mp-touch-active .mp-prompt-wrap {
        pointer-events: auto;
        cursor: pointer;
        touch-action: none;
      }
      html.mp-touch-active .mp-weld-wrap {
        border-color: rgba(255, 209, 102, 0.72);
        box-shadow: 0 0 22px rgba(255, 209, 102, 0.18);
      }
      html.mp-touch-active .mp-subtitle {
        top: calc(max(12px, env(safe-area-inset-top, 0px)) + 116px);
        bottom: auto;
        max-width: min(520px, 86vw);
        font-size: 10px;
        padding: 5px 12px;
      }
      html.mp-touch-active .mp-prompt-wrap {
        bottom: calc(max(16px, env(safe-area-inset-bottom, 0px)) + 20px);
        max-width: min(320px, calc(100vw - 32px));
        padding: 8px 14px 8px 10px;
      }
      html.mp-touch-active .mp-heat-wrap,
      html.mp-touch-active .mp-weld-wrap,
      html.mp-touch-active .mp-spool-wrap {
        bottom: calc(max(16px, env(safe-area-inset-bottom, 0px)) + 98px);
        width: min(320px, calc(100vw - 32px));
      }

      /* Safe-area defaults & scrollable modals */
      #mp-title {
        padding:
          max(28px, calc(env(safe-area-inset-top, 0px) + 18px))
          max(36px, calc(env(safe-area-inset-right, 0px) + 20px))
          max(28px, calc(env(safe-area-inset-bottom, 0px) + 18px))
          max(36px, calc(env(safe-area-inset-left, 0px) + 20px));
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
        touch-action: pan-y;
        pointer-events: auto;
      }
      .mp-cta-row { flex-wrap: wrap; gap: 12px; }
      .mp-pause-box,
      .mp-end-box {
        max-height: calc(100dvh - 24px);
        max-width: calc(100vw - 24px);
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
        touch-action: pan-y;
      }

      /* Tablet & narrow desktop (<= 1024px) */
      @media (max-width: 1024px) {
        .mp-util-row {
          top: max(12px, env(safe-area-inset-top, 0px));
          left: max(12px, env(safe-area-inset-left, 0px));
          max-width: 27vw;
          gap: 6px;
        }
        .mp-timer-card {
          top: max(12px, env(safe-area-inset-top, 0px));
          right: max(12px, env(safe-area-inset-right, 0px));
          min-width: 176px;
          padding: 9px 12px;
        }
        .mp-timer-val { font-size: 22px; }
        .mp-compass-wrap {
          top: max(12px, env(safe-area-inset-top, 0px));
          width: min(400px, 40vw);
        }
      }

      /* Portrait Phones & Narrow Screens (<= 767px) */
      @media (max-width: 767px) {
        #mp-title {
          padding:
            max(18px, calc(env(safe-area-inset-top, 0px) + 12px))
            max(18px, calc(env(safe-area-inset-right, 0px) + 14px))
            max(22px, calc(env(safe-area-inset-bottom, 0px) + 14px))
            max(18px, calc(env(safe-area-inset-left, 0px) + 14px));
          gap: 16px;
        }
        .mp-eyebrow { font-size: 9px; letter-spacing: 0.16em; }
        .mp-h1 { font-size: clamp(28px, 9vw, 44px); letter-spacing: 0.14em; }
        .mp-sub { font-size: 11px; letter-spacing: 0.34em; margin-top: 4px; }
        .mp-brief { margin-top: 10px; font-size: 12px; line-height: 1.5; }
        .mp-btn-primary { padding: 12px 22px; font-size: 11px; letter-spacing: 0.2em; }
        .mp-title-settings-btn { display: inline-flex; }
        .mp-title-settings-wrap { display: none; }
        .mp-title-settings-wrap.open { display: block; }
        .mp-tune-panel { grid-template-columns: 1fr; gap: 10px; }

        /* Top bar split cleanly so compass never overlaps timer or buttons */
        .mp-util-row {
          top: max(8px, env(safe-area-inset-top, 0px));
          left: max(10px, env(safe-area-inset-left, 0px));
          max-width: calc(100vw - 172px);
          gap: 4px;
        }
        html.mp-touch-active .mp-pill-btn {
          min-height: 28px;
          padding: 4px 7px;
          font-size: 8.5px;
          letter-spacing: 0.08em;
        }
        html.mp-touch-active .mp-touch-o2-wrap {
          padding: 4px 6px;
          gap: 4px;
        }
        html.mp-touch-active .mp-touch-o2-track {
          width: 42px;
        }
        html.mp-touch-active .mp-carried-pill {
          position: fixed;
          top: calc(max(8px, env(safe-area-inset-top, 0px)) + 144px);
          left: 50%;
          transform: translateX(-50%);
          padding: 3px 9px;
          font-size: 8.5px;
          white-space: nowrap;
          z-index: 12;
        }
        .mp-wire-hud-btn { display: none; }
        .mp-timer-card {
          top: max(8px, env(safe-area-inset-top, 0px));
          right: max(10px, env(safe-area-inset-right, 0px));
          min-width: 124px;
          max-width: 158px;
          padding: 6px 8px;
        }
        .mp-timer-card .mp-card-label { font-size: 7px; letter-spacing: 0.12em; margin-bottom: 2px; }
        .mp-timer-val { font-size: 16px; }
        .mp-earth-row { font-size: 7.5px; gap: 4px; margin-top: 3px; padding: 2px 0; }
        .mp-earth-row .mp-k { letter-spacing: 0.06em; }
        .mp-wave-meta { font-size: 8px; gap: 6px; margin-top: 3px; }

        .mp-compass-wrap {
          top: calc(max(8px, env(safe-area-inset-top, 0px)) + 88px);
          width: calc(100vw - 20px);
          gap: 5px;
        }
        .mp-compass-bar { height: 48px; }
        .mp-cm { font-size: 8.5px; padding: 1px 5px; }
        .mp-surge-banner { font-size: 9px; letter-spacing: 0.1em; padding: 5px 10px; text-align: center; }

        html.mp-touch-active .mp-systems-card {
          top: calc(max(8px, env(safe-area-inset-top, 0px)) + 144px);
        }
        html.mp-touch-active .mp-subtitle {
          top: calc(max(8px, env(safe-area-inset-top, 0px)) + 172px);
          max-width: calc(100vw - 24px);
          font-size: 9.5px;
        }
        /* Keep prompts & weld bar clear above bottom joystick + action buttons on portrait phones */
        html.mp-touch-active .mp-prompt-wrap {
          bottom: calc(max(12px, env(safe-area-inset-bottom, 0px)) + 216px);
          width: calc(100vw - 28px);
        }
        html.mp-touch-active .mp-heat-wrap,
        html.mp-touch-active .mp-weld-wrap,
        html.mp-touch-active .mp-spool-wrap {
          bottom: calc(max(12px, env(safe-area-inset-bottom, 0px)) + 286px);
          width: calc(100vw - 28px);
        }

        .mp-pause-box { padding: 20px 18px; min-width: min(360px, calc(100vw - 24px)); }
        .mp-pause-title { font-size: 24px; margin: 6px 0; }
        .mp-end-box { padding: 26px 20px; }
        .mp-end-title { font-size: 26px; }
      }

      /* Landscape Phones (short viewport height <= 500px) */
      @media (max-height: 500px) {
        #mp-title {
          padding:
            max(12px, env(safe-area-inset-top, 0px))
            max(20px, env(safe-area-inset-right, 0px))
            max(14px, env(safe-area-inset-bottom, 0px))
            max(20px, env(safe-area-inset-left, 0px));
          justify-content: flex-start;
          gap: 10px;
        }
        .mp-h1 { font-size: 30px; }
        .mp-sub { font-size: 11px; margin-top: 2px; }
        .mp-brief { margin-top: 6px; font-size: 11.5px; line-height: 1.4; }
        .mp-cta-row { margin-top: 10px; }
        .mp-btn-primary { padding: 10px 20px; font-size: 11px; }
        .mp-title-settings-btn { display: inline-flex; }
        .mp-title-settings-wrap { display: none; }
        .mp-title-settings-wrap.open { display: block; }
        .mp-controls-strip { margin-top: 10px; gap: 8px 12px; font-size: 8.5px; }

        .mp-util-row {
          top: max(6px, env(safe-area-inset-top, 0px));
          left: max(10px, env(safe-area-inset-left, 0px));
          max-width: 34vw;
          gap: 5px;
        }
        .mp-wire-hud-btn { display: none; }
        .mp-compass-wrap {
          top: max(6px, env(safe-area-inset-top, 0px));
          width: min(320px, 38vw);
          gap: 4px;
        }
        .mp-compass-bar { height: 42px; }
        .mp-timer-card {
          top: max(6px, env(safe-area-inset-top, 0px));
          right: max(10px, env(safe-area-inset-right, 0px));
          min-width: 132px;
          padding: 6px 9px;
        }
        .mp-timer-card .mp-card-label { display: none; }
        .mp-timer-val { font-size: 17px; }
        .mp-earth-row { font-size: 8.5px; margin-top: 2px; padding: 2px 0; }
        .mp-wave-meta { font-size: 8.5px; margin-top: 2px; gap: 8px; }

        html.mp-touch-active .mp-systems-card {
          top: calc(max(6px, env(safe-area-inset-top, 0px)) + 52px);
          padding: 8px 10px;
          width: 236px;
        }
        html.mp-touch-active .mp-subtitle {
          top: calc(max(6px, env(safe-area-inset-top, 0px)) + 68px);
          max-width: 48vw;
          font-size: 9px;
          padding: 4px 10px;
        }
        html.mp-touch-active .mp-prompt-wrap {
          bottom: max(10px, env(safe-area-inset-bottom, 0px));
          max-width: min(290px, 44vw);
          padding: 6px 12px 6px 8px;
        }
        html.mp-touch-active .mp-ring { width: 32px; height: 32px; }
        html.mp-touch-active #mp-prompt-main { font-size: 10.5px; }
        html.mp-touch-active #mp-prompt-sub { font-size: 8px; }
        html.mp-touch-active .mp-heat-wrap,
        html.mp-touch-active .mp-weld-wrap,
        html.mp-touch-active .mp-spool-wrap {
          bottom: calc(max(10px, env(safe-area-inset-bottom, 0px)) + 68px);
          width: min(300px, 46vw);
          padding: 7px 11px;
        }

        .mp-pause-box { padding: 16px 20px; }
        .mp-pause-title { font-size: 22px; margin: 4px 0; }
        .mp-pause-meta { margin-bottom: 10px; }
        .mp-dur-panel { padding: 8px 10px; margin-top: 8px; }
        .mp-end-box { padding: 18px 24px; }
        .mp-end-title { font-size: 24px; margin: 6px 0; }
        .mp-end-sub { margin-bottom: 12px; }
        .mp-end-stats { gap: 12px; margin-bottom: 14px; }
      }
    `;
    document.head.appendChild(style);
  }

  public update(s: HudState): void {
    if (s.missionDuration !== this.lastDuration) {
      this.lastDuration = s.missionDuration;
      const label = formatDurationClock(s.missionDuration);
      for (const el of this.durationReadouts) el.textContent = label;
      for (const slider of this.durationSliders) {
        if (Number(slider.value) !== Math.round(s.missionDuration)) {
          slider.value = String(Math.round(s.missionDuration));
        }
      }
      for (const btn of this.durationPresetBtns) {
        btn.classList.toggle('active', Number(btn.dataset.dur) === Math.round(s.missionDuration));
      }
    }

    if (Math.abs(s.waveDeform - this.lastDeform) > 0.001) {
      this.lastDeform = s.waveDeform;
      const label = `${s.waveDeform.toFixed(2)}x`;
      for (const el of this.deformReadouts) el.textContent = label;
      for (const slider of this.deformSliders) {
        if (Math.abs(Number(slider.value) - s.waveDeform) > 0.001) {
          slider.value = s.waveDeform.toFixed(2);
        }
      }
    }

    if (Math.abs(s.waveIrregularity - this.lastIrreg) > 0.001) {
      this.lastIrreg = s.waveIrregularity;
      const label = `${s.waveIrregularity.toFixed(2)}x`;
      for (const el of this.irregReadouts) el.textContent = label;
      for (const slider of this.irregSliders) {
        if (Math.abs(Number(slider.value) - s.waveIrregularity) > 0.001) {
          slider.value = s.waveIrregularity.toFixed(2);
        }
      }
    }

    if (s.baseWaveHeight !== this.lastWaveHeight) {
      this.lastWaveHeight = s.baseWaveHeight;
      const rounded = Math.round(s.baseWaveHeight);
      const label = `${rounded}m`;
      for (const el of this.waveHeightReadouts) el.textContent = label;
      for (const slider of this.waveHeightSliders) {
        if (Number(slider.value) !== rounded) {
          slider.value = String(rounded);
        }
      }
      for (const btn of this.waveHeightPresetBtns) {
        btn.classList.toggle('active', Number(btn.dataset.wave) === rounded);
      }
    }

    if (s.firstPerson !== this.lastFirstPerson || s.touchMode !== this.lastTouchMode) {
      this.viewBtnEl.textContent = s.touchMode
        ? s.firstPerson
          ? '1P'
          : '3P'
        : s.firstPerson
          ? '1P VIEW'
          : '3P VIEW';
    }
    if (s.touchMode !== this.lastTouchMode) {
      this.lastTouchMode = s.touchMode;
      this.heatHintEl.textContent = s.touchMode ? 'TAP QUENCH' : '[SPACE] DIP-QUENCH';
      this.weldHintEl.textContent = s.touchMode ? 'TAP BAR OR ARC LOCK IN GOLD ZONE' : 'TAP [SPACE] OR [CLICK] IN SWEET SPOT';
      this.spoolHintEl.textContent = s.touchMode ? 'HOLD FULL THRUST BELOW!' : 'HOLD [SPACE] / [W] — FULL THRUST!';
    }
    this.lastFirstPerson = s.firstPerson;

    if (s.touchModePref !== this.lastTouchPref) {
      this.lastTouchPref = s.touchModePref;
      for (const btn of this.touchPrefBtns) {
        btn.classList.toggle('active', btn.dataset.touch === s.touchModePref);
      }
    }

    if (Math.abs(s.touchSensitivity - this.lastTouchSens) > 0.001) {
      this.lastTouchSens = s.touchSensitivity;
      this.touchSensReadout.textContent = `${s.touchSensitivity.toFixed(2)}x`;
      if (Math.abs(Number(this.touchSensSlider.value) - s.touchSensitivity) > 0.001) {
        this.touchSensSlider.value = s.touchSensitivity.toFixed(2);
      }
    }

    const showPause = s.paused && (s.phase === 'playing' || s.phase === 'launching');
    this.pauseEl.style.display = showPause ? 'flex' : 'none';
    this.pauseBtnEl.textContent = s.touchMode
      ? showPause
        ? 'RESUME'
        : 'PAUSE'
      : showPause
        ? '[P] RESUME'
        : '[P] PAUSE';
    if (showPause) {
      const t = Math.max(0, s.timeRemaining);
      const mins = Math.floor(t / 60);
      const secs = Math.floor(t % 60);
      const cs = Math.floor((t % 1) * 100);
      const rem = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
      this.pauseMetaEl.textContent = `REMAINING ${rem}  //  SYSTEMS ${s.installedCount}/5`;
    }

    if (s.phase !== this.lastPhase) {
      this.lastPhase = s.phase;
      this.titleEl.style.display = s.phase === 'title' ? 'flex' : 'none';
      this.playingEl.style.display = s.phase === 'playing' || s.phase === 'launching' ? 'block' : 'none';
      this.endEl.style.display = s.phase === 'escaped' || s.phase === 'wiped_out' ? 'flex' : 'none';

      if (s.phase === 'escaped') {
        this.root.querySelector('#mp-end-eyebrow')!.textContent = 'RANGER 01 // ORBITAL INSERTION';
        this.endTitleEl.textContent = 'ESCAPED';
        this.endTitleEl.style.color = '#7df0b8';
        this.endSubEl.textContent = 'Cleared Miller’s gravity well ahead of the tidal surge.';
        this.endStatsEl.innerHTML = `
          <div>RANK <b class="mp-rank-badge">${s.missionRank}</b></div>
          <div>ELAPSED <b>${s.finalElapsed.toFixed(1)}s</b></div>
          <div>EARTH LOST <b>+${s.earthYearsLost.toFixed(2)} YRS</b></div>
          <div>PERFECT WELDS <b>${s.perfectWelds}</b></div>
          <div>SURGES HELD <b>${s.surgesSurvived}</b></div>
        `;
      } else if (s.phase === 'wiped_out') {
        this.root.querySelector('#mp-end-eyebrow')!.textContent = 'TELEMETRY LOST';
        this.endTitleEl.textContent = 'SIGNAL LOST';
        this.endTitleEl.style.color = '#ff7766';
        this.endSubEl.textContent = 'Tidal wall overran the landing site before ignition.';
        this.endStatsEl.innerHTML = `
          <div>SYSTEMS <b>${s.installedCount}/5</b></div>
          <div>EARTH LOST <b>+${s.earthYearsLost.toFixed(2)} YRS</b></div>
          <div>WALL HEIGHT <b>${Math.round(s.waveHeight)}m</b></div>
        `;
      }
    }

    if (s.quality !== this.lastQuality) {
      this.lastQuality = s.quality;
      this.root.querySelectorAll<HTMLButtonElement>('.mp-q-btn[data-q]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.q === s.quality);
      });
    }

    if (s.wireframe !== this.lastWireframe) {
      this.lastWireframe = s.wireframe;
      const wireLabel = s.wireframe ? 'WIREFRAME: ON' : 'WIREFRAME: OFF';
      for (const btn of this.wireBtns) {
        btn.textContent = wireLabel;
        btn.classList.toggle('active', s.wireframe);
      }
    }

    if (s.phase !== 'playing' && s.phase !== 'launching') return;

    // Timer format MM:SS.CC + Live Earth Years Lost!
    const t = Math.max(0, s.timeRemaining);
    const mins = Math.floor(t / 60);
    const secs = Math.floor(t % 60);
    const cs = Math.floor((t % 1) * 100);
    this.timerValEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
    this.earthYearsEl.textContent = `+${s.earthYearsLost.toFixed(2)} YRS`;
    this.timerCardEl.classList.toggle('danger', t < 60);
    this.waveDistEl.textContent = `${Math.round(s.waveDistance)}m`;
    this.waveHeightEl.textContent = `${Math.round(s.waveHeight)}m`;

    // Warning red vignette under low time or active surge
    const surgeUrgency = s.surgeDistance !== null && s.surgeDistance < 55 && !s.bracing && !s.sheltered ? 0.55 : 0;
    const warnAmt = Math.max(s.waveWarningLevel, surgeUrgency);
    this.warnVignetteEl.style.opacity = String(warnAmt * (0.4 + 0.35 * Math.sin(performance.now() * 0.008)));

    // Compass static flicker when carrying Bus Relay
    this.compassBarEl.style.filter = s.emStatic > 0.25 ? `contrast(1.3) opacity(${(1 - s.emStatic * 0.55).toFixed(2)})` : 'none';

    // Compass markers across 3 non-overlapping rows (part markers fade subtly unless sonar-locked!)
    const visible = s.markers
      .map((m) => ({ m, pct: 50 - (m.angleOffset / (Math.PI * 0.58)) * 48 }))
      .filter((x) => x.pct > 7 && x.pct < 93)
      .sort((a, b) => a.pct - b.pct);
    const placedLanes: number[][] = [[], [], []];
    let cmHtml = '';
    for (const item of visible) {
      let lane = 0;
      for (let l = 0; l < 3; l++) {
        if (!placedLanes[l].some((px) => Math.abs(px - item.pct) < 20.5)) {
          lane = l;
          break;
        }
        lane = l;
      }
      placedLanes[lane].push(item.pct);
      const topPx = lane === 0 ? 4 : lane === 1 ? 22 : 40;
      const op = item.m.kind === 'part' ? (0.38 + item.m.clarity * 0.62).toFixed(2) : '1';
      const distLabel = item.m.kind === 'part' && item.m.clarity < 0.25 ? '??m' : `${Math.round(item.m.distance)}m`;
      cmHtml += `<div class="mp-cm" style="left:${item.pct.toFixed(1)}%;top:${topPx}px;color:${item.m.color};opacity:${op};">
        <span>${item.m.label}</span>
        <span class="mp-cm-dist">${distLabel}</span>
      </div>`;
    }
      if (this.compassMarkersEl.innerHTML !== cmHtml) {
        this.compassMarkersEl.innerHTML = cmHtml;
      }

    // Precursor Surge Banner
    if (s.surgeWarning) {
      this.surgeBannerEl.style.display = 'block';
      const distTxt = s.surgeDistance !== null ? ` (${Math.round(s.surgeDistance)}m)` : '';
      const bannerTxt = s.touchMode ? s.surgeWarning.replace(/\[SPACE\]\s*/g, 'HOLD ') : s.surgeWarning;
      this.surgeBannerEl.textContent = `${bannerTxt}${distTxt}`;
      const isSafe = s.bracing || s.sheltered || s.surgeWarning.includes('SURVIVED') || s.surgeWarning.includes('DEFLECTED');
      this.surgeBannerEl.classList.toggle('safe', isSafe);
    } else {
      this.surgeBannerEl.style.display = 'none';
    }

    // Tactical Pills (Sonar + Mag-Lock / Sheltered)
    if (s.sonarCooldown <= 0.05) {
      this.sonarPillEl.textContent = '[F] SONAR READY';
      this.sonarPillEl.className = 'mp-tact-pill mp-kb-only ready';
    } else {
      this.sonarPillEl.textContent = `[F] SONAR ${s.sonarCooldown.toFixed(1)}s`;
      this.sonarPillEl.className = 'mp-tact-pill mp-kb-only';
    }

    if (s.bracing) {
      this.bracePillEl.textContent = 'MAG-LOCK ENGAGED';
      this.bracePillEl.className = 'mp-tact-pill mp-kb-only active';
    } else if (s.sheltered) {
      this.bracePillEl.textContent = 'SHELTERED (COVER)';
      this.bracePillEl.className = 'mp-tact-pill mp-kb-only active';
    } else {
      this.bracePillEl.textContent = '[SPACE] MAG-LOCK';
      this.bracePillEl.className = 'mp-tact-pill mp-kb-only';
    }

    // Systems rows & compact touch status dots
    this.sysToggleCountEl.textContent = `SYS ${s.installedCount}/5`;
    for (const part of s.parts) {
      const row = this.systemsListEl.querySelector(`[data-part="${part.id}"]`);
      if (row) {
        row.className = `mp-sys-row ${part.status}`;
        row.querySelector('.mp-sys-state')!.textContent =
          part.status === 'installed' ? 'ONLINE' : part.status === 'carried' ? 'CARRIED' : 'OFFLINE';
      }
      const miniDot = this.sysToggleDotsEl.querySelector(`[data-mini-part="${part.id}"]`);
      if (miniDot) {
        miniDot.className = `mp-mini-dot ${part.status}`;
      }
    }

    const o2Pct = `${Math.round(s.stamina * 100)}%`;
    this.staminaFillEl.style.width = o2Pct;
    this.touchO2FillEl.style.width = o2Pct;
    this.dashFillEl.style.width = `${Math.round(s.dashCharge * 100)}%`;
    this.muteBtnEl.textContent = s.touchMode ? (s.muted ? 'MUTED' : 'AUDIO') : s.muted ? 'AUDIO MUTED' : 'AUDIO ON';

    if (s.carriedPartId) {
      const def = PART_DEFINITIONS.find((d) => d.id === s.carriedPartId);
      this.carriedPillEl.style.display = 'block';
      this.carriedPillEl.textContent = def
        ? s.touchMode
          ? `CARRYING: ${def.shortName} (${def.traitTag})`
          : `CARRYING: ${def.shortName} (${def.traitTag}) — [Q] TOSS`
        : '';
    } else {
      this.carriedPillEl.style.display = 'none';
    }

    // Igniter Thermal Core Gauge
    if (s.carriedPartId === 'igniter' && !s.weldGame.active && s.phase === 'playing') {
      this.heatWrapEl.style.display = 'block';
      this.heatFillEl.style.width = `${Math.round(s.igniterHeat * 100)}%`;
    } else {
      this.heatWrapEl.style.display = 'none';
    }

    // Skill-Based Active Plasma Welding Minigame
    if (s.weldGame.active && s.phase === 'playing') {
      this.weldWrapEl.style.display = 'block';
      this.weldZoneEl.style.left = `${(s.weldGame.zoneStart * 100).toFixed(1)}%`;
      this.weldZoneEl.style.width = `${((s.weldGame.zoneEnd - s.weldGame.zoneStart) * 100).toFixed(1)}%`;
      this.weldNeedleEl.style.left = `${(s.weldGame.needle * 100).toFixed(1)}%`;
      this.weldFeedbackEl.textContent = s.weldGame.feedbackText ?? '';
      this.weldFeedbackEl.className = `mp-weld-feedback ${s.weldGame.feedbackKind ?? ''}`;
    } else {
      this.weldWrapEl.style.display = 'none';
    }

    // Interactive Launch Thrust Spool Bar
    if (s.phase === 'launching' && s.launchSpool < 0.99) {
      this.spoolWrapEl.style.display = 'block';
      this.spoolFillEl.style.width = `${Math.round(s.launchSpool * 100)}%`;
    } else {
      this.spoolWrapEl.style.display = 'none';
    }

    if (s.promptText && s.phase === 'playing') {
      this.promptWrapEl.style.display = 'flex';
      this.promptMainEl.textContent = s.promptText;
      this.promptSubEl.textContent = s.promptSubtext ?? '';
      const circ = 163.36;
      this.ringFgEl.style.strokeDashoffset = String(circ * (1 - s.repairProgress));
      this.ringFgEl.style.stroke = s.repairProgress > 0.01 ? '#38e59b' : '#ffd166';
    } else {
      this.promptWrapEl.style.display = 'none';
    }

    this.subtitleEl.textContent = s.subtitle ?? '';
    this.subtitleEl.style.display = s.subtitle ? 'block' : 'none';

    if (s.showTelemetry) {
      this.telemetryEl.style.display = 'block';
      this.telemetryEl.textContent = `${s.fps.toFixed(0)} FPS | ${s.frameTimeMs.toFixed(1)}ms | ${s.drawCalls} DC | ${(s.triangles / 1000).toFixed(0)}k TRI`;
    } else {
      this.telemetryEl.style.display = 'none';
    }
  }
}

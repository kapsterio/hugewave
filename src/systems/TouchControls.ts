import { HudState, InteractKind, TouchModePref } from '../types';

export type { TouchModePref };

export interface TouchControlsCallbacks {
  onLookDelta: (dx: number, dy: number) => void;
  onZoomDelta: (deltaY: number) => void;
  onInteractDown: () => void;
  onInteractUp: () => void;
  onBraceDown: () => void;
  onBraceUp: () => void;
  onQuench: () => void;
  onWeldStrike: () => void;
  onSonar: () => void;
  onDash: () => void;
  onToss: () => void;
  onModeChanged: (active: boolean) => void;
  onUserGesture: () => void;
}

const STORAGE_MODE_KEY = 'mp_touch_mode_pref';
const STORAGE_SENS_KEY = 'mp_touch_sensitivity';

function detectTouchCapable(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  return coarse || 'ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0;
}

function haptic(ms: number | number[]): void {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // Ignore on platforms without Vibration API (e.g. iOS Safari)
  }
}

function safePointerCapture(el: Element, pointerId: number): void {
  try {
    el.setPointerCapture?.(pointerId);
  } catch {
    // Synthetic or already-ended pointers can throw NotFoundError on setPointerCapture
  }
}

/**
 * Multi-touch virtual controls & camera gesture layer for phones and tablets.
 * Supports simultaneous left-thumb analog wading + sprint rim, right-side camera drag + 3P pinch zoom,
 * and context-aware tactical buttons (Interact/Cut/Weld/Launch, Mag-Lock/Quench/Arc-Lock, Dash, Sonar, Toss).
 */
export class TouchControls {
  public fwd = 0;
  public right = 0;
  public sprint = false;
  public interactHeld = false;
  public braceHeld = false;
  public dashHeld = false;
  public thrustHeld = false;

  private readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly cb: TouchControlsCallbacks;

  private containerEl!: HTMLElement;
  private joyZoneEl!: HTMLElement;
  private joyBaseEl!: HTMLElement;
  private joyKnobEl!: HTMLElement;
  private joySprintBadgeEl!: HTMLElement;
  private leftWeldBtnEl!: HTMLButtonElement;

  private actionClusterEl!: HTMLElement;
  private primaryBtnEl!: HTMLButtonElement;
  private primaryLabelEl!: HTMLElement;
  private primarySubEl!: HTMLElement;
  private primaryRingEl!: SVGCircleElement;
  private secondaryBtnEl!: HTMLButtonElement;
  private secondaryLabelEl!: HTMLElement;
  private dashBtnEl!: HTMLButtonElement;
  private dashFillEl!: HTMLElement;
  private sonarBtnEl!: HTMLButtonElement;
  private sonarLabelEl!: HTMLElement;
  private tossBtnEl!: HTMLButtonElement;
  private launchThrustBtnEl!: HTMLButtonElement;

  private detectedTouch: boolean;
  private pref: TouchModePref = 'auto';
  private active = false;
  private sensitivity = 1.0;

  private phase: HudState['phase'] = 'title';
  private paused = false;
  private firstPerson = true;
  private currentWeldActive = false;
  private currentQuenchReady = false;
  private currentInteractKind: InteractKind = 'none';

  // Pointer tracking for true multi-touch independence
  private joyPointerId: number | null = null;
  private joyCenterX = 0;
  private joyCenterY = 0;
  private joyMaxRadius = 52;

  private primaryPointerId: number | null = null;
  private secondaryPointerId: number | null = null;
  private dashPointerId: number | null = null;
  private thrustPointerId: number | null = null;

  private readonly lookPointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist: number | null = null;

  constructor(root: HTMLElement, canvas: HTMLCanvasElement, cb: TouchControlsCallbacks) {
    this.root = root;
    this.canvas = canvas;
    this.cb = cb;

    this.detectedTouch = detectTouchCapable();
    this.pref = this.loadPref();
    this.sensitivity = this.loadSensitivity();

    this.injectStyles();
    this.buildDom();
    this.bindEvents();

    this.recomputeActive(false);
  }

  private loadPref(): TouchModePref {
    try {
      const v = localStorage.getItem(STORAGE_MODE_KEY);
      if (v === 'auto' || v === 'on' || v === 'off') return v;
    } catch {
      // Ignore storage failures
    }
    return 'auto';
  }

  private loadSensitivity(): number {
    try {
      const v = Number(localStorage.getItem(STORAGE_SENS_KEY));
      if (Number.isFinite(v) && v >= 0.5 && v <= 2.2) return v;
    } catch {
      // Ignore storage failures
    }
    return 1.0;
  }

  public isActive(): boolean {
    return this.active;
  }

  public getPref(): TouchModePref {
    return this.pref;
  }

  public getSensitivity(): number {
    return this.sensitivity;
  }

  public setPref(pref: TouchModePref): void {
    this.pref = pref;
    try {
      localStorage.setItem(STORAGE_MODE_KEY, pref);
    } catch {
      // Ignore
    }
    this.recomputeActive(true);
  }

  public setForceActive(enabled: boolean): void {
    this.setPref(enabled ? 'on' : 'off');
  }

  public setSensitivity(val: number): void {
    this.sensitivity = Math.max(0.5, Math.min(2.2, Math.round(val * 20) / 20));
    try {
      localStorage.setItem(STORAGE_SENS_KEY, String(this.sensitivity));
    } catch {
      // Ignore
    }
  }

  private recomputeActive(notify: boolean): void {
    const next = this.pref === 'on' ? true : this.pref === 'off' ? false : this.detectedTouch;
    const changed = next !== this.active;
    this.active = next;
    document.documentElement.classList.toggle('mp-touch-active', this.active);
    this.syncVisibility();
    if (!this.active) {
      this.resetInputs();
    }
    if (notify && changed) {
      this.cb.onModeChanged(this.active);
    }
  }

  public resetInputs(): void {
    this.fwd = 0;
    this.right = 0;
    this.sprint = false;
    if (this.interactHeld) {
      this.interactHeld = false;
      this.cb.onInteractUp();
    }
    if (this.braceHeld) {
      this.braceHeld = false;
      this.cb.onBraceUp();
    }
    this.dashHeld = false;
    this.thrustHeld = false;

    this.joyPointerId = null;
    this.primaryPointerId = null;
    this.secondaryPointerId = null;
    this.dashPointerId = null;
    this.thrustPointerId = null;
    this.lookPointers.clear();
    this.lastPinchDist = null;

    this.joyBaseEl.classList.remove('active', 'sprinting');
    this.joyBaseEl.style.transform = '';
    this.joyKnobEl.style.transform = 'translate3d(0px, 0px, 0px)';
    this.joySprintBadgeEl.classList.remove('visible');
    this.primaryBtnEl.classList.remove('pressed');
    this.secondaryBtnEl.classList.remove('pressed');
    this.dashBtnEl.classList.remove('pressed');
    this.launchThrustBtnEl.classList.remove('pressed');
  }

  public syncState(s: HudState): void {
    const phaseChanged = s.phase !== this.phase || s.paused !== this.paused;
    this.phase = s.phase;
    this.paused = s.paused;
    this.firstPerson = s.firstPerson;

    if (phaseChanged) {
      if (s.paused || (s.phase !== 'playing' && s.phase !== 'launching')) {
        this.resetInputs();
      }
      this.syncVisibility();
    }

    if (!this.active || s.paused || (s.phase !== 'playing' && s.phase !== 'launching')) return;

    const isLaunching = s.phase === 'launching';
    this.joyZoneEl.style.display = isLaunching ? 'none' : 'block';
    this.actionClusterEl.style.display = isLaunching ? 'none' : 'block';
    this.launchThrustBtnEl.style.display = isLaunching && s.launchSpool < 0.99 ? 'flex' : 'none';

    if (isLaunching) return;

    // 1. Left-thumb welding Arc-Lock takeover (player is stationary while welding!)
    this.currentWeldActive = s.weldGame.active;
    this.leftWeldBtnEl.style.display = s.weldGame.active ? 'flex' : 'none';
    this.joyBaseEl.style.opacity = s.weldGame.active ? '0.2' : '1';

    // 2. Primary Context Action Button
    this.currentInteractKind = s.interactKind;
    let pLabel = 'ACT';
    let pSub = '';
    let pTone = 'idle';
    if (s.interactKind === 'pickup') {
      pLabel = 'PICK UP';
      pSub = 'TAP';
      pTone = 'ready';
    } else if (s.interactKind === 'cut') {
      pLabel = s.repairProgress > 0.01 ? 'CUTTING' : 'CUT';
      pSub = 'HOLD';
      pTone = 'warn';
    } else if (s.interactKind === 'weld') {
      pLabel = s.repairProgress > 0.01 ? 'WELDING' : 'WELD';
      pSub = 'HOLD';
      pTone = 'ready';
    } else if (s.interactKind === 'launch') {
      pLabel = 'LAUNCH';
      pSub = 'BOARD';
      pTone = 'launch';
    } else if (s.interactKind === 'override') {
      pLabel = 'OVERRIDE';
      pSub = '4/5';
      pTone = 'launch';
    }
    this.primaryLabelEl.textContent = pLabel;
    this.primarySubEl.textContent = pSub;
    this.primaryBtnEl.dataset.tone = pTone;
    const circ = 207.35; // 2 * PI * 33
    const prog = Math.max(0, Math.min(1, s.repairProgress));
    this.primaryRingEl.style.strokeDashoffset = String(circ * (1 - prog));
    this.primaryRingEl.style.opacity = prog > 0.01 ? '1' : '0';

    // 3. Secondary Button: Weld Arc Strike / Igniter Quench / Mag-Lock Brace
    this.currentQuenchReady =
      !s.weldGame.active &&
      s.carriedPartId === 'igniter' &&
      s.igniterHeat > 0.22 &&
      s.surgeDistance === null;

    if (s.weldGame.active) {
      this.secondaryLabelEl.textContent = 'ARC LOCK';
      this.secondaryBtnEl.dataset.mode = 'weld';
    } else if (this.currentQuenchReady) {
      this.secondaryLabelEl.textContent = 'QUENCH';
      this.secondaryBtnEl.dataset.mode = 'quench';
    } else if (s.bracing) {
      this.secondaryLabelEl.textContent = 'LOCKED';
      this.secondaryBtnEl.dataset.mode = 'locked';
    } else if (s.surgeDistance !== null && s.surgeDistance < 85 && !s.sheltered) {
      this.secondaryLabelEl.textContent = 'MAG-LOCK!';
      this.secondaryBtnEl.dataset.mode = 'urgent';
    } else {
      this.secondaryLabelEl.textContent = 'MAG-LOCK';
      this.secondaryBtnEl.dataset.mode = 'brace';
    }

    // 4. Hydro-Dash Button
    const dashPct = Math.round(s.dashCharge * 100);
    this.dashFillEl.style.height = `${dashPct}%`;
    this.dashBtnEl.classList.toggle('ready', s.dashCharge >= 0.65);

    // 5. Hydro-Sonar Button
    if (s.sonarCooldown <= 0.05) {
      this.sonarLabelEl.textContent = 'SONAR';
      this.sonarBtnEl.classList.add('ready');
    } else {
      this.sonarLabelEl.textContent = `${s.sonarCooldown.toFixed(1)}s`;
      this.sonarBtnEl.classList.remove('ready');
    }

    // 6. Contextual Toss Module Button
    this.tossBtnEl.style.display = s.carriedPartId !== null && !s.weldGame.active ? 'flex' : 'none';
  }

  private syncVisibility(): void {
    const show = this.active && !this.paused && (this.phase === 'playing' || this.phase === 'launching');
    this.containerEl.style.display = show ? 'block' : 'none';
  }

  private buildDom(): void {
    const wrap = document.createElement('div');
    wrap.id = 'mp-touch-layer';
    wrap.style.display = 'none';
    wrap.innerHTML = `
      <!-- Left Analog Movement Joystick Zone -->
      <div id="mp-touch-joy-zone" class="mp-touch-joy-zone" aria-label="Movement joystick">
        <div id="mp-touch-joy-base" class="mp-touch-joy-base">
          <div class="mp-touch-joy-cross"></div>
          <div id="mp-touch-joy-knob" class="mp-touch-joy-knob"></div>
          <div id="mp-touch-sprint-badge" class="mp-touch-sprint-badge">SPRINT</div>
        </div>
        <button id="mp-touch-left-weld" class="mp-touch-left-weld" type="button" style="display:none;">
          <span class="mp-tlw-main">TAP ARC LOCK</span>
          <span class="mp-tlw-sub">HIT GOLD ZONE +38%</span>
        </button>
      </div>

      <!-- Right Tactical Action Cluster -->
      <div id="mp-touch-actions" class="mp-touch-actions">
        <button id="mp-touch-sonar" class="mp-tbtn mp-tbtn-sonar" type="button" aria-label="Hydro-Sonar Ping">
          <span id="mp-touch-sonar-label" class="mp-tbtn-label">SONAR</span>
        </button>
        <button id="mp-touch-dash" class="mp-tbtn mp-tbtn-dash" type="button" aria-label="RCS Hydro-Dash">
          <div id="mp-touch-dash-fill" class="mp-tbtn-fill"></div>
          <span class="mp-tbtn-label">DASH</span>
        </button>
        <button id="mp-touch-toss" class="mp-tbtn mp-tbtn-toss" type="button" aria-label="Toss Carried Module" style="display:none;">
          <span class="mp-tbtn-label">TOSS</span>
        </button>
        <button id="mp-touch-secondary" class="mp-tbtn mp-tbtn-secondary" type="button" aria-label="Mag-Lock or Quench">
          <span id="mp-touch-secondary-label" class="mp-tbtn-label">MAG-LOCK</span>
        </button>
        <button id="mp-touch-primary" class="mp-tbtn mp-tbtn-primary" type="button" aria-label="Interact">
          <svg class="mp-tbtn-ring" viewBox="0 0 72 72" aria-hidden="true">
            <circle id="mp-touch-primary-ring" cx="36" cy="36" r="33" stroke-dasharray="207.35" stroke-dashoffset="207.35" />
          </svg>
          <span id="mp-touch-primary-label" class="mp-tbtn-label">ACT</span>
          <span id="mp-touch-primary-sub" class="mp-tbtn-sub"></span>
        </button>
      </div>

      <!-- Launch Sequence Thrust Spool Button -->
      <button id="mp-touch-launch-thrust" class="mp-touch-launch-thrust" type="button" style="display:none;">
        <span class="mp-tlt-main">HOLD: FULL THRUST</span>
        <span class="mp-tlt-sub">SPOOL MAIN AEROSPIKES</span>
      </button>
    `;

    this.root.appendChild(wrap);
    this.containerEl = wrap;
    this.joyZoneEl = wrap.querySelector('#mp-touch-joy-zone')!;
    this.joyBaseEl = wrap.querySelector('#mp-touch-joy-base')!;
    this.joyKnobEl = wrap.querySelector('#mp-touch-joy-knob')!;
    this.joySprintBadgeEl = wrap.querySelector('#mp-touch-sprint-badge')!;
    this.leftWeldBtnEl = wrap.querySelector('#mp-touch-left-weld')!;

    this.actionClusterEl = wrap.querySelector('#mp-touch-actions')!;
    this.primaryBtnEl = wrap.querySelector('#mp-touch-primary')!;
    this.primaryLabelEl = wrap.querySelector('#mp-touch-primary-label')!;
    this.primarySubEl = wrap.querySelector('#mp-touch-primary-sub')!;
    this.primaryRingEl = wrap.querySelector('#mp-touch-primary-ring')!;
    this.secondaryBtnEl = wrap.querySelector('#mp-touch-secondary')!;
    this.secondaryLabelEl = wrap.querySelector('#mp-touch-secondary-label')!;
    this.dashBtnEl = wrap.querySelector('#mp-touch-dash')!;
    this.dashFillEl = wrap.querySelector('#mp-touch-dash-fill')!;
    this.sonarBtnEl = wrap.querySelector('#mp-touch-sonar')!;
    this.sonarLabelEl = wrap.querySelector('#mp-touch-sonar-label')!;
    this.tossBtnEl = wrap.querySelector('#mp-touch-toss')!;
    this.launchThrustBtnEl = wrap.querySelector('#mp-touch-launch-thrust')!;
  }

  private bindEvents(): void {
    // Dynamically detect touch interaction on hybrid devices (e.g., iPad / Surface)
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'touch') {
          this.cb.onUserGesture();
          if (!this.detectedTouch) {
            this.detectedTouch = true;
            this.recomputeActive(true);
          }
        }
      },
      { passive: true, capture: true }
    );

    // Clear stuck touches if app backgrounds or window blurs
    window.addEventListener('blur', () => this.resetInputs());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.resetInputs();
    });

    // --- 1. Left Analog Joystick ---
    this.joyZoneEl.addEventListener('pointerdown', (e) => {
      if (!this.active || this.paused || this.phase !== 'playing') return;
      if (e.target === this.leftWeldBtnEl || this.leftWeldBtnEl.contains(e.target as Node)) return;
      if (this.currentWeldActive) return;
      if (this.joyPointerId !== null) return;

      e.preventDefault();
      e.stopPropagation();
      this.cb.onUserGesture();
      this.joyPointerId = e.pointerId;
      safePointerCapture(this.joyZoneEl, e.pointerId);

      const zoneRect = this.joyZoneEl.getBoundingClientRect();
      const baseRect = this.joyBaseEl.getBoundingClientRect();
      this.joyMaxRadius = Math.max(38, baseRect.width * 0.42);

      // Gently re-anchor joystick center toward thumb touch point within safe bounds of the zone
      const pad = baseRect.width * 0.5;
      const minX = zoneRect.left + pad;
      const maxX = zoneRect.right - pad;
      const minY = zoneRect.top + pad;
      const maxY = zoneRect.bottom - pad;
      const clampedX = Math.max(minX, Math.min(maxX, e.clientX));
      const clampedY = Math.max(minY, Math.min(maxY, e.clientY));

      const restCenterX = baseRect.left + baseRect.width * 0.5;
      const restCenterY = baseRect.top + baseRect.height * 0.5;
      const shiftX = clampedX - restCenterX;
      const shiftY = clampedY - restCenterY;

      this.joyCenterX = clampedX;
      this.joyCenterY = clampedY;
      this.joyBaseEl.style.transform = `translate3d(${shiftX.toFixed(1)}px, ${shiftY.toFixed(1)}px, 0)`;
      this.joyBaseEl.classList.add('active');
      this.updateJoystickFromPoint(e.clientX, e.clientY);
    });

    this.joyZoneEl.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      e.preventDefault();
      this.updateJoystickFromPoint(e.clientX, e.clientY);
    });

    const releaseJoy = (e: PointerEvent) => {
      if (e.pointerId !== this.joyPointerId) return;
      this.joyPointerId = null;
      this.fwd = 0;
      this.right = 0;
      this.sprint = this.dashHeld;
      this.joyBaseEl.classList.remove('active', 'sprinting');
      this.joyBaseEl.style.transform = '';
      this.joyKnobEl.style.transform = 'translate3d(0px, 0px, 0px)';
      this.joySprintBadgeEl.classList.remove('visible');
    };
    this.joyZoneEl.addEventListener('pointerup', releaseJoy);
    this.joyZoneEl.addEventListener('pointercancel', releaseJoy);

    // --- 2. Left-Thumb Weld Arc-Lock Strike Button ---
    this.leftWeldBtnEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.cb.onUserGesture();
      haptic(16);
      this.cb.onWeldStrike();
      this.leftWeldBtnEl.classList.add('pressed');
    });
    const releaseLeftWeld = () => this.leftWeldBtnEl.classList.remove('pressed');
    this.leftWeldBtnEl.addEventListener('pointerup', releaseLeftWeld);
    this.leftWeldBtnEl.addEventListener('pointercancel', releaseLeftWeld);

    // --- 3. Primary Interact / Cut / Weld / Launch Button ---
    this.primaryBtnEl.addEventListener('pointerdown', (e) => {
      if (!this.active || this.paused || this.phase !== 'playing') return;
      e.preventDefault();
      e.stopPropagation();
      this.cb.onUserGesture();
      this.primaryPointerId = e.pointerId;
      safePointerCapture(this.primaryBtnEl, e.pointerId);
      this.primaryBtnEl.classList.add('pressed');
      this.interactHeld = true;
      if (this.currentInteractKind !== 'none') haptic(14);
      this.cb.onInteractDown();
    });
    const releasePrimary = (e: PointerEvent) => {
      if (e.pointerId !== this.primaryPointerId) return;
      this.primaryPointerId = null;
      this.primaryBtnEl.classList.remove('pressed');
      if (this.interactHeld) {
        this.interactHeld = false;
        this.cb.onInteractUp();
      }
    };
    this.primaryBtnEl.addEventListener('pointerup', releasePrimary);
    this.primaryBtnEl.addEventListener('pointercancel', releasePrimary);

    // --- 4. Secondary Button (Mag-Lock / Quench / Weld Arc Strike) ---
    this.secondaryBtnEl.addEventListener('pointerdown', (e) => {
      if (!this.active || this.paused || this.phase !== 'playing') return;
      e.preventDefault();
      e.stopPropagation();
      this.cb.onUserGesture();
      this.secondaryPointerId = e.pointerId;
      safePointerCapture(this.secondaryBtnEl, e.pointerId);
      this.secondaryBtnEl.classList.add('pressed');

      if (this.currentWeldActive) {
        haptic(16);
        this.cb.onWeldStrike();
      } else if (this.currentQuenchReady) {
        haptic(18);
        this.cb.onQuench();
      } else {
        this.braceHeld = true;
        haptic(20);
        this.cb.onBraceDown();
      }
    });
    const releaseSecondary = (e: PointerEvent) => {
      if (e.pointerId !== this.secondaryPointerId) return;
      this.secondaryPointerId = null;
      this.secondaryBtnEl.classList.remove('pressed');
      if (this.braceHeld) {
        this.braceHeld = false;
        this.cb.onBraceUp();
      }
    };
    this.secondaryBtnEl.addEventListener('pointerup', releaseSecondary);
    this.secondaryBtnEl.addEventListener('pointercancel', releaseSecondary);

    // --- 5. Hydro-Dash & Sprint Button ---
    this.dashBtnEl.addEventListener('pointerdown', (e) => {
      if (!this.active || this.paused || this.phase !== 'playing') return;
      e.preventDefault();
      e.stopPropagation();
      this.cb.onUserGesture();
      this.dashPointerId = e.pointerId;
      safePointerCapture(this.dashBtnEl, e.pointerId);
      this.dashBtnEl.classList.add('pressed');
      this.dashHeld = true;
      this.sprint = true;
      haptic(14);
      this.cb.onDash();
    });
    const releaseDash = (e: PointerEvent) => {
      if (e.pointerId !== this.dashPointerId) return;
      this.dashPointerId = null;
      this.dashBtnEl.classList.remove('pressed');
      this.dashHeld = false;
      if (Math.hypot(this.fwd, this.right) < 0.82) {
        this.sprint = false;
      }
    };
    this.dashBtnEl.addEventListener('pointerup', releaseDash);
    this.dashBtnEl.addEventListener('pointercancel', releaseDash);

    // --- 6. Hydro-Sonar Ping Button ---
    this.sonarBtnEl.addEventListener('pointerdown', (e) => {
      if (!this.active || this.paused || this.phase !== 'playing') return;
      e.preventDefault();
      e.stopPropagation();
      this.cb.onUserGesture();
      this.sonarBtnEl.classList.add('pressed');
      haptic(12);
      this.cb.onSonar();
    });
    const releaseSonar = () => this.sonarBtnEl.classList.remove('pressed');
    this.sonarBtnEl.addEventListener('pointerup', releaseSonar);
    this.sonarBtnEl.addEventListener('pointercancel', releaseSonar);

    // --- 7. Toss Carried Module Button ---
    this.tossBtnEl.addEventListener('pointerdown', (e) => {
      if (!this.active || this.paused || this.phase !== 'playing') return;
      e.preventDefault();
      e.stopPropagation();
      this.cb.onUserGesture();
      this.tossBtnEl.classList.add('pressed');
      haptic(14);
      this.cb.onToss();
    });
    const releaseToss = () => this.tossBtnEl.classList.remove('pressed');
    this.tossBtnEl.addEventListener('pointerup', releaseToss);
    this.tossBtnEl.addEventListener('pointercancel', releaseToss);

    // --- 8. Launch Ignition Thrust Spool Button ---
    this.launchThrustBtnEl.addEventListener('pointerdown', (e) => {
      if (!this.active || this.paused || this.phase !== 'launching') return;
      e.preventDefault();
      e.stopPropagation();
      this.cb.onUserGesture();
      this.thrustPointerId = e.pointerId;
      safePointerCapture(this.launchThrustBtnEl, e.pointerId);
      this.launchThrustBtnEl.classList.add('pressed');
      this.thrustHeld = true;
      haptic([20, 30, 20]);
    });
    const releaseThrust = (e: PointerEvent) => {
      if (e.pointerId !== this.thrustPointerId) return;
      this.thrustPointerId = null;
      this.launchThrustBtnEl.classList.remove('pressed');
      this.thrustHeld = false;
    };
    this.launchThrustBtnEl.addEventListener('pointerup', releaseThrust);
    this.launchThrustBtnEl.addEventListener('pointercancel', releaseThrust);

    // --- 9. Multi-Touch Camera Look & 3P Pinch-to-Zoom on Canvas ---
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' && !this.active) return;
      if (e.pointerType !== 'touch') return;
      if (this.phase !== 'playing' || this.paused) return;

      e.preventDefault();
      this.cb.onUserGesture();
      safePointerCapture(this.canvas, e.pointerId);
      this.lookPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.lookPointers.size === 2) {
        this.lastPinchDist = this.computePinchDistance();
      } else {
        this.lastPinchDist = null;
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'touch') return;
      const prev = this.lookPointers.get(e.pointerId);
      if (!prev) return;
      if (this.phase !== 'playing' || this.paused) return;

      e.preventDefault();
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      prev.x = e.clientX;
      prev.y = e.clientY;

      if (this.lookPointers.size === 1) {
        // Normalize look sensitivity across phone & tablet screen widths so a half-screen swipe feels consistent!
        const refSpan = Math.min(window.innerWidth, window.innerHeight);
        const dpiBoost = refSpan < 500 ? 2.15 : 1.75;
        const scale = dpiBoost * this.sensitivity;
        this.cb.onLookDelta(dx * scale, dy * scale);
      } else if (this.lookPointers.size === 2 && !this.firstPerson) {
        const dist = this.computePinchDistance();
        if (this.lastPinchDist !== null && dist !== null) {
          const delta = this.lastPinchDist - dist;
          this.cb.onZoomDelta(delta * 4.2);
        }
        this.lastPinchDist = dist;
      }
    });

    const releaseLook = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      if (!this.lookPointers.has(e.pointerId)) return;
      this.lookPointers.delete(e.pointerId);
      if (this.lookPointers.size < 2) {
        this.lastPinchDist = null;
      }
    };
    this.canvas.addEventListener('pointerup', releaseLook);
    this.canvas.addEventListener('pointercancel', releaseLook);
  }

  private computePinchDistance(): number | null {
    if (this.lookPointers.size < 2) return null;
    const pts = Array.from(this.lookPointers.values());
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  private updateJoystickFromPoint(x: number, y: number): void {
    const rawDx = x - this.joyCenterX;
    const rawDy = y - this.joyCenterY;
    const dist = Math.hypot(rawDx, rawDy);
    const maxR = this.joyMaxRadius;
    const clampedDist = Math.min(dist, maxR);
    const angle = Math.atan2(rawDy, rawDx);

    const knobX = Math.cos(angle) * clampedDist;
    const knobY = Math.sin(angle) * clampedDist;
    this.joyKnobEl.style.transform = `translate3d(${knobX.toFixed(1)}px, ${knobY.toFixed(1)}px, 0px)`;

    const norm = clampedDist / maxR;
    const deadzone = 0.12;
    if (norm <= deadzone) {
      this.fwd = 0;
      this.right = 0;
      this.sprint = this.dashHeld;
      this.joyBaseEl.classList.remove('sprinting');
      this.joySprintBadgeEl.classList.remove('visible');
      return;
    }

    const scaled = (norm - deadzone) / (1 - deadzone);
    this.right = Math.cos(angle) * scaled;
    this.fwd = -Math.sin(angle) * scaled;

    const autoSprint = norm >= 0.84;
    this.sprint = autoSprint || this.dashHeld;
    this.joyBaseEl.classList.toggle('sprinting', autoSprint);
    this.joySprintBadgeEl.classList.toggle('visible', autoSprint);
  }

  private injectStyles(): void {
    const style = document.createElement('style');
    style.textContent = `
      #mp-touch-layer {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 14;
        touch-action: none;
        -webkit-user-select: none;
        user-select: none;
      }

      /* Left Virtual Joystick Zone */
      .mp-touch-joy-zone {
        position: fixed;
        left: max(12px, env(safe-area-inset-left, 0px));
        bottom: max(12px, env(safe-area-inset-bottom, 0px));
        width: 196px;
        height: 196px;
        pointer-events: auto;
        touch-action: none;
      }
      .mp-touch-joy-base {
        position: absolute;
        left: 24px;
        bottom: 24px;
        width: 126px;
        height: 126px;
        border-radius: 50%;
        background: radial-gradient(circle, rgba(16, 28, 38, 0.28) 0%, rgba(10, 18, 26, 0.56) 100%);
        border: 1.5px solid rgba(215, 234, 248, 0.34);
        box-shadow: 0 0 22px rgba(6, 12, 18, 0.36), inset 0 0 18px rgba(140, 210, 240, 0.08);
        display: flex;
        align-items: center;
        justify-content: center;
        transition: border-color 0.14s ease, box-shadow 0.14s ease, opacity 0.15s ease;
        will-change: transform;
      }
      .mp-touch-joy-base.active {
        border-color: rgba(135, 224, 255, 0.72);
      }
      .mp-touch-joy-base.sprinting {
        border-color: rgba(255, 206, 114, 0.92);
        box-shadow: 0 0 24px rgba(255, 190, 88, 0.32), inset 0 0 20px rgba(255, 196, 98, 0.18);
      }
      .mp-touch-joy-cross {
        position: absolute;
        inset: 22%;
        border-radius: 50%;
        border: 1px dashed rgba(215, 234, 248, 0.22);
        pointer-events: none;
      }
      .mp-touch-joy-knob {
        width: 52px;
        height: 52px;
        border-radius: 50%;
        background: radial-gradient(circle at 35% 32%, rgba(242, 250, 255, 0.92), rgba(164, 198, 220, 0.72));
        border: 1.5px solid rgba(255, 255, 255, 0.85);
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
        pointer-events: none;
        will-change: transform;
      }
      .mp-touch-joy-base.sprinting .mp-touch-joy-knob {
        background: radial-gradient(circle at 35% 32%, #fff4d6, #ffbd5c);
        border-color: #fff6de;
      }
      .mp-touch-sprint-badge {
        position: absolute;
        top: -22px;
        left: 50%;
        transform: translateX(-50%);
        font-family: 'SF Mono', 'Menlo', monospace;
        font-size: 9px;
        font-weight: 700;
        letter-spacing: 0.18em;
        color: #ffd685;
        background: rgba(12, 20, 28, 0.78);
        border: 1px solid rgba(255, 206, 114, 0.56);
        padding: 2px 7px;
        opacity: 0;
        transition: opacity 0.12s ease;
        pointer-events: none;
      }
      .mp-touch-sprint-badge.visible {
        opacity: 1;
      }

      /* Left-Thumb Weld Strike Override Button */
      .mp-touch-left-weld {
        position: absolute;
        left: 16px;
        bottom: 24px;
        width: 144px;
        height: 112px;
        border-radius: 14px;
        background: rgba(34, 28, 12, 0.88);
        border: 2px solid #ffd166;
        box-shadow: 0 0 26px rgba(255, 209, 102, 0.42);
        color: #fff6dc;
        font-family: 'SF Mono', 'Menlo', monospace;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 5px;
        pointer-events: auto;
        touch-action: none;
        animation: mp-touch-pulse-gold 1.1s ease-in-out infinite;
      }
      .mp-touch-left-weld.pressed {
        transform: scale(0.94);
        background: rgba(255, 209, 102, 0.92);
        color: #0b141c;
      }
      .mp-tlw-main {
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.16em;
      }
      .mp-tlw-sub {
        font-size: 8.5px;
        letter-spacing: 0.1em;
        opacity: 0.86;
      }

      /* Right Tactical Action Cluster */
      .mp-touch-actions {
        position: fixed;
        right: max(16px, env(safe-area-inset-right, 0px));
        bottom: max(18px, env(safe-area-inset-bottom, 0px));
        width: 210px;
        height: 196px;
        pointer-events: none;
      }
      .mp-tbtn {
        position: absolute;
        border-radius: 50%;
        pointer-events: auto;
        touch-action: none;
        background: rgba(11, 20, 28, 0.68);
        border: 1.5px solid rgba(215, 232, 245, 0.36);
        color: #eef5fa;
        font-family: 'SF Mono', 'Menlo', monospace;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 2px;
        box-shadow: 0 4px 16px rgba(4, 10, 16, 0.44);
        backdrop-filter: blur(6px);
        -webkit-backdrop-filter: blur(6px);
        overflow: hidden;
        transition: transform 0.08s ease, border-color 0.14s ease, background 0.14s ease;
        -webkit-tap-highlight-color: transparent;
      }
      .mp-tbtn.pressed {
        transform: scale(0.91);
      }
      .mp-tbtn-label {
        position: relative;
        z-index: 2;
        font-size: 9.5px;
        font-weight: 700;
        letter-spacing: 0.12em;
        line-height: 1.1;
        text-shadow: 0 1px 4px rgba(0, 0, 0, 0.85);
      }
      .mp-tbtn-sub {
        position: relative;
        z-index: 2;
        font-size: 7.5px;
        letter-spacing: 0.14em;
        opacity: 0.82;
      }

      /* Primary Context Action (Bottom-Right) */
      .mp-tbtn-primary {
        right: 6px;
        bottom: 6px;
        width: 78px;
        height: 78px;
      }
      .mp-tbtn-primary .mp-tbtn-label {
        font-size: 11px;
      }
      .mp-tbtn-primary[data-tone='idle'] {
        opacity: 0.62;
      }
      .mp-tbtn-primary[data-tone='ready'] {
        border-color: rgba(255, 209, 102, 0.92);
        background: rgba(34, 30, 14, 0.82);
        color: #fff2c4;
        box-shadow: 0 0 22px rgba(255, 209, 102, 0.34);
      }
      .mp-tbtn-primary[data-tone='warn'] {
        border-color: rgba(255, 148, 72, 0.94);
        background: rgba(42, 22, 12, 0.84);
        color: #ffe2c4;
        box-shadow: 0 0 22px rgba(255, 148, 72, 0.36);
      }
      .mp-tbtn-primary[data-tone='launch'] {
        border-color: rgba(74, 240, 174, 0.96);
        background: rgba(14, 58, 42, 0.88);
        color: #d8ffef;
        box-shadow: 0 0 26px rgba(56, 229, 155, 0.48);
        animation: mp-touch-pulse-green 1.1s ease-in-out infinite;
      }
      .mp-tbtn-ring {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        transform: rotate(-90deg);
        pointer-events: none;
        z-index: 1;
      }
      .mp-tbtn-ring circle {
        fill: none;
        stroke: #4ef0a8;
        stroke-width: 4.5;
        stroke-linecap: round;
        opacity: 0;
      }

      /* Secondary: Mag-Lock / Quench / Weld Strike */
      .mp-tbtn-secondary {
        right: 98px;
        bottom: 10px;
        width: 64px;
        height: 64px;
      }
      .mp-tbtn-secondary[data-mode='locked'] {
        background: rgba(16, 78, 58, 0.88);
        border-color: rgba(78, 240, 168, 0.92);
        color: #caffea;
      }
      .mp-tbtn-secondary[data-mode='urgent'] {
        background: rgba(138, 32, 24, 0.88);
        border-color: rgba(255, 126, 107, 0.96);
        color: #fff2ee;
        animation: mp-touch-pulse-red 0.75s ease-in-out infinite;
      }
      .mp-tbtn-secondary[data-mode='quench'] {
        background: rgba(96, 44, 14, 0.88);
        border-color: rgba(255, 174, 72, 0.96);
        color: #ffe7bd;
        animation: mp-touch-pulse-gold 0.9s ease-in-out infinite;
      }
      .mp-tbtn-secondary[data-mode='weld'] {
        background: rgba(54, 42, 12, 0.92);
        border-color: #ffd166;
        color: #fff4cc;
        box-shadow: 0 0 20px rgba(255, 209, 102, 0.45);
      }

      /* Hydro-Dash */
      .mp-tbtn-dash {
        right: 12px;
        bottom: 98px;
        width: 58px;
        height: 58px;
      }
      .mp-tbtn-dash.ready {
        border-color: rgba(255, 198, 104, 0.78);
      }
      .mp-tbtn-fill {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 100%;
        background: linear-gradient(180deg, rgba(255, 184, 76, 0.36), rgba(255, 146, 56, 0.52));
        z-index: 1;
        transition: height 0.08s linear;
      }

      /* Hydro-Sonar */
      .mp-tbtn-sonar {
        right: 82px;
        bottom: 88px;
        width: 54px;
        height: 54px;
      }
      .mp-tbtn-sonar.ready {
        border-color: rgba(96, 220, 255, 0.82);
        color: #9cebff;
        box-shadow: 0 0 16px rgba(88, 212, 255, 0.25);
      }

      /* Contextual Toss */
      .mp-tbtn-toss {
        right: 146px;
        bottom: 80px;
        width: 50px;
        height: 50px;
        border-color: rgba(255, 200, 110, 0.72);
        color: #ffe2a8;
      }

      /* Launch Spool Hold Button */
      .mp-touch-launch-thrust {
        position: fixed;
        left: 50%;
        bottom: max(28px, env(safe-area-inset-bottom, 0px));
        transform: translateX(-50%);
        min-width: 240px;
        padding: 16px 26px;
        border-radius: 12px;
        background: rgba(12, 42, 58, 0.88);
        border: 2px solid #7ce8ff;
        box-shadow: 0 0 28px rgba(88, 212, 255, 0.42);
        color: #effaff;
        font-family: 'SF Mono', 'Menlo', monospace;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 4px;
        pointer-events: auto;
        touch-action: none;
      }
      .mp-touch-launch-thrust.pressed {
        transform: translateX(-50%) scale(0.95);
        background: rgba(88, 212, 255, 0.92);
        color: #08131b;
      }
      .mp-tlt-main {
        font-size: 13px;
        font-weight: 700;
        letter-spacing: 0.2em;
      }
      .mp-tlt-sub {
        font-size: 9px;
        letter-spacing: 0.14em;
        opacity: 0.84;
      }

      @keyframes mp-touch-pulse-gold {
        0%, 100% { box-shadow: 0 0 16px rgba(255, 209, 102, 0.32); }
        50% { box-shadow: 0 0 28px rgba(255, 209, 102, 0.65); }
      }
      @keyframes mp-touch-pulse-red {
        0%, 100% { box-shadow: 0 0 14px rgba(255, 92, 74, 0.40); }
        50% { box-shadow: 0 0 28px rgba(255, 92, 74, 0.82); }
      }
      @keyframes mp-touch-pulse-green {
        0%, 100% { box-shadow: 0 0 18px rgba(56, 229, 155, 0.40); }
        50% { box-shadow: 0 0 32px rgba(56, 229, 155, 0.78); }
      }

      /* Tablet sizing (larger thumb comfort) */
      @media (min-width: 768px) and (min-height: 600px) {
        .mp-touch-joy-zone {
          left: max(22px, env(safe-area-inset-left, 0px));
          bottom: max(22px, env(safe-area-inset-bottom, 0px));
          width: 224px;
          height: 224px;
        }
        .mp-touch-joy-base {
          width: 144px;
          height: 144px;
        }
        .mp-touch-joy-knob {
          width: 58px;
          height: 58px;
        }
        .mp-touch-actions {
          right: max(26px, env(safe-area-inset-right, 0px));
          bottom: max(26px, env(safe-area-inset-bottom, 0px));
          width: 240px;
          height: 224px;
        }
        .mp-tbtn-primary { width: 88px; height: 88px; }
        .mp-tbtn-secondary { right: 112px; width: 72px; height: 72px; }
        .mp-tbtn-dash { bottom: 110px; width: 66px; height: 66px; }
        .mp-tbtn-sonar { right: 94px; bottom: 100px; width: 62px; height: 62px; }
        .mp-tbtn-toss { right: 168px; bottom: 92px; width: 56px; height: 56px; }
      }

      /* Compact phone landscape (short viewport height) */
      @media (max-height: 460px) {
        .mp-touch-joy-zone {
          width: 164px;
          height: 164px;
          bottom: max(6px, env(safe-area-inset-bottom, 0px));
        }
        .mp-touch-joy-base {
          left: 16px;
          bottom: 16px;
          width: 112px;
          height: 112px;
        }
        .mp-touch-joy-knob {
          width: 44px;
          height: 44px;
        }
        .mp-touch-actions {
          width: 186px;
          height: 168px;
          bottom: max(8px, env(safe-area-inset-bottom, 0px));
        }
        .mp-tbtn-primary { width: 68px; height: 68px; }
        .mp-tbtn-secondary { right: 86px; width: 56px; height: 56px; }
        .mp-tbtn-dash { bottom: 84px; width: 52px; height: 52px; }
        .mp-tbtn-sonar { right: 74px; bottom: 76px; width: 48px; height: 48px; }
        .mp-tbtn-toss { right: 130px; bottom: 68px; width: 44px; height: 44px; }
        .mp-tbtn-label { font-size: 8.5px; }
      }
    `;
    document.head.appendChild(style);
  }
}

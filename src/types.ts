export type MissionPhase = 'title' | 'playing' | 'launching' | 'escaped' | 'wiped_out';

export type QualityTier = 'high' | 'ultra';

export type InteractKind = 'none' | 'pickup' | 'cut' | 'weld' | 'launch' | 'override';

export type TouchModePref = 'auto' | 'on' | 'off';

export type PartId = 'igniter' | 'coolant' | 'fuel_cell' | 'avionics' | 'relay';

export interface PartDefinition {
  id: PartId;
  code: string;
  name: string;
  shortName: string;
  bayName: string;
  worldPos: [number, number]; // [x, z]
  /** Local position inside Ranger group where the bay recess sits */
  bayLocalPos: [number, number, number];
  /** Outward normal direction in Ranger local space for facing/interaction */
  bayNormal: [number, number, number];
  accentHex: number;
  accentCss: string;
  description: string;
  /** Unique physical gameplay trait displayed on HUD & active during carry/recovery */
  traitTag: string;
  traitHint: string;
  heavy?: boolean;
  needsCut?: boolean;
}

export interface PartRuntimeState {
  id: PartId;
  status: 'scattered' | 'carried' | 'installed';
  x: number;
  y: number;
  z: number;
  rotY: number;
  /** Whether a clamped salvage part has been cut free (avionics) */
  freed: boolean;
}

export const TOTAL_MISSION_TIME = 300; // 5 minutes default
export const MIN_MISSION_DURATION = 60; // 1 minute
export const MAX_MISSION_DURATION = 1800; // 30 minutes
export const MISSION_DURATION_PRESETS = [120, 180, 300, 480, 600] as const;
export const DEFAULT_WAVE_HEIGHT = 320; // meters base height (scales to ~575m at impact)
export const MIN_WAVE_HEIGHT = 120;
export const MAX_WAVE_HEIGHT = 900;
export const WAVE_HEIGHT_PRESETS = [160, 240, 320, 480, 650] as const;
export const DEFAULT_WAVE_DEFORM = 1.0; // time-varying deformation multiplier
export const MIN_WAVE_DEFORM = 0.0;
export const MAX_WAVE_DEFORM = 3.0;
export const DEFAULT_WAVE_IRREGULARITY = 1.0; // initial wave mesh irregularity multiplier
export const MIN_WAVE_IRREGULARITY = 0.0;
export const MAX_WAVE_IRREGULARITY = 2.5;
export const WATER_SURFACE_Y = 0.0;
export const SEABED_Y = -0.34;
export const WAVE_START_Z = -2400;
export const WAVE_IMPACT_Z = -6;

export const RANGER_POS: [number, number, number] = [0, 0.36, 0];
export const RANGER_YAW = 0.24; // slight dramatic angle relative to wave approaching from -Z

/**
 * 5 scattered Ranger subsystems — each with its own tactile physical gameplay mechanic!
 */
export const PART_DEFINITIONS: PartDefinition[] = [
  {
    id: 'igniter',
    code: 'SIG-01',
    name: 'Plasma Igniter Core',
    shortName: 'IGNITER',
    bayName: 'AFT PORT ENGINE BAY',
    worldPos: [-22, 26],
    bayLocalPos: [-3.05, 1.48, -6.15],
    bayNormal: [-1, 0.12, -0.15],
    accentHex: 0xff9238,
    accentCss: '#ff9238',
    description: 'Unstable thermal core — tap [SPACE] to quench heat',
    traitTag: 'THERMAL',
    traitHint: 'Core heats up in hands — tap [SPACE] to dip-quench or toss [Q]!',
  },
  {
    id: 'coolant',
    code: 'SIG-02',
    name: 'Cryo-Coolant Manifold',
    shortName: 'COOLANT',
    bayName: 'STBD MID-HULL BAY',
    worldPos: [44, 18],
    bayLocalPos: [3.22, 1.38, -2.1],
    bayNormal: [1, 0.15, 0],
    accentHex: 0x58d4ff,
    accentCss: '#58d4ff',
    description: 'Leaking cryo chill — supercharges suit O2 & sprint',
    traitTag: 'CRYO +O2',
    traitHint: 'Cryo bleed supercharges suit O2 regen (+65%) while carried.',
  },
  {
    id: 'fuel_cell',
    code: 'SIG-03',
    name: 'Fusion Fuel Cell',
    shortName: 'FUEL CELL',
    bayName: 'AFT STBD ENGINE BAY',
    worldPos: [56, -48],
    bayLocalPos: [3.05, 1.48, -6.15],
    bayNormal: [1, 0.12, -0.15],
    accentHex: 0xffc84a,
    accentCss: '#ffc84a',
    description: 'Heavy 1.3G mass — tap [SHIFT] for RCS Hydro-Dash!',
    traitTag: 'HEAVY / RCS',
    traitHint: 'Heavy mass, but powers suit RCS Hydro-Dash bursts [SHIFT]!',
    heavy: true,
  },
  {
    id: 'avionics',
    code: 'SIG-04',
    name: 'Inertial Avionics Gyro',
    shortName: 'AVIONICS',
    bayName: 'PORT FWD ACCESS BAY',
    worldPos: [-62, -40],
    bayLocalPos: [-2.42, 1.28, 3.25],
    bayNormal: [-0.95, 0.18, 0.3],
    accentHex: 0x7df0b8,
    accentCss: '#7df0b8',
    description: 'Pinned under hull clamp — hold [E] to plasma-cut free',
    traitTag: 'CLAMPED',
    traitHint: 'Jammed under structural clamp — slice bolt with plasma cutter [E].',
    needsCut: true,
  },
  {
    id: 'relay',
    code: 'SIG-05',
    name: 'Ignition Bus Relay',
    shortName: 'BUS RELAY',
    bayName: 'PORT MID-HULL BAY',
    worldPos: [-12, -78],
    bayLocalPos: [-3.22, 1.38, -2.1],
    bayNormal: [-1, 0.15, 0],
    accentHex: 0xff6b57,
    accentCss: '#ff6b57',
    description: 'EM pulse unit — install early to boost CASE weld speed',
    traitTag: 'EM / CASE+',
    traitHint: 'Intermittent compass static; installing boosts CASE weld speed +20%!',
  },
];

export interface CompassMarker {
  id: string;
  label: string;
  angleOffset: number; // radians relative to camera forward (-PI..PI)
  distance: number;
  color: string;
  kind: 'ranger' | 'part' | 'wave' | 'bay';
  /** 0..1 signal clarity (boosted to 1.0 by Hydro-Sonar ping!) */
  clarity: number;
}

export interface WeldMinigameState {
  active: boolean;
  needle: number;     // 0..1 oscillating position
  zoneStart: number;  // 0..1 sweet spot left bound
  zoneEnd: number;    // 0..1 sweet spot right bound
  feedbackText: string | null;
  feedbackKind: 'perfect' | 'miss' | null;
}

export interface HudState {
  phase: MissionPhase;
  paused: boolean;
  missionDuration: number;
  timeRemaining: number;
  earthYearsLost: number;
  waveDistance: number;
  waveHeight: number;
  baseWaveHeight: number;
  waveDeform: number;
  waveIrregularity: number;
  installedCount: number;
  carriedPartId: PartId | null;
  parts: PartRuntimeState[];
  stamina: number; // 0..1
  dashCharge: number; // 0..1 RCS hydro-dash charge
  sonarCooldown: number; // 0 = ready, >0 seconds remaining
  sonarActiveFrac: number; // 0..1 signal lock clarity
  bracing: boolean;
  sheltered: boolean;
  surgeWarning: string | null;
  surgeDistance: number | null; // meters to incoming precursor bore wave
  igniterHeat: number; // 0..1 (only >0 while carrying igniter)
  emStatic: number; // 0..1 compass static when carrying relay
  weldGame: WeldMinigameState;
  launchSpool: number; // 0..1 interactive ignition throttle
  emergencyLaunchReady: boolean;
  perfectWelds: number;
  surgesSurvived: number;
  missionRank: 'S' | 'A' | 'B' | 'C';
  promptText: string | null;
  promptSubtext: string | null;
  interactKind: InteractKind;
  repairProgress: number; // 0..1 (0 when not repairing)
  subtitle: string | null;
  compassYaw: number;
  markers: CompassMarker[];
  firstPerson: boolean;
  touchMode: boolean;
  touchModePref: TouchModePref;
  touchSensitivity: number;
  quality: QualityTier;
  wireframe: boolean;
  muted: boolean;
  fps: number;
  frameTimeMs: number;
  drawCalls: number;
  triangles: number;
  pointerLocked: boolean;
  showTelemetry: boolean;
  finalElapsed: number;
  escapeAltitude: number;
  waveWarningLevel: number; // 0..1
}

export interface DebugBridgeAPI {
  startGame: () => void;
  resetGame: () => void;
  setPaused: (paused: boolean) => void;
  togglePause: () => void;
  setMissionDuration: (seconds: number) => void;
  setWaveHeight: (heightMeters: number) => void;
  setWaveDeform: (amount: number) => void;
  setWaveIrregularity: (amount: number) => void;
  setWireframe: (enabled: boolean) => void;
  setTimeRemaining: (seconds: number) => void;
  setCameraOverride: (pos: [number, number, number], lookAt: [number, number, number]) => void;
  clearCameraOverride: () => void;
  teleportPlayer: (x: number, z: number, yaw?: number) => void;
  setPlayerState: (opts: {
    x?: number;
    z?: number;
    yaw?: number;
    carryPart?: PartId | null;
    repairing?: boolean;
    wadingSpeed?: number;
    bracing?: boolean;
  }) => void;
  triggerSonar: () => void;
  triggerPrecursorSurge: () => void;
  triggerWeldStrike: () => boolean;
  installParts: (count: number) => void;
  triggerLaunch: () => void;
  triggerWipeout: () => void;
  setLaunchTime: (seconds: number) => void;
  setHudVisible: (visible: boolean) => void;
  setFirstPerson: (fp: boolean) => void;
  setTouchMode: (enabled: boolean) => void;
  getGaitTelemetry: () => {
    leftFootFwd: number;
    rightFootFwd: number;
    leftHandFwd: number;
    rightHandFwd: number;
    leftFootY: number;
    rightFootY: number;
    moveSpeed: number;
    gaitPhase: number;
  };
  getNearestPartPos: () => { id: PartId; x: number; z: number } | null;
  getRangerPos: () => { x: number; y: number; z: number };
  getPlayerPos: () => { x: number; y: number; z: number; yaw: number };
  getMetrics: () => {
    phase: MissionPhase;
    paused: boolean;
    missionDuration: number;
    fps: number;
    frameTimeMs: number;
    drawCalls: number;
    triangles: number;
    installedCount: number;
    carriedPartId: PartId | null;
    timeRemaining: number;
    earthYearsLost: number;
    waveDistance: number;
    eclipseFactor: number;
    playerX: number;
    playerZ: number;
    playerY: number;
    waterSimType: string;
    pixelRatio: number;
    sonarActive: boolean;
    surgeActive: boolean;
    bracing: boolean;
    perfectWelds: number;
    surgesSurvived: number;
  };
}

declare global {
  interface Window {
    __GAME_DEBUG__?: DebugBridgeAPI;
  }
}

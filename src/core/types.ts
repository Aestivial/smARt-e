export type AppMode = 'home' | 'base' | 'view' | 'sim';

export type TrackingState =
  | 'INITIALIZING'
  | 'SEARCHING_ANCHOR'
  | 'ANCHOR_LOCKED'
  | 'WORLD_EXPANDED'
  | 'INERTIAL_FALLBACK';

export type StylePresetId = 'jarvis' | 'arc-blue' | 'crimson' | 'stealth';

export type WidgetType =
  | 'arc-core'
  | 'radar-grid'
  | 'clock'
  | 'telemetry'
  | 'note'
  | 'blueprint';

export type BlueprintShape = 'torus-knot' | 'icosahedron' | 'cube';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface WidgetConfig {
  text?: string;
  shape?: BlueprintShape;
  subtitle?: string;
  showSecondsArc?: boolean;
}

export interface HologramWidget {
  id: string;
  type: WidgetType;
  label: string;
  /** Meters relative to TableRoot (origin = center of Base Phone screen, +Y = straight up). */
  position: Vec3;
  /** Rotation in radians around TableRoot +Y axis. */
  rotationY: number;
  scale: number;
  visible: boolean;
  config?: WidgetConfig;
}

export interface StyleConfig {
  id: StylePresetId;
  name: string;
  shortName: string;
  primaryHex: string;
  secondaryHex: string;
  accentHex: string;
  bgTintHex: string;
  gridOpacity: number;
  scanlineSpeed: number;
  glowIntensity: number;
}

export interface SceneState {
  styleId: StylePresetId;
  /** Expansion factor: 0.6 = compact pad, 1.0 = ~1.2m tabletop, 1.6 = wide desk. */
  tableScale: number;
  /** Physical Base Phone short-edge screen width in meters (e.g. 0.068m ≈ 6.1-6.4" phone). */
  baseScreenWidthM: number;
  /** Base Phone screen aspect ratio (height / width). Used to lay out 4 corner markers accurately. */
  baseScreenAspect: number;
  ultraBloom: boolean;
  widgets: HologramWidget[];
  selectedWidgetId: string | null;
  emitterBrightnessHint: number;
}

export type SyncStatus = 'disconnected' | 'connecting' | 'connected' | 'local-tab' | 'error';

export type SyncMessage =
  | { type: 'STATE_SNAPSHOT'; payload: SceneState }
  | { type: 'SET_STYLE'; styleId: StylePresetId }
  | { type: 'SET_TABLE_SCALE'; scale: number }
  | { type: 'SET_BASE_DIMENSIONS'; widthM: number; aspect: number }
  | { type: 'SET_ULTRA_BLOOM'; enabled: boolean }
  | { type: 'UPSERT_WIDGET'; widget: HologramWidget }
  | { type: 'REMOVE_WIDGET'; id: string }
  | { type: 'SELECT_WIDGET'; id: string | null }
  | { type: 'REANCHOR_REQUEST' }
  | { type: 'PING'; ts: number };

export interface TelemetrySnapshot {
  fps: number;
  trackingState: TrackingState;
  visibleTags: number;
  confidence: number;
  cameraDistanceM: number;
  batteryPct: number | null;
  peerStatus: SyncStatus;
  drawCalls: number;
  dpr: number;
}

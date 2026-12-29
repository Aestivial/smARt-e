import type { StyleConfig, StylePresetId } from '../core/types';

export const STYLE_PRESETS: Record<StylePresetId, StyleConfig> = {
  'bpad-glass': {
    id: 'bpad-glass',
    name: 'Holo B-Pad Frosted Glass',
    shortName: 'B-PAD GLASS',
    primaryHex: '#b8e8ff',
    secondaryHex: '#f5a524',
    accentHex: '#f8fcff',
    bgTintHex: '#060c14',
    glassTintHex: '#0f1d2e',
    glassOpacity: 0.56,
    streakStrength: 0.85,
    gridOpacity: 0.34,
    scanlineSpeed: 2.8,
    glowIntensity: 1.08,
  },
  jarvis: {
    id: 'jarvis',
    name: 'J.A.R.V.I.S. Amber / Cyan',
    shortName: 'J.A.R.V.I.S.',
    primaryHex: '#38e8ff',
    secondaryHex: '#ffb020',
    accentHex: '#fff0c2',
    bgTintHex: '#060c14',
    glassTintHex: '#081826',
    glassOpacity: 0.52,
    streakStrength: 0.72,
    gridOpacity: 0.42,
    scanlineSpeed: 4.0,
    glowIntensity: 1.15,
  },
  'arc-blue': {
    id: 'arc-blue',
    name: 'Arc Reactor Ice Blue',
    shortName: 'ARC BLUE',
    primaryHex: '#4ce0ff',
    secondaryHex: '#1d7bff',
    accentHex: '#e8f9ff',
    bgTintHex: '#040a15',
    glassTintHex: '#071429',
    glassOpacity: 0.54,
    streakStrength: 0.82,
    gridOpacity: 0.46,
    scanlineSpeed: 3.4,
    glowIntensity: 1.25,
  },
  crimson: {
    id: 'crimson',
    name: 'Mark LXXXV Crimson',
    shortName: 'CRIMSON',
    primaryHex: '#ff5d47',
    secondaryHex: '#ffbe3b',
    accentHex: '#ffe9c6',
    bgTintHex: '#120506',
    glassTintHex: '#200a0c',
    glassOpacity: 0.55,
    streakStrength: 0.68,
    gridOpacity: 0.38,
    scanlineSpeed: 5.0,
    glowIntensity: 1.18,
  },
  stealth: {
    id: 'stealth',
    name: 'Tactical Stealth Emerald',
    shortName: 'STEALTH',
    primaryHex: '#2eff9a',
    secondaryHex: '#00b8d4',
    accentHex: '#e0fff0',
    bgTintHex: '#040f0c',
    glassTintHex: '#071b16',
    glassOpacity: 0.55,
    streakStrength: 0.65,
    gridOpacity: 0.34,
    scanlineSpeed: 2.6,
    glowIntensity: 0.96,
  },
};

export const STYLE_ORDER: StylePresetId[] = ['bpad-glass', 'jarvis', 'arc-blue', 'crimson', 'stealth'];

export function applyStyleCssVars(styleId: StylePresetId, root: HTMLElement = document.documentElement): StyleConfig {
  const s = STYLE_PRESETS[styleId] ?? STYLE_PRESETS['bpad-glass'];
  root.style.setProperty('--holo-primary', s.primaryHex);
  root.style.setProperty('--holo-secondary', s.secondaryHex);
  root.style.setProperty('--holo-accent', s.accentHex);
  root.style.setProperty('--holo-bg', s.bgTintHex);
  return s;
}

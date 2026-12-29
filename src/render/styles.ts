import type { StyleConfig, StylePresetId } from '../core/types';

export const STYLE_PRESETS: Record<StylePresetId, StyleConfig> = {
  'bpad-glass': {
    id: 'bpad-glass',
    name: 'Holo B-Pad Frosted Glass',
    shortName: 'B-PAD',
    primaryHex: '#c4edff',
    secondaryHex: '#f5a524',
    accentHex: '#f7fbff',
    bgTintHex: '#050911',
    glassTintHex: '#091422',
    glassOpacity: 0.62,
    streakStrength: 0.72,
    gridOpacity: 0.3,
    scanlineSpeed: 2.6,
    glowIntensity: 1.02,
  },
  jarvis: {
    id: 'jarvis',
    name: 'J.A.R.V.I.S. Amber / Cyan',
    shortName: 'J.A.R.V.I.S.',
    primaryHex: '#3be8ff',
    secondaryHex: '#ffb020',
    accentHex: '#fff1c9',
    bgTintHex: '#050a12',
    glassTintHex: '#071422',
    glassOpacity: 0.6,
    streakStrength: 0.64,
    gridOpacity: 0.38,
    scanlineSpeed: 3.6,
    glowIntensity: 1.08,
  },
  cyberpunk: {
    id: 'cyberpunk',
    name: 'Night City Neon',
    shortName: 'CYBERPUNK',
    primaryHex: '#00f0ff',
    secondaryHex: '#ff2a85',
    accentHex: '#fcee0a',
    bgTintHex: '#070510',
    glassTintHex: '#120b24',
    glassOpacity: 0.64,
    streakStrength: 0.76,
    gridOpacity: 0.4,
    scanlineSpeed: 3.8,
    glowIntensity: 1.06,
  },
  'arc-blue': {
    id: 'arc-blue',
    name: 'Arc Reactor Ice Blue',
    shortName: 'ARC BLUE',
    primaryHex: '#4ce0ff',
    secondaryHex: '#1d7bff',
    accentHex: '#e8f9ff',
    bgTintHex: '#040a15',
    glassTintHex: '#061224',
    glassOpacity: 0.59,
    streakStrength: 0.74,
    gridOpacity: 0.42,
    scanlineSpeed: 3.2,
    glowIntensity: 1.14,
  },
  crimson: {
    id: 'crimson',
    name: 'Mark LXXXV Crimson',
    shortName: 'CRIMSON',
    primaryHex: '#ff5d47',
    secondaryHex: '#ffbe3b',
    accentHex: '#ffe9c6',
    bgTintHex: '#100406',
    glassTintHex: '#1c080b',
    glassOpacity: 0.6,
    streakStrength: 0.62,
    gridOpacity: 0.35,
    scanlineSpeed: 4.4,
    glowIntensity: 1.1,
  },
  stealth: {
    id: 'stealth',
    name: 'Tactical Stealth Emerald',
    shortName: 'STEALTH',
    primaryHex: '#2eff9a',
    secondaryHex: '#00b8d4',
    accentHex: '#e0fff0',
    bgTintHex: '#040e0b',
    glassTintHex: '#061813',
    glassOpacity: 0.6,
    streakStrength: 0.58,
    gridOpacity: 0.32,
    scanlineSpeed: 2.5,
    glowIntensity: 0.96,
  },
};

export const STYLE_ORDER: StylePresetId[] = [
  'bpad-glass',
  'jarvis',
  'cyberpunk',
  'arc-blue',
  'crimson',
  'stealth',
];

export function applyStyleCssVars(styleId: StylePresetId, root: HTMLElement = document.documentElement): StyleConfig {
  const s = STYLE_PRESETS[styleId] ?? STYLE_PRESETS['bpad-glass'];
  root.style.setProperty('--holo-primary', s.primaryHex);
  root.style.setProperty('--holo-secondary', s.secondaryHex);
  root.style.setProperty('--holo-accent', s.accentHex);
  root.style.setProperty('--holo-bg', s.bgTintHex);
  root.style.setProperty('--holo-glass', s.glassTintHex);
  return s;
}

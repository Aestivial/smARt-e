import type { StyleConfig, StylePresetId } from '../core/types';

export const STYLE_PRESETS: Record<StylePresetId, StyleConfig> = {
  jarvis: {
    id: 'jarvis',
    name: 'J.A.R.V.I.S. Amber / Cyan',
    shortName: 'J.A.R.V.I.S.',
    primaryHex: '#38e8ff',
    secondaryHex: '#ffb020',
    accentHex: '#fff0c2',
    bgTintHex: '#060c14',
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
    accentHex: '#e0f8ff',
    bgTintHex: '#040a15',
    gridOpacity: 0.46,
    scanlineSpeed: 3.4,
    glowIntensity: 1.25,
  },
  crimson: {
    id: 'crimson',
    name: 'Mark LXXXV Crimson',
    shortName: 'CRIMSON',
    primaryHex: '#ff4d3d',
    secondaryHex: '#ffbe3b',
    accentHex: '#ffe3b3',
    bgTintHex: '#120506',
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
    accentHex: '#d5ffea',
    bgTintHex: '#040f0c',
    gridOpacity: 0.34,
    scanlineSpeed: 2.6,
    glowIntensity: 0.96,
  },
};

export const STYLE_ORDER: StylePresetId[] = ['jarvis', 'arc-blue', 'crimson', 'stealth'];

export function applyStyleCssVars(styleId: StylePresetId, root: HTMLElement = document.documentElement): StyleConfig {
  const s = STYLE_PRESETS[styleId] ?? STYLE_PRESETS.jarvis;
  root.style.setProperty('--holo-primary', s.primaryHex);
  root.style.setProperty('--holo-secondary', s.secondaryHex);
  root.style.setProperty('--holo-accent', s.accentHex);
  root.style.setProperty('--holo-bg', s.bgTintHex);
  return s;
}

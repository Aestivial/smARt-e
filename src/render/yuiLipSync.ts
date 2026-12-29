export const vowels = ["aa", "ih", "ou", "ee", "oh"] as const;
export type Vowel = typeof vowels[number];
export type Weights = Record<Vowel, number>;
export type Cue = { start: number; end: number; phoneme: string; strength?: number };

const clamp = (x: number) => Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0;
export const silent = (): Weights => ({ aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 });

/** Seconds. Omitted target vowels fade to zero. Returns a fresh object. */
export function lerpExpressions(current: Partial<Weights>, target: Partial<Weights>, dt: number): Weights {
  const next = silent();
  const seconds = Number.isFinite(dt) ? Math.max(0, dt) : 0;
  for (const key of vowels) {
    const from = clamp(current[key] ?? 0), to = clamp(target[key] ?? 0);
    const tau = to > from ? 0.045 : 0.075;
    next[key] = clamp(from + (to - from) * -Math.expm1(-seconds / tau));
  }
  return next;
}

/** Linear RMS of normalized PCM. Energy estimates mouth opening only. */
export function rmsTarget(rms: number): Weights {
  return { ...silent(), aa: clamp((rms - 0.015) / (0.20 - 0.015)) };
}

const groups: Record<Vowel, readonly string[]> = {
  aa: ["a", "aa", "ah", "ae", "aw", "ay"],
  ih: ["i", "ih", "iy", "y"],
  ou: ["u", "ou", "uw", "uh", "w"],
  ee: ["e", "ee", "eh", "ey"],
  oh: ["o", "oh", "ao", "ow", "oy"],
};

/** Seconds on the audio playback clock. First active cue wins. */
export function phonemeTarget(cues: readonly Cue[], time: number): Weights {
  const target = silent();
  const cue = cues.find(c => c.start <= time && time < c.end);
  if (cue) {
    const label = cue.phoneme.trim().toLowerCase().replace(/[012]$/, "");
    const key = vowels.find(k => groups[k].includes(label));
    if (key) target[key] = clamp(cue.strength ?? 1);
  }
  return target;
}

export function applyExpressions(manager: { setValue(name: string, value: number): void }, weights: Weights): void {
  for (const key of vowels) manager.setValue(key, clamp(weights[key]));
}

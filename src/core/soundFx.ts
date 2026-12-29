const SFX_STORAGE_KEY = 'smart-e-sfx-enabled-v1';

export type SfxEvent =
  | 'boot'
  | 'shutdown'
  | 'flick'
  | 'deploy'
  | 'recall'
  | 'lock'
  | 'ready'
  | 'tap'
  | 'tick'
  | 'converge'
  | 'diverge'
  | 'snap';

export function haptic(ms = 12): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(ms);
    } catch {
      // Ignore on unsupported devices.
    }
  }
}

/**
 * Zero-asset Web Audio tactile sound synthesizer inspired by optical emitter hardware.
 * Automatically respects browser autoplay policies by lazily creating/resuming AudioContext
 * strictly on user interaction, and stores mute preference locally per device.
 */
class HoloSoundFx {
  private ctx: AudioContext | null = null;
  private enabled = true;

  constructor() {
    if (typeof localStorage !== 'undefined') {
      try {
        const stored = localStorage.getItem(SFX_STORAGE_KEY);
        if (stored === '0') this.enabled = false;
      } catch {
        // Ignore storage errors.
      }
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(SFX_STORAGE_KEY, on ? '1' : '0');
      } catch {
        // Ignore storage errors.
      }
    }
    if (on) this.play('tick');
  }

  private ensureCtx(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  play(event: SfxEvent): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    switch (event) {
      case 'boot': {
        // Crisp switch snap + rising harmonic glass shimmer.
        this.tone(ctx, now, 180, 920, 0.24, 'triangle', 0.09);
        this.tone(ctx, now + 0.04, 520, 1480, 0.28, 'sine', 0.06);
        this.noiseBurst(ctx, now, 0.14, 2400, 0.045);
        break;
      }
      case 'shutdown': {
        // Reverse horizontal ray collapse sweep.
        this.noiseBurst(ctx, now, 0.18, 1800, 0.045);
        this.tone(ctx, now, 980, 140, 0.26, 'sawtooth', 0.04);
        this.tone(ctx, now + 0.03, 520, 90, 0.22, 'sine', 0.07);
        break;
      }
      case 'flick': {
        this.noiseBurst(ctx, now, 0.055, 3400, 0.03);
        this.tone(ctx, now, 620, 1180, 0.075, 'sine', 0.045);
        break;
      }
      case 'deploy': {
        // Soft optical detach + low settle thump.
        this.tone(ctx, now, 420, 880, 0.12, 'triangle', 0.055);
        this.tone(ctx, now + 0.08, 220, 110, 0.16, 'sine', 0.08);
        break;
      }
      case 'recall': {
        this.tone(ctx, now, 760, 320, 0.12, 'triangle', 0.055);
        this.tone(ctx, now + 0.04, 1280, 620, 0.09, 'sine', 0.035);
        break;
      }
      case 'lock': {
        this.tone(ctx, now, 660, 660, 0.06, 'sine', 0.045);
        this.tone(ctx, now + 0.065, 990, 990, 0.095, 'sine', 0.055);
        break;
      }
      case 'ready': {
        this.tone(ctx, now, 587, 880, 0.08, 'sine', 0.035);
        break;
      }
      case 'tap': {
        this.tone(ctx, now, 780, 520, 0.045, 'triangle', 0.05);
        this.tone(ctx, now + 0.025, 1080, 1320, 0.055, 'sine', 0.035);
        break;
      }
      case 'tick': {
        this.tone(ctx, now, 1200, 820, 0.035, 'triangle', 0.03);
        break;
      }
      case 'converge': {
        // Silky gravitational implosion sweep collapsing into the central singularity orb.
        this.noiseBurst(ctx, now, 0.24, 2600, 0.038);
        this.tone(ctx, now, 960, 190, 0.28, 'sine', 0.065);
        this.tone(ctx, now + 0.03, 640, 120, 0.26, 'triangle', 0.048);
        this.tone(ctx, now + 0.21, 165, 78, 0.14, 'sine', 0.085);
        break;
      }
      case 'diverge': {
        // Crystalline radial bloom outward with crisp harmonic shimmer.
        this.noiseBurst(ctx, now, 0.16, 3600, 0.035);
        this.tone(ctx, now, 220, 660, 0.2, 'triangle', 0.055);
        this.tone(ctx, now + 0.035, 440, 880, 0.26, 'sine', 0.055);
        this.tone(ctx, now + 0.07, 659, 1318, 0.28, 'sine', 0.038);
        break;
      }
      case 'snap': {
        // Ultra-crisp tactile finger-snap optic acknowledgement.
        this.noiseBurst(ctx, now, 0.028, 3200, 0.068);
        this.tone(ctx, now, 1680, 640, 0.042, 'triangle', 0.045);
        this.tone(ctx, now + 0.018, 1240, 1860, 0.055, 'sine', 0.032);
        break;
      }
    }
  }

  private tone(
    ctx: AudioContext,
    startTime: number,
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    peakGain: number,
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(40, freqStart), startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), startTime + duration);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.014, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private noiseBurst(
    ctx: AudioContext,
    startTime: number,
    duration: number,
    centerHz: number,
    peakGain: number,
  ): void {
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(centerHz, startTime);
    filter.Q.setValueAtTime(2.1, startTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.012, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(startTime);
    src.stop(startTime + duration + 0.02);
  }
}

export const soundFx = new HoloSoundFx();

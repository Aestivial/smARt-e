const HIGH_BAND_MIN_HZ = 1800;
const HIGH_BAND_MAX_HZ = 6500;
const LOW_BAND_MIN_HZ = 80;
const LOW_BAND_MAX_HZ = 900;
const REFRACTORY_MS = 720;
const BASELINE_WARMUP_FRAMES = 10;

/**
 * Zero-asset Web Audio AnalyserNode finger-snap transient detector.
 * Identifies crisp high-band (1.8–6.5 kHz) impulses against a rolling ambient baseline
 * combined with time-domain crest ratio and low-band rejection to ignore speech/desk knocks.
 */
export class SnapAudioDetector {
  private readonly onSnap: () => void;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private timeData: Uint8Array<ArrayBuffer> | null = null;
  private rafId = 0;
  private active = false;
  private startGen = 0;

  private highMinBin = 16;
  private highMaxBin = 64;
  private lowMinBin = 1;
  private lowMaxBin = 10;

  private baseline = 0;
  private prevHighRms = 0;
  private warmupFrames = 0;
  private lastSnapMs = -REFRACTORY_MS;

  constructor(onSnap: () => void) {
    this.onSnap = onSnap;
  }

  isActive(): boolean {
    return this.active;
  }

  async start(): Promise<void> {
    if (this.active) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone input is unavailable on this browser.');
    }

    const gen = ++this.startGen;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      video: false,
    });

    if (gen !== this.startGen) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }

    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) {
      for (const track of stream.getTracks()) track.stop();
      throw new Error('Web Audio API is unavailable on this browser.');
    }

    const ctx = new AudioCtor();
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined);
    }

    if (gen !== this.startGen) {
      for (const track of stream.getTracks()) track.stop();
      ctx.close().catch(() => undefined);
      return;
    }

    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.08;
    analyser.minDecibels = -90;
    analyser.maxDecibels = -10;
    source.connect(analyser);

    const binCount = analyser.frequencyBinCount;
    const hzPerBin = ctx.sampleRate / analyser.fftSize;
    this.highMinBin = Math.max(1, Math.floor(HIGH_BAND_MIN_HZ / hzPerBin));
    this.highMaxBin = Math.min(binCount - 1, Math.ceil(HIGH_BAND_MAX_HZ / hzPerBin));
    this.lowMinBin = Math.max(1, Math.floor(LOW_BAND_MIN_HZ / hzPerBin));
    this.lowMaxBin = Math.min(this.highMinBin - 1, Math.ceil(LOW_BAND_MAX_HZ / hzPerBin));

    this.stream = stream;
    this.ctx = ctx;
    this.source = source;
    this.analyser = analyser;
    this.freqData = new Uint8Array(new ArrayBuffer(binCount));
    this.timeData = new Uint8Array(new ArrayBuffer(analyser.fftSize));

    this.baseline = 0.002;
    this.prevHighRms = 0;
    this.warmupFrames = 0;
    this.lastSnapMs = -REFRACTORY_MS;
    this.active = true;

    const tick = () => {
      if (!this.active) return;
      this.analyzeFrame();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop(): void {
    this.startGen++;
    this.active = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    try {
      this.source?.disconnect();
    } catch {
      // Ignore disconnect races.
    }
    try {
      this.analyser?.disconnect();
    } catch {
      // Ignore disconnect races.
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track cleanup failures.
        }
      }
      this.stream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
    this.source = null;
    this.analyser = null;
    this.freqData = null;
    this.timeData = null;
  }

  private analyzeFrame(): void {
    if (!this.analyser || !this.freqData || !this.timeData) return;

    this.analyser.getByteFrequencyData(this.freqData);
    this.analyser.getByteTimeDomainData(this.timeData);

    const minDb = this.analyser.minDecibels;
    const dbRange = this.analyser.maxDecibels - minDb;

    // Convert byte dB bins into linear amplitude RMS for high (1.8–6.5 kHz) and low (80–900 Hz) bands.
    let highSqSum = 0;
    let highPeak = 0;
    const highCount = Math.max(1, this.highMaxBin - this.highMinBin + 1);
    for (let i = this.highMinBin; i <= this.highMaxBin; i++) {
      const db = minDb + (this.freqData[i] / 255) * dbRange;
      const amp = Math.pow(10, db / 20);
      highSqSum += amp * amp;
      if (amp > highPeak) highPeak = amp;
    }
    const highRms = Math.sqrt(highSqSum / highCount);

    let lowSqSum = 0;
    const lowCount = Math.max(1, this.lowMaxBin - this.lowMinBin + 1);
    for (let i = this.lowMinBin; i <= this.lowMaxBin; i++) {
      const db = minDb + (this.freqData[i] / 255) * dbRange;
      const amp = Math.pow(10, db / 20);
      lowSqSum += amp * amp;
    }
    const lowRms = Math.sqrt(lowSqSum / lowCount);

    // Time-domain impulse crest factor (peak / RMS): snaps are razor sharp (>3.2), speech/fans are flat (<2.8).
    let tdPeak = 0;
    let tdSqSum = 0;
    const len = this.timeData.length;
    for (let i = 0; i < len; i++) {
      const s = (this.timeData[i] - 128) / 128;
      const abs = Math.abs(s);
      if (abs > tdPeak) tdPeak = abs;
      tdSqSum += s * s;
    }
    const tdRms = Math.sqrt(tdSqSum / len);
    const crest = tdPeak / Math.max(0.002, tdRms);

    if (this.warmupFrames < BASELINE_WARMUP_FRAMES) {
      this.baseline = this.warmupFrames === 0 ? highRms : this.baseline * 0.72 + highRms * 0.28;
      this.prevHighRms = highRms;
      this.warmupFrames++;
      return;
    }

    const nowMs = performance.now();
    const spikeFloor = 0.011;
    const isStrongSpike = highRms > Math.max(spikeFloor, this.baseline * 4.8);
    const isFastAttack = highRms > this.prevHighRms * 1.9;
    const isHighDominant = highRms > lowRms * 0.92 && highPeak > 0.045;
    const isImpulsive = tdPeak > 0.14 && crest >= 3.15;
    const outOfCooldown = nowMs - this.lastSnapMs >= REFRACTORY_MS;

    if (outOfCooldown && isStrongSpike && isFastAttack && isHighDominant && isImpulsive) {
      this.lastSnapMs = nowMs;
      this.prevHighRms = highRms;
      try {
        this.onSnap();
      } catch {
        // Keep detector alive if consumer callback throws.
      }
      return;
    }

    // Update rolling baseline only on non-spike frames so transients do not mask the next snap.
    if (!isStrongSpike) {
      this.baseline = Math.max(0.0008, this.baseline * 0.92 + highRms * 0.08);
    }
    this.prevHighRms = highRms;
  }
}

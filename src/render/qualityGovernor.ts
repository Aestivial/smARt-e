const tiers = [
  { name: 'saver', label: 'ECO', crystals: 12, interval: 0.075, scale: 0.65 },
  { name: 'balanced', label: 'BAL', crystals: 26, interval: 0.05, scale: 0.82 },
  { name: 'high', label: 'HQ', crystals: 44, interval: 0.033, scale: 1 },
] as const;

export class QualityGovernor {
  private index = 2;
  private elapsed = 0;
  private frames = 0;
  private cooldown = 0;
  private pressure = 0;
  fps = 60;
  get tier() {
    return tiers[this.index];
  }
  sample(dt: number) {
    if (!(dt > 0 && dt < 0.5)) return false;
    this.elapsed += dt;
    this.frames++;
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.elapsed < 0.5) return false;
    this.fps = Math.round(this.frames / this.elapsed);
    this.elapsed = this.frames = 0;
    const direction = this.fps < 39 ? -1 : this.fps >= 56 ? 1 : 0;
    if (!direction || this.cooldown > 0) {
      this.pressure = 0;
      return false;
    }
    this.pressure = this.pressure * direction > 0 ? this.pressure + direction : direction;
    if (this.pressure > -2 && this.pressure < 5) return false;
    const next = Math.min(2, Math.max(0, this.index + direction));
    this.pressure = 0;
    if (next === this.index) return false;
    this.index = next;
    this.cooldown = 2.5;
    return true;
  }
}

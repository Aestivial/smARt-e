export type Point = {x:number; y:number; z:number};
export type Options = {orbRadius:number; tableRadius:number; seed?:number; orbMode?:boolean; height?:number};
type Mood = "neutral"|"happy"|"relaxed"|"surprised";
const moods:Mood[]=["neutral","happy","relaxed","surprised"];
const clamp=(v:number,m:number)=>Math.min(m,Math.max(-m,v));
const rad=Math.PI/180, h=1/120;
const damp=(from:number,to:number,tau:number)=>from+(to-from)*-Math.expm1(-h/tau);
const wrap=(v:number)=>Math.atan2(Math.sin(v),Math.cos(v));

/** Orb-local metres, radians and seconds. +Y up, +Z forward. */
export class YuiChoreography {
  private readonly options: Options;
  private rng: number;
  private ticks = 0;
  private remainder = 0;
  private mode: boolean;
  private radius: number;
  private speed = 0;
  private phase = 0;
  private bank = 0;
  private facing = 0;
  private yaw = 0;
  private pitch = 0;
  private blinkAt: number;
  private glanceAt: number;
  private glanceUntil = 0;
  private nextIdle = 4;
  private tapAt = -Infinity;
  private surpriseEnd = 0;
  private happyEnd = 0;
  private idleEnd = 0;
  private speech = false;
  private weights = { happy: 0, relaxed: 0, surprised: 0, neutral: 1 };
  constructor(options: Options) {
    if (
      ![options.orbRadius, options.tableRadius].every((x) => Number.isFinite(x) && x > 0) ||
      !Number.isFinite(options.height ?? 0)
    )
      throw RangeError('Invalid orbit');
    this.options = { ...options };
    this.rng = options.seed ?? 12345;
    this.mode = !!options.orbMode;
    this.radius = this.target;
    this.blinkAt = 1 + this.random() * 3;
    this.glanceAt = 3 + this.random() * 4;
  }
  private random() {
    this.rng = (Math.imul(this.rng, 1664525) + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }
  private get time() {
    return this.ticks * h;
  }
  private get target() {
    return this.mode ? this.options.orbRadius : this.options.tableRadius;
  }
  onUserTap() {
    if (this.time - this.tapAt < 0.8) return false;
    this.tapAt = this.time;
    this.surpriseEnd = this.time + 0.28;
    this.happyEnd = this.time + 1.6;
    return true;
  }
  onOrbExpand() {
    if (this.mode) return false;
    this.mode = true;
    this.surpriseEnd = this.time + 0.45;
    this.glanceUntil = this.time + 0.75;
    return true;
  }
  onOrbCollapse() {
    if (!this.mode) return false;
    this.mode = false;
    this.idleEnd = this.time + 1.4;
    return true;
  }
  onSpeechStart() {
    this.speech = true;
  }
  onSpeechEnd() {
    if (this.speech) this.happyEnd = this.time + 0.55;
    this.speech = false;
  }
  onIdleTick() {
    if (this.speech || this.time < this.nextIdle) return false;
    this.nextIdle = this.time + 4 + 5 * this.random();
    this.idleEnd = this.time + 1.5;
    return true;
  }
  private readonly frame = {
    position: { x: 0, y: 0, z: 0 },
    bodyYaw: 0,
    bank: 0,
    radius: 0,
    state: 'table',
    headYaw: 0,
    headPitch: 0,
    glancing: false,
    expressions: { ...this.weights, blink: 0 },
  };
  private position() {
    const p = this.frame.position;
    p.x = this.radius * Math.sin(this.phase);
    p.z = this.radius * Math.cos(this.phase);
    p.y = (this.options.height ?? 0) + 0.045 * Math.sin(2 * this.phase);
    return p;
  }
  private advance(camera: Point) {
    this.ticks++;
    const t = this.time;
    if (t >= this.blinkAt + 0.18) this.blinkAt = t + 1.9 + 3.6 * this.random();
    if (t >= this.glanceAt) {
      this.glanceUntil = t + 0.45 + 0.55 * this.random();
      this.glanceAt = t + 4 + 6 * this.random();
    }
    this.onIdleTick();
    // Critically damped radius with retained velocity on reversals.
    const delta = this.radius - this.target,
      c = this.speed + 6 * delta,
      decay = Math.exp(-6 * h);
    this.radius = this.target + (delta + c * h) * decay;
    this.speed = (this.speed - 6 * c * h) * decay;
    const omega = 0.42 + 0.08 * Math.sin(this.phase);
    this.phase += h * omega;
    this.bank = damp(
      this.bank,
      clamp(-Math.atan2(omega * omega * this.radius, 2.5) - 0.09 * this.speed, 12 * rad),
      0.18,
    );
    const p = this.position(),
      orb = t < this.glanceUntil && !this.speech;
    const dx = (orb ? 0 : camera.x) - p.x,
      dz = (orb ? 0 : camera.z) - p.z;
    const dy = (orb ? 0 : camera.y) - p.y,
      horizontal = Math.hypot(dx, dz);
    // Turn the body for targets behind the shoulders. Keep yaw unwrapped.
    const bearing = horizontal < 1e-6 ? this.facing : Math.atan2(dx, dz);
    const error = wrap(bearing - this.facing);
    this.facing += clamp(error * (1 - Math.exp(-h / 0.55)), h * 2.1);
    const aim = clamp(wrap(bearing - this.facing), 35 * rad);
    this.yaw = damp(this.yaw, aim, 0.24);
    this.pitch = damp(this.pitch, clamp(Math.atan2(dy, horizontal), 20 * rad), 0.24);
    const mood: Mood =
      t < this.surpriseEnd
        ? 'surprised'
        : this.speech || t < this.happyEnd
          ? 'happy'
          : t < this.idleEnd
            ? 'relaxed'
            : 'neutral';
    for (const key of moods) this.weights[key] = damp(this.weights[key], key === mood ? 1 : 0, 0.16);
  }
  update(dt: number, camera: Point, orbMode = this.mode) {
    if (!Number.isFinite(dt + camera.x + camera.y + camera.z) || dt < 0 || dt > 60)
      throw RangeError('Expected finite camera coordinates and dt in [0,60]');
    if (orbMode !== this.mode) orbMode ? this.onOrbExpand() : this.onOrbCollapse();
    this.remainder += dt;
    const steps = Math.floor((this.remainder + 1e-10) / h);
    this.remainder -= steps * h;
    for (let i = 0; i < steps; i++) this.advance(camera);
    const u = (this.time - this.blinkAt) / 0.18;
    const blink = u > 0 && u < 1 ? Math.sin(Math.PI * u) ** 2 : 0;
    const out = this.frame;
    this.position();
    out.bodyYaw = this.facing;
    out.bank = this.bank;
    out.radius = this.radius;
    out.state =
      Math.abs(this.radius - this.target) > 1e-4 || Math.abs(this.speed) > 0.001
        ? 'transition'
        : this.mode
          ? 'orb'
          : 'table';
    out.headYaw = this.yaw;
    out.headPitch = this.pitch;
    out.glancing = this.time < this.glanceUntil && !this.speech;
    Object.assign(out.expressions, this.weights);
    out.expressions.blink = blink;
    return out;
  }
}

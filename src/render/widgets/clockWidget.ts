import * as THREE from 'three';
import type { HologramWidget, StyleConfig, TelemetrySnapshot } from '../../core/types';
import { createHoloPanel, drawPanelBackdrop, scrambleLabel, type HoloPanelBundle } from './canvasPanelHelper';
import type { WidgetInstance } from './widgetTypes';

const WAVE_SAMPLES = 64;

export class ClockWidget implements WidgetInstance {
  readonly id: string;
  readonly type = 'clock' as const;
  readonly group: THREE.Group;
  private panel: HoloPanelBundle;
  private lastSecond = -1;
  private lastScrambleMs = 0;
  private lastStyleId = '';
  private lastDecoded = true;
  private title = 'Chrono';
  private subtitle = 'LOCAL SYSTEM TIME';
  private showArc = true;

  // GPU-friendly lightweight multi-strand sine waveform + amber vertical scrub cursor.
  private waveA: THREE.Line;
  private waveB: THREE.Line;
  private cursorLine: THREE.Line;
  private waveMatA: THREE.LineBasicMaterial;
  private waveMatB: THREE.LineBasicMaterial;
  private cursorMat: THREE.LineBasicMaterial;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(widget: HologramWidget, style: StyleConfig) {
    this.id = widget.id;
    this.panel = createHoloPanel(0.26, 0.146, 768, 432, style);
    this.group = this.panel.group;
    this.group.userData.widgetId = widget.id;

    const geoA = new THREE.BufferGeometry();
    geoA.setAttribute('position', new THREE.BufferAttribute(new Float32Array(WAVE_SAMPLES * 3), 3));
    const geoB = new THREE.BufferGeometry();
    geoB.setAttribute('position', new THREE.BufferAttribute(new Float32Array(WAVE_SAMPLES * 3), 3));

    this.waveMatA = new THREE.LineBasicMaterial({
      color: style.primaryHex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
    });
    this.waveMatB = new THREE.LineBasicMaterial({
      color: style.accentHex,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
    });

    this.waveA = new THREE.Line(geoA, this.waveMatA);
    this.waveB = new THREE.Line(geoB, this.waveMatB);
    this.waveA.renderOrder = 3;
    this.waveB.renderOrder = 3;
    this.group.add(this.waveA, this.waveB);

    const curGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -0.05, 0.0022),
      new THREE.Vector3(0, -0.014, 0.0022),
    ]);
    this.cursorMat = new THREE.LineBasicMaterial({
      color: style.secondaryHex,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
    });
    this.cursorLine = new THREE.Line(curGeo, this.cursorMat);
    this.cursorLine.renderOrder = 3;
    this.group.add(this.cursorLine);

    this.disposables.push(geoA, geoB, curGeo, this.waveMatA, this.waveMatB, this.cursorMat);
    this.applyConfig(widget, style);
  }

  applyConfig(widget: HologramWidget, style: StyleConfig): void {
    this.group.visible = widget.visible;
    this.title = widget.label || 'Chrono';
    this.subtitle = String(widget.config?.subtitle ?? 'LOCAL SYSTEM TIME');
    this.showArc = widget.config?.showSecondsArc !== false;
    this.panel.applyStyle(style);
    this.waveMatA.color.set(style.primaryHex);
    this.waveMatB.color.set(style.accentHex);
    this.cursorMat.color.set(style.secondaryHex);
    this.lastSecond = -1;
  }

  setSelected(selected: boolean): void {
    this.panel.selectRing.visible = selected;
  }

  private redraw(style: StyleConfig, decodeProgress: number): void {
    const now = new Date();
    const { ctx, canvas } = this.panel;
    const w = canvas.width;
    const h = canvas.height;
    const label = decodeProgress < 0.98 ? scrambleLabel(this.title, decodeProgress) : this.title;
    drawPanelBackdrop(ctx, w, h, style, label, this.subtitle, '01');

    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    const dateStr = now.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });

    // Stark white tabular clock numerals matching Holo B-Pad hierarchy.
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fbff';
    ctx.font = '700 108px "JetBrains Mono", monospace';
    const mainStr = `${hh}:${mm}`;
    ctx.fillText(mainStr, 48, 178);
    const mainW = ctx.measureText(mainStr).width;

    // Restrained surgical amber sub-readout (:SS).
    ctx.fillStyle = style.secondaryHex;
    ctx.font = '600 46px "JetBrains Mono", monospace';
    ctx.fillText(`:${ss}`, 56 + mainW, 192);

    // Date & timezone micro-row.
    ctx.fillStyle = `${style.primaryHex}cc`;
    ctx.font = '600 17px "JetBrains Mono", monospace';
    const tzOffsetMin = -now.getTimezoneOffset();
    const tzSign = tzOffsetMin >= 0 ? '+' : '-';
    const tzH = String(Math.floor(Math.abs(tzOffsetMin) / 60)).padStart(2, '0');
    ctx.fillText(`${dateStr.toUpperCase()}  //  UTC${tzSign}${tzH}:00`, 52, 238);

    // Compact right-side rate/sync readout column.
    if (this.showArc) {
      const rx = w - 48;
      ctx.textAlign = 'right';
      ctx.fillStyle = `${style.accentHex}70`;
      ctx.font = '500 13px "JetBrains Mono", monospace';
      ctx.fillText('RATE', rx - 76, 146);
      ctx.fillText('SYNC', rx - 76, 174);
      ctx.fillText('MODE', rx - 76, 202);
      ctx.fillStyle = '#f8fbff';
      ctx.font = '600 14px "JetBrains Mono", monospace';
      ctx.fillText('60.00', rx, 146);
      ctx.fillStyle = style.secondaryHex;
      ctx.fillText('LOCK', rx, 174);
      ctx.fillStyle = '#f8fbff';
      ctx.fillText('CHRONO', rx, 202);
    }

    // Bottom horizontal timeline ruler beneath the GPU-animated sine waves.
    const ruleY = 382;
    ctx.strokeStyle = `${style.primaryHex}40`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(48, ruleY);
    ctx.lineTo(w - 48, ruleY);
    ctx.stroke();

    ctx.fillStyle = `${style.accentHex}88`;
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    for (let i = 0; i <= 6; i++) {
      const tx = 48 + ((w - 96) * i) / 6;
      ctx.beginPath();
      ctx.moveTo(tx, ruleY - 8);
      ctx.lineTo(tx, ruleY + 2);
      ctx.stroke();
      ctx.fillText(String(i * 10).padStart(2, '0'), tx, ruleY + 14);
    }

    this.panel.markDirty();
  }

  update(
    _dt: number,
    elapsedSec: number,
    style: StyleConfig,
    _telemetry: TelemetrySnapshot,
    reveal: number,
    flash: number,
  ): void {
    if (!this.group.visible) return;
    this.group.position.y = Math.sin(elapsedSec * 1.45 + 0.8) * 0.003;
    this.panel.updateShader(elapsedSec, reveal, flash);

    // Lightweight GPU sine waveform (0 canvas redraws per frame).
    const waveVisible = reveal > 0.35;
    this.waveA.visible = waveVisible;
    this.waveB.visible = waveVisible;
    this.cursorLine.visible = waveVisible;

    if (waveVisible) {
      const visAlpha = Math.min(1, (reveal - 0.35) / 0.4);
      this.waveMatA.opacity = 0.88 * visAlpha;
      this.waveMatB.opacity = 0.48 * visAlpha;
      this.cursorMat.opacity = 0.95 * visAlpha;

      const xMin = -this.panel.widthM * 0.43;
      const xMax = this.panel.widthM * 0.43;
      const yMid = -0.032;
      const posA = this.waveA.geometry.getAttribute('position') as THREE.BufferAttribute;
      const posB = this.waveB.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < WAVE_SAMPLES; i++) {
        const u = i / (WAVE_SAMPLES - 1);
        const x = xMin + (xMax - xMin) * u;
        const env = Math.sin(u * Math.PI);
        const yA = yMid + Math.sin(u * 16.0 - elapsedSec * 2.8) * 0.014 * env;
        const yB = yMid + Math.cos(u * 11.5 - elapsedSec * 1.9 + 1.2) * 0.010 * env;
        posA.setXYZ(i, x, yA, 0.0018);
        posB.setXYZ(i, x, yB, 0.0016);
      }
      posA.needsUpdate = true;
      posB.needsUpdate = true;

      const secFrac = ((Date.now() / 1000) % 60) / 60;
      this.cursorLine.position.x = xMin + (xMax - xMin) * secFrac;
    }

    const sec = Math.floor(Date.now() / 1000);
    const decodedNow = reveal >= 0.98;
    const nowMs = performance.now();
    const shouldScrambleStep = !decodedNow && nowMs - this.lastScrambleMs > 55;
    if (
      reveal > 0.05 &&
      (sec !== this.lastSecond ||
        this.lastStyleId !== style.id ||
        decodedNow !== this.lastDecoded ||
        shouldScrambleStep)
    ) {
      this.lastSecond = sec;
      this.lastScrambleMs = nowMs;
      this.lastStyleId = style.id;
      this.lastDecoded = decodedNow;
      this.redraw(style, reveal);
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.panel.dispose();
  }
}

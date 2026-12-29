import type { HologramWidget, StyleConfig, TelemetrySnapshot } from '../../core/types';
import { createHoloPanel, drawPanelBackdrop, scrambleLabel, type HoloPanelBundle } from './canvasPanelHelper';
import type { WidgetInstance } from './widgetTypes';

export class TelemetryWidget implements WidgetInstance {
  readonly id: string;
  readonly type = 'telemetry' as const;
  readonly group;
  private panel: HoloPanelBundle;
  private lastDrawMs = 0;
  private lastStyleId = '';
  private lastDecoded = true;
  private title = 'Telemetry';
  private subtitle = 'SPATIAL DIAGNOSTICS';

  constructor(widget: HologramWidget, style: StyleConfig) {
    this.id = widget.id;
    this.panel = createHoloPanel(0.26, 0.146, 768, 432, style);
    this.group = this.panel.group;
    this.group.userData.widgetId = widget.id;
    this.applyConfig(widget, style);
  }

  applyConfig(widget: HologramWidget, style: StyleConfig): void {
    this.group.visible = widget.visible;
    this.title = widget.label || 'Telemetry';
    this.subtitle = String(widget.config?.subtitle ?? 'SPATIAL DIAGNOSTICS');
    this.panel.applyStyle(style);
    this.lastDrawMs = 0;
  }

  setSelected(selected: boolean): void {
    this.panel.selectRing.visible = selected;
  }

  private redraw(style: StyleConfig, t: TelemetrySnapshot, decodeProgress: number): void {
    const { ctx, canvas } = this.panel;
    const w = canvas.width;
    const h = canvas.height;
    const label = decodeProgress < 0.98 ? scrambleLabel(this.title, decodeProgress) : this.title;
    drawPanelBackdrop(ctx, w, h, style, label, this.subtitle, '02');

    // Left column tabular diagnostics.
    const rows: Array<[string, string, boolean?]> = [
      ['TRACKING', t.trackingState.replace('_', ' '), false],
      ['ANCHOR', `${t.visibleTags}/4 LOCKED`, false],
      ['RANGE', `${t.cameraDistanceM.toFixed(2)} M`, false],
      ['RENDER', `${t.fps} FPS`, false],
      ['DRAW / DPR', `${t.drawCalls} DC · ${t.dpr}×`, false],
      ['LINK / PWR', `${t.peerStatus.toUpperCase()} · ${t.batteryPct ?? '--'}%`, true],
    ];

    let y = 136;
    for (const [k, v, amber] of rows) {
      ctx.fillStyle = `${style.primaryHex}99`;
      ctx.font = '500 15px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(k, 48, y);

      ctx.fillStyle = amber ? style.secondaryHex : '#f8fbff';
      ctx.font = '600 19px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(v, 444, y);

      ctx.strokeStyle = `${style.primaryHex}1f`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(48, y + 21);
      ctx.lineTo(444, y + 21);
      ctx.stroke();
      y += 42;
    }

    // Right-side circular reticle gauge (echoes IMU dial in reference video).
    const cx = 602;
    const cy = 242;
    const r = 104;

    ctx.strokeStyle = `${style.primaryHex}30`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 14, 0, Math.PI * 2);
    ctx.stroke();

    // Fine degree ticks around gauge perimeter.
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const r0 = i % 3 === 0 ? r + 2 : r + 6;
      ctx.strokeStyle = i % 9 === 0 ? `${style.secondaryHex}dd` : `${style.primaryHex}55`;
      ctx.lineWidth = i % 9 === 0 ? 2.5 : 1.2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * (r + 12), cy + Math.sin(a) * (r + 12));
      ctx.stroke();
    }

    // Confidence ring track + sweeping value arc.
    const conf = Math.max(0, Math.min(1, t.confidence));
    ctx.strokeStyle = `${style.primaryHex}28`;
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 12, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = conf > 0.65 ? style.primaryHex : style.secondaryHex;
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 12, -Math.PI / 2, -Math.PI / 2 + conf * Math.PI * 2);
    ctx.stroke();

    // Inner crosshair pip.
    ctx.strokeStyle = `${style.secondaryHex}aa`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 24, cy); ctx.lineTo(cx - 8, cy);
    ctx.moveTo(cx + 8, cy); ctx.lineTo(cx + 24, cy);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#f8fbff';
    ctx.font = '700 44px "JetBrains Mono", monospace';
    ctx.fillText(`${Math.round(conf * 100)}%`, cx, cy - 10);
    ctx.fillStyle = `${style.secondaryHex}ee`;
    ctx.font = '600 13px "JetBrains Mono", monospace';
    ctx.fillText('CONFIDENCE', cx, cy + 28);

    // Subtle footer hairline.
    ctx.textAlign = 'right';
    ctx.fillStyle = `${style.accentHex}70`;
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.fillText('METRIC // TABLE ROOT', w - 48, h - 42);

    this.panel.markDirty();
  }

  update(
    _dt: number,
    elapsedSec: number,
    style: StyleConfig,
    telemetry: TelemetrySnapshot,
    reveal: number,
    flash: number,
  ): void {
    if (!this.group.visible) return;
    this.group.position.y = Math.sin(elapsedSec * 1.25 + 2.1) * 0.003;
    this.panel.updateShader(elapsedSec, reveal, flash);

    const now = performance.now();
    const decodedNow = reveal >= 0.98;
    if (
      reveal > 0.05 &&
      (now - this.lastDrawMs > 300 || this.lastStyleId !== style.id || decodedNow !== this.lastDecoded)
    ) {
      this.lastDrawMs = now;
      this.lastStyleId = style.id;
      this.lastDecoded = decodedNow;
      this.redraw(style, telemetry, reveal);
    }
  }

  dispose(): void {
    this.panel.dispose();
  }
}

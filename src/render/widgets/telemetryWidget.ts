import type { HologramWidget, StyleConfig, TelemetrySnapshot } from '../../core/types';
import { createHoloPanel, drawPanelBackdrop, type HoloPanelBundle } from './canvasPanelHelper';
import type { WidgetInstance } from './widgetTypes';

export class TelemetryWidget implements WidgetInstance {
  readonly id: string;
  readonly group;
  private panel: HoloPanelBundle;
  private lastDrawMs = 0;
  private lastStyleId = '';
  private title = 'System Telemetry';
  private subtitle = 'SPATIAL DIAGNOSTICS';
  private baseY = 0.14;

  constructor(widget: HologramWidget, style: StyleConfig) {
    this.id = widget.id;
    this.panel = createHoloPanel(0.24, 0.135, 512, 288);
    this.group = this.panel.group;
    this.group.userData.widgetId = widget.id;
    this.applyConfig(widget, style);
  }

  applyConfig(widget: HologramWidget, style: StyleConfig): void {
    this.group.visible = widget.visible;
    this.baseY = widget.position.y;
    this.group.position.set(widget.position.x, widget.position.y, widget.position.z);
    this.group.rotation.y = widget.rotationY;
    this.group.scale.setScalar(widget.scale);
    this.title = widget.label || 'System Telemetry';
    this.subtitle = String(widget.config?.subtitle ?? 'SPATIAL DIAGNOSTICS');
    this.panel.applyStyle(style);
    this.lastDrawMs = 0;
  }

  setSelected(selected: boolean): void {
    this.panel.selectRing.visible = selected;
  }

  private redraw(style: StyleConfig, t: TelemetrySnapshot): void {
    const { ctx, canvas } = this.panel;
    const w = canvas.width;
    const h = canvas.height;
    drawPanelBackdrop(ctx, w, h, style, this.title, this.subtitle);

    const rows: Array<[string, string]> = [
      ['TRACKING', t.trackingState.replace('_', ' ')],
      ['ANCHOR TAGS', `${t.visibleTags} / 4 LOCKED`],
      ['CONFIDENCE', `${Math.round(t.confidence * 100)}%`],
      ['RANGE', `${t.cameraDistanceM.toFixed(2)} m`],
      ['FPS / DRAW', `${t.fps} FPS  ·  ${t.drawCalls} DC`],
      ['LINK / PWR', `${t.peerStatus.toUpperCase()}  ·  ${t.batteryPct ?? '--'}%`],
    ];

    let y = 84;
    for (const [k, v] of rows) {
      ctx.fillStyle = `${style.primaryHex}aa`;
      ctx.font = '600 15px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(k, 30, y);

      ctx.fillStyle = style.accentHex;
      ctx.font = '600 16px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(v, w - 30, y);

      ctx.strokeStyle = `${style.primaryHex}22`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(28, y + 14);
      ctx.lineTo(w - 28, y + 14);
      ctx.stroke();
      y += 28;
    }

    // Confidence progress bar at bottom.
    const barX = 30;
    const barY = h - 32;
    const barW = w - 60;
    ctx.fillStyle = `${style.primaryHex}22`;
    ctx.fillRect(barX, barY, barW, 10);
    ctx.fillStyle = t.confidence > 0.65 ? style.primaryHex : style.secondaryHex;
    ctx.fillRect(barX, barY, Math.max(8, barW * Math.min(1, t.confidence)), 10);

    this.panel.markDirty();
  }

  update(_dt: number, elapsedSec: number, style: StyleConfig, telemetry: TelemetrySnapshot): void {
    if (!this.group.visible) return;
    this.group.position.y = this.baseY + Math.sin(elapsedSec * 1.25 + 2.1) * 0.004;
    const now = performance.now();
    if (now - this.lastDrawMs > 320 || this.lastStyleId !== style.id) {
      this.lastDrawMs = now;
      this.lastStyleId = style.id;
      this.redraw(style, telemetry);
    }
  }

  dispose(): void {
    this.panel.dispose();
  }
}

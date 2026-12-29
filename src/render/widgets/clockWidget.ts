import type { HologramWidget, StyleConfig, TelemetrySnapshot } from '../../core/types';
import { createHoloPanel, drawPanelBackdrop, type HoloPanelBundle } from './canvasPanelHelper';
import type { WidgetInstance } from './widgetTypes';

export class ClockWidget implements WidgetInstance {
  readonly id: string;
  readonly group;
  private panel: HoloPanelBundle;
  private lastSecond = -1;
  private lastStyleId = '';
  private title = 'Chronometer';
  private subtitle = 'LOCAL SYSTEM TIME';
  private showArc = true;
  private baseY = 0.135;

  constructor(widget: HologramWidget, style: StyleConfig) {
    this.id = widget.id;
    this.panel = createHoloPanel(0.24, 0.13, 512, 276);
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
    this.title = widget.label || 'Chronometer';
    this.subtitle = String(widget.config?.subtitle ?? 'LOCAL SYSTEM TIME');
    this.showArc = widget.config?.showSecondsArc !== false;
    this.panel.applyStyle(style);
    this.lastSecond = -1;
  }

  setSelected(selected: boolean): void {
    this.panel.selectRing.visible = selected;
  }

  private redraw(style: StyleConfig): void {
    const now = new Date();
    const { ctx, canvas } = this.panel;
    const w = canvas.width;
    const h = canvas.height;
    drawPanelBackdrop(ctx, w, h, style, this.title, this.subtitle);

    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    const dateStr = now.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });

    // Circular seconds arc gauge on the right side.
    if (this.showArc) {
      const cx = w - 92;
      const cy = 160;
      const r = 56;
      ctx.strokeStyle = `${style.primaryHex}33`;
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();

      const secFrac = now.getSeconds() / 60;
      ctx.strokeStyle = style.secondaryHex;
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + secFrac * Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = style.accentHex;
      ctx.font = '600 28px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ss, cx, cy);
      ctx.fillStyle = `${style.primaryHex}aa`;
      ctx.font = '500 11px "JetBrains Mono", monospace';
      ctx.fillText('SEC', cx, cy + 28);
    }

    ctx.fillStyle = style.accentHex;
    ctx.font = '700 84px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${hh}:${mm}`, 30, 148);

    ctx.fillStyle = `${style.primaryHex}dd`;
    ctx.font = '600 20px "Rajdhani", sans-serif';
    ctx.fillText(dateStr.toUpperCase(), 34, 212);

    ctx.fillStyle = `${style.secondaryHex}bb`;
    ctx.font = '500 13px "JetBrains Mono", monospace';
    ctx.fillText(`UTC ${now.getTimezoneOffset() <= 0 ? '+' : '-'}${Math.abs(Math.floor(now.getTimezoneOffset() / 60)).toString().padStart(2, '0')}:00  //  LOCKED`, 34, 240);

    this.panel.markDirty();
  }

  update(_dt: number, elapsedSec: number, style: StyleConfig, _telemetry: TelemetrySnapshot): void {
    if (!this.group.visible) return;
    this.group.position.y = this.baseY + Math.sin(elapsedSec * 1.45 + 0.8) * 0.004;
    const sec = Math.floor(Date.now() / 1000);
    if (sec !== this.lastSecond || this.lastStyleId !== style.id) {
      this.lastSecond = sec;
      this.lastStyleId = style.id;
      this.redraw(style);
    }
  }

  dispose(): void {
    this.panel.dispose();
  }
}

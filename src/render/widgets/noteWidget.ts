import type { HologramWidget, StyleConfig, TelemetrySnapshot } from '../../core/types';
import { createHoloPanel, drawPanelBackdrop, type HoloPanelBundle } from './canvasPanelHelper';
import type { WidgetInstance } from './widgetTypes';

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/);
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width > maxWidth && line) {
        out.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    out.push(line);
  }
  return out.slice(0, 6);
}

export class NoteWidget implements WidgetInstance {
  readonly id: string;
  readonly group;
  private panel: HoloPanelBundle;
  private title = 'Spatial Note';
  private subtitle = 'LIVE NOTE';
  private text = '';
  private baseY = 0.11;
  private dirty = true;

  constructor(widget: HologramWidget, style: StyleConfig) {
    this.id = widget.id;
    this.panel = createHoloPanel(0.22, 0.125, 512, 290);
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
    this.title = widget.label || 'Spatial Note';
    this.subtitle = String(widget.config?.subtitle ?? 'LIVE NOTE');
    this.text = String(widget.config?.text ?? 'Empty memo');
    this.panel.applyStyle(style);
    this.dirty = true;
  }

  setSelected(selected: boolean): void {
    this.panel.selectRing.visible = selected;
  }

  private redraw(style: StyleConfig): void {
    const { ctx, canvas } = this.panel;
    const w = canvas.width;
    const h = canvas.height;
    drawPanelBackdrop(ctx, w, h, style, this.title, this.subtitle);

    ctx.fillStyle = style.accentHex;
    ctx.font = '500 28px "Rajdhani", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const lines = wrapLines(ctx, this.text, w - 68);
    lines.forEach((line, i) => {
      ctx.fillText(line, 34, 80 + i * 33);
    });

    ctx.fillStyle = `${style.secondaryHex}bb`;
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText('SYNC // REAL-TIME', w - 26, h - 28);
    this.panel.markDirty();
  }

  update(_dt: number, elapsedSec: number, style: StyleConfig, _telemetry: TelemetrySnapshot): void {
    if (!this.group.visible) return;
    this.group.position.y = this.baseY + Math.sin(elapsedSec * 1.1 + 3.2) * 0.004;
    if (this.dirty) {
      this.dirty = false;
      this.redraw(style);
    }
  }

  dispose(): void {
    this.panel.dispose();
  }
}

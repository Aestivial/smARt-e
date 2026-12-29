import type { HologramWidget, StyleConfig, TelemetrySnapshot } from '../../core/types';
import { createHoloPanel, drawPanelBackdrop, scrambleLabel, type HoloPanelBundle } from './canvasPanelHelper';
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
  return out.slice(0, 5);
}

export class NoteWidget implements WidgetInstance {
  readonly id: string;
  readonly type = 'note' as const;
  readonly group;
  private panel: HoloPanelBundle;
  private title = 'Note';
  private subtitle = 'LIVE NOTE';
  private text = '';
  private dirty = true;
  private lastStyleId = '';
  private lastDecoded = true;

  constructor(widget: HologramWidget, style: StyleConfig) {
    this.id = widget.id;
    this.panel = createHoloPanel(0.24, 0.135, 768, 432, style);
    this.group = this.panel.group;
    this.group.userData.widgetId = widget.id;
    this.applyConfig(widget, style);
  }

  applyConfig(widget: HologramWidget, style: StyleConfig): void {
    this.group.visible = widget.visible;
    this.title = widget.label || 'Note';
    this.subtitle = String(widget.config?.subtitle ?? 'LIVE NOTE');
    this.text = String(widget.config?.text ?? 'Empty memo');
    this.panel.applyStyle(style);
    this.dirty = true;
  }

  setSelected(selected: boolean): void {
    this.panel.selectRing.visible = selected;
  }

  private redraw(style: StyleConfig, decodeProgress: number): void {
    const { ctx, canvas } = this.panel;
    const w = canvas.width;
    const h = canvas.height;
    const label = decodeProgress < 0.98 ? scrambleLabel(this.title, decodeProgress) : this.title;
    drawPanelBackdrop(ctx, w, h, style, label, this.subtitle, '03');

    ctx.fillStyle = '#f8fbff';
    ctx.font = '500 42px "Rajdhani", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const lines = wrapLines(ctx, this.text, w - 104);
    lines.forEach((line, i) => {
      ctx.fillText(line, 52, 128 + i * 50);
    });

    ctx.strokeStyle = `${style.primaryHex}30`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(48, h - 66);
    ctx.lineTo(w - 48, h - 66);
    ctx.stroke();

    ctx.fillStyle = `${style.secondaryHex}ee`;
    ctx.font = '500 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('SYNC // REAL-TIME', w - 48, h - 42);

    ctx.fillStyle = `${style.accentHex}88`;
    ctx.textAlign = 'left';
    ctx.fillText(`${lines.length} LINES · EDITABLE`, 48, h - 42);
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
    this.group.position.y = Math.sin(elapsedSec * 1.1 + 3.2) * 0.003;
    this.panel.updateShader(elapsedSec, reveal, flash);

    const decodedNow = reveal >= 0.98;
    if (reveal > 0.05 && (this.dirty || this.lastStyleId !== style.id || decodedNow !== this.lastDecoded)) {
      this.dirty = false;
      this.lastStyleId = style.id;
      this.lastDecoded = decodedNow;
      this.redraw(style, reveal);
    }
  }

  dispose(): void {
    this.panel.dispose();
  }
}

import { soundFx } from '../core/soundFx';
import { YuiVrmStage } from '../render/yuiVrmStage';
import type { ModeController } from './baseMode';
import { escapeHtml, ICONS } from './controlsHelper';

declare global {
  interface Window {
    yuiStage?: {
      playGreeting: () => void;
      playGesture: () => void;
      setExpression: (name: string, weight: number) => void;
      setLipSyncRms: (rms: number) => void;
      setLipSyncTarget: (target: Partial<Record<'aa' | 'ih' | 'ou' | 'ee' | 'oh', number>>) => void;
      setSpeechActive: (speaking: boolean) => void;
      getExpressionNames: () => string[];
    };
  }
}

const EXPRESSION_CHIPS = ['neutral', 'happy', 'relaxed', 'surprised', 'sad', 'angry', 'aa', 'blink'] as const;

/**
 * Transparent holographic Three.js showcase route (`/#yui`) running `@pixiv/three-vrm`
 * + Mixamo retargeting on `yui_vroid.vrm`, `hover.fbx`, `wave.fbx`, and `talk.fbx`.
 * Exposes `window.yuiStage` for console/external integration.
 */
export function mountYuiPreviewMode(
  root: HTMLElement,
  onNavigate: (hash: string) => void,
): ModeController {
  root.innerHTML = `
    <div class="viewport-stage" style="background: radial-gradient(56% 52% at 50% 42%, rgba(82, 236, 255, 0.14), rgba(255, 110, 199, 0.08) 48%, rgba(5, 9, 17, 0.96) 86%);">
      <canvas class="webgl-canvas" id="yui-stage-canvas"></canvas>

      <div class="hud-overlay">
        <div class="top-bar hud-interactive">
          <div class="status-group">
            <span class="status-dot expanded" id="yui-status-dot"></span>
            <span id="yui-status-text">INITIALIZING VRM…</span>
          </div>

          <nav class="pill-dock" aria-label="Yui stage navigation">
            <button class="hud-pill" id="btn-yui-sim" title="Workbench">
              ${ICONS.cube}<span class="pill-label-hide-sm">Workbench</span>
            </button>
            <button class="hud-pill" id="btn-yui-home" title="Home" aria-label="Home">
              ${ICONS.home}
            </button>
          </nav>
        </div>

        <div class="viewer-bottom-slot" style="width:min(520px, calc(100vw - 40px));">
          <div class="sel-bar hud-interactive" style="gap:6px;padding:7px 10px;">
            <button class="hud-btn small primary" id="btn-yui-wave">Wave Greeting</button>
            <button class="hud-btn small" id="btn-yui-talk">Talk Gesture</button>
            <span class="pill-sep" aria-hidden="true"></span>
            <div id="yui-expr-chips" style="display:flex;align-items:center;gap:4px;overflow-x:auto;">
              ${EXPRESSION_CHIPS.map(
                (name) =>
                  `<button class="hud-btn small ${name === 'neutral' ? 'active' : ''}" data-expr="${escapeHtml(name)}">${escapeHtml(name)}</button>`,
              ).join('')}
            </div>
          </div>
          <div class="glass-surface hud-interactive" style="display:flex;align-items:center;gap:10px;padding:6px 14px;border-radius:999px;width:min(280px, 100%);">
            <span class="mono" style="font-size:10px;color:var(--text-muted);white-space:nowrap;">WEIGHT</span>
            <input class="hud-range" id="yui-expr-weight" type="range" min="0" max="1" step="0.05" value="1" aria-label="Expression weight" />
            <span class="mono" id="yui-expr-val" style="font-size:10px;min-width:28px;text-align:right;">1.00</span>
          </div>
        </div>
      </div>
    </div>
  `;

  const canvasEl = root.querySelector<HTMLCanvasElement>('#yui-stage-canvas')!;
  const statusDot = root.querySelector<HTMLSpanElement>('#yui-status-dot')!;
  const statusTxt = root.querySelector<HTMLSpanElement>('#yui-status-text')!;
  const weightInput = root.querySelector<HTMLInputElement>('#yui-expr-weight')!;
  const weightVal = root.querySelector<HTMLSpanElement>('#yui-expr-val')!;

  let activeExpr = 'neutral';
  let lastExpr = 'neutral';

  const stage = new YuiVrmStage({
    canvas: canvasEl,
    onStatus(msg) {
      statusTxt.textContent = msg.toUpperCase();
    },
    onReady() {
      statusDot.className = 'status-dot locked';
      statusTxt.textContent = 'YUI LIVE · BAKED HOVER (NO FBX)';
    },
    onError(err) {
      statusDot.className = 'status-dot searching';
      statusTxt.textContent = `ERROR: ${err.message.slice(0, 42)}`;
    },
  });

  window.yuiStage = {
    playGreeting: () => stage.playGreeting(),
    playGesture: () => stage.playGesture(),
    setExpression: (name, weight) => stage.setExpression(name, weight),
    setLipSyncRms: (rms) => stage.setLipSyncRms(rms),
    setLipSyncTarget: (target) => stage.setLipSyncTarget(target),
    setSpeechActive: (speaking) => stage.setSpeechActive(speaking),
    getExpressionNames: () => stage.getExpressionNames(),
  };

  const applyExpression = (name: string, weight: number) => {
    if (lastExpr && lastExpr !== name && lastExpr !== 'neutral') {
      stage.setExpression(lastExpr, 0);
    }
    stage.setExpression(name, weight);
    lastExpr = name;
  };

  const onResize = () => stage.resize(window.innerWidth, window.innerHeight);
  window.addEventListener('resize', onResize);

  root.querySelector('#btn-yui-wave')?.addEventListener('click', () => {
    soundFx.play('ready');
    stage.playGreeting();
  });

  root.querySelector('#btn-yui-talk')?.addEventListener('click', () => {
    soundFx.play('tap');
    stage.playGesture();
  });

  root.querySelectorAll<HTMLButtonElement>('[data-expr]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.expr;
      if (!name) return;
      activeExpr = name;
      root.querySelectorAll<HTMLButtonElement>('[data-expr]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      const w = Number(weightInput.value);
      applyExpression(name, name === 'neutral' ? 0 : w);
      soundFx.play('tick');
    });
  });

  weightInput.addEventListener('input', () => {
    const w = Number(weightInput.value);
    weightVal.textContent = w.toFixed(2);
    if (activeExpr !== 'neutral') {
      stage.setExpression(activeExpr, w);
    }
  });

  root.querySelector('#btn-yui-sim')?.addEventListener('click', () => onNavigate('#sim'));
  root.querySelector('#btn-yui-home')?.addEventListener('click', () => onNavigate('#home'));

  return {
    dispose() {
      window.removeEventListener('resize', onResize);
      delete window.yuiStage;
      stage.dispose();
    },
  };
}

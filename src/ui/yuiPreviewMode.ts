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
 * + Mixamo retargeting on `yui_vroid_mobile.vrm` and `clips_baked.bin`.
 * Exposes `window.yuiStage` for console/external integration.
 */
export function mountYuiPreviewMode(
  root: HTMLElement,
  onNavigate: (hash: string) => void,
): ModeController {
  root.innerHTML = `
    <div class="viewport-stage yui-stage">
      <div class="aureole" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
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

        <div class="viewer-bottom-slot yui-console glass-surface hud-interactive">
          <div class="yui-actions">
            <button class="hud-btn primary" id="btn-yui-wave">Wave</button>
            <button class="hud-btn" id="btn-yui-talk">Talk</button>
            <button class="hud-btn" id="btn-yui-wings" aria-pressed="true" disabled>Wings</button>
          </div>
          <div id="yui-expr-chips" aria-label="Expression">
              ${EXPRESSION_CHIPS.map(
                (name) =>
                  `<button class="hud-btn small ${name === 'neutral' ? 'active' : ''}" data-expr="${escapeHtml(name)}">${escapeHtml(name)}</button>`,
              ).join('')}
          </div>
          <div class="yui-weight">
            <label class="mono" for="yui-expr-weight">Intensity</label>
            <input class="hud-range" id="yui-expr-weight" type="range" min="0" max="1" step="0.05" value="1" aria-label="Expression weight" />
            <span class="mono" id="yui-expr-val" style="font-size:10px;min-width:28px;text-align:right;">1.00</span>
          </div>
        </div>
      </div>
    </div>
  `;

  const listeners = new AbortController();
  const canvasEl = root.querySelector<HTMLCanvasElement>('#yui-stage-canvas')!;
  const wings = root.querySelector<HTMLButtonElement>('#btn-yui-wings')!;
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
      wings.disabled = false;
      statusTxt.textContent = 'YUI · LIVE';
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

  wings.onclick = () => {
    const enabled = wings.getAttribute('aria-pressed') !== 'true';
    wings.setAttribute('aria-pressed', String(enabled));
    stage.showWings(enabled);
  };
  const onResize = () => stage.resize(window.innerWidth, window.innerHeight);
  window.addEventListener('resize', onResize);

  root.querySelector('#btn-yui-wave')?.addEventListener(
    'click',
    () => {
      soundFx.play('ready');
      stage.playGreeting();
    },
    { signal: listeners.signal },
  );

  root.querySelector('#btn-yui-talk')?.addEventListener(
    'click',
    () => {
      soundFx.play('tap');
      stage.playGesture();
    },
    { signal: listeners.signal },
  );

  root.querySelectorAll<HTMLButtonElement>('[data-expr]').forEach((btn) => {
    btn.addEventListener(
      'click',
      () => {
        const name = btn.dataset.expr;
        if (!name) return;
        activeExpr = name;
        root.querySelectorAll<HTMLButtonElement>('[data-expr]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        const w = Number(weightInput.value);
        applyExpression(name, name === 'neutral' ? 0 : w);
        soundFx.play('tick');
      },
      { signal: listeners.signal },
    );
  });

  weightInput.addEventListener(
    'input',
    () => {
      const w = Number(weightInput.value);
      weightVal.textContent = w.toFixed(2);
      if (activeExpr !== 'neutral') {
        stage.setExpression(activeExpr, w);
      }
    },
    { signal: listeners.signal },
  );

  root
    .querySelector('#btn-yui-sim')
    ?.addEventListener('click', () => onNavigate('#sim'), { signal: listeners.signal });
  root
    .querySelector('#btn-yui-home')
    ?.addEventListener('click', () => onNavigate('#home'), { signal: listeners.signal });

  return {
    dispose() {
      window.removeEventListener('resize', onResize);
      listeners.abort();
      wings.onclick = null;
      delete window.yuiStage;
      stage.dispose();
    },
  };
}

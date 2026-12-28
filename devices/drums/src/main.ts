import { runDevice, type SurfaceApi } from '@wubl/device/flow';
import { VOICES, definition } from './device.ts';

const ORANGE = '#FF6B1A';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const FADE_MS = 260;

/** Eight display-only pads, 2 × 4, that flash on each hit. The shell owns focus, so pads take no input. */
function surface(root: HTMLElement, api: SurfaceApi): void {
  root.style.cssText += `;background:#050507;box-sizing:border-box;padding:16px;display:grid;grid-template-columns:repeat(4,1fr);grid-template-rows:repeat(2,1fr);gap:12px;pointer-events:none;user-select:none;font-family:${MONO}`;
  const pads = VOICES.map((name, i) => {
    const pad = document.createElement('div');
    pad.style.cssText = 'position:relative;border-radius:14px;background:#121216;border:1.5px solid #22222A;overflow:hidden';
    const glow = document.createElement('div');
    glow.style.cssText = `position:absolute;inset:0;background:${ORANGE};opacity:0`;
    const label = document.createElement('div');
    label.textContent = name;
    label.style.cssText = 'position:absolute;left:14px;bottom:10px;font-size:22px;font-weight:800;letter-spacing:-0.02em;color:#EDEDF0';
    const note = document.createElement('div');
    note.textContent = String(36 + i);
    note.style.cssText = 'position:absolute;right:12px;top:10px;font-size:11px;font-weight:700;color:#9A9AA6';
    pad.append(glow, label, note);
    root.append(pad);
    return { pad, glow, label, note, lit: -1 };
  });
  const frame = (): void => {
    const now = performance.now();
    const { activity } = api.view();
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i]!;
      const t = activity.get(36 + i);
      const k = t === undefined ? 0 : Math.max(0, 1 - (now - t) / FADE_MS);
      const q = Math.round(k * 20) / 20; // only touch the DOM when the step changes
      if (q === p.lit) continue;
      p.lit = q;
      p.glow.style.opacity = String(q);
      const on = q > 0.35;
      p.label.style.color = on ? '#050507' : '#EDEDF0';
      p.note.style.color = on ? '#050507' : '#9A9AA6';
      p.pad.style.borderColor = q > 0 ? ORANGE : '#22222A';
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

runDevice(definition, { surface });

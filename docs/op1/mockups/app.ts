// Mockup board: every OP-1 screen with four encoders you can drag (or turn with the wheel).
import { screens, W, H, ENC, type ScreenState } from '../../../packages/op1/src/index.ts';

const board = document.getElementById('board')!;
const scale = 1;
const t0 = performance.now();
const cards = screens.map((sc) => {
  const card = document.createElement('section');
  card.className = 'card'; card.id = sc.id;
  const h = document.createElement('h2'); h.textContent = `${sc.title} · ${sc.kind}`;
  const cv = document.createElement('canvas');
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  cv.width = W * dpr * scale; cv.height = H * dpr * scale;
  cv.style.width = `${W * scale}px`; cv.style.height = `${H * scale}px`;
  const g = cv.getContext('2d')!; g.scale(dpr * scale, dpr * scale);
  const v: [number, number, number, number] = [0.48, 0.48, 0.48, 0.3];
  const s2: [number, number, number, number] = [0.5, 0.5, 0.5, 0.5];
  const st = { shift: false, touched: -1 };
  const row = document.createElement('div'); row.className = 'encs';
  sc.labels.forEach((lab, i) => {
    const l = document.createElement('label');
    const inp = document.createElement('input');
    inp.type = 'range'; inp.min = '0'; inp.max = '1'; inp.step = '0.001'; inp.value = String(v[i]);
    inp.style.accentColor = ENC[i]!;
    inp.oninput = () => { (st.shift ? s2 : v)[i] = +inp.value; st.touched = i; };
    l.append(inp, document.createTextNode(lab)); row.append(l);
  });
  const sh = document.createElement('label');
  const cb = document.createElement('input'); cb.type = 'checkbox'; cb.onchange = () => { st.shift = cb.checked; };
  sh.append(cb, document.createTextNode('shift')); row.append(sh);
  card.append(h, cv, row); board.append(card);
  return { sc, g, v, s2, st };
});

const frame = (now: number): void => {
  const t = (now - t0) / 1000;
  const level = 0.5 + 0.5 * Math.sin(t * 6) * Math.sin(t * 1.3);
  const frozen = (window as unknown as { __freeze?: number }).__freeze;
  for (const c of cards) {
    const s: ScreenState = { v: c.v, s: c.s2, shift: c.st.shift, t: frozen ?? t, level: frozen !== undefined ? 0.6 : level, notes: [60], touched: c.st.touched };
    c.g.save(); c.sc.draw(c.g, s); c.g.restore();
  }
  requestAnimationFrame(frame);
};
requestAnimationFrame(frame);

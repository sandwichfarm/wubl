import { paramFromUnit, runDevice, unitFromParam } from '@wubl/device/flow';
import { definition } from './device.ts';

const spec = (id: string) => definition.params.find((p) => p.id === id)!;
const CUT = spec('cutoff');
const RES = spec('reso');

// Small surface: the filter's response curve. Drag left/right for cutoff, up/down for resonance.
runDevice(definition, {
  surface(root, api) {
    const { w, h } = definition.surface!;
    const canvas = document.createElement('canvas');
    const dpr = window.devicePixelRatio || 1;
    canvas.width = w * dpr; canvas.height = h * dpr;
    canvas.style.cssText = `width:${w}px;height:${h}px;cursor:crosshair;touch-action:none`;
    root.append(canvas);
    const g = canvas.getContext('2d');
    if (!g) return;
    g.scale(dpr, dpr);

    let drag: { x: number; y: number; cu: number; ru: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      const p = api.view().params;
      drag = { x: e.clientX, y: e.clientY, cu: unitFromParam(CUT, p.cutoff!), ru: unitFromParam(RES, p.reso!) };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      api.setParam('cutoff', paramFromUnit(CUT, drag.cu + (e.clientX - drag.x) / w));
      api.setParam('reso', paramFromUnit(RES, drag.ru - (e.clientY - drag.y) / h));
    });
    const end = () => { drag = null; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);

    const frame = () => {
      const p = api.view().params;
      let last = 0;
      for (const t of api.view().activity.values()) last = Math.max(last, t);
      const flash = Math.max(0, 1 - (performance.now() - last) / 250);

      g.fillStyle = '#0B0D08';
      g.fillRect(0, 0, w, h);
      g.strokeStyle = '#1E2416';
      g.lineWidth = 1;
      for (let i = 1; i < 8; i++) { const x = (i / 8) * w; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }

      // Approximate lowpass magnitude, log frequency 20 Hz … 20 kHz.
      const fc = p.cutoff!, q = p.reso!, poles = p.poles === 1 ? 2 : 4;
      g.beginPath();
      for (let x = 0; x <= w; x += 2) {
        const f = 20 * Math.pow(1000, x / w);
        const r = f / fc;
        const mag = 1 / Math.sqrt(Math.pow(1 + r * r, poles / 2)) * (1 + q * 3 * Math.exp(-((Math.log2(r)) ** 2) * 12));
        const db = 20 * Math.log10(Math.max(mag, 1e-4));
        const y = h * 0.35 - db * (h / 70);
        if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.strokeStyle = `rgba(200,240,60,${0.7 + 0.3 * flash})`;
      g.lineWidth = 2 + flash * 1.5;
      g.stroke();

      g.fillStyle = `rgba(200,240,60,${0.25 + 0.75 * flash})`;
      g.beginPath(); g.arc(w - 10, 10, 4, 0, Math.PI * 2); g.fill();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  },
});

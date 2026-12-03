import { formatParam, unitFromParam, type ParamSpec, type SurfaceApi } from '@wubl/device';
import { H, W, type Screen, type ScreenState } from './kit.ts';
import { meter } from './meter.ts';

export interface SurfaceConfig {
  /** The four params on the screen, Q W E R. */
  t1: readonly [string, string, string, string];
  /** dsynth/dbox: the shift page's four params. The screen shows it while one of them was the last turned. */
  shift?: readonly [string, string, string, string];
  params: readonly ParamSpec[];
}

/** Draw an OP-1 screen as a module's surface, at up to 30 fps. */
export function op1Surface(screen: Screen, cfg: SurfaceConfig) {
  return (root: HTMLElement, api: SurfaceApi): void => {
    const cv = document.createElement('canvas');
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    cv.width = W * dpr; cv.height = H * dpr;
    cv.style.cssText = `width:${W}px;height:${H}px;display:block;background:#000`;
    root.append(cv);
    const g = cv.getContext('2d');
    if (!g) return;
    const spec = new Map(cfg.params.map((p) => [p.id, p]));
    const ids = [...cfg.t1, ...(cfg.shift ?? [])];
    const prev = new Map<string, number>();
    const v: [number, number, number, number] = [0, 0, 0, 0];
    const s: [number, number, number, number] = [0, 0, 0, 0];
    const text: [string, string, string, string] = ['', '', '', ''];
    let touched = -1; let shift = false;
    const t0 = performance.now(); let last = 0;
    const unit = (id: string, x: number): number => { const p = spec.get(id); return p ? unitFromParam(p, x) : 0; };
    const fmt = (id: string, x: number): string => {
      const p = spec.get(id); if (!p) return '';
      return formatParam(p, x).replace(/%$/, '');
    };
    // Draw only while the frame is on screen: all module frames share one process.
    let visible = true;
    if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver((es) => { visible = es.some((e) => e.isIntersecting); }).observe(cv);
    const frame = (now: number): void => {
      requestAnimationFrame(frame);
      if (!visible || document.hidden || now - last < 33) return;
      last = now;
      const view = api.view();
      const pv = view.params;
      ids.forEach((id, i) => {
        const x = pv[id] ?? spec.get(id)?.default ?? 0;
        const before = prev.get(id);
        if (before !== undefined && before !== x) { touched = i % 4; shift = i >= 4; }
        prev.set(id, x);
      });
      cfg.t1.forEach((id, i) => { const x = pv[id] ?? spec.get(id)!.default; v[i] = unit(id, x); });
      cfg.shift?.forEach((id, i) => { s[i] = unit(id, pv[id] ?? spec.get(id)!.default); });
      (shift && cfg.shift ? cfg.shift : cfg.t1).forEach((id, i) => { text[i] = fmt(id, pv[id] ?? spec.get(id)!.default); });
      const notes: number[] = [];
      for (const [n, at] of view.activity) if (now - at < 250) notes.push(n);
      const st: ScreenState = { v, s, shift, text, t: (now - t0) / 1000, level: meter.level, notes, touched, aux: meter.aux, ...(meter.bands ? { bands: meter.bands } : {}) };
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.save(); screen.draw(g, st); g.restore();
    };
    requestAnimationFrame(frame);
  };
}

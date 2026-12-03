/** Module windows: plain geometry, with no studio imports (so it tests without a build). */

export interface ModuleWindow { readonly id: string; readonly x: number; readonly y: number; readonly scale: number }

/**
 * Where a module window first opens: at its own size when that fits, else scaled down to fit
 * the viewport (title bar and grip included), cascading by `n` and kept on screen.
 */
export function firstPlacement(id: string, sz: { w: number; h: number }, n: number, vw = typeof innerWidth === 'number' ? innerWidth : 1440, vh = typeof innerHeight === 'number' ? innerHeight : 900): ModuleWindow {
  const CHROME = 36; const M = 24;
  const scale = Math.max(0.5, Math.min(1, (vw - 2 * M) / sz.w, (vh - 2 * M - CHROME) / sz.h));
  const w = sz.w * scale; const h = sz.h * scale + CHROME;
  const x = Math.max(M, Math.min(vw - w - M, Math.round(Math.min(260, (vw - w) / 2)) + 28 * n));
  const y = Math.max(M, Math.min(vh - h - M, Math.round(Math.min(120, (vh - h) / 2)) + 28 * n));
  return { id, x, y, scale: Math.round(scale * 100) / 100 };
}

/**
 * Line-art helpers for the illustrated FX screens (cwo, grid, mother, nitro, phone).
 * Kept outside screens/ because every .ts file there is registered as a screen.
 */

/** Add a smooth Catmull-Rom curve through flat [x0,y0,x1,y1,...] to the current path. */
export function curvePath(g: CanvasRenderingContext2D, p: readonly number[], close = false, move = true): void {
  const n = p.length / 2;
  if (n < 2) return;
  const at = (i: number): [number, number] => {
    const k = close ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i));
    return [p[k * 2]!, p[k * 2 + 1]!];
  };
  const [sx, sy] = at(0);
  if (move) g.moveTo(sx, sy); else g.lineTo(sx, sy);
  const segs = close ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const [x0, y0] = at(i - 1); const [x1, y1] = at(i); const [x2, y2] = at(i + 1); const [x3, y3] = at(i + 2);
    g.bezierCurveTo(x1 + (x2 - x0) / 6, y1 + (y2 - y0) / 6, x2 - (x3 - x1) / 6, y2 - (y3 - y1) / 6, x2, y2);
  }
  if (close) g.closePath();
}

/** Stroke a smooth curve through the points. */
export function curve(g: CanvasRenderingContext2D, p: readonly number[], color: string, width = 1.5, close = false): void {
  g.strokeStyle = color; g.lineWidth = width; g.beginPath(); curvePath(g, p, close); g.stroke();
}

/** Stroke several smooth curves in one colour. */
export function curves(g: CanvasRenderingContext2D, list: readonly (readonly number[])[], color: string, width = 1.5): void {
  g.strokeStyle = color; g.lineWidth = width; g.beginPath();
  for (const p of list) curvePath(g, p);
  g.stroke();
}

/** Straight segment. */
export function seg(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, width = 1.5): void {
  g.strokeStyle = color; g.lineWidth = width; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
}

/** Stroked circle. */
export function ring(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, width = 1.5): void {
  g.strokeStyle = color; g.lineWidth = width; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
}

/** Filled circle. */
export function dot(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
}

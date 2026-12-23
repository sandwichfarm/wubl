import { wrapPi } from "./motion.ts";

/** How far a pinch must move, in pixels, before it changes the camera. */
export const PINCH_GAIN = 260;

/** World units the torus rises per pixel of two-finger travel. Screen-up is negative dy. */
export const LIFT_GAIN = 0.0045;
export const LIFT_CAP = 1.8;

export type Finger = { x: number; y: number };

/** Two fingers moving up raise the torus. Two fingers moving down lower it. */
export function liftFromDrag(lift: number, dy: number): number {
  const next = lift - dy * LIFT_GAIN;
  return Math.min(LIFT_CAP, Math.max(-LIFT_CAP, next));
}

/** Screen angle of the pair. +y is down, so a rising angle is clockwise. */
export function pairAngle(fingers: Finger[]): number {
  const a = fingers[0];
  const b = fingers[1];
  if (!a || !b) return 0;
  return Math.atan2(b.y - a.y, b.x - a.x);
}

/** How far the pair twisted this step. Positive is clockwise on the screen. */
export function pairTwist(prev: number, next: number): number {
  return wrapPi(next - prev);
}

/**
 * Turn the glass with the fingers. A clockwise twist (right finger down,
 * left finger up) drops the right side, which is a negative screen roll.
 */
export function rollFromTwist(roll: number, clockwise: number): number {
  return wrapPi(roll - clockwise);
}

export function centroid(fingers: Finger[]): Finger {
  let x = 0;
  let y = 0;
  const n = fingers.length || 1;
  for (const finger of fingers) {
    x += finger.x;
    y += finger.y;
  }
  return { x: x / n, y: y / n };
}

export function pairSpan(fingers: Finger[]): number {
  const a = fingers[0];
  const b = fingers[1];
  if (!a || !b) return 0;
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Positive when the fingers move apart: that zooms the camera in. */
export function pinchZoom(prevSpan: number, nextSpan: number): number {
  if (prevSpan <= 12) return 0;
  return (nextSpan - prevSpan) / PINCH_GAIN;
}

export type HandStep =
  | { kind: "one"; dx: number; dy: number; x: number; y: number }
  | { kind: "two"; dx: number; dy: number; zoom: number; twist: number }
  | { kind: "none" };

export type HandUp = "end-one" | "end-two" | "idle";

/**
 * One finger reports pixel travel. Two fingers report midpoint travel (slide
 * and yaw), a pinch (zoom), and the twist of the pair. One finger up and the
 * other down rolls the glass that way. Lifting one of two fingers ends the
 * gesture; the remaining finger does not keep dragging.
 */
export class HandRig {
  private pts = new Map<number, Finger>();
  // A lone contact can start a drag, but the survivor of a pair cannot.
  private singleDrag = false;
  private mid: Finger = { x: 0, y: 0 };
  private span = 0;
  private angle = 0;

  private pair(): Finger[] {
    return [...this.pts.values()].slice(0, 2);
  }

  private anchorPair(): void {
    const fingers = this.pair();
    this.mid = centroid(fingers);
    this.span = pairSpan(fingers);
    this.angle = pairAngle(fingers);
  }

  down(id: number, x: number, y: number): "one" | "two" {
    this.pts.set(id, { x, y });
    this.singleDrag = this.pts.size === 1;
    if (this.singleDrag) return "one";
    this.anchorPair();
    return "two";
  }

  move(id: number, x: number, y: number): HandStep {
    const prior = this.pts.get(id);
    if (!prior || (this.pts.size === 1 && !this.singleDrag)) return { kind: "none" };
    this.pts.set(id, { x, y });
    if (this.singleDrag) return { kind: "one", dx: x - prior.x, dy: y - prior.y, x, y };
    const fingers = this.pair();
    const mid = centroid(fingers);
    const span = pairSpan(fingers);
    const angle = pairAngle(fingers);
    const twist = span < 16 || this.span < 16 ? 0 : pairTwist(this.angle, angle);
    const step: HandStep = {
      kind: "two",
      dx: mid.x - this.mid.x,
      dy: mid.y - this.mid.y,
      zoom: pinchZoom(this.span, span),
      twist,
    };
    this.mid = mid;
    this.span = span;
    this.angle = angle;
    return step;
  }

  count(): number {
    return this.pts.size;
  }

  /** Drop all tracked pointers when the window blurs or hides so a lost cancel cannot jam input. */
  reset(): void {
    this.pts.clear();
    this.singleDrag = false;
    this.span = 0;
    this.angle = 0;
  }

  up(id: number): HandUp {
    if (!this.pts.delete(id)) return "idle";
    if (this.singleDrag) {
      this.singleDrag = false;
      return "end-one";
    }
    if (this.pts.size === 1) return "end-two";
    if (this.pts.size >= 2) this.anchorPair();
    return "idle";
  }
}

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
  private mode: "idle" | "one" | "two" | "swallow" = "idle";
  private anchor: Finger = { x: 0, y: 0 };
  private mid: Finger = { x: 0, y: 0 };
  private span = 0;
  private angle = 0;

  private pair(): Finger[] {
    return [...this.pts.values()].slice(0, 2);
  }

  down(id: number, x: number, y: number): "one" | "two" {
    this.pts.set(id, { x, y });
    if (this.pts.size >= 2) {
      const fingers = this.pair();
      this.mid = centroid(fingers);
      this.span = pairSpan(fingers);
      this.angle = pairAngle(fingers);
      this.mode = "two";
      return "two";
    }
    this.mode = "one";
    this.anchor = { x, y };
    return "one";
  }

  move(id: number, x: number, y: number): HandStep {
    if (!this.pts.has(id) || this.mode === "swallow" || this.mode === "idle") return { kind: "none" };
    this.pts.set(id, { x, y });
    if (this.mode === "two") {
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
    const dx = x - this.anchor.x;
    const dy = y - this.anchor.y;
    this.anchor = { x, y };
    return { kind: "one", dx, dy, x, y };
  }

  count(): number {
    return this.pts.size;
  }

  /** Drop all tracked pointers when the window blurs or hides so a lost cancel cannot jam input. */
  reset(): void {
    this.pts.clear();
    this.mode = "idle";
    this.span = 0;
    this.angle = 0;
  }

  up(id: number): HandUp {
    if (!this.pts.has(id)) return "idle";
    this.pts.delete(id);
    if (this.mode === "two") {
      if (this.pts.size >= 2) {
        const fingers = this.pair();
        this.mid = centroid(fingers);
        this.span = pairSpan(fingers);
        this.angle = pairAngle(fingers);
        return "idle";
      }
      this.mode = this.pts.size === 0 ? "idle" : "swallow";
      return "end-two";
    }
    if (this.mode === "swallow") {
      if (this.pts.size === 0) this.mode = "idle";
      return "idle";
    }
    if (this.pts.size === 0) {
      this.mode = "idle";
      return "end-one";
    }
    return "idle";
  }
}

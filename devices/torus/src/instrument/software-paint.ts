import type { Matrix4 } from "three";

const INTERVAL_MS = 80;

/** Leave the device loop time to deliver audio between CPU-rendered WebGL frames. */
export class SoftwarePaint {
  private submitted?: number;
  private next = 0;
  private emptyPose?: Matrix4;

  readonly invalidate = () => { this.emptyPose = undefined; };

  /** Supply a pose only when the stage has no moving bodies or labels. */
  due(now: number, emptyPose?: Matrix4): boolean {
    if (this.submitted !== undefined) {
      // The first animation callback after a draw includes the time spent
      // waiting on the renderer. Bound the interval so a hidden tab can resume.
      const elapsed = now - this.submitted;
      // Populated scenes can still be drawing when an empty one would resume.
      const cap = (emptyPose ? 4 : 8) * INTERVAL_MS;
      this.next = this.submitted + Math.max(INTERVAL_MS, Math.min(2 * elapsed, cap));
      this.submitted = undefined;
    }
    if (now < this.next || (emptyPose && this.emptyPose?.equals(emptyPose))) return false;
    this.emptyPose = emptyPose?.clone();
    this.submitted = now;
    return true;
  }
}

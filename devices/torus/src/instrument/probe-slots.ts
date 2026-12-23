import { topSpawnUv, type ProbeBody, type Vec3 } from "./motion.ts";
import type { ProbeSpec } from "./types.ts";

type SurfacePoint = Pick<ProbeBody, "u" | "v">;

/** Per-shape state retained by the stage between animation frames. */
export class ProbeSlots {
  readonly bodies: ProbeBody[] = [];
  readonly parked: (Vec3 | null)[] = [];
  readonly stuckNotes: number[][] = [];

  private addBody({ u, v }: SurfacePoint): void {
    this.bodies.push({ u, v, vu: 0, vv: 0 });
  }

  private addUnpinnedState(): void {
    this.parked.push(null);
    this.stuckNotes.push([]);
  }

  appendFree(point: SurfacePoint): void {
    this.addBody(point);
    this.addUnpinnedState();
  }

  /** Rebuild missing bodies independently so existing pins and held notes survive. */
  reconcile(specs: readonly ProbeSpec[], pose: Parameters<typeof topSpawnUv>[0]): void {
    while (this.bodies.length < specs.length) {
      this.addBody(topSpawnUv(pose, this.bodies.length));
    }
    while (this.bodies.length > specs.length) this.bodies.pop();
    while (this.parked.length < this.bodies.length) {
      this.addUnpinnedState();
    }
    while (this.parked.length > this.bodies.length) {
      this.parked.pop();
      this.stuckNotes.pop();
    }
  }
}

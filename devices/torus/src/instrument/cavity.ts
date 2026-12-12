import RAPIER from "@dimforge/rapier3d-compat";
import {
  cavityAnchor,
  MAJOR_R,
  MINOR_R,
  pointToTorus,
  torusPoint,
  tubeDistance,
  unposePoint,
  type Drive,
  type Vec3,
} from "./motion.ts";
import { gridFromDetail, triangleCorners, type TriGrid } from "./theory.ts";
import { shapeReach, type ProbeSpec, type ShapeId } from "./types.ts";

type Actor = {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  shape: ShapeId;
  scale: number;
  live: boolean;
  held: boolean;
  parked: Vec3 | null;
};

/**
 * Rigid bodies inside the glass, stepped by Rapier (dimforge/rapier).
 * The shell is the same triangle glass the player sees, with normals facing
 * the cavity. Gravity follows the tilt of the ring, so a shape that is
 * switched on falls onto that glass from the inside and stays there. A hard
 * clamp catches anything that tunnels.
 */
export class CavityWorld {
  private world: RAPIER.World;
  private actors: Actor[] = [];
  private grab: Vec3 | null = null;
  private grabIndex = -1;
  private pose: { yaw: number; pitch: number; roll?: number } = { yaw: 0, pitch: 0 };
  private worldGravity: Vec3 = { x: 0, y: -9.2, z: 0 };
  private shell: RAPIER.RigidBody;
  private glass: RAPIER.Collider | null = null;
  private glassDetail = -1;

  private constructor(world: RAPIER.World, shell: RAPIER.RigidBody) {
    this.world = world;
    this.shell = shell;
  }

  private static init?: Promise<void>;
  static prepare(): Promise<void> {
    return this.init ??= RAPIER.init();
  }

  static async create(): Promise<CavityWorld> {
    await this.prepare();
    return this.createReady();
  }

  /** prepare() runs before the device handshake, including for headless clips. */
  static createReady(detail = 6): CavityWorld {
    const world = new RAPIER.World({ x: 0, y: -9.2, z: 0 });
    const shell = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const cavity = new CavityWorld(world, shell);
    cavity.setGlass(detail);
    return cavity;
  }

  /** Rebuild the collider when the triangle slider moves, so physics matches the glass. */
  setGlass(detail: number): void {
    const grid = gridFromDetail(detail);
    if (grid.v === this.glassDetail) return;
    this.glassDetail = grid.v;
    if (this.glass) this.world.removeCollider(this.glass, true);
    const mesh = glassMesh(grid);
    this.glass = this.world.createCollider(
      RAPIER.ColliderDesc.trimesh(mesh.vertices, mesh.indices, RAPIER.TriMeshFlags.ORIENTED)
        .setFriction(0.55)
        .setRestitution(0.12),
      this.shell,
    );
  }

  /** Express screen-world gravity in the torus frame so tilting the phone or ring rolls the shapes. */
  setPose(pose: { yaw: number; pitch: number; roll?: number }, worldGravity?: Vec3): void {
    this.pose = pose;
    if (worldGravity) {
      this.worldGravity = { x: worldGravity.x, y: worldGravity.y, z: worldGravity.z };
    }
    const g = unposePoint(pose, this.worldGravity);
    this.world.gravity = g;
  }

  gravity(): Vec3 {
    return { ...this.worldGravity };
  }

  hold(index: number, local: Vec3): void {
    this.grabIndex = index;
    this.grab = local;
  }

  release(): void {
    this.grabIndex = -1;
    this.grab = null;
  }

  /** Leave a shape where the hand put it, so that note keeps playing. */
  pin(index: number, local: Vec3): void {
    const actor = this.actors[index];
    if (!actor) return;
    actor.parked = { x: local.x, y: local.y, z: local.z };
  }

  unpin(index: number): void {
    const actor = this.actors[index];
    if (actor) actor.parked = null;
  }

  /** Impart an initial cavity-frame linear velocity so choreographed presets launch smoothly. */
  setVelocity(index: number, vel: Vec3): void {
    const actor = this.actors[index];
    if (!actor || actor.parked) return;
    this.mode(actor, true, false);
    actor.body.setLinvel({ x: vel.x, y: vel.y, z: vel.z }, true);
    actor.body.wakeUp();
  }

  forget(index: number): void {
    const actor = this.actors[index];
    if (!actor) return;
    this.world.removeCollider(actor.collider, true);
    this.world.removeRigidBody(actor.body);
    this.actors.splice(index, 1);
    if (this.grabIndex === index) this.release();
    else if (this.grabIndex > index) this.grabIndex -= 1;
  }

  /** Drop every live actor so a freshly loaded preset spawns cleanly at its exact coordinates. */
  reset(): void {
    while (this.actors.length > 0) this.forget(this.actors.length - 1);
    this.release();
  }

  /** Match the live roster. New shapes appear at `poses`. Existing ones keep their motion. */
  sync(specs: ProbeSpec[], poses: Vec3[]): void {
    while (this.actors.length > specs.length) this.forget(this.actors.length - 1);
    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i];
      if (!spec) continue;
      const actor = this.actors[i];
      const pose = poses[i] ?? cavityAnchor(Math.PI / 2, Math.PI / 2, 0.2);
      if (!actor || actor.shape !== spec.shape || Math.abs(actor.scale - spec.scale) > 0.02) {
        const keep = actor ? vec(actor.body.translation()) : pose;
        if (actor) {
          this.world.removeCollider(actor.collider, true);
          this.world.removeRigidBody(actor.body);
        }
        const next = this.makeActor(spec, keep);
        if (actor) this.actors[i] = next;
        else this.actors.push(next);
      }
    }
  }

  nudge(drive: Drive): void {
    const scale = 0.55;
    const local = unposePoint(this.pose, { x: drive.screenX, y: drive.screenY, z: 0 });
    for (const actor of this.actors) {
      if (!actor.live || actor.held) continue;
      actor.body.applyImpulse(
        { x: local.x * scale, y: local.y * scale, z: local.z * scale },
        true,
      );
    }
  }

  step(dt: number, specs: ProbeSpec[], held: number | null): void {
    const step = Math.min(0.05, Math.max(dt, 0));
    for (let i = 0; i < this.actors.length; i++) {
      const actor = this.actors[i];
      const spec = specs[i];
      if (!actor || !spec) continue;
      const grabbing = held === i && this.grab !== null && this.grabIndex === i;
      const pinned = !grabbing && actor.parked;
      if (grabbing && this.grab) {
        this.mode(actor, false, true);
        actor.body.setNextKinematicTranslation(this.grab);
      } else if (pinned && actor.parked) {
        this.mode(actor, false, true);
        actor.body.setNextKinematicTranslation(actor.parked);
      } else if (!spec.on) {
        this.mode(actor, false, false);
        actor.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        actor.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      } else {
        this.mode(actor, true, false);
        actor.body.wakeUp();
      }
    }
    this.world.timestep = step > 0 ? step : 1 / 60;
    this.world.step();
    for (let i = 0; i < this.actors.length; i++) {
      const actor = this.actors[i];
      const spec = specs[i];
      if (!actor || !spec || !spec.on) continue;
      const reach = shapeReach(spec.shape, spec.scale);
      const at = vec(actor.body.translation());
      const limit = Math.max(0.08, MINOR_R - reach - 0.04);
      if (tubeDistance(at) <= limit) continue;
      const back = pullInside(at, limit);
      actor.body.setTranslation(back, true);
      const vel = actor.body.linvel();
      const clamped = dampOutwardVelocity(at, vel);
      actor.body.setLinvel(clamped, true);
    }
  }

  velocity(index: number): Vec3 {
    const actor = this.actors[index];
    return actor && actor.live ? vec(actor.body.linvel()) : { x: 0, y: 0, z: 0 };
  }

  locals(): Vec3[] {
    return this.actors.map((actor) => vec(actor.body.translation()));
  }

  dispose(): void {
    this.world.free();
    this.actors = [];
  }

  private mode(actor: Actor, live: boolean, held: boolean): void {
    if (actor.live === live && actor.held === held) return;
    actor.live = live;
    actor.held = held;
    const type = live ? RAPIER.RigidBodyType.Dynamic : RAPIER.RigidBodyType.KinematicPositionBased;
    actor.body.setBodyType(type, true);
  }

  private makeActor(spec: ProbeSpec, at: Vec3): Actor {
    const live = false;
    const desc = RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(at.x, at.y, at.z)
      .setCcdEnabled(true)
      .setLinearDamping(0.35)
      .setAngularDamping(0.4)
      .setCanSleep(false);
    const body = this.world.createRigidBody(desc);
    const collider = this.world.createCollider(colliderFor(spec), body);
    collider.setFriction(0.45);
    collider.setRestitution(0.28);
    collider.setDensity(1.1);
    return { body, collider, shape: spec.shape, scale: spec.scale, live, held: false, parked: null };
  }
}

function vec(v: { x: number; y: number; z: number }): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

function pullInside(p: Vec3, limit: number): Vec3 {
  const radial = Math.hypot(p.x, p.z);
  const cx = (radial > 1e-4 ? p.x / radial : 1) * MAJOR_R;
  const cz = (radial > 1e-4 ? p.z / radial : 0) * MAJOR_R;
  const dx = p.x - cx;
  const dy = p.y;
  const dz = p.z - cz;
  const len = Math.hypot(dx, dy, dz) || 1;
  return { x: cx + (dx / len) * limit, y: (dy / len) * limit, z: cz + (dz / len) * limit };
}

/** Strip only velocity heading out through the glass wall so shapes glide cleanly along a vertical loop. */
function dampOutwardVelocity(p: Vec3, v: Vec3): Vec3 {
  const radial = Math.hypot(p.x, p.z);
  const cx = (radial > 1e-4 ? p.x / radial : 1) * MAJOR_R;
  const cz = (radial > 1e-4 ? p.z / radial : 0) * MAJOR_R;
  const dx = p.x - cx;
  const dy = p.y;
  const dz = p.z - cz;
  const len = Math.hypot(dx, dy, dz) || 1;
  const nx = dx / len;
  const ny = dy / len;
  const nz = dz / len;
  const out = v.x * nx + v.y * ny + v.z * nz;
  if (out <= 0) return { x: v.x * 0.96, y: v.y * 0.96, z: v.z * 0.96 };
  const bounce = 1.12 * out;
  return {
    x: (v.x - nx * bounce) * 0.92,
    y: (v.y - ny * bounce) * 0.92,
    z: (v.z - nz * bounce) * 0.92,
  };
}

function colliderFor(spec: ProbeSpec): RAPIER.ColliderDesc {
  return RAPIER.ColliderDesc.ball(shapeReach(spec.shape, spec.scale));
}

function towardCenterline(p: Vec3, amount: number): Vec3 {
  const radial = Math.hypot(p.x, p.z) || 1;
  const cx = (p.x / radial) * MAJOR_R;
  const cz = (p.z / radial) * MAJOR_R;
  const dx = p.x - cx;
  const dy = p.y;
  const dz = p.z - cz;
  const len = Math.hypot(dx, dy, dz) || 1;
  const keep = Math.max(0.08, len - amount) / len;
  return { x: cx + dx * keep, y: dy * keep, z: cz + dz * keep };
}
function glassMesh(grid: TriGrid): { vertices: Float32Array; indices: Uint32Array } {
  const count = grid.u * grid.v * 2;
  const vertices = new Float32Array(count * 9);
  const indices = new Uint32Array(count * 3);
  const shrink = 0.992;
  let cursor = 0;
  let k = 0;
  for (let iv = 0; iv < grid.v; iv++) {
    for (let iu = 0; iu < grid.u; iu++) {
      for (const flip of [0, 1] as const) {
        const corners = triangleCorners({ iu, iv, flip }, grid).map(([u, v]) => torusPoint(u, v));
        const a = corners[0]!;
        const b = corners[1]!;
        const c = corners[2]!;
        const mid = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3, z: (a.z + b.z + c.z) / 3 };
        const pts = [a, b, c].map((pt) => {
          const shrunk = {
            x: mid.x + (pt.x - mid.x) * shrink,
            y: mid.y + (pt.y - mid.y) * shrink,
            z: mid.z + (pt.z - mid.z) * shrink,
          };
          return towardCenterline(shrunk, 0.16);
        });
        const radial = Math.hypot(mid.x, mid.z) || 1;
        const ox = mid.x - (mid.x / radial) * MAJOR_R;
        const oy = mid.y;
        const oz = mid.z - (mid.z / radial) * MAJOR_R;
        const e1x = pts[1]!.x - pts[0]!.x;
        const e1y = pts[1]!.y - pts[0]!.y;
        const e1z = pts[1]!.z - pts[0]!.z;
        const e2x = pts[2]!.x - pts[0]!.x;
        const e2y = pts[2]!.y - pts[0]!.y;
        const e2z = pts[2]!.z - pts[0]!.z;
        const nx = e1y * e2z - e1z * e2y;
        const ny = e1z * e2x - e1x * e2z;
        const nz = e1x * e2y - e1y * e2x;
        const outward = nx * ox + ny * oy + nz * oz > 0;
        const order = outward ? [0, 2, 1] : [0, 1, 2];
        const base = cursor / 3;
        for (const pt of pts) {
          vertices[cursor++] = pt.x;
          vertices[cursor++] = pt.y;
          vertices[cursor++] = pt.z;
        }
        for (const idx of order) indices[k++] = base + idx;
      }
    }
  }
  return { vertices, indices };
}

/** Where a resting shape is heard: the glass it is leaning on. */
export function heardAt(local: Vec3): { u: number; v: number } {
  return pointToTorus(local);
}

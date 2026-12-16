import { TORUS_LIMIT, torusScene, type TorusBody, type TorusAction, type TorusCommand, type TorusScene, type TorusSnapshot } from './performance.ts';
import { CavityWorld } from './instrument/cavity.ts';
import { cavityAnchor, coastPose, pointToTorus, posePoint, stepPatternPose, type Vec3 } from './instrument/motion.ts';
import { clampMerge, gridFromDetail, mergedNotes } from './instrument/theory.ts';
import { shapeRadius } from './instrument/types.ts';
import { SequenceAudio } from './sequence-audio.ts';

function anchor(b: TorusBody) {
  return cavityAnchor(b.u, b.v, shapeRadius(b.shape, b.scale));
}

/** The render clock owns this world. The UI can disappear or miss draws
 * without changing collisions, pitch changes or exported audio. */
export class TorusPlayer {
  private reserved: number[] = [];
  private world?: CavityWorld;
  private audio?: SequenceAudio;
  private elapsed = 0;
  private frames = 0;
  private phase = 0;
  private base = { vy: 0, vp: 0, roll: 0 };
  private mode: 'reset' | 'free' = 'reset';
  bodies: TorusBody[] = [];
  positions: Vec3[] = [];
  notes: number[][] = [];
  scene = torusScene();
  revision = 0;

  constructor(private sr: number) {}
  get active() { return !!this.world; }

  nextSlot(used: number[]) {
    for (let i = 0; i < TORUS_LIMIT; i++) {
      if (!used.includes(i) && !this.reserved.includes(i)) return i;
    }
    // A clip may already target all nine. Reuse an absent slot in that case.
    let slot = 0;
    while (used.includes(slot)) slot++;
    return slot;
  }

  stop() {
    this.world?.dispose();
    this.world = undefined;
    this.audio = undefined;
    this.bodies = [];
    this.positions = [];
    this.notes = [];
    this.revision++;
  }

  private configure(s: TorusScene) {
    this.scene = { ...s };
    this.elapsed = 0;
    this.base = { vy: s.vy, vp: s.vp, roll: s.roll };
    this.world!.setGlass(s.grid);
    this.audio!.setEq(s);
    this.pose();
  }

  private pose() {
    const s = this.scene;
    this.world!.setPose(s, { x: s.gx, y: s.gy, z: s.gz });
  }

  private reset(s: TorusScene) {
    // Rebuild Rapier too: contact caches and body handles affect future solves.
    this.stop();
    this.frames = this.phase = 0;
    this.world = CavityWorld.createReady(s.grid);
    this.audio = new SequenceAudio(this.sr);
    this.configure(s);
  }

  private spawn(body: TorusBody) {
    const world = this.world!;
    const b = { ...body };
    this.bodies.push(b);
    const i = this.bodies.length - 1;
    this.positions.push(b.position && !b.pinned ? { ...b.position } : anchor(b));
    world.sync(this.bodies, this.positions);
    if (b.pinned) world.pin(i, this.positions[i]!);
    else world.setVelocity(i, { x: b.vx, y: b.vy, z: b.vz });
  }

  command(c: TorusCommand) {
    if (c.action === 'stop') { this.stop(); return; }
    if (c.action === 'begin') {
      this.reserved = c.reserved ?? [];
      this.mode = c.mode;
      if (!this.active || c.mode === 'reset') this.reset(c.scene);
      return;
    }
    if (c.action === 'snapshot') {
      if (this.mode === 'free' && this.active) this.configure(c.scene);
      else this.reset(c.scene);
      for (const body of c.bodies) this.applyBody('spawn', body);
    } else if (this.world) {
      if (c.action === 'scene') this.configure(c.scene);
      else this.applyBody(c.action, c.body);
    } else return;
    this.revision++;
    this.sound();
  }

  private applyBody(action: Extract<TorusAction, { body: TorusBody }>['action'], b: TorusBody) {
    const world = this.world!;
    const i = this.bodies.findIndex(body => body.slot === b.slot);
    const current = this.bodies[i];
    if (action === 'spawn' && current && this.mode === 'free') {
      // Repeated Free launches push the existing body instead of resetting it.
      const v = world.velocity(i);
      Object.assign(current, { shape: b.shape, instrument: b.instrument, scale: b.scale, volume: b.volume, on: b.on });
      world.sync(this.bodies, this.positions);
      if (b.pinned) {
        this.applyBody('pin', b);
        return;
      }
      world.unpin(i);
      current.pinned = false;
      const kick = b.vx || b.vy || b.vz ? 0 : 1.5;
      world.setVelocity(i, { x: v.x + b.vx - kick * Math.sin(current.u), y: v.y + b.vy, z: v.z + b.vz + kick * Math.cos(current.u) });
      return;
    }
    if (action === 'remove' || action === 'spawn') {
      if (current) {
        world.forget(i);
        this.bodies.splice(i, 1);
        this.positions.splice(i, 1);
      }
      if (action === 'spawn') this.spawn(b);
      return;
    }
    if (!current) return;
    if (action === 'edit') {
      Object.assign(current, { shape: b.shape, instrument: b.instrument, volume: b.volume, scale: b.scale, on: b.on });
      world.sync(this.bodies, this.positions);
      // Resizing can replace the rigid body, including its pin.
      if (current.pinned) {
        this.positions[i] = anchor(current);
        world.pin(i, this.positions[i]!);
      }
    } else if (action === 'mute' || action === 'unmute') current.on = action === 'unmute';
    else if (action === 'pin') {
      Object.assign(current, { u: b.u, v: b.v, pinned: true });
      this.positions[i] = anchor(current);
      world.pin(i, this.positions[i]!);
    } else if (action === 'drop') {
      current.pinned = false;
      world.unpin(i);
      world.setVelocity(i, { x: b.vx, y: b.vy, z: b.vz });
    }
  }

  snapshot(): TorusSnapshot {
    return { action: 'snapshot', scene: { ...this.scene }, bodies: this.bodies.map((b, i) => {
      const v = this.world!.velocity(i);
      return { ...b, position: { ...this.positions[i]! }, vx: v.x, vy: v.y, vz: v.z };
    }) };
  }

  private sound() {
    const s = this.scene;
    const grid = gridFromDetail(s.grid);
    this.notes = this.bodies.map(b => b.on ? [...new Set(mergedNotes(b.u, b.v, clampMerge(s.chord), grid).midis)] : []);
    this.audio!.sync(this.bodies, this.notes, this.positions.map(p => posePoint(s, p)), s, this.frames);
  }

  private step() {
    const s = this.scene;
    const dt = 1 / 120;
    this.elapsed += dt;
    const pose = s.locked && s.pattern !== 'steady'
      ? stepPatternPose(s.pattern, this.base, this.elapsed, dt, s)
      : coastPose(s, dt, s.locked);
    Object.assign(s, pose);
    this.pose();
    this.world!.step(dt, this.bodies, null);
    this.positions = this.world!.locals();
    this.bodies.forEach((b, i) => {
      if (!b.pinned) Object.assign(b, pointToTorus(this.positions[i]!));
    });
    this.sound();
  }

  render(out: Float32Array, offset: number, frames: number) {
    // Integer phase accumulator, independent of render block/event splits.
    while (frames > 0) {
      const count = Math.min(frames, 1024, Math.ceil((this.sr - this.phase) / 120));
      this.audio!.render(out, offset, count);
      this.frames += count;
      this.phase += count * 120;
      if (this.phase >= this.sr) { this.phase -= this.sr; this.step(); }
      offset += count;
      frames -= count;
    }
  }
}

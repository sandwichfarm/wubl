import { TAU } from "./theory.ts";

export const MAJOR_R = 2.35;
export const MINOR_R = 0.78;

export type ProbeBody = {
  u: number;
  v: number;
  vu: number;
  vv: number;
};

export type Drive = {
  /** +1 means the player asked for screen-right. */
  screenX: number;
  /** +1 means the player asked for screen-up. */
  screenY: number;
};

export type Vec3 = { x: number; y: number; z: number };

export function wrap(a: number): number {
  const x = a % TAU;
  return x < 0 ? x + TAU : x;
}

export function angDiff(a: number, b: number): number {
  return wrap(a - b + Math.PI) - Math.PI;
}

/** Angle folded into (−π, π]. A full turn is the same pose, so a flip can continue. */
export function wrapPi(a: number): number {
  if (a >= -Math.PI && a < Math.PI) return a;
  return wrap(a + Math.PI) - Math.PI;
}

/**
 * Radians the ring turns per pixel. A pull about as long as the ring's radius
 * carries the rim over the bottom and flips the torus.
 */
export const TUMBLE = 0.012;

/**
 * Keep turning with the hand. Pull down and the rim travels down, then over.
 * There is no stop: another pull flips it the rest of the way.
 */
export function tumble(
  yaw: number,
  pitch: number,
  dx: number,
  dy: number,
): { yaw: number; pitch: number } {
  return {
    yaw: wrapPi(yaw + dx * TUMBLE),
    pitch: wrapPi(pitch + dy * TUMBLE),
  };
}

/** How fast a free spin fades, per second. A flick lasts a few seconds, then settles. */
export const COAST_DAMP = 0.35;
/** Fastest spin, radians per second. Another flick in the same direction adds until this. */
export const SPIN_CAP = 7.5;

/** Keep the current spin. Locked holds the rate; unlocked lets it slow, and never hits a rail. */
export function coastPose(pose: TorusPose, dt: number, locked: boolean): TorusPose {
  const d = Math.min(Math.max(dt, 0), 0.05);
  const keep = locked ? 1 : Math.exp(-COAST_DAMP * d);
  let vy = pose.vy * keep;
  let vp = pose.vp * keep;
  const sp = Math.hypot(vy, vp);
  if (sp > SPIN_CAP) {
    vy *= SPIN_CAP / sp;
    vp *= SPIN_CAP / sp;
  }
  if (!locked && sp < 0.02) {
    vy = 0;
    vp = 0;
  }
  return {
    yaw: wrapPi(pose.yaw + vy * d),
    pitch: wrapPi(pose.pitch + vp * d),
    vy,
    vp,
  };
}

export const MOTION_PATTERNS = [
  "steady",
  "pendulum",
  "waltz",
  "figure8",
  "pulse-spin",
  "vortex",
] as const;

export type MotionPattern = (typeof MOTION_PATTERNS)[number];

export function isMotionPattern(value: unknown): value is MotionPattern {
  return typeof value === "string" && (MOTION_PATTERNS as readonly string[]).includes(value);
}

export type PatternBase = {
  vy: number;
  vp: number;
  roll: number;
};

/**
 * Velocity-driven rotation choreography for locked presets. Yields smoothly to
 * manual drags because velocity stays continuous and bounded inside SPIN_CAP.
 */
export function stepPatternPose(
  pattern: MotionPattern,
  base: PatternBase,
  elapsed: number,
  dt: number,
  current: TorusPose & { roll: number },
): TorusPose & { roll: number } {
  const d = Math.min(Math.max(dt, 0), 0.05);
  if (pattern === "steady") {
    const next = coastPose(current, d, true);
    return { ...next, roll: current.roll };
  }
  const t = Number.isFinite(elapsed) ? elapsed : 0;
  let vy = base.vy;
  let vp = base.vp;
  let roll = current.roll;
  switch (pattern) {
    case "pendulum": {
      vy = base.vy * Math.cos(t * 1.15);
      vp = base.vp * Math.sin(t * 1.15);
      roll = wrapPi(base.roll + 0.16 * Math.sin(t * 1.15));
      break;
    }
    case "waltz": {
      vy = base.vy * (0.62 + 0.52 * Math.cos(t * 1.35));
      vp = base.vp * Math.sin(t * 0.9);
      roll = wrapPi(base.roll + 0.24 * Math.sin(t * 0.9));
      break;
    }
    case "figure8": {
      vy = base.vy * Math.cos(t * 0.72);
      vp = base.vp * Math.cos(t * 1.44);
      roll = wrapPi(base.roll + 0.14 * Math.sin(t * 0.72));
      break;
    }
    case "pulse-spin": {
      const surge = 0.26 + 0.74 * (0.5 + 0.5 * Math.sin(t * 1.65));
      vy = base.vy * surge;
      vp = base.vp * (0.38 + 0.62 * Math.cos(t * 0.825));
      break;
    }
    case "vortex": {
      vy = base.vy * (0.84 + 0.26 * Math.sin(t * 0.95));
      vp = base.vp * (0.8 + 0.34 * Math.cos(t * 1.25));
      roll = wrapPi(current.roll + 0.22 * d);
      break;
    }
  }
  const sp = Math.hypot(vy, vp);
  if (sp > SPIN_CAP) {
    vy *= SPIN_CAP / sp;
    vp *= SPIN_CAP / sp;
  }
  return {
    yaw: wrapPi(current.yaw + vy * d),
    pitch: wrapPi(current.pitch + vp * d),
    vy,
    vp,
    roll,
  };
}

/** Pointer travel over `dt` seconds, as spin to add. Right is +yaw, down is +pitch. */
export function flickVelocity(dx: number, dy: number, dt: number): { vy: number; vp: number } {
  const d = Math.min(0.12, Math.max(dt, 0.008));
  return { vy: (dx * TUMBLE) / d, vp: (dy * TUMBLE) / d };
}

/** Rotate screen-space pointer travel (+x right, +y down) into the unrolled ring frame. */
export function screenDragInRoll(dx: number, dy: number, roll: number): { dx: number; dy: number } {
  if (roll === 0) return { dx, dy };
  const c = Math.cos(roll);
  const s = Math.sin(roll);
  return {
    dx: dx * c - dy * s,
    dy: dx * s + dy * c,
  };
}

/** A new flick adds to the spin already going. Holding still parks it. */
export function blendSpin(
  prev: { vy: number; vp: number },
  flick: { vy: number; vp: number },
  stopped: boolean,
): { vy: number; vp: number } {
  if (stopped) return { vy: 0, vp: 0 };
  let vy = prev.vy + flick.vy;
  let vp = prev.vp + flick.vp;
  const sp = Math.hypot(vy, vp);
  if (sp > SPIN_CAP) {
    vy *= SPIN_CAP / sp;
    vp *= SPIN_CAP / sp;
  }
  return { vy, vp };
}

/**
 * Left slows the current spin by 1%, right speeds it up by 1%.
 * From a standstill, speeding up starts a slow turn so the key still does something.
 */
export function scaleSpin(vy: number, vp: number, factor: number): { vy: number; vp: number } {
  let ny = vy * factor;
  let np = vp * factor;
  const sp = Math.hypot(ny, np);
  if (sp < 0.02) {
    if (factor > 1) {
      ny = -0.35;
      np = 0;
    } else {
      ny = 0;
      np = 0;
    }
  }
  const cap = Math.hypot(ny, np);
  if (cap > SPIN_CAP) {
    ny *= SPIN_CAP / cap;
    np *= SPIN_CAP / cap;
  }
  return { vy: ny, vp: np };
}

/**
 * Device tilt in screen space. `angle` is `screen.orientation.angle`.
 * `right` is positive when the right edge of the screen drops.
 * `toward` is positive when the top of the screen comes toward the holder.
 */
export function screenTilt(
  beta: number,
  gamma: number,
  angle: number,
): { right: number; toward: number } {
  const a = ((Math.round(angle) % 360) + 360) % 360;
  if (a === 90) return { right: beta, toward: -gamma };
  if (a === 270) return { right: -beta, toward: gamma };
  if (a === 180) return { right: -gamma, toward: -beta };
  return { right: gamma, toward: beta };
}

/**
 * Phone tilt, relative to a calibration, as torus yaw and pitch.
 * Pulling the top of the screen toward you pitches the near face down.
 * Dropping the right edge yaws the near face to the right.
 */
export function gyroToPose(
  beta: number,
  gamma: number,
  origin: { b: number; g: number },
  angle: number,
): { yaw: number; pitch: number } {
  const tilt = screenTilt(beta - origin.b, gamma - origin.g, angle);
  return {
    yaw: wrapPi((-tilt.right * Math.PI) / 180),
    pitch: wrapPi((tilt.toward * Math.PI) / 180),
  };
}

/**
 * A phone held so the screen faces you is tipped back about this far.
 * Upright or sideways, that attitude is level.
 */
export const LEVEL_TOWARD = 40;

/**
 * How far the phone is from level, in the orientation it is actually held.
 * Portrait and landscape both read as level when the screen faces you and
 * the right edge is not dropped. The glass eases toward this, it does not
 * stick to the first sample.
 */
export function levelOffset(
  beta: number,
  gamma: number,
  angle: number,
): { yaw: number; pitch: number } {
  const tilt = screenTilt(beta, gamma, angle);
  return {
    yaw: wrapPi((-tilt.right * Math.PI) / 180),
    pitch: wrapPi(((tilt.toward - LEVEL_TOWARD) * Math.PI) / 180),
  };
}

/** Spin plus the live phone tilt. Both can be turning at once. */
export function composePose(
  spin: { yaw: number; pitch: number },
  tilt: { yaw: number; pitch: number },
): { yaw: number; pitch: number } {
  return {
    yaw: wrapPi(spin.yaw + tilt.yaw),
    pitch: wrapPi(spin.pitch + tilt.pitch),
  };
}

function clampRange(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/**
 * Continuous Earth gravity vector expressed in screen coordinates (+x right,
 * +y up, +z toward the viewer), computed from W3C ZXY DeviceOrientation angles.
 * Avoids Euler jump when holding a phone vertically in portrait and steering it sideways.
 */
export function deviceGravity(
  beta: number,
  gamma: number,
  angle: number,
  magnitude = 9.2,
): Vec3 {
  const b = (beta * Math.PI) / 180;
  const g = (gamma * Math.PI) / 180;
  const gx = Math.sin(g) * Math.cos(b);
  const gy = -Math.sin(b);
  const gz = -Math.cos(g) * Math.cos(b);
  const a = ((Math.round(angle) % 360) + 360) % 360;
  let sx = gx;
  let sy = gy;
  if (a === 90) {
    sx = -gy;
    sy = gx;
  } else if (a === 270) {
    sx = gy;
    sy = -gx;
  } else if (a === 180) {
    sx = -gx;
    sy = -gy;
  }
  const len = Math.hypot(sx, sy, gz) || 1;
  return {
    x: (sx / len) * magnitude,
    y: (sy / len) * magnitude,
    z: (gz / len) * magnitude,
  };
}

export function normalizeVec3(v: Vec3, fallback: Vec3 = { x: 0, y: -1, z: 0 }): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (!Number.isFinite(len) || len < 1e-6) return { ...fallback };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

/**
 * Visual glass tilt offset relative to a neutral screen-space gravity direction.
 * Dropping the right edge yields negative yaw and negative roll; tipping the
 * top toward the viewer yields positive pitch.
 */
export function gravityToTiltOffset(
  gravity: Vec3,
  neutral: Vec3 = deviceGravity(LEVEL_TOWARD, 0, 0, 1),
  opts: { yawGain?: number; pitchGain?: number; rollGain?: number; maxAngle?: number } = {},
): { yaw: number; pitch: number; roll: number } {
  const g = normalizeVec3(gravity);
  const n = normalizeVec3(neutral);
  const yawGain = opts.yawGain ?? 0.58;
  const pitchGain = opts.pitchGain ?? 0.68;
  const rollGain = opts.rollGain ?? 0.34;
  const maxAngle = opts.maxAngle ?? 0.85;
  const dRight = Math.asin(clampRange(g.x, -1, 1)) - Math.asin(clampRange(n.x, -1, 1));
  const flatG = Math.atan2(g.z, Math.hypot(g.x, g.y));
  const flatN = Math.atan2(n.z, Math.hypot(n.x, n.y));
  const dToward = flatG - flatN;
  return {
    yaw: wrapPi(clampRange(-dRight * yawGain, -maxAngle, maxAngle)),
    pitch: wrapPi(clampRange(dToward * pitchGain, -maxAngle, maxAngle)),
    roll: wrapPi(clampRange(-dRight * rollGain, -maxAngle, maxAngle)),
  };
}

/**
 * Pick torus angles near the highest rim of the ring under the current pose,
 * fanning outward by index so newly dropped shapes fall visibly down the glass.
 */
export function topSpawnUv(
  pose: { yaw: number; pitch: number; roll?: number },
  index: number,
): { u: number; v: number } {
  let bestU = Math.PI / 2;
  let bestY = -Infinity;
  const samples = 48;
  for (let i = 0; i < samples; i++) {
    const u = (i / samples) * TAU;
    const y = posePoint(pose, { x: MAJOR_R * Math.cos(u), y: 0, z: MAJOR_R * Math.sin(u) }).y;
    if (y > bestY) {
      bestY = y;
      bestU = u;
    }
  }
  const slot = Math.max(0, Math.floor(index));
  const step = Math.ceil(slot / 2);
  const side = slot % 2 === 0 ? 1 : -1;
  return {
    u: wrap(bestU + side * step * 0.28),
    v: Math.PI / 2,
  };
}

export function torusPoint(u: number, v: number, R = MAJOR_R, rad = MINOR_R): Vec3 {
  const c = R + rad * Math.cos(v);
  return {
    x: c * Math.cos(u),
    y: rad * Math.sin(v),
    z: c * Math.sin(u),
  };
}

/** Distance off the skin. The inner wall sits further into the opening so it stays visible. */
export function shellGap(v: number, radius: number): number {
  const intoHole = Math.max(0, -Math.cos(v));
  return radius + 0.04 + intoHole * 0.32;
}

export function torusNormal(u: number, v: number): Vec3 {
  return {
    x: Math.cos(v) * Math.cos(u),
    y: Math.sin(v),
    z: Math.cos(v) * Math.sin(u),
  };
}

/** A point inside the tube, just under the glass at (u, v). */
export function cavityAnchor(u: number, v: number, radius: number): Vec3 {
  const skin = torusPoint(u, v);
  const n = torusNormal(u, v);
  const inset = Math.min(MINOR_R * 0.62, Math.max(0.12, MINOR_R - radius - 0.05));
  return {
    x: skin.x - n.x * inset,
    y: skin.y - n.y * inset,
    z: skin.z - n.z * inset,
  };
}

/** Distance from the tube centerline. Inside the glass this is below MINOR_R. */
export function tubeDistance(p: Vec3): number {
  return Math.hypot(Math.hypot(p.x, p.z) - MAJOR_R, p.y);
}

/** Angles of a point that already lies on or near the torus. */
export function pointToTorus(p: Vec3, R = MAJOR_R): { u: number; v: number } {
  const u = Math.atan2(p.z, p.x);
  const radial = Math.hypot(p.x, p.z) - R;
  const v = Math.atan2(p.y, radial);
  return { u: wrap(u), v: wrap(v) };
}

/**
 * Camera sits on +Z looking at the origin, so the near face is u = π/2.
 * There ∂x/∂u is negative, so screen-right (world +X) is a negative du.
 * On the outer equator ∂y/∂v is positive, so screen-up is a positive dv.
 */
export function driveToAngular(drive: Drive): { du: number; dv: number } {
  return { du: -drive.screenX, dv: drive.screenY };
}

const ACCEL = 10;
const MAX_SPEED = 5.6;
const DAMP = 2.4;

function tangentStep(u: number, v: number, dx: number, dy: number, dz: number): { du: number; dv: number } {
  const eps = 0.02;
  const p = torusPoint(u, v);
  const pu = torusPoint(wrap(u + eps), v);
  const pv = torusPoint(u, wrap(v + eps));
  const tux = (pu.x - p.x) / eps;
  const tuy = (pu.y - p.y) / eps;
  const tuz = (pu.z - p.z) / eps;
  const tvx = (pv.x - p.x) / eps;
  const tvy = (pv.y - p.y) / eps;
  const tvz = (pv.z - p.z) / eps;
  const a11 = tux * tux + tuy * tuy + tuz * tuz;
  const a22 = tvx * tvx + tvy * tvy + tvz * tvz;
  const a12 = tux * tvx + tuy * tvy + tuz * tvz;
  const b1 = tux * dx + tuy * dy + tuz * dz;
  const b2 = tvx * dx + tvy * dy + tvz * dz;
  const det = a11 * a22 - a12 * a12;
  if (Math.abs(det) < 1e-6) return { du: 0, dv: 0 };
  return { du: (b1 * a22 - b2 * a12) / det, dv: (a11 * b2 - a12 * b1) / det };
}

/** Push overlapping shapes apart on the surface. A locked index is the one the finger is holding. */
export function resolveSurface(bodies: ProbeBody[], radii: number[], locked: number | null): void {
  for (let iter = 0; iter < 3; iter++) {
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i];
        const b = bodies[j];
        const ra = radii[i] ?? 0;
        const rb = radii[j] ?? 0;
        if (!a || !b || ra <= 0 || rb <= 0) continue;
        const pa = torusPoint(a.u, a.v);
        const pb = torusPoint(b.u, b.v);
        let dx = pa.x - pb.x;
        let dy = pa.y - pb.y;
        let dz = pa.z - pb.z;
        let dist = Math.hypot(dx, dy, dz);
        const min = ra + rb;
        if (dist >= min) continue;
        if (dist < 1e-4) {
          dx = 0.02;
          dy = 0;
          dz = 0;
          dist = 0.02;
        }
        const overlap = min - dist;
        const nx = dx / dist;
        const ny = dy / dist;
        const nz = dz / dist;
        let pushA = overlap * 0.5;
        let pushB = overlap * 0.5;
        if (locked === i) {
          pushA = overlap;
          pushB = 0;
        } else if (locked === j) {
          pushA = 0;
          pushB = overlap;
        }
        if (pushA > 0) {
          const step = tangentStep(a.u, a.v, nx * pushA, ny * pushA, nz * pushA);
          a.u = wrap(a.u + step.du);
          a.v = wrap(a.v + step.dv);
          a.vu *= 0.35;
          a.vv *= 0.35;
        }
        if (pushB > 0) {
          const step = tangentStep(b.u, b.v, -nx * pushB, -ny * pushB, -nz * pushB);
          b.u = wrap(b.u + step.du);
          b.v = wrap(b.v + step.dv);
          b.vu *= 0.35;
          b.vv *= 0.35;
        }
      }
    }
  }
}

export type ShelfSpot = { x: number; y: number };

/** Starting row, low in front of the torus so the shapes sit clear of the shell. */
export const SHELF_Y = -0.82;
export const SHELF_Z = 5.55;

export function defaultShelf(index: number): ShelfSpot {
  return { x: (index - 1) * 1.2, y: SHELF_Y };
}

export function clampShelf(spot: ShelfSpot): void {
  spot.x = Math.min(2.6, Math.max(-2.6, spot.x));
  spot.y = Math.min(0.8, Math.max(-1.9, spot.y));
}

/** The starting lineup, in front of the torus. Dragging here is where shapes are parked. */
export function shelfPoint(spot: ShelfSpot): Vec3 {
  return { x: spot.x, y: spot.y, z: SHELF_Z };
}

/** Shelf x runs along the near face. Placement lands on the inner wall, in the opening. */
export function shelfToSurface(spot: ShelfSpot): { u: number; v: number } {
  return {
    u: wrap(Math.PI / 2 - spot.x / MAJOR_R),
    v: wrap(Math.PI + (spot.y - SHELF_Y) / MINOR_R),
  };
}

/** Held shape stops at the contact. The neighbor stays put. */
export function resolveShelf(spots: ShelfSpot[], radii: number[], locked: number | null): void {
  for (let iter = 0; iter < 4; iter++) {
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) {
        const a = spots[i];
        const b = spots[j];
        const ra = radii[i] ?? 0;
        const rb = radii[j] ?? 0;
        if (!a || !b || ra <= 0 || rb <= 0) continue;
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let dist = Math.hypot(dx, dy);
        const min = ra + rb;
        if (dist >= min) continue;
        if (dist < 1e-4) {
          dx = 1;
          dy = 0;
          dist = 1;
        }
        const overlap = min - dist;
        const nx = dx / dist;
        const ny = dy / dist;
        if (locked === i) {
          a.x += nx * overlap;
          a.y += ny * overlap;
        } else if (locked === j) {
          b.x -= nx * overlap;
          b.y -= ny * overlap;
        } else {
          a.x += nx * overlap * 0.5;
          a.y += ny * overlap * 0.5;
          b.x -= nx * overlap * 0.5;
          b.y -= ny * overlap * 0.5;
        }
        clampShelf(a);
        clampShelf(b);
      }
    }
  }
}

export function stepBodies(
  bodies: ProbeBody[],
  drive: Drive,
  dt: number,
  pose: TorusPose = { yaw: 0, pitch: 0, vy: 0, vp: 0 },
  radii: number[] = [],
  locked: number | null = null,
): ProbeBody[] {
  const d = Math.min(Math.max(dt, 0), 0.05);
  const keep = Math.exp(-DAMP * d);
  const next = bodies.map((b, i) => {
    if (i === locked) return { ...b, vu: 0, vv: 0 };
    const ang = screenAngular(b.u, b.v, pose, drive);
    let vu = b.vu * keep + ang.du * ACCEL * (1 - keep);
    let vv = b.vv * keep + ang.dv * ACCEL * (1 - keep);
    const sp = Math.hypot(vu, vv);
    if (sp > MAX_SPEED) {
      vu *= MAX_SPEED / sp;
      vv *= MAX_SPEED / sp;
    }
    return { u: wrap(b.u + vu * d), v: wrap(b.v + vv * d), vu, vv };
  });
  if (radii.some((radius) => radius > 0)) resolveSurface(next, radii, locked);
  return next;
}

export type TorusPose = {
  yaw: number;
  pitch: number;
  vy: number;
  vp: number;
};

export const YAW_LIMIT = 1.55;
export const PITCH_LIMIT = 1.55;

const POSE_DAMP = 3.2;

/** Heavy spin: velocity chases the drag, then friction stops it inside the stops. */
export function stepPose(
  pose: TorusPose,
  drag: { yaw: number; pitch: number },
  dt: number,
): TorusPose {
  const d = Math.min(Math.max(dt, 0), 0.05);
  const keep = Math.exp(-POSE_DAMP * d);
  let vy = pose.vy * keep + drag.yaw * (1 - keep);
  let vp = pose.vp * keep + drag.pitch * (1 - keep);
  let yaw = pose.yaw + vy * d;
  let pitch = pose.pitch + vp * d;
  if (yaw > YAW_LIMIT) {
    yaw = YAW_LIMIT;
    if (vy > 0) vy = 0;
  } else if (yaw < -YAW_LIMIT) {
    yaw = -YAW_LIMIT;
    if (vy < 0) vy = 0;
  }
  if (pitch > PITCH_LIMIT) {
    pitch = PITCH_LIMIT;
    if (vp > 0) vp = 0;
  } else if (pitch < -PITCH_LIMIT) {
    pitch = -PITCH_LIMIT;
    if (vp < 0) vp = 0;
  }
  return { yaw, pitch, vy, vp };
}

/**
 * Turn yaw and pitch so a grabbed point's screen position moves toward `target`.
 * `project` returns that point in the same space as `target` (NDC: +y is up).
 * Pulling an edge down therefore carries that edge down.
 */
export function trackPoint(
  yaw: number,
  pitch: number,
  project: (yaw: number, pitch: number) => { x: number; y: number } | null,
  target: { x: number; y: number },
  free = false,
): { yaw: number; pitch: number } {
  let y = yaw;
  let p = pitch;
  const passes = free ? 8 : 5;
  for (let i = 0; i < passes; i++) {
    const origin = project(y, p);
    if (!origin) break;
    const errx = target.x - origin.x;
    const erry = target.y - origin.y;
    const err = errx * errx + erry * erry;
    if (err < 1e-8) break;
    const eps = 0.002;
    const byYaw = project(y + eps, p);
    const byPitch = project(y, p + eps);
    if (!byYaw || !byPitch) break;
    const j00 = (byYaw.x - origin.x) / eps;
    const j10 = (byYaw.y - origin.y) / eps;
    const j01 = (byPitch.x - origin.x) / eps;
    const j11 = (byPitch.y - origin.y) / eps;
    const det = j00 * j11 - j01 * j10;
    if (Math.abs(det) < 1e-6) break;
    const dy = (errx * j11 - erry * j01) / det;
    const dp = (j00 * erry - j10 * errx) / det;
    const step = Math.hypot(dy, dp);
    if (step < 1e-6) break;
    const cap = free ? 0.55 : 0.22;
    let scale = Math.min(1, cap / step);
    let bestY = y;
    let bestP = p;
    let bestErr = err;
    for (let attempt = 0; attempt < 5; attempt++) {
      const nextY = free ? wrapPi(y + dy * scale) : Math.max(-YAW_LIMIT, Math.min(YAW_LIMIT, y + dy * scale));
      const nextP = free ? wrapPi(p + dp * scale) : Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, p + dp * scale));
      const landed = project(nextY, nextP);
      if (landed) {
        const nextErr = (target.x - landed.x) ** 2 + (target.y - landed.y) ** 2;
        if (nextErr < bestErr) {
          bestErr = nextErr;
          bestY = nextY;
          bestP = nextP;
        }
      }
      scale *= 0.5;
    }
    if (bestErr >= err - 1e-8) break;
    if (Math.abs(bestY - y) + Math.abs(bestP - p) < 1e-6) break;
    y = bestY;
    p = bestP;
  }
  return { yaw: y, pitch: p };
}

/** three.js Euler order YXZ, then a screen roll around Z. `roll` 0 matches `group.rotation` alone. */
export function posePoint(pose: { yaw: number; pitch: number; roll?: number }, p: Vec3): Vec3 {
  const a = Math.cos(pose.pitch);
  const b = Math.sin(pose.pitch);
  const c = Math.cos(pose.yaw);
  const d = Math.sin(pose.yaw);
  const spun = {
    x: c * p.x + d * b * p.y + a * d * p.z,
    y: a * p.y - b * p.z,
    z: -d * p.x + c * b * p.y + a * c * p.z,
  };
  const roll = pose.roll ?? 0;
  if (roll === 0) return spun;
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  return { x: cr * spun.x - sr * spun.y, y: sr * spun.x + cr * spun.y, z: spun.z };
}

/** Inverse of `posePoint`. World down becomes the gravity the cavity feels when the ring tilts. */
export function unposePoint(pose: { yaw: number; pitch: number; roll?: number }, p: Vec3): Vec3 {
  const roll = pose.roll ?? 0;
  let x = p.x;
  let y = p.y;
  const z = p.z;
  if (roll !== 0) {
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    x = cr * p.x + sr * p.y;
    y = -sr * p.x + cr * p.y;
  }
  const a = Math.cos(pose.pitch);
  const b = Math.sin(pose.pitch);
  const c = Math.cos(pose.yaw);
  const d = Math.sin(pose.yaw);
  return {
    x: c * x - d * z,
    y: d * b * x + a * y + c * b * z,
    z: a * d * x - b * y + a * c * z,
  };
}

/**
 * Angular step whose world motion matches the screen.
 * At the front face with no pose this is the same sign as `driveToAngular`.
 */
export function screenAngular(
  u: number,
  v: number,
  pose: { yaw: number; pitch: number },
  drive: Drive,
): { du: number; dv: number } {
  const eps = 0.02;
  const p = posePoint(pose, torusPoint(u, v));
  const pu = posePoint(pose, torusPoint(u + eps, v));
  const pv = posePoint(pose, torusPoint(u, v + eps));
  const dxdu = (pu.x - p.x) / eps;
  const dydu = (pu.y - p.y) / eps;
  const dxdv = (pv.x - p.x) / eps;
  const dydv = (pv.y - p.y) / eps;
  const det = dxdu * dydv - dxdv * dydu;
  if (Math.abs(det) < 1e-4) return driveToAngular(drive);
  const du = (drive.screenX * dydv - drive.screenY * dxdv) / det;
  const dv = (dxdu * drive.screenY - dydu * drive.screenX) / det;
  const len = Math.hypot(du, dv);
  const old = driveToAngular(drive);
  const oldLen = Math.hypot(old.du, old.dv);
  if (len < 1e-6 || oldLen < 1e-6) return { du: 0, dv: 0 };
  return { du: (du / len) * oldLen, dv: (dv / len) * oldLen };
}

/**
 * Exact surface step for a pointer pull. `screenX` / `screenY` are world units
 * (screen-right / screen-up), not a unit drive. The shape stays on the shell
 * and moves the way the pointer moved, including around a bend.
 */
export function followScreen(
  u: number,
  v: number,
  pose: { yaw: number; pitch: number },
  screenX: number,
  screenY: number,
): { du: number; dv: number } {
  const eps = 0.02;
  const p = posePoint(pose, torusPoint(u, v));
  const pu = posePoint(pose, torusPoint(u + eps, v));
  const pv = posePoint(pose, torusPoint(u, v + eps));
  const dxdu = (pu.x - p.x) / eps;
  const dydu = (pu.y - p.y) / eps;
  const dxdv = (pv.x - p.x) / eps;
  const dydv = (pv.y - p.y) / eps;
  const det = dxdu * dydv - dxdv * dydu;
  if (Math.abs(det) < 1e-5) {
    const ang = driveToAngular({ screenX, screenY });
    return { du: ang.du * 0.35, dv: ang.dv * 0.35 };
  }
  let du = (screenX * dydv - screenY * dxdv) / det;
  let dv = (dxdu * screenY - dydu * screenX) / det;
  const len = Math.hypot(du, dv);
  const cap = 0.9;
  if (len > cap) {
    du *= cap / len;
    dv *= cap / len;
  }
  return { du, dv };
}

export function easeOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return 1 - (1 - x) ** 3;
}

export function mix3(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

/** Where a probe waits, in front of the torus, before it is set into the surface. */
export function hoverPoint(index: number): Vec3 {
  return shelfPoint(defaultShelf(index));
}

import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  angDiff,
  defaultShelf,
  driveToAngular,
  followScreen,
  hoverPoint,
  posePoint,
  unposePoint,
  resolveShelf,
  resolveSurface,
  screenAngular,
  shelfToSurface,
  stepBodies,
  stepPose,
  coastPose,
  MOTION_PATTERNS,
  stepPatternPose,
  blendSpin,
  deviceGravity,
  flickVelocity,
  gravityToTiltOffset,
  gyroToPose,
  levelOffset,
  LEVEL_TOWARD,
  composePose,
  scaleSpin,
  screenDragInRoll,
  SPIN_CAP,
  topSpawnUv,
  trackPoint,
  tumble,
  TUMBLE,
  wrapPi,
  PITCH_LIMIT,
  YAW_LIMIT,
  pointToTorus,
  torusNormal,
  torusPoint,
  wrap,
  type ProbeBody,
} from "../src/instrument/motion.ts";

const FRONT = Math.PI / 2;

describe("surface", () => {
  it("keeps points on the torus", () => {
    const R = 2.35;
    const rad = 0.78;
    for (let i = 0; i < 12; i++) {
      const u = i * 0.4;
      const v = i * 0.7;
      const p = torusPoint(u, v, R, rad);
      const tube = Math.hypot(Math.hypot(p.x, p.z) - R, p.y);
      assert.ok(Math.abs(tube - rad) < 1e-9);
    }
  });

  it("points the normal outward", () => {
    const p = torusPoint(FRONT, 0);
    const n = torusNormal(FRONT, 0);
    assert.ok(n.z > 0.9);
    assert.ok(p.z > 2);
  });

  it("reads a surface point back into the same angles", () => {
    const u = 1.2;
    const v = -0.7;
    const back = pointToTorus(torusPoint(u, v));
    assert.ok(Math.abs(angDiff(back.u, u)) < 1e-5);
    assert.ok(Math.abs(angDiff(back.v, v)) < 1e-5);
  });

  it("sets the waiting row on the inner wall", () => {
    const mid = shelfToSurface(defaultShelf(1));
    assert.ok(Math.abs(angDiff(mid.v, Math.PI)) < 1e-9);
    const p = torusPoint(mid.u, mid.v);
    const n = torusNormal(mid.u, mid.v);
    assert.ok(p.x * n.x + p.z * n.z < 0);
    assert.ok(Math.hypot(p.x, p.z) < 2.35);
  });

  it("pulls an inner-wall shape the way the pointer moves", () => {
    const u = Math.PI / 2;
    const v = Math.PI;
    const pose = { yaw: 0, pitch: 0 };
    const before = posePoint(pose, torusPoint(u, v));
    const right = followScreen(u, v, pose, 0.25, 0);
    const moved = posePoint(pose, torusPoint(wrap(u + right.du), wrap(v + right.dv)));
    assert.ok(moved.x > before.x + 0.12, `right ${moved.x} vs ${before.x}`);
    const up = followScreen(u, v, pose, 0, 0.25);
    const lifted = posePoint(pose, torusPoint(wrap(u + up.du), wrap(v + up.dv)));
    assert.ok(lifted.y > before.y + 0.12, `up ${lifted.y} vs ${before.y}`);
  });
});

describe("drive", () => {
  it("maps screen-right to world +X on the near face", () => {
    const v = 0;
    const before = torusPoint(FRONT, v);
    const ang = driveToAngular({ screenX: 1, screenY: 0 });
    const after = torusPoint(FRONT + ang.du * 0.25, v);
    assert.ok(after.x > before.x + 0.05);
  });

  it("maps screen-up to world +Y on the outer equator", () => {
    const before = torusPoint(FRONT, 0);
    const ang = driveToAngular({ screenX: 0, screenY: 1 });
    const after = torusPoint(FRONT, ang.dv * 0.25);
    assert.ok(after.y > before.y + 0.05);
  });

  it("damps velocity when the drive is released", () => {
    const bodies: ProbeBody[] = [{ u: FRONT, v: 0, vu: 1.2, vv: 0 }];
    let next = bodies;
    for (let i = 0; i < 40; i++) next = stepBodies(next, { screenX: 0, screenY: 0 }, 1 / 60);
    const body = next[0];
    assert.ok(body);
    assert.ok(Math.abs(body.vu) < 0.85);
    assert.ok(Math.abs(body.vu) > 0.15);
  });

  it("spreads the waiting objects in front of the torus", () => {
    const xs = [0, 1, 2].map((i) => hoverPoint(i).x);
    assert.ok(xs[0]! < xs[1]! && xs[1]! < xs[2]!);
    assert.ok(hoverPoint(0).z > 2);
    assert.ok(hoverPoint(1).y < -0.6);
  });

  it("keeps screen-right as world +X after the torus yaws", () => {
    const pose = { yaw: 0.45, pitch: 0.1, vy: 0, vp: 0 };
    const before = posePoint(pose, torusPoint(FRONT, 0));
    const ang = screenAngular(FRONT, 0, pose, { screenX: 1, screenY: 0 });
    const after = posePoint(pose, torusPoint(FRONT + ang.du * 0.2, ang.dv * 0.2));
    assert.ok(after.x > before.x + 0.04);
  });

  it("spins a point the same way the glass does", () => {
    const got = posePoint({ yaw: 0.62, pitch: 0.92 }, { x: 0.2, y: -0.4, z: 1.7 });
    assert.ok(Math.abs(got.x - 0.5763) < 0.002, `x ${got.x}`);
    assert.ok(Math.abs(got.y - -1.5949) < 0.002, `y ${got.y}`);
    assert.ok(Math.abs(got.z - 0.463) < 0.002, `z ${got.z}`);
  });

  it("drops the right side when the glass rolls against a clockwise twist", () => {
    const roll = -0.5;
    const right = posePoint({ yaw: 0, pitch: 0, roll }, { x: 1, y: 0, z: 0 });
    const left = posePoint({ yaw: 0, pitch: 0, roll }, { x: -1, y: 0, z: 0 });
    assert.ok(right.y < -0.4);
    assert.ok(left.y > 0.4);
    const p = { x: 0.3, y: -0.5, z: 1.2 };
    const posed = { yaw: 0.4, pitch: -0.3, roll };
    const back = unposePoint(posed, posePoint(posed, p));
    assert.ok(Math.abs(back.x - p.x) < 1e-9);
    assert.ok(Math.abs(back.y - p.y) < 1e-9);
    assert.ok(Math.abs(back.z - p.z) < 1e-9);
  });

  it("keeps two placed shapes from sharing the same point", () => {
    const bodies: ProbeBody[] = [
      { u: FRONT, v: 0, vu: 0, vv: 0 },
      { u: FRONT, v: 0.01, vu: 0, vv: 0 },
    ];
    resolveSurface(bodies, [0.25, 0.25], 0);
    const a = torusPoint(bodies[0]!.u, bodies[0]!.v);
    const b = torusPoint(bodies[1]!.u, bodies[1]!.v);
    const dist = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    assert.ok(dist >= 0.48);
    assert.ok(Math.abs(bodies[1]!.v - 0.01) < 0.05);
  });

  it("stops a held shape against its neighbor on the shelf", () => {
    const spots = [
      { x: 0, y: 0 },
      { x: 0.1, y: 0 },
    ];
    resolveShelf(spots, [0.3, 0.3], 0);
    const dist = Math.hypot(spots[0]!.x - spots[1]!.x, spots[0]!.y - spots[1]!.y);
    assert.ok(dist >= 0.59);
    assert.ok(Math.abs(spots[1]!.x - 0.1) < 1e-6);
  });
});

describe("torus pose", () => {
  it("bleeds a spin down instead of coasting", () => {
    let pose = { yaw: 0, pitch: 0, vy: 1.4, vp: 0 };
    for (let i = 0; i < 50; i++) pose = stepPose(pose, { yaw: 0, pitch: 0 }, 1 / 60);
    assert.ok(Math.abs(pose.vy) < 0.25);
    assert.ok(Math.abs(pose.yaw) > 0.05);
  });

  it("stops at the rails instead of whipping past them", () => {
    let pose = { yaw: 0, pitch: 0, vy: 0, vp: 0 };
    for (let i = 0; i < 120; i++) pose = stepPose(pose, { yaw: 3, pitch: 3 }, 1 / 60);
    assert.ok(pose.yaw > 0.4);
    assert.ok(pose.yaw <= YAW_LIMIT + 1e-6);
    assert.ok(pose.pitch <= PITCH_LIMIT + 1e-6);
    assert.ok(pose.pitch > 0.7);
  });

  it("pulls the grabbed point the way the hand moved", () => {
    const project = (yaw: number, pitch: number) => ({ x: yaw, y: -pitch });
    const down = trackPoint(0, 0, project, { x: 0, y: -0.4 });
    assert.ok(down.pitch > 0.35, `pull down should lower the point, pitch ${down.pitch}`);
    assert.ok(Math.abs(down.yaw) < 0.05);
    const right = trackPoint(0, 0, project, { x: 0.3, y: 0 });
    assert.ok(right.yaw > 0.25, `pull right should carry the point right, yaw ${right.yaw}`);
    const capped = trackPoint(0, 0, project, { x: 4, y: -4 });
    assert.ok(capped.yaw <= YAW_LIMIT + 1e-6);
    assert.ok(capped.pitch <= PITCH_LIMIT + 1e-6);
  });

  it("keeps turning when the rim is pulled down over the edge", () => {
    const start = 0.92;
    const pulled = 320;
    const next = tumble(0.62, start, 0, pulled);
    const traveled = start + pulled * TUMBLE;
    assert.ok(traveled > Math.PI, "a pull the length of the ring flips it");
    assert.ok(Math.abs(next.pitch - wrapPi(traveled)) < 1e-9);
    assert.ok(Math.abs(next.pitch) < Math.PI);
    const up = tumble(0, 0, 0, -200);
    assert.ok(up.pitch < -2, "pulling up turns the rim the other way");
  });

  it("rolls the near rim toward you and the far inside away", () => {
    const home = { yaw: 0.62, pitch: 0.92 };
    const project = (local: { x: number; y: number; z: number }) => (yaw: number, pitch: number) => {
      const w = posePoint({ yaw, pitch }, local);
      const depth = 9 - w.z;
      return { x: w.x / depth, y: w.y / depth };
    };
    let near = torusPoint(0, 0);
    let far = torusPoint(0, Math.PI);
    let crest = torusPoint(0, Math.PI / 2);
    let nearZ = -Infinity;
    let farZ = Infinity;
    let crestY = -Infinity;
    for (let i = 0; i < 36; i++) {
      const u = (i / 36) * Math.PI * 2;
      for (let j = 0; j < 24; j++) {
        const v = (j / 24) * Math.PI * 2;
        const p = torusPoint(u, v);
        const w = posePoint(home, p);
        if (Math.cos(v) > 0.85 && w.z > nearZ) {
          nearZ = w.z;
          near = p;
        }
        if (Math.cos(v) < -0.85 && w.z < farZ) {
          farZ = w.z;
          far = p;
        }
        if (w.y > crestY) {
          crestY = w.y;
          crest = p;
        }
      }
    }
    const near0 = project(near)(home.yaw, home.pitch);
    let toward = { ...home };
    for (let step = 0; step < 6; step++) {
      const cur = project(near)(toward.yaw, toward.pitch);
      toward = trackPoint(toward.yaw, toward.pitch, project(near), { x: cur.x, y: cur.y - 0.12 }, true);
    }
    const near1 = project(near)(toward.yaw, toward.pitch);
    assert.ok(near1.y < near0.y - 0.04, "the outside facing you follows a downward pull");
    const crest0 = posePoint(home, crest);
    const crest1 = posePoint(toward, crest);
    assert.ok(crest1.z > crest0.z, "pulling the near rim down rolls the top of the ring toward you");

    const far0 = project(far)(home.yaw, home.pitch);
    const away = trackPoint(home.yaw, home.pitch, project(far), { x: far0.x, y: far0.y - 0.35 }, true);
    const far1 = project(far)(away.yaw, away.pitch);
    assert.ok(far1.y < far0.y - 0.05, "the far inside follows a downward pull");
    const facing = project(near)(away.yaw, away.pitch);
    assert.ok(facing.y > near0.y + 0.1, "pulling the far inside down lifts the side facing you, up and away");
  });

  it("keeps a spin going, then lets it slow unless it is locked", () => {
    let pose = { yaw: 0, pitch: 0, vy: 2, vp: 0 };
    pose = coastPose(pose, 1 / 60, false);
    assert.ok(pose.yaw > 0);
    assert.ok(pose.vy < 2);
    let locked = { yaw: 0, pitch: 0, vy: 2, vp: 0 };
    for (let i = 0; i < 90; i++) locked = coastPose(locked, 1 / 60, true);
    assert.ok(Math.abs(locked.vy - 2) < 1e-6);
    assert.ok(locked.yaw > 2.5);
  });

  it("adds a faster flick and can pass a full turn", () => {
    const next = blendSpin({ vy: 1.2, vp: 0 }, { vy: 1.4, vp: 0 }, false);
    assert.ok(next.vy > 2.4);
    const capped = blendSpin({ vy: SPIN_CAP, vp: 0 }, { vy: 2, vp: 0 }, false);
    assert.ok(Math.abs(capped.vy - SPIN_CAP) < 1e-6);
    const parked = blendSpin({ vy: 2, vp: 0 }, { vy: 3, vp: 0 }, true);
    assert.equal(parked.vy, 0);
    let pose = { yaw: 3, pitch: -3, vy: 2, vp: -2 };
    for (let i = 0; i < 8; i++) pose = coastPose(pose, 0.05, true);
    assert.ok(Math.abs(pose.yaw) <= Math.PI);
    assert.ok(Math.abs(pose.pitch) <= Math.PI);
    assert.ok(pose.yaw < 0, `a locked spin keeps going past a full turn, yaw ${pose.yaw}`);
    assert.ok(Math.abs(pose.vy - 2) < 1e-6);
  });

  it("changes the spin by one percent", () => {
    const faster = scaleSpin(2, 0, 1.01);
    assert.ok(Math.abs(faster.vy - 2.02) < 1e-9);
    const slower = scaleSpin(2, 0, 0.99);
    assert.ok(Math.abs(slower.vy - 1.98) < 1e-9);
    const started = scaleSpin(0, 0, 1.01);
    assert.ok(started.vy < 0);
    assert.equal(scaleSpin(0, 0, 0.99).vy, 0);
  });

  it("turns the glass with the phone, in landscape and portrait", () => {
    const portrait = gyroToPose(20, 0, { b: 0, g: 0 }, 0);
    assert.ok(portrait.pitch > 0.3, "top of the screen toward you pitches down");
    assert.ok(Math.abs(portrait.yaw) < 1e-6);
    const rolled = gyroToPose(0, 20, { b: 0, g: 0 }, 0);
    assert.ok(rolled.yaw < -0.3, "right edge down yaws the near face right");
    const land = gyroToPose(0, 20, { b: 0, g: 0 }, 90);
    assert.ok(land.pitch < -0.3);
    const both = composePose({ yaw: 2.8, pitch: 0.4 }, { yaw: 0.5, pitch: -0.2 });
    assert.ok(Math.abs(both.yaw) <= Math.PI);
    assert.ok(both.pitch > 0.15 && both.pitch < 0.25);
  });

  it("calls a level hold level, upright or sideways", () => {
    const upright = levelOffset(LEVEL_TOWARD, 0, 0);
    assert.ok(Math.abs(upright.yaw) < 1e-6);
    assert.ok(Math.abs(upright.pitch) < 1e-6);
    const sideways = levelOffset(0, -LEVEL_TOWARD, 90);
    assert.ok(Math.abs(sideways.yaw) < 1e-6, `landscape yaw ${sideways.yaw}`);
    assert.ok(Math.abs(sideways.pitch) < 1e-6, `landscape pitch ${sideways.pitch}`);
    const other = levelOffset(0, LEVEL_TOWARD, 270);
    assert.ok(Math.abs(other.yaw) < 1e-6);
    assert.ok(Math.abs(other.pitch) < 1e-6);
    const tipped = levelOffset(LEVEL_TOWARD + 30, 0, 0);
    assert.ok(tipped.pitch > 0.45);
    const rolled = levelOffset(LEVEL_TOWARD, 25, 0);
    assert.ok(rolled.yaw < -0.3);
    const landRoll = levelOffset(25, -LEVEL_TOWARD, 90);
    assert.ok(landRoll.yaw < -0.3);
    assert.ok(Math.abs(landRoll.pitch) < 0.05);
  });

  it("matches horizontal tumble and flick velocity to dragging the front face right", () => {
    const dragged = tumble(0, 0, 100, 0);
    assert.ok(dragged.yaw > 1.1, `drag right should increase yaw, got ${dragged.yaw}`);
    const vel = flickVelocity(100, 0, 0.05);
    assert.ok(vel.vy > 0, `flick right should carry positive vy, got ${vel.vy}`);
    const front = torusPoint(FRONT, 0);
    const moved = posePoint({ yaw: dragged.yaw * 0.2, pitch: 0 }, front);
    assert.ok(moved.x > front.x + 0.3);
  });

  it("aligns screen-space thumb drag when the glass is rolled", () => {
    const rightWhenCW = screenDragInRoll(10, 0, -Math.PI / 2);
    assert.ok(Math.abs(rightWhenCW.dx) < 1e-9);
    assert.ok(rightWhenCW.dy < -9.9);
    const downWhenCW = screenDragInRoll(0, 10, -Math.PI / 2);
    assert.ok(downWhenCW.dx > 9.9);
    assert.ok(Math.abs(downWhenCW.dy) < 1e-9);
  });

  it("computes continuous screen-space gravity across vertical portrait and landscape tilts", () => {
    const upright = deviceGravity(90, 0, 0, 9.2);
    assert.ok(Math.abs(upright.x) < 1e-6);
    assert.ok(upright.y < -9.19);
    assert.ok(Math.abs(upright.z) < 1e-6);

    // Steering a vertical portrait phone 45° clockwise (beta=45, gamma=90 in W3C ZXY)
    const steeredRight = deviceGravity(45, 90, 0, 9.2);
    assert.ok(steeredRight.x > 6.4, `expected right gravity, got ${steeredRight.x}`);
    assert.ok(steeredRight.y < -6.4, `expected downward gravity, got ${steeredRight.y}`);
    assert.ok(Math.abs(steeredRight.z) < 1e-5);

    const flat = deviceGravity(0, 0, 0, 9.2);
    assert.ok(flat.z < -9.19);

    const landLevel = deviceGravity(0, -45, 90, 9.2);
    assert.ok(Math.abs(landLevel.x) < 1e-5);
    assert.ok(landLevel.y < -6.4);

    const landDropRight = deviceGravity(30, -45, 90, 9.2);
    assert.ok(landDropRight.x > 4.5, `landscape right drop should pull +x, got ${landDropRight.x}`);

    const neutral = deviceGravity(LEVEL_TOWARD, 0, 0, 1);
    const tiltRight = gravityToTiltOffset(deviceGravity(LEVEL_TOWARD, 30, 0, 1), neutral);
    assert.ok(tiltRight.yaw < -0.1);
    assert.ok(tiltRight.roll < -0.05);
    const tiltForward = gravityToTiltOffset(deviceGravity(LEVEL_TOWARD + 30, 0, 0, 1), neutral);
    assert.ok(tiltForward.pitch > 0.15);
  });

  it("spawns newly added shapes near the top rim of a vertical portrait torus", () => {
    const vertical = { yaw: 0.28, pitch: Math.PI / 2, roll: 0 };
    const uv = topSpawnUv(vertical, 0);
    const world = posePoint(vertical, torusPoint(uv.u, 0));
    assert.ok(world.y > 2.2, `expected spawn near top rim (+2.35), got y=${world.y}`);
  });

  it("steps all preset motion patterns smoothly inside SPIN_CAP", () => {
    for (const pattern of MOTION_PATTERNS) {
      let cur = { yaw: 0.3, pitch: 1.1, vy: 0.6, vp: 0.4, roll: 0.1 };
      const base = { vy: 0.6, vp: 0.4, roll: 0.1 };
      let moved = false;
      for (let i = 1; i <= 120; i++) {
        const next = stepPatternPose(pattern, base, i * (1 / 60), 1 / 60, cur);
        assert.ok(Number.isFinite(next.yaw) && Math.abs(next.yaw) <= Math.PI);
        assert.ok(Number.isFinite(next.pitch) && Math.abs(next.pitch) <= Math.PI);
        assert.ok(Number.isFinite(next.roll) && Math.abs(next.roll) <= Math.PI);
        assert.ok(Math.hypot(next.vy, next.vp) <= SPIN_CAP + 1e-6);
        if (Math.abs(next.yaw - cur.yaw) + Math.abs(next.pitch - cur.pitch) > 1e-4) moved = true;
        cur = next;
      }
      assert.ok(moved, `pattern ${pattern} should advance pose`);
    }
  });
});

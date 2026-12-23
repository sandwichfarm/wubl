import assert from "node:assert/strict";
import { it } from "vitest";
import {
  coastPose, defaultShelf, deviceGravity, followScreen, PITCH_LIMIT, resolveShelf, resolveSurface,
  scaleSpin, SPIN_CAP, stepBodies, stepPatternPose, stepPose, torusPoint, YAW_LIMIT,
} from "../src/instrument/motion.ts";

const FRONT = Math.PI / 2;

it("keeps the direction of a diagonal spin when the faster key reaches its cap", () => {
  const vy = SPIN_CAP * 0.6;
  const vp = -SPIN_CAP * 0.8;
  const faster = scaleSpin(vy, vp, 1.01);
  assert.ok(Math.abs(faster.vy - vy) < 1e-10);
  assert.ok(Math.abs(faster.vp - vp) < 1e-10);
  const slower = scaleSpin(faster.vy, faster.vp, 0.99);
  assert.ok(Math.abs(Math.hypot(slower.vy, slower.vp) - SPIN_CAP * 0.99) < 1e-10);
});

it("separates coincident drops symmetrically and keeps neighbors still during a second-shape drag", () => {
  for (const held of [null, 1]) {
    const spots = [defaultShelf(1), defaultShelf(1)];
    const at = { u: FRONT, v: 0, vu: 1, vv: 0 };
    const bodies = [{ ...at }, { ...at }];
    resolveShelf(spots, [0.25, 0.25], held);
    resolveSurface(bodies, [0.25, 0.25], held);
    const [a, b] = bodies.map(body => torusPoint(body.u, body.v));
    assert.ok(Math.abs(spots[0]!.x - spots[1]!.x) >= 0.49);
    assert.ok(Math.abs(a!.x - b!.x) >= 0.49);
    if (held === null) {
      assert.ok(Math.abs(spots[0]!.x + spots[1]!.x) < 1e-6);
      assert.ok(Math.abs(a!.x + b!.x) < 1e-4);
    } else {
      assert.deepEqual(spots[0], defaultShelf(1));
      assert.deepEqual(bodies[0], at);
      assert.ok(bodies[1]!.vu < at.vu);
    }
  }
});

it("keeps fast screen pulls bounded at the rim and preserves the glide heading", () => {
  const pose = { yaw: 0, pitch: 0 };
  const pull = followScreen(FRONT, 0, pose, 100, -100);
  assert.ok(pull.du < 0 && pull.dv < 0);
  assert.ok(Math.abs(Math.hypot(pull.du, pull.dv) - 0.9) < 1e-6);
  const rim = followScreen(0, FRONT - 0.01, pose, 0.1, 0.2);
  assert.ok(rim.du < 0 && rim.dv > 0);
  const [next] = stepBodies([{ u: FRONT, v: 0, vu: 12, vv: -16 }], { screenX: 0, screenY: 0 }, 1 / 60);
  assert.ok(Math.abs(Math.hypot(next!.vu, next!.vv) - 5.6) < 1e-6);
  assert.ok(Math.abs(next!.vu / next!.vv + 0.75) < 1e-6);
});

it("limits both free and choreographed spins and arrests reverse movement at the stops", () => {
  const start = { yaw: 0, pitch: 0, roll: 0, vy: -12, vp: -16 };
  const free = coastPose(start, 0.05, true);
  const locked = stepPatternPose("figure8", start, 0, 0.05, start);
  for (const pose of [free, locked]) {
    assert.ok(Math.abs(Math.hypot(pose.vy, pose.vp) - SPIN_CAP) < 1e-6);
    assert.ok(Math.abs(pose.vy / pose.vp - 0.75) < 1e-6);
    assert.ok(pose.yaw < 0 && pose.pitch < 0);
  }
  const edge = { ...start, yaw: -YAW_LIMIT, pitch: -PITCH_LIMIT };
  assert.deepEqual(stepPose(edge, { yaw: -3, pitch: -3 }, 0.05), {
    yaw: -YAW_LIMIT, pitch: -PITCH_LIMIT, vy: 0, vp: 0,
  });
});

it("inverts both screen axes but not depth when the phone turns through 180 degrees", () => {
  for (const angle of [0, 90]) {
    const a = deviceGravity(35, 18, angle);
    const b = deviceGravity(35, 18, angle - 180);
    assert.deepEqual(b, { x: -a.x, y: -a.y, z: a.z });
  }
});

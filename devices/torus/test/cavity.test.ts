import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { CavityWorld } from "../src/instrument/cavity.ts";
import {
  cavityAnchor,
  deviceGravity,
  MINOR_R,
  posePoint,
  topSpawnUv,
  torusPoint,
  tubeDistance,
  unposePoint,
  type TorusPose,
} from "../src/instrument/motion.ts";
import { homePoseForViewport } from "../src/instrument/stage.ts";
import type { ProbeSpec } from "../src/instrument/types.ts";

const pose: TorusPose = { yaw: 0.62, pitch: 0.92, vy: 0, vp: 0 };

const specs: ProbeSpec[] = [
  { shape: "sphere", scale: 1, on: true, volume: 0.8, instrument: "glass" },
  { shape: "triangle", scale: 1, on: false, volume: 0.8, instrument: "mallet" },
  { shape: "box", scale: 0.95, on: true, volume: 0.8, instrument: "air" },
];

describe("cavity", () => {
  it("pose and unpose are inverses", () => {
    const p = { x: 0.4, y: -1.2, z: 2.1 };
    const back = unposePoint(pose, posePoint(pose, p));
    assert.ok(Math.abs(back.x - p.x) < 1e-9);
    assert.ok(Math.abs(back.y - p.y) < 1e-9);
    assert.ok(Math.abs(back.z - p.z) < 1e-9);
  });

  it("a woken shape falls and stays inside the glass", async () => {
    const world = await CavityWorld.create();
    const starts = specs.map((_, i) => cavityAnchor(Math.PI / 2 + (i - 1) * 0.62, Math.PI / 2, 0.2));
    world.setPose(pose);
    world.sync(specs, starts);
    const y0 = world.locals()[0]?.y ?? 0;
    let steps = 0;
    for (let i = 0; i < 180; i++) {
      world.setPose(pose);
      world.sync(specs, starts);
      world.step(1 / 60, specs, null);
      steps++;
    }
    const locals = world.locals();
    assert.equal(locals.length, 3);
    const fallen = locals[0];
    const waiting = locals[1];
    const cube = locals[2];
    assert.ok(fallen);
    assert.ok(waiting);
    assert.ok(cube);
    assert.ok(fallen.y < y0 - 0.15, `sphere should drop, y ${fallen.y} from ${y0}`);
    assert.ok(Math.abs(waiting.y - (starts[1]?.y ?? 0)) < 0.05, "a silenced shape stays put");
    for (const point of locals) {
      assert.ok(tubeDistance(point) < MINOR_R - 0.02, `escaped ${tubeDistance(point)}`);
    }
    assert.ok(steps === 180);
    world.dispose();
  });

  it("drops from the top rim of a vertical portrait torus and rolls sideways when phone tilts right", async () => {
    const vertical = homePoseForViewport(390, 844);
    const single: ProbeSpec[] = [{ shape: "sphere", scale: 1, on: true, volume: 0.8, instrument: "glass" }];
    const world = await CavityWorld.create();
    const spawn = topSpawnUv(vertical, 1);
    const start = cavityAnchor(spawn.u, spawn.v, 0.17);
    const startWorld = posePoint(vertical, start);
    world.setPose(vertical, deviceGravity(90, 0, 0, 9.2));
    world.sync(single, [start]);
    for (let i = 0; i < 150; i++) {
      world.step(1 / 60, single, null);
    }
    const bottomLocal = world.locals()[0]!;
    const bottomWorld = posePoint(vertical, bottomLocal);
    assert.ok(
      bottomWorld.y < startWorld.y - 1.5,
      `expected drop down vertical ring, from y=${startWorld.y.toFixed(2)} to ${bottomWorld.y.toFixed(2)}`,
    );
    assert.ok(tubeDistance(bottomLocal) < MINOR_R - 0.02);

    // Now tilt the vertical portrait phone sharply to the right (right edge dropped 60°).
    world.setPose(vertical, deviceGravity(30, 90, 0, 9.2));
    for (let i = 0; i < 150; i++) {
      world.step(1 / 60, single, null);
    }
    const tiltedLocal = world.locals()[0]!;
    const tiltedWorld = posePoint(vertical, tiltedLocal);
    assert.ok(
      tiltedWorld.x > bottomWorld.x + 1.0,
      `expected sphere to roll right under phone tilt, from x=${bottomWorld.x.toFixed(2)} to ${tiltedWorld.x.toFixed(2)}`,
    );
    assert.ok(tubeDistance(tiltedLocal) < MINOR_R - 0.02);
    assert.ok(torusPoint(spawn.u, spawn.v).z < 0);
    world.dispose();
  });
});

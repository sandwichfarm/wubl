import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { HandRig, liftFromDrag, pinchZoom, rollFromTwist } from "../src/instrument/gestures.ts";

describe("two fingers", () => {
  it("raises the torus when the fingers move up and lowers it when they move down", () => {
    assert.ok(liftFromDrag(0, -80) > 0.3);
    assert.ok(liftFromDrag(0, 80) < -0.3);
    assert.ok(liftFromDrag(1.7, -80) <= 1.8);
    assert.ok(liftFromDrag(-1.7, 80) >= -1.8);
  });

  it("turns when both fingers travel together", () => {
    const hand = new HandRig();
    hand.down(1, 400, 300);
    hand.down(2, 520, 300);
    const first = hand.move(1, 400, 348);
    const second = hand.move(2, 520, 348);
    assert.equal(first.kind, "two");
    assert.equal(second.kind, "two");
    if (first.kind !== "two" || second.kind !== "two") return;
    assert.ok(Math.abs(first.dx) < 1);
    assert.ok(Math.abs(second.dx) < 1);
    assert.ok(first.dy + second.dy > 40);
    assert.ok(Math.abs(first.zoom) < 0.08);
    assert.ok(Math.abs(second.zoom) < 0.08);
    assert.ok(Math.abs(first.twist + second.twist) < 0.05);
  });

  it("twists clockwise when the right finger goes down and the left goes up", () => {
    const hand = new HandRig();
    hand.down(1, 200, 300);
    hand.down(2, 400, 300);
    const left = hand.move(1, 200, 220);
    const right = hand.move(2, 400, 380);
    assert.equal(left.kind, "two");
    assert.equal(right.kind, "two");
    if (left.kind !== "two" || right.kind !== "two") return;
    assert.ok(left.twist > 0);
    assert.ok(right.twist > 0);
    assert.ok(left.twist + right.twist > 0.4);
    assert.ok(rollFromTwist(0, 0.5) < 0);
    assert.ok(rollFromTwist(0, left.twist + right.twist) < -0.4);
  });

  it("zooms when the fingers spread and turns when they also slide", () => {
    const zoom = pinchZoom(100, 360);
    assert.ok(Math.abs(zoom - 1) < 1e-9);

    const hand = new HandRig();
    hand.down(1, 400, 300);
    hand.down(2, 500, 300);
    hand.move(1, 360, 330);
    const rest = hand.move(2, 560, 330);
    assert.equal(rest.kind, "two");
    if (rest.kind !== "two") return;
    assert.ok(rest.zoom > 0.05);
    assert.ok(rest.dy > 10);
  });

  it("ends the turn when one finger lifts and ignores the one still down", () => {
    const hand = new HandRig();
    hand.down(1, 10, 10);
    hand.down(2, 80, 10);
    assert.equal(hand.up(2), "end-two");
    assert.deepEqual(hand.move(1, 10, 80), { kind: "none" });
    assert.equal(hand.up(1), "idle");
  });

  it("reanchors the gesture when a third contact replaces a finger", () => {
    const hand = new HandRig();
    hand.down(1, 120, 110);
    hand.down(2, 220, 110);
    hand.down(3, 300, 240);
    assert.equal(hand.up(1), "idle");
    const step = hand.move(2, 220, 110);
    assert.deepEqual(step, { kind: "two", dx: 0, dy: 0, zoom: 0, twist: 0 });
    assert.equal(hand.up(2), "end-two");
    assert.equal(hand.up(3), "idle");
    assert.equal(hand.count(), 0);
  });

  it("keeps the surviving contact still until a new pair takes over", () => {
    const hand = new HandRig();
    hand.down(1, 40, 40);
    hand.down(2, 140, 40);
    assert.equal(hand.up(2), "end-two");
    assert.deepEqual(hand.move(1, 80, 60), { kind: "none" });
    assert.equal(hand.down(3, 140, 40), "two");
    assert.deepEqual(hand.move(1, 40, 40), { kind: "two", dx: 0, dy: 0, zoom: 0, twist: 0 });
    assert.equal(hand.up(1), "end-two");
    assert.equal(hand.up(3), "idle");
  });

  it("ends a one-finger drag on release", () => {
    const hand = new HandRig();
    assert.equal(hand.down(1, 4, 4), "one");
    const step = hand.move(1, 20, 30);
    assert.equal(step.kind, "one");
    if (step.kind !== "one") return;
    assert.equal(step.dx, 16);
    assert.equal(step.dy, 26);
    assert.equal(hand.up(1), "end-one");
  });

  it("keeps a new drag active when releases from before a reset arrive late", () => {
    const hand = new HandRig();
    hand.down(1, 50, 50);
    hand.down(2, 150, 50);
    assert.equal(hand.count(), 2);
    hand.reset();
    assert.equal(hand.count(), 0);
    assert.equal(hand.down(3, 80, 90), "one");
    assert.equal(hand.up(1), "idle");
    assert.equal(hand.count(), 1);
    const step = hand.move(3, 100, 115);
    assert.deepEqual(step, { kind: "one", dx: 20, dy: 25, x: 100, y: 115 });
    assert.equal(hand.up(3), "end-one");
    assert.equal(hand.up(2), "idle");
    assert.equal(hand.count(), 0);
  });
});

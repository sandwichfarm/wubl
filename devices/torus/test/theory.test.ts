import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  allTriangles,
  cellNumber,
  centsBetweenHz,
  clampA4Hz,
  clampDetail,
  connectedTriangles,
  DEFAULT_A4_HZ,
  gridFromDetail,
  hexAt,
  hexPitch,
  mergedHexes,
  mergedNotes,
  mergedTriangles,
  midiLabel,
  midiToHz,
  pitchAt,
  pitchClass,
  rayCell,
  rayPitch,
  START_D,
  TAU,
  TRI_U,
  triKey,
  triangleAt,
  triangleCorners,
  triangleCount,
  trianglePitch,
} from "../src/instrument/theory.ts";

describe("star construction", () => {
  it("numbers ring m with 12m distinct cells", () => {
    for (let m = 1; m <= 12; m++) {
      const ids = new Set<number>();
      for (let i = 0; i < 12 * m; i++) ids.add(cellNumber(m, i));
      assert.equal(ids.size, 12 * m);
    }
  });

  it("places D on cell 1 when the start note is D", () => {
    assert.equal(pitchClass(1, START_D), 2);
  });

  it("walks the fifths ray by a perfect fifth each ring", () => {
    for (let m = 1; m < 20; m++) {
      const a = rayPitch(7, m, 0);
      const b = rayPitch(7, m + 1, 0);
      assert.equal((b - a + 12) % 12, 7);
    }
  });

  it("mirrors fifths at ring k onto fourths at ring 12-k", () => {
    for (let k = 1; k < 12; k++) {
      assert.equal(pitchClass(rayCell(7, k), 0), pitchClass(rayCell(5, 12 - k), 0));
    }
  });
});

describe("torus pitch", () => {
  it("starts the major circle on D", () => {
    const p = pitchAt(0.01, 0.01);
    assert.equal(p.pc, START_D);
    assert.equal(p.fifth, 0);
  });

  it("steps a fifth when the probe crosses one twelfth of the ring", () => {
    const a = pitchAt(0.01, 1);
    const b = pitchAt((Math.PI * 2) / 12 + 0.01, 1);
    assert.equal((b.pc - a.pc + 12) % 12, 7);
  });

  it("tunes midi 69 to 440 Hz", () => {
    assert.ok(Math.abs(midiToHz(69) - 440) < 1e-9);
    assert.equal(DEFAULT_A4_HZ, 432);
    assert.ok(Math.abs(midiToHz(69, DEFAULT_A4_HZ) - 432) < 1e-9);
    assert.ok(Math.abs(midiToHz(72, 444) - 528) < 0.05, "A4=444 Hz aligns C5 to ~528 Hz");
    assert.ok(Math.abs(centsBetweenHz(432, 440) - -31.7666) < 0.05);
    assert.equal(clampA4Hz(300), 392);
    assert.equal(clampA4Hz(600), 480);
    assert.equal(clampA4Hz(Number.NaN), 432);
  });
});

describe("triangle merge", () => {
  it("shares exactly one edge with each neighbor even across the two seams", () => {
    const grid = gridFromDetail(4);
    const triangles = allTriangles(grid);
    const corners = (tri: typeof triangles[number]) => triangleCorners(tri, grid).map(([u, v]) =>
      [Math.round(u * grid.u / TAU) % grid.u, Math.round(v * grid.v / TAU) % grid.v].join(","),
    );
    assert.equal(new Set(triangles.map(triKey)).size, triangleCount(4));
    for (const tri of triangles) {
      const edges = connectedTriangles(tri, grid);
      assert.equal(new Set(edges.map(triKey)).size, 3);
      const points = new Set(corners(tri));
      for (const neighbor of edges) {
        assert.ok(connectedTriangles(neighbor, grid).some(other => triKey(other) === triKey(tri)));
        assert.equal(corners(neighbor).filter(p => points.has(p)).length, 2);
      }
    }
  });

  it("finds the triangle under a point", () => {
    const du = TAU / TRI_U;
    const dv = TAU / 6;
    assert.deepEqual(triangleAt(du / 3, dv / 3), { iu: 0, iv: 0, flip: 0 });
    assert.deepEqual(triangleAt((du * 2) / 3, (dv * 2) / 3), { iu: 0, iv: 0, flip: 1 });
  });

  it("falls back to the seam on a collapsed grid axis and preserves the other cell", () => {
    // Direct callers can supply a grid without going through the detail slider.
    const u = -TAU / 8;
    const v = TAU * 0.45;
    assert.deepEqual(triangleAt(u, v, { u: 0, v: 6 }), { iu: 0, iv: 2, flip: 0 });
    assert.deepEqual(triangleAt(u, v, { u: 12, v: 0 }), { iu: 10, iv: 0, flip: 0 });
  });

  it("keeps the last triangle up to each seam at every grid density", () => {
    // At 2π one representable step is four times the spacing at 1.
    const step = 4 * Number.EPSILON;
    for (let detail = 4; detail <= 36; detail++) {
      const grid = gridFromDetail(detail);
      const iu = grid.u - 1;
      const iv = grid.v - 1;
      assert.deepEqual(triangleAt(-step, 0, grid), { iu, iv: 0, flip: 0 });
      assert.deepEqual(triangleAt(0, -step, grid), { iu: 0, iv, flip: 0 });
      const chord = mergedNotes(-step, -step, 3, grid);
      assert.deepEqual(chord.tri, { iu, iv, flip: 1 });
      // The last G minor chord reaches across the seam for its fifth, D.
      assert.deepEqual(chord.pcs, [10, 7, START_D]);
      assert.deepEqual(triangleAt(TAU, -TAU, grid), { iu: 0, iv: 0, flip: 0 });
    }
  });

  it("sounds one triangle by default", () => {
    const tri = { iu: 2, iv: 1, flip: 0 as const };
    assert.equal(mergedTriangles(tri, 1).length, 1);
    assert.equal(mergedTriangles(tri, 1)[0]?.iu, 2);
  });

  it("merges a minor third across the shared edge", () => {
    const tri = { iu: 0, iv: 0, flip: 0 as const };
    const notes = mergedTriangles(tri, 2).map((t) => trianglePitch(t).pc);
    assert.equal(notes.length, 2);
    assert.equal((notes[1]! - notes[0]! + 12) % 12, 3);
  });

  it("merges three connected triangles into a minor triad", () => {
    for (const flip of [0, 1] as const) {
      const notes = mergedTriangles({ iu: 4, iv: 2, flip }, 3).map((t) => trianglePitch(t).pc);
      const root = Math.min(...notes.map((pc) => pc));
      const rel = [...new Set(notes.map((pc) => (pc - (START_D + 7 * 4) + 120) % 12))].sort(
        (a, b) => a - b,
      );
      assert.deepEqual(rel, [0, 3, 7]);
      assert.ok(root >= 0);
    }
  });

  it("adds triangles when the density slider moves up", () => {
    assert.equal(triangleCount(4), 96);
    assert.equal(triangleCount(8), 384);
    assert.ok(triangleCount(18) > triangleCount(8));
    assert.equal(triangleCount(36), 36 * 108 * 2);
    assert.equal(clampDetail(80), 36);
    assert.equal(clampDetail(18), 18);
  });
});

describe("hex notes", () => {
  it("names the hex under a point and the next fifth", () => {
    const hex = hexAt(0.01, 0.01);
    assert.equal(hex.iu, 0);
    assert.equal(hexPitch(hex).pc, START_D);
    const two = mergedHexes(0.01, 0.01, 2).map((h) => hexPitch(h).pc);
    assert.equal((two[1]! - two[0]! + 12) % 12, 7);
    const three = mergedHexes(0.2, 0.2, 3);
    assert.equal(three.length, 3);
    assert.equal(midiLabel(hexPitch(hex).midi).startsWith("D"), true);
  });
});

import { readSetup, saveSetup } from "../src/session.ts";
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { MINOR_R, MOTION_PATTERNS, pointToTorus, tubeDistance } from "../src/instrument/motion.ts";
import {
  buildCustomPreset,
  findPreset,
  isBuiltinPresetId,
  launchVelocityAt,
  PRESET_TIERS,
  PRESETS,
  rankedPopularPresets,
  resolvePresetProbes,
  uvForMusicalCell,
} from "../src/instrument/presets.ts";
import { gridFromDetail, START_D, triangleAt, trianglePitch } from "../src/instrument/theory.ts";
import { INSTRUMENTS, MAX_SHAPES, SHAPES } from "../src/instrument/types.ts";

describe("presets catalog", () => {
  it("provides 20 unique, labeled, progressively sophisticated presets across 4 tiers", () => {
    assert.equal(PRESETS.length, 20);
    const ids = new Set<string>();
    for (let i = 0; i < PRESETS.length; i++) {
      const p = PRESETS[i]!;
      assert.equal(p.number, i + 1);
      assert.ok(!ids.has(p.id), `duplicate preset id ${p.id}`);
      ids.add(p.id);
      assert.ok(p.name.length >= 4);
      assert.ok(p.tagline.length >= 8);
      assert.ok(p.description.length >= 30);
      assert.ok(p.tags.length >= 2);
      assert.ok(p.probes.length >= 1 && p.probes.length <= MAX_SHAPES);
      assert.ok(p.detail >= 4 && p.detail <= 36);
      assert.ok(p.zoomRatio >= 0.45 && p.zoomRatio <= 1.3);
    }

    const tierAvgs = PRESET_TIERS.map((tier) => {
      const items = PRESETS.filter((p) => p.tier === tier);
      assert.equal(items.length, 5, `tier ${tier} should have 5 presets`);
      return items.reduce((sum, p) => sum + p.probes.length, 0) / items.length;
    });
    assert.ok(tierAvgs[0]! < tierAvgs[1]!, "tier II should average more voices than tier I");
    assert.ok(tierAvgs[1]! < tierAvgs[2]!, "tier III should average more voices than tier II");
    assert.ok(tierAvgs[2]! < tierAvgs[3]!, "tier IV should average more voices than tier III");
    assert.equal(PRESETS[0]!.probes.length, 1);
    assert.equal(PRESETS[19]!.probes.length, MAX_SHAPES);
  });

  it("represents every instrument, shape, merge count, motion pattern, key, gyro mode, scale band, detail extreme, pinned and standby state", () => {
    const usedVoices = new Set<string>();
    const usedShapes = new Set<string>();
    const usedMerges = new Set<number>();
    const usedPatterns = new Set<string>();
    const usedSpatial = new Set<string>();
    const usedPinnedCols = new Set<number>();
    const usedTunings = new Set<number>();
    let minScale = Infinity;
    let maxScale = -Infinity;
    let minDetail = Infinity;
    let maxDetail = -Infinity;
    let hasPinned = false;
    let hasUnpinned = false;
    let hasStandby = false;
    let hasCloseZoom = false;
    let hasWideZoom = false;
    let gyroOffCount = 0;
    let gyroOnCount = 0;
    let launchedCount = 0;
    let customEqCount = 0;

    for (const p of PRESETS) {
      usedMerges.add(p.merge);
      usedPatterns.add(p.pattern);
      usedSpatial.add(p.spatial);
      usedTunings.add(p.a4Hz);
      assert.ok(p.a4Hz >= 415 && p.a4Hz <= 448, `preset ${p.id} tuning out of musical range: ${p.a4Hz}`);
      if (Math.abs(p.eq.lowGain) > 0.1 || Math.abs(p.eq.midGain) > 0.1 || Math.abs(p.eq.highGain) > 0.1) {
        customEqCount += 1;
      }
      if (p.gyro) {
        gyroOnCount += 1;
        assert.ok(p.tags.includes("Tilt On"), `gyro-enabled preset ${p.id} should display Tilt On tag`);
      } else {
        gyroOffCount += 1;
      }
      minDetail = Math.min(minDetail, p.detail);
      maxDetail = Math.max(maxDetail, p.detail);
      if (p.zoomRatio <= 0.65) hasCloseZoom = true;
      if (p.zoomRatio >= 1.1) hasWideZoom = true;
      for (const probe of p.probes) {
        usedVoices.add(probe.instrument);
        usedShapes.add(probe.shape);
        minScale = Math.min(minScale, probe.scale);
        maxScale = Math.max(maxScale, probe.scale);
        if (probe.pinned) {
          hasPinned = true;
          if (probe.cell) usedPinnedCols.add(((probe.cell.col % 12) + 12) % 12);
        } else {
          hasUnpinned = true;
        }
        if (probe.on === false) hasStandby = true;
        if (probe.launch) launchedCount += 1;
      }
    }

    for (const voice of INSTRUMENTS) {
      assert.ok(usedVoices.has(voice), `voice ${voice} missing from presets`);
    }
    for (const shape of SHAPES) {
      assert.ok(usedShapes.has(shape), `shape ${shape} missing from presets`);
    }
    for (const m of [1, 2, 3]) {
      assert.ok(usedMerges.has(m), `merge ${m} missing from presets`);
    }
    for (const pat of MOTION_PATTERNS) {
      assert.ok(usedPatterns.has(pat), `pattern ${pat} missing from presets`);
    }
    assert.ok(usedSpatial.has("wide") && usedSpatial.has("inside"));
    assert.equal(minDetail, 4);
    assert.equal(maxDetail, 36);
    assert.ok(minScale <= 0.56 && maxScale >= 1.6);
    assert.ok(hasPinned && hasUnpinned && hasStandby && hasCloseZoom && hasWideZoom);
    assert.ok(gyroOffCount >= 16, `most demos should keep gyro off, got ${gyroOffCount}/20`);
    assert.ok(gyroOnCount >= 2 && gyroOnCount <= 4, `expected 2-4 Tilt On showcase demos, got ${gyroOnCount}`);
    assert.equal(usedPinnedCols.size, 12, "all 12 Circle-of-Fifths columns should be anchored across demos");
    assert.ok(launchedCount >= 40, `expected energetic tangential launches across demos, got ${launchedCount}`);
    assert.ok(usedTunings.has(432), "432 Hz default concert pitch should anchor presets");
    assert.ok(usedTunings.size >= 5, `expected diverse concert pitches across presets, got ${usedTunings.size}`);
    assert.equal(customEqCount, 20, "every preset should leverage tailored 3-band EQ");
  });

  it("places every pinned musical cell on the exact intended Circle-of-Fifths note inside the glass", () => {
    for (const p of PRESETS) {
      const grid = gridFromDetail(p.detail);
      const resolved = resolvePresetProbes(p);
      assert.equal(resolved.length, p.probes.length);
      for (let i = 0; i < resolved.length; i++) {
        const item = resolved[i]!;
        const raw = p.probes[i]!;
        assert.ok(tubeDistance(item.local) < MINOR_R, `probe ${i} in ${p.id} escaped cavity`);
        if (raw.pinned || raw.on === false) {
          assert.equal(item.kick, null, `pinned/standby probe ${i} in ${p.id} should not receive a launch kick`);
        } else if (raw.launch) {
          assert.ok(item.kick && Math.hypot(item.kick.x, item.kick.y, item.kick.z) > 0.5);
        }
        if (raw.cell) {
          const recovered = pointToTorus(item.local);
          const tri = triangleAt(recovered.u, recovered.v, grid);
          const pitch = trianglePitch(tri, grid);
          const expectedRoot = (START_D + 7 * (((raw.cell.col % 12) + 12) % 12)) % 12;
          const expectedPc = (expectedRoot + (raw.cell.flip === 1 ? 3 : 0)) % 12;
          const expectedOct = 3 + raw.cell.band;
          assert.equal(pitch.pc, expectedPc, `preset ${p.id} probe ${i} wrong pitch class`);
          assert.equal(pitch.midi, expectedOct * 12 + expectedPc, `preset ${p.id} probe ${i} wrong midi`);
        }
      }
    }

    // Spot check uvForMusicalCell across all columns and extremes
    for (const detail of [4, 10, 24, 36]) {
      const grid = gridFromDetail(detail);
      for (let col = 0; col < 12; col++) {
        for (const flip of [0, 1] as const) {
          const uv = uvForMusicalCell({ col, band: 1, flip }, detail);
          const tri = triangleAt(uv.u, uv.v, grid);
          const pitch = trianglePitch(tri, grid);
          const expectedPc = (START_D + 7 * col + (flip === 1 ? 3 : 0)) % 12;
          assert.equal(pitch.pc, expectedPc);
        }
      }
    }

    // Verify tangential launch velocity is perpendicular to the radial vector in XZ
    const u = 1.1;
    const v = 1.5;
    const vel = launchVelocityAt(u, v, { ring: 4, tube: 0 });
    const radialDot = Math.cos(u) * vel.x + Math.sin(u) * vel.z;
    assert.ok(Math.abs(radialDot) < 1e-6, `ring launch should be strictly tangential, dot=${radialDot}`);
    assert.ok(Math.abs(Math.hypot(vel.x, vel.y, vel.z) - 4) < 1e-6);
  });

  it("ranks the 3 flagship popular presets first and lets play history bubble favorites up", () => {
    const top3 = rankedPopularPresets({}, 3);
    assert.equal(top3.length, 3);
    assert.deepEqual(
      top3.map((p) => p.id),
      ["glass-rain-wheel", "moonlit-choir-halo", "aurora-vortex"],
    );

    assert.equal(rankedPopularPresets({ "crystal-drop": 10 }, 1)[0]?.id, "crystal-drop");
  });

  it("restores pinned voices, spin, tuning and EQ from project state", () => {
    const custom = buildCustomPreset({
      name: "Midnight Glass",
      description: "Pinned organ + gliding harp",
      snapshot: {
        detail: 16,
        merge: 2,
        spinLocked: true,
        gyro: true,
        pattern: "figure8",
        pose: { yaw: 0.4, pitch: 1.2, roll: 0.15, lift: 0, vy: 0.5, vp: 0.3 },
        zoomRatio: 0.85,
        spatial: "inside",
        a4Hz: 444,
        eq: { enabled: true, lowGain: 4, lowFreq: 95, midGain: -2, midFreq: 800, midQ: 1.1, highGain: 5, highFreq: 7000 },
        probes: [
          { shape: "box", instrument: "organ", scale: 1.3, volume: 0.75, on: true, pinned: true, u: 0.5, v: 1.4 },
          { shape: "sphere", instrument: "harp", scale: 0.7, volume: 0.85, on: true, pinned: false, u: 3.1, v: 1.6 },
        ],
      },
    });
    assert.equal(custom.custom, true);
    assert.equal(custom.gyro, true);
    assert.equal(custom.a4Hz, 444);
    assert.equal(custom.eq.highGain, 5);
    assert.ok(custom.id.startsWith("custom-"));
    assert.ok(custom.tags.includes("1 Pinned"));
    assert.ok(custom.tags.includes("444 Hz"));
    assert.ok(custom.tags.includes("Custom EQ"));
    assert.ok(custom.tags.includes("Figure-8"));
    assert.ok(custom.tags.includes("Tilt On"));
    assert.ok(custom.tags.includes("3D Inside"));

    const saved = saveSetup(null, [custom], custom.id);
    const loaded = readSetup(saved)!.presets;
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0]?.name, "Midnight Glass");
    assert.equal(loaded[0]?.gyro, true);
    assert.equal(loaded[0]?.a4Hz, 444);
    assert.equal(loaded[0]?.eq.lowGain, 4);
    assert.equal(loaded[0]?.probes.length, 2);
    assert.equal(loaded[0]?.probes[0]?.pinned, true);

    assert.equal(readSetup("bad data"), null);
    assert.deepEqual(readSetup('{"presets":[null, 1, {}]}')!.presets, []);
  });
});

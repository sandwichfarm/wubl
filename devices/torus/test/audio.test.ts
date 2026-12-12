import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  audioStagingFor,
  binauralMixForVoice,
  clampEq,
  DEFAULT_EQ,
  eqEquals,
  eqIsFlat,
  eqResponseDbAt,
  isCompactSpeakerDevice,
  isSpatialMode,
  listenerForZoom,
  mapSpatialVoice,
  polyphonyHeadroom,
} from "../src/instrument/audio.ts";

describe("audio staging & spatial mapping", () => {
  it("delivers loudspeaker-friendly mobile gain with DAC headroom", () => {
    const mobile = audioStagingFor(true);
    const desktop = audioStagingFor(false);
    const mobilePeak = 0.1 * mobile.layerDrive * (mobile.voiceScale * 0.8) * mobile.masterGain;
    const desktopPeak = 0.1 * desktop.layerDrive * (desktop.voiceScale * 0.8) * desktop.masterGain;

    assert.equal(mobile.panningModel, "equalpower");
    assert.equal(desktop.panningModel, "HRTF");
    assert.ok(mobilePeak >= 0.2 && mobilePeak <= 0.45, `unexpected mobile peak: ${mobilePeak}`);
    assert.ok(desktopPeak >= 0.07 && desktopPeak <= 0.2, `unexpected desktop peak: ${desktopPeak}`);
    assert.ok(mobile.ceilingGain < 1, "post-limiter trim should leave headroom");
    assert.ok(mobilePeak > desktopPeak * 2, "mobile baseline should exceed desktop baseline");
    assert.ok(mobile.highpassHz >= 80 && mobile.presenceDb > 0, "mobile speaker off mode should include speaker EQ");
    assert.equal(mobile.reverbReturn, 0, "mobile speaker off mode stays dry");
    assert.ok(desktop.reverbReturn > 0.3, "desktop wide mode includes glass-hall return");

    // Enabling 3D Wide or 3D Inside on a phone switches to full-range binaural HRTF earbud tuning.
    const earbudsWide = audioStagingFor(true, "wide");
    const earbudsInside = audioStagingFor(true, "inside");
    for (const buds of [earbudsWide, earbudsInside]) {
      assert.equal(buds.panningModel, "HRTF");
      assert.equal(buds.highpassHz, 28);
      assert.equal(buds.presenceDb, 0);
      assert.equal(buds.reverbReturn, desktop.reverbReturn);
      assert.ok(buds.voiceScale < mobile.voiceScale, "earbud mode lowers gain from phone-speaker drive");
    }
  });

  it("keeps touchscreen laptops and wide tablets on the desktop HRTF profile", () => {
    assert.equal(isCompactSpeakerDevice({ coarse: true, maxTouchPoints: 5, width: 390, height: 844 }), true);
    assert.equal(isCompactSpeakerDevice({ coarse: true, maxTouchPoints: 5, width: 932, height: 430 }), true);
    assert.equal(isCompactSpeakerDevice({ coarse: false, maxTouchPoints: 5, width: 412, height: 915 }), true);
    assert.equal(isCompactSpeakerDevice({ coarse: false, maxTouchPoints: 10, width: 1536, height: 864 }), false);
    assert.equal(isCompactSpeakerDevice({ coarse: false, maxTouchPoints: 10, width: 1920, height: 1080 }), false);
    assert.equal(isCompactSpeakerDevice({ coarse: true, maxTouchPoints: 5, width: 820, height: 1180 }), false);
    assert.equal(isCompactSpeakerDevice({ coarse: false, maxTouchPoints: 0, width: 1280, height: 800 }), false);
  });

  it("widens desktop azimuth beyond 45 degrees and pulls the listener closer when zooming in", () => {
    const far = listenerForZoom(20, 12, "wide");
    const fit = listenerForZoom(12, 12, "wide");
    const near = listenerForZoom(3, 12, "wide");
    assert.ok(near.pos.z < fit.pos.z && fit.pos.z < far.pos.z);

    const rightEdgeFit = mapSpatialVoice({ x: 2.35, y: 0, z: 0 }, fit.pos, "wide");
    const rightEdgeNear = mapSpatialVoice({ x: 2.35, y: 0, z: 0 }, near.pos, "wide");
    const azFitDeg = (Math.atan2(rightEdgeFit.pos.x, fit.pos.z - rightEdgeFit.pos.z) * 180) / Math.PI;
    const azNearDeg = (Math.atan2(rightEdgeNear.pos.x, near.pos.z - rightEdgeNear.pos.z) * 180) / Math.PI;
    assert.ok(azFitDeg > 45, `expected wide azimuth > 45°, got ${azFitDeg}`);
    assert.ok(azNearDeg > azFitDeg + 15, `expected zoom-in to widen azimuth (${azFitDeg} -> ${azNearDeg})`);

    // Far rim sends more energy into the glass-hall reverb and softens high frequencies.
    const front = mapSpatialVoice({ x: 0, y: 0, z: 2.1 }, fit.pos, "wide");
    const back = mapSpatialVoice({ x: 0, y: 0, z: -2.1 }, fit.pos, "wide");
    assert.ok(back.wetSend > front.wetSend + 0.15);
    assert.ok(back.brightnessScale < front.brightnessScale);
  });

  it("centers the listener inside the ring for 360° surround and flattens cleanly in off mode", () => {
    assert.equal(isSpatialMode("wide"), true);
    assert.equal(isSpatialMode("inside"), true);
    assert.equal(isSpatialMode("off"), true);
    assert.equal(isSpatialMode("stereo"), false);

    const insideListener = listenerForZoom(12, 12, "inside");
    assert.equal(insideListener.pos.x, 0);
    assert.equal(insideListener.pos.y, 0);
    assert.equal(insideListener.pos.z, 0);
    const originGuard = mapSpatialVoice({ x: 0, y: 0, z: 0 }, insideListener.pos, "inside");
    assert.ok(originGuard.dist >= 1.4, "minimum distance guard prevents gain spikes inside listener head");
    const behind = mapSpatialVoice({ x: 0, y: 0, z: 2.3 }, insideListener.pos, "inside");
    const ahead = mapSpatialVoice({ x: 0, y: 0, z: -2.3 }, insideListener.pos, "inside");
    assert.ok(behind.brightnessScale < ahead.brightnessScale);

    const offListener = listenerForZoom(3, 12, "off");
    assert.equal(offListener.rolloffFactor, 0);
    const offVoice = mapSpatialVoice({ x: 2.35, y: 1.5, z: -2.1 }, offListener.pos, "off");
    assert.deepEqual(offVoice.pos, { x: 0, y: 0, z: 0.8 });
    assert.equal(offVoice.wetSend, 0);
    assert.equal(offVoice.brightnessScale, 1);
  });

  it("scales polyphony headroom smoothly while preserving solo speaker loudness", () => {
    assert.equal(polyphonyHeadroom(1), 1);
    assert.equal(polyphonyHeadroom(0), 1);
    assert.equal(polyphonyHeadroom(Number.NaN), 1);
    const h3 = polyphonyHeadroom(3);
    const h6 = polyphonyHeadroom(6);
    const h9 = polyphonyHeadroom(9);
    assert.ok(h3 < 1 && h6 < h3 && h9 < h6, "headroom should drop monotonically with voice count");
    assert.ok(h9 >= 0.45 && h9 <= 0.6, `9-voice headroom should give ~5-6 dB margin, got ${h9}`);
  });

  it("computes continuous ITD, ILD, head-shadow, and rear pinna cues for binaural spatializer", () => {
    const off = binauralMixForVoice({ x: 2.35, y: 0, z: 0 }, { x: 0, y: 0, z: 4 }, "off", 10000);
    assert.equal(off.delayL, off.delayR);
    assert.equal(off.gainL, off.gainR);
    assert.equal(off.shadowL, off.shadowR);
    assert.equal(off.wetSend, 0);

    const listenerWide = listenerForZoom(12, 12, "wide").pos;
    const rightWide = binauralMixForVoice({ x: 2.35, y: 0, z: 0 }, listenerWide, "wide", 10000);
    const leftWide = binauralMixForVoice({ x: -2.35, y: 0, z: 0 }, listenerWide, "wide", 10000);
    assert.ok(rightWide.delayL > rightWide.delayR + 0.00025, "right source should reach right ear first (ITD)");
    assert.ok(rightWide.gainR > rightWide.gainL, "right source should be louder in right ear (ILD)");
    assert.ok(rightWide.shadowL < rightWide.shadowR, "right source should apply head shadow to left ear");
    assert.ok(Math.abs(leftWide.delayR - rightWide.delayL) < 1e-6, "left/right ITD should be symmetric");
    assert.ok(Math.abs(leftWide.gainL - rightWide.gainR) < 1e-6, "left/right ILD should be symmetric");

    const listenerIn = listenerForZoom(12, 12, "inside").pos;
    const aheadIn = binauralMixForVoice({ x: 0, y: 0, z: -2.3 }, listenerIn, "inside", 10000);
    const behindIn = binauralMixForVoice({ x: 0, y: 0, z: 2.3 }, listenerIn, "inside", 10000);
    assert.ok(behindIn.shadowL < aheadIn.shadowL, "rear source in 3D Inside should darken pinna filter");
    const rightIn = binauralMixForVoice({ x: 2.35, y: 0, z: 0 }, listenerIn, "inside", 10000);
    assert.ok(rightIn.delayL - rightIn.delayR > rightWide.delayL - rightWide.delayR, "3D Inside should widen ITD");
  });

  it("evaluates exact 3-band parametric EQ frequency responses and clamps/bypasses cleanly", () => {
    assert.equal(eqIsFlat(DEFAULT_EQ), true);
    const clamped = clampEq({ lowGain: 25, lowFreq: 10, midGain: -20, midFreq: 9999, midQ: 99, highGain: 15, highFreq: 500 });
    assert.equal(clamped.lowGain, 12);
    assert.equal(clamped.lowFreq, 40);
    assert.equal(clamped.midGain, -12);
    assert.equal(clamped.midFreq, 4000);
    assert.equal(clamped.midQ, 4);
    assert.equal(clamped.highGain, 12);
    assert.equal(clamped.highFreq, 2000);

    const sculpted = clampEq({
      enabled: true,
      lowGain: 6,
      lowFreq: 100,
      midGain: -4,
      midFreq: 1000,
      midQ: 1.2,
      highGain: 5,
      highFreq: 6000,
    });
    assert.equal(eqIsFlat(sculpted), false);
    assert.equal(eqEquals(sculpted, { ...sculpted }), true);

    const sub = eqResponseDbAt(30, sculpted);
    const mid = eqResponseDbAt(1000, sculpted);
    const air = eqResponseDbAt(15000, sculpted);
    assert.ok(sub.lowDb > 5.0 && sub.lowDb <= 6.2, `expected ~+6 dB low shelf at 30 Hz, got ${sub.lowDb}`);
    assert.ok(Math.abs(mid.midDb - -4) < 0.08, `expected -4 dB peaking at 1000 Hz, got ${mid.midDb}`);
    assert.ok(air.highDb > 4.2 && air.highDb <= 5.2, `expected ~+5 dB high shelf at 15 kHz, got ${air.highDb}`);

    const bypassed = eqResponseDbAt(1000, { ...sculpted, enabled: false });
    assert.equal(bypassed.totalDb, 0);
  });
});

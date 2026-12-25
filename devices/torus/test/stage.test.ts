import assert from "node:assert/strict";
import { describe, it, vi } from "vitest";
import {
  cameraFarClip,
  cameraFarDistance,
  cameraFitDistance,
  dockSide,
  enterLandscapeStage,
  heldAngle,
  homePoseForViewport,
  isMobileLandscapePlay,
  isPhoneLayout,
  NEAR_CAMERA_DIST,
  orientationMode,
  shouldLockOrientation,
} from "../src/instrument/stage.ts";

const now = async () => {};

describe("phone layout", () => {
  it("treats a coarse pointer as a phone", () => {
    assert.equal(isPhoneLayout({ coarse: true, maxTouchPoints: 0, width: 1280, height: 800 }), true);
  });

  it("treats a small touch screen as a phone even with a fine pointer", () => {
    assert.equal(isPhoneLayout({ coarse: false, maxTouchPoints: 2, width: 844, height: 390 }), true);
    assert.equal(isPhoneLayout({ coarse: false, maxTouchPoints: 0, width: 844, height: 390 }), false);
    assert.equal(isPhoneLayout({ coarse: false, maxTouchPoints: 2, width: 1280, height: 800 }), false);
  });

  it("locks orientation only in portrait", () => {
    assert.equal(shouldLockOrientation(390, 844), true);
    assert.equal(shouldLockOrientation(844, 390), false);
  });

  it("names the orientation the user is holding", () => {
    assert.equal(orientationMode(390, 844), "portrait");
    assert.equal(orientationMode(844, 390), "landscape");
  });

  it("follows the window when the reported angle is the other way", () => {
    assert.equal(heldAngle(0, 844, 390), 90);
    assert.equal(heldAngle(90, 390, 844), 0);
    assert.equal(heldAngle(270, 844, 390), 270);
    assert.equal(heldAngle(0, 390, 844), 0);
    assert.equal(heldAngle(undefined, 844, 390), 90);
  });

  it("parks the controls where the screen has room", () => {
    assert.equal(dockSide(390, 844, 47, 34), "split");
    assert.equal(dockSide(844, 390, 0, 21), "top");
    assert.equal(dockSide(844, 390, 0, 0), "bottom");
    assert.equal(dockSide(1280, 800, 0, 0), "bottom");
    assert.equal(dockSide(390, 700, 20, 0), "bottom");
  });

  it("starts vertical in portrait and angled in landscape", () => {
    const portrait = homePoseForViewport(390, 844);
    assert.ok(Math.abs(portrait.pitch - Math.PI / 2) < 1e-6);
    assert.ok(Math.abs(portrait.yaw) < 0.5);
    const landscape = homePoseForViewport(1280, 800);
    assert.equal(landscape.yaw, 0.62);
    assert.equal(landscape.pitch, 0.92);
  });

  it("fits the full vertical torus inside a narrow portrait screen and avoids far clipping", () => {
    const aspect = 390 / 844;
    const pose = homePoseForViewport(390, 844);
    const fit = cameraFitDistance(aspect, 30, pose);
    const far = cameraFarDistance(aspect, 30);
    const clip = cameraFarClip(aspect, 30);
    assert.ok(fit > 24 && fit < 36, `unexpected portrait fit distance ${fit}`);
    assert.ok(NEAR_CAMERA_DIST < 3, "must allow zooming closely into the glass");
    assert.ok(far > fit * 2.5, `far ${far} should allow shrinking well past fit ${fit}`);
    assert.ok(clip > far * 1.2, `far clip ${clip} must clear max zoom-out ${far}`);

    const deskFit = cameraFitDistance(1280 / 800, 30, homePoseForViewport(1280, 800));
    assert.ok(deskFit > 12 && deskFit < 18, `unexpected desktop fit distance ${deskFit}`);

    const phoneLandStandard = cameraFitDistance(844 / 390, 30, homePoseForViewport(844, 390), false);
    const phoneLandFullBleed = cameraFitDistance(844 / 390, 30, homePoseForViewport(844, 390), true);
    assert.ok(
      phoneLandFullBleed < phoneLandStandard - 1.5,
      `full-bleed landscape fit (${phoneLandFullBleed}) should frame larger than docked (${phoneLandStandard})`,
    );
  });

  it("hides buttons only on mobile phones tilted to landscape, restoring them in portrait and keeping desktop/tablets visible", () => {
    assert.equal(isMobileLandscapePlay({ coarse: true, maxTouchPoints: 5, width: 844, height: 390 }), true);
    assert.equal(isMobileLandscapePlay({ coarse: true, maxTouchPoints: 5, width: 932, height: 430 }), true);
    assert.equal(isMobileLandscapePlay({ coarse: false, maxTouchPoints: 2, width: 844, height: 390 }), true);
    // Portrait phone restores menus
    assert.equal(isMobileLandscapePlay({ coarse: true, maxTouchPoints: 5, width: 390, height: 844 }), false);
    // Tablets, touch laptops, and desktop browsers keep menus visible
    assert.equal(isMobileLandscapePlay({ coarse: true, maxTouchPoints: 5, width: 1180, height: 820 }), false);
    assert.equal(isMobileLandscapePlay({ coarse: false, maxTouchPoints: 10, width: 1536, height: 864 }), false);
    assert.equal(isMobileLandscapePlay({ coarse: false, maxTouchPoints: 0, width: 1280, height: 800 }), false);
    assert.equal(isMobileLandscapePlay({ coarse: false, maxTouchPoints: 0, width: 844, height: 390 }), false);
  });
});

describe("landscape fullscreen", () => {
  it("recovers from a synchronous refusal and lets WebKit enter before locking", async () => {
    vi.useFakeTimers();
    try {
      let active = false;
      const locks: boolean[] = [];
      const result = enterLandscapeStage({
        active: () => active,
        requestFullscreen() { throw new Error("blocked"); },
        webkitRequestFullscreen() { setTimeout(() => { active = true; }, 250); },
        lockLandscape: async () => { locks.push(active); },
      });
      await vi.advanceTimersByTimeAsync(300);
      assert.deepEqual(locks, []);
      await vi.runAllTimersAsync();
      assert.equal(await result, "on");
      assert.deepEqual(locks, [true]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("enters and then locks", async () => {
    let on = false;
    let locked = 0;
    const result = await enterLandscapeStage(
      {
        active: () => on,
        requestFullscreen: () => {
          on = true;
        },
        lockLandscape: async () => {
          locked += 1;
        },
      },
      now,
    );
    assert.equal(result, "on");
    assert.equal(locked, 1);
  });

  it("uses the webkit call when the standard one rejects", async () => {
    let on = false;
    const result = await enterLandscapeStage(
      {
        active: () => on,
        requestFullscreen: () => Promise.reject(new Error("denied")),
        webkitRequestFullscreen: () => {
          on = true;
        },
      },
      now,
    );
    assert.equal(result, "on");
  });

  it("does not wait forever when fullscreen never answers", async () => {
    let locked = 0;
    const result = await enterLandscapeStage(
      {
        active: () => false,
        requestFullscreen: () => new Promise(() => {}),
        lockLandscape: async () => {
          locked += 1;
        },
      },
      now,
    );
    assert.equal(result, "blocked");
    assert.equal(locked, 1);
  });

  it("locks without requesting again when already fullscreen", async () => {
    let requested = 0;
    let locked = 0;
    const result = await enterLandscapeStage(
      {
        active: () => true,
        requestFullscreen: () => {
          requested += 1;
        },
        lockLandscape: async () => {
          locked += 1;
        },
      },
      now,
    );
    assert.equal(result, "on");
    assert.equal(requested, 0);
    assert.equal(locked, 1);
  });
});

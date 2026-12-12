import { MAJOR_R, MINOR_R, posePoint } from "./motion.ts";

export const NEAR_CAMERA_DIST = 2.4;
export const DEFAULT_FOV = 30;
export const CAMERA_ELEVATION = 0.16;

/** Starting orientation: standing upright and vertical in portrait, angled 3/4 in landscape. */
export function homePoseForViewport(
  width: number,
  height: number,
): { yaw: number; pitch: number; roll: number } {
  if (height >= width) return { yaw: 0.28, pitch: Math.PI / 2, roll: 0 };
  return { yaw: 0.62, pitch: 0.92, roll: 0 };
}

export function torusScreenExtents(pose: {
  yaw: number;
  pitch: number;
  roll?: number;
}): { rx: number; ry: number; rz: number } {
  let rx = 0;
  let ry = 0;
  let rz = 0;
  for (let i = 0; i < 36; i++) {
    const u = (i / 36) * Math.PI * 2;
    const p = posePoint(pose, { x: MAJOR_R * Math.cos(u), y: 0, z: MAJOR_R * Math.sin(u) });
    rx = Math.max(rx, Math.abs(p.x));
    ry = Math.max(ry, Math.abs(p.y));
    rz = Math.max(rz, Math.abs(p.z));
  }
  return { rx: rx + MINOR_R, ry: ry + MINOR_R, rz: rz + MINOR_R };
}

/** Distance at which the torus fits entirely inside the viewport with breathing room for controls. */
export function cameraFitDistance(
  aspect: number,
  fovDeg = DEFAULT_FOV,
  pose: { yaw: number; pitch: number; roll?: number } = aspect < 1
    ? { yaw: 0.28, pitch: Math.PI / 2, roll: 0 }
    : { yaw: 0.62, pitch: 0.92, roll: 0 },
  fullBleed = false,
): number {
  const safeAspect = Math.max(0.25, Number.isFinite(aspect) ? aspect : 1);
  const vFov = (fovDeg * Math.PI) / 180;
  const tanV = Math.max(0.05, Math.tan(vFov / 2));
  const tanH = Math.max(0.04, tanV * safeAspect);
  const ext = torusScreenExtents(pose);
  const portrait = safeAspect < 1;
  const fillX = portrait ? 0.88 : fullBleed ? 0.9 : 0.8;
  const fillY = portrait ? 0.56 : fullBleed ? 0.84 : safeAspect > 1.8 ? 0.62 : 0.72;
  const distX = ext.rx / (fillX * tanH) + ext.rz * 0.55;
  const distY = ext.ry / (fillY * tanV) + ext.rz * 0.55;
  const along = Math.hypot(CAMERA_ELEVATION, 1);
  return Math.max(NEAR_CAMERA_DIST + 2, Math.max(distX, distY) / along);
}

/** Furthest zoom distance: the ring shrinks to a quarter of the viewport width without clipping. */
export function cameraFarDistance(aspect: number, fovDeg = DEFAULT_FOV): number {
  const safeAspect = Math.max(0.25, Number.isFinite(aspect) ? aspect : 1);
  const vFov = (fovDeg * Math.PI) / 180;
  const tanH = Math.max(0.04, Math.tan(vFov / 2) * safeAspect);
  const diameter = 2 * (MAJOR_R + MINOR_R);
  const viewDist = diameter / (2 * 0.25 * tanH);
  const along = Math.hypot(CAMERA_ELEVATION, 1);
  return Math.max(8, viewDist / along);
}

/** Frustum far clip plane safely past the furthest zoom-out position on tall portrait screens. */
export function cameraFarClip(aspect: number, fovDeg = DEFAULT_FOV): number {
  const far = cameraFarDistance(aspect, fovDeg);
  return Math.max(120, Math.ceil(far * Math.hypot(CAMERA_ELEVATION, 1) * 1.35 + 16));
}

/** A phone-sized touch screen, even when the browser reports a fine pointer. */
export function isPhoneLayout(input: {
  coarse: boolean;
  maxTouchPoints: number;
  width: number;
  height: number;
}): boolean {
  if (input.coarse) return true;
  const short = Math.min(input.width, input.height);
  return input.maxTouchPoints > 0 && short <= 540;
}

/** Lock only while portrait, so a phone that is already landscape can stay fullscreen. */
export function shouldLockOrientation(width: number, height: number): boolean {
  return height > width;
}

export function orientationMode(width: number, height: number): "portrait" | "landscape" {
  return height >= width ? "portrait" : "landscape";
}

/**
 * True when a handheld phone is tilted to landscape. Hides buttons and menus so
 * the user can play full-bleed with their current setup while keeping desktops,
 * laptops, and large tablets unaffected.
 */
export function isMobileLandscapePlay(input: {
  coarse: boolean;
  maxTouchPoints: number;
  width: number;
  height: number;
}): boolean {
  if (input.width <= input.height) return false;
  const short = Math.min(input.width, input.height);
  const long = Math.max(input.width, input.height);
  if (input.coarse) return short <= 600;
  return input.maxTouchPoints > 0 && short <= 540 && long <= 960;
}

/**
 * Angle of the screen the person is looking at.
 * Trust the browser when it matches the window. If the phone is sideways
 * but the browser still says portrait (or the reverse), follow the window
 * so the gyro still levels.
 */
export function heldAngle(reported: number | null | undefined, width: number, height: number): number {
  const wide = width > height;
  const angle =
    typeof reported === "number" && Number.isFinite(reported)
      ? ((Math.round(reported) % 360) + 360) % 360
      : wide
        ? 90
        : 0;
  const portraitAngle = angle === 0 || angle === 180;
  if (wide && portraitAngle) return 90;
  if (!wide && !portraitAngle) return 0;
  return angle;
}

export type DockSide = "split" | "top" | "bottom";

/**
 * Where the controls sit.
 * A tall screen has room above and below the glass, so the bars split.
 * A short screen keeps one bar, on the edge the system chrome is not eating.
 */
export function dockSide(width: number, height: number, topInset = 0, bottomInset = 0): DockSide {
  const tall = height > 700 && height > width * 0.72;
  if (tall) return "split";
  if (bottomInset > topInset + 6) return "top";
  if (topInset > bottomInset + 6) return "bottom";
  return height < width ? "bottom" : "top";
}

export function fullscreenActive(doc: {
  fullscreenElement?: Element | null;
  webkitFullscreenElement?: Element | null;
  webkitCurrentFullScreenElement?: Element | null;
}): boolean {
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement || doc.webkitCurrentFullScreenElement);
}

export type StageHost = {
  active: () => boolean;
  requestFullscreen?: () => Promise<void> | void;
  webkitRequestFullscreen?: () => void;
  lockLandscape?: () => Promise<void>;
};

export type StageResult = "on" | "blocked";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Enter fullscreen, then lock landscape only if the host asks.
 * `requestFullscreen` is invoked synchronously so the browser still sees the tap.
 * A request that never settles is treated as blocked so landscape does not stay covered.
 */
export async function enterLandscapeStage(
  host: StageHost,
  sleep: (ms: number) => Promise<void> = delay,
): Promise<StageResult> {
  const lock = async () => {
    try {
      await host.lockLandscape?.();
    } catch {
      /* the browser refused the lock; fullscreen can still stand */
    }
  };
  if (host.active()) {
    await lock();
    return "on";
  }
  if (host.requestFullscreen) {
    let pending: Promise<void> | void;
    try {
      pending = host.requestFullscreen();
    } catch (error) {
      pending = Promise.reject(error);
    }
    const timeout = sleep(800).then(() => Promise.reject(new Error("slow")));
    void timeout.catch(() => undefined);
    try {
      await Promise.race([Promise.resolve(pending), timeout]);
    } catch {
      /* try the older call */
    }
    if (host.active()) {
      await lock();
      return "on";
    }
  }
  if (host.webkitRequestFullscreen) {
    try {
      host.webkitRequestFullscreen();
    } catch {
      /* ignore */
    }
    await sleep(350);
    if (host.active()) {
      await lock();
      return "on";
    }
  }
  await lock();
  return "blocked";
}

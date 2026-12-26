import type { FlowMotionInput } from '@wubl/protocol';

type Tilt = Pick<Extract<FlowMotionInput, { status: 'sample' }>, 'beta' | 'gamma' | 'angle'>;

/** Trust the browser's rotation when it agrees with the visible viewport. */
function heldAngle(): Tilt['angle'] {
  const reported = screen.orientation?.angle;
  const angle = ((Math.round(reported) % 360) + 360) % 360;
  if (window.innerWidth > window.innerHeight) return angle === 270 ? 270 : 90;
  return angle === 180 ? 180 : 0;
}

function gravity(event: DeviceMotionEvent) {
  const g = event.accelerationIncludingGravity;
  if (!g || g.x == null || g.y == null || g.z == null || ![g.x, g.y, g.z].every(Number.isFinite)) return;
  if (!Math.hypot(g.x, g.y, g.z)) return;
  // iOS historically reports the opposite sign for the force of gravity.
  const apple = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const sign = apple ? -1 : 1;
  return {
    beta: Math.atan2(g.y * sign, g.z * sign) * 180 / Math.PI,
    gamma: Math.atan2(-g.x * sign, Math.hypot(g.y, g.z)) * 180 / Math.PI,
  };
}

/** A relative reading wins over absolute orientation and the accelerometer fallback.
 * Only quarter-degree tilt at up to 30 Hz leaves the host. */
export function listenForTilt(signal: AbortSignal, send: (value: Tilt) => void) {
  let relative = -Infinity;
  let orientation = -Infinity;
  let sent = -Infinity;
  function sample(now: number, beta: number, gamma: number) {
    if (now - sent < 1000 / 30) return;
    sent = now;
    send({ beta: Math.round(beta * 4) / 4, gamma: Math.round(gamma * 4) / 4, angle: heldAngle() });
  }
  function orient(event: Event) {
    if (!(event instanceof DeviceOrientationEvent)) return;
    const { beta, gamma } = event;
    if (beta == null || gamma == null || !Number.isFinite(beta) || !Number.isFinite(gamma)) return;
    if (Math.abs(beta) > 180 || Math.abs(gamma) > 90) return;
    const now = performance.now();
    if (event.type === 'deviceorientation') relative = now;
    else if (now - relative < 250) return;
    orientation = now;
    sample(now, beta, gamma);
  }
  if (typeof DeviceOrientationEvent !== 'undefined') {
    window.addEventListener('deviceorientation', orient, { signal });
    window.addEventListener('deviceorientationabsolute', orient, { signal });
  }
  if (typeof DeviceMotionEvent !== 'undefined') {
    window.addEventListener('devicemotion', event => {
      const now = performance.now();
      if (now - orientation < 250) return;
      const reading = gravity(event);
      if (reading) sample(now, reading.beta, reading.gamma);
    }, { signal });
  }
}

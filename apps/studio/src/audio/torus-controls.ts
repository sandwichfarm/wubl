import type { DeviceHandle } from '@wubl/host';
import { FlowFullscreen } from './flow-fullscreen.ts';
import { FlowMotion } from './flow-motion.ts';
import { acceptsTorusControls, type Session } from './sessions.ts';

/** Recovery temporarily replaces a session's handle with a queue. Only the
 * admitted surface can hold a grant, and motion always needs fresh consent. */
export class TorusControls {
  readonly fullscreen = new FlowFullscreen();
  readonly motion: FlowMotion;
  private readonly owners = new WeakMap<Session, DeviceHandle>();

  constructor(audibleFrame: () => number | null) {
    this.motion = new FlowMotion(audibleFrame);
  }

  bind(s: Session) {
    if (acceptsTorusControls(s)) this.owners.set(s, s.handle);
  }

  /** A paused audio reply can starve a live surface without changing its owner. */
  ownsSurface(s: Session) {
    return this.owners.get(s) === s.handle && s.ready && acceptsTorusControls(s);
  }

  private active(s: Session) {
    return s.info.status === 'streaming' && this.ownsSurface(s);
  }

  attach(s: Session) {
    if (this.active(s)) this.fullscreen.attach(s.handle);
  }

  request(s: Session, type: 'motion' | 'fullscreen', enabled: unknown) {
    if (this.active(s) && typeof enabled === 'boolean') this[type].request(s.handle, enabled);
  }

  revoke(s: Session) {
    const handle = this.owners.get(s);
    if (!handle) return;
    this.motion.close(handle);
    this.fullscreen.close(handle);
  }
}

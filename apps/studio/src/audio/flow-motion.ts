import { visibleSurface, type TorusSurface } from './flow-fullscreen.ts';
import type { FlowMotionInput } from '@wubl/protocol';
import { listenForTilt } from './flow-motion-input.ts';
import { offerTilt } from './flow-motion-prompt.ts';

type State = Exclude<FlowMotionInput['status'], 'sample'>;
type Access = {
  handle: TorusSurface;
  controller: AbortController;
  issued: { frame: number; at: number }[];
};

function status(handle: TorusSurface, state: State) {
  handle.send({ type: 'motion', status: state } satisfies FlowMotionInput);
}

/** Studio passes only the verified bundled Torus handle. Grants end with that exact
 * instance or its visible surface. Neither a saved patch nor a guest can grant access. */
export class FlowMotion {
  private access?: Access;

  constructor(private readonly audibleFrame: () => number | null) {}

  close(handle: TorusSurface) {
    if (this.access?.handle !== handle) return;
    const { controller } = this.access;
    this.access = undefined;
    controller.abort();
  }

  private end(handle: TorusSurface, state: State) {
    this.close(handle);
    status(handle, state);
  }

  request(handle: TorusSurface, enabled: boolean) {
    const { frame } = handle;
    if (handle.protocol !== 'flow' || handle.projection !== 'iframe' || !frame) return;
    if (!enabled || !visibleSurface(frame) || this.audibleFrame() === null) return this.end(handle, 'off');
    if (this.access?.handle === handle) return;
    if (!window.DeviceOrientationEvent && !window.DeviceMotionEvent) return status(handle, 'unavailable');
    if (this.access) this.end(this.access.handle, 'off');

    const controller = new AbortController();
    const { signal } = controller;
    const access: Access = { handle, controller, issued: [] };
    this.access = access;
    const stop = () => this.end(handle, 'off');
    const observer = new IntersectionObserver(entries => {
      if (!signal.aborted && !entries.at(-1)?.isIntersecting) stop();
    });
    signal.addEventListener('abort', () => observer.disconnect());
    observer.observe(frame);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop();
    }, { signal });
    window.addEventListener('pagehide', stop, { signal });
    try {
      offerTilt(signal, state => {
        if (signal.aborted) return;
        if (state !== 'on') return this.end(handle, state);
        if (!visibleSurface(frame) || this.audibleFrame() === null) return stop();
        this.listen(access, frame);
      });
    } catch {
      this.end(handle, 'unavailable');
    }
  }

  private listen({ handle, controller, issued }: Access, frame: HTMLIFrameElement) {
    const { signal } = controller;
    let previous = -1;
    const timeout = setTimeout(() => this.end(handle, 'unavailable'), 3000);
    signal.addEventListener('abort', () => clearTimeout(timeout));
    listenForTilt(signal, tilt => {
      const now = this.audibleFrame();
      if (now === null || !visibleSurface(frame)) return this.end(handle, 'off');
      clearTimeout(timeout);
      if (now <= previous) return;
      previous = now;
      issued.push({ frame: now, at: performance.now() });
      if (issued.length > 32) issued.shift();
      handle.send({ type: 'motion', status: 'sample', frame: now, ...tilt } satisfies FlowMotionInput);
    });
    status(handle, 'on');
  }

  /** Accept a particular timestamp only once and only from the session that received it. */
  recordedFrame(handle: TorusSurface, value: unknown): number | undefined {
    if (this.access?.handle !== handle || typeof value !== 'number') return;
    const { issued } = this.access;
    const index = issued.findIndex(item => item.frame === value);
    if (index < 0) return;
    const stamp = issued[index]!;
    issued.splice(0, index + 1);
    return performance.now() - stamp.at <= 1000 ? value : undefined;
  }
}

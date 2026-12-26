import type { DeviceHandle } from '@wubl/host';
import type { FlowFullscreenInput } from '@wubl/protocol';

export type TorusSurface = Pick<DeviceHandle, 'frame' | 'send' | 'protocol' | 'projection'>;
type Frame = HTMLIFrameElement & { webkitRequestFullscreen?(): void };
type Host = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitCurrentFullScreenElement?: Element | null;
  webkitExitFullscreen?(): void;
};

export function visibleSurface(frame: HTMLIFrameElement) {
  if (document.hidden || !frame.isConnected || frame.inert) return false;
  const box = frame.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && box.right > 0 && box.bottom > 0
    && box.left < window.innerWidth && box.top < window.innerHeight;
}

function current(doc: Host) {
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? doc.webkitCurrentFullScreenElement;
}

function supported(frame: Frame, doc: Host) {
  return Boolean(navigator.userActivation && (
    (doc.fullscreenEnabled && typeof frame.requestFullscreen === 'function' && typeof doc.exitFullscreen === 'function')
    || (doc.webkitFullscreenEnabled && frame.webkitRequestFullscreen && doc.webkitExitFullscreen)
  ));
}

async function change(frame: Frame, doc: Host, enabled: boolean) {
  if (!enabled) {
    if (doc.exitFullscreen) await doc.exitFullscreen();
    else doc.webkitExitFullscreen?.();
  } else if (frame.requestFullscreen) await frame.requestFullscreen({ navigationUI: 'hide' });
  else frame.webkitRequestFullscreen?.();
}

/** Fullscreen belongs to the embedding Studio. The opaque child has no fullscreen grant. */
export class FlowFullscreen {
  private readonly attached = new WeakMap<TorusSurface, AbortController>();

  attach(handle: TorusSurface) {
    const { frame } = handle;
    if (handle.protocol !== 'flow' || handle.projection !== 'iframe' || !frame) return;
    if (this.attached.has(handle)) return;
    const controller = new AbortController();
    const { signal } = controller;
    this.attached.set(handle, controller);
    const sync = () => this.update(handle, frame);
    document.addEventListener('fullscreenchange', sync, { signal });
    document.addEventListener('webkitfullscreenchange', sync, { signal });
    sync();
  }

  private update(handle: TorusSurface, frame: Frame) {
    const active = current(document) === frame;
    const available = supported(frame, document);
    handle.send({ type: 'fullscreen', active, available } satisfies FlowFullscreenInput);
  }

  request(handle: TorusSurface, enabled: boolean) {
    const { frame } = handle;
    const controller = this.attached.get(handle);
    if (!controller || !frame || !visibleSurface(frame) || !supported(frame, document)) return;
    if (!navigator.userActivation.isActive || document.activeElement !== frame) return;
    const shown = current(document);
    if (enabled ? !!shown : shown !== frame) return;
    void change(frame, document, enabled).catch(() => {
      // A browser refusal leaves the original surface usable with its current state.
      if (!controller.signal.aborted) this.update(handle, frame);
    });
  }

  close(handle: TorusSurface) {
    const controller = this.attached.get(handle);
    if (!controller) return;
    controller.abort();
    this.attached.delete(handle);
    if (handle.frame && current(document) === handle.frame) {
      void change(handle.frame, document, false).catch(() => {
        // Removing the frame also exits fullscreen if the document has already gone inactive.
      });
    }
  }
}

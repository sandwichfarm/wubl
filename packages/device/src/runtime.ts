import { connectToWubl, type ChannelHandle } from '@wubl/sdk';
import { createDeviceCore, type DeviceDefinition, type DeviceView } from './core.ts';

export interface SurfaceApi {
  /** Current parameter values and note activity, read every frame. */
  view(): DeviceView;
  /** Change a parameter from the surface (the shell schedules it, then the device hears it). */
  setParam(id: string, value: number): void;
  /** Persist non-parameter edits (such as personal presets) with this module. */
  saveState(state: string): void;
  /** Report a live edit separately from persistent patch state. */
  gesture(value: unknown): void;
}

export interface RunOptions {
  prepare?: Promise<unknown>;
  capture?(): unknown;
  /** Draw the device's own surface. Called once with a root element sized to `definition.surface`. */
  surface?(root: HTMLElement, api: SurfaceApi): void;
  /** How long a shell has to open the channel before the module shows its "this is a wubl module" notice (default 4000 ms). */
  shellTimeoutMs?: number;
}

/**
 * Run a device inside its napplet frame. The shell opens the channel; the
 * device answers on it and nowhere else. Only the first channel is accepted.
 * Outside a wubl shell (another NIP-5D shell, or a plain browser tab) the
 * module shows a branded notice linking to wubl instead (`@wubl/sdk`).
 */
export function runDevice(def: DeviceDefinition, opts: RunOptions = {}): void {
  let ch: ChannelHandle | null = null;
  // The bundled NAP-INC shim calls MessagePort.postMessage synchronously.
  // Its structured clone is complete before emit returns.
  const core = createDeviceCore(def, (m) => ch?.emit(m), () => performance.now(), 'cloned-on-send');
  connectToWubl({ module: { name: def.name, role: def.role }, timeoutMs: opts.shellTimeoutMs, onChannel: (h) => {
    if (ch) { h.close(); return; }
    ch = h;
    h.on((e) => {
      const m = e.payload as { type?: string; id?: string } | undefined;
      if (m?.type === 'capture' && opts.capture && m.id) {
        h.emit({ type: 'state', id: m.id, state: opts.capture() });
      } else core.handle(e.payload);
    });
    h.onClosed(() => { ch = null; });
    if (opts.prepare) void opts.prepare.then(core.start, () => h.emit({ type: 'fault', message: 'Device initialization failed' }));
    else core.start();
  } });
  // A module frame is part of the instrument: no browser menu, no image/text dragging (a surface draws its own menus).
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('dragstart', (e) => e.preventDefault());
  if (def.surface && opts.surface) {
    document.documentElement.style.cssText = 'margin:0;background:#050507;overflow:hidden;user-select:none;-webkit-user-select:none';
    document.body.style.cssText = 'margin:0';
    const root = document.createElement('div');
    root.style.cssText = `width:${def.surface.w}px;height:${def.surface.h}px;position:relative;overflow:hidden`;
    document.body.append(root);
    opts.surface(root, {
      view: core.view,
      setParam: core.setParam,
      gesture: (state) => ch?.emit({ type: 'state', id: 'gesture', state }),
      saveState: (state) => ch?.emit({ type: 'state', id: 'surface', state }),
    });
  }
}

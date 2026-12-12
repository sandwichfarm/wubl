import { createDeviceCore, type DeviceDefinition, type DeviceView } from './core.ts';

/** The slice of the NIP-5D-injected NAP-INC binding a device uses (napplet/naps@377bf93). */
interface ChannelHandle {
  readonly id: string;
  readonly peer: string;
  emit(payload: unknown): void;
  on(cb: (e: { channelId: string; sender: string; payload?: unknown }) => void): unknown;
  onClosed(cb: (e: { channelId: string; reason?: string }) => void): unknown;
  close(): void;
}
interface IncBinding { channel: { onOpened(cb: (h: ChannelHandle) => void): unknown } }
declare global { interface Window { napplet?: { inc?: IncBinding } } }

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
}

/**
 * Run a device inside its napplet frame. The shell opens the channel; the
 * device answers on it and nowhere else. Only the first channel is accepted.
 */
export function runDevice(def: DeviceDefinition, opts: RunOptions = {}): void {
  const inc = window.napplet?.inc;
  if (!inc) {
    document.body.textContent = `${def.name}: no inter-napplet channel (NAP-INC) in this runtime. Open this device in wubl.`;
    return;
  }
  let ch: ChannelHandle | null = null;
  const core = createDeviceCore(def, (m) => ch?.emit(m), () => performance.now());
  inc.channel.onOpened((h) => {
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
  });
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

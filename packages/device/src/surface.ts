import type { DeviceDefinition, DeviceView } from './core.ts';

export interface SurfaceApi {
  /** Current parameter values and note activity, read every frame. */
  view(): DeviceView;
  /** Change a parameter from the surface (the shell schedules it, then the device hears it). */
  setParam(id: string, value: number): void;
  /** Submit a group of parameter changes as one edit when the shell supports it. */
  setParams?(changes: { id: string; value: number }[]): void;
  /** Persist non-parameter edits (such as personal presets) with this module. */
  saveState(state: string): void;
  /** Report a live edit separately from persistent patch state. */
  gesture(value: unknown): void;
  /** Ask Studio to offer or stop motion controls. Permission belongs to the host. */
  motion?(enabled: boolean): void;
  /** Request a fullscreen change from the host that owns the frame. */
  fullscreen?(enabled: boolean): void;
}

export interface RunOptions {
  prepare?: Promise<unknown>;
  capture?(): unknown;
  /** Draw the device's own surface. Called once with a root element sized to `definition.surface`. */
  surface?(root: HTMLElement, api: SurfaceApi): void;
  /** Time before showing the "this is a wubl module" notice (default 4000 ms). */
  shellTimeoutMs?: number;
}

export function mountSurface(def: DeviceDefinition, opts: RunOptions, api: SurfaceApi): void {
  // A module frame is part of the instrument. A surface draws its own menus.
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('dragstart', (e) => e.preventDefault());
  if (def.surface && opts.surface) {
    document.documentElement.style.cssText = 'margin:0;background:#050507;overflow:hidden;user-select:none;-webkit-user-select:none';
    document.body.style.cssText = 'margin:0';
    const root = document.createElement('div');
    root.style.cssText = `width:${def.surface.w}px;height:${def.surface.h}px;position:relative;overflow:hidden`;
    document.body.append(root);
    opts.surface(root, api);
  }
}

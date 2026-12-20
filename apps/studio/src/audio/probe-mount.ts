import { newId } from '@wubl/engine';
import type { DeviceHandle, DeviceHost } from '@wubl/host';
import { BUNDLED_DEVICES } from '../generated/devices.ts';
import type { ModuleSource } from './studio.ts';

type ProbeMount = { ok: true; handle: DeviceHandle } | { ok: false; reason: string };

/** Mount a workbench candidate off track, outside the visible and keyboard-accessible UI. */
export async function mountProbe(host: DeviceHost, container: HTMLElement, src: ModuleSource, timeoutMs: number): Promise<ProbeMount> {
  // The workbench supplies candidate bytes. Only the build registry can authorize a local WASM pin.
  let hash = src.hash;
  if ('wasm' in src) {
    const pin = BUNDLED_DEVICES.find(d => d.id === src.address && 'wasm' in d)?.hash;
    if (!pin || hash !== pin) return { ok: false, reason: 'WASM artifact is not pinned in this build' };
    hash = pin;
  }

  const id = newId('probe');
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const mounting = host.mount(id, 'wasm' in src ? src.wasm : src.html, { title: src.title, hash, timeoutMs }).then(handle => {
    // Admission may finish after the workbench has given up.
    if (expired) handle.close();
    return handle;
  });
  const frame = container.querySelector<HTMLElement>(`[data-instance="${id}"]`);
  if (frame) {
    frame.inert = true;
    frame.style.cssText = 'position:absolute;left:-10000px;top:0;width:1px;height:1px;border:0;visibility:hidden;pointer-events:none';
  }
  try {
    const timeout = new Promise<null>(resolve => {
      timer = setTimeout(() => { expired = true; resolve(null); }, timeoutMs);
    });
    const handle = await Promise.race([mounting, timeout]);
    if (handle) return { ok: true, handle };
    frame?.remove();
    return { ok: false, reason: `no handshake in ${timeoutMs / 1000} s` };
  } catch (error) {
    frame?.remove();
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

// The workbench's Driver over a DeviceDefinition in this process, so `testModule(openDefinition(def))` and
// `analyseModule(openDefinition(def))` run on bundled devices directly (no module code string, no browser).
import { createDeviceCore, PROTOCOL_VERSION, type Block, type DeviceDefinition, type DeviceToShell, type Hello } from '../../../packages/device/src/index.ts';
import type { Driver, Opener } from '../src/bench/driver.ts';

/** An Opener for a definition: each call is a fresh device core (48 kHz, 512-frame configure, f32), reporting render ms. */
export function openDefinition(def: DeviceDefinition): Opener {
  return async () => {
    const out: DeviceToShell[] = [];
    const core = createDeviceCore(def, (m) => out.push(m), () => performance.now());
    core.start();
    const hello = out[0] as Hello;
    return {
      hello,
      async reset() { core.handle({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: 48000, blockFrames: 512, channels: 2, encoding: 'f32' }); },
      async render(t0, frames, events, input) {
        const before = out.length;
        core.handle({ type: 'render', t0, frames, events, bpm: 120, playing: true, ...(input ? { input: input.slice() } : {}) });
        const b = out.slice(before).find((m): m is Block => m.type === 'block');
        if (!b) throw new Error(`no block (${out.slice(before).map((m) => JSON.stringify(m).slice(0, 120)).join(' ')})`);
        return { pcm: b.pcm as Float32Array, ms: b.ms ?? null };
      },
      close() {},
    } satisfies Driver;
  };
}

// The workbench's Driver over the device core in this process: how the unit tests run module code without a browser.
import * as sdk from '../../../packages/device/src/index.ts';
import { PROTOCOL_VERSION, type Block, type DeviceDefinition, type DeviceToShell, type Hello, type ReportMessage } from '../../../packages/device/src/index.ts';
import { acceptReport } from '../src/audio/reports.ts';
import type { Driver, Opener } from '../src/bench/driver.ts';

export function codeOpener(code: string): Opener {
  return async () => {
    let def: DeviceDefinition | null = null;
    new Function('wubl', code)({ ...sdk, runDevice: (d: DeviceDefinition) => { def = d; } });
    if (!def) throw new Error('module never called runDevice');
    const out: DeviceToShell[] = [];
    const reports: unknown[] = [];
    // Reports go aside, as the studio's quarantine keeps them out of the replies.
    const core = sdk.createDeviceCore(def, (m) => (m.type === 'report' ? reports.push(m) : out.push(m)), () => performance.now());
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
      reports(): ReportMessage[] { return reports.splice(0).map((m) => acceptReport(hello, m)).filter((r): r is ReportMessage => r !== null); },
      close() {},
    } satisfies Driver;
  };
}

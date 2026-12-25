// Load the real device SDK and the same two TypeScript entry points bundled by Studio.
import { build } from 'esbuild';
import { join } from 'node:path';

const devices = join(import.meta.dirname, '..', '..', 'devices');
const { outputFiles } = await build({
  stdin: {
    resolveDir: join(devices, 'acid'),
    contents: `
      export { definition as acid } from '@wubl/device-acid';
      export { definition as saturate, GROUP_DELAY, LATENCY } from '@wubl/device-fx-saturate';
      export { createDeviceCore, decodeDeviceSignal, encodeShellSignal } from '@wubl/device';
      export { harnessOver, runChecks } from '@wubl/device/conformance';
    `,
  },
  alias: {
    '@wubl/device-acid': join(devices, 'acid', 'src', 'device.ts'),
    '@wubl/device-fx-saturate': join(devices, 'fx-saturate', 'src', 'device.ts'),
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
});

export const { acid, saturate, GROUP_DELAY, LATENCY, createDeviceCore, decodeDeviceSignal, encodeShellSignal, harnessOver, runChecks } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

// Load the real device SDK and the same two TypeScript entry points bundled by Studio.
import assert from 'node:assert/strict';
import { Guest } from './guest.mjs';
import { build } from 'esbuild';
import { join } from 'node:path';

const devices = join(import.meta.dirname, '..', '..', '..', 'devices');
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

const { acid, saturate, GROUP_DELAY, LATENCY, createDeviceCore, decodeDeviceSignal, encodeShellSignal, harnessOver, runChecks } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

export { acid, saturate, GROUP_DELAY, LATENCY, createDeviceCore };

export function checkIntroduction(guest, definition) {
  const reference = createDeviceCore(definition, () => assert.fail('Unexpected signal'));
  guest.checkIntroduction(decodeDeviceSignal(guest.hello), reference.hello);
}

export function surface(guest, event) {
  const update = guest.signal(encodeShellSignal({ type: 'surface', event }));
  if (update) return decodeDeviceSignal(update);
}

export function checkConformance(module, definition) {
  const instances = [];
  const result = runChecks(definition, () => {
    const guest = new Guest(module);
    instances.push(guest);
    const replies = [guest.hello];
    return harnessOver(replies, (message) => {
      if (message.type === 'render') {
        const { t0, frames } = message;
        replies.push({ type: 'block', t0, frames, pcm: guest.render(message) });
      } else {
        const reply = guest.signal(message);
        if (reply) replies.push(reply);
      }
    });
  });
  for (const guest of instances) guest.close();
  return result;
}

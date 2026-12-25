import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FUZZSAW } from '../e2e/fixtures/modules.mjs';

// Build with the selected checkout's actual SDK. Both participants in a
// comparison must receive the same bytes, including the original guest API.
export async function moduleBuilder(reference) {
  const load = path => import(pathToFileURL(join(reference, 'apps/studio/src', path)).href);
  const { DEVICE_RUNTIME } = await load('generated/device-runtime.ts');
  const { wrapModule } = await load('module-source.ts');
  return (name, code) => wrapModule(name, code, DEVICE_RUNTIME);
}

export async function sourceInstrument(reference) {
  const build = await moduleBuilder(reference);
  return build('FUZZSAW', FUZZSAW);
}

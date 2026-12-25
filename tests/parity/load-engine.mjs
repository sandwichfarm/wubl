import { build } from 'esbuild';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolve each checkout's real public entry point and workspace dependencies.
// The two engines run independently even if the package names are identical.
export async function loadEngine(root, { observe = false, pcm = false } = {}) {
  const observer = fileURLToPath(new URL('./wasm-calls.mjs', import.meta.url));
  const source = ["export * from './packages/engine/src/index.ts';"];
  if (pcm) source.push(
    "export { encodePcm, decodePcm } from './packages/protocol/src/index.ts';",
    "export { checkedBlock } from './packages/host/src/pcm.ts';",
  );
  if (observe) source.push(`export { wasmCalls } from ${JSON.stringify(observer)};`);
  const bundle = await build({
    stdin: { contents: source.join('\n'), resolveDir: resolve(root) },
    inject: observe ? [observer] : [],
    write: false, bundle: true, platform: 'node', format: 'esm',
  });
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
}

import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { compile } from '@tailwindcss/node';
import { Scanner } from '@tailwindcss/oxide';

// Keep the upstream theme and utility classes, scanning only the instrument.
export default {
  name: 'torus',
  setup(build) {
    build.onLoad({ filter: /styles\.css$/ }, async ({ path }) => {
      const base = dirname(path);
      const compiler = await compile(await readFile(path, 'utf8'), { base, onDependency() {} });
      const scanner = new Scanner({ sources: [{ base, pattern: '*.tsx', negated: false }] });
      return { loader: 'css', contents: compiler.build(scanner.scan()) };
    });

    // The compat package embeds the entire WASM module. As in the solo napplet,
    // remove wasm-bindgen's unused network fallback and fail closed on upgrades.
    build.onLoad({ filter: /rapier3d-compat\/dist\/rapier\.mjs$/ }, async ({ path }) => {
      const source = await readFile(path, 'utf8');
      const url = 'void 0===A&&(A=new URL("rapier_wasm3d_bg.wasm","<deleted>"));';
      const load = '("string"==typeof A||"function"==typeof Request&&A instanceof Request||"function"==typeof URL&&A instanceof URL)&&(A=fetch(A));';
      if (!source.includes(url) || !source.includes(load) || !source.includes('module_or_path:oC.toByteArray("AGFzbQ')) {
        throw new Error('Review the embedded Rapier loader before changing versions.');
      }
      return { contents: source.replace(url, 'void 0;').replace(load, '') };
    });
  },
};

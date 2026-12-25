import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build, type BuildOptions, type Plugin } from 'esbuild';

export interface ModuleMeta { readonly id: string; readonly title: string; readonly role: 'instrument' | 'effect'; readonly interactive: boolean }
export interface BuiltModule extends ModuleMeta { readonly html: string; readonly hash: string }

/** Read a module's `package.json` `wubl` block. */
export function readMeta(dir: string, id: string = dir.split('/').filter(Boolean).pop()!): ModuleMeta {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { wubl?: { title?: string; role?: string; interactive?: boolean } };
  return { id, title: pkg.wubl?.title ?? id, role: pkg.wubl?.role === 'effect' ? 'effect' : 'instrument', interactive: pkg.wubl?.interactive === true };
}

/** Shared with the source-map verifier for published and diagnostic artifacts. */
export async function bundleOptions(dir: string, minify = true): Promise<BuildOptions & { write: false }> {
  const plugin = join(dir, 'build.mjs');
  return {
    plugins: existsSync(plugin) ? [(await import(plugin)).default] : [],
    outdir: join(dir, 'dist'),
    loader: { '.woff2': 'dataurl', '.woff': 'dataurl' },
    entryPoints: [join(dir, 'src/main.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    minify,
    // Preserve names and syntax for diagnostics, while keeping production React
    // and excluding comments containing markup from the self-contained document.
    ...(!minify && { minifyWhitespace: true, define: { 'process.env.NODE_ENV': '"production"' } }),
    legalComments: 'none',
  };
}

/** A historical CLI build selects the historical SDK at compile time. */
const nappletEntry: Plugin = {
  name: 'napplet-device',
  setup(builder) {
    builder.onResolve({ filter: /^@wubl(?:\.one)?\/device\/flow$/ }, ({ path, resolveDir, kind }) =>
      builder.resolve(path.slice(0, -'/flow'.length), { resolveDir, kind }));
  },
};

/**
 * Bundle `<dir>/src/main.ts` into one self-contained HTML file.
 * Fonts and CSS are inlined so modules can run offline.
 * An optional `<dir>/build.mjs` default-exports an esbuild plugin.
 */
export async function buildModule(dir: string, opts: { minify?: boolean; id?: string; historical?: boolean } = {}): Promise<BuiltModule> {
  const meta = readMeta(dir, opts.id);
  const options = await bundleOptions(dir, opts.minify);
  if (opts.historical) options.plugins!.push(nappletEntry);
  const result = await build(options);
  const css = result.outputFiles.find((file) => file.path.endsWith('.css'))?.text;
  const styles = css ? `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>` : '';
  const js = result.outputFiles.find((file) => file.path.endsWith('.js'))!.text.replace(/<\/script/gi, '<\\/script');
  const html = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${meta.title}</title>${styles}</head><body><script>${js}</script></body></html>\n`;
  return { ...meta, html, hash: createHash('sha256').update(html).digest('hex') };
}

/** Write the artifact as `dist/device.html`. (`wubl deploy` stages it as the `/index.html` NIP-5D publishes.) */
export function writeModule(dir: string, built: BuiltModule): string {
  mkdirSync(join(dir, 'dist'), { recursive: true });
  const file = join(dir, 'dist/device.html');
  writeFileSync(file, built.html);
  return file;
}

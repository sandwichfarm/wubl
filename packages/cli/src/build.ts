import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

export interface ModuleMeta { readonly id: string; readonly title: string; readonly role: 'instrument' | 'effect'; readonly interactive: boolean }
export interface BuiltModule extends ModuleMeta { readonly html: string; readonly hash: string }

/** Read a module's `package.json` `wubl` block. */
export function readMeta(dir: string, id: string = dir.split('/').filter(Boolean).pop()!): ModuleMeta {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { wubl?: { title?: string; role?: string; interactive?: boolean } };
  return { id, title: pkg.wubl?.title ?? id, role: pkg.wubl?.role === 'effect' ? 'effect' : 'instrument', interactive: pkg.wubl?.interactive === true };
}

/**
 * Bundle `<dir>/src/main.ts` into one self-contained HTML file: a wubl module
 * is a single-file NIP-5D napplet (no network, so fonts and CSS are inlined).
 * An optional `<dir>/build.mjs` default-exports an esbuild plugin.
 */
export async function buildModule(dir: string, opts: { minify?: boolean; id?: string } = {}): Promise<BuiltModule> {
  const meta = readMeta(dir, opts.id);
  const plugin = join(dir, 'build.mjs');
  const result = await build({
    plugins: existsSync(plugin) ? [(await import(plugin)).default] : [],
    outdir: join(dir, 'dist'),
    loader: { '.woff2': 'dataurl', '.woff': 'dataurl' },
    entryPoints: [join(dir, 'src/main.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    minify: opts.minify ?? true,
    legalComments: 'none',
  });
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

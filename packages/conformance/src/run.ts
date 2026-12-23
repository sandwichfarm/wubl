import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, type Browser, type Page } from 'playwright';
import type { Hello } from '@wubl/protocol';
import type { run, PageCheck, PageOptions, PageResult } from './page.ts';

export interface UpstreamCheck { readonly id: string; readonly title: string; readonly status: 'pass' | 'fail' | 'skip' | 'warn'; readonly severity: string; readonly detail?: string }
export interface UpstreamResult {
  readonly ok: boolean;
  readonly summary: { readonly total: number; readonly passed: number; readonly failed: number; readonly skipped: number; readonly warnings?: number };
  readonly checks: readonly UpstreamCheck[];
}

export interface ConformanceReport {
  readonly ok: boolean;
  readonly artifact: { readonly path: string; readonly bytes: number; readonly sha256: string };
  readonly module: Hello | null;
  /** napplet-conformance (NIP-5D boot, sandbox, forbidden globals); `null` when skipped. */
  readonly upstream: UpstreamResult | { readonly skipped: string } | { readonly error: string };
  /** wubl's device protocol over NAP-FLOW. */
  readonly wubl: { readonly ok: boolean; readonly checks: readonly PageCheck[]; readonly msPerBlock: number };
  readonly ms: number;
}

export interface RunOptions extends PageOptions {
  /** Run upstream napplet-conformance too (default true). */
  readonly upstream?: boolean;
  /** Reuse a browser (tests). */
  readonly browser?: Browser;
}

// Resolved when first used, so importing this module works where `import.meta.url` is not a file.
const here = (): string => dirname(fileURLToPath(import.meta.url));
const resolveDep = (id: string): string => createRequire(import.meta.url).resolve(id);

/** Each realm gets its own script, from workspace TypeScript or the npm package's compiled JS. */
function bundle(entry: 'page' | 'guest'): () => Promise<string> {
  let source: Promise<string> | undefined;
  return () => {
    const ts = join(here(), `${entry}.ts`);
    const path = existsSync(ts) ? ts : join(here(), `${entry}.js`);
    return source ??= build({
      entryPoints: [path], bundle: true, write: false, format: 'iife', target: 'es2022', legalComments: 'none',
    }).then((r) => r.outputFiles[0]!.text);
  };
}

const pageSource = bundle('page');
export const guestSource: () => Promise<string> = bundle('guest');

/** Path to upstream's `napplet-conformance` CLI (@napplet/conformance-cli). */
export function upstreamCli(): string {
  return join(dirname(resolveDep('@napplet/conformance-cli/package.json')), 'dist/cli.js');
}

/** Run upstream napplet-conformance on one HTML artifact (staged as index.html). */
export async function runUpstream(html: string, extraArgs: readonly string[] = []): Promise<UpstreamResult> {
  const dir = mkdtempSync(join(tmpdir(), 'wubl-conformance-'));
  try {
    writeFileSync(join(dir, 'index.html'), html);
    const out = join(dir, 'report.json');
    const code = await new Promise<number>((resolve, reject) => {
      const p = spawn(process.execPath, [upstreamCli(), dir, '--reporter', 'json', '--out', out, ...extraArgs], { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      p.stderr.on('data', (d) => { err += d; });
      p.on('error', reject);
      p.on('close', (c) => (c === 0 || c === 1 ? resolve(c) : reject(new Error(err.trim() || `napplet-conformance exited ${c}`))));
    });
    const report = JSON.parse(readFileSync(out, 'utf8')) as UpstreamResult;
    return { ...report, ok: code === 0 && report.ok };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Run wubl's protocol checks on one HTML artifact in headless Chromium. */
export async function runWubl(html: string, opts: RunOptions = {}): Promise<PageResult> {
  const browser = opts.browser ?? await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  let page: Page | undefined;
  try {
    page = await browser.newPage();
    await page.setContent('<!doctype html><html><body></body></html>');
    const [content, guest] = await Promise.all([pageSource(), guestSource()]);
    await page.addScriptTag({ content });
    const pageOpts: PageOptions = { budgetMs: opts.budgetMs, helloTimeoutMs: opts.helloTimeoutMs, pool: opts.pool };
    return await page.evaluate(([h, o, source]) => {
      const { __wublConformance } = globalThis as typeof globalThis & { __wublConformance: { run: typeof run } };
      return __wublConformance.run(h, o, source);
    }, [html, pageOpts, guest] as const);
  } finally {
    if (opts.browser) await page?.close();
    else await browser.close();
  }
}

/** Both passes on a built module. */
export async function runConformance(path: string, opts: RunOptions = {}): Promise<ConformanceReport> {
  const t0 = performance.now();
  const html = readFileSync(path, 'utf8');
  const [upstream, wubl] = await Promise.all([
    opts.upstream === false
      ? Promise.resolve({ skipped: 'disabled (--no-upstream)' } as const)
      : runUpstream(html).catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) })),
    runWubl(html, opts),
  ]);
  const wublOk = wubl.checks.every((c) => c.ok || c.severity === 'warning');
  const upOk = 'ok' in upstream ? upstream.ok : 'skipped' in upstream;
  return {
    ok: wublOk && upOk,
    artifact: { path, bytes: Buffer.byteLength(html), sha256: createHash('sha256').update(html).digest('hex') },
    module: wubl.hello,
    upstream,
    wubl: { ok: wublOk, checks: wubl.checks, msPerBlock: wubl.msPerBlock },
    ms: performance.now() - t0,
  };
}

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, type Browser } from 'playwright';
import type { Hello } from '@wubl/protocol';
import type { PageCheck, PageOptions, PageResult } from './page.ts';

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
  /** wubl's device protocol over NAP-INC. */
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

/** The in-page harness: `page.ts` from source (workspace, JSR), `page.js` from the compiled npm package. */
const pageEntry = (): string => (existsSync(join(here(), 'page.ts')) ? join(here(), 'page.ts') : join(here(), 'page.js'));

let pageBundle: Promise<string> | null = null;
function bundle(): Promise<string> {
  pageBundle ??= build({
    entryPoints: [pageEntry()], bundle: true, write: false, format: 'iife', target: 'es2022', legalComments: 'none',
  }).then((r) => r.outputFiles[0]!.text);
  return pageBundle;
}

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
  try {
    const page = await browser.newPage();
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: await bundle() });
    const pageOpts: PageOptions = { budgetMs: opts.budgetMs, helloTimeoutMs: opts.helloTimeoutMs, pool: opts.pool };
    const result = await page.evaluate(([h, o]) => (globalThis as unknown as { __wublConformance: { run(h: string, o: unknown): Promise<unknown> } }).__wublConformance.run(h, o), [html, pageOpts] as const) as PageResult;
    await page.close();
    return result;
  } finally {
    if (!opts.browser) await browser.close();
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

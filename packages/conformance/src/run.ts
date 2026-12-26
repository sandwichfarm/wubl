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
import type { runFlow, FlowFixture } from './flow-page.ts';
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
  /** The binding is selected by the caller before any guest executes. */
  readonly protocol: 'napplet' | 'flow';
  readonly wubl: { readonly ok: boolean; readonly checks: readonly PageCheck[]; readonly msPerBlock: number };
  readonly ms: number;
}

export interface RunOptions extends PageOptions {
  /** Historical modules use the original NAP-FLOW or inbound adapter. */
  readonly protocol?: 'napplet' | 'flow';
  /** Direct execution for immutable assets in the application's reviewed registry only. */
  readonly applicationPin?: string;
  /** Confirm a pinned HTML artifact was built with the current device SDK.
   * Other pinned documents retain their original compatibility binding. */
  readonly currentSdk?: boolean;
  /** Select the isolated Wasm execution mode even for an application pin. */
  readonly execution?: FlowFixture['execution'];
  /** Run upstream napplet-conformance too (historical modules only). */
  readonly upstream?: boolean;
  /** Reuse a browser (tests). */
  readonly browser?: Browser;
}

// Resolved when first used, so importing this module works where `import.meta.url` is not a file.
const here = (): string => dirname(fileURLToPath(import.meta.url));
const resolveDep = (id: string): string => createRequire(import.meta.url).resolve(id);

/** Each realm gets its own script, from workspace TypeScript or the npm package's compiled JS. */
function bundle(entry: 'page' | 'guest' | 'flow-page'): () => Promise<string> {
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
const flowPageSource = bundle('flow-page');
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

async function checkFlow(page: Page, source: string | Uint8Array, opts: RunOptions) {
  const digest = createHash('sha256').update(source).digest('hex');
  if (opts.applicationPin !== undefined && opts.applicationPin !== digest) throw new Error('Application pin mismatch');
  const fixture: FlowFixture = {
    digest, applicationPin: opts.applicationPin, currentSdk: opts.currentSdk,
    execution: opts.execution, timeoutMs: opts.helloTimeoutMs ?? 8000, budgetMs: opts.budgetMs,
    source: typeof source === 'string' ? { html: source } : { wasm: Buffer.from(source).toString('base64') },
  };
  const host = 'https://wubl.invalid/';
  const body = `<!doctype html><meta http-equiv="Content-Security-Policy" content="frame-src 'none'; connect-src 'none'"><body hidden></body>`;
  await page.route(/^https?:\/\//, route => route.request().url() === host
    ? route.fulfill({ contentType: 'text/html', body }) : route.abort());
  await page.goto(host);
  await page.addScriptTag({ content: await flowPageSource() });
  return page.evaluate(request => {
    const { __wublFlowConformance } = globalThis as typeof globalThis & { __wublFlowConformance: typeof runFlow };
    return __wublFlowConformance(request);
  }, fixture);
}

function selectedProtocol({ protocol = 'napplet', applicationPin }: RunOptions) {
  if (protocol !== 'napplet' && protocol !== 'flow') throw new Error('Unsupported module binding');
  if (protocol !== 'flow' && applicationPin !== undefined) throw new Error('Application pins require FLOW');
  return protocol;
}

/** Run wubl's protocol checks over the selected binding in headless Chromium. */
export async function runWubl(html: string | Uint8Array, opts: RunOptions = {}): Promise<PageResult> {
  const protocol = selectedProtocol(opts);
  const browser = opts.browser ?? await chromium.launch({ headless: true, args: ['--mute-audio'] });
  let page: Page | undefined;
  try {
    page = await browser.newPage();
    if (protocol === 'flow') return await checkFlow(page, html, opts);
    if (typeof html !== 'string') throw new Error('WebAssembly requires FLOW');
    await page.route(/^https?:\/\//, route => route.abort());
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

/** Inspect the exact file bytes with the checks for their selected binding. */
export async function runConformance(path: string, opts: RunOptions = {}): Promise<ConformanceReport> {
  const t0 = performance.now();
  const bytes = readFileSync(path);
  const wasm = path.toLowerCase().endsWith('.wasm');
  const protocol = selectedProtocol(opts);
  if (wasm && protocol !== 'flow') throw new Error('WebAssembly requires FLOW');
  const html = wasm ? '' : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const [upstream, wubl] = await Promise.all([
    protocol === 'flow' || opts.upstream === false
      ? Promise.resolve({ skipped: protocol === 'flow' ? 'historical modules only' : 'disabled (--no-upstream)' } as const)
      : runUpstream(html).catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) })),
    runWubl(wasm ? bytes : html, opts),
  ]);
  const wublOk = wubl.checks.every((c) => c.ok || c.severity === 'warning');
  const upOk = 'ok' in upstream ? upstream.ok : 'skipped' in upstream;
  return {
    ok: wublOk && upOk,
    protocol,
    artifact: { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') },
    module: wubl.hello,
    upstream,
    wubl: { ok: wublOk, checks: wubl.checks, msPerBlock: wubl.msPerBlock },
    ms: performance.now() - t0,
  };
}

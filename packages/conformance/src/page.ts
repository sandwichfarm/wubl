/**
 * Runs in the conformance page (headless Chromium). Mounts the built module
 * in same-origin frames, plays the wubl shell's half of NAP-FLOW with a
 * synchronous in-page transport, and runs @wubl/device's check suite over it:
 * the same checks `checkDevice` runs on a definition, here against the
 * artifact that would actually ship. (Sandboxing, CSP and the NIP-5D boot
 * are upstream napplet-conformance's job and run separately.)
 */
import { harnessOver, runChecks, type Harness } from '@wubl/device/conformance';
import { checkHello, type Hello } from '@wubl/protocol';
import type { OpenGuest } from './guest.ts';
import { openFlow, type Session } from './session.ts';

export interface PageOptions { readonly budgetMs?: number; readonly helloTimeoutMs?: number; readonly pool?: number }
export interface PageCheck { readonly name: string; readonly ok: boolean; readonly detail?: string; readonly severity: 'error' | 'warning' }
export interface PageResult { readonly hello: Hello | null; readonly checks: PageCheck[]; readonly msPerBlock: number }

function inject(html: string, script: string): string {
  const m = /<head[^>]*>/i.exec(html);
  return m ? html.slice(0, m.index + m[0].length) + script + html.slice(m.index + m[0].length) : script + html;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function mount(html: string): Promise<HTMLIFrameElement> {
  const f = document.createElement('iframe');
  f.style.cssText = 'width:400px;height:300px;border:0;position:absolute;left:-10000px';
  const loaded = new Promise<HTMLIFrameElement>((r) => { f.onload = () => r(f); });
  f.srcdoc = html;
  document.body.append(f);
  return loaded;
}

async function session(html: string, helloTimeoutMs: number): Promise<Session> {
  const frame = await mount(html);
  const win = frame.contentWindow as (Window & { __wublOpen?: OpenGuest }) | null;
  if (!win?.__wublOpen) throw new Error('the module frame did not boot');
  const connection = openFlow(win.__wublOpen, win.structuredClone.bind(win));
  const until = performance.now() + helloTimeoutMs;
  while (connection.out.length === 0 && performance.now() < until) await sleep(5);
  return connection;
}

export async function run(html: string, opts: PageOptions, guestScript: string): Promise<PageResult> {
  const helloTimeoutMs = opts.helloTimeoutMs ?? 5000;
  const checks: PageCheck[] = [];
  const add = (name: string, ok: boolean, detail?: string, severity: 'error' | 'warning' = 'error') => checks.push({ name, ok, severity, ...(detail ? { detail } : {}) });

  const boot = inject(html, `<script>${guestScript}</script>`);
  const first = await session(boot, helloTimeoutMs);
  const hello = first.out[0] ? checkHello(first.out[0]) : 'no hello';
  add(`says hello within ${helloTimeoutMs / 1000} s of the flow opening`, first.out.length > 0, first.out.length ? undefined : 'no message on the flow');
  if (typeof hello === 'string') {
    add('hello is a valid wubl hello', false, hello);
    return { hello: null, checks, msPerBlock: NaN };
  }

  // A pool of fresh instances, booted up front, so the suite can run synchronously.
  const pool: Session[] = [];
  const size = opts.pool ?? 24;
  for (let i = 0; i < size; i += 6) {
    pool.push(...await Promise.all(Array.from({ length: Math.min(6, size - i) }, () => session(boot, helloTimeoutMs))));
  }
  const make = (): Harness => {
    const s = pool.shift();
    if (!s) throw new Error('harness pool exhausted');
    if (!s.out.length) throw new Error('an instance never said hello');
    return harnessOver(s.out, s.deliver);
  };
  const result = runChecks(hello, make, opts.budgetMs !== undefined ? { budgetMs: opts.budgetMs } : {});
  for (const c of result.checks) add(c.name, c.ok, c.detail);
  for (const f of document.querySelectorAll('iframe')) f.remove();

  // Outside wubl, a module says what it is instead of showing a blank frame (@wubl/sdk).
  const lone = await mount(html);
  await sleep(150);
  const shown = !!lone.contentDocument?.getElementById('wubl-module-notice');
  add('outside wubl it shows the wubl module notice', shown, shown ? undefined : 'nothing tells a visitor this is a wubl module (build with @wubl/device or @wubl/sdk)', 'warning');
  lone.remove();

  return { hello, checks, msPerBlock: result.msPerBlock };
}

(globalThis as { __wublConformance?: unknown }).__wublConformance = { run };

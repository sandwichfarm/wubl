/**
 * Runs in the conformance page (headless Chromium). Mounts the built module
 * in same-origin frames, plays the wubl shell's half of NAP-INC with a
 * synchronous in-page channel, and runs @wubl/device's check suite over it:
 * the same checks `checkDevice` runs on a definition, here against the
 * artifact that would actually ship. (Sandboxing, CSP and the NIP-5D boot
 * are upstream napplet-conformance's job and run separately.)
 */
import { harnessOver, runChecks, type Harness } from '@wubl/device/conformance';
import { checkHello, type DeviceToShell, type Hello } from '@wubl/protocol';

export interface PageOptions { readonly budgetMs?: number; readonly helloTimeoutMs?: number; readonly pool?: number }
export interface PageCheck { readonly name: string; readonly ok: boolean; readonly detail?: string; readonly severity: 'error' | 'warning' }
export interface PageResult { readonly hello: Hello | null; readonly checks: PageCheck[]; readonly msPerBlock: number }

/** The fake runtime: a NAP-INC binding whose channel the page opens by hand. */
const FAKE_INC = `<script>(()=>{const subs=[];const none={close(){}};window.napplet={inc:{emit(){},on(){return none},channel:{onOpened(cb){subs.push(cb);return{close(){const i=subs.indexOf(cb);if(i>=0)subs.splice(i,1)}}},open(){return Promise.reject(new Error('wubl-conformance opens channels'))},list(){return Promise.resolve([])},broadcast(){}}}};window.__wublOpen=(h)=>{for(const cb of subs.slice())cb(h)};})()</script>`;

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

interface Session { readonly out: DeviceToShell[]; readonly deliver: (msg: unknown) => void; readonly frame: HTMLIFrameElement }

let channels = 0;
async function session(html: string, helloTimeoutMs: number): Promise<Session> {
  const frame = await mount(inject(html, FAKE_INC));
  const win = frame.contentWindow as (Window & { __wublOpen?: (h: unknown) => void; structuredClone: typeof structuredClone }) | null;
  if (!win?.__wublOpen) throw new Error('the module frame did not boot');
  const out: DeviceToShell[] = [];
  let recv: ((e: unknown) => void) | null = null;
  const id = `wubl-conformance-${++channels}`;
  const handle = {
    id, peer: 'wubl-conformance',
    emit: (payload: unknown) => { out.push(structuredClone(payload) as DeviceToShell); },
    on: (cb: (e: unknown) => void) => { recv = cb; return { close() { recv = null; } }; },
    onClosed: () => ({ close() {} }),
    close() {},
  };
  win.__wublOpen(handle);
  const until = performance.now() + helloTimeoutMs;
  while (out.length === 0 && performance.now() < until) await sleep(5);
  // Payloads cross into the module's realm exactly as postMessage would deliver them.
  const deliver = (msg: unknown) => recv?.({ channelId: id, sender: 'wubl-conformance', payload: win.structuredClone(msg) });
  return { out, deliver, frame };
}

export async function run(html: string, opts: PageOptions = {}): Promise<PageResult> {
  const helloTimeoutMs = opts.helloTimeoutMs ?? 5000;
  const checks: PageCheck[] = [];
  const add = (name: string, ok: boolean, detail?: string, severity: 'error' | 'warning' = 'error') => checks.push({ name, ok, severity, ...(detail ? { detail } : {}) });

  const first = await session(html, helloTimeoutMs);
  const hello = first.out[0] ? checkHello(first.out[0]) : 'no hello';
  add(`says hello within ${helloTimeoutMs / 1000} s of the channel opening`, first.out.length > 0, first.out.length ? undefined : 'no message on the channel');
  if (typeof hello === 'string') {
    add('hello is a valid wubl hello', false, hello);
    return { hello: null, checks, msPerBlock: NaN };
  }

  // A pool of fresh instances, booted up front, so the suite can run synchronously.
  const pool: Session[] = [];
  const size = opts.pool ?? 24;
  for (let i = 0; i < size; i += 6) {
    pool.push(...await Promise.all(Array.from({ length: Math.min(6, size - i) }, () => session(html, helloTimeoutMs))));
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

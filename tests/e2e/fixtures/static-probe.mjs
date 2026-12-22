import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright';

const engines = { chromium, firefox, webkit };

export function launchBrowser(engine) {
  assert.ok(Object.hasOwn(engines, engine), 'Unknown browser ' + engine);
  return engines[engine].launch({
    headless: true,
    ...(engine === 'chromium' ? {
      channel: 'chromium',
      // Suppress Chrome's own attempts to look up form fields outside the page.
      args: ['--mute-audio', '--use-mock-keychain', '--autofill-server-url=about:blank'],
    } : {}),
    ...(engine === 'firefox' ? { firefoxUserPrefs: { 'media.volume_scale': '0.0' } } : {}),
  });
}

// Only the first mount is instrumented. Hold the engine requests until the
// last binding calls fetch. A serial initializer would need the first reply.
// Always release the real requests so other parity checks can still run.
export function holdBindings(paths) {
  if (self !== top || !paths.length) return;
  const pending = new Set(paths);
  const original = window.fetch;
  let release, timer;
  const gate = new Promise(resolve => { release = resolve; });
  function resume() {
    window.__lateBindings = [...pending];
    window.fetch = original;
    clearTimeout(timer);
    release();
  }
  window.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (pending.delete(url.pathname)) {
      timer ??= setTimeout(resume, 5000);
      if (!pending.size) resume();
      await gate;
    }
    return original(input, options);
  };
}

// Playwright serializes this whole function into a fresh browser realm.
export function observeStudio(modules) {
  if (self !== top) return;
  const proof = { calls: {}, plans: 0, muted: false, mixer: null, ready: null, clock: 0, peak: 0, errors: 0, rendered: [] };
  window.__staticProof = proof;

  // Keep the real rendering graph running but silence its very last connection.
  // Firefox and WebKit have no portable equivalent to Chromium's --mute-audio.
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (node, ...ports) {
    if (node !== this.context.destination) return connect.call(this, node, ...ports);
    const mute = this.context.createGain();
    mute.gain.value = 0;
    connect.call(mute, node);
    connect.call(this, mute, ...ports);
    proof.muted = true;
    return node;
  };
  // Benchmarks that omit the argument get only the silent output connection.
  if (!modules) return;

  // Listen alongside the real backend. No synthetic command, clock or acknowledgment.
  window.AudioWorkletNode = class extends AudioWorkletNode {
    constructor(context, name, options) {
      super(context, name, options);
      if (name !== 'wubl-mixer') return;
      const { module, bytes } = options.processorOptions ?? {};
      if (module || bytes) {
        const wasm = module ?? new WebAssembly.Module(bytes);
        proof.transfer = module ? 'module' : 'bytes';
        proof.mixer = WebAssembly.Module.exports(wasm).map(s => s.name);
      }
      this.addEventListener('processorerror', () => proof.errors++);
      this.port.addEventListener('message', ({ data }) => {
        if (data.t === 'ready') proof.ready = data;
        if (data.t === 'clock') proof.clock = data.frame;
        if (data.t === 'meters') proof.peak = Math.max(proof.peak, ...data.master);
      });
    }
  };

  // If the module worker fails to start the studio can render on the main
  // thread. Require a real reply for both the connected and disconnected WAV.
  window.Worker = class extends Worker {
    constructor(url, options) {
      super(url, options);
      if (!/\/render\.worker-[^/]+\.js$/.test(String(url))) return;
      this.addEventListener('message', ({ data }) => {
        if (data.kind === 'encode' && data.blob.type === 'audio/wav') proof.rendered.push(data.blob.size);
      });
    }
  };

  // On one mount only, record real planner blocks and each other module's first successful call.
  // Match the exact export list of the file in dist. wasm-bindgen's own startup,
  // allocation and teardown routines cannot satisfy the execution check.
  if (!modules.length) return;
  const prototype = WebAssembly.Instance.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'exports');
  const seen = new WeakMap();
  Object.defineProperty(prototype, 'exports', {
    ...descriptor,
    get() {
      if (seen.has(this)) return seen.get(this);
      const original = descriptor.get.call(this);
      const signature = Object.keys(original).join('\0');
      const source = modules.find(m => m.exports.join('\0') === signature);
      if (!source) return original;
      const monitored = { ...original };
      seen.set(this, monitored);
      if (source.exports.includes('planner_next')) {
        monitored.planner_next = (...args) => {
          const result = original.planner_next(...args);
          proof.calls[source.url] = 'planner_next';
          proof.plans++;
          return result;
        };
        return monitored;
      }
      for (const [name, fn] of Object.entries(original)) {
        if (name.startsWith('__') || name.endsWith('_new') || typeof fn !== 'function') continue;
        monitored[name] = (...args) => {
          const result = fn(...args);
          proof.calls[source.url] = name;
          Object.assign(monitored, original);
          return result;
        };
      }
      return monitored;
    },
  });
}

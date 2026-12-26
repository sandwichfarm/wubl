import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { applyWebOverlay } from './overlay.mjs';

export const workspace = resolve(import.meta.dirname, '../../../..');

export async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'wubl-web-sink-'));
  t.after(() => rm(dir, { recursive: true }));
  return dir;
}

async function copyFixture(root, dir, legacy) {
  const list = ['apps/studio/src/audio/backend.ts', 'packages/worklet/src/mixer.ts'];
  if (legacy) list.push('packages/worklet/src/pcm-rings.ts');
  else list.push('packages/worklet/src/memory.ts', 'rust/worklet/src', 'rust/mixer/src');
  for (const file of list) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await cp(join(root, file), join(dir, file), { recursive: true });
  }
  await writeFile(join(dir, '.flow-stage.json'), JSON.stringify({ arm: legacy ? 'A' : 'I' }));
}

// Compile the actual worklet sources without using any checkout's build
// directory, dependency cache, emitted bindings or generated registry.
async function compile(dir, pristine) {
  const inputs = ['--edition=2024', '--target=wasm32-unknown-unknown', '-Copt-level=3', '-Cpanic=abort'];
  const options = { cwd: dir, stdio: 'pipe' };
  if (pristine) {
    execFileSync('rustc', [...inputs, '--crate-type=rlib', '--crate-name=wubl_mixer',
      'rust/mixer/src/lib.rs', '-o', 'libwubl_mixer.rlib'], options);
  }
  execFileSync('rustc', [...inputs, '--crate-type=cdylib', '--crate-name=wubl_worklet',
    '--extern', 'wubl_mixer=libwubl_mixer.rlib', 'rust/worklet/src/lib.rs', '-o', 'mixer.wasm'], options);
  return new WebAssembly.Module(await readFile(join(dir, 'mixer.wasm')));
}

async function bundle(root, dir, legacy, pristine) {
  const compiled = await build({
    entryPoints: [join(dir, 'packages/worklet/src/mixer.ts')],
    bundle: true, minify: true, logLevel: 'silent', platform: 'browser', write: false,
    alias: { '@wubl/engine/mix': join(root, 'packages/engine/src/mix.ts') },
  });
  const wasm = legacy ? null : await compile(dir, pristine);
  return processor(compiled.outputFiles[0].text, wasm);
}

function port() {
  const sent = [];
  return {
    sent,
    postMessage(data, transfer = []) { sent.push(structuredClone(data, { transfer })); },
    receive(data) { this.onmessage({ data }); },
  };
}

function processor(script, module) {
  const control = port(), worker = port();
  let instance;
  const env = {
    currentFrame: 0, sampleRate: 48000, Float32Array, WebAssembly,
    AudioWorkletProcessor: class { port = control; },
    registerProcessor(_name, Mixer) { instance = new Mixer({ processorOptions: { module } }); },
  };
  runInNewContext(script, env);
  control.receive({ t: 'mixerPort', port: worker });
  return {
    control, worker,
    postMessage(data, transfer) { control.receive(structuredClone(data, { transfer })); },
    render(size = 128) {
      const pair = [new Float32Array(size), new Float32Array(size)];
      instance.process([], [pair]);
      env.currentFrame += size;
      return pair;
    },
  };
}

export function pageWith(port) {
  const ctx = { sampleRate: 48000, currentTime: 0, state: 'running' };
  const host = { __wublWebSink: { port, ctx } };
  return {
    ctx,
    async evaluate(fn, arg) {
      globalThis.window = host;
      try { return structuredClone(await fn(arg)); }
      finally { delete globalThis.window; }
    },
  };
}

export async function stagePair(t, source, legacy) {
  const root = resolve(source);
  const dir = await scratch(t);
  await copyFixture(root, dir, legacy);
  const original = await bundle(root, dir, legacy, true);
  const changed = await applyWebOverlay(dir);
  const observed = await bundle(root, dir, legacy, false);
  const page = pageWith(observed);
  const send = (data, worker = false) => {
    const key = worker ? 'worker' : 'control';
    original[key].receive(structuredClone(data));
    observed[key].receive(structuredClone(data));
  };
  return { dir, changed, page, send, original, observed };
}

// Run with the unmodified reference checkout's session driver. Muting occurs
// after the Web mixer or through the packaged simulated Rust output clock.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { artifacts, verifyArtifacts } from '../sweep/artifacts.mjs';

export const starterWave = '40174f524ad4e5844997fba872e9a626e65d0e1fd44f5221258533a91b1bb2ce';

const guest = `<!DOCTYPE html><body><script>
  napplet.inc.channel.onOpened(channel => {
    let opaque = false;
    try { void parent.document; } catch (error) { opaque = error.name === 'SecurityError'; }
    const isolated = opaque && !globalThis.wublAudio && !globalThis.__trialExchange;
    channel.on(({payload}) => channel.emit({isolated, payload}));
  });
</script>`;

async function exchange(html) {
  const host = globalThis.__wubl.studio.host;
  const { runtime } = host.bridge;
  const mount = () => host.mount('router-parity', html, { title: 'Router parity' });
  const a = await mount();
  const b = await mount();
  const key = handle => host.handles.get(handle).windowId;
  const endpoint = handle => runtime.getIncEndpointId(key(handle));
  const deadline = (name, action) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(name + ' timed out')), 5000);
    action(value => { clearTimeout(timer); resolve(value); });
  });
  const echo = (handle, payload) => deadline('echo', done => {
    handle.onMessage(done);
    handle.send(payload);
  });
  try {
    const endpoints = [endpoint(a), endpoint(b)];
    const storage = new Uint32Array([1, 0x80000000, 0x7fc05432, 0x7f800000, 0xbf000000, 3]);
    const view = new Float32Array(storage.buffer, 4, 4);
    const sent = echo(a, { input: view, sidechain: [view.subarray(2)] });
    storage.fill(0);
    const reply = await sent;
    const { input, sidechain } = reply.payload;
    const pcm = new Float32Array(2 * 150000).fill(.25);
    const sample = await echo(b, { type: 'sample.load', id: 'large', frames: pcm.length / 2, pcm });
    const close = deadline('peer retirement', done => a.onClosed(done));
    host.bridge.revokeNapplet(key(a));
    const reason = await close;
    const retired = endpoint(a) === undefined;
    a.close();
    let closed = false;
    try { a.send('late'); } catch (error) { closed = /closed/.test(error.message); }
    const retained = await echo(b, { encoding: 'i16b64', input: 'AAE=' });
    return {
      isolated: reply.isolated && sample.isolated && a.frame.sandbox.value === 'allow-scripts',
      distinct: endpoints.every(Boolean) && endpoints[0] !== endpoints[1],
      bits: [...new Uint32Array(input.buffer)], offset: input.byteOffset,
      subview: input.buffer === sidechain[0].buffer && sidechain[0].byteOffset === 12,
      large: sample.payload.pcm instanceof Float32Array && sample.payload.pcm.length === pcm.length &&
        sample.payload.pcm.every(x => x === .25),
      retired, reason, closed, retained: retained.payload.input,
    };
  } finally { a.close(); b.close(); }
}

export async function checkPorts(page, arm) {
  const installed = await page.evaluate(() => globalThis.__routerPlacement ?? 'web');
  assert.equal(installed, arm);
  const proof = await page.evaluate(exchange, guest);
  assert.deepEqual(proof, {
    isolated: true, distinct: true, bits: [1, 0x80000000, 0x7fc05432, 0x7f800000, 0xbf000000, 3],
    offset: 4, subview: true, large: true, retired: true, reason: 'peer destroyed', closed: true, retained: 'AAE=',
  });
  return proof;
}

async function measure() {
  const { ARM: arm, TARGET: target, DIST: dist, WUBL_BENCH_DIR: bundle, TRIAL: trial, OUT: out } = process.env;
  const file = resolve(process.argv[2], 'apps/desktop/test/session.mjs');
  const { launchBenchmark, ready, starter, exportScene } = await import(pathToFileURL(file));
  const row = { arm, target, trial: Number(trial), ...artifacts(dist, bundle) };
  const started = performance.now();
  let session;
  try {
    session = await launchBenchmark(target);
    const { page, version, errors, info } = session;
    Object.assign(row, { version, driver: info.driver });
    await ready(page, 16);
    row.coldMs = performance.now() - started;
    row.ports = await checkPorts(page, arm);
    await starter(page);
    row.wav = await exportScene(page);
    assert.equal(row.wav.sha, starterWave);
    assert.equal(row.wav.bytes, 6_329_848);
    assert.deepEqual(errors, []);
    verifyArtifacts(row, dist, bundle);
  } catch (error) {
    Object.assign(row, { failed: true, error: String(error.stack ?? error) });
    process.exitCode = 1;
  } finally {
    appendFileSync(out, JSON.stringify(row) + '\n');
    await session?.close();
  }
}

if (import.meta.main) await measure();

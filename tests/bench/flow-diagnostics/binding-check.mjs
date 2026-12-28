// Untimed admission preflight. One paused stereo frame per binding and an
// additional full event-free block on the scalar path. No playback or timings.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { fixture } from './studio.mjs';
import { fixturePolicy, isolatedHost, probePage } from './isolated-host.mjs';

export async function handshake(fixture) {
  const host = new window.TestHost.DeviceHost(document.body);
  const bytes = fixture.projection === 'wasm' ? Uint8Array.fromBase64(fixture.source) : fixture.source;
  let handle, timer;
  try {
    handle = await host.mount('probe', bytes, fixture.options);
    if (handle.hash !== fixture.options.hash || handle.projection !== fixture.projection) throw Error('Wrong mount');
    return await new Promise((resolve, reject) => {
      let transport;
      const playing = !!fixture.playing, frames = playing ? 512 : 1;
      const input = new Float32Array(frames*2);
      for (let i=0; i<input.length; i+=2) input.set([0.75,-0.5],i);
      timer = setTimeout(() => reject(Error('No reply')), 8000);
      handle.onClosed(reject);
      handle.onMessage(value => {
        if (value.type === 'hello') {
          transport = value.transport ?? 'inc';
          handle.send({ type:'configure', protocol:'0.6.0', channels:2, encoding:'f32', blockFrames:512, sampleRate:48000 });
        } else if (value.type === 'ready') {
          handle.send({ type:'render', t0:0, frames, input, events:[], bpm:120, playing }, true);
        } else if (value.type === 'block') {
          resolve({ transport, pcm:Array.from(value.pcm), moved:input.byteLength === 0 });
        } else reject(Error('Unexpected message ' + value.type));
      });
    });
  } finally {
    clearTimeout(timer);
    handle?.close();
    host.dispose?.();
  }
}

async function pageCheck(browser, spec, root) {
  const { arm, series } = spec;
  const guest = await fixture(spec, root);
  const policy = await fixturePolicy(root, spec, guest.artifact.sha256);
  const bundle = await isolatedHost(root, policy);
  const page = await browser.newPage({ serviceWorkers:'block' });
  try {
    await probePage(page, 'http://127.0.0.1/probe.html');
    await page.addScriptTag({ content:bundle });
    const result = await page.evaluate(handshake, { ...guest, playing:spec.playing });
    const input = Array(spec.playing ? 512 : 1).fill([0.75,-0.5]).flat();
    assert.equal(result.transport, 'AB'.includes(arm) ? 'inc' : 'flow');
    const clip = n => Math.fround(n*2/(1+Math.abs(n*2)));
    assert.deepEqual(result.pcm, series === 'dsp' ? input.map(clip) : input);
    if ('IW'.includes(arm)) assert.equal(result.moved, series !== 'packed');
  } finally {
    await page.close();
  }
}

async function checkBinding(browser, spec, root) {
  try {
    await pageCheck(browser, spec, root);
    if (spec.arm === 'I' && (spec.series === 'transport' || spec.series === 'dsp'))
      await pageCheck(browser, { ...spec, playing:true }, root);
  } catch (cause) {
    throw Error('Binding check failed for ' + spec.series + ' ' + spec.arm, { cause });
  }
}

export async function check(roots, runtime = chromium) {
  assert.equal(roots.length, 5, 'Supply source roots for A, B, C, D and I');
  const browser = await runtime.launch({ channel:'chromium', headless:true, args:['--mute-audio'], chromiumSandbox:true });
  try {
    const builds = Object.fromEntries(roots.map((root,n) => ['ABCDI'[n],resolve(root)]));
    for (const [series,arms] of Object.entries({
      transport:'ABCDI', packed:'I', dsp:'ADI', restricted:'DEIW', pinned:'EW',
    })) {
      for (const arm of arms) {
        const root = builds[arm] ?? builds[arm === 'E' ? 'D' : 'I'];
        await checkBinding(browser, { arm, series }, root);
      }
    }
  } finally {
    await browser.close();
  }
}

if (import.meta.main) await check(process.argv.slice(2));

// Untimed sanity check. No Studio project, audio context, playback, buffer loop, or benchmark observation.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { fixture } from './studio.mjs';

async function hostBundle(root) {
  const built = await build({
    stdin:{ contents:"export { DeviceHost } from './packages/host/src/index.ts'", resolveDir:root },
    format:'iife', globalName:'TestHost', bundle:true, write:false, platform:'browser',
    absWorkingDir:root, define:{ 'import.meta.env.DEV':'false' }, logLevel:'silent',
  });
  return built.outputFiles[0].text;
}

async function handshake(fixture) {
  const host = new window.TestHost.DeviceHost(document.body);
  const bytes = fixture.projection === 'wasm' ? Uint8Array.fromBase64(fixture.source) : fixture.source;
  let handle;
  try {
    handle = await host.mount('probe', bytes, fixture.options);
    if (handle.hash !== fixture.options.hash || handle.projection !== fixture.projection) throw Error('Wrong mount');
    return await new Promise((resolve, reject) => {
      let transport;
      handle.onClosed(reject);
      handle.onMessage(value => {
        if (value.type === 'hello') {
          transport = value.transport ?? 'inc';
          handle.send({ type:'configure', protocol:'0.6.0', channels:2, encoding:'f32', blockFrames:512, sampleRate:48000 });
        } else if (value.type === 'ready') {
          handle.send({ type:'render', t0:0, frames:1, input:new Float32Array([0.75,-0.5]), events:[], bpm:120, playing:false }, true);
        } else if (value.type === 'block') resolve({ transport, pcm:Array.from(value.pcm) });
        else reject(Error('Unexpected message ' + value.type));
      });
      setTimeout(() => reject(Error('No reply')), 8000);
    });
  } finally {
    handle?.close();
    host.dispose?.();
  }
}

async function pageCheck(browser, arm, testHost, guest) {
  const page = await browser.newPage({ serviceWorkers:'block' });
  try {
    const policy = '<meta http-equiv="Content-Security-Policy" content="frame-src \'none\'">';
    await page.route('**/*', route => route.fulfill({ contentType:'text/html', body:'<!doctype html>' + policy + '<body>' }));
    await page.goto('http://127.0.0.1/');
    await page.addScriptTag({ content:testHost });
    assert.deepEqual(await page.evaluate(handshake, guest), {
      transport:arm === 'A' ? 'inc' : 'flow', pcm:[0.75,-0.5],
    });
  } finally {
    await page.close();
  }
}

async function check(a, c, d) {
  assert.ok(a && c && d, 'Supply source roots for the three builds A, C and D');
  const browser = await chromium.launch({ channel:'chromium', headless:true, args:['--mute-audio'] });
  try {
    for (const [arm, path] of Object.entries({ A:a, C:c, D:d })) {
      const root = resolve(path);
      const bundle = await hostBundle(root);
      await pageCheck(browser, arm, bundle, await fixture({ arm, series:'transport' }, root));
      if (arm !== 'D') continue;
      for (const type of ['D','E']) await pageCheck(browser, type, bundle, await fixture({ arm:type, series:'restricted' }));
    }
  } finally {
    await browser.close();
  }
}

await check(...process.argv.slice(2));

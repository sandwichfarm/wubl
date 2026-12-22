// Isolate the two ends of a PCM hop. The playback sweep measures the real
// NIP-5D route. This benchmark uses a single, local MessageChannel.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from './lib.mjs';

const [before, after = '.'] = process.argv.slice(2);
assert.ok(before, 'Supply a baseline worktree');
// Compare two builds with the same block validator and different base64 codecs.
const codecOnly = process.env.PCM_CODEC === '1';
// Before the host validator shipped, the baseline cloned each f32 reply and
// validated it with every(). Compare current revisions on their actual path.
const legacy = !existsSync(resolve(before, 'packages/host/src/pcm.ts'));
const trials = Number(process.env.TRIALS ?? 6);
assert.ok(Number.isInteger(trials) && trials > 0);

async function bundle(root, name) {
  const useValidator = !legacy || (name === 'current' && !codecOnly);
  const result = await build({
    stdin: {
      resolveDir:resolve(root), contents:[
        "export { createDeviceCore } from './packages/device/src/core.ts';",
        "export { decodePcm } from './packages/protocol/src/index.ts';",
        useValidator ? "export { checkedBlock } from './packages/host/src/pcm.ts';" : '',
      ].join('\n'),
    },
    format:'iife', globalName:name, platform:'browser', bundle:true, write:false,
  });
  return result.outputFiles[0].text;
}

async function render({ arm, encoding, blocks }) {
  const api = arm === 'baseline' ? window.previous : window.current;
  const frames = 512, size = 2 * frames, { port1, port2 } = new MessageChannel();
  let rendered = 0, received = 0, copies = 0, source;
  const definition = {
    name:'PCM', role:'instrument', params:[], pages:[],
    create: () => ({ render(out) {
      source = out;
      const peak = (++rendered % 127 + 1) / 128;
      out[0] = peak;
      out[size - 1] = -peak;
    } }),
  };
  const core = api.createDeviceCore(definition, message => {
    if (message.type !== 'block') return;
    if (message.pcm instanceof Float32Array && message.pcm !== source) copies++;
    port1.postMessage(message);
  }, () => 0, 'cloned-on-send');
  core.handle({ type:'configure', sampleRate:48000, blockFrames:frames, encoding });
  const request = { type:'render', t0:0, frames, events:[], bpm:120, playing:true };
  function pump() {
    // Limit the queue so that this measures delivery as well as dispatch.
    while (rendered < blocks && rendered - received < 32) {
      const before = rendered;
      request.t0 = rendered * frames;
      core.handle(request);
      if (rendered !== before + 1) throw Error('A render request did not produce one block');
    }
  }
  function consume(message) {
    const encoded = encoding === 'f32' ? message.pcm instanceof Float32Array : typeof message.pcm === 'string';
    if (!encoded) throw Error('Negotiated encoding changed');
    const pcm = api.decodePcm(message.pcm, frames);
    const valid = arm !== 'scratch' && api.checkedBlock ? api.checkedBlock(pcm, frames) : pcm?.every(Number.isFinite);
    if (!valid || message.t0 !== received * frames || message.frames !== frames) throw Error('Invalid PCM or sequence');
    const peak = (++received % 127 + 1) / 128;
    const tolerance = encoding === 'f32' ? 0 : 1 / 32767;
    if (Math.abs(pcm[0] - peak) > tolerance || Math.abs(pcm[size-1] + peak) > tolerance || pcm[1] !== 0) {
      throw Error('An earlier block was overwritten');
    }
  }
  let timer;
  const start = performance.now();
  try {
    await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(Error('Timed out waiting for PCM')), 15000);
      port2.onmessageerror = () => reject(Error('Message deserialization failed'));
      port2.onmessage = event => {
        try {
          consume(event.data);
          if (received === blocks) resolve();
          else pump();
        } catch (error) { reject(error); }
      };
      pump();
    });
    return { wallMs:performance.now() - start, received, rendered, copies, copyBytes:copies * size * 4 };
  } finally { clearTimeout(timer); port1.close(); port2.close(); }
}

async function measure(page, session, options) {
  const clock = async () => (await session.send('Performance.getMetrics')).metrics.find(m => m.name === 'ThreadTime')?.value;
  const t = await clock();
  const result = await page.evaluate(render, options);
  const threadMs = ((await clock()) - t) * 1000;
  assert.ok(Number.isFinite(threadMs) && threadMs > 0);
  assert.equal(result.rendered, options.blocks);
  assert.equal(result.received, options.blocks);
  assert.equal(result.copies, legacy && options.encoding === 'f32' && options.arm === 'baseline' ? options.blocks : 0);
  return { ...options, ...result, threadMs };
}

const channel = process.env.CHANNEL;
const browser = await chromium.launch({channel, headless:true, args:['--mute-audio']});
try {
  const page = await browser.newPage();
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  await page.addScriptTag({content:await bundle(before, 'previous')});
  await page.addScriptTag({content:await bundle(after, 'current')});
  const codec = codecOnly ? await page.evaluate(() => ({
    typedEncode: typeof Uint8Array.prototype.toBase64 === 'function',
    typedDecode: typeof Uint8Array.fromBase64 === 'function',
  })) : {};
  for (const [encoding, blocks] of [['f32', 12000], ['i16b64', 1500]]) {
    if (codecOnly && encoding !== 'i16b64') continue;
    const arms = legacy && encoding === 'f32' ? ['baseline','scratch','feature'] : ['baseline','feature'];
    for (const arm of arms) await page.evaluate(render, { arm, encoding, blocks:800 });
    for (let trial = 1; trial <= trials; trial++) {
      const first = (trial - 1) % arms.length;
      for (const arm of [...arms.slice(first), ...arms.slice(0, first)]) {
        const row = await measure(page, session, { arm, encoding, blocks });
        console.log(JSON.stringify({channel:channel ?? 'headless-shell', version:browser.version(), trial, ...codec, ...row}));
      }
    }
  }
} finally { await browser.close(); }

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { acidPcmSha256, config, guests } from './fixture.mjs';

// Resolve the built-in bytes through Studio itself. No registry encoding assumption is needed.
export async function inspect(page) {
  const sources = await page.evaluate(async projections => {
    const s = window.__wubl;
    return Promise.all(projections.map(async projection => {
      const pin = s.builtinPin('acid', projection);
      if (pin?.projection !== projection || pin.protocol !== 'flow') throw Error('Missing Acid pin');
      const src = await s.moduleBytes('acid', pin);
      if (src?.protocol !== pin.protocol || src.projection !== projection || src.hash !== pin.hash) {
        throw Error('Acid source disagrees with its pin');
      }
      const bytes = projection === 'wasm' ? src.wasm : new TextEncoder().encode(src.html);
      return { pin, bytes: Array.from(bytes) };
    }));
  }, guests.map(guest => guest.projection));
  return Object.fromEntries(sources.map(({ pin, bytes }, index) => {
    const data = Buffer.from(bytes);
    const sha256 = createHash('sha256').update(data).digest('hex');
    assert.equal(sha256, pin.hash, 'Acid source failed hash verification');
    assert.equal(data.subarray(0, 4).equals(Buffer.from([0, 97, 115, 109])), pin.projection === 'wasm');
    assert(data.length > 4);
    return [guests[index].kind, { pin, sha256, bytes: data.length, gzip: gzipSync(data, { level: 9 }).length }];
  }));
}

// Executed in the page. Timing excludes lookup, hashing, event construction and the driver teardown.
// The side-by-side pass shares the two render calls and never contributes any timings.
export async function workbench({ pins, events, compare, config: { block, warm, blocks } }) {
  const s = window.__wubl;
  const sources = await Promise.all(pins.map(pin => s.moduleBytes('acid', pin)));
  sources.forEach((source, i) => {
    if (source?.protocol !== 'flow' || source.hash !== pins[i].hash || source.projection !== pins[i].projection) {
      throw Error('Workbench source changed');
    }
  });
  let different = 0, peak = 0, maxError = 0, sumSquared = 0;
  function compareStereo(web, wasm) {
    if (!(web instanceof Float32Array && wasm instanceof Float32Array) || web.length !== block * 2 || wasm.length !== web.length) {
      throw Error('Invalid stereo Float32 block');
    }
    for (let i = 0; i < web.length; i++) {
      const error = Math.abs(web[i] - wasm[i]);
      if (!Number.isFinite(error)) throw Error('Non-finite PCM');
      peak = Math.max(peak, Math.abs(web[i]));
      maxError = Math.max(maxError, error);
      sumSquared += error * error;
      if (!Object.is(web[i], wasm[i])) different++;
    }
  }

  const start = compare ? 0 : performance.now();
  const drivers = await Promise.all(sources.map(src => s.studio.benchDriver(src)));
  const reset = () => Promise.all(drivers.map(d => d.reset()));
  const render = (b, messages) => Promise.all(drivers.map(d => d.render(b * block, block, messages)));
  try {
    await reset();
    const readyMs = compare ? 0 : performance.now() - start;
    if (drivers.some(d => !d.hello.encodings.includes('f32'))) throw Error('Missing Float32 support');
    for (let b = 0; b < warm; b++) await render(b, b ? [] : [{ t: 0, kind: 'on', note: 36, vel: 1 }]);
    await reset();

    if (compare) {
      const samples = blocks * block * 2;
      const reference = new Float32Array(samples);
      for (let b = 0; b < blocks; b++) {
        const [web, wasm] = await render(b, events[b]);
        compareStereo(web.pcm, wasm.pcm);
        reference.set(web.pcm, b * block * 2);
      }
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', reference));
      const pcmSha256 = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
      return { samples, peak, maxError, different, rmsError: Math.sqrt(sumSquared / samples), pcmSha256 };
    }
    const rounds = [];
    for (let b = 0; b < blocks; b++) {
      const messages = events[b];
      const began = performance.now();
      await render(b, messages);
      rounds.push(performance.now() - began);
    }
    return { readyMs, rounds };
  } finally {
    drivers.forEach(d => d.close());
  }
}

export function timings({ readyMs, rounds }) {
  assert.equal(rounds.length, config.blocks);
  assert(rounds.every(ms => Number.isFinite(ms) && ms >= 0), 'Invalid round timing');
  const sorted = rounds.toSorted((a, b) => a - b);
  const at = p => sorted[Math.ceil(sorted.length * p) - 1];
  const roundMs = rounds.reduce((sum, ms) => sum + ms, 0) / rounds.length;
  const overBudget = rounds.filter(ms => ms > 1000 * config.block / config.sampleRate).length;
  return { readyMs, roundMs, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: sorted.at(-1), overBudget,
    rounds: rounds.map(ms => Number(ms.toFixed(6))) };
}

export function verifyParity(row) {
  assert.equal(row.samples, config.blocks * config.block * 2);
  assert(row.peak > 0.01 && row.maxError <= 1e-6, 'Failed #177 reference tolerance');
  assert.equal(row.different, 0, 'FLOW Acid output must also match sample for sample');
  assert.equal(row.pcmSha256, acidPcmSha256, 'Acid PCM changed from #196');
}

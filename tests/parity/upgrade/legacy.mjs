import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { waitForPlayback } from './profile.mjs';
import { swap16 as html } from '../../e2e/fixtures/legacy-module.mjs';

// The original guest faults unless it receives stereo i16b64, even behind a FLOW adapter.
const kind = 'sha256:a0a86854d980b838e3162c6c1335b38899ef53265b48111c95c9a5677ab9c4b7';
assert.equal('sha256:' + createHash('sha256').update(html).digest('hex'), kind);

async function sampleStem(track) {
  const out = { only: new Set([track]), tap: 'post-fx' };
  const rendered = await window.__wubl.studio.renderBuffers([{ row: 0, bars: 1 }], 0, [out]);
  if (rendered.skipped.length) throw Error('A module was skipped while rendering SWAP16');
  return rendered.pcm[0];
}

// Both imported takes contain the same stereo recording. Match their tempos only
// in the disposable receiver, after checking every original archive member.
export async function legacyGuest(page, fixture, ported) {
  const { track } = fixture;
  await waitForPlayback(page, fixture);
  await page.evaluate(() => window.__wubl.edit(p => ({ ...p, bpm: 120 })));
  const dry = await page.evaluateHandle(sampleStem, track);
  const loaded = await page.evaluate(({ html, track }) =>
    window.__wubl.loadBytes(html, { title: 'SWAP16', track }), { html, track });
  assert.ok(loaded.ok, loaded.reason);
  assert.equal(loaded.kind, kind);
  assert.equal(loaded.role, 'effect');
  assert.ok(loaded.peak > 0.49 && loaded.peak < 0.51, 'SWAP16 failed the probe tone');
  await page.waitForFunction(kind =>
    window.__wubl.devices.some(d => d.kind === kind && d.status === 'streaming'), kind);
  const wet = await page.evaluateHandle(sampleStem, track);
  const result = await page.evaluate(async ({ kind, track, dry, wet }) => {
    const s = window.__wubl;
    const d = s.devices.find(d => d.kind === kind && d.track === track);
    const frame = s.studio.frameOf(d.instanceId);
    if (!frame.isConnected || frame.sandbox.value !== 'allow-scripts') throw Error('Missing isolated guest');
    if (dry.length !== wet.length || !dry.some((x, i) => x > 0.01 && dry[i ^ 1] < -0.01))
      throw Error('Expected distinct stereo channels');
    for (let i = 0; i < wet.length; i++) {
      const quantized = Math.round(dry[i ^ 1] * 32767);
      const expected = Math.fround((i % 2 ? quantized : -quantized) / 32767);
      if (wet[i] !== expected) throw Error('Bad SWAP16 sample ' + i + ': ' + wet[i] + ' vs ' + expected);
    }
    const digest = await crypto.subtle.digest('SHA-256', wet);
    return {
      authoring: d.hello.transport, protocol: d.hello.protocol,
      offered: d.hello.encodings, encoding: s.studio.devices.get(d.instanceId).encoding,
      frames: wet.length / 2, sha256: Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join(''),
    };
  }, { kind, track, dry, wet });
  assert.equal(result.protocol, '0.1.0');
  const hostEncoding = ported ? 'f32' : 'i16b64';
  if (ported) assert.equal(result.authoring, 'legacy');
  assert.deepEqual(result.offered, [hostEncoding]);
  assert.equal(result.encoding, hostEncoding);
  assert.equal(result.frames, 96_000);
  const { protocol, offered, encoding, frames, sha256 } = result;
  return { protocol, offered, encoding, frames, sha256 };
}

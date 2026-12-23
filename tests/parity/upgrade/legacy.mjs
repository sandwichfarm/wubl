import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { waitForPlayback } from './profile.mjs';

// Speak the original device protocol directly over the injected NAP-INC channel.
// The current device SDK would always announce its own protocol version.
const html = `<!doctype html><title>SWAP16</title><body><script>
window.napplet.inc.channel.onOpened(channel => {
  const fault = message => channel.emit({ type: 'fault', message });
  let ready = false;
  channel.on(({ payload: m }) => {
    if (m.type === 'configure') {
      ready = m.encoding === 'i16b64' && m.channels === 2;
      if (!ready) return fault('Expected stereo i16b64');
      channel.emit({ type: 'ready' });
    }
    if (m.type !== 'render') return;
    if (!ready || typeof m.input !== 'string') return fault('Expected base64 input');
    const data = Uint8Array.from(atob(m.input), c => c.charCodeAt(0));
    if (data.length !== m.frames * 4) return fault('Wrong block length');
    const pcm = new DataView(data.buffer);
    for (let i = 0; i < data.length; i += 4) {
      const left = pcm.getInt16(i, true);
      pcm.setInt16(i, -pcm.getInt16(i + 2, true), true);
      pcm.setInt16(i + 2, left, true);
    }
    channel.emit({ type: 'block', t0: m.t0, frames: m.frames, pcm: btoa(String.fromCharCode(...data)) });
  });
  channel.emit({ type: 'hello', protocol: '0.1.0', name: 'SWAP16', role: 'effect',
    params: [], pages: [], encodings: ['i16b64'] });
});
</script></body>`;
const kind = 'sha256:' + createHash('sha256').update(html).digest('hex');

async function sampleStem(track) {
  const out = { only: new Set([track]), tap: 'post-fx' };
  const rendered = await window.__wubl.studio.renderBuffers([{ row: 0, bars: 1 }], 0, [out]);
  if (rendered.skipped.length) throw Error('A module was skipped while rendering SWAP16');
  return rendered.pcm[0];
}

// Both imported takes contain the same stereo recording. Match their tempos only
// in the disposable receiver, after checking every original archive member.
export async function legacyGuest(page, fixture) {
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
      protocol: d.hello.protocol, offered: d.hello.encodings, encoding: s.studio.devices.get(d.instanceId).encoding,
      frames: wet.length / 2, sha256: Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join(''),
    };
  }, { kind, track, dry, wet });
  assert.equal(result.protocol, '0.1.0');
  assert.deepEqual(result.offered, ['i16b64']);
  assert.equal(result.encoding, 'i16b64');
  assert.equal(result.frames, 96_000);
  return result;
}

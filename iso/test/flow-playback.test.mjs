import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { flowPlayback, flowSignal } from '../flow-playback.mjs';

function pattern({ rate = 48000, gain = [1, 0.126, 0.126, 1], step = 0.5, mono = false } = {}) {
  const pcm = new Float32Array(rate * 4);
  for (const [note, level] of gain.entries()) {
    const start = Math.round((0.05 + note * step) * rate);
    for (let i = start; i < start + rate * 0.15; i++) {
      const sample = (i % 2 ? 0.1 : -0.1) * level;
      pcm[i * 2 + note % 2] = sample;
      if (mono) pcm[i * 2 + 1 - note % 2] = sample;
    }
  }
  return pcm;
}

function hda(pcm, rate) {
  // QEMU's unfinalized header, including the placeholder length fields.
  const wav = Buffer.alloc(44 + pcm.length * 2);
  wav.write('RIFF');
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  for (const [i, sample] of pcm.entries()) wav.writeInt16LE(Math.round(32767 * sample), 44 + 2 * i);
  return wav;
}

test('the simulated native mixer and unfinalized HDA WAV use the same gain check', () => {
  const simulated = pattern();
  assert.deepEqual(flowSignal(simulated, 48000), {
    rate: 48000, starts_ms: [50, 550, 1050, 1550], left_drop_db: 18, right_rise_db: 18,
  });
  const wav = hda(pattern({ rate: 44100 }), 44100);
  const measured = flowPlayback(Buffer.concat([wav, Buffer.alloc(3, 255)]), 43);
  assert.equal(measured.rate, 44100);
  assert.equal(measured.left_drop_db, 18);
  assert.equal(measured.right_rise_db, 18);
});

test('the signature must arrive after transport start, not in boot sounds or focus clicks', () => {
  const pcm = pattern();
  const wav = hda(pcm, 48000);
  assert.throws(() => flowPlayback(wav, wav.length), /channel sequence/);
  assert.throws(() => flowPlayback(wav, wav.length * 2), /channel sequence/);
  pcm.fill(0);
  pcm[0] = 1;
  pcm[48001] = 1;
  assert.throws(() => flowSignal(pcm, 48000), /channel sequence/);
});

test('a dropout too long for one note does not stitch short clicks together', () => {
  const pcm = pattern();
  for (let i = 0; i < 7; i += 3) pcm.fill(0, i * 2400, (i + 2) * 2400);
  assert.throws(() => flowSignal(pcm, 48000), /channel sequence/);
});

for (const [name, options, message] of [
  ['mono fallback', { mono: true }, /channel sequence/],
  ['missing right route', { gain: [1, 0, 0.126, 0] }, /channel sequence/],
  ['missing left route', { gain: [0, 0.126, 0, 1] }, /channel sequence/],
  ['bypassed iframe effect', { gain: [1, 0.126, 1, 1] }, /18 dB/],
  ['bypassed Wasm effect', { gain: [1, 1, 0.126, 1] }, /18 dB/],
  ['exaggerated gain', { gain: [1, 0.065, 0.126, 1] }, /18 dB/],
  ['too fast', { step: 0.25 }, /expected a beat/],
  ['too slow', { step: 0.6 }, /expected a beat/],
]) {
  test(`rejects ${name}`, () => {
    assert.throws(() => flowSignal(pattern(options), 48000), message);
  });
}

test('reject an unknown rate and malformed or non-stereo QEMU recordings', () => {
  assert.throws(() => flowSignal(pattern(), 0), /kHz/);
  assert.throws(() => flowSignal(new Float32Array(1), 48000), /stereo PCM/);
  const invalid = pattern();
  invalid[0] = NaN;
  assert.throws(() => flowSignal(invalid, 48000), /stereo PCM/);
  for (const field of [0, 8, 20, 22, 24, 34, 36]) {
    const wav = hda(pattern(), 48000);
    wav[field] ^= 1;
    assert.throws(() => flowPlayback(wav, 0));
  }
});

test('the FLOW boot requires KVM, an offline guest, a disposable profile and USB removal', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'flow-boot-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'empty.img'), '');
  const base = [resolve('iso/test/boot.mjs'), '--iso', 'unused.iso', '--flow'];
  const disk = ['--data-image', 'empty.img'];
  const kvm = ['--offline', '--accel', 'kvm'];
  for (const flags of [
    ['--offline', '--accel', 'tcg', ...disk], ['--accel', 'kvm', ...disk], kvm,
    [...kvm, ...disk, '--keep-stick'], [...kvm, ...disk, '--drive-mode'],
  ]) {
    const run = spawnSync(process.execPath, [...base, ...flags], { cwd, env: { PATH: '' }, encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /--flow requires/);
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { playback } from '../playback.mjs';

test('boot and focus sounds cannot pass the transport check', () => {
  const wav = Buffer.alloc(58);
  wav.fill(255, 0, 50);
  assert.deepEqual(playback(wav, 50), { bytes: 8, peak_dbfs: null });
  assert.deepEqual(playback(wav, 58), { bytes: 0, peak_dbfs: null });
});

test('skip the WAV header and measure both signs of a PCM sample', () => {
  const wav = Buffer.alloc(48);
  wav.writeInt16LE(-32768, 0);
  wav.writeInt16LE(16384, 44);
  assert.deepEqual(playback(wav, 0), { bytes: 4, peak_dbfs: -6 });
  wav.writeInt16LE(-32768, 46);
  assert.deepEqual(playback(wav, 45), { bytes: 2, peak_dbfs: 0 });
});

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const placement = 'Put a sample in a slot';
const edit = 'Trim / gain / reverse';

export async function sourceTone(reference) {
  const { encodeWav } = await import(pathToFileURL(join(reference, 'packages/engine/src/wav.ts')).href);
  const rate = 48_000;
  const pcm = new Float32Array(rate * 2);
  // One second with silence at both ends, 220 Hz on the left and a quieter octave on the right.
  for (let frame = rate / 8; frame < 7 * rate / 8; frame++) {
    pcm[frame * 2] = 0.4 * Math.sin(frame * 2 * Math.PI * 220 / rate);
    pcm[frame * 2 + 1] = 0.15 * Math.sin(frame * 2 * Math.PI * 440 / rate);
  }
  return {
    id: 'sha256:' + createHash('sha256').update(pcm).digest('hex'),
    data: Buffer.from(encodeWav(pcm, rate, 'f32')).toString('base64'),
  };
}

async function library(trace, tone, position) {
  const name = 'Keys.wav';
  const imported = await trace.run('sample.import', { ...position, name, data: tone.data });
  const sample = imported.sample;
  assert.equal(sample, tone.id);
  assert.equal(imported.seconds, 1);
  assert.equal(imported.track, position.track);
  assert.equal(imported.slot, position.slot);
  const info = await trace.run('sample.info', { sample: name });
  assert.equal(info.sample, sample);
  assert.ok(Math.abs(info.traits.fundamental_hz - 220) < 2);
  assert.deepEqual(info.used_by, [position]);
  await trace.refuse('sample.delete', { sample }, /in use by/, 'An active clip protects its audio');
  const about = { tags: ['keys', 'warm'], source: 'synth', license: 'cc0', attribution: 'Generated fixture' };
  const described = await trace.run('sample.describe', { sample, ...about });
  assert.deepEqual(described.about, about);
  const listed = (await trace.run('sample.list')).samples;
  assert.equal(listed.length, 1);
  assert.equal(listed[0].sample, sample);
  const found = await trace.run('sample.search', { query: 'keys', filters: { tags: ['warm'], fundamental_hz: [218, 222] } });
  assert.equal(found.results[0].sample, sample);
  assert.equal(found.results[0].license, 'cc0');
  const ops = { trim_silence: true, fade_in_ms: 20, fade_out_ms: 25, normalize_db: -3, reverse: true };
  const changed = await trace.run('sample.edit', { sample, name: 'Faded', ops });
  assert.notEqual(changed.sample, sample);
  assert.ok(changed.seconds < 0.8 && changed.seconds > 0.7);
  const copy = await trace.run('sample.info', { sample: changed.sample });
  assert.equal(copy.edit_of.from, sample);
  assert.deepEqual(copy.about, about);
  const similar = await trace.run('sample.search', { like: sample });
  assert.ok(similar.results.some(r => r.sample === changed.sample && typeof r.distance === 'number'));
  return changed.sample;
}

async function waveform(trace, position, sample) {
  const tidy = await trace.run('sample.tidy', { ...position, trim_silence: true, snap: true });
  assert.ok(tidy.start_seconds > 0.1 && tidy.start_seconds < 0.15);
  assert.ok(tidy.length_seconds > 0.7 && tidy.length_seconds < 0.8);
  const trim = { start_seconds: 0.25, length_seconds: 0.5, gain_db: -3, reverse: true, bpm: 105 };
  const patch = await trace.run('clip.audio', { ...position, ...trim }, edit);
  for (const [k, v] of Object.entries(trim)) assert.equal(patch[k], v);
  await trace.refuse('clip.audio', { ...position, start_seconds: 1.1 }, /past the sample/, 'Trim beyond the file', edit);
  const other = { ...position, slot: 2 };
  const placed = await trace.run('clip.audio', { ...other, sample }, placement);
  assert.equal(placed.sample, sample);
  const sliced = await trace.run('sample.slice', { ...position, count: 4 });
  assert.equal(sliced.slices, 4);
  assert.deepEqual(sliced.notes.map(n => n.pitch), [36, 37, 38, 39]);
  const warp = await trace.run('sample.stretch', position);
  assert.ok(warp.warp);
  assert.equal(warp.stretch, 'ready');
  assert.equal(warp.song_bpm, (await trace.capture()).project.bpm);
  await trace.run('clip.delete', other, 'Delete a clip');
}

async function keymap(trace, track, first, second) {
  const range = { lo: 36, hi: 84, root: 57 };
  const zones = [{ ...range, sample: first, vhi: 0.5 }, { ...range, sample: second, vlo: 0.5 }];
  const mapped = await trace.run('sample.map', { track, zones });
  assert.deepEqual(mapped.keymap.zones.map(z => z.velocity), [[0, 0.5], [0.5, 1]]);
  await trace.refuse('sample.delete', { sample: second }, /keymap/, 'An instrument mapping protects its audio');
  const values = { mode: 2, grain: 120, density: 40, spray: 30, spread: 60 };
  const granular = await trace.run('set_params', { track, chain: 0, values }, 'Granular playback');
  assert.deepEqual(granular.values, values);
  assert.equal((await trace.run('sample.map', { track, layout: 'clear' })).keymap, null);
  const removed = await trace.run('sample.delete', { sample: second });
  assert.equal(removed.deleted, second);
  assert.deepEqual((await trace.run('sample.list')).samples.map(s => s.sample), [first]);
}

export async function samples(trace, tone) {
  const project = (await trace.capture()).project;
  const track = project.tracks.findIndex(t => !t.instrument && t.slots.every(c => !c)) + 1;
  assert.ok(track > 0);
  const position = { track, slot: 1 };
  const copy = await library(trace, tone, position);
  await waveform(trace, position, copy);
  await keymap(trace, track, tone.id, copy);
}

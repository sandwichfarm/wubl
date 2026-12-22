import assert from 'node:assert/strict';
import { controls, transport } from './controls.mjs';
import { mix } from './mix.mjs';

async function clipKeys(trace, pos) {
  await trace.run('select', pos, 'Select a clip slot');
  const clip = state => state.project.tracks[pos.track - 1].slots[pos.slot - 1];
  const before = clip(await trace.capture());
  const copy = await trace.shortcut('Copy / cut / paste a clip', 'ControlOrMeta+c');
  assert.deepEqual(copy.clipboard, before);
  const cut = await trace.shortcut('Cut a clip', 'ControlOrMeta+x');
  assert.equal(clip(cut), null);
  assert.deepEqual(cut.clipboard, before);
  const pasted = clip(await trace.shortcut('Paste a clip', 'ControlOrMeta+v'));
  assert.notEqual(pasted.id, before.id);
  assert.deepEqual(pasted, { ...before, id: pasted.id });
}

async function clips(trace) {
  const pos = { track: 2, slot: 7 };
  await trace.run('select', pos, 'Select a clip slot');
  await trace.run('clip.create', { ...pos, bars: 2 });
  await trace.refuse('clip.create', pos, /already has a clip/, 'Protect occupied slot');
  const notes = [
    { start: 0.125, length: 0.25, pitch: 45, velocity: 0.5, fx: { 'p:cutoff': 500 } },
    { start: 1.25, length: 0.5, pitch: 52, velocity: 0.75 },
  ];
  const draft = [{ ...notes[0], start: 0, length: 0.125 }, { ...notes[1], pitch: 60 }];
  await trace.run('write_clip', { ...pos, bars: 2, notes: draft }, 'Add, delete, move, lengthen notes');
  assert.deepEqual((await trace.run('read_clip', pos)).notes, draft);
  await trace.run('write_clip', { ...pos, bars: 2, notes }, ['Add, delete, move, lengthen notes', 'Velocity', 'Note FX and param locks']);
  assert.deepEqual((await trace.run('read_clip', pos)).notes, notes);
  await trace.run('clip.rename', { ...pos, name: 'FIFTH' });
  await trace.run('clip.length', { ...pos, bars: 1 });
  await trace.run('clip.transpose', { ...pos, semitones: 2 });
  await trace.run('clip.quantise', { ...pos, grid: 16, strength: 80, ends: 'snap' }, 'Quantise with options');
  await trace.run('clip.quantise', pos, 'Quantise');
  await trace.run('clip.legato', pos);
  const clip = await trace.run('read_clip', pos);
  assert.deepEqual(clip.notes.map(n => n.pitch), [47, 54]);
  assert.equal(clip.notes[0].length, clip.notes[1].start - clip.notes[0].start);
  await trace.run('clip.duplicate', pos);
  const spare = { ...pos, slot: 8 };
  await clipKeys(trace, spare);
  await trace.run('clip.copy', pos);
  await trace.run('clip.paste', spare);
  await trace.run('clip.cut', spare);
  assert.deepEqual(await trace.run('read_clip', spare), { empty: true });
  await trace.run('clip.paste', spare);
  await trace.run('clip.move', { ...spare, to_track: 3, to_slot: 8 });
  assert.deepEqual((await trace.run('read_clip', { track: 3, slot: 8 })).notes, clip.notes);
  await trace.run('clip.delete', { track: 3, slot: 8 }, 'Delete a clip');
}

async function scenes(trace) {
  await trace.run('scene.rename', { scene: 7, name: 'REPRISE' });
  await trace.run('scene.duplicate', { scene: 7 });
  await trace.run('scene.insert', { scene: 8 });
  await trace.run('scene.move', { scene: 7, to: 9 });
  assert.equal((await trace.capture()).project.scenes[8].name, 'REPRISE');
  await trace.run('scene.delete', { scene: 9 });
  assert.notEqual((await trace.capture()).project.scenes[8].name, 'REPRISE');
  await trace.run('scene_follow.set', { scene: 2, bars: 2, then: 'first', chance_percent: 75 });
  const result = await trace.run('get_timeline');
  assert.equal(result.scene_follow[0].chance_percent, 75);
  await trace.run('scene_follow.clear', { scene: 2 });
  await trace.run('scene.place', { scene: 2, bar: 8, bars: 1 });
  await trace.run('timeline.place_scene', { scene: 3, bar: 10, bars: 1 });
}

async function timeline(trace) {
  const track = 2;
  const lane = async () => (await trace.capture()).project.arrangement.lanes[track - 1];
  await trace.run('timeline.place_clip', { track, slot: 2, bar: 1, bars: 4 });
  const original = (await lane())[0];
  assert.equal(original.slot, 1);
  assert.equal(original.clip, undefined);
  const target = { track, region: original.id };
  await trace.refuse('read_clip', target, /independent timeline clip/, 'Protect linked clip');
  await trace.refuse('timeline.split_region', { ...target, bar: 1 }, /inside/, 'Reject a split at the boundary');
  await trace.run('timeline.split_region', { ...target, bar: 3 });
  const [left, right] = await lane();
  assert.equal(left.startTick + left.lengthTicks, right.startTick);
  const part = { track, region: right.id };
  await trace.run('timeline.make_unique', part);
  const isolated = (await lane())[1].clip;
  assert.ok(isolated?.notes.length > 0);
  await trace.run('clip.transpose', { track, slot: 2, semitones: 1 });
  assert.deepEqual((await lane())[1].clip, isolated);
  await trace.run('timeline.trim_region', { ...part, length_bars: 1, offset_beats: 0.25 });
  await trace.run('timeline.move_region', { ...part, bar: 4 });
  await trace.run('timeline.duplicate_region', part, 'Duplicate a region');
  await trace.run('timeline.copy_region', part);
  await trace.run('timeline.paste_region', { track, bar: 12 });
  const last = (await lane()).at(-1);
  await trace.run('timeline.cut_region', { track, region: last.id });
  await trace.run('timeline.paste_region', { track, bar: 14 });
  await trace.run('timeline.delete_region', { track, region: (await lane()).at(-1).id });
  await trace.run('timeline.loop_region', part);
  await trace.run('timeline.loop', { on: true, start_bar: 1, end_bar: 5 });
  await trace.run('timeline.add_marker', { bar: 3, name: 'B' });
  await trace.run('timeline.cue', { bar: 2 });
  const view = await trace.run('get_timeline');
  assert.equal(view.cue_bar, 2);
  assert.deepEqual(view.loop, { on: true, start_bar: 1, end_bar: 5 });
  assert.ok(view.markers.some(m => m.name === 'B' && m.bar === 3));
  await trace.run('timeline.remove_marker', { bar: 3 });
  const notes = [{ start: 0.25, length: 0.5, pitch: 64, velocity: 0.75 }];
  const input = { track, at_bar: 16, bars: 1, notes };
  const independent = await trace.run('write_clip', input, 'Create a clip independent of Groove');
  assert.equal(independent.region, (await lane()).at(-1).id);
  assert.deepEqual((await trace.run('read_clip', { track, region: independent.region })).notes, notes);
}

async function clocks(trace) {
  await trace.run('meter', { action: 'set', bar: 6, beats: 7, unit: 8, groups: [2, 2, 3] });
  await trace.refuse('meter', { action: 'set', bar: 5, beats: 7, unit: 8, groups: [3, 3] }, /add up/, 'Invalid grouping');
  await trace.run('tempo.add', { bar: 2, bpm: 115.25 });
  await trace.run('tempo.move', { bar: 2, to_bar: 3 });
  await trace.run('tempo.set', { bar: 3, bpm: 113.125 });
  await trace.run('tempo.ramp', { bar: 3, ramp_bars: 1 });
  await trace.run('tempo.list');
  await trace.run('tempo.remove', { bar: 3 });
  const controls = { swing: 15, master_db: -3, launch_quantise: '1/16', horizon_ms: 150, octave: 5, velocity: 0.75 };
  const values = await trace.run('set_studio', controls,
    ['Swing', 'Master volume', 'Launch quantise', 'Audio horizon lock', 'Keyboard octave / velocity']);
  for (const [key, value] of Object.entries(controls)) assert.equal(values[key], value);
  for (const on of [true, false]) {
    const changed = await trace.run('set_studio', { record: on, metronome: on }, ['Record on / off', 'Metronome']);
    assert.equal(changed.record, on);
    assert.equal(changed.metronome, on);
  }
}

async function keyboard(trace) {
  const before = await trace.capture();
  await trace.run('track.color', { track: 2, color: '#A13A8D' });
  const after = await trace.capture();
  assert.notDeepEqual(before.project, after.project);
  const undo = await trace.shortcut('Undo', 'ControlOrMeta+z');
  assert.deepEqual(undo.project, before.project);
  const redo = await trace.shortcut('Redo', 'ControlOrMeta+Shift+z');
  assert.deepEqual(redo.project, after.project);
  const help = await trace.shortcut('Finder, keyboard help', '?');
  assert.equal(help.views.help, true);
  const dialog = trace.page.getByRole('dialog', { name: 'Keyboard' });
  await dialog.getByRole('button', { name: 'ESC' }).click();
  await dialog.waitFor({ state: 'detached' });
}

export async function music(trace) {
  await clips(trace);
  await scenes(trace);
  await timeline(trace);
  await clocks(trace);
  await controls(trace);
  await mix(trace);
  await keyboard(trace);
  await transport(trace);
}

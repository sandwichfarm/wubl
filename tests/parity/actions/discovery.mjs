import assert from 'node:assert/strict';

async function midi(trace, param) {
  const list = async () => (await trace.run('midi_map.list')).mappings;
  assert.deepEqual(await list(), []);
  const knob = { cc: 74, channel: 3, track: 2, chain: 0, target: 'param', param };
  await trace.run('midi_map.map', knob);
  await trace.run('midi_map.map', { note: 49, target: 'scene', scene: 2 });
  const mappings = await list();
  assert.equal(mappings.length, 2);
  assert.deepEqual(mappings[0].target, { target: 'param', track: 2, chain: 0, param });
  assert.equal(mappings[0].channel, 3);
  assert.deepEqual(mappings[1].target, { target: 'scene', scene: 2 });
  assert.equal(mappings[1].channel, 'any');
  await trace.refuse('midi_map.map', { ...knob, note: 23 }, /not both/, 'Conflicting MIDI source');
  await trace.refuse('midi_map.map', { ...knob, channel: 17 }, /channel/, 'Out of range MIDI channel');
  assert.deepEqual(await list(), mappings);
  const replaced = await trace.run('midi_map.map', { cc: 74, target: 'volume', track: 2 });
  assert.equal(replaced.mappings.length, 2);
  assert.deepEqual(replaced.mappings[1].target, { target: 'volume', track: 2 });
  await trace.run('midi_map.clear', { note: 49 });
  assert.equal((await list())[0].number, 74);
  await trace.run('midi_map.clear', { mapping: 1 });
  assert.deepEqual(await list(), []);
}

async function presets(trace) {
  const track = 2;
  const target = { track, chain: 0 };
  const described = () => trace.run('describe_module', target, 'Read params');
  const get = () => trace.run('presets.list', { track });
  const { kind, presets } = await get();
  assert.equal(presets[0].name, 'INIT');
  const selected = (await described()).params.filter(p => p.min < p.max).slice(0, 2);
  assert.equal(selected.length, 2);
  const values = Object.fromEntries(selected.map(p => [p.id, p.value === p.min ? p.max : p.min]));
  const edit = { ...target, values };
  const params = 'Set several params of a module';
  await trace.refuse('set_params', { ...target, values: { ...values, invalid: 0 } }, /no param/, 'Atomic parameter validation', params);
  const patched = await trace.run('set_params', edit, params);
  assert.deepEqual(patched.values, values);
  const name = 'REHEARSE';
  await trace.refuse('presets.save', { track, name: 'INIT' }, /cannot|can't save/, 'Preserve the bundled preset');
  assert.equal((await trace.run('presets.save', { track, name })).saved, name);
  assert.ok((await get()).presets.some(p => p.yours && p.name === name));
  const { results } = await trace.run('presets.search', { query: name.toLowerCase() });
  assert.ok(results.some(r => r.kind === kind && r.preset === name));
  await trace.run('presets.apply', { track, name: 'INIT' });
  const reset = (await described()).params.filter(p => Object.hasOwn(values, p.id));
  assert.ok(reset.some(p => p.value !== values[p.id]));
  const before = await trace.capture();
  assert.equal((await trace.run('preview', { kind, preset: name })).previewed, kind);
  assert.deepEqual((await trace.capture()).project, before.project);
  await trace.run('presets.apply', { track, name });
  for (const p of (await described()).params) if (Object.hasOwn(values, p.id)) assert.equal(p.value, values[p.id]);
  assert.equal((await trace.run('presets.delete', { track, name })).deleted, name);
  assert.ok(!(await get()).presets.some(p => p.name === name));
  await trace.refuse('presets.apply', { track, name }, /no preset/, 'Removed preset stays removed');
  return selected[0].id;
}

export async function discovery(trace) {
  const before = await trace.capture();
  const notes = [{ pitch: 36, length: 0.125 }, { pitch: 43, at: 0.125, length: 0.25 }];
  const performance = await trace.run('play_notes', { track: 2, notes });
  assert.equal(performance.played, 2);
  assert.equal(performance.track, 2);
  assert.deepEqual((await trace.capture()).project, before.project);
  const shown = await trace.run('automation.show_all');
  const instruments = before.project.tracks.flatMap((t, i) => t.instrument ? [i + 1] : []);
  for (const track of instruments) assert.ok(shown.shown.some(s => s.track === track && s.lanes.length));
  await trace.run('automation.hide_track', { track: 1 });
  const id = await presets(trace);
  await midi(trace, id);
}

import assert from 'node:assert/strict';

async function strips(trace) {
  const strip = { track: 3, volume_db: -7.5, pan: 0.25, mute: true, solo: true, hpf_hz: 65, lpf_hz: 5500, width: 0.7 };
  await trace.run('set_track', strip, [
    'Volume, pan, mute, solo',
    'Strip high-pass / low-pass (track, group, return)',
    'Strip stereo width (track, group, return)',
  ]);
  await trace.run('set_track', { track: 3, mute: false, solo: false }, 'Volume, pan, mute, solo');
  assert.equal((await trace.run('returns.add')).added, 'C');
  await trace.run('set_track', { track: 3, sends: { C: { db: -9, pre: true } } }, ['Send level to a return (A–H)', 'Send pre / post fader']);
  const bus = { track: 'C', volume_db: -3, pan: -0.5, mute: true, solo: true };
  await trace.run('set_track', bus, 'Return volume, pan, mute, solo');
  const view = await trace.run('get_session', {}, ['Read the session', 'Read sends, returns and the master chain']);
  assert.deepEqual(view.returns[2].fed_by, [{ track: 3, db: -9, pre: true }]);
  assert.deepEqual(view.tracks[2].sends.C, { db: -9, pre: true });
  for (const [k, v] of Object.entries(bus)) assert.equal(view.returns[2][k], v);
  await trace.run('set_track', { track: 'C', mute: false, solo: false }, 'Return volume, pan, mute, solo');
}

async function automation(trace) {
  const strip = { track: 3, chain: 'mix', param: 'send:C' };
  const points = [{ bar: 1, value: -7 }, { bar: 2, value: -9 }];
  const send = await trace.run('automation.set_points', { ...strip, points }, "Automate a strip's volume, pan or send");
  assert.deepEqual(send.lane.points, points);
  const curve = { track: 'C', chain: 'mix', param: 'pan', shape: 's_curve', from: -1, to: 1, from_bar: 1, to_bar: 3 };
  const { lane } = await trace.run('automation.curve', curve, ["Automate a return's volume or pan", 'Draw a shaped automation move or an LFO']);
  assert.equal(lane.points[0].value, -1);
  assert.equal(lane.points.at(-1).value, 1);
  const { lanes } = await trace.run('automation.list');
  assert.deepEqual(lanes, [send.lane, lane]);
  await trace.run('automation.add_lane', strip);
  const hidden = await trace.run('automation.hide_lane', strip);
  assert.ok(!hidden.shown.some(s => s.track === 3 && s.lanes.some(l => l.param === strip.param)));
  const visible = await trace.run('automation.show_automated', { track: 3 });
  assert.ok(visible.shown.some(s => s.track === 3 && s.lanes.some(l => l.param === strip.param)));
  const none = await trace.run('automation.hide_track', { track: 3 });
  assert.ok(!none.shown.some(s => s.track === 3));
}

async function effect(trace) {
  const bus = { track: 'C', chain: 1 };
  const added = await trace.run('add_module', { track: 'C', module: 'fx-filter' }, 'Add an effect to a return or the master');
  assert.equal(added.status, 'streaming');
  const selected = await trace.run('select', bus, 'Select a return or the master chain');
  assert.equal(selected.track, 'C');
  const read = () => trace.run('describe_module', bus, 'Read params');
  const param = (await read()).params.find(p => p.min < p.max);
  const target = { ...bus, param: param.id };
  const value = param.value === param.min ? param.max : param.min;
  const setting = async () => (await read()).params.find(p => p.id === param.id).value;
  await trace.run('set_param', { ...target, value }, "Turn a return or master effect's params");
  await trace.run('module.copy_settings', bus);
  await trace.run('module.reset_param', target);
  assert.equal(await setting(), param.value);
  await trace.run('module.paste_settings', bus);
  assert.equal(await setting(), value);
  const blend = await trace.run('module.blend', { ...bus, mix: 0.625, mode: 'side' },
    ['Effect slot dry/wet mix', 'Effect slot stereo / mid / side']);
  assert.equal(blend.mix, 0.625);
  assert.equal(blend.mode, 'side');
  await trace.run('module.bypass', { ...bus, on: true }, 'Bypass a return or master effect');
  const before = (await trace.capture()).project.returns[2].effects[0];
  assert.ok(before.bypass);
  const master = { track: 'master', chain: 1 };
  await trace.run('module.move', { ...bus, to_track: master.track, to_chain: 1 },
    'Move / ⌥-copy an effect to or from a return or the master');
  const moved = (await trace.capture()).project;
  assert.deepEqual(moved.masterEffects, [before]);
  assert.deepEqual(moved.returns[2].effects, []);
  await trace.run('remove_module', master, ['Remove a return or master effect', 'Clear a return or master chain']);
  assert.deepEqual((await trace.capture()).project.masterEffects, []);
  await trace.refuse('add_module', { track: 'C', module: 'poly' }, /takes effects only/, 'Return cannot host instrument');
}

async function groups(trace) {
  const initial = (await trace.capture()).project.tracks;
  const { track: group } = await trace.run('track.add_group', { name: 'AUX', at: initial.length + 1 });
  await trace.run('track.output', { track: 2, output: group });
  const routed = (await trace.capture()).project.tracks;
  assert.equal(routed[1].output, routed[group - 1].id);
  await trace.refuse('track.output', { track: group, output: group }, /into itself/, 'No bus feedback');
  await trace.run('track.output', { track: 2, output: 'master' });
  await trace.run('track.delete', { track: group });
  const grouped = await trace.run('track.group', { tracks: [3, 4], name: 'CHORDS' });
  assert.equal(grouped.group, 3);
  assert.deepEqual(grouped.tracks.slice(3, 5).map(t => t.output), [3, 3]);
  await trace.run('track.ungroup', { track: grouped.group });
  assert.deepEqual((await trace.capture()).project.tracks.map(t => t.id), initial.map(t => t.id));
}

async function tracks(trace) {
  const { track } = await trace.run('track.add', { at: 5, name: 'BUSY' });
  assert.equal(track, 5);
  const { modules } = await trace.run('list_modules');
  assert.ok(modules.some(m => m.module === 'fx-delay' && m.role === 'effect'));
  const added = await trace.run('add_module', { track, module: 'fx-delay' }, 'Add a module');
  assert.equal(added.status, 'streaming');
  const fx = { track, chain: 1 };
  await trace.run('select', { ...fx, page: 1 }, 'Select a module / page');
  await trace.run('module.duplicate', fx);
  const effects = (await trace.capture()).project.tracks[track - 1].effects;
  assert.equal(effects.length, 2);
  assert.notEqual(effects[0].id, effects[1].id);
  await trace.run('module.bypass', { ...fx, on: true }, 'Bypass');
  await trace.run('module.move', { ...fx, to_track: 1, to_chain: 1 }, 'Move / ⌥-copy / swap a module');
  assert.equal((await trace.capture()).project.tracks[0].effects[0].id, effects[0].id);
  await trace.run('remove_module', { track: 1, chain: 1 }, 'Remove a module');
  await trace.run('track.clear', { track });
  assert.deepEqual((await trace.capture()).project.tracks[track - 1].effects, []);
  await trace.run('track.delete', { track });
  await trace.run('track.editor', { track: 3, editor: 'tracker', lock: true });
  await trace.run('track.duplicate', { track: 3 });
  const copied = (await trace.capture()).project.tracks;
  assert.notEqual(copied[2].id, copied[3].id);
  assert.ok(copied[3].editorLocked);
  assert.notEqual(copied[2].instrument.id, copied[3].instrument.id);
  await trace.run('track.delete', { track: 4 });
  await trace.run('track.move', { track: 3, to: 4 });
  assert.equal((await trace.capture()).project.tracks[3].name, 'TRIAD');
}

export async function mix(trace) {
  await strips(trace);
  await automation(trace);
  await effect(trace);
  assert.equal((await trace.run('returns.list')).returns.length, 3);
  await trace.run('returns.remove', { return: 'C' });
  assert.equal((await trace.run('returns.list')).returns.length, 2);
  assert.deepEqual((await trace.run('automation.list')).lanes, []);
  await groups(trace);
  await tracks(trace);
}

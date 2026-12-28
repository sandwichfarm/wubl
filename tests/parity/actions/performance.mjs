import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { moduleBuilder } from '../instrument.mjs';

const { torusBody, torusScene } = createRequire(new URL('../../../apps/studio/package.json', import.meta.url))('@wubl/device-torus/performance');
const rows = 'Write a clip from a drum grid, chords, a progression or a melody';
const fx = 'Write articulations and other note FX per note, compactly';
const playable = 'Read what an instrument can play (range, articulations, performer modes, polyphony)';
const check = "Check a part against the instrument's player before listening";
const kept = "Read an instrument's latest performance report (inferred, adjusted, infeasible, limited)";
const revise = 'Patch a written module (new version, on every track)';

async function gestures(trace) {
  const pos = { track: 7, slot: 1 };
  await trace.run('clip.create', { ...pos, bars: 1 });
  const body = torusBody(1, 'triangle');
  const initial = torusScene();
  const events = [{ id: 'hit', tick: 0, action: 'spawn', body }, { id: 'lift', tick: 48, action: 'remove', body }];
  const pattern = { mode: 'reset', initial, events };
  await trace.run('write_torus', { ...pos, pattern });
  const saved = async () => (await trace.capture()).project.tracks[pos.track - 1].slots[pos.slot - 1].torus;
  assert.deepEqual(await saved(), pattern);
  const invalid = { ...pattern, events: [{ ...events[0], tick: 1_000_000 }] };
  await trace.refuse('write_torus', { ...pos, pattern: invalid }, /inside the clip/, 'Gesture falls past the clip boundary');
  await trace.run('write_torus', { ...pos, pattern: null });
  assert.equal(await saved(), undefined);
}

async function program(trace) {
  const input = { track: 2, slot: 8, melody: '1 3 5 7 5 3 2 1', key: 'A minor', octave: 3 };
  const position = { track: input.track, slot: input.slot };
  const track = position.track;
  const place = { action: 'place_clip', ...position, bar: { $var: 'bar' } };
  const pan = { action: 'set_points', track, chain: 'mix', param: 'pan', points: [{ bar: 2, value: -0.5 }, { bar: 4, value: 0.5 }] };
  const program = [{ tool: 'write_pattern', input },
    { each: 'bar', in: [2, 4], do: [{ tool: 'timeline', input: place }] },
    { tool: 'automation', input: pan }];
  const before = await trace.capture();
  const result = await trace.run('composition_script', { label: 'Melody with alternating pan', program });
  assert.equal(result.operations, 4);
  const after = await trace.capture();
  assert.equal(after.undo, before.undo + 1);
  assert.equal(after.project.arrangement.lanes[track - 1].filter(r => r.slot === 7).length, 2);
  assert.deepEqual(after.project.arrangement.automation[0].points.map(p => p.value), [-0.5, 0.5]);
  const original = (await trace.run('read_clip', position)).notes;
  const changed = await trace.run('transform_notes', { ...position, to_slot: 7, ops: [{ op: 'velocity', multiply: 0.5 }] });
  assert.equal(changed.changed, original.length);
  const variation = (await trace.run('read_clip', { track, slot: 7 })).notes;
  assert.deepEqual(variation, original.map(n => ({ ...n, velocity: n.velocity / 2 })));
  assert.deepEqual((await trace.run('read_clip', position)).notes, original);
  const invalid = [program[0], { tool: 'timeline', input: { ...place, track: 999, bar: 4 } }];
  await trace.refuse('composition_script', { program: invalid }, /track/, 'Roll back the whole composition on a bad track');
}

async function notes(trace, target) {
  const { track } = target;
  const where = { track, slot: 1 };
  const description = await trace.run('describe_module', target, playable);
  assert.equal(description.performance.model, 'Small');
  assert.equal(description.performance.range.names, 'C3–C6 (comfortable E3–G5)');
  assert.equal(description.note_fx[0].id, 'art');
  const part = { ...where, melody: '1 3 5 6 5 2 1 4', key: 'C major', octave: 4, articulation: 'normal legato . staccato' };
  const wrote = await trace.run('write_pattern', part, [rows, fx]);
  assert.equal(wrote.fx.art, 6);
  const clip = await trace.run('read_clip', where);
  assert.deepEqual(clip.notes.map(n => n.fx?.art), [0, 1, undefined, 2, 0, 1, undefined, 2]);
  const outOfRange = { ...part, octave: 7 };
  await trace.run('write_pattern', outOfRange, [rows, fx]);
  const report = await trace.run('check_performance', where, check);
  assert.equal(report.summary.infeasible, 8);
  assert.equal((await trace.run('check_performance', { track }, kept)).from, 'check');
  await trace.run('set_param', { ...target, param: 'performer', value: 2 }, 'Turn a param');
  const human = await trace.run('check_performance', where, check);
  assert.equal(human.summary.adjusted, 8);
}

async function windows(trace, target) {
  const { page } = trace;
  const state = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__wubl.windows)));
  await trace.run('module.open_window', target);
  const dialog = page.getByRole('dialog', { name: 'REPORTER window' });
  await dialog.waitFor();
  const id = (await trace.capture()).project.tracks[target.track - 1].instrument.id;
  assert.equal(await dialog.getAttribute('data-window'), id);
  const rect = { x: 120, y: 80, w: 480, h: 96 };
  await trace.run('module.move_window', { ...target, ...rect });
  const [moved] = await state();
  for (const [k, v] of Object.entries(rect)) assert.equal(moved[k], v);
  await trace.run('module.close_window', target);
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await state(), []);
  await trace.run('module.open_window', target);
  await trace.run('module.show_in_card', target);
  await dialog.waitFor({ state: 'detached' });
  assert.ok(await page.evaluate(id => window.__wubl.cardSurface.includes(id), id));
}

async function versions(trace, target, code, ids) {
  const source = args => trace.run('get_module_source', args, 'Read a written module\'s source and versions');
  const original = await source(target);
  assert.equal(original.code.trim(), code.trim());
  assert.equal(original.version, 1);
  const ambiguous = [{ old_text: '#3D7BFF', new_text: '#3D7BEE' }];
  await trace.refuse('patch_module', { ...target, edits: ambiguous }, /exactly once/, 'Ambiguous text replacement', revise);
  const edits = [{ old_text: "color: '#3D7BFF'", new_text: "color: '#3D7BEE'" }];
  const patch = await trace.run('patch_module', { ...target, edits, test: false }, revise);
  assert.equal(patch.module, ids.patch);
  assert.equal(patch.swapped, 1);
  assert.equal(patch.version, 2);
  assert.equal((await source(target)).code, original.code.replace('#3D7BFF', '#3D7BEE'));
  const earlier = await source({ ...target, version: 1 });
  assert.equal(earlier.code, original.code);
  await trace.refuse('patch_module', { ...target, code, edits }, /not both/, 'Ambiguous patch source', revise);
  const fork = await trace.run('patch_module', { ...target, fork: true, name: 'REPORT COPY', test: false },
    'Fork a written module (a new module of its own)');
  assert.equal(fork.forked_from, patch.module);
  assert.equal(fork.module, ids.fork);
  assert.equal(fork.swapped, 0);
  assert.equal(fork.version, 1);
  assert.notEqual(fork.module, patch.module);
  assert.equal((await source(target)).module, patch.module);
}

// A freshly written module contains that build's SDK. Predict exactly three
// hashes independently from the Studio, then compare their roles in the song.
async function reporterBuilds(root, code, builds) {
  const build = await moduleBuilder(root);
  const id = (name, source) => 'sha256:' + createHash('sha256').update(build(name, source)).digest('hex');
  const next = code.replace("color: '#3D7BFF'", "color: '#3D7BEE'");
  const ids = { original: id('REPORTER', code), patch: id('REPORTER', next), fork: id('REPORT COPY', next) };
  for (const [stage, hash] of Object.entries(ids)) builds.set(hash, '<reporter ' + stage + '>');
  assert.equal(builds.size, 3);
  return ids;
}

export async function performance(trace, root) {
  await gestures(trace);
  await program(trace);
  const target = { track: 6, chain: 0 };
  const code = await readFile(new URL('../../../apps/studio/test/fixtures/reporter-module.js', import.meta.url), 'utf8');
  const ids = await reporterBuilds(root, code, trace.symbols.builds);
  const created = await trace.run('create_module', { name: 'REPORTER', code, track: target.track });
  assert.equal(created.module, ids.original);
  assert.equal(created.role, 'instrument');
  assert.equal(created.track, target.track);
  await trace.page.waitForFunction(kind => window.__wubl.devices.some(d => d.kind === kind && d.status === 'streaming'), created.module);
  await notes(trace, target);
  await windows(trace, target);
  await versions(trace, target, code, ids);
}

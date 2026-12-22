import assert from 'node:assert/strict';

async function brief(trace) {
  const fields = { title: 'After hours', genre: ['house'], mood: ['light'], constraints: ['Keep the snare'] };
  const draft = await trace.run('brief.set', { fields });
  assert.deepEqual(draft.brief, fields);
  await trace.refuse('brief.set', { fields: { unsupported: 'ignore' } }, /unknown brief field/, 'Reject undeclared brief fields');
  const role = await trace.run('brief.role', { track: 2, role: 'Bass' });
  assert.equal(role.roles.find(t => t.track === 2).role, 'Bass');
  const decision = { kind: 'decision', text: 'Keep the drum pickup', why: 'It leads into the verse' };
  const logged = await trace.run('brief.note', decision);
  assert.deepEqual(logged.notes.at(-1), { ...decision, by: 'agent' });
  const motif = { track: 1, slot: 1, name: 'Pickup', description: 'First downbeat' };
  await trace.run('brief.motif', motif);
  const result = await trace.run('brief.get');
  assert.ok(result.motifs.some(m => m.name === motif.name));
  assert.deepEqual(result.motifs.find(m => m.name === motif.name), motif);
  assert.deepEqual(result.notes, logged.notes);
  const before = await trace.capture();
  const offer = await trace.run('suggest_musical_memory', { note: 'Keep drum fills sparse.' });
  assert.equal(offer.status, 'awaiting_musician');
  assert.deepEqual(await trace.capture(), before);
}

async function sections(trace) {
  const intro = { name: 'Intro', bars: 2, energy: 0.2 };
  const verse = { name: 'Verse', bars: 4, energy: 0.6 };
  const timing = out => out.sections.map(s => [s.name, s.start_bar, s.bars]);
  const defined = await trace.run('sections.set', { sections: [intro, verse] });
  assert.deepEqual(timing(defined), [['Intro', 1, 2], ['Verse', 3, 4]]);
  const conflict = { sections: [intro, { ...verse, name: 'intro' }] };
  await trace.refuse('sections.set', conflict, /names must be different/, 'Section names are unique regardless of case');
  const range = { bar: 1, bars: 1 };
  const project = (await trace.capture()).project;
  const before = project.arrangement.lanes;
  const verseTicks = project.context.sections[1].lengthTicks;
  const inserted = await trace.run('sections.insert_bars', range);
  // The meter switches to 7/8 at bar 6. The same 31 eighth notes take a
  // seventh of a bar longer once they start at bar 4.
  assert.deepEqual(timing(inserted), [['Intro', 2, 2], ['Verse', 4, 4.143]]);
  assert.equal((await trace.capture()).project.context.sections[1].lengthTicks, verseTicks);
  const shifted = (await trace.capture()).project.arrangement.lanes;
  assert.ok(shifted.flat().length > 0);
  assert.ok(shifted.flat().every((r, i) => r.startTick > before.flat()[i].startTick));
  const removed = await trace.run('sections.remove_bars', range);
  assert.deepEqual(timing(removed), timing(defined));
  assert.deepEqual((await trace.capture()).project.arrangement.lanes, before);
  const copy = await trace.run('sections.duplicate', { section: 'Intro', name: 'Break' });
  assert.deepEqual(timing(copy), [['Intro', 1, 2], ['Break', 3, 2], ['Verse', 5, 4.286]]);
  assert.equal((await trace.capture()).project.context.sections[2].lengthTicks, verseTicks);
  assert.ok((await trace.capture()).project.arrangement.lanes.flat().length > before.flat().length);
}

async function variant(trace) {
  const variant = 'Original mix';
  const save = await trace.run('variant.save', { name: variant, note: 'Before vocal changes' });
  assert.ok(save.variants.includes(variant));
  const before = (await trace.capture()).project;
  assert.equal((await trace.run('variant.diff', { variant })).same, true);
  await trace.run('set_track', { track: 2, volume_db: -13.5 }, 'Volume, pan, mute, solo');
  await trace.run('track.rename', { track: 1, name: 'Lead' });
  const diff = (await trace.run('variant.diff', { variant })).differences;
  assert.ok(diff.some(d => /^track 2 .*mix/.test(d)));
  assert.ok(diff.some(d => /^track 1 .*name/.test(d)));
  await trace.run('variant.adopt', { variant, track: 2, what: 'mix' });
  const adopted = (await trace.capture()).project;
  assert.equal(adopted.tracks[0].name, 'LEAD');
  assert.deepEqual(adopted.tracks[1], before.tracks[1]);
  await trace.run('variant.restore', { variant });
  assert.deepEqual((await trace.capture()).project, before);
  await trace.refuse('variant.restore', { variant: 'Missing' }, /no variant/, 'Unknown variant');
}

export async function context(trace) {
  await brief(trace);
  await sections(trace);
  await variant(trace);
}

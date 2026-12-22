import assert from 'node:assert/strict';
import { starterAgain } from './projects.mjs';

function reading({ render_ms, render_cost, live_xruns, live_note, ...result }) {
  if (live_xruns !== undefined || live_note !== undefined) {
    assert.ok(Number.isInteger(live_xruns) && live_xruns > 0);
    assert.match(live_note, /live playback has had XRUNs/);
  }
  for (const value of [render_ms, render_cost]) assert.ok(Number.isFinite(value) && value >= 0);
  assert.ok(result.seconds > 0 && result.tracks.length >= 2);
  assert.ok(Number.isFinite(result.master.lufs) && Number.isFinite(result.master.true_peak_dbtp));
  assert.equal(result.not_running, undefined);
  return result;
}

async function mixdown(trace) {
  const song = await trace.run('project.export_audio', { mode: 'scene', download: false });
  assert.match(song.file, /\.wav$/i);
  assert.ok(song.seconds > 0 && song.bytes > 44);
  const target = { what: 'scene', as: 'stems', tail: 0, tracks: [1, 2], download: false };
  const stems = await trace.run('export_stems', target);
  assert.equal(stems.downloaded, false);
  assert.deepEqual(stems.files.map(f => f.track), [1, 2]);
  for (const file of stems.files) {
    assert.match(file.name, /\.wav$/i);
    assert.ok(file.bytes > 44);
  }
  assert.notEqual(stems.files[0].name, stems.files[1].name);
}

async function compare(trace) {
  const music = await trace.run('analyse_music', { scope: { scene: 2 } });
  assert.match(music.scope, /scene 2/);
  assert.ok(music.tracks.length >= 2 && music.bars > 0);
  const range = { range: { scene: 2, bars: 1 }, stems: true, fresh: true };
  const a = await trace.run('render_preview', range, undefined, reading);
  const details = await trace.run('analyse_audio', { render: a.render, what: 'masking' });
  assert.equal(details.render, a.render);
  assert.ok(Array.isArray(details.clashes) && Array.isArray(details.in_time));
  await trace.run('set_track', { track: 1, volume_db: -18 }, 'Volume, pan, mute, solo');
  const b = await trace.run('render_preview', range, undefined, reading);
  assert.notEqual(a.render, b.render);
  assert.notEqual(a.master.lufs, b.master.lufs);
  const delta = await trace.run('compare_audio', { a: a.render, b: b.render });
  assert.deepEqual(delta.versions.map(v => v.render), [a.render, b.render]);
  assert.equal(delta.versus.length, 1);
  await trace.run('history.undo');
}

async function objective(trace) {
  const metrics = await trace.run('objective.metrics');
  assert.ok(metrics.metrics.length > 0);
  assert.deepEqual((await trace.run('objective.list')).objectives, []);
  await trace.run('timeline.place_scene', { scene: 2, bar: 1, bars: 1 });
  const start = { goal: 'Quiet kit', evaluate: ['transient clarity'], preserve: ['main melody'],
    max_iterations: 2, range: { bars: [1, 1] } };
  const opened = await trace.run('objective.start', start);
  assert.equal(opened.status, 'open');
  await trace.refuse('objective.start', start, /still open/, 'Only one open objective');
  const tracks = (await trace.capture()).project.tracks;
  await trace.run('set_track', { track: 1, volume_db: -11 }, 'Volume, pan, mute, solo');
  assert.notDeepEqual((await trace.capture()).project.tracks, tracks);
  const judged = { 'transient clarity': 'better: fewer collisions with bass' };
  const attempt = await trace.run('objective.iterate', { note: 'Quiet drums', judged });
  assert.equal(attempt.iterations_used, 1);
  assert.equal((await trace.run('objective.status')).id, opened.id);
  const done = await trace.run('objective.finish', { choose: 'baseline', reason: 'Keep first groove' });
  assert.equal(done.status, 'done');
  assert.deepEqual((await trace.capture()).project.tracks, tracks);
  await trace.run('objective.start', { ...start, goal: 'Quiet keys' });
  assert.equal((await trace.run('objective.abandon')).abandoned, 'Quiet keys');
  const { objectives } = await trace.run('objective.list');
  assert.deepEqual(objectives.map(o => o.status), ['done', 'abandoned']);
  assert.equal(objectives[0].chosen, 'baseline');
}

export async function render(trace) {
  await mixdown(trace);
  await compare(trace);
  await objective(trace);
  await starterAgain(trace);
}

function live({ start_frame, start_song_tick, ...heard }) {
  assert.ok(Number.isSafeInteger(start_frame) && start_frame >= 0);
  assert.equal(start_song_tick, null);
  assert.equal(heard.track, 1);
  assert.equal(heard.seconds, 0.25);
  assert.equal(heard.channels, 2);
  assert.equal(heard.sample_rate, 48000);
  return heard;
}

export async function frozenAudio(trace) {
  await starterAgain(trace);
  const kit = { track: 1 };
  await trace.run('timeline.place_clip', { ...kit, slot: 2, bar: 1, bars: 1 });
  await trace.run('listen_live', { ...kit, seconds: 0.25 }, undefined, live);
  const bounce = { what: 'clip', ...kit, slot: 2, into_track: 6, into_slot: 1, tail_seconds: 0 };
  const clip = await trace.run('track.bounce', bounce);
  assert.equal(clip.track, 6);
  assert.equal(clip.slot, 1);
  assert.ok(clip.seconds > 0 && clip.sampler_added);
  await trace.refuse('track.bounce', bounce, /not empty/, 'Do not overwrite a bounce');
  await trace.page.waitForFunction(() => window.__wubl.studio.performanceReport.tracks.some(t => t.track === 0));
  const picked = await trace.run('playback_performance.freeze');
  assert.equal(picked.track, 1);
  assert.ok(picked.frames > 0);
  await trace.refuse('track.freeze', kit, /already frozen/, 'Cannot freeze twice');
  assert.equal((await trace.run('track.unfreeze', kit)).frozen, false);
  const again = await trace.run('track.freeze', kit);
  assert.equal(again.frames, picked.frames);
  const flat = await trace.run('track.flatten', kit);
  assert.ok(flat.clip.audio && flat.clip.bars > 0);
  assert.equal(flat.frozen, false);
}

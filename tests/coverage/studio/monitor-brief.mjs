import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { sourceTone } from '../../parity/actions/samples.mjs';

async function pick(page, files) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('[data-samples-pane] button[title^="Import audio files"]').click();
  await (await chooser).setFiles(files);
}

// A rejected import and a normal decode refusal take different paths. In
// either case, processing must stop before touching the next selected file.
async function rejectedBatch(page, file) {
  await page.evaluate(() => {
    const s = window.__wubl;
    const read = s.importSample.bind(s);
    window.importAttempts = [];
    s.importSample = async (input, target) => {
      window.importAttempts.push(input.name);
      if (input.name === 'Unavailable.wav') throw new DOMException('Sample storage interrupted', 'AbortError');
      return read(input, target);
    };
  });
  try {
    await pick(page, [{ ...file, name: 'Invalid.wav', buffer: Buffer.from('bad') }, file]);
    await page.waitForFunction(() => window.__wubl.status.includes('Invalid.wav'));
    assert.match(await page.evaluate(() => window.__wubl.status), /not an audio file/);
    await pick(page, [{ ...file, name: 'Unavailable.wav' }, file]);
    await page.waitForFunction(() => window.__wubl.status === 'Sample storage interrupted');
    assert.deepEqual(await page.evaluate(() => window.importAttempts), ['Invalid.wav', 'Unavailable.wav']);
    assert.equal(await page.evaluate(() => window.__wubl.selectedClip), null);
  } finally {
    await page.evaluate(() => { delete window.__wubl.importSample; });
  }
}

async function preview(page, id) {
  // Observe the actual buffers reaching Web Audio. The shared runner mutes
  // their connection to the destination.
  await page.evaluate(() => {
    const proto = AudioBufferSourceNode.prototype;
    const { start, stop } = proto;
    const events = [];
    window.previews = events;
    let first;
    proto.start = function (...args) {
      const b = this.buffer;
      if (b?.length === 48000 && b.numberOfChannels === 2) {
        first ??= this;
        events.push([b.sampleRate, b.getChannelData(0)[6100], b.getChannelData(1)[6100]]);
      }
      return start.apply(this, args);
    };
    proto.stop = function (...args) {
      if (this === first) events.push('stopped');
      return stop.apply(this, args);
    };
    window.restorePreview = () => {
      Object.assign(proto, { start, stop });
      delete window.restorePreview;
      delete window.previews;
    };
  });
  try {
    const play = page.locator('[data-sample-row="' + id + '"]').getByRole('button', { name: /^Preview / });
    await play.click();
    await page.waitForFunction(() => window.previews.length === 1);
    await play.click();
    await page.waitForFunction(() => window.previews.length >= 3);
    const [first, stop, second] = await page.evaluate(() => window.previews);
    assert.equal(stop, 'stopped');
    assert.deepEqual(first, second);
    assert.equal(first[0], 48000);
    for (const [channel, level, hz] of [[1, 0.4, 220], [2, 0.15, 440]]) {
      assert.ok(Math.abs(first[channel] - level * Math.sin(6100 * 2 * Math.PI * hz / 48000)) < 1e-6);
    }
  } finally {
    await page.evaluate(() => { window.restorePreview(); });
  }
}

async function importReference(page) {
  const tone = await sourceTone(fileURLToPath(new URL('../../../', import.meta.url)));
  const file = { name: 'Guide.wav', mimeType: 'audio/wav', buffer: Buffer.from(tone.data, 'base64') };
  await page.evaluate(() => {
    const s = window.__wubl;
    s.addTrack({ name: 'Guide', at: s.project.tracks.length });
    s.setLayout(l => ({ ...l, right: { open: true, view: 'samples' } }));
  });
  assert.equal(await page.locator('[aria-label="Deck"]').getByRole('slider').count(), 2);
  await rejectedBatch(page, file);
  await pick(page, [file]);
  await page.waitForFunction(() => window.__wubl.selectedClip?.audio);
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip.audio.sample), tone.id);
  await preview(page, tone.id);
  return tone.id;
}

async function measure(page, box, id) {
  const min = box.getByLabel('LOUDNESS min');
  const max = box.getByLabel('LOUDNESS max');
  await min.fill('-16');
  await min.blur();
  await max.fill('-11');
  await max.blur();
  await min.fill('not a number');
  await min.blur();
  const targets = () => page.evaluate(() => window.__wubl.project.context.brief.targets);
  assert.deepEqual((await targets()).lufs, { min: -16, max: -11 });
  await max.fill('');
  await max.blur();
  assert.deepEqual((await targets()).lufs, { min: -16 });
  await box.getByLabel('Reference recording').selectOption(id);
  await box.getByRole('button', { name: 'USE AS TARGETS' }).click();
  await page.waitForFunction(() => window.__wubl.project.context.brief.targets.from);
  const result = await targets();
  assert.equal(result.from, 'Guide.wav');
  assert.ok(Math.abs(result.lufs.max - result.lufs.min - 3) < 1e-6);
  assert.ok(Math.abs(result.crest.max - result.crest.min - 4) < 1e-6);
  assert.ok(Number.isFinite(result.width.max));
}

// A saved song may protect nested objects as well as an entire track.
// Removing the broad lock must leave each narrower protection in place.
async function nestedLocks(page, box) {
  const subject = await page.evaluate(() => {
    const s = window.__wubl;
    const track = s.project.tracks.find(t => t.instrument && t.slots.some(Boolean));
    const clip = track.slots.find(Boolean);
    const device = track.instrument;
    const param = s.hello(device).params[0].id;
    const control = device.id + ':' + param;
    for (const id of [clip.id, device.id, control]) s.setLock(id, true);
    return { name: track.name, track: track.id, clip: clip.id, title: clip.name, device: device.id, kind: device.kind, param, control };
  });
  const group = box.locator('.locks');
  await group.getByTitle('Lock ' + subject.name + ' from agents', { exact: true }).click();
  await group.getByText('+ TEMPO', { exact: true }).click();
  const module = subject.name + ' · ' + subject.kind;
  const remaining = new Map([
    [subject.clip, 'CLIP ' + subject.title],
    [subject.device, module],
    [subject.control, module + ' · ' + subject.param],
    [subject.track, 'TRACK ' + subject.name],
    ['tempo', 'TEMPO'],
  ]);
  const saved = () => page.evaluate(() => window.__wubl.project.context.locks ?? []);
  assert.deepEqual(await saved(), [...remaining.keys()]);
  assert.deepEqual(await group.getByTitle('Unlock').allTextContents(), [...remaining.values()].map(text => '🔒 ' + text + ' ✕'));
  for (const key of [subject.track, subject.device, subject.clip, subject.control, 'tempo']) {
    await group.getByText('🔒 ' + remaining.get(key) + ' ✕', { exact: true }).click();
    remaining.delete(key);
    assert.deepEqual(await saved(), [...remaining.keys()]);
  }
  assert.equal(await group.getByTitle('Unlock').count(), 0);
}

async function objective(page, box) {
  await box.getByPlaceholder(/^goal:/).fill('Give the melody a human feel');
  await box.getByPlaceholder(/^evaluate:/).fill('melodic personality');
  await box.getByRole('button', { name: 'START', exact: true }).click();
  const open = box.locator('[data-objective="open"]');
  await open.waitFor();
  assert.equal(await open.locator('tbody tr td').last().innerText(), 'ear');
  await open.getByRole('button', { name: 'ABANDON' }).click();
  await box.locator('[data-objective="abandoned"]').waitFor();
  assert.equal(await page.evaluate(() => window.__wubl.project.context.objectives.at(-1).status), 'abandoned');
}

export async function brief(page) {
  const id = await importReference(page);
  await page.evaluate(() => {
    const s = window.__wubl;
    const project = { ...s.project, name: 'Quiet cut', bpm: 105 };
    delete project.context;
    s.editContext(c => ({ ...c,
      brief: { title: 'After hours', genre: ['house'], mood: ['warm'], key: 'Dm', bpm: 112,
        production: { low_end: 'round and clear' }, constraints: ['Keep the riff'] },
      variants: [{ id: 'alternate', at: 1, by: 'you', name: project.name, project }],
    }), 'reference brief');
    s.setLayout(l => ({ ...l, right: { open: true, view: 'brief' } }));
  });
  const box = page.locator('[data-brief]');
  const description = (await box.innerText()).toLowerCase();
  for (const line of ['after hours', '112 bpm', 'low end', 'round and clear', 'keep the riff']) {
    assert.ok(description.includes(line), line);
  }
  await nestedLocks(page, box);
  await measure(page, box, id);
  const note = box.getByPlaceholder(/^Add a note/);
  await note.fill('  Leave the outro alone  ');
  await note.press('Enter');
  assert.equal(await note.inputValue(), '');
  await box.getByRole('button', { name: 'RESTORE' }).click();
  const state = await page.evaluate(() => {
    const { name, bpm, context } = window.__wubl.project;
    return [name, bpm, context.notes.at(-1).text, context.brief.targets.from];
  });
  assert.deepEqual(state, ['Quiet cut', 105, 'Leave the outro alone', 'Guide.wav']);
  await objective(page, box);
}

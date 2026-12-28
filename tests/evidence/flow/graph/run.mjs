import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openPair, play } from './peer.mjs';

const root = resolve(process.env.WUBL_ROOT || resolve(import.meta.dirname, '../../../..'));
const fixture = file => import(pathToFileURL(resolve(root, 'tests', file)).href);
const { launchBrowser } = await fixture('e2e/fixtures/static-probe.mjs');
const { visitStudio } = await fixture('e2e/fixtures/flow-studio-browser.mjs');
const { events, config } = await fixture('bench/acid-flow/fixture.mjs');

assert.equal(config.block, 512);
const seek = 2 ** 32 + 1536;
const patches = [{ params: { cutoff: 960, reso: 0.4 } }, { params: { drive: 8, mix: 75 } }];
const edit = (t, id, ...values) => values.map(value => ({ kind: 'param', t, id, value }));
const release = note => ({ kind: 'off', t: 3072, note });
function score(change) {
  const notes = change === 'notes' ? [48, 43] : [43, 48];
  const drive = change === 'drive' ? [9, 1] : [1, 9];
  return [
    [...events[0], ...edit(511, 'cutoff', 91, 1780), ...edit(512, 'cutoff', 73, 1260),
      { kind: 'off', t: 512, note: 36 }, ...notes.map(note => ({ kind: 'on', t: 512, note, vel: 0.8 })),
      ...edit(513, 'reso', 0.65), release(48), release(43)],
    [...edit(511, 'drive', 2, 11), ...edit(512, 'drive', ...drive), ...edit(513, 'tone', 12), ...edit(3072, 'mix', 53)],
  ];
}

const ordinary = [512, 512, 512, 512, 512, 512, 512];
const grouped = [512, 512, 2048, 512];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function verify(stages, { score, mode, origin, change }) {
  assert.equal(stages.length, 2);
  for (const [i, stage] of stages.entries()) {
    assert.equal(stage.spans, i === 1);
    const sizes = mode === 'grouped' && i === 1 ? grouped : ordinary;
    let at = origin;
    for (const [j, size] of sizes.entries()) {
      assert.deepEqual(stage.intervals[j], [at, size]);
      at += size;
    }
    assert.equal(stage.intervals.length, sizes.length);
    assert.deepEqual(stage.sent, score[i].map(e => ({ ...e, t: origin + e.t })));
    assert.match(stage.hash, /^[a-f0-9]{64}$/);
    stage.pcm = Buffer.from(stage.bytes, 'base64');
    assert.equal(stage.pcm.length, 7 * 512 * 8);
  }
  const track = (stage, id) => stages[stage].states.map(s => s.params[id]);
  const drive = change === 'drive' ? 1 : 9;
  assert.deepEqual(track(0, 'cutoff'), [960, 1780, 1260, 1260]);
  assert.deepEqual(track(0, 'reso'), [0.4, 0.4, 0.65, 0.65]);
  assert.deepEqual(track(1, 'drive'), [8, 11, drive, drive]);
  assert.deepEqual(track(1, 'tone'), [0, 0, 12, 12]);
  assert.deepEqual(track(1, 'mix'), [75, 75, 75, 53]);
  return stages;
}

// Compare the raw interleaved bits, including signed zero. Report the first changed
// frame and channel instead of rounding samples to decimal text.
function compare(actual, reference, change) {
  return actual.map(({ pcm, states }, i) => {
    const expected = reference[i];
    if (change !== 'drive' || !i) assert.deepEqual(states, expected.states);
    const first = pcm.findIndex((byte, j) => byte !== expected.pcm[j]);
    const frame = Math.floor(first / 8);
    if (change === 'notes' || (change === 'drive' && i)) {
      assert(frame >= 512 && frame < 1024, 'tie swap must first affect stage ' + i + ' in the second block');
    } else assert.equal(first, -1, 'PCM differs at stage ' + i + ' frame ' + frame + ' channel ' + (first >> 2 & 1));
    return frame;
  });
}

async function generation(page, binding, check) {
  const pair = await page.evaluateHandle(openPair, binding);
  try {
    return await check(async (mode, states, change) => {
      const arg = { mode, patches: states, score: score(change), origin: mode === 'live' ? 0 : seek, change };
      const stages = await page.evaluate(play, { pair, ...arg });
      return verify(stages, arg);
    });
  } finally {
    try { await pair.evaluate(value => value.close()); }
    finally { await pair.dispose(); }
  }
}

async function replay(page, binding, reference) {
  const hashes = {};
  function match(name, stages, key = 'live') {
    reference[key] ??= stages;
    compare(stages, reference[key]);
    hashes[name] = stages.map(s => digest(s.pcm));
  }
  const observed = await generation(page, binding, async render => {
    const live = await render('live', patches);
    match('live', live);
    const saved = live.map(s => s.states[0]);
    match('seek', await render('seek', saved));
    const firstChangedFrame = {};
    for (const change of ['notes', 'drive']) {
      const edited = await render('live', saved, change);
      match(change, edited, change);
      firstChangedFrame[change] = compare(edited, reference.live, change);
    }
    return { pins: live.map(s => s.hash), firstChangedFrame };
  });
  await generation(page, binding, async render => {
    const fresh = await render('grouped', reference.live.map(s => s.states[0]));
    assert.deepEqual(fresh.map(s => s.hash), observed.pins);
    match('fresh', fresh);
  });
  return { ...binding, ...observed, hashes };
}

async function matrix(page, rate) {
  const rows = [];
  const reference = {};
  for (const source of ['iframe', 'wasm']) {
    for (const insert of ['iframe', 'wasm']) {
      const binding = { rate, projections: [source, insert] };
      try { rows.push(await replay(page, binding, reference)); }
      catch (error) { throw Error([rate, source, insert].join('/') + ' failed', { cause: error }); }
    }
  }
  return { rate, sha256: rows[0].hashes.live, states: reference.live.map(s => s.states), rows };
}

let previous;
const engines = process.env.WUBL_ENGINES || 'chromium,firefox,webkit';
for (const engine of engines.split(',').map(s => s.trim())) {
  const browser = await launchBrowser(engine);
  try {
    const rates = await visitStudio(browser, '/', async page => [await matrix(page, 44100), await matrix(page, 48000)]);
    for (let i = 0; i < 2; i++) assert.notEqual(rates[0].sha256[i], rates[1].sha256[i], 'rate was ignored');
    console.log(JSON.stringify({ engine, version: browser.version(), score: score(), patches,
      liveOrigin: 0, resetOrigin: seek, freshOrigin: seek, ordinary, grouped, rates }));
    if (previous) assert.deepEqual(rates, previous, 'browser disagreement');
    previous = rates;
  } finally { await browser.close(); }
}

import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import compoundPulse from '../../docs/agent-chat/compound-pulse.json' with { type: 'json' };
import { previewOrigin, startPreview } from '../../apps/studio/test/preview.mjs';
import { chromium } from 'playwright';
import { PPQ } from '../../packages/engine/src/time.ts';

const url = process.env.WUBL_TEST_URL ?? previewOrigin;
const server = process.env.WUBL_TEST_URL ? null : await startPreview();
let browser;

try {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url)).ok) break; } catch { /* wait for preview */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
  await page.addInitScript(() => {
    if (window !== window.top) return;
    localStorage.setItem('wubl.agentMode', 'autopilot');
    const tools = new Map();
    window.testTools = tools;
    document.modelContext = { registerTool(tool) { tools.set(tool.name, tool); return Promise.resolve(); } };
  });
  await page.goto(`${url}/?starter`);
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.project);
  await page.evaluate(() => {
    const s = window.__wubl;
    s.usePreset('ARRANGE');
    s.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } }));
  });
  await page.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
  await page.locator('[data-webmcp-on]').click();
  await page.waitForFunction(() => window.testTools.has('wubl_composition_script'));

  async function call(tool, input) {
    const raw = await page.evaluate(([tool, input]) => window.testTools.get(`wubl_${tool}`).execute(input), [tool, input]);
    return JSON.parse(raw);
  }

  async function run(tool, input) {
    const result = await call(tool, input);
    assert.ok(!result.error, `${tool}: ${JSON.stringify(result)}`);
    return result;
  }

  await run('meter', { action: 'set', bar: 1, beats: 6, unit: 8 });
  await run('meter', { action: 'set', bar: 5, beats: 7, unit: 8, groups: [2, 2, 3] });
  await run('meter', { action: 'set', bar: 9, beats: 4, unit: 4 });
  await run('tempo', { action: 'add', bar: 5, bpm: 105 });
  await run('tempo', { action: 'add', bar: 7, bpm: 116 });
  await run('tempo', { action: 'ramp', bar: 7, ramp_bars: 2 });

  const notes = (bars, beats, pitches) => Array.from({ length: bars * beats }, (_, i) =>
    ({ start: i * 0.5, length: 0.42, pitch: pitches[i % pitches.length], velocity: i % 3 === 0 ? 0.86 : 0.5 }));
  const regions = [
    { track: 1, at_bar: 1, bars: 4, notes: notes(4, 6, [36, 38, 42, 38, 36, 42]) },
    { track: 2, at_bar: 1, bars: 4, notes: notes(4, 6, [48, 55, 60, 55, 48, 55]) },
    { track: 3, at_bar: 5, bars: 2, notes: notes(2, 7, [63, 67, 70, 67, 63, 65, 67]) },
    { track: 1, at_bar: 5, bars: 4, notes: notes(4, 7, [36, 42, 38, 42, 36, 42, 42]) },
    { track: 4, at_bar: 5, bars: 4, notes: notes(4, 7, [41, 41, 48, 48, 46, 46, 48]) },
    { track: 2, at_bar: 9, bars: 4, notes: notes(4, 8, [60, 64, 67, 72, 67, 64, 60, 55]) },
  ];
  const grooveClips = await page.evaluate(() => window.__wubl.project.tracks[2].slots.filter(Boolean).length);
  const created = await run('write_clip', regions[2]);
  assert.ok(created.region);
  const old = await run('read_clip', { track: 3, region: created.region });
  assert.equal(old.meter.beats, 7);
  assert.equal(old.notes.length, 14);
  await run('write_clip', { track: 3, region: created.region, bars: 2, notes: [{ start: 0, length: 1, pitch: 62 }, ...old.notes.slice(1)] });
  assert.equal((await run('read_clip', { track: 3, region: created.region })).notes[0].pitch, 62);

  await run('composition_script', { label: 'Arrange the meter changes', program: [
    ...regions.filter((_, i) => i !== 2).map((input) => ({ tool: 'write_clip', input })),
    ...[[1, 'Compound'], [5, 'Odd meter'], [9, 'Straight']].map(([bar, name]) =>
      ({ tool: 'timeline', input: { action: 'add_marker', bar, name } })),
  ] });
  const tl = await run('get_timeline', {});
  assert.deepEqual(tl.meter.map((m) => m.tick), [0, 11520, 24960]);
  assert.ok(tl.lanes[2].regions.some((r) => r.region === created.region && r.independent && r.start_bar === 5 && r.end_bar === 7));
  assert.equal(tl.tempo.find((p) => p.bar === 7).ramp_bars, 2);
  assert.equal(await page.evaluate(() => window.__wubl.project.tracks[2].slots.filter(Boolean).length), grooveClips);

  await page.evaluate((id) => {
    const s = window.__wubl;
    s.usePreset('ARRANGE');
    s.seek(s.meter.tick(5));
    s.selectRegion(2, id);
    s.setLayout((l) => ({ ...l, left: { ...l.left, open: false }, bottom: { ...l.bottom, open: true, view: 'roll' } }));
  }, created.region);
  await page.getByRole('button', { name: 'Edit 7/8 at bar 5' }).click();
  const editor = page.getByRole('form', { name: 'Time signature' });
  assert.equal(await editor.getByLabel('Grouping').inputValue(), '2+2+3');
  await editor.getByRole('button', { name: 'Close meter editor' }).click();
  if (process.env.WUBL_SHOTS === '1') {
    const box = await page.locator('.ruler').boundingBox();
    await page.mouse.move(box.x + 12, box.y + 10);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -180);
    await page.keyboard.up('Control');
    await page.getByRole('button', { name: 'Edit 7/8 at bar 5' }).waitFor();
    await page.screenshot({ path: 'docs/screenshots/mixed-meter.png' });
  }
  console.log('PASS  mixed-meter ruler, bar-based tempo and independent timeline notes');

  const meters = [{ beats: 6, unit: 8, groups: [3, 3] }, { beats: 7, unit: 8, groups: [2, 2, 3] }];
  const eighth = PPQ / 2;
  const clips = meters.map((meter, row) => ({
    id: `export-clip-${row}`,
    name: `${meter.beats}/8 kick`,
    lengthTicks: meter.beats * eighth,
    meter,
    notes: [
      { tick: 0, dur: eighth / 2, pitch: 36, vel: row === 0 ? 1 : 0.6 },
      { tick: (meter.beats - 1) * eighth, dur: eighth / 2, pitch: 36, vel: 0.5 },
    ],
  }));
  const six = clips[0].lengthTicks;
  const seven = clips[1].lengthTicks;
  const region = (slot, startTick, lengthTicks) =>
    ({ id: `export-region-${slot}`, slot, startTick, lengthTicks, offsetTicks: 0 });
  const arrangement = (meter, regions) => ({
    meter,
    lanes: [regions],
    markers: [],
    loop: { startTick: 0, endTick: 4 * PPQ, on: false },
  });
  await page.evaluate(({ clips, arrangement, launchQuantum }) => {
    const s = window.__wubl;
    s.edit((p) => ({
      format: p.format,
      name: 'Mixed-meter export',
      bpm: 120,
      swing: 0,
      launchQuantum,
      scenes: p.scenes.map((_, row) => ({ name: String(row + 1) })),
      tracks: [{
        id: 'meter-export-track',
        name: 'Kick',
        color: '#BFC3C7',
        instrument: { id: 'meter-export-kick', kind: 'drums', params: { kick_decay: 80 } },
        effects: [],
        volume: 0,
        pan: 0,
        mute: false,
        solo: false,
        slots: p.scenes.map((_, row) => clips[row] ?? null),
      }],
      arrangement,
    }), { devices: true });
    s.scene = 1;
  }, {
    clips,
    launchQuantum: 4 * PPQ,
    arrangement: arrangement(
      [{ bar: 1, ...meters[0] }, { bar: 3, ...meters[1] }],
      [region(0, 0, 2 * six), region(1, 2 * six, 2 * seven)],
    ),
  });
  await page.waitForFunction(() => window.__wubl.devices.some((device) =>
    device.instanceId === 'meter-export-kick' && device.status === 'streaming'));

  async function exportWav(mode) {
    const base64 = await page.evaluate(async (mode) => {
      const wav = await window.__wubl.exportScenes(mode);
      if (!wav) throw new Error(`Empty ${mode} export`);
      return new Uint8Array(await wav.arrayBuffer()).toBase64();
    }, mode);
    return Buffer.from(base64, 'base64');
  }

  const scenes = await exportWav('scenes');
  const timeline = await exportWav('timeline');
  const selected = await exportWav('scene');
  // Two 6/8 bars and two 7/8 bars at 120 BPM take 6.5 s, then a 2 s tail.
  const wavBytes = (seconds) => 44 + seconds * 48000 * 4;
  const exportInput = { what: 'song', as: 'mix+stems', tail: 2, tracks: [1], download: false };
  const expectStems = (result) => {
    assert.equal(result.downloaded, false);
    assert.deepEqual(result.files.map(({ bytes, track }) => ({ bytes, track })), [
      { bytes: wavBytes(8.5), track: undefined },
      { bytes: wavBytes(8.5), track: 1 },
    ]);
  };
  expectStems(await run('export_stems', exportInput));
  console.log('PASS  WebMCP mix and stem report exact mixed-meter WAV sizes');

  await run('add_module', { track: 1, module: 'fx-eq' });
  await page.waitForFunction(() => {
    const s = window.__wubl;
    const effect = s.project.tracks[0].effects[0];
    return effect && s.devices.some((device) => device.instanceId === effect.id && device.status === 'streaming');
  });
  await page.evaluate(() => {
    const s = window.__wubl;
    const engine = s.studio;
    const effect = engine.devices.get(s.project.tracks[0].effects[0].id);
    const { autoRecover, recover } = engine;
    // Keep the failure in place so the export cannot heal it during this check.
    engine.autoRecover = () => {};
    engine.recover = async () => [];
    window.restoreStemRecovery = () => { engine.autoRecover = autoRecover; engine.recover = recover; };
    engine.stopDevice(effect, 'test stopped the effect');
  });
  try {
    const failed = await call('export_stems', exportInput);
    assert.match(failed.error, /on track 1 could not run/);
    assert.match(failed.error, /module_health.*recover/);
    assert.equal(failed.files, undefined);
    assert.equal(failed.downloaded, undefined);
    console.log('PASS  WebMCP export fails without files and identifies how to recover the effect');

    await run('module', { action: 'bypass', track: 1, chain: 1, on: true });
    expectStems(await run('export_stems', exportInput));
    console.log('PASS  a bypassed stopped effect does not block WebMCP export');
  } finally {
    await page.evaluate(() => { window.restoreStemRecovery(); delete window.restoreStemRecovery; });
    await run('remove_module', { track: 1, chain: 1 });
  }

  await page.evaluate((arrangement) => {
    window.__wubl.edit((p) => ({ ...p, arrangement }));
  }, arrangement([{ bar: 1, ...meters[1] }], [region(1, 0, 4 * seven)]));
  const selectedTimeline = await exportWav('timeline');

  assert.deepEqual(
    { scenes: scenes.length, timeline: timeline.length, selected: selected.length, selectedTimeline: selectedTimeline.length },
    { scenes: wavBytes(8.5), timeline: wavBytes(8.5), selected: wavBytes(9), selectedTimeline: wavBytes(9) },
  );
  assert.ok(timeline.subarray(44).some((byte) => byte !== 0), 'kick fixture rendered audio');
  assert.ok(selectedTimeline.subarray(44).some((byte) => byte !== 0), 'selected 7/8 kick rendered audio');
  assert.ok(scenes.equals(timeline), 'two passes through each mixed-meter scene match the timeline WAV');
  assert.ok(selected.equals(selectedTimeline), 'four passes through the selected 7/8 scene match the timeline WAV');
  console.log('PASS  mixed-meter scene and timeline exports match for exact repetitions');

  // Author the entire 192-measure part in the agent, without a Groove slot.
  await page.evaluate((arrangement) => {
    window.__wubl.edit((p) => ({
      ...p, arrangement, tracks: p.tracks.map((t) => ({ ...t, slots: t.slots.map(() => null) })),
    }));
  }, arrangement([], []));
  await run('composition_script', compoundPulse);
  const part = (await run('get_timeline', {})).lanes[0].regions[0];
  assert.ok(part.independent && part.start_bar === 1 && part.end_bar === 193);
  const written = await run('read_clip', { track: 1, region: part.region });
  assert.deepEqual(written.meter, meters[0]);
  assert.equal(written.bars, 192);
  assert.equal(written.notes.length, 192);
  const result = await page.evaluate(async () => {
    const s = window.__wubl;
    s.undo();
    const undone = { end: s.meter.tick(193), regions: s.arrangement.lanes[0].length };
    s.redo();
    const wav = await s.exportScenes('song');
    const pcm = new Int16Array(await wav.arrayBuffer(), 44);
    // At 120 BPM a 6/8 measure spans 72,000 stereo frames. Inspect the
    // downbeats in the browser so the test only transfers a few numbers.
    const stride = 1.5 * 48000 * 2;
    const hits = Array.from({ length: 192 }, (_, i) => Math.abs(pcm[i * stride]) > 100).filter(Boolean).length;
    const quietTail = pcm.subarray(192 * stride).every((x) => Math.abs(x) < 100);
    return { undone, end: s.meter.tick(193), slots: s.project.tracks[0].slots.filter(Boolean).length, bytes: wav.size, hits, quietTail };
  });
  assert.deepEqual(result, {
    undone: { end: 192 * 4 * PPQ, regions: 0 }, end: 192 * 3 * PPQ, slots: 0, bytes: wavBytes(290), hits: 192, quietTail: true,
  });
  console.log('PASS  one script, one undo, 192 bars of 6/8 with every downbeat at the expected sample');

  // Open the downloadable example through the same file input as FILE → Import.
  const song = fileURLToPath(new URL('../../docs/agent-chat/tidal-atlas.wubl.json', import.meta.url));
  await page.locator('input[type=file][accept*=".zip"]').setInputFiles(song);
  await page.waitForFunction(() => {
    const s = window.__wubl;
    return s.project.name === 'TIDAL ATLAS' && s.devices.length === 7 && s.devices.every((d) => d.status === 'streaming');
  });
  const atlas = await run('get_timeline', {});
  const atlasRegions = atlas.lanes.flatMap((lane) => lane.regions);
  assert.equal(atlasRegions.length, 45);
  assert.ok(atlasRegions.every((r) => r.independent));
  assert.equal(atlasRegions[0].end_bar, 193);
  assert.equal(atlas.tempo.filter((point) => point.ramp_bars === 6).length, 6);
  console.log('PASS  Tidal Atlas opens with 7 instruments, 45 independent regions and 6 tempo ramps');
  if (process.env.WUBL_SHOTS === '1') {
    await page.setViewportSize({ width: 1728, height: 980 });
    await page.evaluate(() => localStorage.setItem('wubl.bottomH', '365'));
    await page.waitForFunction(() => window.__wubl.saveState === 'saved');
    await page.goto(url);
    await page.waitForFunction(() => window.__wubl?.project.name === 'TIDAL ATLAS');
    await page.evaluate((id) => {
      const s = window.__wubl;
      s.usePreset('ARRANGE');
      s.selectRegion(1, id);
      s.seek(0);
      s.timelineZoom.trackH = 64;
      s.setLayout((l) => ({ ...l, left: { open: false }, right: { open: false, view: null }, bottom: { ...l.bottom, open: true, view: 'roll' } }));
    }, atlas.lanes[1].regions[0].region);
    await page.getByRole('button', { name: 'Edit 6/8 at bar 1' }).waitFor();
    await page.locator('[data-zoom-out-x]').click();
    await page.mouse.move(3, 968);
    await page.locator('.roll').waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => window.__wubl.status !== 'loading modules' &&
      window.__wubl.devices.length === 7 && window.__wubl.devices.every((d) => d.status === 'streaming'));
    await page.screenshot({ path: 'docs/screenshots/compound-arrangement.png', animations: 'disabled' });
  }
} finally {
  await browser?.close();
  await server?.close();
}

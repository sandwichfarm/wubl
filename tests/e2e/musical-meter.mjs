import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const url = process.env.WUBL_TEST_URL ?? 'http://127.0.0.1:4317';
const server = process.env.WUBL_TEST_URL ? null : spawn('pnpm', ['--filter', '@wubl/studio', 'preview'], { stdio: 'ignore' });
let browser;

try {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url)).ok) break; } catch { /* wait for preview */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
  await page.addInitScript(() => {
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

  async function run(tool, input) {
    const raw = await page.evaluate(([tool, input]) => window.testTools.get(`wubl_${tool}`).execute(input), [tool, input]);
    const result = JSON.parse(raw);
    assert.ok(!result.error, `${tool}: ${raw}`);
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
} finally {
  await browser?.close();
  server?.kill();
}

import assert from 'node:assert/strict';
import { brief } from './monitor-brief.mjs';
import { bench, configure as configureTools } from './monitor-bench.mjs';
import { pushControls, unavailableControls } from './monitor-push.mjs';
import { virtualPorts } from '../../e2e/push-ports.mjs';

export async function configure(page) {
  await page.addInitScript(virtualPorts);
  await configureTools(page);
}

async function discardMeterEdit(page) {
  await page.keyboard.press('2');
  const toggle = page.getByTitle('Edit the time signature at the cue');
  await toggle.click();
  const meter = page.getByRole('form', { name: 'Time signature' });
  const beats = meter.getByLabel('Beats');
  const original = await beats.inputValue();
  await beats.fill(original === '7' ? '3' : '7');
  await beats.blur();
  await page.keyboard.press('1');
  await page.locator('.gv').waitFor();
  await page.keyboard.press('2');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await toggle.click();
  assert.equal(await beats.inputValue(), original);
  await meter.getByRole('button', { name: 'Close meter editor' }).click();
}

async function reloadStoppedModule(page) {
  const id = await page.evaluate(() => {
    const s = window.__wubl;
    s.select({ track: 1, module: 0, page: 0 });
    s.setLayout(l => ({ ...l, bottom: { open: true, view: 'chain', max: false } }));
    s.focus = 'bottom';
    return s.selectedTrack.instrument.id;
  });
  const running = () => page.waitForFunction(id => window.__wubl.studio.healthOf(id).state === 'running', id);
  await running();
  // The chain handles left and right but leaves parameter page navigation to Studio.
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => window.__wubl.page), 1);
  // Unsupported encoding leaves a module stopped until a musician explicitly retries.
  await page.evaluate(id => {
    const studio = window.__wubl.studio;
    studio.stopDevice(studio.devices.get(id), 'no common encoding');
  }, id);
  const chain = page.getByRole('region', { name: 'Module chain' });
  assert.match(await chain.locator('.stopped').textContent(), /no common encoding/);
  await chain.getByRole('button', { name: 'RELOAD', exact: true }).click();
  await running();
  assert.equal(await chain.locator('.stopped').count(), 0);
  assert.equal(await page.evaluate(() => window.__wubl.selectedTrack.instrument.id), id);
}

async function settings(page) {
  await page.locator('[data-settings-open]').click();
  const box = page.locator('[data-settings]');
  await box.locator('[data-settings-section="keys"]').click();
  const octave = box.locator('[data-setting-row="keys.octave"] input');
  await octave.fill('6');
  await octave.press('Enter');
  assert.equal(await page.evaluate(() => window.__wubl.octave), 6);
  await box.locator('[data-settings-reset]').click();
  assert.equal(await octave.inputValue(), '4');
  assert.equal(await page.evaluate(() => window.__wubl.octave), 4);

  await box.locator('[data-settings-section="sound"]').click();
  const usd = box.locator('[data-setting-row="sound.max_cost_per_request"]').getByLabel('USD');
  for (const [input, amount] of [['1.25', 1.25], ['-2', 0]]) {
    await usd.fill(input);
    await usd.blur();
    assert.equal(await page.evaluate(() => window.__wubl.sound.settings.max_cost_per_request.USD), amount);
  }
  const filter = box.locator('[data-settings-filter]');
  await filter.fill('zzzz-unmatched');
  assert.equal(await box.locator('[data-setting-row]').count(), 0);
  assert.match(await box.innerText(), /No setting matches/);
  await filter.press('Escape');
  assert.equal(await filter.inputValue(), '');

  const file = box.locator('input[type="file"]');
  await file.setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await page.waitForFunction(() => window.__wubl.status.startsWith('could not import:'));
  assert.equal(await file.inputValue(), '', 'The rejected file can be picked again');
  await page.keyboard.press('Escape');
  await box.waitFor({ state: 'hidden' });
}

async function encoders(page, deck) {
  const dials = deck.getByRole('slider');
  await dials.nth(3).waitFor();
  for (let i = 0; i < 4; i++) {
    const dial = dials.nth(i);
    const old = Number(await dial.getAttribute('aria-valuenow'));
    const min = Number(await dial.getAttribute('aria-valuemin'));
    const max = Number(await dial.getAttribute('aria-valuemax'));
    await dial.press(old < (min + max) / 2 ? 'ArrowUp' : 'ArrowDown');
    const value = Number(await dial.getAttribute('aria-valuenow'));
    assert.notEqual(value, old, await dial.getAttribute('aria-label'));
    const stored = await page.evaluate(index => {
      const s = window.__wubl;
      const t = s.selectedTrack;
      if (index < 2) return index === 0 ? t.volume : t.pan;
      return t.instrument.params[s.hello(t.instrument).pages[0].params[index - 2]];
    }, i);
    assert.equal(stored, value);
  }
}

async function deckControls(page) {
  const tempo = await page.evaluate(() => {
    const s = window.__wubl;
    s.track = 1;
    s.scene = 0;
    s.deviceSlot = 0;
    s.page = 0;
    s.setLayout(l => ({ ...l, bottom: { open: true, view: 'deck', max: false } }));
    return s.project.bpm;
  });
  const deck = page.locator('[aria-label="Deck"]');
  const bpm = deck.locator('button.bpm');
  await bpm.dispatchEvent('wheel', { deltaY: -10 });
  await bpm.dispatchEvent('wheel', { deltaY: 10, shiftKey: true });
  await deck.getByRole('button', { name: 'TAP' }).click();
  assert.equal(await page.evaluate(() => window.__wubl.project.bpm), tempo + 0.9);
  await encoders(page, deck);
  for (const [button, flag] of [['[aria-label="Record"]', 'rec'], ['[data-setting="audio.metronome"]', 'metronome']]) {
    const key = deck.locator(button);
    const was = await key.getAttribute('aria-pressed') === 'true';
    for (const expected of [!was, was]) {
      await key.click();
      assert.equal(await page.evaluate(name => window.__wubl[name], flag), expected);
      assert.equal(await key.getAttribute('aria-pressed'), String(expected));
    }
  }
  const empty = deck.locator('[aria-label$=": slot empty"]').last();
  await empty.click();
  assert.equal(await page.evaluate(() => window.__wubl.selectedClip), null);
  const pad = deck.locator('[aria-label^="Launch "]').first();
  await pad.click();
  await page.waitForFunction(() => window.__wubl.tracks[0].slot === 0);
  assert.equal(await page.evaluate(() => window.__wubl.track), 0);
  await deck.locator('[aria-label^="Stop "]').first().click();
  await page.waitForFunction(() => window.__wubl.tracks[0].slot === null);
  if (await page.evaluate(() => window.__wubl.playing)) await deck.locator('[aria-label="Stop"]').click();
  await deck.locator('[aria-label="Play"]').click();
  await page.waitForFunction(() => window.__wubl.playing);
  await deck.locator('[aria-label="Stop"]').click();
  await page.waitForFunction(() => !window.__wubl.playing);
}

async function diagnostics(page) {
  const load = page.locator('[aria-controls="performance-panel"]');
  const panel = page.locator('#performance-panel');
  await load.click();
  const close = panel.getByRole('button', { name: 'Close performance panel' });
  assert.ok(await close.evaluate(el => document.activeElement === el));
  const quality = panel.getByRole('checkbox');
  const was = await quality.isChecked();
  for (const enabled of [!was, was]) {
    await quality.setChecked(enabled);
    assert.equal(await page.evaluate(() => window.__wubl.studio.performanceReport.adaptiveQuality), enabled);
  }
  await page.evaluate(() => localStorage.removeItem('wubl:audio-calibration'));
  await panel.getByRole('button', { name: 'RECALIBRATE' }).click();
  await page.waitForFunction(() => window.__wubl.studio.performanceReport.calibration === 'ready'
    && JSON.parse(localStorage.getItem('wubl:audio-calibration'))?.measurement.poly > 0);
  await diagnosticRows(panel);
  await stableFreeze(page, panel);
  await page.keyboard.press('Escape');
  assert.ok(await load.evaluate(el => document.activeElement === el));
  await load.click();
  await load.click();
  assert.ok(await panel.isHidden());
  await load.click();
  await close.click();
  assert.equal(await load.getAttribute('aria-expanded'), 'false');
}

// Inject diagnostic snapshots into the view for pressure conditions that a
// muted browser cannot reliably reproduce. No device is opened or replaced.
async function diagnosticRows(panel) {
  const state = await panel.evaluate(async el => {
    const s = window.__wubl;
    const audio = s.studio.audio;
    const original = audio.native;
    const report = s.studio.performanceReport;
    const row = name => [...el.querySelectorAll('dt')].find(dt => dt.textContent === name)?.nextElementSibling.textContent;
    const show = async snapshot => { s.performance = snapshot; await Promise.resolve(); };
    try {
      await show(null);
      const waiting = el.textContent;
      audio.native = true;
      await show({ ...report, active: true, callbackMs: 1.234, callbackBudgetShare: 0.62,
        overBudgetCallbacks: 1, liveSidechain: 'pending' });
      const native = { callback: row('Callback p99'), gaps: row('Input gaps'), note: el.textContent };
      await show(null);
      audio.native = original;
      await show({ ...report, active: true, calibration: 'ready', load: 1.28, headroom: 0, stalled: true,
        mainThread: 0.12, replyP99: 2.45, marginP5: 1.06, reduced: 2,
        liveSidechain: { underflows: 3, overflows: 2 }, browserOutput: { underruns: 2, underrunMs: 8.5 } });
      const meter = el.querySelector('[role="meter"]');
      return { waiting, native, note: el.textContent, gaps: row('Input gaps'), clock: row('Clock work'),
        status: el.querySelector('[role="status"]').textContent, margin: row('Margin p5'),
        load: meter.getAttribute('aria-valuenow'), estimate: meter.getAttribute('aria-valuetext') };
    } finally {
      audio.native = original;
      s.performance = report;
    }
  });
  assert.match(state.waiting, /Waiting for playback diagnostics/);
  assert.match(state.native.callback, /^1\.23 ms\s*·\s*62%$/);
  assert.equal(state.native.gaps, 'arming');
  assert.match(state.native.note, /1 native callback exceeded/);
  assert.equal(state.load, '100');
  assert.equal(state.estimate, '128%');
  assert.equal(state.gaps, '5');
  assert.equal(state.clock, '12%');
  assert.equal(state.margin, '1.1 ms');
  assert.match(state.status, /overdue audio block/);
  assert.match(state.note, /2 output underruns \(8.5 ms\)/);
  assert.match(state.note, /2 modules currently reduced/);
}

async function stableFreeze(page, panel) {
  const [first, second] = await page.evaluate(() => {
    const s = window.__wubl;
    // Both ranked tracks play the verse. Keep the freeze and the subsequent
    // objective render to one bar of the demo.
    s.editArrangement(a => ({ ...a, lanes: a.lanes.map(() => []), markers: [],
      loop: { startTick: 0, endTick: s.meter.tick(2), on: true } }));
    s.placeScene(1, 0, 1);
    const tracks = [{ track: 0, ms: 1.1 }, { track: 1, ms: 0.9 }];
    s.performance = { ...s.studio.performanceReport, active: true, tracks };
    // Keep the 250 ms poll deterministic while the pointer moves.
    Object.defineProperty(s.studio, 'performanceReport', { configurable: true, get: () => s.performance });
    return tracks.map(({ track }) => s.project.tracks[track].name);
  });
  const freeze = panel.getByRole('button', { name: /^FREEZE / });
  try {
    await freeze.hover();
    assert.equal((await freeze.innerText()).trim(), 'FREEZE ' + first);
    await page.evaluate(() => {
      const s = window.__wubl;
      s.performance = { ...s.performance, tracks: [{ track: 1, ms: 1.4 }, { track: 0, ms: 0.7 }] };
    });
    const costs = panel.locator('.costs div').first();
    assert.match(await costs.innerText(), /1.40 ms/);
    assert.ok((await costs.innerText()).includes(second));
    assert.equal((await freeze.innerText()).trim(), 'FREEZE ' + first, 'hover holds the original target');
    await freeze.click();
    await panel.getByRole('button', { name: /^FREEZING/ }).waitFor({ state: 'hidden' });
    const frozen = await page.evaluate(() => window.__wubl.project.tracks.map(t => !!t.frozen));
    assert.deepEqual(frozen.slice(0, 2), [true, false], await page.evaluate(() => window.__wubl.status));
    assert.ok(await page.evaluate(() => window.__wubl.unfreeze(0)));
  } finally {
    await page.evaluate(() => {
      const s = window.__wubl;
      delete s.studio.performanceReport;
      s.performance = s.studio.performanceReport;
    });
  }
}

export async function exercise(page) {
  await settings(page);
  await discardMeterEdit(page);
  await reloadStoppedModule(page);
  await deckControls(page);
  await diagnostics(page);
  await brief(page);
  await bench(page);
  await pushControls(page);
  await unavailableControls(page);
}

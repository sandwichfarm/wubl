import assert from 'node:assert/strict';

async function recordTilt(page, stage) {
  // Only Studio receives readings. Observe the timestamp on the existing recording callback.
  await page.evaluate(() => {
    window.DeviceOrientationEvent = class extends Event {
      beta = 35;
      gamma = 10;
    };
    delete window.DeviceMotionEvent;
    const studio = window.__wubl.studio;
    const write = studio.onTorusGesture;
    studio.onTorusGesture = (...args) => {
      if (args[3] !== undefined) {
        window.tiltFrame = args[3];
        studio.onTorusGesture = write;
      }
      write(...args);
    };
  });
  const button = stage.getByTestId('gyro-toggle');
  await button.click();
  await page.getByRole('button', { name: 'Allow tilt' }).click();
  await stage.waitForFunction(() => window.__torus.getGyroState() === 'on');
  const [before, after] = await page.evaluate(() => {
    const studio = window.__wubl.studio;
    const first = studio.audibleFrame;
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation'));
    return [first, studio.audibleFrame];
  });
  await page.waitForFunction(() => window.__wubl.selectedClip.torus.events.some(e =>
    e.action === 'scene' && e.tick > 0 && e.scene.gz < -2));
  const recorded = await page.evaluate(() => window.tiltFrame);
  assert(recorded >= before && recorded <= after, 'sample carries the original audible frame');
  await button.click();
  await stage.waitForFunction(() => window.__torus.getGyroState() === 'off');
}

/** Called by torus.mjs with the same muted browser and built studio. */
export async function checkSequence(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(18000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('request', req => {
    if (/^(https?|wss?):/.test(req.url()) && req.frame().parentFrame()) errors.push(req.url());
  });
  const ev = fn => page.evaluate(fn);
  const events = () => ev(() => window.__wubl.selectedClip.torus.events);
  const editor = page.locator('[data-torus-editor]');
  const press = name => editor.getByRole('button', { name, exact: true }).click();
  const pad = (r, s) => editor.locator('[data-torus-step="' + r + ':' + s + '"]');
  const field = name => editor.getByLabel(name, { exact: true });
  const set = async (name, value) => {
    await field(name).fill(String(value));
    await field(name).press('Tab');
  };
  await page.goto(url + '?starter');
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every(d => d.status === 'streaming'));
  await ev(() => {
    const s = window.__wubl;
    if (s.playing) s.togglePlay();
    s.track = 4;
    s.scene = 1;
    while (s.selectedTrack.effects.length) s.removeDevice(4, 1);
    s.addDevice('torus', 4);
    s.edit(p => ({ ...p, tracks: p.tracks.map((t, i) => ({ ...t, solo: i === 4, mute: false })) }));
    s.setLayout(l => ({ ...l, bottom: { open: true, view: 'steps', max: false } }));
  });
  await page.waitForFunction(() => window.__wubl.devices.some(d => d.kind === 'torus' && d.status === 'streaming'));
  await pad(0, 0).click();
  await pad(1, 4).click();
  await pad(2, 8).click();
  await field('Voice').selectOption('bass');
  await set('Speed X', 2);
  await set('Size', 1.25);
  await set('Vol %', 60);
  await press('PIN');
  assert.deepEqual((await events()).map(e => e.tick), [0, 960, 1920]);
  const cube = (await events())[2].body;
  assert.deepEqual([cube.shape, cube.vx, cube.instrument, cube.scale, cube.volume, cube.pinned], ['box', 2, 'bass', 1.25, 0.6, true]);
  await page.locator('.bottom').getByText('TRACKER', { exact: true }).click();
  await editor.locator('[data-torus-row="8"]').click();
  await set('Tick', 1937);
  assert.equal((await events())[2].tick, 1937);
  await press('QUANT 1/16');
  assert.equal((await events())[2].tick, 1920);
  await ev(() => window.__wubl.undo());
  assert.equal((await events())[2].tick, 1937);
  await ev(() => window.__wubl.redo());
  await page.locator('.bottom').getByText('STEPS', { exact: true }).click();
  await press('free');
  assert.equal(await ev(() => window.__wubl.selectedClip.torus.mode), 'free');
  await press('reset');

  // Never open the stage for the first two bounces. No rAF or user gesture
  // inside the frame may be necessary for a sequenced clip to sound.
  const bounce = () => ev(async () => {
    const wav = await window.__wubl.studio.exportWav([{ row: 1, bars: 1 }], 0.1);
    const bytes = await wav.arrayBuffer();
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))];
    const peak = new Int16Array(bytes, 44).reduce((m, n) => Math.max(m, Math.abs(n)), 0);
    return { hash, peak };
  });
  const a = await bounce();
  assert.ok(a.peak > 100);
  assert.deepEqual(await bounce(), a);
  console.log('PASS  Torus steps, tracker timing, quantize, undo and identical headless stereo bounces');

  await press('STAGE ↗');
  const id = await ev(() => window.__wubl.selectedTrack.instrument.id);
  const stage = await (await page.locator('iframe[data-instance="' + id + '"]').elementHandle()).contentFrame();
  await stage.waitForFunction(() => window.__torus?.ready);
  await press('▶ LAUNCH');
  await stage.waitForFunction(() => window.__torus.getBodies().length === 3);
  assert.equal(await stage.evaluate(() => window.__torus.snapshotSetup().probes[2].instrument), 'bass');
  await page.waitForFunction(() => window.__wubl.meters.peaks[4] > 0.005);
  await stage.waitForFunction(() => window.__torus.getBodies().length === 1);
  await ev(() => window.__wubl.togglePlay());
  await stage.waitForFunction(() => window.__torus.getBodies().length === 0);

  // An unrecorded stage edit makes a repeat visible even if the body count
  // stays the same. Free would restore the original voice at the next spawn.
  await press('once');
  await page.locator('.bottom').getByText('TRACKER', { exact: true }).click();
  assert.equal(await editor.getByRole('button', { name: 'once', exact: true }).getAttribute('aria-pressed'), 'true');
  await press('▶ LAUNCH');
  await stage.waitForFunction(() => window.__torus.getBodies().length === 3);
  await stage.getByTestId('voice-bell').click();
  await stage.waitForFunction(() => window.__torus.snapshotSetup()?.probes[0]?.instrument === 'bell');
  await editor.getByText('MOTION ONLY').waitFor();
  await page.waitForFunction(() => window.__wubl.tick > 7680 && window.__wubl.meters.peaks[4] > 0.005);
  assert.equal(await stage.evaluate(() => window.__torus.snapshotSetup().probes[0].instrument), 'bell');
  assert.equal(await editor.locator('[data-torus-row].now').count(), 0);
  await ev(() => window.__wubl.togglePlay());
  await stage.waitForFunction(() => window.__torus.getBodies().length === 0);
  await press('▶ LAUNCH');
  await stage.waitForFunction(() => window.__torus.snapshotSetup()?.probes[0]?.instrument === 'glass');
  await ev(() => window.__wubl.togglePlay());
  await stage.waitForFunction(() => window.__torus.getBodies().length === 0);
  await page.locator('.bottom').getByText('STEPS', { exact: true }).click();
  console.log('PASS  Once keeps the live voice and audio across two wraps, then rearms on relaunch');

  await stage.getByTestId('add-sphere').click();
  await stage.getByTestId('add-box').click();
  await press('▣ CAPTURE');
  await page.waitForFunction(() => window.__wubl.selectedClip.torus.events.some(e => e.action === 'snapshot'));
  const snap = (await events()).find(e => e.action === 'snapshot');
  assert.equal(snap.bodies.length, 2);
  assert.ok(snap.bodies.every(b => Number.isFinite(b.vy)));
  await ev(() => { window.__wubl.scene = 2; window.__wubl.setClip(4, 2, null); });
  await field('Clip length in bars').selectOption('4');
  await press('● REC');
  await page.waitForFunction(() => window.__wubl.tracks[4].slot === 2 && window.__wubl.tracks[4].progress > 0.04);
  await stage.getByTestId('add-triangle').click();
  await stage.getByTestId('voice-bell').click();
  await stage.getByTestId('size-up').click();
  await stage.getByTestId('spin-lock').click();
  await page.waitForFunction(() => window.__wubl.selectedClip.torus?.events.some(e => e.action === 'scene'));
  await recordTilt(page, stage);
  await press('● END REC');
  await ev(() => window.__wubl.togglePlay());
  const take = await events();
  assert.doesNotMatch(JSON.stringify(take), /beta|gamma|requestPermission|tiltFrame/);
  assert.equal(take[0].action, 'snapshot');
  assert.ok(take.some(e => e.tick > 0 && e.action === 'spawn' && e.body.shape === 'triangle'));
  assert.ok(take.some(e => e.action === 'edit' && e.body.instrument === 'bell' && e.body.scale > 1));
  await press('▶ LAUNCH');
  await stage.waitForFunction(() => window.__torus.snapshotSetup()?.probes[2]?.instrument === 'bell');
  assert.deepEqual(await events(), take);
  await ev(() => window.__wubl.togglePlay());
  await page.waitForTimeout(800);
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.some(d => d.kind === 'torus' && d.status === 'streaming'));
  assert.equal(await ev(() => window.__wubl.project.tracks[4].slots[1].torus.once), true);
  assert.deepEqual(await ev(() => window.__wubl.project.tracks[4].slots[2].torus.events), take);
  assert.deepEqual(errors, []);
  console.log('PASS  Torus stage follows the loop, snapshots, live REC, replay without feedback, save and reload');
  await page.close();
}

import assert from 'node:assert/strict';

// Reload the same song with a simulated desktop bridge. Exercise the native
// adapter's real event handler, without touching an audio or MIDI device.
function simulatedBridge() {
  if (self !== top) return;
  const engine = window.testEngine = { restarts: 0, sent: [] };
  window.wublAudio = {
    async start(receive) { engine.emit = receive; return 'simulated'; },
    send(command) { engine.sent.push(command.t); },
    async input() { throw Error('Unexpected input request'); },
    async restart() { engine.restarts++; return true; },
  };
}

async function retry(page, button, attempt) {
  const banner = page.locator('[data-audio-off-banner]');
  const status = page.locator('[data-audio-off]');
  const restarting = page.locator('[data-audio-restarting]');
  await page.evaluate(() => window.testEngine.emit({ t: 'error', message: 'Output engine disconnected' }));
  assert.match(await banner.innerText(), /AUDIO IS OFF.*Output engine disconnected/);
  assert.match(await status.getAttribute('title'), /Output engine disconnected/);
  assert.equal(await page.locator('[data-no-output-banner]').count(), 0);
  await button.click();
  await restarting.waitFor();
  assert.equal(await page.evaluate(() => window.testEngine.restarts), attempt);
  assert.equal(await banner.count(), 0);
  assert.equal(await status.count(), 0);
  const sent = await page.evaluate(() => {
    const { emit, sent } = window.testEngine;
    const before = sent.length;
    emit({ t: 'restarted', message: 'Output restored', driver: 'simulated', frame: 0 });
    return sent.slice(before);
  });
  assert.ok(sent.includes('gains') && sent.includes('quiet'), 'recovery restores the mix and playback horizon');
  await page.locator('footer').getByText('TEST CLOCK', { exact: true }).waitFor();
  assert.equal(await restarting.count(), 0);
  assert.equal(await page.evaluate(() => window.__wubl.studio.audioRestarts), attempt);
}

export async function audioRecovery(page) {
  await page.waitForFunction(() => window.__wubl.saveState === 'saved');
  const project = await page.evaluate(() => localStorage.getItem('wubl.openProject'));
  assert.ok(project);
  await page.addInitScript(simulatedBridge);
  await page.reload();
  await page.locator('footer').getByText('TEST CLOCK', { exact: true }).waitFor();
  const missing = page.locator('[data-no-output-banner]');
  await page.evaluate(() => window.testEngine.emit({ t: 'output', output: { id: null, name: '' } }));
  assert.match(await missing.innerText(), /NO SOUND OUTPUT/);
  assert.equal(await page.evaluate(() => window.__wubl.audioRunning), true);
  await retry(page, page.locator('[data-audio-off-banner] button'), 1);
  await missing.waitFor();
  await page.evaluate(() => window.testEngine.emit({ t: 'output', output: { id: 'default', name: 'Speakers' } }));
  await missing.waitFor({ state: 'detached' });
  await retry(page, page.locator('[data-audio-off]'), 2);
  assert.equal(await missing.count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('wubl.openProject')), project);
}

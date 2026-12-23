import assert from 'node:assert/strict';

async function openPush(page) {
  await page.locator('[data-midi-chip]').click();
  await page.locator('[data-push-open]').click();
  return page.getByRole('dialog', { name: 'Ableton Push' });
}

async function unplugPorts(page, panel) {
  await panel.locator('[data-push-scan]').click();
  await panel.locator('[data-push-input]').selectOption('p2');
  const connect = panel.locator('[data-push-connect]');
  assert.ok(await connect.isEnabled());
  await page.evaluate(() => {
    const access = window.rig.access;
    const port = access.outputs.get('p2');
    port.state = 'disconnected';
    access.onstatechange({ port });
  });
  const output = panel.locator('[data-push-output]');
  assert.ok(await output.isDisabled());
  assert.match(await output.innerText(), /No matching output/);
  assert.ok(await connect.isDisabled());
  await page.evaluate(() => {
    for (const id of window.rig.access.inputs.keys()) window.rig.cable(id, false);
  });
  assert.match(await panel.getByRole('status').textContent(), /No Push inputs found/);
  assert.equal(await connect.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.rig.writes), []);
}

export async function pushControls(page) {
  const panel = await openPush(page);
  await unplugPorts(page, panel);
  await panel.locator('[data-push-virtual="push2"]').click();
  const tempo = panel.locator('[data-encoder="14"]');
  const bpm = () => page.evaluate(() => window.__wubl.project.bpm);
  const before = await bpm();
  await tempo.dispatchEvent('wheel', { shiftKey: true, deltaY: -10 });
  assert.equal(await bpm(), Math.round(before * 10 + 1) / 10);
  await tempo.dispatchEvent('wheel', { shiftKey: true, deltaY: 10 });
  assert.equal(await bpm(), before);
  await panel.locator('[data-push-3d]').click();
  await page.waitForFunction(() => window.__push3d?.stats.draws > 0);
  await stripAndZoom(page);
  await panel.locator('[data-push-3d]').click();
  await panel.getByRole('button', { name: 'Close Push' }).click();
}

async function stripAndZoom(page) {
  const strip = await page.evaluate(() => window.__push3d.locate('strip', 0));
  const velocity = () => page.evaluate(() => window.__wubl.velocity);
  await page.mouse.move(strip.x, strip.y);
  await page.mouse.down();
  const centre = await velocity();
  // The camera projects the control top just above the touch plane.
  assert.ok(Math.abs(Math.round(centre * 100) - 50) <= 1);
  await page.mouse.move(strip.x, 0);
  assert.equal(await velocity(), 1);
  await page.mouse.move(strip.x, page.viewportSize().height - 1);
  await page.mouse.up();
  assert.equal(await velocity(), 0.05);
  const span = () => page.evaluate(() => {
    const p = window.__push3d.locate('pad', 92);
    const q = window.__push3d.locate('pad', 99);
    return Math.hypot(p.x - q.x, p.y - q.y);
  });
  const before = await span();
  await page.locator('[data-push-scene] canvas').dispatchEvent('wheel', {
    clientX: strip.x, clientY: strip.y, deltaY: -60,
  });
  assert.ok(await span() > before);
  assert.equal(await velocity(), 0.05);
}

export async function unavailableControls(page) {
  // Reload without browser model tools or WebGL. The flat controller stays usable.
  await page.evaluate(() => sessionStorage.setItem('without-webmcp', '1'));
  await page.addInitScript(() => {
    if (self !== top) return;
    const canvas = HTMLCanvasElement.prototype;
    const original = canvas.getContext;
    canvas.getContext = function (type, options) {
      return type === 'webgl2' ? null : original.call(this, type, options);
    };
  });
  await page.reload();
  await page.locator('[data-settings-open]').click();
  const box = page.locator('[data-settings]');
  await box.locator('[data-settings-section="connect"]').click();
  assert.match(await box.innerText(), /WebMCP needs a browser that offers it/);
  assert.equal(await box.locator('[data-setting-row]').count(), 0);
  await box.getByRole('button', { name: 'Close settings' }).click();
  const panel = await openPush(page);
  await panel.locator('[data-push-virtual="push2"]').click();
  await panel.locator('[data-push-3d]').click();
  await panel.getByRole('button', { name: 'BACK TO 2D' }).click();
  assert.equal(await panel.locator('[data-pad]').count(), 64);
  assert.equal(await panel.locator('[data-push-3d]').getAttribute('aria-pressed'), 'false');
}

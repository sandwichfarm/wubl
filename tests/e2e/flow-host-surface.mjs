import assert from 'node:assert/strict';

/** A real production host and the exact compiled registry bytes. No companion document. */
async function open({ id, metered }) {
  const { DeviceHost, BUNDLED_WASM, BUNDLED_WASM_PINS, configure } = window.surfaceFixture;
  const host = new DeviceHost(document.querySelector('main'));
  const { wasm, hash } = BUNDLED_WASM[id];
  const options = { title: id, hash, protocol: 'flow' };
  if (!metered) options.applicationPin = BUNDLED_WASM_PINS[id];
  const handle = await host.mount(id, wasm, options);
  const messages = [];
  const failures = [];
  handle.onClosed(reason => failures.push(reason));
  handle.onMessage(value => messages.push(value));
  window.surfaceRun = { host, handle, messages, failures };
  const declared = messages[0];
  if (declared?.type !== 'hello') throw new Error('Surface preceded the declaration');
  if (handle.frame || document.querySelector('iframe')) throw new Error('Unexpected companion iframe');
  if (handle.surface && handle.surface.width !== 1) throw new Error('Allocated before configuration');
  handle.send(configure);
  return { projection: handle.projection, declared: declared.surface ?? null, ownsCanvas: !!handle.surface };
}

async function waitReady(page) {
  await page.waitForFunction(() => {
    const { handle, messages, failures } = window.surfaceRun;
    if (failures.length) throw new Error(failures[0]);
    return messages[1]?.type === 'ready' && (!handle.surface || handle.surface.width > 1);
  });
}

async function close(page) {
  const state = await page.evaluate(() => {
    const { host, handle, failures, messages } = window.surfaceRun;
    handle.close();
    host.dispose();
    delete window.surfaceRun;
    return { leaks: document.querySelector('main').children.length, failures, types: messages.map(m => m.type) };
  });
  assert.equal(state.leaks, 0);
  assert.deepEqual(state.failures, []);
  return state.types;
}

async function drag(page, canvas) {
  const box = await canvas.boundingBox();
  assert.equal(box.width, 640);
  assert.equal(box.height, 240);
  await page.mouse.move(box.x + 160, box.y + 180);
  await page.mouse.down();
  await page.waitForFunction(() => {
    const c = document.querySelector('canvas');
    const rgba = c.getContext('2d').getImageData(32, 432, 320, 48).data;
    return rgba.some((v, i) => i % 4 === 0 && v > 150);
  });
  assert(await canvas.evaluate(c => document.activeElement === c));
  await page.mouse.move(box.x + 320, box.y + 120);
  await page.mouse.up();
  await page.waitForFunction(() => window.surfaceRun.messages.length === 4);
  const edits = await page.evaluate(() => window.surfaceRun.messages.slice(2));
  assert.deepEqual(edits.map(e => e.id), ['cutoff', 'reso']);
  assert(Math.abs(edits[0].value - 420 * 200 ** 0.25) < 0.01);
  assert(Math.abs(edits[1].value - 0.95) < 1e-6);
}

async function scheduledControls(page, canvas) {
  // A proposal does not change the patch until the host sends the timed edit.
  await canvas.press('ArrowUp');
  await page.waitForFunction(() => window.surfaceRun.messages.length === 5);
  const unscheduled = await page.evaluate(() => window.surfaceRun.messages[4]);
  assert.equal(unscheduled.id, 'reso');
  assert(Math.abs(unscheduled.value - 0.71) < 1e-6);
  await page.evaluate(() => {
    const { clock, events } = window.surfaceFixture;
    const { handle, messages } = window.surfaceRun;
    const changes = messages.slice(2, 4).map(({ id, value }) => ({ kind: 'param', id, value, t: clock.t0 }));
    handle.send({ type: 'render', ...clock, events: [...changes, ...events] });
  });
  await page.waitForFunction(() => {
    const c = document.querySelector('canvas');
    const red = c.getContext('2d').getImageData(1240, 40, 1, 1).data[0];
    return window.surfaceRun.messages[5]?.type === 'block' && red > 135;
  });
  await canvas.press('Shift+ArrowDown');
  await page.waitForFunction(() => window.surfaceRun.messages.length === 7);
  const after = await page.evaluate(() => {
    const { messages } = window.surfaceRun;
    const { t0, pcm } = messages[5];
    return { t0, silent: pcm.subarray(0, 128).every(x => x === 0), sounding: pcm.some(x => x !== 0), edit: messages[6] };
  });
  assert.equal(after.t0, 48000);
  assert(after.silent && after.sounding);
  assert(Math.abs(after.edit.value - 0.949) < 1e-6);
}

async function instrument(page, metered) {
  const info = await page.evaluate(open, { id: 'acid', metered });
  assert.deepEqual(info, { projection: 'wasm', declared: { w: 320, h: 120 }, ownsCanvas: true });
  await waitReady(page);
  const canvas = page.locator('canvas[data-flow-surface]');
  assert.equal(await canvas.getAttribute('aria-label'), 'acid controls');
  const colors = await canvas.evaluate(c => {
    const ctx = c.getContext('2d');
    const color = x => [...ctx.getImageData(x * 4, 4, 1, 1).data];
    Object.assign(c.style, { transformOrigin: '0 0', transform: 'scale(2)' });
    return [color(2), color(40)];
  });
  assert.deepEqual(colors, [[11, 13, 8, 255], [30, 36, 22, 255]]);
  await drag(page, canvas);
  await scheduledControls(page, canvas);
  await canvas.evaluate(c => { c.style.display = 'none'; });
  await page.waitForFunction(() => document.querySelector('canvas').width === 1);
  await canvas.evaluate(c => { c.style.display = ''; c.style.transform = 'scale(0.75)'; });
  await waitReady(page);
  assert.equal((await canvas.boundingBox()).width, 240);
  return close(page);
}

export async function exerciseSurface(page) {
  for (const metered of [false, true]) {
    const trace = await instrument(page, metered);
    assert.deepEqual(trace, ['hello', 'ready', 'param', 'param', 'param', 'block', 'param']);
    const effect = await page.evaluate(open, { id: 'fx-saturate', metered });
    assert.deepEqual(effect, { projection: 'wasm', declared: null, ownsCanvas: false });
    await waitReady(page);
    assert.deepEqual(await close(page), ['hello', 'ready']);
  }
}

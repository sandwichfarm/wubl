import assert from 'node:assert/strict';

async function drag(control, dx, dy) {
  await control.hover();
  const { x, y, width, height } = await control.boundingBox();
  const mouse = control.page().mouse;
  await mouse.down();
  await mouse.move(x + width / 2 + dx, y + height / 2 + dy, { steps: 4 });
  await mouse.up();
}

async function menu(control, name) {
  await control.click({ button: 'right' });
  await control.page().locator('[data-context-menu]').getByRole('menuitem', { name }).click();
}

const value = async control => Number.parseFloat(await control.getAttribute('aria-valuenow'));
const strip = page => page.locator('[data-strip="0"]');
const voice = page => page.locator('section.chain [data-drop-chain="0:0"]');

async function faders(page) {
  const track = strip(page);
  const ret = page.locator('[data-return="A"]');
  const master = page.locator('.mix .ch.master');
  const slider = channel => channel.getByRole('slider');
  const header = channel => channel.locator('.hd');

  for (const channel of [track, ret, master]) {
    const fader = slider(channel);
    await drag(fader, 0, (await fader.boundingBox()).height);
    assert.equal(await value(fader), -70);
    await menu(header(channel), channel === track ? 'Volume to -6 dB' : 'Volume to 0 dB');
    assert.equal(await value(fader), channel === track ? -6 : 0);
  }
  for (const channel of [track, ret]) {
    const pan = channel.locator('.pan');
    await drag(pan, -40, 0);
    assert.equal(await pan.innerText(), 'L20');
    await menu(header(channel), 'Pan to centre');
    assert.equal(await pan.innerText(), 'C');
  }
  const width = ret.getByRole('button', { name: /^Width/ });
  await drag(width, 0, 40);
  assert.equal(await page.evaluate(() => window.__wubl.returnBus(0).width), 0.6);
  await width.dblclick();
  assert.equal(await page.evaluate(() => window.__wubl.returnBus(0).width), undefined);

  // The keyboard wraps from the first track to master, then walks the returns.
  await header(track).click();
  await page.keyboard.press('Shift+ArrowUp');
  assert.equal(await value(slider(track)), -5.9);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown');
  assert.equal(await value(slider(master)), -1);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowUp');
  assert.equal(await value(slider(ret)), 1);
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('[data-return].sel').getAttribute('data-return'), 'B');
  await slider(track).dblclick();
  assert.equal(await value(slider(track)), -6);
}

async function moveEffect(page) {
  const ret = page.locator('[data-return="A"]');
  const effect = strip(page).locator('[data-drop-chain="0:1"]');
  const id = await page.evaluate(() => window.__wubl.project.tracks[0].effects[0].id);
  await effect.dragTo(ret.locator('.hd'));
  assert.equal(await page.evaluate(() => window.__wubl.returnBus(0).effects[0]?.id), id);
  assert.ok(await page.evaluate(id => window.__wubl.project.tracks[0].effects.every(e => e.id !== id), id));
  return id;
}

async function sends(page, id) {
  const send = page.locator('[data-send="0:0"]');
  const stored = () => page.evaluate(() => window.__wubl.project.tracks[0].sends?.[0]);
  await drag(send, 0, -40);
  assert.deepEqual(await stored(), { db: -20 });
  await menu(send, 'Pre-fader');
  await menu(send, 'Send to -6 dB');
  assert.deepEqual(await stored(), { db: -6, pre: true });
  await menu(send, 'Post-fader');
  assert.deepEqual(await stored(), { db: -6 });
  await menu(send, 'Send off');
  assert.equal(await stored(), undefined);

  const ret = page.locator('[data-return="A"]');
  await menu(send, 'Open return A');
  assert.equal(await page.evaluate(() => window.__wubl.selectedDevice.id), id);
  const moved = ret.locator('.mod:not(.free)');
  await menu(moved, 'Bypass');
  assert.equal(await page.evaluate(() => window.__wubl.returnBus(0).effects[0].bypass), true);
  await strip(page).locator('.hd').click();
  assert.equal(await page.evaluate(() => window.__wubl.chain), 0);
  await moved.click();
  assert.equal(await page.evaluate(() => window.__wubl.selectedDevice.id), id);
  await menu(ret.locator('.hd'), 'Clear chain');
  assert.equal(await page.evaluate(() => window.__wubl.returnBus(0).effects.length), 0);

  // Removing the bus removes its routes while preserving the other bus.
  const remaining = await page.evaluate(() => window.__wubl.returnBus(1).id);
  await menu(send, 'Pre-fader');
  await menu(ret.locator('.hd'), 'Remove return');
  assert.equal(await stored(), undefined);
  assert.equal(await page.locator('[data-return]').getAttribute('data-return'), 'A');
  assert.equal(await page.evaluate(() => window.__wubl.returnBus(0).id), remaining);
}

async function encoders(page) {
  const card = voice(page);
  const wave = card.getByRole('slider', { name: 'WAVEFORM' });
  const row = page.locator('[data-midi-target="param:0:0:wave"]');
  await card.locator('.dname').click();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => window.__wubl.deviceSlot), 1);
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.evaluate(() => window.__wubl.deviceSlot), 0);

  await drag(wave, 0, -40);
  assert.equal(await value(row), 40);
  await wave.press('ArrowUp');
  assert.equal(await value(row), 42);
  await wave.press('ArrowLeft');
  assert.equal(await value(row), 40);
  await wave.hover();
  await page.mouse.wheel(0, -100);
  await page.locator('[data-midi-target="param:0:0:wave"][aria-valuenow="41"]').waitFor();
  await wave.dblclick();
  assert.equal(await value(row), 20);

  const bar = row.locator('.bar');
  await drag(bar, (await bar.boundingBox()).width, 0);
  assert.equal(await value(wave), 99);
  await row.hover();
  await page.mouse.wheel(0, 100);
  await card.locator('[role="slider"][aria-valuenow="98"]').waitFor();
  await menu(row, 'Copy value');
  const formant = page.locator('[data-midi-target="param:0:0:formant"]');
  await menu(formant, 'Paste value');
  assert.equal(await value(formant), 98);
  await formant.dblclick();
  assert.equal(await value(formant), 50);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  assert.equal(await value(formant), 53);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await value(wave), 95);
}

async function presets(page) {
  const toggle = page.locator('[data-preset="op1-vocoder"] button.pn');
  await toggle.click();
  const input = page.getByRole('textbox', { name: 'New preset name' });
  await input.fill(' init ');
  await input.press('Enter');
  assert.equal(await input.inputValue(), ' init ');
  assert.equal(await page.evaluate(() => localStorage.getItem('wubl.presets.op1-vocoder')), null);
  await input.fill('bright');
  await input.press('Enter');
  assert.equal(await input.inputValue(), '');
  assert.equal(await toggle.innerText(), 'BRIGHT');
  await toggle.click();
}

async function windows(page) {
  const card = voice(page);
  const windowButton = card.getByRole('button', { name: 'Interface window' });
  const dialog = page.locator('[data-window]');
  const bar = dialog.getByRole('toolbar');
  await menu(strip(page).locator('[data-drop-chain="0:0"]'), 'Open its window');
  const frame = await page.evaluateHandle(() => window.__wubl.studio.frameOf(window.__wubl.selectedDevice.id));
  const initial = await dialog.boundingBox();
  await drag(bar, 60, 40);
  const moved = await dialog.boundingBox();
  assert.equal(moved.x, initial.x + 60);
  assert.equal(moved.y, initial.y + 40);
  await drag(dialog.getByRole('separator', { name: 'Resize' }), 80, 48);
  const enlarged = await dialog.boundingBox();
  assert.ok(enlarged.width > initial.width && enlarged.height > initial.height);
  await menu(bar, 'Fit to the screen');
  assert.deepEqual(await dialog.boundingBox(), initial);

  // The same module frame follows the window and card without a second instance.
  await menu(bar, 'Show it in its chain card');
  await surfaceFocus(page, card.locator('[data-surface-slot]'));
  assert.equal(await dialog.count(), 0);
  await windowButton.click();
  await card.locator('[data-surface-back]').click();
  assert.equal(await dialog.count(), 0);
  await windowButton.click();
  await menu(bar, 'Close');
  assert.equal(await dialog.count(), 0);
  assert.ok(await frame.evaluate(original => original === window.__wubl.studio.frameOf(window.__wubl.selectedDevice.id)));
  await frame.dispose();
  await card.getByRole('button', { name: 'Interface in card' }).click();
  await card.getByRole('slider', { name: 'WAVEFORM' }).waitFor();
}

// Keep a short offline render in flight until the card has ceded focus.
// The selected instrument receives all its original messages on release.
async function surfaceFocus(page, slot) {
  await slot.focus();
  const finish = await page.evaluateHandle(() => {
    const { studio, selectedDevice } = window.__wubl;
    const { handle } = studio.devices.get(selectedDevice.id);
    const send = handle.send;
    const blocks = [];
    handle.send = message => {
      if (message.type === 'render') blocks.push(message);
      else send.call(handle, message);
    };
    const only = new Set([0]);
    const render = studio.renderBuffers({ endTick: 96 }, 0, [{ only, tap: 'post-fader' }], undefined, { isolate: only });
    return async () => {
      handle.send = send;
      for (const message of blocks) handle.send(message);
      return (await render).pcm[0].length;
    };
  });
  const placeholder = slot.locator('[data-render-face]');
  await placeholder.waitFor();
  await page.waitForFunction(() => window.__wubl.studio.frameOf(window.__wubl.selectedDevice.id).inert);
  assert.ok(await placeholder.evaluate(button => button === document.activeElement));
  assert.ok(await finish.evaluate(release => release()) > 0);
  await finish.dispose();
  await page.waitForFunction(() => {
    const s = window.__wubl;
    const id = s.selectedDevice.id;
    const frame = s.studio.frameOf(id);
    return !frame.inert && document.activeElement === (frame.dataset.interactive ? frame : s.slotFor(id).el);
  });
}

async function region(page) {
  await strip(page).locator('[data-drop-chain="0:0"]').click();
  const length = await page.evaluate(() => {
    const s = window.__wubl;
    s.setLayout(layout => ({ ...layout, right: { open: true, view: 'inspect' } }));
    s.placeClip(0, 0, 0, 3840);
    return s.selectedClip.lengthTicks;
  });
  const button = name => page.getByRole('button', { name, exact: true });
  await button('START later').click();
  await button('LENGTH later').click({ modifiers: ['Shift'] });
  await button('OFFSET earlier').click();
  const read = () => page.evaluate(() => {
    const { startTick, lengthTicks, offsetTicks } = window.__wubl.selectedRegion;
    return [startTick, lengthTicks, offsetTicks];
  });
  assert.deepEqual(await read(), [960, 7680, length - 960]);
  await button('START earlier').click({ modifiers: ['Shift'] });
  await button('OFFSET later').click();
  assert.deepEqual(await read(), [0, 7680, 0]);
}

async function sidechain(page) {
  // A saved source can disappear before the module is opened.
  await page.evaluate(() => window.__wubl.editTrack(0, track => ({
    ...track, instrument: { ...track.instrument, sidechain: 'deleted-track' },
  })));
  const ignored = page.getByText(/sidechain source ignored/i);
  await ignored.waitFor();
  const source = id => page.locator('[data-sidechain-picker] [data-sc="' + id + '"]');
  const routed = () => voice(page).locator('[data-card-sc]').getAttribute('data-card-sc');
  assert.ok(await source(0).isDisabled());
  assert.equal(await routed(), 'none');
  await source(1).click();
  assert.equal(await routed(), '1');
  assert.ok(await ignored.isHidden());

  // A retry gets a silent Web Audio stream. No microphone is opened.
  const decision = Promise.withResolvers();
  await page.exposeFunction('firstPermission', () => decision.promise);
  await page.evaluate(() => {
    let first = true;
    navigator.mediaDevices.getUserMedia = async () => {
      if (first) {
        first = false;
        await window.firstPermission();
        throw new DOMException('Denied by fixture', 'NotAllowedError');
      }
      return window.__wubl.studio.ctx.createMediaStreamDestination().stream;
    };
  });
  await source('live').click();
  await page.locator('[data-live-state="pending"]').waitFor();
  decision.resolve();
  await page.locator('[data-live-state="denied"] [data-live-arm]').click();
  const live = page.locator('[data-live-state="on"]');
  await live.waitFor();
  assert.equal(await routed(), 'live');
  await page.waitForFunction(() => window.__wubl.studio.liveStats()?.frames > 0);
  await live.getByRole('button', { name: 'OFF' }).click();
  await page.locator('[data-live-state="off"]').waitFor();
  assert.equal(await page.evaluate(() => window.__wubl.studio.liveStats()), null);
  await source('none').click();
  assert.equal(await routed(), 'none');
}

export async function exercise(page) {
  await page.evaluate(() => {
    const studio = window.__wubl;
    studio.track = 0;
    studio.addDevice('op1-vocoder', 0);
    studio.setSend(0, 0, { db: -70 });
    studio.setLayout(layout => ({
      ...layout, left: { open: false }, centre: { view: 'mix' },
      bottom: { open: true, view: 'chain', max: false }, right: { open: true, view: 'params' },
    }));
  });
  await voice(page).getByRole('slider', { name: 'WAVEFORM' }).waitFor();
  await encoders(page);
  await presets(page);
  await windows(page);
  const effect = await moveEffect(page);
  await faders(page);
  await sends(page, effect);
  await region(page);
  await sidechain(page);
}

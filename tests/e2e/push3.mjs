import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { unpackDisplay } from './push-ports.mjs';

export async function virtualPush3({ page, click, wait, phase, shot }) {
  const press = cc => click(`[data-cc="${cc}"]`);
  const knob = cc => page.locator(`[data-encoder="${cc}"]`);
  const pad = note => page.locator(`[data-pad="${note}"]`);
  const panel = page.locator('[data-push-panel]');
  await click('[data-push-virtual="push3"]');
  await phase('active');
  assert.equal(await page.locator('[data-pad]').count(), 64);
  await knob(70).press('ArrowUp');
  await wait(() => window.__wubl.scene === 1);
  await press(34); // Session on the display
  await press(94);
  await wait(() => {
    const s = window.__wubl;
    return s.playing && s.tracks.slice(0, 4).every(t => t.slot === 1) && Math.max(...s.meters.master) > 0.01;
  });
  await page.locator('[data-pad][data-activity="playing"]').nth(3).waitFor();
  await shot('push3-session');
  await press(85);
  await wait(() => !window.__wubl.playing);

  await press(95); await press(95);
  await wait(() => window.__wubl.track === 2);
  await press(50); await press(110);
  await wait(() => window.__wubl.pushView.frame.lines[0].includes('DEVICE'));
  const before = await page.evaluate(() => JSON.stringify(window.__wubl.project));
  await knob(79).press('Enter');
  await wait(() => window.__wubl.pushView.frame.buttons[111] === 'white');
  await knob(79).press('ArrowDown');
  await wait(() => window.__wubl.selectedTrack.volume === -12.5);
  await press(119);
  await press(111);
  await knob(14).click();
  await wait(() => window.__wubl.pushView.frame.buttons[15] === 'white');
  const box = await knob(14).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 15);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 7);
  await page.mouse.up();
  await wait(() => window.__wubl.project.swing > 0 && window.__wubl.pushView.frame.buttons[15] === 'white');
  await press(119);
  await press(15);
  assert.equal(await page.evaluate(() => JSON.stringify(window.__wubl.project)), before);

  // Three real Chromium touch pointers, two moving in opposite directions.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 3 });
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const finger = async (note, id, force) => {
    const box = await pad(note).boundingBox();
    return { id, force, x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const a = await finger(53, 1, .4), b = await finger(55, 2, .75), c = await finger(57, 3, .6);
  await touch('touchStart', [a]);
  await touch('touchStart', [a, b]);
  await touch('touchStart', [a, b, c]);
  await touch('touchMove', [{ ...a, x: a.x - 33, y: a.y + 27 }, b, { ...c, x: c.x + 40, y: c.y - 32 }]);
  await wait(() => {
    const f = window.__wubl.pushView.frame.fingers;
    return f?.[53]?.bend < -0.5 && f[53].slide < 0 && f[55]?.pressure > 0.7 && f[55].bend === 0 && f[57]?.bend > 0.6 && f[57].slide > 0;
  });
  await wait(() => Math.max(...window.__wubl.meters.master) > 0.001);
  await shot('push3-mpe', true);
  await touch('touchEnd', []);
  await wait(() => !window.__wubl.pushView.frame.fingers);
  await cdp.detach();
  assert.deepEqual(await page.evaluate(() => window.rig.noteEvents.filter(e => e.kind === 'on').map(e => e.note)), [72, 76, 79]);
  assert.equal(await page.evaluate(() => window.rig.noteEvents.filter(e => e.kind === 'off').length), 3);
  assert.ok(await page.evaluate(() => window.rig.noteEvents.some(e => e.kind === 'data' && e.data.note === 79 && e.data.bend > 0.6)));
  assert.equal(await page.evaluate(() => JSON.stringify(window.__wubl.project)), before, 'gestures leave the project untouched');
  await press(65);
  await wait(() => window.__wubl.selectedClip?.name === 'CAPTURE');
  assert.deepEqual(await page.evaluate(() => window.__wubl.selectedClip.notes.map(n => n.pitch).sort()), [72, 76, 79]);
  await press(119);
  assert.equal(await page.evaluate(() => JSON.stringify(window.__wubl.project)), before, 'one undo restores the project');

  await page.setViewportSize({ width: 1180, height: 600 });
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
  await pad(36).hover();
  await page.mouse.down();
  await page.mouse.move(20, 30);
  await wait(() => window.__wubl.pushView.frame.fingers?.[36]?.bend < -1);
  await page.getByRole('button', { name: 'Virtual Push 2' }).press('Enter');
  await page.mouse.up();
  await wait(() => window.__wubl.pushView.model === 'push2');
  assert.ok(await page.evaluate(() => window.rig.noteEvents.at(-1).kind === 'off'));
  assert.deepEqual(await page.evaluate(() => window.rig.writes), []);
}

export async function pairedPush3({ page, click, wait, phase, shot, dir }) {
  const connect = async id => {
    await click('[data-push-scan]');
    await phase('ready');
    await page.locator('[data-push-input]').selectOption(id);
    assert.deepEqual(await page.locator('[data-push-output] option').evaluateAll(l => l.map(o => o.value)), [id]);
    await click('[data-push-connect]');
  };
  const disconnect = async () => { await click('[data-push-disconnect]'); await phase('idle'); };
  const writes = () => page.evaluate(() => window.rig.writes);
  await page.evaluate(() => { window.rig.identity = 'wrong'; });
  await connect('p3');
  await phase('failed');
  assert.deepEqual(await writes(), [['p3',240,126,127,6,1,247]], 'reject a Push 2 reply before switching modes');
  await disconnect();
  await page.evaluate(() => { window.rig.identity = 'ok'; window.rig.writes = []; });
  await connect('user3');
  await phase('active');
  const init = await writes();
  assert.deepEqual(init.slice(0, 3), [
    ['user3',240,126,127,6,1,247],
    ['user3',240,0,33,29,1,1,10,1,247],
    ['user3',240,0,33,29,1,1,31,247],
  ]);
  assert.equal(init.filter(m => m[1] === 144).length, 64);
  assert.equal(init.filter(m => m[1] === 176).length, 71);
  assert.equal(await page.evaluate(() => window.__wubl.pushView.firmware), '1.0.91');
  assert.equal(await page.evaluate(() => window.rig.padMode), 1, 'pairing does not alter pad mode');
  await click('[data-push-mpe]');
  await wait(() => window.rig.padMode === 2 && window.__wubl.pushView.padMode === 'mpe');
  assert.deepEqual((await writes()).filter(w => w[7] === 30 || w[7] === 31).map(w => w[7]), [31, 30, 31]);
  await page.evaluate(() => {
    const r = window.rig;
    r.press('user3', 22); r.press('user3', 50); r.press('user3', 110);
    r.input('p3', 145, 36, 84); r.input('p3', 129, 36, 64); // ignored companion
    r.input('external', 144, 55, 90); r.input('external', 128, 55, 64); // ordinary keyboard
    r.input('user3', 145, 36, 84); r.input('user3', 177, 74, 127); r.input('user3', 225, 0, 80);
    r.input('user3', 129, 36, 64);
  });
  assert.deepEqual(await page.evaluate(() => window.rig.noteEvents.map(e => [e.kind, e.note ?? e.data.note])), [
    ['on', 55], ['off', 55], ['on', 60], ['data', 60], ['data', 60], ['off', 60],
  ]);
  await wait(() => window.__wubl.pushView.frame.lines[0].includes('DEVICE'));
  await page.evaluate(() => {
    const r = window.rig;
    r.input('user3', 145, 36, 90);
    r.input('user3', 177, 74, 96); r.input('user3', 209, 90); r.input('user3', 225, 0, 65);
  });
  await wait(() => window.__wubl.pushView.frame.lines[0].includes('MPE C4  +0.75 st'));
  await click('[data-push-display]');
  await wait(() => window.rig.frames > 0 && window.rig.brightness === 100);
  assert.deepEqual(await page.evaluate(() => window.rig.usb), [[{ vendorId: 0x2982, productId: 0x1969 }], 'open', ['configure', 1], ['claim', 0]]);
  const frame = await page.evaluate(unpackDisplay);
  assert.equal(frame.mismatch, 0, 'every decoded display pixel matches the preview');
  assert.ok(frame.lit > 20000);
  writeFileSync(join(dir, 'push3-usb.png'), Buffer.from(frame.png, 'base64'));
  await shot('push3-connected', true);
  // The first panel pointer and the physical pad can both use member 2.
  await page.locator('[data-pad="38"]').hover();
  await page.mouse.down();
  await page.evaluate(() => window.rig.input('user3', 225, 0, 80));
  await wait(() => {
    const fingers = window.__wubl.pushView.frame.fingers;
    return fingers?.[36]?.bend === 12 && fingers[38]?.bend === 0;
  });
  await page.mouse.up();
  await wait(() => Object.keys(window.__wubl.pushView.frame.fingers ?? {}).join() === '36');
  await page.evaluate(() => window.rig.input('user3', 129, 36, 64));
  await page.keyboard.press('Escape');
  await page.locator('[data-push-panel]').waitFor({ state: 'hidden' });
  await page.evaluate(() => window.rig.press('user3', 59));
  await page.locator('[data-push-panel]').waitFor();
  await disconnect();
  assert.equal(await page.evaluate(() => window.rig.brightness), 0);
  assert.equal(await page.evaluate(() => window.rig.padMode), 1);
  assert.ok((await writes()).every(w => w[0] === 'user3'));
  assert.deepEqual((await writes()).slice(-2), [
    ['user3',240,0,33,29,1,1,30,1,247],
    ['user3',240,0,33,29,1,1,10,0,247],
  ]);

  // If another host takes control during MPE readback, leave its settings alone.
  await connect('user3');
  await phase('active');
  await page.evaluate(async () => {
    const r = window.rig;
    const pending = window.__wubl.push.enableMpe();
    r.writes = [];
    r.input('user3', 240,0,33,29,1,1,10,0,247);
    await pending;
  });
  await phase('failed');
  await disconnect();
  assert.deepEqual(await writes(), []);

  // No mode reply still allows playing, but must never offer an unrestorable write.
  await page.evaluate(() => { window.rig.padMode = null; window.rig.writes = []; });
  await connect('p3');
  await phase('active');
  assert.equal(await page.locator('[data-push-mpe]').count(), 0);
  await page.evaluate(() => {
    const r = window.rig;
    r.press('p3', 50); r.input('p3', 159, 37, 100); r.input('p3', 223, 80);
    r.cable('p3', false);
  });
  await phase('waiting');
  assert.deepEqual(await page.evaluate(() => window.rig.noteEvents.at(-1)), { kind: 'off', track: 2, note: 62, slot: undefined });
  await page.evaluate(() => { window.rig.padMode = 2; window.rig.writes = []; window.rig.cable('p3', true); });
  await phase('active');
  assert.equal((await writes()).filter(x => x[1] === 144).length, 64);
  assert.equal(await page.locator('[data-push-mpe]').innerText(), 'MPE');
  await disconnect();
  assert.ok((await writes()).every(w => w[7] !== 30));
}

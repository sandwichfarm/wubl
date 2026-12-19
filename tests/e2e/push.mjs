// From the repo root, pnpm build && node tests/e2e/push.mjs.
// Chromium, real Studio modules and AudioWorklet, no hardware, drivers or Live.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { previewOrigin, startPreview } from '../../apps/studio/test/preview.mjs';
import { unpackDisplay, virtualPorts } from './push-ports.mjs';
import { performanceEdits, recordingAcrossLaunch } from './push-performance.mjs';
import { pairedPush3, virtualPush3 } from './push3.mjs';
import { push3d } from './push3d.mjs';

const dir = 'test-results/push';
mkdirSync(dir, { recursive: true });
const server = await startPreview();
let browser;
async function exercise(name, options, test) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.setDefaultTimeout(10000);
  await page.addInitScript(virtualPorts, options);
  const click = selector => page.locator(selector).click();
  const wait = (fn, arg) => page.waitForFunction(fn, arg);
  const phase = value => wait(p => window.__wubl.pushView.phase === p, value);
  const shot = async (file, panel = false) => {
    await page.mouse.move(28, 13);
    await page.evaluate(() => document.fonts.ready);
    await (panel ? page.locator('[data-push-panel]') : page).screenshot({ path: join(dir, file + '.png') });
  };
  try {
    await page.goto(previewOrigin + '/?starter');
    await page.waitForFunction(() => {
      const s = window.__wubl;
      return s?.audioRunning && s.devices.length >= 7 && s.devices.every(d => d.status === 'streaming') && window.rig.requests.length;
    }, null, { timeout: 30000 });
    await page.evaluate(() => {
      const scheduler = window.__wubl.studio.scheduler;
      const live = scheduler.live.bind(scheduler);
      scheduler.live = (track, event, slot) => { window.rig.noteEvents.push({ track, ...event, slot }); return live(track, event, slot); };
    });
    await click('[data-midi-chip]');
    await click('[data-push-open]');
    assert.deepEqual(await page.evaluate(() => window.rig.requests), [false], 'SysEx must be opt-in');
    await test({ page, click, wait, phase, shot, dir });
    assert.deepEqual(await page.evaluate(() => window.__wubl.devices.filter(d => d.status === 'stopped').map(d => d.kind)), []);
    assert.deepEqual(errors, []);
    console.log('PASS', name);
  } catch (error) {
    await shot('failure-' + name).catch(() => {});
    console.error(name, errors, await page.evaluate(() => {
      const v = window.__wubl?.pushView;
      return { phase: v?.phase, message: v?.message, screen: v?.frame?.lines, slots: window.__wubl?.tracks.map(t => t.slot) };
    }).catch(() => {}));
    throw error;
  } finally { await page.close(); }
}

async function virtual({ page, click, wait, phase, shot }) {
  const press = cc => click(`[data-cc="${cc}"]`);
  const pad = note => page.locator(`[data-pad="${note}"]`);
  await click('[data-push-scan]');
  await wait(() => window.__wubl.pushView.message.includes('MIDI denied'));
  await click('[data-push-virtual="push2"]');
  await phase('active');
  assert.equal(await page.locator('[data-pad]').count(), 64);
  await press(42); // top-to-bottom scene order is reversed on the hardware
  await wait(() => {
    const s = window.__wubl;
    return s.playing && s.tracks.slice(0, 4).every(t => t.slot === 1) && Math.max(...s.meters.master) > 0.01;
  });
  await page.locator('[data-pad][data-activity="playing"]').nth(3).waitFor();
  await shot('push2-session');
  await press(85);
  await wait(() => !window.__wubl.playing);

  // Right-clicking a pending modifier twice cancels it without firing its tap action.
  const duplicate = page.locator('[data-cc="88"]');
  const snapshot = () => page.evaluate(() => JSON.stringify(window.__wubl.project));
  const unchanged = await snapshot();
  await duplicate.click({ button: 'right' });
  await duplicate.click({ button: 'right' });
  assert.equal(await snapshot(), unchanged);
  await page.locator('[data-push-strip]').press('End');
  assert.equal(await page.evaluate(() => window.__wubl.velocity), 1);

  // Mouse-only modifier chord targets a different track and must not also mute KIT.
  await page.locator('[data-cc="60"]').click({ button: 'right' });
  await press(21);
  assert.deepEqual(await page.evaluate(() => window.__wubl.project.tracks.slice(0, 2).map(t => !!t.mute)), [false, true]);
  await press(119);
  assert.equal(await page.evaluate(() => !!window.__wubl.project.tracks[1].mute), false);

  await page.locator('[data-cc="89"]').click({ button: 'right' });
  await page.locator('[data-encoder="71"]').click({ modifiers: ['Shift'] });
  await wait(() => {
    const s = window.__wubl;
    const track = s.project.tracks[0];
    const lane = s.project.arrangement?.automation?.find(l => l.device === 'mix:' + track.id && l.param === 'volume');
    return lane?.points.some(p => p.tick === s.cue && p.value === track.volume);
  });
  await press(119);
  await press(51); // Return from the automation lane to Session.

  await press(21);
  await press(50); // Note, SUB
  await press(110); // Device
  await wait(() => window.__wubl.pushView.frame?.lines[0].includes('DEVICE'));
  const value = () => page.evaluate(() => window.__wubl.pushView.frame.encoderValues[2]);
  const before = await value();
  await page.locator('[data-encoder="73"]').press('ArrowUp');
  await wait(old => window.__wubl.pushView.frame.encoderValues[2] !== old, before);
  await pad(36).hover();
  await page.mouse.down();
  await wait(() => window.rig.noteEvents.some(e => e.kind === 'on' && e.note === 60 && e.track === 1));
  await wait(() => window.__wubl.pushView.frame.pads[56] === 'green');
  await shot('push2-notes');
  // Pointer capture must deliver note-off even when the cursor has left the window.
  await page.mouse.up();
  await wait(() => window.rig.noteEvents.some(e => e.kind === 'off' && e.note === 60 && e.track === 1));

  // The pointer that pressed a pad owns it. A second finger or a change of focus
  // must not cut off the first voice. Use Chromium's real touch event dispatch.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  const finger = async (note, id) => {
    const box = await pad(note).boundingBox();
    return { id, x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const a = await finger(36, 1), b = await finger(38, 2);
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await page.evaluate(() => { window.rig.noteEvents = []; });
  await touch('touchStart', [a]);
  await touch('touchStart', [a, b]);
  await wait(() => window.rig.noteEvents.length >= 2);
  assert.deepEqual(await page.evaluate(() => window.rig.noteEvents.map(e => [e.kind, e.note])), [['on', 60], ['on', 64]]);
  await touch('touchCancel', []);
  await wait(() => window.rig.noteEvents.filter(e => e.kind === 'off').length === 2);
  await cdp.detach();

  await page.getByRole('button', { name: 'Virtual Push 1' }).click();
  await press(20); // KIT
  await press(50);
  await wait(() => window.__wubl.pushView.frame.lines[0].includes('DRUM'));
  const steps = () => page.evaluate(() => window.__wubl.selectedClip.notes.length);
  const n = await steps();
  await pad(93).press('Enter'); // second sixteenth
  assert.equal(await steps(), n + 1);
  await press(119);
  assert.equal(await steps(), n);
  await pad(93).click();
  assert.equal(await steps(), n + 1);
  await page.locator('[data-cc="50"]').click({ modifiers: ['Shift'] });
  await wait(() => window.__wubl.pushView.frame.lines[0].includes('16 VEL'));
  await pad(40).click();
  await wait(() => window.rig.noteEvents.some(e => e.kind === 'on' && e.note === 36 && e.vel === 8 / 127));
  await page.locator('[data-cc="50"]').click({ modifiers: ['Shift'] });
  await wait(() => window.__wubl.pushView.frame.lines[0].includes('STEPS'));
  await shot('push1-steps');
  assert.ok((await page.locator('[data-push-lcd]').textContent()).split('\n').every(s => s.length === 68));
  await page.setViewportSize({ width: 1180, height: 600 });
  assert.ok(await page.locator('[data-push-panel]').evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
  await page.keyboard.press('Escape');
  await phase('idle');
  await click('[data-settings-open]');
  await click('[data-settings-section="keys"]');
  await click('[data-setting-row="keys.push"] button');
  await page.locator('[data-push-panel]').waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('/');
  await page.getByRole('textbox', { name: 'Find' }).fill('ableton push');
  await page.keyboard.press('Enter');
  await page.locator('[data-push-panel]').waitFor();
  assert.deepEqual(await page.evaluate(() => window.rig.writes), []);
}

async function hardware({ page, click, wait, phase, shot }) {
  const input = page.locator('[data-push-input]');
  const output = page.locator('[data-push-output]');
  const connect = async id => {
    await click('[data-push-scan]');
    await phase('ready');
    await input.selectOption(id);
    await output.selectOption(id);
    await click('[data-push-connect]');
    await phase('active');
  };
  const disconnect = async () => { await click('[data-push-disconnect]'); await phase('idle'); };
  const writes = () => page.evaluate(() => window.rig.writes);
  await connect('p1');
  assert.deepEqual(await page.evaluate(() => window.rig.requests), [false, true]);
  assert.equal(await page.evaluate(() => window.rig.oldAccess.inputs.get('keys').onmidimessage), null);
  const p1 = await writes();
  assert.deepEqual(p1[0], ['p1', 240, 71, 127, 21, 98, 0, 1, 0, 247]);
  assert.equal(new Set(p1.filter(x => x[1] === 144).map(x => x[2])).size, 64);
  assert.ok(p1.every(x => x[0] === 'p1'), 'only the selected output receives data');
  const lcd = p1.filter(x => x.length === 78 && x[1] === 240);
  assert.deepEqual(lcd.map(x => x[5]), [24, 25, 26, 27]);
  assert.match(String.fromCharCode(...lcd[0].slice(9, -1)), /^SESSION T1-8 S1-8/);
  await page.evaluate(() => {
    const r = window.rig;
    r.input('p1', 144, 92, 100); r.input('p1', 128, 92, 0);
    r.input('p1', 144, 0, 127); r.input('p1', 144, 0, 0); // touch
    r.input('keys', 144, 65, 93); r.input('keys', 144, 65, 0);
  });
  await wait(() => window.__wubl.tracks[0].slot === 0 && window.rig.writes.some(([id, s, n, v]) => id === 'p1' && s === 144 && n === 92 && v === 21));
  assert.deepEqual(await page.evaluate(() => window.rig.noteEvents.map(e => [e.note, e.kind])), [[65, 'on'], [65, 'off']]);
  await page.evaluate(() => { window.rig.press('p1', 85); });
  await wait(() => !window.__wubl.playing);
  await disconnect();

  await page.evaluate(() => { window.rig.writes = []; window.rig.noteEvents = []; });
  await connect('p2');
  assert.deepEqual((await writes()).slice(0,2), [
    ['p2', 240, 126, 1, 6, 1, 247],
    ['p2', 240, 0, 33, 29, 1, 1, 10, 0, 247],
  ]);
  assert.equal(await page.evaluate(() => window.__wubl.pushView.firmware), '1.0.60');
  assert.ok((await writes()).every(x => x[0] === 'p2'));
  assert.deepEqual(await page.evaluate(() => window.rig.usb), []);
  await page.evaluate(() => { window.rig.press('p2', 21); window.rig.press('p2', 110); });
  await wait(() => window.__wubl.track === 1 && window.__wubl.pushView.frame.lines[0].includes('DEVICE'));
  await click('[data-push-display]');
  await wait(() => window.rig.frames > 0);
  assert.equal(await page.evaluate(() => window.rig.brightness), 100, 'wake a black display');
  assert.deepEqual(await page.evaluate(() => window.rig.usb), [[{ vendorId: 0x2982, productId: 0x1967 }], 'open', ['configure', 1], ['claim', 0]]);
  const frame = await page.evaluate(unpackDisplay);
  writeFileSync(join(dir, 'push2-usb.png'), Buffer.from(frame.png, 'base64'));
  assert.equal(frame.mismatch, 0, 'USB BGR565 bytes match the studio display');
  assert.ok(frame.lit > 20000, 'display has visible content');

  await shot('push2-connected');

  await page.evaluate(() => { window.rig.tornCable = true; window.rig.press('p2', 50); });
  await wait(() => window.__wubl.pushView.message.includes('Display unavailable') && window.rig.usb.at(-1) === 'close');
  assert.equal(await page.evaluate(() => window.rig.brightness), 0, 'restore the previous backlight');
  await phase('active');
  // Arm REC in the playing clip and hold C4 as the MIDI output disappears.
  await page.evaluate(() => { window.rig.press('p2', 51); window.rig.press('p2', 42); });
  await wait(() => window.__wubl.playing && window.__wubl.tracks[1].slot === 1);
  await page.evaluate(() => {
    const r = window.rig;
    r.press('p2', 50); r.press('p2', 86); r.input('p2', 144, 36, 87);
  });
  await wait(() => window.rig.noteEvents.some(e => e.kind === 'on' && e.vel === 87 / 127));
  await page.evaluate(() => window.rig.cable('p2', false));
  await phase('waiting');
  await wait(() => window.__wubl.project.tracks[1].slots[1].notes.some(n => n.pitch === 60 && n.vel === 87 / 127 && n.dur > 0));
  assert.deepEqual(await page.evaluate(() => window.rig.noteEvents.map(e => e.kind)), ['on', 'off']);
  await page.evaluate(() => { window.rig.writes = []; window.rig.cable('p2', true); });
  await phase('active');
  assert.equal((await writes()).filter(x => x[1] === 144).length, 64, 'replay LEDs on reconnect');
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.rig.press('p2', 86); window.rig.press('p2', 85); });
  await wait(() => !window.__wubl.playing && !window.__wubl.rec);
  await click('[data-midi-chip]');
  await disconnect();

  await page.evaluate(() => {
    window.rig.noteEvents = [];
    window.rig.input('p2', 144, 60, 80); // still playing through the other port
  });
  await connect('user');
  assert.deepEqual((await writes()).find(x => x[0] === 'user' && x[7] === 10), ['user', 240, 0, 33, 29, 1, 1, 10, 1, 247]);
  await page.evaluate(() => {
    const r = window.rig;
    r.input('user', 144, 60, 0);
    r.press('user', 59); r.press('p2', 59);
    r.input('p2', 144, 46, 90); r.input('p2', 144, 46, 0);
  });
  assert.deepEqual(await page.evaluate(() => window.rig.noteEvents.map(e => [e.note, e.kind])), [[60, 'on'], [60, 'off']]);
  await disconnect();
  assert.deepEqual((await writes()).at(-1), ['user', 240, 0, 33, 29, 1, 1, 10, 0, 247]);
}

async function limited({ page, click, wait, phase }) {
  const selectFirstGeneration = async () => {
    await page.locator('[data-push-input]').selectOption('p1');
    await page.locator('[data-push-output]').selectOption('p1');
  };
  await click('[data-push-scan]');
  await phase('ready');
  await selectFirstGeneration();
  assert.match(await page.locator('[data-push-panel]').innerText(), /MIDI only/);
  assert.deepEqual(await page.locator('[data-push-input] option').evaluateAll(l => l.map(o => o.value).sort()), ['p1', 'p2', 'p3', 'user', 'user3']);
  assert.equal(await page.locator('[data-push-output] option').count(), 1);
  await page.evaluate(() => { window.rig.failedOutput = true; });
  await click('[data-push-connect]');
  await phase('failed');
  assert.match(await page.locator('[data-push-panel]').innerText(), /Output in use/);
  await click('[data-push-disconnect]');
  await page.evaluate(() => { window.rig.failedOutput = false; });
  await click('[data-push-scan]');
  await phase('ready');
  await selectFirstGeneration();
  await click('[data-push-connect]');
  await phase('active');
  assert.equal(await page.evaluate(() => window.__wubl.pushView.model), 'push1');
  assert.ok(await page.evaluate(() => window.rig.writes.length >= 64 && window.rig.writes.every(b => b[1] !== 240)));
  await page.evaluate(() => {
    const a = window.rig.access;
    a.outputs.get('p1').state = 'disconnected'; a.onstatechange();
    window.rig.input('p1', 144, 60, 127);
    window.rig.input('keys', 144, 69, 127);
  });
  await phase('waiting');
  assert.deepEqual(await page.evaluate(() => window.rig.noteEvents.map(e => e.note)), [69]);
  await page.evaluate(() => {
    const a = window.rig.access;
    a.outputs.get('p1').state = 'connected'; a.onstatechange();
  });
  await phase('active');
  await page.evaluate(() => window.__wubl.setMetronome(true));
  await wait(() => window.rig.writes.some(([,s,n,v]) => s === 176 && n === 9 && v === 4));
  await click('[data-push-disconnect]');
  await page.evaluate(() => window.rig.input('p1', 144, 60, 127));
  assert.deepEqual(await page.evaluate(() => window.rig.noteEvents.map(e => e.note)), [69, 60]);
  await click('[data-push-scan]');
  await phase('ready');
  await page.locator('[data-push-input]').selectOption('p3');
  await click('[data-push-connect]');
  await phase('active');
  assert.equal(await page.locator('[data-push-mpe]').count(), 0);
  assert.ok(await page.evaluate(() => window.rig.writes.some(b => b[0] === 'p3') && window.rig.writes.every(b => b[1] !== 240)));
}

async function pairing({ page, click, wait, phase }) {
  const scan = async () => {
    await click('[data-push-scan]');
    await phase('ready');
    await page.locator('[data-push-input]').selectOption('p2');
  };
  const disconnect = async () => { await click('[data-push-disconnect]'); await phase('idle'); };
  const start = () => click('[data-push-connect]');
  await scan();
  await page.evaluate(() => { window.rig.identity = 'wrong'; });
  await start();
  await phase('failed');
  assert.deepEqual(await page.evaluate(() => window.rig.writes), [['p2', 240, 126, 1, 6, 1, 247]]);
  await disconnect();
  await scan();
  // Two indistinguishable output names require an explicit choice and a verified reply.
  await page.evaluate(() => {
    const r = window.rig;
    r.identity = 'silent';
    r.writes = [];
    r.access.outputs.set('p2b', { ...r.access.outputs.get('p2'), id: 'p2b' });
    r.access.onstatechange();
  });
  assert.ok(await page.locator('[data-push-connect]').isDisabled());
  await page.locator('[data-push-output]').selectOption('p2');
  await start();
  await phase('failed');
  assert.equal(await page.evaluate(() => window.rig.writes.length), 1);
  await disconnect();
  await scan();
  await page.evaluate(() => {
    const r = window.rig;
    r.writes = [];
    r.access.outputs.delete('p2b');
    r.access.onstatechange();
  });
  // Cancel the pairing before the identity response arrives. A stale response
  // must not write to the old port or replace the new virtual session.
  await page.evaluate(() => window.__wubl.push.connect('p2', 'p2'));
  await wait(() => window.rig.writes.length === 1);
  await page.evaluate(() => {
    window.__wubl.push.virtual('push1');
    window.rig.input('p2', 240,126,1,6,2,0,33,29,103,50,2,0,1,0,60,0,0,0,0,0,0,1,247);
  });
  await page.locator('[data-push-lcd]').waitFor();
  assert.equal(await page.evaluate(() => window.rig.writes.length), 1);
  await disconnect();
  await scan();
  // A single pair can work with a MIDI bridge that drops identity replies.
  await start();
  await phase('active');
  assert.equal(await page.evaluate(() => window.__wubl.pushView.firmware), null);
  await page.evaluate(() => {
    const r = window.rig;
    r.input('keys', 144, 61, 87);
    r.press('p2', 21);
    r.input('keys', 144, 61, 0);
    r.writes = [];
    // A different host took over the device. Wubl must stop without writing back.
    r.input('p2', 240,0,33,29,1,1,10,1,247);
    r.input('p2', 144, 38, 127);
  });
  await phase('failed');
  assert.deepEqual(await page.evaluate(() => window.rig.noteEvents.map(e => [e.track, e.kind])), [[0, 'on'], [0, 'off']]);
  await disconnect();
  assert.deepEqual(await page.evaluate(() => window.rig.writes), []);
}

async function recordTake({ page, click, wait, shot }) {
  const press = cc => click(`[data-cc="${cc}"]`);
  const arm = async () => {
    await page.locator('[data-cc="86"]').click({ button: 'right' });
    await press(24); // empty track 5
  };
  await click('[data-push-virtual="push2"]');
  await arm();
  await wait(() => window.__wubl.live === 'on' && window.__wubl.armed === 4);
  assert.equal(await page.evaluate(() => window.__wubl.rec), false);
  await press(86);
  const pad = page.locator('[data-pad="96"]');
  await pad.click();
  await wait(() => window.__wubl.take?.phase === 'recording' && window.__wubl.take.seconds > 0.6);
  assert.equal(await pad.getAttribute('data-activity'), 'recording');
  await shot('push2-audio-take');
  await pad.click();
  await wait(() => !window.__wubl.take && window.__wubl.project.tracks[4].slots[0]?.audio?.frames > 24000);
  const peak = await page.evaluate(async () => {
    const { sample } = window.__wubl.project.tracks[4].slots[0].audio;
    const get = request => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const db = await get(indexedDB.open('wubl-samples'));
    const stored = await get(db.transaction('bytes').objectStore('bytes').get(sample));
    db.close();
    return stored.pcm.reduce((p, x) => Math.max(p, Math.abs(x)), 0);
  });
  assert.ok(peak > 0.001, 'the saved take must contain the synthetic microphone signal');
  await press(86);
  await arm();
  await wait(() => window.__wubl.armed === null && window.__wubl.live !== 'on' && !window.__wubl.rec);
  if (await page.evaluate(() => window.__wubl.playing)) await press(85);
  await wait(() => !window.__wubl.playing && window.__wubl.devices.every(d => d.status === 'streaming'));
  await press(24);
  await press(35); // Convert the new take into sampler slices
  await wait(() => window.__wubl.pushView.frame.lines[0].includes('SLICE'));
  await shot('push2-sampler');
  const reverse = page.locator('[data-encoder="72"]');
  await reverse.press('ArrowUp');
  assert.ok(await page.evaluate(() => window.__wubl.selectedClip.audio.reverse));
  await reverse.press('ArrowDown');
  assert.ok(await page.evaluate(() => !window.__wubl.selectedClip.audio.reverse));
  // A slower transient or zero-crossing analysis cannot clobber an intervening edit.
  assert.equal(await page.evaluate(async () => {
    const s = window.__wubl;
    const pending = s.sliceClip(4, 0, 4, true);
    s.setAudio(4, 0, { gain: -2 });
    return (await pending).ok;
  }), false);
  const original = await page.evaluate(() => JSON.stringify(window.__wubl.selectedClip));
  await press(104);
  assert.equal(await page.evaluate(() => JSON.stringify(window.__wubl.selectedClip)), original);
  await page.locator('[data-cc="104"]').click({ modifiers: ['Shift'] });
  await wait(() => window.__wubl.selectedClip.audio.slices?.length === 8 && window.__wubl.layout.bottom.view === 'steps');
  await page.locator('[data-pad="37"]').click(); // preview the second slice
  assert.ok(await page.evaluate(() => window.rig.noteEvents.some(e => e.kind === 'on' && e.track === 4 && e.slot === 0 && e.note === 37)));
  await page.locator('[data-pad="93"]').click();
  await wait(() => window.__wubl.selectedClip.notes.some(n => n.pitch === 37 && n.tick === 240));
  await shot('push2-slices');
  await press(119);
  await press(119);
  assert.equal(await page.evaluate(() => JSON.stringify(window.__wubl.selectedClip)), original, 'undo restores the intact take');
  await page.getByRole('button', { name: 'Virtual Push 1' }).click();
  await page.locator('[data-cc="113"]').click({ modifiers: ['Shift'] });
  await wait(() => window.__wubl.pushView.frame.lines[0].includes('SLICE'));
  await page.locator('[data-cc="103"]').click({ modifiers: ['Shift'] });
  await wait(() => window.__wubl.selectedClip.audio.slices?.length === 4);
  await press(119);
  assert.equal(await page.evaluate(() => JSON.stringify(window.__wubl.selectedClip)), original);
}

try {
  browser = await chromium.launch({ args: [
    '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--enable-unsafe-swiftshader', // WebGL without a GPU, for the 3D view
  ] });
  await exercise('Virtual Push 1 and 2', { midi: false }, virtual);
  await exercise('Virtual Push 3 gestures, scene control and Capture', { midi: false }, virtualPush3);
  await exercise('Virtual Push 1, 2 and 3 in 3D', { midi: false }, push3d);
  await exercise('Push 3 MIDI, MPE, USB display and reconnect', { productId: 0x1969 }, pairedPush3);
  await exercise('MIDI pairing, LCD, USB and reconnect', {}, hardware);
  await exercise('Denied SysEx and failed ports', { sysex: false }, limited);
  await exercise('Identity, ambiguous pairs, cancellation and port takeover', {}, pairing);
  await exercise('Push recording, automation and arrangement edits', {}, performanceEdits);
  await exercise('A held note across launches and same-frame record arming', { midi: false }, recordingAcrossLaunch);
  await exercise('Record, slice and edit a synthetic microphone take from the pads', { midi: false }, recordTake);
} finally {
  await browser?.close();
  await server.close();
}

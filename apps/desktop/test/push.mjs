// Optional OS MIDI round trip after `pnpm desktop:build`.
//   node apps/desktop/test/push.mjs [--unpacked]
// Requires Core MIDI (macOS) or a running ALSA sequencer (Linux). Uses the packaged
// app's native driver, a fresh profile and temporary virtual ports. No real Push,
// microphone, USB display, virtual routing utility or preconfigured loopback needed.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { root } from '../paths.mjs';
import { launch } from './session.mjs';

const dir = resolve(process.env.WUBL_EVIDENCE || 'test-results/native', 'push');
mkdirSync(dir, {recursive:true});
if (process.platform === 'win32') throw new Error('This virtual MIDI test needs Core MIDI or ALSA.');
execFileSync('cargo', ['build','--locked','--example','virtual_push'], {cwd:join(root,'audio'),stdio:'inherit'});

async function until(test, description) {
  const deadline = Date.now() + 12000;
  do {
    if (await test()) return;
    await delay(40);
  } while (Date.now() < deadline);
  assert.fail('Timed out waiting for ' + description);
}

async function check(model) {
  const token = 'wubl-' + randomUUID().slice(0,8);
  const third = model === 'push3';
  const name = (model === 'push1' ? 'Ableton Push' : third ? 'Ableton Push 3' : 'Ableton Push 2') + ' Live Port ' + token;
  // Add the virtual ports only after the native MIDI monitor has started.
  const session = await launch('desktop');
  const sources = third ? [name, 'Ableton Push 3 External Port ' + token] : [name];
  const port = spawn(join(root,'audio/target/debug/examples/virtual_push'), sources, {stdio:['pipe','pipe','inherit']});
  const ended = once(port,'close');
  const packets = [], replies = [];
  const inquiry = [240,126,third ? 127 : 1,6,1,247];
  const identity = third ? [240,126,1,6,2,0,33,29,105,50,3,0,1,0,91,0,0,0,0,0,0,3,1,20,4,247]
    : [240,126,1,6,2,0,33,29,103,50,2,0,1,0,60,0,0,0,0,0,0,1,247];
  const padQuery = [240,0,33,29,1,1,31,247], padReply = [240,0,33,29,1,1,31,2,247];
  const mode = model === 'push1' ? [240,71,127,21,98,0,1,0,247] : [240,0,33,29,1,1,10,0,247];
  const send = (bytes, keyboard = false) => port.stdin.write(JSON.stringify([keyboard,bytes]) + '\n');
  let ready = false;
  createInterface({input:port.stdout}).on('line', line => {
    if (line === 'ready') { ready = true; return; }
    const packet = JSON.parse(line);
    packets.push(packet);
    if (model === 'push1') return;
    const reply = isDeepStrictEqual(packet,inquiry) ? identity : isDeepStrictEqual(packet,mode) ? mode :
      third && isDeepStrictEqual(packet,padQuery) ? padReply : null;
    if (reply) { replies.push(reply); send(reply); }
  });
  try {
    await until(() => ready, 'virtual MIDI ports');
    const {page, app} = session;
    await app.evaluate(({dialog,BrowserWindow}) => {
      let attempt = 0;
      dialog.showMessageBox = async (_win, options) => ({
        response: options.buttons.includes('Allow MIDI') && ++attempt > 1 ? 1 : 0,
      });
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      globalThis.usbRequests = 0;
      contents.session.prependListener('select-usb-device', (_, {frame}) => {
        if (frame === contents.mainFrame) globalThis.usbRequests++;
      });
    });
    // A filter that cannot match Push tests Electron's real permission check and
    // chooser entry point, without selecting a USB device or requesting a display.
    const probeUsb = async count => {
      const result = await page.evaluate(async () => {
        try { await navigator.usb.requestDevice({filters:[{vendorId:0xffff,productId:0xffff}]}); }
        catch (error) { return error.name; }
      });
      assert.equal(result, 'NotFoundError');
      assert.equal(await app.evaluate(() => globalThis.usbRequests), count);
    };
    // Observe the native keyboard path independently, suppressing all test notes.
    await page.evaluate(() => {
      const s = window.__wubl;
      window.nativeNotes = [];
      window.webNotes = [];
      s.studio.onMidi = (note, velocity) => window.nativeNotes.push([note,velocity]);
      s.noteOn = (note, velocity) => window.webNotes.push([note, Math.round(velocity * 127)]);
      s.noteOff = note => window.webNotes.push([note, 0]);
    });
    const native = (note, velocity) => page.evaluate(([n,v]) =>
      window.nativeNotes.some(([a,b]) => a === n && b === v), [note,velocity]);
    const phase = value => page.waitForFunction(p => window.__wubl.pushView.phase === p, value, {timeout:12000});
    const denied = () => page.evaluate(() => navigator.requestMIDIAccess({sysex:true}).then(() => false, () => true));
    assert.ok(await denied(), 'MIDI is locked before explicit confirmation');
    if (model !== 'push1') await probeUsb(0);
    await until(async () => {
      send([0x90,99,81]);
      await delay(100);
      return native(99,81);
    }, 'native Push input');
    await page.locator('[data-midi-chip]').click();
    await page.locator('[data-push-open]').click();
    await page.locator('[data-push-scan]').click();
    await page.waitForFunction(() => window.__wubl.pushView.message.includes('permission declined'));
    assert.doesNotMatch(await page.evaluate(() => window.__wubl.pushView.message), /audio:reserve-push|invoking remote method/);
    assert.ok(await denied(), 'declining does not open MIDI');
    assert.equal(await native(99,0), false, 'declining keeps existing native notes held');
    await page.locator('[data-push-scan]').click();
    await phase('ready');
    await until(() => native(99,0), 'held note released on handoff');
    assert.ok(await page.evaluate(() => window.__wubl.pushView.sysex), 'SysEx granted');
    assert.ok(await page.evaluate(async () => {
      for (const name of ['camera','microphone','clipboard-read','geolocation','notifications']) {
        if ((await navigator.permissions.query({name})).state === 'granted') return false;
      }
      // The test dismisses the separate native microphone prompt without opening input.
      return window.wublAudio.input(true).then(() => false, e => /Microphone access declined/.test(e.message));
    }), 'Push access never grants other permissions');
    const child = await (await page.locator('iframe[data-instance]').first().elementHandle()).contentFrame();
    assert.ok(await child.evaluate(async () => {
      try { await navigator.requestMIDIAccess({sysex:true}); return false; } catch { return true; }
    }), 'a sandboxed instrument never inherits MIDI access');
    // Select only this run's uniquely named virtual ports, never a physical output.
    for (const key of ['input','output']) {
      const id = await page.evaluate(({key,token,model}) =>
        window.__wubl.pushView[key+'s'].find(p => p.model === model && p.name.includes(token))?.id,
        {key,token,model});
      assert.ok(id, 'virtual ' + key);
      await page.locator('[data-push-'+key+']').selectOption(id);
    }
    assert.equal(packets.length, 0, 'scanning sends no feedback');
    await page.locator('[data-push-connect]').click();
    await phase('active');
    await until(() => new Set(packets.filter(([s]) => s === 0x90).map(([,n])=>n)).size === 64, '64 pad LEDs');
    if (model !== 'push1') {
      assert.deepEqual(packets.slice(0,third ? 3 : 2), third ? [inquiry,mode,padQuery] : [inquiry,mode]);
      assert.deepEqual(replies, third ? [identity,mode,padReply] : [identity,mode]);
      assert.equal(await page.evaluate(() => window.__wubl.pushView.firmware), third ? '1.0.91' : '1.0.60');
      if (third) assert.equal(await page.evaluate(() => window.__wubl.pushView.padMode), 'mpe');
      await probeUsb(1);
    } else assert.deepEqual(packets[0], mode);
    if (model === 'push1')
      await until(() => new Set(packets.filter(b => b[0] === 240 && b.length === 77).map(b => b[4])).size === 4, 'four LCD rows');
    // Encoder touch is a MIDI note. It must never also reach the keyboard path.
    send([0x90,0,127]); send([0x80,0,0]);
    send([0x90,72,84],true); send([0x80,72,0],true);
    await until(() => native(72,0), 'independent keyboard through the native driver');
    assert.ok(await native(72,84));
    const before = await page.evaluate(() => window.__wubl.metronome);
    const start = packets.length;
    for (const cc of [21,9]) { send([0xb0,cc,127]); send([0xb0,cc,0]); }
    await page.waitForFunction(old => window.__wubl.track === 1 && window.__wubl.metronome !== old, before);
    await until(() => packets.slice(start).some(([s,cc]) => s === 0xb0 && cc === 9), 'metronome LED update');
    assert.equal(await native(0,127), false);
    assert.deepEqual(await page.evaluate(() => window.webNotes), []);
    if (third) {
      send([0xb0,34,127]); send([0xb0,34,0]); // Session screen
      send([0xb0,70,2]); // jog to scene three, without launching
      await page.waitForFunction(() => window.__wubl.pushView.frame.lines[0].includes('SCENE 3'));
      assert.equal(await page.evaluate(() => window.__wubl.playing), false);
    }
    await page.mouse.move(0, 0);
    // Crop away the desktop status bar, which can include a private audio device name.
    await page.locator('[data-push-panel].active').screenshot({path:join(dir,model+'.png'),scale:'css'});
    const restore = packets.length;
    await page.evaluate(value => window.__wubl.setMetronome(value), before);
    await until(() => packets.slice(restore).some(([s,cc]) => s === 0xb0 && cc === 9), 'studio edit on hardware');
    const led = ([s,cc]) => s === 0xb0 && cc === 9;
    assert.notEqual(packets.slice(restore).find(led)[2], packets.slice(start).find(led)[2]);
    const volume = await page.evaluate(() => window.__wubl.project.tracks[0].volume);
    for (const [ccValue, delta] of [[1,0.5],[127,0]]) {
      send([0xb0,71,ccValue]);
      await page.waitForFunction(v => window.__wubl.project.tracks[0].volume === v, volume + delta);
    }
    if (model === 'push2') {
      const restarts = await page.evaluate(() => window.__wubl.studio.audioRestarts);
      assert.ok(await page.evaluate(() => window.wublAudio.restart()));
      await page.waitForFunction(n => window.__wubl.studio.audioRestarts > n, restarts);
      await until(async () => {
        send([0x90,70,61],true); send([0x80,70,0],true);
        await delay(100);
        return native(70,61);
      }, 'native keyboard restored after audio restart');
    }
    // Hold a pad across both explicit disconnect and physical port loss.
    send([0xb0,50,127]); send([0xb0,50,0]); send([third ? 0x91 : 0x90,36,83]);
    await page.waitForFunction(() => window.webNotes.length === 1);
    if (third) {
      send([0xb1,74,127]); send([0xe1,0,80]); send([0xd1,127]);
      await page.waitForFunction(() => {
        const f = window.__wubl.pushView.frame?.fingers?.[36];
        return f?.pressure === 1 && f.slide === 1 && f.bend === 12;
      });
    }
    assert.equal(await native(36,83), false);
    if (model === 'push2') {
      port.stdin.end();
      await ended;
      await phase('waiting');
    }
    await page.locator('[data-push-disconnect]').click();
    await phase('idle');
    const notes = await page.evaluate(() => window.webNotes);
    assert.deepEqual(notes, [[notes[0][0],83],[notes[0][0],0]]);
    assert.equal(await native(36,83), false, 'a reserved port never reached the native keyboard');
    if (model !== 'push2') {
      const lit = () => new Map(packets.filter(b => b.length === 3).map(([s,n,v]) => [s+':'+n,v])).values();
      await until(() => ![...lit()].some(Boolean), 'all pad and button lights cleared');
      await until(async () => {
        send([0x90,38,86]); send([0x80,38,0]);
        await delay(100);
        return native(38,0);
      }, 'native notes restored on disconnect');
    }
    await until(denied, 'MIDI permission closed');
    if (model !== 'push1') await probeUsb(1);
    assert.deepEqual(session.errors, []);
    writeFileSync(join(dir,model+'.json'), JSON.stringify({model, version:session.version, packets, replies},null,2));
    console.log(model, 'passed MIDI handoff, LED, SysEx, input and cleanup checks');
  } catch (error) {
    // No full-screen or device-picker captures, even when this run fails.
    await session.page.locator('[data-push-panel].active').screenshot({
      path:join(dir,model+'-failure.png'),timeout:1500,mask:[session.page.locator('[role=status]')],
    }).catch(() => {});
    throw error;
  } finally {
    port.stdin.end();
    await session.close();
    await ended;
  }
}

await check('push1');
await check('push2');
await check('push3');

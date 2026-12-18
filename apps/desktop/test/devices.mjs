// The desktop app's sound devices, end to end in a hidden window on the simulated engine (no hardware, no sound):
// choosing the output and input, a muted output and a missing one said where they are seen, and the choice kept.
//
//   node apps/desktop/test/devices.mjs [--unpacked]      (WUBL_EVIDENCE=dir for the screenshots)
import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launch, profileDir, ready } from './session.mjs';

const dir=resolve(process.env.WUBL_EVIDENCE || 'test-results/native','devices');
mkdirSync(dir,{recursive:true});
const profile=profileDir();
let session;
const shot=name=>session.page.screenshot({path:join(dir,name+'.png'),scale:'css'});
const row=id=>session.page.locator(`[data-setting-row="${id}"]`);
const output=()=>session.page.evaluate(()=>window.__wubl.audioOutput);
const until=(f,arg)=>session.page.waitForFunction(f,arg,{timeout:15000});
try {
  session=await launch('desktop',{simulated:true,profile});
  let {page}=session;
  await ready(page,16);
  assert.equal((await output()).name,'Simulated Speakers');
  // The status bar says where the sound goes, and opens the choice.
  await page.locator('[data-audio-output]').click();
  const pick=row('audio.output').locator('select');
  await until(()=>document.querySelectorAll('[data-setting-row="audio.output"] option').length===4);
  assert.deepEqual(await pick.locator('option').allTextContents(),['SYSTEM DEFAULT','Simulated Speakers','Simulated Headset','Simulated Muted Speakers']);
  const before=await page.evaluate(()=>window.__wubl.studio.audibleFrame);
  await pick.selectOption('sim-headset');
  await until(()=>window.__wubl.audioOutput.id==='sim-headset');
  assert.match(await row('audio.sound_check').textContent(),/Simulated Headset · 44\.1 kHz · volume 50%/);
  await until(f=>window.__wubl.studio.audibleFrame>f+24000,before);
  assert.equal(await page.evaluate(()=>window.__wubl.studio.audioRestarts),0);
  // TEST SOUND reaches the output.
  // A click is in one meter report (21 ms) only: keep the peak of every report, a slow machine draws too few frames to see it.
  await page.evaluate(()=>{ window.__peak=0; const s=window.__wubl.studio; s.subscribe(()=>{ window.__peak=Math.max(window.__peak,...s.meters.master); }); });
  await row('audio.sound_check').locator('button',{hasText:'TEST SOUND'}).click();
  await until(()=>window.__peak>0.2);
  // Heard: nothing more is said.
  await row('audio.sound_check').locator('button',{hasText:'YES'}).click();
  assert.equal(await page.locator('[data-setting-prompt]').count(),0);
  // A Bluetooth microphone is named as one in the list.
  await until(()=>document.querySelectorAll('[data-setting-row="audio.input"] option').length===3);
  await row('audio.input').locator('select').selectOption('sim-headset-mic');
  await shot('1-choose');
  await row('audio.input').locator('select').selectOption('sim-mic');
  // Muted by the system, and an app that may hold the sound.
  await pick.selectOption('sim-muted');
  await until(()=>window.__wubl.audioOutput.id==='sim-muted');
  assert.equal(await row('audio.output').locator('[data-setting-prompt]').textContent(),'MUTED UNMUTE');
  await shot('2-muted');
  await page.keyboard.press('Escape');
  assert.match(await page.locator('[data-audio-output]').textContent(),/^MUTED · Simulated Muted Speakers/);
  await shot('3-status-bar');
  // Not heard: one cause. Then the one button puts it right.
  await page.locator('[data-audio-output]').click();
  await row('audio.sound_check').locator('button',{hasText:'TEST SOUND'}).click();
  await row('audio.sound_check').locator('button',{hasText:'NO'}).click();
  assert.equal(await row('audio.sound_check').locator('[data-setting-prompt]').textContent(),'Unmute the output');
  await shot('6-unheard');
  await row('audio.output').locator('button',{hasText:'UNMUTE'}).click();
  await until(()=>window.__wubl.audioOutput.muted===false);
  assert.equal(await row('audio.output').locator('[data-setting-prompt]').count(),0);
  // Kept across a restart of the app.
  await session.close();
  session=await launch('desktop',{simulated:true,profile});
  page=session.page;
  await ready(page,16);
  assert.equal((await output()).id,'sim-muted');
  assert.equal(await page.evaluate(()=>window.__wubl.studio.inputDevice),'sim-mic');
  // The kept device is gone: the default plays, and it says so.
  await page.evaluate(()=>window.__wubl.studio.setOutputDevice('dev-unplugged'));
  await until(()=>window.__wubl.audioOutput.missing);
  assert.equal((await output()).name,'Simulated Speakers');
  await page.locator('[data-audio-output]').click();
  assert.equal(await row('audio.output').locator('[data-setting-prompt]').textContent(),'MISSING USE DEFAULT');
  await shot('4-missing');
  await page.keyboard.press('Escape');
  // The RECORD view offers the inputs too.
  await session.app.evaluate(({dialog,systemPreferences})=>{ dialog.showMessageBox=async()=>({response:1,checkboxChecked:false}); systemPreferences.askForMediaAccess=async()=>true; });
  await page.keyboard.press('5');
  await until(()=>window.__wubl.live==='on');
  await until(()=>document.querySelectorAll('[data-record-device] option').length===3);
  assert.equal(await page.locator('[data-record-device]').inputValue(),'sim-mic');
  await shot('5-record');
  assert.deepEqual(session.errors,[]);
  console.log('devices: all checks passed');
} catch (e) {
  await session?.page.screenshot({path:join(dir,'failure.png'),timeout:3000}).catch(()=>{});
  throw e;
} finally {
  await session?.close();
  rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}

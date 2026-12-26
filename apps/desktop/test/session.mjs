import { chromium, _electron as electron } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import assert from 'node:assert/strict';
import { serve } from '../server.cjs';
import { executable,root } from '../paths.mjs';
import { openMeasuredBrowser, trackResources } from '../../../tests/bench/standalone/process-run.mjs';

export const profileDir = () => mkdtempSync(join(tmpdir(),'wubl test '));
// Benchmarks default to the packaged Rust mixer with a paced output buffer and no physical device.
// The hardware-specific smoke and MIDI tests can select a driver independently.
export const benchmarkHardware = process.env.WUBL_BENCH_HARDWARE === '1' && process.env.WUBL_TEST_CLOCK !== '1';
export function launchBenchmark(mode, options) {
  if (benchmarkHardware) throw Error('Benchmark hardware output is prohibited');
  if (mode === 'desktop' && process.env.WUBL_BENCH_EXECUTABLE && process.env.WUBL_BENCH_DIR)
    throw Error('Benchmark executable override cannot be combined with a package directory');
  return launch(mode, {...options, simulated:mode === 'desktop'});
}

function desktopExecutable() {
  if (process.env.WUBL_BENCH_EXECUTABLE) return process.env.WUBL_BENCH_EXECUTABLE;
  if (!process.env.WUBL_BENCH_DIR) return executable;
  const name = {darwin:'wubl.app/Contents/MacOS/wubl',win32:'wubl.exe'}[process.platform] ?? 'wubl';
  return join(process.env.WUBL_BENCH_DIR, name);
}

async function desktopController({folder, simulated, dir, resourceMode}) {
  const options = {
    executablePath:desktopExecutable(), chromiumSandbox:true,
    // Never use a personal keychain, even when starting a hidden session.
    args:['--user-data-dir='+folder,'--use-mock-keychain','--mute-audio'],
    env:{...process.env,WUBL_TEST_CLOCK:simulated?'1':'0',WUBL_TEST_HIDDEN:'1'},
  };
  if (trackResources(resourceMode)) {
    assert.ok(simulated && !benchmarkHardware);
    const measured = await openMeasuredBrowser({host:'desktop', options, dir, resourceMode});
    return {measured,app:measured.app,pid:measured.pid};
  }
  const app = await electron.launch(options);
  return {app,pid:app.process().pid};
}

export async function launch(mode,{base,profile,simulated=false,throttle=Number(process.env.THROTTLE || 1),dir,resourceMode}={}) {
  if (mode === 'desktop' && process.env.WUBL_TEST_CLOCK === '1') simulated = true;
  const folder = profile ?? profileDir();
  let app, browser, server, page, pid, version, measured;
  async function close() {
    try {
      if (measured) return await measured.close();
      await app?.close();
      await browser?.close();
      await server?.close();
    } finally {
      if (!profile) rmSync(folder,{recursive:true,force:true,maxRetries:5,retryDelay:200});
    }
  }
  try {
    if (mode === 'desktop') {
      ({app, pid, measured} = await desktopController({folder, simulated, dir, resourceMode}));
      page = await app.firstWindow();
      await measured?.attach(page);
      version = await app.evaluate(({app}) => {
        if (app.commandLine.hasSwitch('no-sandbox')) throw new Error('Chromium sandbox disabled');
        return process.versions.electron + ' / ' + process.versions.chrome;
      });
      await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(1440,900));
    } else {
      const http = await serve(mode === 'baseline' ? base : (process.env.DIST || resolve(root,'../studio/dist')),folder);
      server = http;
      const proc = await chromium.launchServer({headless:true,...(process.env.CHANNEL ? {channel:process.env.CHANNEL} : {}),args:['--mute-audio','--autoplay-policy=no-user-gesture-required']});
      pid = proc.process().pid;
      server = {async close(){ http.close(); await proc.close(); }};
      browser = await chromium.connect(proc.wsEndpoint());
      version = browser.version();
      page = await browser.newPage({viewport:{width:1440,height:900}});
      await page.goto(http.origin+'/');
    }
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>window.__wubl?.audioError || (window.__wubl?.devices?.length && window.__wubl.audioRunning),null,{timeout:30000});
    if (!Number.isFinite(throttle) || throttle < 1) throw new Error('THROTTLE must be >= 1');
    if (throttle > 1) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate',{rate:throttle});
    }
    const info = await page.evaluate(()=>{
      const s=window.__wubl;
      return {driver:s.studio.audio?.driver ?? 'AudioWorklet',native:!!s.studio.audio?.native,error:s.audioError,viewport:[innerWidth,innerHeight]};
    });
    assert.ok(!info.error,info.error);
    assert.equal(info.native,mode==='desktop');
    assert.equal(info.driver==='simulated',simulated);
    await measured?.mark('ready');
    return {...measured,page,app,pid,version,info,errors,close};
  } catch (e) { await close(); throw e; }
}

export async function ready(page,n) {
  await page.waitForFunction(n=>{
    const s=window.__wubl;
    return s?.devices.length===n && s.devices.every(d=>d.status==='streaming') && s.studio.audibleFrame>0;
  },n,{timeout:30000});
}

export async function starter(page) {
  await page.getByRole('button',{name:/^FILE/}).click();
  // The documented benchmark baseline (53b4120) lists the starter directly under FILE.
  const templates=page.getByRole('menuitem',{name:/^New from/});
  const groove=page.getByRole('menuitem',{name:'Starter groove'});
  await templates.or(groove).first().waitFor();
  if(await templates.isVisible())await templates.hover();
  await groove.click();
  await ready(page,7);
}

export async function exportScene(page) {
  return page.evaluate(async()=>{
    const s=window.__wubl;
    s.scene=1;
    const start=performance.now();
    const buffer=await (await s.exportScenes('scene')).arrayBuffer();
    const ms=performance.now()-start;
    const hash=await crypto.subtle.digest('SHA-256',buffer);
    const sha=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
    const pcm=new Int16Array(buffer,44);
    if(!pcm.some(n=>Math.abs(n)>200)) throw new Error('Silent WAV');
    return {sha,ms,bytes:buffer.byteLength};
  });
}

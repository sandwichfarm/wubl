import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { chromium, _electron as electron } from 'playwright';
import { launchBenchmark } from '../../../apps/desktop/test/session.mjs';
import { launch, layoutHash } from '../sweep/lib.mjs';
import { writeProcessFixture } from './process-fixtures.mjs';
import { effectiveFlags, publicFlags } from './process-flags.mjs';
import { bounded } from './process-link.mjs';
import { counters, linkRoles, marks } from './process-marks.mjs';
import { readProcess } from './process-report.mjs';
import { openMeasuredBrowser, trackResources } from './process-run.mjs';

const args = ['--mute-audio','--user-data-dir=/secret','--headless=new','--inspect=0'];
const metrics = ['ThreadTime','ProcessTime','Timestamp'].map((name,i) => ({name,value:i+1}));
const processInfo = [{id:123,type:'browser',cpuTime:1},{id:456,type:'renderer',cpuTime:.5}];
const send = async name => ({
  'SystemInfo.getProcessInfo':{processInfo},
  'Performance.getMetrics':{metrics},
})[name];
const fakeCDP = async () => ({send,detach:async () => undefined});
const page = {
  context:() => ({newCDPSession:fakeCDP}),workers:() => [],frames:() => [{}],
  waitForFunction:async () => true,on:() => undefined,goto:async () => undefined,
  evaluate:async () => null,
};
const electronApi = {
  app:{
    getAppMetrics:() => processInfo.map(x => ({
      pid:x.id,type:x.type==='renderer'?'Tab':x.type, cpu:{cumulativeCPUUsage:x.cpuTime},
    })),
    commandLine:{hasSwitch:() => false},
  },
  BrowserWindow:{getAllWindows:() => [{webContents:{getOSProcessId:() => 456},setContentSize:() => null}]},
};

function fresh(t, env={}) {
  const dir = mkdtempSync(join(tmpdir(),'wpr-mocks-'));
  writeFileSync(join(dir,'index.html'),'<!doctype html>');
  const original = {...process.env};
  for (const key of ['WUBL_BENCH_EXECUTABLE','WUBL_BENCH_DIR','FLOW_MATRIX']) delete process.env[key];
  Object.assign(process.env,env);
  t.after(() => {
    for (const key of [...Object.keys(env),'WUBL_BENCH_EXECUTABLE','WUBL_BENCH_DIR']) delete process.env[key];
    Object.assign(process.env, original);
    rmSync(dir,{recursive:true,force:true});
  });
  return dir;
}

function control(close) {
  return {
    version:() => 'chromium',process:() => ({pid:123}),close,
    newPage:async () => page,newBrowserCDPSession:fakeCDP,
    evaluate:async fn => fn(electronApi),
    firstWindow:async () => ({...page,evaluate:async () => ({native:true,driver:'simulated'})}),
  };
}

async function pretendLaunch({env,chromiumSandbox},dir,host) {
  assert.ok(chromiumSandbox);
  assert.equal(env.FLOW_NATIVE_OBSERVER,'local-only');
  const donor=join(dir,'donor');
  writeProcessFixture(donor,{host});
  copyFileSync(join(donor,'process/native.jsonl'),env.FLOW_PROCESS_RAW);
  const channel = createConnection(env.FLOW_PROCESS_SOCKET);
  await once(channel,'connect');
  const send = row => channel.write(JSON.stringify(row)+'\n');
  send({pid:123,args});
  createInterface({input:channel}).on('line',value => {
    const request = JSON.parse(value);
    send(request.enroll ? {enrolled:true} : {...request,ids:[[123,1],[456,2]]});
  });
  return control(() => channel.end());
}

test('flags retain the actual switch order, masking temporary profiles, dynamic values and debug ports', async () => {
  assert.deepEqual(publicFlags(['/private/user',...args,'--secret=token','--x=/private/user']),[
    '--mute-audio','--user-data-dir=<redacted>','--headless=new','--inspect=<redacted>',
    '--secret=<redacted>','--x=<redacted>',
  ]);
  assert.deepEqual(effectiveFlags(args),publicFlags(args));
  assert.throws(() => effectiveFlags([...args,'--no-sandbox']));
  await assert.rejects(bounded(new Promise(() => undefined),1),/timed out/);
});

test('browser and desktop clocks link only the measured subtree and distinguish the editor', async () => {
  for (const host of ['app','browser']) {
    const clocks = await counters({page,[host]:control()});
    const {roles,rows}=linkRoles(await clocks.system(),new Map([[456,2]]));
    assert.deepEqual([...roles],[[456,{id:'p2',role:'renderer'}]]);
    assert.equal(rows[1].editor,host==='app');
    assert.equal(rows[0].alias,null);
    assert.deepEqual(await clocks.main(),{metrics});
    await clocks.close();
  }
  const input={processInfo:[{type:'/secret',id:123}]};
  assert.equal(linkRoles(input,new Map()).rows[0].role,'unknown');
});

test('the 15 s marker is anchored to the driver call and failed captures remain visible', async () => {
  const records = [];
  let callback;
  const schedule = (fn, delay) => { callback = fn; assert.equal(delay,15000); };
  const clocks = await counters({page,browser:control()});
  const link = {sample:async () => new Map([[123,1]])};
  const scan=marks({link,clocks,append:row => records.push(row),schedule});
  await scan.mark('steady-start',{t15:true,pageMs:12,frame:512});
  assert.equal(scan.processRoles().get(123).id,'p1');
  await callback();
  link.sample=async () => { throw Error('unobserved'); };
  clocks.main=link.sample;
  clocks.system=link.sample;
  await scan.mark('steady-end',{nodeMs:performance.now()-1});
  assert.ok(records.at(-1).leadNs>=1e6);
  assert.deepEqual(records.map(x => x.name),['steady-start','settled','steady-end']);
  assert.deepEqual(records.at(-1).captured,[false,false,false]);
  assert.equal(records.at(-1).threadSec,null);
  assert.equal(records[0].frame,512);
  assert.equal(records[0].pageMs,12);
  assert.equal(records[0].tickSec,0);
  await assert.rejects(scan.mark('steady-end'));
  await assert.rejects(scan.mark('invalid/path'));
  await assert.rejects(scan.mark('bad-start',{t15:true}));
  await callback();
  await assert.rejects(scan.close(),/duplicate/);
});

test('ordinary web and desktop launches stay outside the measured path',async t => {
  const dir = fresh(t);
  assert.equal(trackResources(),false);
  const server = {process:() => ({pid:456}),wsEndpoint:() => 'stub',close:async () => null};
  t.mock.method(chromium,'launchServer',async () => server);
  t.mock.method(chromium,'connect',async () => control(async () => null));
  t.mock.method(electron,'launch',async () => control(async () => null));
  const web=await launch({dist:dir});
  assert.equal(web.pid,456);
  await web.close();
  for (const executable of [undefined,'override']) {
    if (executable) process.env.WUBL_BENCH_EXECUTABLE=executable;
    const run = await launchBenchmark('desktop',{throttle:1});
    assert.equal(run.pid,123);
    await run.close();
  }
  await assert.rejects(launch({dist:join(dir,'unbuilt')}));
});

if (process.platform==='darwin') {
  for (const host of ['web','desktop']) {
    test(host+' drives a private launch socket, marks the active page and stores a replayable report',async t => {
      const dir = fresh(t,{FLOW_MATRIX:'1',WUBL_BENCH_DIR:'fake',FLOW_NATIVE_OBSERVER:'local-only'});
      assert.equal(trackResources('off'),false);
      const stub = opts => pretendLaunch(opts,dir,host);
      t.mock.method(host==='web'?chromium:electron,'launch',stub);
      const session = await (host==='web' ? launch({dist:dir,dir,channel:'chromium'}) :
        launchBenchmark('desktop',{dir,throttle:1}));
      assert.equal(session.pid,123);
      await assert.rejects(session.attach(page),/one measured page/);
      await session.mark('admitted');
      assert.equal(session.processRoles().get(456).id,'p2');
      const report = await session.close();
      assert.deepEqual(await session.close(),report);
      assert.deepEqual(readProcess(dir), report);
      assert.deepEqual(report.flags,publicFlags(args));
      assert.deepEqual(report.marks.map(x => x.name),['launch','ready','admitted']);
      assert.equal(report.runtime,session.version);
      assert.equal(report.exposure.parents[0].id,1);
      assert.equal(report.exposure.driver.closed.ageNs >= report.exposure.driver.connected.ageNs,true);
      assert.equal(report.windows.mount.reconciled,false);
    });
  }

  test('setup failures leave partial files and preserve the original error', async t => {
    const dir = fresh(t);
    t.mock.method(chromium,'launch',async () => {throw Error('refused');});
    await assert.rejects(openMeasuredBrowser({host:'web',dir,options:{args}}),/refused/);
    await assert.rejects(openMeasuredBrowser({host:'web',dir,options:{args:[]}}));
    await assert.rejects(openMeasuredBrowser({host:'web',dir,options:{args:[...args,'--no-sandbox']}}));
  });
}

test('matched launcher control hashes preserve sidechain choices across regenerated IDs', async t => {
  const prior = globalThis.window;
  t.after(() => {
    if (prior===undefined) delete globalThis.window;
    else globalThis.window=prior;
  });
  const fingerprint = (id,source) => {
    const tracks = [0,1].map(n => ({
      id:id+n,effects:[],instrument:{id:id+'-tone'+n},slots:[{id:id+'-clip'+n,steps:[0,1]}],
    }));
    tracks[1].effects.push({id:id+'-effect',sidechain:tracks[source].id});
    globalThis.window={__wubl:{project:{tracks},arrangement:{lanes:[[]]}}};
    return layoutHash({evaluate:fn => fn()});
  };
  const expected = await fingerprint('first',0);
  assert.equal(await fingerprint('second',0),expected);
  assert.notEqual(await fingerprint('third',1),expected);
});
